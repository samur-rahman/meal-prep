// USDA FoodData Central: free, public-domain nutrition data.
// Get a key at https://fdc.nal.usda.gov/api-key-signup — paste it into Profile > Settings.
// The key stays on your phone; never put it in the code you upload to GitHub.
import { db, kv } from './storage.js';

const BASE = 'https://api.nal.usda.gov/fdc/v1';
const GOOD_TYPES = ['Foundation', 'SR Legacy', 'Survey (FNDDS)'];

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
