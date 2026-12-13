import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type ProviderId = 'sexy' | 'sa';
export type EndpointKind = 'result' | 'history';
export type OutcomeCode = 'B' | 'P' | 'T';

export interface TelegramMonitorConfig {
  enabled: boolean;
  intervalSec: number;
  providers: ProviderId[];
  rooms: number[];
  formula: number;
  minStreak: number;
  notifyWin: boolean;
  notifyLoss: boolean;
}

export interface TelegramAlertLogEntry {
  id: number;
  timestamp: string;
  provider: ProviderId | 'system';
  room: number;
  tableLabel: string;
  formula: number;
  streakType: 'win' | 'loss' | 'test';
  streakLength: number;
  delivered: boolean;
  error: string | null;
  messagePreview: string;
}

export interface HistoryStatusItem {
  status: 'win' | 'loss' | string;
  tob: number | string;
}

export interface NormalizedRoomResult {
  provider: ProviderId;
  room: number;
  tableLabel: string;
  endpointPath: string;
  statusRoom: '0' | '1' | 'unknown';
  nextStep: '0' | '2' | '-' | null | string;
  nextStepLabel: 'PLAYER' | 'BANKER' | 'WAIT' | 'SHUFFLE' | 'ERROR';
  percenWin: number | null;
  tobCurrent: number | null;
  historyStatus: HistoryStatusItem[];
  historyGraph: number[];
  outcomeHistory: OutcomeCode[];
  isHotRoom: boolean;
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

export interface RequestLogEntry {
  id: number;
  timestamp: string;
  provider: ProviderId;
  room: number;
  kind: EndpointKind;
  httpStatus: number;
  latencyMs: number;
  cacheHit: boolean;
  stale: boolean;
  note: string;
}

interface CacheEntry {
  data: NormalizedRoomResult;
  expiresAt: number;
  fetchedAtMs: number;
}

interface RoomBackoff {
  failures: number;
  nextRetryAt: number;
  lastError: string;
}

const UPSTREAM_BASE = 'https://siriapi.com/sagame';
const UPSTREAM_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Origin: 'https://xn--b3cw4apb2b3e1a1gxc.com',
  Referer: 'https://xn--b3cw4apb2b3e1a1gxc.com/',
  Accept: 'application/json, text/javascript, */*; q=0.01',
};

const SA_TABLE_LABELS: Record<number, string> = {
  1: 'Table E01 / D01',
  2: 'Table E02 / D02',
  3: 'Table E03 / D03',
  4: 'Table E04 / D04',
  5: 'Table E05 / D05',
  6: 'Table E06 / D06',
  7: 'Table E07 / D07',
  8: 'Table E08 / D08',
  9: 'Table P03',
  10: 'Table P04',
  11: 'Table P05',
  12: 'Table P06',
  13: 'Table P07',
  14: 'Table P08',
};

export function getTableLabel(provider: ProviderId, room: number): string {
  if (provider === 'sa') {
    return SA_TABLE_LABELS[room] ?? `Table SA-${room}`;
  }
  return `Table ${room}`;
}

export function getEndpointPath(provider: ProviderId, kind: EndpointKind): string {
  if (kind === 'result') {
    return provider === 'sexy' ? 'get-result-sexy.php' : 'get-result02.php';
  }
  return provider === 'sexy' ? 'get-sexy.php' : 'get-sagame.php';
}

// --- Guardrails: Cache, Single-Flight, Staggered Queue & Circuit Breaker ---
const DEFAULT_CACHE_TTL_MS = 5000;
const MIN_UPSTREAM_GAP_MS = 90;
const MAX_CONCURRENT_UPSTREAM = 3;
const UPSTREAM_TIMEOUT_MS = 6500;

interface BeadRoadResult {
  items: unknown[];
  outcomes: OutcomeCode[];
  httpStatus: number;
  latencyMs: number;
  cacheHit: boolean;
  error: string | null;
}

const resultCache = new Map<string, CacheEntry>();
const historyCache = new Map<string, { data: unknown[]; outcomes: OutcomeCode[]; expiresAt: number; httpStatus: number; latencyMs: number; error: string | null }>();
const inFlightResults = new Map<string, Promise<NormalizedRoomResult>>();
const inFlightHistory = new Map<string, Promise<BeadRoadResult>>();
const roomBackoffs = new Map<string, RoomBackoff>();

let activeUpstream = 0;
let lastDispatchAt = 0;
const queueWaiters: Array<() => void> = [];

let globalConsecutiveFailures = 0;
let globalCircuitOpenUntil = 0;

let logSeq = 1;
const requestLogs: RequestLogEntry[] = [];
const upstreamTimestamps: number[] = [];
const clientTimestamps: number[] = [];
const recentLatencies: number[] = [];

let totalClientRequests = 0;
let totalUpstreamRequests = 0;
let totalCacheHits = 0;
let totalHttp200 = 0;
let totalHttp429 = 0;
let totalHttp5xx = 0;
let totalTimeouts = 0;
let totalMalformed = 0;

function pruneWindow(arr: number[], windowMs: number, now: number) {
  while (arr.length > 0 && arr[0] < now - windowMs) {
    arr.shift();
  }
}

function pushLog(entry: Omit<RequestLogEntry, 'id'>) {
  requestLogs.unshift({ id: logSeq++, ...entry });
  if (requestLogs.length > 120) {
    requestLogs.length = 120;
  }
}

async function acquireUpstreamSlot(): Promise<void> {
  if (activeUpstream >= MAX_CONCURRENT_UPSTREAM) {
    await new Promise<void>((resolve) => queueWaiters.push(resolve));
  }
  activeUpstream++;
  const now = Date.now();
  const waitMs = Math.max(0, lastDispatchAt + MIN_UPSTREAM_GAP_MS - now);
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastDispatchAt = Date.now();
}

function releaseUpstreamSlot() {
  activeUpstream = Math.max(0, activeUpstream - 1);
  const next = queueWaiters.shift();
  if (next) next();
}

function isHotByGraph(historyGraph: number[]): boolean {
  if (!Array.isArray(historyGraph) || historyGraph.length < 4) return false;
  const n = historyGraph.length;
  return (
    historyGraph[n - 1] === 1 &&
    historyGraph[n - 2] === 1 &&
    historyGraph[n - 3] === 1 &&
    historyGraph[n - 4] === 1
  );
}

function parseUpstreamPayload(
  provider: ProviderId,
  room: number,
  endpointPath: string,
  httpStatus: number,
  latencyMs: number,
  rawText: string
): NormalizedRoomResult {
  const trimmed = rawText.trim();
  const nowIso = new Date().toISOString();
  const tableLabel = getTableLabel(provider, room);

  if (httpStatus >= 500 || httpStatus === 429 || !trimmed) {
    return {
      provider,
      room,
      tableLabel,
      endpointPath,
      statusRoom: 'unknown',
      nextStep: null,
      nextStepLabel: 'ERROR',
      percenWin: null,
      tobCurrent: null,
      historyStatus: [],
      historyGraph: [],
      outcomeHistory: [],
      isHotRoom: false,
      httpStatus,
      latencyMs,
      fetchedAt: nowIso,
      cacheHit: false,
      stale: false,
      hadFailPrefix: false,
      error: !trimmed ? `HTTP ${httpStatus} (Empty Body)` : `HTTP ${httpStatus}`,
      rawBodySnippet: trimmed.slice(0, 300),
      rawJson: null,
    };
  }

  let jsonText = trimmed;
  let hadFailPrefix = false;
  if (!jsonText.startsWith('{') && !jsonText.startsWith('[')) {
    const firstBrace = jsonText.indexOf('{');
    if (firstBrace > 0) {
      hadFailPrefix = true;
      jsonText = jsonText.slice(firstBrace);
    }
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    totalMalformed++;
    return {
      provider,
      room,
      tableLabel,
      endpointPath,
      statusRoom: 'unknown',
      nextStep: null,
      nextStepLabel: 'ERROR',
      percenWin: null,
      tobCurrent: null,
      historyStatus: [],
      historyGraph: [],
      outcomeHistory: [],
      isHotRoom: false,
      httpStatus,
      latencyMs,
      fetchedAt: nowIso,
      cacheHit: false,
      stale: false,
      hadFailPrefix,
      error: `Non-JSON response: ${trimmed.slice(0, 60)}`,
      rawBodySnippet: trimmed.slice(0, 300),
      rawJson: null,
    };
  }

  if (hadFailPrefix) {
    totalMalformed++;
  }

  const sagame = (parsed?.sagame ?? parsed) as Record<string, unknown> | undefined;
  const rawStatus = sagame?.status_room != null ? String(sagame.status_room) : 'unknown';
  const statusRoom: '0' | '1' | 'unknown' = rawStatus === '1' ? '1' : rawStatus === '0' ? '0' : 'unknown';

  const nextStepVal = sagame?.next_step !== undefined ? (sagame.next_step as string | null) : null;
  const nextStepStr = nextStepVal === null ? null : String(nextStepVal);

  let nextStepLabel: NormalizedRoomResult['nextStepLabel'] = 'WAIT';
  if (statusRoom === '0') {
    nextStepLabel = 'SHUFFLE';
  } else if (nextStepStr === '0') {
    nextStepLabel = 'PLAYER';
  } else if (nextStepStr === '2') {
    nextStepLabel = 'BANKER';
  } else {
    nextStepLabel = 'WAIT';
  }

  const rawPercen = sagame?.percen_win;
  const percenWin =
    rawPercen !== undefined && rawPercen !== null && !Number.isNaN(Number(rawPercen))
      ? Number(rawPercen)
      : null;

  const rawTob = sagame?.tob_current;
  const tobCurrent =
    rawTob !== undefined && rawTob !== null && !Number.isNaN(Number(rawTob))
      ? Number(rawTob)
      : null;

  const historyStatus = Array.isArray(sagame?.history_status)
    ? (sagame.history_status as HistoryStatusItem[])
    : [];
  const historyGraph = Array.isArray(sagame?.history_graph)
    ? (sagame.history_graph as number[]).map((v) => Number(v))
    : [];

  return {
    provider,
    room,
    tableLabel,
    endpointPath,
    statusRoom,
    nextStep: nextStepStr,
    nextStepLabel,
    percenWin,
    tobCurrent,
    historyStatus,
    historyGraph,
    outcomeHistory: [],
    isHotRoom: isHotByGraph(historyGraph),
    httpStatus,
    latencyMs,
    fetchedAt: nowIso,
    cacheHit: false,
    stale: false,
    hadFailPrefix,
    error: hadFailPrefix ? 'Upstream prefixed "Fail :" before JSON (auto-recovered)' : null,
    rawBodySnippet: trimmed.slice(0, 300),
    rawJson: parsed,
  };
}

async function fetchRoomResult(
  provider: ProviderId,
  room: number,
  formula: number,
  ttlMs: number,
  forceRefresh: boolean
): Promise<NormalizedRoomResult> {
  const key = `${provider}:${room}:f${formula}`;
  const now = Date.now();
  totalClientRequests++;
  clientTimestamps.push(now);
  pruneWindow(clientTimestamps, 60_000, now);

  const cached = resultCache.get(key);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    totalCacheHits++;
    const hit: NormalizedRoomResult = { ...cached.data, cacheHit: true, stale: false };
    pushLog({
      timestamp: new Date(now).toISOString(),
      provider,
      room,
      kind: 'result',
      httpStatus: hit.httpStatus,
      latencyMs: 0,
      cacheHit: true,
      stale: false,
      note: 'Served from TTL cache',
    });
    return hit;
  }

  // Check global circuit breaker
  if (now < globalCircuitOpenUntil) {
    const remainingSec = Math.ceil((globalCircuitOpenUntil - now) / 1000);
    if (cached) {
      return {
        ...cached.data,
        cacheHit: true,
        stale: true,
        error: `Global circuit breaker active (${remainingSec}s cooldown) — serving cached snapshot`,
      };
    }
    return {
      provider,
      room,
      tableLabel: getTableLabel(provider, room),
      endpointPath: getEndpointPath(provider, 'result'),
      statusRoom: 'unknown',
      nextStep: null,
      nextStepLabel: 'ERROR',
      percenWin: null,
      tobCurrent: null,
      historyStatus: [],
      historyGraph: [],
      outcomeHistory: [],
      isHotRoom: false,
      httpStatus: 503,
      latencyMs: 0,
      fetchedAt: new Date(now).toISOString(),
      cacheHit: false,
      stale: false,
      hadFailPrefix: false,
      error: `Circuit breaker open (${remainingSec}s remaining)`,
      rawBodySnippet: '',
      rawJson: null,
    };
  }

  // Check per-room backoff (skip upstream spam if room is returning 500/429 repeatedly)
  const backoff = roomBackoffs.get(key);
  if (!forceRefresh && backoff && now < backoff.nextRetryAt) {
    const sec = Math.ceil((backoff.nextRetryAt - now) / 1000);
    if (cached) {
      return {
        ...cached.data,
        cacheHit: true,
        stale: true,
        error: `${backoff.lastError} (backoff ${sec}s)`,
      };
    }
    return {
      provider,
      room,
      tableLabel: getTableLabel(provider, room),
      endpointPath: getEndpointPath(provider, 'result'),
      statusRoom: 'unknown',
      nextStep: null,
      nextStepLabel: 'ERROR',
      percenWin: null,
      tobCurrent: null,
      historyStatus: [],
      historyGraph: [],
      outcomeHistory: [],
      isHotRoom: false,
      httpStatus: 500,
      latencyMs: 0,
      fetchedAt: new Date(now).toISOString(),
      cacheHit: false,
      stale: true,
      hadFailPrefix: false,
      error: `${backoff.lastError} (cooldown ${sec}s)`,
      rawBodySnippet: '',
      rawJson: null,
    };
  }

  // Single-flight deduplication
  const existing = inFlightResults.get(key);
  if (existing) {
    return existing;
  }

  const endpointPath = getEndpointPath(provider, 'result');
  const targetUrl = `${UPSTREAM_BASE}/${endpointPath}?room=${room}&formula=${formula}`;

  const promise = (async (): Promise<NormalizedRoomResult> => {
    await acquireUpstreamSlot();
    const t0 = Date.now();
    try {
      totalUpstreamRequests++;
      upstreamTimestamps.push(t0);
      pruneWindow(upstreamTimestamps, 60_000, t0);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: UPSTREAM_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const latencyMs = Date.now() - t0;
      recentLatencies.push(latencyMs);
      if (recentLatencies.length > 100) recentLatencies.shift();

      const rawText = await res.text();
      const normalized = parseUpstreamPayload(provider, room, endpointPath, res.status, latencyMs, rawText);

      if (res.status === 200 && normalized.nextStepLabel !== 'ERROR') {
        totalHttp200++;
        globalConsecutiveFailures = 0;
        roomBackoffs.delete(key);
        resultCache.set(key, {
          data: normalized,
          expiresAt: Date.now() + ttlMs,
          fetchedAtMs: Date.now(),
        });
      } else {
        if (res.status === 429) totalHttp429++;
        if (res.status >= 500) totalHttp5xx++;

        if (res.status === 429 || res.status >= 500) {
          const prev = roomBackoffs.get(key);
          const failures = (prev?.failures ?? 0) + 1;
          const delayMs = Math.min(60_000, 10_000 * Math.pow(2, failures - 1));
          roomBackoffs.set(key, {
            failures,
            nextRetryAt: Date.now() + delayMs,
            lastError: normalized.error ?? `HTTP ${res.status}`,
          });

          if (res.status === 429) {
            globalConsecutiveFailures += 2;
          } else {
            globalConsecutiveFailures += 1;
          }
          if (globalConsecutiveFailures >= 8) {
            globalCircuitOpenUntil = Date.now() + 20_000;
          }
        }
      }

      pushLog({
        timestamp: new Date().toISOString(),
        provider,
        room,
        kind: 'result',
        httpStatus: res.status,
        latencyMs,
        cacheHit: false,
        stale: false,
        note: normalized.error ?? (normalized.hadFailPrefix ? 'Fail prefix stripped' : 'OK'),
      });

      return normalized;
    } catch (err) {
      const latencyMs = Date.now() - t0;
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      if (isTimeout) totalTimeouts++;
      else totalHttp5xx++;

      globalConsecutiveFailures++;
      if (globalConsecutiveFailures >= 8) {
        globalCircuitOpenUntil = Date.now() + 20_000;
      }

      const prev = roomBackoffs.get(key);
      const failures = (prev?.failures ?? 0) + 1;
      const delayMs = Math.min(60_000, 10_000 * Math.pow(2, failures - 1));
      const errMsg = isTimeout ? `Timeout > ${UPSTREAM_TIMEOUT_MS}ms` : err instanceof Error ? err.message : 'Network error';
      roomBackoffs.set(key, {
        failures,
        nextRetryAt: Date.now() + delayMs,
        lastError: errMsg,
      });

      pushLog({
        timestamp: new Date().toISOString(),
        provider,
        room,
        kind: 'result',
        httpStatus: isTimeout ? 504 : 502,
        latencyMs,
        cacheHit: false,
        stale: Boolean(cached),
        note: errMsg,
      });

      if (cached) {
        return {
          ...cached.data,
          cacheHit: true,
          stale: true,
          error: `${errMsg} — showing cached data`,
        };
      }

      return {
        provider,
        room,
        tableLabel: getTableLabel(provider, room),
        endpointPath,
        statusRoom: 'unknown',
        nextStep: null,
        nextStepLabel: 'ERROR',
        percenWin: null,
        tobCurrent: null,
        historyStatus: [],
        historyGraph: [],
        outcomeHistory: [],
        isHotRoom: false,
        httpStatus: isTimeout ? 504 : 502,
        latencyMs,
        fetchedAt: new Date().toISOString(),
        cacheHit: false,
        stale: false,
        hadFailPrefix: false,
        error: errMsg,
        rawBodySnippet: '',
        rawJson: null,
      };
    } finally {
      releaseUpstreamSlot();
      inFlightResults.delete(key);
    }
  })();

  inFlightResults.set(key, promise);
  return promise;
}

function extractOutcomes(items: unknown[]): OutcomeCode[] {
  const outcomes: OutcomeCode[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const raw = String(rec.result ?? rec.winner ?? rec.win ?? rec.type ?? '').trim().toUpperCase();
    if (raw.startsWith('B')) outcomes.push('B');
    else if (raw.startsWith('P')) outcomes.push('P');
    else if (raw.startsWith('T')) outcomes.push('T');
  }
  return outcomes;
}

async function fetchRoomBeadRoad(
  provider: ProviderId,
  room: number,
  ttlMs = 8000,
  forceRefresh = false
): Promise<BeadRoadResult> {
  const key = `${provider}:${room}:history`;
  const now = Date.now();
  const cached = historyCache.get(key);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    return {
      items: cached.data,
      outcomes: cached.outcomes,
      httpStatus: cached.httpStatus,
      latencyMs: 0,
      cacheHit: true,
      error: cached.error,
    };
  }

  if (now < globalCircuitOpenUntil) {
    if (cached) {
      return {
        items: cached.data,
        outcomes: cached.outcomes,
        httpStatus: cached.httpStatus,
        latencyMs: 0,
        cacheHit: true,
        error: cached.error,
      };
    }
    return { items: [], outcomes: [], httpStatus: 503, latencyMs: 0, cacheHit: false, error: 'Circuit breaker open' };
  }

  const existing = inFlightHistory.get(key);
  if (existing) {
    return existing;
  }

  const endpointPath = getEndpointPath(provider, 'history');
  const targetUrl = `${UPSTREAM_BASE}/${endpointPath}?room=${room}`;

  const promise = (async (): Promise<BeadRoadResult> => {
    await acquireUpstreamSlot();
    const t0 = Date.now();
    try {
      totalUpstreamRequests++;
      upstreamTimestamps.push(t0);
      pruneWindow(upstreamTimestamps, 60_000, t0);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
      const res = await fetch(targetUrl, { headers: UPSTREAM_HEADERS, signal: controller.signal });
      clearTimeout(timeoutId);
      const latencyMs = Date.now() - t0;
      const text = (await res.text()).trim();
      let parsed: unknown[] = [];
      let error: string | null = null;
      if (text) {
        let jsonText = text;
        if (!jsonText.startsWith('[') && !jsonText.startsWith('{')) {
          const idx = jsonText.indexOf('[');
          if (idx > 0) jsonText = jsonText.slice(idx);
        }
        try {
          const json = JSON.parse(jsonText);
          parsed = Array.isArray(json) ? json : [];
        } catch {
          error = `Invalid JSON (${res.status})`;
        }
      }
      const outcomes = extractOutcomes(parsed);
      historyCache.set(key, {
        data: parsed,
        outcomes,
        expiresAt: Date.now() + ttlMs,
        httpStatus: res.status,
        latencyMs,
        error,
      });
      pushLog({
        timestamp: new Date().toISOString(),
        provider,
        room,
        kind: 'history',
        httpStatus: res.status,
        latencyMs,
        cacheHit: false,
        stale: false,
        note: error ?? `Loaded ${parsed.length} rounds`,
      });
      return { items: parsed, outcomes, httpStatus: res.status, latencyMs, cacheHit: false, error };
    } catch (err) {
      const latencyMs = Date.now() - t0;
      const msg = err instanceof Error ? err.message : 'Fetch error';
      return { items: [], outcomes: [], httpStatus: 502, latencyMs, cacheHit: false, error: msg };
    } finally {
      releaseUpstreamSlot();
      inFlightHistory.delete(key);
    }
  })();

  inFlightHistory.set(key, promise);
  return promise;
}

function buildTelemetry() {
  const now = Date.now();
  pruneWindow(upstreamTimestamps, 60_000, now);
  pruneWindow(clientTimestamps, 60_000, now);

  const sortedLat = [...recentLatencies].sort((a, b) => a - b);
  const avgLatencyMs =
    sortedLat.length > 0 ? Math.round(sortedLat.reduce((acc, v) => acc + v, 0) / sortedLat.length) : 0;
  const p95LatencyMs = sortedLat.length > 0 ? sortedLat[Math.floor(sortedLat.length * 0.95)] ?? sortedLat[sortedLat.length - 1] : 0;

  const cacheHitRatio =
    totalClientRequests > 0 ? Math.round((totalCacheHits / totalClientRequests) * 100) : 0;

  const circuitState =
    now < globalCircuitOpenUntil
      ? 'open'
      : globalConsecutiveFailures > 0
      ? 'degraded'
      : 'closed';

  return {
    upstreamServer: 'nginx/1.18.0 (Ubuntu)',
    corsOriginRequired: 'https://xn--b3cw4apb2b3e1a1gxc.com',
    totalClientRequests,
    totalUpstreamRequests,
    totalCacheHits,
    cacheHitRatio,
    upstreamRpm: upstreamTimestamps.length,
    clientRpm: clientTimestamps.length,
    activeUpstream,
    queuedRequests: queueWaiters.length,
    maxConcurrentUpstream: MAX_CONCURRENT_UPSTREAM,
    minDispatchGapMs: MIN_UPSTREAM_GAP_MS,
    avgLatencyMs,
    p95LatencyMs,
    totalHttp200,
    totalHttp429,
    totalHttp5xx,
    totalTimeouts,
    totalMalformed,
    circuitState,
    circuitCooldownSec: Math.max(0, Math.ceil((globalCircuitOpenUntil - now) / 1000)),
    activeBackoffRooms: Array.from(roomBackoffs.entries())
      .filter(([, b]) => b.nextRetryAt > now)
      .map(([k, b]) => ({
        key: k,
        failures: b.failures,
        cooldownSec: Math.ceil((b.nextRetryAt - now) / 1000),
        lastError: b.lastError,
      })),
    recentLogs: requestLogs.slice(0, 60),
  };
}

function parseProvidersParam(raw: unknown): ProviderId[] {
  const str = typeof raw === 'string' ? raw : 'sexy,sa';
  const parts = str
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ProviderId => s === 'sexy' || s === 'sa');
  return parts.length > 0 ? Array.from(new Set(parts)) : ['sexy', 'sa'];
}

function parseRoomsParam(raw: unknown): number[] {
  const str = typeof raw === 'string' ? raw : '1,2,3,4,5,6,7,8,9,10,11,12,13,14';
  const nums = str
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 20);
  const unique = Array.from(new Set(nums)).slice(0, 20);
  return unique.length > 0 ? unique : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
}

// --- Server-Side Telegram Background Streak Monitor ---
const MONITOR_CONFIG_PATH = path.resolve(__dirname, '.telegram-monitor.json');

function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim());
}

function loadMonitorConfig(): TelegramMonitorConfig {
  const defaults: TelegramMonitorConfig = {
    enabled: isTelegramConfigured(),
    intervalSec: 10,
    providers: ['sexy', 'sa'],
    rooms: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    formula: 1,
    minStreak: 6,
    notifyWin: true,
    notifyLoss: true,
  };
  try {
    if (fs.existsSync(MONITOR_CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(MONITOR_CONFIG_PATH, 'utf8')) as Partial<TelegramMonitorConfig>;
      return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
        intervalSec:
          typeof raw.intervalSec === 'number' && raw.intervalSec >= 5 && raw.intervalSec <= 60
            ? raw.intervalSec
            : defaults.intervalSec,
        providers:
          Array.isArray(raw.providers) && raw.providers.length > 0
            ? raw.providers.filter((p): p is ProviderId => p === 'sexy' || p === 'sa')
            : defaults.providers,
        rooms:
          Array.isArray(raw.rooms) && raw.rooms.length > 0
            ? raw.rooms.filter((r) => Number.isInteger(r) && r >= 1 && r <= 20)
            : defaults.rooms,
        formula:
          typeof raw.formula === 'number' && raw.formula >= 1 && raw.formula <= 5
            ? raw.formula
            : defaults.formula,
        minStreak:
          typeof raw.minStreak === 'number' && raw.minStreak >= 3 && raw.minStreak <= 20
            ? raw.minStreak
            : defaults.minStreak,
        notifyWin: typeof raw.notifyWin === 'boolean' ? raw.notifyWin : defaults.notifyWin,
        notifyLoss: typeof raw.notifyLoss === 'boolean' ? raw.notifyLoss : defaults.notifyLoss,
      };
    }
  } catch {
    // Fallback to defaults if config file is corrupted
  }
  return defaults;
}

function saveMonitorConfig(cfg: TelegramMonitorConfig) {
  try {
    fs.writeFileSync(MONITOR_CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  } catch {
    // Ignore read-only filesystem errors
  }
}

let monitorConfig: TelegramMonitorConfig = loadMonitorConfig();
let backgroundTimer: ReturnType<typeof setInterval> | null = null;
let backgroundPollRunning = false;
let lastBackgroundPollAt: string | null = null;
let alertLogSeq = 1;
const alertLogs: TelegramAlertLogEntry[] = [];
const alertStates = new Map<string, { type: 'win' | 'loss'; length: number; updatedAt: string }>();

function pushAlertLog(entry: Omit<TelegramAlertLogEntry, 'id'>) {
  alertLogs.unshift({ id: alertLogSeq++, ...entry });
  if (alertLogs.length > 60) alertLogs.length = 60;
}

type AlignedStep = 'W' | 'L' | '-';

function buildAlignedFormulaSequence(
  outcomeHistory: OutcomeCode[],
  historyGraph: number[]
): AlignedStep[] {
  if (!Array.isArray(outcomeHistory) || outcomeHistory.length === 0) {
    return (historyGraph ?? []).map((v) => (v === 1 ? 'W' : 'L'));
  }

  const seq: AlignedStep[] = [];
  let gIdx = 0;

  for (let i = 0; i < outcomeHistory.length; i++) {
    if (i < 6) continue;
    if (outcomeHistory[i] === 'T') {
      seq.push('-');
    } else if (gIdx < historyGraph.length) {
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

function getTrailingStreak(item: NormalizedRoomResult): {
  type: 'win' | 'loss' | null;
  length: number;
  tieCount: number;
  tokens: AlignedStep[];
} {
  const seq = buildAlignedFormulaSequence(item.outcomeHistory, item.historyGraph);
  if (seq.length === 0) {
    return { type: null, length: 0, tieCount: 0, tokens: [] };
  }

  // Tie ('-') counts as 'loss' for alert streak evaluation
  const toOutcome = (step: AlignedStep): 'win' | 'loss' => (step === 'W' ? 'win' : 'loss');
  const targetType = toOutcome(seq[seq.length - 1]);

  let length = 0;
  let tieCount = 0;
  const tokens: AlignedStep[] = [];

  for (let i = seq.length - 1; i >= 0; i--) {
    const step = seq[i];
    if (toOutcome(step) === targetType) {
      length++;
      if (step === '-') tieCount++;
      tokens.unshift(step);
    } else {
      break;
    }
  }

  return { type: targetType, length, tieCount, tokens };
}

function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function stripTelegramHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function sendTelegramMessage(text: string): Promise<{ ok: boolean; error: string | null }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { ok: false, error: 'ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN หรือ TELEGRAM_CHAT_ID ใน Secrets' };
  }
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    clearTimeout(tid);
    if (!res.ok) {
      const body = await res.text();
      return { ok: false, error: `Telegram HTTP ${res.status}: ${body.slice(0, 120)}` };
    }
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Telegram send failed' };
  }
}

async function evaluateStreakAlerts(items: NormalizedRoomResult[], formula: number) {
  for (const item of items) {
    if (item.statusRoom !== '1' || item.nextStepLabel === 'ERROR') continue;

    const key = `${item.provider}:${item.room}:f${formula}`;
    const cur = getTrailingStreak(item);

    if (!cur.type || cur.length < monitorConfig.minStreak) {
      alertStates.delete(key);
      continue;
    }

    if (cur.type === 'win' && !monitorConfig.notifyWin) continue;
    if (cur.type === 'loss' && !monitorConfig.notifyLoss) continue;

    const prev = alertStates.get(key);
    const shouldNotify = !prev || prev.type !== cur.type || cur.length > prev.length;
    if (!shouldNotify) continue;

    const nowIso = new Date().toISOString();
    alertStates.set(key, { type: cur.type, length: cur.length, updatedAt: nowIso });

    const providerShort = item.provider === 'sexy' ? 'Sexy' : 'SA';
    const roomStr = `#${String(item.room).padStart(2, '0')}`;
    const typeWord = cur.type === 'win' ? 'ชนะ' : 'แพ้';

    let nextSig = '⏳ รอผล';
    if (item.nextStepLabel === 'PLAYER' || item.nextStepLabel === 'BANKER') {
      const flipped =
        cur.type === 'win'
          ? item.nextStepLabel === 'PLAYER'
            ? 'BANKER'
            : 'PLAYER'
          : item.nextStepLabel;
      const baseSig = flipped === 'PLAYER' ? '🔵 Player' : '🔴 Banker';
      nextSig = cur.type === 'win' ? `${baseSig} (สวน)` : baseSig;
    }

    const tobText = item.tobCurrent !== null ? `${item.tobCurrent}/3` : '-';
    const tieNote = cur.tieCount > 0 ? ` · รวมเสมอ ${cur.tieCount}` : '';

    const msg = [
      `<b>${escapeTelegramHtml(providerShort)} ${roomStr}</b> - ${typeWord} ${cur.length} >> ${nextSig}`,
      `${escapeTelegramHtml(item.tableLabel)} · สูตร ${formula} · ทบ ${tobText}${tieNote}`,
    ].join('\n');

    const sent = await sendTelegramMessage(msg);
    pushAlertLog({
      timestamp: nowIso,
      provider: item.provider,
      room: item.room,
      tableLabel: item.tableLabel,
      formula,
      streakType: cur.type,
      streakLength: cur.length,
      delivered: sent.ok,
      error: sent.error,
      messagePreview: stripTelegramHtml(msg),
    });
  }
}

// --- Persistent Continuous Streak History (Never Resets Across Shoes) ---
const STREAK_HISTORY_PATH = path.resolve(__dirname, '.streak-history.json');

interface StreakRoomHistoryRecord {
  key: string;
  provider: ProviderId;
  room: number;
  tableLabel: string;
  formula: number;
  startedAt: string;
  updatedAt: string;
  shoeCount: number;
  totalHands: number;
  totalWins: number;
  totalLosses: number;
  totalTies: number;
  maxWinStreak: number;
  maxLossStreak: number;
  currentType: 'win' | 'loss' | 'none';
  currentLength: number;
  winRunCounts: Record<string, number>;
  lossRunCounts: Record<string, number>;
  lastShoeSeq: AlignedStep[];
  recentSteps: AlignedStep[];
}

interface PersistedStreakStore {
  trackingStartedAt: string;
  lastUpdatedAt: string | null;
  autoRecord: boolean;
  rooms: Record<string, StreakRoomHistoryRecord>;
}

function loadStreakStore(): PersistedStreakStore {
  const nowIso = new Date().toISOString();
  const defaults: PersistedStreakStore = {
    trackingStartedAt: nowIso,
    lastUpdatedAt: null,
    autoRecord: true,
    rooms: {},
  };
  try {
    if (fs.existsSync(STREAK_HISTORY_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STREAK_HISTORY_PATH, 'utf8')) as Partial<PersistedStreakStore>;
      return {
        trackingStartedAt: typeof raw.trackingStartedAt === 'string' ? raw.trackingStartedAt : nowIso,
        lastUpdatedAt: typeof raw.lastUpdatedAt === 'string' ? raw.lastUpdatedAt : null,
        autoRecord: typeof raw.autoRecord === 'boolean' ? raw.autoRecord : true,
        rooms: raw.rooms && typeof raw.rooms === 'object' ? raw.rooms : {},
      };
    }
  } catch {
    // Fallback to clean store if JSON is corrupted
  }
  return defaults;
}

let streakStore: PersistedStreakStore = loadStreakStore();
let streakFlushTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSaveStreakStore() {
  if (streakFlushTimer) return;
  streakFlushTimer = setTimeout(() => {
    streakFlushTimer = null;
    try {
      fs.writeFileSync(STREAK_HISTORY_PATH, JSON.stringify(streakStore), 'utf8');
    } catch {
      // Ignore read-only filesystem errors
    }
  }, 1200);
}

function appendAlignedStep(rec: StreakRoomHistoryRecord, step: AlignedStep) {
  const outcome: 'win' | 'loss' = step === 'W' ? 'win' : 'loss';
  rec.totalHands++;
  if (outcome === 'win') rec.totalWins++;
  else rec.totalLosses++;
  if (step === '-') rec.totalTies++;

  rec.recentSteps.push(step);
  if (rec.recentSteps.length > 180) {
    rec.recentSteps.shift();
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

function isSameShoeSequence(prev: AlignedStep[], cur: AlignedStep[]): boolean {
  if (prev.length === 0 || cur.length < prev.length) return false;
  const checkLen = Math.min(6, prev.length);
  for (let i = 0; i < checkLen; i++) {
    if (prev[i] !== cur[i]) return false;
  }
  return true;
}

function recordRoomsIntoStreakHistory(items: NormalizedRoomResult[], formula: number) {
  let dirty = false;
  const nowIso = new Date().toISOString();

  for (const item of items) {
    if (item.statusRoom !== '1' || item.nextStepLabel === 'ERROR') continue;
    if (item.outcomeHistory.length === 0 && item.historyGraph.length === 0) continue;

    const key = `${item.provider}:${item.room}:f${formula}`;
    let rec = streakStore.rooms[key];
    if (item.outcomeHistory.length === 0 && rec && rec.lastShoeSeq.length > 0) {
      // Wait for beadRoad outcomeHistory so Tie ('-') positions stay accurate
      continue;
    }

    const curSeq = buildAlignedFormulaSequence(item.outcomeHistory, item.historyGraph);
    if (curSeq.length === 0) continue;

    if (!rec) {
      rec = {
        key,
        provider: item.provider,
        room: item.room,
        tableLabel: item.tableLabel,
        formula,
        startedAt: nowIso,
        updatedAt: nowIso,
        shoeCount: 1,
        totalHands: 0,
        totalWins: 0,
        totalLosses: 0,
        totalTies: 0,
        maxWinStreak: 0,
        maxLossStreak: 0,
        currentType: 'none',
        currentLength: 0,
        winRunCounts: {},
        lossRunCounts: {},
        lastShoeSeq: [],
        recentSteps: [],
      };
      streakStore.rooms[key] = rec;
    }

    rec.tableLabel = item.tableLabel;
    const prevSeq = rec.lastShoeSeq;
    let newSteps: AlignedStep[] = [];

    if (prevSeq.length === 0) {
      newSteps = curSeq;
    } else if (isSameShoeSequence(prevSeq, curSeq)) {
      if (curSeq.length > prevSeq.length) {
        newSteps = curSeq.slice(prevSeq.length);
      }
    } else {
      // New shoe started: keep continuous streak state and append all hands of the new shoe
      rec.shoeCount += 1;
      newSteps = curSeq;
    }

    if (newSteps.length > 0) {
      for (const step of newSteps) {
        appendAlignedStep(rec, step);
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

  if (dirty) {
    scheduleSaveStreakStore();
  }
}

function computeRunStatsWithActive(
  completedCounts: Record<string, number>,
  activeLength: number
): { avg: number; distribution: Record<number, number> } {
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

function buildCumulativeStreakReport(formula: number, providers: ProviderId[]) {
  const matching = Object.values(streakStore.rooms).filter(
    (rec) => rec.formula === formula && providers.includes(rec.provider) && rec.totalHands > 0
  );

  const winDistTotal = new Map<number, number>();
  const lossDistTotal = new Map<number, number>();
  let totalShoes = 0;
  let totalHands = 0;
  let totalWins = 0;
  let totalLosses = 0;
  let totalTies = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let sumWinRunLen = 0;
  let sumWinRunCount = 0;
  let sumLossRunLen = 0;
  let sumLossRunCount = 0;

  const rows = matching
    .map((rec) => {
      const winStats = computeRunStatsWithActive(
        rec.winRunCounts,
        rec.currentType === 'win' ? rec.currentLength : 0
      );
      const lossStats = computeRunStatsWithActive(
        rec.lossRunCounts,
        rec.currentType === 'loss' ? rec.currentLength : 0
      );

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

      totalShoes += rec.shoeCount;
      totalHands += rec.totalHands;
      totalWins += rec.totalWins;
      totalLosses += rec.totalLosses;
      totalTies += rec.totalTies;
      maxWinStreak = Math.max(maxWinStreak, rec.maxWinStreak);
      maxLossStreak = Math.max(maxLossStreak, rec.maxLossStreak);

      return {
        key: rec.key,
        provider: rec.provider,
        room: rec.room,
        tableLabel: rec.tableLabel,
        formula: rec.formula,
        startedAt: rec.startedAt,
        updatedAt: rec.updatedAt,
        shoeCount: rec.shoeCount,
        totalHands: rec.totalHands,
        totalWins: rec.totalWins,
        totalLosses: rec.totalLosses,
        totalTies: rec.totalTies,
        maxWinStreak: rec.maxWinStreak,
        maxLossStreak: rec.maxLossStreak,
        avgWinStreak: winStats.avg,
        avgLossStreak: lossStats.avg,
        currentType: rec.currentType,
        currentLength: rec.currentLength,
        recentSteps: rec.recentSteps.slice(-60),
      };
    })
    .sort((a, b) => b.maxLossStreak - a.maxLossStreak || b.totalHands - a.totalHands);

  const toBuckets = (m: Map<number, number>) =>
    Array.from(m.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([streakLen, count]) => ({ streakLen, count }));

  return {
    formula,
    trackingStartedAt: streakStore.trackingStartedAt,
    lastUpdatedAt: streakStore.lastUpdatedAt,
    backgroundRecording: Boolean(backgroundTimer),
    roomsAnalyzed: rows.length,
    totalShoes,
    totalHands,
    totalWins,
    totalLosses,
    totalTies,
    maxWinStreak,
    maxLossStreak,
    avgWinStreak: sumWinRunCount > 0 ? Number((sumWinRunLen / sumWinRunCount).toFixed(2)) : 0,
    avgLossStreak: sumLossRunCount > 0 ? Number((sumLossRunLen / sumLossRunCount).toFixed(2)) : 0,
    lossDistribution: toBuckets(lossDistTotal),
    winDistribution: toBuckets(winDistTotal),
    rows,
  };
}

async function runBackgroundPollOnce() {
  const telegramActive = monitorConfig.enabled && isTelegramConfigured();
  if ((!telegramActive && !streakStore.autoRecord) || backgroundPollRunning) return;
  backgroundPollRunning = true;
  try {
    const intervalSec = telegramActive ? monitorConfig.intervalSec : 15;
    const ttlMs = Math.max(4000, intervalSec * 1000 - 500);
    const providers = telegramActive ? monitorConfig.providers : (['sexy', 'sa'] as ProviderId[]);
    const rooms = telegramActive ? monitorConfig.rooms : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
    const formula = monitorConfig.formula;

    const tasks: Array<Promise<NormalizedRoomResult>> = [];
    for (const provider of providers) {
      for (const room of rooms) {
        tasks.push(
          fetchRoomResult(provider, room, formula, ttlMs, false).then(async (result) => {
            if (result.statusRoom === '1' && result.nextStepLabel !== 'ERROR') {
              const bead = await fetchRoomBeadRoad(provider, room, Math.max(ttlMs, 8000), false);
              return { ...result, outcomeHistory: bead.outcomes };
            }
            return result;
          })
        );
      }
    }
    const items = await Promise.all(tasks);
    lastBackgroundPollAt = new Date().toISOString();
    recordRoomsIntoStreakHistory(items, formula);
    if (telegramActive) {
      await evaluateStreakAlerts(items, formula);
    }
  } finally {
    backgroundPollRunning = false;
  }
}

function restartBackgroundScheduler() {
  if (backgroundTimer) {
    clearInterval(backgroundTimer);
    backgroundTimer = null;
  }
  const telegramActive = monitorConfig.enabled && isTelegramConfigured();
  if (telegramActive || streakStore.autoRecord) {
    const intervalSec = telegramActive ? monitorConfig.intervalSec : 15;
    void runBackgroundPollOnce();
    backgroundTimer = setInterval(() => {
      void runBackgroundPollOnce();
    }, intervalSec * 1000);
  }
}

function buildTelegramStatus() {
  return {
    configured: isTelegramConfigured(),
    hasBotToken: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    hasChatId: Boolean(process.env.TELEGRAM_CHAT_ID?.trim()),
    workerRunning: Boolean(backgroundTimer),
    lastBackgroundPollAt,
    config: monitorConfig,
    activeStreaks: Array.from(alertStates.entries()).map(([key, st]) => ({
      key,
      type: st.type,
      length: st.length,
      updatedAt: st.updatedAt,
    })),
    recentAlerts: alertLogs.slice(0, 40),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, telemetry: buildTelemetry() });
  });

  app.get('/api/telemetry', (_req: Request, res: Response) => {
    res.json(buildTelemetry());
  });

  app.post('/api/cache/clear', (_req: Request, res: Response) => {
    resultCache.clear();
    historyCache.clear();
    roomBackoffs.clear();
    globalConsecutiveFailures = 0;
    globalCircuitOpenUntil = 0;
    res.json({ ok: true, clearedAt: new Date().toISOString() });
  });

  app.get('/api/telegram/status', (_req: Request, res: Response) => {
    res.json(buildTelegramStatus());
  });

  app.post('/api/telegram/config', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const nextConfig: TelegramMonitorConfig = {
      enabled: typeof body.enabled === 'boolean' ? body.enabled : monitorConfig.enabled,
      intervalSec:
        typeof body.intervalSec === 'number' && body.intervalSec >= 5 && body.intervalSec <= 60
          ? Math.round(body.intervalSec)
          : monitorConfig.intervalSec,
      providers: Array.isArray(body.providers)
        ? parseProvidersParam(body.providers.join(','))
        : monitorConfig.providers,
      rooms: Array.isArray(body.rooms)
        ? parseRoomsParam(body.rooms.join(','))
        : monitorConfig.rooms,
      formula:
        typeof body.formula === 'number' && body.formula >= 1 && body.formula <= 5
          ? Math.round(body.formula)
          : monitorConfig.formula,
      minStreak:
        typeof body.minStreak === 'number' && body.minStreak >= 3 && body.minStreak <= 20
          ? Math.round(body.minStreak)
          : monitorConfig.minStreak,
      notifyWin: typeof body.notifyWin === 'boolean' ? body.notifyWin : monitorConfig.notifyWin,
      notifyLoss: typeof body.notifyLoss === 'boolean' ? body.notifyLoss : monitorConfig.notifyLoss,
    };

    if (nextConfig.formula !== monitorConfig.formula || nextConfig.minStreak !== monitorConfig.minStreak) {
      alertStates.clear();
    }
    monitorConfig = nextConfig;
    saveMonitorConfig(monitorConfig);
    restartBackgroundScheduler();
    res.json(buildTelegramStatus());
  });

  app.post('/api/telegram/test', async (_req: Request, res: Response) => {
    const nowIso = new Date().toISOString();
    const text = [
      `🔔 <b>ทดสอบแจ้งเตือน</b> (เกณฑ์ ≥ ${monitorConfig.minStreak} ตา · นับเสมอเป็นแพ้)`,
      `ตัวอย่าง: <b>Sexy #09</b> - แพ้ ${monitorConfig.minStreak} >> 🔵 Player (สูตร ${monitorConfig.formula} · ทุก ${monitorConfig.intervalSec} วิ)`,
    ].join('\n');

    const sent = await sendTelegramMessage(text);
    pushAlertLog({
      timestamp: nowIso,
      provider: 'system',
      room: 0,
      tableLabel: 'Test Message',
      formula: monitorConfig.formula,
      streakType: 'test',
      streakLength: monitorConfig.minStreak,
      delivered: sent.ok,
      error: sent.error,
      messagePreview: stripTelegramHtml(text),
    });
    res.status(sent.ok ? 200 : 400).json({ ok: sent.ok, error: sent.error, status: buildTelegramStatus() });
  });

  app.get('/api/batch', async (req: Request, res: Response) => {
    const providers = parseProvidersParam(req.query.providers);
    const rooms = parseRoomsParam(req.query.rooms);
    const formulaRaw = Number.parseInt(String(req.query.formula ?? '1'), 10);
    const formula = Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5 ? formulaRaw : 1;
    const ttlRaw = Number.parseInt(String(req.query.ttl ?? String(DEFAULT_CACHE_TTL_MS)), 10);
    const ttlMs = Number.isInteger(ttlRaw) ? Math.min(60_000, Math.max(3000, ttlRaw)) : DEFAULT_CACHE_TTL_MS;
    const force = req.query.force === '1' || req.query.force === 'true';
    const includeOutcomes = req.query.includeOutcomes !== '0' && req.query.includeOutcomes !== 'false';

    const tasks: Array<Promise<NormalizedRoomResult>> = [];
    for (const provider of providers) {
      for (const room of rooms) {
        tasks.push(
          fetchRoomResult(provider, room, formula, ttlMs, force).then(async (result) => {
            if (includeOutcomes && result.statusRoom === '1' && result.nextStepLabel !== 'ERROR') {
              const bead = await fetchRoomBeadRoad(provider, room, Math.max(ttlMs, 8000), force);
              return { ...result, outcomeHistory: bead.outcomes };
            }
            return result;
          })
        );
      }
    }

    const items = await Promise.all(tasks);
    recordRoomsIntoStreakHistory(items, formula);
    res.json({
      fetchedAt: new Date().toISOString(),
      providers,
      rooms,
      formula,
      ttlMs,
      items,
      telemetry: buildTelemetry(),
    });
  });

  app.get('/api/streaks/history', (req: Request, res: Response) => {
    const providers = parseProvidersParam(req.query.providers);
    const formulaRaw = Number.parseInt(String(req.query.formula ?? '1'), 10);
    const formula = Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5 ? formulaRaw : 1;
    res.json(buildCumulativeStreakReport(formula, providers));
  });

  app.post('/api/streaks/config', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.autoRecord === 'boolean') {
      streakStore.autoRecord = body.autoRecord;
      scheduleSaveStreakStore();
      restartBackgroundScheduler();
    }
    const providers = parseProvidersParam(req.query.providers);
    const formulaRaw = Number.parseInt(String(req.query.formula ?? '1'), 10);
    const formula = Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5 ? formulaRaw : 1;
    res.json({ ok: true, autoRecord: streakStore.autoRecord, report: buildCumulativeStreakReport(formula, providers) });
  });

  app.post('/api/streaks/reset', (req: Request, res: Response) => {
    const formulaRaw = Number.parseInt(String(req.body?.formula ?? ''), 10);
    if (Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5) {
      for (const [k, rec] of Object.entries(streakStore.rooms)) {
        if (rec.formula === formulaRaw) {
          delete streakStore.rooms[k];
        }
      }
      if (Object.keys(streakStore.rooms).length === 0) {
        streakStore.trackingStartedAt = new Date().toISOString();
        streakStore.lastUpdatedAt = null;
      }
    } else {
      streakStore.trackingStartedAt = new Date().toISOString();
      streakStore.lastUpdatedAt = null;
      streakStore.rooms = {};
    }
    try {
      fs.writeFileSync(STREAK_HISTORY_PATH, JSON.stringify(streakStore), 'utf8');
    } catch {
      // Ignore read-only filesystem errors
    }
    res.json({ ok: true, trackingStartedAt: streakStore.trackingStartedAt });
  });

  app.get('/api/room/:provider/:room', async (req: Request, res: Response) => {
    const rawProvider = String(req.params.provider ?? '').toLowerCase();
    if (rawProvider !== 'sexy' && rawProvider !== 'sa') {
      res.status(400).json({ error: 'Invalid provider. Expected "sexy" or "sa".' });
      return;
    }
    const room = Number.parseInt(String(req.params.room ?? ''), 10);
    if (!Number.isInteger(room) || room < 1 || room > 20) {
      res.status(400).json({ error: 'Invalid room number. Expected integer 1..20.' });
      return;
    }
    const formulaRaw = Number.parseInt(String(req.query.formula ?? '1'), 10);
    const formula = Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5 ? formulaRaw : 1;
    const force = req.query.force === '1' || req.query.force === 'true';
    const includeHistory = req.query.includeHistory === '1' || req.query.includeHistory === 'true';

    const result = await fetchRoomResult(rawProvider, room, formula, DEFAULT_CACHE_TTL_MS, force);
    const beadRoad = includeHistory ? await fetchRoomBeadRoad(rawProvider, room, 8000, force) : null;
    const enrichedResult = beadRoad ? { ...result, outcomeHistory: beadRoad.outcomes } : result;
    recordRoomsIntoStreakHistory([enrichedResult], formula);

    res.json({
      result: enrichedResult,
      beadRoad,
      telemetry: buildTelemetry(),
    });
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

  const port = Number(process.env.PORT ?? 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`SiriAPI Auto-Monitor listening on http://0.0.0.0:${port}`);
    restartBackgroundScheduler();
  });
}

startServer();
