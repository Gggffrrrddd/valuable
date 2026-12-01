import { useEffect, useRef } from 'react';
import { getActivePalette } from './ParticlePainting';

/**
 * Dust in the letterbox around the Particle Painting stage.
 *
 * Same dots as the ones inside the stage: same radius curve, same alpha
 * spread, same per-painting palette, same on-screen density. The difference is
 * that these stay put — they are spawned inside the visible band only, never
 * beyond the screen edge, and never wrap, so nothing ever appears to fly in
 * from outside the display. Their only motion is the same alpha fade the
 * in-stage dots have: each one breathes in and out on its own phase.
 *
 * Nothing here touches the painting mask or the in-stage field.
 * Mounts only in the landscape-locked stage; desktop draws nothing.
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

interface Dust {
  x: number; y: number;
  r: number;
  ba: number;
  cr: number; cg: number; cb: number;
  age: number;
  pulse: number;
  speed: number;
}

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

    let dust: Dust[] = [];
    let raf = 0;
    let W = 0, H = 0, rect: Rect = { sx: 0, sy: 0, sw: 0, sh: 0 };
    let fadeFrames = 1;

    const build = () => {
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      if (W < 1 || H < 1) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rect = stageRect(W, H);

      // Stage space → screen space, plus the same coarse-pointer boost the
      // in-stage dots get, so sizes match to the pixel.
      const k = 1.35 * (rect.sw / STAGE_W);
      // Screen-space density of the in-stage field: 1,200 dots over the
      // stage's on-screen box — the letterbox then reads equally thick.
      const density = COUNT_DESKTOP / (rect.sw * rect.sh);
      const surround = Math.max(0, W * H - rect.sw * rect.sh);
      const n = Math.min(MAX_DOTS, Math.round(surround * density));
      // Fade envelope: the same ~0.02 rad/frame the in-stage dots breathe at.
      fadeFrames = Math.max(1, (Math.PI * 2) / 0.02);

      const pal = getActivePalette();
      dust = [];
      let guard = 0;
      while (dust.length < n && guard < n * 24) {
        guard++;
        // Rejection sample strictly inside the visible band: dots are born
        // where they will stay, never off-screen.
        const x = rng(0, W);
        const y = rng(0, H);
        if (!outside(x, y, rect)) continue;

        const s = Math.pow(Math.random(), 1.5);
        const tier = s > 0.62 ? pal.deep : pal.bright;
        const [cr, cg, cb] = tier[Math.floor(Math.random() * tier.length)];
        dust.push({
          x, y,
          r: (0.9 + 1.5 * s) * k,
          ba: 0.22 + 0.35 * s + 0.2 * Math.random(),
          cr, cg, cb,
          // start somewhere in its own cycle so the band never pops in
          age: Math.random() * fadeFrames,
          pulse: rng(0, Math.PI * 2),
          speed: rng(0.6, 1.4),
        });
      }
    };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!W || !H) return;
      ctx.clearRect(0, 0, W, H);
      for (let i = 0; i < dust.length; i++) {
        const d = dust[i];
        d.age += d.speed;
        // identical fade to the in-stage dust
        const a = d.ba * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(d.age * 0.02 + d.pulse)));
        if (a <= 0.01) continue;
        ctx.globalAlpha = a;
        ctx.fillStyle = `rgb(${d.cr},${d.cg},${d.cb})`;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    build();
    raf = requestAnimationFrame(frame);
    const ro = new ResizeObserver(build);
    ro.observe(canvas);
    window.addEventListener('resize', build);
    window.addEventListener('orientationchange', build);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', build);
      window.removeEventListener('orientationchange', build);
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
