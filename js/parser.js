// Turns TheMealDB's free-text measures ("1 1/2 cups", "400g", "2 cloves")
// into numbers, scales them, and estimates their weight in grams.

const FRACTIONS = {
  '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75,
  '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅕': 0.2,
};

const UNIT_ALIASES = {
  g: ['g', 'gr', 'gm', 'gms', 'gram', 'grams', 'gramme', 'grammes'],
  kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
  ml: ['ml', 'mls', 'millilitre', 'milliliter', 'millilitres', 'milliliters'],
  l: ['l', 'litre', 'liter', 'litres', 'liters', 'ltr'],
  tsp: ['tsp', 'tsps', 'teaspoon', 'teaspoons', 'tspn'],
  tbsp: ['tbsp', 'tbsps', 'tbs', 'tbls', 'tblsp', 'tablespoon', 'tablespoons', 'tbspn'],
  cup: ['cup', 'cups'],
  floz: ['floz'],
  pint: ['pint', 'pints', 'pt'],
  oz: ['oz', 'ounce', 'ounces'],
  lb: ['lb', 'lbs', 'pound', 'pounds'],
  pinch: ['pinch', 'pinches', 'dash', 'dashes', 'sprinkle', 'sprinkling'],
  clove: ['clove', 'cloves'],
  can: ['can', 'cans', 'tin', 'tins'],
  slice: ['slice', 'slices'],
  piece: ['piece', 'pieces', 'pc', 'pcs'],
  bunch: ['bunch', 'bunches'],
  handful: ['handful', 'handfuls'],
  sprig: ['sprig', 'sprigs'],
  stick: ['stick', 'sticks'],
  large: ['large', 'big'],
  medium: ['medium', 'med'],
  small: ['small'],
  whole: ['whole'],
};

const ALIAS = {};
for (const [unit, words] of Object.entries(UNIT_ALIASES)) for (const w of words) ALIAS[w] = unit;

export const WEIGHT_G = { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 };
export const VOLUME_ML = { ml: 1, l: 1000, tsp: 4.929, tbsp: 14.787, cup: 236.588, floz: 29.574, pint: 473.176 };
const COUNT_UNITS = new Set(['clove', 'can', 'slice', 'piece', 'bunch', 'handful', 'sprig', 'stick', 'large', 'medium', 'small', 'whole']);

const LABELS = {
  g: ['g', 'g'], kg: ['kg', 'kg'], ml: ['ml', 'ml'], l: ['l', 'l'], tsp: ['tsp', 'tsp'], tbsp: ['tbsp', 'tbsp'],
  cup: ['cup', 'cups'], floz: ['fl oz', 'fl oz'], pint: ['pint', 'pints'], oz: ['oz', 'oz'], lb: ['lb', 'lb'],
  pinch: ['pinch', 'pinches'], clove: ['clove', 'cloves'], can: ['can', 'cans'], slice: ['slice', 'slices'],
  piece: ['piece', 'pieces'], bunch: ['bunch', 'bunches'], handful: ['handful', 'handfuls'],
  sprig: ['sprig', 'sprigs'], stick: ['stick', 'sticks'], large: ['large', 'large'],
  medium: ['medium', 'medium'], small: ['small', 'small'], whole: ['whole', 'whole'],
};

export function unitKind(unit) {
  if (unit in WEIGHT_G) return 'weight';
  if (unit in VOLUME_ML) return 'volume';
  if (unit === 'pinch') return 'pinch';
  if (!unit || COUNT_UNITS.has(unit)) return 'count';
  return 'count';
}

export function parseMeasure(raw) {
  let s = String(raw || '').toLowerCase().trim();
  for (const [ch, v] of Object.entries(FRACTIONS)) s = s.split(ch).join(` ${v} `);
  s = s
    .replace(/fl\.?\s*oz/g, 'floz')
    .replace(/(\d)\s*(?:-|–|to)\s*(\d)/g, '$1-$2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[(),]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = s ? s.split(' ') : [];
  let qty = null;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    let v = null;
    if (/^\d+(\.\d+)?$/.test(t)) v = parseFloat(t);
    else if (/^\d+\/\d+$/.test(t)) { const [a, b] = t.split('/').map(Number); v = b ? a / b : null; }
    else if (/^\d+(\.\d+)?-\d+(\.\d+)?$/.test(t)) { const [a, b] = t.split('-').map(Number); v = (a + b) / 2; }
    if (v === null) break;
    qty = (qty || 0) + v;
    i++;
  }
  let unit = null;
  if (i < tokens.length) {
    const t = tokens[i].replace(/\.$/, '');
    if (ALIAS[t]) { unit = ALIAS[t]; i++; }
  }
  const rest = tokens.slice(i).join(' ');
  if (qty === null && !unit) {
    if (/\b(pinch|dash)\b/.test(s)) return { qty: 1, unit: 'pinch', rest: '', raw };
    return { qty: null, unit: null, rest: s, raw };
  }
  if (qty === null) qty = 1;
  return { qty, unit, rest, raw };
}

export function formatQty(n, unit) {
  if (!Number.isFinite(n)) return '';
  if (unit === 'g' || unit === 'ml') {
    if (n >= 100) return String(Math.round(n / 5) * 5);
    return String(Math.round(n));
  }
  if (n >= 10) return String(Math.round(n));
  const whole = Math.floor(n);
  const frac = n - whole;
  const opts = [[0, ''], [0.125, '⅛'], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾'], [1, '']];
  let best = opts[0];
  for (const o of opts) if (Math.abs(o[0] - frac) < Math.abs(best[0] - frac)) best = o;
  const w = best[0] === 1 ? whole + 1 : whole;
  if (w === 0 && !best[1]) return n > 0 ? '⅛' : '0';
  return `${w || ''}${w && best[1] ? ' ' : ''}${best[1]}`;
}

// Scales a free-text measure. Returns the original text when it has no number.
export function scaleMeasure(raw, factor) {
  const p = parseMeasure(raw);
  if (p.qty === null) return String(raw || '').trim();
  if (Math.abs(factor - 1) < 1e-9) return String(raw || '').trim();
  const q = p.qty * factor;
  const label = p.unit ? LABELS[p.unit][q > 1 ? 1 : 0] : '';
  return [formatQty(q, p.unit), label, p.rest].filter(Boolean).join(' ');
}

// Typical weights used when USDA has no matching portion.
const PIECE_G = [
  ['egg yolk', 17], ['egg white', 33], ['egg', 50],
  ['garlic', 4], ['shallot', 40], ['spring onion', 15], ['scallion', 15], ['onion', 110],
  ['cherry tomato', 15], ['tomato', 120], ['sweet potato', 200], ['potato', 170], ['carrot', 60],
  ['lemon', 85], ['lime', 45], ['orange', 140], ['apple', 180], ['banana', 120], ['avocado', 150],
  ['red pepper', 120], ['green pepper', 120], ['yellow pepper', 120], ['bell pepper', 120],
  ['chilli', 15], ['chili', 15], ['jalapeno', 14], ['ginger', 15],
  ['chicken breast', 200], ['chicken thigh', 120], ['chicken leg', 250], ['chicken', 1500],
  ['cucumber', 300], ['courgette', 200], ['zucchini', 200], ['aubergine', 450], ['eggplant', 450],
  ['leek', 150], ['celery', 40], ['mushroom', 18], ['tortilla', 45], ['bread', 30], ['bacon', 25],
  ['sausage', 75], ['bay lea', 0.2], ['cinnamon stick', 3], ['cardamom', 0.2], ['star anise', 1],
  ['lettuce', 300], ['cabbage', 900], ['cauliflower', 600], ['broccoli', 350],
];
const UNIT_G = {
  can: 400, bunch: 50, handful: 30, sprig: 1, slice: 30, stick: 113, pinch: 0.4,
};
const DENSITY = [ // grams per ml
  ['oil', 0.92], ['butter', 0.96], ['flour', 0.53], ['sugar', 0.85], ['honey', 1.42], ['syrup', 1.35],
  ['rice', 0.78], ['oats', 0.38], ['milk', 1.03], ['cream', 1.0], ['yogurt', 1.03], ['yoghurt', 1.03],
  ['salt', 1.2], ['cheese', 0.45], ['breadcrumbs', 0.45], ['peas', 0.6], ['lentil', 0.8],
  ['powder', 0.5], ['ground', 0.5], ['masala', 0.5], ['paprika', 0.46], ['cumin', 0.5],
  ['stock', 1.0], ['water', 1.0], ['sauce', 1.05], ['vinegar', 1.0], ['wine', 1.0],
];

function lookup(table, name) {
  const n = name.toLowerCase();
  for (const [k, v] of table) if (n.includes(k)) return v;
  return null;
}

// portions: [{ grams, amount, label }] from USDA (label like "cup, chopped" or "medium").
export function toGrams(parsed, name, portions = []) {
  if (!parsed || parsed.qty === null) return null;
  const { qty, unit } = parsed;
  const kind = unitKind(unit);
  if (kind === 'weight') return { grams: qty * WEIGHT_G[unit], approx: false };
  if (kind === 'pinch') return { grams: qty * UNIT_G.pinch, approx: true };

  if (kind === 'volume') {
    const ml = qty * VOLUME_ML[unit];
    const words = { cup: 'cup', tbsp: 'tbsp|tablespoon', tsp: 'tsp|teaspoon', ml: 'ml', floz: 'fl oz' };
    for (const [u, re] of Object.entries(words)) {
      const p = portions.find((x) => new RegExp(`\\b(${re})\\b`, 'i').test(x.label) && x.amount > 0);
      if (p) {
        const perUnit = p.grams / p.amount;
        return { grams: (ml / VOLUME_ML[u]) * perUnit, approx: false };
      }
    }
    const d = lookup(DENSITY, name) ?? 1;
    return { grams: ml * d, approx: true };
  }

  // Counted things: "2 onions", "3 cloves garlic", "1 large egg", "1 can tomatoes".
  const sizeWord = ['large', 'medium', 'small'].includes(unit) ? unit : null;
  const word = unit && !['whole', 'piece'].includes(unit) ? unit : null;
  if (word) {
    const p = portions.find((x) => new RegExp(`\\b${word}`, 'i').test(x.label) && x.amount > 0);
    if (p) return { grams: qty * (p.grams / p.amount), approx: false };
  }
  if (!word || sizeWord) {
    const p = portions.find((x) => /\bmedium\b/i.test(x.label) && x.amount > 0)
      || portions.find((x) => /\b(whole|each|item|unit|piece|fruit)\b/i.test(x.label) && x.amount > 0);
    if (p) {
      const sizeAdj = sizeWord === 'large' ? 1.25 : sizeWord === 'small' ? 0.75 : 1;
      return { grams: qty * (p.grams / p.amount) * sizeAdj, approx: !!sizeWord };
    }
  }
  if (unit === 'clove') return { grams: qty * 4, approx: true };
  if (unit && UNIT_G[unit] && !['stick'].includes(unit)) return { grams: qty * UNIT_G[unit], approx: true };
  const piece = lookup(PIECE_G, `${unit === 'stick' ? 'cinnamon stick ' : ''}${name}`);
  if (unit === 'stick' && /butter/i.test(name)) return { grams: qty * 113, approx: true };
  if (piece !== null) {
    const sizeAdj = sizeWord === 'large' ? 1.25 : sizeWord === 'small' ? 0.75 : 1;
    return { grams: qty * piece * sizeAdj, approx: true };
  }
  return null;
}

export function normalizeName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}
