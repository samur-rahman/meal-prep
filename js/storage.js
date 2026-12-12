// Everything the app saves lives in IndexedDB on your phone.
//   kv       settings, profile, plan, recipe serving counts, nutrition results
//   log      food log entries   { id, date, meal, name, servings, calories, protein, carbs, fat }
//   weights  weight log         { date, lb }
//   cache    copies of API responses (safe to delete)
//   matches  ingredient -> USDA food matches (including ones you fixed by hand)

const DB_NAME = 'meal-prep';
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('log')) {
          db.createObjectStore('log', { keyPath: 'id' }).createIndex('date', 'date');
        }
        if (!db.objectStoreNames.contains('weights')) db.createObjectStore('weights', { keyPath: 'date' });
        if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache');
        if (!db.objectStoreNames.contains('matches')) db.createObjectStore('matches');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    let result;
    if (req) req.onsuccess = () => { result = req.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const db = {
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  put: (store, value, key) => run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key))),
  del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  byIndex: (store, index, value) => run(store, 'readonly', (s) => s.index(index).getAll(value)),
  clear: (store) => run(store, 'readwrite', (s) => s.clear()),
  entries: (store) => open().then((d) => new Promise((resolve, reject) => {
    const out = [];
    const t = d.transaction(store, 'readonly');
    const req = t.objectStore(store).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (c) { out.push([c.key, c.value]); c.continue(); }
    };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
  })),
};

export const kv = {
  get: async (key, fallback = null) => {
    const v = await db.get('kv', key);
    return v === undefined ? fallback : v;
  },
  set: (key, value) => db.put('kv', value, key),
  del: (key) => db.del('kv', key),
};

// Ask the browser not to clear our data when the phone is low on space.
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && await navigator.storage.persisted()) return true;
    return navigator.storage?.persist ? await navigator.storage.persist() : false;
  } catch { return false; }
}

export async function exportAll() {
  return {
    app: 'meal-prep',
    format: 1,
    exportedAt: new Date().toISOString(),
    kv: await db.entries('kv'),
    log: await db.all('log'),
    weights: await db.all('weights'),
    matches: await db.entries('matches'),
  };
}

export async function importAll(data) {
  if (!data || data.app !== 'meal-prep' || !Array.isArray(data.log)) {
    throw new Error('This file is not a Meal Prep backup.');
  }
  for (const s of ['kv', 'log', 'weights', 'matches']) await db.clear(s);
  for (const [k, v] of data.kv || []) await db.put('kv', v, k);
  for (const e of data.log || []) await db.put('log', e);
  for (const w of data.weights || []) await db.put('weights', w);
  for (const [k, v] of data.matches || []) await db.put('matches', v, k);
}

// Dates are stored as local YYYY-MM-DD strings.
export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export function parseDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(key, n) {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}
export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
