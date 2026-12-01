/**
 * Native-only in-app reader for the legal pages. The HTML files in /public
 * stay the single source: the overlay loads them from the bundled app assets
 * (https://localhost/privacy.html), so they work with no connection. On the
 * web the plain anchors keep navigating to /privacy, /terms and /refund.
 */
import { useSyncExternalStore } from "react";
import { isNativeApp } from "./externalLinks";

export type LegalDoc = "privacy" | "terms" | "refund";

const TITLES: Record<LegalDoc, string> = {
  privacy: "Privacy Policy",
  terms: "Terms of Service",
  refund: "Refund Policy",
};

/** Marker state for the extra history entry the overlay pushes. */
const LEGAL_HISTORY_APP = "legal-doc";

let openDoc: LegalDoc | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

export function legalDocTitle(doc: LegalDoc): string {
  return TITLES[doc];
}

export function legalDocPath(doc: LegalDoc): string {
  return "/" + doc + ".html";
}

export function legalDocWebPath(doc: LegalDoc): string {
  return "/" + doc;
}

export function getOpenLegalDoc(): LegalDoc | null {
  return openDoc;
}

export function setOpenLegalDoc(doc: LegalDoc | null): void {
  if (openDoc === doc) return;
  openDoc = doc;
  emit();
}

export function subscribeLegalDocs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOpenLegalDoc(): LegalDoc | null {
  return useSyncExternalStore(subscribeLegalDocs, getOpenLegalDoc, () => null);
}

/** True when the top history entry belongs to the overlay. */
export function isLegalHistoryEntry(): boolean {
  try {
    const state = window.history.state as { app?: unknown } | null;
    return Boolean(state && state.app === LEGAL_HISTORY_APP);
  } catch {
    return false;
  }
}

/**
 * Opens a bundled legal page inside the app on native. Returns false on the
 * web so the anchor keeps its normal navigation.
 */
export function handleLegalLink(
  event: { preventDefault: () => void },
  doc: LegalDoc,
): boolean {
  if (!isNativeApp()) return false;
  try {
    event.preventDefault();
  } catch {
    /* ignore */
  }
  if (openDoc) {
    setOpenLegalDoc(doc);
    return true;
  }
  // One extra entry: Android back pops it instead of leaving the screen.
  try {
    window.history.pushState({ app: LEGAL_HISTORY_APP }, "");
  } catch {
    /* history unavailable: the overlay still closes with its back button */
  }
  setOpenLegalDoc(doc);
  return true;
}

/**
 * Android back closes the overlay and leaves the screen underneath alone.
 * The screen-level history handler is registered from a React effect, so this
 * module-level listener always sits before it in the listener order and stops
 * the pop from reaching the screen-level back pipeline.
 */
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => {
    if (!openDoc) return;
    event.stopImmediatePropagation();
    setOpenLegalDoc(null);
  });
}
