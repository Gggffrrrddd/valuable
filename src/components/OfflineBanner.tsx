import { useEffect, useState } from "react";
import { useImmersiveUiActive } from "@/lib/immersiveUi";

const OFFLINE_MESSAGE =
  "You're offline. Your focus sessions are saved and will sync when you reconnect.";

function readOnline(): boolean {
  try {
    return typeof navigator === "undefined" ? true : navigator.onLine !== false;
  } catch {
    return true;
  }
}

/**
 * Offline notice. Fixed at the top edge, never over the bottom nav, and
 * pointer-events-none so it can never swallow a tap. Hidden while a rotated
 * full-screen stage owns the display.
 */
export default function OfflineBanner() {
  const [online, setOnline] = useState(readOnline);
  const immersive = useImmersiveUiActive();

  useEffect(() => {
    const sync = () => setOnline(readOnline());
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  if (online || immersive) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-[70] flex justify-center px-3 pt-2"
      aria-live="polite"
    >
      <div className="max-w-xl rounded-full border border-white/10 bg-[#171a16]/95 px-4 py-1.5 text-center text-[11px] font-semibold leading-4 text-stone-200 shadow-[0_12px_30px_rgba(0,0,0,.45)] backdrop-blur-xl">
        {OFFLINE_MESSAGE}
      </div>
    </div>
  );
}
