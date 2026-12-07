import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { X } from "lucide-react";
import { getActivePaintingSrc } from "./ParticlePainting";

/** How long the finished painting stays up before the break starts. */
const AUTO_MS = 5000;

/**
 * End-of-session view for the Particle Painting visual: the finished artwork
 * alone, filling the whole screen, with one small close button. Closing it
 * (or waiting five seconds) starts the break — the session itself is already
 * saved by the time this mounts.
 */
export default function PaintingFinale({ onDone }: { onDone: () => void }) {
  const [src] = useState(() => getActivePaintingSrc());
  // A painting that never loads leaves the screen black; drop the cover so
  // the break still arrives instead of hanging on an empty frame.
  const [failed, setFailed] = useState(false);
  const doneRef = useRef(false);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone();
  };

  const handleError = (e: SyntheticEvent<HTMLImageElement>) => {
    // ParticlePainting usually warms this file already, so a failure here is
    // real (offline / missing asset).
    console.warn("[particle-painting] finale image failed to load:", e);
    setFailed(true);
    finish();
  };

  useEffect(() => {
    const timer = setTimeout(finish, AUTO_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (failed) return null;

  return (
    // Full screen cover: no padding, no letterboxing. "fill" keeps the whole
    // screen covered while never distorting the artwork.
    <div className="fixed inset-0 z-[80] overflow-hidden bg-[#05060a]">
      <img
        src={src}
        alt="Your finished painting"
        draggable={false}
        onError={handleError}
        className="absolute inset-0 h-full w-full select-none object-fill"
      />

      {/* Caption low on the screen, deliberately faint over the artwork. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[6%] px-6 text-center">
        <span className="text-[10px] font-semibold lowercase tracking-[.5em] text-white/30 sm:text-xs">
          your masterpiece
        </span>
      </div>

      <button
        type="button"
        onClick={finish}
        aria-label="Close and start your break"
        title="Start your break"
        className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/70 backdrop-blur-md transition hover:bg-black/70 hover:text-white active:scale-95"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
