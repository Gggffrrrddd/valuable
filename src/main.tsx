import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import RootRoute from './RootRoute.tsx';
import OfflineBanner from './components/OfflineBanner.tsx';
import LegalDocOverlay from './components/LegalDocOverlay.tsx';
import './index.css';

// Force-cleanup any stale service worker + cache from prior deployments.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    registrations.forEach((registration) => {
      registration.unregister().catch(() => undefined);
    });
  });
}

if ('caches' in window) {
  caches.keys().then((keys) => {
    keys.forEach((key) => {
      caches.delete(key).catch(() => undefined);
    });
  });
}

/**
 * Last line of defence. A throw during render or in a startup effect unmounts
 * the whole tree, which on Android means a silent black screen. This boundary
 * keeps the app readable instead: it prints the real error message on screen.
 */
class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[startup] render failed:', error, info.componentStack);
    // The launch splash lives in index.html and, on Android, the system splash
    // too: release both so the text below is actually reachable.
    const hideSplash = (
      window as unknown as { __valuableSplashHide?: () => void }
    ).__valuableSplashHide;
    if (hideSplash) hideSplash();
  }

  render() {
    const error = this.state.error;
    if (!error) return this.props.children;
    const message = error.message || String(error);
    return (
      <div
        style={{
          minHeight: '100vh',
          background: '#090b0a',
          color: '#e7e5e4',
          padding: '24px',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ maxWidth: '640px', margin: '0 auto' }}>
          <div style={{ fontSize: '11px', letterSpacing: '.18em', textTransform: 'uppercase', color: '#a3a3a3' }}>
            Valuable
          </div>
          <h1 style={{ fontSize: '22px', margin: '8px 0 12px', fontWeight: 800 }}>
            The app failed to start
          </h1>
          <p style={{ color: '#a8a29e', fontSize: '14px', lineHeight: 1.6 }}>
            Something threw before the first screen could render. Details below.
          </p>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              background: '#141712',
              border: '1px solid #2a2e28',
              borderRadius: '12px',
              padding: '12px',
              fontSize: '12px',
              color: '#d9f99d',
            }}
          >
            {message}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: '16px',
              background: '#c5ff54',
              color: '#11130f',
              border: '0',
              borderRadius: '10px',
              padding: '10px 16px',
              fontWeight: 700,
            }}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <RootRoute />
      <OfflineBanner />
      <LegalDocOverlay />
    </AppErrorBoundary>
  </StrictMode>
);
