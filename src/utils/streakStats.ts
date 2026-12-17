import type {
  NormalizedRoomResult,
  RoomShoeHandStatRow,
  ShoeHandStatsSummary,
} from '../types';

export interface StreakSummary {
  totalItems: number;
  totalWins: number;
  totalLosses: number;
  maxWinStreak: number;
  maxLossStreak: number;
  maxAltStreak: number;
  avgWinStreak: number;
  avgLossStreak: number;
  avgAltStreak: number;
  currentType: 'win' | 'loss' | 'none';
  currentLength: number;
  currentAltLength: number;
  winRuns: number[];
  lossRuns: number[];
  altRuns: number[];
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
  maxGraphAlt: number;
  avgGraphWin: number;
  avgGraphLoss: number;
  avgGraphAlt: number;
  maxStatusWin: number;
  maxStatusLoss: number;
  avgStatusWin: number;
  avgStatusLoss: number;
  lossDistribution: Array<{ streakLen: number; count: number }>;
  winDistribution: Array<{ streakLen: number; count: number }>;
  altDistribution: Array<{ streakLen: number; count: number }>;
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
      maxAltStreak: 0,
      avgWinStreak: 0,
      avgLossStreak: 0,
      avgAltStreak: 0,
      currentType: 'none',
      currentLength: 0,
      currentAltLength: 0,
      winRuns: [],
      lossRuns: [],
      altRuns: [],
    };
  }

  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let maxAltStreak = 0;
  let curW = 0;
  let curL = 0;
  let curAlt = 0;
  let prevOutcome: 'win' | 'loss' | null = null;
  let totalWins = 0;
  let totalLosses = 0;
  const winRuns: number[] = [];
  const lossRuns: number[] = [];
  const altRuns: number[] = [];

  for (const item of items) {
    const win = isWin(item);
    const outcome: 'win' | 'loss' = win ? 'win' : 'loss';

    if (win) {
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

    if (prevOutcome === null) {
      curAlt = 1;
    } else if (prevOutcome !== outcome) {
      curAlt++;
      if (curAlt >= 2 && curAlt > maxAltStreak) {
        maxAltStreak = curAlt;
      }
    } else {
      if (curAlt >= 2) {
        altRuns.push(curAlt);
      }
      curAlt = 1;
    }
    prevOutcome = outcome;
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

  if (curAlt >= 2) {
    altRuns.push(curAlt);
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
    maxAltStreak,
    avgWinStreak: avg(winRuns),
    avgLossStreak: avg(lossRuns),
    avgAltStreak: avg(altRuns),
    currentType,
    currentLength,
    currentAltLength: curAlt >= 2 ? curAlt : 0,
    winRuns,
    lossRuns,
    altRuns,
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
  let bpSeen = 0;

  for (let i = 0; i < outcomeHistory.length; i++) {
    if (outcomeHistory[i] === 'T') {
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

export function computeAlignedStreakSummary(
  item: Pick<NormalizedRoomResult, 'outcomeHistory' | 'historyGraph'>
): StreakSummary & { totalTies: number } {
  const seq = buildAlignedFormulaSequence(item.outcomeHistory, item.historyGraph);
  const totalTies = seq.filter((s) => s === '-').length;
  // Ties ('-') are skipped and do not count as win, loss, or alternating steps
  const nonTieSeq = seq.filter((s) => s !== '-');
  const summary = computeStreakSummary(nonTieSeq, (s) => s === 'W');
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
  const allGraphAlts: number[] = [];
  const allStatusWins: number[] = [];
  const allStatusLosses: number[] = [];

  let totalHands = 0;
  let totalRounds = 0;
  let maxGraphWin = 0;
  let maxGraphLoss = 0;
  let maxGraphAlt = 0;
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
    maxGraphAlt = Math.max(maxGraphAlt, graph.maxAltStreak);
    maxStatusWin = Math.max(maxStatusWin, status.maxWinStreak);
    maxStatusLoss = Math.max(maxStatusLoss, status.maxLossStreak);

    allGraphWins.push(...graph.winRuns);
    allGraphLosses.push(...graph.lossRuns);
    allGraphAlts.push(...graph.altRuns);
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
    maxGraphAlt,
    avgGraphWin: avg(allGraphWins),
    avgGraphLoss: avg(allGraphLosses),
    avgGraphAlt: avg(allGraphAlts),
    maxStatusWin,
    maxStatusLoss,
    avgStatusWin: avg(allStatusWins),
    avgStatusLoss: avg(allStatusLosses),
    lossDistribution: buildDistribution(allGraphLosses),
    winDistribution: buildDistribution(allGraphWins),
    altDistribution: buildDistribution(allGraphAlts),
    rows: rows.sort(
      (a, b) => b.graph.maxLossStreak - a.graph.maxLossStreak || b.graph.totalItems - a.graph.totalItems
    ),
  };
}

export interface RoomShoeCountInput {
  room: number;
  tableLabel: string;
  shoes: Array<{
    handCount: number;
    finished: boolean;
  }>;
}

export function computeRoomShoeHandStats(
  roomInputs: RoomShoeCountInput[]
): ShoeHandStatsSummary {
  const rows: RoomShoeHandStatRow[] = [];
  const allReferenceHands: number[] = [];
  let totalShoesTracked = 0;
  let completedShoesCount = 0;

  const sortedInputs = [...roomInputs]
    .filter((r) => r.room >= 1 && r.room <= 8)
    .sort((a, b) => a.room - b.room);

  for (const roomData of sortedInputs) {
    const validShoes = roomData.shoes.filter((s) => s.handCount > 0);
    if (validShoes.length === 0) continue;

    const completed = validShoes.filter((s) => s.finished);
    const refShoes = completed.length > 0 ? completed : validShoes;
    const handCounts = refShoes.map((s) => s.handCount);
    const currentShoeHands = validShoes[validShoes.length - 1].handCount;
    const minHands = Math.min(...handCounts);
    const maxHands = Math.max(...validShoes.map((s) => s.handCount));
    const avgHands = Number(
      (handCounts.reduce((sum, n) => sum + n, 0) / handCounts.length).toFixed(1)
    );

    rows.push({
      room: roomData.room,
      tableLabel: roomData.tableLabel,
      shoeCount: validShoes.length,
      currentShoeHands,
      minHands,
      maxHands,
      avgHands,
      completedShoes: completed.length,
    });

    totalShoesTracked += validShoes.length;
    completedShoesCount += completed.length;
    allReferenceHands.push(...handCounts);
    if (completed.length > 0) {
      allReferenceHands.push(currentShoeHands);
    }
  }

  const allMins = rows.map((r) => r.minHands);
  const allMaxs = rows.map((r) => r.maxHands);
  const overallMin = allMins.length > 0 ? Math.min(...allMins) : 0;
  const overallMax = allMaxs.length > 0 ? Math.max(...allMaxs) : 0;
  const overallAvg =
    rows.length > 0
      ? Number((rows.reduce((s, r) => s + r.avgHands, 0) / rows.length).toFixed(1))
      : 0;

  return {
    overallMin,
    overallMax,
    overallAvg,
    totalShoesTracked,
    completedShoesCount,
    rooms: rows,
  };
}

