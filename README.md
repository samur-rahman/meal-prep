# Meal Prep

A home-screen web app for Android: build your own meal prep recipes with calories worked out from the ingredients, log meals with one tap, and track calories with an alert when you go over your target.

- Nutrition: [USDA FoodData Central](https://fdc.nal.usda.gov/) (free API key)
- No frameworks, no build step: plain HTML, CSS and JavaScript

## Put it on your phone (about 20 minutes)

1. **Create a GitHub repo.** On github.com, click **New repository**, name it `meal-prep`, and make it **Public** (free GitHub Pages needs a public repo).
2. **Upload the files.** In the new repo, click **Add file > Upload files**, then drag in everything inside this folder (`index.html`, `styles.css`, `manifest.json`, `sw.js`, `README.md`, and the `js` and `icons` folders). Click **Commit changes**.
3. **Turn on GitHub Pages.** Go to **Settings > Pages**. Under *Build and deployment*, set Source to **Deploy from a branch**, branch **main**, folder **/ (root)**, and click **Save**. After a minute or two the page shows your address, like `https://YOUR-NAME.github.io/meal-prep/`.
4. **Install it.** Open that address in **Chrome on your phone**. Tap **⋮ > Add to Home screen** (or **Install app**). Open it from the new home-screen icon.
5. **Set it up.**
   - Profile: check your stats and tap **Save**.
   - Get a USDA key at https://fdc.nal.usda.gov/api-key-signup and paste it under **USDA API key**. It's stored only on your phone. Don't put it in the code.
   - Tap **Allow notifications** so you get over-target alerts.

## Test on your computer first (optional)

Open the folder in VS Code, install the **Live Server** extension, right-click `index.html` and choose **Open with Live Server**. Everything works on `localhost` except installing to a phone.

## Making changes

1. Edit the files, then test with Live Server.
2. Upload the changed files to GitHub (or `git push`). Pages updates within a few minutes.
3. Raise `VERSION` in `sw.js` (for example `v1` to `v2`) whenever you add or rename files, so phones pick up the new list.
4. If your phone still shows the old version, close the app fully and reopen it.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page shell and bottom menu |
| `styles.css` | Look and layout (dark and light mode) |
| `manifest.json` | App name, icon and colors for installing |
| `sw.js` | Service worker: offline use, notifications |
| `js/app.js` | All screens and buttons |
| `js/storage.js` | Saving data on the phone (IndexedDB), backup and restore |
| `js/macros.js` | Calorie and macro targets |
| `js/budget.js` | Daily total vs target, alerts, weekly summary |
| `js/notify.js` | Phone notifications |
| `js/usda.js` | USDA food search, portion sizes and nutrients |
| `js/parser.js` | Turns "1 1/2 cups" into numbers and grams |
| `js/recipes.js` | Your recipes: ingredients, totals, saving to My meals, shopping list items |
| `js/planner.js` | Combines ingredients into the shopping list |
| `js/mymeals.js` | Saved meal prep ("My meals"): one-tap logging and servings left |
| `js/lookup.js` | Food lookup in Log food: type "2 eggs", pick a match, calories fill in |
| `js/ui.js` | Charts, pop-ups and small helpers |

## How the targets are worked out

- Maintenance calories: Mifflin-St Jeor resting rate × your activity level.
- Deficit: sized to your goal date, but capped at 1,000 kcal a day and about 1% of body weight a week to protect muscle.
- Protein 0.85 g and fat 0.3 g per lb of goal weight; carbs fill the remaining calories.
- Targets update every time you log a new weight.

## Good to know

- Your data lives only on your phone. Use **Profile > Export backup** now and then.
- The over-target alert fires when you log food, which is when it matters. The "daily summary" appears in the app after the time you choose, since a web app can't schedule notifications while it's closed.
- Calories are estimates: amounts like "1 large onion" are converted using USDA portion sizes. If USDA has no match, type the calories in yourself.
- Not medical advice.
