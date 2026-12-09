import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/**
 * Fixed-aspect landscape stage for the classic Water Jar (mobile
 * landscape-lock only) — same pattern as <HourglassStage>.
 *
 * The jar scene composition is authored in a fixed 1366×768 reference box
 * (≈ the desktop viewport it is tuned for) and contain-fit scaled into
 * whatever stage the sim provides (scale = min(stageW/1366, stageH/768)), so
 * the jar, water, rain and fish never stretch, crop or drift with the device.
 *
 * The letterbox around the stage is filled by the scene's own edge pixels
 * (sampled and stretched outward by JarVisual) and the sheen is continued
 * past the stage, so the stage joins the letterbox with no seam. No
 * outpainted asset is needed for this visual.
 *
 * Outside the locked context (desktop, or any non-jar theme) the wrapper
 * collapses to `display: contents`, leaving the existing layout unchanged
 * and the visual free to fill its feed box (full-bleed on desktop).
 */
export const JR_STAGE_W = 1366;
export const JR_STAGE_H = 768;
/** Mirrors the media query that applies the rotated `.mob-sim` landscape stage. */
export const JR_LOCKED_MEDIA = '(pointer: coarse) and (max-width: 1023.5px)';

function isLockedContext(): boolean {
  try {
    return window.matchMedia(JR_LOCKED_MEDIA).matches;
  } catch {
    return false;
  }
}

/**
 * True while the children are rendered inside the active fixed stage. The
 * visual gates its stage-only backdrop + edge dissolve on this value instead
 * of querying the DOM after mount, so the fade/fill is already part of the
 * first painted frame (same frame as the stage geometry below).
 */
const JarStageContext = createContext(false);

export function useJarStaged(): boolean {
  return useContext(JarStageContext);
}

export default function JarStage({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ left: number; top: number; scale: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    // The host is the visual box inside `.mob-sim`. clientWidth/clientHeight
    // are transform-unaware, so in the portrait sim they read the true
    // landscape stage rather than the rotated bounding box.
    // Layout effect: the stage must be measured and rendered before the first
    // paint, otherwise the frame before the measurement has no stage/backdrop.
    const host = el?.parentElement;
    if (!el || !host) return;

    const compute = () => {
      if (!enabled || !isLockedContext()) {
        setFit(null);
        return;
      }
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w < 1 || h < 1) {
        setFit(null);
        return;
      }
      const scale = Math.min(w / JR_STAGE_W, h / JR_STAGE_H);
      setFit({
        left: (w - JR_STAGE_W * scale) / 2,
        top: (h - JR_STAGE_H * scale) / 2,
        scale,
      });
    };

    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(host);
    window.addEventListener('resize', compute);
    window.addEventListener('orientationchange', compute);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', compute);
      window.removeEventListener('orientationchange', compute);
    };
  }, [enabled]);

  const active = enabled && fit !== null;

  return (
    <div
      ref={ref}
      className={active ? 'jr-stage' : 'contents'}
      style={
        active && fit
          ? { left: fit.left, top: fit.top, transform: `scale(${fit.scale})` }
          : undefined
      }
    >
      <JarStageContext.Provider value={active}>{children}</JarStageContext.Provider>
    </div>
  );
}
