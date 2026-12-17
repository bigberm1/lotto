import React, { useEffect, useRef } from 'react';
import type { NormalizedRoomResult, OutcomeCode } from '../types';
import { buildCombinedCells, type CombinedRoundCell, type GraphSize } from './SixRowGraph';

interface ComparisonStripProps {
  outcomeHistory: OutcomeCode[];
  historyGraph: number[];
  nextStepLabel: NormalizedRoomResult['nextStepLabel'];
  statusRoom: NormalizedRoomResult['statusRoom'];
  size?: GraphSize;
  scrollable?: boolean;
  maxRounds?: number;
}

export function getRecommendedSide(cell: CombinedRoundCell): 'B' | 'P' | null {
  if (cell.formulaResult === 'W') {
    return cell.outcome === 'B' ? 'B' : cell.outcome === 'P' ? 'P' : null;
  }
  if (cell.formulaResult === 'L') {
    return cell.outcome === 'B' ? 'P' : cell.outcome === 'P' ? 'B' : null;
  }
  return null;
}

function sideClass(side: 'B' | 'P' | 'T' | null, dashed = false): string {
  const borderStyle = dashed ? 'border-dashed' : 'border-solid';
  if (side === 'B') {
    return `bg-red-500/25 text-red-300 border ${borderStyle} border-red-500/50`;
  }
  if (side === 'P') {
    return `bg-blue-500/25 text-blue-300 border ${borderStyle} border-blue-500/50`;
  }
  if (side === 'T') {
    return `bg-emerald-500/25 text-emerald-300 border ${borderStyle} border-emerald-500/50`;
  }
  return `border ${borderStyle} border-slate-800/80 bg-slate-900/30 text-slate-500`;
}

export const ComparisonStrip: React.FC<ComparisonStripProps> = ({
  outcomeHistory,
  historyGraph,
  nextStepLabel,
  statusRoom,
  size = 'sm',
  scrollable = false,
  maxRounds = 10,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cells = buildCombinedCells(outcomeHistory, historyGraph);
  const hasLiveNext =
    statusRoom === '1' && (nextStepLabel === 'PLAYER' || nextStepLabel === 'BANKER');

  useEffect(() => {
    if (scrollable && scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [scrollable, cells.length, hasLiveNext, size]);

  if (cells.length === 0 && !hasLiveNext) {
    return <span className="text-xs text-slate-600">—</span>;
  }

  const visibleCells =
    !scrollable && maxRounds > 0 ? cells.slice(Math.max(0, cells.length - maxRounds)) : cells;

  const sizeCfg = scrollable
    ? size === 'lg'
      ? { cell: 'w-6 h-6 text-[11px] rounded', gap: 'gap-1', label: 'text-[11px] w-10' }
      : size === 'md'
      ? { cell: 'w-5 h-5 text-[10px] rounded-xs', gap: 'gap-0.5', label: 'text-[10px] w-9' }
      : { cell: 'w-4 h-4 text-[9px] rounded-[2px]', gap: 'gap-0.5', label: 'text-[9px] w-8' }
    : size === 'lg'
    ? { cell: 'w-5 h-5 text-[10px] rounded-xs', gap: 'gap-0.5', label: 'text-[10px] w-9' }
    : size === 'md'
    ? { cell: 'w-4 h-4 text-[9px] rounded-[2px]', gap: 'gap-0.5', label: 'text-[9px] w-8' }
    : {
        cell: 'w-[13px] h-[13px] sm:w-3.5 sm:h-3.5 text-[8px] sm:text-[8.5px] rounded-[2px]',
        gap: 'gap-[1.5px]',
        label: 'text-[8.5px] w-6 sm:w-7',
      };

  const liveSide: 'B' | 'P' | null =
    nextStepLabel === 'BANKER' ? 'B' : nextStepLabel === 'PLAYER' ? 'P' : null;

  const renderGrid = (
    <div className="inline-flex flex-col gap-0.5 select-none">
      {/* Row 1: System recommendation */}
      <div className={`flex items-center ${sizeCfg.gap}`}>
        <span className={`${sizeCfg.label} text-slate-400 font-medium shrink-0`}>ระบบ</span>
        {visibleCells.map((c) => {
          const rec = getRecommendedSide(c);
          const label =
            c.formulaResult === 'INIT' || c.formulaResult === 'TIE'
              ? '-'
              : c.formulaResult === 'PENDING'
              ? '?'
              : rec ?? '-';
          return (
            <span
              key={`sys-${c.roundNum}`}
              title={`ตาที่ ${c.roundNum} · ระบบ: ${rec ?? (c.formulaResult === 'TIE' ? 'เสมอ' : 'รอสูตร')}`}
              className={`${sizeCfg.cell} flex items-center justify-center font-mono-tabular font-semibold leading-none shrink-0 ${sideClass(
                rec
              )}`}
            >
              {label}
            </span>
          );
        })}
        {hasLiveNext && (
          <span
            title={`ตาถัดไป (${cells.length + 1}) · ระบบให้: ${liveSide}`}
            className={`${sizeCfg.cell} flex items-center justify-center font-mono-tabular font-bold leading-none shrink-0 ${sideClass(
              liveSide,
              true
            )}`}
          >
            {liveSide}
          </span>
        )}
      </div>

      {/* Row 2: Actual outcome */}
      <div className={`flex items-center ${sizeCfg.gap}`}>
        <span className={`${sizeCfg.label} text-slate-400 font-medium shrink-0`}>ผล</span>
        {visibleCells.map((c) => (
          <span
            key={`out-${c.roundNum}`}
            title={`ตาที่ ${c.roundNum} · ผลออก: ${c.outcome ?? '-'}`}
            className={`${sizeCfg.cell} flex items-center justify-center font-mono-tabular font-semibold leading-none shrink-0 ${sideClass(
              c.outcome
            )}`}
          >
            {c.outcome ?? '-'}
          </span>
        ))}
        {hasLiveNext && (
          <span
            title="กำลังรอผลเปิดไพ่"
            className={`${sizeCfg.cell} flex items-center justify-center font-mono-tabular leading-none shrink-0 border border-dashed border-sky-500/40 bg-sky-950/20 text-sky-400`}
          >
            ?
          </span>
        )}
      </div>

      {/* Row 3: Comparison result */}
      <div className={`flex items-center ${sizeCfg.gap}`}>
        <span className={`${sizeCfg.label} text-slate-400 font-medium shrink-0`}>เทียบ</span>
        {visibleCells.map((c) => {
          let label = '-';
          let cls = 'border border-slate-800/80 bg-slate-900/30 text-slate-600';
          let desc = 'ช่วงรอ 6 ตาแรก';
          if (c.formulaResult === 'W') {
            label = '✓';
            cls = 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50';
            desc = 'ถูก (WIN)';
          } else if (c.formulaResult === 'L') {
            label = '✕';
            cls = 'bg-rose-500/25 text-rose-300 border border-rose-500/50';
            desc = 'ผิด (LOSS)';
          } else if (c.formulaResult === 'TIE') {
            label = '-';
            cls = 'bg-amber-500/20 text-amber-300 border border-amber-500/45';
            desc = 'เสมอ (ไม่นับ/ข้าม)';
          } else if (c.formulaResult === 'PENDING') {
            label = '?';
            desc = 'รออัปเดต';
          }
          return (
            <span
              key={`cmp-${c.roundNum}`}
              title={`ตาที่ ${c.roundNum} · ${desc}`}
              className={`${sizeCfg.cell} flex items-center justify-center font-mono-tabular font-semibold leading-none shrink-0 ${cls}`}
            >
              {label}
            </span>
          );
        })}
        {hasLiveNext && (
          <span
            title="รอผลเปรียบเทียบ"
            className={`${sizeCfg.cell} flex items-center justify-center font-mono-tabular leading-none shrink-0 border border-dashed border-sky-500/40 bg-sky-950/20 text-sky-400`}
          >
            ?
          </span>
        )}
      </div>
    </div>
  );

  if (scrollable) {
    return (
      <div
        ref={scrollRef}
        className="rounded border border-slate-800 bg-slate-950/60 p-3 overflow-x-auto"
      >
        {renderGrid}
      </div>
    );
  }

  return renderGrid;
};
