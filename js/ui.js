// Small helpers for building the screens.
import { fmt } from './budget.js';

export const $ = (sel, root = document) => root.querySelector(sel);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

let onDismiss = null;
export function openModal(html, dismiss = null) {
  const m = $('#modal');
  const sheet = m.querySelector('.sheet');
  sheet.innerHTML = html;
  m.hidden = false;
  onDismiss = dismiss;
  return sheet;
}
export function closeModal() {
  const m = $('#modal');
  m.hidden = true;
  m.querySelector('.sheet').innerHTML = '';
  onDismiss = null;
}
export function dismissModal() {
  const cb = onDismiss;
  closeModal();
  cb?.();
}

// Shows a choice sheet; resolves with the chosen option's value, or null if dismissed.
export function choose(title, bodyHtml, options) {
  return new Promise((resolve) => {
    const sheet = openModal(`
      <h2>${esc(title)}</h2>
      ${bodyHtml}
      <div class="actions" style="flex-direction:column">
        ${options.map((o, i) => `<button type="button" data-i="${i}" class="${o.kind || ''}">${esc(o.label)}</button>`).join('')}
      </div>`, () => resolve(null));
    sheet.querySelectorAll('button[data-i]').forEach((b) => {
      b.onclick = () => { closeModal(); resolve(options[Number(b.dataset.i)].value); };
    });
  });
}

export function ring(eaten, target, st) {
  const r = 54;
  const c = 2 * Math.PI * r;
  const pct = target ? Math.min(eaten / target, 1) : 0;
  const left = target - eaten;
  return `
  <svg class="ring st-${st}" viewBox="0 0 132 132" role="img" aria-label="${fmt(eaten)} of ${fmt(target)} kcal eaten">
    <circle class="track" cx="66" cy="66" r="${r}" fill="none" stroke-width="12"/>
    <circle class="fill" cx="66" cy="66" r="${r}" fill="none" stroke="currentColor" stroke-width="12"
      stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - pct)).toFixed(1)}"
      transform="rotate(-90 66 66)"/>
    <text x="66" y="66" text-anchor="middle" font-size="24" font-weight="700">${fmt(Math.abs(left))}</text>
    <text x="66" y="86" text-anchor="middle" font-size="11" style="fill:var(--muted)">${left >= 0 ? 'kcal left' : 'kcal over'}</text>
  </svg>`;
}

export function macroBar(label, value, target, color) {
  const pct = target ? Math.min(100, (value / target) * 100) : 0;
  return `
    <div class="macro-label"><span>${label}</span><span><b>${fmt(value)}</b> / ${fmt(target)} g</span></div>
    <div class="bar"><span style="width:${pct.toFixed(1)}%;background:${color}"></span></div>`;
}

// Daily calorie bars with a dashed target line. days: [{ label, value }]
export function barChart(days, target) {
  const W = 340; const H = 170; const pad = { l: 34, r: 8, t: 10, b: 24 };
  const max = Math.max(target * 1.2, ...days.map((d) => d.value), 1);
  const iw = W - pad.l - pad.r; const ih = H - pad.t - pad.b;
  const bw = (iw / days.length) * 0.62;
  const y = (v) => pad.t + ih - (v / max) * ih;
  const bars = days.map((d, i) => {
    const x = pad.l + (iw / days.length) * (i + 0.19);
    const color = d.value > target ? 'var(--red)' : d.value >= target * 0.9 ? 'var(--amber)' : 'var(--green)';
    const h = Math.max(0, pad.t + ih - y(d.value));
    return `<rect x="${x.toFixed(1)}" y="${y(d.value).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${d.value ? color : 'none'}"/>
      <text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(d.label)}</text>`;
  }).join('');
  const ty = y(target).toFixed(1);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Calories for the last ${days.length} days">
    <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ih}" y2="${pad.t + ih}"/>
    ${bars}
    <line x1="${pad.l}" x2="${W - pad.r}" y1="${ty}" y2="${ty}" stroke="var(--text)" stroke-dasharray="4 4" opacity=".6"/>
    <text x="${pad.l - 4}" y="${Number(ty) + 4}" text-anchor="end">${fmt(target)}</text>
  </svg>`;
}

// Weight over time with a dashed goal line. points: [{ date, lb }]
export function lineChart(points, goal) {
  const W = 340; const H = 170; const pad = { l: 34, r: 10, t: 12, b: 24 };
  if (points.length < 2) return '<p class="muted small">Log your weight on two or more days to see a chart.</p>';
  const vals = points.map((p) => p.lb).concat(goal ? [goal] : []);
  const min = Math.floor(Math.min(...vals) - 1); const max = Math.ceil(Math.max(...vals) + 1);
  const t0 = new Date(points[0].date).getTime(); const t1 = new Date(points[points.length - 1].date).getTime();
  const iw = W - pad.l - pad.r; const ih = H - pad.t - pad.b;
  const x = (d) => pad.l + ((new Date(d).getTime() - t0) / Math.max(1, t1 - t0)) * iw;
  const y = (v) => pad.t + ih - ((v - min) / Math.max(1, max - min)) * ih;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.lb).toFixed(1)}`).join(' ');
  const dots = points.map((p) => `<circle cx="${x(p.date).toFixed(1)}" cy="${y(p.lb).toFixed(1)}" r="3" fill="var(--accent)"/>`).join('');
  const gy = goal ? y(goal).toFixed(1) : null;
  const short = (d) => { const [, m, day] = d.split('-'); return `${Number(m)}/${Number(day)}`; };
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight trend">
    <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ih}" y2="${pad.t + ih}"/>
    ${gy ? `<line x1="${pad.l}" x2="${W - pad.r}" y1="${gy}" y2="${gy}" stroke="var(--green)" stroke-dasharray="4 4"/>
      <text x="${pad.l - 4}" y="${Number(gy) + 4}" text-anchor="end">${goal}</text>` : ''}
    <text x="${pad.l - 4}" y="${pad.t + 8}" text-anchor="end">${max}</text>
    <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>
    ${dots}
    <text x="${pad.l}" y="${H - 6}">${short(points[0].date)}</text>
    <text x="${W - pad.r}" y="${H - 6}" text-anchor="end">${short(points[points.length - 1].date)}</text>
  </svg>`;
}
