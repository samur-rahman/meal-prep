// Daily calorie and macro targets.
// Calories: Mifflin-St Jeor resting rate x activity factor, minus a deficit
// sized to your goal date, capped so you lose at most ~1% of body weight a week
// and never more than 1,000 kcal/day below maintenance.
// Protein: 0.85 g per lb of goal weight (keeps muscle while cutting).
// Fat: 0.3 g per lb of goal weight. Carbs: whatever calories are left.

export const ACTIVITY = [
  { id: 'sedentary', label: 'Mostly sitting, little exercise', factor: 1.2 },
  { id: 'light', label: 'Desk job + 1–3 workouts a week', factor: 1.375 },
  { id: 'moderate', label: 'Desk job + 4–5 workouts a week', factor: 1.5 },
  { id: 'active', label: 'Active job or hard training most days', factor: 1.65 },
  { id: 'very', label: 'Physical job + daily training', factor: 1.8 },
];

const KCAL_PER_LB = 3500;
const MAX_DEFICIT = 1000;

const roundTo = (n, step) => Math.round(n / step) * step;

export function bmr({ sex, weightLb, heightIn, age }) {
  const kg = weightLb * 0.45359237;
  const cm = heightIn * 2.54;
  return 10 * kg + 6.25 * cm - 5 * age + (sex === 'female' ? -161 : 5);
}

export function isProfileComplete(p) {
  return !!p && ['age', 'heightIn', 'weightLb', 'goalLb'].every((k) => Number(p[k]) > 0) && !!p.goalDate;
}

export function calcTargets(p, now = new Date()) {
  const rest = bmr(p);
  const factor = (ACTIVITY.find((a) => a.id === p.activity) || ACTIVITY[2]).factor;
  const tdee = rest * factor;

  const toLose = Math.max(0, p.weightLb - p.goalLb);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [gy, gm, gd] = p.goalDate.split('-').map(Number);
  const days = Math.max(7, (new Date(gy, gm - 1, gd) - today) / 86400000);
  const weeks = days / 7;

  const neededRate = toLose / weeks; // lb per week
  const maxRate = p.weightLb * 0.01;
  const wantRate = Math.min(neededRate, maxRate);
  const deficit = Math.min((wantRate * KCAL_PER_LB) / 7, MAX_DEFICIT);

  const floor = Math.max(rest, p.sex === 'female' ? 1200 : 1500);
  const calories = roundTo(Math.max(tdee - deficit, floor), 50);

  const base = p.goalLb > 0 ? p.goalLb : p.weightLb;
  const protein = roundTo(0.85 * base, 5);
  const fat = roundTo(0.3 * base, 5);
  const carbs = Math.max(0, roundTo((calories - protein * 4 - fat * 9) / 4, 5));

  const plannedRate = Math.max(0, ((tdee - calories) * 7) / KCAL_PER_LB);
  const weeksAtPlan = plannedRate > 0 ? toLose / plannedRate : Infinity;
  const eta = Number.isFinite(weeksAtPlan) ? new Date(today.getTime() + weeksAtPlan * 7 * 86400000) : null;

  return {
    bmr: Math.round(rest),
    tdee: Math.round(tdee),
    calories, protein, fat, carbs,
    neededRate, plannedRate, weeks, eta,
    onPace: plannedRate >= neededRate - 0.05,
  };
}
