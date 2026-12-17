import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRightCircle,
  Columns2,
  Download,
  Loader2,
  Menu,
  Pause,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { OverviewView } from './components/OverviewView';
import { RoomInspectorDrawer } from './components/RoomInspectorDrawer';
import { StreakAnalysisView } from './components/StreakAnalysisView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { FORMULA_IDS, FORMULA_METADATA, type FormulaId } from './formulaEngine';
import type { GraphSize } from './components/SixRowGraph';
import type {
  AppTab,
  BatchResponse,
  EmbeddedSaStage,
  LobbyIngestStatus,
  NormalizedRoomResult,
  ProviderId,
  RoomDetailResponse,
} from './types';

const ALL_ROOMS = Array.from({ length: 8 }, (_, i) => i + 1);
const ALL_PROVIDERS: ProviderId[] = ['sa'];

const INTERVAL_OPTIONS = [
  { sec: 1, label: '1s' },
  { sec: 2, label: '2s' },
  { sec: 3, label: '3s' },
] as const;

const STREAK_FILTER_OPTIONS = [6, 7, 8, 9, 10] as const;

const NAV_TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'overview', label: 'ภาพรวมห้อง SA' },
  { id: 'streaks', label: 'สถิติผลไพ่ / ขอน' },
];

const DEFAULT_EMBEDDED_TRIAL_URL = '/sa-web/trial?game=baccarat';
const SESSION_EMBEDDED_KEY = 'siri_embedded_lobby_url_v2';
const SESSION_EXTERNAL_KEY = 'siri_external_lobby_url_v2';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [autoPolling, setAutoPolling] = useState(true);
  const [intervalSec, setIntervalSec] = useState(2);
  const [countdownSec, setCountdownSec] = useState(2);

  const [formula, setFormula] = useState<FormulaId>(1);
  const [graphSize, setGraphSize] = useState<GraphSize>('sm');
  const [minStreakFilter, setMinStreakFilter] = useState<number>(8);

  const [items, setItems] = useState<NormalizedRoomResult[]>([]);
  const [formulaEnabled, setFormulaEnabled] = useState<boolean>(false);
  const [ingestStatus, setIngestStatus] = useState<LobbyIngestStatus | undefined>(undefined);
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [formulaLoading, setFormulaLoading] = useState(false);
  const [streakFilterLoading, setStreakFilterLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [inspectedRoom, setInspectedRoom] = useState<NormalizedRoomResult | null>(null);

  const [embeddedLobbyUrl, setEmbeddedLobbyUrl] = useState<string>(() => {
    try {
      const saved = window.sessionStorage.getItem(SESSION_EMBEDDED_KEY);
      if (saved && (!saved.startsWith('/rm') || saved.includes('token='))) {
        return saved;
      }
      return DEFAULT_EMBEDDED_TRIAL_URL;
    } catch {
      return DEFAULT_EMBEDDED_TRIAL_URL;
    }
  });
  const [externalLobbyUrl, setExternalLobbyUrl] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(SESSION_EXTERNAL_KEY);
    } catch {
      return null;
    }
  });
  const [iframeMounted, setIframeMounted] = useState<boolean>(true);
  const [iframeStage, setIframeStage] = useState<EmbeddedSaStage>('trial');
  const [iframeLiveUrl, setIframeLiveUrl] = useState<string | null>(null);
  const [showSplitLobby, setShowSplitLobby] = useState<boolean>(true);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const activeControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const formulaSwitchPendingRef = useRef(false);
  const streakSpinnerTimerRef = useRef<number | null>(null);
  const streakSpinnerStartedAtRef = useRef<number>(0);

  const handleSetLobbySession = useCallback(
    (embeddedUrl: string, externalUrl: string | null) => {
      setIframeMounted(true);
      setEmbeddedLobbyUrl(embeddedUrl);
      setExternalLobbyUrl(externalUrl);
      if (embeddedUrl.includes('/rm/lobby')) setIframeStage('lobby');
      else if (embeddedUrl.includes('/rm/game')) setIframeStage('game');
      else if (embeddedUrl.includes('/sa-hop')) setIframeStage('hop');
      else setIframeStage('trial');
      try {
        window.sessionStorage.setItem(SESSION_EMBEDDED_KEY, embeddedUrl);
        if (externalUrl) window.sessionStorage.setItem(SESSION_EXTERNAL_KEY, externalUrl);
        else window.sessionStorage.removeItem(SESSION_EXTERNAL_KEY);
      } catch {
        // Ignore storage errors
      }
    },
    []
  );

  const handleResetToTrialPage = useCallback(() => {
    const freshUrl = `${DEFAULT_EMBEDDED_TRIAL_URL}&_r=${Date.now()}`;
    setIframeMounted(true);
    setIframeStage('trial');
    setIframeLiveUrl(null);
    setEmbeddedLobbyUrl(freshUrl);
    setExternalLobbyUrl('https://www.sagaming.com/trial?game=baccarat');
    try {
      window.sessionStorage.setItem(SESSION_EMBEDDED_KEY, DEFAULT_EMBEDDED_TRIAL_URL);
      window.sessionStorage.removeItem(SESSION_EXTERNAL_KEY);
    } catch {
      // ignore
    }
  }, []);

  const handleForceGoToLobby = useCallback(() => {
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        const backBtn = win.document?.querySelector<HTMLElement>('[id$="_back-to-lob"]');
        if (backBtn) {
          win.sessionStorage?.setItem('bacc-entry-done', '1');
          backBtn.click();
          return;
        }
        win.postMessage({ __siriAction: 'goToLobby' }, '*');
        const search = win.location?.search || '';
        if (search.includes('token=')) {
          win.location.replace(`/rm/lobby${search}`);
        }
      }
    } catch {
      // ignore cross-origin or transient errors
    }
  }, []);

  useEffect(() => {
    if (showSplitLobby) {
      setIframeMounted(true);
    }
  }, [showSplitLobby]);

  const fetchBatch = useCallback(
    async (force = false, bypassInFlight = false) => {
      if (!bypassInFlight && activeControllerRef.current) return;

      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
      }

      const controller = new AbortController();
      activeControllerRef.current = controller;
      const reqId = ++requestSeqRef.current;

      setIsFetching(true);

      try {
        const params = new URLSearchParams({
          providers: ALL_PROVIDERS.join(','),
          rooms: ALL_ROOMS.join(','),
          formula: String(formula),
          allFormulas: '1',
          ttl: String(Math.max(1000, intervalSec * 1000)),
          force: force ? '1' : '0',
        });

        const res = await fetch(`/api/batch?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as BatchResponse;
        if (reqId !== requestSeqRef.current) return;
        setItems(data.items);
        setFormulaEnabled(Boolean(data.formulaEnabled));
        setIngestStatus(data.ingestStatus);
        setLastFetchedAt(data.fetchedAt);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (reqId !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลได้');
      } finally {
        if (reqId === requestSeqRef.current) {
          activeControllerRef.current = null;
          setLoading(false);
          setIsFetching(false);
          setFormulaLoading(false);
          if (streakSpinnerStartedAtRef.current > 0) {
            const elapsed = Date.now() - streakSpinnerStartedAtRef.current;
            const remaining = Math.max(0, 260 - elapsed);
            streakSpinnerStartedAtRef.current = 0;
            if (streakSpinnerTimerRef.current !== null) {
              window.clearTimeout(streakSpinnerTimerRef.current);
            }
            if (remaining === 0) {
              setStreakFilterLoading(false);
            } else {
              streakSpinnerTimerRef.current = window.setTimeout(() => {
                streakSpinnerTimerRef.current = null;
                setStreakFilterLoading(false);
              }, remaining);
            }
          }
        }
      }
    },
    [formula, intervalSec]
  );

  // Initial fetch and immediate re-fetch when core query settings change
  useEffect(() => {
    setCountdownSec(intervalSec);
    const isFormulaSwitch = formulaSwitchPendingRef.current;
    formulaSwitchPendingRef.current = false;
    void fetchBatch(false, isFormulaSwitch);
  }, [fetchBatch, intervalSec]);

  // Countdown + auto-polling scheduler
  useEffect(() => {
    if (!autoPolling) return;

    const timer = window.setInterval(() => {
      setCountdownSec((prev) => {
        if (prev <= 1) {
          void fetchBatch(false, false);
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [autoPolling, intervalSec, fetchBatch]);

  // Listen to immediate postMessage updates and stage notifications from embedded SA iframe
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!ev.data || typeof ev.data !== 'object') return;
      if (ev.data.__siriStage) {
        const st = ev.data.__siriStage as EmbeddedSaStage;
        setIframeStage(st);
        if (typeof ev.data.url === 'string') {
          setIframeLiveUrl(ev.data.url);
          if (st === 'lobby' || st === 'game' || st === 'hop') {
            try {
              const u = new URL(ev.data.url, window.location.origin);
              const localRm = `${u.pathname}${u.search}${u.hash}`;
              if (u.pathname.startsWith('/rm')) {
                if (u.search.includes('token=')) {
                  window.sessionStorage.setItem(SESSION_EMBEDDED_KEY, localRm);
                }
                setExternalLobbyUrl(`https://ws2.labglobalplus.com${localRm}`);
              }
            } catch {
              // ignore
            }
          }
        }
      }
      if (ev.data.__baccData === 'tables' && Array.isArray(ev.data.tables)) {
        if (ev.data.tables.length > 0) {
          void fetchBatch(false, false);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fetchBatch]);

  useEffect(() => {
    return () => {
      if (streakSpinnerTimerRef.current !== null) {
        window.clearTimeout(streakSpinnerTimerRef.current);
      }
    };
  }, []);

  const handleSelectFormula = (nextFormula: FormulaId) => {
    setFormulaLoading(true);
    setCountdownSec(intervalSec);
    if (nextFormula === formula) {
      void fetchBatch(false, true);
      return;
    }
    formulaSwitchPendingRef.current = true;
    setFormula(nextFormula);
  };

  const handleSelectMinStreak = (nextStreak: number) => {
    if (nextStreak === minStreakFilter) return;
    if (streakSpinnerTimerRef.current !== null) {
      window.clearTimeout(streakSpinnerTimerRef.current);
      streakSpinnerTimerRef.current = null;
    }
    streakSpinnerStartedAtRef.current = Date.now();
    setStreakFilterLoading(true);
    setMinStreakFilter(nextStreak);
    setCountdownSec(intervalSec);
    void fetchBatch(false, true);
  };

  const handleManualFetch = () => {
    setCountdownSec(intervalSec);
    void fetchBatch(true, true);
  };

  const handleRetrySingleRoom = async (provider: ProviderId, room: number) => {
    try {
      const res = await fetch(`/api/room/${provider}/${room}?formula=${formula}&force=1&includeHistory=1`);
      if (!res.ok) return;
      const data = (await res.json()) as RoomDetailResponse;
      setItems((prev) =>
        prev.map((item) =>
          item.provider === provider && item.room === room ? data.result : item
        )
      );
    } catch {
      // Next poll will sync
    }
  };

  const handleExport = (format: 'json' | 'csv') => {
    if (items.length === 0) return;
    let content = '';
    let mime = 'application/json;charset=utf-8';
    let ext = 'json';

    if (format === 'json') {
      content = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          phase: formulaEnabled ? 2 : 1,
          formula,
          formulaEnabled,
          items: items.map(({ rawJson: _ignored, ...rest }) => rest),
        },
        null,
        2
      );
    } else {
      mime = 'text/csv;charset=utf-8';
      ext = 'csv';
      const header = [
        'provider',
        'tableCode',
        'tableLabel',
        'lobbyStatus',
        'timeleftSec',
        'outcomeCount',
        'fetchedAt',
      ];
      const lines = items.map((r) =>
        [
          r.provider,
          r.tableCode ?? `R${r.room}`,
          `"${r.tableLabel.replace(/"/g, '""')}"`,
          `"${(r.lobbyStatus ?? '').replace(/"/g, '""')}"`,
          r.timeleftSec ?? '',
          r.outcomeHistory.length,
          r.fetchedAt,
        ].join(',')
      );
      content = [header.join(','), ...lines].join('\n');
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `siriapi-lobby-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const lastUpdateStr = lastFetchedAt
    ? new Date(lastFetchedAt).toLocaleTimeString('th-TH', { hour12: false })
    : '—';

  const isIframeSplit = Boolean(iframeMounted && showSplitLobby);

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      {/* Sticky Navbar + Pinned Controls */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0B1120]/95 backdrop-blur-sm">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 md:gap-6 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="เปิดเมนู"
              className="md:hidden p-1.5 -ml-1 rounded text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>

            <span className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
              SiriAPI Monitor
            </span>

            <nav className="hidden md:flex items-center gap-1 overflow-x-auto">
              {NAV_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                    activeTab === tab.id
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setIframeMounted(true);
                setShowSplitLobby((prev) => !prev);
              }}
              title={
                ingestStatus?.connected
                  ? `ดึงข้อมูล SA สด (${ingestStatus.totalTables} ห้อง)`
                  : 'เปิด/ซ่อนหน้าจอดึงข้อมูล SA'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs font-medium whitespace-nowrap transition-colors ${
                showSplitLobby
                  ? 'border-cyan-400 bg-cyan-600 text-white'
                  : 'border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>ดึงข้อมูล</span>
              {ingestStatus?.connected && (
                <span className="text-[10px] font-mono-tabular px-1 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                  {ingestStatus.totalTables}
                </span>
              )}
            </button>


            <button
              type="button"
              onClick={handleManualFetch}
              disabled={isFetching}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              อัปเดต
            </button>
          </div>
        </div>

        {/* Pinned Polling & Filter Bar */}
        <div className="border-t border-slate-800/70 bg-[#0F172A]/90">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setAutoPolling((prev) => !prev);
                  setCountdownSec(intervalSec);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border whitespace-nowrap font-medium font-mono-tabular transition-colors ${
                  autoPolling
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300'
                }`}
              >
                {autoPolling ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {autoPolling ? `${countdownSec}s` : 'หยุด'}
              </button>

              <div className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5">
                {INTERVAL_OPTIONS.map((opt) => (
                  <button
                    key={opt.sec}
                    type="button"
                    onClick={() => {
                      setIntervalSec(opt.sec);
                      setCountdownSec(opt.sec);
                    }}
                    className={`px-2.5 py-1 rounded-xs whitespace-nowrap transition-colors font-mono-tabular ${
                      intervalSec === opt.sec
                        ? 'bg-slate-700 text-slate-100 font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {formulaEnabled && (
                <div className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5">
                  {FORMULA_IDS.map((f) => {
                    const meta = FORMULA_METADATA[f];
                    return (
                      <button
                        key={f}
                        type="button"
                        title={`${meta.name} (${meta.tagline}) — ${meta.description}`}
                        onClick={() => handleSelectFormula(f)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xs whitespace-nowrap transition-colors font-mono-tabular ${
                          formula === f
                            ? 'bg-sky-600/90 text-white font-medium'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {formulaLoading && formula === f && (
                          <Loader2 className="w-3 h-3 animate-spin text-sky-200 shrink-0" />
                        )}
                        <span>สูตร {f}</span>
                        <span className="hidden sm:inline text-[10px] opacity-80">
                          ({meta.shortName})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {formulaEnabled && activeTab === 'overview' && (
                <div className="inline-flex items-center rounded border border-slate-700/80 bg-slate-900/70 p-0.5">
                  {STREAK_FILTER_OPTIONS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => handleSelectMinStreak(n)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-xs whitespace-nowrap transition-colors font-mono-tabular ${
                        minStreakFilter === n
                          ? 'bg-slate-700 text-slate-100 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {streakFilterLoading && minStreakFilter === n && (
                        <Loader2 className="w-3 h-3 animate-spin text-sky-400 shrink-0" />
                      )}
                      {n} ตา
                    </button>
                  ))}
                </div>
              )}

              {!formulaEnabled && (
                <span className="px-2.5 py-1 rounded border border-slate-800 bg-slate-900/80 text-[11px] text-slate-400">
                  Phase 1: ดึงผลจริง · เวลา · สถานะ (สูตรรอ Phase 2)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {activeTab === 'overview' ? (
                <div
                  className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5"
                  title="ปรับขนาดช่องกราฟรวม"
                >
                  {(
                    [
                      { id: 'sm', label: 'เล็ก' },
                      { id: 'md', label: 'กลาง' },
                      { id: 'lg', label: 'ใหญ่' },
                    ] as const
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => setGraphSize(sz.id)}
                      className={`px-2.5 py-1 rounded-xs whitespace-nowrap transition-colors ${
                        graphSize === sz.id
                          ? 'bg-slate-700 text-slate-100 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleExport('csv')}
                    disabled={items.length === 0}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700/80 bg-slate-900 hover:bg-slate-800 text-slate-300 whitespace-nowrap disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('json')}
                    disabled={items.length === 0}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700/80 bg-slate-900 hover:bg-slate-800 text-slate-300 whitespace-nowrap disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    JSON
                  </button>

                  <span className="text-slate-400 font-mono-tabular whitespace-nowrap pl-1">
                    อัปเดต {lastUpdateStr}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4 space-y-5">
        <div className={isIframeSplit ? 'grid grid-cols-1 xl:grid-cols-12 gap-4 items-start' : ''}>
          <div className={isIframeSplit ? 'xl:col-span-8 space-y-4 min-w-0' : 'space-y-4'}>
            {activeTab === 'overview' && (
              <OverviewView
                items={items}
                loading={loading}
                error={error}
                graphSize={graphSize}
                formula={formula}
                minStreak={minStreakFilter}
                formulaEnabled={formulaEnabled}
                ingestStatus={ingestStatus}
                onRetryRoom={handleRetrySingleRoom}
                onSelectRoom={(item) => setInspectedRoom(item)}
                onOpenConnector={() => {
                  setIframeMounted(true);
                  setShowSplitLobby(true);
                }}
              />
            )}

            {activeTab === 'streaks' && (
              <StreakAnalysisView
                items={items}
                formula={formula}
                formulaEnabled={formulaEnabled}
                onSelectRoom={(item) => setInspectedRoom(item)}
              />
            )}
          </div>

          {/* Persistent Embedded SA Browser Iframe (stays alive across tabs) */}
          {iframeMounted && (
            <div
              className={
                isIframeSplit
                  ? 'xl:col-span-4 sticky top-28 rounded-lg border border-cyan-500/40 bg-[#0F172A] overflow-hidden shadow-xl'
                  : 'fixed -left-[9999px] top-0 w-[1280px] h-[800px] opacity-0 pointer-events-none'
              }
            >
              {isIframeSplit && (
                <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/95 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-cyan-300 truncate">
                    {iframeStage === 'lobby'
                      ? 'SA Gaming Live Lobby (ws2.labglobalplus.com/rm/lobby)'
                      : iframeStage === 'game'
                      ? 'SA Gaming Game Room (/rm/game/901)'
                      : iframeStage === 'hop'
                      ? 'กำลังเปลี่ยนเส้นทางเข้าสู่ SA Gaming...'
                      : 'SA Gaming Trial (sagaming.com/trial?game=baccarat)'}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {(iframeStage === 'game' || (iframeLiveUrl && iframeLiveUrl.includes('/rm/game'))) && (
                      <button
                        type="button"
                        onClick={handleForceGoToLobby}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-[11px] font-bold text-slate-950"
                      >
                        <ArrowRightCircle className="w-3 h-3" />
                        ไปหน้า Lobby
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleResetToTrialPage}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200"
                      title="กลับไปหน้า sagaming.com/trial?game=baccarat"
                    >
                      <RefreshCw className="w-3 h-3" />
                      หน้าแรก SA
                    </button>
                    <span className="text-[11px] font-mono-tabular text-emerald-300">
                      {ingestStatus?.connected
                        ? `Sync: ${ingestStatus.totalTables} ห้อง`
                        : iframeStage === 'lobby'
                        ? 'กำลังรอโหลดโต๊ะ...'
                        : iframeStage === 'trial'
                        ? 'กรอก Captcha ด้านล่าง'
                        : 'กำลังโหลด...'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSplitLobby(false)}
                      className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
                      title="ซ่อนหน้าจอ SA (ยังดึงข้อมูลเบื้องหลังต่อ)"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
              <iframe
                ref={iframeRef}
                title="SA Gaming Live Browser"
                src={embeddedLobbyUrl}
                className={
                  isIframeSplit
                    ? 'w-full h-[calc(100vh-200px)] bg-white border-0'
                    : 'w-[1280px] h-[800px] border-0'
                }
              />
            </div>
          )}
        </div>
      </main>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full bg-[#0F172A] border-r border-slate-800 flex flex-col p-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800">
              <span className="text-sm font-bold tracking-tight text-slate-100">
                SiriAPI Monitor
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="ปิดเมนู"
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex flex-col gap-1">
              {NAV_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded text-xs font-medium transition-colors ${
                    activeTab === tab.id
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </aside>
        </div>
      )}

      <RoomInspectorDrawer
        room={inspectedRoom}
        formula={formula}
        onClose={() => setInspectedRoom(null)}
      />

      {(formulaLoading || streakFilterLoading) && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px]"
          role="status"
          aria-live="polite"
        >
          <div className="rounded-xl border border-slate-700/80 bg-[#0F172A]/95 px-6 py-5 shadow-2xl flex flex-col items-center gap-3 min-w-[200px]">
            <Loader2 className="w-8 h-8 text-sky-400 animate-spin" />
            <p className="text-sm font-semibold text-slate-100">กำลังโหลด...</p>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
