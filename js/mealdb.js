// TheMealDB: free recipe API (test key "1", no sign-up). https://www.themealdb.com/api.php
// Responses are kept in IndexedDB so recipes still open without signal.
import { db } from './storage.js';

const BASE = 'https://www.themealdb.com/api/json/v1/1';
const HOUR = 3600 * 1000;

async function getJSON(path, maxAgeHours) {
  const key = `mealdb:${path}`;
  const cached = await db.get('cache', key);
  if (cached && Date.now() - cached.t < maxAgeHours * HOUR) return cached.data;
  try {
    const res = await fetch(BASE + path);
    if (!res.ok) throw new Error(`TheMealDB error ${res.status}`);
    const data = await res.json();
    await db.put('cache', { t: Date.now(), data }, key);
    return data;
  } catch (err) {
    if (cached) return cached.data;
    throw new Error('Could not reach TheMealDB. Check your connection.');
  }
}

export const PROTEIN_CATEGORIES = ['Beef', 'Chicken', 'Seafood', 'Pork', 'Lamb', 'Goat'];

export async function categories() {
  const d = await getJSON('/categories.php', 24 * 30);
  return (d.categories || []).map((c) => c.strCategory);
}

export async function byCategory(category) {
  const d = await getJSON(`/filter.php?c=${encodeURIComponent(category)}`, 24 * 7);
  return d.meals || [];
}

export async function search(query) {
  const d = await getJSON(`/search.php?s=${encodeURIComponent(query)}`, 24);
  return d.meals || [];
}

export async function lookup(id) {
  const d = await getJSON(`/lookup.php?i=${encodeURIComponent(id)}`, 24 * 30);
  return (d.meals && d.meals[0]) || null;
}

export function ingredientsOf(meal) {
  const out = [];
  for (let i = 1; i <= 20; i++) {
    const name = (meal[`strIngredient${i}`] || '').trim();
    if (!name) continue;
    out.push({ name, measure: (meal[`strMeasure${i}`] || '').trim() });
  }
  return out;
}
