/*
 * The tester board page itself.
 *
 * Served from the Vercel function layer (not from dist/ and not from public/),
 * so the Capacitor app bundle never contains it. Vercel's Vite preset only
 * publishes dist/, so a root-level HTML file would not be reachable anyway.
 *
 * The page carries no data: it asks for the passcode and then calls
 * /api/tester-progress. vercel.json rewrites /tester-board here.
 */

import PAGE from './_tester-board-page.js';

export default function handler(req, res) {
  const method = (req && req.method) || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('method_not_allowed');
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; base-uri 'none'; form-action 'none'; " +
      "frame-ancestors 'none'; img-src 'self' data:; " +
      "style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
  );
  res.end(method === 'HEAD' ? undefined : PAGE);
}
