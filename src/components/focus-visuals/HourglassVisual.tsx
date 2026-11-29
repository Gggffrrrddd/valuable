import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { FocusVisualProps } from './types';
import { isNativeApp } from '@/lib/externalLinks';

interface HourglassProps extends FocusVisualProps {
  duration: number;
  running: boolean;
}

const VIDEO_DURATION = 1799.9;
const MASK_URL = '/visuals/hourglass/hourglass-mask-source.png';
/** Web keeps streaming the Cloudinary copy, exactly as before. */
const REMOTE_VIDEO_URL =
  'https://res.cloudinary.com/r5wvbpys/video/upload/v1795694074/horglass-valuable_fk4RmdoG.mp4';
/** The same clip, bundled with the app for offline native playback. */
const LOCAL_VIDEO_URL = '/visuals/hourglass/hourglass.mp4';
const MASK_ALIGNMENT = {
  x: 0.49851190476190477,
  y: 0.4999999999999999,
  scale: 1.35,
};

const SESSION_COLOR_TINTS = [
  { hue: 0, saturate: 1.2, label: 'amber-orange' },
  { hue: 30, saturate: 1.25, label: 'gold-topaz' },
  { hue: 200, saturate: 1.3, label: 'blue-sapphire' },
  { hue: 280, saturate: 1.25, label: 'purple-violet' },
  { hue: 340, saturate: 1.3, label: 'red-ruby' },
  { hue: 120, saturate: 1.2, label: 'green-emerald' },
  { hue: 170, saturate: 1.25, label: 'teal-aquamarine' },
  { hue: 300, saturate: 1.3, label: 'magenta-amethyst' },
  { hue: 50, saturate: 1.2, label: 'yellow-citrine' },
  { hue: 260, saturate: 1.25, label: 'indigo-lapis' },
];

export default function HourglassVisual({ progress, duration, running }: HourglassProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoEndedRef = useRef(false);
  const [loaded, setLoaded] = useState(false);
  // If the clip cannot be read the shimmer is swapped for a calm dark
  // placeholder instead of spinning forever.
  const [videoFailed, setVideoFailed] = useState(false);
  const [videoEnded, setVideoEnded] = useState(false);
  const [maskDataUrl, setMaskDataUrl] = useState<string | null>(null);
  const [sessionColor] = useState(() => SESSION_COLOR_TINTS[Math.floor(Math.random() * SESSION_COLOR_TINTS.length)]);

  // Native: Capacitor's WebViewLocalServer answers a Range request for a
  // bundled asset with 206 + Content-Range, but the body is always the file
  // from byte 0 — it never skips to the requested offset. This clip keeps its
  // moov atom at the END, so the demuxer asks for the tail, gets the head and
  // never parses the metadata. A Blob makes the whole file in-memory seekable,
  // so the bundled copy plays with no re-encode and no server change (the same
  // approach the Compete tree clip uses).
  const nativePlatform = useMemo(() => isNativeApp(), []);
  const [src, setSrc] = useState<string | null>(
    nativePlatform ? null : REMOTE_VIDEO_URL,
  );

  useEffect(() => {
    if (!nativePlatform) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    const controller =
      typeof AbortController === 'function' ? new AbortController() : null;
    void fetch(LOCAL_VIDEO_URL, controller ? { signal: controller.signal } : undefined)
      .then((res) =>
        res.ok ? res.blob() : Promise.reject(new Error(String(res.status))),
      )
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        // Unreadable asset: no load event will ever fire, so surface the
        // existing .hourglass-unavailable fallback instead of the shimmer.
        if (!cancelled) setVideoFailed(true);
      });
    return () => {
      cancelled = true;
      controller?.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [nativePlatform]);
  const complete = progress >= 1;
  // Guard against a zero/invalid duration (e.g. preview or fallback renders):
  // a non-finite playbackRate throws and would crash the component.
  const playbackRate = duration > 0 ? VIDEO_DURATION / duration : 1;
  const videoStyle: CSSProperties = {
    opacity: maskDataUrl ? 1 : 0,
    maskImage: maskDataUrl ? `url(${maskDataUrl})` : undefined,
    WebkitMaskImage: maskDataUrl ? `url(${maskDataUrl})` : undefined,
    maskRepeat: 'no-repeat',
    WebkitMaskRepeat: 'no-repeat',
    maskSize: '100% 100%',
    WebkitMaskSize: '100% 100%',
    maskPosition: '0 0',
    WebkitMaskPosition: '0 0',
    filter: duration > 0 ? `hue-rotate(${sessionColor.hue}deg) saturate(${sessionColor.saturate})` : undefined,
  };

  const handleEnded = () => {
    videoEndedRef.current = true;
    setVideoEnded(true);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !loaded) return;

    if (running && !videoEndedRef.current && !complete) {
      if (progress === 0) video.currentTime = 0;
      video.playbackRate = playbackRate;
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [running, loaded, playbackRate, progress, complete, videoEnded]);

  useEffect(() => {
    if (progress === 0) {
      videoEndedRef.current = false;
      setVideoEnded(false);
    }
  }, [progress]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !loaded || !complete) return;
    video.pause();
  }, [complete, loaded]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const image = new Image();
    const createMask = () => {
      if (cancelled) return;
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(rect.width * pixelRatio);
      canvas.height = Math.round(rect.height * pixelRatio);
      const context = canvas.getContext('2d');
      if (!context) return;

      const width = rect.width * MASK_ALIGNMENT.scale;
      const height = width * image.naturalHeight / image.naturalWidth;
      context.scale(pixelRatio, pixelRatio);
      context.drawImage(
        image,
        rect.width * MASK_ALIGNMENT.x - width / 2,
        rect.height * MASK_ALIGNMENT.y - height / 2,
        width,
        height,
      );
      setMaskDataUrl(canvas.toDataURL('image/png'));
    };

    image.onload = createMask;
    image.src = MASK_URL;
    const observer = new ResizeObserver(createMask);
    observer.observe(container);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`hybrid-hourglass ${complete ? 'hybrid-hourglass-complete' : ''}`}
      role="img"
      aria-label={`Hourglass ${Math.round(progress * 100)} percent complete`}
    >
      <div 
        className="hourglass-ambient" 
        style={{ 
          filter: duration > 0 ? `hue-rotate(${sessionColor.hue}deg) saturate(${sessionColor.saturate})` : undefined 
        }} 
      />
      {!loaded && !videoFailed && <div className="hourglass-loading" />}
      {videoFailed && <div className="hourglass-unavailable" />}
      <video
        ref={videoRef}
        className="hourglass-video"
        style={videoStyle}
        crossOrigin="anonymous"
        preload="auto"
        muted
        playsInline
        src={src ?? undefined}
        onLoadedData={() => setLoaded(true)}
        onError={() => setVideoFailed(true)}
        onEnded={handleEnded}
        aria-hidden="true"
      />
    </div>
  );
}
