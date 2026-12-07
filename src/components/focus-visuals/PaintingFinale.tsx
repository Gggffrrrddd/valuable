import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { getActivePaintingSrc } from "./ParticlePainting";

/** How long the finished painting stays up before the break starts. */
const AUTO_MS = 5000;

/**
 * End-of-session view for the Particle Painting visual: the finished artwork
 * alone, full screen, with one small close button. Closing it (or waiting
 * five seconds) starts the break — the session itself is already saved by
 * the time this mounts.
 */
export default function PaintingFinale({ onDone }: { onDone: () => void }) {
  const [src] = useState(() => getActivePaintingSrc());
  const doneRef = useRef(false);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone();
  };

  useEffect(() => {
    const timer = setTimeout(finish, AUTO_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[#05060a]">
      <img
        src={src}
        alt="Your finished painting"
        draggable={false}
        className="h-full w-full select-none object-contain"
      />

      {/* Caption near the bottom, deliberately faint over the artwork. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[12%] px-6 text-center">
        <span className="text-[10px] font-semibold lowercase tracking-[.5em] text-white/30 sm:text-xs">
          your masterpiece
        </span>
      </div>

      <button
        type="button"
        onClick={finish}
        aria-label="Close and start your break"
        title="Start your break"
        className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/70 backdrop-blur-md transition hover:bg-black/70 hover:text-white active:scale-95"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
