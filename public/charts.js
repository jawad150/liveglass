// Small SVG/HTML chart kit for the dashboard.
// Specs: 2px lines, bars <= 24px with 4px rounded data ends, hairline grid,
// 2px surface ring on dots, hover tooltips on every mark, text in ink colours (never series colours).

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const NF = new Intl.NumberFormat('en-US');
const CF = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
export const axisFmt = (n) => (Math.abs(n) < 10000 ? NF.format(n) : CF.format(n));

// ------------------------------------------------------------------ tooltip
let tipEl;
function tip() {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'viz-tip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  return tipEl;
}
export function showTip(html, x, y) {
  const t = tip();
  t.innerHTML = html;
  t.classList.add('on');
  const w = t.offsetWidth;
  const h = t.offsetHeight;
  let left = x + 16;
  let top = y - h - 14;
  if (left + w > innerWidth - 8) left = x - w - 16;
  if (left < 8) left = 8;
  if (top < 8) top = y + 18;
  t.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}
export function hideTip() { tip().classList.remove('on'); }

const tipRow = (color, name, value, extra = '') =>
  `<div class="tip-row"><span class="key" style="background:${color}"></span><span>${esc(name)}</span><b>${esc(value)}</b>${extra ? `<i>${esc(extra)}</i>` : ''}</div>`;

// ------------------------------------------------------------------ resize
const resizeFns = new WeakMap();
const ro = new ResizeObserver((entries) => {
  for (const en of entries) { const fn = resizeFns.get(en.target); if (fn) fn(); }
});
function bindResize(el, draw) {
  if (!resizeFns.has(el)) ro.observe(el);
  resizeFns.set(el, () => { if (el.clientWidth && el.clientWidth !== el._w) { el._sig = null; draw(el); } });
}

function niceTicks(max, count = 4) {
  if (!(max > 0)) return { max: 1, ticks: [0, 1] };
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  if (step < 1) step = 1;
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
  return { max: top, ticks };
}

function barPath(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  if (h <= 0) return '';
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// ------------------------------------------------------------------ line chart
export function lineChart(el, opts) {
  el._args = opts;
  bindResize(el, drawLine);
  if (el.dataset.view === 'table') return;
  drawLine(el);
}

function drawLine(el) {
  const { series, height = 240, fmt = axisFmt, xfmt = String, tipTitle = xfmt, label = 'Line chart' } = el._args;
  const W = el.clientWidth;
  if (W < 160) return; // not laid out yet; the resize observer draws it once it has room
  const sig = W + '|' + JSON.stringify(series.map((s) => s.values));
  if (sig === el._sig) return;
  el._sig = sig;
  el._w = W;
  const n = Math.max(0, ...series.map((s) => s.values.length));
  if (!n || !series.some((s) => s.values.some((p) => p.v != null))) {
    el.innerHTML = `<div class="empty">${esc(el._args.emptyText || 'No data yet')}</div>`;
    return;
  }

  const H = height;
  const m = { t: 14, r: 62, b: 28, l: 46 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const max = Math.max(0, ...series.flatMap((s) => s.values.map((p) => p.v ?? 0)));
  const { max: top, ticks } = niceTicks(max);
  const x = (i) => m.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v) => m.t + ih - (v / top) * ih;
  const area = el._args.area ?? series.length === 1;

  let svg = `<svg class="viz" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`;
  for (const t of ticks) {
    const yy = Math.round(y(t)) + 0.5;
    svg += `<line class="grid${t === 0 ? ' base' : ''}" x1="${m.l}" x2="${W - m.r + 8}" y1="${yy}" y2="${yy}"/>`;
    svg += `<text class="tick" x="${m.l - 10}" y="${yy}" text-anchor="end" dominant-baseline="middle">${esc(axisFmt(t))}</text>`;
  }
  const xs = series[0].values;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 74))));
  for (let i = 0; i < n; i += every) {
    svg += `<text class="tick" x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(xfmt(xs[i].t))}</text>`;
  }
  series.forEach((s) => {
    const segs = [];
    let cur = [];
    s.values.forEach((p, i) => {
      if (p.v == null) { if (cur.length) segs.push(cur); cur = []; }
      else cur.push([x(i), y(p.v)]);
    });
    if (cur.length) segs.push(cur);
    for (const seg of segs) {
      const d = seg.map(([a, b], k) => `${k ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('');
      if (area && seg.length > 1) {
        svg += `<path class="area" style="fill:${s.color}" d="${d}L${seg[seg.length - 1][0].toFixed(1)},${y(0)}L${seg[0][0].toFixed(1)},${y(0)}Z"/>`;
      }
      svg += `<path class="line" style="stroke:${s.color}" d="${d}"/>`;
    }
  });
  const ends = series
    .map((s) => { for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i].v != null) return { s, i, v: s.values[i].v }; return null; })
    .filter(Boolean);
  const collide = ends.some((a, i) => ends.some((b, j) => j > i && Math.abs(y(a.v) - y(b.v)) < 16));
  for (const e of ends) {
    svg += `<circle class="dot" cx="${x(e.i)}" cy="${y(e.v)}" r="4.5" style="fill:${e.s.color}"/>`;
    if (!collide) svg += `<text class="end-label" x="${x(e.i) + 10}" y="${y(e.v)}" dominant-baseline="middle">${esc(fmt(e.v))}</text>`;
  }
  svg += `<g class="hover" visibility="hidden"><line class="cross" y1="${m.t}" y2="${m.t + ih}"/>${series.map((s) => `<circle class="dot" r="5" style="fill:${s.color}"/>`).join('')}</g>`;
  svg += `<rect class="hit" x="${m.l - 10}" y="0" width="${iw + 20}" height="${H}" fill="transparent"/></svg>`;
  el.innerHTML = svg;

  const root = el.querySelector('svg');
  const hov = root.querySelector('.hover');
  const cross = hov.querySelector('.cross');
  const dots = hov.querySelectorAll('circle');
  const hit = root.querySelector('.hit');
  hit.addEventListener('pointermove', (ev) => {
    const r = root.getBoundingClientRect();
    const px = ev.clientX - r.left;
    const i = n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - m.l) / iw) * (n - 1))));
    const xx = x(i);
    cross.setAttribute('x1', xx);
    cross.setAttribute('x2', xx);
    let rows = '';
    series.forEach((s, si) => {
      const p = s.values[i];
      const d = dots[si];
      if (p && p.v != null) { d.setAttribute('cx', xx); d.setAttribute('cy', y(p.v)); d.style.display = ''; }
      else d.style.display = 'none';
      rows += tipRow(s.color, s.name, p && p.v != null ? fmt(p.v) : '—');
    });
    hov.setAttribute('visibility', 'visible');
    showTip(`<div class="tip-title">${esc(tipTitle(xs[i].t))}</div>${rows}`, ev.clientX, ev.clientY);
  });
  hit.addEventListener('pointerleave', () => { hov.setAttribute('visibility', 'hidden'); hideTip(); });
}

// ------------------------------------------------------------------ columns
export function columns(el, opts) {
  el._args = opts;
  bindResize(el, drawColumns);
  if (el.dataset.view === 'table') return;
  drawColumns(el);
}

function drawColumns(el) {
  const { items, height = 180, fmt = axisFmt, color = 'var(--s1)', label = 'Column chart', xfmt = (s) => s, tipTitle = xfmt, name = 'Value' } = el._args;
  const W = el.clientWidth;
  if (W < 120) return; // not laid out yet
  const sig = W + '|' + JSON.stringify(items);
  if (sig === el._sig) return;
  el._sig = sig;
  el._w = W;
  if (!items.length || !items.some((d) => d.value > 0)) {
    el.innerHTML = `<div class="empty">${esc(el._args.emptyText || 'No data yet')}</div>`;
    return;
  }

  const H = height;
  const m = { t: 22, r: 6, b: 26, l: 40 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const max = Math.max(0, ...items.map((d) => d.value || 0));
  const { max: top, ticks } = niceTicks(max, 3);
  const band = iw / items.length;
  const bw = Math.max(2, Math.min(24, band * 0.62));
  const maxI = items.reduce((bi, d, i, a) => ((d.value || 0) > (a[bi].value || 0) ? i : bi), 0);

  let svg = `<svg class="viz" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`;
  for (const t of ticks) {
    const yy = Math.round(m.t + ih - (t / top) * ih) + 0.5;
    svg += `<line class="grid${t === 0 ? ' base' : ''}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`;
    svg += `<text class="tick" x="${m.l - 8}" y="${yy}" text-anchor="end" dominant-baseline="middle">${esc(axisFmt(t))}</text>`;
  }
  const every = Math.max(1, Math.ceil(items.length / Math.max(1, Math.floor(iw / 46))));
  items.forEach((d, i) => {
    const cx = m.l + band * i + band / 2;
    const h = top ? ((d.value || 0) / top) * ih : 0;
    const yy = m.t + ih - h;
    if (h > 0) svg += `<path class="bar" data-i="${i}" style="fill:${color}" d="${barPath(cx - bw / 2, yy, bw, h, 4)}"/>`;
    if (i === maxI && d.value > 0) svg += `<text class="cap-label" x="${cx}" y="${yy - 7}" text-anchor="middle">${esc(fmt(d.value))}</text>`;
    if (i % every === 0) svg += `<text class="tick" x="${cx}" y="${H - 8}" text-anchor="middle">${esc(xfmt(d.label))}</text>`;
    svg += `<rect class="hit" data-i="${i}" x="${m.l + band * i}" y="0" width="${band}" height="${H}" fill="transparent"/>`;
  });
  svg += '</svg>';
  el.innerHTML = svg;

  const root = el.querySelector('svg');
  const bars = root.querySelectorAll('.bar');
  root.querySelectorAll('.hit').forEach((h) => {
    h.addEventListener('pointermove', (ev) => {
      const i = Number(h.dataset.i);
      bars.forEach((b) => b.classList.toggle('dim', Number(b.dataset.i) !== i));
      const d = items[i];
      showTip(`<div class="tip-title">${esc(tipTitle(d.label))}</div>${tipRow(color, name, fmt(d.value || 0))}`, ev.clientX, ev.clientY);
    });
    h.addEventListener('pointerleave', () => { bars.forEach((b) => b.classList.remove('dim')); hideTip(); });
  });
}

// ------------------------------------------------------------------ horizontal bars (HTML, animated)
export function hbars(el, { items, fmt = axisFmt, color = 'var(--s1)', total, emptyText = 'No data yet' }) {
  if (!items.length || !items.some((d) => d.value > 0)) {
    el.classList.remove('hbars');
    el.innerHTML = `<div class="empty">${esc(emptyText)}</div>`;
    el._rows = null;
    return;
  }
  const max = Math.max(1, ...items.map((d) => d.value || 0));
  const sum = total ?? items.reduce((a, d) => a + (d.value || 0), 0);
  if (!el._rows) { el.innerHTML = ''; el._rows = new Map(); el.classList.add('hbars'); }
  const keep = new Set();
  items.forEach((d, idx) => {
    keep.add(d.key);
    let row = el._rows.get(d.key);
    if (!row) {
      row = document.createElement('div');
      row.className = 'hbar';
      row.innerHTML = '<span class="hb-label"></span><span class="hb-track"><span class="hb-fill"></span></span><span class="hb-val"></span>';
      row.addEventListener('pointermove', (ev) => showTip(row._tip, ev.clientX, ev.clientY));
      row.addEventListener('pointerleave', hideTip);
      el._rows.set(d.key, row);
    }
    row.querySelector('.hb-label').textContent = d.label;
    const fill = row.querySelector('.hb-fill');
    fill.style.background = color;
    fill.style.width = `${d.value > 0 ? Math.max(1.5, (d.value / max) * 100) : 0}%`;
    const val = row.querySelector('.hb-val');
    const txt = fmt(d.value || 0);
    if (val.textContent !== txt) {
      if (val.textContent) { val.classList.remove('tick-up'); void val.offsetWidth; val.classList.add('tick-up'); }
      val.textContent = txt;
    }
    const share = sum ? `${((d.value / sum) * 100).toFixed(1)}%` : '';
    row._tip = `<div class="tip-title">${esc(d.label)}</div>${tipRow(color, d.label, txt, share)}`;
    if (el.children[idx] !== row) el.insertBefore(row, el.children[idx] || null);
  });
  for (const [k, row] of el._rows) if (!keep.has(k)) { row.remove(); el._rows.delete(k); }
}

// ------------------------------------------------------------------ segmented bar (tall, one whole split into parts)
export function segmented(el, { parts, fmt = axisFmt, label = 'Breakdown', emptyText = 'No data yet' }) {
  const total = parts.reduce((a, p) => a + (p.value || 0), 0);
  if (!total) { el.innerHTML = `<div class="empty slim">${esc(emptyText)}</div>`; el._built = null; return; }
  const key = parts.map((p) => p.key).join('|');
  if (el._built !== key) {
    el._built = key;
    el.innerHTML = `<div class="segbar" role="img"></div><div class="legend"></div>`;
    const bar = el.querySelector('.segbar');
    const legend = el.querySelector('.legend');
    for (const p of parts) {
      const b = document.createElement('div');
      b.className = 'seg';
      b.dataset.key = p.key;
      b.style.background = p.color;
      b.innerHTML = '<span class="seg-lbl"></span>';
      b.addEventListener('pointermove', (ev) => showTip(b._tip, ev.clientX, ev.clientY));
      b.addEventListener('pointerleave', hideTip);
      bar.appendChild(b);
      const li = document.createElement('div');
      li.className = 'legend-item';
      li.dataset.key = p.key;
      li.innerHTML = `<span class="key" style="background:${p.color}"></span><span class="lg-name">${esc(p.label)}</span><span class="lg-val"></span>`;
      legend.appendChild(li);
    }
  }
  const bar = el.querySelector('.segbar');
  const aria = [];
  for (const p of parts) {
    const b = bar.querySelector(`.seg[data-key="${CSS.escape(p.key)}"]`);
    const li = el.querySelector(`.legend-item[data-key="${CSS.escape(p.key)}"]`);
    const v = p.value || 0;
    const share = (v / total) * 100;
    b.style.flexGrow = String(v);
    b.style.display = v > 0 ? '' : 'none';
    b.querySelector('.seg-lbl').textContent = `${share >= 10 ? Math.round(share) : share.toFixed(1)}%`;
    b._tip = `<div class="tip-title">${esc(label)}</div>${tipRow(p.color, p.label, fmt(v), `${share.toFixed(1)}%`)}`;
    li.querySelector('.lg-val').textContent = fmt(v);
    aria.push(`${p.label} ${fmt(v)} (${share.toFixed(1)}%)`);
  }
  bar.setAttribute('aria-label', `${label}: ${aria.join(', ')}`);
  requestAnimationFrame(() => {
    setTimeout(() => {
      bar.querySelectorAll('.seg').forEach((b) => {
        const l = b.querySelector('.seg-lbl');
        l.style.visibility = b.clientWidth >= l.scrollWidth + 16 ? 'visible' : 'hidden';
      });
    }, 650);
  });
}

// ------------------------------------------------------------------ sparkline (time-based)
export function sparkline(el, opts) {
  el._args = opts;
  bindResize(el, drawSpark);
  drawSpark(el);
}

function drawSpark(el) {
  const { values, color = 'var(--s1)', height = 84, fmt = axisFmt, tfmt = String, name = 'Value' } = el._args;
  const W = el.clientWidth;
  if (!W) return;
  const sig = W + '|' + JSON.stringify(values);
  if (sig === el._sig) return;
  el._sig = sig;
  el._w = W;
  if (values.length < 2) { el.innerHTML = '<div class="empty slim">Collecting live data…</div>'; return; }
  const H = height;
  const pad = { t: 10, b: 8, l: 2, r: 10 };
  const t0 = values[0].t;
  const t1 = values[values.length - 1].t;
  let lo = Math.min(...values.map((p) => p.v));
  let hi = Math.max(...values.map((p) => p.v));
  if (hi === lo) { hi += 1; lo -= 1; }
  const x = (t) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const d = values.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const lastP = values[values.length - 1];
  el.innerHTML = `<svg class="viz spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name)} trend">
    <path class="area" style="fill:${color}" d="${d}L${x(t1).toFixed(1)},${H}L${x(t0).toFixed(1)},${H}Z"/>
    <path class="line" style="stroke:${color}" d="${d}"/>
    <circle class="dot pulse-dot" cx="${x(lastP.t)}" cy="${y(lastP.v)}" r="4.5" style="fill:${color}"/>
    <g class="hover" visibility="hidden"><line class="cross" y1="0" y2="${H}"/><circle class="dot" r="5" style="fill:${color}"/></g>
    <rect class="hit" x="0" y="0" width="${W}" height="${H}" fill="transparent"/></svg>`;
  const root = el.querySelector('svg');
  const hov = root.querySelector('.hover');
  const cross = hov.querySelector('.cross');
  const dot = hov.querySelector('circle');
  root.querySelector('.hit').addEventListener('pointermove', (ev) => {
    const r = root.getBoundingClientRect();
    const tt = t0 + ((ev.clientX - r.left - pad.l) / (W - pad.l - pad.r)) * (t1 - t0);
    let best = values[0];
    for (const p of values) if (Math.abs(p.t - tt) < Math.abs(best.t - tt)) best = p;
    const xx = x(best.t);
    cross.setAttribute('x1', xx);
    cross.setAttribute('x2', xx);
    dot.setAttribute('cx', xx);
    dot.setAttribute('cy', y(best.v));
    hov.setAttribute('visibility', 'visible');
    showTip(`<div class="tip-title">${esc(tfmt(best.t))}</div>${tipRow(color, name, fmt(best.v))}`, ev.clientX, ev.clientY);
  });
  root.querySelector('.hit').addEventListener('pointerleave', () => { hov.setAttribute('visibility', 'hidden'); hideTip(); });
}

// ------------------------------------------------------------------ table view (accessible alternative to a chart)
export function renderTable(el, headers, rows) {
  el._sig = null;
  el.innerHTML = `<div class="table-wrap"><table class="viz-table"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ''}>${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}
