export type ProviderId = 'sexy' | 'sa';
export type EndpointKind = 'result' | 'history';
export type OutcomeCode = 'B' | 'P' | 'T';
export type AppTab = 'overview' | 'streaks' | 'alerts' | 'analysis' | 'logs';
export type RoomFilter = 'all' | 'active' | 'signal' | 'hot' | 'issue';
export type SortMode = 'room' | 'winrate' | 'tob';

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

export interface TelegramMonitorStatus {
  configured: boolean;
  hasBotToken: boolean;
  hasChatId: boolean;
  workerRunning: boolean;
  lastBackgroundPollAt: string | null;
  config: TelegramMonitorConfig;
  activeStreaks: Array<{
    key: string;
    type: 'win' | 'loss';
    length: number;
    updatedAt: string;
  }>;
  recentAlerts: TelegramAlertLogEntry[];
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

export interface ActiveBackoffRoom {
  key: string;
  failures: number;
  cooldownSec: number;
  lastError: string;
}

export interface TelemetrySnapshot {
  upstreamServer: string;
  corsOriginRequired: string;
  totalClientRequests: number;
  totalUpstreamRequests: number;
  totalCacheHits: number;
  cacheHitRatio: number;
  upstreamRpm: number;
  clientRpm: number;
  activeUpstream: number;
  queuedRequests: number;
  maxConcurrentUpstream: number;
  minDispatchGapMs: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalHttp200: number;
  totalHttp429: number;
  totalHttp5xx: number;
  totalTimeouts: number;
  totalMalformed: number;
  circuitState: 'closed' | 'degraded' | 'open';
  circuitCooldownSec: number;
  activeBackoffRooms: ActiveBackoffRoom[];
  recentLogs: RequestLogEntry[];
}

export interface BatchResponse {
  fetchedAt: string;
  providers: ProviderId[];
  rooms: number[];
  formula: number;
  ttlMs: number;
  items: NormalizedRoomResult[];
  telemetry: TelemetrySnapshot;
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
  telemetry: TelemetrySnapshot;
}

export interface CumulativeRoomStreakRow {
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
  avgWinStreak: number;
  avgLossStreak: number;
  currentType: 'win' | 'loss' | 'none';
  currentLength: number;
  recentSteps: Array<'W' | 'L' | '-'>;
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
  avgWinStreak: number;
  avgLossStreak: number;
  lossDistribution: Array<{ streakLen: number; count: number }>;
  winDistribution: Array<{ streakLen: number; count: number }>;
  rows: CumulativeRoomStreakRow[];
}

