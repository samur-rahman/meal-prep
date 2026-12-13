// Meal Prep — screens, navigation and actions.
import { db, kv, dateKey, addDays, parseDateKey, uid, exportAll, importAll, requestPersistence } from './storage.js';
import { ACTIVITY, calcTargets, isProfileComplete } from './macros.js';
import { MEALS, totals, status, wouldGoOver, overText, defaultMealFor, weekSummary, summaryText, fmt } from './budget.js';
import * as notifs from './notify.js';
import { categories, byCategory, search, lookup, ingredientsOf } from './mealdb.js';
import { analyzeRecipe, searchFoods, setMatch, suggestedQuery } from './usda.js';
import { scaleMeasure } from './parser.js';
import { attachLookup } from './lookup.js';
import { getPlan, savePlan, recipeServings, suggestMeals, groceryList } from './planner.js';
import { $, esc, toast, openModal, closeModal, dismissModal, choose, ring, macroBar, barChart, lineChart } from './ui.js';

const view = $('#view');
const state = {
  profile: null,
  targets: null,
  route: { name: 'today', arg: null },
  recipeCat: 'Beef',
  recipeQuery: '',
  want: {},          // servings you want to cook, per recipe
  analysis: {},      // latest ingredient breakdown, per recipe
  suggestions: null,
  installEvent: null,
};
let renderToken = 0;

const TITLES = {
  today: 'Today', recipes: 'Recipes', recipe: 'Recipe', plan: 'This week',
  grocery: 'Grocery list', progress: 'Progress', profile: 'Profile & settings',
};
const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const DEFAULT_PROFILE = {
  sex: 'male', age: 28, heightIn: 71, weightLb: 245, goalLb: 225, goalDate: '2027-02-12', activity: 'moderate',
};

// ---------- startup ----------

async function loadProfile() {
  state.profile = await kv.get('profile');
  state.targets = isProfileComplete(state.profile) ? calcTargets(state.profile) : null;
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
  await loadProfile();
  requestPersistence();
  if (!location.hash) location.replace(state.targets ? '#today' : '#profile');
  route();
}

async function route() {
  const [name = 'today', arg = null] = location.hash.slice(1).split('/');
  state.route = { name, arg };
  const tab = name === 'recipe' ? 'recipes' : name === 'grocery' ? 'plan' : name;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  $('#title').textContent = TITLES[name] || 'Meal Prep';
  const token = ++renderToken;
  const screens = { today, recipes, recipe, plan, grocery, progress, profile };
  try {
    const html = await (screens[name] || today)(arg);
    if (token !== renderToken) return;
    view.innerHTML = html;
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
    <div class="card">${groups}</div>`;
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
  const p = prefill || {};
  const num = (v) => (v == null ? '' : Math.round(v));
  const sheet = openModal(`
    <h2>Log food</h2>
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
    closeModal();
    if (await logEntry(entry) && state.route.name === 'today') rerender();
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

// ---------- Recipes ----------

async function recipes() {
  let cats = [];
  try { cats = await categories(); } catch (e) { return `<div class="banner red">${esc(e.message)}</div>`; }
  const q = state.recipeQuery;
  let list = [];
  let error = '';
  try { list = q ? await search(q) : await byCategory(state.recipeCat); } catch (e) { error = e.message; }
  return `
    <form data-form="search" class="row">
      <input name="q" type="search" placeholder="Search recipes, e.g. keema" value="${esc(q)}" class="grow">
      <button type="submit">Search</button>
    </form>
    <div class="chips" style="margin:12px 0">
      ${cats.map((c) => `<button class="chip ${!q && c === state.recipeCat ? 'active' : ''}" data-action="cat" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
    </div>
    ${error ? `<div class="banner red">${esc(error)}</div>` : ''}
    ${q ? `<p class="muted small">${list.length} result${list.length === 1 ? '' : 's'} for “${esc(q)}” · <a href="#recipes" data-action="clear-search">clear</a></p>` : ''}
    ${list.length ? `<div class="grid-cards">${list.map((m) => `
      <a class="rcard" href="#recipe/${esc(m.idMeal)}">
        <img src="${esc(m.strMealThumb)}/preview" alt="" loading="lazy">
        <div class="t">${esc(m.strMeal)}</div>
      </a>`).join('')}</div>` : (error ? '' : '<p class="empty">No recipes found.</p>')}`;
}

async function recipe(id) {
  const meal = await lookup(id);
  if (!meal) return '<p class="empty">Recipe not found.</p>';
  const base = await recipeServings(id);
  const want = state.want[id] || base;
  const factor = want / base;
  const nutri = await kv.get(`nutri:${id}`);
  const s = await settings();
  const T = state.targets;
  const analysis = state.analysis[id];
  const plan = await getPlan();
  const inPlan = plan.meals.some((m) => m.id === id);

  let nutriHtml;
  if (nutri) {
    const ps = nutri.perServing;
    const pctCal = T ? Math.round((ps.calories / T.calories) * 100) : null;
    const pctPro = T ? Math.round((ps.protein / T.protein) * 100) : null;
    nutriHtml = `
      <div class="macro-tiles">
        <div><b>${fmt(ps.calories)}</b><span class="small muted">kcal</span></div>
        <div><b>${fmt(ps.protein)}g</b><span class="small muted">protein</span></div>
        <div><b>${fmt(ps.carbs)}g</b><span class="small muted">carbs</span></div>
        <div><b>${fmt(ps.fat)}g</b><span class="small muted">fat</span></div>
      </div>
      ${T ? `<p class="small" style="margin-top:10px">One serving is <b>${pctCal}%</b> of your daily calories and <b>${pctPro}%</b> of your protein.</p>` : ''}
      ${nutri.unmatched ? `<p class="small" style="color:var(--amber)">${nutri.unmatched} ingredient${nutri.unmatched > 1 ? 's' : ''} couldn't be counted, so the real numbers are a bit higher. Tap <b>Check ingredients</b> to fix.</p>` : ''}
      <button class="secondary small" data-action="analyze" style="margin-top:6px">${analysis ? 'Recalculate' : 'Check ingredients'}</button>`;
  } else if (!s.usdaKey) {
    nutriHtml = `<p class="small muted">Add your free USDA API key in <a href="#profile">Profile</a> to calculate this recipe's calories and macros.</p>`;
  } else {
    nutriHtml = `<p class="small muted">Not calculated yet. This looks up every ingredient in the USDA database.</p>
      <button data-action="analyze">Calculate calories & macros</button>`;
  }

  const statusTag = (it) => ({
    ok: '',
    approx: '<span class="tag warn">estimated amount</span>',
    unmatched: `<span class="tag bad">${it.reason === 'amount' ? 'unknown amount' : 'not found'}</span>`,
    skipped: '<span class="tag">no calories</span>',
    vague: '<span class="tag">not counted</span>',
  }[it.status] || '');

  const breakdown = analysis ? `
    <h3 style="margin-top:14px">Ingredient breakdown (whole recipe)</h3>
    ${analysis.items.map((it) => `<div class="ing">
      <div class="grow"><div>${esc(it.name)} <span class="muted small">${esc(it.measure)}</span> ${statusTag(it)}</div>
        ${it.match ? `<div class="muted small">${esc(it.match.description)}${it.grams ? ` · ${fmt(it.grams)} g` : ''}</div>` : ''}</div>
      <div class="qty">${it.calories != null ? `${fmt(it.calories)} kcal` : ''}
        ${['ok', 'approx', 'unmatched'].includes(it.status) ? `<div><button class="ghost small" data-action="fix" data-name="${esc(it.name)}">${it.match ? 'Change' : 'Find'}</button></div>` : ''}</div>
    </div>`).join('')}` : '';

  return `
    <img class="hero" src="${esc(meal.strMealThumb)}" alt="">
    <h2 style="margin-top:14px;font-size:1.3rem">${esc(meal.strMeal)}</h2>
    <p class="muted small">${esc([meal.strCategory, meal.strArea].filter(Boolean).join(' · '))}</p>

    <div class="card">
      <div class="spread"><h3>Calories & macros per serving</h3></div>
      <div style="margin-top:10px" id="nutri">${nutriHtml}</div>
      ${breakdown}
    </div>

    <div class="row" style="gap:10px">
      <button class="grow" data-action="log-serving">Log a serving</button>
      <button class="grow secondary" data-action="add-plan">${inPlan ? 'Update plan' : 'Add to this week'}</button>
    </div>

    <div class="card">
      <div class="spread">
        <h3>Ingredients</h3>
        <div class="stepper"><button data-action="want" data-delta="-1" aria-label="Fewer servings">−</button>
          <output>${want}</output><button data-action="want" data-delta="1" aria-label="More servings">+</button></div>
      </div>
      <p class="muted small">Amounts for ${want} serving${want > 1 ? 's' : ''}.
        Original recipe serves
        <span class="stepper" style="vertical-align:middle"><button data-action="base" data-delta="-1" aria-label="Original serves fewer">−</button>
        <output>${base}</output><button data-action="base" data-delta="1" aria-label="Original serves more">+</button></span></p>
      ${ingredientsOf(meal).map((ing) => `<div class="ing"><span>${esc(ing.name)}</span><span class="qty">${esc(scaleMeasure(ing.measure, factor))}</span></div>`).join('')}
    </div>

    <div class="card">
      <h3>Method</h3>
      <p class="instructions">${esc(meal.strInstructions)}</p>
      ${meal.strYoutube ? `<p><a href="${esc(meal.strYoutube)}" target="_blank" rel="noopener">Watch on YouTube</a></p>` : ''}
      ${meal.strSource ? `<p class="small"><a href="${esc(meal.strSource)}" target="_blank" rel="noopener">Original recipe source</a></p>` : ''}
    </div>
    <p class="muted small center">Recipe from TheMealDB · nutrition from USDA FoodData Central</p>`;
}

async function runAnalysis(id) {
  const meal = await lookup(id);
  const base = await recipeServings(id);
  const box = $('#nutri');
  try {
    const result = await analyzeRecipe(meal, base, (i, n, name) => {
      if (box) box.innerHTML = `<span class="spinner"></span> Looking up ${esc(name)} (${i} of ${n})…`;
    });
    state.analysis[id] = result;
  } catch (e) {
    toast(e.message);
  }
  if (state.route.name === 'recipe' && state.route.arg === id) rerender();
}

async function openFixMatch(id, name) {
  const sheet = openModal(`
    <h2>Match “${esc(name)}”</h2>
    <p class="muted small">Pick the USDA food that best matches this ingredient. Values are per 100 g.</p>
    <form id="fix-form" class="row"><input name="q" class="grow" value="${esc(suggestedQuery(name))}"><button type="submit">Search</button></form>
    <div id="fix-results" style="margin-top:10px"></div>
    <div class="actions"><button type="button" class="secondary" id="fix-close">Close</button></div>`);
  const results = sheet.querySelector('#fix-results');
  const doSearch = async (q) => {
    results.innerHTML = '<span class="spinner"></span>';
    try {
      const list = await searchFoods(q);
      if (!list.length) { results.innerHTML = '<p class="muted">No matches. Try simpler words, like "beef ground".</p>'; return; }
      results.innerHTML = list.map((r, i) => `<button type="button" class="secondary block" style="justify-content:space-between;margin:6px 0;text-align:left" data-pick="${i}">
        <span class="grow">${esc(r.description)}<br><span class="muted small">${esc(r.dataType)}</span></span>
        <span class="small">${fmt(r.per100.kcal)} kcal<br>P ${fmt(r.per100.protein)} g</span></button>`).join('');
      results.querySelectorAll('[data-pick]').forEach((b) => {
        b.onclick = async () => {
          await setMatch(name, list[Number(b.dataset.pick)]);
          closeModal();
          toast('Match saved');
          runAnalysis(id);
        };
      });
    } catch (e) { results.innerHTML = `<p style="color:var(--red)">${esc(e.message)}</p>`; }
  };
  sheet.querySelector('#fix-form').onsubmit = (e) => { e.preventDefault(); doSearch(e.target.q.value); };
  sheet.querySelector('#fix-close').onclick = closeModal;
  doSearch(suggestedQuery(name));
}

// ---------- Plan & grocery ----------

async function plan() {
  const p = await getPlan();
  const rows = await Promise.all(p.meals.map(async (m) => ({ ...m, nutri: await kv.get(`nutri:${m.id}`) })));
  const totalServ = rows.reduce((s, m) => s + m.servings, 0);
  const sugg = state.suggestions;
  return `
    <div class="card">
      <div class="spread"><h3>Meals to prep</h3><span class="muted small">${totalServ} serving${totalServ === 1 ? '' : 's'}</span></div>
      ${rows.length ? rows.map((m) => `<div class="plan-item">
        <a href="#recipe/${esc(m.id)}"><img src="${esc(m.thumb)}/preview" alt=""></a>
        <div class="grow"><a href="#recipe/${esc(m.id)}" style="color:var(--text);text-decoration:none"><b>${esc(m.name)}</b></a>
          <div class="muted small">${m.nutri ? `${fmt(m.nutri.perServing.calories)} kcal · ${fmt(m.nutri.perServing.protein)} g protein per serving` : 'Macros not calculated yet'}</div>
          <div class="stepper" style="margin-top:4px"><button data-action="plan-serv" data-id="${esc(m.id)}" data-delta="-1" aria-label="Fewer">−</button>
            <output>${m.servings}</output><button data-action="plan-serv" data-id="${esc(m.id)}" data-delta="1" aria-label="More">+</button>
            <span class="muted small">servings</span></div></div>
        <button class="danger" data-action="plan-remove" data-id="${esc(m.id)}" aria-label="Remove">✕</button>
      </div>`).join('') : '<p class="empty">No meals yet. Add some from the suggestions below or from Recipes.</p>'}
      ${rows.length ? `<div class="row" style="margin-top:12px"><a class="btn grow" href="#grocery">Grocery list</a>
        <button class="secondary" data-action="plan-clear">Clear</button></div>` : ''}
    </div>

    <div class="spread"><h2>Suggestions</h2>
      <button class="secondary small" data-action="suggest">${sugg ? 'Shuffle' : 'Suggest meals'}</button></div>
    <p class="muted small">High-protein picks from beef, chicken, seafood, pork, lamb and goat recipes. Recipes you've calculated are ranked by protein per calorie.</p>
    ${sugg ? sugg.map((m) => `<div class="plan-item">
        <a href="#recipe/${esc(m.idMeal)}"><img src="${esc(m.strMealThumb)}/preview" alt=""></a>
        <div class="grow"><a href="#recipe/${esc(m.idMeal)}" style="color:var(--text);text-decoration:none"><b>${esc(m.strMeal)}</b></a>
          <div class="muted small">${m.nutri ? `${fmt(m.nutri.perServing.calories)} kcal · ${fmt(m.nutri.perServing.protein)} g protein` : 'Tap to see the recipe'}</div></div>
        ${p.meals.some((x) => x.id === m.idMeal) ? '<span class="tag">added</span>'
    : `<button class="small" data-action="plan-add" data-id="${esc(m.idMeal)}" data-name="${esc(m.strMeal)}" data-thumb="${esc(m.strMealThumb)}">Add</button>`}
      </div>`).join('') : ''}`;
}

async function grocery() {
  const p = await getPlan();
  if (!p.meals.length) return '<p class="empty">Your plan is empty. Add meals on the Plan tab first.</p>';
  const sections = await groceryList(p);
  const checked = await kv.get('groceryChecked', {});
  state.groceryText = sections.map((s) => `${s.section}\n${s.items.map((i) => `- ${i.name}: ${i.amounts.join(' + ')}`).join('\n')}`).join('\n\n');
  return `
    <p class="muted small">Everything for ${p.meals.map((m) => `${esc(m.name)} (${m.servings})`).join(', ')}.</p>
    <div class="row" style="margin:10px 0"><button class="secondary small" data-action="groc-copy">Copy list</button>
      <button class="secondary small" data-action="groc-uncheck">Uncheck all</button></div>
    ${sections.map((s) => `<div class="card"><h3>${esc(s.section)}</h3>
      ${s.items.map((i) => `<label class="check ${checked[i.key] ? 'done' : ''}" style="margin:0;color:var(--text);font-size:1rem">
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
      <p class="small" style="margin-top:10px">Maintenance is about ${fmt(T.tdee)} kcal a day. These targets aim for about <b>${T.plannedRate.toFixed(1)} lb a week</b>.</p>
      ${!T.onPace && T.neededRate > 0 ? `<p class="small" style="color:var(--amber)">Your goal date needs ${T.neededRate.toFixed(1)} lb a week. To protect muscle and keep your lifts strong, the deficit is capped at 1,000 kcal a day or about 1% of body weight a week, so expect to reach ${p.goalLb} lb around ${etaText}.</p>` : ''}
      <p class="muted small">Targets update when you log a new weight.</p>
    </div>` : '<div class="banner info">Fill in your stats and tap <b>Save</b> to get your daily targets.</div>'}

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
      <p class="muted small">Needed to calculate recipe macros. Get one free at <a href="https://fdc.nal.usda.gov/api-key-signup" target="_blank" rel="noopener">fdc.nal.usda.gov</a>. It's saved only on this phone.</p>
      <div class="row"><input name="key" class="grow" autocomplete="off" spellcheck="false" placeholder="Paste your key" value="${esc(s.usdaKey)}">
        <button type="submit">Save</button></div>
    </form>

    <div class="card">
      <h3>Backup</h3>
      <p class="muted small">Your data lives only on this phone${persisted ? ' (protected from automatic clean-up)' : ''}. Export a backup now and then.</p>
      <div class="row wrap">
        <button class="small" data-action="export">Export backup</button>
        <label class="btn secondary small" style="margin:0;color:var(--text)">Import backup<input type="file" accept="application/json,.json" data-import hidden></label>
        <button class="small ghost" data-action="clear-cache">Clear recipe cache</button>
      </div>
    </div>
    <p class="muted small center">Not medical advice. Check with a doctor before a big change in diet.</p>`;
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
      if (ok) { await db.del('log', el.dataset.id); rerender(); }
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
    case 'cat': state.recipeCat = el.dataset.cat; state.recipeQuery = ''; rerender(); break;
    case 'clear-search': e.preventDefault(); state.recipeQuery = ''; rerender(); break;
    case 'want': {
      const base = await recipeServings(id);
      state.want[id] = Math.max(1, Math.min(40, (state.want[id] || base) + Number(el.dataset.delta)));
      rerender();
      break;
    }
    case 'base': {
      const old = await recipeServings(id);
      const next = Math.max(1, Math.min(40, old + Number(el.dataset.delta)));
      await kv.set(`servings:${id}`, next);
      const n = await kv.get(`nutri:${id}`);
      if (n) {
        for (const k of Object.keys(n.perServing)) n.perServing[k] = (n.perServing[k] * old) / next;
        n.servings = next;
        await kv.set(`nutri:${id}`, n);
      }
      rerender();
      break;
    }
    case 'analyze': runAnalysis(id); break;
    case 'fix': openFixMatch(id, el.dataset.name); break;
    case 'log-serving': {
      const meal = await lookup(id);
      const n = await kv.get(`nutri:${id}`);
      if (!n) toast('Calculate macros first, or type the numbers in yourself.');
      openAddFood({ prefill: { name: meal.strMeal, ...(n ? n.perServing : {}) }, date: dateKey() });
      break;
    }
    case 'add-plan': {
      const meal = await lookup(id);
      const p = await getPlan();
      const servings = state.want[id] || await recipeServings(id);
      const existing = p.meals.find((m) => m.id === id);
      if (existing) existing.servings = servings;
      else p.meals.push({ id, name: meal.strMeal, thumb: meal.strMealThumb, servings });
      await savePlan(p);
      toast(existing ? 'Plan updated' : 'Added to this week');
      rerender();
      break;
    }
    case 'plan-add': {
      const p = await getPlan();
      p.meals.push({ id: el.dataset.id, name: el.dataset.name, thumb: el.dataset.thumb, servings: await recipeServings(el.dataset.id) });
      await savePlan(p);
      toast('Added to this week');
      rerender();
      break;
    }
    case 'plan-serv': {
      const p = await getPlan();
      const m = p.meals.find((x) => x.id === el.dataset.id);
      if (m) m.servings = Math.max(1, Math.min(40, m.servings + Number(el.dataset.delta)));
      await savePlan(p);
      rerender();
      break;
    }
    case 'plan-remove': {
      const p = await getPlan();
      p.meals = p.meals.filter((x) => x.id !== el.dataset.id);
      await savePlan(p);
      rerender();
      break;
    }
    case 'plan-clear': {
      const ok = await choose('Clear this week\'s plan?', '', [{ label: 'Clear plan', value: true }, { label: 'Cancel', value: false, kind: 'ghost' }]);
      if (ok) { await savePlan({ meals: [] }); await kv.set('groceryChecked', {}); rerender(); }
      break;
    }
    case 'suggest': {
      el.disabled = true;
      el.innerHTML = '<span class="spinner"></span>';
      try {
        const p = await getPlan();
        state.suggestions = await suggestMeals(6, p.meals.map((m) => m.id));
      } catch (err) { toast(err.message); }
      rerender();
      break;
    }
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
    case 'clear-cache': await db.clear('cache'); toast('Recipe cache cleared'); break;
    default: break;
  }
}

async function onSubmit(e) {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const f = form.elements;
  switch (form.dataset.form) {
    case 'search': state.recipeQuery = f.q.value.trim(); rerender(); break;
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

async function onChange(e) {
  const t = e.target;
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
