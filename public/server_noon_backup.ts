// @ts-nocheck
var __defProp = Object.defineProperty;
var __name = (target, value) =>
  __defProp(target, "name", { value, configurable: true });
import "dotenv/config";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPSTREAM_BASE = "https://siriapi.com/sagame";
const UPSTREAM_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Origin: "https://xn--b3cw4apb2b3e1a1gxc.com",
  Referer: "https://xn--b3cw4apb2b3e1a1gxc.com/",
  Accept: "application/json, text/javascript, */*; q=0.01",
};
const SA_TABLE_LABELS = {
  1: "Table E01 / D01",
  2: "Table E02 / D02",
  3: "Table E03 / D03",
  4: "Table E04 / D04",
  5: "Table E05 / D05",
  6: "Table E06 / D06",
  7: "Table E07 / D07",
  8: "Table E08 / D08",
};
function getTableLabel(_provider, room) {
  return SA_TABLE_LABELS[room] ?? `Table SA-${room}`;
}
__name(getTableLabel, "getTableLabel");
function getEndpointPath(_provider, kind) {
  return kind === "result" ? "get-result02.php" : "get-sagame.php";
}
__name(getEndpointPath, "getEndpointPath");
const DEFAULT_CACHE_TTL_MS = 5e3;
const MIN_UPSTREAM_GAP_MS = 45;
const MAX_CONCURRENT_UPSTREAM = 5;
const UPSTREAM_TIMEOUT_MS = 6500;
const resultCache = new Map();
const historyCache = new Map();
const roomRoundFallbackMap = new Map();
const inFlightResults = new Map();
const inFlightHistory = new Map();
const roomBackoffs = new Map();
let activeUpstream = 0;
let lastDispatchAt = 0;
const queueWaiters = [];
let globalConsecutiveFailures = 0;
let globalCircuitOpenUntil = 0;
async function acquireUpstreamSlot() {
  if (activeUpstream >= MAX_CONCURRENT_UPSTREAM) {
    await new Promise((resolve) => queueWaiters.push(resolve));
  }
  activeUpstream++;
  const now = Date.now();
  const waitMs = Math.max(0, lastDispatchAt + MIN_UPSTREAM_GAP_MS - now);
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastDispatchAt = Date.now();
}
__name(acquireUpstreamSlot, "acquireUpstreamSlot");
function releaseUpstreamSlot() {
  activeUpstream = Math.max(0, activeUpstream - 1);
  const next = queueWaiters.shift();
  if (next) next();
}
__name(releaseUpstreamSlot, "releaseUpstreamSlot");
function isHotByGraph(historyGraph) {
  if (!Array.isArray(historyGraph) || historyGraph.length < 4) return false;
  const n = historyGraph.length;
  return (
    historyGraph[n - 1] === 1 &&
    historyGraph[n - 2] === 1 &&
    historyGraph[n - 3] === 1 &&
    historyGraph[n - 4] === 1
  );
}
__name(isHotByGraph, "isHotByGraph");
function parseUpstreamPayload(
  provider,
  room,
  endpointPath,
  httpStatus,
  latencyMs,
  rawText,
) {
  const trimmed = rawText.trim();
  const nowIso = new Date().toISOString();
  const tableLabel = getTableLabel(provider, room);
  if (httpStatus >= 500 || httpStatus === 429 || !trimmed) {
    return {
      provider,
      room,
      tableLabel,
      endpointPath,
      statusRoom: "unknown",
      nextStep: null,
      nextStepLabel: "ERROR",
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
      error: !trimmed
        ? `HTTP ${httpStatus} (Empty Body)`
        : `HTTP ${httpStatus}`,
      rawBodySnippet: trimmed.slice(0, 300),
      rawJson: null,
    };
  }
  let jsonText = trimmed;
  let hadFailPrefix = false;
  if (!jsonText.startsWith("{") && !jsonText.startsWith("[")) {
    const firstBrace = jsonText.indexOf("{");
    if (firstBrace > 0) {
      hadFailPrefix = true;
      jsonText = jsonText.slice(firstBrace);
    }
  }
  let parsed = null;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      provider,
      room,
      tableLabel,
      endpointPath,
      statusRoom: "unknown",
      nextStep: null,
      nextStepLabel: "ERROR",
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
  const sagame = parsed?.sagame ?? parsed;
  const rawStatus =
    sagame?.status_room != null ? String(sagame.status_room) : "unknown";
  const statusRoom =
    rawStatus === "1" ? "1" : rawStatus === "0" ? "0" : "unknown";
  const nextStepVal = sagame?.next_step !== void 0 ? sagame.next_step : null;
  const nextStepStr = nextStepVal === null ? null : String(nextStepVal);
  let nextStepLabel = "WAIT";
  if (statusRoom === "0") {
    nextStepLabel = "SHUFFLE";
  } else if (nextStepStr === "0") {
    nextStepLabel = "PLAYER";
  } else if (nextStepStr === "2") {
    nextStepLabel = "BANKER";
  } else {
    nextStepLabel = "WAIT";
  }
  const rawPercen = sagame?.percen_win;
  const percenWin =
    rawPercen !== void 0 &&
    rawPercen !== null &&
    !Number.isNaN(Number(rawPercen))
      ? Number(rawPercen)
      : null;
  const rawTob = sagame?.tob_current;
  const tobCurrent =
    rawTob !== void 0 && rawTob !== null && !Number.isNaN(Number(rawTob))
      ? Number(rawTob)
      : null;
  const historyStatus = Array.isArray(sagame?.history_status)
    ? sagame.history_status
    : [];
  const historyGraph = Array.isArray(sagame?.history_graph)
    ? sagame.history_graph.map((v) => Number(v))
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
    error: hadFailPrefix
      ? 'Upstream prefixed "Fail :" before JSON (auto-recovered)'
      : null,
    rawBodySnippet: trimmed.slice(0, 300),
    rawJson: parsed,
  };
}
__name(parseUpstreamPayload, "parseUpstreamPayload");
async function fetchRoomResult(provider, room, formula, ttlMs, forceRefresh) {
  const key = `${provider}:${room}:f${formula}`;
  const now = Date.now();
  const cached = resultCache.get(key);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    const hit = { ...cached.data, cacheHit: true, stale: false };
    return hit;
  }
  if (now < globalCircuitOpenUntil) {
    const remainingSec = Math.ceil((globalCircuitOpenUntil - now) / 1e3);
    if (cached) {
      return {
        ...cached.data,
        cacheHit: true,
        stale: true,
        error: `Global circuit breaker active (${remainingSec}s cooldown) \u2014 serving cached snapshot`,
      };
    }
    return {
      provider,
      room,
      tableLabel: getTableLabel(provider, room),
      endpointPath: getEndpointPath(provider, "result"),
      statusRoom: "unknown",
      nextStep: null,
      nextStepLabel: "ERROR",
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
      rawBodySnippet: "",
      rawJson: null,
    };
  }
  const backoff = roomBackoffs.get(key);
  if (!forceRefresh && backoff && now < backoff.nextRetryAt) {
    const sec = Math.ceil((backoff.nextRetryAt - now) / 1e3);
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
      endpointPath: getEndpointPath(provider, "result"),
      statusRoom: "unknown",
      nextStep: null,
      nextStepLabel: "ERROR",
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
      rawBodySnippet: "",
      rawJson: null,
    };
  }
  const existing = inFlightResults.get(key);
  if (existing) {
    return existing;
  }
  const endpointPath = getEndpointPath(provider, "result");
  const targetUrl = `${UPSTREAM_BASE}/${endpointPath}?room=${room}&formula=${formula}`;
  const promise = (async () => {
    await acquireUpstreamSlot();
    const t0 = Date.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(),
        UPSTREAM_TIMEOUT_MS,
      );
      const res = await fetch(targetUrl, {
        method: "GET",
        headers: UPSTREAM_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const latencyMs = Date.now() - t0;
      const rawText = await res.text();
      const normalized = parseUpstreamPayload(
        provider,
        room,
        endpointPath,
        res.status,
        latencyMs,
        rawText,
      );
      if (res.status === 200 && normalized.nextStepLabel !== "ERROR") {
        globalConsecutiveFailures = 0;
        roomBackoffs.delete(key);
        resultCache.set(key, {
          data: normalized,
          expiresAt: Date.now() + ttlMs,
          fetchedAtMs: Date.now(),
        });
      } else {
        if (res.status === 429 || res.status >= 500) {
          const prev = roomBackoffs.get(key);
          const failures = (prev?.failures ?? 0) + 1;
          const delayMs = Math.min(6e4, 1e4 * Math.pow(2, failures - 1));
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
            globalCircuitOpenUntil = Date.now() + 2e4;
          }
        }
      }
      return normalized;
    } catch (err) {
      const latencyMs = Date.now() - t0;
      const isTimeout = err instanceof Error && err.name === "AbortError";
      globalConsecutiveFailures++;
      if (globalConsecutiveFailures >= 8) {
        globalCircuitOpenUntil = Date.now() + 2e4;
      }
      const prev = roomBackoffs.get(key);
      const failures = (prev?.failures ?? 0) + 1;
      const delayMs = Math.min(6e4, 1e4 * Math.pow(2, failures - 1));
      const errMsg = isTimeout
        ? `Timeout > ${UPSTREAM_TIMEOUT_MS}ms`
        : err instanceof Error
          ? err.message
          : "Network error";
      roomBackoffs.set(key, {
        failures,
        nextRetryAt: Date.now() + delayMs,
        lastError: errMsg,
      });
      if (cached) {
        return {
          ...cached.data,
          cacheHit: true,
          stale: true,
          error: `${errMsg} \u2014 showing cached data`,
        };
      }
      return {
        provider,
        room,
        tableLabel: getTableLabel(provider, room),
        endpointPath,
        statusRoom: "unknown",
        nextStep: null,
        nextStepLabel: "ERROR",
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
        rawBodySnippet: "",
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
__name(fetchRoomResult, "fetchRoomResult");
function extractOutcomes(items) {
  const outcomes = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const raw = String(rec.result ?? rec.winner ?? rec.win ?? rec.type ?? "")
      .trim()
      .toUpperCase();
    if (raw.startsWith("B")) outcomes.push("B");
    else if (raw.startsWith("P")) outcomes.push("P");
    else if (raw.startsWith("T")) outcomes.push("T");
  }
  return outcomes;
}
__name(extractOutcomes, "extractOutcomes");
function extractLastRoundAt(items) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item || typeof item !== "object") continue;
    const rawDate = item.date;
    if (typeof rawDate !== "string") continue;
    const trimmed = rawDate.trim();
    if (!trimmed) continue;
    const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(trimmed)
      ? `${trimmed.replace(/\s+/, "T")}+08:00`
      : trimmed;
    const ms = Date.parse(normalized);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return null;
}
__name(extractLastRoundAt, "extractLastRoundAt");
function computeRoundTiming(provider, statusRoom, outcomeCount, lastRoundAt) {
  const roundDurationSec = 30;
  if (statusRoom !== "1" || outcomeCount < 6 || !lastRoundAt) {
    return { lastRoundAt, roundDurationSec, timeleftSec: null };
  }
  const ts = Date.parse(lastRoundAt);
  if (!Number.isFinite(ts)) {
    return { lastRoundAt: null, roundDurationSec, timeleftSec: null };
  }
  const elapsedSec = Math.max(0, Math.floor((Date.now() - ts) / 1e3));
  const timeleftSec =
    elapsedSec <= roundDurationSec ? roundDurationSec - elapsedSec : 0;
  return { lastRoundAt, roundDurationSec, timeleftSec };
}
__name(computeRoundTiming, "computeRoundTiming");
async function fetchRoomBeadRoad(
  provider,
  room,
  ttlMs = 8e3,
  forceRefresh = false,
) {
  const key = `${provider}:${room}:history`;
  const now = Date.now();
  const cached = historyCache.get(key);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    return {
      items: cached.data,
      outcomes: cached.outcomes,
      lastRoundAt: cached.lastRoundAt,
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
        lastRoundAt: cached.lastRoundAt,
        httpStatus: cached.httpStatus,
        latencyMs: 0,
        cacheHit: true,
        error: cached.error,
      };
    }
    return {
      items: [],
      outcomes: [],
      lastRoundAt: null,
      httpStatus: 503,
      latencyMs: 0,
      cacheHit: false,
      error: "Circuit breaker open",
    };
  }
  const existing = inFlightHistory.get(key);
  if (existing) {
    return existing;
  }
  const endpointPath = getEndpointPath(provider, "history");
  const targetUrl = `${UPSTREAM_BASE}/${endpointPath}?room=${room}`;
  const promise = (async () => {
    await acquireUpstreamSlot();
    const t0 = Date.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(),
        UPSTREAM_TIMEOUT_MS,
      );
      const res = await fetch(targetUrl, {
        headers: UPSTREAM_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const latencyMs = Date.now() - t0;
      const text = (await res.text()).trim();
      let parsed = [];
      let error = null;
      if (text) {
        let jsonText = text;
        if (!jsonText.startsWith("[") && !jsonText.startsWith("{")) {
          const idx = jsonText.indexOf("[");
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
      let lastRoundAt = extractLastRoundAt(parsed);
      const prevTracker = roomRoundFallbackMap.get(key);
      const firstOutcome = outcomes[0] ?? null;
      if (!lastRoundAt) {
        if (
          prevTracker &&
          prevTracker.len > 0 &&
          outcomes.length > prevTracker.len &&
          firstOutcome === prevTracker.firstOutcome
        ) {
          lastRoundAt = new Date().toISOString();
        } else if (
          prevTracker &&
          outcomes.length === prevTracker.len &&
          firstOutcome === prevTracker.firstOutcome
        ) {
          lastRoundAt = prevTracker.lastRoundAt;
        }
      }
      roomRoundFallbackMap.set(key, {
        len: outcomes.length,
        firstOutcome,
        lastRoundAt,
      });
      historyCache.set(key, {
        data: parsed,
        outcomes,
        lastRoundAt,
        expiresAt: Date.now() + ttlMs,
        httpStatus: res.status,
        latencyMs,
        error,
      });
      return {
        items: parsed,
        outcomes,
        lastRoundAt,
        httpStatus: res.status,
        latencyMs,
        cacheHit: false,
        error,
      };
    } catch (err) {
      const latencyMs = Date.now() - t0;
      const msg = err instanceof Error ? err.message : "Fetch error";
      return {
        items: [],
        outcomes: [],
        lastRoundAt: cached?.lastRoundAt ?? null,
        httpStatus: 502,
        latencyMs,
        cacheHit: false,
        error: msg,
      };
    } finally {
      releaseUpstreamSlot();
      inFlightHistory.delete(key);
    }
  })();
  inFlightHistory.set(key, promise);
  return promise;
}
__name(fetchRoomBeadRoad, "fetchRoomBeadRoad");
function parseProvidersParam(_raw) {
  return ["sa"];
}
__name(parseProvidersParam, "parseProvidersParam");
function parseRoomsParam(raw) {
  const str = typeof raw === "string" ? raw : "1,2,3,4,5,6,7,8";
  const nums = str
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 8);
  const unique = Array.from(new Set(nums)).slice(0, 8);
  return unique.length > 0 ? unique : [1, 2, 3, 4, 5, 6, 7, 8];
}
__name(parseRoomsParam, "parseRoomsParam");
let backgroundTimer = null;
let backgroundPollRunning = false;
function buildAlignedFormulaSequence(outcomeHistory, historyGraph) {
  if (!Array.isArray(outcomeHistory) || outcomeHistory.length === 0) {
    return (historyGraph ?? []).map((v) => (v === 1 ? "W" : "L"));
  }
  const seq = [];
  let gIdx = 0;
  for (let i = 0; i < outcomeHistory.length; i++) {
    if (i < 6) continue;
    if (outcomeHistory[i] === "T") {
      seq.push("-");
    } else if (gIdx < historyGraph.length) {
      seq.push(historyGraph[gIdx] === 1 ? "W" : "L");
      gIdx++;
    }
  }
  while (gIdx < historyGraph.length) {
    seq.push(historyGraph[gIdx] === 1 ? "W" : "L");
    gIdx++;
  }
  return seq;
}
__name(buildAlignedFormulaSequence, "buildAlignedFormulaSequence");
const STREAK_HISTORY_PATH = path.resolve(__dirname, ".streak-history.json");
const STREAK_RULE_VERSION = 2;
function computeAltStatsFromSteps(steps) {
  let maxAltStreak = 0;
  let curAlt = 0;
  let prevOutcome = null;
  const altRunCounts = {};
  for (const step of steps) {
    if (step === "-") continue;
    const outcome = step === "W" ? "win" : "loss";
    if (prevOutcome === null) {
      curAlt = 1;
    } else if (prevOutcome !== outcome) {
      curAlt++;
      if (curAlt >= 2 && curAlt > maxAltStreak) {
        maxAltStreak = curAlt;
      }
    } else {
      if (curAlt >= 2) {
        const k = String(curAlt);
        altRunCounts[k] = (altRunCounts[k] ?? 0) + 1;
      }
      curAlt = 1;
    }
    prevOutcome = outcome;
  }
  return { maxAltStreak, currentAltLength: curAlt, altRunCounts };
}
__name(computeAltStatsFromSteps, "computeAltStatsFromSteps");
function loadStreakStore() {
  const nowIso = new Date().toISOString();
  const defaults = {
    ruleVersion: STREAK_RULE_VERSION,
    trackingStartedAt: nowIso,
    lastUpdatedAt: null,
    autoRecord: true,
    rooms: {},
  };
  try {
    if (fs.existsSync(STREAK_HISTORY_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STREAK_HISTORY_PATH, "utf8"));
      if (raw.ruleVersion !== STREAK_RULE_VERSION) {
        return defaults;
      }
      const rooms = {};
      if (raw.rooms && typeof raw.rooms === "object") {
        for (const [k, r] of Object.entries(raw.rooms)) {
          if (!r || typeof r !== "object" || !k.startsWith("sa:")) continue;
          const rec = r;
          if (!Number.isInteger(rec.room) || rec.room < 1 || rec.room > 8)
            continue;
          if (
            typeof rec.maxAltStreak !== "number" ||
            !rec.altRunCounts ||
            typeof rec.currentAltLength !== "number"
          ) {
            const backfilled = computeAltStatsFromSteps(
              Array.isArray(rec.recentSteps) ? rec.recentSteps : [],
            );
            rec.maxAltStreak = backfilled.maxAltStreak;
            rec.currentAltLength = backfilled.currentAltLength;
            rec.altRunCounts = backfilled.altRunCounts;
          }
          if (!Array.isArray(rec.shoes)) {
            rec.shoes =
              Array.isArray(rec.lastShoeSeq) && rec.lastShoeSeq.length > 0
                ? [
                    {
                      shoeNo: rec.shoeCount || 1,
                      startedAt: rec.startedAt || nowIso,
                      endedAt: rec.updatedAt || nowIso,
                      steps: rec.lastShoeSeq.join(""),
                      handCount: rec.lastShoeSeq.length + 6,
                      finished: false,
                    },
                  ]
                : [];
          }
          rooms[k] = rec;
        }
      }
      return {
        ruleVersion: STREAK_RULE_VERSION,
        trackingStartedAt:
          typeof raw.trackingStartedAt === "string"
            ? raw.trackingStartedAt
            : nowIso,
        lastUpdatedAt:
          typeof raw.lastUpdatedAt === "string" ? raw.lastUpdatedAt : null,
        autoRecord: typeof raw.autoRecord === "boolean" ? raw.autoRecord : true,
        rooms,
      };
    }
  } catch {}
  return defaults;
}
__name(loadStreakStore, "loadStreakStore");
let streakStore = loadStreakStore();
let streakFlushTimer = null;
function scheduleSaveStreakStore() {
  if (streakFlushTimer) return;
  streakFlushTimer = setTimeout(() => {
    streakFlushTimer = null;
    try {
      fs.writeFileSync(
        STREAK_HISTORY_PATH,
        JSON.stringify(streakStore),
        "utf8",
      );
    } catch {}
  }, 1200);
}
__name(scheduleSaveStreakStore, "scheduleSaveStreakStore");
function appendAlignedStep(rec, step) {
  if (step === "-") {
    rec.totalTies++;
    rec.recentSteps.push(step);
    if (rec.recentSteps.length > 180) {
      rec.recentSteps.shift();
    }
    return;
  }
  const outcome = step === "W" ? "win" : "loss";
  const prevOutcome = rec.currentType;
  rec.totalHands++;
  if (outcome === "win") rec.totalWins++;
  else rec.totalLosses++;
  rec.recentSteps.push(step);
  if (rec.recentSteps.length > 180) {
    rec.recentSteps.shift();
  }
  if (prevOutcome === "none") {
    rec.currentAltLength = 1;
  } else if (prevOutcome !== outcome) {
    rec.currentAltLength = (rec.currentAltLength || 1) + 1;
    if (
      rec.currentAltLength >= 2 &&
      rec.currentAltLength > (rec.maxAltStreak ?? 0)
    ) {
      rec.maxAltStreak = rec.currentAltLength;
    }
  } else {
    if ((rec.currentAltLength ?? 0) >= 2) {
      const ak = String(rec.currentAltLength);
      rec.altRunCounts[ak] = (rec.altRunCounts[ak] ?? 0) + 1;
    }
    rec.currentAltLength = 1;
  }
  if (rec.currentType === outcome) {
    rec.currentLength++;
  } else {
    if (rec.currentType === "win" && rec.currentLength > 0) {
      const k = String(rec.currentLength);
      rec.winRunCounts[k] = (rec.winRunCounts[k] ?? 0) + 1;
    } else if (rec.currentType === "loss" && rec.currentLength > 0) {
      const k = String(rec.currentLength);
      rec.lossRunCounts[k] = (rec.lossRunCounts[k] ?? 0) + 1;
    }
    rec.currentType = outcome;
    rec.currentLength = 1;
  }
  if (outcome === "win" && rec.currentLength > rec.maxWinStreak) {
    rec.maxWinStreak = rec.currentLength;
  }
  if (outcome === "loss" && rec.currentLength > rec.maxLossStreak) {
    rec.maxLossStreak = rec.currentLength;
  }
}
__name(appendAlignedStep, "appendAlignedStep");
function isSameShoeSequence(prev, cur) {
  if (prev.length === 0 || cur.length < prev.length) return false;
  const checkLen = Math.min(6, prev.length);
  for (let i = 0; i < checkLen; i++) {
    if (prev[i] !== cur[i]) return false;
  }
  return true;
}
__name(isSameShoeSequence, "isSameShoeSequence");
function recordRoomsIntoStreakHistory(items, formula) {
  let dirty = false;
  const nowIso = new Date().toISOString();
  for (const item of items) {
    if (item.room < 1 || item.room > 8) continue;
    if (item.statusRoom !== "1" || item.nextStepLabel === "ERROR") continue;
    if (item.outcomeHistory.length === 0 && item.historyGraph.length === 0)
      continue;
    const key = `${item.provider}:${item.room}:f${formula}`;
    let rec = streakStore.rooms[key];
    if (item.outcomeHistory.length === 0 && rec && rec.lastShoeSeq.length > 0) {
      continue;
    }
    const curSeq = buildAlignedFormulaSequence(
      item.outcomeHistory,
      item.historyGraph,
    );
    if (curSeq.length === 0) continue;
    const curHandCount =
      item.outcomeHistory.length > 0
        ? item.outcomeHistory.length
        : curSeq.length + 6;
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
        maxAltStreak: 0,
        currentType: "none",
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
    if (!Array.isArray(rec.shoes)) {
      rec.shoes =
        rec.lastShoeSeq.length > 0
          ? [
              {
                shoeNo: rec.shoeCount || 1,
                startedAt: rec.startedAt || nowIso,
                endedAt: rec.updatedAt || nowIso,
                steps: rec.lastShoeSeq.join(""),
                handCount: rec.lastShoeSeq.length + 6,
                finished: false,
              },
            ]
          : [];
    }
    rec.tableLabel = item.tableLabel;
    const prevSeq = rec.lastShoeSeq;
    let newSteps = [];
    let isNewShoe = false;
    if (prevSeq.length === 0) {
      newSteps = curSeq;
    } else if (isSameShoeSequence(prevSeq, curSeq)) {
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
    const curStepsStr = curSeq.join("");
    if (isNewShoe || rec.shoes.length === 0) {
      rec.shoes.push({
        shoeNo: rec.shoeCount,
        startedAt: nowIso,
        endedAt: nowIso,
        steps: curStepsStr,
        handCount: curHandCount,
        finished: false,
      });
      if (rec.shoes.length > 300) {
        rec.shoes.shift();
      }
      dirty = true;
    } else {
      const activeShoe = rec.shoes[rec.shoes.length - 1];
      if (
        activeShoe.steps !== curStepsStr ||
        (activeShoe.handCount ?? 0) < curHandCount
      ) {
        activeShoe.steps = curStepsStr;
        activeShoe.handCount = Math.max(
          activeShoe.handCount ?? 0,
          curHandCount,
        );
        activeShoe.endedAt = nowIso;
        dirty = true;
      }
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
__name(recordRoomsIntoStreakHistory, "recordRoomsIntoStreakHistory");
function computeRunStatsWithActive(completedCounts, activeLength) {
  const dist = {};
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
__name(computeRunStatsWithActive, "computeRunStatsWithActive");
function buildCumulativeStreakReport(formula, providers) {
  const matching = Object.values(streakStore.rooms).filter(
    (rec) =>
      rec.formula === formula &&
      providers.includes(rec.provider) &&
      rec.room >= 1 &&
      rec.room <= 8 &&
      rec.totalHands > 0,
  );
  const winDistTotal = new Map();
  const lossDistTotal = new Map();
  const altDistTotal = new Map();
  let totalShoes = 0;
  let totalHands = 0;
  let totalWins = 0;
  let totalLosses = 0;
  let totalTies = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let maxAltStreak = 0;
  let sumWinRunLen = 0;
  let sumWinRunCount = 0;
  let sumLossRunLen = 0;
  let sumLossRunCount = 0;
  let sumAltRunLen = 0;
  let sumAltRunCount = 0;
  const rows = matching
    .map((rec) => {
      const winStats = computeRunStatsWithActive(
        rec.winRunCounts,
        rec.currentType === "win" ? rec.currentLength : 0,
      );
      const lossStats = computeRunStatsWithActive(
        rec.lossRunCounts,
        rec.currentType === "loss" ? rec.currentLength : 0,
      );
      const activeAltLen =
        (rec.currentAltLength ?? 0) >= 2 ? rec.currentAltLength : 0;
      const altStats = computeRunStatsWithActive(
        rec.altRunCounts ?? {},
        activeAltLen,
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
      for (const [lenStr, cnt] of Object.entries(altStats.distribution)) {
        const len = Number(lenStr);
        altDistTotal.set(len, (altDistTotal.get(len) ?? 0) + cnt);
        sumAltRunLen += len * cnt;
        sumAltRunCount += cnt;
      }
      totalShoes += rec.shoeCount;
      totalHands += rec.totalHands;
      totalWins += rec.totalWins;
      totalLosses += rec.totalLosses;
      totalTies += rec.totalTies;
      maxWinStreak = Math.max(maxWinStreak, rec.maxWinStreak);
      maxLossStreak = Math.max(maxLossStreak, rec.maxLossStreak);
      maxAltStreak = Math.max(maxAltStreak, rec.maxAltStreak ?? 0);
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
        maxAltStreak: rec.maxAltStreak ?? 0,
        avgWinStreak: winStats.avg,
        avgLossStreak: lossStats.avg,
        avgAltStreak: altStats.avg,
        currentType: rec.currentType,
        currentLength: rec.currentLength,
        currentAltLength: activeAltLen,
        recentSteps: rec.recentSteps.slice(-60),
        shoes: (rec.shoes ?? []).map((s) => ({
          shoeNo: s.shoeNo,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          steps: s.steps,
          handCount:
            s.handCount ?? (s.steps.length > 0 ? s.steps.length + 6 : 0),
          finished: s.finished,
        })),
      };
    })
    .sort(
      (a, b) =>
        b.maxLossStreak - a.maxLossStreak || b.totalHands - a.totalHands,
    );
  const toBuckets = __name(
    (m) =>
      Array.from(m.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([streakLen, count]) => ({ streakLen, count })),
    "toBuckets",
  );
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
    maxAltStreak,
    avgWinStreak:
      sumWinRunCount > 0
        ? Number((sumWinRunLen / sumWinRunCount).toFixed(2))
        : 0,
    avgLossStreak:
      sumLossRunCount > 0
        ? Number((sumLossRunLen / sumLossRunCount).toFixed(2))
        : 0,
    avgAltStreak:
      sumAltRunCount > 0
        ? Number((sumAltRunLen / sumAltRunCount).toFixed(2))
        : 0,
    lossDistribution: toBuckets(lossDistTotal),
    winDistribution: toBuckets(winDistTotal),
    altDistribution: toBuckets(altDistTotal),
    rows,
  };
}
__name(buildCumulativeStreakReport, "buildCumulativeStreakReport");
async function runBackgroundPollOnce() {
  if (!streakStore.autoRecord || backgroundPollRunning) return;
  backgroundPollRunning = true;
  try {
    const ttlMs = 14500;
    const rooms = [1, 2, 3, 4, 5, 6, 7, 8];
    const baseFormula = 1;
    const collected = [];
    const tasks = rooms.map((room) =>
      fetchRoomResult("sa", room, baseFormula, ttlMs, false).then(
        async (baseResult) => {
          if (
            baseResult.statusRoom === "1" &&
            baseResult.nextStepLabel !== "ERROR"
          ) {
            const bead = await fetchRoomBeadRoad("sa", room, ttlMs, false);
            collected.push({ ...baseResult, outcomeHistory: bead.outcomes });
          } else {
            collected.push(baseResult);
          }
        },
      ),
    );
    await Promise.all(tasks);
    if (collected.length > 0) {
      recordRoomsIntoStreakHistory(collected, baseFormula);
    }
  } finally {
    backgroundPollRunning = false;
  }
}
__name(runBackgroundPollOnce, "runBackgroundPollOnce");
function restartBackgroundScheduler() {
  if (backgroundTimer) {
    clearInterval(backgroundTimer);
    backgroundTimer = null;
  }
  if (streakStore.autoRecord) {
    void runBackgroundPollOnce();
    backgroundTimer = setInterval(() => {
      void runBackgroundPollOnce();
    }, 15e3);
  }
}
__name(restartBackgroundScheduler, "restartBackgroundScheduler");
const BOOKMARKLET_CONFIG_PATH = path.resolve(
  __dirname,
  ".bookmarklet-config.json",
);
const SERVER_SA_CHIP_VALUES = [
  5, 10, 20, 25, 30, 40, 50, 100, 150, 200, 250, 300, 400, 500, 700, 800, 1e3,
  1500, 2e3, 2500, 3e3, 4e3, 5e3, 7e3, 8e3, 1e4, 15e3, 2e4, 25e3, 3e4, 4e4, 5e4,
  8e4, 1e5, 15e4, 2e5, 3e5, 5e5,
];
const FIXED_SA_ROOM_CODE_MAP = {
  1: "D01",
  2: "D02",
  3: "D03",
  4: "D04",
  5: "D05",
  6: "D06",
  7: "D07",
  8: "D08",
};
const DEFAULT_SERVER_STEPS = [10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4];
const DEFAULT_SERVER_BOOKMARKLET_CONFIG = {
  apiBase: "",
  minStreak: 10,
  includeAltStreak: true,
  chips: [10, 50, 200, 1e3, 5e3],
  steps: [...DEFAULT_SERVER_STEPS],
  autoReturnLobbyOnWin: true,
  stopAfterMaxStepLoss: true,
  keepAliveLobbyAll: true,
  autoSyncChips: true,
  pollIntervalMs: 2e3,
  roomCodeMap: { ...FIXED_SA_ROOM_CODE_MAP },
  updatedAt: new Date().toISOString(),
};
function deriveOptimalChipsServer(steps) {
  const clean = steps
    .map((n2) => Math.max(1, Math.round(Number(n2) || 0)))
    .filter((n2) => n2 > 0);
  if (clean.length === 0) return [10, 50, 200, 1e3, 5e3];
  if (
    clean.length === DEFAULT_SERVER_STEPS.length &&
    clean.every((v, idx) => v === DEFAULT_SERVER_STEPS[idx])
  ) {
    return [10, 50, 200, 1e3, 5e3];
  }
  const candSet = new Set([5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4]);
  const maxStep = Math.max(...clean, 5e3);
  for (const st of clean) {
    for (const c of SERVER_SA_CHIP_VALUES) {
      if (c <= st && st % c === 0) candSet.add(c);
    }
  }
  let candidates = Array.from(candSet)
    .filter((c) => SERVER_SA_CHIP_VALUES.includes(c) && c <= maxStep)
    .sort((a, b) => a - b);
  if (candidates.length > 14) {
    const preferred = candidates.filter((c) => clean.includes(c));
    const extras = candidates
      .filter((c) => !clean.includes(c))
      .slice(0, Math.max(0, 14 - preferred.length));
    candidates = Array.from(new Set([...preferred, ...extras])).sort(
      (a, b) => a - b,
    );
  }
  if (candidates.length < 5) candidates = SERVER_SA_CHIP_VALUES.slice(0, 10);
  let bestCombo = [10, 50, 200, 1e3, 5e3];
  let bestScore = Infinity;
  const n = candidates.length;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const combo = [
              candidates[a],
              candidates[b],
              candidates[c],
              candidates[d],
              candidates[e],
            ];
            let remTotal = 0;
            let clickTotal = 0;
            for (const target of clean) {
              let rem = target;
              for (let idx = 4; idx >= 0; idx--) {
                if (rem >= combo[idx]) {
                  const clks = Math.floor(rem / combo[idx]);
                  clickTotal += clks;
                  rem -= clks * combo[idx];
                }
              }
              remTotal += rem;
            }
            const score = remTotal * 1e4 + clickTotal;
            if (score < bestScore) {
              bestScore = score;
              bestCombo = combo;
            }
          }
        }
      }
    }
  }
  return bestCombo;
}
__name(deriveOptimalChipsServer, "deriveOptimalChipsServer");
function normalizeBookmarkletConfigPayload(raw, base) {
  const nextSteps =
    Array.isArray(raw.steps) && raw.steps.length === 10
      ? raw.steps.map((v, idx) => {
          const n = Math.round(Number(v));
          return Number.isFinite(n) && n > 0 ? n : base.steps[idx];
        })
      : [...base.steps];
  return {
    apiBase:
      typeof raw.apiBase === "string"
        ? raw.apiBase.trim().replace(/\/+$/, "")
        : base.apiBase,
    minStreak:
      typeof raw.minStreak === "number" && Number.isFinite(raw.minStreak)
        ? Math.min(30, Math.max(1, Math.round(raw.minStreak)))
        : base.minStreak,
    includeAltStreak:
      typeof raw.includeAltStreak === "boolean"
        ? raw.includeAltStreak
        : base.includeAltStreak,
    chips: deriveOptimalChipsServer(nextSteps),
    steps: nextSteps,
    autoReturnLobbyOnWin:
      typeof raw.autoReturnLobbyOnWin === "boolean"
        ? raw.autoReturnLobbyOnWin
        : base.autoReturnLobbyOnWin,
    stopAfterMaxStepLoss:
      typeof raw.stopAfterMaxStepLoss === "boolean"
        ? raw.stopAfterMaxStepLoss
        : base.stopAfterMaxStepLoss,
    keepAliveLobbyAll:
      typeof raw.keepAliveLobbyAll === "boolean"
        ? raw.keepAliveLobbyAll
        : base.keepAliveLobbyAll,
    autoSyncChips: true,
    pollIntervalMs:
      typeof raw.pollIntervalMs === "number" &&
      Number.isFinite(raw.pollIntervalMs)
        ? Math.min(1e4, Math.max(1500, Math.round(raw.pollIntervalMs)))
        : base.pollIntervalMs,
    roomCodeMap: { ...FIXED_SA_ROOM_CODE_MAP },
    updatedAt:
      typeof raw.updatedAt === "string" && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}
__name(normalizeBookmarkletConfigPayload, "normalizeBookmarkletConfigPayload");
function loadBookmarkletConfig() {
  try {
    if (fs.existsSync(BOOKMARKLET_CONFIG_PATH)) {
      const parsed = JSON.parse(
        fs.readFileSync(BOOKMARKLET_CONFIG_PATH, "utf8"),
      );
      return normalizeBookmarkletConfigPayload(
        parsed,
        DEFAULT_SERVER_BOOKMARKLET_CONFIG,
      );
    }
  } catch {}
  return {
    ...DEFAULT_SERVER_BOOKMARKLET_CONFIG,
    chips: [...DEFAULT_SERVER_BOOKMARKLET_CONFIG.chips],
    steps: [...DEFAULT_SERVER_BOOKMARKLET_CONFIG.steps],
    roomCodeMap: { ...FIXED_SA_ROOM_CODE_MAP },
  };
}
__name(loadBookmarkletConfig, "loadBookmarkletConfig");
function saveBookmarkletConfig(cfg) {
  try {
    fs.writeFileSync(
      BOOKMARKLET_CONFIG_PATH,
      JSON.stringify(cfg, null, 2),
      "utf8",
    );
  } catch {}
}
__name(saveBookmarkletConfig, "saveBookmarkletConfig");
let savedBookmarkletConfig = loadBookmarkletConfig();
function getRequestOrigin(req) {
  const proto = String(
    req.headers["x-forwarded-proto"] || req.protocol || "http",
  )
    .split(",")[0]
    .trim();
  const host = String(
    req.headers["x-forwarded-host"] || req.get("host") || "localhost:3000",
  )
    .split(",")[0]
    .trim();
  return `${proto}://${host}`;
}
__name(getRequestOrigin, "getRequestOrigin");
async function startServer() {
  const app = express();
  app.use(express.json());
  app.use("/api", (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization",
    );
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/batch", async (req, res) => {
    const providers = parseProvidersParam(req.query.providers);
    const rooms = parseRoomsParam(req.query.rooms);
    const formulaRaw = Number.parseInt(String(req.query.formula ?? "1"), 10);
    const formula =
      Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5
        ? formulaRaw
        : 1;
    const ttlRaw = Number.parseInt(
      String(req.query.ttl ?? String(DEFAULT_CACHE_TTL_MS)),
      10,
    );
    const ttlMs = Number.isInteger(ttlRaw)
      ? Math.min(6e4, Math.max(2e3, ttlRaw))
      : DEFAULT_CACHE_TTL_MS;
    const force = req.query.force === "1" || req.query.force === "true";
    const includeOutcomes =
      req.query.includeOutcomes !== "0" &&
      req.query.includeOutcomes !== "false";
    const allFormulas =
      req.query.allFormulas === "1" || req.query.allFormulas === "true";
    const ALL_FORMULAS = [1, 2, 3, 4, 5];
    const perFormulaResults = new Map();
    for (const f of ALL_FORMULAS) {
      perFormulaResults.set(f, []);
    }
    const toSnapshot = __name(
      (f, r) => ({
        formula: f,
        nextStep: r.nextStep,
        nextStepLabel: r.nextStepLabel,
        percenWin: r.percenWin,
        tobCurrent: r.tobCurrent,
        historyGraph: r.historyGraph,
        isHotRoom: r.isHotRoom,
      }),
      "toSnapshot",
    );
    const tasks = [];
    for (const provider of providers) {
      for (const room of rooms) {
        tasks.push(
          fetchRoomResult(provider, room, formula, ttlMs, force).then(
            async (result) => {
              if (
                result.statusRoom === "1" &&
                result.nextStepLabel !== "ERROR"
              ) {
                const beadPromise = includeOutcomes
                  ? fetchRoomBeadRoad(provider, room, ttlMs, force)
                  : Promise.resolve(null);
                const extraFormulasPromise = allFormulas
                  ? Promise.all(
                      ALL_FORMULAS.map(async (f) => {
                        const fRes =
                          f === formula
                            ? result
                            : await fetchRoomResult(
                                provider,
                                room,
                                f,
                                ttlMs,
                                force,
                              );
                        return { f, fRes };
                      }),
                    )
                  : Promise.resolve(null);
                const [bead, formulaList] = await Promise.all([
                  beadPromise,
                  extraFormulasPromise,
                ]);
                const outcomes = bead ? bead.outcomes : [];
                const timing = computeRoundTiming(
                  provider,
                  result.statusRoom,
                  outcomes.length,
                  bead ? bead.lastRoundAt : null,
                );
                if (formulaList) {
                  for (const { f, fRes } of formulaList) {
                    perFormulaResults
                      .get(f)
                      ?.push({ ...fRes, outcomeHistory: outcomes, ...timing });
                  }
                  return {
                    ...result,
                    outcomeHistory: outcomes,
                    ...timing,
                    formulaSignals: formulaList
                      .map(({ f, fRes }) => toSnapshot(f, fRes))
                      .sort((a, b) => a.formula - b.formula),
                  };
                }
                return { ...result, outcomeHistory: outcomes, ...timing };
              }
              return result;
            },
          ),
        );
      }
    }
    const items = await Promise.all(tasks);
    if (allFormulas) {
      for (const f of ALL_FORMULAS) {
        const list = perFormulaResults.get(f) ?? [];
        if (list.length > 0) {
          recordRoomsIntoStreakHistory(list, f);
        }
      }
    } else {
      recordRoomsIntoStreakHistory(items, formula);
    }
    res.json({
      fetchedAt: new Date().toISOString(),
      providers,
      rooms,
      formula,
      allFormulas,
      ttlMs,
      items,
    });
  });
  app.get("/api/streaks/history", (req, res) => {
    const providers = parseProvidersParam(req.query.providers);
    const formulaRaw = Number.parseInt(String(req.query.formula ?? "1"), 10);
    const formula =
      Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5
        ? formulaRaw
        : 1;
    res.json(buildCumulativeStreakReport(formula, providers));
  });
  app.post("/api/streaks/config", (req, res) => {
    const body = req.body ?? {};
    if (typeof body.autoRecord === "boolean") {
      streakStore.autoRecord = body.autoRecord;
      scheduleSaveStreakStore();
      restartBackgroundScheduler();
    }
    const providers = parseProvidersParam(req.query.providers);
    const formulaRaw = Number.parseInt(String(req.query.formula ?? "1"), 10);
    const formula =
      Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5
        ? formulaRaw
        : 1;
    res.json({
      ok: true,
      autoRecord: streakStore.autoRecord,
      report: buildCumulativeStreakReport(formula, providers),
    });
  });
  app.post("/api/streaks/reset", (req, res) => {
    const formulaRaw = Number.parseInt(String(req.body?.formula ?? ""), 10);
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
      fs.writeFileSync(
        STREAK_HISTORY_PATH,
        JSON.stringify(streakStore),
        "utf8",
      );
    } catch {}
    res.json({ ok: true, trackingStartedAt: streakStore.trackingStartedAt });
  });
  app.get("/api/bookmarklet/config", (req, res) => {
    const reqOrigin = getRequestOrigin(req);
    res.json({
      config: { ...savedBookmarkletConfig, apiBase: reqOrigin },
      savedAt: savedBookmarkletConfig.updatedAt,
      requestOrigin: reqOrigin,
    });
  });
  app.post("/api/bookmarklet/config", (req, res) => {
    const body = req.body ?? {};
    const reqOrigin = getRequestOrigin(req);
    const nextCfg = normalizeBookmarkletConfigPayload(
      { ...body, updatedAt: new Date().toISOString() },
      savedBookmarkletConfig,
    );
    savedBookmarkletConfig = nextCfg;
    saveBookmarkletConfig(nextCfg);
    res.json({
      ok: true,
      config: { ...savedBookmarkletConfig, apiBase: reqOrigin },
      savedAt: savedBookmarkletConfig.updatedAt,
      requestOrigin: reqOrigin,
    });
  });
  app.get("/sa-auto-bookmarklet.js", (req, res) => {
    const publicPath = path.resolve(
      __dirname,
      "public",
      "sa-auto-bookmarklet.js",
    );
    const distPath = path.resolve(__dirname, "dist", "sa-auto-bookmarklet.js");
    const scriptPath = fs.existsSync(publicPath) ? publicPath : distPath;
    if (!fs.existsSync(scriptPath)) {
      res
        .status(404)
        .type("application/javascript")
        .send("/* sa-auto-bookmarklet.js not found */");
      return;
    }
    const reqOrigin = getRequestOrigin(req);
    const runtimeCfg = { ...savedBookmarkletConfig, apiBase: reqOrigin };
    const rawScript = fs.readFileSync(scriptPath, "utf8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.type("application/javascript; charset=utf-8");
    res.send(`window.__SA_BM_SERVER_CFG__=${JSON.stringify(runtimeCfg)};
${rawScript}`);
  });
  app.get("/api/room/:provider/:room", async (req, res) => {
    const rawProvider = String(req.params.provider ?? "").toLowerCase();
    if (rawProvider !== "sa") {
      res.status(400).json({ error: 'Invalid provider. Expected "sa".' });
      return;
    }
    const room = Number.parseInt(String(req.params.room ?? ""), 10);
    if (!Number.isInteger(room) || room < 1 || room > 8) {
      res
        .status(400)
        .json({
          error: "Invalid room number. Expected integer 1..8 (D01-D08).",
        });
      return;
    }
    const formulaRaw = Number.parseInt(String(req.query.formula ?? "1"), 10);
    const formula =
      Number.isInteger(formulaRaw) && formulaRaw >= 1 && formulaRaw <= 5
        ? formulaRaw
        : 1;
    const force = req.query.force === "1" || req.query.force === "true";
    const includeHistory =
      req.query.includeHistory === "1" || req.query.includeHistory === "true";
    const result = await fetchRoomResult(
      rawProvider,
      room,
      formula,
      DEFAULT_CACHE_TTL_MS,
      force,
    );
    const beadRoad = includeHistory
      ? await fetchRoomBeadRoad(rawProvider, room, 8e3, force)
      : null;
    const timing = computeRoundTiming(
      rawProvider,
      result.statusRoom,
      beadRoad ? beadRoad.outcomes.length : 0,
      beadRoad ? beadRoad.lastRoundAt : null,
    );
    const enrichedResult = beadRoad
      ? { ...result, outcomeHistory: beadRoad.outcomes, ...timing }
      : result;
    recordRoomsIntoStreakHistory([enrichedResult], formula);
    res.json({ result: enrichedResult, beadRoad });
  });
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite").then(
      (s) => {
        const e = "default";
        return s[e] && typeof s[e] == "object" && "__esModule" in s[e]
          ? s[e]
          : s;
      },
    );
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: { server: httpServer } },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res
          .status(404)
          .send("Build output not found. Run npm run build first.");
      }
    });
  }
  const port = Number(process.env.PORT ?? 3e3);
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`SiriAPI Auto-Monitor listening on http://0.0.0.0:${port}`);
    restartBackgroundScheduler();
  });
}
__name(startServer, "startServer");
startServer();
export { getEndpointPath, getTableLabel };
