import { useEffect, useRef } from 'react';
import { getActivePalette } from './ParticlePainting';

/**
 * Static dust in the letterbox around the Particle Painting stage.
 *
 * Same dots as the ones inside the stage — same size, same alpha spread, same
 * palette, same apparent density — just painted and left alone. No motion, no
 * timers, no canvas loop: it draws on mount, on resize and when the stage
 * remounts. It never touches the painting mask or the in-stage field.
 *
 * Only mounts in the landscape-locked stage; desktop draws nothing.
 */

const STAGE_W = 1366;
const STAGE_H = 768;
/** The in-stage field's own count, used to reproduce its screen density. */
const COUNT_DESKTOP = 1200;
const MAX_DOTS = 900;
const LOCKED_MEDIA = '(pointer: coarse) and (max-width: 1023.5px)';

const rng = (a: number, b: number) => a + Math.random() * (b - a);

function locked(): boolean {
  try {
    return window.matchMedia(LOCKED_MEDIA).matches;
  } catch {
    return false;
  }
}

interface Rect { sx: number; sy: number; sw: number; sh: number }

/** Same contain-fit BladeStage uses, in this canvas's untransformed space. */
function stageRect(W: number, H: number): Rect {
  const scale = Math.min(W / STAGE_W, H / STAGE_H);
  const sw = STAGE_W * scale;
  const sh = STAGE_H * scale;
  return { sx: (W - sw) / 2, sy: (H - sh) / 2, sw, sh };
}

function outside(x: number, y: number, r: Rect): boolean {
  return x < r.sx || x > r.sx + r.sw || y < r.sy || y > r.sy + r.sh;
}

export default function AmbientParticles({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active || !locked()) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;

    const paint = () => {
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (W < 1 || H < 1) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const rect = stageRect(W, H);
      // Stage space → screen space, plus the same coarse-pointer boost the
      // in-stage dots get, so the size matches to the pixel.
      const k = 1.35 * (rect.sw / STAGE_W);
      // Screen-space density of the in-stage field: 1,200 dots over the
      // stage's on-screen box — the letterbox then reads equally thick.
      const density = COUNT_DESKTOP / (rect.sw * rect.sh);
      const surround = Math.max(0, W * H - rect.sw * rect.sh);
      const n = Math.min(MAX_DOTS, Math.round(surround * density));
      if (n <= 0) return;

      const pal = getActivePalette();
      for (let i = 0; i < n; i++) {
        let x = 0, y = 0;
        for (let t = 0; t < 16; t++) {
          x = rng(0, W);
          y = rng(0, H);
          if (outside(x, y, rect)) break;
        }
        if (!outside(x, y, rect)) continue;

        const s = Math.pow(Math.random(), 1.5);
        const tier = s > 0.62 ? pal.deep : pal.bright;
        const [cr, cg, cb] = tier[Math.floor(Math.random() * tier.length)];
        const a = 0.22 + 0.35 * s + 0.2 * Math.random();

        ctx.globalAlpha = a;
        ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
        ctx.beginPath();
        ctx.arc(x, y, (0.9 + 1.5 * s) * k, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    // One frame of delay: the stage's own mount effect has to pick the
    // painting before the palette is known for certain.
    raf = requestAnimationFrame(paint);
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    window.addEventListener('resize', paint);
    window.addEventListener('orientationchange', paint);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', paint);
      window.removeEventListener('orientationchange', paint);
    };
  }, [active]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full"
      style={{ zIndex: 5 }}
      aria-hidden="true"
    />
  );
}
