import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Clock,
  Info,
  Layers,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { CumulativeStreakReport, NormalizedRoomResult } from '../types';
import { FORMULA_METADATA, type FormulaId } from '../formulaEngine';
import { computeAggregateStreaks } from '../utils/streakStats';

interface StreakAnalysisViewProps {
  items: NormalizedRoomResult[];
  formula: number;
  formulaEnabled?: boolean;
  onSelectRoom: (item: NormalizedRoomResult) => void;
}

interface Phase1RoomStatRow {
  key: string;
  room: number;
  tableCode?: string;
  tableLabel: string;
  shoeCount: number;
  currentShoeHands: number;
  minHands: number;
  maxHands: number;
  avgHands: number;
  completedShoes: number;
  totalHands: number;
  totalB?: number;
  totalP?: number;
  totalT?: number;
}

function formatThaiDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

interface StreakBucket {
  streakLen: number;
  count: number;
}

interface StreakDistributionChartProps {
  title: string;
  subtitle: string;
  buckets: StreakBucket[];
  minStepLen: number;
  maxStreak: number;
  avgStreak: number;
  tone: 'emerald' | 'rose' | 'violet';
}

const TONE_STYLES: Record<
  StreakDistributionChartProps['tone'],
  {
    border: string;
    title: string;
    bar: string;
    barHover: string;
    pill: string;
    accentText: string;
  }
> = {
  emerald: {
    border: 'border-emerald-500/30',
    title: 'text-emerald-300',
    bar: 'bg-emerald-500/80 border-emerald-400/70',
    barHover: 'group-hover:bg-emerald-400',
    pill: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    accentText: 'text-emerald-400',
  },
  rose: {
    border: 'border-rose-500/30',
    title: 'text-rose-300',
    bar: 'bg-rose-500/80 border-rose-400/70',
    barHover: 'group-hover:bg-rose-400',
    pill: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    accentText: 'text-rose-400',
  },
  violet: {
    border: 'border-violet-500/30',
    title: 'text-violet-300',
    bar: 'bg-violet-500/80 border-violet-400/70',
    barHover: 'group-hover:bg-violet-400',
    pill: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
    accentText: 'text-violet-300',
  },
};

const StreakDistributionChart: React.FC<StreakDistributionChartProps> = ({
  title,
  subtitle,
  buckets,
  minStepLen,
  maxStreak,
  avgStreak,
  tone,
}) => {
  const styles = TONE_STYLES[tone];

  const normalizedBuckets = useMemo(() => {
    if (!buckets || buckets.length === 0) return [];
    const countMap = new Map<number, number>();
    let highestLen = minStepLen;
    for (const b of buckets) {
      if (b.streakLen < minStepLen || b.count <= 0) continue;
      countMap.set(b.streakLen, (countMap.get(b.streakLen) ?? 0) + b.count);
      if (b.streakLen > highestLen) highestLen = b.streakLen;
    }
    if (countMap.size === 0) return [];

    // Fill consecutive lengths so gaps with 0 occurrences are clearly visible on the X-axis
    if (highestLen - minStepLen <= 24) {
      const filled: StreakBucket[] = [];
      for (let len = minStepLen; len <= highestLen; len++) {
        filled.push({ streakLen: len, count: countMap.get(len) ?? 0 });
      }
      return filled;
    }

    return Array.from(countMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([streakLen, count]) => ({ streakLen, count }));
  }, [buckets, minStepLen]);

  const totalOccurrences = normalizedBuckets.reduce((sum, b) => sum + b.count, 0);
  const maxCount = normalizedBuckets.reduce((m, b) => Math.max(m, b.count), 0);

  return (
    <div className={`rounded-lg border ${styles.border} bg-slate-950/70 p-3.5 flex flex-col gap-3`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className={`text-xs font-bold ${styles.title}`}>{title}</h4>
          <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0 font-mono-tabular">
          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${styles.pill}`}>
            สูงสุด {maxStreak} ตา
          </span>
          <span className="text-[10px] text-slate-400">
            เฉลี่ย {avgStreak} ตา · {totalOccurrences.toLocaleString('en-US')} ชุด
          </span>
        </div>
      </div>

      {normalizedBuckets.length === 0 ? (
        <div className="h-40 flex items-center justify-center rounded border border-dashed border-slate-800 text-xs text-slate-500">
          ยังไม่มีข้อมูลเพียงพอสำหรับสร้างกราฟ
        </div>
      ) : (
        <div className="overflow-x-auto pt-2">
          <div className="min-w-full inline-flex items-end gap-1.5 h-44 px-1 pb-1 border-b border-slate-800/90 relative">
            {normalizedBuckets.map((b) => {
              const pctHeight = maxCount > 0 ? Math.round((b.count / maxCount) * 100) : 0;
              const barHeightPx = b.count > 0 ? Math.max(10, Math.round((pctHeight / 100) * 118)) : 2;
              const sharePct =
                totalOccurrences > 0 ? ((b.count / totalOccurrences) * 100).toFixed(1) : '0.0';

              return (
                <div
                  key={b.streakLen}
                  title={`ติด ${b.streakLen} ตา: เกิด ${b.count} ครั้ง (${sharePct}%)`}
                  className="group flex-1 min-w-[26px] flex flex-col items-center justify-end h-full select-none"
                >
                  <span
                    className={`text-[10px] font-mono-tabular mb-1 leading-none ${
                      b.count > 0 ? styles.accentText + ' font-semibold' : 'text-slate-600'
                    }`}
                  >
                    {b.count}
                  </span>
                  <div
                    style={{ height: `${barHeightPx}px` }}
                    className={`w-full max-w-[30px] rounded-t border transition-all ${
                      b.count > 0
                        ? `${styles.bar} ${styles.barHover}`
                        : 'bg-slate-800/40 border-slate-800'
                    }`}
                  />
                  <span className="mt-1.5 text-[10px] font-mono-tabular text-slate-300 leading-none">
                    {b.streakLen}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500 font-mono-tabular">
            <span>แกน X: จำนวนตาที่ติดกัน (ตา)</span>
            <span>แกน Y: จำนวนครั้งที่เกิด</span>
          </div>
        </div>
      )}
    </div>
  );
};

export const StreakAnalysisView: React.FC<StreakAnalysisViewProps> = ({
  items,
  formula,
  formulaEnabled = false,
  onSelectRoom,
}) => {
  const [report, setReport] = useState<(CumulativeStreakReport & {
    totalB?: number;
    totalP?: number;
    totalT?: number;
    rows: Array<CumulativeStreakReport['rows'][number] & Partial<Phase1RoomStatRow>>;
  }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const fetchReport = useCallback(async () => {
    try {
      const res = await fetch(`/api/streaks/history?formula=${formula}&providers=sa`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setReport(json);
      setError(null);
    } catch {
      setError('ไม่สามารถโหลดข้อมูลสถิติได้ในขณะนี้');
    } finally {
      setLoading(false);
    }
  }, [formula]);

  useEffect(() => {
    void fetchReport();
  }, [fetchReport, items]);

  const handleReset = async () => {
    setResetting(true);
    try {
      const res = await fetch('/api/streaks/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formula }),
      });
      if (res.ok) {
        setConfirmReset(false);
        await fetchReport();
      }
    } catch {
      setError('ไม่สามารถรีเซ็ตสถิติได้ในขณะนี้');
    } finally {
      setResetting(false);
    }
  };

  const itemByKey = useMemo(() => {
    const map = new Map<string, NormalizedRoomResult>();
    for (const it of items) {
      map.set(it.tableCode || `R${it.room}`, it);
    }
    return map;
  }, [items]);

  const rows = report?.rows ?? [];
  const totalB = report?.totalB ?? 0;
  const totalP = report?.totalP ?? 0;
  const totalT = report?.totalT ?? 0;
  const totalHands = report?.totalHands ?? 0;
  const formulaId: FormulaId = formula === 2 || formula === 3 ? formula : 1;
  const formulaMeta = FORMULA_METADATA[formulaId];

  const liveAggregate = useMemo(() => {
    const projectedItems = items.map((it) => {
      const snap = it.formulaSignals?.find((s) => s.formula === formulaId);
      return snap ? { ...it, historyGraph: snap.historyGraph } : it;
    });
    return computeAggregateStreaks(projectedItems);
  }, [items, formulaId]);

  const winDist =
    report && report.winDistribution.length > 0
      ? report.winDistribution
      : liveAggregate.winDistribution;
  const lossDist =
    report && report.lossDistribution.length > 0
      ? report.lossDistribution
      : liveAggregate.lossDistribution;
  const altDist =
    report && report.altDistribution.length > 0
      ? report.altDistribution
      : liveAggregate.altDistribution;

  const displayMaxWin =
    report && report.winDistribution.length > 0 ? report.maxWinStreak : liveAggregate.maxGraphWin;
  const displayAvgWin =
    report && report.winDistribution.length > 0 ? report.avgWinStreak : liveAggregate.avgGraphWin;
  const displayMaxLoss =
    report && report.lossDistribution.length > 0 ? report.maxLossStreak : liveAggregate.maxGraphLoss;
  const displayAvgLoss =
    report && report.lossDistribution.length > 0 ? report.avgLossStreak : liveAggregate.avgGraphLoss;
  const displayMaxAlt =
    report && report.altDistribution.length > 0 ? report.maxAltStreak : liveAggregate.maxGraphAlt;
  const displayAvgAlt =
    report && report.altDistribution.length > 0 ? report.avgAltStreak : liveAggregate.avgGraphAlt;

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-sky-400" />
              สถิติผลไพ่จริง &amp; จำนวนตาต่อขอน (SA Live Lobby)
            </h2>
            <p className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-slate-400" />
                เริ่มเก็บ{' '}
                <strong className="font-mono-tabular text-slate-200">
                  {formatThaiDateTime(report?.trackingStartedAt ?? null)}
                </strong>
              </span>
              <span>·</span>
              <span>
                <strong className="font-mono-tabular text-slate-200">
                  {report?.totalShoes ?? 0}
                </strong>{' '}
                ขอน ({totalHands} ตา)
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => void fetchReport()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-200"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              อัปเดต
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700/80 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-rose-300"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                รีเซ็ต
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-950/30 px-2 py-1">
                <span className="text-rose-200">ล้างสถิติทั้งหมด?</span>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleReset()}
                  className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
                >
                  {resetting ? 'กำลังล้าง...' : 'ยืนยัน'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                >
                  ยกเลิก
                </button>
              </div>
            )}
          </div>
        </div>

        {!formulaEnabled ? (
          <div className="rounded border border-sky-500/35 bg-sky-950/20 px-3 py-2 flex items-start gap-2 text-xs text-sky-200">
            <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              <strong>หมายเหตุ Phase 1:</strong> ระบบยังไม่มีสูตรคำนวณ จึงยังไม่สามารถแสดงสถิติ{' '}
              <strong>Win / Loss / สลับ (W↔L)</strong> เพื่อเปรียบเทียบได้ในขั้นตอนนี้
              — ด้านล่างแสดงสถิติผลไพ่จริง (B / P / T) และจำนวนตาต่อขอนที่ดึงเข้ามาได้จริง
            </span>
          </div>
        ) : (
          <div className="rounded border border-sky-500/35 bg-sky-950/25 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-100">
            <span>
              <strong className="text-sky-300">{formulaMeta.name}</strong> ({formulaMeta.tagline}) —{' '}
              <span className="text-slate-300">{formulaMeta.description}</span>
            </span>
            <span className="font-mono-tabular text-[11px] text-emerald-300">
              Win {report?.totalWins ?? 0} · Loss {report?.totalLosses ?? 0}
            </span>
          </div>
        )}

        {error && (
          <div className="rounded border border-amber-500/40 bg-amber-950/25 px-3 py-1.5 text-xs text-amber-200">
            {error}
          </div>
        )}

        {/* Overall B/P/T Totals */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded border border-slate-800 bg-slate-950/60 p-3">
            <span className="text-slate-400 block">จำนวนตาทั้งหมด</span>
            <strong className="text-base font-mono-tabular text-slate-100 mt-0.5 block">
              {totalHands.toLocaleString('en-US')} ตา
            </strong>
          </div>
          <div className="rounded border border-red-500/30 bg-red-950/20 p-3">
            <span className="text-red-300 block">Banker (B)</span>
            <strong className="text-base font-mono-tabular text-red-400 mt-0.5 block">
              {totalB.toLocaleString('en-US')}{' '}
              <span className="text-xs font-normal text-slate-400">
                ({totalHands > 0 ? ((totalB / totalHands) * 100).toFixed(1) : '0.0'}%)
              </span>
            </strong>
          </div>
          <div className="rounded border border-blue-500/30 bg-blue-950/20 p-3">
            <span className="text-blue-300 block">Player (P)</span>
            <strong className="text-base font-mono-tabular text-blue-400 mt-0.5 block">
              {totalP.toLocaleString('en-US')}{' '}
              <span className="text-xs font-normal text-slate-400">
                ({totalHands > 0 ? ((totalP / totalHands) * 100).toFixed(1) : '0.0'}%)
              </span>
            </strong>
          </div>
          <div className="rounded border border-emerald-500/30 bg-emerald-950/20 p-3">
            <span className="text-emerald-300 block">Tie (T)</span>
            <strong className="text-base font-mono-tabular text-emerald-400 mt-0.5 block">
              {totalT.toLocaleString('en-US')}{' '}
              <span className="text-xs font-normal text-slate-400">
                ({totalHands > 0 ? ((totalT / totalHands) * 100).toFixed(1) : '0.0'}%)
              </span>
            </strong>
          </div>
        </div>

        {formulaEnabled && report && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs pt-1">
            <div className="rounded border border-emerald-500/25 bg-slate-950/60 p-3">
              <span className="text-slate-400 block">สูตรชนะติดสูงสุด (Max Win)</span>
              <strong className="text-base font-mono-tabular text-emerald-400 mt-0.5 block">
                {report.maxWinStreak} ตา{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  (เฉลี่ย {report.avgWinStreak})
                </span>
              </strong>
            </div>
            <div className="rounded border border-rose-500/25 bg-slate-950/60 p-3">
              <span className="text-slate-400 block">สูตรแพ้ติดสูงสุด (Max Loss)</span>
              <strong className="text-base font-mono-tabular text-rose-400 mt-0.5 block">
                {report.maxLossStreak} ตา{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  (เฉลี่ย {report.avgLossStreak})
                </span>
              </strong>
            </div>
            <div className="rounded border border-violet-500/25 bg-slate-950/60 p-3">
              <span className="text-slate-400 block">สลับ W↔L สูงสุด (Max Alt)</span>
              <strong className="text-base font-mono-tabular text-violet-300 mt-0.5 block">
                {report.maxAltStreak} ตา{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  (เฉลี่ย {report.avgAltStreak})
                </span>
              </strong>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/60 p-3">
              <span className="text-slate-400 block">อัตราชนะรวมสูตร {formulaId}</span>
              <strong className="text-base font-mono-tabular text-sky-300 mt-0.5 block">
                {report.totalWins + report.totalLosses > 0
                  ? `${Math.round((report.totalWins / (report.totalWins + report.totalLosses)) * 100)}%`
                  : '—'}{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  ({report.totalWins}W / {report.totalLosses}L)
                </span>
              </strong>
            </div>
          </div>
        )}
      </section>

      {/* 3 Streak Distribution Charts (Win / Loss / Alternating W↔L, excluding Ties) */}
      {formulaEnabled && (
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-cyan-400" />
                กราฟสถิติความยาวช่วงติด (สูตร {formulaId} · ไม่นับ เสมอ)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                แสดงจำนวนครั้งที่เกิดช่วง Win ติดกัน, Loss ติดกัน และ Win สลับ Loss ติดกัน โดยตัดตาเสมอ (T) ออกจากการนับช่วง
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <StreakDistributionChart
              title="1. Win ติดต่อกัน (ไม่นับเสมอ)"
              subtitle="จำนวนครั้งที่ชนะต่อเนื่อง N ตา"
              buckets={winDist}
              minStepLen={1}
              maxStreak={displayMaxWin}
              avgStreak={displayAvgWin}
              tone="emerald"
            />
            <StreakDistributionChart
              title="2. Loss ติดต่อกัน (ไม่นับเสมอ)"
              subtitle="จำนวนครั้งที่แพ้ต่อเนื่อง N ตา"
              buckets={lossDist}
              minStepLen={1}
              maxStreak={displayMaxLoss}
              avgStreak={displayAvgLoss}
              tone="rose"
            />
            <StreakDistributionChart
              title="3. Win สลับ Loss ติดต่อกัน (ไม่นับเสมอ)"
              subtitle="จำนวนครั้งที่สลับ W↔L ต่อเนื่อง N ตา (ตั้งแต่ 2 ตาขึ้นไป)"
              buckets={altDist}
              minStepLen={2}
              maxStreak={displayMaxAlt}
              avgStreak={displayAvgAlt}
              tone="violet"
            />
          </div>
        </section>
      )}

      {/* Per-Room Shoe & Outcome Table */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-slate-900/40">
          <div>
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400" />
              สถิติรายห้อง &amp; จำนวนตาต่อขอน
            </h3>
          </div>
        </div>

        {loading && rows.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">กำลังโหลดข้อมูล...</div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">
            ยังไม่มีข้อมูลสถิติรายห้อง (รอรับข้อมูลจาก SA Lobby)
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] text-slate-400 bg-slate-900/30">
                  <th className="py-2 pl-4 pr-3 font-medium whitespace-nowrap">ห้อง</th>
                  <th className="py-2 px-3 font-medium text-right whitespace-nowrap">ขอนที่เก็บ</th>
                  <th className="py-2 px-3 font-medium text-right whitespace-nowrap">ขอนปัจจุบัน</th>
                  <th className="py-2 px-3 font-medium text-right whitespace-nowrap">ต่ำสุด / สูงสุด</th>
                  <th className="py-2 px-3 font-medium text-right whitespace-nowrap">Banker (B)</th>
                  <th className="py-2 px-3 font-medium text-right whitespace-nowrap">Player (P)</th>
                  <th className="py-2 px-3 font-medium text-right whitespace-nowrap">Tie (T)</th>
                  {formulaEnabled && (
                    <>
                      <th className="py-2 px-3 font-medium text-right whitespace-nowrap">
                        W / L สูตร {formulaId}
                      </th>
                      <th className="py-2 px-3 font-medium text-right whitespace-nowrap">
                        Max W / L / สลับ
                      </th>
                      <th className="py-2 pl-3 pr-4 font-medium whitespace-nowrap">
                        ลำดับล่าสุด
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {rows.map((r) => {
                  const liveItem = itemByKey.get(r.tableCode || `R${r.room}`);
                  return (
                    <tr
                      key={r.key}
                      onClick={() => {
                        if (liveItem) onSelectRoom(liveItem);
                      }}
                      className={`hover:bg-slate-800/35 transition-colors ${
                        liveItem ? 'cursor-pointer group' : ''
                      }`}
                    >
                      <td className="py-2 pl-4 pr-3 whitespace-nowrap">
                        <span className="font-mono-tabular font-bold text-cyan-400">
                          {r.tableCode ?? `#${String(r.room).padStart(2, '0')}`}
                        </span>
                        <span className="ml-2 text-slate-200 font-medium">{r.tableLabel}</span>
                        {liveItem && (
                          <ArrowUpRight className="inline-block w-3 h-3 ml-1.5 text-slate-500 group-hover:text-sky-400" />
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-tabular text-slate-300">
                        {r.shoeCount} ขอน
                      </td>
                      <td className="py-2 px-3 text-right font-mono-tabular text-sky-300 font-medium">
                        {r.currentShoeHands ?? 0} ตา
                      </td>
                      <td className="py-2 px-3 text-right font-mono-tabular text-slate-300">
                        <span className="text-amber-300">{r.minHands ?? 0}</span> /{' '}
                        <span className="text-emerald-400">{r.maxHands ?? 0}</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono-tabular text-red-400">
                        {r.totalB ?? 0}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-tabular text-blue-400">
                        {r.totalP ?? 0}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-tabular text-emerald-400">
                        {r.totalT ?? 0}
                      </td>
                      {formulaEnabled && (
                        <>
                          <td className="py-2 px-3 text-right font-mono-tabular whitespace-nowrap">
                            <span className="text-emerald-400">{r.totalWins}</span>
                            <span className="text-slate-600"> / </span>
                            <span className="text-rose-400">{r.totalLosses}</span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono-tabular whitespace-nowrap">
                            <span className="text-emerald-300">{r.maxWinStreak}</span>
                            <span className="text-slate-600"> / </span>
                            <span className="text-rose-300">{r.maxLossStreak}</span>
                            <span className="text-slate-600"> / </span>
                            <span className="text-violet-300">{r.maxAltStreak}</span>
                          </td>
                          <td className="py-2 pl-3 pr-4 whitespace-nowrap">
                            <div className="flex items-center gap-0.5 font-mono-tabular">
                              {(r.recentSteps ?? []).slice(-12).map((st, idx) => (
                                <span
                                  key={idx}
                                  className={`w-4 h-4 rounded-[2px] text-[9px] font-bold inline-flex items-center justify-center ${
                                    st === 'W'
                                      ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40'
                                      : st === 'L'
                                      ? 'bg-rose-500/25 text-rose-300 border border-rose-500/40'
                                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                                  }`}
                                >
                                  {st}
                                </span>
                              ))}
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
