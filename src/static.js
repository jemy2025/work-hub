// Static files embedded into the worker bundle (Pages asset upload is unavailable here).
import indexHtml from '../public/index.html';
import appCss from '../public/app.css';
import appJs from '../public/app.js';
import swJs from '../public/sw.js';
import manifest from '../public/manifest.webmanifest';
import iconSvg from '../public/icon.svg';
import icon192 from '../public/icon-192.png';
import icon512 from '../public/icon-512.png';

const FILES = {
  '/': [indexHtml, 'text/html; charset=utf-8', 'no-cache'],
  '/index.html': [indexHtml, 'text/html; charset=utf-8', 'no-cache'],
  '/app.css': [appCss, 'text/css; charset=utf-8', 'no-cache'],
  '/app.js': [appJs, 'text/javascript; charset=utf-8', 'no-cache'],
  '/sw.js': [swJs, 'text/javascript; charset=utf-8', 'no-cache'],
  '/manifest.webmanifest': [manifest, 'application/manifest+json', 'no-cache'],
  '/icon.svg': [iconSvg, 'image/svg+xml', 'public, max-age=86400'],
  '/icon-192.png': [icon192, 'image/png', 'public, max-age=86400'],
  '/icon-512.png': [icon512, 'image/png', 'public, max-age=86400'],
};

export function serveStatic(req) {
  const url = new URL(req.url);
  const f = FILES[url.pathname];
  if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) return new Response('Not found', { status: 404 });
  const [body, type, cache] = f;
  return new Response(req.method === 'HEAD' ? null : body, {
    headers: {
      'Content-Type': type,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      ...(type.startsWith('text/html') ? { 'X-Frame-Options': 'DENY' } : {}),
    },
  });
}
