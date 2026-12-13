import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Clock,
  Database,
  Flame,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  CumulativeStreakReport,
  NormalizedRoomResult,
  ProviderId,
} from '../types';
import { computeAggregateStreaks } from '../utils/streakStats';

interface StreakAnalysisViewProps {
  items: NormalizedRoomResult[];
  formula: number;
  selectedProviders: ProviderId[];
  onSelectRoom: (item: NormalizedRoomResult) => void;
}

type StreakScopeMode = 'cumulative' | 'current';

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

export const StreakAnalysisView: React.FC<StreakAnalysisViewProps> = ({
  items,
  formula,
  selectedProviders,
  onSelectRoom,
}) => {
  const [scope, setScope] = useState<StreakScopeMode>('cumulative');
  const [cumulative, setCumulative] = useState<CumulativeStreakReport | null>(null);
  const [loadingCum, setLoadingCum] = useState(true);
  const [cumError, setCumError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const providersParam = selectedProviders.join(',');

  const fetchCumulative = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        formula: String(formula),
        providers: providersParam,
      });
      const res = await fetch(`/api/streaks/history?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as CumulativeStreakReport;
      setCumulative(data);
      setCumError(null);
    } catch {
      setCumError('ไม่สามารถโหลดข้อมูลสถิติสะสมชั่วคราว (กำลังลองใหม่ในรอบถัดไป)');
    } finally {
      setLoadingCum(false);
    }
  }, [formula, providersParam]);

  useEffect(() => {
    void fetchCumulative();
  }, [fetchCumulative, items]);

  const handleResetCumulative = async () => {
    setResetting(true);
    try {
      const res = await fetch('/api/streaks/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formula }),
      });
      if (res.ok) {
        setConfirmReset(false);
        await fetchCumulative();
      }
    } catch {
      setCumError('ไม่สามารถรีเซ็ตสถิติได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setResetting(false);
    }
  };

  const currentReport = useMemo(() => computeAggregateStreaks(items), [items]);
  const itemByKey = useMemo(() => {
    const map = new Map<string, NormalizedRoomResult>();
    for (const it of items) {
      map.set(`${it.provider}:${it.room}`, it);
    }
    return map;
  }, [items]);

  const isCum = scope === 'cumulative';

  const lossBuckets = isCum
    ? cumulative?.lossDistribution ?? []
    : currentReport.lossDistribution;
  const winBuckets = isCum
    ? cumulative?.winDistribution ?? []
    : currentReport.winDistribution;

  const maxLossBucket = Math.max(1, ...lossBuckets.map((d) => d.count));
  const maxWinBucket = Math.max(1, ...winBuckets.map((d) => d.count));

  const cumHeavyLossCount = useMemo(
    () => lossBuckets.filter((b) => b.streakLen >= 6).reduce((s, b) => s + b.count, 0),
    [lossBuckets]
  );
  const cumBustCount = useMemo(
    () => lossBuckets.filter((b) => b.streakLen >= 4).reduce((s, b) => s + b.count, 0),
    [lossBuckets]
  );

  const currentTotalTies = useMemo(
    () => currentReport.rows.reduce((sum, r) => sum + (r.item.outcomeHistory.slice(6).filter((o) => o === 'T').length), 0),
    [currentReport.rows]
  );

  return (
    <div className="space-y-5">
      {/* Header Summary + Mode Switch */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-sky-400" />
              วิเคราะห์สถิติ Win / Loss ติดต่อกันย้อนหลัง (สูตร {formula})
            </h2>
            {isCum ? (
              <p className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
                  <Database className="w-3.5 h-3.5" />
                  โหมดเก็บสะสมต่อเนื่องไม่ตัดรอบ
                </span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-slate-400" />
                  เริ่มเก็บตั้งแต่{' '}
                  <strong className="font-mono-tabular text-slate-200">
                    {formatThaiDateTime(cumulative?.trackingStartedAt ?? null)}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  ผ่านแล้ว{' '}
                  <strong className="font-mono-tabular text-slate-200">
                    {cumulative?.totalShoes ?? 0}
                  </strong>{' '}
                  ขอน ({cumulative?.totalHands ?? 0} ตา)
                </span>
              </p>
            ) : (
              <p className="text-xs text-slate-400 mt-1">
                แสดงเฉพาะขอนไพ่ปัจจุบันของแต่ละห้องใน API ({currentReport.roomsAnalyzed} ห้อง ·{' '}
                <span className="font-mono-tabular text-slate-200">{currentReport.totalHands}</span> ตา)
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5">
              <button
                type="button"
                onClick={() => setScope('cumulative')}
                className={`px-2.5 py-1 rounded-xs whitespace-nowrap transition-colors ${
                  isCum
                    ? 'bg-sky-600 text-white font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                สะสมต่อเนื่อง (ไม่ตัดรอบ)
              </button>
              <button
                type="button"
                onClick={() => setScope('current')}
                className={`px-2.5 py-1 rounded-xs whitespace-nowrap transition-colors ${
                  !isCum
                    ? 'bg-slate-700 text-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                เฉพาะขอนปัจจุบัน
              </button>
            </div>

            {isCum && (
              <>
                <button
                  type="button"
                  onClick={() => void fetchCumulative()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-200 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  อัปเดตสถิติ
                </button>

                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700/80 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-rose-300 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    รีเซ็ตสถิติสะสม
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-950/30 px-2 py-1">
                    <span className="text-rose-200">ล้างสถิติสูตร {formula}?</span>
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => void handleResetCumulative()}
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
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 border-t border-slate-800/80 pt-2.5">
          <span>
            กติกาการนับ: ผล <strong className="text-emerald-400">WIN (W)</strong> นับชนะ · ผล{' '}
            <strong className="text-rose-400">LOSS (L)</strong> และผลเสมอ{' '}
            <strong className="text-rose-300">&quot;-&quot; (T)</strong> นับรวมเป็นแพ้ต่อเนื่องข้ามขอนไพ่โดยไม่รีเซ็ต
          </span>
          {isCum && (
            <span className="font-mono-tabular text-slate-300">
              บันทึกเบื้องหลัง Server:{' '}
              <span className={cumulative?.backgroundRecording ? 'text-emerald-400' : 'text-amber-300'}>
                {cumulative?.backgroundRecording ? 'เปิดทำงานต่อเนื่อง (24 ชม.)' : 'บันทึกขณะเปิดหน้าเว็บ'}
              </span>
            </span>
          )}
        </div>

        {isCum && cumError && (
          <div className="rounded border border-amber-500/40 bg-amber-950/25 px-3 py-1.5 text-xs text-amber-200">
            {cumError}
          </div>
        )}
      </section>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>แพ้ติดกันสูงสุด (รวมเสมอ &quot;-&quot;)</span>
            <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono-tabular text-rose-400">
              {isCum ? cumulative?.maxLossStreak ?? 0 : currentReport.maxGraphLoss} ตา
            </span>
            <span className="text-xs text-slate-400 font-mono-tabular">
              เฉลี่ย {isCum ? cumulative?.avgLossStreak ?? 0 : currentReport.avgGraphLoss} ตา
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>ชนะติดกันสูงสุด</span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono-tabular text-emerald-400">
              {isCum ? cumulative?.maxWinStreak ?? 0 : currentReport.maxGraphWin} ตา
            </span>
            <span className="text-xs text-slate-400 font-mono-tabular">
              เฉลี่ย {isCum ? cumulative?.avgWinStreak ?? 0 : currentReport.avgGraphWin} ตา
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isCum ? 'ยอดสะสม W / L (รวมเสมอ)' : 'รอบทบ LOSS ติดสูงสุด'}</span>
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
          </div>
          {isCum ? (
            <div className="mt-1.5 flex items-baseline gap-2 font-mono-tabular">
              <span className="text-lg font-semibold text-emerald-400">
                {cumulative?.totalWins ?? 0}W
              </span>
              <span className="text-slate-500">/</span>
              <span className="text-lg font-semibold text-rose-400">
                {cumulative?.totalLosses ?? 0}L
              </span>
              <span className="text-xs text-slate-400">
                (เสมอ {cumulative?.totalTies ?? 0})
              </span>
            </div>
          ) : (
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-semibold font-mono-tabular text-amber-300">
                {currentReport.maxStatusLoss} รอบ
              </span>
              <span className="text-xs text-slate-400 font-mono-tabular">
                เสมอ {currentTotalTies} ตา
              </span>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isCum ? 'ครั้งที่แพ้ติด ≥ 6 ตา (≥ 4 ตา)' : 'รอบทบ WIN ติดสูงสุด'}</span>
            <Flame className="w-3.5 h-3.5 text-sky-400" />
          </div>
          {isCum ? (
            <div className="mt-1.5 flex items-baseline gap-2 font-mono-tabular">
              <span className="text-xl font-semibold text-amber-300">
                {cumHeavyLossCount} ครั้ง
              </span>
              <span className="text-xs text-slate-400">
                (≥ 4 ตา: {cumBustCount} ครั้ง)
              </span>
            </div>
          ) : (
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-semibold font-mono-tabular text-sky-400">
                {currentReport.maxStatusWin} รอบ
              </span>
              <span className="text-xs text-slate-400 font-mono-tabular">
                เฉลี่ย {currentReport.avgStatusWin} รอบ
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Distribution Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <h3 className="font-semibold text-slate-200">
              ความถี่การแพ้ติดต่อกัน (นับรวมเสมอ &quot;-&quot;)
            </h3>
            <span className="text-slate-400">ตั้งแต่ 6 ตาติดขึ้นไป = เข้าเกณฑ์แจ้งเตือน</span>
          </div>
          {lossBuckets.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {lossBuckets.map((b) => {
                const pct = Math.round((b.count / maxLossBucket) * 100);
                const isAlert = b.streakLen >= 6;
                const isBust = b.streakLen >= 4;
                return (
                  <div key={b.streakLen} className="flex items-center gap-3">
                    <span
                      className={`w-16 font-mono-tabular shrink-0 ${
                        isAlert
                          ? 'text-rose-400 font-bold'
                          : isBust
                          ? 'text-rose-300 font-semibold'
                          : 'text-slate-300'
                      }`}
                    >
                      แพ้ {b.streakLen} ตา
                    </span>
                    <div className="flex-1 h-2 rounded bg-slate-800/80 overflow-hidden">
                      <div
                        className={`h-full rounded ${
                          isAlert
                            ? 'bg-rose-500'
                            : isBust
                            ? 'bg-rose-400/80'
                            : 'bg-amber-500/70'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-16 text-right font-mono-tabular text-slate-300 shrink-0">
                      {b.count} ครั้ง
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              {loadingCum && isCum ? 'กำลังโหลดข้อมูลสะสม...' : 'ยังไม่มีข้อมูลเพียงพอ'}
            </p>
          )}
        </section>

        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <h3 className="font-semibold text-slate-200">ความถี่การชนะติดต่อกัน (Win Streak)</h3>
            <span className="text-slate-400">ตั้งแต่ 4 ตาติดขึ้นไป = ห้องน่าเล่น (HOT)</span>
          </div>
          {winBuckets.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {winBuckets.map((b) => {
                const pct = Math.round((b.count / maxWinBucket) * 100);
                const isHot = b.streakLen >= 4;
                return (
                  <div key={b.streakLen} className="flex items-center gap-3">
                    <span
                      className={`w-16 font-mono-tabular shrink-0 ${
                        isHot ? 'text-emerald-400 font-semibold' : 'text-slate-300'
                      }`}
                    >
                      ชนะ {b.streakLen} ตา
                    </span>
                    <div className="flex-1 h-2 rounded bg-slate-800/80 overflow-hidden">
                      <div
                        className={`h-full rounded ${isHot ? 'bg-emerald-400' : 'bg-sky-500/75'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-16 text-right font-mono-tabular text-slate-300 shrink-0">
                      {b.count} ครั้ง
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              {loadingCum && isCum ? 'กำลังโหลดข้อมูลสะสม...' : 'ยังไม่มีข้อมูลเพียงพอ'}
            </p>
          )}
        </section>
      </div>

      {/* Per-room table */}
      {isCum ? (
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 bg-[#111C33]/60 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">
              สถิติสะสมรายห้องตลอดเวลา (ไม่ตัดรอบขอนไพ่ — เรียงตามแพ้ติดสูงสุด)
            </h3>
            <span className="text-xs text-slate-400 font-mono-tabular">
              {cumulative?.rows.length ?? 0} ห้อง · อัปเดตล่าสุด{' '}
              {formatThaiDateTime(cumulative?.lastUpdatedAt ?? null)}
            </span>
          </div>

          {!cumulative || cumulative.rows.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-400">
              {loadingCum
                ? 'กำลังโหลดสถิติสะสมจาก Server...'
                : 'ระบบเริ่มเก็บข้อมูลตั้งแต่ตอนนี้เป็นต้นไป รอสักครู่เมื่อดึงข้อมูลห้องสำเร็จตารางจะแสดงทันที'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/40">
                    <th className="py-2.5 pl-4 pr-3 font-medium whitespace-nowrap">ค่าย / ห้อง</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">ขอน</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">ตาสะสม</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">W / L (เสมอ)</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">แพ้ติดสูงสุด</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">ชนะติดสูงสุด</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">เฉลี่ย W / L</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">สตรีคต่อเนื่องล่าสุด</th>
                    <th className="py-2.5 pl-3 pr-4 font-medium text-right whitespace-nowrap">ดูกราฟ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {cumulative.rows.map((row) => {
                    const liveItem = itemByKey.get(`${row.provider}:${row.room}`);
                    return (
                      <tr
                        key={row.key}
                        onClick={() => liveItem && onSelectRoom(liveItem)}
                        className={`hover:bg-slate-800/40 transition-colors group ${
                          liveItem ? 'cursor-pointer' : ''
                        }`}
                      >
                        <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                          <span className="uppercase font-mono-tabular text-[11px] text-slate-400 mr-2">
                            {row.provider}
                          </span>
                          <span className="font-mono-tabular font-semibold text-slate-200">
                            #{String(row.room).padStart(2, '0')}
                          </span>
                          <span className="text-slate-400 ml-2">{row.tableLabel}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300">
                          {row.shoeCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-200 font-medium">
                          {row.totalHands}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                          <span className="text-emerald-400">{row.totalWins}</span>
                          <span className="text-slate-500"> / </span>
                          <span className="text-rose-400">{row.totalLosses}</span>
                          {row.totalTies > 0 && (
                            <span className="text-slate-400 ml-1">(-:{row.totalTies})</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-rose-400">
                          {row.maxLossStreak} ตา
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-emerald-400">
                          {row.maxWinStreak} ตา
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300">
                          {row.avgWinStreak} / {row.avgLossStreak}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-mono-tabular">
                          {row.currentType === 'win' ? (
                            <span className="text-emerald-400">ชนะติด {row.currentLength} ตา</span>
                          ) : row.currentType === 'loss' ? (
                            <span className="text-rose-400">แพ้ติด {row.currentLength} ตา</span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                          {liveItem ? (
                            <span className="inline-flex items-center gap-1 text-slate-400 group-hover:text-sky-400">
                              รายละเอียด
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 bg-[#111C33]/60 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">
              สถิติรายห้องเฉพาะขอนปัจจุบัน (เรียงจากห้องที่เคยแพ้ติดต่อกันมากสุดลงมา)
            </h3>
            <span className="text-xs text-slate-400 font-mono-tabular">{currentReport.rows.length} ห้อง</span>
          </div>

          {currentReport.rows.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-400">
              ยังไม่มีห้องที่มีข้อมูลย้อนหลังในขณะนี้
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/40">
                    <th className="py-2.5 pl-4 pr-3 font-medium whitespace-nowrap">ค่าย / ห้อง</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">จำนวนตา</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">แพ้ติดสูงสุด</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">ชนะติดสูงสุด</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">เฉลี่ย W / L</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">รอบ LOSS ติด</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">รอบ WIN ติด</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">สตรีคปัจจุบัน</th>
                    <th className="py-2.5 pl-3 pr-4 font-medium text-right whitespace-nowrap">ดูกราฟ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {currentReport.rows.map(({ item, graph, status }) => (
                    <tr
                      key={`${item.provider}-${item.room}`}
                      onClick={() => onSelectRoom(item)}
                      className="hover:bg-slate-800/40 cursor-pointer transition-colors group"
                    >
                      <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                        <span className="uppercase font-mono-tabular text-[11px] text-slate-400 mr-2">
                          {item.provider}
                        </span>
                        <span className="font-mono-tabular font-semibold text-slate-200">
                          #{String(item.room).padStart(2, '0')}
                        </span>
                        <span className="text-slate-400 ml-2">{item.tableLabel}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300">
                        {graph.totalItems}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-rose-400">
                        {graph.maxLossStreak} ตา
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-emerald-400">
                        {graph.maxWinStreak} ตา
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300">
                        {graph.avgWinStreak} / {graph.avgLossStreak}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular text-amber-300">
                        {status.maxLossStreak} รอบ
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular text-sky-400">
                        {status.maxWinStreak} รอบ
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono-tabular">
                        {graph.currentType === 'win' ? (
                          <span className="text-emerald-400">ชนะติด {graph.currentLength} ตา</span>
                        ) : graph.currentType === 'loss' ? (
                          <span className="text-rose-400">แพ้ติด {graph.currentLength} ตา</span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-slate-400 group-hover:text-sky-400">
                          รายละเอียด
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
