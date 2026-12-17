import React, { useEffect, useState } from 'react';
import { Check, Copy, Flame, Maximize2, Minimize2, X } from 'lucide-react';
import type { FormulaSignalSnapshot, NormalizedRoomResult } from '../types';
import { FORMULA_IDS, FORMULA_METADATA, type FormulaId } from '../formulaEngine';
import { ComparisonStrip } from './ComparisonStrip';
import { SixRowGraph, type GraphSize } from './SixRowGraph';

interface RoomInspectorDrawerProps {
  room: NormalizedRoomResult | null;
  formula: number;
  onClose: () => void;
}

export const RoomInspectorDrawer: React.FC<RoomInspectorDrawerProps> = ({
  room,
  formula,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [zoomLarge, setZoomLarge] = useState(false);
  const [selectedFormula, setSelectedFormula] = useState<FormulaId>(
    formula === 2 || formula === 3 ? formula : 1
  );

  useEffect(() => {
    setCopied(false);
    setSelectedFormula(formula === 2 || formula === 3 ? formula : 1);
  }, [room, formula]);

  if (!room) return null;

  const getFormulaSnap = (f: FormulaId): FormulaSignalSnapshot => {
    const found = room.formulaSignals?.find((s) => s.formula === f);
    if (found) return found;
    return {
      formula: f,
      nextStep: room.nextStep,
      nextStepLabel: room.nextStepLabel,
      percenWin: room.percenWin,
      tobCurrent: room.tobCurrent,
      historyGraph: room.historyGraph,
      historyStatus: room.historyStatus,
      isHotRoom: room.isHotRoom,
    };
  };

  const activeSnap = getFormulaSnap(selectedFormula);
  const activeMeta = FORMULA_METADATA[selectedFormula];
  const activeHistoryStatus = activeSnap.historyStatus ?? (selectedFormula === 1 ? room.historyStatus : []);

  const handleCopyJson = async () => {
    const payload = JSON.stringify(room.rawJson ?? { rawSnippet: room.rawBodySnippet }, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in sandboxed iframe
    }
  };

  const rawList = room.rawResults && room.rawResults.length > 0
    ? room.rawResults
    : room.outcomeHistory;
  const bCount = room.outcomeHistory.filter((o) => o === 'B').length;
  const pCount = room.outcomeHistory.filter((o) => o === 'P').length;
  const tCount = room.outcomeHistory.filter((o) => o === 'T').length;
  const specialCounts = {
    B6: rawList.filter((c) => c === 'B6').length,
    BP: rawList.filter((c) => c === 'BP').length,
    P7: rawList.filter((c) => c === 'P7').length,
    PP: rawList.filter((c) => c === 'PP').length,
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        className={`w-full ${
          zoomLarge ? 'max-w-3xl' : 'max-w-xl'
        } bg-[#0F172A] border-l border-slate-800 h-full overflow-y-auto p-5 space-y-5 shadow-2xl transition-[max-width] duration-150`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-2 pb-4 border-b border-slate-800">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs text-slate-400 font-mono-tabular">
                SA Gaming · {room.endpointPath} · {room.tableCode ?? `#${room.room}`}
              </p>
              <h3 className="text-lg font-semibold text-slate-100 mt-0.5">
                {room.tableLabel}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่าง"
              className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">สถานะห้อง</span>
            <span className="text-sm font-semibold text-slate-100 mt-0.5 block">
              {room.lobbyStatus || (room.statusRoom === '0' ? 'สับไพ่' : 'เปิดให้บริการ')}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">เวลานับถอยหลัง</span>
            <span className="text-sm font-semibold font-mono-tabular text-amber-300 mt-0.5 block">
              {room.timeleftSec !== null && room.timeleftSec !== undefined ? `${room.timeleftSec} วิ` : '—'}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">จำนวนตา</span>
            <span className="text-sm font-semibold font-mono-tabular text-cyan-300 mt-0.5 block">
              {room.outcomeHistory.length} ตา
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">
              ทำนายสูตร {selectedFormula}
            </span>
            <div className="mt-0.5 flex items-center gap-1.5">
              <span
                className={`text-sm font-bold ${
                  activeSnap.nextStepLabel === 'BANKER'
                    ? 'text-rose-400'
                    : activeSnap.nextStepLabel === 'PLAYER'
                    ? 'text-sky-400'
                    : activeSnap.nextStepLabel === 'SHUFFLE'
                    ? 'text-amber-400'
                    : 'text-slate-300'
                }`}
              >
                {activeSnap.nextStepLabel}
              </span>
              {activeSnap.nextStep !== null && activeSnap.nextStep !== '-' && (
                <span className="text-[10px] px-1 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono-tabular">
                  {activeSnap.nextStep}
                </span>
              )}
            </div>
            <span className="text-[11px] text-slate-400 font-mono-tabular">
              Win {activeSnap.percenWin ?? 0}% · ทบ {activeSnap.tobCurrent ?? 0}/3
            </span>
          </div>
        </div>

        {/* Formula 1-3 Selector & Metrics */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-200">
              ผลวิเคราะห์สูตร 1–3 (Local Engine)
            </h4>
            <div className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5 text-xs">
              {FORMULA_IDS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setSelectedFormula(f)}
                  className={`px-2.5 py-1 rounded-xs font-mono-tabular transition-colors ${
                    selectedFormula === f
                      ? 'bg-sky-600 text-white font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  สูตร {f}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {FORMULA_IDS.map((f) => {
              const snap = getFormulaSnap(f);
              const meta = FORMULA_METADATA[f];
              const isSelected = selectedFormula === f;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => setSelectedFormula(f)}
                  className={`text-left rounded border p-2.5 transition-colors ${
                    isSelected
                      ? 'border-sky-500/80 bg-sky-950/30'
                      : 'border-slate-800 bg-slate-900/40 hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-slate-200">
                      สูตร {f}: {meta.shortName}
                    </span>
                    {snap.isHotRoom && (
                      <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs font-mono-tabular">
                    <span
                      className={`font-bold ${
                        snap.nextStepLabel === 'BANKER'
                          ? 'text-rose-400'
                          : snap.nextStepLabel === 'PLAYER'
                          ? 'text-sky-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {snap.nextStepLabel}
                      {snap.nextStep !== null && snap.nextStep !== '-' ? ` (${snap.nextStep})` : ''}
                    </span>
                    <span className="text-slate-300">
                      {snap.percenWin ?? 0}% · ทบ {snap.tobCurrent ?? 0}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <p className="text-[11px] text-slate-400 bg-slate-900/40 rounded border border-slate-800/80 px-3 py-1.5">
            <strong className="text-slate-200">{activeMeta.name}</strong> — {activeMeta.description}
          </p>

          <div className="space-y-1.5">
            <div className="text-xs text-slate-300 font-medium">
              ตารางเทียบผลสูตร {selectedFormula} กับผลจริง
            </div>
            <ComparisonStrip
              outcomeHistory={room.outcomeHistory}
              historyGraph={activeSnap.historyGraph}
              nextStepLabel={activeSnap.nextStepLabel}
              statusRoom={room.statusRoom}
              size={(zoomLarge ? 'lg' : 'md') as GraphSize}
              scrollable
            />
          </div>

          {activeSnap.historyGraph.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs text-slate-300 font-medium">
                กราฟสถิติชนะ/แพ้ (W/L) สูตร {selectedFormula} ({activeSnap.historyGraph.length} ตา)
              </div>
              <SixRowGraph
                outcomeHistory={room.outcomeHistory}
                historyGraph={activeSnap.historyGraph}
                display="formula"
                size={(zoomLarge ? 'lg' : 'md') as GraphSize}
                scrollable
              />
            </div>
          )}

          {activeHistoryStatus.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] text-slate-400">
                รอบปิดไม้ทบ (historyStatus: {activeHistoryStatus.length} รอบ)
              </div>
              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto rounded border border-slate-800 bg-slate-950/60 p-2">
                {activeHistoryStatus.map((st, idx) => (
                  <span
                    key={idx}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border ${
                      st.status === 'win'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {st.status === 'win' ? `W(ทบ${st.tob})` : 'L(-)'}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Special Counts */}
        <div className="rounded border border-slate-800 bg-slate-900/40 px-3 py-2 flex flex-wrap items-center gap-3 text-xs font-mono-tabular">
          <span className="text-red-400 font-semibold">B: {bCount}</span>
          <span className="text-blue-400 font-semibold">P: {pCount}</span>
          <span className="text-emerald-400 font-semibold">T: {tCount}</span>
          <span className="text-slate-700">|</span>
          <span className="text-slate-400">BP (Banker Pair): {specialCounts.BP}</span>
          <span className="text-slate-400">PP (Player Pair): {specialCounts.PP}</span>
          <span className="text-slate-400">B6: {specialCounts.B6}</span>
          <span className="text-slate-400">P7: {specialCounts.P7}</span>
        </div>

        {/* 6-Row Bead Road Graph */}
        <section className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <h4 className="font-semibold text-slate-200">
              กราฟผลที่ออกจริง 6 แถว B / P / T ({room.outcomeHistory.length} ตา)
            </h4>
            <button
              type="button"
              onClick={() => setZoomLarge((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-[11px] text-slate-200"
            >
              {zoomLarge ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
              {zoomLarge ? 'ขนาดปกติ' : 'ขยายใหญ่'}
            </button>
          </div>
          {room.outcomeHistory.length > 0 ? (
            <SixRowGraph
              outcomeHistory={room.outcomeHistory}
              historyGraph={[]}
              display="outcome"
              size={(zoomLarge ? 'lg' : 'md') as GraphSize}
              scrollable
            />
          ) : (
            <p className="text-xs text-slate-500">ยังไม่มีผลไพ่สำหรับห้องนี้</p>
          )}
        </section>

        {/* Round-by-Round Table */}
        <section className="space-y-2">
          <h4 className="text-xs font-semibold text-slate-200">
            ลำดับผลไพ่รายตา (เรียงจากล่าสุดลงไปเก่าสุด)
          </h4>
          {rawList.length > 0 ? (
            <div className="rounded border border-slate-800 overflow-hidden max-h-60 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-900/95 text-slate-400 border-b border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-3 font-medium">ตาที่</th>
                    <th className="py-2 px-3 font-medium">ผลละเอียด</th>
                    <th className="py-2 px-3 font-medium text-right">กลุ่มหลัก</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono-tabular">
                  {[...rawList].reverse().map((code, idx) => {
                    const roundNo = rawList.length - idx;
                    const mainSide = code.startsWith('B') ? 'B' : code.startsWith('P') ? 'P' : 'T';
                    return (
                      <tr key={roundNo}>
                        <td className="py-1.5 px-3 text-slate-400">
                          #{roundNo}
                          {idx === 0 && <span className="ml-1.5 text-[10px] text-sky-400">(ล่าสุด)</span>}
                        </td>
                        <td className="py-1.5 px-3 font-semibold text-slate-200">{code}</td>
                        <td
                          className={`py-1.5 px-3 text-right font-semibold ${
                            mainSide === 'B'
                              ? 'text-red-400'
                              : mainSide === 'P'
                              ? 'text-blue-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {mainSide === 'B' ? 'BANKER (B)' : mainSide === 'P' ? 'PLAYER (P)' : 'TIE (T)'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-slate-500">ไม่มีรายการผลไพ่</p>
          )}
        </section>

        {/* Raw JSON */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-slate-200">Raw Lobby Payload</h4>
            <button
              type="button"
              onClick={handleCopyJson}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'คัดลอกแล้ว' : 'คัดลอก JSON'}
            </button>
          </div>
          <pre className="rounded border border-slate-800 bg-slate-950 p-3 text-[11px] font-mono-tabular text-slate-300 overflow-x-auto max-h-60">
            {room.rawJson
              ? JSON.stringify(room.rawJson, null, 2)
              : room.rawBodySnippet || '(Empty)'}
          </pre>
        </section>
      </aside>
    </div>
  );
};
