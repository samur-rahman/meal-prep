// Your own recipes, built from ingredients.
// Each ingredient's calories come from a USDA match or are typed in by hand.
// Saving a recipe also saves it to My meals (per-serving numbers, meal type, batch size).
//
// recipe:     { id, name, meal, servings, ingredients: [ingredient], notes, shop, myMealId, createdAt, updatedAt }
// ingredient: { id, name, shopName, amount, grams, fdcId, description, manual,
//               calories, protein, carbs, fat }      <- totals for this ingredient's amount
import { kv, uid } from './storage.js';
import { getMeal, newMeal, roundPer, saveMeal, deleteMeal } from './mymeals.js';

const KEY = 'recipes';
const MACROS = ['calories', 'protein', 'carbs', 'fat'];

export async function listRecipes() {
  return kv.get(KEY, []);
}

export async function getRecipe(id) {
  return (await listRecipes()).find((r) => r.id === id) || null;
}

export function blankRecipe(meal = 'lunch') {
  return {
    id: uid(), name: '', meal, servings: 4, ingredients: [], notes: '',
    shop: false, myMealId: null, createdAt: Date.now(), isNew: true,
  };
}

export function recipeTotals(r) {
  const total = Object.fromEntries(MACROS.map((k) => [k, 0]));
  for (const ing of r.ingredients) for (const k of MACROS) total[k] += Number(ing[k]) || 0;
  const s = Math.max(1, Number(r.servings) || 1);
  const perServing = Object.fromEntries(MACROS.map((k) => [k, total[k] / s]));
  return { total, perServing };
}

export async function saveRecipe(draft) {
  const r = { ...draft, name: draft.name.trim(), servings: Math.max(1, Math.round(Number(draft.servings) || 1)), updatedAt: Date.now() };
  delete r.isNew;
  const { perServing } = recipeTotals(r);

  // Keep the linked My meal in step with the recipe.
  const existing = r.myMealId ? await getMeal(r.myMealId) : null;
  if (existing) {
    const batchChanged = existing.batch !== r.servings;
    await saveMeal({
      ...existing, name: r.name, meal: r.meal, per: roundPer(perServing), recipeId: r.id,
      batch: r.servings, left: batchChanged ? r.servings : existing.left,
    });
  } else {
    const m = newMeal({ name: r.name, per: perServing, batch: r.servings });
    m.meal = r.meal;
    m.recipeId = r.id;
    await saveMeal(m);
    r.myMealId = m.id;
  }

  const list = await listRecipes();
  const i = list.findIndex((x) => x.id === r.id);
  if (i >= 0) list[i] = r; else list.unshift(r);
  await kv.set(KEY, list);
  return r;
}

export async function deleteRecipe(id) {
  const list = await listRecipes();
  const r = list.find((x) => x.id === id);
  if (r?.myMealId) await deleteMeal(r.myMealId);
  await kv.set(KEY, list.filter((x) => x.id !== id));
}

export async function toggleShop(id) {
  const list = await listRecipes();
  const r = list.find((x) => x.id === id);
  if (r) r.shop = !r.shop;
  await kv.set(KEY, list);
}

// Ingredients of the recipes on the shopping list, in the shape planner.aggregate() expects.
export function groceryItems(recipes) {
  const items = [];
  for (const r of recipes) {
    for (const ing of r.ingredients) {
      items.push({ name: ing.shopName || ing.name, measure: ing.amount || '', factor: 1, recipe: r.name });
    }
  }
  return items;
}
