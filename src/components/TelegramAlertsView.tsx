import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Info, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import type { ProviderId, TelegramMonitorConfig, TelegramMonitorStatus } from '../types';

export const TelegramAlertsView: React.FC = () => {
  const [status, setStatus] = useState<TelegramMonitorStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/telegram/status');
      if (res.ok) {
        const data = (await res.json()) as TelegramMonitorStatus;
        setStatus(data);
      }
    } catch {
      // Transient network interruption while server restarts; retry on next poll
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const timer = window.setInterval(() => void loadStatus(), 8000);
    return () => window.clearInterval(timer);
  }, [loadStatus]);

  const updateConfig = async (patch: Partial<TelegramMonitorConfig>) => {
    if (!status) return;
    setSaving(true);
    setFeedback(null);
    try {
      const next = { ...status.config, ...patch };
      const res = await fetch('/api/telegram/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (res.ok) {
        const updated = (await res.json()) as TelegramMonitorStatus;
        setStatus(updated);
        setFeedback({ ok: true, text: 'บันทึกการตั้งค่าแจ้งเตือนเบื้องหลังเรียบร้อยแล้ว' });
      }
    } catch {
      setFeedback({ ok: false, text: 'ไม่สามารถบันทึกการตั้งค่าได้' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestSend = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/telegram/test', { method: 'POST' });
      const data = (await res.json()) as {
        ok: boolean;
        error?: string | null;
        status: TelegramMonitorStatus;
      };
      setStatus(data.status);
      setFeedback({
        ok: data.ok,
        text: data.ok
          ? 'ส่งข้อความทดสอบไปที่ Telegram สำเร็จแล้ว'
          : data.error ?? 'ส่งข้อความไม่สำเร็จ',
      });
    } catch {
      setFeedback({ ok: false, text: 'เกิดข้อผิดพลาดในการเชื่อมต่อ Server' });
    } finally {
      setTesting(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="rounded-lg border border-slate-800 bg-[#0F172A] p-6 text-sm text-slate-400">
        กำลังโหลดสถานะการแจ้งเตือน Telegram...
      </div>
    );
  }

  const cfg = status?.config;
  const providerValue: 'both' | ProviderId =
    cfg && cfg.providers.length === 2 ? 'both' : cfg?.providers[0] ?? 'both';

  return (
    <div className="space-y-5">
      {/* Credentials Readiness + Instructions */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <Bell className="w-4 h-4 text-sky-400" />
              แจ้งเตือน Telegram อัตโนมัติบน Server (ทำงานแม้ปิดหน้าเว็บ)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              ระบบฝั่ง Server จะคอยดึงผลทุกห้องเบื้องหลังและยิงแจ้งเตือนเข้า Telegram ทันทีเมื่อพบสตรีค WIN/LOSS ติดต่อกัน{' '}
              <strong className="text-slate-200">{cfg?.minStreak ?? 6} ครั้งขึ้นไป</strong>{' '}
              (นับผลเสมอ <span className="font-mono-tabular text-slate-200">&quot;-&quot;</span> เป็น{' '}
              <strong className="text-rose-300">LOSS</strong> ด้วย และแจ้งซ้ำเมื่อเพิ่มเป็น{' '}
              {(cfg?.minStreak ?? 6) + 1}, {(cfg?.minStreak ?? 6) + 2}, ...)
            </p>
          </div>

          <button
            type="button"
            onClick={handleTestSend}
            disabled={testing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white whitespace-nowrap disabled:opacity-50"
          >
            <Send className={`w-3.5 h-3.5 ${testing ? 'animate-pulse' : ''}`} />
            {testing ? 'กำลังส่ง...' : 'ส่งข้อความทดสอบ Telegram'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="rounded border border-slate-800 bg-slate-900/50 p-3.5 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold">
              {status?.configured ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-emerald-300">เชื่อมต่อค่า Secrets ของ Telegram พร้อมแล้ว</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-amber-300">ยังไม่ได้ตั้งค่า Telegram Secrets บน Server</span>
                </>
              )}
            </div>
            <p className="text-slate-300 leading-relaxed">
              เพื่อความปลอดภัย ไม่ต้องกรอก Token หน้าเว็บ — ให้ตั้งค่า{' '}
              <span className="font-mono-tabular text-slate-100">TELEGRAM_BOT_TOKEN</span> และ{' '}
              <span className="font-mono-tabular text-slate-100">TELEGRAM_CHAT_ID</span> ในแผง{' '}
              <strong className="text-slate-100">Secrets</strong> (หรือไฟล์ environment ของ Server):
            </p>
            <ol className="list-decimal list-inside text-slate-400 space-y-0.5">
              <li>ทัก <span className="font-mono-tabular text-slate-300">@BotFather</span> เพื่อสร้างบอทและรับ Bot Token</li>
              <li>ทักบอทของคุณ 1 ครั้ง แล้วดู Chat ID จาก <span className="font-mono-tabular text-slate-300">@userinfobot</span></li>
              <li>เพิ่มทั้ง 2 ค่าลงใน Secrets แล้วรีสตาร์ท Server</li>
            </ol>
          </div>

          <div className="rounded border border-slate-800 bg-slate-900/50 p-3.5 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-sky-300">
              <Info className="w-4 h-4 shrink-0" />
              <span>เงื่อนไขการทำงานเมื่อปิดหน้าจอ</span>
            </div>
            <p className="text-slate-300 leading-relaxed">
              Worker ทำงานอยู่ใน Process ของ Server (<span className="font-mono-tabular">server.ts</span>){' '}
              จึงทำงานต่อได้แม้ปิดเบราว์เซอร์ ตราบใดที่ Server ยังเปิดทำงานอยู่
            </p>
            <p className="text-slate-400 leading-relaxed">
              ข้อควรทราบ: หากโฮสต์บน Cloud Run / Preview ที่พักตัวอัตโนมัติ (Scale-to-Zero) เมื่อไม่มีคนเปิดเว็บนานๆ Process อาจหยุดชั่วคราว แนะนำให้ใช้โฮสต์ที่รันต่อเนื่อง (เช่น VPS / PM2) หรือตั้ง Cron/Uptime Ping ยิง{' '}
              <span className="font-mono-tabular text-slate-300">/api/health</span> ทุก 5 นาที
            </p>
            <p className="text-[11px] font-mono-tabular text-slate-400 pt-0.5">
              สถานะ Worker:{' '}
              <span className={status?.workerRunning ? 'text-emerald-400' : 'text-slate-400'}>
                {status?.workerRunning ? 'กำลังทำงานเบื้องหลัง' : 'หยุดพักอยู่'}
              </span>{' '}
              · ตรวจล่าสุด:{' '}
              {status?.lastBackgroundPollAt
                ? new Date(status.lastBackgroundPollAt).toLocaleTimeString('th-TH', { hour12: false })
                : '—'}
            </p>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded border px-3 py-2 text-xs ${
              feedback.ok
                ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                : 'border-rose-500/40 bg-rose-950/30 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      {/* Monitor Rule Controls */}
      {cfg && (
        <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-100">
              เงื่อนไขการเฝ้าดูและเกณฑ์แจ้งเตือน
            </h3>
            <button
              type="button"
              disabled={saving}
              onClick={() => void updateConfig({ enabled: !cfg.enabled })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium whitespace-nowrap transition-colors ${
                cfg.enabled
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800/70 text-slate-300'
              }`}
            >
              {saving && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              {cfg.enabled ? 'เปิดทำงานเบื้องหลังอยู่ (คลิกเพื่อปิด)' : 'ปิดอยู่ (คลิกเพื่อเปิด)'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1 block">
              <span className="text-slate-400 block">เกณฑ์แจ้งเตือนขั้นต่ำ (ครั้งติดต่อกัน)</span>
              <select
                value={cfg.minStreak}
                onChange={(e) => void updateConfig({ minStreak: Number(e.target.value) })}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 font-mono-tabular"
              >
                {[4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>
                    ตั้งแต่ {n} ครั้งขึ้นไป (เช่น {n}, {n + 1}, {n + 2}...)
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-slate-400 block">สูตรที่ใช้ตรวจ</span>
              <select
                value={cfg.formula}
                onChange={(e) => void updateConfig({ formula: Number(e.target.value) })}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 font-mono-tabular"
              >
                {[1, 2, 3, 4, 5].map((f) => (
                  <option key={f} value={f}>
                    สูตร {f}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-slate-400 block">ค่ายที่เฝ้าดู</span>
              <select
                value={providerValue}
                onChange={(e) => {
                  const val = e.target.value as 'both' | ProviderId;
                  void updateConfig({ providers: val === 'both' ? ['sexy', 'sa'] : [val] });
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100"
              >
                <option value="both">ทั้ง 2 ค่าย (Sexy + SA)</option>
                <option value="sexy">เฉพาะ Sexy Baccarat</option>
                <option value="sa">เฉพาะ SA Gaming</option>
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-slate-400 block">ความถี่ตรวจเบื้องหลัง</span>
              <select
                value={cfg.intervalSec}
                onChange={(e) => void updateConfig({ intervalSec: Number(e.target.value) })}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 font-mono-tabular"
              >
                <option value={10}>ทุก 10 วินาที (แนะนำ)</option>
                <option value={15}>ทุก 15 วินาที (ประหยัดโหลด)</option>
                <option value={30}>ทุก 30 วินาที (เบาที่สุด)</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs pt-1">
            <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.notifyLoss}
                onChange={(e) => void updateConfig({ notifyLoss: e.target.checked })}
                className="rounded border-slate-700 bg-slate-900 accent-sky-500"
              />
              แจ้งเตือนเมื่อ <span className="text-rose-400 font-semibold">LOSS</span> (รวมเสมอ &quot;-&quot;) ติดต่อกันถึงเกณฑ์
            </label>

            <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.notifyWin}
                onChange={(e) => void updateConfig({ notifyWin: e.target.checked })}
                className="rounded border-slate-700 bg-slate-900 accent-sky-500"
              />
              แจ้งเตือนเมื่อ <span className="text-emerald-400 font-semibold">WIN</span> ติดต่อกันถึงเกณฑ์ (สลับฝั่งตาถัดไปให้แทงสวน)
            </label>
          </div>
        </section>
      )}

      {/* Alert Delivery Logs */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F172A] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 bg-[#111C33]/60 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">
            ประวัติการส่งแจ้งเตือน Telegram ({status?.recentAlerts.length ?? 0} รายการ)
          </h3>
          <span className="text-xs text-slate-400 font-mono-tabular">
            ห้องที่ค้างสตรีค &gt;= {cfg?.minStreak ?? 6} ตอนนี้: {status?.activeStreaks.length ?? 0} ห้อง
          </span>
        </div>

        {!status || status.recentAlerts.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-slate-400">
            ยังไม่มีประวัติการแจ้งเตือน (ระบบจะบันทึกทุกครั้งที่ยิงแจ้งเตือนจริงหรือกดทดสอบ)
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-900/40">
                  <th className="py-2.5 pl-4 pr-3 font-medium whitespace-nowrap">เวลา</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">ห้อง</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">เงื่อนไข</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">สถานะการส่ง</th>
                  <th className="py-2.5 pl-3 pr-4 font-medium whitespace-nowrap">ข้อความ / หมายเหตุ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {status.recentAlerts.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="py-2 pl-4 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString('th-TH', { hour12: false })}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-mono-tabular text-slate-200">
                      {log.provider === 'system'
                        ? 'ทดสอบระบบ'
                        : `${log.provider.toUpperCase()} #${String(log.room).padStart(2, '0')} (${log.tableLabel})`}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-mono-tabular">
                      {log.streakType === 'test' ? (
                        <span className="text-sky-400">TEST</span>
                      ) : log.streakType === 'win' ? (
                        <span className="text-emerald-400 font-semibold">
                          WIN {log.streakLength} ตา (สูตร {log.formula})
                        </span>
                      ) : (
                        <span className="text-rose-400 font-semibold">
                          LOSS {log.streakLength} ตา (สูตร {log.formula})
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {log.delivered ? (
                        <span className="text-emerald-400">ส่งสำเร็จ</span>
                      ) : (
                        <span className="text-rose-400">ล้มเหลว</span>
                      )}
                    </td>
                    <td className="py-2 pl-3 pr-4 text-slate-400 max-w-md truncate" title={log.messagePreview}>
                      {log.error ?? log.messagePreview.replace(/\n/g, ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
