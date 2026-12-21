# Daily Why

A personal, mobile-first habit app: keep your "why" in front of you, do a 10-minute
no-equipment workout, tick off planned meals, and see daily totals against your targets.
Plain HTML, CSS, and JavaScript. No framework, no server, no login. Data stays in the browser.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Single page with the five tabs |
| `styles.css` | Layout and styling |
| `app.js` | All app logic and rendering |
| `csv.js` | Cronometer CSV import (also used by tests) |
| `manifest.json`, `icon.svg` | Installable PWA metadata |
| `sw.js` | Service worker: offline cache and notification click handling |
| `tests/csv.test.js` | Tests for the CSV import |

## Run locally

Any static file server works. From this folder:

```
npx serve .
```

or open `index.html` through any local server. (Service workers need `http://localhost` or HTTPS, not `file://`.)

## Run the tests

Requires Node.js 18 or newer.

```
npm test
```

## Install on Android (Samsung Galaxy Note10+, Chrome)

1. Open the deployed site in Chrome.
2. Tap the menu (three dots) and choose **Add to Home screen** (or **Install app**).
3. Open Daily Why from the home screen once while online so the app shell is cached.
   After that it works offline.
4. Go to **Settings > Reminders**, tap **Turn on reminders**, and allow notifications.

## Deploy on Vercel

1. Push this folder to a GitHub repository.
2. In Vercel, choose **Add New > Project** and import the repository.
3. Framework preset: **Other**. Build command: none. Output directory: `.` (root).
4. Deploy. Vercel serves the site over HTTPS, which the service worker and notifications require.

Every push to the main branch redeploys automatically.

## Using the app

- **Today**: your why, the minimum workout timer, planned meals and one treat, daily totals,
  points and streak. Use **Enter totals** to type in calories, protein, net carbs, and fat.
- **Plan**: default meals (one per line) and planned treats (`name | portion`).
- **Rewards**: points progress toward your next reward tier. Rewards are never food.
- **Review**: this week's workouts, meals, points, and daily totals; the three weekly
  questions; and a weigh-in log with a trend chart. Sunday's Today screen links here.
- **Settings**: your why, reminder times, every nutrition target (each saves on its own),
  reward tiers, Cronometer CSV import, and JSON backup/restore.

### Cronometer CSV import

Export the **Daily Summary** from Cronometer and import it in **Settings > Import Cronometer CSV**.

- Columns are matched by header name, so column order does not matter.
- The `Total` row gives the daily totals. Other group rows (Breakfast, Lunch, Dinner, and so on)
  are only used to check that they sum to Total. A mismatch beyond a small tolerance is shown as a warning.
- Blank values are treated as missing, not zero.
- A day is marked complete only when its `Completed` column is `true`. Days that are not
  complete are shown as provisional.
- Re-importing a date replaces that day's totals. Workout and meal checkmarks are kept.

### Flags

A day is flagged when protein is under the protein minimum (default 100 g) or net carbs are
over the maximum (default 100 g). Fat is compared to its target.

### Backup

**Settings > Export data** downloads a JSON file. **Import backup** replaces all data on the
device, so keep a recent export.

## Reminders: known limits

Reminders use the Notifications API and the service worker. They fire at your set times while
the app is open, or while the browser keeps the service worker alive. Truly background push
notifications would need a push server, which this app does not have.

## Data

Everything is stored in the browser's `localStorage` under the key `dailyWhy.v1`. Clearing
site data on the phone erases it, so export a backup if you want to keep it.

## Sign-in and sharing (Firebase)

Sign-in is optional. Without it the app stores data on the device only.

One-time setup in the Firebase console (free Spark plan):
1. Create a project, then add a **Web app**. Copy its config into `firebase-config.js`.
2. **Authentication > Sign-in method**: enable **Google**.
3. **Authentication > Settings > Authorized domains**: add your Vercel domain (and `localhost` for testing).
4. **Firestore Database**: create a database, then publish the rules in `firestore.rules`.
5. Sign in once in the app. Then, in Firestore, open `users/<your uid>` and set `role` to `admin`.

Data model: `data/{uid}` holds each person's app data and is readable only by that person.
`users/{uid}` holds email, name, role, and disabled status, and is readable by admins.
Admins can change role and disabled status but cannot read health data.
