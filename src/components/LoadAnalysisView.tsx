import React, { useState } from 'react';
import { AlertOctagon, CheckCircle2, RotateCcw, Server, ShieldCheck, Sliders } from 'lucide-react';
import type { TelemetrySnapshot } from '../types';

interface LoadAnalysisViewProps {
  telemetry: TelemetrySnapshot | null;
  onResetCache: () => Promise<void>;
  resetting: boolean;
}

export const LoadAnalysisView: React.FC<LoadAnalysisViewProps> = ({
  telemetry,
  onResetCache,
  resetting,
}) => {
  const [simUsers, setSimUsers] = useState(5);
  const [simIntervalSec, setSimIntervalSec] = useState(5);
  const [simRooms, setSimRooms] = useState(14);
  const [simIncludeHistory, setSimIncludeHistory] = useState(false);

  // Original HTML bursts 28 requests every 6s per tab (both result + history endpoints across 14 rooms)
  const originalPerTabRpm = Math.round(((14 * 2) / 6) * 60); // 280 RPM per tab
  const directRequestsPerCycle = simRooms * 2 * (simIncludeHistory ? 2 : 1);
  const directRpm = Math.round((simUsers * directRequestsPerCycle * 60) / simIntervalSec);

  // With TTL Cache + Single-Flight proxy, upstream requests per minute cap to at most 1 batch per TTL/interval regardless of user count
  const effectiveCycleSec = Math.max(simIntervalSec, 5);
  const proxyUpstreamRpm = Math.round((simRooms * 2 * 60) / effectiveCycleSec);
  const savedPct = directRpm > 0 ? Math.max(0, Math.round(((directRpm - proxyUpstreamRpm) / directRpm) * 100)) : 0;

  const riskLevel =
    proxyUpstreamRpm > 500
      ? { label: 'เสี่ยงสูง (อาจเกิด 5xx / IP Block)', color: 'text-rose-400' }
      : proxyUpstreamRpm > 250
      ? { label: 'ปานกลาง (ควรเพิ่ม Interval >= 10s)', color: 'text-amber-400' }
      : { label: 'ปลอดภัย (อยู่ในเกณฑ์เสถียร)', color: 'text-emerald-400' };

  return (
    <div className="space-y-5">
      {/* Executive Answer Card */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              ผลการตรวจสอบ: การดึงข้อมูลบ่อยจะติด Rate Limit หรือทำ Server ล่มหรือไม่?
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              สรุปจากการทดสอบยิง Request จริงไปยัง https://siriapi.com/sagame/ และวิเคราะห์โค้ดหน้าเว็บต้นฉบับ
            </p>
          </div>
          <button
            type="button"
            onClick={onResetCache}
            disabled={resetting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200 whitespace-nowrap disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
            ล้าง Cache & รีเซ็ต Backoff
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs leading-relaxed">
          <div className="rounded border border-slate-800 bg-slate-900/50 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-sky-400">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              1. การป้องกัน Origin / CORS
            </div>
            <p className="text-slate-300">
              API ปลายทางตรวจ <span className="font-mono-tabular text-slate-100">Origin</span> และ{' '}
              <span className="font-mono-tabular text-slate-100">Referer</span> หากเบราว์เซอร์เรียกตรงจะติด CORS และได้คำว่า{' '}
              <span className="font-mono-tabular text-amber-300">"404 จ้า"</span> จึงต้องดึงผ่าน Server Proxy ของแอปนี้
            </p>
          </div>

          <div className="rounded border border-slate-800 bg-slate-900/50 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-amber-400">
              <AlertOctagon className="w-4 h-4 shrink-0" />
              2. พบความเปราะบางบน Server จริง
            </div>
            <p className="text-slate-300">
              ปลายทางใช้ <span className="font-mono-tabular text-slate-100">nginx/1.18.0 + PHP</span> ไม่ส่ง Header{' '}
              <span className="font-mono-tabular">X-RateLimit-*</span> แต่พบ{' '}
              <span className="text-rose-400 font-medium">HTTP 500 (Empty Body)</span> ที่ SA ห้อง 3 และข้อความ{' '}
              <span className="font-mono-tabular text-amber-300">"Fail  :"</span> นำหน้า JSON ใน SA ห้อง 9–14
            </p>
          </div>

          <div className="rounded border border-slate-800 bg-slate-900/50 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              3. ความเสี่ยง Server ล่มเมื่อยิงบ่อย
            </div>
            <p className="text-slate-300">
              โค้ดต้นฉบับยิงพร้อมกัน ~28 req ทุก 6 วินาที ({originalPerTabRpm} req/นาที/แท็บ) ซึ่งทำให้ PHP-FPM ทำงานหนักได้ง่าย
              ระบบนี้จึงใส่ <strong className="text-slate-100">คิวหน่วง 90ms + TTL Cache + Backoff + Circuit Breaker</strong> ไว้ป้องกันแล้ว
            </p>
          </div>
        </div>
      </section>

      {/* Live Proxy Telemetry & Interactive Load Calculator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Server className="w-4 h-4 text-sky-400" />
              สถิติการทำงานของ Proxy ปัจจุบัน
            </h3>
            <span className="text-xs font-mono-tabular text-slate-400">
              {telemetry?.upstreamServer ?? 'nginx/1.18.0 (Ubuntu)'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded border border-slate-800 bg-slate-900/40 p-3">
              <span className="text-slate-400 block">Client Requests</span>
              <span className="text-lg font-semibold font-mono-tabular text-slate-100 mt-0.5 block">
                {telemetry?.totalClientRequests ?? 0}
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-3">
              <span className="text-slate-400 block">ยิง Upstream จริง</span>
              <span className="text-lg font-semibold font-mono-tabular text-sky-400 mt-0.5 block">
                {telemetry?.totalUpstreamRequests ?? 0}
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-3">
              <span className="text-slate-400 block">Cache Hits</span>
              <span className="text-lg font-semibold font-mono-tabular text-emerald-400 mt-0.5 block">
                {telemetry?.totalCacheHits ?? 0} ({telemetry?.cacheHitRatio ?? 0}%)
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-3">
              <span className="text-slate-400 block">HTTP 200 / 429 / 5xx</span>
              <span className="text-sm font-semibold font-mono-tabular text-slate-200 mt-1 block">
                {telemetry?.totalHttp200 ?? 0} / {telemetry?.totalHttp429 ?? 0} / {telemetry?.totalHttp5xx ?? 0}
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-3">
              <span className="text-slate-400 block">Malformed / Timeout</span>
              <span className="text-sm font-semibold font-mono-tabular text-amber-300 mt-1 block">
                {telemetry?.totalMalformed ?? 0} / {telemetry?.totalTimeouts ?? 0}
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/40 p-3">
              <span className="text-slate-400 block">คิว & Concurrency</span>
              <span className="text-sm font-semibold font-mono-tabular text-slate-200 mt-1 block">
                {telemetry?.activeUpstream ?? 0}/{telemetry?.maxConcurrentUpstream ?? 3} (คิว {telemetry?.queuedRequests ?? 0})
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <h4 className="text-xs font-semibold text-slate-300">
              ห้องที่ถูกพักชั่วคราวด้วย Exponential Backoff ({telemetry?.activeBackoffRooms.length ?? 0})
            </h4>
            {telemetry && telemetry.activeBackoffRooms.length > 0 ? (
              <div className="rounded border border-slate-800 divide-y divide-slate-800/70 text-xs">
                {telemetry.activeBackoffRooms.map((b) => (
                  <div key={b.key} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono-tabular text-amber-300 font-medium">{b.key}</span>
                      <span className="text-slate-400 ml-2">{b.lastError}</span>
                    </div>
                    <span className="font-mono-tabular text-slate-300 whitespace-nowrap">
                      รอ {b.cooldownSec}s (พลาด {b.failures}x)
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">ไม่มีห้องที่ติด Backoff ในขณะนี้</p>
            )}
          </div>
        </section>

        {/* Interactive Load Estimator */}
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-400" />
              จำลองโหลด Request (เทียบหน้าเว็บเดิม vs Proxy)
            </h3>
            <span className={`text-xs font-semibold ${riskLevel.color}`}>{riskLevel.label}</span>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <div className="flex justify-between mb-1">
                <span className="text-slate-300">จำนวนผู้ใช้ / แท็บที่เปิดพร้อมกัน</span>
                <span className="font-mono-tabular text-slate-100 font-semibold">{simUsers} แท็บ</span>
              </div>
              <input
                type="range"
                min={1}
                max={30}
                value={simUsers}
                onChange={(e) => setSimUsers(Number(e.target.value))}
                className="w-full accent-sky-500"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span className="text-slate-300">ความถี่ในการดึงข้อมูลอัตโนมัติ (Polling Interval)</span>
                <span className="font-mono-tabular text-slate-100 font-semibold">ทุก {simIntervalSec} วินาที</span>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                value={simIntervalSec}
                onChange={(e) => setSimIntervalSec(Number(e.target.value))}
                className="w-full accent-sky-500"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span className="text-slate-300">จำนวนห้องต่อค่าย (Sexy + SA)</span>
                <span className="font-mono-tabular text-slate-100 font-semibold">{simRooms} ห้อง/ค่าย</span>
              </div>
              <input
                type="range"
                min={1}
                max={14}
                value={simRooms}
                onChange={(e) => setSimRooms(Number(e.target.value))}
                className="w-full accent-sky-500"
              />
            </div>

            <label className="flex items-center gap-2 text-slate-300 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={simIncludeHistory}
                onChange={(e) => setSimIncludeHistory(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900 accent-sky-500"
              />
              รวมการดึงเค้าไพ่ (get-sexy.php / get-sagame.php) แบบหน้าเว็บเดิมด้วย
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-slate-800/80">
            <div className="rounded border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-[11px] text-slate-400 block">ยิงตรงแบบเดิม</span>
              <span className="text-base font-semibold font-mono-tabular text-rose-400 mt-0.5 block">
                {directRpm.toLocaleString()} rpm
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-[11px] text-slate-400 block">ผ่าน Proxy + Cache</span>
              <span className="text-base font-semibold font-mono-tabular text-emerald-400 mt-0.5 block">
                {proxyUpstreamRpm.toLocaleString()} rpm
              </span>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/50 p-3">
              <span className="text-[11px] text-slate-400 block">ลดภาระ Server ได้</span>
              <span className="text-base font-semibold font-mono-tabular text-sky-400 mt-0.5 block">
                {savedPct}%
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
