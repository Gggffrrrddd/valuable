import { useEffect, useRef } from 'react';
import { getActivePalette } from './ParticlePainting';

/**
 * Dust in the letterbox around the Particle Painting stage.
 *
 * Same dots as the ones inside the stage — radius curve, alpha spread,
 * per-painting palette, on-screen density — and the same lifecycle: they float
 * with a gentle sine wobble and a breathing alpha, then a trickle of them
 * breaks off, floats to the canvas and dissolves into its edge, exactly like
 * the dots that land on the painting. The difference is that these never
 * stamp the reveal, bounce off the screen edge instead of wrapping, and
 * respawn inside the visible band — so nothing ever appears to fly in from
 * outside the display, and none of them cross onto the painting.
 *
 * Mounts only in the landscape-locked stage; desktop draws nothing.
 */

const STAGE_W = 1366;
const STAGE_H = 768;
/** The in-stage field's own count, used to reproduce its screen density. */
const COUNT_DESKTOP = 1200;
const MAX_DOTS = 900;
const LOCKED_MEDIA = '(pointer: coarse) and (max-width: 1023.5px)';
/** In-stage field recruits at most 6 of 1,200 dots per frame. */
const RECRUIT_PER_FRAME = 6;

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
  phase: 0 | 1 | 2;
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
      fadeFrames = Math.max(1, (Math.PI * 2) / 0.02);
      if (n <= 0) { dust = []; return; }
      dust = Array.from({ length: n }, make);
      // start mid-life so the band never pops in at once
      dust.forEach((d) => { d.a = d.ba * rng(0.3, 1); });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!W || !H) return;
      const dt = last ? Math.min(3, Math.max(0.2, (now - last) / 16.67)) : 1;
      last = now;

      ctx.clearRect(0, 0, W, H);
      const pad = Math.max(1, 2 * k);
      const r = rect;

      // Same trickle as the stage: a few dots per frame head for the canvas.
      let recruit = Math.max(1, Math.round(RECRUIT_PER_FRAME * (dust.length / 1200)));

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
            // Aim at the canvas edge, like a dot that is about to land.
            const edge = Math.floor(Math.random() * 4);
            if (edge === 0) { d.tx = rng(r.sx, r.sx + r.sw); d.ty = r.sy; }
            else if (edge === 1) { d.tx = rng(r.sx, r.sx + r.sw); d.ty = r.sy + r.sh; }
            else if (edge === 2) { d.tx = r.sx; d.ty = rng(r.sy, r.sy + r.sh); }
            else { d.tx = r.sx + r.sw; d.ty = rng(r.sy, r.sy + r.sh); }
            d.phase = 1;
          }
        } else if (d.phase === 1) {
          const dx = d.tx - d.x, dy = d.ty - d.y;
          const dist = Math.hypot(dx, dy) || 1;
          // same slow floating approach the in-stage drift uses
          const spd = Math.max(0.5 * k, dist * 0.012);
          d.x += (dx / dist) * spd * dt + sin1 * 0.45 * k;
          d.y += (dy / dist) * spd * dt + cos1 * 0.35 * k;
          d.a = Math.min(0.95, d.a + 0.012 * dt);
          if (dist < 4) { d.phase = 2; d.lt = 40; }
        } else {
          // land-fade into the canvas edge, then a fresh dot inside the band
          d.a *= Math.pow(0.94, dt);
          d.lt -= dt;
          if (d.lt <= 0) {
            const next = make();
            next.a = 0;
            dust[i] = next;
            continue;
          }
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
