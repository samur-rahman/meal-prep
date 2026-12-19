// Meal Prep — screens, navigation and actions.
import { db, kv, dateKey, addDays, parseDateKey, uid, exportAll, importAll, requestPersistence } from './storage.js';
import { ACTIVITY, calcTargets, isProfileComplete } from './macros.js';
import { MEALS, totals, status, wouldGoOver, overText, defaultMealFor, weekSummary, summaryText, fmt } from './budget.js';
import * as notifs from './notify.js';
import { parseMeasure } from './parser.js';
import { attachLookup } from './lookup.js';
import { listMeals, getMeal, newMeal, roundPer, saveMeal, deleteMeal, useServings, restock, leftText } from './mymeals.js';
import { listRecipes, getRecipe, blankRecipe, recipeTotals, saveRecipe, deleteRecipe, toggleShop, groceryItems } from './recipes.js';
import { aggregate } from './planner.js';
import { $, esc, toast, openModal, closeModal, dismissModal, choose, ring, macroBar, barChart, lineChart } from './ui.js';

const view = $('#view');
const state = {
  profile: null,
  targets: null,
  route: { name: 'today', arg: null },
  draft: null,       // recipe being edited
  installEvent: null,
};
let renderToken = 0;

const TITLES = {
  today: 'Today', recipes: 'My recipes', 'recipe-edit': 'Recipe', plan: 'This week',
  grocery: 'Grocery list', progress: 'Progress', profile: 'Profile & settings',
};
const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const DEFAULT_PROFILE = {
  sex: 'male', age: 28, heightIn: 71, weightLb: 245, goalLb: 225, goalDate: '2027-02-12', activity: 'moderate',
};

// ---------- startup ----------

// Your own targets, used instead of the calculated ones when "Use my own targets" is on.
const DEFAULT_CUSTOM = { enabled: false, calories: 1900, protein: 130, carbs: 210, fat: 60 };

async function loadProfile() {
  state.profile = await kv.get('profile');
  const computed = isProfileComplete(state.profile) ? calcTargets(state.profile) : null;
  const custom = await kv.get('customTargets', DEFAULT_CUSTOM);
  state.custom = custom;
  if (custom.enabled) {
    const t = { calories: custom.calories, protein: custom.protein, carbs: custom.carbs, fat: custom.fat, custom: true };
    if (computed) {
      t.tdee = computed.tdee;
      t.plannedRate = Math.max(0, ((computed.tdee - custom.calories) * 7) / 3500);
    }
    state.targets = t;
  } else {
    state.targets = computed;
  }
}

async function settings() {
  return {
    nearAt: Number(await kv.get('nearAt', 0.9)),
    summaryTime: await kv.get('summaryTime', '20:00'),
    usdaKey: await kv.get('usdaKey', ''),
  };
}

function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

async function start() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker failed', e));
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.installEvent = e;
    if (['today', 'profile'].includes(state.route.name)) route();
  });
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') dismissModal(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.route.name === 'today') route();
  });
  window.addEventListener('hashchange', route);
  view.addEventListener('click', onClick);
  view.addEventListener('submit', onSubmit);
  view.addEventListener('change', onChange);
  view.addEventListener('input', (e) => { if (e.target.closest('form[data-form="targets"]')) updateTargetsCheck(); });
  await loadProfile();
  requestPersistence();
  if (!location.hash) location.replace(state.targets ? '#today' : '#profile');
  route();
}

async function route() {
  const [name = 'today', arg = null] = location.hash.slice(1).split('/');
  state.route = { name, arg };
  const tab = name === 'recipe-edit' ? 'recipes' : name === 'grocery' ? 'plan' : name;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  $('#title').textContent = TITLES[name] || 'Meal Prep';
  const token = ++renderToken;
  const screens = { today, recipes, 'recipe-edit': recipeEditor, plan, grocery, progress, profile };
  try {
    const html = await (screens[name] || today)(arg);
    if (token !== renderToken) return;
    view.innerHTML = html;
    if (name === 'profile') updateTargetsCheck();
    window.scrollTo(0, 0);
  } catch (err) {
    console.error(err);
    if (token === renderToken) view.innerHTML = `<div class="banner red">${esc(err.message || err)}</div>`;
  }
}

function rerender() {
  const y = window.scrollY;
  return route().then(() => window.scrollTo(0, y));
}

// ---------- shared data helpers ----------

async function entriesFor(date) {
  return (await db.byIndex('log', 'date', date)).sort((a, b) => a.createdAt - b.createdAt);
}

async function lastNDays(n, end = dateKey()) {
  const startDate = addDays(end, -(n - 1));
  const all = await db.all('log');
  const byDate = {};
  for (const e of all) if (e.date >= startDate && e.date <= end) (byDate[e.date] ||= []).push(e);
  return Array.from({ length: n }, (_, i) => {
    const d = addDays(startDate, i);
    return { date: d, ...totals(byDate[d] || []) };
  });
}

function prettyDate(key) {
  const today = dateKey();
  if (key === today) return 'Today';
  if (key === addDays(today, -1)) return 'Yesterday';
  return parseDateKey(key).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ---------- Today ----------

async function today(arg) {
  const date = arg && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : dateKey();
  const isToday = date === dateKey();
  const T = state.targets;
  if (!T) {
    return `<div class="card"><h2 style="margin-top:0">Welcome</h2>
      <p>Enter your stats first so the app can work out your daily calorie and macro targets.</p>
      <a class="btn block" href="#profile">Set up my targets</a></div>`;
  }
  const s = await settings();
  const entries = await entriesFor(date);
  const t = totals(entries);
  const st = status(t.calories, T.calories, s.nearAt);
  const week = weekSummary(await lastNDays(7, date), T.calories, T.protein);

  let banners = '';
  if (!isInstalled()) {
    if (state.installEvent) {
      banners += `<div class="banner info spread"><span>Install the app to get alerts on your phone.</span>
        <button class="small" data-action="install">Install</button></div>`;
    } else if (!(await kv.get('installHintHidden', false))) {
      banners += `<div class="banner info"><b>Install for alerts:</b> in Chrome tap ⋮ then <b>Add to Home screen</b> (or <b>Install app</b>).
        Notifications only work from the installed app.
        <div style="margin-top:8px"><button class="small secondary" data-action="hide-install">Got it</button></div></div>`;
    }
  }
  if (notifs.permission() === 'default') {
    banners += `<div class="banner info spread"><span>Get a notification when you go over your target.</span>
      <button class="small" data-action="enable-notif">Allow</button></div>`;
  }
  if (st === 'over') banners += `<div class="banner red">${esc(overText(t.calories, T.calories))}</div>`;
  else if (st === 'near') banners += `<div class="banner amber">${fmt(T.calories - t.calories)} kcal left today — you're close to your target.</div>`;
  if (week.warn) {
    banners += `<div class="banner red">You've gone over on ${week.overDays} of the last 7 days. Your weekly average is ${fmt(week.avg)} kcal against a ${fmt(T.calories)} target.</div>`;
  }

  if (isToday) {
    const yesterday = addDays(date, -1);
    if ((await kv.get('recapSeen')) !== date) {
      const yt = totals(await entriesFor(yesterday));
      if (yt.calories > 0) {
        banners += `<div class="card flat"><div class="spread"><h3>Yesterday</h3>
          <button class="ghost small" data-action="hide-recap">Dismiss</button></div>
          <p>${esc(summaryText(yt, T))}</p></div>`;
      }
    }
    if (nowHHMM() >= s.summaryTime && entries.length) {
      banners += `<div class="card flat"><h3>Today's summary</h3><p>${esc(summaryText(t, T))}</p></div>`;
    }
  }

  const groups = MEALS.map((m) => {
    const items = entries.filter((e) => e.meal === m);
    const sub = totals(items).calories;
    return `<div class="meal-group">
      <div class="spread"><h3>${MEAL_LABEL[m]}${items.length ? ` · ${fmt(sub)} kcal` : ''}</h3>
        <button class="ghost small" data-action="add-food" data-meal="${m}">+ Add</button></div>
      ${items.map((e) => `<div class="entry">
        <div class="grow"><div>${esc(e.name)}${e.servings && e.servings !== 1 ? ` <span class="muted small">× ${e.servings}</span>` : ''}</div>
          <div class="muted small">P ${fmt(e.protein)} g · C ${fmt(e.carbs)} g · F ${fmt(e.fat)} g</div></div>
        <div class="kcal">${fmt(e.calories)}</div>
        <button class="danger" data-action="del-entry" data-id="${e.id}" aria-label="Remove ${esc(e.name)}">✕</button>
      </div>`).join('')}
    </div>`;
  }).join('');

  return `
    <div class="daynav">
      <button data-action="day" data-date="${addDays(date, -1)}" aria-label="Previous day">◀</button>
      <b>${prettyDate(date)}</b>
      <button data-action="day" data-date="${addDays(date, 1)}" ${isToday ? 'disabled' : ''} aria-label="Next day">▶</button>
    </div>
    ${banners}
    <div class="card">
      <div class="ringwrap">
        ${ring(t.calories, T.calories, st)}
        <div class="grow">
          <div class="muted small">Eaten</div>
          <div class="big st-${st}" style="stroke:none">${fmt(t.calories)}</div>
          <div class="muted small">of ${fmt(T.calories)} kcal target</div>
        </div>
      </div>
      <div style="margin-top:14px">
        ${macroBar('Protein', t.protein, T.protein, 'var(--protein)')}
        ${macroBar('Carbs', t.carbs, T.carbs, 'var(--carbs)')}
        ${macroBar('Fat', t.fat, T.fat, 'var(--fat)')}
      </div>
    </div>
    <button class="block" data-action="add-food">+ Log food</button>
    ${await myMealsCard(date)}
    <div class="card">${groups}</div>`;
}

async function myMealsCard() {
  const mine = await listMeals();
  if (!mine.length) return '';
  return `<div class="card">
    <div class="spread"><h3>My meal prep</h3><a class="small" href="#plan">Manage</a></div>
    ${mine.map((m) => `<div class="entry">
      <div class="grow"><div>${esc(m.name)}</div>
        <div class="muted small">${m.meal ? `${MEAL_LABEL[m.meal]} · ` : ''}${fmt(m.per.calories)} kcal · ${fmt(m.per.protein)} g protein${m.batch ? ` · ${leftText(m)}` : ''}</div></div>
      <button class="small" data-action="log-mine" data-id="${esc(m.id)}">Log</button>
    </div>`).join('')}
  </div>`;
}

async function recentFoods() {
  const all = await db.all('log');
  all.sort((a, b) => b.createdAt - a.createdAt);
  const seen = new Set(); const out = [];
  for (const e of all) {
    const k = e.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const sv = e.servings || 1;
    out.push({ name: e.name, calories: e.calories / sv, protein: e.protein / sv, carbs: e.carbs / sv, fat: e.fat / sv });
    if (out.length >= 8) break;
  }
  return out;
}

// prefill: { name, calories, protein, carbs, fat } per serving
async function openAddFood({ meal, prefill, date } = {}) {
  const day = date || (state.route.name === 'today' && state.route.arg) || dateKey();
  const recents = prefill ? [] : await recentFoods();
  const mine = prefill ? [] : await listMeals();
  let chosenMine = null;
  const p = prefill || {};
  const num = (v) => (v == null ? '' : Math.round(v));
  const sheet = openModal(`
    <h2>Log food</h2>
    ${mine.length ? `<label>My meals</label><div class="chips">${mine.map((m, i) => `<button type="button" class="chip" data-mine="${i}">${esc(m.name)}</button>`).join('')}</div>` : ''}
    ${recents.length ? `<label>Recent</label><div class="chips">${recents.map((r, i) => `<button type="button" class="chip" data-recent="${i}">${esc(r.name)}</button>`).join('')}</div>` : ''}
    <form id="food-form">
      <label for="f-name">What did you eat?</label>
      <input id="f-name" name="name" required autocomplete="off" value="${esc(p.name || '')}" placeholder="e.g. 2 eggs, 150 g chicken breast">
      <div id="f-lookup"></div>
      <div id="f-amount" hidden></div>
      <div class="grid2">
        <div><label for="f-meal">Meal</label>
          <select id="f-meal" name="meal">${MEALS.map((m) => `<option value="${m}" ${m === (meal || defaultMealFor()) ? 'selected' : ''}>${MEAL_LABEL[m]}</option>`).join('')}</select></div>
        <div><label for="f-serv">Servings</label>
          <input id="f-serv" name="servings" type="number" inputmode="decimal" min="0.25" step="0.25" value="1"></div>
      </div>
      <p class="muted small" style="margin-top:12px">Amounts for one serving:</p>
      <div class="grid4">
        <div><label for="f-cal">kcal</label><input id="f-cal" name="calories" type="number" inputmode="decimal" min="0" required value="${num(p.calories)}"></div>
        <div><label for="f-p">Protein</label><input id="f-p" name="protein" type="number" inputmode="decimal" min="0" value="${num(p.protein)}"></div>
        <div><label for="f-c">Carbs</label><input id="f-c" name="carbs" type="number" inputmode="decimal" min="0" value="${num(p.carbs)}"></div>
        <div><label for="f-f">Fat</label><input id="f-f" name="fat" type="number" inputmode="decimal" min="0" value="${num(p.fat)}"></div>
      </div>
      <p class="muted small" id="f-total"></p>
      <div id="f-save-row"><label style="display:flex;align-items:center;gap:10px;color:var(--text);margin-top:12px">
        <input type="checkbox" name="saveMine" style="width:22px;height:22px;flex:none;accent-color:var(--brand)" ${p.saveMine ? 'checked' : ''}>
        <span>Save to <b>My meals</b> for one-tap logging</span></label></div>
      <div id="f-batch" ${p.saveMine ? '' : 'hidden'}>
        <label for="f-batch-n">Servings in this batch (optional, to count down what's left)</label>
        <input id="f-batch-n" name="batch" type="number" inputmode="numeric" min="1" placeholder="e.g. 10" value="${esc(p.batch || '')}">
      </div>
      <div class="actions">
        <button type="button" class="secondary" id="f-cancel">Cancel</button>
        <button type="submit">Log it</button>
      </div>
    </form>`);
  const form = sheet.querySelector('#food-form');
  const updateTotal = () => {
    const sv = Number(form.servings.value) || 1;
    const cal = (Number(form.calories.value) || 0) * sv;
    form.querySelector('#f-total').textContent = cal ? `Total: ${fmt(cal)} kcal` : '';
  };
  form.addEventListener('input', updateTotal);
  updateTotal();
  const foodLookup = prefill ? { reset: () => {} } : await attachLookup(sheet, form);
  form.saveMine.addEventListener('change', () => { sheet.querySelector('#f-batch').hidden = !form.saveMine.checked; });
  sheet.querySelectorAll('[data-mine]').forEach((b) => {
    b.onclick = () => {
      foodLookup.reset();
      chosenMine = mine[Number(b.dataset.mine)];
      form.name.value = chosenMine.name;
      for (const k of ['calories', 'protein', 'carbs', 'fat']) form[k].value = Math.round(chosenMine.per[k]);
      form.servings.value = 1;
      form.saveMine.checked = false;
      sheet.querySelector('#f-save-row').hidden = true;
      sheet.querySelector('#f-batch').hidden = true;
      form.dispatchEvent(new Event('input'));
    };
  });
  sheet.querySelectorAll('[data-recent]').forEach((b) => {
    b.onclick = () => {
      foodLookup.reset();
      const r = recents[Number(b.dataset.recent)];
      form.name.value = r.name;
      form.calories.value = Math.round(r.calories);
      form.protein.value = Math.round(r.protein);
      form.carbs.value = Math.round(r.carbs);
      form.fat.value = Math.round(r.fat);
      updateTotal();
    };
  });
  sheet.querySelector('#f-cancel').onclick = closeModal;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const sv = Number(form.servings.value) || 1;
    const per = (k) => (Number(form[k].value) || 0) * sv;
    const entry = {
      date: day, meal: form.meal.value, name: form.name.value.trim(), servings: sv,
      calories: per('calories'), protein: per('protein'), carbs: per('carbs'), fat: per('fat'),
    };
    if (chosenMine && chosenMine.name === entry.name) entry.myMealId = chosenMine.id;
    if (form.saveMine.checked) {
      const one = (k) => Number(form[k].value) || 0;
      const m = await saveMeal(newMeal({
        name: entry.name,
        per: { calories: one('calories'), protein: one('protein'), carbs: one('carbs'), fat: one('fat') },
        batch: form.batch.value,
      }));
      entry.myMealId = m.id;
      toast(`Saved ${m.name} to My meals`);
    }
    closeModal();
    if (await logEntry(entry)) {
      if (entry.myMealId) await useServings(entry.myMealId, entry.servings);
      if (['today', 'plan'].includes(state.route.name)) rerender();
    }
  };
  setTimeout(() => (prefill ? form.servings : form.name).focus(), 50);
}

async function logEntry(entry) {
  const T = state.targets;
  const before = totals(await entriesFor(entry.date)).calories;
  if (T && wouldGoOver(before, entry.calories, T.calories)) {
    const after = before + entry.calories;
    const half = before + entry.calories / 2;
    const choice = await choose('This puts you over your target', `
      <p>Logging <b>${esc(entry.name)}</b> (${fmt(entry.calories)} kcal) takes you to
      <b>${fmt(after)}</b> of ${fmt(T.calories)} kcal, which is <b>${fmt(after - T.calories)} over</b>.</p>
      <p class="muted">Half a portion would put you at ${fmt(half)} kcal${half <= T.calories ? ', still within target' : ''}.</p>`, [
      { label: 'Log it anyway', value: 'full' },
      { label: 'Log half a portion', value: 'half', kind: 'secondary' },
      { label: 'Cancel', value: null, kind: 'ghost' },
    ]);
    if (!choice) return false;
    if (choice === 'half') {
      for (const k of ['servings', 'calories', 'protein', 'carbs', 'fat']) entry[k] /= 2;
    }
  }
  entry.id = uid();
  entry.createdAt = Date.now();
  await db.put('log', entry);
  const after = before + entry.calories;
  if (T && after > T.calories && entry.date === dateKey()) {
    await notifs.notify('Over your calorie target', overText(after, T.calories), `over-${entry.date}`);
  }
  toast(`Logged ${entry.name}`);
  return true;
}

// ---------- My recipes ----------

async function recipes() {
  const list = await listRecipes();
  const T = state.targets;
  const shopCount = list.filter((r) => r.shop).length;
  return `
    <button class="block" data-action="new-recipe">+ New recipe</button>
    ${shopCount ? `<a class="btn secondary block" style="margin-top:10px" href="#grocery">Shopping list (${shopCount} recipe${shopCount > 1 ? 's' : ''})</a>` : ''}
    ${list.length ? list.map((r) => {
    const { perServing: ps } = recipeTotals(r);
    return `<div class="card">
        <a href="#recipe-edit/${esc(r.id)}" style="color:var(--text);text-decoration:none;display:block">
          <div class="spread"><b>${esc(r.name)}</b><span class="tag">${MEAL_LABEL[r.meal] || ''}</span></div>
          <div class="muted small">${r.servings} serving${r.servings > 1 ? 's' : ''} · ${r.ingredients.length} ingredient${r.ingredients.length === 1 ? '' : 's'}</div>
          <div class="small" style="margin-top:4px">Per serving: <b>${fmt(ps.calories)} kcal</b> · P ${fmt(ps.protein)} g · C ${fmt(ps.carbs)} g · F ${fmt(ps.fat)} g${T ? ` · ${Math.round((ps.calories / T.calories) * 100)}% of your day` : ''}</div>
        </a>
        <div class="row wrap" style="margin-top:10px;gap:6px">
          <a class="btn small secondary" href="#recipe-edit/${esc(r.id)}">Edit</a>
          <button class="small ${r.shop ? '' : 'secondary'}" data-action="shop-toggle" data-id="${esc(r.id)}">${r.shop ? '✓ On shopping list' : 'Add to shopping list'}</button>
        </div>
      </div>`;
  }).join('') : '<p class="empty">No recipes yet. Tap <b>+ New recipe</b>, add your ingredients, and the app works out the calories.</p>'}`;
}

async function recipeEditor(id) {
  if (!state.draft || state.draft.id !== id) {
    const existing = id ? await getRecipe(id) : null;
    if (!existing) return '<p class="empty">Recipe not found. <a href="#recipes">Back to My recipes</a></p>';
    state.draft = structuredClone(existing);
  }
  const d = state.draft;
  const T = state.targets;
  const { total, perServing: ps } = recipeTotals(d);
  const manualCount = d.ingredients.filter((i) => i.manual).length;
  return `
    <div class="card">
      <label for="r-name" style="margin-top:0">Recipe name</label>
      <input id="r-name" data-draft="name" value="${esc(d.name)}" placeholder="e.g. Beef keema">
      <div class="grid2">
        <div><label for="r-meal">Save as</label>
          <select id="r-meal" data-draft="meal">${MEALS.map((m) => `<option value="${m}" ${m === d.meal ? 'selected' : ''}>${MEAL_LABEL[m]}</option>`).join('')}</select></div>
        <div><label for="r-serv">Servings this makes</label>
          <input id="r-serv" data-draft="servings" type="number" inputmode="numeric" min="1" value="${esc(d.servings)}"></div>
      </div>
    </div>

    <div class="card">
      <div class="spread"><h3>Ingredients</h3><button class="small" data-action="add-ing">+ Add</button></div>
      ${d.ingredients.length ? d.ingredients.map((ing) => `<div class="ing">
        <div class="grow"><div>${esc(ing.manual ? ing.name : [ing.amount, ing.shopName].filter(Boolean).join(' ') || ing.name)}</div>
          <div class="muted small">${ing.manual ? '<span class="tag">entered by hand</span>' : esc(ing.description || '')}${ing.grams ? ` · ${fmt(ing.grams)} g` : ''}</div></div>
        <div class="qty"><b style="color:var(--text)">${fmt(ing.calories)} kcal</b><div class="small">P ${fmt(ing.protein)} g</div>
          <div class="row" style="gap:0;justify-content:flex-end">
            <button class="ghost small" data-action="edit-ing" data-id="${esc(ing.id)}">Edit</button>
            <button class="danger small" data-action="del-ing" data-id="${esc(ing.id)}" aria-label="Remove ${esc(ing.name)}">✕</button></div></div>
      </div>`).join('') : '<p class="muted small" style="margin-top:8px">Add each ingredient with its amount, like "500 g ground beef" or "2 cups cooked rice". The calories fill in from USDA, or you can type them in.</p>'}
    </div>

    <div class="card">
      <h3>Calories &amp; macros per serving</h3>
      <div class="macro-tiles" style="margin-top:10px">
        <div><b>${fmt(ps.calories)}</b><span class="small muted">kcal</span></div>
        <div><b>${fmt(ps.protein)}g</b><span class="small muted">protein</span></div>
        <div><b>${fmt(ps.carbs)}g</b><span class="small muted">carbs</span></div>
        <div><b>${fmt(ps.fat)}g</b><span class="small muted">fat</span></div>
      </div>
      <p class="small" style="margin-top:10px">Whole batch: ${fmt(total.calories)} kcal · P ${fmt(total.protein)} g · C ${fmt(total.carbs)} g · F ${fmt(total.fat)} g.
        ${T && ps.calories ? ` One serving is ${Math.round((ps.calories / T.calories) * 100)}% of your daily calories and ${Math.round((ps.protein / T.protein) * 100)}% of your protein.` : ''}</p>
      ${manualCount ? `<p class="muted small">${manualCount} ingredient${manualCount > 1 ? 's' : ''} entered by hand.</p>` : ''}
    </div>

    <label for="r-notes">Notes (optional)</label>
    <textarea id="r-notes" data-draft="notes" rows="3" placeholder="Method, cooking tips…">${esc(d.notes || '')}</textarea>

    <div class="row" style="margin-top:14px">
      <button class="grow" data-action="save-recipe">Save recipe</button>
      <button class="secondary" data-action="cancel-recipe">Cancel</button>
    </div>
    <p class="muted small">Saving adds it to <b>My meals</b> as ${MEAL_LABEL[d.meal]}, so you can log a serving with one tap on Today.</p>
    ${d.isNew ? '' : '<button class="danger" data-action="del-recipe" style="margin-top:6px">Delete recipe</button>'}`;
}

async function openIngredient(existing) {
  const v = existing || {};
  const num = (x) => (x == null || x === '' ? '' : Math.round(x));
  const sheet = openModal(`
    <h2>${existing ? 'Edit ingredient' : 'Add ingredient'}</h2>
    <form id="food-form">
      <label for="f-name">Ingredient and amount</label>
      <input id="f-name" name="name" required autocomplete="off" value="${esc(v.name || '')}" placeholder="e.g. 500 g ground beef">
      <div id="f-lookup"></div>
      <div id="f-amount" hidden></div>
      <input type="hidden" name="servings" value="1">
      <p class="muted small" style="margin-top:12px">Calories and macros for this amount. They fill in when you pick a match, or type them in yourself:</p>
      <div class="grid4">
        <div><label for="f-cal">kcal</label><input id="f-cal" name="calories" type="number" inputmode="decimal" min="0" step="any" required value="${num(v.calories)}"></div>
        <div><label for="f-p">Protein</label><input id="f-p" name="protein" type="number" inputmode="decimal" min="0" step="any" value="${num(v.protein)}"></div>
        <div><label for="f-c">Carbs</label><input id="f-c" name="carbs" type="number" inputmode="decimal" min="0" step="any" value="${num(v.carbs)}"></div>
        <div><label for="f-f">Fat</label><input id="f-f" name="fat" type="number" inputmode="decimal" min="0" step="any" value="${num(v.fat)}"></div>
      </div>
      <div class="actions">
        <button type="button" class="secondary" id="f-cancel">Cancel</button>
        <button type="submit">${existing ? 'Save' : 'Add'}</button>
      </div>
    </form>`);
  const form = sheet.querySelector('#food-form');
  if (existing && !existing.manual) {
    form.dataset.picked = JSON.stringify({
      fdcId: existing.fdcId, description: existing.description, grams: existing.grams,
      amount: existing.amount, query: existing.shopName,
    });
  }
  await attachLookup(sheet, form);
  sheet.querySelector('#f-cancel').onclick = closeModal;
  form.onsubmit = (e) => {
    e.preventDefault();
    const picked = form.dataset.picked ? JSON.parse(form.dataset.picked) : null;
    const name = form.name.value.trim();
    const n = (k) => Number(form[k].value) || 0;
    let ing;
    if (picked) {
      ing = {
        name, shopName: picked.query || name, amount: picked.amount || '', grams: picked.grams,
        fdcId: picked.fdcId, description: picked.description, manual: false,
      };
    } else {
      const pm = parseMeasure(name);
      ing = {
        name,
        shopName: pm.qty != null ? (pm.rest || name) : name,
        amount: pm.qty != null ? [pm.qty, pm.unit].filter(Boolean).join(' ') : '',
        grams: null, fdcId: null, description: '', manual: true,
      };
    }
    Object.assign(ing, { calories: n('calories'), protein: n('protein'), carbs: n('carbs'), fat: n('fat') });
    const list = state.draft.ingredients;
    if (existing) {
      ing.id = existing.id;
      list[list.findIndex((x) => x.id === existing.id)] = ing;
    } else {
      ing.id = uid();
      list.push(ing);
    }
    closeModal();
    rerender();
  };
  setTimeout(() => form.name.focus(), 50);
}

// ---------- This week & shopping list ----------

async function plan() {
  const shop = (await listRecipes()).filter((r) => r.shop);
  return `
    ${await myMealsManage()}
    <div class="card">
      <h3>Shopping list</h3>
      ${shop.length ? `<p class="small">${shop.map((r) => esc(r.name)).join(', ')}</p>
        <a class="btn block" href="#grocery" style="margin-top:8px">Open shopping list</a>`
    : '<p class="muted small">On <a href="#recipes">My recipes</a>, tap <b>Add to shopping list</b> on the recipes you\'re cooking this week.</p>'}
    </div>`;
}

async function grocery() {
  const shop = (await listRecipes()).filter((r) => r.shop);
  if (!shop.length) return '<p class="empty">No recipes on your shopping list. On <a href="#recipes">My recipes</a>, tap <b>Add to shopping list</b>.</p>';
  const sections = aggregate(groceryItems(shop));
  const checked = await kv.get('groceryChecked', {});
  state.groceryText = sections.map((sec) => `${sec.section}\n${sec.items.map((i) => `- ${i.name}${i.amounts.length ? `: ${i.amounts.join(' + ')}` : ''}`).join('\n')}`).join('\n\n');
  return `
    <p class="muted small">Everything for ${shop.map((r) => `${esc(r.name)} (${r.servings} servings)`).join(', ')}.</p>
    <div class="row" style="margin:10px 0"><button class="secondary small" data-action="groc-copy">Copy list</button>
      <button class="secondary small" data-action="groc-uncheck">Uncheck all</button></div>
    ${sections.map((sec) => `<div class="card"><h3>${esc(sec.section)}</h3>
      ${sec.items.map((i) => `<label class="check ${checked[i.key] ? 'done' : ''}" style="margin:0;color:var(--text);font-size:1rem">
        <input type="checkbox" data-groc="${esc(i.key)}" ${checked[i.key] ? 'checked' : ''}>
        <span class="grow">${esc(i.name)}</span><span class="muted small" style="text-align:right">${esc(i.amounts.join(' + '))}</span>
      </label>`).join('')}</div>`).join('')}`;
}

// ---------- Progress ----------

async function progress() {
  const T = state.targets;
  const weights = (await db.all('weights')).sort((a, b) => a.date.localeCompare(b.date));
  const days = await lastNDays(7);
  const week = T ? weekSummary(days, T.calories, T.protein) : null;
  const p = state.profile;

  let rateText = '';
  if (weights.length >= 2) {
    const last = weights[weights.length - 1];
    const cutoff = addDays(last.date, -14);
    const ref = weights.find((w) => w.date >= cutoff) || weights[0];
    const spanDays = (parseDateKey(last.date) - parseDateKey(ref.date)) / 86400000;
    if (spanDays >= 6) {
      const rate = ((ref.lb - last.lb) / spanDays) * 7;
      rateText = `<p>Recent pace: <b>${rate >= 0 ? `${rate.toFixed(1)} lb/week lost` : `${(-rate).toFixed(1)} lb/week gained`}</b>${T ? ` (plan aims for ${T.plannedRate.toFixed(1)}).` : '.'}</p>`;
    }
  }
  const first = weights[0];
  const last = weights[weights.length - 1];

  return `
    <div class="card">
      <h3>Weight</h3>
      <form data-form="weight" class="row" style="margin-top:10px">
        <input name="lb" type="number" inputmode="decimal" step="0.1" min="50" placeholder="Today's weight (lb)" class="grow" required>
        <button type="submit">Log</button>
      </form>
      ${last ? `<p style="margin-top:12px">Now <b>${last.lb} lb</b>${first && first.date !== last.date ? ` · ${(first.lb - last.lb).toFixed(1)} lb down since ${prettyDate(first.date)}` : ''}${p ? ` · ${Math.max(0, last.lb - p.goalLb).toFixed(1)} lb to go` : ''}</p>` : ''}
      ${rateText}
      ${lineChart(weights.slice(-30), p?.goalLb)}
      ${weights.length ? `<details style="margin-top:8px"><summary class="muted small">All entries</summary>
        ${weights.slice().reverse().map((w) => `<div class="entry"><span class="grow">${prettyDate(w.date)}</span><b>${w.lb} lb</b>
          <button class="danger" data-action="weight-del" data-date="${w.date}" aria-label="Delete">✕</button></div>`).join('')}</details>` : ''}
    </div>
    ${T ? `<div class="card">
      <h3>Last 7 days</h3>
      ${barChart(days.map((d) => ({ label: parseDateKey(d.date).toLocaleDateString('en-US', { weekday: 'narrow' }), value: d.calories })), T.calories)}
      ${week.daysLogged ? `<p>Average <b>${fmt(week.avg)} kcal</b> on ${week.daysLogged} logged day${week.daysLogged > 1 ? 's' : ''}
        (${week.avgVsTarget > 0 ? `${fmt(week.avgVsTarget)} over` : `${fmt(-week.avgVsTarget)} under`} target) · over on ${week.overDays} day${week.overDays === 1 ? '' : 's'}.</p>
        <p>Average protein <b>${fmt(week.proteinAvg)} g</b> of ${fmt(T.protein)} g.</p>` : '<p class="muted">No meals logged this week yet.</p>'}
      ${week.warn ? '<div class="banner red">Over target on most days this week. The weekly average is what decides your progress, so aim to come in under for the next few days.</div>' : ''}
      ${week.proteinLow ? '<div class="banner amber">Protein is running low. Hitting your protein target is what protects muscle while you cut.</div>' : ''}
    </div>` : ''}`;
}

// ---------- Profile & settings ----------

async function profile() {
  const p = state.profile || DEFAULT_PROFILE;
  const T = state.targets;
  const s = await settings();
  const perm = notifs.permission();
  const ft = Math.floor(p.heightIn / 12); const inch = Math.round(p.heightIn - ft * 12);
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const etaText = T?.eta ? T.eta.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';

  return `
    ${T ? `<div class="card">
      <h3>Your daily targets</h3>
      <div class="macro-tiles" style="margin-top:10px">
        <div><b>${fmt(T.calories)}</b><span class="small muted">kcal</span></div>
        <div><b>${T.protein}g</b><span class="small muted">protein</span></div>
        <div><b>${T.carbs}g</b><span class="small muted">carbs</span></div>
        <div><b>${T.fat}g</b><span class="small muted">fat</span></div>
      </div>
      ${T.custom ? `<p class="small" style="margin-top:10px">Using <b>your own targets</b>.${T.tdee ? ` Maintenance is about ${fmt(T.tdee)} kcal a day, so ${fmt(T.calories)} kcal aims for about <b>${T.plannedRate.toFixed(1)} lb a week</b>.` : ''}</p>`
    : `<p class="small" style="margin-top:10px">Maintenance is about ${fmt(T.tdee)} kcal a day. These targets aim for about <b>${T.plannedRate.toFixed(1)} lb a week</b>.</p>`}
      ${!T.custom && !T.onPace && T.neededRate > 0 ? `<p class="small" style="color:var(--amber)">Your goal date needs ${T.neededRate.toFixed(1)} lb a week. To protect muscle and keep your lifts strong, the deficit is capped at 1,000 kcal a day or about 1% of body weight a week, so expect to reach ${p.goalLb} lb around ${etaText}.</p>` : ''}
      <p class="muted small">${T.custom ? 'Change them under My own targets below.' : 'Targets update when you log a new weight.'}</p>
    </div>` : '<div class="banner info">Fill in your stats and tap <b>Save</b> to get your daily targets.</div>'}

    <form data-form="targets" class="card">
      <h3>My own targets</h3>
      <p class="muted small">Turn this on to use your own daily numbers instead of the calculated ones. Carbs can be left blank to fill the calories that are left.</p>
      <label style="display:flex;align-items:center;gap:10px;color:var(--text);margin-top:10px">
        <input type="checkbox" name="enabled" style="width:22px;height:22px;flex:none;accent-color:var(--brand)" ${state.custom?.enabled ? 'checked' : ''}>
        <span>Use my own targets</span></label>
      <div class="grid4">
        <div><label for="t-cal">kcal</label><input id="t-cal" name="calories" type="number" inputmode="numeric" min="1000" max="6000" required value="${esc(state.custom?.calories ?? 1900)}"></div>
        <div><label for="t-p">Protein</label><input id="t-p" name="protein" type="number" inputmode="numeric" min="0" required value="${esc(state.custom?.protein ?? 130)}"></div>
        <div><label for="t-c">Carbs</label><input id="t-c" name="carbs" type="number" inputmode="numeric" min="0" placeholder="auto" value="${esc(state.custom?.carbs ?? 210)}"></div>
        <div><label for="t-f">Fat</label><input id="t-f" name="fat" type="number" inputmode="numeric" min="0" required value="${esc(state.custom?.fat ?? 60)}"></div>
      </div>
      <p class="muted small" id="t-check"></p>
      <button type="submit" class="block" style="margin-top:10px">Save targets</button>
    </form>

    <form data-form="profile" class="card">
      <h3>Your stats</h3>
      <div class="grid2">
        <div><label for="p-sex">Sex</label><select id="p-sex" name="sex">
          <option value="male" ${p.sex === 'male' ? 'selected' : ''}>Male</option>
          <option value="female" ${p.sex === 'female' ? 'selected' : ''}>Female</option></select></div>
        <div><label for="p-age">Age</label><input id="p-age" name="age" type="number" inputmode="numeric" min="14" max="100" value="${p.age}" required></div>
        <div><label for="p-ft">Height (ft)</label><input id="p-ft" name="ft" type="number" inputmode="numeric" min="3" max="8" value="${ft}" required></div>
        <div><label for="p-in">Height (in)</label><input id="p-in" name="inch" type="number" inputmode="numeric" min="0" max="11" value="${inch}" required></div>
        <div><label for="p-w">Weight (lb)</label><input id="p-w" name="weightLb" type="number" inputmode="decimal" step="0.1" value="${p.weightLb}" required></div>
        <div><label for="p-g">Goal weight (lb)</label><input id="p-g" name="goalLb" type="number" inputmode="decimal" step="0.1" value="${p.goalLb}" required></div>
      </div>
      <label for="p-date">Goal date</label><input id="p-date" name="goalDate" type="date" value="${p.goalDate}" required>
      <label for="p-act">Activity</label><select id="p-act" name="activity">
        ${ACTIVITY.map((a) => `<option value="${a.id}" ${a.id === p.activity ? 'selected' : ''}>${a.label}</option>`).join('')}</select>
      <button type="submit" class="block" style="margin-top:14px">Save</button>
    </form>

    <div class="card">
      <h3>Alerts</h3>
      <p class="small">Notifications: <b>${{ granted: 'on', denied: 'blocked', default: 'not set up', unsupported: 'not supported here' }[perm]}</b>
        ${isInstalled() ? '' : ' · <span style="color:var(--amber)">install the app to your home screen for alerts to work</span>'}</p>
      ${perm === 'denied' ? '<p class="muted small">Turn them back on in Android Settings > Apps > Meal Prep > Notifications.</p>' : ''}
      <div class="row wrap">
        ${perm === 'default' ? '<button class="small" data-action="enable-notif">Allow notifications</button>' : ''}
        ${perm === 'granted' ? '<button class="small secondary" data-action="test-notif">Send a test</button>' : ''}
        ${state.installEvent && !isInstalled() ? '<button class="small" data-action="install">Install app</button>' : ''}
      </div>
      <div class="grid2">
        <div><label for="s-near">Amber warning from</label><select id="s-near" data-setting="nearAt">
          ${[0.8, 0.85, 0.9, 0.95].map((v) => `<option value="${v}" ${v === s.nearAt ? 'selected' : ''}>${Math.round(v * 100)}% of target</option>`).join('')}</select></div>
        <div><label for="s-time">Daily summary after</label><input id="s-time" type="time" data-setting="summaryTime" value="${esc(s.summaryTime)}"></div>
      </div>
    </div>

    <form data-form="usda" class="card">
      <h3>USDA API key</h3>
      <p class="muted small">Needed for automatic calories. Get one free at <a href="https://fdc.nal.usda.gov/api-key-signup" target="_blank" rel="noopener">fdc.nal.usda.gov</a>. It's saved only on this phone.</p>
      <div class="row"><input name="key" class="grow" autocomplete="off" spellcheck="false" placeholder="Paste your key" value="${esc(s.usdaKey)}">
        <button type="submit">Save</button></div>
    </form>

    <div class="card">
      <h3>Backup</h3>
      <p class="muted small">Your data lives only on this phone${persisted ? ' (protected from automatic clean-up)' : ''}. Export a backup now and then.</p>
      <div class="row wrap">
        <button class="small" data-action="export">Export backup</button>
        <label class="btn secondary small" style="margin:0;color:var(--text)">Import backup<input type="file" accept="application/json,.json" data-import hidden></label>
        <button class="small ghost" data-action="clear-cache">Clear lookup cache</button>
      </div>
    </div>
    <p class="muted small center">Not medical advice. Check with a doctor before a big change in diet.</p>`;
}

// ---------- My meals ----------

async function myMealsManage() {
  const mine = await listMeals();
  return `<div class="card">
    <div class="spread"><h3>My meals</h3><button class="small secondary" data-action="new-mine">+ New</button></div>
    <p class="muted small">Your own meal prep with its numbers saved. Log a serving with one tap on the Today screen.</p>
    ${mine.length ? mine.map((m) => `<div class="entry">
      <div class="grow"><b>${esc(m.name)}</b> ${m.meal ? `<span class="tag">${MEAL_LABEL[m.meal]}</span>` : ''}
        <div class="muted small">Per serving: ${fmt(m.per.calories)} kcal · P ${fmt(m.per.protein)} g · C ${fmt(m.per.carbs)} g · F ${fmt(m.per.fat)} g</div>
        ${m.batch ? `<div class="small">${leftText(m)}</div>` : ''}
        <div class="row wrap" style="margin-top:6px;gap:6px">
          ${m.recipeId ? `<a class="btn small secondary" href="#recipe-edit/${esc(m.recipeId)}">Edit recipe</a>` : `<button class="small secondary" data-action="edit-mine" data-id="${esc(m.id)}">Edit</button>`}
          ${m.batch ? `<button class="small secondary" data-action="restock-mine" data-id="${esc(m.id)}">Cooked a new batch</button>` : ''}
          <button class="danger small" data-action="del-mine" data-id="${esc(m.id)}">Delete</button>
        </div></div>
    </div>`).join('') : '<p class="empty">No saved meals yet. Build one on <a href="#recipes">My recipes</a>, tick <b>Save to My meals</b> when you log food, or tap <b>+ New</b>.</p>'}
  </div>`;
}

function openEditMine(m) {
  const isNew = !m;
  const v = m || { name: '', per: { calories: '', protein: '', carbs: '', fat: '' }, batch: '', left: '' };
  const sheet = openModal(`
    <h2>${isNew ? 'New saved meal' : 'Edit saved meal'}</h2>
    <form id="mine-form">
      <label for="m-name">Name</label>
      <input id="m-name" name="name" required value="${esc(v.name)}" placeholder="e.g. Beef keema, rice and green beans">
      <label for="m-meal">Meal</label>
      <select id="m-meal" name="meal">${MEALS.map((x) => `<option value="${x}" ${x === (v.meal || 'lunch') ? 'selected' : ''}>${MEAL_LABEL[x]}</option>`).join('')}</select>
      <p class="muted small" style="margin-top:12px">Amounts for one serving:</p>
      <div class="grid4">
        <div><label for="m-cal">kcal</label><input id="m-cal" name="calories" type="number" inputmode="decimal" min="0" required value="${esc(v.per.calories)}"></div>
        <div><label for="m-p">Protein</label><input id="m-p" name="protein" type="number" inputmode="decimal" min="0" value="${esc(v.per.protein)}"></div>
        <div><label for="m-c">Carbs</label><input id="m-c" name="carbs" type="number" inputmode="decimal" min="0" value="${esc(v.per.carbs)}"></div>
        <div><label for="m-f">Fat</label><input id="m-f" name="fat" type="number" inputmode="decimal" min="0" value="${esc(v.per.fat)}"></div>
      </div>
      <div class="grid2">
        <div><label for="m-batch">Servings in batch</label><input id="m-batch" name="batch" type="number" inputmode="numeric" min="1" placeholder="optional" value="${esc(v.batch ?? '')}"></div>
        <div><label for="m-left">Servings left</label><input id="m-left" name="left" type="number" inputmode="decimal" min="0" step="0.5" placeholder="optional" value="${esc(v.left ?? '')}"></div>
      </div>
      <div class="actions">
        <button type="button" class="secondary" id="m-cancel">Cancel</button>
        <button type="submit">Save</button>
      </div>
    </form>`);
  const form = sheet.querySelector('#mine-form');
  sheet.querySelector('#m-cancel').onclick = closeModal;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const batch = Number(form.batch.value) > 0 ? Math.round(Number(form.batch.value)) : null;
    const leftIn = form.left.value === '' ? null : Number(form.left.value);
    const per = { calories: form.calories.value, protein: form.protein.value, carbs: form.carbs.value, fat: form.fat.value };
    const meal = isNew ? newMeal({ name: form.name.value, per, batch }) : { ...m, name: form.name.value.trim(), per: roundPer(per), batch };
    meal.left = batch ? Math.min(batch, leftIn ?? (isNew ? batch : (m.left ?? batch))) : null;
    meal.meal = form.meal.value;
    await saveMeal(meal);
    closeModal();
    toast('Saved');
    rerender();
  };
  setTimeout(() => form.name.focus(), 50);
}

// ---------- events ----------

async function onClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const id = state.route.arg;
  switch (a) {
    case 'day': location.hash = el.dataset.date === dateKey() ? '#today' : `#today/${el.dataset.date}`; break;
    case 'add-food': openAddFood({ meal: el.dataset.meal }); break;
    case 'del-entry': {
      const ok = await choose('Remove this entry?', '', [{ label: 'Remove', value: true }, { label: 'Cancel', value: false, kind: 'ghost' }]);
      if (ok) {
        const entry = await db.get('log', el.dataset.id);
        await db.del('log', el.dataset.id);
        if (entry?.myMealId) await useServings(entry.myMealId, -(entry.servings || 1));
        rerender();
      }
      break;
    }
    case 'enable-notif': {
      const r = await notifs.requestPermission();
      toast(r === 'granted' ? 'Alerts are on' : 'Alerts not allowed');
      rerender();
      break;
    }
    case 'test-notif': {
      const ok = await notifs.notify('Meal Prep', 'Alerts are working. You\'ll hear from me if you go over your target.', 'test');
      if (!ok) toast('Could not send. Is the app installed?');
      break;
    }
    case 'install': {
      if (!state.installEvent) break;
      state.installEvent.prompt();
      await state.installEvent.userChoice;
      state.installEvent = null;
      rerender();
      break;
    }
    case 'hide-install': await kv.set('installHintHidden', true); rerender(); break;
    case 'hide-recap': await kv.set('recapSeen', dateKey()); rerender(); break;
    case 'log-mine': {
      const m = await getMeal(el.dataset.id);
      if (!m) break;
      const day = (state.route.name === 'today' && state.route.arg) || dateKey();
      const entry = { date: day, meal: m.meal || defaultMealFor(), name: m.name, servings: 1, ...m.per, myMealId: m.id };
      if (await logEntry(entry)) { await useServings(m.id, entry.servings); rerender(); }
      break;
    }
    case 'new-mine': openEditMine(null); break;
    case 'edit-mine': openEditMine(await getMeal(el.dataset.id)); break;
    case 'restock-mine': await restock(el.dataset.id); toast('Servings reset for the new batch'); rerender(); break;
    case 'del-mine': {
      const ok = await choose('Delete this saved meal?', '<p class="muted">Food you already logged stays in your log.</p>',
        [{ label: 'Delete', value: true }, { label: 'Cancel', value: false, kind: 'ghost' }]);
      if (ok) { await deleteMeal(el.dataset.id); rerender(); }
      break;
    }
    case 'new-recipe': {
      state.draft = blankRecipe();
      location.hash = `#recipe-edit/${state.draft.id}`;
      break;
    }
    case 'add-ing': openIngredient(null); break;
    case 'edit-ing': openIngredient(state.draft.ingredients.find((x) => x.id === el.dataset.id)); break;
    case 'del-ing': {
      state.draft.ingredients = state.draft.ingredients.filter((x) => x.id !== el.dataset.id);
      rerender();
      break;
    }
    case 'save-recipe': {
      const d = state.draft;
      for (const k of ['name', 'notes']) {
        const input = view.querySelector(`[data-draft="${k}"]`);
        if (input) d[k] = input.value;
      }
      if (!d.name.trim()) { toast('Give the recipe a name'); view.querySelector('#r-name')?.focus(); break; }
      if (!d.ingredients.length) { toast('Add at least one ingredient'); break; }
      await saveRecipe(d);
      state.draft = null;
      toast(`Saved. ${d.name.trim()} is in My meals.`);
      location.hash = '#recipes';
      break;
    }
    case 'cancel-recipe': state.draft = null; location.hash = '#recipes'; break;
    case 'del-recipe': {
      const ok = await choose('Delete this recipe?', '<p class="muted">It is also removed from My meals. Food you already logged stays in your log.</p>',
        [{ label: 'Delete', value: true }, { label: 'Cancel', value: false, kind: 'ghost' }]);
      if (ok) { await deleteRecipe(state.draft.id); state.draft = null; location.hash = '#recipes'; }
      break;
    }
    case 'shop-toggle': await toggleShop(el.dataset.id); rerender(); break;
    case 'groc-uncheck': await kv.set('groceryChecked', {}); rerender(); break;
    case 'groc-copy': {
      try { await navigator.clipboard.writeText(state.groceryText || ''); toast('List copied'); } catch { toast('Could not copy'); }
      break;
    }
    case 'weight-del': await db.del('weights', el.dataset.date); rerender(); break;
    case 'export': {
      const data = await exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `meal-prep-backup-${dateKey()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      break;
    }
    case 'clear-cache': await db.clear('cache'); toast('Lookup cache cleared'); break;
    default: break;
  }
}

async function onSubmit(e) {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const f = form.elements;
  switch (form.dataset.form) {
    case 'profile': {
      const p = {
        sex: f.sex.value,
        age: Number(f.age.value),
        heightIn: Number(f.ft.value) * 12 + Number(f.inch.value),
        weightLb: Number(f.weightLb.value),
        goalLb: Number(f.goalLb.value),
        goalDate: f.goalDate.value,
        activity: f.activity.value,
      };
      await kv.set('profile', p);
      if (!(await db.all('weights')).length) await db.put('weights', { date: dateKey(), lb: p.weightLb });
      await loadProfile();
      toast('Targets updated');
      rerender();
      break;
    }
    case 'usda': await kv.set('usdaKey', f.key.value.trim()); toast('Key saved'); break;
    case 'targets': {
      const calories = Math.round(Number(f.calories.value));
      const protein = Math.round(Number(f.protein.value));
      const fat = Math.round(Number(f.fat.value));
      let carbs = f.carbs.value === '' ? null : Math.round(Number(f.carbs.value));
      if (carbs === null) carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4 / 5) * 5);
      await kv.set('customTargets', { enabled: f.enabled.checked, calories, protein, carbs, fat });
      await loadProfile();
      const fromMacros = protein * 4 + carbs * 4 + fat * 9;
      toast(f.enabled.checked
        ? (Math.abs(fromMacros - calories) > 75 ? `Saved. Note: those macros add up to ${fmt(fromMacros)} kcal.` : 'Your targets are on')
        : 'Using calculated targets');
      rerender();
      break;
    }
    case 'weight': {
      const lb = Number(f.lb.value);
      if (!lb) break;
      await db.put('weights', { date: dateKey(), lb });
      if (state.profile) {
        await kv.set('profile', { ...state.profile, weightLb: lb });
        await loadProfile();
      }
      toast('Weight logged. Targets updated.');
      rerender();
      break;
    }
    default: break;
  }
}

function updateTargetsCheck() {
  const form = view.querySelector('form[data-form="targets"]');
  if (!form) return;
  const n = (k) => Number(form[k].value) || 0;
  const carbs = form.carbs.value === '' ? Math.max(0, (n('calories') - n('protein') * 4 - n('fat') * 9) / 4) : n('carbs');
  const kcal = n('protein') * 4 + carbs * 4 + n('fat') * 9;
  form.querySelector('#t-check').textContent = `Protein, carbs and fat add up to ${fmt(kcal)} kcal${form.carbs.value === '' ? ` (carbs ${fmt(carbs)} g)` : ''}.`;
}

async function onChange(e) {
  const t = e.target;
  if (t.dataset.draft && state.draft) {
    const k = t.dataset.draft;
    state.draft[k] = k === 'servings' ? Math.max(1, Math.round(Number(t.value) || 1)) : t.value;
    if (k === 'servings' || k === 'meal') rerender();
    return;
  }
  if (t.dataset.setting) {
    const v = t.dataset.setting === 'nearAt' ? Number(t.value) : t.value;
    await kv.set(t.dataset.setting, v);
    toast('Saved');
  } else if (t.dataset.groc !== undefined) {
    const checked = await kv.get('groceryChecked', {});
    if (t.checked) checked[t.dataset.groc] = true; else delete checked[t.dataset.groc];
    await kv.set('groceryChecked', checked);
    t.closest('.check').classList.toggle('done', t.checked);
  } else if (t.dataset.import !== undefined && t.files?.[0]) {
    const ok = await choose('Replace all data?', '<p>Importing replaces everything in the app with the backup.</p>',
      [{ label: 'Import', value: true }, { label: 'Cancel', value: false, kind: 'ghost' }]);
    if (ok) {
      try {
        await importAll(JSON.parse(await t.files[0].text()));
        await loadProfile();
        toast('Backup restored');
        rerender();
      } catch (err) { toast(err.message || 'Import failed'); }
    }
    t.value = '';
  }
}

start();
