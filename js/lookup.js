// Food lookup for the Log food form: type "2 eggs", pick a USDA match,
// choose the amount, and calories + macros fill in automatically.
import { kv } from './storage.js';
import { searchFoods, getPortions, EVERYDAY_TYPES } from './usda.js';
import { parseMeasure, WEIGHT_G, VOLUME_ML } from './parser.js';
import { fmt } from './budget.js';
import { esc } from './ui.js';

const round1 = (n) => Math.round(n * 10) / 10;

// USDA portions -> [{ label, gpu }] where gpu = grams per one unit. Always ends with g and oz.
export function unitOptions(portions) {
  const seen = new Set();
  const out = [];
  for (const p of portions) {
    let label = String(p.label || '').replace(/^\s*1\s+/, '').replace(/\s+/g, ' ').trim();
    if (!label) label = 'serving';
    const key = label.toLowerCase();
    if (seen.has(key) || !(p.grams > 0)) continue;
    seen.add(key);
    out.push({ label, gpu: p.grams / (p.amount || 1) });
  }
  out.push({ label: 'g', gpu: 1 }, { label: 'oz', gpu: WEIGHT_G.oz });
  return out;
}

// Chooses the starting unit and quantity from what was typed ("2 eggs", "150g chicken", "1 cup rice").
export function pickDefault(parsed, units, foodName = '') {
  const gIdx = units.findIndex((u) => u.label === 'g');
  const ozIdx = units.findIndex((u) => u.label === 'oz');
  const starts = (word) => units.findIndex((u, i) => i !== gIdx && i !== ozIdx && new RegExp(`^${word}\\b`, 'i').test(u.label));
  const has = (re) => units.findIndex((u, i) => i !== gIdx && i !== ozIdx && re.test(u.label));
  const countWords = /egg/i.test(foodName)
    ? ['large', 'medium', 'whole', 'each', 'serving']
    : ['medium', 'large', 'whole', 'each', 'slice', 'piece', 'item', 'fruit', 'serving', 'small'];
  const firstCount = () => {
    for (const w of countWords) { const i = starts(w); if (i >= 0) return i; }
    return -1;
  };

  if (parsed && parsed.qty != null) {
    const { qty, unit } = parsed;
    if (unit === 'g' || unit === 'kg') return { index: gIdx, qty: qty * WEIGHT_G[unit] };
    if (unit === 'oz') return { index: ozIdx, qty };
    if (unit === 'lb') return { index: ozIdx, qty: qty * 16 };
    if (unit && VOLUME_ML[unit]) {
      const words = { cup: 'cup', tbsp: 'tbsp|tablespoon', tsp: 'tsp|teaspoon' };
      const i = words[unit] ? has(new RegExp(`\\b(${words[unit]})`, 'i')) : -1;
      return i >= 0 ? { index: i, qty } : { index: gIdx, qty: Math.round(qty * VOLUME_ML[unit]) };
    }
    if (unit && !['whole', 'piece'].includes(unit)) {
      const i = starts(unit);
      if (i >= 0) return { index: i, qty };
    }
    const rest = String(parsed.rest || '').toLowerCase();
    const named = units.findIndex((u, k) => k !== gIdx && k !== ozIdx && rest.startsWith(u.label.toLowerCase()));
    if (named >= 0) return { index: named, qty };
    const i = firstCount();
    if (i >= 0) return { index: i, qty };
    if (units.length > 2) return { index: 0, qty };
    return { index: gIdx, qty: 100 * qty };
  }
  const i = firstCount();
  if (i >= 0) return { index: i, qty: 1 };
  if (units.length > 2) return { index: 0, qty: 1 };
  return { index: gIdx, qty: 100 };
}

function shortName(desc) {
  return desc.length > 60 ? `${desc.slice(0, 57)}…` : desc;
}

// Wires the lookup into the Log food form. Returns { reset }.
export async function attachLookup(sheet, form) {
  const box = sheet.querySelector('#f-lookup');
  const amount = sheet.querySelector('#f-amount');
  const nameInput = form.name;
  const key = String(await kv.get('usdaKey', '')).trim();
  const reset = () => { box.innerHTML = ''; amount.hidden = true; amount.innerHTML = ''; delete form.dataset.picked; };
  if (!key) {
    box.innerHTML = '<p class="muted small">Tip: add your free USDA key in Profile and calories will fill in automatically.</p>';
    return { reset: () => {} };
  }

  let timer;
  let token = 0;

  async function run(text) {
    const my = ++token;
    const parsed = parseMeasure(text);
    const query = parsed.qty != null || parsed.unit ? parsed.rest : text;
    if (!query || query.length < 2) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="muted small"><span class="spinner"></span> Looking up calories…</p>';
    try {
      const results = (await searchFoods(query, key, EVERYDAY_TYPES)).slice(0, 6);
      if (my !== token) return;
      if (!results.length) {
        box.innerHTML = '<p class="muted small">No match found. Type the calories below.</p>';
        return;
      }
      box.innerHTML = `<p class="muted small" style="margin-top:8px">Tap a match to fill in the calories:</p>
        <div class="lookup-list">${results.map((r, i) => `
          <button type="button" class="lookup-item" data-pick="${i}">
            <span class="grow">${esc(r.description)}</span>
            <span class="muted small">${fmt(r.per100.kcal)} kcal / 100 g</span>
          </button>`).join('')}</div>`;
      box.querySelectorAll('[data-pick]').forEach((b) => {
        b.onclick = () => pick(results[Number(b.dataset.pick)], parsed, query);
      });
    } catch (e) {
      if (my === token) box.innerHTML = `<p class="small" style="color:var(--red)">${esc(e.message)}</p>`;
    }
  }

  async function pick(food, parsed, query) {
    ++token;
    box.innerHTML = `<p class="small" style="margin-top:8px">✓ ${esc(food.description)}
      <button type="button" class="ghost small" id="f-unpick">Change</button></p>`;
    box.querySelector('#f-unpick').onclick = () => { reset(); run(nameInput.value.replace(/\s*\(.*\)\s*$/, '').trim()); };
    amount.hidden = false;
    amount.innerHTML = '<p class="muted small"><span class="spinner"></span> Getting portion sizes…</p>';
    const portions = await getPortions(food.fdcId, key).catch(() => []);
    const units = unitOptions(portions);
    const def = pickDefault(parsed, units, food.description);
    amount.innerHTML = `
      <label for="f-qty">Amount</label>
      <div class="row">
        <input id="f-qty" type="number" inputmode="decimal" min="0" step="any" value="${round1(def.qty)}" style="max-width:110px">
        <select id="f-unit" class="grow" aria-label="Unit">
          ${units.map((u, i) => `<option value="${i}" ${i === def.index ? 'selected' : ''}>${esc(u.label)}${['g', 'oz'].includes(u.label) ? '' : ` (${fmt(u.gpu)} g)`}</option>`).join('')}
        </select>
      </div>
      <p class="muted small" id="f-grams"></p>`;
    const qty = amount.querySelector('#f-qty');
    const unit = amount.querySelector('#f-unit');
    const apply = () => {
      const u = units[Number(unit.value)];
      const grams = (Number(qty.value) || 0) * u.gpu;
      const f = grams / 100;
      const n = food.per100;
      form.calories.value = Math.round(n.kcal * f);
      form.protein.value = Math.round(n.protein * f);
      form.carbs.value = Math.round(n.carbs * f);
      form.fat.value = Math.round(n.fat * f);
      form.servings.value = 1;
      nameInput.value = `${shortName(food.description)} (${qty.value} ${u.label})`;
      // Remembered for recipes and the shopping list.
      form.dataset.picked = JSON.stringify({
        fdcId: food.fdcId, description: food.description, grams, query,
        amount: ['g', 'oz'].includes(u.label) ? `${qty.value} ${u.label}` : `${qty.value} ${u.label.replace(/\s*\(.*\)\s*$/, '')}`,
      });
      amount.querySelector('#f-grams').textContent = `${fmt(grams)} g · numbers filled in below, edit if needed`;
      form.dispatchEvent(new Event('input'));
    };
    qty.addEventListener('input', apply);
    unit.addEventListener('change', apply);
    apply();
  }

  nameInput.addEventListener('input', (e) => {
    if (e.target !== nameInput) return;
    amount.hidden = true;
    delete form.dataset.picked;
    clearTimeout(timer);
    const text = nameInput.value.trim();
    if (text.length < 2) { box.innerHTML = ''; return; }
    timer = setTimeout(() => run(text), 450);
  });

  // If you started typing before the lookup was ready, search now.
  const typed = nameInput.value.trim();
  if (typed.length >= 2 && nameInput.value !== nameInput.defaultValue) run(typed);

  return { reset };
}
