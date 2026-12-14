import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, X } from 'lucide-react';

export interface TourStep {
  id: string;
  title: string;
  body: string;
  /** First match is the target; all matches are unioned for a highlight box. */
  selectors: string[];
  /** Used when the primary target is unavailable (e.g. "+" at 3 dreams). */
  fallbackSelectors?: string[];
  radius?: number;
  /** Tree step puts the card at the bottom so it never hides the growth. */
  bottomCard?: boolean;
}

const STEPS: TourStep[] = [
  {
    id: 'tree',
    title: "Today's tree",
    body: 'Your tree grows with today\'s focus time. The glass card fills as you study; reach your daily target for full bloom. It resets every midnight.',
    selectors: ['[data-tour="today-tree"]', '[data-tour="tree"]'],
    radius: 18,
    bottomCard: true,
  },
  {
    id: 'dreams',
    title: 'Your dream',
    body: 'Your dream card sits beside the tree. It stays visible while you work toward it — tap × to remove it and the + button returns.',
    selectors: ['[data-dream-circle]', '[data-tour="dreams-label"]'],
    fallbackSelectors: ['[data-tour="dreams"]'],
    radius: 26,
  },
  {
    id: 'add',
    title: 'Add a dream',
    body: 'Tap + to add what you are working toward. It remains on the card for the whole goal.',
    selectors: ['[data-tour="add-dream"]'],
    fallbackSelectors: ['[data-tour="dreams-label"]', '[data-tour="dreams"]'],
    radius: 9999,
  },
  {
    id: 'tracker',
    title: 'Glass day tracker',
    body: 'Each glass box is one day. It fills as you study; a tick or cross marks the day. Scroll below for your full goal history.',
    selectors: ['[data-tour="discipline-tracker"]'],
    radius: 18,
  },
];

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp = (min: number, value: number, max: number) => Math.min(max, Math.max(min, value));

function unionRect(elements: HTMLElement[]): Box | null {
  if (elements.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const el of elements) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  if (!Number.isFinite(left) || right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function findTargets(selectors: string[]): HTMLElement[] {
  return selectors.flatMap((selector) =>
    Array.from(document.querySelectorAll<HTMLElement>(selector)),
  );
}

function firstTargetElement(step: TourStep): HTMLElement | null {
  return (
    findTargets(step.selectors)[0] ??
    (step.fallbackSelectors ? findTargets(step.fallbackSelectors)[0] : null) ??
    null
  );
}

function targetFor(step: TourStep): Box | null {
  const primary = unionRect(findTargets(step.selectors));
  if (primary) return primary;
  return step.fallbackSelectors
    ? unionRect(findTargets(step.fallbackSelectors))
    : null;
}

/**
 * One-time coach-mark tour. Built for the Compete screen and reusable: pass
 * `steps` (default: the Compete ones) for another screen's tour. Rendered in
 * a body portal so it sits above the mobile header/nav, with a cut-out
 * spotlight on the step's real element and a compact dark-glass card.
 * Outside taps are inert.
 */
export default function CompeteTour({
  onClose,
  steps = STEPS,
  label = "Compete guided tour",
}: {
  onClose: () => void;
  steps?: TourStep[];
  label?: string;
}) {
  const [step, setStep] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1024,
    h: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));
  const nextRef = useRef<HTMLButtonElement>(null);
  const current = steps[step];
  const last = step === steps.length - 1;
  const addButtonPresent =
    typeof document !== 'undefined' && document.querySelector('[data-tour="add-dream"]') !== null;
  const body =
    current.id === 'add' && !addButtonPresent
      ? 'You already have your dream. Tap × to remove it, and the + button returns.'
      : current.body;

  useLayoutEffect(() => {
    const target = firstTargetElement(current);
    if (!target) {
      // Missing element: skip the step instead of showing a broken spotlight.
      if (last) onClose();
      else setStep((value) => Math.min(steps.length - 1, value + 1));
      return;
    }
    const rect = target.getBoundingClientRect();
    if (rect.top < 12 || rect.bottom > window.innerHeight - 12) {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setBox(targetFor(current));
        setViewport({ w: window.innerWidth, h: window.innerHeight });
      });
    };
    measure();
    const settle = window.setTimeout(measure, 140);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [current, last, onClose, steps.length]);

  useEffect(() => {
    nextRef.current?.focus();
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pad = 6;
  const spot = box
    ? {
        left: Math.max(0, box.left - pad),
        top: Math.max(0, box.top - pad),
        width: box.width + pad * 2,
        height: box.height + pad * 2,
      }
    : null;

  const cardWidth = Math.min(330, viewport.w - 24);
  const cardHeight = 196;
  let cardLeft = box ? box.left + box.width / 2 - cardWidth / 2 : viewport.w / 2 - cardWidth / 2;
  cardLeft = clamp(12, cardLeft, viewport.w - cardWidth - 12);

  let cardTop: number;
  if (current.bottomCard) {
    cardTop = viewport.h - cardHeight - 16;
  } else if (box) {
    const below = box.top + box.height + 14;
    const above = box.top - cardHeight - 14;
    cardTop = below + cardHeight <= viewport.h - 12 ? below : above >= 12 ? above : viewport.h - cardHeight - 12;
  } else {
    cardTop = viewport.h / 2 - cardHeight / 2;
  }
  cardTop = clamp(12, cardTop, viewport.h - cardHeight - 12);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
    >
      {spot ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed"
          style={{
            left: spot.left,
            top: spot.top,
            width: spot.width,
            height: spot.height,
            borderRadius: current.radius ?? 18,
            boxShadow:
              '0 0 0 9999px rgba(0,0,0,.72), 0 0 0 1px rgba(246,227,186,.7), 0 0 34px rgba(246,227,186,.22)',
          }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-black/70" />
      )}

      <div
        className="fixed rounded-[1.15rem] border border-[#f6e3ba]/20 bg-[#12150f]/95 p-4 text-stone-100 shadow-[0_24px_70px_rgba(0,0,0,.65)] backdrop-blur-xl"
        style={{ left: cardLeft, top: cardTop, width: cardWidth }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="text-[10px] font-bold uppercase tracking-[.2em] text-[#f6e3ba]/80">
            Step {step + 1} of {steps.length}
          </div>
          <button
            type="button"
            data-android-back-close
            onClick={onClose}
            aria-label="Skip tour"
            className="flex h-6 w-6 items-center justify-center rounded-full text-stone-500 transition hover:bg-white/[.06] hover:text-stone-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <h3 className="mt-2 font-display text-lg font-extrabold tracking-[-.02em] text-stone-50">
          {current.title}
        </h3>
        <p aria-live="polite" className="mt-1.5 text-[12px] leading-5 text-stone-400">
          {body}
        </p>

        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            type="button"
            data-android-back-close
            onClick={onClose}
            className="text-[11px] font-semibold text-stone-500 transition hover:text-stone-300"
          >
            Skip
          </button>
          <button
            ref={nextRef}
            type="button"
            onClick={() => {
              if (last) onClose();
              else setStep((s) => Math.min(steps.length - 1, s + 1));
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#f6e3ba] px-4 py-2 text-[11px] font-extrabold text-[#11130f] transition hover:bg-[#fff1cf] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f6e3ba]"
          >
            {last ? 'Got it' : 'Next'}
            {last ? <Check className="h-3.5 w-3.5" /> : <ArrowRight className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
