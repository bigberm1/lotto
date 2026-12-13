import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Flame,
  Gauge,
  RefreshCw,
  ShieldAlert,
  Shuffle,
  TrendingUp,
} from 'lucide-react';
import type { NormalizedRoomResult, ProviderId, RoomFilter, SortMode, TelemetrySnapshot } from '../types';
import { ComparisonStrip } from './ComparisonStrip';
import { SixRowGraph, type GraphSize } from './SixRowGraph';

interface OverviewViewProps {
  items: NormalizedRoomResult[];
  telemetry: TelemetrySnapshot | null;
  loading: boolean;
  error: string | null;
  selectedProviders: ProviderId[];
  filter: RoomFilter;
  sortMode: SortMode;
  graphSize: GraphSize;
  onSelectRoom: (item: NormalizedRoomResult) => void;
  onRetryRoom: (provider: ProviderId, room: number) => void;
}

function formatSignal(label: NormalizedRoomResult['nextStepLabel']) {
  switch (label) {
    case 'PLAYER':
      return {
        text: 'PLAYER (P)',
        className: 'text-sky-400 font-semibold',
      };
    case 'BANKER':
      return {
        text: 'BANKER (B)',
        className: 'text-rose-400 font-semibold',
      };
    case 'SHUFFLE':
      return {
        text: 'สับไพ่',
        className: 'text-amber-400',
      };
    case 'ERROR':
      return {
        text: 'ข้อผิดพลาด',
        className: 'text-rose-400',
      };
    default:
      return {
        text: 'รอผล (-)',
        className: 'text-slate-400',
      };
  }
}

function renderStatusCell(item: NormalizedRoomResult) {
  if (item.nextStepLabel === 'ERROR' && item.statusRoom === 'unknown') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-rose-400 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        HTTP {item.httpStatus}
      </span>
    );
  }
  if (item.statusRoom === '0') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-amber-400 whitespace-nowrap">
        <Shuffle className="w-3.5 h-3.5 shrink-0" />
        ปิด / สับไพ่
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 whitespace-nowrap">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      เปิดใช้งาน
    </span>
  );
}

function applyFilterAndSort(
  rows: NormalizedRoomResult[],
  filter: RoomFilter,
  sortMode: SortMode
): NormalizedRoomResult[] {
  const filtered = rows.filter((item) => {
    switch (filter) {
      case 'active':
        return item.statusRoom === '1' && item.nextStepLabel !== 'ERROR';
      case 'signal':
        return item.nextStepLabel === 'PLAYER' || item.nextStepLabel === 'BANKER';
      case 'hot':
        return item.isHotRoom;
      case 'issue':
        return item.statusRoom !== '1' || item.hadFailPrefix || Boolean(item.error);
      default:
        return true;
    }
  });

  return [...filtered].sort((a, b) => {
    if (sortMode === 'winrate') {
      return (b.percenWin ?? -1) - (a.percenWin ?? -1) || a.room - b.room;
    }
    if (sortMode === 'tob') {
      return (b.tobCurrent ?? -1) - (a.tobCurrent ?? -1) || a.room - b.room;
    }
    return a.room - b.room;
  });
}

function ProviderTable({
  title,
  endpoint,
  rows,
  loading,
  graphSize,
  onSelectRoom,
  onRetryRoom,
}: {
  title: string;
  endpoint: string;
  rows: NormalizedRoomResult[];
  loading: boolean;
  graphSize: GraphSize;
  onSelectRoom: (item: NormalizedRoomResult) => void;
  onRetryRoom: (provider: ProviderId, room: number) => void;
}) {
  const activeCount = rows.filter((r) => r.statusRoom === '1' && !r.error).length;
  const hotCount = rows.filter((r) => r.isHotRoom).length;
  const issueCount = rows.filter((r) => Boolean(r.error) || r.statusRoom === 'unknown').length;

  return (
    <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-[#111C33]/60">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">{title}</h2>
            <span className="text-xs text-slate-400 font-mono-tabular truncate">{endpoint}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 whitespace-nowrap tabular-nums">
          <span className="text-[11px] text-slate-400">
            ผลไพ่: <span className="text-red-400 font-medium">B</span>=แดง ·{' '}
            <span className="text-blue-400 font-medium">P</span>=น้ำเงิน ·{' '}
            <span className="text-emerald-400 font-medium">T</span>=เขียว
          </span>
          <span className="text-slate-700">|</span>
          <span>
            เปิด <strong className="text-emerald-400 font-medium">{activeCount}</strong>/{rows.length}
          </span>
          <span className="text-slate-700">·</span>
          <span>
            น่าเล่น <strong className="text-amber-300 font-medium">{hotCount}</strong>
          </span>
          {issueCount > 0 && (
            <>
              <span className="text-slate-700">·</span>
              <span>
                มีปัญหา <strong className="text-rose-400 font-medium">{issueCount}</strong>
              </span>
            </>
          )}
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="p-4 space-y-2">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-10 rounded bg-slate-800/40 animate-pulse" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-slate-400">
          ไม่พบห้องที่ตรงกับตัวกรองในขณะนี้
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/40">
                <th className="py-2.5 pl-4 pr-2.5 font-medium whitespace-nowrap">ห้อง / โต๊ะ</th>
                <th className="py-2.5 px-2.5 font-medium whitespace-nowrap">สัญญาณถัดไป</th>
                <th className="py-2.5 px-2.5 font-medium text-right whitespace-nowrap">อัตราชนะ</th>
                <th className="py-2.5 px-2.5 font-medium text-right whitespace-nowrap">ทบไม้</th>
                <th
                  className="py-2.5 px-2.5 font-medium whitespace-nowrap"
                  title="กราฟผลสูตร (W=ชนะ, L=แพ้) เว้น 6 ช่องแรกให้ตรงลำดับกับผลไพ่"
                >
                  กราฟสูตร (W/L)
                </th>
                <th
                  className="py-2.5 px-2.5 font-medium whitespace-nowrap"
                  title="กราฟผลที่ออกจริง (B=แดง, P=น้ำเงิน, T=เขียว)"
                >
                  ผลที่ออก (B/P/T)
                </th>
                <th
                  className="py-2.5 px-2.5 font-medium whitespace-nowrap"
                  title="แถว 1: ระบบให้แทง (P/B) · แถว 2: ผลออกจริง (P/B/T) · แถว 3: ผลเทียบ (✓=ถูก, ✕=ผิด, -=เสมอ)"
                >
                  เทียบ 3 แถว (ระบบ/ผล/เทียบ)
                </th>
                <th className="py-2.5 px-2.5 font-medium text-right whitespace-nowrap">Latency</th>
                <th className="py-2.5 pl-2.5 pr-4 font-medium text-right whitespace-nowrap">ตรวจสอบ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {rows.map((item) => {
                const sig = formatSignal(item.nextStepLabel);
                const winDisplay =
                  item.percenWin !== null ? `${item.percenWin.toFixed(2).replace(/\.00$/, '')}%` : '—';
                const tobDisplay = item.tobCurrent !== null ? `${item.tobCurrent}/3` : '—';
                const maxCols = graphSize === 'sm' ? 6 : graphSize === 'md' ? 9 : 11;
                const maxStripRounds = graphSize === 'sm' ? 8 : graphSize === 'md' ? 12 : 16;

                return (
                  <tr
                    key={`${item.provider}-${item.room}`}
                    onClick={() => onSelectRoom(item)}
                    className="hover:bg-slate-800/40 transition-colors cursor-pointer group"
                  >
                    <td className="py-2.5 pl-4 pr-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-xs font-semibold text-slate-200 w-7">
                          #{String(item.room).padStart(2, '0')}
                        </span>
                        <span className="text-slate-300 text-xs">{item.tableLabel}</span>
                        {item.isHotRoom && (
                          <span
                            title="ห้องน่าเล่น (ชนะ 4 ตาติดจาก history_graph)"
                            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-amber-300"
                          >
                            <Flame className="w-3.5 h-3.5 text-amber-400" />
                            HOT
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        {renderStatusCell(item)}
                        {item.error && (
                          <span className="text-[11px] text-amber-400/90 truncate max-w-[160px]">
                            · {item.error}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      <span className={`text-xs font-mono-tabular ${sig.className}`}>{sig.text}</span>
                    </td>

                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap font-mono-tabular text-xs">
                      <span
                        className={
                          item.percenWin !== null && item.percenWin >= 70
                            ? 'text-emerald-400 font-semibold'
                            : 'text-slate-200'
                        }
                      >
                        {winDisplay}
                      </span>
                    </td>

                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap font-mono-tabular text-xs text-slate-300">
                      {tobDisplay}
                    </td>

                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <SixRowGraph
                        outcomeHistory={item.outcomeHistory}
                        historyGraph={item.historyGraph}
                        display="formula"
                        size={graphSize}
                        maxColumns={maxCols}
                      />
                    </td>

                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <SixRowGraph
                        outcomeHistory={item.outcomeHistory}
                        historyGraph={item.historyGraph}
                        display="outcome"
                        size={graphSize}
                        maxColumns={maxCols}
                      />
                    </td>

                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <ComparisonStrip
                        outcomeHistory={item.outcomeHistory}
                        historyGraph={item.historyGraph}
                        nextStepLabel={item.nextStepLabel}
                        statusRoom={item.statusRoom}
                        size={graphSize}
                        maxRounds={maxStripRounds}
                      />
                    </td>

                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap font-mono-tabular text-xs">
                      <span className={item.cacheHit ? 'text-sky-400' : 'text-slate-300'}>
                        {item.cacheHit ? 'CACHE' : `${item.latencyMs}ms`}
                      </span>
                      {item.stale && <span className="ml-1 text-[10px] text-amber-400">(stale)</span>}
                    </td>

                    <td className="py-2.5 pl-2.5 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {item.nextStepLabel === 'ERROR' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRetryRoom(item.provider, item.room);
                            }}
                            title="ดึงซ้ำแบบ Force Refresh"
                            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-700/60"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <span className="inline-flex items-center gap-1 text-xs text-slate-400 group-hover:text-sky-400 transition-colors">
                          รายละเอียด
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  items,
  telemetry,
  loading,
  error,
  selectedProviders,
  filter,
  sortMode,
  graphSize,
  onSelectRoom,
  onRetryRoom,
}) => {
  const sexyRows = applyFilterAndSort(
    items.filter((i) => i.provider === 'sexy'),
    filter,
    sortMode
  );
  const saRows = applyFilterAndSort(
    items.filter((i) => i.provider === 'sa'),
    filter,
    sortMode
  );

  const okRooms = items.filter((i) => i.httpStatus === 200 && i.nextStepLabel !== 'ERROR').length;
  const activeSignals = items.filter(
    (i) => i.nextStepLabel === 'PLAYER' || i.nextStepLabel === 'BANKER'
  ).length;
  const issueRooms = items.filter((i) => i.httpStatus >= 500 || i.httpStatus === 429 || i.hadFailPrefix).length;

  const circuitLabel =
    telemetry?.circuitState === 'open'
      ? `Circuit Open (${telemetry.circuitCooldownSec}s)`
      : telemetry?.circuitState === 'degraded'
      ? 'Degraded (มี Backoff บางห้อง)'
      : 'ปกติ (ไม่ติด Limit)';

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 flex items-center justify-between gap-3 text-sm text-rose-200">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            <span>ไม่สามารถเชื่อมต่อ Proxy ได้: {error}</span>
          </div>
        </div>
      )}

      {/* 4-Metric KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>ห้องที่ดึงข้อมูลสำเร็จ</span>
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono-tabular text-slate-100">
              {okRooms}/{items.length || 0}
            </span>
            <span className="text-xs text-slate-400 tabular-nums">
              สัญญาณพร้อมแทง {activeSignals} ห้อง
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>อัตราประหยัดโหลด (Cache Hit)</span>
            <Database className="w-3.5 h-3.5 text-sky-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono-tabular text-slate-100">
              {telemetry ? `${telemetry.cacheHitRatio}%` : '—'}
            </span>
            <span className="text-xs text-slate-400 tabular-nums">
              ยิงจริง {telemetry?.upstreamRpm ?? 0} req/นาที
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Latency เฉลี่ย / P95</span>
            <Gauge className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono-tabular text-slate-100">
              {telemetry ? `${telemetry.avgLatencyMs}ms` : '—'}
            </span>
            <span className="text-xs text-slate-400 tabular-nums">
              P95: {telemetry ? `${telemetry.p95LatencyMs}ms` : '—'}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0F172A] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>สถานะ Rate Limit & 5xx</span>
            <TrendingUp className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-sm font-semibold ${
                telemetry?.circuitState === 'open'
                  ? 'text-rose-400'
                  : telemetry?.totalHttp429
                  ? 'text-amber-400'
                  : 'text-emerald-400'
              }`}
            >
              {circuitLabel}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400 font-mono-tabular">
            429: {telemetry?.totalHttp429 ?? 0} · 5xx: {telemetry?.totalHttp5xx ?? 0} · ผิดปกติ: {issueRooms}
          </p>
        </div>
      </div>

      {/* Dual-Provider Tables */}
      <div
        className={`grid grid-cols-1 ${
          graphSize === 'sm' ? 'xl:grid-cols-2' : ''
        } gap-4 items-start`}
      >
        {selectedProviders.includes('sexy') && (
          <ProviderTable
            title="Sexy Baccarat"
            endpoint="get-result-sexy.php?room=<เลขห้อง>"
            rows={sexyRows}
            loading={loading}
            graphSize={graphSize}
            onSelectRoom={onSelectRoom}
            onRetryRoom={onRetryRoom}
          />
        )}

        {selectedProviders.includes('sa') && (
          <ProviderTable
            title="SA Gaming"
            endpoint="get-result02.php?room=<เลขห้อง>"
            rows={saRows}
            loading={loading}
            graphSize={graphSize}
            onSelectRoom={onSelectRoom}
            onRetryRoom={onRetryRoom}
          />
        )}
      </div>
    </div>
  );
};
