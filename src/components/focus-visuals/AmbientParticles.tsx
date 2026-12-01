import { useEffect, useRef } from 'react';
import { getActivePalette } from './ParticlePainting';

/**
 * Letterbox dust for the Particle Painting.
 *
 * The stage itself only covers the middle of a phone screen in landscape lock;
 * everything around it stayed empty black. This layer fills that surround with
 * the same dust as the painting, at the same density, drifting toward the
 * canvas and vanishing at its edge — so the whole screen reads as one field
 * while only the stage's own particles ever stamp the reveal.
 *
 * Never touches the mask: purely decorative, capped, and skipped entirely
 * outside the landscape-locked stage (desktop layout stays byte-identical).
 */

const STAGE_W = 1366;
const STAGE_H = 768;
/** Same dots-per-pixel as the in-stage field (1,200 dots over 1366×768). */
const DENSITY = 1200 / (STAGE_W * STAGE_H);
const MAX_DOTS = 900;
const LOCKED_MEDIA = '(pointer: coarse) and (max-width: 1023.5px)';
/** Distance over which a dot dissolves as it reaches the canvas edge (px). */
const EDGE_FADE = 42;

interface Dot {
  x: number; y: number;
  vx: number; vy: number;
  r: number;
  a: number; ba: number;
  cr: number; cg: number; cb: number;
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

/** Distance from a point to the stage box, 0 once it is inside. */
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
  const [cr, cg, cb] = (s > 0.62 ? pal.deep : pal.bright)[
    Math.floor(Math.random() * (s > 0.62 ? pal.deep : pal.bright).length)
  ];
  return {
    x, y,
    vx: rng(-0.25, 0.25) * k,
    vy: rng(-0.18, 0.1) * k,
    r: (0.9 + 1.5 * s) * k,
    a: 0,
    ba: 0.22 + 0.35 * s + 0.2 * Math.random(),
    cr, cg, cb,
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

    const colour = (d: Dot) => `rgb(${d.cr},${d.cg},${d.cb})`;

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
      const n = Math.min(MAX_DOTS, Math.round(surround * DENSITY * 1.05));
      dots = Array.from({ length: n }, () => spawn(W, H, rect, k));
      // start mid-life so the field does not pop in at once
      dots.forEach((d) => { d.a = d.ba * Math.random(); });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!W || !H) return;
      const dt = last ? Math.min(3, (now - last) / 16.67) : 1;
      last = now;

      ctx.clearRect(0, 0, W, H);
      const cx = rect.sx + rect.sw / 2;
      const cy = rect.sy + rect.sh / 2;

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        // Gentle inward pull: the dust reads as being drawn into the canvas.
        const dx = cx - d.x;
        const dy = cy - d.y;
        const len = Math.hypot(dx, dy) || 1;
        const pull = 0.006 * k * dt;
        d.vx += (dx / len) * pull;
        d.vy += (dy / len) * pull;
        // Speed cap keeps the outer field calm instead of whipping inward.
        const sp = Math.hypot(d.vx, d.vy);
        const cap = 0.55 * k;
        if (sp > cap) { d.vx = (d.vx / sp) * cap; d.vy = (d.vy / sp) * cap; }
        d.x += d.vx * dt;
        d.y += d.vy * dt;

        const edge = outsideDistance(d.x, d.y, rect);
        if (edge <= 0 || d.x < -20 || d.y < -20 || d.x > W + 20 || d.y > H + 20) {
          const next = spawn(W, H, rect, k);
          dots[i] = next;
          continue;
        }

        // Fade in on spawn, dissolve into the canvas edge.
        const target = d.ba * Math.min(1, edge / edgeFade);
        d.a += (target - d.a) * Math.min(1, 0.12 * dt);

        ctx.globalAlpha = d.a;
        ctx.fillStyle = colour(d);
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
