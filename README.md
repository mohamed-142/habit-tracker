# Habit tracker

A personal daily habit tracker. One static page: plain HTML, CSS and JavaScript.
No framework, no build step, no dependencies. UI is Arabic, right-to-left.

## Screens

- **اليوم (Today)** – today's tasks as big checkboxes, a `5 / 8` progress line, and
  previous/next day arrows to fill in a missed day. Future days are read-only.
- **الشهر (Month)** – a grid: one row per task, one column per day. A checkbox appears only
  on days the task is due. Per task: Total, Goal (days the task is due that month), % and a
  progress bar. Tap a day number to open that day in the Today screen.
- **السنة (Year)** – one row per month with its overall %. Tap a month to open it.
  Export / import backup buttons are here too.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page shell |
| `style.css` | Styles, light + dark theme |
| `app.js` | All logic |
| `tasks.js` | **Your schedule – the only file you normally edit** |
| `sync.js`, `sync-core.js`, `firebase-config.js` | Optional cloud sync (Google sign-in + Firestore) |
| `manifest.json`, `icons/` | "Add to Home Screen" support |

## Change the schedule

Edit `tasks.js`:

- `TASKS` – every unique task once, as `{ id, name }`. Rename `name` freely.
  **Never change an `id`** after you start using it: ticks are saved under the id.
- `SCHEDULE` – which task ids are due on each weekday. `0` = Sunday … `6` = Saturday
  (same as JavaScript's `Date.getDay()`). The order is the order shown in Today.
- `RANGE` – first and last month shown (`YYYY-MM`).

Example – add a task on Mondays:

```js
// in TASKS
{ id: 'walk', name: 'مشي نصف ساعة' },
// in SCHEDULE
1: ['fajr', 'azkar_morning', 'walk', /* … */],
```

## Where the data lives

Ticks are saved in the browser's `localStorage`, on that device only, under the key
`habit-tracker:ticks:v1`:

```json
{ "2027-01-15|fajr": true, "2027-01-15|kahf": true }
```

Dates are local dates (not UTC), so a day changes at your local midnight.

Without cloud sync (see below), to move data between phone and laptop: **السنة → تصدير نسخة احتياطية**
on one device, send yourself the JSON file, then **استيراد نسخة احتياطية** on the other.
Import replaces everything on that device and asks first.

Clearing the browser's site data deletes the ticks, so export a backup now and then.

## Cloud sync (optional)

Sign in with Google under **السنة → الحفظ على حسابك**. After that every tick is saved to
your account, shows up on your other devices, and comes back if a device is wiped.
Without signing in the app works exactly as before, from `localStorage` only.

- `firebase-config.js` – which Firebase project to use. It is the same project as the
  money tracker (`money-tracker-faabf`), so one Google account covers both apps.
- `sync.js` – loads the Firebase SDK from Google's CDN and starts the engine.
- `sync-core.js` – the sync logic. Test it with `node tests/sync.test.mjs`.

Data lives in Firestore under `users/{uid}/habit-chunks`, one small document per month.
The money tracker uses `users/{uid}/chunks`; the two never touch each other.

Firestore rules needed (Firebase console → Firestore Database → Rules):

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

The site's domain must be listed under Authentication → Settings → Authorized domains.

## Run locally

```bash
python3 -m http.server 8765
```

Then open <http://localhost:8765/>.

## Deploy to GitHub Pages

All paths are relative, so the site works under `https://<user>.github.io/habit-tracker/`.

1. Create an empty public repo named `habit-tracker` on github.com (no README, no licence).
2. Add the remote and push:

   ```bash
   git remote add origin git@github.com:<user>/habit-tracker.git
   git push -u origin main
   ```

3. On github.com: **Settings → Pages → Build and deployment** → Source: *Deploy from a
   branch* → Branch: `main`, folder `/ (root)` → **Save**.
4. After a minute or two, open `https://<user>.github.io/habit-tracker/` on your phone and
   use the browser menu → **Add to Home Screen**.

Note: data is stored per site address. Ticks made on `localhost` do not appear on the
GitHub Pages site – use export / import to move them.
