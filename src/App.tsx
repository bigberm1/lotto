import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, RefreshCw } from 'lucide-react';
import { OverviewView } from './components/OverviewView';
import { RoomInspectorDrawer } from './components/RoomInspectorDrawer';
import { LoadAnalysisView } from './components/LoadAnalysisView';
import { RequestLogsView } from './components/RequestLogsView';
import { StreakAnalysisView } from './components/StreakAnalysisView';
import { TelegramAlertsView } from './components/TelegramAlertsView';
import type { GraphSize } from './components/SixRowGraph';
import type {
  AppTab,
  BatchResponse,
  NormalizedRoomResult,
  ProviderId,
  RoomDetailResponse,
  RoomFilter,
  SortMode,
  TelemetrySnapshot,
} from './types';

const ALL_ROOMS = Array.from({ length: 14 }, (_, i) => i + 1);

const INTERVAL_OPTIONS = [
  { sec: 3, label: '3s (เร็ว)' },
  { sec: 5, label: '5s (แนะนำ)' },
  { sec: 10, label: '10s (ประหยัด)' },
  { sec: 15, label: '15s (เบาที่สุด)' },
] as const;

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [autoPolling, setAutoPolling] = useState(true);
  const [intervalSec, setIntervalSec] = useState(5);
  const [countdownSec, setCountdownSec] = useState(5);

  const [providerMode, setProviderMode] = useState<'both' | ProviderId>('both');
  const [roomPreset, setRoomPreset] = useState<'1-14' | '1-8' | '9-14'>('1-14');
  const [formula, setFormula] = useState(1);
  const [filter, setFilter] = useState<RoomFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('room');
  const [graphSize, setGraphSize] = useState<GraphSize>('sm');

  const [items, setItems] = useState<NormalizedRoomResult[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const [inspectedRoom, setInspectedRoom] = useState<NormalizedRoomResult | null>(null);

  const selectedProviders = useMemo<ProviderId[]>(
    () => (providerMode === 'both' ? ['sexy', 'sa'] : [providerMode]),
    [providerMode]
  );

  const selectedRooms = useMemo<number[]>(() => {
    if (roomPreset === '1-8') return ALL_ROOMS.slice(0, 8);
    if (roomPreset === '9-14') return ALL_ROOMS.slice(8, 14);
    return ALL_ROOMS;
  }, [roomPreset]);

  const inFlightRef = useRef(false);

  const fetchBatch = useCallback(
    async (force = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setIsFetching(true);

      try {
        const params = new URLSearchParams({
          providers: selectedProviders.join(','),
          rooms: selectedRooms.join(','),
          formula: String(formula),
          ttl: String(Math.max(3000, intervalSec * 1000)),
          force: force ? '1' : '0',
        });

        const res = await fetch(`/api/batch?${params.toString()}`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as BatchResponse;
        setItems(data.items);
        setTelemetry(data.telemetry);
        setLastFetchedAt(data.fetchedAt);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลได้');
      } finally {
        setLoading(false);
        setIsFetching(false);
        inFlightRef.current = false;
      }
    },
    [selectedProviders, selectedRooms, formula, intervalSec]
  );

  // Initial fetch and immediate re-fetch when core query settings change
  useEffect(() => {
    setCountdownSec(intervalSec);
    void fetchBatch(false);
  }, [fetchBatch, intervalSec]);

  // Countdown + auto-polling scheduler
  useEffect(() => {
    if (!autoPolling) return;

    const timer = window.setInterval(() => {
      setCountdownSec((prev) => {
        if (prev <= 1) {
          void fetchBatch(false);
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [autoPolling, intervalSec, fetchBatch]);

  const handleManualFetch = () => {
    setCountdownSec(intervalSec);
    void fetchBatch(true);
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
      setTelemetry(data.telemetry);
    } catch {
      // Handled silently; next batch poll will sync state
    }
  };

  const handleResetCache = async () => {
    setResetting(true);
    try {
      await fetch('/api/cache/clear', { method: 'POST' });
      await fetchBatch(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถล้างแคชได้');
    } finally {
      setResetting(false);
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
          formula,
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
        'room',
        'tableLabel',
        'statusRoom',
        'nextStepLabel',
        'percenWin',
        'tobCurrent',
        'isHotRoom',
        'httpStatus',
        'latencyMs',
        'cacheHit',
        'fetchedAt',
        'error',
      ];
      const lines = items.map((r) =>
        [
          r.provider,
          r.room,
          `"${r.tableLabel.replace(/"/g, '""')}"`,
          r.statusRoom,
          r.nextStepLabel,
          r.percenWin ?? '',
          r.tobCurrent ?? '',
          r.isHotRoom,
          r.httpStatus,
          r.latencyMs,
          r.cacheHit,
          r.fetchedAt,
          `"${(r.error ?? '').replace(/"/g, '""')}"`,
        ].join(',')
      );
      content = [header.join(','), ...lines].join('\n');
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `siriapi-rooms-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const lastUpdateStr = lastFetchedAt
    ? new Date(lastFetchedAt).toLocaleTimeString('th-TH', { hour12: false })
    : '—';

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      {/* 3-Zone Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0B1120]/95 backdrop-blur-sm">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 min-w-0">
            <span className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
              SiriAPI Monitor
            </span>

            <nav className="flex items-center gap-1 overflow-x-auto">
              {(
                [
                  { id: 'overview', label: 'ภาพรวมทั้ง 2 หน้า' },
                  { id: 'streaks', label: 'สถิติ Win/Loss ย้อนหลัง' },
                  { id: 'alerts', label: 'แจ้งเตือน Telegram' },
                  { id: 'analysis', label: 'วิเคราะห์ Limit & โหลด' },
                  { id: 'logs', label: 'บันทึก Request' },
                ] as const
              ).map((tab) => (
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

          <button
            type="button"
            onClick={handleManualFetch}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            ดึงข้อมูลทันที
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Polling & Filter Bar */}
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => {
                setAutoPolling((prev) => !prev);
                setCountdownSec(intervalSec);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border whitespace-nowrap font-medium transition-colors ${
                autoPolling
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-700 bg-slate-800/60 text-slate-300'
              }`}
            >
              {autoPolling ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {autoPolling ? `ดึงอัตโนมัติ (${countdownSec}s)` : 'หยุดชั่วคราว'}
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
                  className={`px-2 py-1 rounded-xs whitespace-nowrap transition-colors font-mono-tabular ${
                    intervalSec === opt.sec
                      ? 'bg-slate-700 text-slate-100 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label="เลือกค่าย"
              value={providerMode}
              onChange={(e) => setProviderMode(e.target.value as 'both' | ProviderId)}
              className="rounded border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-slate-200 text-xs"
            >
              <option value="both">ทั้ง 2 หน้า (Sexy + SA)</option>
              <option value="sexy">เฉพาะ Sexy Baccarat</option>
              <option value="sa">เฉพาะ SA Gaming</option>
            </select>

            <select
              aria-label="ช่วงห้อง"
              value={roomPreset}
              onChange={(e) => setRoomPreset(e.target.value as '1-14' | '1-8' | '9-14')}
              className="rounded border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-slate-200 text-xs font-mono-tabular"
            >
              <option value="1-14">ห้อง 1–14 (ทั้งหมด)</option>
              <option value="1-8">ห้อง 1–8</option>
              <option value="9-14">ห้อง 9–14</option>
            </select>

            <select
              aria-label="เลือกสูตร"
              value={formula}
              onChange={(e) => setFormula(Number(e.target.value))}
              className="rounded border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-slate-200 text-xs font-mono-tabular"
            >
              {[1, 2, 3, 4, 5].map((f) => (
                <option key={f} value={f}>
                  สูตร {f}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {activeTab === 'overview' && (
              <>
                <select
                  aria-label="กรองห้อง"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as RoomFilter)}
                  className="rounded border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-slate-200 text-xs"
                >
                  <option value="all">แสดงทุกห้อง</option>
                  <option value="active">เฉพาะห้องที่เปิด</option>
                  <option value="signal">มีสัญญาณ P / B</option>
                  <option value="hot">ห้องน่าเล่น (4 Wins ติด)</option>
                  <option value="issue">เฉพาะห้องที่มีปัญหา / สับไพ่</option>
                </select>

                <select
                  aria-label="เรียงลำดับ"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="rounded border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-slate-200 text-xs"
                >
                  <option value="room">เรียงตามเลขห้อง</option>
                  <option value="winrate">Winrate สูงสุด</option>
                  <option value="tob">ทบไม้มากสุด</option>
                </select>

                <div
                  className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5"
                  title="ปรับขนาดช่องกราฟรวม"
                >
                  {(
                    [
                      { id: 'sm', label: 'กราฟเล็ก' },
                      { id: 'md', label: 'กราฟกลาง' },
                      { id: 'lg', label: 'กราฟใหญ่' },
                    ] as const
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => setGraphSize(sz.id)}
                      className={`px-2 py-1 rounded-xs whitespace-nowrap transition-colors ${
                        graphSize === sz.id
                          ? 'bg-slate-700 text-slate-100 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </>
            )}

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
          </div>
        </section>

        {activeTab === 'overview' && (
          <OverviewView
            items={items}
            telemetry={telemetry}
            loading={loading}
            error={error}
            selectedProviders={selectedProviders}
            filter={filter}
            sortMode={sortMode}
            graphSize={graphSize}
            onSelectRoom={(item) => setInspectedRoom(item)}
            onRetryRoom={handleRetrySingleRoom}
          />
        )}

        {activeTab === 'streaks' && (
          <StreakAnalysisView
            items={items}
            formula={formula}
            selectedProviders={selectedProviders}
            onSelectRoom={(item) => setInspectedRoom(item)}
          />
        )}

        {activeTab === 'alerts' && <TelegramAlertsView />}

        {activeTab === 'analysis' && (
          <LoadAnalysisView
            telemetry={telemetry}
            onResetCache={handleResetCache}
            resetting={resetting}
          />
        )}

        {activeTab === 'logs' && <RequestLogsView logs={telemetry?.recentLogs ?? []} />}
      </main>

      <RoomInspectorDrawer
        room={inspectedRoom}
        formula={formula}
        onClose={() => setInspectedRoom(null)}
      />
    </div>
  );
}
