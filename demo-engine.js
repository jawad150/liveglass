/* LiveGlass demo engine — simulated data in exactly the same shape as the live Instagram source.
   Runs in Node (server demo mode) and in the browser (the static live demo on GitHub Pages).
   Everything here is fake and always flagged as demo in the UI. */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const daysAgo = (n) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime(); };
  const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const short = (s) => `“${s.length > 34 ? `${s.slice(0, 33)}…` : s}”`;
  const LAUNCH_MS = [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];

  // A fictional filmmaker / editor account
  const POSTS = [
    ['REELS', 'VIDEO', 'Golden hour in Lisbon, shot on a phone', ['#ffb36b', '#2a1530']],
    ['REELS', 'VIDEO', '3 colour-grading tricks nobody tells you', ['#7cc6ff', '#141a33']],
    ['REELS', 'VIDEO', 'How I shot this in one take', ['#ff7a8a', '#1c1022']],
    ['FEED', 'CAROUSEL_ALBUM', 'My 2026 editing setup, every piece', ['#d9c39a', '#16130f']],
    ['REELS', 'VIDEO', 'Tokyo after midnight', ['#b48cff', '#120d24']],
    ['REELS', 'VIDEO', 'Speed ramps in 30 seconds', ['#5fe0c0', '#0d1f1d']],
    ['FEED', 'IMAGE', 'Behind the edit: colour breakdown', ['#ffc861', '#1f1608']],
    ['REELS', 'VIDEO', 'Phone vs cinema camera, blind test', ['#9fb8ff', '#10131f']],
    ['REELS', 'VIDEO', 'Drone fails that almost ended me', ['#ff9d5c', '#22120a']],
    ['FEED', 'CAROUSEL_ALBUM', 'Free LUT pack for night shots', ['#8fd18f', '#0f1a10']],
    ['REELS', 'VIDEO', 'The transition everyone asks about', ['#ff6fb5', '#1f0b18']],
    ['REELS', 'VIDEO', 'Making rain look cinematic', ['#7fa7c9', '#0b121a']],
  ];

  // cinematic poster thumbnails (inline SVG, no image files needed)
  // 9:16 Reel cover, text kept in the centre so every crop (grid, deep dive, toast) still reads
  function poster(title, [hi, lo], i) {
    const words = title.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > 13) { lines.push(cur.trim()); cur = w; } else cur = cur + ' ' + w; }
    if (cur.trim()) lines.push(cur.trim());
    const shown = lines.slice(0, 4);
    const top = 470 - (shown.length - 1) * 23;
    const text = shown.map((l, k) => '<text x="240" y="' + (top + k * 46) + '" text-anchor="middle" font-family="Georgia, serif" font-size="38" fill="#f4ecdc">' + l.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</text>').join('');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="854" viewBox="0 0 480 854">' +
      '<defs><radialGradient id="g" cx="' + (30 + (i * 17) % 50) + '%" cy="28%" r="80%"><stop offset="0" stop-color="' + hi + '" stop-opacity=".95"/><stop offset=".45" stop-color="' + hi + '" stop-opacity=".25"/><stop offset="1" stop-color="' + lo + '"/></radialGradient>' +
      '<linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset=".35" stop-color="#000" stop-opacity="0"/><stop offset=".8" stop-color="#000" stop-opacity=".7"/></linearGradient></defs>' +
      '<rect width="480" height="854" fill="' + lo + '"/><rect width="480" height="854" fill="url(#g)"/>' +
      '<circle cx="' + (140 + (i * 53) % 200) + '" cy="' + (220 + (i * 37) % 120) + '" r="' + (60 + (i * 11) % 50) + '" fill="#fff" opacity=".08"/>' +
      '<rect width="480" height="854" fill="url(#v)"/>' +
      '<rect x="200" y="' + (top - 62) + '" width="80" height="1.5" fill="#cdb48a" opacity=".8"/>' + text +
      '<text x="240" y="' + (top + shown.length * 46 + 22) + '" text-anchor="middle" font-family="Georgia, serif" font-style="italic" font-size="18" fill="#cdb48a">Nova Studio · Ep. ' + (40 + i) + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  class DemoSource {
    constructor({ pollMs = 5000, username, reason, onUpdate } = {}) {
      this.pollMs = pollMs;
      this.username = username || 'nova.studio';
      this.reason = reason || 'No access token yet.';
      this.onUpdate = onUpdate;
      this.eventId = 0;
    }

    start() { this.seed(); this.tick(true); }
    stop() { clearTimeout(this.timer); }

    seed() {
      const now = Date.now();
      this.followers = 48210;
      this.media = POSTS.map(([productType, type, caption, pal], i) => {
        const ageDays = i === 0 ? 82 / 1440 : i * 2.1 + rand(0.2, 1.1);
        const isReel = productType === 'REELS';
        const views = i === 0 ? 3480 : Math.round((isReel ? rand(18000, 120000) : rand(6000, 22000)) / (1 + i * 0.07));
        const reach = Math.round(views * rand(0.62, 0.8));
        const likes = Math.round(views * rand(0.045, 0.085));
        const comments = Math.round(likes * rand(0.04, 0.1));
        const shares = Math.round(likes * rand(0.08, 0.25));
        const saved = Math.round(likes * rand(0.1, 0.3));
        return {
          id: `demo_${i}`,
          caption,
          type,
          productType,
          thumb: poster(caption, pal, i),
          permalink: null,
          timestamp: now - ageDays * DAY,
          likes,
          comments,
          insights: {
            views, reach, likes, comments, shares, saved, reposts: Math.round(shares * rand(0.1, 0.3)),
            total_interactions: likes + comments + shares + saved,
            ...(isReel ? { ig_reels_avg_watch_time: Math.round(rand(9000, 21000)) } : {}),
          },
        };
      });
      // per-post view samples (viral radar + launch curve)
      this.samples = new Map();
      for (const m of this.media.slice(0, 5)) {
        const pts = [];
        const start = Math.max(m.timestamp + 6 * 60000, now - 6 * 3600000);
        const step = 60000;
        const total = m.insights.views;
        for (let t = start; t <= now; t += step) {
          const age = (t - m.timestamp) / 3600000;
          const frac = m.id === 'demo_0' ? Math.pow(Math.min(1, age / ((now - m.timestamp) / 3600000)), 0.82) : 1 - Math.min(0.08, (now - t) / (6 * 3600000) * 0.08);
          pts.push([t, Math.round(total * frac)]);
        }
        this.samples.set(m.id, pts);
      }

      this.daily = [];
      for (let i = 29; i >= 1; i--) {
        const t = daysAgo(i);
        const dow = new Date(t).getDay();
        const wave = 1 + 0.32 * Math.sin((30 - i) / 3.6) + (dow === 5 || dow === 6 ? 0.2 : 0) + (i < 6 ? 0.35 : 0);
        const views = Math.round(rand(26000, 34000) * wave);
        this.daily.push({ t, views, reach: Math.round(views * rand(0.55, 0.65)), engaged: Math.round(views * rand(0.03, 0.05)), interactions: Math.round(views * rand(0.06, 0.09)) });
      }
      this.followerDaily = this.daily.map((d) => ({ t: d.t, v: Math.max(0, Math.round(d.views / 260 + rand(-8, 14))) }));

      const sinceMidnight = Math.max(0.2, (now - startOfDay(now)) / DAY);
      const todayViews = Math.round(36000 * sinceMidnight);
      this.today = {
        views: todayViews,
        reach: Math.round(todayViews * 0.6),
        accounts_engaged: Math.round(todayViews * 0.04),
        likes: Math.round(todayViews * 0.055),
        comments: Math.round(todayViews * 0.005),
        shares: Math.round(todayViews * 0.009),
        saves: Math.round(todayViews * 0.011),
        replies: Math.round(todayViews * 0.001),
        profile_links_taps: Math.round(todayViews * 0.002),
        reposts: Math.round(todayViews * 0.0015),
        follows: Math.round(todayViews / 240),
        unfollows: Math.round(todayViews / 1900),
      };
      this.todayStartFollowers = this.followers - (this.today.follows - this.today.unfollows);

      this.history = [];
      let f = this.followers - 160;
      for (let t = now - DAY; t < now; t += 300000) {
        f += Math.random() < 0.7 ? randInt(0, 2) : 0;
        this.history.push({ t, v: Math.min(f, this.followers) });
      }
      this.live = [];
      this.activity = [];
      const eventTexts = [
        ['viral', `${short(POSTS[1][2])} is taking off: 2,940 views/hour · 3.1× your usual pace`, 'demo_1'],
        ['record', 'New record: today is your best day ever for views', null],
        ['launch', `${short(POSTS[0][2])} passed 2,500 views in 58 min · your fastest launch yet`, 'demo_0'],
        ['share', `+4 shares on ${short(POSTS[2][2])}`, 'demo_2'],
        ['save', `+6 saves on ${short(POSTS[1][2])}`, 'demo_1'],
        ['follow', '+3 new followers', null],
      ];
      eventTexts.forEach(([kind, text, mid], k) => this.event(kind, 1, text, mid, now - (k + 1) * 140000));
      const city = (o) => o;
      this.audience = {
        followers: {
          age: { '13-17': 1210, '18-24': 15400, '25-34': 18900, '35-44': 8200, '45-54': 2900, '55-64': 1100, '65+': 400 },
          gender: { M: 26800, F: 19400, U: 2000 },
          city: city({ 'Los Angeles, California': 3820, 'London, England': 3110, 'New York, New York': 2950, 'São Paulo, São Paulo': 2240, 'Mumbai, Maharashtra': 1980, 'Toronto, Ontario': 1460, 'Berlin, Berlin': 1210, 'Sydney, New South Wales': 980 }),
          country: { US: 14800, GB: 6200, IN: 5400, BR: 4300, CA: 3100, DE: 2600, AU: 2100 },
        },
        engaged: {
          age: { '13-17': 300, '18-24': 4300, '25-34': 4800, '35-44': 1900, '45-54': 600, '55-64': 200, '65+': 60 },
          gender: { M: 6900, F: 4800, U: 460 },
          city: city({ 'Los Angeles, California': 1020, 'London, England': 880, 'New York, New York': 760, 'São Paulo, São Paulo': 610, 'Mumbai, Maharashtra': 540, 'Toronto, Ontario': 390 }),
          country: { US: 3900, GB: 1700, IN: 1500, BR: 1200, CA: 820, DE: 640 },
        },
        reached: {
          age: { '13-17': 8100, '18-24': 98000, '25-34': 104000, '35-44': 41000, '45-54': 14000, '55-64': 5200, '65+': 1800 },
          gender: { M: 152000, F: 108000, U: 12000 },
          city: city({ 'Los Angeles, California': 21000, 'London, England': 18400, 'New York, New York': 17100, 'São Paulo, São Paulo': 15200, 'Mumbai, Maharashtra': 14900, 'Toronto, Ontario': 8800 }),
          country: { US: 82000, IN: 41000, GB: 33000, BR: 29000, CA: 17000, DE: 14000 },
        },
      };
      this.desktop = {
        available: true, enabled: true, style: 'cinematic', sound: true, sent: 128, lastError: null,
        kinds: { follow: true, milestone: true, like: true, comment: true, share: true, save: true, repost: true, viral: true, post: true, launch: true, record: true, recap: true, unfollow: false, views: false },
        quiet: { enabled: true, from: '00:30', to: '08:00', game: true, now: null, held: 0 },
        recap: { enabled: true, time: '23:00' },
        presence: { game: false, locked: false, idleMin: 0 },
      };
    }

    tick(first = false) {
      if (!first) this.step();
      this.emit();
      this.timer = setTimeout(() => this.tick(false), this.pollMs);
    }

    step() {
      const now = Date.now();
      const r = Math.random();
      const d = r < 0.35 ? 0 : r < 0.75 ? 1 : r < 0.9 ? 2 : r < 0.96 ? 3 : -1;
      if (d !== 0) {
        this.followers += d;
        if (d > 0) this.today.follows += d; else this.today.unfollows -= d;
        this.event(d > 0 ? 'follow' : 'unfollow', d, d > 0 ? `+${d} new follower${d > 1 ? 's' : ''}` : `${d} follower`);
      }
      const views = randInt(120, 520);
      const t = this.today;
      t.views += views;
      t.reach += Math.round(views * rand(0.4, 0.6));
      t.accounts_engaged += randInt(1, 8);
      t.likes += randInt(2, 14);
      if (Math.random() < 0.4) t.comments += 1;
      if (Math.random() < 0.45) t.shares += randInt(1, 2);
      if (Math.random() < 0.45) t.saves += randInt(1, 2);
      if (Math.random() < 0.1) t.reposts += 1;
      if (Math.random() < 0.1) t.profile_links_taps += 1;

      const recent = [...this.media].sort((a, b) => b.timestamp - a.timestamp);
      for (let i = 0; i < 3; i++) {
        const m = i === 0 ? recent[0] : Math.random() < 0.6 ? pick(recent.slice(0, 4)) : pick(recent);
        const v = m.id === 'demo_0' ? randInt(40, 120) : randInt(10, 110);
        m.insights.views += v;
        m.insights.reach += Math.round(v * rand(0.5, 0.75));
        const l = Math.random() < 0.6 ? randInt(1, 6) : 0;
        if (l) { m.likes += l; m.insights.likes = m.likes; this.event('like', l, `+${l} like${l > 1 ? 's' : ''} on ${short(m.caption)}`, m.id); }
        if (Math.random() < 0.15) { m.comments += 1; m.insights.comments = m.comments; this.event('comment', 1, `+1 comment on ${short(m.caption)}`, m.id); }
        if (Math.random() < 0.18) { m.insights.shares += 1; this.event('share', 1, `+1 share on ${short(m.caption)}`, m.id); }
        if (Math.random() < 0.18) { m.insights.saved += 1; this.event('save', 1, `+1 save on ${short(m.caption)}`, m.id); }
        if (Math.random() < 0.04) { m.insights.reposts = (m.insights.reposts || 0) + 1; this.event('repost', 1, `+1 repost on ${short(m.caption)}`, m.id); }
        m.insights.total_interactions = m.likes + m.comments + m.insights.shares + m.insights.saved;
        const s = this.samples.get(m.id);
        if (s) { s.push([now, m.insights.views]); while (s.length && s[0][0] < now - 6 * 3600000) s.shift(); }
      }
      const launch = this.media[0];
      const prevMs = [...LAUNCH_MS].reverse().find((M) => M <= launch.insights.views - 120) || 0;
      const nowMs = [...LAUNCH_MS].reverse().find((M) => M <= launch.insights.views) || 0;
      if (nowMs > prevMs && nowMs > 2500) this.event('launch', nowMs, `${short(launch.caption)} passed ${nowMs.toLocaleString('en-US')} views in ${Math.round((now - launch.timestamp) / 60000)} min`, launch.id);

      this.live.push({ t: now, v: this.followers });
      if (this.live.length > 240) this.live.shift();
      const last = this.history[this.history.length - 1];
      if (!last || now - last.t >= 300000) this.history.push({ t: now, v: this.followers });
      else last.v = this.followers;
      while (this.history.length && this.history[0].t < now - DAY) this.history.shift();
    }

    event(kind, delta, text, mediaId, t = Date.now()) {
      const m = mediaId ? this.media.find((x) => x.id === mediaId) : null;
      this.activity.unshift({ id: `d${++this.eventId}`, t, kind, delta, text, mediaId: mediaId || undefined, thumb: m ? m.thumb : undefined, strong: kind === 'viral' || kind === 'record' });
      if (this.activity.length > 120) this.activity.length = 120;
    }

    getCurve(id) {
      const m = this.media.find((x) => x.id === id);
      const s = this.samples.get(id) || [];
      return { id, postedAt: m ? m.timestamp : null, points: s.map(([t, v]) => ({ t, v })) };
    }

    sumDays(n, offset = 0) {
      const days = this.daily.slice(Math.max(0, this.daily.length - n - offset), this.daily.length - offset);
      return days.reduce((a, d) => ({ views: a.views + d.views, reach: a.reach + d.reach, engaged: a.engaged + d.engaged, interactions: a.interactions + d.interactions }), { views: 0, reach: 0, engaged: 0, interactions: 0 });
    }

    rangeFor(key) {
      const t = this.today;
      const interactions = t.likes + t.comments + t.shares + t.saves + t.replies;
      if (key === 'today') {
        const metrics = { ...t, total_interactions: interactions };
        const prev = { views: Math.round(t.views * 0.86), reach: Math.round(t.reach * 0.9), accounts_engaged: Math.round(t.accounts_engaged * 0.95), total_interactions: Math.round(interactions * 0.84), profile_links_taps: Math.round(t.profile_links_taps * 0.8) };
        return this.withBreakdowns(metrics, prev, t.follows, t.unfollows);
      }
      const n = key === 'd7' ? 6 : 29;
      const past = this.sumDays(n);
      const scale = n / 6;
      const views = past.views + t.views;
      const metrics = {
        views,
        reach: Math.round((past.reach + t.reach) * 0.62),
        accounts_engaged: Math.round(past.engaged * 0.7 + t.accounts_engaged),
        total_interactions: past.interactions + interactions,
        likes: Math.round(past.interactions * 0.74) + t.likes,
        comments: Math.round(past.interactions * 0.06) + t.comments,
        shares: Math.round(past.interactions * 0.09) + t.shares,
        saves: Math.round(past.interactions * 0.1) + t.saves,
        replies: Math.round(past.interactions * 0.01) + t.replies,
        reposts: Math.round(past.interactions * 0.012) + t.reposts,
        profile_links_taps: Math.round(120 * scale) + t.profile_links_taps,
      };
      const prevFactor = key === 'd7' ? 0.81 : 0.88;
      const prev = Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, Math.round(v * prevFactor * rand(0.97, 1.03))]));
      const follows = Math.round(this.followerDaily.slice(-n).reduce((a, x) => a + x.v, 0)) + t.follows;
      return this.withBreakdowns(metrics, prev, follows, Math.round(follows * 0.1) + t.unfollows);
    }

    withBreakdowns(metrics, prev, follows, unfollows) {
      const v = metrics.views;
      const ti = metrics.total_interactions;
      return {
        metrics,
        prev,
        updatedAt: Date.now(),
        breakdowns: {
          follows: { FOLLOWER: follows, NON_FOLLOWER: unfollows },
          viewsByFollow: { FOLLOWER: Math.round(v * 0.24), NON_FOLLOWER: Math.round(v * 0.76) },
          viewsByType: { REEL: Math.round(v * 0.83), POST: Math.round(v * 0.11), STORY: Math.round(v * 0.06) },
          reachByFollow: { FOLLOWER: Math.round(metrics.reach * 0.2), NON_FOLLOWER: Math.round(metrics.reach * 0.8) },
          interactionsByType: { REEL: Math.round(ti * 0.8), POST: Math.round(ti * 0.15), STORY: Math.round(ti * 0.05) },
          linkTaps: { BIO_LINK_CLICKED: Math.round(metrics.profile_links_taps * 0.9), DIRECTION: Math.round(metrics.profile_links_taps * 0.1) },
        },
      };
    }

    radar(now) {
      const base = Math.round(this.daily.slice(-7).reduce((a, d) => a + d.views, 0) / 7 / 24);
      const items = [];
      for (const [id, s] of this.samples) {
        if (s.length < 2) continue;
        const last = s[s.length - 1];
        const first = s.find((p) => p[0] >= now - 3600000) || s[0];
        const span = Math.max(60000, last[0] - first[0]);
        const perHour = Math.round(((last[1] - first[1]) / span) * 3600000);
        const ratio = Math.round((perHour / base) * 100) / 100;
        items.push({ id, perHour, gained: last[1] - first[1], spanMin: Math.round(span / 60000), ratio, tier: ratio >= 1 ? 'viral' : ratio >= 0.35 ? 'rising' : 'calm', views: last[1], trackedSince: s[0][0], spark: s.filter((_, k) => k % Math.max(1, Math.floor(s.length / 32)) === 0).map(([t, v]) => ({ t, v })) });
      }
      items.sort((a, b) => b.perHour - a.perHour);
      return { baselinePerHour: base, items: items.slice(0, 5), tracking: this.media.length, updatedAt: now };
    }

    launchState(now) {
      const m = this.media[0];
      const s = this.samples.get(m.id) || [];
      const age = now - m.timestamp;
      const views = m.insights.views;
      const win = s.filter((p) => p[0] >= now - 10 * 60000);
      const gained10 = win.length ? views - win[0][1] : null;
      const perMin = win.length > 1 ? Math.round((gained10 / ((now - win[0][0]) / 60000)) * 10) / 10 : null;
      const milestones = LAUNCH_MS.filter((M) => M <= views).map((M) => {
        const hit = s.find((p) => p[1] >= M);
        return { v: M, at: hit ? hit[0] - m.timestamp : Math.round(age * (M / views)), live: true };
      });
      const next = LAUNCH_MS.find((M) => M > views) || null;
      const prev = [...LAUNCH_MS].reverse().find((M) => M <= views) || 0;
      const typical = [5, 10, 15, 30, 45, 60, 90, 120].map((min) => ({ t: min * 60000, v: Math.round(1900 * Math.pow(min / 60, 0.78)) }));
      const typAt = 1900 * Math.pow(age / 3600000, 0.78);
      return {
        active: [{
          id: m.id, postedAt: m.timestamp, age, views, perMin, gained10,
          likes: m.likes, comments: m.comments, shares: m.insights.shares, saved: m.insights.saved, reposts: m.insights.reposts, reach: m.insights.reach,
          trackedFrom: s.length ? s[0][0] - m.timestamp : 0,
          curve: s.map(([t, v]) => ({ t: t - m.timestamp, v })),
          milestones,
          next: next ? { v: next, prev, eta: perMin > 0 ? Math.round(((next - views) / perMin) * 60000) : null } : null,
          projection: { v24: Math.round(views * Math.pow(DAY / age, 0.55)), method: 'history', n: 6 },
          typical,
          vsTypical: Math.round((views / typAt) * 100) / 100,
          history: 6,
        }],
        tracked: 18,
        updatedAt: now,
      };
    }

    emit() {
      const now = Date.now();
      const todayPoint = {
        t: startOfDay(now),
        views: this.today.views,
        reach: this.today.reach,
        engaged: this.today.accounts_engaged,
        interactions: this.today.likes + this.today.comments + this.today.shares + this.today.saves + this.today.replies,
      };
      const top = this.media.slice(0, 5).map((m) => {
        const s = this.samples.get(m.id) || [];
        return { id: m.id, gained: s.length ? s[s.length - 1][1] - s[0][1] : 0 };
      }).sort((a, b) => b.gained - a.gained)[0];
      this.onUpdate({
        mode: 'demo',
        source: 'Demo data',
        message: this.reason,
        account: {
          id: 'demo',
          username: this.username,
          name: 'Nova Studio · Filmmaker',
          accountType: 'MEDIA_CREATOR',
          picture: null,
          bio: 'Cinematic edits & behind the scenes',
          website: null,
          followers: this.followers,
          following: 312,
          posts: 486,
          todayStart: { v: this.todayStartFollowers, t: startOfDay(now) },
        },
        ranges: { today: this.rangeFor('today'), d7: this.rangeFor('d7'), d30: this.rangeFor('d30') },
        series: { daily: [...this.daily, todayPoint], followerDaily: this.followerDaily, live: this.live, history: this.history },
        media: this.media.map((m) => ({ ...m, insights: { ...m.insights } })),
        stories: [],
        audience: this.audience,
        activity: this.activity,
        radar: this.radar(now),
        launch: this.launchState(now),
        todayTop: top,
        recap: null,
        desktop: this.desktop,
        health: { pollMs: this.pollMs, basePollMs: this.pollMs, callsPerMin: 0, usagePct: null, nextTickAt: now + this.pollMs, host: 'demo', version: '-' },
        updatedAt: now,
      });
    }
  }

  const api = { DemoSource };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LiveGlassDemo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
