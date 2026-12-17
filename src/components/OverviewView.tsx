import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Columns2,
  Flame,
  Globe,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  FormulaSignalSnapshot,
  LobbyIngestStatus,
  NormalizedRoomResult,
  ProviderId,
} from '../types';
import { FORMULA_IDS, FORMULA_METADATA, type FormulaId } from '../formulaEngine';
import { computeAlignedStreakSummary } from '../utils/streakStats';
import { ComparisonStrip } from './ComparisonStrip';
import { SixRowGraph, type GraphSize } from './SixRowGraph';

interface OverviewViewProps {
  items: NormalizedRoomResult[];
  loading: boolean;
  error: string | null;
  graphSize: GraphSize;
  formula?: FormulaId;
  minStreak?: number;
  formulaEnabled?: boolean;
  ingestStatus?: LobbyIngestStatus;
  onRetryRoom: (provider: ProviderId, room: number) => void;
  onSelectRoom?: (item: NormalizedRoomResult) => void;
  onOpenConnector?: () => void;
}

function formatSignal(label: NormalizedRoomResult['nextStepLabel']) {
  switch (label) {
    case 'PLAYER':
      return { text: 'PLAYER (P)', className: 'text-sky-400 font-semibold' };
    case 'BANKER':
      return { text: 'BANKER (B)', className: 'text-rose-400 font-semibold' };
    case 'SHUFFLE':
      return { text: 'สับไพ่', className: 'text-amber-400' };
    case 'ERROR':
      return { text: 'ข้อผิดพลาด', className: 'text-rose-400' };
    default:
      return { text: 'รอผล (-)', className: 'text-slate-400' };
  }
}

const DEFAULT_STREAK_ALERT_THRESHOLD = 8;

function getOppositeSignalLabel(label: NormalizedRoomResult['nextStepLabel']): {
  text: string;
  className: string;
} | null {
  if (label === 'PLAYER') return { text: 'BANKER (B)', className: 'text-rose-300 font-bold' };
  if (label === 'BANKER') return { text: 'PLAYER (P)', className: 'text-sky-300 font-bold' };
  return null;
}

function getFormulaSnapshot(
  item: NormalizedRoomResult,
  formulaNum: number
): FormulaSignalSnapshot | null {
  const found = item.formulaSignals?.find((s) => s.formula === formulaNum);
  if (found) return found;
  if (formulaNum === 1) {
    return {
      formula: 1,
      nextStep: item.nextStep,
      nextStepLabel: item.nextStepLabel,
      percenWin: item.percenWin,
      tobCurrent: item.tobCurrent,
      historyGraph: item.historyGraph,
      historyStatus: item.historyStatus,
      isHotRoom: item.isHotRoom,
    };
  }
  return null;
}

function getLobbyStatusStyle(statusText: string | null | undefined): string {
  const s = (statusText || '').toLowerCase();
  if (/รับเดิมพัน|\bbet\b/.test(s)) {
    return 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300';
  }
  if (/กำลังแจก|\bdeal\b/.test(s)) {
    return 'border-sky-500/50 bg-sky-500/15 text-sky-300';
  }
  if (/สับไพ่|\bshuffle\b/.test(s)) {
    return 'border-rose-500/50 bg-rose-500/15 text-rose-300';
  }
  if (/ปิดรับ|โปรดรอ/.test(s)) {
    return 'border-amber-500/50 bg-amber-500/15 text-amber-300';
  }
  if (/จบเกม|\bresult\b/.test(s)) {
    return 'border-slate-600 bg-slate-800/80 text-slate-300';
  }
  return 'border-slate-700 bg-slate-800/60 text-slate-300';
}

function getDetailedPillStyle(code: string): string {
  switch (code) {
    case 'B':
      return 'bg-red-600/85 text-white border-red-400/70';
    case 'B6':
      return 'bg-rose-500/90 text-white border-amber-300/80';
    case 'BP':
      return 'bg-gradient-to-br from-red-600 to-amber-500 text-white border-amber-300/80';
    case 'P':
      return 'bg-blue-600/85 text-white border-blue-400/70';
    case 'P7':
      return 'bg-sky-500/90 text-white border-cyan-300/80';
    case 'PP':
      return 'bg-gradient-to-br from-blue-600 to-violet-500 text-white border-violet-300/80';
    case 'T':
      return 'bg-emerald-600/85 text-white border-emerald-400/70';
    default:
      return 'bg-slate-700 text-slate-200 border-slate-500';
  }
}

function RoomCountdownBadge({
  item,
  remainingSec,
  compact = false,
}: {
  item: NormalizedRoomResult;
  remainingSec: number | null;
  compact?: boolean;
}) {
  if (item.nextStepLabel === 'ERROR') {
    return (
      <span
        title={item.error ?? `HTTP ${item.httpStatus}`}
        className="inline-flex items-center gap-1 text-[10px] font-medium text-rose-400 font-mono-tabular whitespace-nowrap"
      >
        <ShieldAlert className="w-2.5 h-2.5 shrink-0" />
        ไม่พร้อม
      </span>
    );
  }

  if (item.statusRoom === '0' || item.nextStepLabel === 'SHUFFLE') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 font-mono-tabular whitespace-nowrap">
        <Clock className="w-3 h-3 shrink-0" />
        สับไพ่
      </span>
    );
  }

  const durationSec = item.roundDurationSec ?? 20;

  if (remainingSec !== null && remainingSec > 0) {
    const isUrgent = remainingSec <= 5;
    return (
      <span
        title={`เวลานับถอยหลัง ~${remainingSec} วินาที (รอบ ${durationSec} วิ)`}
        className={`inline-flex items-center gap-1 rounded border font-bold font-mono-tabular leading-none whitespace-nowrap ${
          compact ? 'px-1.5 py-1 text-xs' : 'px-2.5 py-1 text-sm'
        } ${
          isUrgent
            ? 'border-rose-400/80 bg-rose-500/20 text-rose-200'
            : 'border-amber-400/65 bg-amber-500/15 text-amber-300'
        }`}
      >
        <Clock className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
        <span className="font-extrabold tracking-tight">{remainingSec} วิ</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 font-mono-tabular whitespace-nowrap">
      <Clock className="w-3 h-3 shrink-0 text-slate-500" />
      <span>{remainingSec === 0 ? '0 วิ' : '—'}</span>
    </span>
  );
}

const FORMULA_COLUMNS = FORMULA_IDS;

function renderFormulaSignalCell(
  snap: FormulaSignalSnapshot | null,
  outcomeHistory: NormalizedRoomResult['outcomeHistory'],
  minStreak: number,
  compact = false
) {
  if (!snap) return <span className="text-xs text-slate-600">—</span>;

  const sig = formatSignal(snap.nextStepLabel);
  const compactSignalText =
    snap.nextStepLabel === 'PLAYER'
      ? 'PLAYER'
      : snap.nextStepLabel === 'BANKER'
      ? 'BANKER'
      : snap.nextStepLabel === 'SHUFFLE'
      ? 'สับไพ่'
      : snap.nextStepLabel === 'ERROR'
      ? 'ผิดพลาด'
      : 'รอผล';

  const oppositeSig = getOppositeSignalLabel(snap.nextStepLabel);
  const hasBetDirection = snap.nextStepLabel === 'PLAYER' || snap.nextStepLabel === 'BANKER';
  const streak = computeAlignedStreakSummary({
    outcomeHistory,
    historyGraph: snap.historyGraph,
  });

  const isAlternating = streak.currentAltLength >= 2;
  const altAlert = streak.currentAltLength >= minStreak;
  const consecutiveAlert = !isAlternating && streak.currentLength >= minStreak;
  const isAlert = altAlert || consecutiveAlert;

  let betTarget: { text: string; compactText: string; badgeCls: string } | null = null;
  if (isAlert && hasBetDirection) {
    const shouldInvert = altAlert ? streak.currentType === 'loss' : streak.currentType === 'win';
    const recommendedSide: 'PLAYER' | 'BANKER' = shouldInvert
      ? snap.nextStepLabel === 'PLAYER'
        ? 'BANKER'
        : 'PLAYER'
      : (snap.nextStepLabel as 'PLAYER' | 'BANKER');
    betTarget =
      recommendedSide === 'PLAYER'
        ? {
            text: oppositeSig && shouldInvert ? oppositeSig.text : 'PLAYER (P)',
            compactText: 'PLAYER',
            badgeCls: 'border-sky-400/80 bg-sky-500/20 text-sky-200',
          }
        : {
            text: oppositeSig && shouldInvert ? oppositeSig.text : 'BANKER (B)',
            compactText: 'BANKER',
            badgeCls: 'border-rose-400/80 bg-rose-500/20 text-rose-200',
          };
  }

  return (
    <div
      className={`space-y-1 ${compact ? 'py-0.5 px-0.5 text-center' : 'py-1 px-1.5'} rounded ${
        isAlert ? 'bg-slate-800/65 ring-1 ring-slate-700/80' : ''
      }`}
    >
      <div className={`flex items-center gap-1 ${compact ? 'justify-center' : ''}`}>
        <span className={`${compact ? 'text-[10.5px]' : 'text-xs'} font-mono-tabular ${sig.className}`}>
          {compact ? compactSignalText : sig.text}
        </span>
        {hasBetDirection && snap.nextStep !== null && snap.nextStep !== '-' && (
          <span
            title={`รหัส NextStep: ${snap.nextStep}`}
            className="text-[10px] px-1 rounded bg-slate-800/90 border border-slate-700 text-slate-300 font-mono-tabular"
          >
            {snap.nextStep}
          </span>
        )}
        {snap.isHotRoom && !isAlert && (
          <span title={`สูตร ${snap.formula} ชนะ 4 ตาติด`} className="inline-flex items-center text-amber-400">
            <Flame className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
          </span>
        )}
      </div>

      {snap.percenWin !== null && (
        <div className="text-[10.5px] font-mono-tabular text-slate-400 flex items-center gap-1.5">
          <span
            className={
              snap.percenWin >= 75
                ? 'text-emerald-400 font-semibold'
                : snap.percenWin >= 50
                ? 'text-slate-300'
                : 'text-amber-400'
            }
          >
            Win {snap.percenWin}%
          </span>
          <span className="text-slate-600">·</span>
          <span
            className={
              (snap.tobCurrent ?? 0) >= 2
                ? 'text-amber-300 font-semibold'
                : 'text-slate-400'
            }
          >
            ทบ {snap.tobCurrent ?? 0}/3
          </span>
        </div>
      )}

      {streak.currentType !== 'none' &&
        (altAlert ? (
          <div>
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] rounded border border-violet-400/80 bg-violet-500/25 text-violet-100 font-semibold">
              <span>สลับ</span>
              <span className="text-sm leading-none font-extrabold font-mono-tabular text-white">
                {streak.currentAltLength}
              </span>
            </span>
          </div>
        ) : consecutiveAlert ? (
          <div>
            <span
              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] rounded border font-semibold ${
                streak.currentType === 'win'
                  ? 'border-emerald-400/80 bg-emerald-500/25 text-emerald-100'
                  : 'border-rose-400/80 bg-rose-500/25 text-rose-100'
              }`}
            >
              <span>{streak.currentType === 'win' ? 'WIN' : 'LOSS'}</span>
              <span className="text-sm leading-none font-extrabold font-mono-tabular text-white">
                {streak.currentLength}
              </span>
            </span>
          </div>
        ) : (
          <div className="text-[11px] flex items-center gap-1 font-mono-tabular text-slate-400/85">
            <span>{streak.currentType === 'win' ? 'Win' : 'Loss'} {streak.currentLength}</span>
          </div>
        ))}

      {betTarget && (
        <div>
          <span className={`inline-flex items-center justify-center px-1.5 py-0.5 text-[11px] rounded border font-bold font-mono-tabular whitespace-nowrap ${betTarget.badgeCls}`}>
            แทง {compact ? betTarget.compactText : betTarget.text}
          </span>
        </div>
      )}
    </div>
  );
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  items,
  loading,
  error,
  graphSize,
  formula = 1,
  minStreak = DEFAULT_STREAK_ALERT_THRESHOLD,
  formulaEnabled = false,
  ingestStatus,
  onRetryRoom,
  onSelectRoom,
  onOpenConnector,
}) => {
  const [focusedFormulas, setFocusedFormulas] = useState<Record<string, number>>({});
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [timeAnchors, setTimeAnchors] = useState<
    Record<string, { sig: string; baseSec: number | null; receivedAtMs: number }>
  >({});

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const capturedAt = Date.now();
    setTimeAnchors((prev) => {
      let changed = false;
      const next: Record<string, { sig: string; baseSec: number | null; receivedAtMs: number }> = {};
      for (const item of items) {
        const key = `${item.provider}:${item.tableCode ?? item.room}`;
        const sig = `${item.lastRoundAt ?? ''}|${item.timeleftSec ?? ''}|${item.fetchedAt}`;
        const existing = prev[key];
        if (existing && existing.sig === sig) {
          next[key] = existing;
        } else {
          next[key] = {
            sig,
            baseSec: item.timeleftSec ?? null,
            receivedAtMs: capturedAt,
          };
          changed = true;
        }
      }
      if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
      return next;
    });
  }, [items]);

  const getRoomTimeLeft = (item: NormalizedRoomResult): number | null => {
    if (item.timeleftSec == null) return null;
    const key = `${item.provider}:${item.tableCode ?? item.room}`;
    const sig = `${item.lastRoundAt ?? ''}|${item.timeleftSec ?? ''}|${item.fetchedAt}`;
    const anchor = timeAnchors[key];
    if (!anchor || anchor.sig !== sig) return item.timeleftSec;
    if (anchor.baseSec == null) return null;
    const elapsed = Math.max(0, Math.floor((nowMs - anchor.receivedAtMs) / 1000));
    return Math.max(0, anchor.baseSec - elapsed);
  };

  const handleToggleFormula = (provider: ProviderId, room: number, formulaNum: number) => {
    const key = `${provider}:${room}`;
    setFocusedFormulas((prev) => {
      if (prev[key] === formulaNum) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: formulaNum };
    });
  };

  const availableGroups = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.tableGroup && item.tableGroup !== '?') {
        set.add(item.tableGroup);
      }
    }
    const order = ['D', 'C', 'A', 'M'];
    return Array.from(set).sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, [items]);

  const filteredRows = useMemo(() => {
    if (groupFilter === 'ALL') return items;
    return items.filter((i) => i.tableGroup === groupFilter);
  }, [items, groupFilter]);

  const openCount = filteredRows.filter(
    (r) => r.statusRoom === '1' && r.nextStepLabel !== 'ERROR'
  ).length;

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 flex items-center justify-between gap-3 text-sm text-rose-200">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            <span>ไม่สามารถโหลดข้อมูลได้: {error}</span>
          </div>
        </div>
      )}

      {!formulaEnabled && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/20 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-cyan-100">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>
              <strong className="text-cyan-300">Phase 1 (Live Lobby):</strong>{' '}
              แสดงผลจริงของแต่ละห้อง เวลานับถอยหลัง และสถานะจาก{' '}
              <span className="font-mono-tabular text-slate-200">ws2.labglobalplus.com/rm/lobby</span>{' '}
              — ยังไม่มีสูตรเปรียบเทียบ (จะเพิ่มสูตรใน Phase 2)
            </span>
          </div>
          {onOpenConnector && (
            <button
              type="button"
              onClick={onOpenConnector}
              className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-semibold whitespace-nowrap transition-colors"
            >
              {ingestStatus?.connected ? 'ดูหน้าจอ SA (Split View)' : 'เปิดหน้าจอ SA (Split View)'}
            </button>
          )}
        </div>
      )}

      {ingestStatus?.stale && items.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
          <span>
            ข้อมูลล่าสุดค้างมาแล้ว {ingestStatus.ageSec ?? '?'} วินาที — หากเซสชันหลุดให้เปิดหน้าจอ{' '}
            <strong>ดึงข้อมูล SA</strong> เพื่อกรอก Captcha ใหม่
          </span>
          {onOpenConnector && (
            <button
              type="button"
              onClick={onOpenConnector}
              className="px-2.5 py-1 rounded border border-amber-400/50 bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-medium"
            >
              เปิดหน้าจอ ดึงข้อมูล SA
            </button>
          )}
        </div>
      )}

      <section className="rounded-lg border border-slate-800/90 border-t-2 border-t-cyan-500/80 bg-[#0F172A] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-cyan-950/20">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-bold whitespace-nowrap text-cyan-400">
              SA Gaming (Live Lobby)
            </h2>
            {availableGroups.length > 1 && (
              <div className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setGroupFilter('ALL')}
                  className={`px-2 py-0.5 rounded-xs transition-colors ${
                    groupFilter === 'ALL'
                      ? 'bg-cyan-600 text-white font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  ทั้งหมด ({items.length})
                </button>
                {availableGroups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupFilter(g)}
                    className={`px-2 py-0.5 rounded-xs font-mono-tabular transition-colors ${
                      groupFilter === g
                        ? 'bg-slate-700 text-white font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    กลุ่ม {g}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 whitespace-nowrap tabular-nums">
            <span className="text-[11px] text-slate-400">
              ผลไพ่: <span className="text-red-400 font-medium">B</span>=แดง ·{' '}
              <span className="text-blue-400 font-medium">P</span>=น้ำเงิน ·{' '}
              <span className="text-emerald-400 font-medium">T</span>=เขียว
            </span>
            <span className="text-slate-700">|</span>
            <span>
              แสดง <strong className="text-slate-100 font-medium">{filteredRows.length}</strong> ห้อง (เปิด{' '}
              <strong className="text-emerald-400 font-medium">{openCount}</strong>)
            </span>
          </div>
        </div>

        {loading && items.length === 0 ? (
          <div className="p-4 space-y-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-10 rounded bg-slate-800/40 animate-pulse" />
            ))}
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="px-4 py-12 text-center space-y-3">
            <p className="text-sm text-slate-300 font-medium">
              ยังไม่ได้รับข้อมูลจากหน้า ws2.labglobalplus.com/rm/lobby
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              กรอก Captcha ในหน้าจอ SA (Split View) ด้านขวา เพื่อเข้าสู่หน้า Lobby และเริ่มดึงผลอัตโนมัติ
            </p>
            {onOpenConnector && (
              <button
                type="button"
                onClick={onOpenConnector}
                className="inline-flex items-center gap-2 px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white transition-colors"
              >
                <Columns2 className="w-4 h-4" />
                เปิดหน้าจอ SA (Split View)
              </button>
            )}
          </div>
        ) : !formulaEnabled ? (
          /* ================= PHASE 1 VIEW: REAL LOBBY DATA ONLY ================= */
          <>
            {/* Mobile Cards */}
            <div className="lg:hidden divide-y-2 divide-slate-700/80">
              {filteredRows.map((item) => {
                const mobileMaxCols = graphSize === 'sm' ? 6 : graphSize === 'md' ? 8 : 10;
                const rawList = item.rawResults && item.rawResults.length > 0
                  ? item.rawResults
                  : item.outcomeHistory;
                const latestPills = rawList.slice(-14);
                const bCount = item.outcomeHistory.filter((o) => o === 'B').length;
                const pCount = item.outcomeHistory.filter((o) => o === 'P').length;
                const tCount = item.outcomeHistory.filter((o) => o === 'T').length;

                return (
                  <div
                    key={`${item.tableCode ?? item.room}-mob`}
                    onClick={() => onSelectRoom?.(item)}
                    className="p-3 space-y-2 odd:bg-[#0F172A] even:bg-slate-900/45 cursor-pointer hover:bg-slate-800/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono-tabular text-base font-extrabold text-cyan-400">
                          {item.tableCode ?? `#${String(item.room).padStart(2, '0')}`}
                        </span>
                        <span className="text-xs text-slate-300 truncate">{item.tableLabel}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {item.lobbyStatus && (
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getLobbyStatusStyle(
                              item.lobbyStatus
                            )}`}
                          >
                            {item.lobbyStatus}
                          </span>
                        )}
                        <RoomCountdownBadge item={item} remainingSec={getRoomTimeLeft(item)} compact />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] font-mono-tabular text-slate-400">
                        รวม <strong className="text-slate-200">{item.outcomeHistory.length}</strong> ตา ·{' '}
                        <span className="text-red-400">B {bCount}</span> ·{' '}
                        <span className="text-blue-400">P {pCount}</span> ·{' '}
                        <span className="text-emerald-400">T {tCount}</span>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-slate-400">
                        สูตร: รอ Phase 2
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-3 overflow-x-auto pt-1">
                      <div className="flex flex-wrap gap-1">
                        {latestPills.map((code, idx) => (
                          <span
                            key={idx}
                            className={`w-5 h-5 rounded-full border text-[10px] font-bold font-mono-tabular inline-flex items-center justify-center ${getDetailedPillStyle(
                              code
                            )} ${idx === latestPills.length - 1 ? 'ring-2 ring-amber-400/80' : ''}`}
                          >
                            {code}
                          </span>
                        ))}
                      </div>
                      <div className="shrink-0">
                        <SixRowGraph
                          outcomeHistory={item.outcomeHistory}
                          historyGraph={[]}
                          display="outcome"
                          size={graphSize}
                          maxColumns={mobileMaxCols}
                          showLabels={false}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table Grouped by Category */}
            <div className="space-y-4 p-3">
              {['D', 'C', 'A', 'M', '?'].map((groupKey) => {
                const groupRows = filteredRows.filter(
                  (r) => (r.tableGroup || 'D') === groupKey || (groupKey === 'D' && !r.tableGroup)
                );
                if (groupRows.length === 0) return null;
                const groupName =
                  groupKey === 'D'
                    ? 'กลุ่ม D (โต๊ะมาตรฐาน)'
                    : groupKey === 'C'
                    ? 'กลุ่ม C (Speed Baccarat)'
                    : groupKey === 'A'
                    ? 'กลุ่ม A (Auspice / Special)'
                    : groupKey === 'M'
                    ? 'กลุ่ม M (Multi-Bet)'
                    : 'กลุ่มอื่นๆ';

                return (
                  <div key={groupKey} className="rounded-lg border border-slate-800 bg-slate-900/60 overflow-hidden shadow-md">
                    <div className="px-4 py-2.5 bg-slate-800/80 border-b border-slate-700/60 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
                        <h3 className="text-sm font-bold text-cyan-300 font-mono-tabular tracking-wide">
                          {groupName}
                        </h3>
                        <span className="text-xs px-2 py-0.5 rounded bg-slate-900 text-slate-400 font-mono-tabular">
                          {groupRows.length} ห้อง
                        </span>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-950/40">
                            <th className="py-2 pl-4 pr-3 font-medium whitespace-nowrap">ห้อง / โต๊ะ</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">สถานะห้อง</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">เวลานับถอยหลัง</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">จำนวนตา (B / P / T)</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">กราฟ 6 แถว</th>
                            <th className="py-2 pl-3 pr-4 font-medium text-right whitespace-nowrap">สูตร (Phase 2)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70 text-sm">
                          {groupRows.map((item) => {
                            const maxCols = graphSize === 'sm' ? 8 : graphSize === 'md' ? 11 : 14;
                            const bCount = item.outcomeHistory.filter((o) => o === 'B').length;
                            const pCount = item.outcomeHistory.filter((o) => o === 'P').length;
                            const tCount = item.outcomeHistory.filter((o) => o === 'T').length;

                            return (
                              <tr
                                key={`${item.tableCode ?? item.room}-desk`}
                                onClick={() => onSelectRoom?.(item)}
                                className="odd:bg-slate-900/30 even:bg-slate-950/40 hover:bg-slate-800/50 transition-colors cursor-pointer align-middle"
                              >
                                <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono-tabular text-base font-extrabold text-cyan-400">
                                      {item.tableCode ?? `#${String(item.room).padStart(2, '0')}`}
                                    </span>
                                    {item.statusRoom === '1' ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                    ) : (
                                      <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-400 mt-0.5">{item.tableLabel}</div>
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center px-2.5 py-1 rounded border text-xs font-medium ${getLobbyStatusStyle(
                                      item.lobbyStatus
                                    )}`}
                                  >
                                    {item.lobbyStatus || (item.statusRoom === '0' ? 'สับไพ่' : 'เปิดให้บริการ')}
                                  </span>
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <RoomCountdownBadge item={item} remainingSec={getRoomTimeLeft(item)} />
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap font-mono-tabular text-xs">
                                  <div className="text-slate-200 font-semibold">{item.outcomeHistory.length} ตา</div>
                                  <div className="text-[11px] mt-0.5">
                                    <span className="text-red-400">B {bCount}</span> ·{' '}
                                    <span className="text-blue-400">P {pCount}</span> ·{' '}
                                    <span className="text-emerald-400">T {tCount}</span>
                                  </div>
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <SixRowGraph
                                    outcomeHistory={item.outcomeHistory}
                                    historyGraph={[]}
                                    display="outcome"
                                    size={graphSize}
                                    maxColumns={maxCols}
                                    showLabels={false}
                                  />
                                </td>

                                <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                                  <span className="inline-flex items-center px-2 py-1 rounded border border-slate-700/80 bg-slate-900/70 text-[11px] text-slate-400">
                                    รอสูตร Phase 2
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          /* ================= PHASE 2 READY VIEW: WITH FORMULA SIGNALS ================= */
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/40">
                  <th className="py-2.5 pl-4 pr-2.5 font-medium whitespace-nowrap">ห้อง</th>
                  <th className="py-2.5 px-2.5 font-medium whitespace-nowrap">เทียบ 3 แถว</th>
                  <th className="py-2.5 px-2.5 font-medium whitespace-nowrap">ผลที่ออก (B/P/T)</th>
                  {FORMULA_COLUMNS.map((f, idx) => {
                    const meta = FORMULA_METADATA[f];
                    const isLast = idx === FORMULA_COLUMNS.length - 1;
                    return (
                      <th
                        key={f}
                        title={`${meta.name} (${meta.tagline}) — ${meta.description}`}
                        className={`py-2.5 px-2.5 font-medium whitespace-nowrap ${isLast ? 'pr-4' : ''}`}
                      >
                        <div>สูตร {f}</div>
                        <div className="text-[10px] font-normal normal-case tracking-normal text-slate-400">
                          {meta.shortName}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-slate-700/85 text-sm">
                {filteredRows.map((item) => {
                  const maxCols = graphSize === 'sm' ? 6 : graphSize === 'md' ? 9 : 11;
                  const roomKey = `${item.provider}:${item.room}`;
                  const focusedFormula = focusedFormulas[roomKey];
                  const stripFormula = focusedFormula ?? formula;
                  const stripSnap = getFormulaSnapshot(item, stripFormula);
                  return (
                    <tr key={`${item.provider}-${item.room}`} className="odd:bg-[#0F172A] even:bg-slate-900/35 align-middle">
                      <td
                        onClick={() => onSelectRoom?.(item)}
                        className="py-2.5 pl-4 pr-2.5 whitespace-nowrap cursor-pointer hover:bg-slate-800/40"
                        title="คลิกเพื่อดูรายละเอียดห้องและประวัติสูตร 1–3"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-tabular text-lg font-extrabold text-cyan-400 hover:underline">
                            {item.tableCode ?? `#${String(item.room).padStart(2, '0')}`}
                          </span>
                          {item.nextStepLabel === 'ERROR' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRetryRoom(item.provider, item.room);
                              }}
                              className="text-rose-400 hover:text-rose-300"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5">
                          <RoomCountdownBadge item={item} remainingSec={getRoomTimeLeft(item)} />
                        </div>
                      </td>
                      <td
                        onClick={() => onSelectRoom?.(item)}
                        className="py-2 px-2.5 whitespace-nowrap cursor-pointer"
                      >
                        <ComparisonStrip
                          outcomeHistory={item.outcomeHistory}
                          historyGraph={stripSnap?.historyGraph ?? item.historyGraph}
                          nextStepLabel={stripSnap?.nextStepLabel ?? item.nextStepLabel}
                          statusRoom={item.statusRoom}
                          size={graphSize}
                          maxRounds={12}
                        />
                      </td>
                      <td
                        onClick={() => onSelectRoom?.(item)}
                        className="py-2 px-2.5 whitespace-nowrap cursor-pointer"
                      >
                        <SixRowGraph
                          outcomeHistory={item.outcomeHistory}
                          historyGraph={item.historyGraph}
                          display="outcome"
                          size={graphSize}
                          maxColumns={maxCols}
                          showLabels={false}
                        />
                      </td>
                      {FORMULA_COLUMNS.map((f, idx) => {
                        const isFocused = (focusedFormula ?? formula) === f;
                        const isLast = idx === FORMULA_COLUMNS.length - 1;
                        return (
                          <td key={f} className={`py-2 px-2 whitespace-nowrap ${isLast ? 'pr-4' : ''}`}>
                            <button
                              type="button"
                              onClick={() => handleToggleFormula(item.provider, item.room, f)}
                              className={`w-full text-left rounded-md cursor-pointer transition-all ${
                                isFocused
                                  ? 'border-2 border-sky-400 ring-2 ring-sky-400/50 bg-sky-950/35'
                                  : 'border-2 border-transparent hover:border-slate-600/80 hover:bg-slate-800/40'
                              }`}
                            >
                              {renderFormulaSignalCell(getFormulaSnapshot(item, f), item.outcomeHistory, minStreak)}
                            </button>
                          </td>
                        );
                      })}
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
