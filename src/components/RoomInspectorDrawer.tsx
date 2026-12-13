import React, { useEffect, useState } from 'react';
import { Check, Copy, Layers, Maximize2, Minimize2, RefreshCw, X } from 'lucide-react';
import type { BeadRoadResponse, NormalizedRoomResult, RoomDetailResponse } from '../types';
import { ComparisonStrip, getRecommendedSide } from './ComparisonStrip';
import { SixRowGraph, buildCombinedCells, type GraphSize } from './SixRowGraph';
import { computeAlignedStreakSummary, computeStreakSummary } from '../utils/streakStats';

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
  const [detail, setDetail] = useState<NormalizedRoomResult | null>(room);
  const [beadRoad, setBeadRoad] = useState<BeadRoadResponse | null>(null);
  const [loadingBeadRoad, setLoadingBeadRoad] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [zoomLarge, setZoomLarge] = useState(false);

  useEffect(() => {
    setDetail(room);
    setBeadRoad(null);
    setCopied(false);
  }, [room]);

  if (!room || !detail) return null;

  const handleRefreshDetail = async (includeHistory: boolean) => {
    if (includeHistory) setLoadingBeadRoad(true);
    else setRefreshing(true);
    try {
      const params = new URLSearchParams({
        formula: String(formula),
        force: '1',
        includeHistory: includeHistory ? '1' : '0',
      });
      const res = await fetch(`/api/room/${detail.provider}/${detail.room}?${params.toString()}`);
      if (res.ok) {
        const json = (await res.json()) as RoomDetailResponse;
        setDetail(json.result);
        if (json.beadRoad) {
          setBeadRoad(json.beadRoad);
        }
      }
    } catch {
      // Keep existing room snapshot if transient network error occurs
    } finally {
      setLoadingBeadRoad(false);
      setRefreshing(false);
    }
  };

  const handleCopyJson = async () => {
    const payload = JSON.stringify(detail.rawJson ?? { rawSnippet: detail.rawBodySnippet }, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in sandboxed iframe
    }
  };

  const wins = detail.historyGraph.filter((v) => v === 1).length;
  const losses = detail.historyGraph.filter((v) => v === 0).length;
  const graphStreaks = computeAlignedStreakSummary(detail);
  const statusStreaks = computeStreakSummary(
    detail.historyStatus,
    (r) => String(r.status).toLowerCase() === 'win'
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        className={`w-full ${
          zoomLarge ? 'max-w-3xl' : 'max-w-xl'
        } bg-[#0F172A] border-l border-slate-800 h-full overflow-y-auto p-5 space-y-5 shadow-2xl transition-[max-width] duration-150`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-800">
          <div>
            <p className="text-xs text-slate-400 font-mono-tabular">
              {detail.provider === 'sexy' ? 'Sexy Baccarat' : 'SA Gaming'} · {detail.endpointPath}?room=
              {detail.room}
            </p>
            <h3 className="text-lg font-semibold text-slate-100 mt-0.5">
              ห้อง #{String(detail.room).padStart(2, '0')} ({detail.tableLabel})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleRefreshDetail(false)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              ดึงใหม่ทันที
            </button>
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
        <div className="grid grid-cols-4 gap-2.5">
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">สัญญาณ</span>
            <span className="text-sm font-semibold font-mono-tabular text-slate-100 mt-0.5 block">
              {detail.nextStepLabel}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">Winrate</span>
            <span className="text-sm font-semibold font-mono-tabular text-emerald-400 mt-0.5 block">
              {detail.percenWin !== null ? `${detail.percenWin}%` : '—'}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">ทบไม้</span>
            <span className="text-sm font-semibold font-mono-tabular text-slate-100 mt-0.5 block">
              {detail.tobCurrent !== null ? `${detail.tobCurrent} / 3` : '—'}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5">
            <span className="text-[11px] text-slate-400 block">HTTP / เวลา</span>
            <span className="text-sm font-semibold font-mono-tabular text-sky-400 mt-0.5 block">
              {detail.httpStatus} · {detail.latencyMs}ms
            </span>
          </div>
        </div>

        {detail.error && (
          <div className="rounded border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-300">
            หมายเหตุจาก Proxy: {detail.error}
          </div>
        )}

        {/* Streak Summary Strip */}
        <section className="space-y-1.5">
          <h4 className="text-xs font-semibold text-slate-200">
            สถิติ Win / Loss ติดต่อกันย้อนหลังของห้องนี้
          </h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded border border-slate-800 bg-slate-900/40 p-2.5">
              <span className="text-[11px] text-slate-400 block">ชนะติดสูงสุด (รายตา)</span>
              <span className="font-mono-tabular font-semibold text-emerald-400 mt-0.5 block">
                {graphStreaks.maxWinStreak} ตา{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  (เฉลี่ย {graphStreaks.avgWinStreak})
                </span>
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-2.5">
              <span className="text-[11px] text-slate-400 block">แพ้ติดสูงสุด (รายตา)</span>
              <span className="font-mono-tabular font-semibold text-rose-400 mt-0.5 block">
                {graphStreaks.maxLossStreak} ตา{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  (เฉลี่ย {graphStreaks.avgLossStreak})
                </span>
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-2.5">
              <span className="text-[11px] text-slate-400 block">รอบทบ WIN ติด</span>
              <span className="font-mono-tabular font-semibold text-sky-400 mt-0.5 block">
                {statusStreaks.maxWinStreak} รอบ
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-2.5">
              <span className="text-[11px] text-slate-400 block">รอบทบ LOSS ติด</span>
              <span className="font-mono-tabular font-semibold text-amber-300 mt-0.5 block">
                {statusStreaks.maxLossStreak} รอบ
              </span>
            </div>
          </div>
        </section>

        {/* Separate Aligned 6-Row Graphs */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <h4 className="font-semibold text-slate-200">
              กราฟเปรียบเทียบแบบตรงลำดับ (เรียงบนลงล่าง คอลัมน์ละ 6 ตา)
            </h4>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setZoomLarge((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-[11px] text-slate-200 whitespace-nowrap"
              >
                {zoomLarge ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                {zoomLarge ? 'ขนาดปกติ' : 'ขยายใหญ่'}
              </button>
              <button
                type="button"
                onClick={() => handleRefreshDetail(true)}
                disabled={loadingBeadRoad}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-[11px] text-sky-300 whitespace-nowrap disabled:opacity-50"
              >
                <Layers className="w-3 h-3" />
                {loadingBeadRoad ? 'กำลังอัปเดต...' : 'รีเฟรชผลไพ่'}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">
                1. กราฟผลสูตร Win / Loss (เว้น 6 ตาแรก & เสมอ ตรงแถวกับผลไพ่ — {detail.historyGraph.length} ตา)
              </span>
              <span className="text-slate-400 font-mono-tabular">
                ชนะ {wins} · แพ้ {losses}
              </span>
            </div>
            {detail.historyGraph.length > 0 || detail.outcomeHistory.length > 0 ? (
              <SixRowGraph
                outcomeHistory={detail.outcomeHistory}
                historyGraph={detail.historyGraph}
                display="formula"
                size={(zoomLarge ? 'lg' : 'md') as GraphSize}
                scrollable
              />
            ) : (
              <p className="text-xs text-slate-500">ไม่มีข้อมูลกราฟสูตรสำหรับห้องนี้</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">
                2. กราฟผลที่ออกจากเว็บจริง B / P / T ({detail.outcomeHistory.length} ตา)
              </span>
              <span className="font-mono-tabular text-slate-400">
                <span className="text-red-400">
                  B {detail.outcomeHistory.filter((o) => o === 'B').length}
                </span>{' '}
                ·{' '}
                <span className="text-blue-400">
                  P {detail.outcomeHistory.filter((o) => o === 'P').length}
                </span>{' '}
                ·{' '}
                <span className="text-emerald-400">
                  T {detail.outcomeHistory.filter((o) => o === 'T').length}
                </span>
              </span>
            </div>
            {detail.outcomeHistory.length > 0 ? (
              <SixRowGraph
                outcomeHistory={detail.outcomeHistory}
                historyGraph={detail.historyGraph}
                display="outcome"
                size={(zoomLarge ? 'lg' : 'md') as GraphSize}
                scrollable
              />
            ) : (
              <p className="text-xs text-slate-500">
                ยังไม่มีผลไพ่สำหรับห้องนี้ (กด "รีเฟรชผลไพ่" เพื่อดึงข้อมูลตรง)
              </p>
            )}
            {beadRoad && (
              <p className="text-[11px] text-slate-400 font-mono-tabular">
                อัปเดตจาก {detail.provider === 'sexy' ? 'get-sexy.php' : 'get-sagame.php'} · HTTP{' '}
                {beadRoad.httpStatus} · {beadRoad.latencyMs}ms · {beadRoad.items.length} รายการ
                {beadRoad.error ? ` · ${beadRoad.error}` : ''}
              </p>
            )}
          </div>
        </section>

        {/* System Recommendation vs Actual Outcome Comparison */}
        <section className="space-y-2.5">
          {(() => {
            const cells = buildCombinedCells(detail.outcomeHistory, detail.historyGraph);
            const analyzed = cells.filter((c) => c.formulaResult !== 'INIT');
            const winCount = analyzed.filter((c) => c.formulaResult === 'W').length;
            const lossCount = analyzed.filter((c) => c.formulaResult === 'L').length;
            const tieCount = analyzed.filter((c) => c.formulaResult === 'TIE').length;
            const hasLiveNext =
              detail.statusRoom === '1' &&
              (detail.nextStepLabel === 'PLAYER' || detail.nextStepLabel === 'BANKER');

            const renderSidePill = (side: 'B' | 'P' | 'T' | null) => {
              if (side === 'B') {
                return (
                  <span className="inline-flex items-center justify-center w-6 h-5 rounded bg-red-500/25 border border-red-500/50 text-red-300 font-semibold font-mono-tabular text-[11px]">
                    B
                  </span>
                );
              }
              if (side === 'P') {
                return (
                  <span className="inline-flex items-center justify-center w-6 h-5 rounded bg-blue-500/25 border border-blue-500/50 text-blue-300 font-semibold font-mono-tabular text-[11px]">
                    P
                  </span>
                );
              }
              if (side === 'T') {
                return (
                  <span className="inline-flex items-center justify-center w-6 h-5 rounded bg-emerald-500/25 border border-emerald-500/50 text-emerald-300 font-semibold font-mono-tabular text-[11px]">
                    T
                  </span>
                );
              }
              return <span className="text-slate-500 font-mono-tabular">—</span>;
            };

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <h4 className="font-semibold text-slate-200">
                    เปรียบเทียบรายตา 3 แถว: ระบบ (P/B) · ผลออก (P/B/T) · ผลเทียบ
                  </h4>
                  {analyzed.length > 0 && (
                    <span className="font-mono-tabular text-slate-400">
                      ถูก <span className="text-emerald-400">{winCount}</span> · ผิด{' '}
                      <span className="text-rose-400">{lossCount}</span>
                      {tieCount > 0 && (
                        <>
                          {' '}
                          · เสมอ <span className="text-amber-300">{tieCount}</span>
                        </>
                      )}
                    </span>
                  )}
                </div>

                {cells.length > 0 || hasLiveNext ? (
                  <>
                    <ComparisonStrip
                      outcomeHistory={detail.outcomeHistory}
                      historyGraph={detail.historyGraph}
                      nextStepLabel={detail.nextStepLabel}
                      statusRoom={detail.statusRoom}
                      size={(zoomLarge ? 'lg' : 'md') as GraphSize}
                      scrollable
                    />

                    <div className="rounded border border-slate-800 overflow-hidden max-h-64 overflow-y-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-900/95 text-slate-400 border-b border-slate-800 sticky top-0">
                          <tr>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">ตาที่</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">ระบบ</th>
                            <th className="py-2 px-3 font-medium whitespace-nowrap">ผลออก</th>
                            <th className="py-2 px-3 font-medium text-right whitespace-nowrap">
                              ผลเทียบ
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {hasLiveNext && (
                            <tr className="bg-sky-950/25">
                              <td className="py-1.5 px-3 font-mono-tabular text-sky-300 font-medium whitespace-nowrap">
                                ตาที่ {cells.length + 1}{' '}
                                <span className="text-[10px] text-sky-400">(ถัดไป)</span>
                              </td>
                              <td className="py-1.5 px-3 whitespace-nowrap">
                                {renderSidePill(detail.nextStepLabel === 'BANKER' ? 'B' : 'P')}
                              </td>
                              <td className="py-1.5 px-3 text-slate-400 font-mono-tabular whitespace-nowrap">
                                ?
                              </td>
                              <td className="py-1.5 px-3 text-right font-mono-tabular text-sky-300 whitespace-nowrap">
                                รอผล
                              </td>
                            </tr>
                          )}

                          {[...cells].reverse().map((cell, idx) => {
                            const rec = getRecommendedSide(cell);
                            const isLatest = idx === 0;
                            return (
                              <tr
                                key={cell.roundNum}
                                className={cell.formulaResult === 'INIT' ? 'bg-slate-900/20' : ''}
                              >
                                <td className="py-1.5 px-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                                  #{cell.roundNum}
                                  {isLatest && (
                                    <span className="ml-1.5 text-[10px] text-slate-300">(ล่าสุด)</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-3 whitespace-nowrap">
                                  {cell.formulaResult === 'INIT' || cell.formulaResult === 'TIE' ? (
                                    <span className="text-slate-500 font-mono-tabular">-</span>
                                  ) : cell.formulaResult === 'PENDING' ? (
                                    <span className="text-slate-500 font-mono-tabular">?</span>
                                  ) : (
                                    renderSidePill(rec)
                                  )}
                                </td>
                                <td className="py-1.5 px-3 whitespace-nowrap">
                                  {renderSidePill(cell.outcome)}
                                </td>
                                <td className="py-1.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                                  {cell.formulaResult === 'W' ? (
                                    <span className="text-emerald-400 font-semibold">✓ ถูก</span>
                                  ) : cell.formulaResult === 'L' ? (
                                    <span className="text-rose-400 font-semibold">✕ ผิด</span>
                                  ) : cell.formulaResult === 'TIE' ? (
                                    <span className="text-amber-300 font-medium">- เสมอ</span>
                                  ) : cell.formulaResult === 'INIT' ? (
                                    <span className="text-slate-500">-</span>
                                  ) : (
                                    <span className="text-slate-400">?</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    ยังไม่มีข้อมูลเปรียบเทียบรายตา (กด &quot;รีเฟรชผลไพ่&quot; เพื่อดึงข้อมูล)
                  </p>
                )}
              </>
            );
          })()}
        </section>

        {/* History Status Table */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <h4 className="font-semibold text-slate-200">
              ประวัติรอบทบไม้ (history_status: {detail.historyStatus.length} รอบ)
            </h4>
            {detail.historyStatus.length > 0 && (
              <span className="font-mono-tabular text-slate-400">
                WIN {detail.historyStatus.filter((r) => String(r.status).toLowerCase() === 'win').length} · LOSS{' '}
                {detail.historyStatus.filter((r) => String(r.status).toLowerCase() !== 'win').length}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            นับเป็น <strong className="text-slate-300">รอบทบ</strong> (เรียงจากล่าสุดลงไปเก่าสุด): ชนะทันที = ไม้ที่ 0 · ชนะตอนทบ = ไม้ที่ 1–3 · จะขึ้น{' '}
            <span className="text-rose-400">LOSS</span> ต่อเมื่อผิดติดกันครบ 4 ไม้ (0, 1, 2, 3)
          </p>
          {detail.historyStatus.length > 0 ? (
            <div className="rounded border border-slate-800 overflow-hidden max-h-72 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-900/90 text-slate-400 border-b border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-3 font-medium">รอบทบที่</th>
                    <th className="py-2 px-3 font-medium">ผลลัพธ์</th>
                    <th className="py-2 px-3 font-medium text-right">จบที่ไม้ (tob)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {[...detail.historyStatus].reverse().map((row, idx, arr) => {
                    const roundNo = arr.length - idx;
                    const isWin = String(row.status).toLowerCase() === 'win';
                    return (
                      <tr key={roundNo}>
                        <td className="py-1.5 px-3 font-mono-tabular text-slate-400">
                          รอบที่ {roundNo}
                          {idx === 0 && <span className="ml-1.5 text-[10px] text-sky-400">(ล่าสุด)</span>}
                        </td>
                        <td className="py-1.5 px-3">
                          <span className={isWin ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                            {String(row.status).toUpperCase()}
                          </span>
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono-tabular text-slate-200">
                          {row.tob === '-' ? 'แพ้ครบ 4 ไม้ (-)' : row.tob === 0 || row.tob === '0' ? 'ไม้ที่ 0 (ไม้แรก)' : `ไม้ที่ ${row.tob}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-slate-500">ไม่มีรายการ history_status</p>
          )}
        </section>

        {/* Raw JSON */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-slate-200">Raw JSON Response</h4>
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
            {detail.rawJson
              ? JSON.stringify(detail.rawJson, null, 2)
              : detail.rawBodySnippet || '(Empty response body)'}
          </pre>
        </section>
      </aside>
    </div>
  );
};
