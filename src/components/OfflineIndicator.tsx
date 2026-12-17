import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/50 bg-[#0F172A]/95 px-3 py-2 text-xs font-medium text-amber-200 shadow-xl backdrop-blur-xs"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span>ออฟไลน์ — กำลังแสดงข้อมูลที่บันทึกไว้ชั่วคราว</span>
    </div>
  );
};
