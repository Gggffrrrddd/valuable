import { Capacitor } from '@capacitor/core';
import type { Stats } from './stats';
import { shareImageNative } from './nativeShare';
import { smoothPath, type TrendMode } from './statsTrend';

export type ShareType = 'full' | 'streak' | 'milestone' | 'weekly';
export type ShareMilestone = Stats['milestones'][number];

export interface ShareData {
  type: ShareType;
  stats: Stats;
  milestone?: ShareMilestone;
  trendMode?: TrendMode;
  range?: 30 | 90;
}

const lime = '#c5fa64';
const white = '#f7f8f1';
const muted = '#b2bbae';
const gold = '#ffda96';
const blue = '#60a5fa';

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function days(count: number) {
  return `${count} ${count === 1 ? 'day' : 'days'}`;
}

function drawCard({ type, stats, milestone, trendMode = 'line', range = 30 }: ShareData) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = type === 'full' ? 1920 : 1080;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Image rendering unavailable');

  const text = (value: string, x: number, y: number, size: number,
    color = white, width = 936, align: CanvasTextAlign = 'left', weight = 700) => {
    const font = (px: number) => `${weight} ${px}px "DM Sans", system-ui, sans-serif`;
    ctx.font = font(size);
    const measured = ctx.measureText(value).width;
    if (measured > width) {
      ctx.font = font(Math.max(30, Math.floor(size * width / measured)));
      if (ctx.measureText(value).width > width) {
        const chars = Array.from(value).slice(0, 80);
        while (chars.length && ctx.measureText(chars.join('') + '…').width > width) chars.pop();
        value = chars.join('') + '…';
      }
    }
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  };
  const box = (x: number, y: number, w: number, h: number, radius: number, color: string) => {
    if (w <= 0 || h <= 0) return;
    const r = Math.min(radius, w / 2, h / 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.fill();
  };
  const background = ctx.createLinearGradient(0, 0, 700, canvas.height);
  background.addColorStop(0, '#1e2b1c');
  background.addColorStop(0.45, '#101510');
  background.addColorStop(1, '#0b0e0c');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Draw the timer mark and dial directly so sharing never waits for assets.
  ctx.lineCap = 'round';
  for (let i = 0; i < 60; i++) {
    const angle = i * Math.PI / 30;
    const radius = i % 5 ? 248 : 218;
    ctx.strokeStyle = i % 5 ? '#344434' : '#59704b';
    ctx.lineWidth = i % 5 ? 4 : 8;
    ctx.beginPath();
    ctx.moveTo(1030 + Math.cos(angle) * radius, 40 + Math.sin(angle) * radius);
    ctx.lineTo(1030 + Math.cos(angle) * 269, 40 + Math.sin(angle) * 269);
    ctx.stroke();
  }
  box(72, 76, 67, 67, 34, lime);
  ctx.strokeStyle = '#1b2414';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(105, 113, 16, 0, Math.PI * 2);
  ctx.moveTo(100, 90);
  ctx.lineTo(110, 90);
  ctx.moveTo(105, 113);
  ctx.lineTo(113, 106);
  ctx.stroke();
  text('Valuable.', 155, 126, 49);

  const series = range === 90 ? stats.last90Days : stats.last30Days;
  const peak = Math.max(0, ...series.map(day => day.minutes));
  const trend = (top: number, height: number) => {
    const baseline = top + height;
    const scale = height / Math.max(1, peak);
    if (trendMode === 'line' && series.length > 1) {
      const line = new Path2D(smoothPath(series.map(({ minutes }, i) => ({
        x: 120 + i * 840 / (series.length - 1),
        y: baseline - minutes * scale,
      }))));
      ctx.lineWidth = 6;
      ctx.strokeStyle = blue;
      ctx.stroke(line);
      line.lineTo(960, baseline);
      line.lineTo(120, baseline);
      ctx.fillStyle = 'rgba(96,165,250,0.15)';
      ctx.fill(line);
    } else {
      const step = 840 / Math.max(series.length, 1);
      series.forEach(({ minutes }, index) => {
        const h = Math.max(5, Math.round(minutes * scale));
        box(120 + index * step, baseline - h, step * 0.7, h, 10, minutes ? blue : '#39516d');
      });
    }
    text(`Last ${range} days`, 120, top + height + 54, 31, muted, 400, 'left', 500);
    text('Today', 960, top + height + 54, 31, muted, 400, 'right', 500);
  };

  if (type === 'full') {
    text('MY FOCUS REPORT', 72, 273, 36, lime);
    text(duration(stats.totalMinutes), 65, 453, 170);
    text('Total focus time', 75, 521, 42, muted, 900, 'left', 500);

    box(72, 600, 454, 213, 36, lime);
    text(days(stats.currentStreak), 110, 704, 74, '#16220a', 378);
    text('Current streak', 110, 767, 36, '#32451c');
    box(554, 600, 454, 213, 36, '#263026');
    text(String(stats.sessionsCompleted), 592, 704, 74, white, 378);
    text('Sessions completed', 592, 767, 36, muted, 378);

    box(72, 851, 936, 415, 36, '#192019');
    text('Daily focus', 120, 935, 48);
    text('Peak  ·  ' + duration(peak), 960, 934, 34, muted, 360, 'right', 500);
    trend(985, 180);

    text(stats.subjects.length ? 'Top subjects' : 'Highlights', 72, 1380, 56);
    const subjects = stats.subjects.slice(0, 4);
    if (!subjects.length) {
      text('This week', 72, 1492, 40, muted);
      text(duration(stats.weekMinutes), 1008, 1492, 46, lime, 510, 'right');
      text('Longest streak', 72, 1600, 40, muted);
      text(days(stats.longestStreak), 1008, 1600, 46, gold, 510, 'right');
    }
    subjects.forEach(({ name, percentage, minutes }, index) => {
      const y = 1470 + index * 110;
      text(name, 72, y, 40, white, 545);
      text(duration(minutes), 842, y, 36, muted, 210, 'right', 500);
      text(Math.round(percentage) + '%', 1008, y, 38, blue, 144, 'right');
      box(72, y + 24, 936, 13, 7, '#293129');
      box(72, y + 24, 936 * Math.min(1, percentage / 100), 13, 7, blue);
    });
  } else if (type === 'milestone') {
    if (!milestone) throw new Error('Missing milestone');
    box(414, 225, 252, 252, 126, '#483921');
    box(438, 249, 204, 204, 102, gold);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5 - Math.PI / 2;
      const r = i % 2 ? 34 : 74;
      ctx.lineTo(540 + Math.cos(angle) * r, 351 + Math.sin(angle) * r);
    }
    ctx.fillStyle = '#3b2b15';
    ctx.fill();
    text('MILESTONE UNLOCKED', 540, 613, 38, gold, 936, 'center');
    text(milestone.title, 540, 770, 114, white, 936, 'center');
    text(milestone.description, 540, 867, 44, muted, 936, 'center', 500);
  } else {
    const weekly = type === 'weekly';
    text(weekly ? 'THIS WEEK’S FOCUS' : 'CURRENT STREAK', 72, 305, 38, lime);
    text(weekly ? duration(stats.weekMinutes) : days(stats.currentStreak), 65, 490, 170);
    let detail = 'Last week  ·  ' + duration(stats.lastWeekMinutes);
    if (stats.lastWeekMinutes > 0) {
      const change = Math.round((stats.weekMinutes / stats.lastWeekMinutes - 1) * 100);
      detail = `${change > 0 ? '+' : ''}${change}% vs last week`;
    }
    text(weekly ? detail : 'Personal best  ·  ' + days(stats.longestStreak), 75, 580, 46, gold);
    box(72, 665, 936, 343, 36, '#1c241c');
    text('Daily focus', 120, 742, 40);
    trend(786, 116);
  }
  return canvas;
}

// Each refresh creates a new Stats object. Share only the current snapshot,
// including when a tap arrives while the background encode is still running.
const images = new WeakMap<Stats, Map<string, Promise<Blob>>>();

export function prepareShareImage(data: ShareData): Promise<Blob> {
  const key = data.type === 'milestone' ? 'milestone-' + data.milestone?.id
    : `${data.type}-${data.trendMode ?? 'line'}-${data.range ?? 30}`;
  const cards = images.get(data.stats) ?? new Map<string, Promise<Blob>>();
  images.set(data.stats, cards);
  const cached = cards.get(key);
  if (cached) return cached;

  const image = new Promise<Blob>((resolve, reject) => {
    const canvas = drawCard(data);
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error('Image encoding failed'));
    }, Capacitor.isNativePlatform() ? 'image/jpeg' : 'image/png', 0.93);
  }).catch(error => {
    cards.delete(key);
    throw error;
  });
  cards.set(key, image);
  return image;
}

export async function generateShareImage(data: ShareData) {
  const blob = await prepareShareImage(data);
  const ext = blob.type === 'image/jpeg' ? 'jpg' : 'png';
  const filename = `valuable-stats-${Date.now()}.${ext}`;
  if (await shareImageNative(blob, filename)) return;
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ title: 'My Focus Stats', files: [file] });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
