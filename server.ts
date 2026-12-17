import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildBookmarkletFeederSource,
  buildChromeExtensionZip,
  buildEmbeddedLobbyInjectorJs,
} from './src/utils/lobbyFeederBuilder.ts';
import {
  FORMULA_IDS,
  evaluateAllFormulas,
  toFormulaSignalSnapshot,
  type FormulaId,
} from './src/formulaEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type ProviderId = 'sa';
export type EndpointKind = 'result' | 'history';
export type OutcomeCode = 'B' | 'P' | 'T';

export interface HistoryStatusItem {
  status: 'win' | 'loss' | string;
  tob: number | string;
}

export interface FormulaSignalSnapshot {
  formula: number;
  nextStep: '0' | '2' | '-' | null | string;
  nextStepLabel: 'PLAYER' | 'BANKER' | 'WAIT' | 'SHUFFLE' | 'ERROR';
  percenWin: number | null;
  tobCurrent: number | null;
  historyGraph: number[];
  historyStatus?: HistoryStatusItem[];
  isHotRoom: boolean;
}

export interface LobbyIngestStatus {
  connected: boolean;
  stale: boolean;
  lastIngestedAt: string | null;
  ageSec: number | null;
  sourceUrl: string | null;
  sourceMode: 'embedded' | 'extension' | 'bookmarklet' | 'api' | null;
  pushCount: number;
  totalTables: number;
  phase: number;
  formulaEnabled: boolean;
}

export interface NormalizedRoomResult {
  provider: ProviderId;
  room: number;
  tableCode?: string;
  tableGroup?: string;
  tableLabel: string;
  endpointPath: string;
  statusRoom: '0' | '1' | 'unknown';
  lobbyStatus?: string | null;
  nextStep: '0' | '2' | '-' | null | string;
  nextStepLabel: 'PLAYER' | 'BANKER' | 'WAIT' | 'SHUFFLE' | 'ERROR';
  percenWin: number | null;
  tobCurrent: number | null;
  historyStatus: HistoryStatusItem[];
  historyGraph: number[];
  outcomeHistory: OutcomeCode[];
  rawResults?: string[];
  formulaEnabled?: boolean;
  lastRoundAt?: string | null;
  roundDurationSec?: number;
  timeleftSec?: number | null;
  isHotRoom: boolean;
  formulaSignals?: FormulaSignalSnapshot[];
  httpStatus: number;
  latencyMs: number;
  fetchedAt: string;
  cacheHit: boolean;
  stale: boolean;
  hadFailPrefix: boolean;
  error: string | null;
  rawBodySnippet: string;
  rawJson: unknown;
}

// --- Live Lobby Ingestion Store (Phase 1: Direct DOM Scrape from ws2.labglobalplus.com/rm/lobby) ---
interface RawIngestedTable {
  name: string;
  status?: string | null;
  countdown?: number | null;
  results?: unknown[];
}

interface LobbySnapshotState {
  lastIngestedAt: string | null;
  lastIngestedMs: number;
  sourceUrl: string | null;
  sourceMode: 'embedded' | 'extension' | 'bookmarklet' | 'api' | null;
  pushCount: number;
  items: NormalizedRoomResult[];
}

const LOBBY_SNAPSHOT_PATH = path.resolve(__dirname, '.lobby-snapshot.json');
const LOBBY_SHOES_PATH = path.resolve(__dirname, '.lobby-shoes.json');
const STALE_AFTER_MS = 18_000;

const GROUP_ORDER: Record<string, number> = { D: 0, C: 1, A: 2, M: 3 };
const stableExtraRoomIds = new Map<string, number>();
let nextExtraRoomId = 9;

function parseTableIdentity(name: string): {
  tableCode: string;
  tableGroup: string;
  num: number;
  groupOrder: number;
} {
  const upper = String(name).toUpperCase();
  let grp = 'Z';
  let num = 0;

  if (/D\s*0?8\b/.test(upper) || /\bBACCARAT\s*0?8\b/.test(upper) || /\bD\s*8\b/.test(upper)) {
    grp = 'D';
    num = 8;
  } else if (/C\s*0?8\b/.test(upper) || /\bSPEED\s*BACCARAT\s*0?8\b/.test(upper) || /\bC\s*8\b/.test(upper)) {
    grp = 'C';
    num = 8;
  } else {
    const toks = upper.match(/[A-Za-z]\d+/g) ?? [];
    const tok = toks.length > 0 ? toks[toks.length - 1] : '';
    const lm = tok.match(/^([A-Za-z])(\d+)$/);
    if (lm) {
      grp = lm[1].toUpperCase();
      num = Number.parseInt(lm[2], 10);
    } else {
      const numOnly = upper.match(/(\d+)/);
      num = numOnly ? Number.parseInt(numOnly[1], 10) : 0;
    }
  }

  const code = grp !== '?' && grp !== 'Z' ? `${grp}${String(num).padStart(2, '0')}` : (String(name).trim().slice(0, 12) || 'SA');
  return {
    tableCode: code,
    tableGroup: grp === 'Z' ? '?' : grp,
    num,
    groupOrder: GROUP_ORDER[grp] ?? 9,
  };
}

function resolveRoomNumber(tableGroup: string, num: number, tableCode: string): number {
  if (tableGroup === 'D' && num >= 1 && num <= 8) {
    return num;
  }
  const existing = stableExtraRoomIds.get(tableCode);
  if (existing !== undefined) return existing;
  const assigned = nextExtraRoomId++;
  stableExtraRoomIds.set(tableCode, assigned);
  return assigned;
}

function normalizeDetailedCode(raw: unknown): string | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return null;
  if (s === 'B' || s === 'B6' || s === 'BP' || s === 'P' || s === 'P7' || s === 'PP' || s === 'T') {
    return s;
  }
  if (s.startsWith('B')) return 'B';
  if (s.startsWith('P')) return 'P';
  if (s.startsWith('T')) return 'T';
  return null;
}

function toBaseOutcome(detailed: string): OutcomeCode {
  if (detailed.startsWith('B')) return 'B';
  if (detailed.startsWith('P')) return 'P';
  return 'T';
}

function parseFormulaIdParam(raw: unknown): FormulaId {
  const parsed = Number.parseInt(String(raw ?? '1'), 10);
  if (parsed === 2 || parsed === 3) return parsed;
  return 1;
}

function applyLocalFormulasToRoom(
  item: NormalizedRoomResult,
  activeFormula: FormulaId = 1
): NormalizedRoomResult {
  const isShuffle =
    item.statusRoom === '0' ||
    Boolean(item.lobbyStatus && /สับไพ่|SHUFFLE/i.test(item.lobbyStatus));
  const rawInput =
    item.rawResults && item.rawResults.length > 0
      ? item.rawResults
      : item.outcomeHistory;

  const allFormulas = evaluateAllFormulas(rawInput, isShuffle);
  const formulaSignals: FormulaSignalSnapshot[] = FORMULA_IDS.map((f) =>
    toFormulaSignalSnapshot(allFormulas[f])
  );
  const activeRes = allFormulas[activeFormula] ?? allFormulas[1];

  return {
    ...item,
    statusRoom: activeRes.statusRoom,
    nextStep: activeRes.nextStep,
    nextStepLabel: activeRes.nextStepLabel,
    percenWin: activeRes.percenWin,
    tobCurrent: activeRes.tobCurrent,
    historyStatus: activeRes.historyStatus,
    historyGraph: activeRes.historyGraph,
    isHotRoom: activeRes.isHotRoom,
    formulaEnabled: true,
    formulaSignals,
  };
}

function normalizeIngestedTables(
  rawTables: RawIngestedTable[],
  pushedAtIso: string
): NormalizedRoomResult[] {
  const dedup = new Map<string, RawIngestedTable>();
  for (const t of rawTables) {
    if (!t || typeof t.name !== 'string' || !t.name.trim()) continue;
    const key = t.name.trim().toLowerCase();
    if (!dedup.has(key)) dedup.set(key, t);
  }

  const parsed = Array.from(dedup.values()).map((t) => {
    const cleanName = t.name.trim().replace(/\s+/g, ' ');
    const id = parseTableIdentity(cleanName);
    return { raw: t, cleanName, id };
  });

  parsed.sort(
    (a, b) =>
      a.id.groupOrder - b.id.groupOrder ||
      a.id.num - b.id.num ||
      a.cleanName.toLowerCase().localeCompare(b.cleanName.toLowerCase())
  );

  // Reserve 1..8 for D01..D08, and keep stable IDs >= 9 for C/A/M tables
  for (const item of parsed) {
    if (!(item.id.tableGroup === 'D' && item.id.num >= 1 && item.id.num <= 8)) {
      resolveRoomNumber(item.id.tableGroup, item.id.num, item.id.tableCode);
    }
  }

  return parsed.map(({ raw, cleanName, id }) => {
    const room = resolveRoomNumber(id.tableGroup, id.num, id.tableCode);
    const rawResults: string[] = [];
    const outcomeHistory: OutcomeCode[] = [];
    if (Array.isArray(raw.results)) {
      for (const r of raw.results) {
        const code = normalizeDetailedCode(r);
        if (!code) continue;
        rawResults.push(code);
        outcomeHistory.push(toBaseOutcome(code));
      }
    }

    const lobbyStatus =
      typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim() : null;
    const isShuffle = Boolean(lobbyStatus && /สับไพ่|SHUFFLE/i.test(lobbyStatus));
    const statusRoom: NormalizedRoomResult['statusRoom'] = isShuffle ? '0' : '1';
    const nextStepLabel: NormalizedRoomResult['nextStepLabel'] = isShuffle ? 'SHUFFLE' : 'WAIT';

    const cdRaw = raw.countdown;
    const timeleftSec =
      typeof cdRaw === 'number' && Number.isFinite(cdRaw) && cdRaw >= 0
        ? Math.min(60, Math.round(cdRaw))
        : null;

    const baseItem: NormalizedRoomResult = {
      provider: 'sa',
      room,
      tableCode: id.tableCode,
      tableGroup: id.tableGroup,
      tableLabel: cleanName,
      endpointPath: '/rm/lobby',
      statusRoom,
      lobbyStatus,
      nextStep: null,
      nextStepLabel,
      percenWin: 0,
      tobCurrent: 0,
      historyStatus: [],
      historyGraph: [],
      outcomeHistory,
      rawResults,
      formulaEnabled: true,
      lastRoundAt: pushedAtIso,
      roundDurationSec: 20,
      timeleftSec,
      isHotRoom: false,
      formulaSignals: [],
      httpStatus: 200,
      latencyMs: 0,
      fetchedAt: pushedAtIso,
      cacheHit: false,
      stale: false,
      hadFailPrefix: false,
      error: null,
      rawBodySnippet: '',
      rawJson: {
        name: cleanName,
        tableCode: id.tableCode,
        tableGroup: id.tableGroup,
        status: lobbyStatus,
        countdown: timeleftSec,
        results: rawResults,
        pushedAt: pushedAtIso,
      },
    };

    return applyLocalFormulasToRoom(baseItem, 1);
  });
}

function loadLobbySnapshot(): LobbySnapshotState {
  try {
    if (fs.existsSync(LOBBY_SNAPSHOT_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LOBBY_SNAPSHOT_PATH, 'utf8')) as Partial<LobbySnapshotState>;
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      for (const it of items) {
        if (it.tableCode && !(it.tableGroup === 'D' && it.room >= 1 && it.room <= 8)) {
          stableExtraRoomIds.set(it.tableCode, it.room);
          nextExtraRoomId = Math.max(nextExtraRoomId, it.room + 1);
        }
      }
      return {
        lastIngestedAt: typeof parsed.lastIngestedAt === 'string' ? parsed.lastIngestedAt : null,
        lastIngestedMs: typeof parsed.lastIngestedMs === 'number' ? parsed.lastIngestedMs : 0,
        sourceUrl: typeof parsed.sourceUrl === 'string' ? parsed.sourceUrl : null,
        sourceMode: parsed.sourceMode ?? null,
        pushCount: typeof parsed.pushCount === 'number' ? parsed.pushCount : 0,
        items,
      };
    }
  } catch {
    // Fallback to clean empty snapshot
  }
  return {
    lastIngestedAt: null,
    lastIngestedMs: 0,
    sourceUrl: null,
    sourceMode: null,
    pushCount: 0,
    items: [],
  };
}

let lobbySnapshot: LobbySnapshotState = loadLobbySnapshot();
let snapshotSaveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSaveLobbySnapshot() {
  if (snapshotSaveTimer) return;
  snapshotSaveTimer = setTimeout(() => {
    snapshotSaveTimer = null;
    try {
      fs.writeFileSync(LOBBY_SNAPSHOT_PATH, JSON.stringify(lobbySnapshot), 'utf8');
    } catch {
      // Ignore read-only errors
    }
  }, 1500);
}

// --- Real Outcome & Shoe Hand Count Tracker (Phase 1 compatible, no formula needed) ---
interface LobbyShoeEntry {
  shoeNo: number;
  startedAt: string;
  endedAt: string;
  handCount: number;
  bCount: number;
  pCount: number;
  tCount: number;
  outcomesPrefix: OutcomeCode[];
  finished: boolean;
}

interface LobbyRoomShoeRecord {
  tableCode: string;
  room: number;
  tableLabel: string;
  totalHands: number;
  totalB: number;
  totalP: number;
  totalT: number;
  shoes: LobbyShoeEntry[];
  lastOutcomes: OutcomeCode[];
  updatedAt: string;
}

interface LobbyShoeStore {
  trackingStartedAt: string;
  lastUpdatedAt: string | null;
  rooms: Record<string, LobbyRoomShoeRecord>;
}

function loadLobbyShoes(): LobbyShoeStore {
  const nowIso = new Date().toISOString();
  try {
    if (fs.existsSync(LOBBY_SHOES_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LOBBY_SHOES_PATH, 'utf8')) as Partial<LobbyShoeStore>;
      if (parsed && parsed.rooms && typeof parsed.rooms === 'object') {
        return {
          trackingStartedAt:
            typeof parsed.trackingStartedAt === 'string' ? parsed.trackingStartedAt : nowIso,
          lastUpdatedAt:
            typeof parsed.lastUpdatedAt === 'string' ? parsed.lastUpdatedAt : null,
          rooms: parsed.rooms as Record<string, LobbyRoomShoeRecord>,
        };
      }
    }
  } catch {
    // Ignore parse error
  }
  return { trackingStartedAt: nowIso, lastUpdatedAt: null, rooms: {} };
}

let lobbyShoeStore: LobbyShoeStore = loadLobbyShoes();
let shoeSaveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSaveLobbyShoes() {
  if (shoeSaveTimer) return;
  shoeSaveTimer = setTimeout(() => {
    shoeSaveTimer = null;
    try {
      fs.writeFileSync(LOBBY_SHOES_PATH, JSON.stringify(lobbyShoeStore), 'utf8');
    } catch {
      // Ignore read-only errors
    }
  }, 1500);
}

function isSameShoeOutcomePrefix(prev: OutcomeCode[], cur: OutcomeCode[]): boolean {
  if (prev.length === 0 || cur.length < prev.length) return false;
  const checkLen = Math.min(6, prev.length);
  for (let i = 0; i < checkLen; i++) {
    if (prev[i] !== cur[i]) return false;
  }
  return true;
}

function recordIngestedShoes(items: NormalizedRoomResult[]) {
  const nowIso = new Date().toISOString();
  let dirty = false;

  for (const item of items) {
    if (item.outcomeHistory.length === 0) continue;
    const key = item.tableCode || `R${item.room}`;
    let rec = lobbyShoeStore.rooms[key];
    const cur = item.outcomeHistory;
    const bCount = cur.filter((x) => x === 'B').length;
    const pCount = cur.filter((x) => x === 'P').length;
    const tCount = cur.filter((x) => x === 'T').length;

    if (!rec) {
      rec = {
        tableCode: key,
        room: item.room,
        tableLabel: item.tableLabel,
        totalHands: cur.length,
        totalB: bCount,
        totalP: pCount,
        totalT: tCount,
        shoes: [
          {
            shoeNo: 1,
            startedAt: nowIso,
            endedAt: nowIso,
            handCount: cur.length,
            bCount,
            pCount,
            tCount,
            outcomesPrefix: cur.slice(0, 6),
            finished: item.statusRoom === '0',
          },
        ],
        lastOutcomes: [...cur],
        updatedAt: nowIso,
      };
      lobbyShoeStore.rooms[key] = rec;
      dirty = true;
      continue;
    }

    rec.room = item.room;
    rec.tableLabel = item.tableLabel;
    const prev = rec.lastOutcomes;

    if (isSameShoeOutcomePrefix(prev, cur)) {
      const active = rec.shoes[rec.shoes.length - 1];
      if (cur.length > prev.length) {
        const added = cur.slice(prev.length);
        rec.totalHands += added.length;
        rec.totalB += added.filter((x) => x === 'B').length;
        rec.totalP += added.filter((x) => x === 'P').length;
        rec.totalT += added.filter((x) => x === 'T').length;
        dirty = true;
      }
      if (active) {
        active.handCount = cur.length;
        active.bCount = bCount;
        active.pCount = pCount;
        active.tCount = tCount;
        active.endedAt = nowIso;
        if (item.statusRoom === '0') active.finished = true;
      }
      rec.lastOutcomes = [...cur];
      rec.updatedAt = nowIso;
    } else if (cur.length < prev.length || !isSameShoeOutcomePrefix(prev, cur)) {
      // New shoe started
      const lastShoe = rec.shoes[rec.shoes.length - 1];
      if (lastShoe) {
        lastShoe.finished = true;
        lastShoe.endedAt = nowIso;
      }
      const nextNo = (lastShoe?.shoeNo ?? rec.shoes.length) + 1;
      rec.shoes.push({
        shoeNo: nextNo,
        startedAt: nowIso,
        endedAt: nowIso,
        handCount: cur.length,
        bCount,
        pCount,
        tCount,
        outcomesPrefix: cur.slice(0, 6),
        finished: item.statusRoom === '0',
      });
      if (rec.shoes.length > 300) rec.shoes.shift();
      rec.totalHands += cur.length;
      rec.totalB += bCount;
      rec.totalP += pCount;
      rec.totalT += tCount;
      rec.lastOutcomes = [...cur];
      rec.updatedAt = nowIso;
      dirty = true;
    }
  }

  if (dirty) {
    lobbyShoeStore.lastUpdatedAt = nowIso;
    scheduleSaveLobbyShoes();
  }
}

// --- Per-Formula Cumulative Streak History Store (Formulas 1, 2, 3) ---
const STREAK_HISTORY_PATH = path.resolve(__dirname, '.streak-history.json');
const STREAK_RULE_VERSION = 3;

interface FormulaStreakShoe {
  shoeNo: number;
  startedAt: string;
  endedAt: string;
  steps: string;
  handCount: number;
  finished: boolean;
}

interface FormulaStreakRoomRecord {
  key: string;
  provider: ProviderId;
  room: number;
  tableCode: string;
  tableLabel: string;
  formula: FormulaId;
  startedAt: string;
  updatedAt: string;
  shoeCount: number;
  totalHands: number;
  totalWins: number;
  totalLosses: number;
  totalTies: number;
  maxWinStreak: number;
  maxLossStreak: number;
  maxAltStreak: number;
  currentType: 'win' | 'loss' | 'none';
  currentLength: number;
  currentAltLength: number;
  winRunCounts: Record<string, number>;
  lossRunCounts: Record<string, number>;
  altRunCounts: Record<string, number>;
  lastShoeSeq: Array<'W' | 'L' | '-'>;
  recentSteps: Array<'W' | 'L' | '-'>;
  shoes: FormulaStreakShoe[];
}

interface FormulaStreakStore {
  ruleVersion: number;
  trackingStartedAt: string;
  lastUpdatedAt: string | null;
  rooms: Record<string, FormulaStreakRoomRecord>;
}

function buildAlignedFormulaSequenceServer(
  outcomeHistory: OutcomeCode[],
  historyGraph: number[]
): Array<'W' | 'L' | '-'> {
  if (!Array.isArray(outcomeHistory) || outcomeHistory.length === 0) {
    return (historyGraph ?? []).map((v) => (v === 1 ? 'W' : 'L'));
  }
  const seq: Array<'W' | 'L' | '-'> = [];
  let gIdx = 0;
  let bpSeen = 0;

  for (let i = 0; i < outcomeHistory.length; i++) {
    const o = outcomeHistory[i];
    if (o === 'T') {
      if (bpSeen >= 6) {
        seq.push('-');
      }
      continue;
    }
    bpSeen++;
    if (bpSeen <= 6) continue;
    if (gIdx < historyGraph.length) {
      seq.push(historyGraph[gIdx] === 1 ? 'W' : 'L');
      gIdx++;
    }
  }

  while (gIdx < historyGraph.length) {
    seq.push(historyGraph[gIdx] === 1 ? 'W' : 'L');
    gIdx++;
  }
  return seq;
}

function loadStreakStore(): FormulaStreakStore {
  const nowIso = new Date().toISOString();
  const defaults: FormulaStreakStore = {
    ruleVersion: STREAK_RULE_VERSION,
    trackingStartedAt: nowIso,
    lastUpdatedAt: null,
    rooms: {},
  };
  try {
    if (fs.existsSync(STREAK_HISTORY_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STREAK_HISTORY_PATH, 'utf8')) as Partial<FormulaStreakStore>;
      if (raw.ruleVersion !== STREAK_RULE_VERSION) return defaults;
      const rooms: Record<string, FormulaStreakRoomRecord> = {};
      if (raw.rooms && typeof raw.rooms === 'object') {
        for (const [k, rec] of Object.entries(raw.rooms)) {
          if (!rec || typeof rec !== 'object') continue;
          if (rec.formula !== 1 && rec.formula !== 2 && rec.formula !== 3) continue;
          rooms[k] = rec as FormulaStreakRoomRecord;
        }
      }
      return {
        ruleVersion: STREAK_RULE_VERSION,
        trackingStartedAt: typeof raw.trackingStartedAt === 'string' ? raw.trackingStartedAt : nowIso,
        lastUpdatedAt: typeof raw.lastUpdatedAt === 'string' ? raw.lastUpdatedAt : null,
        rooms,
      };
    }
  } catch {
    // Ignore read/parse errors
  }
  return defaults;
}

let streakStore: FormulaStreakStore = loadStreakStore();
let streakFlushTimer: ReturnType<typeof setTimeout> | null = null;
let backgroundFormulaTimer: ReturnType<typeof setInterval> | null = null;

function scheduleSaveStreakStore() {
  if (streakFlushTimer) return;
  streakFlushTimer = setTimeout(() => {
    streakFlushTimer = null;
    try {
      fs.writeFileSync(STREAK_HISTORY_PATH, JSON.stringify(streakStore), 'utf8');
    } catch {
      // Ignore read-only errors
    }
  }, 1500);
}

function appendAlignedStepServer(rec: FormulaStreakRoomRecord, step: 'W' | 'L' | '-') {
  if (step === '-') {
    rec.totalTies++;
    rec.recentSteps.push(step);
    if (rec.recentSteps.length > 180) rec.recentSteps.shift();
    return;
  }

  const outcome: 'win' | 'loss' = step === 'W' ? 'win' : 'loss';
  const prevOutcome = rec.currentType;
  rec.totalHands++;
  if (outcome === 'win') rec.totalWins++;
  else rec.totalLosses++;

  rec.recentSteps.push(step);
  if (rec.recentSteps.length > 180) rec.recentSteps.shift();

  if (prevOutcome === 'none') {
    rec.currentAltLength = 1;
  } else if (prevOutcome !== outcome) {
    rec.currentAltLength = (rec.currentAltLength || 1) + 1;
    if (rec.currentAltLength >= 2 && rec.currentAltLength > rec.maxAltStreak) {
      rec.maxAltStreak = rec.currentAltLength;
    }
  } else {
    if (rec.currentAltLength >= 2) {
      const ak = String(rec.currentAltLength);
      rec.altRunCounts[ak] = (rec.altRunCounts[ak] ?? 0) + 1;
    }
    rec.currentAltLength = 1;
  }

  if (rec.currentType === outcome) {
    rec.currentLength++;
  } else {
    if (rec.currentType === 'win' && rec.currentLength > 0) {
      const k = String(rec.currentLength);
      rec.winRunCounts[k] = (rec.winRunCounts[k] ?? 0) + 1;
    } else if (rec.currentType === 'loss' && rec.currentLength > 0) {
      const k = String(rec.currentLength);
      rec.lossRunCounts[k] = (rec.lossRunCounts[k] ?? 0) + 1;
    }
    rec.currentType = outcome;
    rec.currentLength = 1;
  }

  if (outcome === 'win' && rec.currentLength > rec.maxWinStreak) {
    rec.maxWinStreak = rec.currentLength;
  }
  if (outcome === 'loss' && rec.currentLength > rec.maxLossStreak) {
    rec.maxLossStreak = rec.currentLength;
  }
}

function isSameShoeSequenceServer(prev: Array<'W' | 'L' | '-'>, cur: Array<'W' | 'L' | '-'>): boolean {
  if (prev.length === 0 || cur.length < prev.length) return false;
  const checkLen = Math.min(6, prev.length);
  for (let i = 0; i < checkLen; i++) {
    if (prev[i] !== cur[i]) return false;
  }
  return true;
}

function recordFormulaStreaks(items: NormalizedRoomResult[]) {
  if (!Array.isArray(items) || items.length === 0) return;
  let dirty = false;
  const nowIso = new Date().toISOString();

  for (const baseItem of items) {
    if (baseItem.outcomeHistory.length === 0) continue;
    const evaluated = applyLocalFormulasToRoom(baseItem, 1);
    const tableCode = evaluated.tableCode || `R${evaluated.room}`;

    for (const f of FORMULA_IDS) {
      const snap = evaluated.formulaSignals?.find((s) => s.formula === f);
      if (!snap || snap.historyGraph.length === 0) continue;

      const curSeq = buildAlignedFormulaSequenceServer(evaluated.outcomeHistory, snap.historyGraph);
      if (curSeq.length === 0) continue;

      const key = `sa:${tableCode}:f${f}`;
      let rec = streakStore.rooms[key];
      const curHandCount = evaluated.outcomeHistory.length;

      if (!rec) {
        rec = {
          key,
          provider: 'sa',
          room: evaluated.room,
          tableCode,
          tableLabel: evaluated.tableLabel,
          formula: f,
          startedAt: nowIso,
          updatedAt: nowIso,
          shoeCount: 1,
          totalHands: 0,
          totalWins: 0,
          totalLosses: 0,
          totalTies: 0,
          maxWinStreak: 0,
          maxLossStreak: 0,
          maxAltStreak: 0,
          currentType: 'none',
          currentLength: 0,
          currentAltLength: 0,
          winRunCounts: {},
          lossRunCounts: {},
          altRunCounts: {},
          lastShoeSeq: [],
          recentSteps: [],
          shoes: [],
        };
        streakStore.rooms[key] = rec;
      }

      rec.room = evaluated.room;
      rec.tableLabel = evaluated.tableLabel;
      const prevSeq = rec.lastShoeSeq;
      let newSteps: Array<'W' | 'L' | '-'> = [];
      let isNewShoe = false;

      if (prevSeq.length === 0) {
        newSteps = curSeq;
      } else if (isSameShoeSequenceServer(prevSeq, curSeq)) {
        if (curSeq.length > prevSeq.length) {
          newSteps = curSeq.slice(prevSeq.length);
        }
      } else {
        isNewShoe = true;
        if (rec.shoes.length > 0) {
          rec.shoes[rec.shoes.length - 1].finished = true;
          rec.shoes[rec.shoes.length - 1].endedAt = nowIso;
        }
        rec.shoeCount += 1;
        newSteps = curSeq;
      }

      const curStepsStr = curSeq.join('');
      if (isNewShoe || rec.shoes.length === 0) {
        rec.shoes.push({
          shoeNo: rec.shoeCount,
          startedAt: nowIso,
          endedAt: nowIso,
          steps: curStepsStr,
          handCount: curHandCount,
          finished: evaluated.statusRoom === '0',
        });
        if (rec.shoes.length > 300) rec.shoes.shift();
        dirty = true;
      } else {
        const activeShoe = rec.shoes[rec.shoes.length - 1];
        if (activeShoe.steps !== curStepsStr || activeShoe.handCount < curHandCount) {
          activeShoe.steps = curStepsStr;
          activeShoe.handCount = Math.max(activeShoe.handCount, curHandCount);
          activeShoe.endedAt = nowIso;
          if (evaluated.statusRoom === '0') activeShoe.finished = true;
          dirty = true;
        }
      }

      if (newSteps.length > 0) {
        for (const step of newSteps) {
          appendAlignedStepServer(rec, step);
        }
        rec.lastShoeSeq = curSeq;
        rec.updatedAt = nowIso;
        streakStore.lastUpdatedAt = nowIso;
        dirty = true;
      } else if (prevSeq.length !== curSeq.length) {
        rec.lastShoeSeq = curSeq;
        dirty = true;
      }
    }
  }

  if (dirty) {
    scheduleSaveStreakStore();
  }
}

function computeRunStatsWithActive(completedCounts: Record<string, number>, activeLength: number) {
  const dist: Record<number, number> = {};
  let totalRuns = 0;
  let totalLen = 0;
  for (const [lenStr, count] of Object.entries(completedCounts)) {
    const len = Number(lenStr);
    if (!Number.isFinite(len) || len <= 0 || count <= 0) continue;
    dist[len] = (dist[len] ?? 0) + count;
    totalRuns += count;
    totalLen += len * count;
  }
  if (activeLength > 0) {
    dist[activeLength] = (dist[activeLength] ?? 0) + 1;
    totalRuns += 1;
    totalLen += activeLength;
  }
  return {
    avg: totalRuns > 0 ? Number((totalLen / totalRuns).toFixed(2)) : 0,
    distribution: dist,
  };
}

function runBackgroundFormulaMaintenance() {
  if (lobbySnapshot.items.length === 0) return;
  lobbySnapshot.items = lobbySnapshot.items.map((item) => applyLocalFormulasToRoom(item, 1));
  recordFormulaStreaks(lobbySnapshot.items);
}

function startFormulaBackgroundJob() {
  runBackgroundFormulaMaintenance();
  if (backgroundFormulaTimer) clearInterval(backgroundFormulaTimer);
  backgroundFormulaTimer = setInterval(runBackgroundFormulaMaintenance, 2000);
}

function getIngestStatus(): LobbyIngestStatus {
  const now = Date.now();
  const ageMs = lobbySnapshot.lastIngestedMs > 0 ? Math.max(0, now - lobbySnapshot.lastIngestedMs) : null;
  const ageSec = ageMs !== null ? Math.floor(ageMs / 1000) : null;
  const stale = lobbySnapshot.lastIngestedMs === 0 || (ageMs !== null && ageMs > STALE_AFTER_MS);
  const connected = lobbySnapshot.lastIngestedMs > 0 && !stale;

  return {
    connected,
    stale,
    lastIngestedAt: lobbySnapshot.lastIngestedAt,
    ageSec,
    sourceUrl: lobbySnapshot.sourceUrl,
    sourceMode: lobbySnapshot.sourceMode,
    pushCount: lobbySnapshot.pushCount,
    totalTables: lobbySnapshot.items.length,
    phase: 2,
    formulaEnabled: true,
  };
}

function getCurrentLobbyItems(activeFormula: FormulaId = 1): NormalizedRoomResult[] {
  const status = getIngestStatus();
  if (lobbySnapshot.items.length === 0) return [];
  return lobbySnapshot.items.map((item) => {
    const computed = applyLocalFormulasToRoom(item, activeFormula);
    return {
      ...computed,
      stale: status.stale,
    };
  });
}

// --- SA Gaming Direct Web Proxy, Multi-Hop Redirect Resolver & Captcha Bridge ---
interface SaTrialSession {
  cookies: Map<string, string>;
  createdAt: number;
}
const saTrialSessions = new Map<string, SaTrialSession>();

interface DomainStoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  hostOnly: boolean;
}

interface SaProxyJarSession {
  cookies: Map<string, DomainStoredCookie>;
  createdAt: number;
}

const saProxySessions = new Map<string, SaProxyJarSession>();

const SA_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: '*/*',
  'Accept-Language': 'th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7',
};

function mergeSetCookies(jar: Map<string, string>, headers: Headers) {
  const setCookies =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : headers.get('set-cookie')
      ? [headers.get('set-cookie') as string]
      : [];
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eq = firstPart.indexOf('=');
    if (eq <= 0) continue;
    const name = firstPart.slice(0, eq).trim();
    const val = firstPart.slice(eq + 1).trim();
    if (val) jar.set(name, val);
  }
}

function serializeCookieJar(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function parseReqCookies(headerVal: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headerVal) return out;
  for (const part of headerVal.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function cleanupExpiredProxySessions() {
  const now = Date.now();
  const cutoff = now - 60 * 60_000;
  for (const [k, v] of saProxySessions.entries()) {
    if (v.createdAt < cutoff) saProxySessions.delete(k);
  }
}

function getOrCreateSaProxySessionById(
  explicitSid?: string,
  req?: Request,
  res?: Response
): { sid: string; jar: Map<string, DomainStoredCookie> } {
  cleanupExpiredProxySessions();
  const now = Date.now();

  if (explicitSid && /^[a-zA-Z0-9_-]{8,64}$/.test(explicitSid)) {
    let existing = saProxySessions.get(explicitSid);
    if (!existing) {
      existing = { cookies: new Map(), createdAt: now };
      saProxySessions.set(explicitSid, existing);
    }
    return { sid: explicitSid, jar: existing.cookies };
  }

  const parsed = req ? parseReqCookies(req.headers.cookie) : {};
  let sid = parsed.sa_web_sid || '';
  if (!sid || !saProxySessions.has(sid)) {
    sid = crypto.randomUUID();
    saProxySessions.set(sid, { cookies: new Map(), createdAt: now });
    if (res) {
      const proto = req
        ? String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
            .split(',')[0]
            .trim()
        : 'http';
      const sameSite = proto === 'https' ? 'SameSite=None; Secure' : 'SameSite=Lax';
      res.setHeader(
        'Set-Cookie',
        `sa_web_sid=${encodeURIComponent(sid)}; Path=/; ${sameSite}; HttpOnly`
      );
    }
  }
  return { sid, jar: saProxySessions.get(sid)!.cookies };
}

function storeDomainCookies(
  jar: Map<string, DomainStoredCookie>,
  urlObj: URL,
  headers: Headers
) {
  const setCookies =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : headers.get('set-cookie')
      ? [headers.get('set-cookie') as string]
      : [];

  for (const raw of setCookies) {
    const parts = raw.split(';').map((p) => p.trim());
    const nameVal = parts[0] || '';
    const eq = nameVal.indexOf('=');
    if (eq <= 0) continue;
    const name = nameVal.slice(0, eq).trim();
    const value = nameVal.slice(eq + 1).trim();

    let domain = urlObj.hostname.toLowerCase();
    let hostOnly = true;
    let cookiePath = '/';
    let expired = !value;

    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i];
      const aEq = attr.indexOf('=');
      const aKey = (aEq >= 0 ? attr.slice(0, aEq) : attr).trim().toLowerCase();
      const aVal = aEq >= 0 ? attr.slice(aEq + 1).trim() : '';
      if (aKey === 'domain' && aVal) {
        domain = aVal.replace(/^\.+/, '').toLowerCase();
        hostOnly = false;
      } else if (aKey === 'path' && aVal) {
        cookiePath = aVal.startsWith('/') ? aVal : '/';
      } else if (aKey === 'max-age') {
        const n = Number.parseInt(aVal, 10);
        if (Number.isFinite(n) && n <= 0) expired = true;
      } else if (aKey === 'expires' && aVal) {
        const ts = Date.parse(aVal);
        if (Number.isFinite(ts) && ts <= Date.now()) expired = true;
      }
    }

    const storeKey = `${domain}|${cookiePath}|${name}`;
    if (expired) {
      jar.delete(storeKey);
    } else {
      jar.set(storeKey, { name, value, domain, path: cookiePath, hostOnly });
    }
  }
}

function buildCookieHeaderForUrl(
  jar: Map<string, DomainStoredCookie>,
  urlObj: URL
): string {
  const host = urlObj.hostname.toLowerCase();
  const reqPath = urlObj.pathname || '/';
  const matched: DomainStoredCookie[] = [];

  for (const c of jar.values()) {
    const domainMatch = c.hostOnly
      ? host === c.domain
      : host === c.domain || host.endsWith(`.${c.domain}`);
    if (!domainMatch) continue;
    if (!reqPath.startsWith(c.path)) continue;
    matched.push(c);
  }
  matched.sort((a, b) => b.path.length - a.path.length);
  return matched.map((c) => `${c.name}=${c.value}`).join('; ');
}

function isLabGlobalLobbyHost(hostname: string): boolean {
  return /(^|\.)labglobalplus\.com$/i.test(hostname);
}

function isSaGamingHost(hostname: string): boolean {
  return /(^|\.)sagaming\.com$/i.test(hostname);
}

function rewriteSaWebHtml(html: string, sid: string): string {
  const basePrefix = `/sa-s/${sid}`;
  const hopPrefix = `/sa-hop/${sid}`;

  // Strip restrictive CSP meta tags if any
  let out = html.replace(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/gi, '');

  // Rewrite root-relative element attributes (/...) -> /sa-s/<sid>/... (preserving // protocol-relative URLs)
  out = out.replace(
    /(\b(?:src|href|action|poster|data-src)\s*=\s*["'])\/(?!\/|sa-web\/|sa-s\/|sa-hop|rm\/|api\/)/gi,
    `$1${basePrefix}/`
  );

  // Rewrite common root-relative JS string URLs in inline scripts
  out = out.replace(
    /(['"`])\/(trial|BotDetectCaptcha\.ashx|dist\/|js\/|lib\/|img\/|events|press|favicon\.ico)/g,
    `$1${basePrefix}/$2`
  );

  const headHookScript = `<base href="${basePrefix}/">
<script>
(function () {
  'use strict';
  if (window.__siriSaWebHooked) return;
  window.__siriSaWebHooked = true;
  var BASE_PREFIX = ${JSON.stringify(basePrefix)};
  var HOP_PREFIX = ${JSON.stringify(hopPrefix)};

  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ __siriStage: 'trial', url: window.location.href }, '*');
    }
  } catch (e) {}

  function rewriteSaUrl(raw) {
    if (typeof raw !== 'string') return raw;
    var s = raw.trim();
    if (!s) return raw;
    if (s.indexOf('data:') === 0 || s.indexOf('blob:') === 0 || s.indexOf('javascript:') === 0) return raw;
    if (/^\\/sa-(?:web|s|hop)|^\\/rm(?:\\/|\\?|$)|^\\/api\\//.test(s)) return s;
    if (s.indexOf('../trial') === 0) {
      return BASE_PREFIX + '/' + s.slice(3);
    }
    if (s.indexOf('/') === 0 && s.indexOf('//') !== 0) {
      return BASE_PREFIX + s;
    }
    try {
      var u = new URL(s, 'https://www.sagaming.com/trial?game=baccarat');
      if (/(^|\\.)sagaming\\.com$/i.test(u.hostname)) {
        return BASE_PREFIX + u.pathname + u.search + u.hash;
      }
      if (/\\.labglobalplus\\.com$/i.test(u.hostname) && u.pathname.indexOf('/rm') === 0) {
        return u.pathname + u.search + u.hash;
      }
    } catch (e) {}
    return raw;
  }

  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      if (typeof input === 'string') {
        input = rewriteSaUrl(input);
      }
      return origFetch.call(this, input, init);
    };
  }

  if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
    var origXhrOpen = window.XMLHttpRequest.prototype.open;
    window.XMLHttpRequest.prototype.open = function (method, url) {
      if (typeof url === 'string') {
        arguments[1] = rewriteSaUrl(url);
      }
      return origXhrOpen.apply(this, arguments);
    };
  }

  function navigateFromWindowOpen(rawUrl) {
    if (!rawUrl) return;
    var s = String(rawUrl).trim();
    if (!s || s === 'about:blank') return;

    var resolved = s;
    try {
      var u = new URL(s, 'https://www.sagaming.com/trial?game=baccarat');
      if (u.origin === window.location.origin && !/^\\/(?:sa-web|sa-s|sa-hop|rm|api)\\b/.test(u.pathname)) {
        resolved = 'https://www.sagaming.com' + u.pathname + u.search + u.hash;
      } else {
        resolved = u.href;
      }
    } catch (e) {}

    try {
      var parsed = new URL(resolved, 'https://www.sagaming.com');
      if (/(^|\\.)labglobalplus\\.com$/i.test(parsed.hostname) && parsed.pathname.indexOf('/rm') === 0) {
        var rmDest = parsed.pathname + parsed.search + parsed.hash;
        try { window.parent.postMessage({ __siriStage: 'game', url: rmDest }, '*'); } catch (e) {}
        window.location.href = rmDest;
        return;
      }
      if (/(^|\\.)sagaming\\.com$/i.test(parsed.hostname)) {
        window.location.href = BASE_PREFIX + parsed.pathname + parsed.search + parsed.hash;
        return;
      }
    } catch (e) {}

    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ __siriStage: 'hop', url: resolved }, '*');
      }
    } catch (e) {}
    window.location.href = HOP_PREFIX + '?url=' + encodeURIComponent(resolved);
  }

  window.open = function (url) {
    if (url && String(url).trim() && String(url) !== 'about:blank') {
      navigateFromWindowOpen(url);
    }
    var locObj = {
      _href: '',
      assign: function (u) { navigateFromWindowOpen(u); },
      replace: function (u) { navigateFromWindowOpen(u); }
    };
    Object.defineProperty(locObj, 'href', {
      get: function () { return this._href; },
      set: function (v) { this._href = v; navigateFromWindowOpen(v); }
    });
    var mockWin = {
      closed: false,
      opener: window,
      focus: function () {},
      blur: function () {},
      close: function () {},
      resizeTo: function () {},
      moveTo: function () {}
    };
    Object.defineProperty(mockWin, 'location', {
      configurable: true,
      get: function () { return locObj; },
      set: function (v) { navigateFromWindowOpen(v); }
    });
    return mockWin;
  };

  window.addEventListener('DOMContentLoaded', function () {
    setTimeout(function () {
      try {
        var inp = document.getElementById('CaptchaCode') || document.getElementById('captchadisplay');
        if (inp && typeof inp.scrollIntoView === 'function') {
          inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } catch (e) {}
    }, 350);
  });
})();
</script>`;

  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, (m) => `${m}\n${headHookScript}`);
  } else {
    out = `${headHookScript}\n${out}`;
  }
  return out;
}

function findJsExprEnd(code: string, start: number): number {
  let i = start;
  const len = code.length;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  const tplStack: number[] = [];
  let inTemplateText = false;

  while (i < len) {
    const ch = code[i];

    if (inTemplateText) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplateText = false;
        i++;
        continue;
      }
      if (ch === '$' && code[i + 1] === '{') {
        tplStack.push(brace);
        brace++;
        inTemplateText = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const q = ch;
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === q) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === '`') {
      inTemplateText = true;
      i++;
      continue;
    }

    if (ch === '/' && code[i + 1] === '/') {
      if (paren === 0 && bracket === 0 && brace === 0 && tplStack.length === 0) {
        return i;
      }
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    if (ch === '(') {
      paren++;
      i++;
      continue;
    }
    if (ch === ')') {
      if (paren === 0 && bracket === 0 && brace === 0 && tplStack.length === 0) return i;
      if (paren > 0) paren--;
      i++;
      continue;
    }
    if (ch === '[') {
      bracket++;
      i++;
      continue;
    }
    if (ch === ']') {
      if (paren === 0 && bracket === 0 && brace === 0 && tplStack.length === 0) return i;
      if (bracket > 0) bracket--;
      i++;
      continue;
    }
    if (ch === '{') {
      brace++;
      i++;
      continue;
    }
    if (ch === '}') {
      if (tplStack.length > 0 && brace - 1 === tplStack[tplStack.length - 1]) {
        tplStack.pop();
        brace--;
        inTemplateText = true;
        i++;
        continue;
      }
      if (paren === 0 && bracket === 0 && brace === 0 && tplStack.length === 0) return i;
      if (brace > 0) brace--;
      i++;
      continue;
    }

    if (paren === 0 && bracket === 0 && brace === 0 && tplStack.length === 0) {
      if (ch === ';' || ch === ',') return i;
      if (ch === '\n' || ch === '\r') {
        const soFar = code.slice(start, i).trimEnd();
        if (soFar.length > 0) {
          const lastCh = soFar[soFar.length - 1];
          const continuesLine = '+-*/%?:=&|^<>.(['.includes(lastCh);
          if (!continuesLine) {
            let j = i + 1;
            while (j < len && (code[j] === ' ' || code[j] === '\t' || code[j] === '\r' || code[j] === '\n')) {
              j++;
            }
            const nextCh = code[j] || '';
            if (!'.+?:['.includes(nextCh)) {
              return i;
            }
          }
        }
      }
    }

    i++;
  }

  return len;
}

function rewriteHopJs(code: string): string {
  const len = code.length;
  let out = '';
  let i = 0;
  let brace = 0;
  const tplStack: number[] = [];
  let inTemplateText = false;

  while (i < len) {
    const ch = code[i];

    if (inTemplateText) {
      if (ch === '\\' && i + 1 < len) {
        out += code.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '`') {
        out += ch;
        inTemplateText = false;
        i++;
        continue;
      }
      if (ch === '$' && code[i + 1] === '{') {
        tplStack.push(brace);
        brace++;
        inTemplateText = false;
        out += '${';
        i += 2;
        continue;
      }
      out += ch;
      i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const q = ch;
      const sStart = i;
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === q) {
          i++;
          break;
        }
        i++;
      }
      out += code.slice(sStart, i);
      continue;
    }

    if (ch === '`') {
      inTemplateText = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && code[i + 1] === '/') {
      const cStart = i;
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      out += code.slice(cStart, i);
      continue;
    }

    if (ch === '/' && code[i + 1] === '*') {
      const cStart = i;
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      out += code.slice(cStart, i);
      continue;
    }

    if (ch === '{') {
      brace++;
      out += ch;
      i++;
      continue;
    }
    if (ch === '}') {
      if (tplStack.length > 0 && brace - 1 === tplStack[tplStack.length - 1]) {
        tplStack.pop();
        brace--;
        inTemplateText = true;
        out += ch;
        i++;
        continue;
      }
      if (brace > 0) brace--;
      out += ch;
      i++;
      continue;
    }

    const prevCh = i > 0 ? code[i - 1] : '';
    const atIdentBoundary = !prevCh || !/[A-Za-z0-9_$.]/.test(prevCh);
    if (atIdentBoundary && (ch === 'w' || ch === 's' || ch === 't' || ch === 'p' || ch === 'l')) {
      const rest = code.slice(i);

      const callMatch = rest.match(/^(?:(?:window|self|top|parent)\.)?location\.(?:replace|assign)\s*\(/);
      if (callMatch) {
        out += 'window.__siriNav(';
        i += callMatch[0].length;
        continue;
      }

      const assignMatch = rest.match(/^(?:(?:window|self|top|parent)\.)?location(?:\.href)?\s*=(?!=)/);
      if (assignMatch) {
        const rhsStart = i + assignMatch[0].length;
        const rhsEnd = findJsExprEnd(code, rhsStart);
        const expr = code.slice(rhsStart, rhsEnd).trim();
        if (expr) {
          out += `window.__siriNav(${expr})`;
          i = rhsEnd;
          continue;
        }
      }

      const topMatch = rest.match(/^window\.top(?![A-Za-z0-9_$])/);
      if (topMatch) {
        out += 'window.self';
        i += topMatch[0].length;
        continue;
      }

      const topLocMatch = rest.match(/^(?:top|parent)\.location(?![A-Za-z0-9_$])/);
      if (topLocMatch) {
        out += 'window.location';
        i += topLocMatch[0].length;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

function rewriteSaHopHtml(html: string, baseUrl: URL, sid: string): string {
  const hopPrefix = `/sa-hop/${sid}`;
  const assetPrefix = `/sa-hop-asset/${sid}`;
  const saPrefix = `/sa-s/${sid}`;

  let out = html.replace(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/gi, '');

  const resolveAttr = (raw: string): string => {
    const trimmed = raw.trim();
    if (
      !trimmed ||
      trimmed.startsWith('data:') ||
      trimmed.startsWith('blob:') ||
      trimmed.startsWith('javascript:') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('/sa-hop') ||
      /^\/rm(?:\/|\?|$)/.test(trimmed)
    ) {
      return raw;
    }
    try {
      const abs = new URL(trimmed, baseUrl);
      if (isLabGlobalLobbyHost(abs.hostname) && abs.pathname.startsWith('/rm')) {
        return abs.pathname + abs.search + abs.hash;
      }
      return `${assetPrefix}?url=${encodeURIComponent(abs.href)}`;
    } catch {
      return raw;
    }
  };

  out = out.replace(
    /(\b(?:src|data-src)\s*=\s*)(["'])([^"']+)\2/gi,
    (_m, p1: string, q: string, val: string) => `${p1}${q}${resolveAttr(val)}${q}`
  );
  out = out.replace(
    /(<link\b[^>]*\bhref\s*=\s*)(["'])([^"']+)\2/gi,
    (_m, p1: string, q: string, val: string) => `${p1}${q}${resolveAttr(val)}${q}`
  );

  out = out.replace(
    /(<form\b[^>]*\baction\s*=\s*)(["'])([^"']*)\2/gi,
    (_m, p1: string, q: string, val: string) => {
      try {
        const abs = new URL(val || baseUrl.href, baseUrl);
        if (isLabGlobalLobbyHost(abs.hostname) && abs.pathname.startsWith('/rm')) {
          return `${p1}${q}${abs.pathname + abs.search + abs.hash}${q}`;
        }
        return `${p1}${q}${hopPrefix}?url=${encodeURIComponent(abs.href)}${q}`;
      } catch {
        return `${p1}${q}${hopPrefix}?url=${encodeURIComponent(baseUrl.href)}${q}`;
      }
    }
  );

  out = out.replace(
    /(<a\b[^>]*\bhref\s*=\s*)(["'])([^"']+)\2/gi,
    (_m, p1: string, q: string, val: string) => {
      const trimmed = val.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('javascript:')) return `${p1}${q}${val}${q}`;
      try {
        const abs = new URL(trimmed, baseUrl);
        if (isLabGlobalLobbyHost(abs.hostname) && abs.pathname.startsWith('/rm')) {
          return `${p1}${q}${abs.pathname + abs.search + abs.hash}${q}`;
        }
        if (isSaGamingHost(abs.hostname)) {
          return `${p1}${q}${saPrefix}${abs.pathname}${abs.search}${abs.hash}${q}`;
        }
        return `${p1}${q}${hopPrefix}?url=${encodeURIComponent(abs.href)}${q}`;
      } catch {
        return `${p1}${q}${val}${q}`;
      }
    }
  );

  out = out.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs: string, body: string) => {
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) return full;
    return `<script${attrs}>${rewriteHopJs(body)}</script>`;
  });

  const hopHook = `<script>
(function () {
  'use strict';
  var BASE = ${JSON.stringify(baseUrl.href)};
  var HOP_PREFIX = ${JSON.stringify(hopPrefix)};
  var SA_PREFIX = ${JSON.stringify(saPrefix)};
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ __siriStage: 'hop', url: BASE }, '*');
    }
  } catch (e) {}

  window.__siriNav = function (rawUrl) {
    if (!rawUrl) return;
    var s = String(rawUrl).trim();
    if (!s || s === 'about:blank') return;
    try {
      var abs = new URL(s, BASE);
      if (/(^|\\.)labglobalplus\\.com$/i.test(abs.hostname) && abs.pathname.indexOf('/rm') === 0) {
        window.location.href = abs.pathname + abs.search + abs.hash;
        return;
      }
      if (/(^|\\.)sagaming\\.com$/i.test(abs.hostname)) {
        window.location.href = SA_PREFIX + abs.pathname + abs.search + abs.hash;
        return;
      }
      window.location.href = HOP_PREFIX + '?url=' + encodeURIComponent(abs.href);
    } catch (e) {
      window.location.href = HOP_PREFIX + '?url=' + encodeURIComponent(s);
    }
  };

  window.open = function (url) {
    if (url && String(url).trim() && String(url) !== 'about:blank') {
      window.__siriNav(url);
    }
    var locObj = {
      _h: '',
      assign: function (u) { window.__siriNav(u); },
      replace: function (u) { window.__siriNav(u); }
    };
    Object.defineProperty(locObj, 'href', {
      get: function () { return this._h; },
      set: function (v) { this._h = v; window.__siriNav(v); }
    });
    var mw = { closed: false, opener: window, focus: function(){}, blur: function(){}, close: function(){}, resizeTo: function(){}, moveTo: function(){} };
    Object.defineProperty(mw, 'location', {
      configurable: true,
      get: function () { return locObj; },
      set: function (v) { window.__siriNav(v); }
    });
    return mw;
  };
})();
</script>`;

  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, (m) => `${m}\n${hopHook}`);
  } else {
    out = `${hopHook}\n${out}`;
  }
  return out;
}

function extractMetaRefreshUrl(html: string, baseUrl: URL): string | null {
  const m = html.match(/<meta[^>]+http-equiv=["']refresh["'][^>]+content=["']([^"']+)["'][^>]*>/i) ||
            html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+http-equiv=["']refresh["'][^>]*>/i);
  if (!m) return null;
  const content = m[1];
  const urlMatch = content.match(/url\s*=\s*['"]?([^'";\s>]+)['"]?/i);
  if (!urlMatch) return null;
  try {
    return new URL(urlMatch[1], baseUrl).href;
  } catch {
    return null;
  }
}

async function resolveHopChain(
  startUrl: string,
  jar: Map<string, DomainStoredCookie>,
  method = 'GET',
  postBody?: string,
  postContentType?: string
): Promise<
  | { kind: 'lobby'; localRmUrl: string; externalUrl: string }
  | { kind: 'sagaming'; localSaUrl: string }
  | { kind: 'html'; finalUrl: URL; html: string; status: number }
  | { kind: 'binary'; status: number; contentType: string; buf: Buffer }
> {
  let currentUrl = startUrl;
  let curMethod = method;
  let curBody = postBody;
  let curContentType = postContentType;
  let prevReferer = 'https://www.sagaming.com/trial?game=baccarat';

  for (let hop = 0; hop < 15; hop++) {
    const curUrlObj = new URL(currentUrl);
    if (isLabGlobalLobbyHost(curUrlObj.hostname) && curUrlObj.pathname.startsWith('/rm')) {
      return {
        kind: 'lobby',
        localRmUrl: curUrlObj.pathname + curUrlObj.search + curUrlObj.hash,
        externalUrl: curUrlObj.href,
      };
    }

    const reqHeaders: Record<string, string> = {
      ...SA_BROWSER_HEADERS,
      Referer: prevReferer,
    };
    const cookieStr = buildCookieHeaderForUrl(jar, curUrlObj);
    if (cookieStr) reqHeaders.Cookie = cookieStr;
    if (curMethod === 'POST' && curContentType) {
      reqHeaders['Content-Type'] = curContentType;
    }

    const upstream = await fetch(curUrlObj.href, {
      method: curMethod,
      headers: reqHeaders,
      body: curMethod === 'POST' ? curBody : undefined,
      redirect: 'manual',
    });

    storeDomainCookies(jar, curUrlObj, upstream.headers);

    if (upstream.status >= 300 && upstream.status < 400) {
      const loc = upstream.headers.get('location');
      if (loc) {
        const nextUrlObj = new URL(loc, curUrlObj);
        if (isLabGlobalLobbyHost(nextUrlObj.hostname) && nextUrlObj.pathname.startsWith('/rm')) {
          return {
            kind: 'lobby',
            localRmUrl: nextUrlObj.pathname + nextUrlObj.search + nextUrlObj.hash,
            externalUrl: nextUrlObj.href,
          };
        }
        if (isSaGamingHost(nextUrlObj.hostname) && nextUrlObj.pathname.startsWith('/trial')) {
          return {
            kind: 'sagaming',
            localSaUrl: `/sa-web${nextUrlObj.pathname}${nextUrlObj.search}${nextUrlObj.hash}`,
          };
        }
        prevReferer = curUrlObj.href;
        currentUrl = nextUrlObj.href;
        if (upstream.status === 301 || upstream.status === 302 || upstream.status === 303) {
          curMethod = 'GET';
          curBody = undefined;
          curContentType = undefined;
        }
        continue;
      }
    }

    const ct = upstream.headers.get('content-type') || '';
    if (ct.includes('text/html')) {
      const html = await upstream.text();
      const metaNext = extractMetaRefreshUrl(html, curUrlObj);
      if (metaNext) {
        prevReferer = curUrlObj.href;
        currentUrl = metaNext;
        curMethod = 'GET';
        curBody = undefined;
        curContentType = undefined;
        continue;
      }
      return {
        kind: 'html',
        finalUrl: curUrlObj,
        html,
        status: upstream.status,
      };
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    return {
      kind: 'binary',
      status: upstream.status,
      contentType: ct || 'application/octet-stream',
      buf,
    };
  }

  throw new Error('เกินจำนวนการเปลี่ยนเส้นทาง (Too many redirect hops)');
}

function cleanupExpiredTrialSessions() {
  const cutoff = Date.now() - 25 * 60_000;
  for (const [id, sess] of saTrialSessions.entries()) {
    if (sess.createdAt < cutoff) saTrialSessions.delete(id);
  }
}

async function createOrRefreshCaptchaSession(existingId?: string): Promise<{
  sessionId: string;
  imageDataUrl: string;
}> {
  cleanupExpiredTrialSessions();
  let sessionId = existingId && saTrialSessions.has(existingId) ? existingId : '';
  let session = sessionId ? saTrialSessions.get(sessionId)! : null;

  if (!session) {
    sessionId = crypto.randomUUID();
    session = { cookies: new Map<string, string>(), createdAt: Date.now() };
    const pageRes = await fetch('https://www.sagaming.com/trial?game=baccarat', {
      method: 'GET',
      headers: SA_BROWSER_HEADERS,
    });
    mergeSetCookies(session.cookies, pageRes.headers);
    await pageRes.text();
    saTrialSessions.set(sessionId, session);
  }

  const imgRes = await fetch(`https://www.sagaming.com/trial?handler=CaptchaImage&ts=${Date.now()}`, {
    method: 'GET',
    headers: {
      ...SA_BROWSER_HEADERS,
      Referer: 'https://www.sagaming.com/trial?game=baccarat',
      Cookie: serializeCookieJar(session.cookies),
    },
  });
  mergeSetCookies(session.cookies, imgRes.headers);
  if (!imgRes.ok) {
    throw new Error(`Captcha fetch failed (HTTP ${imgRes.status})`);
  }
  const buf = Buffer.from(await imgRes.arrayBuffer());
  const contentType = imgRes.headers.get('content-type') || 'image/png';
  return {
    sessionId,
    imageDataUrl: `data:${contentType};base64,${buf.toString('base64')}`,
  };
}

// --- Persistent Bookmarklet Configuration (Kept for Phase 2 readiness) ---
const BOOKMARKLET_CONFIG_PATH = path.resolve(__dirname, '.bookmarklet-config.json');
const DEFAULT_SERVER_STEPS: [
  number, number, number, number, number,
  number, number, number, number, number,
] = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

interface SavedBookmarkletConfig {
  apiBase: string;
  minStreak: number;
  includeAltStreak: boolean;
  chips: [number, number, number, number, number];
  steps: typeof DEFAULT_SERVER_STEPS;
  autoReturnLobbyOnWin: boolean;
  stopAfterMaxStepLoss: boolean;
  keepAliveLobbyAll: boolean;
  autoSyncChips: boolean;
  pollIntervalMs: number;
  roomCodeMap: Record<number, string>;
  updatedAt: string;
}

const DEFAULT_SERVER_BOOKMARKLET_CONFIG: SavedBookmarkletConfig = {
  apiBase: '',
  minStreak: 10,
  includeAltStreak: true,
  chips: [10, 50, 200, 1000, 5000],
  steps: [...DEFAULT_SERVER_STEPS],
  autoReturnLobbyOnWin: true,
  stopAfterMaxStepLoss: true,
  keepAliveLobbyAll: true,
  autoSyncChips: true,
  pollIntervalMs: 2000,
  roomCodeMap: { 1: 'D01', 2: 'D02', 3: 'D03', 4: 'D04', 5: 'D05', 6: 'D06', 7: 'D07', 8: 'D08' },
  updatedAt: new Date().toISOString(),
};

function loadBookmarkletConfig(): SavedBookmarkletConfig {
  try {
    if (fs.existsSync(BOOKMARKLET_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(BOOKMARKLET_CONFIG_PATH, 'utf8')) as Partial<SavedBookmarkletConfig>;
      return { ...DEFAULT_SERVER_BOOKMARKLET_CONFIG, ...parsed };
    }
  } catch {
    // Fallback
  }
  return { ...DEFAULT_SERVER_BOOKMARKLET_CONFIG };
}

let savedBookmarkletConfig: SavedBookmarkletConfig = loadBookmarkletConfig();

function getRequestOrigin(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000')
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

function buildFormulaStreakReport(formula: FormulaId) {
  const shoeRooms = Object.values(lobbyShoeStore.rooms).sort((a, b) => a.room - b.room);
  const streakByTable = new Map<string, FormulaStreakRoomRecord>();
  for (const rec of Object.values(streakStore.rooms)) {
    if (rec.formula === formula) {
      streakByTable.set(rec.tableCode, rec);
    }
  }

  const allTableCodes = new Set<string>([
    ...shoeRooms.map((r) => r.tableCode),
    ...Array.from(streakByTable.keys()),
  ]);

  const winDistTotal = new Map<number, number>();
  const lossDistTotal = new Map<number, number>();
  const altDistTotal = new Map<number, number>();

  let totalShoes = 0;
  let totalHands = 0;
  let totalB = 0;
  let totalP = 0;
  let totalT = 0;
  let totalWins = 0;
  let totalLosses = 0;
  let totalFormulaTies = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let maxAltStreak = 0;
  let sumWinRunLen = 0;
  let sumWinRunCount = 0;
  let sumLossRunLen = 0;
  let sumLossRunCount = 0;
  let sumAltRunLen = 0;
  let sumAltRunCount = 0;

  const rows = Array.from(allTableCodes)
    .map((tableCode) => {
      const shoeRec = lobbyShoeStore.rooms[tableCode];
      const streakRec = streakByTable.get(tableCode);

      const room = shoeRec?.room ?? streakRec?.room ?? 0;
      const tableLabel = shoeRec?.tableLabel ?? streakRec?.tableLabel ?? tableCode;
      const shoes = shoeRec?.shoes ?? [];
      const handCounts = shoes.map((s) => s.handCount).filter((n) => n > 0);
      const minHands = handCounts.length > 0 ? Math.min(...handCounts) : 0;
      const maxHands = handCounts.length > 0 ? Math.max(...handCounts) : 0;
      const avgHands =
        handCounts.length > 0
          ? Number((handCounts.reduce((s, n) => s + n, 0) / handCounts.length).toFixed(1))
          : 0;
      const currentShoeHands = shoes.length > 0 ? shoes[shoes.length - 1].handCount : 0;

      totalShoes += Math.max(shoes.length, streakRec?.shoeCount ?? 0);
      totalHands += shoeRec?.totalHands ?? streakRec?.totalHands ?? 0;
      totalB += shoeRec?.totalB ?? 0;
      totalP += shoeRec?.totalP ?? 0;
      totalT += shoeRec?.totalT ?? 0;

      const winStats = computeRunStatsWithActive(
        streakRec?.winRunCounts ?? {},
        streakRec?.currentType === 'win' ? streakRec.currentLength : 0
      );
      const lossStats = computeRunStatsWithActive(
        streakRec?.lossRunCounts ?? {},
        streakRec?.currentType === 'loss' ? streakRec.currentLength : 0
      );
      const activeAltLen =
        (streakRec?.currentAltLength ?? 0) >= 2 ? streakRec!.currentAltLength : 0;
      const altStats = computeRunStatsWithActive(streakRec?.altRunCounts ?? {}, activeAltLen);

      for (const [lenStr, cnt] of Object.entries(winStats.distribution)) {
        const len = Number(lenStr);
        winDistTotal.set(len, (winDistTotal.get(len) ?? 0) + cnt);
        sumWinRunLen += len * cnt;
        sumWinRunCount += cnt;
      }
      for (const [lenStr, cnt] of Object.entries(lossStats.distribution)) {
        const len = Number(lenStr);
        lossDistTotal.set(len, (lossDistTotal.get(len) ?? 0) + cnt);
        sumLossRunLen += len * cnt;
        sumLossRunCount += cnt;
      }
      for (const [lenStr, cnt] of Object.entries(altStats.distribution)) {
        const len = Number(lenStr);
        altDistTotal.set(len, (altDistTotal.get(len) ?? 0) + cnt);
        sumAltRunLen += len * cnt;
        sumAltRunCount += cnt;
      }

      const rowWins = streakRec?.totalWins ?? 0;
      const rowLosses = streakRec?.totalLosses ?? 0;
      const rowFormulaTies = streakRec?.totalTies ?? 0;
      const rowMaxWin = streakRec?.maxWinStreak ?? 0;
      const rowMaxLoss = streakRec?.maxLossStreak ?? 0;
      const rowMaxAlt = streakRec?.maxAltStreak ?? 0;

      totalWins += rowWins;
      totalLosses += rowLosses;
      totalFormulaTies += rowFormulaTies;
      maxWinStreak = Math.max(maxWinStreak, rowMaxWin);
      maxLossStreak = Math.max(maxLossStreak, rowMaxLoss);
      maxAltStreak = Math.max(maxAltStreak, rowMaxAlt);

      const streakShoes = streakRec?.shoes ?? [];
      const mergedShoes =
        streakShoes.length > 0
          ? streakShoes
          : shoes.map((s) => ({
              shoeNo: s.shoeNo,
              startedAt: s.startedAt,
              endedAt: s.endedAt,
              steps: '',
              handCount: s.handCount,
              finished: s.finished,
            }));

      return {
        key: `sa:${tableCode}:f${formula}`,
        provider: 'sa' as const,
        room,
        tableCode,
        tableLabel,
        formula,
        startedAt: streakRec?.startedAt ?? shoes[0]?.startedAt ?? shoeRec?.updatedAt ?? new Date().toISOString(),
        updatedAt: streakRec?.updatedAt ?? shoeRec?.updatedAt ?? new Date().toISOString(),
        shoeCount: Math.max(shoes.length, streakRec?.shoeCount ?? 0),
        currentShoeHands,
        minHands,
        maxHands,
        avgHands,
        completedShoes: shoes.filter((s) => s.finished).length,
        totalHands: shoeRec?.totalHands ?? streakRec?.totalHands ?? 0,
        totalB: shoeRec?.totalB ?? 0,
        totalP: shoeRec?.totalP ?? 0,
        totalT: shoeRec?.totalT ?? 0,
        totalWins: rowWins,
        totalLosses: rowLosses,
        totalTies: rowFormulaTies,
        maxWinStreak: rowMaxWin,
        maxLossStreak: rowMaxLoss,
        maxAltStreak: rowMaxAlt,
        avgWinStreak: winStats.avg,
        avgLossStreak: lossStats.avg,
        avgAltStreak: altStats.avg,
        currentType: streakRec?.currentType ?? ('none' as const),
        currentLength: streakRec?.currentLength ?? 0,
        currentAltLength: activeAltLen,
        recentSteps: (streakRec?.recentSteps ?? []).slice(-60),
        shoes: mergedShoes,
      };
    })
    .sort((a, b) => a.room - b.room);

  const toBuckets = (m: Map<number, number>) =>
    Array.from(m.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([streakLen, count]) => ({ streakLen, count }));

  return {
    formula,
    formulaEnabled: true,
    phase: 2,
    trackingStartedAt: lobbyShoeStore.trackingStartedAt,
    lastUpdatedAt: streakStore.lastUpdatedAt ?? lobbyShoeStore.lastUpdatedAt,
    backgroundRecording: Boolean(backgroundFormulaTimer),
    roomsAnalyzed: rows.length,
    totalShoes,
    totalHands,
    totalB,
    totalP,
    totalT,
    totalWins,
    totalLosses,
    totalTies: totalFormulaTies,
    maxWinStreak,
    maxLossStreak,
    maxAltStreak,
    avgWinStreak: sumWinRunCount > 0 ? Number((sumWinRunLen / sumWinRunCount).toFixed(2)) : 0,
    avgLossStreak: sumLossRunCount > 0 ? Number((sumLossRunLen / sumLossRunCount).toFixed(2)) : 0,
    avgAltStreak: sumAltRunCount > 0 ? Number((sumAltRunLen / sumAltRunCount).toFixed(2)) : 0,
    lossDistribution: toBuckets(lossDistTotal),
    winDistribution: toBuckets(winDistTotal),
    altDistribution: toBuckets(altDistTotal),
    rows,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.use('/api', (req: Request, res: Response, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      phase: 2,
      formulaEnabled: true,
      supportedFormulas: [...FORMULA_IDS],
      ingest: getIngestStatus(),
    });
  });

  // --- Live Lobby Ingestion Endpoints ---
  app.post('/api/lobby/ingest', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawTables = Array.isArray(body.tables) ? (body.tables as RawIngestedTable[]) : [];
    const nowIso = new Date().toISOString();
    const normalized = normalizeIngestedTables(rawTables, nowIso);

    const rawMode = String(body.sourceMode ?? 'api').toLowerCase();
    const sourceMode: LobbyIngestStatus['sourceMode'] =
      rawMode === 'embedded'
        ? 'embedded'
        : rawMode === 'extension'
        ? 'extension'
        : rawMode === 'bookmarklet'
        ? 'bookmarklet'
        : 'api';

    lobbySnapshot = {
      lastIngestedAt: nowIso,
      lastIngestedMs: Date.now(),
      sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : null,
      sourceMode,
      pushCount: lobbySnapshot.pushCount + 1,
      items: normalized,
    };

    recordIngestedShoes(normalized);
    recordFormulaStreaks(normalized);
    scheduleSaveLobbySnapshot();

    res.json({
      ok: true,
      received: normalized.length,
      pushedAt: nowIso,
      ingestStatus: getIngestStatus(),
    });
  });

  app.get('/api/lobby/status', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      ingestStatus: getIngestStatus(),
    });
  });

  app.post('/api/lobby/clear', (_req: Request, res: Response) => {
    lobbySnapshot = {
      lastIngestedAt: null,
      lastIngestedMs: 0,
      sourceUrl: null,
      sourceMode: null,
      pushCount: 0,
      items: [],
    };
    try {
      if (fs.existsSync(LOBBY_SNAPSHOT_PATH)) fs.unlinkSync(LOBBY_SNAPSHOT_PATH);
    } catch {
      // ignore
    }
    res.json({ ok: true });
  });

  // --- Built-in SA Gaming Trial Captcha Bridge ---
  app.get('/api/sa-trial/captcha', async (_req: Request, res: Response) => {
    try {
      const result = await createOrRefreshCaptchaSession();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'ไม่สามารถโหลด Captcha จาก sagaming.com ได้',
      });
    }
  });

  app.get('/api/sa-trial/refresh', async (req: Request, res: Response) => {
    try {
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
      const result = await createOrRefreshCaptchaSession(sessionId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'ไม่สามารถรีเฟรช Captcha ได้',
      });
    }
  });

  app.post('/api/sa-trial/launch', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
      const captchaCode = typeof body.captchaCode === 'string' ? body.captchaCode.trim() : '';

      const session = saTrialSessions.get(sessionId);
      if (!session) {
        res.status(400).json({
          ok: false,
          expired: true,
          error: 'Session หมดอายุ กรุณากดโหลด Captcha ใหม่',
        });
        return;
      }
      if (!captchaCode) {
        res.status(400).json({ ok: false, error: 'กรุณากรอกรหัส Captcha 4 ตัว' });
        return;
      }

      const fwd = String(req.headers['x-forwarded-for'] || req.ip || '1.1.1.1')
        .split(',')[0]
        .trim();
      const clientIp = fwd.replace(/^::ffff:/, '') || '1.1.1.1';

      const qs = new URLSearchParams({
        handler: 'CheckModelState',
        game: 'baccarat',
        title: '',
        cat: '',
        page: '',
        flow: '',
        userInput: captchaCode,
        isMobile: 'false',
        userip: clientIp,
      });

      const checkRes = await fetch(`https://www.sagaming.com/trial?${qs.toString()}`, {
        method: 'GET',
        headers: {
          ...SA_BROWSER_HEADERS,
          Referer: 'https://www.sagaming.com/trial?game=baccarat',
          'X-Requested-With': 'XMLHttpRequest',
          Cookie: serializeCookieJar(session.cookies),
        },
      });
      mergeSetCookies(session.cookies, checkRes.headers);

      const json = (await checkRes.json()) as {
        success?: boolean;
        gameURL?: string | null;
        returnUrl?: string | null;
        displayName?: string | null;
        validateError?: string | null;
        apiErrorMsg?: string | null;
      };

      if (!json.success || !json.gameURL) {
        res.status(400).json({
          ok: false,
          error: json.apiErrorMsg || json.validateError || 'รหัส Captcha ไม่ถูกต้อง กรุณาลองใหม่',
        });
        return;
      }

      const decodedUrlStr = decodeURIComponent(json.gameURL);
      const parsed = new URL(decodedUrlStr, 'https://www.sagaming.com');
      if (json.returnUrl) {
        parsed.searchParams.set('returnUrl', json.returnUrl);
      }

      res.json({
        ok: true,
        embeddedLobbyUrl: `/sa-hop?url=${encodeURIComponent(parsed.href)}`,
        externalLobbyUrl: parsed.href,
        displayName: json.displayName ?? null,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'เชื่อมต่อ sagaming.com ไม่สำเร็จ',
      });
    }
  });

  // --- Chrome Extension & Bookmarklet Feeder Downloads ---
  app.get('/api/extension/download.zip', (req: Request, res: Response) => {
    const requestedBase =
      typeof req.query.apiBase === 'string' && req.query.apiBase.trim()
        ? req.query.apiBase.trim().replace(/\/+$/, '')
        : getRequestOrigin(req);
    const zipBytes = buildChromeExtensionZip(requestedBase);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="siriapi-sa-lobby-feeder.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(zipBytes));
  });

  app.get(['/sa-lobby-feeder.js', '/sa-auto-bookmarklet.js'], (req: Request, res: Response) => {
    const reqOrigin = getRequestOrigin(req);
    const src = buildBookmarkletFeederSource(reqOrigin);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.type('application/javascript; charset=utf-8');
    res.send(src);
  });

  // --- Monitor Data Endpoints (Fed from Live Lobby Store + Local Formula Engine) ---
  app.get('/api/batch', (req: Request, res: Response) => {
    const formula = parseFormulaIdParam(req.query.formula);
    const items = getCurrentLobbyItems(formula);
    const ingestStatus = getIngestStatus();

    res.json({
      fetchedAt: ingestStatus.lastIngestedAt ?? new Date().toISOString(),
      providers: ['sa'],
      rooms: items.map((i) => i.room),
      formula,
      formulaEnabled: true,
      phase: 2,
      ingestStatus,
      ttlMs: 2000,
      items,
    });
  });

  app.get('/api/room/:provider/:room', (req: Request, res: Response) => {
    const room = Number.parseInt(String(req.params.room ?? ''), 10);
    const formula = parseFormulaIdParam(req.query.formula);
    const items = getCurrentLobbyItems(formula);
    const found = items.find((i) => i.room === room);
    if (!found) {
      res.status(404).json({ error: 'ยังไม่มีข้อมูลห้องนี้จาก SA Lobby' });
      return;
    }
    res.json({
      result: found,
      beadRoad: null,
    });
  });

  app.get('/api/streaks/history', (req: Request, res: Response) => {
    const formula = parseFormulaIdParam(req.query.formula);
    res.json(buildFormulaStreakReport(formula));
  });

  app.post('/api/streaks/reset', (_req: Request, res: Response) => {
    const nowIso = new Date().toISOString();
    lobbyShoeStore = {
      trackingStartedAt: nowIso,
      lastUpdatedAt: null,
      rooms: {},
    };
    streakStore = {
      ruleVersion: STREAK_RULE_VERSION,
      trackingStartedAt: nowIso,
      lastUpdatedAt: null,
      rooms: {},
    };
    try {
      fs.writeFileSync(LOBBY_SHOES_PATH, JSON.stringify(lobbyShoeStore), 'utf8');
      fs.writeFileSync(STREAK_HISTORY_PATH, JSON.stringify(streakStore), 'utf8');
    } catch {
      // ignore
    }
    res.json({ ok: true, trackingStartedAt: lobbyShoeStore.trackingStartedAt });
  });

  app.get('/api/bookmarklet/config', (req: Request, res: Response) => {
    const reqOrigin = getRequestOrigin(req);
    res.json({
      config: { ...savedBookmarkletConfig, apiBase: reqOrigin },
      savedAt: savedBookmarkletConfig.updatedAt,
      requestOrigin: reqOrigin,
    });
  });

  app.post('/api/bookmarklet/config', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const reqOrigin = getRequestOrigin(req);
    savedBookmarkletConfig = {
      ...savedBookmarkletConfig,
      ...body,
      updatedAt: new Date().toISOString(),
    } as SavedBookmarkletConfig;
    try {
      fs.writeFileSync(BOOKMARKLET_CONFIG_PATH, JSON.stringify(savedBookmarkletConfig, null, 2), 'utf8');
    } catch {
      // ignore
    }
    res.json({
      ok: true,
      config: { ...savedBookmarkletConfig, apiBase: reqOrigin },
      savedAt: savedBookmarkletConfig.updatedAt,
      requestOrigin: reqOrigin,
    });
  });

  // --- Same-Origin Cookie-Free Path-Scoped Reverse Proxy for https://www.sagaming.com/* ---
  // /sa-web/* immediately redirects HTML navigations to /sa-s/<sid>/* so Captcha & Antiforgery cookies work inside 3rd-party iframes.
  async function handleSaWebProxy(
    req: Request,
    res: Response,
    sid: string,
    jar: Map<string, DomainStoredCookie>,
    upstreamPath: string
  ) {
    const cleanUpstreamPath = upstreamPath.startsWith('/') ? upstreamPath : `/${upstreamPath}`;
    const targetUrl = new URL(`https://www.sagaming.com${cleanUpstreamPath}`);
    const basePrefix = `/sa-s/${sid}`;
    const hopPrefix = `/sa-hop/${sid}`;

    try {
      const headers: Record<string, string> = {
        ...SA_BROWSER_HEADERS,
        Accept: String(req.headers.accept || '*/*'),
        Referer: 'https://www.sagaming.com/trial?game=baccarat',
      };
      if (req.headers['x-requested-with']) {
        headers['X-Requested-With'] = String(req.headers['x-requested-with']);
      }
      const cookieStr = buildCookieHeaderForUrl(jar, targetUrl);
      if (cookieStr) headers.Cookie = cookieStr;

      let bodyStr: string | undefined;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        headers.Origin = 'https://www.sagaming.com';
        if (typeof req.body === 'object' && req.body !== null) {
          const ct = String(req.headers['content-type'] || '');
          if (ct.includes('application/x-www-form-urlencoded')) {
            bodyStr = new URLSearchParams(req.body as Record<string, string>).toString();
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
          } else {
            bodyStr = JSON.stringify(req.body);
            headers['Content-Type'] = 'application/json';
          }
        }
      }

      const upstream = await fetch(targetUrl.href, {
        method: req.method,
        headers,
        body: bodyStr,
        redirect: 'manual',
      });

      storeDomainCookies(jar, targetUrl, upstream.headers);

      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (loc) {
          const next = new URL(loc, targetUrl);
          if (isSaGamingHost(next.hostname)) {
            res.redirect(302, `${basePrefix}${next.pathname}${next.search}${next.hash}`);
            return;
          }
          if (isLabGlobalLobbyHost(next.hostname) && next.pathname.startsWith('/rm')) {
            res.redirect(302, `${next.pathname}${next.search}${next.hash}`);
            return;
          }
          res.redirect(302, `${hopPrefix}?url=${encodeURIComponent(next.href)}`);
          return;
        }
      }

      res.status(upstream.status);
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (
          lower === 'content-encoding' ||
          lower === 'content-length' ||
          lower === 'transfer-encoding' ||
          lower === 'set-cookie' ||
          lower === 'x-frame-options' ||
          lower === 'content-security-policy' ||
          lower === 'content-security-policy-report-only'
        ) {
          return;
        }
        res.setHeader(key, value);
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const ct = upstream.headers.get('content-type') || '';
      if (ct.includes('text/html')) {
        const html = rewriteSaWebHtml(await upstream.text(), sid);
        res.setHeader('Cache-Control', 'no-store');
        res.send(html);
        return;
      }
      if (ct.includes('text/css')) {
        let css = await upstream.text();
        css = css.replace(/url\(\s*(['"]?)\/(?!\/|sa-web\/|sa-s\/)/gi, `url($1${basePrefix}/`);
        res.send(css);
        return;
      }
      if (ct.includes('javascript')) {
        let js = await upstream.text();
        js = js.replace(
          /(['"`])\/(trial|BotDetectCaptcha\.ashx|dist\/|js\/|lib\/|img\/|events|press)/g,
          `$1${basePrefix}/$2`
        );
        res.send(js);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (err) {
      res.status(502).send(
        `Proxy error for www.sagaming.com: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    }
  }

  app.use('/sa-s/:sid', async (req: Request, res: Response) => {
    const rawSid = String(req.params.sid || '');
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(rawSid)) {
      res.redirect(302, '/sa-web/trial?game=baccarat');
      return;
    }
    const { sid, jar } = getOrCreateSaProxySessionById(rawSid, req, res);
    const prefix = `/sa-s/${rawSid}`;
    const upstreamPath = req.originalUrl.startsWith(prefix)
      ? req.originalUrl.slice(prefix.length) || '/trial?game=baccarat'
      : '/trial?game=baccarat';
    await handleSaWebProxy(req, res, sid, jar, upstreamPath);
  });

  app.use('/sa-web', async (req: Request, res: Response) => {
    const { sid, jar } = getOrCreateSaProxySessionById(undefined, req, res);
    const upstreamPath = req.originalUrl.replace(/^\/sa-web/, '') || '/trial?game=baccarat';
    const cleanUpstreamPath = upstreamPath.startsWith('/') ? upstreamPath : `/${upstreamPath}`;
    if (
      req.method === 'GET' &&
      (req.path === '/' || req.path === '/trial' || String(req.headers.accept || '').includes('text/html'))
    ) {
      res.redirect(302, `/sa-s/${sid}${cleanUpstreamPath}`);
      return;
    }
    await handleSaWebProxy(req, res, sid, jar, cleanUpstreamPath);
  });

  // --- Multi-Hop Redirect Follower & Intermediate Proxy (/sa-hop/:sid & /sa-hop-asset/:sid) ---
  async function handleSaHopRequest(req: Request, res: Response, explicitSid?: string) {
    const rawTarget =
      typeof req.query.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : '';
    if (!rawTarget || !/^https?:\/\//i.test(rawTarget)) {
      res.status(400).send('Invalid hop target URL');
      return;
    }

    const { sid, jar } = getOrCreateSaProxySessionById(explicitSid, req, res);
    let postBody: string | undefined;
    let postCt: string | undefined;
    if (req.method === 'POST' && typeof req.body === 'object' && req.body !== null) {
      postBody = new URLSearchParams(req.body as Record<string, string>).toString();
      postCt = 'application/x-www-form-urlencoded';
    }

    try {
      const result = await resolveHopChain(rawTarget, jar, req.method, postBody, postCt);
      if (result.kind === 'lobby') {
        res.redirect(302, result.localRmUrl);
        return;
      }
      if (result.kind === 'sagaming') {
        res.redirect(302, result.localSaUrl.replace(/^\/sa-web\//, `/sa-s/${sid}/`));
        return;
      }
      if (result.kind === 'html') {
        const rewritten = rewriteSaHopHtml(result.html, result.finalUrl, sid);
        res.status(result.status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewritten);
        return;
      }
      res.status(result.status);
      res.setHeader('Content-Type', result.contentType);
      res.send(result.buf);
    } catch (err) {
      res.status(502).send(
        `Multi-hop redirect error: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    }
  }

  app.all('/sa-hop/:sid', async (req: Request, res: Response) => {
    await handleSaHopRequest(req, res, String(req.params.sid || ''));
  });
  app.all('/sa-hop', async (req: Request, res: Response) => {
    await handleSaHopRequest(req, res);
  });

  async function handleSaHopAssetRequest(req: Request, res: Response, explicitSid?: string) {
    const rawTarget = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawTarget || !/^https?:\/\//i.test(rawTarget)) {
      res.status(400).send('Invalid asset URL');
      return;
    }
    const { jar } = getOrCreateSaProxySessionById(explicitSid, req, res);
    try {
      const targetObj = new URL(rawTarget);
      const headers: Record<string, string> = {
        ...SA_BROWSER_HEADERS,
        Referer: targetObj.origin + '/',
      };
      const cookieStr = buildCookieHeaderForUrl(jar, targetObj);
      if (cookieStr) headers.Cookie = cookieStr;

      const upstream = await fetch(targetObj.href, { headers });
      storeDomainCookies(jar, targetObj, upstream.headers);
      res.status(upstream.status);
      const ct = upstream.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', ct);

      if (ct.includes('javascript')) {
        const js = rewriteHopJs(await upstream.text());
        res.send(js);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (err) {
      res.status(502).send(`Asset proxy error: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }

  app.get('/sa-hop-asset/:sid', async (req: Request, res: Response) => {
    await handleSaHopAssetRequest(req, res, String(req.params.sid || ''));
  });
  app.get('/sa-hop-asset', async (req: Request, res: Response) => {
    await handleSaHopAssetRequest(req, res);
  });

  // --- Same-Origin Reverse Proxy for https://ws2.labglobalplus.com/rm/* ---
  // Serves both /rm/game/901 and /rm/lobby cleanly inside SiriAPI Monitor & auto-scrapes DOM.
  app.use('/rm', async (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).send('Method Not Allowed');
      return;
    }

    const targetUrl = `https://ws2.labglobalplus.com${req.originalUrl}`;
    try {
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers: {
          'User-Agent': SA_BROWSER_HEADERS['User-Agent'],
          Accept: String(req.headers.accept || '*/*'),
          'Accept-Language': String(req.headers['accept-language'] || 'th-TH,th;q=0.9,en;q=0.8'),
        },
      });

      res.status(upstream.status);
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (
          lower === 'content-encoding' ||
          lower === 'content-length' ||
          lower === 'transfer-encoding' ||
          lower === 'x-frame-options' ||
          lower === 'content-security-policy' ||
          lower === 'content-security-policy-report-only'
        ) {
          return;
        }
        res.setHeader(key, value);
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        let html = await upstream.text();
        const preHeadHook = `<script>(function(){try{if(window.location.search&&window.location.search.indexOf('token=')!==-1){window.localStorage.removeItem('clearReason');window.sessionStorage.removeItem('bacc-entry-done');window.__siriInitialSearch=window.location.search;}}catch(e){}})();</script>`;
        if (/<head[^>]*>/i.test(html)) {
          html = html.replace(/<head[^>]*>/i, (m) => `${m}${preHeadHook}`);
        } else {
          html = `${preHeadHook}${html}`;
        }
        const injector = `<script>${buildEmbeddedLobbyInjectorJs()}</script>`;
        if (html.includes('</body>')) {
          html = html.replace('</body>', `${injector}</body>`);
        } else {
          html += injector;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.send(html);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (err) {
      res.status(502).send(
        `Proxy error for ws2.labglobalplus.com: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    }
  });

  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  startFormulaBackgroundJob();
  const port = Number(process.env.PORT ?? 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`SiriAPI Auto-Monitor (Local Formula Engine 1-3 + Live Lobby) listening on http://0.0.0.0:${port}`);
  });
}

startServer();
