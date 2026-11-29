'use strict';
// Windows desktop notifications sent by the dashboard server itself.
// They appear over any app, tab or the desktop — even with the browser closed —
// for as long as the dashboard is running (start.bat / node server.js).
// No dependencies: each notification is shown by a short-lived hidden Windows PowerShell
// call to the built-in Windows.UI.Notifications API.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
// is "now" inside a daily window like 00:30–08:00 (wraps past midnight)?
function inWindow(from, to, d = new Date()) {
  const f = toMin(from);
  const t = toMin(to);
  const n = d.getHours() * 60 + d.getMinutes();
  if (f === t) return false;
  return f < t ? n >= f && n < t : n >= f || n < t;
}

// App identity Windows uses for the toast (Windows PowerShell's built-in ID — needs no registry changes).
const AUMID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';
const DEFAULT_KINDS = { follow: true, milestone: true, like: true, comment: true, share: true, save: true, repost: true, viral: true, post: true, launch: true, record: true, recap: true, unfollow: false, views: false };
const TITLE = { follow: 'New follower', unfollow: 'Unfollow', like: 'New like', comment: 'New comment', share: 'Shared', save: 'Saved', repost: 'Reposted', views: 'Views', viral: 'Viral alert', milestone: 'Milestone', post: 'New post', launch: 'Launch Control', record: 'New record', recap: 'Daily recap' };
const WORD = { like: ['like', 'likes'], comment: ['comment', 'comments'], share: ['share', 'shares'], save: ['save', 'saves'], repost: ['repost', 'reposts'], follow: ['new follower', 'new followers'], unfollow: ['unfollow', 'unfollows'], views: ['view', 'views'], viral: ['viral alert', 'viral alerts'], milestone: ['milestone', 'milestones'], post: ['new post', 'new posts'], launch: ['launch milestone', 'launch milestones'], record: ['record', 'records'], recap: ['recap', 'recaps'] };
const STRONG = new Set(['viral', 'milestone', 'record', 'recap']);
const ONE_EACH = new Set(['viral', 'milestone', 'launch', 'record', 'recap']); // counted once, not by delta
const ALLOWED_IMG = [/(^|\.)cdninstagram\.com$/i, /(^|\.)fbcdn\.net$/i];
const MIN_GAP = 6000; // at most one notification every 6 s; bursts are combined into one summary

const xmlEsc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// A soft two-note chime (synthesized once into data/chime.wav) for the cinematic popups.
function ensureChime(file) {
  if (fs.existsSync(file)) return file;
  try {
    const rate = 22050;
    const len = Math.round(rate * 0.75);
    const pcm = Buffer.alloc(len * 2);
    const notes = [[1046.5, 0], [1567.98, 0.09]]; // C6 then G6
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      let v = 0;
      for (const [f, start] of notes) {
        if (t < start) continue;
        const tt = t - start;
        v += Math.sin(2 * Math.PI * f * tt) * Math.exp(-tt * 6.5) * Math.min(1, tt * 400) * 0.22;
      }
      pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), i * 2);
    }
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
    h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.concat([h, pcm]));
    return file;
  } catch { return null; }
}

// One long-lived hidden PowerShell/WPF process that draws the animated popups (lib/popup-host.ps1).
class PopupHost {
  constructor(script) { this.script = script; this.child = null; this.lastError = null; this.onPresence = null; }
  ensure() {
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.child;
    const c = spawn('powershell.exe', ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', this.script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    // the host reports idle time + Windows' "busy" state (full-screen game / video / presentation) every 10 s
    let buf = '';
    c.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const p = line.match(/^presence (-?\d+) (\d+)/);
        if (p && this.onPresence) this.onPresence({ idleMs: Number(p[1]), qstate: Number(p[2]), at: Date.now() });
      }
    });
    c.stderr.on('data', (d) => {
      const msg = String(d).replace(/#< CLIXML|<Objs[\s\S]*?<\/Objs>/g, '').trim();
      if (msg) { this.lastError = msg.split('\n')[0].slice(0, 200); console.warn('[popup]', this.lastError); }
    });
    c.stdin.on('error', () => {});
    c.on('error', (e) => { this.lastError = e.message; if (this.child === c) this.child = null; });
    c.on('exit', () => { if (this.child === c) this.child = null; });
    this.child = c;
    return c;
  }
  show(payload) {
    try {
      this.ensure().stdin.write(`${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}\n`);
      return true;
    } catch (e) { this.lastError = e.message; return false; }
  }
  stop() { if (this.child) { try { this.child.stdin.end(); } catch { /* already gone */ } } }
}

function summarize(evs) {
  const c = {};
  for (const e of evs) c[e.kind] = (c[e.kind] || 0) + (ONE_EACH.has(e.kind) ? 1 : Math.max(1, Math.abs(e.delta || 1)));
  return Object.entries(c).map(([k, n]) => `${n.toLocaleString('en-US')} ${(WORD[k] || [k, k])[n > 1 ? 1 : 0]}`).join(' · ');
}

class DesktopNotifier {
  constructor({ dataDir, port, brand }) {
    this.brand = brand || 'LiveGlass';
    this.available = process.platform === 'win32';
    this.file = path.join(dataDir, 'settings.json');
    this.thumbDir = path.join(dataDir, 'thumbs');
    this.port = port;
    const d = (readJson(this.file) || {}).desktop || {};
    this.enabled = d.enabled !== false; // on by default
    this.kinds = { ...DEFAULT_KINDS, ...(d.kinds || {}) };
    this.style = d.style === 'windows' ? 'windows' : 'cinematic'; // animated custom popups by default
    this.sound = d.sound !== false;
    this.chime = this.available ? ensureChime(path.join(dataDir, 'chime.wav')) : null;
    this.popups = this.available ? new PopupHost(path.join(__dirname, 'popup-host.ps1')) : null;
    // quiet hours + game mode: popups are held, then shown as one summary
    this.quiet = { enabled: true, from: '00:30', to: '08:00', game: true, ...(d.quiet || {}) };
    this.recap = { enabled: true, time: '23:00', ...(d.recap || {}) };
    this.held = [];
    this.heldWhy = null;
    this.presence = null;
    if (this.popups) {
      this.popups.onPresence = (p) => { this.presence = p; };
      this.popups.ensure(); // start now so presence (idle / full-screen) is known before the first popup
    }
    this.releaseTimer = setInterval(() => this.releaseHeld(), 20000);
    if (this.releaseTimer.unref) this.releaseTimer.unref();
    this.known = new Set();
    this.primed = false;
    this.queue = [];
    this.timer = null;
    this.lastShown = 0;
    this.sent = 0;
    this.lastError = null;
    this.handle = null;
  }

  // A new data source starts: everything it already has counts as seen (no flood of old events).
  reset() {
    this.known.clear();
    this.primed = false;
    this.queue = [];
  }

  publicState() {
    const err = this.style === 'cinematic' && this.popups ? this.popups.lastError : this.lastError;
    const p = this.presence && Date.now() - this.presence.at < 60000 ? this.presence : null;
    return {
      available: this.available,
      enabled: this.enabled,
      style: this.style,
      sound: this.sound,
      kinds: { ...this.kinds },
      sent: this.sent,
      lastError: err,
      quiet: { ...this.quiet, now: this.quietReason(), held: this.held.length },
      recap: { ...this.recap },
      presence: p ? { game: [2, 3, 4, 7].includes(p.qstate), locked: p.qstate === 1, idleMin: Math.floor(p.idleMs / 60000) } : null,
    };
  }

  settingsSnapshot() { return { recap: { ...this.recap }, quiet: { ...this.quiet } }; }

  stop() { if (this.popups) this.popups.stop(); clearInterval(this.releaseTimer); }

  // 'game' while a full-screen app, game, video or presentation runs; 'night' inside quiet hours
  quietReason() {
    const p = this.presence;
    if (this.quiet.game && p && Date.now() - p.at < 60000 && [2, 3, 4, 7].includes(p.qstate)) return 'game';
    if (this.quiet.enabled && inWindow(this.quiet.from, this.quiet.to)) return 'night';
    return null;
  }

  locked() { const p = this.presence; return Boolean(p && Date.now() - p.at < 60000 && p.qstate === 1); }

  releaseHeld() {
    if (!this.held.length || this.quietReason() || this.locked()) return;
    const evs = this.held.splice(0);
    const why = this.heldWhy;
    this.heldWhy = null;
    const withThumb = evs.slice().reverse().find((e) => e.thumb);
    (withThumb ? this.thumb(withThumb) : Promise.resolve(null)).then((image) => {
      this.present({
        kind: 'summary',
        kicker: why === 'game' ? 'While you were playing' : why === 'night' ? 'While you were asleep' : 'While you were away',
        body: summarize(evs),
        image,
        strong: evs.some((e) => STRONG.has(e.kind) || e.strong),
        meta: `${this.handle ? `@${this.handle}` : 'Instagram'} · ${evs.length} updates held`,
      });
    });
  }

  update({ enabled, kinds, style, sound, quiet, recap } = {}) {
    if (typeof enabled === 'boolean') this.enabled = enabled;
    if (style === 'cinematic' || style === 'windows') this.style = style;
    if (typeof sound === 'boolean') this.sound = sound;
    if (quiet && typeof quiet === 'object') {
      if (typeof quiet.enabled === 'boolean') this.quiet.enabled = quiet.enabled;
      if (typeof quiet.game === 'boolean') this.quiet.game = quiet.game;
      if (HHMM.test(quiet.from || '')) this.quiet.from = quiet.from;
      if (HHMM.test(quiet.to || '')) this.quiet.to = quiet.to;
    }
    if (recap && typeof recap === 'object') {
      if (typeof recap.enabled === 'boolean') this.recap.enabled = recap.enabled;
      if (HHMM.test(recap.time || '')) this.recap.time = recap.time;
    }
    if (kinds && typeof kinds === 'object') {
      for (const k of Object.keys(DEFAULT_KINDS)) if (typeof kinds[k] === 'boolean') this.kinds[k] = kinds[k];
    }
    const all = readJson(this.file) || {};
    all.desktop = { enabled: this.enabled, style: this.style, sound: this.sound, kinds: this.kinds, quiet: this.quiet, recap: this.recap };
    const tmp = this.file + '.tmp';
    fs.writeFile(tmp, JSON.stringify(all, null, 2), (err) => { if (!err) fs.rename(tmp, this.file, () => {}); });
  }

  onState(state) {
    const list = state && Array.isArray(state.activity) ? state.activity : [];
    if (state && state.account && state.account.username) this.handle = state.account.username;
    const fresh = [];
    for (const e of list) {
      if (this.known.has(e.id)) continue;
      this.known.add(e.id);
      if (this.primed) fresh.push(e);
    }
    this.primed = true;
    if (this.known.size > 3000) this.known = new Set(list.map((e) => e.id));
    if (state && state.mode === 'demo') return;
    const want = fresh.filter((e) => this.kinds[e.kind]).reverse(); // oldest first
    if (!want.length) return;
    if (!this.available || !this.enabled) return;
    const why = this.quietReason();
    if (why || this.locked()) {
      // hold popups during a game / quiet hours / locked screen; released later as one summary
      this.held.push(...want);
      if (this.held.length > 300) this.held.splice(0, this.held.length - 300);
      this.heldWhy = why || 'away';
      return;
    }
    this.queue.push(...want);
    this.schedule();
  }

  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, Math.max(0, this.lastShown + MIN_GAP - Date.now()));
  }

  async flush() {
    const evs = this.queue.splice(0);
    if (!evs.length) return;
    this.lastShown = Date.now();
    const handle = this.handle ? `@${this.handle}` : 'Instagram';
    let kind;
    let kicker;
    let body;
    let withThumb;
    if (evs.length === 1) {
      kind = evs[0].kind;
      kicker = TITLE[kind] || 'Update';
      body = evs[0].text;
      withThumb = evs[0];
    } else {
      kind = 'summary';
      kicker = `${evs.length} new updates`;
      body = summarize(evs);
      withThumb = evs.slice().reverse().find((e) => e.thumb);
    }
    const image = withThumb ? await this.thumb(withThumb) : null;
    const strong = evs.some((e) => STRONG.has(e.kind) || e.strong);
    // clicking opens the right place: the recap, the post's deep-dive, or the dashboard
    const one = evs.length === 1 ? evs[0] : null;
    const hash = one && one.kind === 'recap' ? '#recap' : one && one.mediaId ? `#post=${one.mediaId}` : '';
    this.present({ kind, kicker, body, image, strong, meta: `${handle} · ${this.brand}`, hash });
    if (this.queue.length) this.schedule();
  }

  test() {
    this.present({ kind: 'like', kicker: 'Desktop alerts are on', body: 'Likes, comments, shares, saves, reposts, new followers and viral alerts will pop up here, even when the browser is closed.', meta: `${this.handle ? `@${this.handle}` : 'Instagram'} · ${this.brand}`, strong: true, image: null });
  }

  // Cinematic animated popup by default; standard Windows notification as the alternative / fallback.
  present({ kind, kicker, body, image, strong, meta, hash = '' }) {
    if (!this.available) return;
    if (this.style === 'cinematic' && this.popups) {
      const ok = this.popups.show({ kind, kicker, body, meta, image, strong: Boolean(strong), url: `http://localhost:${this.port}/${hash}`, sound: this.sound, chime: this.chime });
      if (ok) { this.sent++; return; }
    }
    this.show(`${kicker} · ${meta.split(' · ')[0]}`, body, image);
  }

  // Post thumbnails are cached locally because Windows toasts need a file path for images.
  async thumb(e) {
    try {
      if (!e.thumb || !e.mediaId) return null;
      const u = new URL(e.thumb, 'http://localhost').searchParams.get('u');
      const target = new URL(u);
      if (target.protocol !== 'https:' || !ALLOWED_IMG.some((r) => r.test(target.hostname))) return null;
      const file = path.join(this.thumbDir, `${String(e.mediaId).replace(/\D/g, '')}.jpg`);
      if (fs.existsSync(file)) return file;
      const r = await fetch(target, { signal: AbortSignal.timeout(8000) });
      if (!r.ok || !ALLOWED_IMG.some((re) => re.test(new URL(r.url).hostname))) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 3 * 1024 * 1024) return null;
      fs.mkdirSync(this.thumbDir, { recursive: true });
      fs.writeFileSync(file, buf);
      return file;
    } catch {
      return null;
    }
  }

  show(title, body, image) {
    if (!this.available) return;
    const img = image ? `<image placement="appLogoOverride" hint-crop="none" src="${xmlEsc(`file:///${image.replace(/\\/g, '/')}`)}"/>` : '';
    const audio = this.sound ? '<audio src="ms-winsoundevent:Notification.Default"/>' : '<audio silent="true"/>';
    const xml = `<toast activationType="protocol" launch="${xmlEsc(`http://localhost:${this.port}/`)}"><visual><binding template="ToastGeneric"><text>${xmlEsc(title)}</text><text>${xmlEsc(body)}</text>${img}<text placement="attribution">${xmlEsc(this.brand)}</text></binding></visual>${audio}</toast>`;
    const ps = [
      "$ProgressPreference = 'SilentlyContinue'", // otherwise PowerShell writes "#< CLIXML" progress records to stderr
      '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
      '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
      '$x = New-Object Windows.Data.Xml.Dom.XmlDocument',
      `$x.LoadXml('${xml.replace(/'/g, "''")}')`,
      '$t = [Windows.UI.Notifications.ToastNotification]::new($x)',
      `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${AUMID}').Show($t)`,
    ].join('\n');
    let err = '';
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', (e) => { this.lastError = e.message; });
      child.on('close', (code) => {
        const realError = /S="Error"|Exception|error/i.test(err.replace(/^#< CLIXML\s*/, ''));
        if (code === 0 && !realError) { this.sent++; this.lastError = null; return; }
        const msg = (err.match(/<S S="Error">([^<]+)/) || [])[1] || err.replace(/^#< CLIXML\s*/, '').trim().split('\n')[0] || `exit ${code}`;
        this.lastError = msg.replace(/_x000D__x000A_/g, ' ').slice(0, 200);
        console.warn('[desktop]', this.lastError);
      });
    } catch (e) {
      this.lastError = e.message;
    }
  }
}

module.exports = { DesktopNotifier };
