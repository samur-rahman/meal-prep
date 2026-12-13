// "My meals": meal prep you've saved with its per-serving numbers,
// so you can log it with one tap. Optional batch size counts servings down.
//   { id, name, per: { calories, protein, carbs, fat }, batch, left, createdAt }
import { kv, uid } from './storage.js';

const KEY = 'myMeals';

export async function listMeals() {
  return kv.get(KEY, []);
}

export async function getMeal(id) {
  return (await listMeals()).find((m) => m.id === id) || null;
}

export function newMeal({ name, per, batch }) {
  const b = Number(batch) > 0 ? Math.round(Number(batch)) : null;
  return { id: uid(), name: name.trim(), per: roundPer(per), batch: b, left: b, createdAt: Date.now() };
}

export function roundPer(per) {
  const r = (v) => Math.round((Number(v) || 0) * 10) / 10;
  return { calories: r(per.calories), protein: r(per.protein), carbs: r(per.carbs), fat: r(per.fat) };
}

export async function saveMeal(meal) {
  const list = await listMeals();
  const i = list.findIndex((m) => m.id === meal.id);
  if (i >= 0) list[i] = meal; else list.unshift(meal);
  await kv.set(KEY, list);
  return meal;
}

export async function deleteMeal(id) {
  await kv.set(KEY, (await listMeals()).filter((m) => m.id !== id));
}

// n > 0 uses servings, n < 0 puts them back (e.g. when a log entry is removed).
export async function useServings(id, n) {
  const list = await listMeals();
  const m = list.find((x) => x.id === id);
  if (!m || !m.batch) return;
  m.left = Math.max(0, Math.min(m.batch, Math.round(((m.left ?? m.batch) - n) * 100) / 100));
  await kv.set(KEY, list);
}

export async function restock(id) {
  const list = await listMeals();
  const m = list.find((x) => x.id === id);
  if (m && m.batch) m.left = m.batch;
  await kv.set(KEY, list);
}

export function leftText(m) {
  if (!m.batch) return '';
  const left = Math.round(m.left * 100) / 100;
  return left > 0 ? `${left} of ${m.batch} left` : 'none left';
}
