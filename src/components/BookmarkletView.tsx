import React, { useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  GripHorizontal,
  Package,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { LobbyIngestStatus } from '../types';
import {
  buildBookmarkletFeederSource,
  buildBookmarkletFeederUri,
} from '../utils/lobbyFeederBuilder';

export type EmbeddedSaStage = 'trial' | 'hop' | 'game' | 'lobby';

interface BookmarkletViewProps {
  ingestStatus?: LobbyIngestStatus;
  embeddedLobbyUrl: string;
  externalLobbyUrl: string | null;
  iframeStage: EmbeddedSaStage;
  iframeLiveUrl: string | null;
  showSplitLobby: boolean;
  onResetToTrialPage: () => void;
  onForceGoToLobby: () => void;
  onSetLobbySession: (embeddedUrl: string, externalUrl: string | null) => void;
  onToggleSplitLobby: () => void;
  onRefreshData: () => void;
  onSwitchToOverview: () => void;
}

export const BookmarkletView: React.FC<BookmarkletViewProps> = ({
  ingestStatus,
  embeddedLobbyUrl,
  externalLobbyUrl,
  iframeStage,
  iframeLiveUrl,
  showSplitLobby,
  onResetToTrialPage,
  onForceGoToLobby,
  onSetLobbySession,
  onToggleSplitLobby,
  onRefreshData,
  onSwitchToOverview,
}) => {
  const defaultOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const [apiBase, setApiBase] = useState<string>(defaultOrigin);
  const [manualLobbyUrl, setManualLobbyUrl] = useState<string>('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<'uri' | 'js' | 'loader' | null>(null);
  const [clearing, setClearing] = useState<boolean>(false);

  const handleOpenManualUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualLobbyUrl.trim();
    if (!raw) return;
    setUrlError(null);
    try {
      if (raw.startsWith('/')) {
        onSetLobbySession(raw, null);
        setManualLobbyUrl('');
        return;
      }
      const u = new URL(raw);
      if (/\.labglobalplus\.com$/i.test(u.hostname) && u.pathname.startsWith('/rm')) {
        onSetLobbySession(`${u.pathname}${u.search}${u.hash}`, u.href);
      } else if (/sagaming\.com$/i.test(u.hostname)) {
        onSetLobbySession(`/sa-web${u.pathname}${u.search}${u.hash}`, u.href);
      } else {
        onSetLobbySession(`/sa-hop?url=${encodeURIComponent(u.href)}`, u.href);
      }
      setManualLobbyUrl('');
    } catch {
      setUrlError(
        'รูปแบบ URL ไม่ถูกต้อง (รองรับลิงก์ sagaming.com, ws2.labglobalplus.com/rm/... หรือลิงก์เปลี่ยนเส้นทาง)'
      );
    }
  };

  const handleClearIngested = async () => {
    setClearing(true);
    try {
      await fetch('/api/lobby/clear', { method: 'POST' });
      onRefreshData();
    } finally {
      setClearing(false);
    }
  };

  const cleanApiBase = (apiBase || defaultOrigin).trim().replace(/\/+$/, '');
  const bookmarkletSource = useMemo(
    () => buildBookmarkletFeederSource(cleanApiBase),
    [cleanApiBase]
  );
  const bookmarkletUri = useMemo(
    () => buildBookmarkletFeederUri(cleanApiBase),
    [cleanApiBase]
  );
  const loaderUri = useMemo(
    () =>
      `javascript:(()=>{var s=document.createElement('script');s.src='${cleanApiBase}/sa-lobby-feeder.js?v='+Date.now();document.body.appendChild(s);})();`,
    [cleanApiBase]
  );

  const handleCopy = async (text: string, mode: 'uri' | 'js' | 'loader') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 1800);
    }
  };

  const extDownloadUrl = `/api/extension/download.zip?apiBase=${encodeURIComponent(cleanApiBase)}`;

  const lastSyncStr = ingestStatus?.lastIngestedAt
    ? new Date(ingestStatus.lastIngestedAt).toLocaleTimeString('th-TH', { hour12: false })
    : '—';

  const sourceModeLabel =
    ingestStatus?.sourceMode === 'embedded'
      ? 'ฝังในเว็บ (SA Lobby)'
      : ingestStatus?.sourceMode === 'extension'
      ? 'Chrome Extension'
      : ingestStatus?.sourceMode === 'bookmarklet'
      ? 'Bookmarklet'
      : ingestStatus?.sourceMode === 'api'
      ? 'API Push'
      : '—';

  const stageGuideText =
    iframeStage === 'lobby'
      ? 'อยู่ที่ ws2.labglobalplus.com/rm/lobby แล้ว — ระบบกำลังดึงผลไพ่ เวลา และสถานะห้องส่งเข้าตารางอัตโนมัติ'
      : iframeStage === 'game'
      ? 'เข้ามาที่ /rm/game/901 แล้ว — ระบบกำลังสลับเข้าหน้า /rm/lobby (หรือกดปุ่ม "ไปหน้า Lobby ทันที")'
      : iframeStage === 'hop'
      ? 'กำลังวิ่งผ่านเว็บเปลี่ยนเส้นทางหลายขั้นไปยัง ws2.labglobalplus.com/rm/game/901...'
      : 'กำลังแสดงหน้าเว็บ sagaming.com/trial?game=baccarat จริงด้านล่าง — กรอก Captcha แล้วกดปุ่ม "ลองเดี๋ยวนี้" ได้เลย';

  return (
    <div className="space-y-4">
      {/* Section 1: Direct Embedded sagaming.com/trial?game=baccarat -> Multi-Hop -> /rm/game/901 -> /rm/lobby */}
      <section className="rounded-lg border border-cyan-500/40 bg-[#0F172A] p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-cyan-400" />
              <h2 className="text-base font-bold text-slate-100">
                SA Gaming Live Lobby
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              แสดงหน้าเว็บ <span className="font-mono-tabular text-slate-200">sagaming.com/trial?game=baccarat</span>{' '}
              โดยตรง เมื่อกรอก Captcha และกด <strong className="text-slate-200">ลองเดี๋ยวนี้</strong> ระบบจะตามลิงก์เปลี่ยนเส้นทางหลายเว็บจนถึง{' '}
              <span className="font-mono-tabular text-cyan-300">/rm/game/901</span> แล้วเข้า{' '}
              <span className="font-mono-tabular text-emerald-300">/rm/lobby</span> พร้อมดึงข้อมูลเข้าตารางให้อัตโนมัติ
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onResetToTrialPage}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              โหลด sagaming.com/trial ใหม่
            </button>

            {(iframeStage === 'game' || (iframeLiveUrl && iframeLiveUrl.includes('/rm/game'))) && (
              <button
                type="button"
                onClick={onForceGoToLobby}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-xs font-bold text-slate-950 transition-colors"
              >
                <ArrowRightCircle className="w-3.5 h-3.5" />
                ไปหน้า Lobby (/rm/lobby) ทันที
              </button>
            )}

            <button
              type="button"
              onClick={onSwitchToOverview}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors"
            >
              ไปดูตารางผลไพ่
            </button>
          </div>
        </div>

        {/* Live Ingestion Status Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          <div className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
            <span className="text-[11px] text-slate-400 block">สถานะการส่งข้อมูล</span>
            {ingestStatus?.connected ? (
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-400 mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                กำลังรับข้อมูลสด
              </span>
            ) : ingestStatus?.lastIngestedAt ? (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-400 mt-0.5">
                <ShieldAlert className="w-3.5 h-3.5" />
                ขาดการอัปเดต ({ingestStatus.ageSec}s)
              </span>
            ) : (
              <span className="text-slate-400 mt-0.5 block">รอเข้าหน้า Lobby</span>
            )}
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
            <span className="text-[11px] text-slate-400 block">จำนวนห้องที่ดึงได้</span>
            <strong className="font-mono-tabular text-sm text-cyan-300 mt-0.5 block">
              {ingestStatus?.totalTables ?? 0} ห้อง
            </strong>
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
            <span className="text-[11px] text-slate-400 block">แหล่งข้อมูล</span>
            <strong className="text-slate-200 mt-0.5 block">{sourceModeLabel}</strong>
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
            <span className="text-[11px] text-slate-400 block">อัปเดตล่าสุด</span>
            <strong className="font-mono-tabular text-slate-200 mt-0.5 block">
              {lastSyncStr}
            </strong>
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2 flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] text-slate-400 block">รับข้อมูลแล้ว</span>
              <strong className="font-mono-tabular text-slate-200 mt-0.5 block">
                {ingestStatus?.pushCount ?? 0} ครั้ง
              </strong>
            </div>
            {(ingestStatus?.totalTables ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => void handleClearIngested()}
                disabled={clearing}
                title="ล้างข้อมูลห้องที่ค้างอยู่"
                className="p-1.5 rounded border border-slate-700 bg-slate-900 hover:bg-rose-950/50 hover:border-rose-500/40 text-slate-400 hover:text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Stage Status Banner */}
        <div
          className={`rounded-md border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
            iframeStage === 'lobby'
              ? 'border-emerald-500/40 bg-emerald-950/25 text-emerald-200'
              : iframeStage === 'game' || iframeStage === 'hop'
              ? 'border-amber-500/40 bg-amber-950/25 text-amber-200'
              : 'border-cyan-500/35 bg-cyan-950/20 text-cyan-200'
          }`}
        >
          <span>{stageGuideText}</span>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-[11px] font-mono-tabular text-slate-400 max-w-[320px] truncate">
              {iframeLiveUrl || embeddedLobbyUrl}
            </span>
            {externalLobbyUrl && (
              <a
                href={externalLobbyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
              >
                <ExternalLink className="w-3 h-3" />
                เปิดแยกแท็บ
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Embedded Iframe Slot Marker (App.tsx renders the persistent iframe right here when this tab is active) */}
      <div id="siri-embedded-lobby-slot" />
    </div>
  );
};
