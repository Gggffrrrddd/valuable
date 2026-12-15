/**
 * Smooth curve through the points that is monotone on every segment, so it
 * can never overshoot below the 0 baseline (or above a peak) between points.
 * Fritsch–Carlson tangents: data values are untouched, only the curvature
 * between them changes. The old uniform Catmull–Rom control points let the
 * curve dip under 0 right before a zero day, which is what it fixes.
 */
export function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return "";
  if (pts.length < 3)
    return pts
      .map(
        (p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      )
      .join(" ");
  const n = pts.length;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const h = pts[i + 1].x - pts[i].x;
    dx.push(h);
    slope.push(h === 0 ? 0 : (pts[i + 1].y - pts[i].y) / h);
  }
  // Start/end tangents: chord slopes (keeps the existing flatter look).
  const m: number[] = new Array(n);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    const s0 = slope[i - 1];
    const s1 = slope[i];
    if (s0 * s1 <= 0) {
      m[i] = 0; // local peak/valley (incl. a zero day): flat there
    } else {
      const h0 = dx[i - 1];
      const h1 = dx[i];
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / s0 + w2 / s1);
    }
  }
  // Fritsch–Carlson limiter: no tangent may exceed 3x the segment slope,
  // which is exactly what guarantees the cubic stays monotone.
  for (let i = 0; i < n - 1; i++) {
    const s = slope[i];
    if (s === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / s;
    const b = m[i + 1] / s;
    const hyp = Math.hypot(a, b);
    if (hyp > 3) {
      m[i] = (3 * a * s) / hyp;
      m[i + 1] = (3 * b * s) / hyp;
    }
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    // Monotone tangents: the control points stay between the two data
    // points, so the segment can not swing below the lower one.
    const c1y = pts[i].y + m[i] * h;
    const c2y = pts[i + 1].y - m[i + 1] * h;
    d += ` C ${(pts[i].x + h).toFixed(1)} ${c1y.toFixed(1)}, ${(pts[i + 1].x - h).toFixed(1)} ${c2y.toFixed(1)}, ${pts[i + 1].x.toFixed(1)} ${pts[i + 1].y.toFixed(1)}`;
  }
  return d;
}

export type TrendMode = "line" | "bar";
