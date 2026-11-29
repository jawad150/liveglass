'use strict';
// LiveGlass — a cinematic, real-time Instagram analytics dashboard
// Local server: polls Instagram, streams updates to the dashboard over Server-Sent Events.
// No dependencies. Run: node server.js  (Node 18+)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadEnv } = require('./lib/env');
const { LiveSource } = require('./lib/live');
const { DemoSource } = require('./lib/demo');
const { DesktopNotifier } = require('./lib/notify');

const ROOT = __dirname;
const ENV_FILE = path.join(ROOT, '.env');
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
fs.mkdirSync(DATA, { recursive: true });

// Instagram Login tokens start with "IG" and only work on graph.instagram.com.
// Facebook Login / Business tokens start with "EAA" and only work on graph.facebook.com
// (they also need IG_USER_ID). The token prefix decides; IG_API_HOST is used otherwise.
function pickHost(token, setting) {
  if (/^IG/.test(token)) return 'graph.instagram.com';
  if (/^EAA/.test(token)) return 'graph.facebook.com';
  const s = (setting || '').trim().toLowerCase();
  return s && s !== 'auto' ? s : 'graph.instagram.com';
}

function readConfig() {
  const env = loadEnv(ENV_FILE);
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
  const token = (env.IG_ACCESS_TOKEN || process.env.IG_ACCESS_TOKEN || '').trim();
  return {
    token,
    host: pickHost(token, env.IG_API_HOST),
    version: (env.IG_API_VERSION ?? 'v24.0').trim(),
    userId: (env.IG_USER_ID || '').trim(),
    pollMs: Math.max(2, num(env.POLL_SECONDS, 5)) * 1000,
    port: num(process.env.PORT || env.PORT, 4747),
    mediaLimit: Math.min(50, Math.round(num(env.MEDIA_LIMIT, 30))),
    demo: (env.DEMO_MODE || 'auto').trim().toLowerCase(),
    demoUsername: (env.DEMO_USERNAME || 'nova.studio').trim(),
    brandName: (env.BRAND_NAME || 'LiveGlass').trim(),
    brandTagline: (env.BRAND_TAGLINE || 'Instagram · Live Studio').trim(),
  };
}

let config = readConfig();
let source = null;
let latest = null;
const clients = new Set();
// Windows desktop notifications for likes, saves, shares, reposts, followers… (work with the browser closed)
const notifier = new DesktopNotifier({ dataDir: DATA, port: config.port, brand: config.brandName });

function broadcast(state) {
  notifier.onState(state);
  state.desktop = notifier.publicState();
  state.brand = { name: config.brandName, tagline: config.brandTagline };
  latest = state;
  const payload = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
  for (const res of clients) res.write(payload);
}

function startSource() {
  if (source) source.stop();
  notifier.reset();
  const useDemo = config.demo === 'on' || (config.demo !== 'off' && !config.token);
  if (useDemo) {
    source = new DemoSource({
      pollMs: config.pollMs,
      username: config.demoUsername,
      reason: config.token ? 'DEMO_MODE=on is set in .env.' : 'No access token yet.',
      onUpdate: broadcast,
    });
    console.log('[source] demo mode (simulated numbers)');
  } else {
    source = new LiveSource({ config, dataDir: DATA, onUpdate: broadcast, getSettings: () => notifier.settingsSnapshot() });
    console.log(`[source] live — ${config.host} ${config.version || '(app default version)'}, every ${config.pollMs / 1000}s`);
  }
  source.start();
}

// Reload automatically when .env changes (e.g. you paste a new token).
fs.watchFile(ENV_FILE, { interval: 1500 }, () => {
  const next = readConfig();
  const keys = ['token', 'host', 'version', 'userId', 'pollMs', 'mediaLimit', 'demo', 'demoUsername', 'brandName', 'brandTagline'];
  if (keys.some((k) => next[k] !== config[k])) {
    console.log('[config] .env changed — restarting data source');
    config = { ...next, port: config.port };
    startSource();
  }
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function serveStatic(pathname, res) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function stream(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  if (latest) res.write(`event: state\ndata: ${JSON.stringify(latest)}\n\n`);
  clients.add(res);
  const keepAlive = setInterval(() => res.write(': ka\n\n'), 15000);
  req.on('close', () => { clearInterval(keepAlive); clients.delete(res); });
}

// Instagram CDN images are proxied so the browser never hits cross-origin blocks.
const ALLOWED_IMG = [/(^|\.)cdninstagram\.com$/i, /(^|\.)fbcdn\.net$/i];
const imgCache = new Map();
async function proxyImage(url, res) {
  const u = url.searchParams.get('u') || '';
  let target;
  try { target = new URL(u); } catch { res.writeHead(400); return res.end(); }
  if (target.protocol !== 'https:' || !ALLOWED_IMG.some((r) => r.test(target.hostname))) { res.writeHead(403); return res.end(); }
  const hit = imgCache.get(u);
  if (hit && Date.now() - hit.t < 30 * 60000) {
    res.writeHead(200, { 'Content-Type': hit.type, 'Cache-Control': 'max-age=1800' });
    return res.end(hit.buf);
  }
  try {
    const r = await fetch(target, { signal: AbortSignal.timeout(15000) });
    const finalHost = new URL(r.url).hostname;
    if (!ALLOWED_IMG.some((re) => re.test(finalHost))) { res.writeHead(403); return res.end(); }
    if (!r.ok) { res.writeHead(r.status); return res.end(); }
    const type = r.headers.get('content-type') || 'image/jpeg';
    if (!/^image\//.test(type)) { res.writeHead(415); return res.end(); }
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 8 * 1024 * 1024) {
      imgCache.set(u, { t: Date.now(), type, buf });
      if (imgCache.size > 150) imgCache.delete(imgCache.keys().next().value);
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'max-age=1800' });
    res.end(buf);
  } catch {
    res.writeHead(502);
    res.end();
  }
}

// Small JSON POST endpoints for alert settings. Only this dashboard may call them:
// JSON content type (forces a CORS preflight from other sites) + local Origin check.
function readJsonBody(req, res, cb) {
  const origin = req.headers.origin;
  const type = String(req.headers['content-type'] || '');
  if ((origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) || !type.includes('application/json')) {
    res.writeHead(403);
    return res.end();
  }
  let body = '';
  req.on('data', (d) => {
    body += d;
    if (body.length > 4096) { req.destroy(); }
  });
  req.on('end', () => {
    let data = {};
    try { data = body ? JSON.parse(body) : {}; } catch { res.writeHead(400); return res.end(); }
    cb(data);
  });
}
function sendJson(res, obj) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400); return res.end(); }
  try {
    if (url.pathname === '/api/stream') return stream(req, res);
    if (url.pathname === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(latest || {}));
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      return readJsonBody(req, res, (data) => {
        notifier.update({ enabled: data.enabled, kinds: data.kinds, style: data.style, sound: data.sound, quiet: data.quiet, recap: data.recap });
        if (latest) broadcast(latest);
        sendJson(res, { ok: true, desktop: notifier.publicState() });
      });
    }
    if (url.pathname === '/api/notify-test' && req.method === 'POST') {
      return readJsonBody(req, res, () => {
        notifier.test();
        sendJson(res, { ok: true, available: notifier.available });
      });
    }
    if (url.pathname === '/api/curve') {
      const id = (url.searchParams.get('id') || '').replace(/[^0-9_]/g, '').slice(0, 40);
      const body = id && source && typeof source.getCurve === 'function' ? source.getCurve(id) : { id, points: [] };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(body));
    }
    if (url.pathname === '/img') return void proxyImage(url, res);
    return serveStatic(url.pathname, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${config.port} is busy. Close the other copy or set PORT in .env.`);
  else console.error(e);
  process.exit(1);
});

// Bound to this computer only: the token never leaves your machine except to Instagram.
server.listen(config.port, '127.0.0.1', () => {
  console.log(`\n  ${config.brandName} — live Instagram studio\n  Open http://localhost:${config.port}\n`);
  startSource();
});

const shutdown = () => { if (source) source.stop(); notifier.stop(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
