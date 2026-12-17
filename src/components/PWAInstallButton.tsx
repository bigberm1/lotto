import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="ติดตั้งแอปลงบนอุปกรณ์"
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700/80 bg-slate-800/80 hover:bg-slate-700/80 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors"
      >
        <Download className="w-3.5 h-3.5 text-sky-400" />
        <span className="hidden sm:inline">ติดตั้งแอป</span>
        <span className="sm:hidden">ติดตั้ง</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="วิธีติดตั้งแอปบน iOS"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700/80 bg-slate-800/80 hover:bg-slate-700/80 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-sky-400" />
          <span>ติดตั้งแอป</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-xl border border-slate-700/80 bg-[#0F172A] p-5 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-100">
                  ติดตั้งแอปบน iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="ปิด"
                  className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800/70"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-slate-300 space-y-2 leading-relaxed">
                <li className="flex items-center gap-1.5 flex-wrap">
                  <span>1. แตะปุ่ม</span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-sky-300 font-medium">
                    <Share className="w-3 h-3" />
                    แชร์ (Share)
                  </span>
                  <span>บนแถบเครื่องมือ Safari</span>
                </li>
                <li>
                  2. เลื่อนลงแล้วแตะ{' '}
                  <strong className="text-slate-100">เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)</strong>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 py-2 text-xs font-medium text-slate-200 transition-colors"
              >
                ปิด
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
