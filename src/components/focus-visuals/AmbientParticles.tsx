import { useEffect, useRef } from 'react';
import { getActivePalette } from './ParticlePainting';

/**
 * Dust in the letterbox around the Particle Painting stage.
 *
 * Same dots as the ones inside the stage — same radius curve, same alpha
 * spread, same per-painting palette, same on-screen density — and the same
 * slow drift with its breathing fade. The difference is containment: dots are
 * born inside the visible band, and they bounce off the screen edge and off
 * the stage box instead of wrapping, so nothing ever appears to fly in from
 * outside the display, and none of them ever drift over the painting.
 *
 * Purely decorative: no stamping, no mask writes, the in-stage field is
 * untouched. Mounts only in the landscape-locked stage; desktop draws nothing.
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
  vx: number; vy: number;
  r: number;
  ba: number;
  cr: number; cg: number; cb: number;
  age: number;
  pulse: number;
  wobX: number; wobY: number;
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
    let last = 0;
    let W = 0, H = 0, k = 1, rect: Rect = { sx: 0, sy: 0, sw: 0, sh: 0 };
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
      k = 1.35 * (rect.sw / STAGE_W);
      // Screen-space density of the in-stage field: 1,200 dots over the
      // stage's on-screen box — the letterbox then reads equally thick.
      const density = COUNT_DESKTOP / (rect.sw * rect.sh);
      const surround = Math.max(0, W * H - rect.sw * rect.sh);
      const n = Math.min(MAX_DOTS, Math.round(surround * density));
      // Fade envelope: the same 0.02 rad/frame the in-stage dots breathe at.
      fadeFrames = Math.max(1, (Math.PI * 2) / 0.02);

      const pal = getActivePalette();
      dust = [];
      let guard = 0;
      while (dust.length < n && guard < n * 24) {
        guard++;
        // Born strictly inside the visible band — never off-screen.
        const x = rng(0, W);
        const y = rng(0, H);
        if (!outside(x, y, rect)) continue;

        const s = Math.pow(Math.random(), 1.5);
        const tier = s > 0.62 ? pal.deep : pal.bright;
        const [cr, cg, cb] = tier[Math.floor(Math.random() * tier.length)];
        dust.push({
          x, y,
          // same ambient walk as the in-stage dots, scaled to screen space
          vx: rng(-0.25, 0.25) * k,
          vy: rng(-0.18, 0.1) * k,
          r: (0.9 + 1.5 * s) * k,
          ba: 0.22 + 0.35 * s + 0.2 * Math.random(),
          cr, cg, cb,
          age: Math.random() * fadeFrames,
          pulse: rng(0, Math.PI * 2),
          wobX: rng(0.006, 0.018),
          wobY: rng(0.005, 0.014),
          speed: rng(0.6, 1.4),
        });
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!W || !H) return;
      const dt = last ? Math.min(3, Math.max(0.2, (now - last) / 16.67)) : 1;
      last = now;

      ctx.clearRect(0, 0, W, H);
      const pad = Math.max(1, 2 * k);
      const r = rect;

      for (let i = 0; i < dust.length; i++) {
        const d = dust[i];
        d.age += dt;
        const sin1 = Math.sin(d.age * d.wobX + d.pulse);
        const cos1 = Math.cos(d.age * d.wobY + d.pulse);

        // identical walk to the in-stage ambient dots
        d.x += (d.vx + sin1 * 0.15 * k) * d.speed * dt;
        d.y += (d.vy + cos1 * 0.10 * k) * d.speed * dt;

        // Bounce off the screen edge — never wrap, so no dot teleports in
        // from outside the display.
        if (d.x < pad) { d.x = pad; d.vx = Math.abs(d.vx); }
        if (d.x > W - pad) { d.x = W - pad; d.vx = -Math.abs(d.vx); }
        if (d.y < pad) { d.y = pad; d.vy = Math.abs(d.vy); }
        if (d.y > H - pad) { d.y = H - pad; d.vy = -Math.abs(d.vy); }

        // Bounce off the stage box too: deflect out along the nearest face so
        // the dots glide around the canvas instead of crossing it.
        const l = d.x - r.sx, rr = r.sx + r.sw - d.x;
        const t = d.y - r.sy, b = r.sy + r.sh - d.y;
        if (l > -pad && rr > -pad && t > -pad && b > -pad) {
          const m = Math.min(l, rr, t, b);
          if (m === l) { d.x = r.sx - pad; d.vx = -Math.abs(d.vx); }
          else if (m === rr) { d.x = r.sx + r.sw + pad; d.vx = Math.abs(d.vx); }
          else if (m === t) { d.y = r.sy - pad; d.vy = -Math.abs(d.vy); }
          else { d.y = r.sy + r.sh + pad; d.vy = Math.abs(d.vy); }
        }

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
