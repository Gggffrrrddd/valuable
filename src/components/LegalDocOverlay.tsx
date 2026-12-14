import { useCallback, useEffect, useRef } from "react";
import { ArrowLeft } from "lucide-react";
import { absoluteUrl, openExternalUrl } from "@/lib/externalLinks";
import {
  isLegalHistoryEntry,
  legalDocPath,
  legalDocTitle,
  legalDocWebPath,
  setOpenLegalDoc,
  useOpenLegalDoc,
} from "@/lib/legalDocs";

const LOAD_FALLBACK_MS = 8000;

/**
 * Full-screen in-app reader for the bundled legal pages. Same origin
 * (https://localhost/privacy.html), so it works with no connection.
 */
export default function LegalDocOverlay() {
  const doc = useOpenLegalDoc();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const loadedRef = useRef(false);

  const close = useCallback(() => {
    setOpenLegalDoc(null);
  }, []);

  /** Only if the bundled page cannot load: reuse the Custom Tab fallback. */
  useEffect(() => {
    if (!doc) return;
    loadedRef.current = false;
    const timer = window.setTimeout(() => {
      if (loadedRef.current) return;
      setOpenLegalDoc(null);
      void openExternalUrl(absoluteUrl(legalDocWebPath(doc)));
    }, LOAD_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [doc]);

  if (!doc) return null;

  const requestClose = () => {
    if (isLegalHistoryEntry()) {
      try {
        window.history.back();
        return;
      } catch {
        /* fall through to a direct close */
      }
    }
    close();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-[#090b0a] text-stone-100"
      role="dialog"
      aria-modal="true"
      aria-label={legalDocTitle(doc)}
    >
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
        <button
          type="button"
          data-android-back-close
          onClick={requestClose}
          className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[.16em] text-stone-400 transition hover:text-stone-100"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
        <span className="truncate text-sm font-semibold text-stone-200">
          {legalDocTitle(doc)}
        </span>
      </div>
      <iframe
        key={doc}
        ref={frameRef}
        title={legalDocTitle(doc)}
        src={legalDocPath(doc)}
        className="h-full w-full flex-1 border-0 bg-[#f6f3ec]"
        onLoad={() => {
          loadedRef.current = true;
          // A link inside the page that leaves the document returns to the app.
          try {
            const path = frameRef.current?.contentWindow?.location.pathname;
            // Ignore about:blank; only a real in-app navigation closes us.
            if (path && path.startsWith("/") && path !== legalDocPath(doc)) {
              close();
            }
          } catch {
            /* cross-origin: keep the overlay open */
          }
        }}
        onError={() => {
          setOpenLegalDoc(null);
          void openExternalUrl(absoluteUrl(legalDocWebPath(doc)));
        }}
      />
    </div>
  );
}
