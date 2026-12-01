import { useEffect, useRef } from 'react';
import { getActivePalette } from './ParticlePainting';

/**
 * Letterbox dust for the Particle Painting.
 *
 * The stage only covers the middle of a phone screen in landscape lock;
 * everything around it stayed empty. This layer fills that surround with the
 * same dust as the painting — same size, same density, same motion — so the
 * whole screen reads as one field. Dots float like the in-stage ones, then
 * drift to the canvas and dissolve at its edge, exactly like the dots that
 * land on the painting, but they never stamp the reveal mask.
 *
 * Skipped entirely outside the landscape-locked stage (desktop unchanged).
 */

const STAGE_W = 1366;
const STAGE_H = 768;
/** Same dots-per-pixel as the in-stage field (1,200 dots over 1366×768). */
const DENSITY = 1200 / (STAGE_W * STAGE_H);
const MAX_DOTS = 900;
const LOCKED_MEDIA = '(pointer: coarse) and (max-width: 1023.5px)';
/** Distance over which a travelling dot dissolves at the canvas edge (px). */
const EDGE_FADE = 42;
/** In-stage field recruits at most 6 dots per frame out of 1,200. */
const RECRUIT_PER_FRAME = 6;

interface Dot {
  x: number; y: number;
  vx: number; vy: number;
  r: number;
  a: number; ba: number;
  cr: number; cg: number; cb: number;
  age: number;
  wobX: number; wobY: number;
  speed: number; pulse: number;
  phase: 0 | 1 | 2;
  tx: number; ty: number;
  lt: number;
}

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

function outsideDistance(x: number, y: number, r: Rect): number {
  const dx = Math.max(r.sx - x, x - (r.sx + r.sw), 0);
  const dy = Math.max(r.sy - y, y - (r.sy + r.sh), 0);
  return Math.hypot(dx, dy);
}

function spawn(W: number, H: number, r: Rect, k: number): Dot {
  // Rejection sample into the surround; the stage covers most of the centre,
  // so a dozen tries is plenty and a band fallback guarantees an answer.
  let x = 0, y = 0;
  for (let i = 0; i < 12; i++) {
    x = rng(0, W);
    y = rng(0, H);
    if (outsideDistance(x, y, r) > 8) break;
  }
  if (outsideDistance(x, y, r) <= 8) {
    const bands = [
      { x0: 0, x1: W, y0: 0, y1: Math.max(1, r.sy) },
      { x0: 0, x1: W, y0: r.sy + r.sh, y1: H },
      { x0: 0, x1: Math.max(1, r.sx), y0: 0, y1: H },
      { x0: r.sx + r.sw, x1: W, y0: 0, y1: H },
    ];
    const b = bands[Math.floor(Math.random() * bands.length)];
    x = rng(b.x0, Math.max(b.x0 + 1, b.x1));
    y = rng(b.y0, Math.max(b.y0 + 1, b.y1));
  }

  const pal = getActivePalette();
  const s = Math.pow(Math.random(), 1.5);
  const tier = s > 0.62 ? pal.deep : pal.bright;
  const [cr, cg, cb] = tier[Math.floor(Math.random() * tier.length)];
  return {
    x, y,
    // Identical ambient drift to the in-stage dots, scaled to screen space.
    vx: rng(-0.25, 0.25) * k,
    vy: rng(-0.18, 0.1) * k,
    r: (0.9 + 1.5 * s) * k,
    a: 0,
    ba: 0.22 + 0.35 * s + 0.2 * Math.random(),
    cr, cg, cb,
    age: Math.floor(Math.random() * 600),
    wobX: rng(0.006, 0.018),
    wobY: rng(0.005, 0.014),
    speed: rng(0.6, 1.4) * k,
    pulse: rng(0, Math.PI * 2),
    phase: 0,
    tx: 0, ty: 0,
    lt: 0,
  };
}

export default function AmbientParticles({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;
    if (!locked()) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    /** Stage-space values are scaled by the contain-fit factor, so a dot
     *  outside the stage matches the on-screen size and speed of one inside. */
    let k = 1;
    let edgeFade = EDGE_FADE;
    let W = 0, H = 0, rect: Rect = { sx: 0, sy: 0, sw: 0, sh: 0 };
    let dots: Dot[] = [];
    let raf = 0;
    let last = 0;

    const init = () => {
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      if (W < 1 || H < 1) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rect = stageRect(W, H);
      // Same 1.35 coarse-pointer boost the in-stage field uses, then the
      // stage's own scale — otherwise the outside dust reads ~2× larger.
      k = 1.35 * (rect.sw / STAGE_W);
      edgeFade = Math.max(16, EDGE_FADE * (rect.sw / STAGE_W));
      const surround = Math.max(0, W * H - rect.sw * rect.sh);
      const n = Math.min(MAX_DOTS, Math.round(surround * DENSITY));
      dots = Array.from({ length: n }, () => spawn(W, H, rect, k));
      // Start mid-life so the field does not pop in all at once.
      dots.forEach((d) => { d.a = d.ba * Math.random(); });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!W || !H) return;
      const dt = last ? Math.min(3, (now - last) / 16.67) : 1;
      last = now;

      ctx.clearRect(0, 0, W, H);

      // Same recruitment trickle as the stage: a fixed number per frame,
      // scaled by how many dots this layer actually has.
      let recruit = Math.max(1, Math.round(RECRUIT_PER_FRAME * (dots.length / 1200)));

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        d.age += dt;
        const sin1 = Math.sin(d.age * d.wobX + d.pulse);
        const cos1 = Math.cos(d.age * d.wobY + d.pulse);

        if (d.phase === 0) {
          // Identical to the in-stage ambient motion.
          d.x += (d.vx + sin1 * 0.15 * k) * d.speed * dt;
          d.y += (d.vy + cos1 * 0.10 * k) * d.speed * dt;
          d.a = d.ba * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(d.age * 0.02 + d.pulse)));
          if (d.x < -10) d.x = W + 10;
          if (d.x > W + 10) d.x = -10;
          if (d.y < -10) d.y = H + 10;
          if (d.y > H + 10) d.y = -10;

          if (recruit > 0 && Math.random() < 0.5) {
            d.phase = 1;
            // Aim inside the canvas, like the dots that land on the painting.
            d.tx = rng(rect.sx, rect.sx + rect.sw);
            d.ty = rng(rect.sy, rect.sy + rect.sh);
            recruit--;
          }
        } else if (d.phase === 1) {
          const dx = d.tx - d.x, dy = d.ty - d.y;
          const dist = Math.hypot(dx, dy) || 1;
          // Same slow floating approach as the in-stage drift.
          const spd = Math.max(0.5 * k, dist * 0.012);
          d.x += (dx / dist) * spd * dt + sin1 * 0.45 * k;
          d.y += (dy / dist) * spd * dt + cos1 * 0.35 * k;
          d.a = Math.min(0.95, d.a + 0.012 * dt);

          const edge = outsideDistance(d.x, d.y, rect);
          if (edge < edgeFade) d.a *= Math.max(0, edge / edgeFade);
          if (edge <= 2 || dist < 3) { d.phase = 2; d.lt = 40; }
        } else {
          d.a *= 0.94;
          d.x += sin1 * 0.1 * k;
          d.y += cos1 * 0.1 * k;
          d.lt -= dt;
          if (d.lt <= 0) { dots[i] = spawn(W, H, rect, k); continue; }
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

    init();
    raf = requestAnimationFrame(frame);
    const ro = new ResizeObserver(init);
    ro.observe(canvas);
    window.addEventListener('resize', init);
    window.addEventListener('orientationchange', init);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', init);
      window.removeEventListener('orientationchange', init);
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
