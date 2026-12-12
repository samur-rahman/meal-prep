// Weekly plan suggestions and the combined grocery list.
import { kv } from './storage.js';
import { byCategory, lookup, ingredientsOf, PROTEIN_CATEGORIES } from './mealdb.js';
import { parseMeasure, unitKind, WEIGHT_G, VOLUME_ML, formatQty, normalizeName } from './parser.js';

export const DEFAULT_SERVINGS = 4;

export async function getPlan() {
  return kv.get('plan', { meals: [] });
}
export async function savePlan(plan) {
  await kv.set('plan', plan);
}
export async function recipeServings(id) {
  return kv.get(`servings:${id}`, DEFAULT_SERVINGS);
}

function shuffle(a) {
  const arr = a.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Picks meals from the protein-heavy categories. Recipes you've already
// analyzed are ranked by protein per 100 kcal, best first.
export async function suggestMeals(count = 6, exclude = []) {
  const lists = await Promise.all(PROTEIN_CATEGORIES.map((c) => byCategory(c).catch(() => [])));
  const pool = lists.flat().filter((m) => !exclude.includes(m.idMeal));
  const picked = shuffle(pool).slice(0, count);
  const withScore = await Promise.all(picked.map(async (m) => {
    const n = await kv.get(`nutri:${m.idMeal}`);
    const score = n && n.perServing.calories > 0 ? (n.perServing.protein / n.perServing.calories) * 100 : null;
    return { ...m, nutri: n, score };
  }));
  return withScore.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}

const SECTIONS = [
  ['Meat & fish', ['beef', 'chicken', 'pork', 'lamb', 'mutton', 'goat', 'turkey', 'duck', 'bacon', 'sausage', 'ham', 'mince',
    'fish', 'salmon', 'tuna', 'cod', 'haddock', 'prawn', 'shrimp', 'crab', 'mussel', 'squid', 'anchov', 'sardine', 'mackerel', 'chorizo']],
  ['Dairy & eggs', ['milk', 'cheese', 'butter', 'cream', 'yogurt', 'yoghurt', 'egg', 'parmesan', 'mozzarella', 'feta', 'ghee']],
  ['Spices & seasoning', ['cumin', 'turmeric', 'masala', 'paprika', 'chilli powder', 'chili powder', 'cinnamon', 'cardamom',
    'clove', 'salt', 'black pepper', 'oregano', 'bay lea', 'nutmeg', 'coriander seed', 'fennel seed', 'mustard seed',
    'saffron', 'thyme', 'rosemary', 'allspice', 'cayenne', 'star anise', 'curry powder', 'seasoning', 'dried']],
  ['Produce', ['onion', 'garlic', 'tomato', 'potato', 'carrot', 'pepper', 'chilli', 'chili', 'ginger', 'lemon', 'lime',
    'coriander', 'cilantro', 'parsley', 'mint', 'basil', 'spinach', 'lettuce', 'cabbage', 'mushroom', 'leek', 'celery',
    'cucumber', 'courgette', 'zucchini', 'aubergine', 'eggplant', 'avocado', 'apple', 'banana', 'orange', 'broccoli',
    'cauliflower', 'peas', 'green beans', 'kale', 'shallot', 'spring onion', 'scallion', 'squash', 'pumpkin', 'beetroot']],
];

export function sectionFor(name) {
  const n = name.toLowerCase();
  if (/garlic clove/.test(n)) return 'Produce';
  if (/\b(stock|broth|sauce|paste|cubes?|noodles?|coconut|tinned|canned|chopped tomatoes)\b/.test(n)) return 'Pantry';
  for (const [section, words] of SECTIONS) if (words.some((w) => n.includes(w))) return section;
  return 'Pantry';
}

const LIQUID = /stock|broth|water|milk|cream|wine|juice|coconut milk|passata|beer|vinegar/i;

function formatAmount(kind, amount, unit, name = '') {
  if (kind === 'weight') {
    return amount >= 1000 ? `${formatQty(amount / 1000, 'kg')} kg` : `${formatQty(amount, 'g')} g`;
  }
  if (kind === 'volume') {
    if (amount >= 1000) return `${formatQty(amount / 1000, 'l')} l`;
    if (amount >= 200 && LIQUID.test(name)) return `${Math.round(amount / 10) * 10} ml`;
    if (amount >= 60) return `${formatQty(amount / VOLUME_ML.cup, 'cup')} cup${amount / VOLUME_ML.cup > 1 ? 's' : ''}`;
    if (amount >= 15) return `${formatQty(amount / VOLUME_ML.tbsp, 'tbsp')} tbsp`;
    return `${formatQty(amount / VOLUME_ML.tsp, 'tsp')} tsp`;
  }
  const PLURAL = { clove: 'cloves', can: 'cans', slice: 'slices', piece: 'pieces', bunch: 'bunches',
    handful: 'handfuls', sprig: 'sprigs', stick: 'sticks', pinch: 'pinches' };
  const label = unit && amount > 1 && PLURAL[unit] ? PLURAL[unit] : unit;
  return `${formatQty(amount)}${label ? ` ${label}` : ''}`;
}

// items: [{ name, measure, factor }] → [{ section, items: [{ key, name, amounts: [text], from: [recipe] }] }]
export function aggregate(items) {
  const map = new Map();
  for (const it of items) {
    const key = normalizeName(it.name).replace(/s$/, '');
    if (!map.has(key)) map.set(key, { key, name: it.name, sums: {}, extras: [], from: new Set() });
    const entry = map.get(key);
    entry.from.add(it.recipe);
    const p = parseMeasure(it.measure);
    if (p.qty === null) {
      if (it.measure) entry.extras.push(it.measure);
      continue;
    }
    const kind = unitKind(p.unit);
    let bucket; let amount;
    if (kind === 'weight') { bucket = 'weight'; amount = p.qty * WEIGHT_G[p.unit]; }
    else if (kind === 'volume') { bucket = 'volume'; amount = p.qty * VOLUME_ML[p.unit]; }
    else { bucket = `count:${p.unit || ''}`; amount = p.qty; }
    entry.sums[bucket] = (entry.sums[bucket] || 0) + amount * it.factor;
  }
  const sections = {};
  for (const e of map.values()) {
    const amounts = Object.entries(e.sums).map(([bucket, amount]) => {
      const [kind, unit] = bucket.split(':');
      return formatAmount(kind, amount, unit, e.name);
    });
    for (const x of new Set(e.extras)) amounts.push(x);
    const section = sectionFor(e.name);
    (sections[section] ||= []).push({ key: e.key, name: e.name, amounts, from: [...e.from] });
  }
  const order = ['Produce', 'Meat & fish', 'Dairy & eggs', 'Pantry', 'Spices & seasoning'];
  return order.filter((s) => sections[s]).map((s) => ({
    section: s,
    items: sections[s].sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

export async function groceryList(plan) {
  const items = [];
  for (const pm of plan.meals) {
    const meal = await lookup(pm.id);
    if (!meal) continue;
    const base = await recipeServings(pm.id);
    const factor = pm.servings / base;
    for (const ing of ingredientsOf(meal)) items.push({ ...ing, factor, recipe: meal.strMeal });
  }
  return aggregate(items);
}
