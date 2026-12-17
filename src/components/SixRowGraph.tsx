import React, { useEffect, useRef } from 'react';
import type { OutcomeCode } from '../types';

export type GraphSize = 'sm' | 'md' | 'lg';
export type GraphDisplayMode = 'formula' | 'outcome';
export type FormulaCellState = 'W' | 'L' | 'INIT' | 'TIE' | 'PENDING';

export interface CombinedRoundCell {
  roundNum: number;
  outcome: OutcomeCode | null;
  formulaResult: FormulaCellState;
}

export function buildCombinedCells(
  outcomeHistory: OutcomeCode[],
  historyGraph: number[]
): CombinedRoundCell[] {
  if (outcomeHistory.length === 0) {
    if (historyGraph.length === 0) return [];
    const initCells: CombinedRoundCell[] = Array.from({ length: 6 }, (_, idx) => ({
      roundNum: idx + 1,
      outcome: null,
      formulaResult: 'INIT',
    }));
    const graphCells: CombinedRoundCell[] = historyGraph.map((val, idx) => ({
      roundNum: idx + 7,
      outcome: null,
      formulaResult: val === 1 ? 'W' : 'L',
    }));
    return [...initCells, ...graphCells];
  }

  const cells: CombinedRoundCell[] = [];
  let gIdx = 0;
  let bpSeen = 0;

  for (let i = 0; i < outcomeHistory.length; i++) {
    const outcome = outcomeHistory[i];
    let formulaResult: FormulaCellState;

    if (outcome === 'T') {
      formulaResult = bpSeen < 6 ? 'INIT' : 'TIE';
    } else {
      bpSeen++;
      if (bpSeen <= 6) {
        formulaResult = 'INIT';
      } else if (gIdx < historyGraph.length) {
        formulaResult = historyGraph[gIdx] === 1 ? 'W' : 'L';
        gIdx++;
      } else {
        formulaResult = 'PENDING';
      }
    }

    cells.push({
      roundNum: i + 1,
      outcome,
      formulaResult,
    });
  }

  return cells;
}

interface SixRowGraphProps {
  outcomeHistory: OutcomeCode[];
  historyGraph: number[];
  display: GraphDisplayMode;
  size?: GraphSize;
  scrollable?: boolean;
  maxColumns?: number;
  showLabels?: boolean;
}

const ROWS_PER_COLUMN = 6;

function renderFormulaStyle(
  state: FormulaCellState,
  showLabels: boolean
): { label: string; desc: string; cls: string } {
  switch (state) {
    case 'W':
      return {
        label: 'W',
        desc: 'ชนะ (Win)',
        cls: showLabels
          ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50'
          : 'bg-emerald-500/85 border border-emerald-400/80',
      };
    case 'L':
      return {
        label: 'L',
        desc: 'แพ้ (Loss)',
        cls: showLabels
          ? 'bg-rose-500/25 text-rose-300 border border-rose-500/50'
          : 'bg-rose-500/85 border border-rose-400/80',
      };
    case 'INIT':
      return {
        label: '',
        desc: 'ช่วงรอข้อมูล 6 ตาแรก (ว่าง)',
        cls: 'border border-dashed border-slate-800/80 bg-slate-900/25 text-transparent',
      };
    case 'TIE':
      return {
        label: '-',
        desc: 'เสมอ (T) — สูตรข้ามตานี้',
        cls: showLabels
          ? 'border border-slate-800 bg-slate-900/45 text-slate-500'
          : 'border border-slate-600/70 bg-slate-700/60',
      };
    default:
      return {
        label: '?',
        desc: 'รอผลสูตร',
        cls: 'border border-slate-800 bg-slate-900/45 text-slate-500',
      };
  }
}

function renderOutcomeStyle(
  outcome: OutcomeCode | null,
  showLabels: boolean
): { label: string; desc: string; cls: string } {
  if (outcome === 'B') {
    return {
      label: 'B',
      desc: 'Banker (B)',
      cls: showLabels
        ? 'bg-red-500/25 text-red-300 border border-red-500/50'
        : 'bg-red-500/85 border border-red-400/80',
    };
  }
  if (outcome === 'P') {
    return {
      label: 'P',
      desc: 'Player (P)',
      cls: showLabels
        ? 'bg-blue-500/25 text-blue-300 border border-blue-500/50'
        : 'bg-blue-500/85 border border-blue-400/80',
    };
  }
  if (outcome === 'T') {
    return {
      label: 'T',
      desc: 'Tie (T)',
      cls: showLabels
        ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50'
        : 'bg-emerald-500/85 border border-emerald-400/80',
    };
  }
  return {
    label: '',
    desc: 'ไม่มีข้อมูลผลไพ่',
    cls: 'border border-slate-800/50 bg-slate-900/20 text-transparent',
  };
}

export const SixRowGraph: React.FC<SixRowGraphProps> = ({
  outcomeHistory,
  historyGraph,
  display,
  size = 'sm',
  scrollable = false,
  maxColumns = 6,
  showLabels = true,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cells = buildCombinedCells(outcomeHistory, historyGraph);

  useEffect(() => {
    if (scrollable && scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [scrollable, cells.length, size]);

  if (cells.length === 0 || (display === 'outcome' && outcomeHistory.length === 0)) {
    return <span className="text-xs text-slate-600">—</span>;
  }

  let startIndex = 0;
  if (!scrollable && maxColumns > 0) {
    const rem = cells.length % ROWS_PER_COLUMN;
    const keepCount =
      rem === 0
        ? Math.min(cells.length, maxColumns * ROWS_PER_COLUMN)
        : Math.min(cells.length, (maxColumns - 1) * ROWS_PER_COLUMN + rem);
    startIndex = cells.length - keepCount;
  }

  const visible = cells.slice(startIndex);
  const colCount = Math.ceil(visible.length / ROWS_PER_COLUMN);
  const totalSlots = colCount * ROWS_PER_COLUMN;
  const paddingCount = totalSlots - visible.length;

  const sizeConfig = showLabels
    ? size === 'lg'
      ? { cell: 'w-8 h-8 text-sm font-extrabold rounded', gap: 'gap-1.5' }
      : size === 'md'
      ? { cell: 'w-6 h-6 text-xs font-bold rounded-xs', gap: 'gap-1' }
      : { cell: 'w-5 h-5 text-[11px] font-bold rounded-[2px]', gap: 'gap-1' }
    : size === 'lg'
    ? { cell: 'w-6 h-6 text-xs font-bold rounded-[2px]', gap: 'gap-0.5' }
    : size === 'md'
    ? { cell: 'w-5 h-5 text-[11px] font-bold rounded-[2px]', gap: 'gap-0.5' }
    : { cell: 'w-4 h-4 text-[10px] font-bold rounded-[1.5px]', gap: 'gap-0.5' };

  const grid = (
    <div className={`inline-grid grid-rows-6 grid-flow-col ${sizeConfig.gap} align-middle`}>
      {visible.map((cell) => {
        const meta =
          display === 'formula'
            ? renderFormulaStyle(cell.formulaResult, showLabels)
            : renderOutcomeStyle(cell.outcome, showLabels);

        return (
          <span
            key={cell.roundNum}
            title={`ตาที่ ${cell.roundNum}: ${meta.desc}`}
            className={`${sizeConfig.cell} flex items-center justify-center font-mono-tabular leading-none select-none ${meta.cls}`}
          >
            {meta.label}
          </span>
        );
      })}
      {Array.from({ length: paddingCount }).map((_, idx) => (
        <span
          key={`pad-${idx}`}
          aria-hidden="true"
          className={`${sizeConfig.cell} border border-slate-800/35 bg-slate-900/15`}
        />
      ))}
    </div>
  );

  if (scrollable) {
    return (
      <div
        ref={scrollRef}
        className="rounded border border-slate-800 bg-slate-950/60 p-3 overflow-x-auto"
      >
        {grid}
      </div>
    );
  }

  return grid;
};
