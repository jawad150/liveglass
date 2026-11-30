'use strict';
// Live data source: polls the official Instagram Graph API and keeps one state object
// that the server streams to the dashboard.
//
// Cadence (POLL_SECONDS, default 5s):
//   every tick  - followers / following / posts, likes + comments on recent posts,
//                 today / 7-day / 30-day account totals, insights for 4 posts (2 newest + 2 rotating)
//   30 s        - today's breakdowns, active story insights
//   60 s        - previous-period comparisons, 7-day and 30-day breakdowns
//   5 min       - profile details + full media list
//   10 min      - daily views/reach history (30 days)
//   30 min      - daily new followers, audience demographics
//   24 h        - long-lived token refresh
// Polling slows itself down if Meta's quota headers climb or a rate limit is hit.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { InstagramClient, insights, flatten, refreshLongLivedToken } = require('./instagram');

const DAY = 86400000;
const CORE = ['views', 'reach', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'shares', 'saves', 'replies', 'profile_links_taps', 'reposts'];
const DAILY = ['views', 'reach', 'accounts_engaged', 'total_interactions'];
const MEDIA_METRICS = {
  REELS: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'reposts', 'total_interactions', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time'],
  FEED: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'reposts', 'total_interactions', 'profile_visits', 'follows'],
  STORY: ['views', 'reach', 'replies', 'shares', 'total_interactions', 'follows', 'profile_visits', 'navigation'],
};
const BREAKDOWNS = [
  ['follows', 'follows_and_unfollows', 'follow_type'],
  ['viewsByFollow', 'views', 'follow_type'],
  ['viewsByType', 'views', 'media_product_type'],
  ['reachByFollow', 'reach', 'follow_type'],
  ['interactionsByType', 'total_interactions', 'media_product_type'],
  ['linkTaps', 'profile_links_taps', 'contact_button_type'],
];

// Follower counts that trigger a "milestone" notification when crossed upwards.
const MILESTONES = [50, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 50000, 75000, 100000, 250000, 500000, 1000000];
const ACTIVITY_CAP = 300;
const SAMPLE_KEEP = 48 * 3600000; // per-post view samples kept for the viral radar and post curves
const RADAR_WINDOW = 3600000; // pace is measured over the last hour

// Launch Control: a post's first hours. Checkpoints build "your typical launch" over time.
const LAUNCH_WINDOW = 48 * 3600000;
const LAUNCH_MILESTONES = [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
const CHECKPOINTS = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1080, 1440].map((m) => m * 60000);
const DAY_CP = 1440 * 60000;

const median = (arr) => {
  const a = arr.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
};
// linear interpolation over [{t, v}] (sorted); null outside the covered range
const interpAt = (pts, t) => {
  if (!pts.length || t < pts[0].t || t > pts[pts.length - 1].t) return null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (t <= b.t) return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  }
  return pts[pts.length - 1].v;
};
const cpPoints = (cps) => [{ t: 0, v: 0 }, ...CHECKPOINTS.filter((c) => typeof (cps || {})[c] === 'number').map((c) => ({ t: c, v: cps[c] }))];
const ageText = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
};

// Records & streaks
const POST_MS = [10000, 25000, 50000, 100000, 250000, 500000, 1000000];
const STREAKS = [3, 7, 14, 21, 30, 60, 100];
const dayKey = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA'); // local YYYY-MM-DD

const sec = (ms) => Math.floor(ms / 1000);
const downsample = (arr, n) => {
  if (arr.length <= n) return arr;
  const out = [];
  for (let i = 0; i < n; i++) out.push(arr[Math.round((i * (arr.length - 1)) / (n - 1))]);
  return out;
};
const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Instagram counts account insights per Pacific-time day, and a since/until window only returns
// a day whose start (Pacific midnight) falls inside it. So "today" has to start at the latest
// Pacific midnight, not at local midnight, or the window comes back empty outside US time zones.
const PT_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const ptOffset = (ts) => {
  const p = Object.fromEntries(PT_FMT.formatToParts(new Date(ts)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(ts / 1000) * 1000;
};
const ptMidnight = (ts) => {
  const wall = Math.floor((ts + ptOffset(ts)) / DAY) * DAY; // Pacific midnight as wall-clock ms
  return wall - ptOffset(wall - ptOffset(ts)); // back to a real instant, DST-safe
};
const daysAgo = (n) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime(); };
const isFatal = (e) => Boolean(e && e.isFatal);
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const proxied = (u) => (u ? `/img?u=${encodeURIComponent(u)}` : null);
const fmt = (n) => Number(n).toLocaleString('en-US');

function mediaKind(m) {
  if (m.productType === 'REELS') return 'REELS';
  if (m.productType === 'STORY') return 'STORY';
  return 'FEED';
}

function label(m) {
  const cap = (m.caption || '').split('\n')[0].trim();
  const kind = m.productType === 'REELS' ? 'reel' : m.productType === 'STORY' ? 'story' : m.type === 'CAROUSEL_ALBUM' ? 'carousel' : 'post';
  return cap ? `“${cap.length > 34 ? cap.slice(0, 33) + '…' : cap}”` : `your ${kind}`;
}

function normMedia(raw) {
  return {
    id: raw.id,
    caption: raw.caption || '',
    type: raw.media_type || null,
    productType: raw.media_product_type || null,
    thumb: proxied(raw.thumbnail_url || (raw.media_type !== 'VIDEO' ? raw.media_url : null)),
    permalink: raw.permalink || null,
    timestamp: raw.timestamp ? Date.parse(raw.timestamp) : null,
  };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function writeJson(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFile(tmp, JSON.stringify(obj), (err) => {
    if (!err) fs.rename(tmp, file, () => {});
  });
}

async function pool(items, size, fn) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  });
  await Promise.all(workers);
}

class LiveSource {
  constructor({ config, dataDir, onUpdate, getSettings }) {
    this.config = config;
    this.onUpdate = onUpdate;
    this.getSettings = getSettings || (() => ({}));
    this.recordsFile = path.join(dataDir, 'records.json');
    const rc = readJson(this.recordsFile) || {};
    this.records = {
      accountId: rc.accountId || null,
      bestDayViews: rc.bestDayViews || null, // { day, v }
      bestDayFollows: rc.bestDayFollows || null,
      postMs: rc.postMs || {}, // media id -> highest lifetime view milestone announced
      streakFired: rc.streakFired || {}, // streak start day -> highest length announced
      firedDays: rc.firedDays || {}, // record type -> day it was announced
      recaps: rc.recaps || {}, // day -> recap
      lastRecapDay: rc.lastRecapDay || null,
    };
    this.uid = config.userId || 'me';
    this.isIgHost = /graph\.instagram\.com$/i.test(config.host);
    this.tokenFile = path.join(dataDir, 'token.json');
    this.historyFile = path.join(dataDir, 'history.json');
    this.activityFile = path.join(dataDir, 'activity.json');
    this.samplesFile = path.join(dataDir, 'media-samples.json');
    this.pollMs = config.pollMs;
    this.media = new Map();
    this.stories = new Map();
    this.daily = new Map();
    this.live = [];
    const act = readJson(this.activityFile);
    this.activity = act && Array.isArray(act.events) ? act.events.slice(0, ACTIVITY_CAP) : [];
    this.activityAccount = act ? act.accountId || null : null;
    const smp = readJson(this.samplesFile);
    this.samples = new Map(smp && smp.media ? Object.entries(smp.media) : []); // media id -> [[t, views], ...]
    this.viralAlerted = new Map(smp && smp.alerted ? Object.entries(smp.alerted) : []); // media id -> { rank, t }
    this.samplesAccount = smp ? smp.accountId || null : null;
    this.persistedAt = { activity: 0, samples: 0, launches: 0 };
    this.dirty = { activity: false, samples: false, launches: false, records: false };
    this.launchesFile = path.join(dataDir, 'launches.json');
    const ln = readJson(this.launchesFile);
    this.launches = new Map(ln && ln.launches ? Object.entries(ln.launches) : []); // media id -> { postedAt, firstSeen, cps, ms }
    this.launchAccount = ln ? ln.accountId || null : null;
    this.rr = 0;
    this.last = {};
    this.busy = {};
    this.nestedOk = true;
    this.stopped = false;
    this.catalogLoaded = false;
    this.dailyLoaded = false;
    this.eventId = 0;
    const hist = this.loadHistory();
    this.history = hist.points;
    this.historyAccount = hist.accountId;
    this.state = {
      mode: 'connecting',
      source: 'Instagram Graph API',
      message: 'Connecting to Instagram…',
      account: null,
      ranges: {},
      series: { daily: [], followerDaily: [], live: [], history: [] },
      media: [],
      stories: [],
      audience: {},
      activity: this.activity,
      radar: null,
      launch: null,
      recap: null,
      todayTop: null,
      health: {},
      updatedAt: null,
    };
  }

  start() {
    if (!this.config.token) {
      this.fail('No access token yet. Paste your token into IG_ACCESS_TOKEN in the .env file to go live.', 'setup');
      return;
    }
    this.token = this.resolveToken();
    this.client = new InstagramClient({ token: this.token, host: this.config.host, version: this.config.version });
    this.client.onSoftError = (err, key) => {
      if (String(key).startsWith('acct:') || String(key).startsWith('aud:')) {
        this.state.health.warning = `Some insights are unavailable: ${err.message}`;
        this.state.health.warningAt = Date.now();
      }
    };
    this.loop();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.emitTimer);
    this.saveHistory();
    this.persist(true);
  }

  resolveToken() {
    try {
      const j = JSON.parse(fs.readFileSync(this.tokenFile, 'utf8'));
      if (j.origin === hash(this.config.token) && j.token) {
        this.tokenExpiresAt = j.expiresAt || null;
        return j.token;
      }
    } catch { /* no refreshed token stored yet */ }
    return this.config.token;
  }

  // ---------------------------------------------------------------- scheduler
  async loop() {
    if (this.stopped) return;
    const started = Date.now();
    try {
      if (!this.catalogLoaded) await this.run('catalog', () => this.fetchCatalog(), 0, true);
      await Promise.all([
        this.run('fast', () => this.fetchFast(), 0, true),
        this.run('mediaInsights', () => this.fetchMediaInsights(), 0, true),
      ]);
      this.run('todayBreakdowns', () => this.fetchRange('today', true, false), 30000);
      this.run('ranges', () => this.fetchRanges(), 60000);
      this.run('catalog', () => this.fetchCatalog(), 5 * 60000);
      this.run('stories', () => this.fetchStoryInsights(), 30000);
      this.run('daily', () => this.fetchDaily(), 10 * 60000);
      this.run('followerSeries', () => this.fetchFollowerSeries(), 30 * 60000);
      this.run('audience', () => this.fetchAudience(), 30 * 60000);
      this.run('token', () => this.refreshToken(), 24 * 3600000);
      this.run('records', async () => { this.checkRecords(); this.checkRecap(); }, 30000);
      if (this.state.mode !== 'live') {
        this.state.mode = 'live';
        this.state.message = null;
        this.state.errorKind = null;
      }
    } catch (e) {
      this.handleError(e);
    }
    if (this.stopped) return;
    this.adapt();
    const wait = Math.max(500, this.pollMs - (Date.now() - started));
    this.state.health.nextTickAt = Date.now() + wait;
    this.emit();
    this.timer = setTimeout(() => this.loop(), wait);
  }

  run(name, fn, everyMs, awaitIt = false) {
    const now = Date.now();
    if (this.busy[name]) return Promise.resolve();
    if (everyMs && this.last[name] && now - this.last[name] < everyMs) return Promise.resolve();
    if (name !== 'fast' && this.rateLimitedUntil && now < this.rateLimitedUntil) return Promise.resolve();
    this.busy[name] = true;
    this.last[name] = now;
    const p = (async () => {
      try {
        await fn();
        this.state.health.lastSuccessAt = Date.now();
      } finally {
        this.busy[name] = false;
      }
    })();
    if (awaitIt) return p;
    p.then(
      () => this.emitSoon(),
      (e) => {
        if (everyMs) this.last[name] = Date.now() - everyMs + 60000; // retry in a minute
        this.handleError(e);
        this.emitSoon();
      }
    );
    return Promise.resolve();
  }

  adapt() {
    const base = this.config.pollMs;
    const usage = this.client ? this.client.usagePct : null;
    if (this.state.errorKind === 'auth') this.pollMs = 60000;
    else if (this.rateLimitedUntil && Date.now() < this.rateLimitedUntil) { /* stay slowed */ }
    else if (usage != null && usage >= 85) this.pollMs = Math.min(60000, Math.max(this.pollMs, base) * 1.5);
    else if (usage != null && usage >= 70) this.pollMs = Math.min(60000, Math.max(this.pollMs, base * 2));
    else this.pollMs = base;
  }

  handleError(e) {
    const h = this.state.health;
    h.lastError = e.message;
    h.lastErrorAt = Date.now();
    h.lastErrorCode = e.code ?? null;
    h.warningAt = Date.now();
    if (e.isAuth) {
      this.fail('Instagram rejected the access token (expired, revoked or wrong). Generate a new token and paste it into .env.', 'auth');
    } else if (e.isRateLimit) {
      this.rateLimitedUntil = Date.now() + 5 * 60000;
      this.pollMs = Math.min(60000, Math.max(this.pollMs, this.config.pollMs) * 2);
      h.warning = 'Instagram rate limit reached. Slowing down automatically for a few minutes.';
    } else if (e.isPermission) {
      h.warning = `Missing permission: ${e.message}. The token needs instagram_business_basic and instagram_business_manage_insights.`;
    } else if (e.isNetwork) {
      h.warning = 'Cannot reach Instagram right now (network). Retrying…';
    } else {
      h.warning = e.message;
    }
    console.warn('[instagram]', e.code ?? '', e.message);
  }

  fail(message, kind) {
    this.state.mode = 'error';
    this.state.errorKind = kind;
    this.state.message = message;
    this.emit();
  }

  // ---------------------------------------------------------------- fetchers
  async fetchCatalog() {
    const fields = this.isIgHost
      ? 'user_id,username,name,account_type,profile_picture_url,followers_count,follows_count,media_count,biography,website'
      : 'id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website';
    const me = await this.client.get(this.uid, { fields });
    this.applyAccount(me);

    const list = await this.client.get(`${this.uid}/media`, {
      fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count',
      limit: this.config.mediaLimit,
    });
    const seen = new Set();
    for (const raw of list.data || []) {
      seen.add(raw.id);
      this.upsertMedia(raw, true);
    }
    for (const id of [...this.media.keys()]) if (!seen.has(id)) this.media.delete(id);

    try {
      const st = await this.client.get(`${this.uid}/stories`, {
        fields: 'id,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp',
      });
      const ids = new Set();
      for (const s of st.data || []) {
        ids.add(s.id);
        const prev = this.stories.get(s.id) || { insights: {} };
        this.stories.set(s.id, { ...prev, ...normMedia(s), productType: 'STORY' });
      }
      for (const id of [...this.stories.keys()]) if (!ids.has(id)) this.stories.delete(id);
    } catch (e) {
      if (isFatal(e)) throw e;
    }
    this.catalogLoaded = true;
    this.publishMedia();
  }

  async fetchFast() {
    let me = null;
    if (this.nestedOk) {
      try {
        me = await this.client.get(this.uid, {
          fields: `followers_count,follows_count,media_count,media.limit(${this.config.mediaLimit}){id,like_count,comments_count}`,
        });
      } catch (e) {
        if (isFatal(e)) throw e;
        this.nestedOk = false;
      }
    }
    if (!me) {
      me = await this.client.get(this.uid, { fields: 'followers_count,follows_count,media_count' });
      me.media = await this.client.get(`${this.uid}/media`, { fields: 'id,like_count,comments_count', limit: this.config.mediaLimit });
    }
    this.applyAccount(me);
    let newPost = false;
    for (const raw of (me.media && me.media.data) || []) {
      if (!this.media.has(raw.id)) newPost = true;
      this.upsertMedia(raw, false);
    }
    if (newPost) this.last.catalog = 0; // pull captions/thumbnails on the next tick
    this.publishMedia();
    // Current totals for every range each tick, so whichever range is on screen
    // (Today / 7 days / 30 days) is live. Comparisons and breakdowns stay on the slower 'ranges' job.
    await Promise.all([
      this.fetchRange('today', false, false),
      this.fetchRange('d7', false, false),
      this.fetchRange('d30', false, false),
    ]);
  }

  rangeWindow(key) {
    const now = Date.now() - 5000;
    if (key === 'today') {
      // Instagram's current day so far; "previous" is the whole of Instagram's previous day,
      // because the API returns a full day for any window that contains its start
      const s = ptMidnight(now);
      const ps = ptMidnight(s - 3600000);
      return { since: s, until: Math.max(now, s + 1000), prevSince: ps, prevUntil: s - 1000 };
    }
    const days = key === 'd7' ? 7 : 30;
    const span = days * DAY - (days === 30 ? 120000 : 0); // stay inside Meta's 30-day window
    return { since: now - span, until: now, prevSince: now - 2 * span, prevUntil: now - span };
  }

  async fetchRange(key, withBreakdowns, withPrev) {
    const w = this.rangeWindow(key);
    const base = { period: 'day', metric_type: 'total_value' };
    const win = { ...base, since: sec(w.since), until: sec(w.until) };
    const r = this.state.ranges[key] || (this.state.ranges[key] = { metrics: {}, prev: null, breakdowns: {} });

    const cur = flatten(await insights(this.client, this.uid, CORE, win, 'acct:core'));
    if (key === 'today' && r.since && r.since !== w.since) { r.metrics = {}; r.prev = null; r.breakdowns = {}; } // a new Instagram day began
    r.metrics = { ...r.metrics, ...cur };
    r.since = w.since;
    r.updatedAt = Date.now();
    if (key === 'today') this.mergeToday(r.metrics, w.since);

    if (withPrev) {
      const prev = await insights(this.client, this.uid, CORE, { ...base, since: sec(w.prevSince), until: sec(w.prevUntil) }, 'acct:core');
      r.prev = flatten(prev);
    }
    if (withBreakdowns) {
      await Promise.all(
        BREAKDOWNS.map(async ([name, metric, breakdown]) => {
          const res = await insights(this.client, this.uid, [metric], { ...win, breakdown }, `acct:${metric}:${breakdown}`);
          if (res[metric] && res[metric].breakdown) r.breakdowns[name] = res[metric].breakdown;
        })
      );
    }
  }

  async fetchRanges() {
    await this.fetchRange('d7', true, true);
    await this.fetchRange('d30', true, true);
    await this.fetchRange('today', false, true);
  }

  mergeToday(m, since = Date.now()) {
    // filed under the local date the Instagram day started on, matching fetchDaily's day windows
    const t = startOfDay(since);
    this.daily.set(t, { t, views: m.views ?? null, reach: m.reach ?? null, engaged: m.accounts_engaged ?? null, interactions: m.total_interactions ?? null });
    this.publishDaily();
  }

  async fetchDaily() {
    const n = this.dailyLoaded ? 3 : 30;
    const days = [];
    for (let i = n - 1; i >= 1; i--) days.push(daysAgo(i)); // today comes from the live tick
    await pool(days, 4, async (d) => {
      const next = new Date(d); next.setDate(next.getDate() + 1);
      const res = await insights(this.client, this.uid, DAILY, { period: 'day', metric_type: 'total_value', since: sec(d), until: sec(next.getTime()) }, 'acct:daily');
      const f = flatten(res);
      this.daily.set(d, { t: d, views: f.views ?? null, reach: f.reach ?? null, engaged: f.accounts_engaged ?? null, interactions: f.total_interactions ?? null });
    });
    this.dailyLoaded = true;
    this.publishDaily();
  }

  publishDaily() {
    const cutoff = daysAgo(29);
    for (const k of [...this.daily.keys()]) if (k < cutoff) this.daily.delete(k);
    this.state.series.daily = [...this.daily.values()].sort((a, b) => a.t - b.t);
  }

  async fetchFollowerSeries() {
    const now = Date.now();
    const res = await insights(this.client, this.uid, ['follower_count'], { period: 'day', since: sec(now - 30 * DAY + 3600000), until: sec(now - 60000) }, 'acct:follower_count');
    const e = res.follower_count;
    if (e && e.series.length) {
      // end_time marks the end of the day the value belongs to
      this.state.series.followerDaily = e.series.map((p) => ({ t: p.t - DAY, v: typeof p.value === 'number' ? p.value : 0 }));
    }
  }

  async fetchAudience() {
    const kinds = { followers: 'follower_demographics', engaged: 'engaged_audience_demographics', reached: 'reached_audience_demographics' };
    const out = {};
    for (const [k, metric] of Object.entries(kinds)) {
      out[k] = {};
      for (const bd of ['age', 'gender', 'city', 'country']) {
        const base = { period: 'lifetime', metric_type: 'total_value', breakdown: bd };
        let res = await insights(this.client, this.uid, [metric], { ...base, timeframe: 'this_month' }, `aud:${metric}:${bd}:tf`);
        if (!res[metric]) res = await insights(this.client, this.uid, [metric], base, `aud:${metric}:${bd}`);
        if (res[metric] && res[metric].breakdown) out[k][bd] = res[metric].breakdown;
      }
    }
    this.state.audience = out;
  }

  async fetchMediaInsights() {
    const now = Date.now();
    const list = [...this.media.values()]
      .filter((m) => !m.blockedUntil || m.blockedUntil < now)
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    if (!list.length) return;
    const pick = new Set(list.slice(0, 2));
    const rest = list.slice(2);
    for (let i = 0; i < 2 && rest.length; i++) pick.add(rest[this.rr++ % rest.length]);
    await Promise.all([...pick].map((m) => this.fetchOneMedia(m)));
    this.computeRadar();
    this.computeLaunch();
    this.publishMedia();
  }

  // ---------------------------------------------------------------- launch control
  computeLaunch() {
    const now = Date.now();
    const out = [];
    for (const m of this.media.values()) {
      if (!m.timestamp || now - m.timestamp > LAUNCH_WINDOW) continue;
      const arr = (this.samples.get(m.id) || []).filter((s) => s[0] >= m.timestamp);
      let L = this.launches.get(m.id);
      if (!L) {
        L = { postedAt: m.timestamp, firstSeen: arr.length ? arr[0][0] : now, cps: {}, ms: {} };
        this.launches.set(m.id, L);
        this.dirty.launches = true;
      }
      const pts = arr.map(([t, v]) => ({ t, v }));
      // checkpoints (views at fixed ages) — only where tracking actually covered that moment
      for (const c of CHECKPOINTS) {
        if (c in L.cps) continue;
        const at = m.timestamp + c;
        if (at > now || !pts.length || pts[pts.length - 1].t < at) break;
        const v = interpAt(pts, at);
        L.cps[c] = v == null ? null : Math.round(v);
        this.dirty.launches = true;
      }
      // milestones
      for (const M of LAUNCH_MILESTONES) {
        if (L.ms[M] !== undefined) continue;
        const idx = arr.findIndex((s) => s[1] >= M);
        if (idx < 0) break;
        const hit = arr[idx];
        const live = idx > 0; // we saw it below the milestone first
        L.ms[M] = { at: hit[0] - m.timestamp, live };
        this.dirty.launches = true;
        if (live && now - hit[0] < 10 * 60000) this.notifyLaunch(m, M, hit[0] - m.timestamp);
      }
      if (!arr.length) continue;
      const last = arr[arr.length - 1];
      const age = now - m.timestamp;
      // pace over the last ~10 minutes
      let perMin = null;
      let gained10 = null;
      const win = arr.filter((s) => s[0] >= now - 10 * 60000);
      if (win.length && last[0] - win[0][0] >= 3 * 60000) {
        gained10 = last[1] - win[0][1];
        perMin = gained10 / ((last[0] - win[0][0]) / 60000);
      } else if (arr.length >= 2) {
        const a0 = arr[Math.max(0, arr.length - 4)];
        if (last[0] - a0[0] >= 60000) perMin = (last[1] - a0[1]) / ((last[0] - a0[0]) / 60000);
      }
      const next = LAUNCH_MILESTONES.find((M) => M > last[1]) || null;
      const prev = [...LAUNCH_MILESTONES].reverse().find((M) => M <= last[1]) || 0;
      // your typical launch = median views at each checkpoint across other tracked launches
      const others = [...this.launches.entries()].filter(([id]) => id !== m.id).map(([, x]) => x);
      const typical = CHECKPOINTS.map((c) => {
        const vals = others.map((x) => (x.cps || {})[c]).filter((v) => typeof v === 'number');
        return vals.length >= 2 ? { t: c, v: Math.round(median(vals)), n: vals.length } : null;
      }).filter(Boolean);
      const typAt = typical.length ? interpAt([{ t: 0, v: 0 }, ...typical], age) : null;
      let projection = null;
      if (age >= DAY_CP) projection = { v24: typeof L.cps[DAY_CP] === 'number' ? L.cps[DAY_CP] : last[1], method: 'actual' };
      else {
        const ratios = others.filter((x) => typeof (x.cps || {})[DAY_CP] === 'number').map((x) => {
          const va = interpAt(cpPoints(x.cps), age);
          return va > 0 ? x.cps[DAY_CP] / va : null;
        }).filter((r) => r && Number.isFinite(r));
        if (ratios.length >= 2) projection = { v24: Math.round(last[1] * median(ratios)), method: 'history', n: ratios.length };
        else if (age >= 15 * 60000) projection = { v24: Math.round(last[1] * Math.pow(DAY_CP / age, 0.55)), method: 'estimate' };
      }
      const i = m.insights || {};
      out.push({
        id: m.id,
        postedAt: m.timestamp,
        age,
        views: last[1],
        perMin: perMin != null ? Math.round(perMin * 10) / 10 : null,
        gained10,
        likes: m.likes ?? i.likes ?? null,
        comments: m.comments ?? i.comments ?? null,
        shares: i.shares ?? null,
        saved: i.saved ?? null,
        reposts: i.reposts ?? null,
        reach: i.reach ?? null,
        trackedFrom: arr[0][0] - m.timestamp,
        curve: downsample(arr, 120).map(([t, v]) => ({ t: t - m.timestamp, v })),
        milestones: LAUNCH_MILESTONES.filter((M) => L.ms[M]).map((M) => ({ v: M, at: L.ms[M].at, live: L.ms[M].live })),
        next: next ? { v: next, prev, eta: perMin > 0 ? Math.round(((next - last[1]) / perMin) * 60000) : null } : null,
        projection,
        typical,
        vsTypical: typAt ? Math.round((last[1] / typAt) * 100) / 100 : null,
        history: others.length,
      });
    }
    // keep the launch log small: last 60 launches within 120 days
    const keep = [...this.launches.entries()].filter(([, x]) => now - x.postedAt < 120 * DAY).sort((a, b) => b[1].postedAt - a[1].postedAt).slice(0, 60);
    if (keep.length !== this.launches.size) { this.launches = new Map(keep); this.dirty.launches = true; }
    out.sort((a, b) => b.postedAt - a.postedAt);
    this.state.launch = { active: out.slice(0, 4), tracked: this.launches.size, updatedAt: now };
  }

  // ---------------------------------------------------------------- records, streaks, today's top post
  record(type, text, extra = {}) {
    this.pushActivity({ kind: 'record', strong: true, recordType: type, text, ...extra });
    const day = dayKey();
    const r = this.records;
    r.today = r.today && r.today.day === day ? r.today : { day, items: [] };
    r.today.items.push(text);
    this.dirty.records = true;
  }

  checkRecords() {
    if (!this.catalogLoaded || !this.dailyLoaded) return;
    const r = this.records;
    const today = dayKey();
    const start = startOfDay(Date.now());
    // best day for views
    const tm = (this.state.ranges.today || {}).metrics || {};
    if (typeof tm.views === 'number') {
      const past = [...this.daily.values()].filter((d) => d.t < start && typeof d.views === 'number').map((d) => d.views);
      let best = Math.max(0, ...past);
      if (r.bestDayViews && r.bestDayViews.day !== today) best = Math.max(best, r.bestDayViews.v);
      if (tm.views > best && best >= 100) {
        if (r.firedDays.views !== today) {
          r.firedDays.views = today;
          this.record('views', `New record: today is your best day ever for views (${fmt(tm.views)} so far, previous best ${fmt(best)})`);
        }
        r.bestDayViews = { day: today, v: tm.views };
        this.dirty.records = true;
      } else if (!r.bestDayViews || (r.bestDayViews.day !== today && best > r.bestDayViews.v)) {
        r.bestDayViews = { day: 'history', v: best };
        this.dirty.records = true;
      }
    }
    // best day for new followers
    const fu = ((this.state.ranges.today || {}).breakdowns || {}).follows;
    if (fu && typeof fu.FOLLOWER === 'number') {
      const past = (this.state.series.followerDaily || []).filter((p) => p.t < start).map((p) => p.v || 0);
      let best = Math.max(0, ...past);
      if (r.bestDayFollows && r.bestDayFollows.day !== today) best = Math.max(best, r.bestDayFollows.v);
      if (fu.FOLLOWER > best && best >= 3) {
        if (r.firedDays.follows !== today) {
          r.firedDays.follows = today;
          this.record('follows', `New record: your best day ever for new followers (${fmt(fu.FOLLOWER)} today, previous best ${fmt(best)})`);
        }
        r.bestDayFollows = { day: today, v: fu.FOLLOWER };
        this.dirty.records = true;
      }
    }
    // older posts crossing big lifetime view marks (new posts are covered by Launch Control)
    for (const m of this.media.values()) {
      const v = m.insights && m.insights.views;
      if (typeof v !== 'number') continue;
      const top = [...POST_MS].reverse().find((M) => v >= M) || 0;
      const had = r.postMs[m.id];
      if (had === undefined || (m.timestamp && Date.now() - m.timestamp < LAUNCH_WINDOW)) {
        if (had !== top) { r.postMs[m.id] = top; this.dirty.records = true; }
        continue;
      }
      if (top > had) {
        r.postMs[m.id] = top;
        this.record('post', `${label(m)} passed ${fmt(top)} views`, { mediaId: m.id });
      }
    }
    // growth streak: new followers every day
    const fd = (this.state.series.followerDaily || []).filter((p) => p.t < start).sort((a, b) => a.t - b.t);
    let len = 0;
    for (let i = fd.length - 1; i >= 0 && (fd[i].v || 0) > 0; i--) len++;
    if (len >= STREAKS[0]) {
      const startDay = dayKey(fd[fd.length - len].t);
      const reached = [...STREAKS].reverse().find((n) => len >= n);
      const fired = r.streakFired[startDay] || 0;
      if (reached > fired) {
        r.streakFired[startDay] = reached;
        this.record('streak', `${reached}-day growth streak: you've gained new followers every day for ${len} days`);
      }
    }
    // today's top post by views gained since midnight
    let topPost = null;
    for (const m of this.media.values()) {
      const arr = this.samples.get(m.id);
      if (!arr || arr.length < 2) continue;
      const pts = arr.map(([t, v]) => ({ t, v }));
      const from = interpAt(pts, start) ?? (arr[0][0] >= start ? (m.timestamp && m.timestamp >= start ? 0 : arr[0][1]) : null);
      if (from == null) continue;
      const gained = arr[arr.length - 1][1] - from;
      if (gained > 0 && (!topPost || gained > topPost.gained)) topPost = { id: m.id, gained: Math.round(gained) };
    }
    this.state.todayTop = topPost;
    const days = Object.keys(r.streakFired).sort();
    if (days.length > 20) { for (const d of days.slice(0, days.length - 20)) delete r.streakFired[d]; this.dirty.records = true; }
  }

  // ---------------------------------------------------------------- nightly recap
  buildRecap() {
    const t = this.state.ranges.today || {};
    const m = t.metrics || {};
    const fu = (t.breakdowns || {}).follows || null;
    const a = this.state.account || {};
    const ts = this.todayStart();
    const top = this.state.todayTop;
    const tm = top ? this.media.get(top.id) : null;
    const r = this.records;
    return {
      day: dayKey(),
      at: Date.now(),
      handle: a.username || null,
      followers: a.followers ?? null,
      gained: ts && typeof a.followers === 'number' ? a.followers - ts.v : null,
      follows: fu ? fu.FOLLOWER ?? null : null,
      unfollows: fu ? fu.NON_FOLLOWER ?? null : null,
      views: m.views ?? null,
      reach: m.reach ?? null,
      interactions: m.total_interactions ?? null,
      likes: m.likes ?? null,
      comments: m.comments ?? null,
      shares: m.shares ?? null,
      saves: m.saves ?? null,
      reposts: m.reposts ?? null,
      top: tm ? { id: tm.id, gained: top.gained, caption: (tm.caption || '').split('\n')[0].slice(0, 120), thumb: tm.thumb || null, views: (tm.insights || {}).views ?? null } : null,
      records: r.today && r.today.day === dayKey() ? r.today.items.slice(0, 4) : [],
    };
  }

  checkRecap() {
    const s = (this.getSettings() || {}).recap || {};
    if (s.enabled === false || !this.catalogLoaded) return;
    const [hh, mm] = String(s.time || '23:00').split(':').map(Number);
    const due = new Date();
    due.setHours(hh || 0, mm || 0, 0, 0);
    const day = dayKey();
    if (Date.now() < due.getTime() || this.records.lastRecapDay === day) return;
    const recap = this.buildRecap();
    this.records.recaps[day] = recap;
    this.records.lastRecapDay = day;
    const keys = Object.keys(this.records.recaps).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete this.records.recaps[k];
    this.dirty.records = true;
    this.state.recap = recap;
    const sign = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(Math.abs(n))}` : '0');
    const parts = [];
    if (recap.views != null) parts.push(`${fmt(recap.views)} views`);
    if (recap.gained != null) parts.push(`${sign(recap.gained)} followers`);
    if (recap.top) parts.push(`top: “${recap.top.caption.slice(0, 32)}${recap.top.caption.length > 32 ? '…' : ''}” +${fmt(recap.top.gained)}`);
    this.pushActivity({ kind: 'recap', strong: true, text: `Your day: ${parts.join(' · ') || 'recap ready'}` });
  }

  notifyLaunch(m, M, ageMs) {
    const past = [...this.launches.entries()]
      .filter(([id, x]) => id !== m.id && x.ms && x.ms[M] && x.ms[M].live)
      .map(([, x]) => x.ms[M].at);
    const fastest = past.length > 0 && ageMs < Math.min(...past);
    this.pushActivity({
      kind: 'launch',
      delta: M,
      mediaId: m.id,
      strong: M >= 1000 || fastest,
      text: `${label(m)} passed ${fmt(M)} views in ${ageText(ageMs)}${fastest ? ' · your fastest launch yet' : ''}`,
    });
  }

  async fetchOneMedia(m) {
    const kind = mediaKind(m);
    const res = await insights(this.client, m.id, MEDIA_METRICS[kind], {}, `media:${kind}`, { cacheEmpty: false });
    const f = flatten(res);
    if (!Object.keys(f).length) {
      m.blockedUntil = Date.now() + 15 * 60000; // e.g. posts from before the account went professional
      return;
    }
    const before = m.insights || {};
    m.insights = { ...before, ...f };
    m.insightsAt = Date.now();
    // Shares, saves and reposts only exist as per-post insights, so changes are detected here.
    for (const [key, kind, word] of [['views', 'views', 'view'], ['shares', 'share', 'share'], ['saved', 'save', 'save'], ['reposts', 'repost', 'repost']]) {
      const b = before[key];
      const a = f[key];
      if (b != null && a != null && a > b) {
        const d = a - b;
        this.pushActivity({ kind, delta: d, mediaId: m.id, text: `+${fmt(d)} ${word}${d > 1 ? 's' : ''} on ${label(m)}` });
      }
    }
    if (f.views != null) this.recordSample(m, f.views);
  }

  // ---------------------------------------------------------------- viral radar
  recordSample(m, v) {
    const now = Date.now();
    let arr = this.samples.get(m.id);
    if (!arr) { arr = []; this.samples.set(m.id, arr); }
    const young = m.timestamp && now - m.timestamp < DAY;
    const minGap = young ? 60000 : 300000; // young posts every minute, older ones every 5 minutes
    if (arr.length >= 2 && now - arr[arr.length - 2][0] < minGap) arr[arr.length - 1] = [now, v];
    else arr.push([now, v]);
    while (arr.length && arr[0][0] < now - SAMPLE_KEEP) arr.shift();
    this.dirty.samples = true;
  }

  computeRadar() {
    const now = Date.now();
    const today = startOfDay(now);
    const week = [...this.daily.values()].filter((d) => d.t < today && d.t >= daysAgo(7) && d.views != null);
    // "Usual pace" = the whole account's average views per hour over the last 7 full days.
    const baseline = week.length ? week.reduce((a, d) => a + d.views, 0) / week.length / 24 : null;
    const items = [];
    for (const m of this.media.values()) {
      const arr = this.samples.get(m.id);
      if (!arr || arr.length < 2) continue;
      const last = arr[arr.length - 1];
      if (now - last[0] > 30 * 60000) continue;
      let first = arr.find((s) => s[0] >= now - RADAR_WINDOW);
      if (!first || last[0] - first[0] < 10 * 60000) {
        const older = arr.filter((s) => s[0] < (first ? first[0] : now) && s[0] >= now - 1.5 * RADAR_WINDOW);
        if (older.length) first = older[older.length - 1];
      }
      if (!first || last[0] - first[0] < 10 * 60000) continue; // not enough tracking yet to measure pace
      const span = last[0] - first[0];
      const gained = Math.max(0, last[1] - first[1]);
      const perHour = (gained / span) * 3600000;
      const ratio = baseline ? perHour / baseline : null;
      let tier = 'calm';
      if (ratio != null) {
        if (ratio >= 1 && perHour >= 100) tier = 'viral';
        else if (ratio >= 0.35 && perHour >= 30) tier = 'rising';
      } else if (perHour >= 500) tier = 'viral';
      else if (perHour >= 100) tier = 'rising';
      const recent = arr.filter((s) => s[0] >= now - 6 * 3600000);
      items.push({
        id: m.id,
        perHour: Math.round(perHour),
        gained,
        spanMin: Math.round(span / 60000),
        ratio: ratio != null ? Math.round(ratio * 100) / 100 : null,
        tier,
        views: last[1],
        trackedSince: arr[0][0],
        spark: downsample(recent, 32).map(([t, v]) => ({ t, v })),
      });
    }
    items.sort((a, b) => b.perHour - a.perHour);
    for (const it of items) {
      if (it.tier === 'calm') continue;
      const rank = it.tier === 'viral' ? 2 : 1;
      const prev = this.viralAlerted.get(it.id);
      const fresh = !prev || now - prev.t > 6 * 3600000;
      if (!fresh && rank <= prev.rank) continue;
      const m = this.media.get(it.id);
      const pace = it.ratio ? ` · ${it.ratio.toFixed(1)}× your usual pace` : '';
      this.pushActivity({
        kind: 'viral',
        tier: it.tier,
        delta: it.perHour,
        mediaId: it.id,
        text: it.tier === 'viral'
          ? `${label(m)} is taking off: ${fmt(it.perHour)} views/hour${pace}`
          : `${label(m)} is picking up: ${fmt(it.perHour)} views/hour${pace}`,
      });
      this.viralAlerted.set(it.id, { rank: fresh ? rank : Math.max(rank, prev.rank), t: now });
      this.dirty.samples = true;
    }
    this.state.radar = { baselinePerHour: baseline ? Math.round(baseline) : null, items: items.slice(0, 8), tracking: this.samples.size, updatedAt: now };
  }

  // Full tracked view curve for one post (used by the post deep-dive).
  getCurve(id) {
    const arr = this.samples.get(String(id)) || [];
    const m = this.media.get(String(id));
    return { id: String(id), postedAt: m ? m.timestamp : null, points: downsample(arr, 240).map(([t, v]) => ({ t, v })) };
  }

  async fetchStoryInsights() {
    for (const s of this.stories.values()) {
      const res = await insights(this.client, s.id, MEDIA_METRICS.STORY, {}, 'media:STORY', { cacheEmpty: false });
      const f = flatten(res);
      if (Object.keys(f).length) { s.insights = { ...(s.insights || {}), ...f }; s.insightsAt = Date.now(); }
    }
    this.publishMedia();
  }

  async refreshToken() {
    if (!this.isIgHost) return;
    try {
      const r = await refreshLongLivedToken(this.token);
      this.token = r.token;
      this.client.setToken(r.token);
      this.tokenExpiresAt = r.expiresAt;
      fs.writeFileSync(this.tokenFile, JSON.stringify({ origin: hash(this.config.token), token: r.token, expiresAt: r.expiresAt, refreshedAt: Date.now() }, null, 2));
      this.state.health.tokenNote = null;
    } catch {
      this.state.health.tokenNote = 'Auto-refresh starts once the token is 24 hours old.';
    }
  }

  // ---------------------------------------------------------------- state helpers
  applyAccount(me) {
    const a = this.state.account || {};
    this.state.account = a;
    Object.assign(a, {
      id: me.user_id || me.id || a.id,
      username: me.username ?? a.username,
      name: me.name ?? a.name,
      accountType: me.account_type ?? a.accountType,
      picture: me.profile_picture_url ? proxied(me.profile_picture_url) : a.picture,
      bio: me.biography ?? a.bio,
      website: me.website ?? a.website,
    });
    if (a.id) this.scopeToAccount(a.id);
    if (me.follows_count != null) a.following = me.follows_count;
    if (me.media_count != null) a.posts = me.media_count;
    if (me.followers_count != null) this.setFollowers(me.followers_count);
  }

  // Saved notifications and view samples belong to one account; drop them if the token changes account.
  scopeToAccount(id) {
    if (this.scopedTo === id) return;
    this.scopedTo = id;
    if (this.activityAccount && this.activityAccount !== id) { this.activity = []; this.state.activity = this.activity; this.dirty.activity = true; }
    this.activityAccount = id;
    if (this.samplesAccount && this.samplesAccount !== id) { this.samples.clear(); this.viralAlerted.clear(); this.dirty.samples = true; }
    this.samplesAccount = id;
    if (this.launchAccount && this.launchAccount !== id) { this.launches.clear(); this.dirty.launches = true; }
    this.launchAccount = id;
    if (this.records.accountId && this.records.accountId !== id) {
      this.records = { accountId: id, bestDayViews: null, bestDayFollows: null, postMs: {}, streakFired: {}, firedDays: {}, recaps: {}, lastRecapDay: null };
      this.dirty.records = true;
    }
    this.records.accountId = id;
    const recaps = Object.keys(this.records.recaps).sort();
    if (!this.state.recap && recaps.length) this.state.recap = this.records.recaps[recaps[recaps.length - 1]];
  }

  setFollowers(n) {
    const a = this.state.account;
    const prev = a.followers;
    a.followers = n;
    if (prev != null && n !== prev) {
      const d = n - prev;
      this.pushActivity({
        kind: d > 0 ? 'follow' : 'unfollow',
        delta: d,
        text: d > 0 ? `+${fmt(d)} new follower${d > 1 ? 's' : ''}` : `${fmt(d)} follower${d < -1 ? 's' : ''}`,
      });
      if (d > 0) for (const ms of MILESTONES) if (prev < ms && n >= ms) this.pushActivity({ kind: 'milestone', delta: ms, text: `You reached ${fmt(ms)} followers` });
    }
    const now = Date.now();
    this.live.push({ t: now, v: n });
    if (this.live.length > 720) this.live.shift();
    this.recordHistory(now, n);
  }

  upsertMedia(raw, full) {
    const prev = this.media.get(raw.id);
    const m = prev || { id: raw.id, insights: {} };
    if (full) Object.assign(m, normMedia(raw));
    if (raw.like_count != null) {
      if (prev && prev.likes != null && raw.like_count > prev.likes) {
        const d = raw.like_count - prev.likes;
        this.pushActivity({ kind: 'like', delta: d, mediaId: m.id, text: `+${fmt(d)} like${d > 1 ? 's' : ''} on ${label(m)}` });
      }
      m.likes = raw.like_count;
    }
    if (raw.comments_count != null) {
      if (prev && prev.comments != null && raw.comments_count > prev.comments) {
        const d = raw.comments_count - prev.comments;
        this.pushActivity({ kind: 'comment', delta: d, mediaId: m.id, text: `+${fmt(d)} comment${d > 1 ? 's' : ''} on ${label(m)}` });
      }
      m.comments = raw.comments_count;
    }
    if (!prev) {
      this.media.set(raw.id, m);
      if (this.catalogLoaded) this.pushActivity({ kind: 'post', delta: 1, mediaId: m.id, text: 'New post published' });
    }
  }

  publishMedia() {
    this.state.media = [...this.media.values()].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).map((m) => ({ ...m }));
    this.state.stories = [...this.stories.values()].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).map((s) => ({ ...s }));
  }

  pushActivity(ev) {
    const now = Date.now();
    const e = { id: `${now.toString(36)}-${(++this.eventId).toString(36)}`, t: now, ...ev };
    if (e.mediaId) {
      const m = this.media.get(e.mediaId);
      if (m) { e.thumb = m.thumb || null; e.permalink = m.permalink || null; }
    }
    this.activity.unshift(e);
    if (this.activity.length > ACTIVITY_CAP) this.activity.length = ACTIVITY_CAP;
    this.state.activity = this.activity;
    this.dirty.activity = true;
  }

  persist(force) {
    const now = Date.now();
    if (this.dirty.activity && (force || now - this.persistedAt.activity > 5000)) {
      this.dirty.activity = false;
      this.persistedAt.activity = now;
      writeJson(this.activityFile, { accountId: this.activityAccount, events: this.activity });
    }
    if (this.dirty.records) {
      this.dirty.records = false;
      writeJson(this.recordsFile, this.records);
    }
    if (this.dirty.launches && (force || now - this.persistedAt.launches > 30000)) {
      this.dirty.launches = false;
      this.persistedAt.launches = now;
      writeJson(this.launchesFile, { accountId: this.launchAccount, launches: Object.fromEntries(this.launches) });
    }
    if (this.dirty.samples && (force || now - this.persistedAt.samples > 60000)) {
      this.dirty.samples = false;
      this.persistedAt.samples = now;
      writeJson(this.samplesFile, { accountId: this.samplesAccount, media: Object.fromEntries(this.samples), alerted: Object.fromEntries(this.viralAlerted) });
    }
  }

  // ---------------------------------------------------------------- follower history (persisted)
  loadHistory() {
    try {
      const j = JSON.parse(fs.readFileSync(this.historyFile, 'utf8'));
      return { accountId: j.accountId || null, points: Array.isArray(j.points) ? j.points : [] };
    } catch {
      return { accountId: null, points: [] };
    }
  }

  recordHistory(t, v) {
    const id = this.state.account && this.state.account.id;
    if (id && this.historyAccount && this.historyAccount !== id) this.history = [];
    if (id) this.historyAccount = id;
    const last = this.history[this.history.length - 1];
    if (last && t - last.t < 60000) last.v = v;
    else this.history.push({ t, v });
    const cutoff = t - 7 * DAY;
    while (this.history.length && this.history[0].t < cutoff) this.history.shift();
    if (!this.savedAt || t - this.savedAt > 60000) {
      this.savedAt = t;
      this.saveHistory();
    }
  }

  saveHistory() {
    if (!this.history.length) return;
    const tmp = this.historyFile + '.tmp';
    fs.writeFile(tmp, JSON.stringify({ accountId: this.historyAccount, points: this.history }), (err) => {
      if (!err) fs.rename(tmp, this.historyFile, () => {});
    });
  }

  historyForUi() {
    const cutoff = Date.now() - DAY;
    const out = [];
    let bucket = -1;
    for (const p of this.history) {
      if (p.t < cutoff) continue;
      const b = Math.floor(p.t / 300000);
      if (b !== bucket) { out.push({ t: p.t, v: p.v }); bucket = b; }
      else out[out.length - 1] = { t: p.t, v: p.v };
    }
    return out;
  }

  todayStart() {
    const s = startOfDay(Date.now());
    const p = this.history.find((h) => h.t >= s);
    return p ? { v: p.v, t: p.t } : null;
  }

  // ---------------------------------------------------------------- emit
  emit() {
    clearTimeout(this.emitTimer);
    const s = this.state;
    s.series.live = this.live.slice(-240);
    s.series.history = this.historyForUi();
    if (s.account) s.account.todayStart = this.todayStart();
    s.health = {
      ...s.health,
      pollMs: this.pollMs,
      basePollMs: this.config.pollMs,
      callsPerMin: this.client ? this.client.callsPerMinute() : 0,
      usagePct: this.client ? this.client.usagePct : null,
      tokenExpiresAt: this.tokenExpiresAt || null,
      rateLimitedUntil: this.rateLimitedUntil && this.rateLimitedUntil > Date.now() ? this.rateLimitedUntil : null,
      host: this.config.host,
      version: this.config.version || 'app default',
    };
    s.updatedAt = Date.now();
    this.persist(false);
    this.onUpdate(s);
  }

  emitSoon() {
    clearTimeout(this.emitTimer);
    this.emitTimer = setTimeout(() => this.emit(), 250);
  }
}

module.exports = { LiveSource };
