import { useEffect, useRef } from 'react';
import { getActivePalette, paintRectFor } from './ParticlePainting';
import { deadlineStep, particleDepartedFraction } from './particleTiming';

/**
 * Dust in the letterbox around the Particle Painting stage.
 *
 * Same dots as the ones inside the stage — radius curve, alpha spread,
 * per-painting palette, on-screen density — and the same lifecycle: they float
 * with a gentle sine wobble and a breathing alpha, then a trickle of them
 * breaks off, floats to the canvas and dissolves into its edge, exactly like
 * the dots that land on the painting. The difference is that these never
 * stamp the reveal, bounce off the screen edge instead of wrapping, and
 * start inside the visible band, never respawn, and do not stamp the reveal.
 *
 * Mounts only in the landscape-locked stage; desktop draws nothing.
 */

const STAGE_W = 1366;
const STAGE_H = 768;
/** The in-stage field's own count, used to reproduce its screen density. */
const COUNT_MOBILE = 900;
const DENSITY_SCALE = 0.95;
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
  a: number; ba: number;
  cr: number; cg: number; cb: number;
  age: number;
  pulse: number;
  wobX: number; wobY: number;
  speed: number;
  phase: 0 | 1 | 2 | 3;
  tx: number; ty: number;
  lt: number;
}

/** Same contain-fit BladeStage uses, in this canvas's untransformed space. */
function stageRect(W: number, H: number): Rect {
  const scale = Math.min(W / STAGE_W, H / STAGE_H);
  const sw = STAGE_W * scale;
  const sh = STAGE_H * scale;
  return { sx: (W - sw) / 2, sy: (H - sh) / 2, sw, sh };
}

function outside(x: number, y: number, r: Rect, pad = 0): boolean {
  return x < r.sx - pad || x > r.sx + r.sw + pad || y < r.sy - pad || y > r.sy + r.sh + pad;
}

export default function AmbientParticles({ active, running, progress, duration }: { active: boolean; running: boolean; progress: number; duration: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const clock = useRef({ running, progress, duration });
  clock.current = { running, progress, duration };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active || !locked()) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let dust: Dust[] = [];
    let raf = 0;
    let last = 0;
    let W = 0, H = 0, k = 1, rect: Rect = { sx: 0, sy: 0, sw: 0, sh: 0 };
    let initialized = false;
    let fadeFrames = 1;
    let budget = 0;

    /** A dot is born inside the visible band, never off-screen. */
    const make = (): Dust => {
      let x = 0, y = 0;
      for (let i = 0; i < 24; i++) {
        x = rng(0, W);
        y = rng(0, H);
        if (!outside(x, y, rect, 0)) continue;
        break;
      }
      const s = Math.pow(Math.random(), 1.5);
      const pal = getActivePalette();
      const tier = s > 0.62 ? pal.deep : pal.bright;
      const [cr, cg, cb] = tier[Math.floor(Math.random() * tier.length)];
      return {
        x, y,
        // same ambient walk as the in-stage dots, scaled to screen space
        vx: rng(-0.25, 0.25) * k,
        vy: rng(-0.18, 0.1) * k,
        r: (0.9 + 1.5 * s) * k,
        a: 0,
        ba: 0.22 + 0.35 * s + 0.2 * Math.random(),
        cr, cg, cb,
        age: Math.random() * fadeFrames,
        pulse: rng(0, Math.PI * 2),
        wobX: rng(0.006, 0.018),
        wobY: rng(0.005, 0.014),
        speed: rng(0.6, 1.4),
        phase: 0,
        tx: 0, ty: 0,
        lt: 0,
      };
    };

    const build = () => {
      const nextW = canvas.clientWidth, nextH = canvas.clientHeight;
      if (nextW < 1 || nextH < 1) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (initialized && W === nextW && H === nextH && canvas.width === Math.floor(nextW * dpr) && canvas.height === Math.floor(nextH * dpr)) return;
      W = nextW; H = nextH;
      initialized = true;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rect = stageRect(W, H);

      // Stage space → screen space, plus the same coarse-pointer boost the
      // in-stage dots get, so sizes match to the pixel.
      k = 1.35 * (rect.sw / STAGE_W);
      // Screen-space density of the in-stage field: 1,200 dots over the
      // stage's on-screen box — the letterbox then reads equally thick.
      const density = COUNT_MOBILE * DENSITY_SCALE / (rect.sw * rect.sh);
      const surround = Math.max(0, W * H - rect.sw * rect.sh);
      const n = Math.min(MAX_DOTS, Math.round(surround * density));
      fadeFrames = Math.max(1, (Math.PI * 2) / 0.02);
      budget = 0;
      if (n <= 0) { dust = []; return; }
      dust = Array.from({ length: n }, make);
      const departed = Math.floor(clock.current.progress <= 0 ? 0 : particleDepartedFraction(clock.current.progress, clock.current.duration) * n);
      dust.forEach((d, i) => {
        d.a = d.ba * rng(0.3, 1);
        if (i < departed) { d.phase = 3; d.a = 0; }
      });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!W || !H) return;
      const dt = last ? Math.min(3, Math.max(0.2, (now - last) / 16.67)) : 1;
      last = now;

      ctx.clearRect(0, 0, W, H);
      const pad = Math.max(1, 2 * k);
      const r = rect;

      const { running, progress, duration } = clock.current;
      const elapsedSeconds = dt / 60;
      const remaining = Math.max(0, (1 - progress) * duration);
      const target = Math.floor(particleDepartedFraction(progress, duration) * dust.length);
      const departed = dust.reduce((count, d) => count + (d.phase === 0 ? 0 : 1), 0);
      const rate = duration > 0 ? dust.length / duration : 0;
      if (running) budget = Math.min(rate * 5, budget + rate * elapsedSeconds);
      let recruit = running ? Math.min(Math.max(0, target - departed), remaining <= 10 ? dust.length : Math.min(Math.floor(budget), Math.max(1, Math.ceil(6 * dust.length / COUNT_MOBILE)))) : 0;
      const paint = paintRectFor(STAGE_W, STAGE_H);
      const scale = r.sw / STAGE_W;

      for (let i = 0; i < dust.length; i++) {
        const d = dust[i];
        d.age += dt;
        const sin1 = Math.sin(d.age * d.wobX + d.pulse);
        const cos1 = Math.cos(d.age * d.wobY + d.pulse);

        if (d.phase === 0) {
          // identical walk to the in-stage ambient dots
          d.x += (d.vx + sin1 * 0.15 * k) * d.speed * dt;
          d.y += (d.vy + cos1 * 0.10 * k) * d.speed * dt;
          d.a = d.ba * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(d.age * 0.02 + d.pulse)));

          // Bounce off the screen edge — never wrap, so nothing teleports in
          // from beyond the display.
          if (d.x < pad) { d.x = pad; d.vx = Math.abs(d.vx); }
          if (d.x > W - pad) { d.x = W - pad; d.vx = -Math.abs(d.vx); }
          if (d.y < pad) { d.y = pad; d.vy = Math.abs(d.vy); }
          if (d.y > H - pad) { d.y = H - pad; d.vy = -Math.abs(d.vy); }

          // Deflect off the stage box: glide around the canvas, never across.
          const l = d.x - r.sx, rr = r.sx + r.sw - d.x;
          const t = d.y - r.sy, b = r.sy + r.sh - d.y;
          if (l > -pad && rr > -pad && t > -pad && b > -pad) {
            const m = Math.min(l, rr, t, b);
            if (m === l) { d.x = r.sx - pad; d.vx = -Math.abs(d.vx); }
            else if (m === rr) { d.x = r.sx + r.sw + pad; d.vx = Math.abs(d.vx); }
            else if (m === t) { d.y = r.sy - pad; d.vy = -Math.abs(d.vy); }
            else { d.y = r.sy + r.sh + pad; d.vy = Math.abs(d.vy); }
          }

          if (recruit > 0 && Math.random() < 0.5) {
            recruit--;
            budget = Math.max(0, budget - 1);
            d.tx = r.sx + rng(paint.x, paint.x + paint.w) * scale;
            d.ty = r.sy + rng(paint.y, paint.y + paint.h) * scale;
            d.phase = 1;
          }
        } else if (d.phase === 1) {
          const dx = d.tx - d.x, dy = d.ty - d.y;
          const dist = Math.hypot(dx, dy) || 1;
          const step = running ? deadlineStep(progress, duration, elapsedSeconds) : 0;
          const spd = running ? Math.min(dist, Math.max(0.5 * k * dt, dist * 0.012 * dt, dist * step)) : 0;
          const wobble = step > 0.05 ? 0 : 1;
          if (running) {
            d.x += (dx / dist) * spd + sin1 * 0.45 * k * dt * wobble;
            d.y += (dy / dist) * spd + cos1 * 0.35 * k * dt * wobble;
            d.a = Math.min(0.95, d.a + 0.012 * dt);
          }
          if (running && (dist < 4 || spd >= dist)) { d.x = d.tx; d.y = d.ty; d.phase = 2; d.lt = 40; }
        } else if (d.phase === 2 && running) {
          d.a *= Math.pow(0.94, dt);
          d.lt -= dt;
          if (d.lt <= 0 || remaining <= 0) { d.phase = 3; d.a = 0; }
        }

        if (d.a <= 0.01) continue;
        ctx.globalAlpha = d.a;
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
