export type ProviderId = 'sa';
export type EndpointKind = 'result' | 'history';
export type OutcomeCode = 'B' | 'P' | 'T';
export type AppTab = 'overview' | 'streaks';
export type EmbeddedSaStage = 'trial' | 'hop' | 'game' | 'lobby';
export type FormulaId = 1 | 2 | 3;
export type RoomFilter = 'all' | 'active' | 'signal' | 'hot' | 'issue';
export type SortMode = 'room' | 'winrate' | 'tob';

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

export interface BatchResponse {
  fetchedAt: string;
  providers: ProviderId[];
  rooms: number[];
  formula: number;
  formulaEnabled?: boolean;
  phase?: number;
  ingestStatus?: LobbyIngestStatus;
  ttlMs: number;
  items: NormalizedRoomResult[];
}

export interface BeadRoadResponse {
  items: Array<Record<string, unknown>>;
  httpStatus: number;
  latencyMs: number;
  cacheHit: boolean;
  error: string | null;
}

export interface RoomDetailResponse {
  result: NormalizedRoomResult;
  beadRoad: BeadRoadResponse | null;
}

export interface RecordedShoeEntry {
  shoeNo: number;
  startedAt: string;
  endedAt: string;
  steps: string;
  handCount?: number;
  finished: boolean;
}

export interface CumulativeRoomStreakRow {
  key: string;
  provider: ProviderId;
  room: number;
  tableCode?: string;
  tableLabel: string;
  formula: number;
  startedAt: string;
  updatedAt: string;
  shoeCount: number;
  currentShoeHands?: number;
  minHands?: number;
  maxHands?: number;
  avgHands?: number;
  completedShoes?: number;
  totalHands: number;
  totalB?: number;
  totalP?: number;
  totalT?: number;
  totalWins: number;
  totalLosses: number;
  totalTies: number;
  maxWinStreak: number;
  maxLossStreak: number;
  maxAltStreak: number;
  avgWinStreak: number;
  avgLossStreak: number;
  avgAltStreak: number;
  currentType: 'win' | 'loss' | 'none';
  currentLength: number;
  currentAltLength: number;
  recentSteps: Array<'W' | 'L' | '-'>;
  shoes: RecordedShoeEntry[];
}

export interface CumulativeStreakReport {
  formula: number;
  trackingStartedAt: string | null;
  lastUpdatedAt: string | null;
  backgroundRecording: boolean;
  roomsAnalyzed: number;
  totalShoes: number;
  totalHands: number;
  totalWins: number;
  totalLosses: number;
  totalTies: number;
  maxWinStreak: number;
  maxLossStreak: number;
  maxAltStreak: number;
  avgWinStreak: number;
  avgLossStreak: number;
  avgAltStreak: number;
  lossDistribution: Array<{ streakLen: number; count: number }>;
  winDistribution: Array<{ streakLen: number; count: number }>;
  altDistribution: Array<{ streakLen: number; count: number }>;
  rows: CumulativeRoomStreakRow[];
}

export interface RoomShoeHandStatRow {
  room: number;
  tableLabel: string;
  shoeCount: number;
  currentShoeHands: number;
  minHands: number;
  maxHands: number;
  avgHands: number;
  completedShoes: number;
}

export interface ShoeHandStatsSummary {
  overallMin: number;
  overallMax: number;
  overallAvg: number;
  totalShoesTracked: number;
  completedShoesCount: number;
  rooms: RoomShoeHandStatRow[];
}

