'use strict';
// Thin client for the official Instagram Graph API.
// Default host is graph.instagram.com ("Instagram API with Instagram Login").

class ApiError extends Error {
  constructor(err = {}, status = 0) {
    super(err.message || (status ? `HTTP ${status}` : 'Unknown error'));
    this.name = 'ApiError';
    this.code = err.code ?? null;
    this.subcode = err.error_subcode ?? null;
    this.status = status;
  }
  get isAuth() { return this.code === 190 || this.code === 102 || this.status === 401; }
  get isRateLimit() { return [4, 17, 32, 613, 80002].includes(this.code) || this.status === 429; }
  get isNetwork() { return this.code === -1; }
  get isTransient() { return this.code === 1 || this.code === 2 || this.status >= 500; }
  get isPermission() { return this.code === 10 || (this.code >= 200 && this.code < 300); }
  // Fatal = stop what we're doing and let the poller react (re-auth, back off, retry later).
  get isFatal() { return this.isAuth || this.isRateLimit || this.isNetwork || this.isTransient; }
}

class InstagramClient {
  constructor({ token, host = 'graph.instagram.com', version = '' }) {
    this.token = token;
    this.host = host;
    this.version = version;
    this.calls = [];
    this.usagePct = null;
    this.support = new Map(); // cacheKey -> { t, ok:Set } of metrics the API accepted
    this.pending = new Map(); // cacheKey -> in-flight probe
    this.onSoftError = null;
  }

  setToken(token) { this.token = token; }

  base() { return `https://${this.host}/${this.version ? this.version + '/' : ''}`; }

  async get(path, params = {}) {
    const url = new URL(this.base() + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    url.searchParams.set('access_token', this.token);
    this.track();
    let res;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    } catch (e) {
      throw new ApiError({ message: `Network error: ${e.message}`, code: -1 }, 0);
    }
    this.readUsage(res.headers);
    let body = {};
    try { body = await res.json(); } catch { /* non-JSON body */ }
    if (!res.ok || body.error) throw new ApiError(body.error || { message: res.statusText }, res.status);
    return body;
  }

  track() {
    const now = Date.now();
    this.calls.push(now);
    while (this.calls.length && now - this.calls[0] > 60000) this.calls.shift();
  }

  callsPerMinute() {
    const now = Date.now();
    while (this.calls.length && now - this.calls[0] > 60000) this.calls.shift();
    return this.calls.length;
  }

  // Meta reports quota use (percent) in these headers. Keep the highest number seen.
  readUsage(headers) {
    let pct = null;
    for (const name of ['x-business-use-case-usage', 'x-app-usage']) {
      const raw = headers.get(name);
      if (!raw) continue;
      try {
        const vals = [];
        const walk = (o) => {
          if (Array.isArray(o)) return o.forEach(walk);
          if (o && typeof o === 'object') {
            for (const [k, v] of Object.entries(o)) {
              if (typeof v === 'number' && /call_count|total_cputime|total_time/.test(k)) vals.push(v);
              else walk(v);
            }
          }
        };
        walk(JSON.parse(raw));
        if (vals.length) pct = Math.max(pct ?? 0, ...vals);
      } catch { /* ignore malformed header */ }
    }
    if (pct !== null) this.usagePct = pct;
  }
}

function parseInsights(data = []) {
  const out = {};
  for (const d of data) {
    const entry = { value: null, series: [], breakdown: null };
    if (d.total_value) {
      entry.value = d.total_value.value ?? null;
      const b = d.total_value.breakdowns && d.total_value.breakdowns[0];
      if (b && Array.isArray(b.results)) {
        entry.breakdown = {};
        for (const r of b.results) entry.breakdown[(r.dimension_values || []).join(' / ')] = r.value;
      }
    }
    if (Array.isArray(d.values)) {
      entry.series = d.values.map((v) => ({ t: v.end_time ? Date.parse(v.end_time) : null, value: v.value }));
      if (entry.value == null && entry.series.length) entry.value = entry.series[entry.series.length - 1].value;
    }
    out[d.name] = entry;
  }
  return out;
}

const flatten = (map) =>
  Object.fromEntries(Object.entries(map).map(([k, v]) => [k, typeof v.value === 'number' ? v.value : null]));

const SUPPORT_TTL = 6 * 3600 * 1000;

// Request several metrics in one call. If Meta rejects the set (a metric not valid for this
// account/media type), find which ones work one by one and remember that for next time.
async function insights(client, id, metrics, params, cacheKey, opts = {}) {
  const isFresh = () => {
    const c = client.support.get(cacheKey);
    return c && Date.now() - c.t < SUPPORT_TTL;
  };
  // Another caller is already probing this metric set: wait for its answer instead of probing twice.
  if (!isFresh() && client.pending.has(cacheKey)) {
    try { await client.pending.get(cacheKey); } catch { /* the prober reports its own error */ }
  }
  if (!isFresh() && !client.pending.has(cacheKey)) {
    const p = probeInsights(client, id, metrics, params, cacheKey, opts);
    client.pending.set(cacheKey, p);
    try { return await p; } finally { client.pending.delete(cacheKey); }
  }
  return probeInsights(client, id, metrics, params, cacheKey, opts);
}

async function probeInsights(client, id, metrics, params, cacheKey, opts) {
  const cacheEmpty = opts.cacheEmpty !== false;
  const cached = client.support.get(cacheKey);
  const fresh = cached && Date.now() - cached.t < SUPPORT_TTL;
  const list = fresh ? metrics.filter((m) => cached.ok.has(m)) : metrics;
  if (!list.length) return {};
  try {
    const body = await client.get(`${id}/insights`, { ...params, metric: list.join(',') });
    if (!fresh) client.support.set(cacheKey, { t: Date.now(), ok: new Set(list) });
    return parseInsights(body.data);
  } catch (e) {
    if (!(e instanceof ApiError) || e.isFatal) throw e;
    const ok = new Set();
    const out = {};
    let lastErr = e;
    if (list.length > 1) {
      for (const m of list) {
        try {
          const body = await client.get(`${id}/insights`, { ...params, metric: m });
          Object.assign(out, parseInsights(body.data));
          ok.add(m);
        } catch (e2) {
          if (!(e2 instanceof ApiError) || e2.isFatal) throw e2;
          lastErr = e2;
        }
      }
    }
    const keepOld = fresh && ok.size < cached.ok.size;
    if (!keepOld && (ok.size || cacheEmpty)) client.support.set(cacheKey, { t: Date.now(), ok });
    if (!ok.size && client.onSoftError) client.onSoftError(lastErr, cacheKey);
    return out;
  }
}

// Long-lived Instagram Login tokens last 60 days and can be refreshed once they are 24h old.
async function refreshLongLivedToken(token) {
  const url = new URL('https://graph.instagram.com/refresh_access_token');
  url.searchParams.set('grant_type', 'ig_refresh_token');
  url.searchParams.set('access_token', token);
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  let body = {};
  try { body = await res.json(); } catch { /* ignore */ }
  if (!res.ok || body.error || !body.access_token) throw new ApiError(body.error || { message: 'Refresh failed' }, res.status);
  return { token: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 0) * 1000 };
}

module.exports = { ApiError, InstagramClient, insights, flatten, parseInsights, refreshLongLivedToken };
