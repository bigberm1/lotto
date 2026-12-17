export interface BookmarkletDefaultsConfig {
  apiBase: string;
  minStreak: number;
  includeAltStreak: boolean;
  chips: [number, number, number, number, number];
  steps: [number, number, number, number, number, number, number, number, number, number];
  autoReturnLobbyOnWin: boolean;
  stopAfterMaxStepLoss: boolean;
  keepAliveLobbyAll: boolean;
  pollIntervalMs: number;
  roomCodeMap: Record<number, string>;
  updatedAt?: string;
  cfgVersion?: string;
}

export const DEFAULT_SA_ROOM_CODE_MAP: Record<number, string> = {
  1: 'D01',
  2: 'D02',
  3: 'D03',
  4: 'D04',
  5: 'D05',
  6: 'D06',
  7: 'D07',
  8: 'D08',
};

export const DEFAULT_MARTINGALE_STEPS: [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
] = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

export const DEFAULT_BOOKMARKLET_CONFIG: BookmarkletDefaultsConfig = {
  apiBase: 'https://siriapi-auto-monitor.ai.studio',
  minStreak: 10,
  includeAltStreak: true,
  chips: [10, 50, 200, 1000, 5000],
  steps: [...DEFAULT_MARTINGALE_STEPS],
  autoReturnLobbyOnWin: true,
  stopAfterMaxStepLoss: true,
  keepAliveLobbyAll: true,
  pollIntervalMs: 2000,
  roomCodeMap: { ...DEFAULT_SA_ROOM_CODE_MAP },
  updatedAt: '2026-12-15T16:35:00.000Z',
  cfgVersion: '2026-12-15-v2',
};

export interface ChipClickStep {
  chipValue: number;
  chipLabel: string;
  slotIndex: number;
  clicks: number;
}

export const SA_CHIP_VALUES = [
  5, 10, 20, 25, 30,
  40, 50, 100, 150, 200,
  250, 300, 400, 500, 700,
  800, 1000, 1500, 2000, 2500,
  3000, 4000, 5000, 7000, 8000,
  10000, 15000, 20000, 25000, 30000,
  40000, 50000, 80000, 100000, 150000,
  200000, 300000, 500000,
] as const;

export type SaChipTuple = [number, number, number, number, number];

export function normalizeAscendingChips(input: number[]): SaChipTuple {
  const result: number[] = [];
  let minAllowedIdx = 0;
  for (let i = 0; i < 5; i++) {
    const maxAllowedIdx = SA_CHIP_VALUES.length - 1 - (4 - i);
    const raw = Number(input[i]) || SA_CHIP_VALUES[minAllowedIdx];
    let bestIdx = minAllowedIdx;
    let bestDiff = Infinity;
    for (let j = minAllowedIdx; j <= maxAllowedIdx; j++) {
      const diff = Math.abs(SA_CHIP_VALUES[j] - raw);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = j;
      }
    }
    result.push(SA_CHIP_VALUES[bestIdx]);
    minAllowedIdx = bestIdx + 1;
  }
  return result as SaChipTuple;
}

export function getValidChipOptionsForSlot(slotIndex: number, currentChips: number[]): number[] {
  const prevVal = slotIndex > 0 ? Number(currentChips[slotIndex - 1]) || 0 : 0;
  let minIdx = 0;
  if (slotIndex > 0) {
    const found = SA_CHIP_VALUES.findIndex((v) => v > prevVal);
    minIdx = found >= 0 ? found : SA_CHIP_VALUES.length - (5 - slotIndex);
  }
  const maxIdx = SA_CHIP_VALUES.length - 1 - (4 - slotIndex);
  return SA_CHIP_VALUES.slice(minIdx, maxIdx + 1);
}

export function updateChipSlotStrict(
  currentChips: SaChipTuple,
  slotIndex: number,
  newValue: number
): SaChipTuple {
  const next = [...currentChips];
  next[slotIndex] = newValue;
  return normalizeAscendingChips(next);
}

export function formatChipLabel(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1000) {
    const k = value / 1000;
    return Number.isInteger(k) ? `${k}K` : `${Number(k.toFixed(1))}K`;
  }
  return String(value);
}

export function parseChipInput(raw: string): number {
  const s = String(raw || '').trim().toUpperCase().replace(/,/g, '');
  if (!s) return 0;
  if (s.endsWith('K')) {
    const n = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 0;
  }
  if (s.endsWith('M')) {
    const n = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1_000_000) : 0;
  }
  const n = Number.parseFloat(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export function decomposeAmountToChips(
  targetAmount: number,
  chips: number[]
): {
  plan: ChipClickStep[];
  totalPlaced: number;
  remainder: number;
} {
  const indexed = chips
    .map((v, idx) => ({ value: Number(v) || 0, slotIndex: idx }))
    .filter((c) => c.value > 0)
    .sort((a, b) => b.value - a.value);

  let remaining = Math.max(0, Math.round(targetAmount));
  const plan: ChipClickStep[] = [];

  for (const c of indexed) {
    if (remaining < c.value) continue;
    const clicks = Math.floor(remaining / c.value);
    if (clicks > 0) {
      plan.push({
        chipValue: c.value,
        chipLabel: formatChipLabel(c.value),
        slotIndex: c.slotIndex,
        clicks,
      });
      remaining -= clicks * c.value;
    }
  }

  const totalPlaced = plan.reduce((acc, item) => acc + item.chipValue * item.clicks, 0);
  return { plan, totalPlaced, remainder: remaining };
}

/**
 * Automatically selects the 5 strictly-ascending SA Gaming chips that cover
 * a 10-step martingale table with minimum remainder and fewest total clicks.
 */
export function deriveOptimalChipsForSteps(steps: number[]): SaChipTuple {
  const cleanSteps = steps
    .map((n) => Math.max(1, Math.round(Number(n) || 0)))
    .filter((n) => n > 0);
  if (cleanSteps.length === 0) {
    return [10, 50, 200, 1000, 5000];
  }
  const isDefaultLadder =
    cleanSteps.length === DEFAULT_MARTINGALE_STEPS.length &&
    cleanSteps.every((v, idx) => v === DEFAULT_MARTINGALE_STEPS[idx]);
  if (isDefaultLadder) {
    return [10, 50, 200, 1000, 5000];
  }

  const maxStep = Math.max(...cleanSteps);
  const candidateSet = new Set<number>([5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]);
  for (const st of cleanSteps) {
    for (const c of SA_CHIP_VALUES) {
      if (c <= st && st % c === 0) {
        candidateSet.add(c);
      }
    }
  }
  let candidates = Array.from(candidateSet)
    .filter((c) => SA_CHIP_VALUES.includes(c as (typeof SA_CHIP_VALUES)[number]) && c <= Math.max(maxStep, 5000))
    .sort((a, b) => a - b);

  if (candidates.length > 14) {
    const stepMatches = candidates.filter((c) => cleanSteps.includes(c));
    const extras = candidates.filter((c) => !cleanSteps.includes(c)).slice(0, Math.max(0, 14 - stepMatches.length));
    candidates = Array.from(new Set([...stepMatches, ...extras])).sort((a, b) => a - b);
  }
  if (candidates.length < 5) {
    candidates = SA_CHIP_VALUES.slice(0, 10);
  }

  let bestCombo: SaChipTuple = normalizeAscendingChips([10, 50, 200, 1000, 5000]);
  let bestScore = Infinity;

  const n = candidates.length;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const combo: SaChipTuple = [
              candidates[a],
              candidates[b],
              candidates[c],
              candidates[d],
              candidates[e],
            ];
            let remTotal = 0;
            let clickTotal = 0;
            for (const target of cleanSteps) {
              const res = decomposeAmountToChips(target, combo);
              remTotal += res.remainder;
              clickTotal += res.plan.reduce((s, p) => s + p.clicks, 0);
            }
            const score = remTotal * 10000 + clickTotal;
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

/**
 * Generates the complete, self-contained readable JS bookmarklet source.
 * Designed to inject into SA Gaming Lobby / Table pages (70% left host, 30% right controller).
 */
export function buildBookmarkletSource(config: BookmarkletDefaultsConfig): string {
  const mergedConfig: BookmarkletDefaultsConfig = {
    ...config,
    updatedAt: config.updatedAt || new Date().toISOString(),
    cfgVersion: config.cfgVersion || '2026-12-15-v2',
  };
  const embeddedDefaults = JSON.stringify(mergedConfig);

  return `(function () {
  'use strict';

  var ROOT_ID = 'sa-bm-root';
  var STYLE_ID = 'sa-bm-style';
  var SPLIT_STYLE_ID = 'sa-bm-split-style';
  var STORAGE_KEY = 'sa_bm_controller_state_v1';
  var SERVER_CFG = (typeof window !== 'undefined' && window.__SA_BM_SERVER_CFG__) ? window.__SA_BM_SERVER_CFG__ : null;
  var DEFAULT_CFG = SERVER_CFG || ${embeddedDefaults};

  var PRESETS_MAP = {
    '10k': {
      label: 'มาตรฐาน 10–10K',
      steps: [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]
    },
    '20': {
      label: 'ทบ ×2 (เริ่ม 20)',
      steps: [20, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240]
    },
    '100': {
      label: 'ทบ ×2 (เริ่ม 100)',
      steps: [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200]
    }
  };

  var existingRoot = document.getElementById(ROOT_ID);
  if (existingRoot && window.__SA_BM_INSTANCE__) {
    window.__SA_BM_INSTANCE__.toggleCollapse();
    return;
  }

  function safeParseJson(str, fallback) {
    try {
      return str ? JSON.parse(str) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_CFG));
  }

  var SA_CHIP_VALUES = ${JSON.stringify(SA_CHIP_VALUES)};

  function normalizeChipsAscending(arr) {
    var out = [];
    var minIdx = 0;
    for (var i = 0; i < 5; i++) {
      var maxIdx = SA_CHIP_VALUES.length - 1 - (4 - i);
      var raw = Number(arr && arr[i]) || SA_CHIP_VALUES[minIdx];
      var bestIdx = minIdx;
      var bestDiff = Infinity;
      for (var j = minIdx; j <= maxIdx; j++) {
        var diff = Math.abs(SA_CHIP_VALUES[j] - raw);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = j;
        }
      }
      out.push(SA_CHIP_VALUES[bestIdx]);
      minIdx = bestIdx + 1;
    }
    return out;
  }

  function getValidChipOptionsForSlot(slotIndex, chips) {
    var prevVal = slotIndex > 0 ? Number(chips[slotIndex - 1]) || 0 : 0;
    var minIdx = 0;
    if (slotIndex > 0) {
      for (var i = 0; i < SA_CHIP_VALUES.length; i++) {
        if (SA_CHIP_VALUES[i] > prevVal) {
          minIdx = i;
          break;
        }
      }
    }
    var maxIdx = SA_CHIP_VALUES.length - 1 - (4 - slotIndex);
    return SA_CHIP_VALUES.slice(minIdx, maxIdx + 1);
  }

  function deriveOptimalChipsJs(steps) {
    var clean = [];
    for (var i = 0; i < (steps ? steps.length : 0); i++) {
      var v = Math.max(1, Math.round(Number(steps[i]) || 0));
      if (v > 0) clean.push(v);
    }
    if (clean.length === 0) return [10, 50, 200, 1000, 5000];
    var defSteps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
    if (clean.length === defSteps.length) {
      var same = true;
      for (var k = 0; k < defSteps.length; k++) {
        if (clean[k] !== defSteps[k]) { same = false; break; }
      }
      if (same) return [10, 50, 200, 1000, 5000];
    }
    var baseCandidates = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
    var candMap = {};
    var maxStep = 5000;
    for (var c0 = 0; c0 < baseCandidates.length; c0++) candMap[baseCandidates[c0]] = true;
    for (var si = 0; si < clean.length; si++) {
      if (clean[si] > maxStep) maxStep = clean[si];
      for (var ci = 0; ci < SA_CHIP_VALUES.length; ci++) {
        var cv = SA_CHIP_VALUES[ci];
        if (cv <= clean[si] && clean[si] % cv === 0) candMap[cv] = true;
      }
    }
    var candidates = [];
    for (var cj = 0; cj < SA_CHIP_VALUES.length; cj++) {
      if (candMap[SA_CHIP_VALUES[cj]] && SA_CHIP_VALUES[cj] <= maxStep) candidates.push(SA_CHIP_VALUES[cj]);
    }
    if (candidates.length > 14) {
      var preferred = [];
      for (var p0 = 0; p0 < candidates.length; p0++) {
        if (clean.indexOf(candidates[p0]) !== -1) preferred.push(candidates[p0]);
      }
      for (var p1 = 0; p1 < candidates.length && preferred.length < 14; p1++) {
        if (preferred.indexOf(candidates[p1]) === -1) preferred.push(candidates[p1]);
      }
      candidates = preferred.sort(function (x, y) { return x - y; });
    }
    if (candidates.length < 5) candidates = SA_CHIP_VALUES.slice(0, 10);
    var bestCombo = [10, 50, 200, 1000, 5000];
    var bestScore = Infinity;
    var n = candidates.length;
    for (var a = 0; a < n - 4; a++) {
      for (var b = a + 1; b < n - 3; b++) {
        for (var c = b + 1; c < n - 2; c++) {
          for (var d = c + 1; d < n - 1; d++) {
            for (var e = d + 1; e < n; e++) {
              var combo = [candidates[a], candidates[b], candidates[c], candidates[d], candidates[e]];
              var remTotal = 0;
              var clickTotal = 0;
              for (var ti = 0; ti < clean.length; ti++) {
                var rem = clean[ti];
                for (var ci2 = 4; ci2 >= 0; ci2--) {
                  if (rem >= combo[ci2]) {
                    var clks = Math.floor(rem / combo[ci2]);
                    clickTotal += clks;
                    rem -= clks * combo[ci2];
                  }
                }
                remTotal += rem;
              }
              var score = remTotal * 10000 + clickTotal;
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

  function loadPersisted() {
    var saved = safeParseJson(window.localStorage.getItem(STORAGE_KEY), null);
    var cfg = cloneDefaults();
    var serverUpdatedAt = (SERVER_CFG && SERVER_CFG.updatedAt) ? String(SERVER_CFG.updatedAt) : '';
    var embeddedUpdatedAt = (DEFAULT_CFG && DEFAULT_CFG.updatedAt) ? String(DEFAULT_CFG.updatedAt) : '';
    var savedSyncedAt = (saved && (saved.serverUpdatedAt || saved.embeddedUpdatedAt)) ? String(saved.serverUpdatedAt || saved.embeddedUpdatedAt) : '';
    var savedCfgVersion = (saved && saved.cfgVersion) ? String(saved.cfgVersion) : '';

    var hasNewerServerCfg = Boolean(SERVER_CFG && serverUpdatedAt && serverUpdatedAt !== savedSyncedAt);
    var hasNewerEmbeddedCode = Boolean(embeddedUpdatedAt && (!savedSyncedAt || embeddedUpdatedAt > savedSyncedAt));
    var hasVersionMismatch = Boolean(DEFAULT_CFG.cfgVersion && DEFAULT_CFG.cfgVersion !== savedCfgVersion);
    var shouldAdoptNewDefaults = hasNewerServerCfg || hasNewerEmbeddedCode || hasVersionMismatch;

    if (saved && saved.config && !shouldAdoptNewDefaults) {
      if (!SERVER_CFG && typeof saved.config.apiBase === 'string' && saved.config.apiBase.trim()) {
        cfg.apiBase = saved.config.apiBase.trim().replace(/\\/+$/, '');
      }
      if (typeof saved.config.minStreak === 'number' && saved.config.minStreak >= 1) {
        cfg.minStreak = Math.min(30, Math.max(1, Math.round(saved.config.minStreak)));
      }
      if (typeof saved.config.includeAltStreak === 'boolean') {
        cfg.includeAltStreak = saved.config.includeAltStreak;
      }
      if (Array.isArray(saved.config.steps) && saved.config.steps.length === 10) {
        cfg.steps = saved.config.steps.map(function (n, idx) {
          var v = Number(n);
          return Number.isFinite(v) && v > 0 ? Math.round(v) : DEFAULT_CFG.steps[idx];
        });
      }
      if (typeof saved.config.autoReturnLobbyOnWin === 'boolean') {
        cfg.autoReturnLobbyOnWin = saved.config.autoReturnLobbyOnWin;
      }
      if (typeof saved.config.stopAfterMaxStepLoss === 'boolean') {
        cfg.stopAfterMaxStepLoss = saved.config.stopAfterMaxStepLoss;
      }
      if (typeof saved.config.keepAliveLobbyAll === 'boolean') {
        cfg.keepAliveLobbyAll = saved.config.keepAliveLobbyAll;
      }
      if (typeof saved.config.pollIntervalMs === 'number' && saved.config.pollIntervalMs >= 1500) {
        cfg.pollIntervalMs = Math.min(10000, Math.round(saved.config.pollIntervalMs));
      }
    } else if (saved && saved.config && shouldAdoptNewDefaults) {
      if (typeof saved.config.apiBase === 'string' && saved.config.apiBase.trim()) {
        cfg.apiBase = saved.config.apiBase.trim().replace(/\\/+$/, '');
      }
    }
    cfg.chips = deriveOptimalChipsJs(cfg.steps);
    cfg.roomCodeMap = {
      1: 'D01', 2: 'D02', 3: 'D03', 4: 'D04',
      5: 'D05', 6: 'D06', 7: 'D07', 8: 'D08'
    };
    var runtime = {
      running: Boolean(saved && saved.runtime && saved.runtime.running),
      collapsed: Boolean(saved && saved.runtime && saved.runtime.collapsed),
      activeTab: (saved && saved.runtime && saved.runtime.activeTab) || 'formulas',
      locked: (saved && saved.runtime && saved.runtime.locked) || null,
      pendingBet: (saved && saved.runtime && saved.runtime.pendingBet) || null,
      lastBetHandKey: (saved && saved.runtime && saved.runtime.lastBetHandKey) || '',
      wins: Number(saved && saved.runtime && saved.runtime.wins) || 0,
      losses: Number(saved && saved.runtime && saved.runtime.losses) || 0,
      ties: Number(saved && saved.runtime && saved.runtime.ties) || 0,
      netProfit: Number(saved && saved.runtime && saved.runtime.netProfit) || 0,
      logs: Array.isArray(saved && saved.runtime && saved.runtime.logs) ? saved.runtime.logs.slice(0, 80) : []
    };
    return {
      config: cfg,
      runtime: runtime,
      serverUpdatedAt: serverUpdatedAt || embeddedUpdatedAt || savedSyncedAt,
      embeddedUpdatedAt: embeddedUpdatedAt,
      cfgVersion: DEFAULT_CFG.cfgVersion || '2026-12-15-v2'
    };
  }

  var state = loadPersisted();
  state.items = [];
  state.lastFetchAt = null;
  state.fetchError = null;
  state.busy = false;
  state.destroyed = false;
  state.lastKeepAliveAt = Date.now();

  function saveState() {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          serverUpdatedAt: state.serverUpdatedAt || '',
          embeddedUpdatedAt: state.embeddedUpdatedAt || '',
          cfgVersion: state.cfgVersion || '2026-12-15-v2',
          config: state.config,
          runtime: {
            running: state.runtime.running,
            collapsed: state.runtime.collapsed,
            activeTab: state.runtime.activeTab,
            locked: state.runtime.locked,
            pendingBet: state.runtime.pendingBet,
            lastBetHandKey: state.runtime.lastBetHandKey,
            wins: state.runtime.wins,
            losses: state.runtime.losses,
            ties: state.runtime.ties,
            netProfit: state.runtime.netProfit,
            logs: state.runtime.logs.slice(0, 80)
          }
        })
      );
    } catch (e) {}
  }

  function applyMartingalePreset(presetKey) {
    var p = PRESETS_MAP[presetKey];
    if (!p) return;
    state.config.steps = p.steps.slice();
    state.config.chips = deriveOptimalChipsJs(state.config.steps);
    if (state.runtime.locked) state.runtime.locked.chipsConfigured = false;
    saveState();
    var total = state.config.steps.reduce(function (a, b) { return a + b; }, 0);
    addLog('signal', 'เลือกตารางเดินเงิน [' + p.label + '] รวมทุน 10 ไม้: ' + total.toLocaleString('en-US') + ' (เหรียญ: ' + state.config.chips.map(formatChip).join(',') + ')');
    try {
      var base = (state.config.apiBase || '').trim().replace(/\\/+$/, '');
      if (base) {
        fetch(base + '/api/bookmarklet/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state.config)
        }).catch(function () {});
      }
    } catch (e) {}
    renderSettingsTab();
    renderDynamicSections();
  }

  function fetchServerConfig(forceNotify) {
    var base = (state.config.apiBase || '').trim().replace(/\\/+$/, '');
    if (!base) {
      if (forceNotify) addLog('warn', 'ไม่พบ API Server URL ในการตั้งค่า');
      return Promise.resolve();
    }
    var syncBtn = document.getElementById('sa-bm-fetch-api-btn');
    if (syncBtn) {
      syncBtn.textContent = 'กำลังดึง...';
      syncBtn.disabled = true;
    }
    return fetch(base + '/api/bookmarklet/config', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (data && data.config) {
          var c = data.config;
          if (Array.isArray(c.steps) && c.steps.length === 10) {
            state.config.steps = c.steps.map(function (n, idx) {
              var v = Number(n);
              return Number.isFinite(v) && v > 0 ? Math.round(v) : DEFAULT_CFG.steps[idx];
            });
          }
          if (typeof c.minStreak === 'number' && c.minStreak >= 1) {
            state.config.minStreak = Math.min(30, Math.round(c.minStreak));
          }
          if (typeof c.includeAltStreak === 'boolean') {
            state.config.includeAltStreak = c.includeAltStreak;
          }
          if (typeof c.autoReturnLobbyOnWin === 'boolean') {
            state.config.autoReturnLobbyOnWin = c.autoReturnLobbyOnWin;
          }
          if (typeof c.keepAliveLobbyAll === 'boolean') {
            state.config.keepAliveLobbyAll = c.keepAliveLobbyAll;
          }
          state.config.chips = deriveOptimalChipsJs(state.config.steps);
          state.serverUpdatedAt = data.savedAt || new Date().toISOString();
          if (state.runtime.locked) state.runtime.locked.chipsConfigured = false;
          saveState();
          var total = state.config.steps.reduce(function (a, b) { return a + b; }, 0);
          addLog('signal', 'ดึงการตั้งค่าจากเว็บหลักสำเร็จ (รวมทบ 10 ไม้: ' + total.toLocaleString('en-US') + ' · 5 เหรียญ: ' + state.config.chips.map(formatChip).join(',') + ')');
          renderSettingsTab();
          renderDynamicSections();
        }
      })
      .catch(function (err) {
        if (forceNotify) {
          addLog('warn', 'ดึงค่าจากเว็บหลักไม่สำเร็จ: ' + (err && err.message ? err.message : String(err)));
        }
      })
      .finally(function () {
        var b = document.getElementById('sa-bm-fetch-api-btn');
        if (b) {
          b.textContent = '🔄 ดึงค่าจากเว็บหลัก';
          b.disabled = false;
        }
      });
  }

  function addLog(level, msg) {
    var now = new Date();
    var hh = String(now.getHours()).padStart(2, '0');
    var mm = String(now.getMinutes()).padStart(2, '0');
    var ss = String(now.getSeconds()).padStart(2, '0');
    state.runtime.logs.unshift({
      time: hh + ':' + mm + ':' + ss,
      level: level,
      msg: msg
    });
    if (state.runtime.logs.length > 80) {
      state.runtime.logs.length = 80;
    }
    saveState();
    renderLogsOnly();
  }

  function formatChip(val) {
    var n = Number(val) || 0;
    if (n >= 1000) {
      var k = n / 1000;
      return k === Math.floor(k) ? k + 'K' : Number(k.toFixed(1)) + 'K';
    }
    return String(n);
  }

  function parseNumText(raw) {
    var s = String(raw || '').trim().toUpperCase().replace(/,/g, '');
    if (!s) return 0;
    var m = s.match(/(\\d+(?:\\.\\d+)?)\\s*([KM]?)/);
    if (!m) return 0;
    var num = parseFloat(m[1]);
    if (!Number.isFinite(num) || num <= 0) return 0;
    if (m[2] === 'K') return Math.round(num * 1000);
    if (m[2] === 'M') return Math.round(num * 1000000);
    return Math.round(num);
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    var rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function queryVisibleAll(selector, root) {
    var list = (root || document).querySelectorAll(selector);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (isVisible(list[i])) out.push(list[i]);
    }
    return out;
  }

  function queryFirstVisible(selector, root) {
    var list = queryVisibleAll(selector, root);
    return list.length > 0 ? list[0] : null;
  }

  function triggerHumanClick(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch (e) {}
    var rect = el.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var opts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy };
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', opts));
      el.dispatchEvent(new MouseEvent('mousedown', opts));
      el.dispatchEvent(new PointerEvent('pointerup', opts));
      el.dispatchEvent(new MouseEvent('mouseup', opts));
    } catch (e) {}
    try {
      el.click();
    } catch (e) {
      try {
        el.dispatchEvent(new MouseEvent('click', opts));
      } catch (e2) {}
    }
    return true;
  }

  // --- Formula & Streak Evaluation (aligned with SiriAPI Monitor) ---
  function buildAlignedSequence(outcomeHistory, historyGraph) {
    if (!Array.isArray(outcomeHistory) || outcomeHistory.length === 0) {
      return (historyGraph || []).map(function (v) {
        return Number(v) === 1 ? 'W' : 'L';
      });
    }
    var seq = [];
    var gIdx = 0;
    for (var i = 0; i < outcomeHistory.length; i++) {
      if (i < 6) continue;
      if (outcomeHistory[i] === 'T') {
        seq.push('-');
      } else if (gIdx < (historyGraph ? historyGraph.length : 0)) {
        seq.push(Number(historyGraph[gIdx]) === 1 ? 'W' : 'L');
        gIdx++;
      }
    }
    while (historyGraph && gIdx < historyGraph.length) {
      seq.push(Number(historyGraph[gIdx]) === 1 ? 'W' : 'L');
      gIdx++;
    }
    return seq;
  }

  function computeStreak(outcomeHistory, historyGraph) {
    var seq = buildAlignedSequence(outcomeHistory, historyGraph);
    if (seq.length === 0) {
      return { currentType: 'none', currentLength: 0, currentAltLength: 0, totalTies: 0 };
    }
    var curW = 0;
    var curL = 0;
    var curAlt = 0;
    var prevOutcome = null;
    var totalTies = 0;

    for (var i = 0; i < seq.length; i++) {
      var step = seq[i];
      if (step === '-') {
        totalTies++;
        continue;
      }
      var win = step === 'W';
      var outcome = win ? 'win' : 'loss';

      if (win) {
        curL = 0;
        curW++;
      } else {
        curW = 0;
        curL++;
      }

      if (prevOutcome === null) {
        curAlt = 1;
      } else if (prevOutcome !== outcome) {
        curAlt++;
      } else {
        curAlt = 1;
      }
      prevOutcome = outcome;
    }

    var currentType = curW > 0 ? 'win' : curL > 0 ? 'loss' : 'none';
    var currentLength = curW > 0 ? curW : curL;
    return {
      currentType: currentType,
      currentLength: currentLength,
      currentAltLength: curAlt >= 2 ? curAlt : 0,
      totalTies: totalTies
    };
  }

  function getFormulaSnap(item, formulaNum) {
    if (Array.isArray(item.formulaSignals)) {
      for (var i = 0; i < item.formulaSignals.length; i++) {
        if (item.formulaSignals[i].formula === formulaNum) return item.formulaSignals[i];
      }
    }
    if (formulaNum === 1) {
      return {
        formula: 1,
        nextStepLabel: item.nextStepLabel,
        historyGraph: item.historyGraph,
        isHotRoom: item.isHotRoom
      };
    }
    return null;
  }

  function evaluateFormula(snap, outcomeHistory, minStreak, includeAlt) {
    if (!snap) {
      return { isAlert: false, recommendedSide: null, reason: 'none', streak: { currentType: 'none', currentLength: 0, currentAltLength: 0 } };
    }
    var streak = computeStreak(outcomeHistory, snap.historyGraph);
    var isAlternating = streak.currentAltLength >= 2;
    var altAlert = Boolean(includeAlt) && streak.currentAltLength >= minStreak;
    var consecutiveAlert = !isAlternating && streak.currentLength >= minStreak;
    var isAlert = altAlert || consecutiveAlert;

    var hasDir = snap.nextStepLabel === 'PLAYER' || snap.nextStepLabel === 'BANKER';
    var recommendedSide = null;
    if (hasDir) {
      if (isAlert) {
        var shouldInvert = altAlert ? streak.currentType === 'loss' : streak.currentType === 'win';
        recommendedSide = shouldInvert
          ? (snap.nextStepLabel === 'PLAYER' ? 'BANKER' : 'PLAYER')
          : snap.nextStepLabel;
      } else {
        recommendedSide = snap.nextStepLabel;
      }
    }
    return {
      isAlert: isAlert,
      altAlert: altAlert,
      consecutiveAlert: consecutiveAlert,
      recommendedSide: recommendedSide,
      hasDir: hasDir,
      streak: streak
    };
  }

  // Priority order strictly 5 -> 4 -> 3 -> 2 -> 1
  function pickHighestPriorityFormula(item, minStreak, includeAlt) {
    var order = [5, 4, 3, 2, 1];
    for (var i = 0; i < order.length; i++) {
      var f = order[i];
      var snap = getFormulaSnap(item, f);
      var ev = evaluateFormula(snap, item.outcomeHistory, minStreak, includeAlt);
      if (ev.isAlert && ev.hasDir && ev.recommendedSide) {
        return { formula: f, snap: snap, evalRes: ev };
      }
    }
    return null;
  }

  // --- SA Gaming DOM Detection ---
  function extractTableCodeFromText(txt) {
    var m = String(txt || '').toUpperCase().match(/\\b([DCEAM]\\d{2}|P\\d{2})\\b/);
    return m ? m[1] : '';
  }

  function getRoomTargetCode(roomNum) {
    var mapped = state.config.roomCodeMap[roomNum] || state.config.roomCodeMap[String(roomNum)];
    if (mapped) return String(mapped).trim().toUpperCase();
    return roomNum <= 8 ? 'D0' + roomNum : '';
  }

  function findRoomNumByCode(code) {
    var clean = String(code || '').trim().toUpperCase();
    if (!clean) return null;
    for (var r = 1; r <= 8; r++) {
      if (getRoomTargetCode(r) === clean) return r;
    }
    var m = clean.match(/^[DE]0?(\\d+)$/);
    if (m) {
      var num = parseInt(m[1], 10);
      if (num >= 1 && num <= 8) return num;
    }
    return null;
  }

  function findLobbyAllButton() {
    var bmRoot = document.getElementById(ROOT_ID);
    var candidates = queryVisibleAll('button, [role="tab"], [role="button"], [id*="lob"], [class*="tab"], [class*="filter"], [class*="category"]');
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (bmRoot && bmRoot.contains(el)) continue;
      if (el.id === 'btn_lob_to-game' || (el.closest && el.closest('#btn_lob_to-game'))) continue;
      var txt = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!/^ทั้งหมด(?:\\s*\\(\\d+\\))?$/.test(txt)) continue;
      var score = 1;
      if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'tab' || el.getAttribute('role') === 'button') score += 4;
      if ((el.id || '').toLowerCase().indexOf('all') >= 0 || (el.id || '').toLowerCase().indexOf('lob') >= 0) score += 3;
      if (el.children.length <= 2) score += 2;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  function detectHostPage() {
    // Check in-room first
    var tableLabelEl = queryFirstVisible('.table-name-label-rwd-text');
    var playerBtn = queryFirstVisible('#btn_bac_bet-1-player-1') || document.querySelector('#btn_bac_bet-1-player-1');
    var bankerBtn = queryFirstVisible('#btn_bac_bet-2-banker-1') || document.querySelector('#btn_bac_bet-2-banker-1');

    if (tableLabelEl && (playerBtn || bankerBtn)) {
      var titleText = (tableLabelEl.textContent || '').trim();
      var code = extractTableCodeFromText(titleText);
      var handEl = queryFirstVisible('.ingame-roadmap-frame-header .header-content-container p');
      var handNum = null;
      if (handEl) {
        var hm = (handEl.textContent || '').trim().match(/#(\\d+)/);
        if (hm) handNum = parseInt(hm[1], 10);
      }
      var totalBetEl = queryFirstVisible('.total-bet-amount-in-game-container p');
      var currentBet = totalBetEl ? parseFloat((totalBetEl.textContent || '0').replace(/,/g, '')) || 0 : 0;
      var balEl = queryFirstVisible('.display-balance-in-game-container p');
      var balanceText = balEl ? (balEl.textContent || '').trim() : '';

      var pVis = queryFirstVisible('#btn_bac_bet-1-player-1');
      var bVis = queryFirstVisible('#btn_bac_bet-2-banker-1');
      var isBetOpen = false;
      if (pVis && bVis) {
        var cursor = window.getComputedStyle(pVis).cursor || pVis.style.cursor;
        isBetOpen = cursor === 'pointer';
      }

      return {
        mode: 'room',
        tableTitle: titleText,
        tableCode: code,
        roomNum: findRoomNumByCode(code),
        handNum: handNum,
        currentBet: currentBet,
        balanceText: balanceText,
        isBetOpen: isBetOpen,
        playerBtn: pVis,
        bankerBtn: bVis
      };
    }

    // Check lobby cards
    var lobbyCards = queryVisibleAll('#btn_lob_to-game');
    if (lobbyCards.length > 0) {
      var availableCodes = {};
      var cardByCode = {};
      for (var i = 0; i < lobbyCards.length; i++) {
        var card = lobbyCards[i];
        var lbl = card.querySelector('.header-title-container.label');
        var lblTxt = lbl ? (lbl.textContent || '').trim() : '';
        var cCode = extractTableCodeFromText(lblTxt);
        if (cCode && !cardByCode[cCode]) {
          availableCodes[cCode] = lblTxt;
          cardByCode[cCode] = card;
        }
      }
      return {
        mode: 'lobby',
        availableCodes: availableCodes,
        cardByCode: cardByCode
      };
    }

    return { mode: 'unknown' };
  }

  function readRoomActiveChips() {
    var chips = [];
    for (var i = 1; i <= 5; i++) {
      var btn = queryFirstVisible('#btn_bet_chip' + i);
      if (!btn) continue;
      var textEl = btn.querySelector('text');
      var rawText = textEl ? (textEl.textContent || '').trim() : (btn.textContent || '').trim();
      var value = parseNumText(rawText);
      chips.push({
        slot: i,
        el: btn,
        rawText: rawText,
        value: value,
        selected: btn.classList.contains('chip-selected')
      });
    }
    return chips;
  }

  function chipsMatchConfig(activeChips, targetChips) {
    if (!activeChips || activeChips.length !== 5) return false;
    var a = activeChips.map(function (c) { return c.value; }).sort(function (x, y) { return x - y; });
    var b = targetChips.slice().map(Number).sort(function (x, y) { return x - y; });
    for (var i = 0; i < 5; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  async function configureChipsInRoom() {
    var active = readRoomActiveChips();
    if (active.length === 0) {
      addLog('warn', 'ไม่พบปุ่มชิปในห้อง');
      return false;
    }
    if (chipsMatchConfig(active, state.config.chips)) {
      addLog('info', 'เหรียญในห้องตรงตามที่ตั้งไว้แล้ว: ' + active.map(function (c) { return c.rawText; }).join(', '));
      return true;
    }

    var settingsBtn = queryFirstVisible('#btn_bet_chipsettings');
    if (!settingsBtn) {
      addLog('warn', 'ไม่พบปุ่มตั้งค่าเหรียญ (#btn_bet_chipsettings) ใช้เหรียญที่มีอยู่แทน');
      return true;
    }

    addLog('info', 'กำลังเปิดหน้าตั้งค่าเหรียญเพื่อเลือก: ' + state.config.chips.map(formatChip).join(', '));
    triggerHumanClick(settingsBtn);
    await sleep(600);

    var targetSet = {};
    state.config.chips.forEach(function (v) { targetSet[v] = true; });

    // Locate modal scope: Look for header "โปรดเลือก" or active modal/dialog/drawer
    var modalScope = null;
    var allVisible = queryVisibleAll('*');
    for (var mIdx = 0; mIdx < allVisible.length; mIdx++) {
      var node = allVisible[mIdx];
      var nodeText = (node.textContent || '').trim();
      if (nodeText === 'โปรดเลือก' || nodeText.indexOf('โปรดเลือก') === 0) {
        modalScope = (node.closest && node.closest('.MuiPaper-root, .MuiDialog-paper, .MuiDialog-root, .MuiModal-root, [role="dialog"], [role="presentation"]')) || (node.parentElement ? node.parentElement.parentElement : null);
        if (modalScope) break;
      }
    }
    if (!modalScope) {
      var modalRoots = queryVisibleAll('.MuiDialog-root, .MuiDrawer-root, .MuiModal-root:not(.MuiModal-hidden), [role="dialog"]');
      modalScope = modalRoots.length > 0 ? modalRoots[modalRoots.length - 1] : null;
    }
    if (!modalScope) {
      addLog('warn', 'ไม่พบหน้าต่างตั้งค่าเหรียญ — ใช้เหรียญที่มีอยู่บนบาร์แทน');
      return true;
    }

    var candidates = queryVisibleAll('button, [role="button"], .single-chip-container', modalScope);
    var chipOpts = [];
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.id && el.id.indexOf('btn_bet_chip') === 0) continue;
      var tEl = el.querySelector('text');
      var txt = tEl ? (tEl.textContent || '').trim() : (el.textContent || '').trim();
      var val = parseNumText(txt);
      if (val >= 1 && val <= 10000000 && /^(?:\\d+(?:\\.\\d+)?[KM]?)$/i.test(txt)) {
        var isSel =
          el.classList.contains('chip-selected') ||
          el.classList.contains('selected') ||
          el.getAttribute('aria-pressed') === 'true' ||
          el.getAttribute('aria-selected') === 'true' ||
          Boolean(el.querySelector('.chip-selected, .selected, .confirmed'));
        chipOpts.push({ el: el, val: val, txt: txt, selected: isSel });
      }
    }

    // Deduplicate by value
    var byVal = {};
    chipOpts.forEach(function (opt) {
      if (!byVal[opt.val]) byVal[opt.val] = opt;
    });

    // 1. Deselect ALL currently selected chips first (one by one)
    var vals = Object.keys(byVal).map(Number);
    for (var j = 0; j < vals.length; j++) {
      var v = vals[j];
      var opt = byVal[v];
      if (opt.selected) {
        triggerHumanClick(opt.el);
        opt.selected = false;
        await sleep(180);
      }
    }

    // 2. Select target chips (from config.chips) one by one
    for (var k = 0; k < state.config.chips.length; k++) {
      var tv = state.config.chips[k];
      var tOpt = byVal[tv];
      if (tOpt && !tOpt.selected) {
        triggerHumanClick(tOpt.el);
        tOpt.selected = true;
        await sleep(180);
      }
    }

    // 1. Look for confirm / save / ok button or bottom circular checkmark icon button (✓)
    var confirmBtns = queryVisibleAll('button, [role="button"], div, span', modalScope);
    var modalRect = modalScope.getBoundingClientRect ? modalScope.getBoundingClientRect() : null;
    var clickedConfirm = false;

    for (var c = 0; c < confirmBtns.length; c++) {
      var b = confirmBtns[c];
      if (b.disabled || b.classList.contains('disabled') || b.getAttribute('aria-disabled') === 'true') continue;
      var bt = (b.textContent || '').trim().toLowerCase();
      var bid = (b.id || '').toLowerCase();
      if (
        bid.indexOf('confirm') >= 0 ||
        bid.indexOf('save') >= 0 ||
        bid.indexOf('ok') >= 0 ||
        /confirm|save|apply|ok|ยืนยัน|บันทึก|ตกลง/.test(bt)
      ) {
        triggerHumanClick(b);
        clickedConfirm = true;
        await sleep(350);
        break;
      }
    }

    // Fallback for bottom center circular checkmark button (✓)
    if (!clickedConfirm && modalRect) {
      for (var c2 = confirmBtns.length - 1; c2 >= 0; c2--) {
        var b2 = confirmBtns[c2];
        if (b2.disabled || b2.classList.contains('disabled') || b2.getAttribute('aria-disabled') === 'true') continue;
        var bTxt = (b2.textContent || '').trim();
        if (/^(?:\\d+(?:\\.\\d+)?[KM]?)$/i.test(bTxt)) continue;
        var bRect = b2.getBoundingClientRect();
        if (
          bRect.top >= modalRect.top + modalRect.height * 0.60 &&
          bRect.width >= 24 && bRect.width <= 140 &&
          bRect.height >= 24 && bRect.height <= 140
        ) {
          var centerX = bRect.left + bRect.width / 2;
          var modalCenterX = modalRect.left + modalRect.width / 2;
          if (Math.abs(centerX - modalCenterX) <= modalRect.width * 0.35) {
            triggerHumanClick(b2);
            clickedConfirm = true;
            await sleep(350);
            break;
          }
        }
      }
    }

    await sleep(250);

    // 2. CRITICAL: Guarantee that the modal window is CLOSED
    function isModalStillOpen() {
      if (modalScope && isVisible(modalScope)) return true;
      var openList = queryVisibleAll('.MuiDialog-root, .MuiDrawer-root, .MuiModal-root:not(.MuiModal-hidden), [role="dialog"]');
      for (var oi = 0; oi < openList.length; oi++) {
        var txt = (openList[oi].textContent || '');
        if (txt.indexOf('โปรดเลือก') >= 0 || openList[oi].querySelector('.single-chip-container')) {
          return true;
        }
      }
      return false;
    }

    if (isModalStillOpen()) {
      var allModalEls = queryVisibleAll('button, [role="button"], div, span, svg, a', modalScope || document);
      var closeClicked = false;

      // Try top-right Close button '✕' (upper 20%, right 25% of modal)
      if (modalRect) {
        for (var ci = 0; ci < allModalEls.length; ci++) {
          var cEl = allModalEls[ci];
          var r = cEl.getBoundingClientRect();
          if (
            r.top >= modalRect.top - 10 &&
            r.top <= modalRect.top + 75 &&
            r.right >= modalRect.right - 75 &&
            r.right <= modalRect.right + 10
          ) {
            var ct = (cEl.textContent || '').trim();
            if (
              ct === '✕' || ct === '×' || ct === 'X' || ct === 'x' ||
              cEl.querySelector('svg') || cEl.tagName === 'svg' ||
              (cEl.className && String(cEl.className).indexOf('close') >= 0)
            ) {
              triggerHumanClick(cEl);
              closeClicked = true;
              await sleep(300);
              break;
            }
          }
        }
      }

      // If still open, search by class or aria-label for 'close'
      if (!closeClicked || isModalStillOpen()) {
        for (var ci2 = 0; ci2 < allModalEls.length; ci2++) {
          var cEl2 = allModalEls[ci2];
          var aria = (cEl2.getAttribute('aria-label') || '').toLowerCase();
          var cls = (cEl2.className && typeof cEl2.className === 'string') ? cEl2.className.toLowerCase() : '';
          var txt2 = (cEl2.textContent || '').trim();
          if (aria.indexOf('close') >= 0 || cls.indexOf('close') >= 0 || txt2 === '✕' || txt2 === '×') {
            triggerHumanClick(cEl2);
            closeClicked = true;
            await sleep(300);
            break;
          }
        }
      }

      // If still open, toggle settingsBtn
      if (isModalStillOpen() && settingsBtn) {
        triggerHumanClick(settingsBtn);
        await sleep(300);
      }

      // If still open, click backdrop or send Escape
      if (isModalStillOpen()) {
        var backdrop = queryFirstVisible('.MuiBackdrop-root, .MuiModal-backdrop');
        if (backdrop) {
          triggerHumanClick(backdrop);
          await sleep(250);
        }
        try {
          var escEvt = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true });
          document.dispatchEvent(escEvt);
          window.dispatchEvent(escEvt);
        } catch (e) {}
        await sleep(250);
      }
    }

    var afterChips = readRoomActiveChips();
    addLog('info', 'เลือกเหรียญและปิดหน้าต่างเรียบร้อย: ' + afterChips.map(function (c) { return c.rawText; }).join(', '));
    return true;
  }

  function planChipClicks(targetAmount, activeChips) {
    var usable = activeChips
      .filter(function (c) { return c.value > 0; })
      .sort(function (a, b) { return b.value - a.value; });

    var remaining = Math.max(0, Math.round(targetAmount));
    var plan = [];
    for (var i = 0; i < usable.length; i++) {
      var chip = usable[i];
      if (remaining < chip.value) continue;
      var clicks = Math.floor(remaining / chip.value);
      if (clicks > 0) {
        plan.push({ chip: chip, clicks: clicks });
        remaining -= clicks * chip.value;
      }
    }
    var placed = plan.reduce(function (s, p) { return s + p.chip.value * p.clicks; }, 0);
    return { plan: plan, totalPlaced: placed, remainder: remaining };
  }

  async function placeBetOnHost(side, targetAmount) {
    var host = detectHostPage();
    if (host.mode !== 'room') return { ok: false, reason: 'not_in_room' };
    if (!host.isBetOpen) return { ok: false, reason: 'bet_closed' };
    if (host.currentBet > 0) return { ok: false, reason: 'already_bet_on_table' };

    var targetZone = side === 'PLAYER' ? host.playerBtn : host.bankerBtn;
    if (!targetZone) return { ok: false, reason: 'zone_not_found' };

    var activeChips = readRoomActiveChips();
    if (activeChips.length === 0) return { ok: false, reason: 'chips_not_found' };

    var decomposed = planChipClicks(targetAmount, activeChips);
    if (decomposed.plan.length === 0 || decomposed.totalPlaced <= 0) {
      return { ok: false, reason: 'cannot_decompose_' + targetAmount };
    }

    for (var i = 0; i < decomposed.plan.length; i++) {
      var stepItem = decomposed.plan[i];
      // Re-query visible chip button right before clicking
      var chipBtn = queryFirstVisible('#btn_bet_chip' + stepItem.chip.slot) || stepItem.chip.el;
      if (!chipBtn.classList.contains('chip-selected')) {
        triggerHumanClick(chipBtn);
        await sleep(160);
      }
      for (var k = 0; k < stepItem.clicks; k++) {
        // Re-check bet is still open before each click
        var curZone =
          queryFirstVisible(side === 'PLAYER' ? '#btn_bac_bet-1-player-1' : '#btn_bac_bet-2-banker-1') ||
          queryFirstVisible(side === 'PLAYER' ? '[id^="btn_bac_bet-1-player-"]' : '[id^="btn_bac_bet-2-banker-"]');
        if (!curZone || (window.getComputedStyle(curZone).cursor !== 'pointer' && curZone.style.cursor !== 'pointer')) {
          return { ok: false, reason: 'bet_closed_mid_click' };
        }
        triggerHumanClick(curZone);
        await sleep(190);
      }
    }

    // Check if an optional Confirm Bet button appeared and is enabled
    await sleep(180);
    var confirmBtn = queryFirstVisible('#btn_bet_confirm, button[id*="confirm"]');
    if (confirmBtn && !confirmBtn.disabled) {
      triggerHumanClick(confirmBtn);
      await sleep(200);
    }

    return {
      ok: true,
      placedAmount: decomposed.totalPlaced,
      planSummary: decomposed.plan.map(function (p) { return p.chip.rawText + 'x' + p.clicks; }).join('+')
    };
  }

  // --- Automation State Machine ---
  async function runAutomationStep() {
    if (state.destroyed || state.busy || !state.runtime.running) return;
    if (!state.items || state.items.length === 0) return;

    state.busy = true;
    try {
      var host = detectHostPage();
      var locked = state.runtime.locked;
      var minStreak = state.config.minStreak;
      var includeAlt = state.config.includeAltStreak;

      // Case A: Resolve pending bet if we already placed one
      if (state.runtime.pendingBet) {
        var pb = state.runtime.pendingBet;
        var pbRoom = findApiRoom(pb.room);
        if (pbRoom && Array.isArray(pbRoom.outcomeHistory) && pbRoom.outcomeHistory.length > pb.apiOutcomeLenAtBet) {
          var newOutcome = pbRoom.outcomeHistory[pb.apiOutcomeLenAtBet];
          if (newOutcome === 'T') {
            state.runtime.ties += 1;
            addLog('warn', 'ห้อง #' + pad2(pb.room) + ' (' + pb.tableCode + ') ออกเสมอ (TIE) — คงไม้เดิม ไม้ ' + pb.step);
            state.runtime.pendingBet = null;
            saveState();
          } else {
            var isWin = (pb.side === 'BANKER' && newOutcome === 'B') || (pb.side === 'PLAYER' && newOutcome === 'P');
            if (isWin) {
              state.runtime.wins += 1;
              state.runtime.netProfit += pb.amount;
              addLog('win', 'ชนะ! ห้อง #' + pad2(pb.room) + ' (' + pb.tableCode + ') สูตร ' + pb.formula + ' ไม้ ' + pb.step + ' (+' + pb.amount + ') — หยุดแทงและปลดล็อก');
              state.runtime.pendingBet = null;
              state.runtime.locked = null;
              saveState();
              if (state.config.autoReturnLobbyOnWin && host.mode === 'room') {
                var backBtn = queryFirstVisible('#btn_bac_back-to-lob');
                if (backBtn) {
                  await sleep(1200);
                  triggerHumanClick(backBtn);
                  addLog('info', 'กลับหน้า Lobby เพื่อสแกนหาห้องถัดไป');
                }
              }
            } else {
              state.runtime.losses += 1;
              state.runtime.netProfit -= pb.amount;
              var nextStep = pb.step + 1;
              if (nextStep > 10) {
                addLog('err', 'แพ้ครบ 10 ไม้แล้ว (ห้อง #' + pad2(pb.room) + ' สูตร ' + pb.formula + ') — หยุดบอทอัตโนมัติเพื่อความปลอดภัย');
                state.runtime.pendingBet = null;
                state.runtime.locked = null;
                state.runtime.running = false;
                saveState();
              } else {
                addLog('loss', 'แพ้ ไม้ ' + pb.step + ' (-' + pb.amount + ') — ล็อกห้องเดิม & สูตร ' + pb.formula + ' ต่อไม้ ' + nextStep);
                state.runtime.pendingBet = null;
                if (state.runtime.locked) {
                  state.runtime.locked.step = nextStep;
                }
                saveState();
              }
            }
          }
        } else {
          // Still waiting for round outcome
          return;
        }
      }

      locked = state.runtime.locked;
      host = detectHostPage();

      // Case B: In Lobby -> scan SA Gaming D01-D08 rooms for >= minStreak (Priority 5 -> 1)
      if (host.mode === 'lobby') {
        if (!locked) {
          var chosen = null;
          var activeRooms = state.items.filter(function (r) {
            return r.provider === 'sa' && r.room >= 1 && r.room <= 8 && r.statusRoom === '1' && r.nextStepLabel !== 'ERROR';
          }).sort(function (a, b) { return a.room - b.room; });

          for (var i = 0; i < activeRooms.length; i++) {
            var rItem = activeRooms[i];
            var rCode = getRoomTargetCode(rItem.room);
            if (!rCode || !host.cardByCode[rCode]) continue;
            var match = pickHighestPriorityFormula(rItem, minStreak, includeAlt);
            if (match) {
              chosen = {
                room: rItem.room,
                tableCode: rCode,
                formula: match.formula,
                step: 1,
                chipsConfigured: false,
                lockedAt: Date.now(),
                evalRes: match.evalRes
              };
              break;
            }
          }

          if (chosen) {
            state.runtime.locked = {
              room: chosen.room,
              tableCode: chosen.tableCode,
              formula: chosen.formula,
              step: 1,
              chipsConfigured: false,
              lockedAt: chosen.lockedAt
            };
            state.lastKeepAliveAt = Date.now();
            saveState();
            addLog(
              'signal',
              'พบสัญญาณ! ห้อง #' + pad2(chosen.room) + ' (' + chosen.tableCode + ') สูตร ' + chosen.formula +
              ' ติดกัน ' + Math.max(chosen.evalRes.streak.currentLength, chosen.evalRes.streak.currentAltLength) +
              ' ตา -> กำลังเข้าห้อง'
            );
            triggerHumanClick(host.cardByCode[chosen.tableCode]);
            await sleep(900);
          } else if (state.config.keepAliveLobbyAll && Date.now() - state.lastKeepAliveAt >= 55000) {
            var allBtn = findLobbyAllButton();
            state.lastKeepAliveAt = Date.now();
            if (allBtn) {
              triggerHumanClick(allBtn);
              addLog('info', 'กดปุ่ม "ทั้งหมด" หน้า Lobby กันเว็บแจ้งเตือนไม่เคลื่อนไหว');
              await sleep(250);
            }
          }
        } else {
          // Already locked to a room, if we are in lobby try entering that locked room
          var targetCard = host.cardByCode[locked.tableCode];
          if (targetCard) {
            state.lastKeepAliveAt = Date.now();
            addLog('info', 'กำลังกลับเข้าห้องที่ล็อกไว้: ' + locked.tableCode + ' (สูตร ' + locked.formula + ' ไม้ ' + locked.step + ')');
            triggerHumanClick(targetCard);
            await sleep(900);
          }
        }
        return;
      }

      // Case C: Inside a Room
      if (host.mode === 'room') {
        if (!locked) {
          // Check if current room itself has a qualifying formula >= minStreak (if user started bot while inside room)
          if (host.roomNum) {
            var curItem = findApiRoom(host.roomNum);
            if (curItem && curItem.statusRoom === '1') {
              var curMatch = pickHighestPriorityFormula(curItem, minStreak, includeAlt);
              if (curMatch) {
                state.runtime.locked = {
                  room: curItem.room,
                  tableCode: host.tableCode || getRoomTargetCode(curItem.room),
                  formula: curMatch.formula,
                  step: 1,
                  chipsConfigured: false,
                  lockedAt: Date.now()
                };
                locked = state.runtime.locked;
                saveState();
                addLog('signal', 'ล็อกห้องปัจจุบัน #' + pad2(locked.room) + ' (' + locked.tableCode + ') สูตร ' + locked.formula);
              }
            }
          }
          if (!locked) return;
        }

        // Verify we are in the locked room; never switch away until win
        if (host.tableCode && locked.tableCode && host.tableCode !== locked.tableCode) {
          addLog('warn', 'ขณะนี้อยู่ห้อง ' + host.tableCode + ' แต่ล็อกอยู่ที่ ' + locked.tableCode + ' — กำลังกลับหน้า Lobby');
          var back = queryFirstVisible('#btn_bac_back-to-lob');
          if (back) {
            triggerHumanClick(back);
            await sleep(800);
          }
          return;
        }

        // Step 1 in room: configure 5 chips before first bet
        if (!locked.chipsConfigured) {
          await configureChipsInRoom();
          locked.chipsConfigured = true;
          saveState();
        }

        // Step 2: check locked formula signal (STRICTLY same locked formula, never change)
        var lockedRoomData = findApiRoom(locked.room);
        if (!lockedRoomData || lockedRoomData.statusRoom !== '1') return;

        var snap = getFormulaSnap(lockedRoomData, locked.formula);
        var ev = evaluateFormula(snap, lockedRoomData.outcomeHistory, minStreak, includeAlt);
        if (!ev.hasDir || !ev.recommendedSide) {
          return;
        }

        var apiLen = Array.isArray(lockedRoomData.outcomeHistory) ? lockedRoomData.outcomeHistory.length : 0;
        var handKey = locked.room + ':' + (host.handNum != null ? host.handNum : 'a' + apiLen) + ':' + apiLen;
        if (state.runtime.lastBetHandKey === handKey) {
          return;
        }

        // Must be open for betting and safe time left
        if (!host.isBetOpen) return;
        if (lockedRoomData.timeleftSec != null && lockedRoomData.timeleftSec < 3) return;
        if (host.currentBet > 0) return;

        var stepIdx = Math.min(9, Math.max(0, (locked.step || 1) - 1));
        var betAmount = state.config.steps[stepIdx] || state.config.steps[0];
        var side = ev.recommendedSide;

        addLog('bet', 'กำลังแทง ' + side + ' จำนวน ' + betAmount + ' (ไม้ ' + locked.step + '/10 · สูตร ' + locked.formula + ')');
        var res = await placeBetOnHost(side, betAmount);
        if (res.ok) {
          state.runtime.lastBetHandKey = handKey;
          state.runtime.pendingBet = {
            room: locked.room,
            tableCode: locked.tableCode,
            formula: locked.formula,
            step: locked.step,
            side: side,
            amount: res.placedAmount,
            apiOutcomeLenAtBet: apiLen,
            handNumAtBet: host.handNum,
            placedAt: Date.now()
          };
          saveState();
          addLog('info', 'วางเดิมพันสำเร็จ: ' + side + ' = ' + res.placedAmount + ' (' + res.planSummary + ') รอผล...');
        } else {
          addLog('warn', 'ยังแทงไม่สำเร็จ (' + res.reason + ')');
        }
      }
    } finally {
      state.busy = false;
      renderDynamicSections();
    }
  }

  function findApiRoom(roomNum) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].provider === 'sa' && state.items[i].room === roomNum) {
        return state.items[i];
      }
    }
    return null;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  // --- API Polling ---
  var pollTimer = null;
  var domRefreshTimer = null;

  async function pollApi() {
    if (state.destroyed) return;
    var url =
      state.config.apiBase +
      '/api/batch?providers=sa&rooms=1,2,3,4,5,6,7,8&formula=1&allFormulas=1&ttl=' +
      Math.max(2000, state.config.pollIntervalMs);
    try {
      var res = await fetch(url, { mode: 'cors' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      state.items = Array.isArray(data.items)
        ? data.items.filter(function (r) { return r.provider === 'sa' && r.room >= 1 && r.room <= 8; })
        : [];
      state.lastFetchAt = new Date().toLocaleTimeString('th-TH', { hour12: false });
      state.fetchError = null;
    } catch (err) {
      state.fetchError = err && err.message ? err.message : 'เชื่อมต่อ API ไม่ได้';
    }
    renderDynamicSections();
    if (state.runtime.running) {
      await runAutomationStep();
    }
  }

  // --- Styles & 30% Split Dock ---
  function applySplitLayout(collapsed) {
    var splitEl = document.getElementById(SPLIT_STYLE_ID);
    if (!splitEl) {
      splitEl = document.createElement('style');
      splitEl.id = SPLIT_STYLE_ID;
      document.head.appendChild(splitEl);
    }
    if (collapsed) {
      splitEl.textContent = '';
    } else {
      splitEl.textContent =
        'html, body { width: 70vw !important; max-width: 70vw !important; overflow-x: hidden !important; margin-right: 30vw !important; }' +
        'body > #root, #root > .rwd-game-scene, .game-container { max-width: 70vw !important; }';
    }
    try {
      window.dispatchEvent(new Event('resize'));
    } catch (e) {}
  }

  function injectBaseStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '#sa-bm-root{position:fixed;top:0;right:0;width:30vw;min-width:340px;max-width:520px;height:100vh;z-index:2147483647;background:#0b1120;color:#e2e8f0;border-left:1px solid #1e293b;font-family:"IBM Plex Sans Thai",system-ui,-apple-system,sans-serif;font-size:12px;display:flex;flex-direction:column;box-shadow:-8px 0 28px rgba(0,0,0,.55);box-sizing:border-box;}',
      '#sa-bm-root *{box-sizing:border-box;}',
      '#sa-bm-root.sa-bm-collapsed{width:auto!important;min-width:0!important;height:auto!important;top:10px;right:10px;border:1px solid #334155;border-radius:8px;overflow:hidden;}',
      '.sa-bm-hdr{padding:10px 12px;background:#0f172a;border-bottom:1px solid #1e293b;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;}',
      '.sa-bm-title{font-weight:700;font-size:13px;color:#38bdf8;white-space:nowrap;}',
      '.sa-bm-hdr-btns{display:flex;gap:4px;align-items:center;}',
      '.sa-bm-btn{background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:4px;padding:4px 8px;font-size:11px;font-weight:600;cursor:pointer;line-height:1.2;}',
      '.sa-bm-btn:hover{background:#334155;}',
      '.sa-bm-btn-go{background:#059669;border-color:#10b981;color:#fff;}',
      '.sa-bm-btn-go:hover{background:#10b981;}',
      '.sa-bm-btn-stop{background:#dc2626;border-color:#ef4444;color:#fff;}',
      '.sa-bm-btn-stop:hover{background:#ef4444;}',
      '.sa-bm-btn-warn{background:#b45309;border-color:#d97706;color:#fff;}',
      '.sa-bm-bar{padding:8px 12px;background:#0f172a;border-bottom:1px solid #1e293b;display:flex;flex-direction:column;gap:6px;flex-shrink:0;}',
      '.sa-bm-row{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;}',
      '.sa-bm-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;}',
      '.sa-bm-tabs{display:grid;grid-template-columns:repeat(3,1fr);background:#090e1a;border-bottom:1px solid #1e293b;flex-shrink:0;}',
      '.sa-bm-tab{padding:8px 4px;text-align:center;font-size:11px;font-weight:600;color:#94a3b8;background:transparent;border:none;border-bottom:2px solid transparent;cursor:pointer;}',
      '.sa-bm-tab.active{color:#38bdf8;border-bottom-color:#38bdf8;background:#0f172a;}',
      '.sa-bm-body{flex:1;overflow-y:auto;padding:10px;}',
      '.sa-bm-card{background:#0f172a;border:1px solid #1e293b;border-radius:6px;padding:8px;margin-bottom:8px;}',
      '.sa-bm-tbl{width:100%;border-collapse:collapse;font-size:10.5px;}',
      '.sa-bm-tbl th{text-align:center;padding:5px 2px;background:#090e1a;color:#94a3b8;border-bottom:1px solid #1e293b;font-weight:600;position:sticky;top:-10px;z-index:2;}',
      '.sa-bm-tbl td{padding:5px 2px;border-bottom:1px solid #1e293b;text-align:center;vertical-align:middle;}',
      '.sa-bm-tbl tr.locked-row{background:rgba(14,165,233,.12);}',
      '.sa-bm-cell-alert{background:rgba(30,41,59,.95);outline:1px solid #38bdf8;border-radius:4px;padding:2px;}',
      '.sa-bm-cell-locked{background:rgba(14,165,233,.22);outline:2px solid #38bdf8;border-radius:4px;padding:2px;}',
      '.sa-bm-p{color:#38bdf8;font-weight:700;}',
      '.sa-bm-b{color:#fb7185;font-weight:700;}',
      '.sa-bm-w{color:#94a3b8;}',
      '.sa-bm-stk-win{color:#34d399;font-weight:700;}',
      '.sa-bm-stk-loss{color:#fb7185;font-weight:700;}',
      '.sa-bm-stk-alt{color:#c084fc;font-weight:700;}',
      '.sa-bm-input{background:#090e1a;color:#f1f5f9;border:1px solid #334155;border-radius:4px;padding:4px 6px;font-size:11px;width:100%;font-family:ui-monospace,monospace;}',
      '.sa-bm-grid5{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;}',
      '.sa-bm-grid2{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;}',
      '.sa-bm-log{font-family:ui-monospace,monospace;font-size:10.5px;padding:4px 6px;border-bottom:1px solid #1e293b;line-height:1.35;}',
      '.sa-bm-log-win{color:#34d399;background:rgba(16,185,129,.08);}',
      '.sa-bm-log-loss{color:#fb7185;background:rgba(244,63,94,.08);}',
      '.sa-bm-log-signal{color:#38bdf8;background:rgba(56,189,248,.08);}',
      '.sa-bm-log-bet{color:#fbbf24;}',
      '.sa-bm-log-err{color:#f87171;font-weight:700;}',
      '.sa-bm-log-warn{color:#fbbf24;}'
    ].join('');
    document.head.appendChild(st);
  }

  // --- Mount UI ---
  injectBaseStyles();
  applySplitLayout(state.runtime.collapsed);

  var root = document.createElement('div');
  root.id = ROOT_ID;
  if (state.runtime.collapsed) root.className = 'sa-bm-collapsed';

  root.innerHTML =
    '<div class="sa-bm-hdr">' +
      '<div style="display:flex;align-items:center;gap:6px;min-width:0;">' +
        '<span class="sa-bm-title">SA Auto Controller</span>' +
        '<span id="sa-bm-host-badge" class="sa-bm-mono" style="font-size:10px;color:#94a3b8;">...</span>' +
      '</div>' +
      '<div class="sa-bm-hdr-btns">' +
        '<button type="button" id="sa-bm-toggle-run" class="sa-bm-btn sa-bm-btn-go">เริ่มทำงาน</button>' +
        '<button type="button" id="sa-bm-collapse" class="sa-bm-btn">ยุบ</button>' +
        '<button type="button" id="sa-bm-close" class="sa-bm-btn">ปิด</button>' +
      '</div>' +
    '</div>' +
    '<div id="sa-bm-main-wrap" style="display:' + (state.runtime.collapsed ? 'none' : 'flex') + ';flex-direction:column;flex:1;min-height:0;">' +
      '<div class="sa-bm-bar">' +
        '<div class="sa-bm-row">' +
          '<div id="sa-bm-lock-status" style="font-size:11px;font-weight:600;color:#cbd5e1;">พร้อมสแกน Lobby</div>' +
          '<button type="button" id="sa-bm-unlock" class="sa-bm-btn sa-bm-btn-warn" style="display:none;">ปลดล็อก</button>' +
        '</div>' +
        '<div class="sa-bm-row sa-bm-mono" style="font-size:10.5px;color:#94a3b8;">' +
          '<span id="sa-bm-stats">W:0 L:0 T:0 | สุทธิ: 0</span>' +
          '<span id="sa-bm-chips-info">เหรียญ: -</span>' +
        '</div>' +
        '<div id="sa-bm-err-bar" style="display:none;font-size:10.5px;color:#fca5a5;background:#450a0a;border:1px solid #991b1b;border-radius:4px;padding:4px 6px;"></div>' +
      '</div>' +
      '<div class="sa-bm-tabs">' +
        '<button type="button" class="sa-bm-tab" data-tab="formulas">สูตร SA (5 สูตร)</button>' +
        '<button type="button" class="sa-bm-tab" data-tab="settings">ตั้งค่าเหรียญ & ทบ</button>' +
        '<button type="button" class="sa-bm-tab" data-tab="logs">บันทึก Log</button>' +
      '</div>' +
      '<div class="sa-bm-body">' +
        '<div id="sa-bm-tab-formulas"></div>' +
        '<div id="sa-bm-tab-settings" style="display:none;"></div>' +
        '<div id="sa-bm-tab-logs" style="display:none;"></div>' +
      '</div>' +
    '</div>';

  document.body.appendChild(root);

  function setActiveTab(tabId) {
    state.runtime.activeTab = tabId;
    saveState();
    var tabs = root.querySelectorAll('.sa-bm-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tabId);
    }
    document.getElementById('sa-bm-tab-formulas').style.display = tabId === 'formulas' ? 'block' : 'none';
    document.getElementById('sa-bm-tab-settings').style.display = tabId === 'settings' ? 'block' : 'none';
    document.getElementById('sa-bm-tab-logs').style.display = tabId === 'logs' ? 'block' : 'none';
    if (tabId === 'settings') renderSettingsTab();
    if (tabId === 'logs') renderLogsOnly();
  }

  function renderDynamicSections() {
    if (state.destroyed) return;
    var runBtn = document.getElementById('sa-bm-toggle-run');
    var collapseBtn = document.getElementById('sa-bm-collapse');
    var hostBadge = document.getElementById('sa-bm-host-badge');
    var lockStatusEl = document.getElementById('sa-bm-lock-status');
    var unlockBtn = document.getElementById('sa-bm-unlock');
    var statsEl = document.getElementById('sa-bm-stats');
    var chipsInfoEl = document.getElementById('sa-bm-chips-info');
    var errBar = document.getElementById('sa-bm-err-bar');

    if (runBtn) {
      runBtn.textContent = state.runtime.running ? 'หยุดบอท' : 'เริ่มทำงาน';
      runBtn.className = 'sa-bm-btn ' + (state.runtime.running ? 'sa-bm-btn-stop' : 'sa-bm-btn-go');
    }
    if (collapseBtn) {
      collapseBtn.textContent = state.runtime.collapsed ? 'ขยาย 30%' : 'ยุบ';
    }

    var host = detectHostPage();
    if (hostBadge) {
      if (host.mode === 'room') {
        hostBadge.textContent = (host.tableCode || 'ROOM') + (host.handNum != null ? ' #' + host.handNum : '') + (host.isBetOpen ? ' (เปิดแทง)' : ' (รอ)');
      } else if (host.mode === 'lobby') {
        hostBadge.textContent = 'LOBBY (' + Object.keys(host.availableCodes).length + ' โต๊ะ)';
      } else {
        hostBadge.textContent = 'ไม่พบหน้า SA';
      }
    }

    if (chipsInfoEl) {
      if (host.mode === 'room') {
        var cList = readRoomActiveChips();
        chipsInfoEl.textContent = 'ชิป: ' + (cList.length > 0 ? cList.map(function (c) { return c.rawText; }).join(',') : '-');
      } else {
        chipsInfoEl.textContent = 'เกณฑ์: ≥' + state.config.minStreak + ' ตา';
      }
    }

    if (statsEl) {
      statsEl.textContent =
        'W:' + state.runtime.wins + ' L:' + state.runtime.losses + ' T:' + state.runtime.ties +
        ' | สุทธิ: ' + (state.runtime.netProfit >= 0 ? '+' : '') + state.runtime.netProfit;
    }

    if (lockStatusEl && unlockBtn) {
      if (state.runtime.locked) {
        var lk = state.runtime.locked;
        var amt = state.config.steps[Math.min(9, Math.max(0, (lk.step || 1) - 1))];
        lockStatusEl.innerHTML =
          '<span style="color:#38bdf8;">ล็อก: #' + pad2(lk.room) + ' (' + lk.tableCode + ') · สูตร ' + lk.formula +
          ' · ไม้ ' + lk.step + '/10 (' + amt + ')</span>' +
          (state.runtime.pendingBet ? ' <span style="color:#fbbf24;">[รอผล ' + state.runtime.pendingBet.side + ']</span>' : '');
        unlockBtn.style.display = 'inline-block';
      } else {
        lockStatusEl.textContent = state.runtime.running
          ? 'กำลังสแกน SA Gaming (≥' + state.config.minStreak + ' ตา · สูตร 5→1)...'
          : 'หยุดชั่วคราว (เกณฑ์ ≥' + state.config.minStreak + ' ตา · สูตร 5→1)';
        unlockBtn.style.display = 'none';
      }
    }

    if (errBar) {
      if (state.fetchError) {
        errBar.style.display = 'block';
        errBar.textContent = 'API Error: ' + state.fetchError + ' (' + state.config.apiBase + ')';
      } else {
        errBar.style.display = 'none';
      }
    }

    renderFormulasTab(host);
  }

  function renderFormulasTab(host) {
    var box = document.getElementById('sa-bm-tab-formulas');
    if (!box || state.runtime.activeTab !== 'formulas') return;

    var rows = state.items.filter(function (r) {
      return r.provider === 'sa' && r.room >= 1 && r.room <= 8;
    }).sort(function (a, b) { return a.room - b.room; });

    if (rows.length === 0) {
      box.innerHTML =
        '<div class="sa-bm-card" style="text-align:center;color:#94a3b8;padding:18px 10px;">' +
        (state.fetchError ? 'ไม่สามารถดึงข้อมูลสูตร SA Gaming ได้' : 'กำลังโหลดข้อมูล SA Gaming 5 สูตร...') +
        '</div>';
      return;
    }

    var openCount = rows.filter(function (r) { return r.statusRoom === '1' && r.nextStepLabel !== 'ERROR'; }).length;
    var minStreak = state.config.minStreak;
    var includeAlt = state.config.includeAltStreak;
    var locked = state.runtime.locked;

    var html =
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:10.5px;color:#94a3b8;">' +
        '<span>SA Gaming ทั้งหมด ' + rows.length + ' ห้อง (เปิด ' + openCount + ' · สูตร 5→1)</span>' +
        '<span class="sa-bm-mono">อัปเดต ' + (state.lastFetchAt || '-') + '</span>' +
      '</div>' +
      '<table class="sa-bm-tbl"><thead><tr>' +
        '<th style="text-align:left;padding-left:4px;">ห้อง</th>' +
        '<th>สูตร 1</th><th>สูตร 2</th><th>สูตร 3</th><th>สูตร 4</th><th>สูตร 5</th>' +
      '</tr></thead><tbody>';

    for (var i = 0; i < rows.length; i++) {
      var item = rows[i];
      var isOpen = item.statusRoom === '1' && item.nextStepLabel !== 'ERROR';
      var code = getRoomTargetCode(item.room);
      var inLobby = host.mode === 'lobby' ? Boolean(host.cardByCode && host.cardByCode[code]) : (host.tableCode === code);
      var isLockedRow = locked && locked.room === item.room;
      var priorityPick = isOpen ? pickHighestPriorityFormula(item, minStreak, includeAlt) : null;

      html += '<tr class="' + (isLockedRow ? 'locked-row' : '') + '">';
      html +=
        '<td style="text-align:left;padding-left:4px;white-space:nowrap;">' +
          '<div class="sa-bm-mono" style="font-weight:700;color:#22d3ee;">#' + pad2(item.room) + ' <span style="color:#e2e8f0;font-size:10px;">' + (code || '-') + '</span></div>' +
          '<div class="sa-bm-mono" style="font-size:9.5px;color:' + (!isOpen ? '#f59e0b' : inLobby ? '#34d399' : '#64748b') + ';">' +
            (!isOpen
              ? (item.nextStepLabel === 'ERROR' ? 'ผิดพลาด' : 'ปิด/สับ')
              : (item.timeleftSec != null && item.timeleftSec > 0 ? item.timeleftSec + 'วิ' : 'รอผล')) +
            (isOpen && inLobby ? ' · พบ' : '') +
          '</div>' +
        '</td>';

      for (var f = 1; f <= 5; f++) {
        var snap = getFormulaSnap(item, f);
        var ev = evaluateFormula(snap, item.outcomeHistory, minStreak, includeAlt);
        var isLockedCell = isLockedRow && locked.formula === f;
        var isTopPick = priorityPick && priorityPick.formula === f;
        var sigShort = snap && snap.nextStepLabel === 'PLAYER' ? 'P' : snap && snap.nextStepLabel === 'BANKER' ? 'B' : snap && snap.nextStepLabel === 'SHUFFLE' ? 'สับ' : '-';
        var sigCls = snap && snap.nextStepLabel === 'PLAYER' ? 'sa-bm-p' : snap && snap.nextStepLabel === 'BANKER' ? 'sa-bm-b' : 'sa-bm-w';

        var stkHtml = '';
        if (ev.streak.currentType !== 'none') {
          if (ev.altAlert) {
            stkHtml = '<div class="sa-bm-stk-alt sa-bm-mono">สลับ ' + ev.streak.currentAltLength + '</div>';
          } else if (ev.consecutiveAlert) {
            stkHtml = '<div class="' + (ev.streak.currentType === 'win' ? 'sa-bm-stk-win' : 'sa-bm-stk-loss') + ' sa-bm-mono">' +
              (ev.streak.currentType === 'win' ? 'W' : 'L') + ev.streak.currentLength + '</div>';
          } else {
            stkHtml = '<div class="sa-bm-mono" style="font-size:9.5px;color:#94a3b8;">' +
              (ev.streak.currentType === 'win' ? 'W' : 'L') + ev.streak.currentLength + '</div>';
          }
        }

        var betBadge = '';
        if (ev.isAlert && ev.recommendedSide) {
          var sideShort = ev.recommendedSide === 'PLAYER' ? 'P' : 'B';
          betBadge = '<div class="sa-bm-mono ' + (sideShort === 'P' ? 'sa-bm-p' : 'sa-bm-b') + '" style="font-size:9.5px;">แทง ' + sideShort + (isTopPick ? '★' : '') + '</div>';
        }

        html +=
          '<td>' +
            '<div class="' + (isLockedCell ? 'sa-bm-cell-locked' : ev.isAlert ? 'sa-bm-cell-alert' : '') + '">' +
              '<div class="sa-bm-mono ' + sigCls + '">' + sigShort + '</div>' +
              stkHtml +
              betBadge +
            '</div>' +
          '</td>';
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    box.innerHTML = html;
  }

  function renderSettingsTab() {
    var box = document.getElementById('sa-bm-tab-settings');
    if (!box) return;

    state.config.chips = deriveOptimalChipsJs(state.config.steps);

    var chipInputs = state.config.chips.map(function (c, i) {
      return '<div style="border:1px solid #1e293b;background:#0b1120;border-radius:6px;padding:6px 4px;text-align:center;">' +
        '<div style="font-size:9px;color:#94a3b8;margin-bottom:2px;">เหรียญ ' + (i + 1) + '</div>' +
        '<div class="sa-bm-mono" style="font-size:12px;font-weight:700;color:#22d3ee;">' + formatChip(c) + '</div>' +
      '</div>';
    }).join('');

    var totalBankroll = 0;
    var stepRows = state.config.steps.map(function (amt, i) {
      totalBankroll += Number(amt) || 0;
      var preview = planChipClicks(amt, state.config.chips.map(function (v, idx) {
        return { value: v, slot: idx + 1, rawText: formatChip(v) };
      }));
      var planTxt = preview.plan.map(function (p) { return p.chip.rawText + '×' + p.clicks; }).join(' + ') || '-';
      var remTxt = preview.remainder > 0 ? ' (ขาด ' + preview.remainder + ')' : '';
      return '<div style="display:grid;grid-template-columns:56px 1fr 110px;gap:6px;align-items:center;margin-bottom:4px;">' +
        '<span class="sa-bm-mono" style="font-size:10.5px;color:#cbd5e1;">ไม้ ' + (i + 1) + '</span>' +
        '<input type="number" min="1" class="sa-bm-input sa-bm-step-in" data-idx="' + i + '" value="' + amt + '" />' +
        '<span class="sa-bm-mono" style="font-size:10px;color:' + (preview.remainder > 0 ? '#fbbf24' : '#34d399') + ';text-align:right;">' + planTxt + remTxt + '</span>' +
      '</div>';
    }).join('');

    var currentStepsKey = state.config.steps.join(',');
    var activePresetKey = '';
    if (currentStepsKey === PRESETS_MAP['10k'].steps.join(',')) activePresetKey = '10k';
    else if (currentStepsKey === PRESETS_MAP['20'].steps.join(',')) activePresetKey = '20';
    else if (currentStepsKey === PRESETS_MAP['100'].steps.join(',')) activePresetKey = '100';

    box.innerHTML =
      '<div class="sa-bm-card">' +
        '<div style="font-weight:700;margin-bottom:6px;color:#f8fafc;">เงื่อนไขสูตร & การเข้าแทง (SA D01–D08)</div>' +
        '<div class="sa-bm-grid2" style="margin-bottom:8px;">' +
          '<div>' +
            '<div style="font-size:10px;color:#94a3b8;margin-bottom:2px;">เริ่มแทงเมื่อติดกัน (ตา)</div>' +
            '<input type="number" min="1" max="30" id="sa-bm-cfg-streak" class="sa-bm-input" value="' + state.config.minStreak + '" />' +
          '</div>' +
          '<div>' +
            '<div style="font-size:10px;color:#94a3b8;margin-bottom:2px;">API Server URL</div>' +
            '<input type="text" id="sa-bm-cfg-api" class="sa-bm-input" value="' + state.config.apiBase + '" />' +
          '</div>' +
        '</div>' +
        '<label style="display:flex;align-items:center;gap:6px;font-size:11px;margin-bottom:4px;cursor:pointer;">' +
          '<input type="checkbox" id="sa-bm-cfg-alt" ' + (state.config.includeAltStreak ? 'checked' : '') + ' />' +
          '<span>รวมสถิติสลับ (Alt) ที่ติดกันตามเกณฑ์</span>' +
        '</label>' +
        '<label style="display:flex;align-items:center;gap:6px;font-size:11px;margin-bottom:4px;cursor:pointer;">' +
          '<input type="checkbox" id="sa-bm-cfg-return" ' + (state.config.autoReturnLobbyOnWin ? 'checked' : '') + ' />' +
          '<span>เมื่อแทงชนะให้กลับหน้า Lobby อัตโนมัติ</span>' +
        '</label>' +
        '<label style="display:flex;align-items:center;gap:6px;font-size:11px;cursor:pointer;">' +
          '<input type="checkbox" id="sa-bm-cfg-keepalive" ' + (state.config.keepAliveLobbyAll ? 'checked' : '') + ' />' +
          '<span>กดปุ่ม "ทั้งหมด" หน้า Lobby ทุก 1 นาทีระหว่างรอสูตร (กันพักหน้าจอ)</span>' +
        '</label>' +
      '</div>' +
      '<div class="sa-bm-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
          '<span style="font-weight:700;color:#f8fafc;">5 เหรียญอัตโนมัติ (จับคู่ตามตารางทบ)</span>' +
          '<button type="button" id="sa-bm-apply-chips-now" class="sa-bm-btn">เปลี่ยนเหรียญในห้องทันที</button>' +
        '</div>' +
        '<div class="sa-bm-grid5">' + chipInputs + '</div>' +
      '</div>' +
      '<div class="sa-bm-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
          '<span style="font-weight:700;color:#f8fafc;">จำนวนเงินแทงทบ ไม้ 1–10</span>' +
          '<span class="sa-bm-mono" style="font-size:10.5px;color:#fbbf24;font-weight:700;">รวมทุน 10 ไม้: ' + totalBankroll.toLocaleString('en-US') + '</span>' +
        '</div>' +
        '<div style="margin-bottom:8px;padding:6px;background:#090e1a;border:1px solid #1e293b;border-radius:6px;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">' +
            '<span style="font-size:10px;color:#94a3b8;font-weight:600;">เลือกสูตรเดินเงินเร็ว:</span>' +
            '<button type="button" id="sa-bm-fetch-api-btn" class="sa-bm-btn" style="background:#0284c7;border-color:#38bdf8;color:#fff;font-size:10px;padding:2px 6px;">' +
              '🔄 ดึงค่าจากเว็บหลัก' +
            '</button>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px;">' +
            '<button type="button" class="sa-bm-btn sa-bm-preset-btn" data-preset="10k" style="padding:4px 2px;font-size:10px;white-space:nowrap;' + (activePresetKey === '10k' ? 'background:#0369a1;border-color:#38bdf8;color:#fff;font-weight:700;' : 'background:#1e293b;border-color:#334155;color:#e2e8f0;') + '">' +
              'มาตรฐาน 10–10K' +
            '</button>' +
            '<button type="button" class="sa-bm-btn sa-bm-preset-btn" data-preset="20" style="padding:4px 2px;font-size:10px;white-space:nowrap;' + (activePresetKey === '20' ? 'background:#7e22ce;border-color:#c084fc;color:#fff;font-weight:700;' : 'background:#1e293b;border-color:#334155;color:#e2e8f0;') + '">' +
              'ทบ ×2 (เริ่ม 20)' +
            '</button>' +
            '<button type="button" class="sa-bm-btn sa-bm-preset-btn" data-preset="100" style="padding:4px 2px;font-size:10px;white-space:nowrap;' + (activePresetKey === '100' ? 'background:#b45309;border-color:#fbbf24;color:#fff;font-weight:700;' : 'background:#1e293b;border-color:#334155;color:#e2e8f0;') + '">' +
              'ทบ ×2 (เริ่ม 100)' +
            '</button>' +
          '</div>' +
        '</div>' +
        stepRows +
      '</div>' +
      '<div style="display:flex;gap:6px;">' +
        '<button type="button" id="sa-bm-save-cfg" class="sa-bm-btn sa-bm-btn-go" style="flex:1;padding:7px;">บันทึกการตั้งค่า</button>' +
        '<button type="button" id="sa-bm-reset-stats" class="sa-bm-btn">รีเซ็ตสถิติ W/L</button>' +
      '</div>';

    var presetBtns = box.querySelectorAll('.sa-bm-preset-btn');
    for (var pb = 0; pb < presetBtns.length; pb++) {
      presetBtns[pb].onclick = (function (btn) {
        return function () {
          var pk = btn.getAttribute('data-preset');
          applyMartingalePreset(pk);
        };
      })(presetBtns[pb]);
    }

    var fetchApiBtn = document.getElementById('sa-bm-fetch-api-btn');
    if (fetchApiBtn) {
      fetchApiBtn.onclick = function () {
        fetchServerConfig(true);
      };
    }

    document.getElementById('sa-bm-save-cfg').onclick = function () {
      var streakVal = parseInt(document.getElementById('sa-bm-cfg-streak').value, 10);
      if (Number.isFinite(streakVal) && streakVal >= 1) state.config.minStreak = Math.min(30, streakVal);
      var apiVal = (document.getElementById('sa-bm-cfg-api').value || '').trim().replace(/\\/+$/, '');
      if (apiVal) state.config.apiBase = apiVal;
      state.config.includeAltStreak = Boolean(document.getElementById('sa-bm-cfg-alt').checked);
      state.config.autoReturnLobbyOnWin = Boolean(document.getElementById('sa-bm-cfg-return').checked);
      state.config.keepAliveLobbyAll = Boolean(document.getElementById('sa-bm-cfg-keepalive').checked);

      var stepEls = box.querySelectorAll('.sa-bm-step-in');
      for (var j = 0; j < stepEls.length; j++) {
        var sv = parseInt(stepEls[j].value, 10);
        if (Number.isFinite(sv) && sv > 0) state.config.steps[j] = sv;
      }
      state.config.chips = deriveOptimalChipsJs(state.config.steps);
      if (state.runtime.locked) state.runtime.locked.chipsConfigured = false;
      saveState();
      addLog('info', 'บันทึกการตั้งค่าเรียบร้อย (เกณฑ์ ≥' + state.config.minStreak + ' ตา · 5 เหรียญ: ' + state.config.chips.map(formatChip).join(',') + ')');
      renderSettingsTab();
      renderDynamicSections();
    };

    document.getElementById('sa-bm-apply-chips-now').onclick = function () {
      configureChipsInRoom();
    };

    document.getElementById('sa-bm-reset-stats').onclick = function () {
      state.runtime.wins = 0;
      state.runtime.losses = 0;
      state.runtime.ties = 0;
      state.runtime.netProfit = 0;
      saveState();
      renderDynamicSections();
    };
  }

  function renderLogsOnly() {
    var box = document.getElementById('sa-bm-tab-logs');
    if (!box) return;
    if (state.runtime.logs.length === 0) {
      box.innerHTML = '<div class="sa-bm-card" style="text-align:center;color:#64748b;">ยังไม่มีบันทึกการทำงาน</div>';
      return;
    }
    var html =
      '<div style="display:flex;justify-content:flex-end;margin-bottom:6px;">' +
        '<button type="button" id="sa-bm-clear-logs" class="sa-bm-btn">ล้าง Log</button>' +
      '</div>' +
      '<div class="sa-bm-card" style="padding:0;overflow:hidden;">';
    for (var i = 0; i < state.runtime.logs.length; i++) {
      var l = state.runtime.logs[i];
      html += '<div class="sa-bm-log sa-bm-log-' + l.level + '">[' + l.time + '] ' + l.msg + '</div>';
    }
    html += '</div>';
    box.innerHTML = html;
    var clr = document.getElementById('sa-bm-clear-logs');
    if (clr) {
      clr.onclick = function () {
        state.runtime.logs = [];
        saveState();
        renderLogsOnly();
      };
    }
  }

  // --- Wire Controls ---
  var tabBtns = root.querySelectorAll('.sa-bm-tab');
  for (var t = 0; t < tabBtns.length; t++) {
    tabBtns[t].onclick = (function (btn) {
      return function () { setActiveTab(btn.getAttribute('data-tab')); };
    })(tabBtns[t]);
  }

  document.getElementById('sa-bm-toggle-run').onclick = function () {
    state.runtime.running = !state.runtime.running;
    saveState();
    addLog(state.runtime.running ? 'signal' : 'warn', state.runtime.running ? 'เปิดการทำงานบอทอัตโนมัติแล้ว' : 'หยุดการทำงานบอทชั่วคราว');
    renderDynamicSections();
    if (state.runtime.running) runAutomationStep();
  };

  document.getElementById('sa-bm-unlock').onclick = function () {
    state.runtime.locked = null;
    state.runtime.pendingBet = null;
    saveState();
    addLog('warn', 'ปลดล็อกห้องและสูตรด้วยตนเองแล้ว');
    renderDynamicSections();
  };

  function toggleCollapse() {
    state.runtime.collapsed = !state.runtime.collapsed;
    saveState();
    root.className = state.runtime.collapsed ? 'sa-bm-collapsed' : '';
    document.getElementById('sa-bm-main-wrap').style.display = state.runtime.collapsed ? 'none' : 'flex';
    applySplitLayout(state.runtime.collapsed);
    renderDynamicSections();
  }

  document.getElementById('sa-bm-collapse').onclick = toggleCollapse;

  document.getElementById('sa-bm-close').onclick = function () {
    state.destroyed = true;
    state.runtime.running = false;
    saveState();
    if (pollTimer) clearInterval(pollTimer);
    if (domRefreshTimer) clearInterval(domRefreshTimer);
    var sp = document.getElementById(SPLIT_STYLE_ID);
    if (sp) sp.remove();
    var st = document.getElementById(STYLE_ID);
    if (st) st.remove();
    if (root && root.parentNode) root.parentNode.removeChild(root);
    try { window.dispatchEvent(new Event('resize')); } catch (e) {}
    delete window.__SA_BM_INSTANCE__;
  };

  window.__SA_BM_INSTANCE__ = {
    toggleCollapse: toggleCollapse
  };

  setActiveTab(state.runtime.activeTab);
  renderDynamicSections();
  fetchServerConfig(false);
  pollApi();
  pollTimer = setInterval(pollApi, state.config.pollIntervalMs);
  domRefreshTimer = setInterval(function () {
    if (!state.destroyed) {
      renderDynamicSections();
      if (state.runtime.running) runAutomationStep();
    }
  }, 1000);
})();`;
}

/**
 * Minifies the readable bookmarklet JS safely into a single-line `javascript:...` URL.
 * Encodes `%` and `#` and non-ASCII characters cleanly so browser bookmark bars never truncate at `#`.
 */
export function buildBookmarkletUri(config: BookmarkletDefaultsConfig): string {
  const src = buildBookmarkletSource(config);
  const compact = src
    .split('\n')
    .map((line) => line.replace(/^\s+/, '').replace(/\s+$/, ''))
    .filter((line) => line.length > 0 && !line.startsWith('//'))
    .join(' ')
    .replace(/\s{2,}/g, ' ');
  return `javascript:${encodeURI(compact).replace(/#/g, '%23')}`;
}
