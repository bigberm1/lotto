/**
 * Local Formula Calculation Engine (3 Main Formulas)
 *
 * Implements:
 * 1. Data Ingestion & Sanitization: converts raw outcomes to pure ['B', 'P'] history.
 * 2. 3 Specialized Quantitative Formulas:
 *    - Formula 1: Hybrid / Majority-Weighted (Mean-Reversion Guard + 3-step momentum)
 *    - Formula 2: Anti-Trend & Chop Specialist (Ping-Pong / Cut dragon + deep tob escape)
 *    - Formula 3: 4-Gram Pattern & Momentum (Pattern recurrence search with fallback rules)
 * 3. Replay / Backtest Simulation:
 *    - Walk-forward replay from index 6 to current
 *    - Strict tob tracking with maxTobSteps = 3
 *    - Calculates percenWin, tobCurrent, historyGraph, historyStatus, and isHotRoom
 * 4. Next Step Prediction for live execution
 */

export type BpOutcome = 'B' | 'P';
export type OutcomeCode = 'B' | 'P' | 'T';
export type FormulaId = 1 | 2 | 3;

export const FORMULA_IDS: readonly FormulaId[] = [1, 2, 3] as const;

export interface FormulaMetadata {
  id: FormulaId;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
}

export const FORMULA_METADATA: Record<FormulaId, FormulaMetadata> = {
  1: {
    id: 1,
    name: 'สูตร 1: สายสมดุลและถ่วงน้ำหนักรวม',
    shortName: 'สมดุล+โมเมนตัม',
    tagline: 'Hybrid / Majority-Weighted',
    description: 'เน้นสมดุลของขอนไพ่ (ดักสวนเมื่อ B หรือ P ออกเกิน 60%) ผสมโมเมนตัม 3 ตาล่าสุด',
  },
  2: {
    id: 2,
    name: 'สูตร 2: สายสวนเค้าไพ่ / จับจังหวะสลับ',
    shortName: 'สวนเค้า/สลับ',
    tagline: 'Anti-Trend & Chop Specialist',
    description: 'เน้นดักสวนตัวล่าสุด (รองรับไพ่สลับปิงปองและดักตัดมังกร) พร้อมจุดหนีตามน้ำเมื่อทบไม้ลึก (ไม้ >= 3)',
  },
  3: {
    id: 3,
    name: 'สูตร 3: สายจับแพทเทิร์นและตามโมเมนตัม',
    shortName: 'แพทเทิร์น 4-Gram',
    tagline: '4-Gram Pattern & Momentum',
    description: 'ค้นหาแพทเทิร์น 4 ตาล่าสุดจากประวัติในขอนเพื่อหาแนวโน้มที่เคยเกิดซ้ำ พร้อมกฎสำรองตามคู่และตัดสลับ 3 ตา',
  },
};

export interface HistoryStatusItem {
  status: 'win' | 'loss';
  tob: number | string;
}

export interface FormulaPredictionResult {
  formula: FormulaId;
  metadata: FormulaMetadata;
  statusRoom: '0' | '1' | 'unknown';
  nextStep: '0' | '2' | '-' | null;
  nextStepLabel: 'PLAYER' | 'BANKER' | 'WAIT' | 'SHUFFLE' | 'ERROR';
  nextPredicted: BpOutcome | null;
  percenWin: number | null;
  tobCurrent: number;
  historyGraph: number[];
  historyStatus: HistoryStatusItem[];
  isHotRoom: boolean;
  totalHandsEvaluated: number;
  winsCount: number;
  lossesCount: number;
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

export interface BeadRoadEntry {
  result?: string | null;
  outcome?: string | null;
  col?: string | number | null;
  row?: string | number | null;
  id_sa_game?: string | number | null;
}

/**
 * Normalizes a single raw outcome token into 'B' | 'P' | 'T' | null.
 */
export function normalizeOutcomeCode(raw: unknown): OutcomeCode | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim().toUpperCase();
  if (!str) return null;
  if (str.startsWith('B')) return 'B';
  if (str.startsWith('P')) return 'P';
  if (str.startsWith('T')) return 'T';
  return null;
}

/**
 * Extracts and chronologically sorts beadRoad / raw outcome records
 * from oldest hand to latest hand, returning ['B' | 'P' | 'T'].
 */
export function extractChronologicalOutcomesFromBeadRoad(
  beadRoad: Array<BeadRoadEntry | string | null | undefined>
): OutcomeCode[] {
  if (!Array.isArray(beadRoad) || beadRoad.length === 0) {
    return [];
  }

  const indexed = beadRoad.map((item, idx) => {
    if (typeof item === 'string' || item === null || item === undefined) {
      return { idx, col: NaN, row: NaN, id: NaN, raw: item };
    }
    const col = item.col !== undefined && item.col !== null ? Number(item.col) : NaN;
    const row = item.row !== undefined && item.row !== null ? Number(item.row) : NaN;
    const id = item.id_sa_game !== undefined && item.id_sa_game !== null ? Number(item.id_sa_game) : NaN;
    const raw = item.result ?? item.outcome ?? null;
    return { idx, col, row, id, raw };
  });

  const hasSortKeys = indexed.some(
    (entry) => Number.isFinite(entry.id) || Number.isFinite(entry.col)
  );

  if (hasSortKeys) {
    indexed.sort((a, b) => {
      if (Number.isFinite(a.id) && Number.isFinite(b.id) && a.id !== b.id) {
        return a.id - b.id;
      }
      if (Number.isFinite(a.col) && Number.isFinite(b.col) && a.col !== b.col) {
        return a.col - b.col;
      }
      if (Number.isFinite(a.row) && Number.isFinite(b.row) && a.row !== b.row) {
        return a.row - b.row;
      }
      return a.idx - b.idx;
    });
  }

  const outcomes: OutcomeCode[] = [];
  for (const entry of indexed) {
    const code = normalizeOutcomeCode(entry.raw);
    if (code) outcomes.push(code);
  }
  return outcomes;
}

/**
 * 1. Data Ingestion & Sanitization
 * Extracts and filters raw outcome tokens into a clean chronological array of 'B' | 'P'.
 * All 'T' (Tie) and non-B/P tokens are discarded before formula calculation.
 */
export function sanitizeBpHistory(
  rawList: Array<string | null | undefined>
): BpOutcome[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [];
  }

  const result: BpOutcome[] = [];
  for (const item of rawList) {
    if (!item) continue;
    const str = String(item).trim().toUpperCase();
    if (!str) continue;

    // Direct match or detailed prefix (B, B6, BP -> B; P, P7, PP -> P)
    if (str.startsWith('B')) {
      result.push('B');
    } else if (str.startsWith('P')) {
      result.push('P');
    }
    // 'T' / Ties are ignored by design
  }

  return result;
}

/**
 * 2. Formula Core Prediction Logic
 * Given bpHistory, formula ID (1 | 2 | 3), and current tob step,
 * predicts the next outcome ('B' or 'P').
 */
export function predictNextOutcome(
  bpHistory: Array<BpOutcome>,
  formula: FormulaId,
  currentTob = 0
): BpOutcome {
  const n = bpHistory.length;
  if (n === 0) return 'B';

  const last1 = bpHistory[n - 1];
  const last2 = n >= 2 ? bpHistory[n - 2] : null;
  const last3 = n >= 3 ? bpHistory[n - 3] : null;

  switch (formula) {
    case 1: {
      // สูตรที่ 1: สายสมดุลและถ่วงน้ำหนักรวม (Hybrid / Majority-Weighted)
      let bCount = 0;
      for (let i = 0; i < n; i++) {
        if (bpHistory[i] === 'B') bCount++;
      }
      const bRatio = bCount / n;

      // กฎสัดส่วนขอน (Mean-Reversion Guard)
      if (bRatio > 0.60) {
        return 'P'; // ดักสวนฝั่ง Banker ที่ออกมากเกิน 60%
      }
      if (bRatio < 0.40) {
        return 'B'; // ดักสวนฝั่ง Player ที่ออกมากเกิน 60%
      }

      // กฎโมเมนตัมระยะสั้น: สัดส่วน 0.40 - 0.60
      const recent3 = bpHistory.slice(-3);
      let recentB = 0;
      for (const o of recent3) {
        if (o === 'B') recentB++;
      }
      return recentB >= 2 ? 'B' : 'P';
    }

    case 2: {
      // สูตรที่ 2: สายสวนเค้าไพ่ / จับจังหวะสลับ (Anti-Trend & Chop Specialist)
      // กฎป้องกันไม้ทบลึก: หาก currentTob >= 3 ให้คืนค่า last1 เพื่อเปลี่ยนตามน้ำชั่วคราว
      if (currentTob >= 3) {
        return last1;
      }
      // กฎหลัก: คืนค่าฝั่งตรงข้ามกับ last1 เสมอ
      return last1 === 'B' ? 'P' : 'B';
    }

    case 3: {
      // สูตรที่ 3: สายจับแพทเทิร์นและตามโมเมนตัม (4-Gram Pattern & Momentum)
      if (n >= 4) {
        const pattern = bpHistory.slice(-4).join('');
        let countNextB = 0;
        let countNextP = 0;

        // ค้นหาในประวัติตั้งแต่ index 0 ถึง n - 5 เพื่อดูค่าถัดไปที่ index i + 4
        for (let i = 0; i <= n - 5; i++) {
          const sub = `${bpHistory[i]}${bpHistory[i + 1]}${bpHistory[i + 2]}${bpHistory[i + 3]}`;
          if (sub === pattern) {
            const nextVal = bpHistory[i + 4];
            if (nextVal === 'B') countNextB++;
            else if (nextVal === 'P') countNextP++;
          }
        }

        if (countNextB > countNextP) return 'B';
        if (countNextP > countNextB) return 'P';
      }

      // Fallback Rule เมื่อเท่ากัน หรือยังไม่เคยเกิดแพทเทิร์นนี้ หรือ n < 4:
      // 1. ถ้า last1 === last2 ให้ตามคู่/ตามน้ำ
      if (last2 && last1 === last2) {
        return last1;
      }
      // 2. ถ้า n >= 3 && last1 === last3 && last1 !== last2 ดักตัดจังหวะสลับ 3 ตา (เช่น B P B -> P)
      if (last3 && last1 === last3 && last1 !== last2) {
        return last2 ?? last1;
      }
      // 3. นอกเหนือจากนี้ คืนค่า last1
      return last1;
    }

    default:
      return 'B';
  }
}

/**
 * 3. Replay / Backtest Simulation & Metrics
 * Simulates historical predictions from index 6 up to the current hand,
 * tracking wins, losses, tob steps, and predicting the next hand.
 */
export function evaluateFormula(
  bpHistory: Array<BpOutcome>,
  formula: FormulaId,
  isShuffle = false
): FormulaPredictionResult {
  const metadata = FORMULA_METADATA[formula];
  const n = bpHistory.length;

  // หากจำนวน bpHistory.length < 6 ให้ถือว่ายังไม่พร้อมทำนาย
  if (n < 6) {
    const isShuffleOrEmpty = isShuffle || n === 0;
    return {
      formula,
      metadata,
      statusRoom: isShuffleOrEmpty ? '0' : '1',
      nextStep: null,
      nextStepLabel: isShuffleOrEmpty ? 'SHUFFLE' : 'WAIT',
      nextPredicted: null,
      percenWin: 0,
      tobCurrent: 0,
      historyGraph: [],
      historyStatus: [],
      isHotRoom: false,
      totalHandsEvaluated: 0,
      winsCount: 0,
      lossesCount: 0,
    };
  }

  // Walk-forward simulation from hand 7 (i = 6) to the latest hand (i = n - 1)
  let tobCurrent = 0;
  const maxTobSteps = 3;
  const historyGraph: number[] = [];
  const historyStatus: HistoryStatusItem[] = [];

  for (let i = 6; i < n; i++) {
    const pastSlice = bpHistory.slice(0, i);
    const predicted = predictNextOutcome(pastSlice, formula, tobCurrent);
    const actual = bpHistory[i];

    if (predicted === actual) {
      // ชนะ
      historyGraph.push(1);
      historyStatus.push({ status: 'win', tob: tobCurrent });
      tobCurrent = 0;
    } else {
      // แพ้
      historyGraph.push(0);
      if (tobCurrent >= maxTobSteps) {
        historyStatus.push({ status: 'loss', tob: '-' });
        tobCurrent = 0;
      } else {
        tobCurrent += 1;
      }
    }
  }

  // Next Hand Prediction based on entire bpHistory
  let nextPredicted: BpOutcome | null = null;
  let nextStep: '0' | '2' | '-' | null = null;
  let nextStepLabel: 'PLAYER' | 'BANKER' | 'WAIT' | 'SHUFFLE' | 'ERROR' = 'WAIT';

  if (isShuffle) {
    nextStep = '-';
    nextStepLabel = 'SHUFFLE';
  } else {
    nextPredicted = predictNextOutcome(bpHistory, formula, tobCurrent);
    if (nextPredicted === 'P') {
      nextStep = '0';
      nextStepLabel = 'PLAYER';
    } else if (nextPredicted === 'B') {
      nextStep = '2';
      nextStepLabel = 'BANKER';
    }
  }

  // Calculate statistics
  let winsCount = 0;
  let lossesCount = 0;
  for (const item of historyStatus) {
    if (item.status === 'win') winsCount++;
    else if (item.status === 'loss') lossesCount++;
  }

  const totalEvaluated = historyStatus.length;
  const percenWin =
    totalEvaluated === 0 ? 100 : Math.round((winsCount / totalEvaluated) * 100);

  // isHotRoom: historyGraph length >= 4 and last 4 values are all 1
  const isHotRoom =
    historyGraph.length >= 4 &&
    historyGraph[historyGraph.length - 1] === 1 &&
    historyGraph[historyGraph.length - 2] === 1 &&
    historyGraph[historyGraph.length - 3] === 1 &&
    historyGraph[historyGraph.length - 4] === 1;

  return {
    formula,
    metadata,
    statusRoom: isShuffle ? '0' : '1',
    nextStep,
    nextStepLabel,
    nextPredicted,
    percenWin,
    tobCurrent,
    historyGraph,
    historyStatus,
    isHotRoom,
    totalHandsEvaluated: totalEvaluated,
    winsCount,
    lossesCount,
  };
}

/**
 * Evaluates all 3 formulas simultaneously for a single room.
 */
export function evaluateAllFormulas(
  rawList: Array<string | null | undefined>,
  isShuffle = false
): Record<FormulaId, FormulaPredictionResult> {
  const bpHistory = sanitizeBpHistory(rawList);
  return {
    1: evaluateFormula(bpHistory, 1, isShuffle),
    2: evaluateFormula(bpHistory, 2, isShuffle),
    3: evaluateFormula(bpHistory, 3, isShuffle),
  };
}

/**
 * Converts a FormulaPredictionResult into the FormulaSignalSnapshot wire type
 */
export function toFormulaSignalSnapshot(
  res: FormulaPredictionResult
): FormulaSignalSnapshot {
  return {
    formula: res.formula,
    nextStep: res.nextStep,
    nextStepLabel: res.nextStepLabel,
    percenWin: res.percenWin,
    tobCurrent: res.tobCurrent,
    historyGraph: res.historyGraph,
    historyStatus: res.historyStatus,
    isHotRoom: res.isHotRoom,
  };
}
