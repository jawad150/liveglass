// LiveGlass — live Instagram studio (client)
// Receives the full state over Server-Sent Events every few seconds and renders it.

import { lineChart, columns, hbars, segmented, sparkline, renderTable, esc, axisFmt, showTip, hideTip } from './charts.js';

const $ = (id) => document.getElementById(id);
// Static demo when there is no LiveGlass server behind the page (GitHub Pages, or ?demo for a preview)
const STATIC = /\.github\.io$/i.test(location.hostname) || new URLSearchParams(location.search).has('demo');
let staticDemo = null;
const brandName = () => (S && S.brand && S.brand.name) || 'LiveGlass';
const NF = new Intl.NumberFormat('en-US');
const DF = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const DFL = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const TF = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const DAY = 86400000;
const ok = (n) => n != null && Number.isFinite(n);
const full = (n) => (ok(n) ? NF.format(Math.round(n)) : '—');
const compact = (n) => (ok(n) ? axisFmt(Math.round(n)) : '—');
// Live counters show every unit so each real change is visible (144,171 → 144,180),
// only switching to the short form once numbers get too wide for a tile.
const exact = (n) => (ok(n) && Math.abs(n) >= 1e7 ? compact(n) : full(n));
const signed = (n) => (n > 0 ? `+${NF.format(n)}` : n < 0 ? `−${NF.format(Math.abs(n))}` : '0');
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayFmt = (t, long) => (startOfDay(t) === startOfDay(Date.now()) ? 'Today' : (long ? DFL : DF).format(t));
const titleCase = (s) => String(s).toLowerCase().replace(/(^|_)(\w)/g, (_, a, b) => (a ? ' ' : '') + b.toUpperCase());
function ago(t, long) {
  if (!t) return '—';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (long) {
    const d = Math.floor((Date.now() - t) / DAY);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
  }
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
const ui = {
  range: store.get('lg.range', 'd7'),
  sort: store.get('lg.sort', 'views'),
  aud: store.get('lg.aud', 'followers'),
  sound: store.get('lg.sound', false),
  showAll: false,
  tables: {},
};

const RANGE_LABEL = { today: 'Today', d7: 'Last 7 days', d30: 'Last 30 days' };
// Instagram's "today" runs on Pacific time, so outside US Pacific it starts at a local hour other than midnight
const TIME_SHORT = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
function rangeLabel() {
  if (ui.range !== 'today') return RANGE_LABEL[ui.range];
  const since = S && S.ranges && S.ranges.today && S.ranges.today.since;
  if (!since || since === startOfDay(since)) return 'Today';
  const t = TIME_SHORT.format(since).replace(':00', '');
  return startOfDay(since) < startOfDay(Date.now()) ? `Since ${t} yesterday` : `Since ${t} today`;
}
const PREV_LABEL = { today: 'vs all of yesterday', d7: 'vs prior 7 days', d30: 'vs prior 30 days' };
const TYPE_LABEL = { REEL: 'Reels', REELS: 'Reels', POST: 'Posts', FEED: 'Posts', STORY: 'Stories', CAROUSEL_CONTAINER: 'Carousels', AD: 'Ads', IGTV: 'Video' };
const TYPE_COLOR = { REEL: 'var(--s1)', POST: 'var(--s2)', STORY: 'var(--s3)' };
const LINK_LABEL = { BIO_LINK_CLICKED: 'Bio link', CALL: 'Call', DIRECTION: 'Directions', EMAIL: 'Email', TEXT: 'Text', BOOK_NOW: 'Book now', INSTANT_EXPERIENCE: 'Instant experience' };
const AUD_LABEL = { followers: 'Followers', engaged: 'Engaged accounts', reached: 'Reached accounts' };
const AUD_EMPTY = 'Instagram shows audience data once the account has 100+ followers and enough activity this month.';
const AGE_ORDER = ['13-17', '18-24', '25-34', '35-44', '45-54', '55-64', '65+'];
let regionNames = null;
try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { /* older browser */ }
const countryName = (c) => { try { return (regionNames && regionNames.of(c)) || c; } catch { return c; } };

// ------------------------------------------------------------------ icons (1.8px stroke family)
const svg = (p, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${p}</svg>`;
const ICON = {
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  reach: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M18.5 14.4c1.4.8 2.2 2.4 2.5 4.6"/>'),
  spark: svg('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>'),
  heart: svg('<path d="M12 20s-7.5-4.4-9.2-9.1C1.7 7.6 3.9 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.3 0 5.5 3.1 4.4 6.4C19.5 15.6 12 20 12 20z"/>'),
  link: svg('<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>'),
  userPlus: svg('<circle cx="9" cy="8" r="3.4"/><path d="M3 20c.7-3.4 3.1-5.4 6-5.4s5.3 2 6 5.4"/><path d="M19 8v6M16 11h6"/>'),
  userMinus: svg('<circle cx="9" cy="8" r="3.4"/><path d="M3 20c.7-3.4 3.1-5.4 6-5.4s5.3 2 6 5.4"/><path d="M16 11h6"/>'),
  comment: svg('<path d="M20.5 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.4A8.5 8.5 0 1 1 20.5 11.5z"/>'),
  share: svg('<path d="M21.5 3 10 14.5"/><path d="M21.5 3 15 21l-5-6.5L3 9.5z"/>'),
  save: svg('<path d="M6.5 3.5h11v17L12 16.5l-5.5 4z"/>'),
  play: svg('<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M3 8.5h18M8 3l3 5.5M13.5 3l3 5.5"/><path d="M10.5 12.2v4.6l4-2.3z"/>'),
  image: svg('<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.8"/><path d="M21 15.5 16 11 6 20"/>'),
  carousel: svg('<rect x="6.5" y="6.5" width="14" height="14" rx="3.5"/><path d="M17 3.5H7A3.5 3.5 0 0 0 3.5 7v10"/>'),
  arrowUp: svg('<path d="M12 19V5M6 11l6-6 6 6"/>', 'stroke-width="2.4"'),
  arrowDown: svg('<path d="M12 5v14M6 13l6 6 6-6"/>', 'stroke-width="2.4"'),
  soundOn: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>'),
  soundOff: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>'),
  expand: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>'),
  alert: svg('<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.4v.1"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>'),
  total: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  bell: svg('<path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2H4.5z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>'),
  repost: svg('<path d="M4 12V9.5A3.5 3.5 0 0 1 7.5 6H19"/><path d="M16 3l3 3-3 3"/><path d="M20 12v2.5a3.5 3.5 0 0 1-3.5 3.5H5"/><path d="M8 21l-3-3 3-3"/>'),
  flame: svg('<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.4 3.6-7.9.4 1.6 1.4 2.6 2.4 3.1C11.6 6.6 13.4 4.4 15 3c.3 3 3.5 5.6 3.5 10.6C18.5 18 15.9 21 12 21z"/>'),
  flag: svg('<path d="M5 21V4"/><path d="M5 4.5h11.5l-2 4 2 4H5"/>'),
  chevron: svg('<path d="M6 15l6-6 6 6"/>'),
  rocket: svg('<path d="M12 15.5 8.5 12c1-4.6 3.9-8 9.5-9 0 5.6-3.4 8.5-8 9.5"/><path d="M8.5 12 5 11.5l2.6-3.4 3.4.4M12 15.5l.5 3.5 3.4-2.6-.4-3.4"/><path d="M6.5 17.5c-1 0-2 .9-2 3 2.1 0 3-1 3-2"/>'),
  trophy: svg('<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4"/><path d="M12 13v4M8.5 20h7M10 17h4v3h-4z"/>'),
  film: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>'),
};
const FEED_ICON = { follow: 'userPlus', unfollow: 'userMinus', like: 'heart', comment: 'comment', views: 'eye', post: 'image', share: 'share', save: 'save', repost: 'repost', viral: 'flame', milestone: 'flag', launch: 'rocket', record: 'trophy', recap: 'film' };

// ------------------------------------------------------------------ state
let S = null;
let connected = false;
let prevFollowers = null;
let sessionBase = null;
let nextAt = 0;
const lastKpi = {};
const seenEvents = new Set();
let feedInit = false;
let sourceKey = null;

// Demo → live (or a different account) is a different data source: forget the
// client-side baselines so "since you opened this" and the +N popups don't compare
// real numbers against simulated ones.
function sourceIdentity(s) {
  const a = s.account || {};
  return `${s.mode === 'demo' ? 'demo' : 'live'}:${a.id || a.username || ''}`;
}
function resetClientBaselines() {
  prevFollowers = null;
  sessionBase = null;
  for (const k of Object.keys(lastKpi)) delete lastKpi[k];
  seenEvents.clear();
  feedInit = false;
  // don't pop up a whole saved history as "new" when the source switches
  notif.known.clear();
  notif.init = false;
  goalPrev = null;
}
const R = () => (S && S.ranges && S.ranges[ui.range]) || { metrics: {}, breakdowns: {}, prev: null };

// ------------------------------------------------------------------ odometer (rolling digits)
class Odometer {
  constructor(el) { this.el = el; this.str = ''; this.strips = []; }
  set(n) {
    if (!ok(n)) return;
    const str = NF.format(n);
    const shapeChanged = str.length !== this.str.length || [...str].some((c, i) => (c === ',') !== (this.str[i] === ','));
    if (shapeChanged) this.build(str);
    [...str].forEach((c, i) => {
      const s = this.strips[i];
      if (s) s.style.transform = `translateY(calc(var(--h) * -${Number(c)}))`;
    });
    this.str = str;
    this.el.setAttribute('aria-label', `${str} followers`);
  }
  build(str) {
    this.el.textContent = '';
    this.strips = [];
    for (const c of str) {
      if (c === ',') {
        const s = document.createElement('span');
        s.className = 'odo-sep';
        s.textContent = ',';
        this.el.appendChild(s);
        this.strips.push(null);
        continue;
      }
      const d = document.createElement('span');
      d.className = 'odo-digit';
      const strip = document.createElement('span');
      strip.className = 'odo-strip';
      for (let k = 0; k <= 9; k++) {
        const g = document.createElement('span');
        g.textContent = String(k);
        strip.appendChild(g);
      }
      d.appendChild(strip);
      this.el.appendChild(d);
      this.strips.push(strip);
    }
    void this.el.offsetWidth; // commit the "0" position so the first value rolls in
  }
}
const odo = new Odometer($('odo'));
const cmOdo = new Odometer($('cmOdo'));

// ------------------------------------------------------------------ small helpers
function tween(el, to, fmt = full) {
  if (!ok(to)) { cancelAnimationFrame(el._raf); el.textContent = '—'; el._v = null; return; }
  const from = el._v;
  el._v = to;
  if (!ok(from) || from === to || document.hidden) { cancelAnimationFrame(el._raf); el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const dur = 900;
  cancelAnimationFrame(el._raf);
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

function setDelta(el, cur, prev) {
  if (!ok(cur) || !ok(prev) || prev === 0) { el.className = 'delta'; el.innerHTML = ''; return; }
  const p = ((cur - prev) / prev) * 100;
  const up = p >= 0;
  el.className = `delta ${Math.abs(p) < 0.05 ? '' : up ? 'up' : 'down'}`;
  // Past +1000% a percentage stops being readable (e.g. +16452% when the earlier
  // period had almost no data), so show how many times bigger it is instead.
  const ratio = cur / prev;
  const amount = p >= 1000 ? `${NF.format(Math.round(ratio))}×` : `${up ? '+' : '−'}${Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0)}%`;
  el.innerHTML = `${up ? ICON.arrowUp : ICON.arrowDown}${amount} <span class="vs">${PREV_LABEL[ui.range]}</span>`;
}

function restartAnim(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

function showTable(el, headers, rows) {
  el.dataset.view = 'table';
  const sig = JSON.stringify(rows);
  if (el._tsig === sig) return;
  el._tsig = sig;
  renderTable(el, headers, rows);
}

function typeParts(obj) {
  if (!obj) return [];
  const parts = [];
  let other = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (TYPE_COLOR[k]) parts.push({ key: k, label: TYPE_LABEL[k], value: v || 0, color: TYPE_COLOR[k] });
    else other += v || 0;
  }
  const order = ['REEL', 'POST', 'STORY'];
  parts.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  if (other) parts.push({ key: 'OTHER', label: 'Other', value: other, color: 'var(--s4)' });
  return parts;
}

function followParts(obj) {
  if (!obj) return [];
  return [
    { key: 'FOLLOWER', label: 'Followers', value: obj.FOLLOWER || 0, color: 'var(--s1)' },
    { key: 'NON_FOLLOWER', label: 'Non-followers', value: obj.NON_FOLLOWER || 0, color: 'var(--s2)' },
    ...(obj.UNKNOWN ? [{ key: 'UNKNOWN', label: 'Unknown', value: obj.UNKNOWN, color: 'var(--s3)' }] : []),
  ];
}

const topN = (obj, n) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, n);

// ------------------------------------------------------------------ sound
let actx = null;
function chime() {
  if (!ui.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = actx.currentTime;
    [880, 1318.5].forEach((f, i) => {
      const o = actx.createOscillator();
      const g = actx.createGain();
      const s = t0 + i * 0.09;
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.16, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.55);
      o.connect(g).connect(actx.destination);
      o.start(s);
      o.stop(s + 0.6);
    });
  } catch { /* audio unavailable */ }
}

// ------------------------------------------------------------------ renderers
function renderStatus() {
  const pills = [$('livePill'), $('cmLive')];
  let cls = '';
  let text = 'Live';
  if (!connected) { cls = 'warn'; text = 'Reconnecting'; }
  else if (S.mode === 'demo') { cls = 'demo'; text = 'Demo · simulated'; }
  else if (S.mode === 'error') { cls = 'err'; text = S.errorKind === 'setup' ? 'Setup needed' : 'Not connected'; }
  else if (S.mode === 'connecting') { cls = 'warn'; text = 'Connecting'; }
  else if (S.health && S.health.rateLimitedUntil) { cls = 'warn'; text = 'Live · slowed'; }
  for (const p of pills) p.className = `live-pill ${cls}`;
  $('liveLabel').textContent = text;
  $('cmLive').lastElementChild.textContent = text;

  const b = $('banner');
  const h = S.health || {};
  let kind = null;
  let html = '';
  if (S.mode === 'demo') {
    kind = 'demo';
    if (STATIC) html = `<b>Live demo.</b> Every number here is simulated and ticks every 5 seconds, just like the real thing. <a href="https://github.com/jawad150/liveglass#quick-start" target="_blank" rel="noopener">Run LiveGlass on your own account</a> in about 10 minutes.`;
    else html = `<b>Demo mode.</b> These numbers are simulated so you can preview the dashboard. ${esc(S.message || '')} Paste your Instagram token into <code>IG_ACCESS_TOKEN</code> in the <code>.env</code> file and it switches to your real numbers by itself. Steps are in <code>README.md</code>.`;
  } else if (S.mode === 'error') {
    kind = 'err';
    html = `<b>${S.errorKind === 'setup' ? 'Almost there.' : 'Not connected.'}</b> ${esc(S.message || '')}`;
  } else if (h.warning && h.warningAt && Date.now() - h.warningAt < 3 * 60000) {
    kind = 'warn';
    html = esc(h.warning);
  }
  if (kind) {
    b.className = `banner glass ${kind}`;
    const sig = kind + html;
    if (b._sig !== sig) { b._sig = sig; b.innerHTML = `${kind === 'demo' ? ICON.info : ICON.alert}<div>${html}</div>`; }
    b.hidden = false;
  } else {
    b.hidden = true;
  }
}

function setAvatar(img, fb, src) {
  if (src) {
    if (img.dataset.src !== src) {
      img.dataset.src = src;
      img.onerror = () => { img.hidden = true; fb.hidden = false; };
      img.onload = () => { img.hidden = false; fb.hidden = true; };
      img.src = src;
    }
  } else {
    img.hidden = true;
    fb.hidden = false;
  }
}

// Brand from .env (BRAND_NAME / BRAND_TAGLINE), shown in the top bar, footer and tab title
function applyBrand() {
  const name = brandName();
  const tagline = (S.brand && S.brand.tagline) || 'Instagram · Live Studio';
  if (applyBrand.last === name + tagline) return;
  applyBrand.last = name + tagline;
  $('wordmark').textContent = name;
  $('tagline').innerHTML = tagline.split('·').map((p) => esc(p.trim())).join(' <span class="sep">·</span> ');
  $('footBrand').textContent = `${name} · ${tagline}`;
  document.title = `${name} · ${tagline}`;
}
const initials = (a) => {
  const src = (a.name || a.username || brandName()).replace(/[^\p{L}\p{N} ]+/gu, ' ').trim();
  const parts = src.split(/\s+/).filter(Boolean);
  return ((parts[0] || 'L')[0] + (parts[1] ? parts[1][0] : (parts[0] || 'LG')[1] || '')).toUpperCase();
};

function renderProfile() {
  const a = S.account || {};
  applyBrand();
  $('avatarFallback').textContent = initials(a);
  $('cmFallback').textContent = initials(a);
  $('handle').textContent = a.username ? `@${a.username}` : '@—';
  $('pname').textContent = a.name || (S.mode === 'error' ? 'Not connected' : 'Connecting…');
  const prof = $('profile');
  if (a.username) prof.href = `https://www.instagram.com/${encodeURIComponent(a.username)}/`;
  else prof.removeAttribute('href');
  setAvatar($('avatar'), $('avatarFallback'), a.picture);
  setAvatar($('cmAvatar'), $('cmFallback'), a.picture);
  $('cmHandle').textContent = a.username ? `@${a.username}` : '@—';
}

function floater(layer, odoEl, d) {
  const el = document.createElement('span');
  el.className = `floater${d < 0 ? ' neg' : ''}`;
  el.textContent = signed(d);
  layer.appendChild(el);
  const x = odoEl.offsetLeft + odoEl.offsetWidth + 14;
  el.style.left = `${Math.max(0, Math.min(layer.clientWidth - 70, x))}px`;
  setTimeout(() => el.remove(), 2300);
}

function todayChip() {
  const a = S.account || {};
  const ts = a.todayStart;
  if (!ts || !ok(a.followers)) return '';
  const d = a.followers - ts.v;
  const since = startOfDay(Date.now()) === startOfDay(ts.t) && ts.t - startOfDay(ts.t) > 15 * 60000 ? ` since ${TF.format(ts.t)}` : ' today';
  return `${d >= 0 ? ICON.arrowUp : ICON.arrowDown}<b class="${d >= 0 ? 'up' : 'down'}">${signed(d)}</b>${since}`;
}

function renderHero() {
  const a = S.account || {};
  const f = a.followers;
  if (ok(f)) {
    odo.set(f);
    cmOdo.set(f);
    if (sessionBase == null) sessionBase = f;
    if (prevFollowers != null && f !== prevFollowers) {
      const d = f - prevFollowers;
      restartAnim($('heroCard'), 'bump');
      floater($('floatLayer'), $('odo'), d);
      if (!$('counterMode').hidden) floater($('cmFloat'), $('cmOdo'), d);
      if (d > 0) chime();
    }
    prevFollowers = f;
  }
  $('chipToday').innerHTML = todayChip();
  const sess = ok(f) && sessionBase != null ? f - sessionBase : null;
  $('chipSession').innerHTML = sess == null ? '' : `<b class="${sess >= 0 ? 'up' : 'down'}">${signed(sess)}</b> since you opened this`;
  const fu = S.ranges && S.ranges.today && S.ranges.today.breakdowns && S.ranges.today.breakdowns.follows;
  $('chipFollows').innerHTML = fu ? `${ICON.userPlus}<b>${full(fu.FOLLOWER || 0)}</b> follows <span aria-hidden="true">·</span> ${ICON.userMinus}<b>${full(fu.NON_FOLLOWER || 0)}</b> unfollows today` : '';
  $('following').textContent = full(a.following);
  $('posts').textContent = full(a.posts);
  const types = { MEDIA_CREATOR: 'Creator', BUSINESS: 'Business', PERSONAL: 'Personal' };
  $('acctType').textContent = a.accountType ? types[a.accountType] || titleCase(a.accountType) : S.mode === 'live' ? 'Professional' : '—';

  const hist = (S.series && S.series.history ? S.series.history : []).slice();
  const lastT = hist.length ? hist[hist.length - 1].t : 0;
  for (const p of (S.series && S.series.live) || []) if (p.t > lastT) hist.push(p);
  sparkline($('heroSpark'), { values: hist, name: 'Followers', fmt: full, tfmt: (t) => `${dayFmt(t)}, ${TF.format(t)}` });
  if (hist.length > 1) {
    const span = hist[hist.length - 1].t - hist[0].t;
    $('sparkLabel').textContent = span > 23 * 3600000 ? 'Last 24 hours' : `Since ${TF.format(hist[0].t)}`;
    $('sparkRange').textContent = `${signed(hist[hist.length - 1].v - hist[0].v)} in this window`;
  } else {
    $('sparkLabel').textContent = 'Live trend';
    $('sparkRange').textContent = '';
  }
}

function renderViews() {
  const r = R();
  const m = r.metrics || {};
  const b = r.breakdowns || {};
  $('viewsRange').textContent = rangeLabel();
  tween($('viewsBig'), m.views, full);
  setDelta($('viewsDelta'), m.views, r.prev && r.prev.views);
  segmented($('viewsFollow'), { label: 'Views by audience', fmt: full, parts: followParts(b.viewsByFollow) });
  hbars($('viewsType'), {
    fmt: exact,
    items: Object.entries(b.viewsByType || {}).map(([k, v]) => ({ key: k, label: TYPE_LABEL[k] || titleCase(k), value: v || 0 })).sort((x, y) => y.value - x.value),
  });
}

const KPIS = [
  { key: 'views', label: 'Views', icon: 'eye' },
  { key: 'reach', label: 'Accounts reached', icon: 'reach' },
  { key: 'accounts_engaged', label: 'Accounts engaged', icon: 'spark' },
  { key: 'total_interactions', label: 'Interactions', icon: 'heart' },
  { key: 'profile_links_taps', label: 'Link taps', icon: 'link' },
  { key: 'net_follows', label: 'Net follows', icon: 'userPlus' },
];

function renderKpis() {
  const wrap = $('kpis');
  if (!wrap._built) {
    wrap._built = true;
    wrap.innerHTML = KPIS.map((k) => `<div class="kpi glass" data-k="${k.key}">
      <div class="kpi-top"><span class="kpi-label">${k.label}</span><span class="kpi-icon">${ICON[k.icon]}</span></div>
      <div class="kpi-val">—</div>
      <div class="kpi-foot"><span class="delta"></span><span class="kpi-live"></span></div></div>`).join('');
  }
  const r = R();
  const m = r.metrics || {};
  const b = r.breakdowns || {};
  for (const k of KPIS) {
    const tile = wrap.querySelector(`[data-k="${k.key}"]`);
    let v = m[k.key];
    let pv = r.prev ? r.prev[k.key] : null;
    let fmt = exact;
    if (k.key === 'net_follows') {
      const fu = b.follows;
      v = fu ? (fu.FOLLOWER || 0) - (fu.NON_FOLLOWER || 0) : null;
      pv = null;
      fmt = (n) => signed(Math.round(n));
    }
    const key = `${ui.range}:${k.key}`;
    const old = lastKpi[key];
    if (ok(old) && ok(v) && v > old) {
      const live = tile.querySelector('.kpi-live');
      live.textContent = `+${full(v - old)} live`;
      live.classList.add('on');
      clearTimeout(live._t);
      live._t = setTimeout(() => live.classList.remove('on'), 3500);
      restartAnim(tile, 'bump');
    }
    lastKpi[key] = v;
    const valEl = tile.querySelector('.kpi-val');
    valEl.classList.toggle('long', ok(v) && fmt(v).length > 7);
    tween(valEl, v, fmt);
    setDelta(tile.querySelector('.delta'), v, pv);
  }
}

function renderPerf() {
  const days = ui.range === 'd30' ? 30 : 7;
  const daily = ((S.series && S.series.daily) || []).slice(-days);
  $('perfSub').textContent = `Daily · last ${days} days`;
  const series = [
    { key: 'views', name: 'Views', color: 'var(--s1)', values: daily.map((d) => ({ t: d.t, v: d.views })) },
    { key: 'reach', name: 'Accounts reached', color: 'var(--s2)', values: daily.map((d) => ({ t: d.t, v: d.reach })) },
  ];
  const legend = series.map((s) => `<span class="legend-item"><span class="key" style="background:${s.color}"></span>${s.name}</span>`).join('');
  if ($('perfLegend')._sig !== legend) { $('perfLegend')._sig = legend; $('perfLegend').innerHTML = legend; }
  const el = $('perfChart');
  if (ui.tables.perf) {
    showTable(el, ['Day', 'Views', 'Reached', 'Engaged', 'Interactions'], daily.slice().reverse().map((d) => [dayFmt(d.t, true), full(d.views), full(d.reach), full(d.engaged), full(d.interactions)]));
  } else {
    el.dataset.view = 'chart';
    el._tsig = null;
    lineChart(el, { series, height: 260, fmt: compact, xfmt: (t) => dayFmt(t), tipTitle: (t) => dayFmt(t, true), label: 'Daily views and accounts reached', emptyText: 'Daily history loads within a minute of connecting.' });
  }
}

function renderInteractions() {
  const r = R();
  const m = r.metrics || {};
  const b = r.breakdowns || {};
  $('intSub').textContent = rangeLabel();
  tween($('intBig'), m.total_interactions, full);
  const rows = [['likes', 'Likes'], ['comments', 'Comments'], ['shares', 'Shares'], ['saves', 'Saves'], ['replies', 'Story replies']];
  hbars($('intBars'), { fmt: exact, items: rows.filter(([k]) => m[k] != null).map(([k, l]) => ({ key: k, label: l, value: m[k] || 0 })) });
  segmented($('intType'), { label: 'Interactions by content type', fmt: full, parts: typeParts(b.interactionsByType) });
}

function renderGrowth() {
  const r = R();
  const fu = r.breakdowns && r.breakdowns.follows;
  $('fuFollows').textContent = fu ? full(fu.FOLLOWER || 0) : '—';
  $('fuUnfollows').textContent = fu ? full(fu.NON_FOLLOWER || 0) : '—';
  $('fuNet').textContent = fu ? signed((fu.FOLLOWER || 0) - (fu.NON_FOLLOWER || 0)) : '—';
  const days = ui.range === 'd30' ? 30 : 7;
  const fd = ((S.series && S.series.followerDaily) || []).slice(-days);
  const el = $('growthChart');
  if (ui.tables.growth) {
    showTable(el, ['Day', 'New followers'], fd.slice().reverse().map((d) => [dayFmt(d.t, true), full(d.v)]));
  } else {
    el.dataset.view = 'chart';
    el._tsig = null;
    columns(el, {
      items: fd.map((d) => ({ label: d.t, value: d.v })),
      height: 176,
      fmt: full,
      xfmt: (t) => dayFmt(t),
      tipTitle: (t) => dayFmt(t, true),
      name: 'New followers',
      label: 'New followers per day',
      emptyText: 'Instagram publishes daily follower counts a day later (accounts with 100+ followers).',
    });
  }
}

function renderReach() {
  const r = R();
  const m = r.metrics || {};
  const b = r.breakdowns || {};
  $('reachSub').textContent = rangeLabel();
  $('rpReach').textContent = exact(m.reach);
  $('rpEngaged').textContent = exact(m.accounts_engaged);
  $('rpRate').textContent = m.reach ? `${(((m.accounts_engaged || 0) / m.reach) * 100).toFixed(1)}%` : '—';
  segmented($('reachFollow'), { label: 'Accounts reached', fmt: full, parts: followParts(b.reachByFollow) });
  let items = Object.entries(b.linkTaps || {}).map(([k, v]) => ({ key: k, label: LINK_LABEL[k] || titleCase(k), value: v || 0 })).sort((x, y) => y.value - x.value);
  if (!items.length && ok(m.profile_links_taps)) items = [{ key: 'ALL', label: 'All link taps', value: m.profile_links_taps }];
  hbars($('linkTaps'), { fmt: full, items, emptyText: 'No link taps in this period.' });
}

function renderFeed() {
  const list = (S.activity || []).slice(0, 40);
  const el = $('feed');
  $('feedSub').textContent = list.length ? `${list.length} recent` : '';
  if (!list.length) {
    if (el._sig !== 'empty') {
      el._sig = 'empty';
      el.innerHTML = '<li class="empty-li"><div class="empty">Watching for changes… New followers, likes, comments and view jumps appear here the moment Instagram reports them.</div></li>';
    }
    return;
  }
  const sig = list.map((e) => e.id).join(',');
  if (el._sig === sig) return;
  el._sig = sig;
  el.innerHTML = list.map((e) => `<li class="${feedInit && !seenEvents.has(e.id) ? 'new' : ''}" data-t="${e.t}">
      <span class="ic ${esc(e.kind)}">${ICON[FEED_ICON[e.kind]] || ICON.spark}</span>
      <span class="tx" title="${esc(e.text)}">${esc(e.text)}</span>
      <span class="tm">${ago(e.t)}</span></li>`).join('');
  list.forEach((e) => seenEvents.add(e.id));
  feedInit = true;
}

// ---- posts
const metricOf = (m, key) => {
  const i = m.insights || {};
  switch (key) {
    case 'views': return i.views ?? null;
    case 'reach': return i.reach ?? null;
    case 'likes': return m.likes ?? i.likes ?? null;
    case 'comments': return m.comments ?? i.comments ?? null;
    case 'shares': return i.shares ?? null;
    case 'saved': return i.saved ?? null;
    case 'reposts': return i.reposts ?? null;
    case 'interactions': return i.total_interactions ?? null;
    case 'recent': return m.timestamp || 0;
    default: return null;
  }
};
function postKind(m) {
  if (m.productType === 'REELS') return { label: 'Reel', icon: 'play', reel: true };
  if (m.type === 'CAROUSEL_ALBUM') return { label: 'Carousel', icon: 'carousel' };
  if (m.type === 'VIDEO') return { label: 'Video', icon: 'play' };
  return { label: 'Post', icon: 'image' };
}
const hashIdx = (s) => [...String(s)].reduce((a, c) => (a + c.charCodeAt(0)) % 4, 0);
const shortCap = (s, n) => { const c = (s || '').split('\n')[0].trim(); return c.length > n ? `${c.slice(0, n - 1)}…` : c || 'Untitled'; };

function buildPost(m) {
  const kind = postKind(m);
  const statDefs = [
    { key: 'reach', label: 'Accounts reached', icon: 'reach' },
    { key: 'likes', label: 'Likes', icon: 'heart' },
    { key: 'comments', label: 'Comments', icon: 'comment' },
    { key: 'shares', label: 'Shares', icon: 'share' },
    { key: 'saved', label: 'Saves', icon: 'save' },
    kind.reel ? { key: 'watch', label: 'Average watch time', icon: 'clock' } : { key: 'interactions', label: 'Total interactions', icon: 'total' },
  ];
  const a = document.createElement('a');
  a.className = 'post';
  if (m.permalink) { a.href = m.permalink; a.target = '_blank'; a.rel = 'noopener'; }
  const ph = `<div class="ph ph-${m.palette ?? hashIdx(m.id)}">${esc(shortCap(m.caption, 60))}</div>`;
  a.innerHTML = `<div class="thumb">${m.thumb ? '<img loading="lazy" alt="">' : ph}
      <span class="badge">${ICON[kind.icon]}${kind.label}</span><span class="rank"></span>
      <div class="hero-stat"><b>—</b><span>views</span></div></div>
    <div class="post-body"><div class="post-cap"></div><div class="post-date"></div>
      <div class="post-stats">${statDefs.map((s) => `<span class="stat" data-s="${s.key}" title="${s.label}">${ICON[s.icon]}<span>—</span></span>`).join('')}</div></div>`;
  if (m.thumb) {
    const img = a.querySelector('img');
    img.onerror = () => { const d = document.createElement('div'); d.className = `ph ph-${hashIdx(m.id)}`; d.textContent = shortCap(m.caption, 60); img.replaceWith(d); };
    img.src = m.thumb;
  }
  a.querySelector('.post-cap').textContent = m.caption || '(no caption)';
  // plain click opens the deep-dive; Ctrl/Cmd/Shift/middle click still opens Instagram
  a.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    openDeepDive(m.id);
  });
  return a;
}

function setFlash(holder, textEl, v) {
  if (textEl.textContent === v) return;
  if (textEl.textContent && textEl.textContent !== '—') restartAnim(holder, 'flash');
  textEl.textContent = v;
}

function updatePost(card, m, rank, sortKey) {
  card.querySelector('.rank').textContent = sortKey === 'recent' ? '' : `#${rank}`;
  setFlash(card.querySelector('.hero-stat'), card.querySelector('.hero-stat b'), exact(metricOf(m, 'views')));
  card.querySelector('.post-date').textContent = m.timestamp ? `${DF.format(m.timestamp)} · ${ago(m.timestamp, true)}` : '';
  for (const s of card.querySelectorAll('.stat')) {
    const k = s.dataset.s;
    let v;
    if (k === 'watch') {
      const w = m.insights && m.insights.ig_reels_avg_watch_time;
      v = ok(w) ? `${(w / 1000).toFixed(1)}s` : '—';
    } else v = exact(metricOf(m, k));
    setFlash(s, s.querySelector('span'), v);
  }
}

function renderPosts() {
  const grid = $('posts-grid');
  const list = (S.media || []).slice();
  const more = $('moreBtn');
  if (!list.length) {
    grid.innerHTML = `<div class="empty">${S.mode === 'live' ? 'No posts found on this account yet.' : 'Your posts appear here once connected.'}</div>`;
    grid._cards = null;
    more.hidden = true;
    return;
  }
  const key = ui.sort;
  list.sort((a, b) => (metricOf(b, key) ?? -1) - (metricOf(a, key) ?? -1));
  const limit = 8;
  const shown = ui.showAll ? list : list.slice(0, limit);
  more.hidden = list.length <= limit;
  more.textContent = ui.showAll ? 'Show fewer' : `Show all ${list.length}`;
  if (!grid._cards) { grid.innerHTML = ''; grid._cards = new Map(); }
  const keep = new Set();
  shown.forEach((m, idx) => {
    keep.add(m.id);
    let card = grid._cards.get(m.id);
    if (!card) { card = buildPost(m); grid._cards.set(m.id, card); }
    updatePost(card, m, idx + 1, key);
    if (grid.children[idx] !== card) grid.insertBefore(card, grid.children[idx] || null);
  });
  for (const [id, card] of grid._cards) if (!keep.has(id)) { card.remove(); grid._cards.delete(id); }
}

function renderAudience() {
  const a = (S.audience || {})[ui.aud] || {};
  const age = a.age || {};
  columns($('ageChart'), {
    items: AGE_ORDER.filter((k) => age[k] != null).map((k) => ({ label: k, value: age[k] })),
    height: 196,
    fmt: full,
    name: AUD_LABEL[ui.aud],
    label: 'Audience by age range',
    emptyText: AUD_EMPTY,
  });
  const g = a.gender || {};
  segmented($('genderSeg'), {
    label: 'Audience by gender',
    fmt: full,
    emptyText: AUD_EMPTY,
    parts: [['M', 'Men', 'var(--s1)'], ['F', 'Women', 'var(--s2)'], ['U', 'Unspecified', 'var(--s3)']].map(([k, l, c]) => ({ key: k, label: l, value: g[k] || 0, color: c })),
  });
  hbars($('countryBars'), { fmt: compact, emptyText: AUD_EMPTY, items: topN(a.country, 6).map(([k, v]) => ({ key: k, label: countryName(k), value: v })) });
  hbars($('cityBars'), { fmt: compact, emptyText: AUD_EMPTY, items: topN(a.city, 8).map(([k, v]) => ({ key: k, label: k, value: v })) });
}

function renderStories() {
  const list = S.stories || [];
  $('storySub').textContent = list.length ? `${list.length} active` : '';
  const el = $('stories');
  const sig = JSON.stringify(list.map((s) => [s.id, s.insights]));
  if (el._sig === sig) return;
  el._sig = sig;
  if (!list.length) {
    el.innerHTML = '<div class="empty slim">No active stories right now. Stories show live views and replies for 24 hours after you post them.</div>';
    return;
  }
  el.innerHTML = `<div class="story-list">${list.map((s) => {
    const i = s.insights || {};
    return `<div class="story"><div class="story-th">${s.thumb ? `<img src="${esc(s.thumb)}" alt="">` : ''}</div>
      <div><div class="story-meta">Posted ${ago(s.timestamp)} ago</div>
      <div class="story-stats">${full(i.views)} <span>views</span> ${full(i.reach)} <span>reached</span> ${full(i.replies)} <span>replies</span></div></div></div>`;
  }).join('')}</div>`;
}

function renderSystem() {
  const h = S.health || {};
  const rows = [];
  rows.push(['Source', esc(S.source || '—')]);
  if (h.pollMs) rows.push(['Refresh', `every ${Math.round(h.pollMs / 1000)}s${h.pollMs > h.basePollMs ? ' (slowed to protect your quota)' : ''}`]);
  if (S.mode !== 'demo') {
    rows.push(['API calls / min', full(h.callsPerMin)]);
    if (ok(h.usagePct)) {
      const lvl = h.usagePct >= 85 ? 'crit' : h.usagePct >= 70 ? 'warn' : '';
      rows.push(['Quota used', `${Math.round(h.usagePct)}%<div class="meter"><i class="${lvl}" style="width:${Math.min(100, h.usagePct)}%"></i></div>`]);
    } else rows.push(['Quota used', 'Low']);
    rows.push(['Token', h.tokenExpiresAt ? `Auto-renews · valid to ${DF.format(h.tokenExpiresAt)}` : esc(h.tokenNote || (S.mode === 'live' ? 'Active' : '—'))]);
    rows.push(['API', esc(`${h.host || ''} · ${h.version || ''}`)]);
    if (h.lastError && h.lastErrorAt && Date.now() - h.lastErrorAt < 10 * 60000) rows.push(['Last issue', esc(`${h.lastError} (${ago(h.lastErrorAt)} ago)`)]);
  }
  rows.push(['Last update', `<span id="sysUpdated">${ago(S.updatedAt)} ago</span>`]);
  const html = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('');
  if ($('sys')._sig !== html.replace(/<span id="sysUpdated">.*?<\/span>/, '')) {
    $('sys')._sig = html.replace(/<span id="sysUpdated">.*?<\/span>/, '');
    $('sys').innerHTML = html;
  }
}

function renderCounter() {
  $('cmToday').innerHTML = todayChip();
}

const RING = 2 * Math.PI * 15;
function armCountdown() {
  const ring = $('cdRing');
  const h = S.health || {};
  const period = h.pollMs || 5000;
  const next = h.nextTickAt || Date.now() + period;
  const remain = Math.max(0, Math.min(period, next - Date.now()));
  ring.style.transition = 'none';
  ring.style.strokeDasharray = String(RING);
  ring.style.strokeDashoffset = String(RING * (remain / period));
  void ring.getBoundingClientRect();
  ring.style.transition = `stroke-dashoffset ${remain}ms linear`;
  ring.style.strokeDashoffset = '0';
  nextAt = next;
}

// ================================================================== growth & alerts
const MILESTONES = [50, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 50000, 75000, 100000, 250000, 500000, 1000000];
const nextMilestone = (n) => MILESTONES.find((m) => m > n) || Math.ceil((n + 1) / 100000) * 100000;
const median = (arr) => {
  const a = arr.filter(ok).sort((x, y) => x - y);
  if (!a.length) return null;
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
};
const DTF = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const pct = (n, d = 1) => (ok(n) ? `${(n * 100).toFixed(d)}%` : '—');
function ratioTag(v, med) {
  if (!ok(v) || !ok(med) || med <= 0) return { cls: '', text: '—' };
  const r = v / med;
  if (r >= 1.1) return { cls: 'up', text: `${r >= 10 ? Math.round(r) : r.toFixed(1)}× median` };
  if (r <= 0.9) return { cls: 'down', text: `${r.toFixed(r < 0.1 ? 2 : 1)}× median` };
  return { cls: '', text: 'about median' };
}
const findMedia = (id) => ((S && S.media) || []).find((m) => m.id === id);

// ---- launch control (a new post's first hours)
const LAUNCH_MS = [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
ui.launch = null;
const ageFmt = (ms) => {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
};
const timecode = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n) => String(n).padStart(2, '0');
  return `T+${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
};
function renderLaunch() {
  const L = S.launch;
  const body = $('launchBody');
  const tabs = $('launchTabs');
  const list = (L && L.active) || [];
  if (!list.length) {
    $('launchSub').textContent = L && L.tracked ? `${L.tracked} launches tracked` : '';
    tabs.innerHTML = '';
    tabs._sig = null;
    body._id = null;
    body._postedAt = null;
    const txt = S.mode === 'demo' ? 'Launch Control runs on live data.' : 'No launch in the last 48 hours. Post a Reel and Launch Control tracks its first hours here: live pace, milestones and a 24-hour projection.';
    if (body._sig !== txt) { body._sig = txt; body.innerHTML = `<div class="empty">${txt}</div>`; }
    return;
  }
  if (!list.some((x) => x.id === ui.launch)) ui.launch = list[0].id;
  const it = list.find((x) => x.id === ui.launch);
  const m = findMedia(it.id) || {};
  const tsig = list.map((x) => `${x.id}${x.id === ui.launch ? '*' : ''}${Math.floor(x.age / 60000)}`).join(',');
  if (tabs._sig !== tsig) {
    tabs._sig = tsig;
    tabs.innerHTML = list.length > 1 ? list.map((x) => {
      const mm = findMedia(x.id) || {};
      return `<button class="lc-tab" role="tab" type="button" data-launch="${esc(x.id)}" aria-selected="${x.id === ui.launch}">${mm.thumb ? `<img src="${esc(mm.thumb)}" alt="">` : '<span class="ph-dot"></span>'}${esc(ageFmt(x.age))} ago</button>`;
    }).join('') : '';
  }
  $('launchSub').textContent = `${full(L.tracked)} launch${L.tracked === 1 ? '' : 'es'} tracked`;
  if (body._id !== it.id) {
    body._id = it.id;
    body.innerHTML = `<div class="lc">
      <div><div class="lc-poster" data-media="${esc(it.id)}" role="button" tabindex="0" aria-label="Open deep-dive">${m.thumb ? `<img src="${esc(m.thumb)}" alt="">` : ''}<span class="lc-age" id="lcAge"></span></div></div>
      <div style="min-width:0">
        <div class="lc-timecode" id="lcTime"></div>
        <div class="lc-cap">${esc(shortCap(m.caption, 140))}</div>
        <div class="lc-views" id="lcViews">—</div>
        <div class="lc-pace" id="lcPace"></div>
        <div class="lc-stats" id="lcStats"></div>
        <div class="lc-ms" id="lcMs"></div>
      </div>
      <div class="lc-side">
        <div class="lc-block"><span class="mini-label">Projected first 24 h</span><div class="lc-big" id="lcProj">—</div><div class="lc-note" id="lcProjNote"></div></div>
        <div class="lc-block"><span class="mini-label">Next milestone</span><div class="lc-big" id="lcNext">—</div><div class="lc-bar"><i id="lcNextBar" style="width:0%"></i></div><div class="lc-note" id="lcNextNote"></div></div>
      </div>
    </div>
    <div class="legend inline lc-chart" id="lcLegend"></div>
    <div class="chart" id="lcChart"></div>`;
  }
  body._postedAt = it.postedAt;
  $('lcTime').textContent = timecode(Date.now() - it.postedAt);
  $('lcAge').textContent = `Posted ${ageFmt(it.age)} ago`;
  tween($('lcViews'), it.views, full);
  const pace = it.perMin != null
    ? `<b>${it.perMin >= 10 ? full(it.perMin) : it.perMin.toFixed(1)} views / min</b>${it.gained10 != null ? ` · +${full(it.gained10)} in the last 10 min` : ''}${it.vsTypical != null ? ` · ${it.vsTypical.toFixed(1)}× your typical launch at this age` : ''}`
    : 'Measuring pace…';
  if ($('lcPace').innerHTML !== pace) $('lcPace').innerHTML = pace;
  const stat = (icon, title, v) => `<span class="stat" title="${title}">${ICON[icon]}<span>${exact(v)}</span></span>`;
  const stats = stat('heart', 'Likes', it.likes) + stat('comment', 'Comments', it.comments) + stat('share', 'Shares', it.shares) + stat('save', 'Saves', it.saved) + stat('repost', 'Reposts', it.reposts) + stat('reach', 'Accounts reached', it.reach);
  if ($('lcStats')._sig !== stats) { $('lcStats')._sig = stats; $('lcStats').innerHTML = stats; }
  const done = new Map((it.milestones || []).map((x) => [x.v, x]));
  const nextV = it.next && it.next.v;
  const chips = LAUNCH_MS.filter((v) => done.has(v) || v === nextV).slice(-7).map((v) => {
    const x = done.get(v);
    return x ? `<span class="lc-chip done">${compact(v)} <b>${x.live ? ageFmt(x.at) : 'before tracking'}</b></span>` : `<span class="lc-chip next">${compact(v)} <b>next</b></span>`;
  }).join('');
  if ($('lcMs')._sig !== chips) { $('lcMs')._sig = chips; $('lcMs').innerHTML = chips; }
  const pj = it.projection;
  $('lcProj').textContent = pj ? `${pj.method === 'estimate' ? '~' : ''}${exact(pj.v24)}` : '—';
  $('lcProjNote').textContent = !pj ? 'Appears 15 minutes after posting.'
    : pj.method === 'actual' ? 'Final: views after the first 24 hours.'
      : pj.method === 'history' ? `Based on how your last ${pj.n} launches grew from this point.`
        : 'Rough estimate until a few of your launches are fully tracked.';
  if (it.next) {
    const p = Math.max(0, Math.min(1, (it.views - it.next.prev) / Math.max(1, it.next.v - it.next.prev)));
    $('lcNext').textContent = full(it.next.v);
    $('lcNextBar').style.width = `${(p * 100).toFixed(1)}%`;
    $('lcNextNote').textContent = `${Math.round(p * 100)}% there${it.next.eta != null ? ` · about ${ageFmt(it.next.eta)} at this pace` : ''}`;
  } else {
    $('lcNext').textContent = 'All passed';
    $('lcNextBar').style.width = '100%';
    $('lcNextNote').textContent = '';
  }
  // the chart spaces points by index, so both lines are resampled onto one shared time grid
  const hasTyp = (it.typical || []).length >= 2;
  const horizon = Math.max(it.age, 30 * 60000) * (hasTyp ? 1.25 : 1);
  const N = 60;
  const grid = Array.from({ length: N }, (_, k) => Math.round((k / (N - 1)) * horizon));
  const interp = (pts, t) => {
    if (!pts.length || t < pts[0].t || t > pts[pts.length - 1].t) return null;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1];
      const b = pts[k];
      if (t <= b.t) return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
    }
    return null;
  };
  const curve = it.curve || [];
  const series = [{ key: 'launch', name: 'This launch', color: 'var(--s1)', values: grid.map((t) => ({ t, v: interp(curve, t) })) }];
  if (hasTyp) {
    const typ = [{ t: 0, v: 0 }, ...it.typical];
    series.push({ key: 'typical', name: 'Your typical launch', color: 'var(--s2)', values: grid.map((t) => ({ t, v: interp(typ, t) })) });
  }
  const legend = series.length > 1 ? series.map((s) => `<span class="legend-item"><span class="key" style="background:${s.color}"></span>${s.name}</span>`).join('') : '';
  if ($('lcLegend')._sig !== legend) { $('lcLegend')._sig = legend; $('lcLegend').innerHTML = legend; }
  lineChart($('lcChart'), { series, height: 220, fmt: compact, xfmt: (t) => ageFmt(t), tipTitle: (t) => `${ageFmt(t)} after posting`, label: 'Views since posting', emptyText: 'The curve appears after a few minutes of tracking.' });
}

// ---- viral radar
function renderRadar() {
  const rd = S.radar;
  const el = $('radar');
  const base = $('radarBase');
  if (!rd) {
    $('radarSub').textContent = '';
    base.innerHTML = '';
    el._sig = null;
    el.innerHTML = `<div class="empty">${S.mode === 'demo' ? 'The viral radar runs on live data once your token is connected.' : 'Starting the radar… it measures how fast each post is gaining views right now.'}</div>`;
    return;
  }
  const baseHtml = `<span>Usual pace <b>${rd.baselinePerHour != null ? `${full(rd.baselinePerHour)} views/h` : '—'}</b> across your account (7-day average)</span><span>Tracking <b>${full(rd.tracking)}</b> posts</span>`;
  if (base._sig !== baseHtml) { base._sig = baseHtml; base.innerHTML = baseHtml; }
  const items = (rd.items || []).slice(0, 5);
  $('radarSub').textContent = items.some((i) => i.tier === 'viral') ? 'Something is taking off' : items.length ? 'Pace over the last hour' : '';
  if (!items.length) {
    el._sig = null;
    el.innerHTML = '<div class="empty">Measuring pace… each post needs about 10 minutes of tracking before it can be ranked. The posts gaining views fastest appear here, with an alert when one takes off.</div>';
    return;
  }
  const sig = JSON.stringify(items.map((i) => [i.id, i.perHour, i.tier, i.spark.length, i.spark.length && i.spark[i.spark.length - 1].v]));
  if (el._sig === sig) return;
  el._sig = sig;
  const TIER = { viral: ['Viral', ICON.flame], rising: ['Rising', ICON.arrowUp], calm: ['Steady', ''] };
  el.innerHTML = items.map((it) => {
    const m = findMedia(it.id) || {};
    const [tierText, tierIcon] = TIER[it.tier] || TIER.calm;
    return `<div class="radar-row" role="button" tabindex="0" data-media="${esc(it.id)}" aria-label="Open deep-dive">
      <div class="radar-th">${m.thumb ? `<img src="${esc(m.thumb)}" alt="" loading="lazy">` : ''}</div>
      <div style="min-width:0"><div class="radar-cap">${esc(shortCap(m.caption, 90))}</div>
        <div class="radar-meta">${m.timestamp ? `Posted ${ago(m.timestamp)} ago · ` : ''}+${full(it.gained)} views in ${it.spanMin} min${it.ratio != null ? ` · ${it.ratio < 0.1 ? 'under 0.1' : it.ratio.toFixed(1)}× usual pace` : ''}</div></div>
      <div class="radar-spark" data-spark="${esc(it.id)}"></div>
      <div class="radar-pace"><b>${full(it.perHour)}</b><span class="lbl">views / hour</span><div><span class="tier ${esc(it.tier)}">${tierIcon}${tierText}</span></div></div>
    </div>`;
  }).join('');
  for (const it of items) {
    const sp = el.querySelector(`[data-spark="${CSS.escape(it.id)}"]`);
    if (sp) sparkline(sp, { values: it.spark, height: 40, color: 'var(--s1)', name: 'Views', fmt: full, tfmt: (t) => TF.format(t) });
  }
}

// ---- follower goal
let goalPrev = null;
ui.goal = store.get('lg.goal', null);
function followerPace() {
  const d7 = S.ranges && S.ranges.d7;
  const fu = d7 && d7.breakdowns && d7.breakdowns.follows;
  if (fu) return { perDay: ((fu.FOLLOWER || 0) - (fu.NON_FOLLOWER || 0)) / 7 };
  const fd = ((S.series && S.series.followerDaily) || []).slice(-7);
  if (fd.length) return { perDay: fd.reduce((a, p) => a + (p.v || 0), 0) / fd.length };
  return null;
}
function renderGoal() {
  const f = S.account && S.account.followers;
  if (!ok(f)) return;
  const auto = !(ok(ui.goal) && ui.goal > 0);
  const target = auto ? nextMilestone(f) : ui.goal;
  if (ok(goalPrev) && f > goalPrev) {
    if (auto) { if (MILESTONES.some((m) => goalPrev < m && f >= m)) celebrate(null); } // the server sends the milestone notification
    else if (goalPrev < ui.goal && f >= ui.goal) celebrate(ui.goal);
  }
  goalPrev = f;
  const p = Math.min(1, f / target);
  const C = 2 * Math.PI * 56;
  const prog = $('goalProg');
  prog.style.strokeDasharray = String(C);
  prog.style.strokeDashoffset = String(C * (1 - p));
  $('goalPct').textContent = `${Math.floor(p * 100)}%`;
  $('goalOf').textContent = `of ${full(target)}`;
  $('goalSub').textContent = auto ? 'Next milestone' : f >= target ? 'Goal reached' : 'Your goal';
  const pace = followerPace();
  const remaining = Math.max(0, target - f);
  let eta = '—';
  if (!remaining) eta = 'Reached';
  else if (pace && pace.perDay > 0) {
    const days = remaining / pace.perDay;
    eta = days < 1 ? 'Within a day' : `${DF.format(Date.now() + days * DAY)} · ${days < 1.5 ? 'about 1 day' : `${Math.round(days)} days`}`;
  } else if (pace) eta = 'Not at the current pace';
  const paceTxt = pace ? `${pace.perDay >= 0 ? '+' : '−'}${Math.abs(pace.perDay).toFixed(Math.abs(pace.perDay) < 10 ? 1 : 0)} / day` : '—';
  const rows = [['Followers now', full(f)], ['Still to go', remaining ? full(remaining) : 'Reached'], ['Net pace, 7 days', paceTxt], ['Estimated', eta]];
  const html = rows.map(([k, v]) => `<div class="goal-row"><span>${k}</span><b>${esc(v)}</b></div>`).join('');
  if ($('goalRows')._sig !== html) { $('goalRows')._sig = html; $('goalRows').innerHTML = html; }
  if (document.activeElement !== $('goalInput')) $('goalInput').placeholder = full(target);
}
function celebrate(goal) {
  confetti();
  chime();
  if (goal) {
    const ev = { id: `goal-${goal}-${Date.now()}`, kind: 'milestone', t: Date.now(), text: `Goal reached: ${full(goal)} followers` };
    showToast(ev);
    if (notif.prefs.desktop) desktopQueue([ev], true);
  }
}
function confetti() {
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  const colors = ['#cdb48a', '#f2e9d8', '#a88f63', '#8d8a84'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i');
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = `${Math.random() * 0.6}s`;
    p.style.setProperty('--dx', `${(Math.random() - 0.5) * 240}px`);
    p.style.setProperty('--rot', `${360 + Math.random() * 540}deg`);
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3600);
}

// ---- follower conversion (follows per 1,000 views)
const MIN_CONV_VIEWS = 200;
const dayMap = (arr, key) => { const m = new Map(); for (const d of arr || []) m.set(startOfDay(d.t), key ? d[key] : d.v); return m; };
function renderConversion() {
  const r = R();
  const m = r.metrics || {};
  const b = r.breakdowns || {};
  $('convSub').textContent = rangeLabel();
  const fu = b.follows;
  const conv = fu && m.views ? ((fu.FOLLOWER || 0) / m.views) * 1000 : null;
  $('convBig').textContent = ok(conv) ? conv.toFixed(conv < 10 ? 2 : 1) : '—';
  const vmap = dayMap(S.series && S.series.daily, 'views');
  const fmap = dayMap(S.series && S.series.followerDaily);
  const days = ui.range === 'd30' ? 30 : 14;
  const items = [];
  for (let i = days - 1; i >= 1; i--) {
    const t = startOfDay(Date.now() - i * DAY);
    const v = vmap.get(t);
    const f = fmap.get(t);
    const has = ok(v) && v >= MIN_CONV_VIEWS && ok(f); // tiny days (1 follow / 4 views) would dwarf everything else
    items.push({ label: t, value: has ? (f / v) * 1000 : 0, has });
  }
  const f2 = (n) => n.toFixed(n < 10 ? 2 : 1);
  columns($('convChart'), { items, height: 150, fmt: f2, xfmt: (t) => dayFmt(t), tipTitle: (t) => dayFmt(t, true), name: 'Follows per 1K views', color: 'var(--s1)', label: 'Follows per 1,000 views per day', emptyText: 'Daily conversion appears once Instagram reports new followers per day.' });
  const sumConv = (from, to) => {
    let fv = 0;
    let vv = 0;
    for (let i = from; i <= to; i++) {
      const t = startOfDay(Date.now() - i * DAY);
      const v = vmap.get(t);
      const f = fmap.get(t);
      if (ok(v) && v >= MIN_CONV_VIEWS && ok(f)) { fv += f; vv += v; }
    }
    return vv ? (fv / vv) * 1000 : null;
  };
  const cur = sumConv(1, 7);
  const prev = sumConv(8, 14);
  const dEl = $('convDelta');
  if (ok(cur) && ok(prev) && prev > 0) {
    const p = ((cur - prev) / prev) * 100;
    const up = p >= 0;
    dEl.className = `delta ${Math.abs(p) < 0.05 ? '' : up ? 'up' : 'down'}`;
    dEl.innerHTML = `${up ? ICON.arrowUp : ICON.arrowDown}${up ? '+' : '−'}${Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0)}% <span class="vs">last 7 days vs the 7 before</span>`;
  } else { dEl.className = 'delta'; dEl.innerHTML = ''; }
  const vf = b.viewsByFollow;
  const tot = vf ? (vf.FOLLOWER || 0) + (vf.NON_FOLLOWER || 0) + (vf.UNKNOWN || 0) : 0;
  const nf = tot ? (vf.NON_FOLLOWER || 0) / tot : null;
  const best = items.filter((i) => i.has && i.value > 0).sort((a, c) => c.value - a.value)[0];
  const note = [
    ok(nf) ? `<b>${Math.round(nf * 100)}%</b> of your views come from people who don't follow you yet. This card shows how many of them follow.` : '',
    best ? `Best day: <b>${esc(dayFmt(best.label, true))}</b> at ${f2(best.value)} per 1,000 views.` : '',
  ].filter(Boolean).join(' ');
  if ($('convNote')._sig !== note) { $('convNote')._sig = note; $('convNote').innerHTML = note; }
}

// ================================================================== content insights
const STOP = new Set(('the and for you your with this that from are was have has its not but all can get got out new our more what when who how why just like will one two too off yet very here there they them then than into over also only about after before been being did does doing done each few most other some such own same so up down of to in on at by is be as or if no do my me we he she his her him it an a ' +
  'mein main hai hain aur ka ki ke ko se ye yeh wo woh ek bhi nahi nhi tum ap aap hum par pe tha thi kya kar karo kiya hota hoti hua hue jo jab sab koi kuch abhi bas wala wali wale raha rahi rahe gaya gayi liye lekin agar phir ab apna apni apne mera meri mere tera teri tere iska uska isko usko hy hay ho ' +
  'kaise kaisa kaisi rakho rakh rakha deta deti dete diya diye dikhta dikhti dikhte karta karti karte lagta lagti lagte milta milti milte hote sakta sakti sakte lo liya bhai bro yaar karna hona dekho dekh ' +
  'follow like comment share save reel reels video videos viral trending explore fyp foryou foryoupage instagram insta episode music theme version epic').split(/\s+/));
function renderTopics() {
  const posts = (S.media || []).filter((p) => p.insights && ok(p.insights.views) && (!p.timestamp || Date.now() - p.timestamp > 6 * 3600000));
  const el = $('topics');
  if (posts.length < 4) {
    $('topicSub').textContent = '';
    el.innerHTML = '<div class="empty">Topics appear once a few posts have view data.</div>';
    $('topicNote').textContent = '';
    return;
  }
  const med = median(posts.map((p) => p.insights.views));
  const terms = new Map();
  for (const p of posts) {
    const cap = (p.caption || '').toLowerCase();
    const found = new Set(cap.match(/#[\p{L}\p{N}_]+/gu) || []);
    const words = cap.replace(/#[\p{L}\p{N}_]+/gu, ' ').match(/[\p{L}\p{N}]+/gu) || [];
    words.forEach((w, i) => {
      const num = /^\d+$/.test(w);
      if (w.length >= 3 && !num && !STOP.has(w)) found.add(w);
      const nx = words[i + 1];
      if (nx && !num && w.length >= 2 && !STOP.has(w) && (/^\d+$/.test(nx) || (nx.length >= 3 && !STOP.has(nx)))) found.add(`${w} ${nx}`);
    });
    for (const t of found) { if (!terms.has(t)) terms.set(t, new Set()); terms.get(t).add(p.id); }
  }
  const byId = new Map(posts.map((p) => [p.id, p]));
  const best = new Map();
  const minN = posts.length >= 15 ? 3 : 2;
  const K = 2; // shrink small samples toward the median so two lucky posts can't top the list
  for (const [term, ids] of terms) {
    if (ids.size < minN || ids.size > posts.length * 0.6) continue; // too rare, or caption boilerplate
    const v = [...ids].map((id) => byId.get(id).insights.views);
    const sum = v.reduce((a, c) => a + c, 0);
    const row = { term, n: ids.size, avg: sum / v.length, score: (sum + K * med) / (v.length + K), key: [...ids].sort().join(',') };
    const prev = best.get(row.key);
    if (!prev || row.term.length > prev.term.length) best.set(row.key, row); // same posts → keep the more specific phrase
  }
  const rows = [...best.values()].sort((a, c) => c.score - a.score).slice(0, 6);
  $('topicSub').textContent = `${posts.length} posts`;
  if (!rows.length) {
    el.innerHTML = '<div class="empty">No word or hashtag repeats across your captions yet.</div>';
  } else {
    const max = rows[0].avg;
    const html = rows.map((r) => {
      const tag = ratioTag(r.avg, med);
      return `<div class="topic"><div class="topic-term" title="${esc(r.term)}">${esc(r.term)}<span>${r.n} posts</span></div>
        <div class="topic-bar"><i style="width:${Math.max(3, (r.avg / max) * 100).toFixed(1)}%"></i></div>
        <div class="topic-val">${exact(r.avg)}<span>${esc(tag.text)}</span></div></div>`;
    }).join('');
    if (el._sig !== html) { el._sig = html; el.innerHTML = html; }
  }
  $('topicNote').innerHTML = `Average views of posts whose caption contains each word, phrase or hashtag (used in ${minN}+ posts). Your median post has <b>${exact(med)}</b> views.`;
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SLOT_SHORT = ['12a', '4a', '8a', '12p', '4p', '8p'];
const SLOT_LONG = ['12–4 AM', '4–8 AM', '8 AM–12 PM', '12–4 PM', '4–8 PM', '8 PM–12 AM'];
function renderHeat() {
  const posts = (S.media || []).filter((p) => p.timestamp && p.insights && ok(p.insights.views) && Date.now() - p.timestamp > DAY);
  const el = $('heat');
  if (posts.length < 5) {
    el.innerHTML = '<div class="empty">Needs at least 5 posts older than a day.</div>';
    $('heatNote').textContent = '';
    return;
  }
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 6 }, () => ({ n: 0, sum: 0, avg: null })));
  for (const p of posts) {
    const d = new Date(p.timestamp);
    const c = cells[(d.getDay() + 6) % 7][Math.floor(d.getHours() / 4)];
    c.n++;
    c.sum += p.insights.views;
  }
  let max = 0;
  for (const row of cells) for (const c of row) { if (c.n) { c.avg = c.sum / c.n; max = Math.max(max, c.avg); } }
  let best = null;
  for (const minN of [2, 1]) {
    cells.forEach((row, i) => row.forEach((c, j) => { if (c.n >= minN && (!best || c.avg > best.avg)) best = { i, j, avg: c.avg, n: c.n }; }));
    if (best) break;
  }
  if (ui.tables.heat) {
    const rows = [];
    cells.forEach((row, i) => row.forEach((c, j) => { if (c.n) rows.push([`${DOW[i]}`, SLOT_LONG[j], full(c.n), full(c.avg)]); }));
    showTable(el, ['Day', 'Time', 'Posts', 'Avg views'], rows);
  } else {
    el.dataset.view = 'chart';
    el._tsig = null;
    let html = '<div class="heat" role="img" aria-label="Average views by posting day and time">';
    cells.forEach((row, i) => {
      html += `<div class="hl">${DOW[i]}</div>`;
      row.forEach((c, j) => {
        const mix = c.n ? Math.round(14 + 86 * (c.avg / max)) : 0;
        const style = c.n ? ` style="background:color-mix(in oklab, var(--s1) ${mix}%, transparent)"` : '';
        const isBest = best && best.i === i && best.j === j;
        html += `<div class="hc${isBest ? ' best' : ''}" data-i="${i}" data-j="${j}"${style}></div>`;
      });
    });
    html += '<div></div>' + SLOT_SHORT.map((s) => `<div class="hx">${s}</div>`).join('') + '</div>';
    html += '<div class="heat-legend"><span>Fewer views</span><span class="ramp"></span><span>More views</span></div>';
    if (el._sig !== html) {
      el._sig = html;
      el.innerHTML = html;
      el.querySelectorAll('.hc').forEach((h) => {
        h.addEventListener('pointermove', (ev) => {
          const c = cells[+h.dataset.i][+h.dataset.j];
          const body = c.n ? `<div class="tip-row">Posts<b>${full(c.n)}</b></div><div class="tip-row">Avg views<b>${full(c.avg)}</b></div>` : '<div class="tip-row">No posts in this slot</div>';
          showTip(`<div class="tip-title">${DOW[+h.dataset.i]} · ${SLOT_LONG[+h.dataset.j]}</div>${body}`, ev.clientX, ev.clientY);
        });
        h.addEventListener('pointerleave', hideTip);
      });
    }
  }
  $('heatNote').innerHTML = best
    ? `Best slot so far: <b>${DOW[best.i]} ${SLOT_LONG[best.j]}</b>, averaging ${full(best.avg)} views across ${best.n} post${best.n > 1 ? 's' : ''}. Based on your own ${posts.length} posts (your local time); Instagram doesn't report follower online hours for this account.`
    : '';
}

// ---- post deep-dive
const dd = { id: null, lastFocus: null, timer: null, curve: null };
function openDeepDive(id) {
  if (!findMedia(id)) return;
  dd.id = id;
  dd.curve = null;
  dd.lastFocus = document.activeElement;
  $('modal').hidden = false;
  document.body.style.overflow = 'hidden';
  $('ddChart')._sig = null;
  $('ddChart').innerHTML = '<div class="empty slim">Loading the view curve…</div>';
  $('ddGrid')._sig = null;
  renderDeepDive();
  loadCurve();
  clearInterval(dd.timer);
  dd.timer = setInterval(loadCurve, 30000);
  $('ddClose').focus();
}
function closeDeepDive() {
  if ($('modal').hidden) return;
  $('modal').hidden = true;
  document.body.style.overflow = '';
  clearInterval(dd.timer);
  dd.id = null;
  hideTip();
  if (dd.lastFocus && dd.lastFocus.focus) dd.lastFocus.focus();
}
async function loadCurve() {
  const id = dd.id;
  if (!id) return;
  try {
    const res = STATIC ? { json: async () => staticDemo.getCurve(id) } : await fetch(`api/curve?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
    const j = await res.json();
    if (dd.id !== id) return;
    dd.curve = j;
    drawCurve();
  } catch { /* server restarting */ }
}
function drawCurve() {
  const el = $('ddChart');
  const m = findMedia(dd.id);
  const pts = (dd.curve && dd.curve.points) || [];
  if (pts.length < 2) {
    el._sig = null;
    el.innerHTML = '<div class="empty slim">Tracking just started for this post. The curve fills in as Instagram reports new views (newest posts every few seconds, older ones every few minutes).</div>';
  } else {
    const long = pts[pts.length - 1].t - pts[0].t > 20 * 3600000;
    lineChart(el, { series: [{ key: 'views', name: 'Views', color: 'var(--s1)', values: pts }], height: 200, fmt: compact, xfmt: (t) => (long ? DTF.format(t) : TF.format(t)), tipTitle: (t) => DTF.format(t), label: 'Views over time for this post', emptyText: 'No data yet' });
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  let note = '';
  if (first) {
    const soon = m && m.timestamp && first.t - m.timestamp < 3 * 3600000;
    note = `Tracking since ${DTF.format(first.t)}${soon ? ` (${Math.max(1, Math.round((first.t - m.timestamp) / 60000))} min after posting)` : ''}.`;
    if (pts.length > 1) note += ` +${full(last.v - first.v)} views since then.`;
  }
  $('ddNote').textContent = note;
}
function renderDeepDive() {
  if (!dd.id) return;
  const m = findMedia(dd.id);
  if (!m) { closeDeepDive(); return; }
  const img = $('ddImg');
  if (m.thumb) { if (img.dataset.src !== m.thumb) { img.dataset.src = m.thumb; img.src = m.thumb; } img.hidden = false; } else img.hidden = true;
  const open = $('ddOpen');
  if (m.permalink) { open.href = m.permalink; open.hidden = false; } else open.hidden = true;
  $('ddCap').textContent = m.caption || '(no caption)';
  const kind = postKind(m);
  $('ddWhen').textContent = m.timestamp ? `${kind.label} · posted ${DTF.format(m.timestamp)} · ${ago(m.timestamp, true)}` : kind.label;
  const all = (S.media || []).filter((x) => x.insights && ok(x.insights.views));
  // Instagram fills in reach, watch time etc. over the first day, so a young post isn't compared with lifetime medians yet.
  const young = m.timestamp && Date.now() - m.timestamp < DAY;
  const cell = (label, txt, tag) => {
    const t = young ? { cls: '', text: 'still counting · new post' } : tag;
    return `<div class="dd-m"><span class="mini-label">${label}</span><b>${txt}</b><span class="${t.cls}">${esc(t.text)}</span></div>`;
  };
  const defs = [['views', 'Views'], ['reach', 'Reached'], ['likes', 'Likes'], ['comments', 'Comments'], ['shares', 'Shares'], ['saved', 'Saves'], ['reposts', 'Reposts'], kind.reel ? ['watch', 'Avg watch'] : ['interactions', 'Interactions']];
  const grid = defs.map(([k, l]) => {
    if (k === 'watch') {
      const v = m.insights && m.insights.ig_reels_avg_watch_time;
      const mv = median(all.filter((x) => postKind(x).reel).map((x) => x.insights.ig_reels_avg_watch_time));
      return cell(l, ok(v) ? `${(v / 1000).toFixed(1)}s` : '—', ratioTag(v, mv));
    }
    const v = metricOf(m, k);
    return cell(l, exact(v), ratioTag(v, median(all.map((x) => metricOf(x, k)))));
  }).join('');
  const rate = (x, k) => {
    const r = metricOf(x, 'reach');
    const v = k === 'eng' ? metricOf(x, 'interactions') : metricOf(x, k);
    return ok(v) && ok(r) && r > 0 ? v / r : null;
  };
  const rates = [['eng', 'Engagement'], ['saved', 'Save rate'], ['shares', 'Share rate']].map(([k, l]) => {
    const v = rate(m, k);
    return cell(l, pct(v, ok(v) && v < 0.1 ? 2 : 1), ratioTag(v, median(all.map((x) => rate(x, k)))));
  }).join('');
  if ($('ddGrid')._sig !== grid) { $('ddGrid')._sig = grid; $('ddGrid').innerHTML = grid; }
  if ($('ddRates')._sig !== rates) { $('ddRates')._sig = rates; $('ddRates').innerHTML = rates; }
}

// ================================================================== notifications: bell, drawer, popups, desktop
const NOTIF_KINDS = [['follow', 'New followers'], ['milestone', 'Milestones'], ['launch', 'Launch milestones'], ['record', 'Records & streaks'], ['recap', 'Daily recap'], ['like', 'Likes'], ['comment', 'Comments'], ['share', 'Shares'], ['save', 'Saves'], ['repost', 'Reposts'], ['viral', 'Viral alerts'], ['post', 'New posts'], ['unfollow', 'Unfollows'], ['views', 'View jumps']];
const NOTIF_DEFAULT = { desktop: false, toast: true, kinds: { follow: true, milestone: true, like: true, comment: true, share: true, save: true, repost: true, viral: true, post: true, launch: true, record: true, recap: true, unfollow: false, views: false } };
const KIND_TITLE = { follow: 'New follower', unfollow: 'Unfollow', like: 'Like', comment: 'Comment', share: 'Share', save: 'Save', repost: 'Repost', views: 'Views', viral: 'Viral alert', milestone: 'Milestone', post: 'New post', launch: 'Launch Control', record: 'New record', recap: 'Daily recap', spark: 'Summary' };
const KIND_WORD = { like: ['like', 'likes'], comment: ['comment', 'comments'], share: ['share', 'shares'], save: ['save', 'saves'], repost: ['repost', 'reposts'], follow: ['new follower', 'new followers'], unfollow: ['unfollow', 'unfollows'], views: ['view', 'views'], viral: ['viral alert', 'viral alerts'], milestone: ['milestone', 'milestones'], post: ['new post', 'new posts'], launch: ['launch milestone', 'launch milestones'], record: ['record', 'records'], recap: ['recap', 'recaps'] };
const FILTERS = [['all', 'All'], ['followers', 'Followers'], ['like', 'Likes'], ['comment', 'Comments'], ['share', 'Shares'], ['save', 'Saves'], ['repost', 'Reposts'], ['viral', 'Viral'], ['launch', 'Launch'], ['record', 'Records'], ['views', 'Views']];
const savedPrefs = store.get('lg.notif', {}) || {};
const notif = {
  prefs: { ...NOTIF_DEFAULT, ...savedPrefs, kinds: { ...NOTIF_DEFAULT.kinds, ...(savedPrefs.kinds || {}) } },
  seenT: store.get('lg.notif.seen', null),
  filter: 'all',
  known: new Set(),
  init: false,
  open: false,
  queue: [],
  lastDesk: 0,
  deskTimer: null,
};
// "All" follows the alert settings (view jumps are off by default); a specific filter shows its kind regardless.
const filterMatch = (f, k) => (f === 'all' ? Boolean(notif.prefs.kinds[k]) : f === 'followers' ? k === 'follow' || k === 'unfollow' || k === 'milestone' : f === k);
const agoLong = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return DTF.format(t);
};
function summarize(evs) {
  const c = {};
  for (const e of evs) c[e.kind] = (c[e.kind] || 0) + Math.max(1, Math.abs(['viral', 'milestone', 'launch', 'record', 'recap'].includes(e.kind) ? 1 : e.delta || 1));
  return Object.entries(c).map(([k, n]) => `${full(n)} ${(KIND_WORD[k] || [k, k])[n > 1 ? 1 : 0]}`).join(', ');
}
const iconFor = (e) => `<span class="ic ${esc(e.kind)}">${ICON[FEED_ICON[e.kind]] || ICON.spark}</span>`;
const thumbFor = (e) => (e.thumb ? `<span class="nthumb"><img src="${esc(e.thumb)}" alt="" loading="lazy"></span>` : '<span></span>');

const serverDesktop = () => Boolean(S && S.desktop && S.desktop.available);
async function postJson(url, body) {
  if (STATIC) { // live demo: settings change locally only; a "test" shows an in-app popup instead
    if (/notify-test/.test(url)) showToast({ id: `t${Date.now()}`, kind: 'viral', t: Date.now(), strong: true, text: 'This is how alerts look. Run LiveGlass on Windows for animated desktop popups.' });
    return { ok: true };
  }
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    return r.ok ? r.json() : null;
  } catch { return null; }
}
function processNotifications() {
  const list = S.activity || [];
  // the dashboard server keeps the alert choices, so popups and Windows notifications always agree
  if (S.desktop && S.desktop.kinds) notif.prefs.kinds = { ...NOTIF_DEFAULT.kinds, ...S.desktop.kinds };
  if (notif.open && !$('settings').hidden) renderSettings();
  if (notif.seenT == null) { notif.seenT = list.length ? list[0].t : Date.now(); store.set('lg.notif.seen', notif.seenT); }
  const fresh = [];
  for (const e of list) if (!notif.known.has(e.id)) { notif.known.add(e.id); if (notif.init) fresh.push(e); }
  notif.init = true;
  const wanted = fresh.filter((e) => notif.prefs.kinds[e.kind]).reverse(); // oldest first
  if (wanted.length) {
    if (notif.prefs.toast && !notif.open) toastBatch(wanted);
    if (!serverDesktop() && notif.prefs.desktop) desktopQueue(wanted); // browser fallback when the server can't show Windows alerts
    if (wanted.some((e) => e.kind !== 'follow')) softTick(); // follows already chime in the hero
  }
  renderBell();
  if (wanted.length) ringBell();
  if (notif.open) renderDrawer();
}
function unreadCount() {
  return ((S && S.activity) || []).filter((e) => e.t > (notif.seenT || 0) && notif.prefs.kinds[e.kind]).length;
}
function renderBell() {
  const n = unreadCount();
  $('notifCount').textContent = n ? (n > 99 ? '99+' : String(n)) : '';
  $('unreadCount').textContent = n ? String(n) : '';
  $('notifBtn').setAttribute('aria-label', n ? `Notifications, ${n} unread` : 'Notifications');
}
function toastBatch(evs) {
  const show = evs.length > 3 ? evs.slice(-2) : evs;
  for (const e of show) showToast(e);
  if (evs.length > 3) showToast({ id: `sum-${Date.now()}`, kind: 'spark', t: Date.now(), text: `+ ${summarize(evs.slice(0, -2))}` });
}
function showToast(e) {
  const box = $('toasts');
  while (box.children.length >= 4) box.firstElementChild.remove();
  const t = document.createElement('div');
  t.className = `toast glass${['viral', 'milestone', 'record', 'recap'].includes(e.kind) || e.strong ? ' strong' : ''}`;
  t.setAttribute('role', 'status');
  t.innerHTML = `<span class="t-flare" aria-hidden="true"></span><span class="t-streak" aria-hidden="true"></span>${iconFor(e)}<div style="min-width:0"><div class="tx">${esc(e.text)}</div><div class="tm">${esc(KIND_TITLE[e.kind] || 'Update')} · now</div></div>${thumbFor(e)}<span class="t-bar" aria-hidden="true"></span>`;
  t.addEventListener('click', () => { t.remove(); if (e.mediaId && findMedia(e.mediaId)) openDeepDive(e.mediaId); else openDrawer(); });
  box.appendChild(t);
  const dismiss = () => { t.classList.add('out'); setTimeout(() => t.remove(), 400); };
  let timer = setTimeout(dismiss, 6000);
  t.addEventListener('mouseenter', () => clearTimeout(timer)); // hover holds the popup
  t.addEventListener('mouseleave', () => { clearTimeout(timer); timer = setTimeout(dismiss, 2500); });
}
function ringBell() {
  restartAnim($('notifBtn'), 'ring');
  if ($('notifCount').textContent) restartAnim($('notifCount'), 'pop');
}
function desktopQueue(evs, force) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (!force && !document.hidden && document.hasFocus()) return; // in-app popups cover it while you're looking
  notif.queue.push(...evs);
  if (notif.deskTimer) return;
  notif.deskTimer = setTimeout(flushDesktop, Math.max(0, notif.lastDesk + 5000 - Date.now()));
}
function flushDesktop() {
  notif.deskTimer = null;
  const evs = notif.queue.splice(0);
  if (!evs.length) return;
  notif.lastDesk = Date.now();
  const handle = S && S.account && S.account.username ? `@${S.account.username}` : 'Instagram';
  let title;
  let body;
  let icon;
  let tag;
  if (evs.length === 1) {
    const e = evs[0];
    title = `${KIND_TITLE[e.kind] || 'Update'} · ${handle}`;
    body = e.text;
    icon = e.thumb ? new URL(e.thumb, location.href).href : undefined;
    tag = e.id;
  } else {
    title = `${evs.length} new updates · ${handle}`;
    body = summarize(evs);
    tag = 'lg-batch';
  }
  try {
    const n = new Notification(title, { body, icon, tag, silent: !ui.sound });
    n.onclick = () => { window.focus(); openDrawer(); n.close(); };
  } catch { /* notifications blocked */ }
}
function softTick() {
  if (!ui.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = actx.currentTime;
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = 'sine';
    o.frequency.value = 1046.5;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.06, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
    o.connect(g).connect(actx.destination);
    o.start(t0);
    o.stop(t0 + 0.35);
  } catch { /* audio unavailable */ }
}
function renderDrawer() {
  const el = $('notifList');
  const list = ((S && S.activity) || []).filter((e) => filterMatch(notif.filter, e.kind)).slice(0, 150);
  const seen = notif.seenT || 0;
  const sig = `${notif.filter}|${seen}|${list.map((e) => e.id).join(',')}`;
  if (el._sig === sig) { el.querySelectorAll('[data-t]').forEach((n) => { n.textContent = agoLong(Number(n.dataset.t)); }); return; }
  el._sig = sig;
  if (!list.length) {
    el.innerHTML = `<li class="notif-empty">${notif.filter === 'all' ? 'No notifications yet. Likes, comments, shares, saves, reposts, new followers and viral alerts land here as Instagram reports them, even while the dashboard is closed.' : 'Nothing in this filter yet.'}</li>`;
    return;
  }
  const today = startOfDay(Date.now());
  let html = '';
  let group = null;
  let i = 0;
  for (const e of list) {
    const unread = e.t > seen && Boolean(notif.prefs.kinds[e.kind]);
    const g = unread ? 'New' : e.t >= today ? 'Today' : 'Earlier';
    if (g !== group) { group = g; html += `<li class="notif-group">${g}</li>`; }
    const media = e.mediaId && findMedia(e.mediaId) ? ` data-media="${esc(e.mediaId)}" role="button" tabindex="0"` : '';
    const arrive = notif.drawerSeen && !notif.drawerSeen.has(e.id) ? ' arrive' : ''; // landed while the panel is open
    html += `<li class="notif${unread ? ' unread' : ''}${arrive}" style="--i:${Math.min(i++, 14)}"${media}>${iconFor(e)}<div style="min-width:0"><div class="tx">${esc(e.text)}</div><div class="tm" data-t="${e.t}">${agoLong(e.t)}</div></div>${thumbFor(e)}</li>`;
  }
  el.innerHTML = html;
  if (notif.drawerSeen) for (const e of list) notif.drawerSeen.add(e.id);
}
function markAllRead() {
  const top = S && S.activity && S.activity[0];
  notif.seenT = Math.max(notif.seenT || 0, top ? top.t : Date.now());
  store.set('lg.notif.seen', notif.seenT);
  renderBell();
  if (notif.open) renderDrawer();
}
function openDrawer() {
  if (notif.open) return;
  notif.open = true;
  $('drawer').classList.add('open');
  $('drawer').setAttribute('aria-hidden', 'false');
  $('scrim').classList.add('on');
  $('notifBtn').setAttribute('aria-expanded', 'true');
  $('notifList')._sig = null;
  notif.drawerSeen = new Set(((S && S.activity) || []).map((e) => e.id)); // what's already here staggers in; later arrivals glow
  const list = $('notifList');
  list.classList.remove('stagger');
  void list.offsetWidth;
  list.classList.add('stagger');
  clearTimeout(notif.staggerTimer);
  notif.staggerTimer = setTimeout(() => list.classList.remove('stagger'), 1800);
  renderDrawer();
  renderSettings();
  $('drawerClose').focus();
}
function closeDrawer() {
  if (!notif.open) return;
  notif.open = false;
  $('drawer').classList.remove('open');
  $('drawer').setAttribute('aria-hidden', 'true');
  $('scrim').classList.remove('on');
  $('notifBtn').setAttribute('aria-expanded', 'false');
  markAllRead();
  $('notifBtn').focus();
}
function extraSettings(d) {
  const sw = (attr, on, label) => `<button class="switch" type="button" role="switch" ${attr} aria-checked="${on}" aria-label="${label}"></button>`;
  const q = d.quiet || {};
  const rp = d.recap || {};
  const pr = d.presence;
  const status = q.now === 'game' ? `Game mode active · ${q.held || 0} held` : q.now === 'night' ? `Quiet hours active · ${q.held || 0} held` : pr && pr.locked ? 'Screen locked · popups held' : 'Popups are live right now';
  const quiet = `<div class="set-section">Quiet hours &amp; game mode</div>
    <div class="set-row"><div>Game mode<small class="perm-note">Hold popups while a full-screen game, video or presentation runs.</small></div>${sw('data-q="game"', q.game !== false, 'Game mode')}</div>
    <div class="set-row"><div>Quiet hours<small class="perm-note">${esc(status)}. Held popups come back as one summary.</small></div>${sw('data-q="enabled"', Boolean(q.enabled), 'Quiet hours')}</div>
    <div class="set-row"><div>From <input type="time" data-q="from" value="${esc(q.from || '00:30')}" aria-label="Quiet hours start"> to <input type="time" data-q="to" value="${esc(q.to || '08:00')}" aria-label="Quiet hours end"></div></div>`;
  const recap = `<div class="set-section">Daily recap</div>
    <div class="set-row"><div>Nightly recap<small class="perm-note">A cinematic summary of your day, with a story image to download.</small></div>${sw('data-r="enabled"', rp.enabled !== false, 'Nightly recap')}</div>
    <div class="set-row"><div>Send at <input type="time" data-r="time" value="${esc(rp.time || '23:00')}" aria-label="Recap time"></div><button class="ghost sm" type="button" data-r="open">Open today's recap</button></div>`;
  return quiet + recap;
}
function renderSettings() {
  // don't rebuild while a time field is being edited
  if (document.activeElement && document.activeElement.matches && document.activeElement.matches('#settings input')) return;
  const p = notif.prefs;
  const sw = (attr, on, label) => `<button class="switch" type="button" role="switch" ${attr} aria-checked="${on}" aria-label="${label}"></button>`;
  let desktopRow;
  if (serverDesktop()) {
    const d = S.desktop;
    const note = d.lastError ? `<small class="perm-note bad">Windows refused the last alert: ${esc(d.lastError)}</small>`
      : `<small class="perm-note">Windows pop-ups over any app, tab or the desktop, even with the browser closed, while the dashboard is running.${d.sent ? ` ${full(d.sent)} sent so far.` : ''}</small>`;
    const cine = d.style !== 'windows';
    desktopRow = `<div class="set-row"><div>Desktop notifications${note}</div>${sw('data-set="desktop"', d.enabled, 'Desktop notifications')}</div>
      <div class="set-row"><div>Popup style<small class="perm-note">${cine ? 'Cinematic: animated glass cards with glow and light flare, bottom-right.' : 'Windows: standard notifications that also stay in the notification center.'}</small></div>
        <div class="seg-mini" role="group" aria-label="Popup style"><button class="filter" type="button" data-style="cinematic" aria-pressed="${cine}">Cinematic</button><button class="filter" type="button" data-style="windows" aria-pressed="${!cine}">Windows</button></div></div>
      <div class="set-row"><div>Desktop sound</div>${sw('data-set="dsound"', d.sound !== false, 'Desktop sound')}</div>
      <div class="set-row"><div><small class="perm-note">${cine ? 'Shows over any app or the desktop without taking focus.' : 'Nothing showing? Turn off Do Not Disturb / Focus in Windows.'}</small></div><button class="ghost sm" type="button" data-set="test">Send test</button></div>
      ${extraSettings(d)}`;
  } else {
    const perm = !('Notification' in window) ? 'unsupported' : Notification.permission;
    const permText = perm === 'granted' ? 'Allowed in this browser. Shown when the dashboard isn’t in front'
      : perm === 'denied' ? 'Blocked. Allow notifications for localhost in your browser’s site settings'
        : perm === 'unsupported' ? 'Not supported in this browser'
          : 'Your browser will ask for permission';
    desktopRow = `<div class="set-row"><div>Desktop notifications<small class="perm-note${perm === 'denied' ? ' bad' : ''}">${permText}.</small></div>${sw('data-set="desktop"', p.desktop && perm === 'granted', 'Desktop notifications')}</div>`;
  }
  const html = `
    ${desktopRow}
    <div class="set-row"><div>Popups inside the dashboard</div>${sw('data-set="toast"', p.toast, 'Popups inside the dashboard')}</div>
    <div class="set-row"><div>Sound</div>${sw('data-set="sound"', ui.sound, 'Sound')}</div>
    <span class="mini-label" style="margin-top:6px">Notify me about</span>
    <div class="set-grid">${NOTIF_KINDS.map(([k, l]) => `<div class="set-row"><div>${l}</div>${sw(`data-kind="${k}"`, Boolean(p.kinds[k]), l)}</div>`).join('')}</div>`;
  if ($('settings')._sig !== html) { $('settings')._sig = html; $('settings').innerHTML = html; }
}

// ================================================================== daily recap
const LONG_DATE = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const todayKey = () => new Date().toLocaleDateString('en-CA');
function currentRecap() {
  if (S.recap && S.recap.day === todayKey()) return { ...S.recap, final: true };
  const t = (S.ranges && S.ranges.today) || {};
  const m = t.metrics || {};
  const fu = (t.breakdowns || {}).follows;
  const a = S.account || {};
  const ts = a.todayStart;
  const top = S.todayTop ? findMedia(S.todayTop.id) : null;
  return {
    day: todayKey(),
    handle: a.username,
    followers: a.followers,
    gained: ts && ok(a.followers) ? a.followers - ts.v : null,
    follows: fu ? fu.FOLLOWER : null,
    views: m.views,
    reach: m.reach,
    interactions: m.total_interactions,
    likes: m.likes,
    comments: m.comments,
    shares: m.shares,
    saves: m.saves,
    reposts: m.reposts,
    top: top ? { id: top.id, gained: S.todayTop.gained, caption: (top.caption || '').split('\n')[0].slice(0, 120), thumb: top.thumb, views: (top.insights || {}).views } : null,
    records: (S.activity || []).filter((e) => e.kind === 'record' && startOfDay(e.t) === startOfDay(Date.now())).map((e) => e.text).slice(0, 4),
    final: false,
  };
}
function renderRecap() {
  if ($('recapModal').hidden || !S) return;
  const r = currentRecap();
  $('rcDate').textContent = LONG_DATE.format(new Date(`${r.day}T12:00:00`));
  const at = (S.desktop && S.desktop.recap && S.desktop.recap.time) || '23:00';
  $('rcNote').textContent = r.final ? `Final recap · ${TF.format(r.at)}` : `Today so far · the final recap arrives at ${at}`;
  const cell = (l, v) => `<div><span class="mini-label">${l}</span><b>${exact(v)}</b></div>`;
  const stat = (icon, title, v) => `<span class="stat" title="${title}">${ICON[icon]}<span>${exact(v)}</span></span>`;
  const heroNum = ok(r.gained) ? `${r.gained > 0 ? '<span class="sign">+</span>' : r.gained < 0 ? '<span class="sign">−</span>' : ''}${full(Math.abs(r.gained))}` : '—';
  const html = `<div class="rc-hero"><span class="num">${heroNum}</span><span class="lbl">new followers today</span></div>
    <div class="rc-grid">${cell('Views', r.views)}${cell('Reached', r.reach)}${cell('Interactions', r.interactions)}${cell('Followers', r.followers)}</div>
    <div class="rc-mini">${stat('heart', 'Likes', r.likes)}${stat('comment', 'Comments', r.comments)}${stat('share', 'Shares', r.shares)}${stat('save', 'Saves', r.saves)}${stat('repost', 'Reposts', r.reposts)}</div>
    ${r.top ? `<div class="rc-top" data-media="${esc(r.top.id)}" role="button" tabindex="0"><div class="th">${r.top.thumb ? `<img src="${esc(r.top.thumb)}" alt="">` : ''}</div><div style="min-width:0"><span class="mini-label">Top post today</span><div class="lc-cap">${esc(r.top.caption || '')}</div><div class="lc-note"><span class="up">+${full(r.top.gained)} views today</span></div></div></div>` : ''}
    ${r.records && r.records.length ? `<ul class="rc-records">${r.records.map((t) => `<li>${ICON.trophy}${esc(t)}</li>`).join('')}</ul>` : ''}`;
  if ($('rcBody')._sig !== html) { $('rcBody')._sig = html; $('rcBody').innerHTML = html; }
}
const rcState = { lastFocus: null };
function openRecap() {
  if (!S) return;
  rcState.lastFocus = document.activeElement;
  $('recapModal').hidden = false;
  document.body.style.overflow = 'hidden';
  $('rcBody')._sig = null;
  renderRecap();
  $('rcClose').focus();
}
function closeRecap() {
  if ($('recapModal').hidden) return;
  $('recapModal').hidden = true;
  document.body.style.overflow = '';
  if (rcState.lastFocus && rcState.lastFocus.focus) rcState.lastFocus.focus();
}

// 1080×1920 story-ready image of the recap, drawn with the dashboard's own fonts
const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
function roundRect(x, X, Y, w, h, r) {
  x.beginPath();
  x.moveTo(X + r, Y);
  x.arcTo(X + w, Y, X + w, Y + h, r);
  x.arcTo(X + w, Y + h, X, Y + h, r);
  x.arcTo(X, Y + h, X, Y, r);
  x.arcTo(X, Y, X + w, Y, r);
  x.closePath();
}
function drawCover(x, img, X, Y, w, h) {
  const s = Math.max(w / img.width, h / img.height);
  const iw = img.width * s;
  const ih = img.height * s;
  x.drawImage(img, X + (w - iw) / 2, Y + (h - ih) / 2, iw, ih);
}
function wrapText(x, text, X, Y, maxW, lh, maxLines) {
  const words = String(text).split(/\s+/);
  let line = '';
  let n = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (x.measureText(test).width > maxW && line) {
      if (n === maxLines - 1) { x.fillText(`${line}…`, X, Y + n * lh); return; }
      x.fillText(line, X, Y + n * lh);
      n++;
      line = words[i];
    } else line = test;
  }
  if (line) x.fillText(line, X, Y + n * lh);
}
async function downloadStory() {
  const r = currentRecap();
  const btn = $('rcDownload');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Rendering…';
  try {
    await Promise.all(['600 104px "Bodoni Moda"', 'italic 500 50px "Bodoni Moda"', '500 96px "Bodoni Moda"', '500 30px "Bodoni Moda"', '600 28px Cinzel', '600 34px Manrope'].map((f) => document.fonts.load(f)));
    const W = 1080;
    const H = 1920;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d');
    x.fillStyle = '#070708';
    x.fillRect(0, 0, W, H);
    const glow = (cx, cy, r0, color) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r0); g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); };
    glow(260, -120, 1300, 'rgba(150,118,70,0.42)');
    glow(W + 100, H + 150, 1250, 'rgba(70,96,130,0.34)');
    const v = x.createRadialGradient(W / 2, H * 0.42, H * 0.25, W / 2, H * 0.42, H * 0.85);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.72)');
    x.fillStyle = v;
    x.fillRect(0, 0, W, H);
    for (let i = 0; i < 9000; i++) { x.fillStyle = `rgba(255,255,255,${(Math.random() * 0.05).toFixed(3)})`; x.fillRect(Math.random() * W, Math.random() * H, 1.6, 1.6); }
    const gold = (y0, y1) => { const g = x.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, '#f4ecdc'); g.addColorStop(0.46, '#dcc79f'); g.addColorStop(1, '#ad9467'); return g; };
    const center = (txt, y, font, fill, spacing = '0px') => { x.font = font; x.letterSpacing = spacing; x.fillStyle = fill; x.textAlign = 'center'; x.fillText(txt, W / 2, y); x.letterSpacing = '0px'; };
    // Bodoni numerals are drawn at a 30px optical size and scaled up. At display sizes the font
    // switches to hairline-thin strokes and some figures (the crossbar of a 4) all but disappear.
    const OPS = 30;
    const bodoni = (txt, px, py, size, fill, align = 'center') => {
      const k = size / OPS;
      x.save();
      x.translate(px, py);
      x.scale(k, k);
      x.font = `500 ${OPS}px "Bodoni Moda"`;
      x.textAlign = align;
      x.fillStyle = typeof fill === 'function' ? fill(k, py) : fill;
      x.fillText(txt, 0, 0);
      x.restore();
    };
    const bodoniWidth = (txt, size) => { x.font = `500 ${OPS}px "Bodoni Moda"`; return (x.measureText(txt).width * size) / OPS; };
    const goldAt = (y0, y1) => (k, py) => gold((y0 - py) / k, (y1 - py) / k);
    const streak = (y) => { const g = x.createLinearGradient(140, 0, W - 140, 0); g.addColorStop(0, 'rgba(255,248,236,0)'); g.addColorStop(0.5, 'rgba(255,248,236,0.85)'); g.addColorStop(1, 'rgba(255,248,236,0)'); x.fillStyle = g; x.fillRect(140, y, W - 280, 2); };
    center(brandName(), 200, '600 104px "Bodoni Moda"', gold(110, 210));
    center('INSTAGRAM · DAILY RECAP', 262, '600 28px Cinzel', '#a39e96', '10px');
    center(LONG_DATE.format(new Date(`${r.day}T12:00:00`)), 330, 'italic 500 50px "Bodoni Moda"', '#cdb48a');
    streak(380);
    if (ok(r.gained)) {
      const sign = r.gained > 0 ? '+' : r.gained < 0 ? '−' : '';
      const digits = full(Math.abs(r.gained));
      const dw = bodoniWidth(digits, 260);
      x.font = '300 150px Manrope';
      const sw = sign ? x.measureText(sign).width + 16 : 0;
      const sx = W / 2 - (sw + dw) / 2;
      x.textAlign = 'left';
      if (sign) { x.fillStyle = gold(520, 600); x.fillText(sign, sx, 590); }
      bodoni(digits, sx + sw, 640, 260, goldAt(430, 650), 'left');
    } else bodoni('—', W / 2, 640, 260, goldAt(430, 650));
    center('NEW FOLLOWERS TODAY', 712, '600 30px Cinzel', '#b3aea6', '9px');
    [['VIEWS', r.views], ['REACHED', r.reach], ['INTERACTIONS', r.interactions], ['FOLLOWERS', r.followers]].forEach(([l, val], i) => {
      const cx = i % 2 ? W * 0.73 : W * 0.27;
      const cy = 880 + Math.floor(i / 2) * 210;
      bodoni(exact(val), cx, cy, 96, '#ece8e1');
      x.textAlign = 'center';
      x.font = '600 24px Cinzel';
      x.letterSpacing = '7px';
      x.fillStyle = '#8a857d';
      x.fillText(l, cx, cy + 48);
      x.letterSpacing = '0px';
    });
    const pl = (n, one, many) => `${exact(n)} ${n === 1 ? one : many}`;
    center(`${pl(r.likes, 'like', 'likes')}  ·  ${pl(r.comments, 'comment', 'comments')}  ·  ${pl(r.shares, 'share', 'shares')}  ·  ${pl(r.saves, 'save', 'saves')}`, 1340, '600 32px Manrope', '#b3aea6');
    streak(1395);
    if (r.top) {
      const img = r.top.thumb ? await loadImg(r.top.thumb) : null;
      const bx = 150;
      const by = 1460;
      if (img) { x.save(); roundRect(x, bx, by, 240, 300, 26); x.clip(); drawCover(x, img, bx, by, 240, 300); x.restore(); }
      x.textAlign = 'left';
      x.font = '600 24px Cinzel';
      x.letterSpacing = '7px';
      x.fillStyle = '#a88f63';
      x.fillText('TOP POST TODAY', 430, 1505);
      x.letterSpacing = '0px';
      x.font = '600 34px Manrope';
      x.fillStyle = '#ece8e1';
      wrapText(x, r.top.caption || '', 430, 1562, 520, 46, 3);
      bodoni(`+${full(r.top.gained)}`, 430, 1735, 64, goldAt(1690, 1745), 'left');
      x.textAlign = 'left';
      x.font = '600 26px Manrope';
      x.fillStyle = '#8a857d';
      x.fillText('views today', 430, 1776);
    }
    if (r.handle) center(`@${r.handle}`, 1868, '600 34px Manrope', '#cdb48a');
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${brandName().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-recap-${r.day}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) {
    console.error(e);
    $('rcNote').textContent = 'Could not render the story image.';
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// links from desktop notifications: #recap and #post=<id>
let pendingPost = null;
function routeHash() {
  const h = location.hash;
  if (!h || !S) return;
  if (h === '#recap') openRecap();
  const mm = h.match(/^#post=([\w-]+)/);
  if (mm) { if (findMedia(mm[1])) openDeepDive(mm[1]); else pendingPost = mm[1]; }
  history.replaceState(null, '', location.pathname + location.search);
}
window.addEventListener('hashchange', routeHash);

function render() {
  if (!S) return;
  document.body.classList.toggle('loading', !S.account);
  if (pendingPost && findMedia(pendingPost)) { const id = pendingPost; pendingPost = null; openDeepDive(id); }
  const steps = [renderStatus, renderProfile, renderHero, renderViews, renderKpis, renderLaunch, renderRadar, renderGoal, renderConversion, renderPerf, renderInteractions, renderGrowth, renderReach, renderFeed, renderPosts, renderTopics, renderHeat, renderAudience, renderStories, renderSystem, renderCounter, renderDeepDive, renderRecap, processNotifications];
  for (const fn of steps) {
    try { fn(); } catch (e) { console.error(`[render] ${fn.name}`, e); }
  }
}

// once a second: relative times + countdown text
setInterval(() => {
  if (!S) return;
  const remain = Math.max(0, Math.ceil((nextAt - Date.now()) / 1000));
  $('cdText').textContent = String(remain);
  $('heroUpdated').textContent = S.updatedAt ? `Updated ${ago(S.updatedAt)} ago` : '';
  const su = $('sysUpdated');
  if (su) su.textContent = `${ago(S.updatedAt)} ago`;
  document.querySelectorAll('#feed li[data-t]').forEach((li) => { li.querySelector('.tm').textContent = ago(Number(li.dataset.t)); });
  if (notif.open) renderDrawer();
  const lb = $('launchBody');
  if (lb._postedAt && $('lcTime')) $('lcTime').textContent = timecode(Date.now() - lb._postedAt);
}, 1000);
$('launchTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-launch]');
  if (!b) return;
  ui.launch = b.dataset.launch;
  render();
});

// ------------------------------------------------------------------ controls
function initSeg(ctlId, attr, get, set) {
  const ctl = $(ctlId);
  const buttons = [...ctl.querySelectorAll('button')];
  const sync = () => {
    for (const b of buttons) {
      const on = b.dataset[attr] === get();
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) {
        ctl.style.setProperty('--tx', `${b.offsetLeft}px`);
        ctl.style.setProperty('--tw', `${b.offsetWidth}px`);
      }
    }
  };
  ctl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    set(b.dataset[attr]);
    sync();
    render();
  });
  ctl.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = buttons.findIndex((b) => b.dataset[attr] === get());
    const n = buttons[(i + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
    set(n.dataset[attr]);
    sync();
    n.focus();
    render();
  });
  new ResizeObserver(sync).observe(ctl);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(sync);
  sync();
  requestAnimationFrame(() => requestAnimationFrame(() => ctl.classList.add('ready'))); // no slide on first paint
}
initSeg('range', 'range', () => ui.range, (v) => { ui.range = v; store.set('lg.range', v); });
initSeg('sortCtl', 'sort', () => ui.sort, (v) => { ui.sort = v; store.set('lg.sort', v); });
initSeg('audCtl', 'aud', () => ui.aud, (v) => { ui.aud = v; store.set('lg.aud', v); });

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-table]');
  if (!b) return;
  const k = b.dataset.table;
  ui.tables[k] = !ui.tables[k];
  b.setAttribute('aria-pressed', String(ui.tables[k]));
  b.textContent = ui.tables[k] ? 'Chart' : 'Table';
  render();
});

$('moreBtn').addEventListener('click', () => { ui.showAll = !ui.showAll; render(); });

const soundBtn = $('soundBtn');
function syncSound() {
  soundBtn.innerHTML = ui.sound ? ICON.soundOn : ICON.soundOff;
  soundBtn.setAttribute('aria-pressed', String(ui.sound));
  soundBtn.setAttribute('aria-label', ui.sound ? 'Turn off follower chime' : 'Turn on follower chime');
}
soundBtn.addEventListener('click', () => {
  ui.sound = !ui.sound;
  store.set('lg.sound', ui.sound);
  syncSound();
  chime();
  if (notif.open && !$('settings').hidden) renderSettings();
});
syncSound();

$('counterBtn').innerHTML = ICON.expand;
$('counterBtn').setAttribute('aria-label', 'Open counter mode');
$('cmClose').innerHTML = ICON.close;
$('cmClose').setAttribute('aria-label', 'Close counter mode');
function setCounter(on) {
  $('counterMode').hidden = !on;
  document.body.style.overflow = on ? 'hidden' : '';
  if (on && S && S.account) { cmOdo.str = ''; cmOdo.set(S.account.followers); }
  if (on) $('cmClose').focus();
}
$('counterBtn').addEventListener('click', () => setCounter(true));
$('cmClose').addEventListener('click', () => setCounter(false));
document.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  if (e.key === 'Escape') {
    if (!$('recapModal').hidden) closeRecap();
    else if (!$('modal').hidden) closeDeepDive();
    else if (notif.open) closeDrawer();
    else if (!$('counterMode').hidden) setCounter(false);
    return;
  }
  if ((e.key === 'f' || e.key === 'F') && $('modal').hidden && !notif.open) setCounter($('counterMode').hidden);
});

// ---- notifications: bell, drawer, filters, settings
$('notifBtn').insertAdjacentHTML('afterbegin', ICON.bell);
$('drawerClose').innerHTML = ICON.close;
$('ddClose').innerHTML = ICON.close;
$('settingsToggle').insertAdjacentHTML('beforeend', ICON.chevron);
$('notifBtn').addEventListener('click', () => (notif.open ? closeDrawer() : openDrawer()));
$('drawerClose').addEventListener('click', closeDrawer);
$('scrim').addEventListener('click', closeDrawer);
$('markRead').addEventListener('click', markAllRead);
$('filters').innerHTML = FILTERS.map(([k, l]) => `<button class="filter" type="button" data-f="${k}" aria-pressed="${k === 'all'}">${l}</button>`).join('');
$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  notif.filter = b.dataset.f;
  for (const x of $('filters').children) x.setAttribute('aria-pressed', String(x === b));
  renderDrawer();
});
$('settingsToggle').addEventListener('click', () => {
  const show = $('settings').hidden;
  $('settings').hidden = !show;
  $('settingsToggle').setAttribute('aria-expanded', String(show));
  if (show) renderSettings();
});
$('settings').addEventListener('click', async (e) => {
  const sw = e.target.closest('button.switch, button[data-set], button[data-style], button[data-r]');
  if (!sw) return;
  const p = notif.prefs;
  if (sw.dataset.set === 'test') { postJson('api/notify-test'); return; }
  const d = S && S.desktop;
  if (d && sw.dataset.q) {
    const k = sw.dataset.q;
    d.quiet = { ...d.quiet, [k]: !(k === 'game' ? d.quiet.game !== false : d.quiet[k]) };
    postJson('api/settings', { quiet: { [k]: d.quiet[k] } });
    renderSettings();
    return;
  }
  if (d && sw.dataset.r === 'enabled') {
    d.recap = { ...d.recap, enabled: d.recap.enabled === false };
    postJson('api/settings', { recap: { enabled: d.recap.enabled } });
    renderSettings();
    return;
  }
  if (sw.dataset.r === 'open') { closeDrawer(); openRecap(); return; }
  if (sw.dataset.style && serverDesktop()) {
    S.desktop.style = sw.dataset.style;
    postJson('api/settings', { style: sw.dataset.style });
    renderSettings();
    return;
  }
  if (sw.dataset.set === 'dsound' && serverDesktop()) {
    S.desktop.sound = S.desktop.sound === false;
    postJson('api/settings', { sound: S.desktop.sound });
    renderSettings();
    return;
  }
  if (sw.dataset.kind) {
    p.kinds[sw.dataset.kind] = !p.kinds[sw.dataset.kind];
    if (serverDesktop()) postJson('api/settings', { kinds: p.kinds });
  } else if (sw.dataset.set === 'desktop' && serverDesktop()) {
    S.desktop.enabled = !S.desktop.enabled; // optimistic; the server re-broadcasts the saved value
    postJson('api/settings', { enabled: S.desktop.enabled });
  } else if (sw.dataset.set === 'desktop') {
    if (!p.desktop && 'Notification' in window) {
      let perm = Notification.permission;
      if (perm === 'default') perm = await Notification.requestPermission();
      p.desktop = perm === 'granted';
      if (p.desktop) {
        try { new Notification('Desktop alerts are on', { body: 'Likes, shares, saves, reposts, new followers and viral alerts will show up here.', tag: 'lg-test', silent: true }); } catch { /* blocked */ }
      }
    } else p.desktop = false;
  } else if (sw.dataset.set === 'toast') p.toast = !p.toast;
  else if (sw.dataset.set === 'sound') { ui.sound = !ui.sound; store.set('lg.sound', ui.sound); syncSound(); }
  store.set('lg.notif', p);
  renderSettings();
  renderBell();
  $('notifList')._sig = null;
  if (notif.open) renderDrawer();
});

// time fields in alert settings (quiet hours, recap time)
$('settings').addEventListener('change', (e) => {
  const i = e.target;
  if (!i.matches || !i.matches('input[type="time"]') || !i.value) return;
  if (i.dataset.q) postJson('api/settings', { quiet: { [i.dataset.q]: i.value } });
  if (i.dataset.r) postJson('api/settings', { recap: { time: i.value } });
  i.blur();
});

// daily recap
$('recapBtn').innerHTML = ICON.film;
$('rcClose').innerHTML = ICON.close;
$('recapBtn').addEventListener('click', openRecap);
$('rcClose').addEventListener('click', closeRecap);
$('rcDownload').addEventListener('click', downloadStory);
$('recapModal').addEventListener('click', (e) => { if (e.target === $('recapModal')) closeRecap(); });

// rows that open a post's deep-dive (viral radar + notifications + launch + recap)
const openFromRow = (r) => { if (r.closest('#notifList')) closeDrawer(); if (r.closest('#rcBody')) closeRecap(); openDeepDive(r.dataset.media); };
document.addEventListener('click', (e) => {
  const r = e.target.closest && e.target.closest('#radar [data-media], #notifList [data-media], #launchBody [data-media], #rcBody [data-media]');
  if (r) openFromRow(r);
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('#radar [data-media], #notifList [data-media], #launchBody [data-media], #rcBody [data-media]')) {
    e.preventDefault();
    openFromRow(e.target);
  }
});
$('ddClose').addEventListener('click', closeDeepDive);
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeDeepDive(); });

// follower goal
$('goalForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = Math.round(Number($('goalInput').value));
  if (!(v > 0)) return;
  ui.goal = v;
  store.set('lg.goal', v);
  $('goalInput').value = '';
  goalPrev = S && S.account ? S.account.followers : null;
  render();
});
$('goalAuto').addEventListener('click', () => {
  ui.goal = null;
  store.set('lg.goal', null);
  $('goalInput').value = '';
  render();
});

// liquid-glass specular highlight follows the pointer
document.addEventListener('pointermove', (e) => {
  const g = e.target.closest && e.target.closest('.glass');
  if (!g) return;
  const r = g.getBoundingClientRect();
  g.style.setProperty('--mx', `${e.clientX - r.left}px`);
  g.style.setProperty('--my', `${e.clientY - r.top}px`);
}, { passive: true });

// ------------------------------------------------------------------ live connection
function applyState(next) {
  S = next;
  const key = sourceIdentity(S);
  if (sourceKey !== null && key !== sourceKey) resetClientBaselines();
  sourceKey = key;
  const first = !connect.routed;
  render();
  if (first) { connect.routed = true; routeHash(); }
  armCountdown();
}
function connect() {
  // Static hosting (GitHub Pages) or ?demo: run the demo engine right in the browser.
  if (STATIC) {
    connected = true;
    staticDemo = new window.LiveGlassDemo.DemoSource({ pollMs: 5000, reason: 'This is the live demo with simulated numbers.', onUpdate: (st) => applyState(JSON.parse(JSON.stringify(st))) });
    staticDemo.start();
    window.liveglassDemo = staticDemo; // handy for poking the demo from the console
    return;
  }
  const es = new EventSource('api/stream');
  es.addEventListener('open', () => { connected = true; if (S) renderStatus(); });
  es.addEventListener('state', (e) => {
    connected = true;
    let next;
    try { next = JSON.parse(e.data); } catch (err) { console.error(err); return; }
    applyState(next);
  });
  es.addEventListener('error', () => { connected = false; if (S) renderStatus(); });
}
document.body.classList.add('loading');
connect();
