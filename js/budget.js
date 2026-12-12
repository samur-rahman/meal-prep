// Compares what you've eaten with your daily target and decides when to warn you.

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];

export function totals(entries) {
  return entries.reduce((t, e) => ({
    calories: t.calories + (Number(e.calories) || 0),
    protein: t.protein + (Number(e.protein) || 0),
    carbs: t.carbs + (Number(e.carbs) || 0),
    fat: t.fat + (Number(e.fat) || 0),
  }), { calories: 0, protein: 0, carbs: 0, fat: 0 });
}

// 'under' (green) below 90%, 'near' (amber) 90-100%, 'over' (red) above 100%.
export function status(calories, target, nearAt = 0.9) {
  if (!target) return 'under';
  const pct = calories / target;
  if (pct > 1) return 'over';
  if (pct >= nearAt) return 'near';
  return 'under';
}

export function wouldGoOver(currentCalories, addCalories, target) {
  return target > 0 && currentCalories + addCalories > target;
}

export function overText(total, target) {
  return `You're ${fmt(total - target)} kcal over today's ${fmt(target)} target.`;
}

export function defaultMealFor(date = new Date()) {
  const h = date.getHours();
  if (h < 11) return 'breakfast';
  if (h < 16) return 'lunch';
  if (h < 21) return 'dinner';
  return 'snack';
}

// days: [{ date, calories, protein }] for logged days only, newest last.
export function weekSummary(days, target, proteinTarget) {
  const logged = days.filter((d) => d.calories > 0);
  const avg = logged.length ? logged.reduce((s, d) => s + d.calories, 0) / logged.length : 0;
  const overDays = logged.filter((d) => d.calories > target).length;
  const proteinAvg = logged.length ? logged.reduce((s, d) => s + d.protein, 0) / logged.length : 0;
  return {
    daysLogged: logged.length,
    avg: Math.round(avg),
    overDays,
    proteinAvg: Math.round(proteinAvg),
    avgVsTarget: Math.round(avg - target),
    warn: overDays >= 4,
    proteinLow: logged.length >= 3 && proteinTarget > 0 && proteinAvg < proteinTarget * 0.85,
  };
}

export function summaryText(t, targets) {
  const parts = [`${fmt(t.calories)} of ${fmt(targets.calories)} kcal`];
  const diff = t.calories - targets.calories;
  if (diff > 0) parts.push(`${fmt(diff)} over`);
  else parts.push(`${fmt(-diff)} under`);
  const pShort = targets.protein - t.protein;
  const protein = pShort > 10
    ? `Protein ${fmt(t.protein)} g, ${fmt(pShort)} g short of ${fmt(targets.protein)} g.`
    : `Protein ${fmt(t.protein)} g, on target.`;
  return `${parts.join(', ')}. ${protein}`;
}

export function fmt(n) {
  return Math.round(n).toLocaleString('en-US');
}
