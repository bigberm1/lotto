import React, { useState } from 'react';
import type { RequestLogEntry } from '../types';

interface RequestLogsViewProps {
  logs: RequestLogEntry[];
}

export const RequestLogsView: React.FC<RequestLogsViewProps> = ({ logs }) => {
  const [filterKind, setFilterKind] = useState<'all' | 'live' | 'error'>('all');

  const filtered = logs.filter((entry) => {
    if (filterKind === 'live') return !entry.cacheHit;
    if (filterKind === 'error') return entry.httpStatus >= 400 || entry.stale;
    return true;
  });

  return (
    <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-[#111C33]/60">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">
            บันทึกการเรียก API ล่าสุด ({filtered.length} รายการ)
          </h2>
          <p className="text-xs text-slate-400">
            แสดงทั้งรายการที่ยิงไปที่ siriapi.com จริงและรายการที่ตอบกลับจาก Cache ภายใน Server
          </p>
        </div>

        <div className="inline-flex rounded border border-slate-700/80 bg-slate-900/70 p-0.5 text-xs">
          {(
            [
              { id: 'all', label: 'ทั้งหมด' },
              { id: 'live', label: 'ยิง Upstream จริง' },
              { id: 'error', label: 'เฉพาะ Error / Stale' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilterKind(opt.id)}
              className={`px-2.5 py-1 rounded-xs transition-colors whitespace-nowrap ${
                filterKind === opt.id
                  ? 'bg-slate-700 text-slate-100 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-slate-400">
          ยังไม่มีบันทึก Request ที่ตรงกับเงื่อนไข
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/40">
                <th className="py-2.5 pl-4 pr-3 font-medium whitespace-nowrap">เวลา</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">ค่าย</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">Endpoint / ห้อง</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">HTTP</th>
                <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">เวลาตอบกลับ</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">แหล่งข้อมูล</th>
                <th className="py-2.5 pl-3 pr-4 font-medium whitespace-nowrap">หมายเหตุ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.map((log) => {
                const timeStr = new Date(log.timestamp).toLocaleTimeString('th-TH', {
                  hour12: false,
                });
                const endpoint =
                  log.kind === 'result'
                    ? log.provider === 'sexy'
                      ? 'get-result-sexy.php'
                      : 'get-result02.php'
                    : log.provider === 'sexy'
                    ? 'get-sexy.php'
                    : 'get-sagame.php';

                return (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="py-2 pl-4 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {timeStr}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-medium text-slate-200 uppercase">
                      {log.provider}
                    </td>
                    <td className="py-2 px-3 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {endpoint}?room={log.room}
                    </td>
                    <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">
                      <span
                        className={
                          log.httpStatus >= 500 || log.httpStatus === 429
                            ? 'text-rose-400 font-semibold'
                            : 'text-emerald-400'
                        }
                      >
                        {log.httpStatus}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                      {log.cacheHit ? '0ms' : `${log.latencyMs}ms`}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className={log.cacheHit ? 'text-sky-400' : 'text-slate-300'}>
                        {log.cacheHit ? (log.stale ? 'Cache (Stale)' : 'TTL Cache') : 'Live Upstream'}
                      </span>
                    </td>
                    <td className="py-2 pl-3 pr-4 text-slate-400 max-w-xs truncate">{log.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
