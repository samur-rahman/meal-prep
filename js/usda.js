// USDA FoodData Central: free, public-domain nutrition data.
// Get a key at https://fdc.nal.usda.gov/api-key-signup — paste it into Profile > Settings.
// The key stays on your phone; never put it in the code you upload to GitHub.
import { db, kv } from './storage.js';
import { ingredientsOf } from './mealdb.js';
import { parseMeasure, toGrams, normalizeName, unitKind } from './parser.js';

const BASE = 'https://api.nal.usda.gov/fdc/v1';
const GOOD_TYPES = ['Foundation', 'SR Legacy', 'Survey (FNDDS)'];

// Ingredients that add no meaningful calories.
const SKIP = new Set(['water', 'cold water', 'hot water', 'boiling water', 'warm water', 'ice', 'ice cubes',
  'salt', 'sea salt', 'kosher salt', 'table salt', 'salt and pepper', 'black pepper', 'pepper']);

// Better USDA search words for common TheMealDB ingredient names.
const QUERY = {
  'minced beef': 'beef ground 85% lean raw', 'beef mince': 'beef ground 85% lean raw',
  'ground beef': 'beef ground 85% lean raw', 'beef': 'beef chuck raw', 'stewing beef': 'beef chuck raw',
  'chicken breast': 'chicken breast meat only raw', 'chicken breasts': 'chicken breast meat only raw',
  'chicken thighs': 'chicken thigh meat only raw', 'chicken thigh': 'chicken thigh meat only raw',
  'chicken': 'chicken broilers meat and skin raw', 'lamb mince': 'lamb ground raw', 'minced lamb': 'lamb ground raw',
  'pork': 'pork loin raw', 'salmon': 'salmon atlantic raw', 'prawns': 'shrimp raw', 'king prawns': 'shrimp raw',
  'rice': 'rice white long-grain raw', 'basmati rice': 'rice white long-grain raw', 'long grain rice': 'rice white long-grain raw',
  'olive oil': 'oil olive salad or cooking', 'vegetable oil': 'oil vegetable', 'sunflower oil': 'oil sunflower',
  'butter': 'butter salted', 'onion': 'onions raw', 'onions': 'onions raw', 'red onion': 'onions red raw',
  'red onions': 'onions red raw', 'garlic': 'garlic raw', 'garlic clove': 'garlic raw', 'ginger': 'ginger root raw',
  'tomatoes': 'tomatoes red ripe raw', 'tomato': 'tomatoes red ripe raw', 'chopped tomatoes': 'tomatoes red canned',
  'tinned tomatoes': 'tomatoes red canned', 'plum tomatoes': 'tomatoes red canned', 'tomato puree': 'tomato paste canned',
  'egg': 'egg whole raw', 'eggs': 'egg whole raw', 'milk': 'milk whole', 'potatoes': 'potatoes flesh and skin raw',
  'carrots': 'carrots raw', 'carrot': 'carrots raw', 'peas': 'peas green frozen', 'frozen peas': 'peas green frozen',
  'plain flour': 'wheat flour white all-purpose', 'flour': 'wheat flour white all-purpose',
  'sugar': 'sugars granulated', 'brown sugar': 'sugars brown', 'coriander': 'coriander leaves raw',
  'cilantro': 'coriander leaves raw', 'chicken stock': 'soup stock chicken', 'beef stock': 'soup stock beef',
  'soy sauce': 'soy sauce', 'greek yogurt': 'yogurt greek plain', 'yogurt': 'yogurt plain whole milk',
  'double cream': 'cream heavy whipping', 'heavy cream': 'cream heavy whipping', 'cheddar cheese': 'cheese cheddar',
  'parmesan cheese': 'cheese parmesan grated', 'spinach': 'spinach raw', 'green chilli': 'peppers hot chili green raw',
  'red chilli': 'peppers hot chili red raw', 'garam masala': 'spices curry powder', 'chilli powder': 'spices chili powder',
  'cumin': 'spices cumin seed', 'turmeric': 'spices turmeric ground', 'paprika': 'spices paprika',
};

class ApiError extends Error {
  constructor(message, { status, fatal } = {}) { super(message); this.status = status; this.fatal = fatal; }
}

async function getKey() {
  const key = (await kv.get('usdaKey', '')).trim();
  if (!key) throw new ApiError('Add your free USDA API key in Profile > Settings first.', { fatal: true });
  return key;
}

async function call(path, key) {
  let res;
  try {
    res = await fetch(`${BASE}${path}${path.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`);
  } catch {
    throw new ApiError('Could not reach USDA. Check your connection.', { fatal: true });
  }
  if (res.status === 401 || res.status === 403) {
    throw new ApiError('USDA rejected your API key. Check it in Profile > Settings.', { status: res.status, fatal: true });
  }
  if (res.status === 429) throw new ApiError('USDA rate limit reached. Try again in an hour.', { status: 429, fatal: true });
  if (!res.ok) throw new ApiError(`USDA error ${res.status}`, { status: res.status });
  return res.json();
}

// Works with both search results ({nutrientId, value}) and food details ({nutrient:{id}, amount}).
export function nutrientsFrom(food) {
  const list = food.foodNutrients || [];
  const get = (ids, nums) => {
    for (const n of list) {
      const id = n.nutrientId ?? n.nutrient?.id;
      const num = String(n.nutrientNumber ?? n.nutrient?.number ?? '');
      const val = n.value ?? n.amount;
      if (val == null) continue;
      if (ids.includes(id) || nums.includes(num)) return Number(val);
    }
    return null;
  };
  const protein = get([1003], ['203']) || 0;
  const fat = get([1004], ['204']) || 0;
  const carbs = get([1005], ['205']) || 0;
  let kcal = get([1008], ['208']);
  if (kcal == null) kcal = get([2047, 2048], ['957', '958']);
  if (kcal == null) kcal = protein * 4 + carbs * 4 + fat * 9;
  return { kcal, protein, fat, carbs };
}

// types: which USDA databases to search. Recipes use plain ingredients;
// the Log food lookup also includes everyday dishes (Survey/FNDDS).
export const INGREDIENT_TYPES = 'Foundation,SR Legacy';
export const EVERYDAY_TYPES = 'Survey (FNDDS),Foundation,SR Legacy';

export async function searchFoods(query, key, types = INGREDIENT_TYPES) {
  key = key || await getKey();
  const q = query.trim().toLowerCase();
  const cacheKey = types === INGREDIENT_TYPES ? `usda:search:${q}` : `usda:search:${types}:${q}`;
  const cached = await db.get('cache', cacheKey);
  if (cached) return cached;
  const enc = encodeURIComponent(q);
  let foods = null;
  try {
    const d = await call(`/foods/search?query=${enc}&pageSize=12&dataType=${encodeURIComponent(types)}`, key);
    foods = d.foods || [];
  } catch (e) {
    if (e.fatal) throw e;
  }
  if (!foods || !foods.length) {
    const d = await call(`/foods/search?query=${enc}&pageSize=25`, key);
    const all = d.foods || [];
    foods = all.filter((f) => GOOD_TYPES.includes(f.dataType));
    if (!foods.length) foods = all;
  }
  const out = foods.slice(0, 12).map((f) => ({
    fdcId: f.fdcId,
    description: f.description,
    dataType: f.dataType,
    per100: nutrientsFrom(f),
  }));
  await db.put('cache', out, cacheKey);
  return out;
}

export async function getPortions(fdcId, key) {
  key = key || await getKey();
  const cacheKey = `usda:portions2:${fdcId}`;
  const cached = await db.get('cache', cacheKey);
  if (cached) return cached;
  try {
    const d = await call(`/food/${fdcId}`, key);
    const portions = (d.foodPortions || []).map((p) => {
      const unit = p.measureUnit?.name && p.measureUnit.name !== 'undetermined' ? p.measureUnit.name : '';
      return {
        grams: Number(p.gramWeight) || 0,
        amount: Number(p.amount) || 1,
        label: [unit, p.modifier, p.portionDescription]
          .filter((x) => x && !/^\d+$/.test(String(x).trim())).join(' '),
      };
    }).filter((p) => p.grams > 0);
    await db.put('cache', portions, cacheKey);
    return portions;
  } catch (e) {
    if (e.fatal) throw e;
    return [];
  }
}

export async function matchFor(name, key) {
  const norm = normalizeName(name);
  const saved = await db.get('matches', norm);
  if (saved) return saved;
  const results = await searchFoods(QUERY[norm] || norm, key);
  if (!results.length) return null;
  const pick = results[0];
  const m = { fdcId: pick.fdcId, description: pick.description, per100: pick.per100, manual: false };
  await db.put('matches', m, norm);
  return m;
}

export async function setMatch(name, result) {
  await db.put('matches', {
    fdcId: result.fdcId, description: result.description, per100: result.per100, manual: true,
  }, normalizeName(name));
}

export function suggestedQuery(name) {
  const norm = normalizeName(name);
  return QUERY[norm] || norm;
}

// Works out calories and macros for a whole recipe and per serving.
export async function analyzeRecipe(meal, servings, onProgress) {
  const key = await getKey();
  const ings = ingredientsOf(meal);
  const total = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  const items = [];
  for (let i = 0; i < ings.length; i++) {
    const ing = ings[i];
    onProgress?.(i + 1, ings.length, ing.name);
    const norm = normalizeName(ing.name);
    const parsed = parseMeasure(ing.measure);
    const item = { name: ing.name, measure: ing.measure, status: 'ok' };
    if (SKIP.has(norm)) { item.status = 'skipped'; items.push(item); continue; }
    if (parsed.qty === null) { item.status = 'vague'; items.push(item); continue; }

    const match = await matchFor(ing.name, key);
    if (!match) { item.status = 'unmatched'; items.push(item); continue; }
    item.match = { fdcId: match.fdcId, description: match.description, manual: match.manual };

    const kind = unitKind(parsed.unit);
    const portions = (kind === 'volume' || kind === 'count') ? await getPortions(match.fdcId, key) : [];
    const g = toGrams(parsed, ing.name, portions);
    if (!g) { item.status = 'unmatched'; item.reason = 'amount'; items.push(item); continue; }

    item.grams = g.grams;
    if (g.approx) item.status = 'approx';
    const f = g.grams / 100;
    item.calories = match.per100.kcal * f;
    item.protein = match.per100.protein * f;
    item.carbs = match.per100.carbs * f;
    item.fat = match.per100.fat * f;
    for (const k of Object.keys(total)) total[k] += item[k];
    items.push(item);
  }
  const s = Math.max(1, servings);
  const perServing = Object.fromEntries(Object.entries(total).map(([k, v]) => [k, v / s]));
  const summary = {
    perServing,
    servings: s,
    unmatched: items.filter((x) => x.status === 'unmatched').length,
    approx: items.filter((x) => x.status === 'approx').length,
    at: Date.now(),
  };
  await kv.set(`nutri:${meal.idMeal}`, summary);
  return { ...summary, total, items };
}
