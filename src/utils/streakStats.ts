import type { NormalizedRoomResult } from '../types';

export interface StreakSummary {
  totalItems: number;
  totalWins: number;
  totalLosses: number;
  maxWinStreak: number;
  maxLossStreak: number;
  avgWinStreak: number;
  avgLossStreak: number;
  currentType: 'win' | 'loss' | 'none';
  currentLength: number;
  winRuns: number[];
  lossRuns: number[];
}

export interface RoomStreakRow {
  item: NormalizedRoomResult;
  graph: StreakSummary;
  status: StreakSummary;
}

export interface AggregateStreakReport {
  roomsAnalyzed: number;
  totalHands: number;
  totalRounds: number;
  maxGraphWin: number;
  maxGraphLoss: number;
  avgGraphWin: number;
  avgGraphLoss: number;
  maxStatusWin: number;
  maxStatusLoss: number;
  avgStatusWin: number;
  avgStatusLoss: number;
  lossDistribution: Array<{ streakLen: number; count: number }>;
  winDistribution: Array<{ streakLen: number; count: number }>;
  rows: RoomStreakRow[];
}

export function computeStreakSummary<T>(
  items: T[],
  isWin: (val: T) => boolean
): StreakSummary {
  if (!items || items.length === 0) {
    return {
      totalItems: 0,
      totalWins: 0,
      totalLosses: 0,
      maxWinStreak: 0,
      maxLossStreak: 0,
      avgWinStreak: 0,
      avgLossStreak: 0,
      currentType: 'none',
      currentLength: 0,
      winRuns: [],
      lossRuns: [],
    };
  }

  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let curW = 0;
  let curL = 0;
  let totalWins = 0;
  let totalLosses = 0;
  const winRuns: number[] = [];
  const lossRuns: number[] = [];

  for (const item of items) {
    if (isWin(item)) {
      totalWins++;
      if (curL > 0) {
        lossRuns.push(curL);
        curL = 0;
      }
      curW++;
      if (curW > maxWinStreak) maxWinStreak = curW;
    } else {
      totalLosses++;
      if (curW > 0) {
        winRuns.push(curW);
        curW = 0;
      }
      curL++;
      if (curL > maxLossStreak) maxLossStreak = curL;
    }
  }

  let currentType: 'win' | 'loss' | 'none' = 'none';
  let currentLength = 0;
  if (curW > 0) {
    winRuns.push(curW);
    currentType = 'win';
    currentLength = curW;
  } else if (curL > 0) {
    lossRuns.push(curL);
    currentType = 'loss';
    currentLength = curL;
  }

  const avg = (runs: number[]) =>
    runs.length > 0
      ? Number((runs.reduce((sum, n) => sum + n, 0) / runs.length).toFixed(2))
      : 0;

  return {
    totalItems: items.length,
    totalWins,
    totalLosses,
    maxWinStreak,
    maxLossStreak,
    avgWinStreak: avg(winRuns),
    avgLossStreak: avg(lossRuns),
    currentType,
    currentLength,
    winRuns,
    lossRuns,
  };
}

export type AlignedStep = 'W' | 'L' | '-';

export function buildAlignedFormulaSequence(
  outcomeHistory: NormalizedRoomResult['outcomeHistory'],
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

export function computeAlignedStreakSummary(
  item: Pick<NormalizedRoomResult, 'outcomeHistory' | 'historyGraph'>
): StreakSummary & { totalTies: number } {
  const seq = buildAlignedFormulaSequence(item.outcomeHistory, item.historyGraph);
  const totalTies = seq.filter((s) => s === '-').length;
  // Tie ('-') counts as loss
  const summary = computeStreakSummary(seq, (s) => s === 'W');
  return { ...summary, totalTies };
}

function buildDistribution(allRuns: number[]): Array<{ streakLen: number; count: number }> {
  const counts = new Map<number, number>();
  for (const len of allRuns) {
    counts.set(len, (counts.get(len) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([streakLen, count]) => ({ streakLen, count }));
}

export function computeAggregateStreaks(items: NormalizedRoomResult[]): AggregateStreakReport {
  const rows: RoomStreakRow[] = [];
  const allGraphWins: number[] = [];
  const allGraphLosses: number[] = [];
  const allStatusWins: number[] = [];
  const allStatusLosses: number[] = [];

  let totalHands = 0;
  let totalRounds = 0;
  let maxGraphWin = 0;
  let maxGraphLoss = 0;
  let maxStatusWin = 0;
  let maxStatusLoss = 0;

  for (const item of items) {
    if (item.historyGraph.length === 0 && item.historyStatus.length === 0) continue;

    const graph = computeAlignedStreakSummary(item);
    const status = computeStreakSummary(
      item.historyStatus,
      (r) => String(r.status).toLowerCase() === 'win'
    );

    rows.push({ item, graph, status });
    totalHands += graph.totalItems;
    totalRounds += status.totalItems;

    maxGraphWin = Math.max(maxGraphWin, graph.maxWinStreak);
    maxGraphLoss = Math.max(maxGraphLoss, graph.maxLossStreak);
    maxStatusWin = Math.max(maxStatusWin, status.maxWinStreak);
    maxStatusLoss = Math.max(maxStatusLoss, status.maxLossStreak);

    allGraphWins.push(...graph.winRuns);
    allGraphLosses.push(...graph.lossRuns);
    allStatusWins.push(...status.winRuns);
    allStatusLosses.push(...status.lossRuns);
  }

  const avg = (runs: number[]) =>
    runs.length > 0
      ? Number((runs.reduce((sum, n) => sum + n, 0) / runs.length).toFixed(2))
      : 0;

  return {
    roomsAnalyzed: rows.length,
    totalHands,
    totalRounds,
    maxGraphWin,
    maxGraphLoss,
    avgGraphWin: avg(allGraphWins),
    avgGraphLoss: avg(allGraphLosses),
    maxStatusWin,
    maxStatusLoss,
    avgStatusWin: avg(allStatusWins),
    avgStatusLoss: avg(allStatusLosses),
    lossDistribution: buildDistribution(allGraphLosses),
    winDistribution: buildDistribution(allGraphWins),
    rows: rows.sort(
      (a, b) => b.graph.maxLossStreak - a.graph.maxLossStreak || b.graph.totalItems - a.graph.totalItems
    ),
  };
}
