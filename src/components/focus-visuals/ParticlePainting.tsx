import { useEffect, useRef, useCallback } from 'react';
import { breadcrumb } from '@/lib/telemetry';
import { deadlineStep, particleDepartedFraction } from './particleTiming';
import { SESSION_PAINTING_KEY, SESSION_START_KEY } from '@/lib/localSession';
import { setDurablePaintingIndex } from '@/lib/durableSession';
import { useAuth } from '@/lib/auth';

// ─── Config ──────────────────────────────────────────────────────────────────
//
// The painting sits exactly on the easel's canvas, at ANY container aspect
// (Jar-exact pattern: always cover, one shared transform for scene + mask).
// The old fixed transform (translate(-28.15%,-10%) scale(0.21)) only held at
// one aspect; now background crop and painting rect derive from the same
// cover+anchor math, so they track each other at every size.

// YOUR hardcoded tuner values for the painting placement — single source of
// truth for the live rect (matches the approved desktop look EXACTLY at 16:9;
// the contain math keeps it easel-anchored at every other aspect).
const TUNER_ZOOM = 0.21;
const TUNER_X = -28.15; // percent of W
const TUNER_Y = -10; // percent of H

// Easel canvas rect in base-image fractions — DERIVED FROM YOUR TUNER VALUES
// (above). At the 16:9 tune aspect the base cover-fit is ~identity, so tuner
// container fractions == base fractions: center (0.5+tx, 0.5+ty),
// half-size zoom/2.
const EASEL_CV = {
  u0: 0.5 + TUNER_X / 100 - TUNER_ZOOM / 2,
  v0: 0.5 + TUNER_Y / 100 - TUNER_ZOOM / 2,
  u1: 0.5 + TUNER_X / 100 + TUNER_ZOOM / 2,
  v1: 0.5 + TUNER_Y / 100 + TUNER_ZOOM / 2,
};

// Base image natural size (easel-base.png).
const BASE_W = 1672;
const BASE_H = 941;

export interface PaintRect { x: number; y: number; w: number; h: number }

/** Stage fit (Jar-exact pattern): ALWAYS cover, never mode-switch.
 *  scale = max(W/BASE_W, H/BASE_H); overflow splits by object-position
 *  anchors shared with the <img> CSS, so painting math and displayed base
 *  can never misalign — mask values transform with the crop, like Jar.
 *  x-anchor 0.15 (easel sits left; preserves left, trims right emptiness);
 *  y-anchor 0.15 desktop / 0.75 mobile-compact (mirrors Jar: bottom-anchors
 *  the easel+legs on small stages, keeps sky on desktop). */
function baseCover(W: number, H: number) {
  const compact =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 1023.5px)').matches;
  const ax = 0.15;
  const ay = compact ? 0.75 : 0.15;
  const s = Math.max(W / BASE_W, H / BASE_H);
  return { s, ox: (W - BASE_W * s) * ax, oy: (H - BASE_H * s) * ay };
}

/** On-screen rect of the easel canvas for the CURRENT container size. */
export function paintRectFor(W: number, H: number): PaintRect {
  const { s, ox, oy } = baseCover(W, H);
  return {
    x: ox + EASEL_CV.u0 * BASE_W * s,
    y: oy + EASEL_CV.v0 * BASE_H * s,
    w: (EASEL_CV.u1 - EASEL_CV.u0) * BASE_W * s,
    h: (EASEL_CV.v1 - EASEL_CV.v0) * BASE_H * s,
  };
}

// Painting pool — sequence 1-10, round-robin per session (see mount effect).
// 1-2 bundled (untouched, hardcoded values safe); 3-10 Cloudinary.
// All share the exact same placement + reveal animation.
type RGB = [number, number, number];

// Every painting carries its own ink: three anchors lifted off the artwork,
// plus the lightness its dust lives at. Bright tier = fine dust, deep tier =
// the few larger motes, so the field belongs to that painting and never to a
// generic colour.
interface Painting {
  src: string;
  anchors: RGB[];
  lB: number; // bright tier lightness
  lD: number; // deep tier lightness
}

const PAINTINGS: Painting[] = [
  // 1 — teal-green mountain castle
  { src: '/visuals/blade/paint-default.jpg',
    anchors: [[30, 96, 78], [58, 146, 112], [18, 66, 60]], lB: 0.58, lD: 0.36 },
  // 2 — sunflower field
  { src: '/visuals/blade/paint-sunflower.png',
    anchors: [[240, 198, 96], [214, 162, 54], [255, 228, 150]], lB: 0.64, lD: 0.44 },
  // 3 — image_3, autumn deer at golden hour
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791993074/image_3.png',
    anchors: [[246, 198, 74], [222, 152, 46], [255, 226, 132]], lB: 0.64, lD: 0.44 },
  // 4 — image_4, crimson autumn lake
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791993086/image_4.png',
    anchors: [[222, 58, 52], [176, 34, 42], [242, 110, 76]], lB: 0.60, lD: 0.40 },
  // 5 — image_6, peacocks
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791993100/image_6.png',
    anchors: [[22, 112, 134], [34, 158, 180], [30, 78, 150]], lB: 0.56, lD: 0.36 },
  // 6 — imaeg_8, orange sunset beach
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791993114/imaeg_8.jpg',
    anchors: [[242, 142, 52], [214, 104, 32], [255, 180, 96]], lB: 0.60, lD: 0.40 },
  // 7 — iamge_9_1_1, blue vase with blossom
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791994070/iamge_9_1_1.png',
    anchors: [[56, 116, 222], [36, 88, 182], [112, 166, 244]], lB: 0.58, lD: 0.38 },
  // 8 — image_5_1, rider on the coast (cream / sand)
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791994180/image_5_1.jpg',
    anchors: [[250, 236, 204], [236, 214, 170], [255, 246, 224]], lB: 0.78, lD: 0.56 },
  // 9 — image_7_1, blossom and butterfly (violet)
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791994231/image_7_1.png',
    anchors: [[138, 84, 178], [104, 56, 140], [176, 120, 206]], lB: 0.60, lD: 0.40 },
  // 10 — image_10, flamingo sunset (pink)
  { src: 'https://res.cloudinary.com/r5wvbpys/image/upload/v1791994451/image_10_2_-compressed.jpg',
    anchors: [[255, 105, 180], [255, 64, 155], [250, 120, 210]], lB: 0.66, lD: 0.44 },
];

// Round-robin cursor: stores the NEXT index to show, so refresh/relogin
// continues the 1-10 sequence without repeating until all 10 have shown.
const PAINT_INDEX_KEY = 'valuable-particle-painting-index';

const COUNT_DESKTOP = 1200;
const COUNT_MOBILE  = 900;
/** The mobile stage is scaled down, so match desktop's on-screen particle
 *  size/motion by boosting the stage-space values a little. */
const MOBILE_PARTICLE_BOOST = 1.35;
// Small, weak stamps: full coverage needs nearly ALL particles,
// so the reveal stays gradual across the whole session instead of
// saturating white after the first few hundred landings.
const LAND_RADIUS   = 12;   // px, screen space
const STAMP_ALPHA   = 0.13; // per-landing opacity
const MAX_RECRUIT_PER_FRAME = 6;

interface Palette { bright: RGB[]; deep: RGB[] }

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === R) h = ((G - B) / d + (G < B ? 6 : 0)) * 60;
  else if (max === G) h = ((B - R) / d + 2) * 60;
  else h = ((R - G) / d + 4) * 60;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] =
    hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x]
      : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

/** Re-lift an anchor to a target lightness, keeping its hue and enough chroma
 *  that it still reads as colour against the near-black stage. */
function atLightness(anchors: RGB[], l: number): RGB[] {
  return anchors.map((a) => {
    const [h, s] = rgbToHsl(a);
    return hslToRgb(h, Math.max(0.42, s), l);
  });
}

const PALETTE_CACHE = new Map<number, Palette>();

function paletteFor(i: number): Palette {
  const cached = PALETTE_CACHE.get(i);
  if (cached) return cached;
  const p = PAINTINGS[i];
  const pal: Palette = {
    bright: [...atLightness(p.anchors, p.lB), ...atLightness(p.anchors, Math.max(0.3, p.lB - 0.1))],
    deep: [...atLightness(p.anchors, p.lD), ...atLightness(p.anchors, Math.max(0.26, p.lD - 0.08))],
  };
  PALETTE_CACHE.set(i, pal);
  return pal;
}

/** Palette of the painting currently on the easel, so a sibling layer can
 *  match its colours. Read-only: the field, its count and its reveal are not
 *  touched by this. */
let ACTIVE_PALETTE: Palette | null = null;
/** Full-size source of the painting on the easel — the finished-copy view at
 *  session end shows the artwork itself, never a re-pick. Set at mount, which
 *  is the same moment the easel starts revealing it. */
let ACTIVE_SRC: string | null = null;

/** The artwork this session is painting. Falls back to the last reserved
 *  slot (the cursor stores the NEXT index, so the current one is one back). */
export function getActivePaintingSrc(): string {
  if (ACTIVE_SRC) return ACTIVE_SRC;
  try {
    const total = PAINTINGS.length;
    const raw = parseInt(localStorage.getItem(PAINT_INDEX_KEY) ?? '0', 10) || 0;
    const next = ((raw % total) + total) % total;
    return PAINTINGS[(next - 1 + total) % total].src;
  } catch {
    return PAINTINGS[0].src;
  }
}

export function getActivePalette(): Palette {
  if (ACTIVE_PALETTE) return ACTIVE_PALETTE;
  try {
    const total = PAINTINGS.length;
    const raw = parseInt(localStorage.getItem(PAINT_INDEX_KEY) ?? '0', 10) || 0;
    return paletteFor(((raw % total) + total) % total);
  } catch {
    return paletteFor(0);
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

interface Dot {
  x: number; y: number;
  vx: number; vy: number;
  r: number;
  a: number; ba: number;
  cr: number; cg: number; cb: number;
  phase: 0 | 1 | 2 | 3; // 0 ambient, 1 drift, 2 land-fade, 3 done
  tx: number; ty: number;
  age: number; lt: number;
  wobX: number; wobY: number;
  speed: number; pulse: number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const rng = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

/** Palette is a fixed set, so build each fillStyle string once instead of on
 *  every dot of every frame (1,200 string allocations per frame otherwise). */
const COLOUR_CSS = new Map<number, string>();
function colourCss(cr: number, cg: number, cb: number): string {
  const key = (cr << 16) | (cg << 8) | cb;
  let css = COLOUR_CSS.get(key);
  if (css === undefined) {
    css = `rgb(${cr},${cg},${cb})`;
    COLOUR_CSS.set(key, css);
  }
  return css;
}

function spawn(W: number, H: number, pal: Palette, boost = 1): Dot {
  // Sizing curve: most motes stay small, a few grow — one uniform dot size
  // reads as confetti, a hierarchy reads like pigment suspended in light.
  const s = Math.pow(Math.random(), 1.5);
  const [cr, cg, cb] = pick(s > 0.62 ? pal.deep : pal.bright);
  return {
    x: rng(0, W), y: rng(0, H),
    vx: rng(-0.25, 0.25) * boost, vy: rng(-0.18, 0.1) * boost,
    r: (0.9 + 1.5 * s) * boost, // 25% smaller than before, largest 2.4px
    // Bigger motes carry more weight: the fine dust stays faint so the few
    // larger rose motes read as the subject, not as noise.
    a: 0, ba: 0.22 + 0.35 * s + 0.2 * Math.random(),
    cr, cg, cb,
    phase: 0,
    tx: 0, ty: 0,
    age: Math.floor(rng(0, 500)),
    lt: 0,
    wobX: rng(0.006, 0.018), wobY: rng(0.005, 0.014),
    speed: rng(0.6, 1.4) * boost,
    pulse: rng(0, Math.PI * 2),
  };
}

/** Stamp one small faint blob on the mask (screen coords). */
function stamp(mc: CanvasRenderingContext2D, x: number, y: number, strength = 1) {
  const r = LAND_RADIUS * rng(0.7, 1.4);
  const g = mc.createRadialGradient(x, y, 0, x, y, r);
  const c = STAMP_ALPHA * strength;
  g.addColorStop(0, `rgba(255,255,255,${c})`);
  g.addColorStop(0.5, `rgba(255,255,255,${c * 0.4})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  mc.fillStyle = g;
  mc.beginPath();
  mc.arc(x, y, r, 0, Math.PI * 2);
  mc.fill();
}

/**
 * Base wash: guarantees the reveal curve. B(progress) = progress² —
 * slow at start, accelerating, exactly 1.0 at session end.
 * Applied as max-so-far so the reveal can never jump or go backwards.
 */
function baseWashAlpha(p: number) {
  const c = Math.min(1, Math.max(0, p));
  return c * c;
}

/** Soft rect-covering wash at the given alpha (feathered, no hard edges). */
function applyWash(mc: CanvasRenderingContext2D, pr: PaintRect, alpha: number) {
  if (alpha <= 0) return;
  const zx = pr.x + pr.w / 2, zy = pr.y + pr.h / 2;
  // radius ≥ 2× rect half-diagonal → nearly uniform inside the rect
  const R = Math.hypot(pr.w / 2, pr.h / 2) * 2;
  const a = Math.min(1, alpha);
  const g = mc.createRadialGradient(zx, zy, 0, zx, zy, R);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(0.7, `rgba(255,255,255,${a * 0.85})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  mc.fillStyle = g;
  mc.beginPath();
  mc.arc(zx, zy, R, 0, Math.PI * 2);
  mc.fill();
}

// ─── Component ───────────────────────────────────────────────────────────────

interface Props { progress: number; running: boolean; duration?: number }

export default function ParticlePainting({ progress, running, duration = 0 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const userId = useAuth().session?.user.id ?? null;

  const s = useRef({
    dots: [] as Dot[],
    W: 0, H: 0,
    raf: 0,
    last: 0,
    progress: 0,
    running: false,
    duration: 0,
    landed: 0,
    budget: 0,          // time-paced recruitment budget (particles)
    wash: 0,            // base-wash level applied so far (max-so-far)
    shown: 0,           // smoothed progress (eases toward raw progress)
    imgReady: false,
    revealDirty: true,
    lastCompose: 0,
    mask: null as HTMLCanvasElement | null,
    reveal: null as HTMLCanvasElement | null,
    img: null as HTMLImageElement | null,
    pal: null as Palette | null,
    paintIdx: 0,
    paints: -1,        // artwork index this canvas is showing (-1: none yet)
  });

  // ── init / resize ─────────────────────────────────────────────────────────

  const init = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    // LAYOUT dims only: clientWidth/Height ignore ancestor transforms.
    // getBoundingClientRect() returns the POST-rotation bbox on mobile
    // (393×852 instead of the 852×393 stage) — that mismatch put the
    // painting somewhere the easel isn't. Same lesson as Study Table.
    const W = c.clientWidth, H = c.clientHeight;
    if (W < 1 || H < 1) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const st = s.current;
    if (st.W === W && st.H === H && st.mask && st.reveal && c.width === Math.floor(W * dpr) && c.height === Math.floor(H * dpr)) return;
    c.width = W * dpr; c.height = H * dpr;
    c.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    st.W = W; st.H = H;

    // fresh offscreens
    const mask = document.createElement('canvas');
    mask.width = W; mask.height = H;
    const reveal = document.createElement('canvas');
    reveal.width = W; reveal.height = H;
    st.mask = mask; st.reveal = reveal;

    const coarse =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    // Capability-based (not width-based): rotated stage is wide on mobile.
    const n = coarse ? COUNT_MOBILE : COUNT_DESKTOP;
    const pal = st.pal ?? paletteFor(st.paintIdx);
    st.dots = Array.from({ length: n }, () => spawn(W, H, pal, coarse ? MOBILE_PARTICLE_BOOST : 1));
    st.budget = 0; st.revealDirty = true;
    st.shown = st.progress; // resize: stay in sync, never re-ease

    // pre-fill: keep reveal in sync with current progress across resizes —
    // base wash first (guaranteed curve), then particle stamps (texture),
    // and mark that many dots done.
    const mc = mask.getContext('2d');
    const pr0 = paintRectFor(W, H);
    const zx = pr0.x + pr0.w / 2, zy = pr0.y + pr0.h / 2;
    const zhw = pr0.w / 2, zhh = pr0.h / 2;
    if (mc) {
      const w0 = baseWashAlpha(st.progress);
      st.wash = w0;
      if (w0 >= 1) {
        mc.fillStyle = '#fff';
        mc.fillRect(0, 0, W, H);
      } else if (w0 > 0) {
        applyWash(mc, pr0, w0);
      }
    }
    const pre = Math.floor(st.progress <= 0 ? 0 : particleDepartedFraction(st.progress, st.duration) * n);
    if (mc && pre > 0) {
      for (let i = 0; i < pre; i++) stamp(mc, rng(zx - zhw, zx + zhw), rng(zy - zhh, zy + zhh));
    }
    for (let i = 0; i < pre; i++) {
      st.dots[i].phase = 3;
      st.dots[i].a = 0;
    }
    st.landed = pre;
    // NOTE: no instant fill here — the base wash already encodes the
    // progress curve, so a resize can never cause a reveal jump.
  }, []);

  // ── compose reveal canvas: painting (transformed) clipped by mask ─────────

  const composeReveal = useCallback(() => {
    const st = s.current;
    const { mask, reveal, img, W, H } = st;
    if (!mask || !reveal || !img || !st.imgReady || W < 1) return;
    const rc = reveal.getContext('2d');
    if (!rc) return;

    rc.setTransform(1, 0, 0, 1, 0, 0);
    rc.globalCompositeOperation = 'source-over';
    rc.clearRect(0, 0, W, H);

    // Draw the painting cover-fit into the CURRENT easel-canvas screen rect
    // (aspect-invariant — tracks the base image's contain fit exactly).
    const pr = paintRectFor(W, H);
    const iw = img.naturalWidth, ih = img.naturalHeight;
    if (iw > 0 && ih > 0) {
      const sc = Math.max(pr.w / iw, pr.h / ih);
      const dw = iw * sc, dh = ih * sc;
      rc.drawImage(img, pr.x + (pr.w - dw) / 2, pr.y + (pr.h - dh) / 2, dw, dh);
    }

    // clip to accumulated landings
    rc.globalCompositeOperation = 'destination-in';
    rc.drawImage(mask, 0, 0);
    rc.globalCompositeOperation = 'source-over';

    st.revealDirty = false;
  }, []);

  // ── main loop ─────────────────────────────────────────────────────────────

  const draw = useCallback((now: number) => {
    const c = canvasRef.current;
    if (!c) { s.current.raf = requestAnimationFrame(draw); return; }
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const st = s.current;
    const { W, H, dots } = st;
    if (W < 1) { st.raf = requestAnimationFrame(draw); return; }

    const dt = Math.min(0.1, Math.max(0.001, (now - (st.last || now)) / 1000));
    st.last = now;

    // ── smoothed progress ──
    // The timer ticks in 1-second steps; easing toward the raw value hides
    // every step — especially the final 0.99 → 1.0 jump that caused the
    // last-second pop. Catch-up capped at ~3× real-time rate.
    const raw = st.progress;
    const dur0 = st.duration > 0 ? st.duration : 1500;
    const maxStep = dt * (3 / dur0);
    st.shown = raw >= 1 ? Math.min(1, st.shown + Math.max(maxStep, dt * 0.25))
                        : Math.min(raw, st.shown + maxStep);
    if (st.shown < raw - maxStep * 2) st.shown = raw - maxStep * 2; // never lag far
    const prog = st.shown;

    // Landing zone = current easel-canvas screen rect (aspect-invariant).
    const pz = paintRectFor(W, H);
    const zx = pz.x + pz.w / 2, zy = pz.y + pz.h / 2;
    const zhw = pz.w / 2, zhh = pz.h / 2;

    // ── shared clock-paced recruitment ──
    // Outer dust uses the same schedule; count departing dots, not just arrivals.
    const total = dots.length;
    const dur = st.duration > 0 ? st.duration : 1500;
    const rate = total / dur; // particles per second
    if (st.running) {
      st.budget = Math.min(rate * 5, st.budget + rate * dt); // cap 5s worth
    }
    const departed = dots.reduce((count, d) => count + (d.phase === 0 ? 0 : 1), 0);
    const target = Math.floor(particleDepartedFraction(raw, dur) * total);
    // Target counts travelling dots too. During the finale bypass the normal
    // budget so the remaining particles have time to reach the canvas.
    const remaining = Math.max(0, (1 - raw) * dur);
    const catchup = Math.max(0, target - departed);
    let recruit = st.running
      ? Math.min(catchup, remaining <= 10 ? total : Math.min(Math.floor(st.budget), MAX_RECRUIT_PER_FRAME))
      : 0;
    // NOTE: budget is consumed per actual recruitment inside the loop,
    // not here — so paused frames never waste budget.

    // ── update dots ──
    const mc = st.mask?.getContext('2d') ?? null;

    for (const d of dots) {
      d.age++;
      const sin1 = Math.sin(d.age * d.wobX + d.pulse);
      const cos1 = Math.cos(d.age * d.wobY + d.pulse);

      if (d.phase === 0) {
        d.x += (d.vx + sin1 * 0.15) * d.speed;
        d.y += (d.vy + cos1 * 0.10) * d.speed;
        d.a = d.ba * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(d.age * 0.02 + d.pulse)));
        if (d.x < -10) d.x = W + 10;
        if (d.x > W + 10) d.x = -10;
        if (d.y < -10) d.y = H + 10;
        if (d.y > H + 10) d.y = -10;

        if (recruit > 0 && st.running && Math.random() < 0.5) {
          d.phase = 1;
          d.tx = rng(zx - zhw, zx + zhw);
          d.ty = rng(zy - zhh, zy + zhh);
          recruit--;
          st.budget = Math.max(0, st.budget - 1);
        }
      } else if (d.phase === 1) {
        const dx = d.tx - d.x, dy = d.ty - d.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        // slow floating approach — taire hue canvas tak (~1.5s travel),
        // never a fast dart. Wobble keeps it organic.
        const step = st.running ? deadlineStep(raw, dur, dt) : 0;
        const spd = st.running ? Math.min(dist, Math.max(0.5, dist * 0.012, dist * step)) : 0;
        const wobble = step > 0.05 ? 0 : 1;
        if (st.running) {
          d.x += (dx / dist) * spd + sin1 * 0.45 * wobble;
          d.y += (dy / dist) * spd + cos1 * 0.35 * wobble;
          d.a = Math.min(0.95, d.a + 0.012);
        }

        if (st.running && (dist < 5 || spd >= dist)) {
          d.x = d.tx; d.y = d.ty;
          d.phase = 2; d.lt = 50;
          st.landed++;
          if (mc) { stamp(mc, d.tx, d.ty); st.revealDirty = true; }
        }
      } else if (d.phase === 2 && st.running) {
        d.a *= 0.94;
        if (--d.lt <= 0 || remaining <= 0) { d.phase = 3; d.a = 0; }
      }
    }

    // ── base wash top-up: reveal follows progress² with no jumps ──
    // Particle stamps add organic texture; the wash guarantees the curve
    // completes exactly at session end.
    if (mc) {
      const wTarget = baseWashAlpha(prog);
      if (wTarget > st.wash) {
        if (wTarget >= 1 || st.wash >= 0.999) {
          mc.fillStyle = '#fff';
          mc.fillRect(0, 0, W, H);
          st.wash = 1;
        } else {
          const delta = (wTarget - st.wash) / (1 - st.wash);
          applyWash(mc, paintRectFor(W, H), delta);
          st.wash = wTarget;
        }
        st.revealDirty = true;
      }
    }

    // ── render ──
    // Throttle the expensive mask/painting composite so landing stamps do
    // not force a full-canvas rebuild on every frame (mobile jank/flicker).
    if (st.revealDirty && now - st.lastCompose > 50) {
      composeReveal();
      st.lastCompose = now;
    }

    ctx.clearRect(0, 0, W, H);

    // painting reveal under everything
    if (st.reveal) ctx.drawImage(st.reveal, 0, 0, W, H);

    // Particles on top: flat, hard-edged dots in the palette colour — no glow
    // sprite, no halo, so nothing blooms around them. Size alone carries them.
    for (const d of dots) {
      if (d.phase >= 3 || d.a <= 0.008) continue;
      ctx.globalAlpha = d.a;
      ctx.fillStyle = colourCss(d.cr, d.cg, d.cb);
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    st.raf = requestAnimationFrame(draw);
  }, [composeReveal]);

  // ── sync props ────────────────────────────────────────────────────────────

  useEffect(() => {
    s.current.progress = progress;
    s.current.running = running;
    s.current.duration = duration;
  }, [progress, running, duration]);

  // ── mount: next painting in 1-10 sequence, load it, init, loop ────────

  useEffect(() => {
    const total = PAINTINGS.length;
    const readIdx = () => {
      try {
        return (((parseInt(localStorage.getItem(PAINT_INDEX_KEY) ?? '0', 10) || 0) % total) + total) % total;
      } catch {
        return 0;
      }
    };
    const writeIdx = (i: number) => {
      try {
        localStorage.setItem(PAINT_INDEX_KEY, String((((i % total) + total) % total)));
      } catch {
        /* storage unavailable — sequence restarts, harmless */
      }
    };
    // The session pins its artwork: leaving the focus stage (study table) and
    // coming back remounts this component, and re-reading the round-robin
    // cursor there used to swap BOTH the painting and the particle palette
    // mid-session. A valid pinned index wins and the cursor is left alone;
    // otherwise reserve the next slot exactly as before.
    const pinned = (): number | null => {
      try {
        const raw = sessionStorage.getItem(SESSION_PAINTING_KEY);
        if (raw === null) return null;
        if (!/^\d+$/.test(raw.trim())) return null;
        const n = Number(raw);
        return n >= 0 && n < total ? n : null;
      } catch {
        return null;
      }
    };
    const pinnedIdx = pinned();
    // Auth can settle after the first run (userId is a dependency): a pinned
    // slot this canvas does not show yet switches the artwork in place, so
    // the visual never ends up on a different painting than the session.
    const cur = s.current;
    if (pinnedIdx !== null && cur.img && cur.paints !== pinnedIdx) {
      cur.paintIdx = pinnedIdx;
      cur.pal = paletteFor(pinnedIdx);
      ACTIVE_PALETTE = cur.pal;
      ACTIVE_SRC = PAINTINGS[pinnedIdx].src;
      cur.img.src = PAINTINGS[pinnedIdx].src;
      cur.paints = pinnedIdx;
      return;
    }
    let idx = pinnedIdx ?? readIdx();
    let attempts = 0;
    const img = new Image();
    img.onload = () => { s.current.imgReady = true; s.current.revealDirty = true; };
    img.onerror = () => {
      console.warn('[particle-painting] painting failed to load, skipping to next:', PAINTINGS[idx].src);
      breadcrumb('painting', 'load failed, skipping', { src: PAINTINGS[idx].src });
      attempts += 1;
      if (attempts >= total) return; // all failed — stay blank, never loop forever
      idx = (idx + 1) % total;
      writeIdx(idx + 1);
      ACTIVE_SRC = PAINTINGS[idx].src; // the fallback is what actually shows
      s.current.paints = idx;
      img.src = PAINTINGS[idx].src;
    };
    s.current.paintIdx = idx;
    s.current.paints = idx;
    s.current.pal = paletteFor(idx);
    ACTIVE_PALETTE = s.current.pal;
    ACTIVE_SRC = PAINTINGS[idx].src;
    img.src = PAINTINGS[idx].src;
    if (pinnedIdx === null) {
      writeIdx(idx + 1); // reserve: next session continues the sequence
      // Pin this artwork to the live session (only when one is running) so a
      // remount or an OS kill restores the same painting and palette.
      try {
        if (sessionStorage.getItem(SESSION_START_KEY) !== null) {
          sessionStorage.setItem(SESSION_PAINTING_KEY, String(idx));
          if (userId) setDurablePaintingIndex(userId, idx);
        }
      } catch {
        /* storage unavailable — the session just re-picks, harmless */
      }
    }
    // Warm the HTTP cache for the following painting (silent, no handlers).
    const warm = new Image();
    warm.src = PAINTINGS[(idx + 1) % total].src;
    s.current.img = img;

    init();
    s.current.raf = requestAnimationFrame(draw);
    const ro = new ResizeObserver(init);
    if (canvasRef.current) ro.observe(canvasRef.current);
    return () => { cancelAnimationFrame(s.current.raf); ro.disconnect(); };
  }, [init, draw, userId]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    />
  );
}
