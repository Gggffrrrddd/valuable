import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isNativeApp } from "@/lib/externalLinks";
import {
  buildVideoMask,
  DEFAULT_VIDEO_MASK,
  type PlacementTransform,
  type VideoMask,
} from "./placementConfig";

/**
 * Daily-tree background video for the Compete view.
 *
 * The boy-watering-tree clip is a DAILY ritual: `progress` (0..1) is today's
 * tracked focus vs the daily target, and the video seeks to the matching
 * frame — 0 = bare seedling, 1 = fully grown tree with fruit.
 *
 * Instead of chroma-keying the background by colour (which can leave a
 * fringe / colour shift), the background is handled with a purely geometric
 * CSS mask: an opaque safe zone covers the tree and the top/sides fade out
 * to the box edges. No pixel of the video is ever recoloured.
 */
const VIDEO_SRC = "/visuals/compete/tree-growth-2.mp4";

export default function TreeVideo({
  transform,
  mask = DEFAULT_VIDEO_MASK,
  progress = 1,
  preview = false,
}: {
  transform: PlacementTransform;
  mask?: VideoMask;
  progress?: number;
  preview?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const target = Math.min(1, Math.max(0, progress));
  /** Last frame shown, so a refresh eases from the old stage to the new one. */
  const shownRef = useRef(target);
  const rafRef = useRef<number | null>(null);
  const { image, size, repeat } = useMemo(() => buildVideoMask(mask), [mask]);

  // Native: Capacitor's WebViewLocalServer answers a Range request for a
  // bundled asset with 206 + the right Content-Range header, but the body is
  // the file from byte 0 (it never skips to the requested offset), so the
  // demuxer can ask for the tail and get the head. A Blob makes the whole file
  // in-memory seekable, which is what this clip needs: it is seek-driven (no
  // playback), so every frame is a seek. The blob type is set explicitly - an
  // empty MIME type is not sniffed by the WebView media stack - and the byte
  // count is logged, so a truncated bundle is visible in `adb logcat`.
  const nativePlatform = useMemo(() => isNativeApp(), []);
  const [src, setSrc] = useState<string | null>(
    nativePlatform ? null : VIDEO_SRC,
  );
  const [hasFrame, setHasFrame] = useState(!nativePlatform);

  useEffect(() => {
    if (!nativePlatform) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    void fetch(VIDEO_SRC, controller ? { signal: controller.signal } : undefined)
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.arrayBuffer();
      })
      .then((buffer) => {
        if (cancelled) return;
        const blob = new Blob([buffer], { type: "video/mp4" });
        console.info("[tree-video] blob ready", blob.size, "bytes");
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch((err) => {
        // Keep the card's own dark/soil background: the element stays hidden,
        // so there is never a blank gap and never the grey play glyph.
        console.error("[tree-video] could not load clip", err);
      });
    return () => {
      cancelled = true;
      controller?.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [nativePlatform]);

  // A decoded frame can exist without `loadeddata` ever firing for a paused,
  // seeked Blob in the Android WebView. Reveal on the media events *and* on a
  // short fallback timer that checks readyState (HAVE_CURRENT_DATA or better),
  // so a real frame is on screen but the placeholder never is.
  useEffect(() => {
    if (!nativePlatform || !src) return;
    const video = videoRef.current;
    if (!video) return;
    const check = () => {
      if (video.readyState >= 2) setHasFrame(true);
    };
    check();
    const timer = window.setTimeout(check, 1500);
    return () => window.clearTimeout(timer);
  }, [nativePlatform, src]);

  const seekTo = useCallback((value: number) => {
    const video = videoRef.current;
    if (!video) return;
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    // Never seek to exactly `duration`: at end-of-stream the WebView can finish
    // the seek without decoding a frame, which would leave the tree blank at
    // 100% progress. A few frames short always has a picture.
    const time = Math.min(
      Math.max(0, duration * value),
      Math.max(0, duration - 0.08),
    );
    if (Math.abs(video.currentTime - time) < 0.01) return;
    try {
      video.currentTime = time;
    } catch {
      /* slow mobile networks may reject early seeks — canplay retries */
    }
  }, []);

  // Reveal only when the element actually holds a frame (HAVE_CURRENT_DATA or
  // better): `seeked` can complete at the very end of a clip without one.
  const markFrame = useCallback(() => {
    const video = videoRef.current;
    if (video && video.readyState >= 2) setHasFrame(true);
  }, []);

  const reportMediaError = useCallback(() => {
    const error = videoRef.current?.error;
    console.error("[tree-video] media error", error?.code, error?.message);
  }, []);

  // The first frame can arrive after metadata; always restore the latest
  // progress (and any in-flight easing) when the clip becomes seekable.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const setTime = () => {
      if (!preview) seekTo(shownRef.current);
    };
    if (video.readyState >= 1) setTime();
    video.addEventListener("loadedmetadata", setTime);
    video.addEventListener("canplay", setTime);
    return () => {
      video.removeEventListener("loadedmetadata", setTime);
      video.removeEventListener("canplay", setTime);
    };
  }, [seekTo, preview]);

  // Before Start, play the clip once at half speed and hold the full-bloom
  // frame (never loop back to the seedling). Start pauses it and hands the
  // playhead to today's progress (the normal growth behavior).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!preview) {
      video.loop = false;
      video.pause();
      seekTo(shownRef.current);
      return;
    }

    video.loop = false;
    video.playbackRate = 0.5;
    const stopAtBloom = () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;
      const bloom = video.duration * 0.97;
      if (video.currentTime >= bloom) {
        video.pause();
        try {
          video.currentTime = bloom;
        } catch {
          /* last frame is already visible */
        }
      }
    };
    video.addEventListener("timeupdate", stopAtBloom);
    void video.play().catch(() => {
      /* muted autoplay can still be blocked; first frame stays visible */
    });
    return () => video.removeEventListener("timeupdate", stopAtBloom);
  }, [preview, seekTo, src]);

  // Android WebView can leave the element paused with no decoded frame when
  // playback never started (and this MP4 keeps its moov atom at the end, so
  // metadata arrives late). Chromium then paints its media placeholder - the
  // big grey play glyph - over the dark card. Prime the first frame and retry
  // on the first gesture / next foreground; the growth seek is untouched.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let primed = false;
    let errorRetries = 0;

    const prime = () => {
      if (cancelled || primed) return;
      try {
        // WebView autoplay checks the attribute, not only the property.
        video.muted = true;
        video.setAttribute("muted", "");
        video.setAttribute("playsinline", "");
        video.setAttribute("webkit-playsinline", "");
      } catch {
        /* the property above is what playback uses */
      }
      let started: Promise<void> | undefined;
      try {
        started = video.play();
      } catch {
        return;
      }
      if (!started || typeof started.then !== "function") {
        primed = true;
        return;
      }
      void started
        .then(() => {
          if (cancelled) return;
          primed = true;
          // The preview ritual owns playback; the paused tree only needs one
          // decoded frame, which is what removes the placeholder.
          if (preview) return;
          window.setTimeout(() => {
            if (cancelled) return;
            try {
              video.pause();
            } catch {
              /* the frame is already painted */
            }
          }, 160);
        })
        .catch(() => {
          /* blocked until a gesture - retried by the listeners below */
        });
    };

    const retry = () => prime();
    const onVisibility = () => {
      if (!document.hidden) prime();
    };
    const onError = () => {
      if (cancelled || errorRetries >= 1) return;
      errorRetries += 1;
      try {
        video.load();
      } catch {
        /* keep whatever is painted */
      }
    };

    prime();
    video.addEventListener("loadeddata", retry);
    video.addEventListener("canplay", retry);
    video.addEventListener("pointerdown", retry);
    video.addEventListener("error", onError);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      video.removeEventListener("loadeddata", retry);
      video.removeEventListener("canplay", retry);
      video.removeEventListener("pointerdown", retry);
      video.removeEventListener("error", onError);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [preview]);

  // Ease the video playhead to the new progress instead of cutting to it.
  // The displayed value tracks every tick, while actual seeks are throttled
  // so mobile browsers are not flooded with decoder requests.
  useEffect(() => {
    if (preview) {
      shownRef.current = target;
      return;
    }
    const from = shownRef.current;
    const to = target;
    if (Math.abs(to - from) < 0.001) {
      shownRef.current = to;
      seekTo(to);
      return;
    }

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const started = performance.now();
    const DURATION_MS = 900;
    let lastSeek = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / DURATION_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      const value = from + (to - from) * eased;
      shownRef.current = value;

      if (now - lastSeek >= 70 || t === 1) {
        seekTo(value);
        lastSeek = now;
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        shownRef.current = to;
        seekTo(to);
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [target, seekTo, preview]);

  return (
    <video
      ref={videoRef}
      src={src ?? undefined}
      muted
      playsInline
      controls={false}
      disablePictureInPicture
      preload="auto"
      autoPlay={preview}
      loop={false}
      onLoadedData={markFrame}
      onCanPlay={markFrame}
      onSeeked={markFrame}
      onError={reportMediaError}
      // Never show the native media placeholder (the big grey play glyph):
      // the element stays transparent until a real frame is decoded, so the
      // existing static background shows through instead.
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${nativePlatform && !hasFrame ? "opacity-0" : "opacity-100"}`}
      style={{
        transform: `translate(${transform.x}%, ${transform.y}%) scale(${transform.zoom}) rotate(${transform.rot ?? 0}deg)`,
        // screen blend: the video's near-black background becomes exactly the
        // app background behind it, so no dark halo is visible in the fade zone
        mixBlendMode: "screen",
        maskImage: image,
        WebkitMaskImage: image,
        maskSize: size,
        WebkitMaskSize: size,
        maskRepeat: repeat,
        WebkitMaskRepeat: repeat,
      }}
    />
  );
}
