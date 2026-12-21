/* Daily Why: single-user habit app. All data lives in localStorage. */
(function () {
  'use strict';

  const KEY = 'dailyWhy.v1';

  // Default exercises: name + seconds. The user edits these in Settings.
  const DEFAULT_EXERCISES = [
    { name: 'Squats', seconds: 60 },
    { name: 'Wall push-ups', seconds: 60 },
    { name: 'Lunges', seconds: 60 },
    { name: 'Plank', seconds: 60 },
    { name: 'Marching in place', seconds: 60 },
    { name: 'Stair climbs', seconds: 60 },
    { name: 'Glute bridges', seconds: 60 },
    { name: 'Standing calf raises', seconds: 60 },
  ];
  const MIN_EXERCISE_SECONDS = 30; // 0.5 minutes; exercises are edited in minutes
  const POINTS_WORKOUT = 10;
  const POINTS_MEAL = 5;

  const DEFAULTS = () => ({
    settings: {
      weightUnit: 'lb',
      reminders: { enabled: false, morning: '07:30', evening: '20:00' },
      targets: { energy: 1849, protein: 116, proteinMin: 100, netCarbs: 99, netCarbsMax: 100, fat: 110 },
      rewardTiers: [{ points: 100, label: 'A non-food treat (a movie, a new book, an outing)' }],
    },
    plan: {
      meals: ['Breakfast', 'Lunch', 'Dinner'],
      treats: [{ name: 'Planned treat', portion: 'one portion' }],
    },
    whys: [],
    days: {},
    weighins: [],
    reviews: {},
    exercises: DEFAULT_EXERCISES.map((e) => ({ ...e })),
    rotation: 0,
    notified: {},
  });

  // Keep only well-formed exercises; fall back to defaults if none are valid.
  function cleanExercises(list) {
    const ok = (Array.isArray(list) ? list : [])
      .map((e) => ({ name: String(e.name || '').trim(), seconds: Math.round(Number(e.seconds)) }))
      .filter((e) => e.name && Number.isFinite(e.seconds) && e.seconds >= MIN_EXERCISE_SECONDS);
    return ok;
  }
  function exercises() {
    return S.exercises.length ? S.exercises : DEFAULT_EXERCISES;
  }
  function currentExercise() {
    const list = exercises();
    return list[S.rotation % list.length];
  }
  function fmtClock(totalSeconds) {
    return `${Math.floor(totalSeconds / 60)}:${pad(totalSeconds % 60)}`;
  }

  // ---------- state ----------

  let S = load();
  let timer = null; // { end: ms, id: intervalId }

  // Fill in any missing fields so older saved data still loads.
  function normalize(raw) {
    const base = DEFAULTS();
    if (!raw || typeof raw !== 'object') return base;
    const cleaned = cleanExercises(raw.exercises);
    return {
      ...base,
      ...raw,
      settings: {
        ...base.settings,
        ...(raw.settings || {}),
        reminders: { ...base.settings.reminders, ...((raw.settings || {}).reminders || {}) },
        targets: { ...base.settings.targets, ...((raw.settings || {}).targets || {}) },
      },
      plan: { ...base.plan, ...(raw.plan || {}) },
      exercises: cleaned.length ? cleaned : base.exercises,
      // Whys are a list now. Older saves had one free-text why in settings; keep it as the first item.
      whys: Array.isArray(raw.whys)
        ? raw.whys.map((w) => String(w).trim()).filter(Boolean)
        : raw.settings && raw.settings.why && String(raw.settings.why).trim()
          ? [String(raw.settings.why).trim()]
          : [],
    };
  }

  function load() {
    try {
      return normalize(JSON.parse(localStorage.getItem(KEY) || 'null'));
    } catch (e) {
      console.error('Could not read saved data', e);
      return DEFAULTS();
    }
  }

  // Appearance is a per-device choice, so it is kept outside the synced data.
  const THEME_KEY = 'dailyWhy.theme';
  function getThemePref() {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  }
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', getThemePref());
  }
  function appearanceCard() {
    const pref = getThemePref();
    const opt = (v, label) => `<option value="${v}" ${pref === v ? 'selected' : ''}>${label}</option>`;
    return `<section class="card">
      <h2>Appearance</h2>
      <label class="field"><span>Theme</span>
        <select id="theme-select">${opt('system', 'Match device')}${opt('light', 'Light')}${opt('dark', 'Dark')}</select>
        <small>Saved on this device only.</small></label>
    </section>`;
  }

  // Account state: user is { uid, email } when signed in; profile holds role and disabled.
  const account = { user: null, profile: null, adminUsers: null, adminError: '' };
  let pushTimer = null;

  function saveLocal() {
    localStorage.setItem(KEY, JSON.stringify(S));
  }

  // Every change is saved on this device at once, and uploaded a moment later when signed in.
  function save() {
    saveLocal();
    schedulePush();
  }

  function schedulePush() {
    if (!account.user || !window.dwSync || !window.dwSync.configured) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushNow, 800);
  }

  function pushNow() {
    if (!account.user) return;
    window.dwSync
      .saveState(account.user.uid, S)
      .catch((e) => {
        console.error('sync failed', e);
        toast('Sync failed. Saved on this device; will retry on your next change.');
      });
  }

  // Runs when Firebase reports a sign-in or sign-out.
  async function handleUser(info) {
    if (!info) {
      account.user = null;
      account.profile = null;
      account.adminUsers = null;
      render();
      return;
    }
    if (!info.profile) {
      account.user = null;
      toast('Could not load your account. Check your connection and try again.');
      render();
      return;
    }
    if (info.profile.disabled) {
      toast('This account has been turned off by the admin.');
      await window.dwSync.signOut();
      return;
    }
    account.user = info.user;
    account.profile = info.profile;
    try {
      const cloud = await window.dwSync.loadState(info.user.uid);
      if (cloud) {
        // Cloud is the source of truth for a signed-in account.
        S = normalize(cloud);
        saveLocal();
        toast('Signed in. Your data is loaded.');
      } else {
        // First sign-in: upload this device's data so nothing is lost.
        await window.dwSync.saveState(info.user.uid, S);
        toast('Signed in. This device\u2019s data is now saved to your account.');
      }
    } catch (e) {
      console.error('sync load failed', e);
      toast('Signed in, but sync failed. Your data stays on this device for now.');
    }
    if (info.profile.role === 'admin') loadAdminUsers();
    render();
  }

  async function loadAdminUsers() {
    account.adminError = '';
    try {
      account.adminUsers = await window.dwSync.listUsers();
    } catch (e) {
      account.adminError = 'Could not load accounts.';
      console.error(e);
    }
    render();
  }

  function attachSync() {
    if (!window.dwSync) return;
    if (!window.dwSync.configured) {
      render(); // replaces the "Loading sign-in" text with the setup message
      return;
    }
    window.dwSync.onUser(handleUser);
  }

  function accountCard() {
    if (!window.dwSync) {
      return '<section class="card"><h2>Account</h2><p class="muted small">Loading sign-in…</p></section>';
    }
    if (!window.dwSync.configured) {
      return `<section class="card"><h2>Account</h2>
        <p class="muted small">Sign-in is not set up yet. The app is using this device only.
        Add your Firebase settings to firebase-config.js to enable it.</p></section>`;
    }
    if (!account.user) {
      return `<section class="card"><h2>Account</h2>
        <p class="muted small">Sign in with Google to keep your data safe across devices and share with friends.
        Your health data is visible only to you. Admins can see account emails and status, not your data.</p>
        <button class="btn wide" data-action="sign-in">Sign in with Google</button></section>`;
    }
    const isAdmin = account.profile && account.profile.role === 'admin';
    let adminBlock = '';
    if (isAdmin) {
      const rows = (account.adminUsers || [])
        .map(
          (u) => `<div class="list-item" style="flex-wrap:wrap">
            <span style="flex:1 1 180px"><strong>${esc(u.email || u.name || u.uid)}</strong><br>
              <span class="muted small">${esc(u.role)}${u.disabled ? ' · turned off' : ''}</span></span>
            ${
              u.uid === account.user.uid
                ? '<span class="muted small">(you)</span>'
                : `<button class="linkish" data-action="toggle-admin" data-uid="${esc(u.uid)}" data-role="${u.role}">${u.role === 'admin' ? 'Remove admin' : 'Make admin'}</button>
                   <button class="linkish" data-action="toggle-disabled" data-uid="${esc(u.uid)}" data-disabled="${u.disabled ? 1 : 0}">${u.disabled ? 'Turn on' : 'Turn off'}</button>`
            }
          </div>`
        )
        .join('');
      adminBlock = `<h3 style="margin-top:14px">Accounts (admin)</h3>
        <p class="muted small">Emails and status only. Health data is not visible here.</p>
        ${account.adminError ? `<p class="small" style="color:var(--flag)">${esc(account.adminError)}</p>` : ''}
        ${rows || '<p class="muted small">No accounts loaded.</p>'}
        <button class="btn secondary wide" style="margin-top:8px" data-action="refresh-users">Refresh accounts</button>`;
    }
    return `<section class="card"><h2>Account</h2>
      <p>Signed in as <strong>${esc(account.user.email)}</strong>${isAdmin ? ' <span class="chip">admin</span>' : ''}</p>
      <p class="muted small">Changes sync to your account automatically.</p>
      <button class="btn secondary wide" data-action="sign-out">Sign out</button>
      ${adminBlock}</section>`;
  }

  // ---------- dates and helpers ----------

  const pad = (n) => String(n).padStart(2, '0');
  function keyOf(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const todayKey = () => keyOf(new Date());
  function addDays(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    return keyOf(new Date(y, m - 1, d + n));
  }
  function prettyDate(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function isSunday(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).getDay() === 0;
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const fmt = (n, unit = '') => (n === null || n === undefined ? '—' : `${Math.round(n * 10) / 10}${unit}`);

  function dayRec(key) {
    return (S.days[key] ||= { why: null, workout: false, workoutAt: null, meals: {}, treat: false, totals: null });
  }
  // Points-earning activities stay locked until today's why is chosen from the list.
  function whyChosen(rec) {
    return !!rec.why && S.whys.includes(rec.why);
  }
  const weightUnit = () => S.settings.weightUnit || 'lb';
  function mealsChecked(rec) {
    return Object.values(rec.meals).filter(Boolean).length;
  }
  function dayPoints(rec) {
    return (rec.workout ? POINTS_WORKOUT : 0) + mealsChecked(rec) * POINTS_MEAL;
  }
  function totalPoints() {
    return Object.values(S.days).reduce((sum, rec) => sum + dayPoints(rec), 0);
  }
  function activeOn(key) {
    const rec = S.days[key];
    return !!rec && (rec.workout || mealsChecked(rec) > 0);
  }
  // Consecutive active days ending today (or yesterday if today is not yet active).
  // Missed days simply end the streak; nothing is shown as a failure.
  function streak() {
    let key = todayKey();
    if (!activeOn(key)) key = addDays(key, -1);
    let n = 0;
    while (activeOn(key)) {
      n++;
      key = addDays(key, -1);
    }
    return n;
  }
  function rewardProgress() {
    const pts = totalPoints();
    const tiers = [...S.settings.rewardTiers].filter((t) => t.points > 0).sort((a, b) => a.points - b.points);
    if (tiers.length === 0) return null;
    const next = tiers[0];
    const into = pts % next.points;
    return { pts, tier: next, into, remaining: next.points - into, earned: Math.floor(pts / next.points) };
  }

  // ---------- actions ----------

  function logWorkout() {
    const rec = dayRec(todayKey());
    if (rec.workout) return;
    rec.workout = true;
    rec.workoutAt = new Date().toISOString();
    S.rotation = (S.rotation + 1) % exercises().length;
    save();
    stopTimer();
    render();
  }

  function startTimer() {
    stopTimer();
    const secs = currentExercise().seconds;
    timer = { end: Date.now() + secs * 1000, id: null };
    timer.id = setInterval(tickTimer, 500);
    tickTimer();
    render();
  }
  function stopTimer() {
    if (timer && timer.id) clearInterval(timer.id);
    timer = null;
  }
  function tickTimer() {
    if (!timer) return;
    const left = Math.max(0, Math.ceil((timer.end - Date.now()) / 1000));
    const el = document.getElementById('timer');
    if (el) el.textContent = fmtClock(left);
    if (left === 0) {
      logWorkout(); // logs and re-renders
    }
  }

  function toggleMeal(i) {
    const rec = dayRec(todayKey());
    rec.meals[i] = !rec.meals[i];
    if (!rec.meals[i]) delete rec.meals[i];
    save();
    render();
  }

  function toggleTreat() {
    const rec = dayRec(todayKey());
    rec.treat = !rec.treat;
    save();
    render();
  }

  function copySummary() {
    const key = todayKey();
    const rec = dayRec(key);
    const t = S.settings.targets;
    const tot = rec.totals;
    const lines = [
      `Daily Why, ${prettyDate(key)}`,
      `Workout: ${rec.workout ? 'done' : 'not yet'}`,
      `Meals: ${mealsChecked(rec)} of ${S.plan.meals.length}`,
      tot
        ? `Energy ${fmt(tot.energy)} / ${t.energy} kcal; Protein ${fmt(tot.protein)} g (min ${t.proteinMin}); Net carbs ${fmt(tot.netCarbs)} g (max ${t.netCarbsMax}); Fat ${fmt(tot.fat)} / ${t.fat} g`
        : 'Totals: not entered',
      `Points: ${totalPoints()}; streak: ${streak()} day(s)`,
    ];
    const text = lines.join('\n');
    const done = (ok) => toast(ok ? 'Progress summary copied' : 'Copy failed; select the text manually');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
    } else {
      done(false);
    }
  }

  let toastTimer = null;
  function toast(msg) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(72px + env(safe-area-inset-bottom));background:#2a2a28;color:#fff;padding:10px 16px;border-radius:10px;z-index:5;max-width:90%;font-size:0.95rem;';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 2600);
  }

  // ---------- notifications and reminders ----------

  const notifSupported = () => 'Notification' in window && 'serviceWorker' in navigator;

  function requestNotifications() {
    if (!notifSupported()) {
      toast('Reminders are not supported in this browser');
      return;
    }
    Notification.requestPermission().then((perm) => {
      if (perm === 'granted') {
        S.settings.reminders.enabled = true;
        save();
        toast('Reminders are on');
        checkReminders();
      } else {
        S.settings.reminders.enabled = false;
        save();
        toast(perm === 'denied' ? 'Notifications are blocked in browser settings' : 'Reminders not turned on');
      }
      render();
    });
  }

  function showReminder(title, body, tag) {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then((reg) =>
      reg.showNotification(title, { body, tag, icon: 'icon.svg', badge: 'icon.svg' })
    );
  }

  // Fires at the user-set times while the app is open or the service worker is alive.
  // A true background push would need a server, which this app does not have.
  function checkReminders() {
    const r = S.settings.reminders;
    if (!r.enabled || !notifSupported() || Notification.permission !== 'granted') return;
    const now = new Date();
    const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const key = todayKey();
    if (!S.notified[key]) S.notified = { [key]: {} };
    const sent = S.notified[key];
    let changed = false;
    if (!sent.morning && hhmm >= r.morning && !dayRec(key).workout) {
      sent.morning = true;
      changed = true;
      showReminder('Minimum workout', 'Ten minutes is enough. Start when you are ready.', 'morning');
    }
    if (!sent.evening && hhmm >= r.evening) {
      sent.evening = true;
      changed = true;
      showReminder('Evening check-in', 'How did today go? Open Daily Why for a quick look.', 'evening');
    }
    if (changed) save();
  }

  // ---------- CSV import and JSON backup ----------

  function importCsvFile(file, outEl) {
    file.text().then((text) => {
      const parsed = CsvImport.parseCronometerCsv(text);
      if (parsed.errors.length) {
        outEl.innerHTML = `<p class="flag">${parsed.errors.map(esc).join('<br>')}</p>`;
        return;
      }
      const count = Object.keys(parsed.days).length;
      const finals = Object.values(parsed.days).filter((d) => d.completed).length;
      S.days = CsvImport.applyImport(S.days, parsed);
      save();
      const warnings = Object.values(parsed.days).flatMap((d) => d.warnings.map((w) => `${prettyDate(d.date)}: ${w}`));
      outEl.innerHTML =
        `<p>Imported ${count} day(s); ${finals} marked complete. Days not marked complete are shown as provisional.</p>` +
        (warnings.length ? `<ul class="warn-list">${warnings.map(esc).map((w) => `<li>${w}</li>`).join('')}</ul>` : '');
      render();
    }, () => (outEl.textContent = 'Could not read that file.'));
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `daily-why-${todayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function importJson(file) {
    file.text().then((text) => {
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        toast('That file is not valid JSON');
        return;
      }
      if (!data || typeof data !== 'object' || !data.settings || !data.days) {
        toast('That does not look like a Daily Why backup');
        return;
      }
      if (!confirm('Replace all current data with this backup?')) return;
      const base = DEFAULTS();
      S = {
        ...base,
        ...data,
        settings: { ...base.settings, ...data.settings, reminders: { ...base.settings.reminders, ...(data.settings.reminders || {}) }, targets: { ...base.settings.targets, ...(data.settings.targets || {}) } },
        plan: { ...base.plan, ...(data.plan || {}) },
      };
      save();
      toast('Backup imported');
      render();
    });
  }

  // ---------- views ----------

  function banner() {
    const el = document.getElementById('banner');
    let msg = '';
    if (!notifSupported()) {
      msg = 'Reminders need a browser with notification and service-worker support. On Android, use Chrome.';
    } else if (Notification.permission === 'default' && !S.settings.reminders.enabled) {
      msg = 'Turn on reminders in Settings to get your workout and evening check-in nudges.';
    }
    el.hidden = !msg;
    el.textContent = msg;
  }

  function viewToday() {
    const key = todayKey();
    const rec = dayRec(key);
    const t = S.settings.targets;
    const tot = rec.totals;
    const move = currentExercise();
    const list = exercises();
    const meals = S.plan.meals;
    const treat = S.plan.treats[0];
    const rp = rewardProgress();
    const proteinLow = tot && tot.protein !== null && tot.protein < t.proteinMin;
    const carbsHigh = tot && tot.netCarbs !== null && tot.netCarbs > t.netCarbsMax;

    const chosen = whyChosen(rec);
    const lock = chosen ? '' : 'disabled';
    const whyOptions = S.whys
      .map((w) => `<option value="${esc(w)}" ${rec.why === w ? 'selected' : ''}>${esc(w)}</option>`)
      .join('');
    const why = S.whys.length
      ? `<label class="field" style="margin:0"><span>Today's why</span>
           <select id="why-select"><option value="">Choose one…</option>${whyOptions}</select></label>
         ${chosen
           ? `<p class="why" style="margin-top:12px">${esc(rec.why)}</p>`
           : '<p class="muted small" style="margin:10px 0 0">Choose your why to unlock today\u2019s workout, meals, and treat.</p>'}`
      : '<p class="why-empty">Add your whys in Settings, then pick one here each day.</p>';

    const timerBlock = timer
      ? `<div class="timer" id="timer" aria-live="off">${fmtClock(move.seconds)}</div>
         <button class="btn secondary wide" data-action="done-workout">Mark done now</button>`
      : `<div class="row" style="border:0;padding-top:0"><div><strong>${esc(move.name)}</strong><div class="muted small">${fmtClock(move.seconds)} · ${list.length} exercise${list.length === 1 ? '' : 's'} in your list</div></div>
           <button class="linkish" data-action="next-move">Another exercise</button></div>
         <button class="btn wide" data-action="start-timer" ${rec.workout || !chosen ? 'disabled' : ''}>${rec.workout ? 'Done for today' : `Start ${fmtClock(move.seconds)} timer`}</button>
         ${rec.workout ? '' : `<p class="muted small" style="margin:8px 0 0">Or <button class="linkish" style="padding:0;min-height:0" data-action="done-workout" ${lock}>mark it done now</button>.</p>`}`;

    const mealRows = meals
      .map(
        (m, i) => `<button class="check ${rec.meals[i] ? 'on' : ''}" data-action="toggle-meal" data-i="${i}" ${lock}>
          <span class="box">${rec.meals[i] ? '✓' : ''}</span><span class="label">${esc(m)}</span></button>`
      )
      .join('');

    const treatRow = treat
      ? `<button class="check ${rec.treat ? 'on' : ''}" data-action="toggle-treat" ${lock}>
          <span class="box">${rec.treat ? '✓' : ''}</span>
          <span class="label">Treat: ${esc(treat.name)} <span class="muted small">(${esc(treat.portion)})</span></span></button>`
      : '';

    const statBox = (name, value, target, flag, note) => `
      <div class="stat ${flag ? 'flag' : ''}">
        <div class="name">${name}</div>
        <div class="value">${value}</div>
        <div class="target">${target}</div>
        ${note ? `<div class="note">${note}</div>` : ''}
      </div>`;

    const totalsBlock = `
      <div class="stats">
        ${statBox('Energy', fmt(tot?.energy, ' kcal'), `target ${t.energy} kcal`, false, '')}
        ${statBox('Protein', fmt(tot?.protein, ' g'), `minimum ${t.proteinMin} g · target ${t.protein} g`, proteinLow, proteinLow ? `Under ${t.proteinMin} g` : '')}
        ${statBox('Net carbs', fmt(tot?.netCarbs, ' g'), `target ${t.netCarbs} g · max ${t.netCarbsMax} g`, carbsHigh, carbsHigh ? `Over ${t.netCarbsMax} g` : '')}
        ${statBox('Fat', fmt(tot?.fat, ' g'), `target ${t.fat} g`, false, '')}
      </div>
      <p class="muted small" style="margin:8px 0 0">
        ${tot ? (tot.source === 'csv' ? `From Cronometer import${tot.completed ? '' : ' (provisional, not marked complete)'}` : 'Entered manually') : 'No totals for today yet.'}
      </p>
      <details>
        <summary>Enter totals</summary>
        <form data-form="totals" class="field-group">
          <div class="inline-fields">
            <label class="field"><span>Energy (kcal)</span><input name="energy" inputmode="decimal" value="${tot?.energy ?? ''}"></label>
            <label class="field"><span>Fat (g)</span><input name="fat" inputmode="decimal" value="${tot?.fat ?? ''}"></label>
            <label class="field"><span>Protein (g)</span><input name="protein" inputmode="decimal" value="${tot?.protein ?? ''}"></label>
            <label class="field"><span>Net carbs (g)</span><input name="netCarbs" inputmode="decimal" value="${tot?.netCarbs ?? ''}"></label>
          </div>
          <p class="muted small">Leave a box blank if you don't know it.</p>
          <button class="btn wide" type="submit">Save totals</button>
        </form>
      </details>`;

    const reviewLink = isSunday(key)
      ? `<div class="card"><strong>It's Sunday.</strong> Time for your <a href="#review">weekly review</a>.</div>`
      : '';

    return `
      ${reviewLink}
      <section class="card">${why}</section>
      <section class="card"><h2>Minimum workout</h2>${timerBlock}</section>
      <section class="card"><h2>Planned meals</h2>${mealRows || '<p class="muted">No meals in your plan yet. Add them in Settings.</p>'}${chosen ? '' : '<p class="muted small">Choose today\u2019s why above to tick these off.</p>'}
        ${treatRow ? `<div style="margin-top:8px;border-top:1px solid var(--line);padding-top:4px">${treatRow}</div>` : ''}
      </section>
      <section class="card"><h2>Daily totals</h2>${totalsBlock}</section>
      <section class="card">
        <div class="row" style="border:0;padding-top:0"><div><h2 style="margin:0">Points</h2><div class="muted small">${totalPoints()} total · streak ${streak()} day${streak() === 1 ? '' : 's'}</div></div>
          <span class="chip">${rp ? `${rp.remaining} to next reward` : 'No reward set'}</span></div>
        <button class="btn secondary wide" style="margin-top:10px" data-action="copy-summary">Copy progress summary</button>
      </section>`;
  }

  // Meals and treats, shown inside Settings.
  function planSection() {
    return `
      <section class="card">
        <h2>Default daily meals</h2>
        <p class="muted small">One meal per line. Changing the order can shift which checkboxes are ticked.</p>
        <form data-form="plan-meals">
          <label class="field"><textarea name="meals" rows="5">${esc(S.plan.meals.join('\n'))}</textarea></label>
          <button class="btn wide" type="submit">Save meals</button>
        </form>
      </section>
      <section class="card">
        <h2>Planned treats</h2>
        <p class="muted small">One per line, as "name | portion". Today shows the first one.</p>
        <form data-form="plan-treats">
          <label class="field"><textarea name="treats" rows="4">${esc(S.plan.treats.map((x) => `${x.name} | ${x.portion}`).join('\n'))}</textarea></label>
          <button class="btn wide" type="submit">Save treats</button>
        </form>
      </section>`;
  }

  // Points progress and reward tiers, shown inside Settings.
  function rewardsSection() {
    const rp = rewardProgress();
    const s = S.settings;
    const bar = rp
      ? `<div style="height:12px;background:var(--accent-soft);border-radius:999px;overflow:hidden;margin:10px 0">
           <div style="height:100%;width:${Math.min(100, (rp.into / rp.tier.points) * 100)}%;background:var(--accent)"></div></div>
         <p>${rp.into} of ${rp.tier.points} points toward <strong>${esc(rp.tier.label)}</strong>.</p>
         <p class="muted small">${rp.remaining} to go. Rewards earned so far: ${rp.earned}.</p>`
      : '<p class="muted">No reward tiers yet. Add one in Settings.</p>';
    return `
      <section class="card">
        <h2>${rp ? `${rp.pts} points` : 'Points'}</h2>
        <p class="muted small">10 points per completed minimum workout, 5 per planned meal.</p>
        ${bar}
      </section>
      <section class="card">
        <h2>Reward tiers</h2>
        <form data-form="tiers">
          <label class="field"><textarea name="tiers" rows="3">${esc(s.rewardTiers.map((x) => `${x.points} | ${x.label}`).join('\n'))}</textarea>
            <small>One per line as "points | reward". Rewards must not be food.</small></label>
          <button class="btn wide" type="submit">Save reward tiers</button>
        </form>
      </section>`;
  }

  function weekKeys(end) {
    return [...Array(7)].map((_, i) => addDays(end, -(6 - i)));
  }

  function weightChart() {
    const pts = [...S.weighins].sort((a, b) => a.date.localeCompare(b.date));
    if (pts.length < 2) return '<p class="muted small">Add at least two weigh-ins to see a trend.</p>';
    const W = 320, H = 140, P = 28;
    const vals = pts.map((p) => p.value);
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = max - min || 1;
    const x = (i) => P + (i * (W - 2 * P)) / (pts.length - 1);
    const y = (v) => H - P - ((v - min) / span) * (H - 2 * P);
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
    const dots = pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="3.5" fill="#3d6b5e"/>`).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight trend">
      <line x1="${P}" y1="${H - P}" x2="${W - P}" y2="${H - P}" stroke="#e4e1d8"/>
      <path d="${path}" fill="none" stroke="#3d6b5e" stroke-width="2"/>${dots}
      <text x="${P}" y="${P - 8}">${max.toFixed(1)}</text>
      <text x="${P}" y="${H - 6}">${min.toFixed(1)}</text>
      <text x="${W - P}" y="${H - 6}" text-anchor="end">${esc(pts[pts.length - 1].date)}</text>
    </svg>`;
  }

  function viewReview() {
    const end = todayKey();
    const weekDays = weekKeys(end);
    const t = S.settings.targets;
    const workouts = weekDays.filter((k) => S.days[k]?.workout).length;
    const mealsDone = weekDays.reduce((s, k) => s + (S.days[k] ? mealsChecked(S.days[k]) : 0), 0);
    const mealsPlanned = weekDays.length * S.plan.meals.length;
    const pts = weekDays.reduce((s, k) => s + (S.days[k] ? dayPoints(S.days[k]) : 0), 0);
    const rev = S.reviews[end] || { followed: '', obstacle: '', change: '' };

    const dayRows = weekDays
      .map((k) => {
        const tot = S.days[k]?.totals;
        const pl = tot && tot.protein !== null && tot.protein < t.proteinMin;
        const cl = tot && tot.netCarbs !== null && tot.netCarbs > t.netCarbsMax;
        const cells = tot
          ? `${fmt(tot.energy)} kcal · P ${fmt(tot.protein)} g${pl ? ' ⚑' : ''} · C ${fmt(tot.netCarbs)} g${cl ? ' ⚑' : ''} · F ${fmt(tot.fat)} g`
          : '<span class="muted">no totals</span>';
        return `<div class="list-item"><span>${prettyDate(k)}</span><span class="small">${cells}</span></div>`;
      })
      .join('');

    const weighRows = [...S.weighins]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map(
        (w, idx) => `<div class="list-item"><span>${esc(w.date)}</span><span>${fmt(w.value)} ${esc(weightUnit())}
          <button class="linkish" data-action="delete-weigh" data-date="${esc(w.date)}">remove</button></span></div>`
      )
      .join('');

    return `
      <section class="card">
        <h2>This week</h2>
        <div class="stats">
          <div class="stat"><div class="name">Workouts</div><div class="value">${workouts} of 7</div></div>
          <div class="stat"><div class="name">Meals ticked</div><div class="value">${mealsDone} of ${mealsPlanned}</div></div>
          <div class="stat"><div class="name">Points</div><div class="value">${pts}</div></div>
          <div class="stat"><div class="name">Streak</div><div class="value">${streak()} day${streak() === 1 ? '' : 's'}</div></div>
        </div>
        <div style="margin-top:12px">${dayRows}</div>
        <p class="muted small">⚑ = protein under ${t.proteinMin} g or net carbs over ${t.netCarbsMax} g.</p>
        <button class="btn secondary wide" data-action="copy-summary">Copy progress summary</button>
      </section>
      <section class="card">
        <h2>Weekly questions</h2>
        <form data-form="review">
          <label class="field"><span>Did I follow my plan?</span><textarea name="followed">${esc(rev.followed)}</textarea></label>
          <label class="field"><span>What got in the way?</span><textarea name="obstacle">${esc(rev.obstacle)}</textarea></label>
          <label class="field"><span>One change for next week</span><textarea name="change">${esc(rev.change)}</textarea></label>
          <button class="btn wide" type="submit">Save review</button>
        </form>
      </section>
      <section class="card">
        <h2>Weight trend</h2>
        ${weightChart()}
        <form data-form="weigh" class="inline-fields" style="margin-top:12px">
          <label class="field"><span>Date</span><input type="date" name="date" value="${end}" required></label>
          <label class="field"><span>Weight (${esc(weightUnit())})</span><input type="number" step="0.1" name="value" inputmode="decimal" required></label>
          <button class="btn wide" style="grid-column:1/-1" type="submit">Add weigh-in</button>
        </form>
        <div style="margin-top:10px">${weighRows || '<p class="muted small">No weigh-ins yet.</p>'}</div>
      </section>`;
  }

  function viewSettings() {
    const s = S.settings;
    const t = s.targets;
    const perm = notifSupported() ? Notification.permission : 'unsupported';
    const numField = (key, label, val, hint = '') =>
      `<label class="field"><span>${label}</span><input type="number" step="any" inputmode="decimal" value="${val}" data-setting="${key}">${hint ? `<small>${hint}</small>` : ''}</label>`;
    return `
      ${accountCard()}
      ${appearanceCard()}
      <section class="card">
        <h2>Your whys</h2>
        <p class="muted small">Add as many as you like, one per line. Pick one each day on Today.</p>
        <form data-form="whys">
          <label class="field"><textarea name="whys" rows="5" placeholder="Why this matters to me…">${esc(S.whys.join('\n'))}</textarea></label>
          <button class="btn wide" type="submit">Save whys</button>
        </form>
      </section>

      ${planSection()}
      ${rewardsSection()}

      <section class="card">
        <h2>Reminders</h2>
        <p class="muted small">Permission: ${esc(perm)}.</p>
        <button class="btn wide" data-action="request-notifications" ${perm === 'granted' || perm === 'unsupported' || perm === 'denied' ? 'disabled' : ''}>Turn on reminders</button>
        ${perm === 'denied' ? '<p class="muted small">Notifications are blocked. Re-enable them in Chrome site settings.</p>' : ''}
        <div class="inline-fields" style="margin-top:12px">
          <label class="field"><span>Morning workout</span><input type="time" value="${s.reminders.morning}" data-setting="reminders.morning"></label>
          <label class="field"><span>Evening check-in</span><input type="time" value="${s.reminders.evening}" data-setting="reminders.evening"></label>
        </div>
        <label class="row" style="border:0"><span>Reminders on</span>
          <input type="checkbox" style="width:24px;height:24px" data-setting="reminders.enabled" ${s.reminders.enabled ? 'checked' : ''}></label>
      </section>

      <section class="card">
        <h2>Nutrition targets</h2>
        <p class="muted small">Each field saves on its own.</p>
        ${numField('targets.energy', 'Daily energy target (kcal)', t.energy)}
        ${numField('targets.protein', 'Protein target (g)', t.protein)}
        ${numField('targets.proteinMin', 'Protein minimum (g)', t.proteinMin, 'Days under this are flagged.')}
        ${numField('targets.netCarbs', 'Net carbs target (g)', t.netCarbs)}
        ${numField('targets.netCarbsMax', 'Net carbs maximum (g)', t.netCarbsMax, 'Days over this are flagged.')}
        ${numField('targets.fat', 'Fat target (g)', t.fat)}
      </section>

      <section class="card">
        <h2>Exercises</h2>
        <p class="muted small">Today's timer uses the time set for the exercise shown. Minutes, minimum ${MIN_EXERCISE_SECONDS / 60}.</p>
        <form data-form="exercises">
          <div id="exercise-rows">
            ${exercises()
              .map(
                (e) => `<div class="inline-fields exercise-row" style="grid-template-columns:2fr 1fr auto;align-items:end;margin-bottom:8px">
                  <label class="field" style="margin:0"><span>Name</span><input name="name" value="${esc(e.name)}" required></label>
                  <label class="field" style="margin:0"><span>Minutes</span><input name="minutes" type="number" min="${MIN_EXERCISE_SECONDS / 60}" step="0.5" value="${+(e.seconds / 60).toFixed(2)}" required></label>
                  <button type="button" class="linkish" data-action="remove-exercise" aria-label="Remove ${esc(e.name)}">Remove</button>
                </div>`
              )
              .join('')}
          </div>
          <button type="button" class="btn secondary wide" data-action="add-exercise">Add exercise</button>
          <button class="btn wide" type="submit" style="margin-top:8px">Save exercises</button>
        </form>
      </section>

      <section class="card">
        <h2>Import Cronometer CSV</h2>
        <p class="muted small">Use the daily summary export. Totals replace any existing data for the same date.</p>
        <input type="file" accept=".csv,text/csv" data-file="csv">
        <div id="csv-result" class="small" style="margin-top:8px"></div>
      </section>

      <section class="card">
        <h2>Backup</h2>
        <button class="btn secondary wide" data-action="export">Export data (JSON)</button>
        <label class="field" style="margin-top:12px"><span>Import backup (JSON)</span><input type="file" accept="application/json,.json" data-file="json"></label>
        <p class="muted small">Importing a backup replaces everything currently stored on this device.</p>
      </section>`;
  }

  // ---------- routing and rendering ----------

  const VIEWS = { today: viewToday, review: viewReview, settings: viewSettings };
  // Plan and Rewards now live in Settings; old links land there.
  const MOVED_TO_SETTINGS = { plan: true, rewards: true };

  function currentView() {
    const h = location.hash.replace('#', '');
    if (MOVED_TO_SETTINGS[h]) return 'settings';
    return VIEWS[h] ? h : 'today';
  }

  function render() {
    const name = currentView();
    // Keep focus and typed text in place while re-rendering the Settings/Plan/Review forms.
    const active = document.activeElement;
    const keepFocus = active && active.closest && active.closest('#view') && active.dataset && active.dataset.setting ? active.dataset.setting : null;
    const scrollY = window.scrollY;
    document.getElementById('view').innerHTML = VIEWS[name]();
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === name) a.classList.add('active');
      else a.classList.remove('active');
    });
    if (keepFocus) {
      const el = document.querySelector(`[data-setting="${keepFocus}"]`);
      if (el) el.focus();
    }
    window.scrollTo(0, scrollY);
    banner();
  }

  // Parse "a.b" setting paths and write one key only.
  function setSetting(path, value) {
    const parts = path.split('.');
    let obj = S.settings;
    for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
    obj[parts[parts.length - 1]] = value;
  }

  // ---------- event wiring ----------

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const earning = ['start-timer', 'done-workout', 'toggle-meal', 'toggle-treat'];
    if (earning.includes(a) && !whyChosen(dayRec(todayKey()))) {
      toast('Choose today\u2019s why first');
      return;
    }
    if (a === 'start-timer') startTimer();
    else if (a === 'done-workout') logWorkout();
    else if (a === 'next-move') {
      S.rotation = (S.rotation + 1) % exercises().length;
      save();
      render();
    } else if (a === 'toggle-meal') toggleMeal(Number(el.dataset.i));
    else if (a === 'toggle-treat') toggleTreat();
    else if (a === 'copy-summary') copySummary();
    else if (a === 'request-notifications') requestNotifications();
    else if (a === 'export') exportJson();
    else if (a === 'sign-in') {
      window.dwSync.signIn().catch((e) => toast(`Sign-in did not finish: ${e.code || e.message}`));
    } else if (a === 'sign-out') {
      window.dwSync.signOut().then(() => toast('Signed out. Data stays on this device.'));
    } else if (a === 'refresh-users') {
      loadAdminUsers();
    } else if (a === 'toggle-admin' || a === 'toggle-disabled') {
      const uid = el.dataset.uid;
      const patch = a === 'toggle-admin'
        ? { role: el.dataset.role === 'admin' ? 'user' : 'admin' }
        : { disabled: el.dataset.disabled !== '1' };
      window.dwSync
        .setUserFlags(uid, patch)
        .then(() => {
          toast('Account updated');
          loadAdminUsers();
        })
        .catch((err) => toast(`Could not update account: ${err.message}`));
    }
    else if (a === 'add-exercise') {
      // Add a row in place so anything already typed in the form is kept.
      const wrap = document.getElementById('exercise-rows');
      const row = document.createElement('div');
      row.className = 'inline-fields exercise-row';
      row.style.cssText = 'grid-template-columns:2fr 1fr auto;align-items:end;margin-bottom:8px';
      row.innerHTML = `<label class="field" style="margin:0"><span>Name</span><input name="name" required></label>
        <label class="field" style="margin:0"><span>Minutes</span><input name="minutes" type="number" min="${MIN_EXERCISE_SECONDS / 60}" step="0.5" value="1" required></label>
        <button type="button" class="linkish" data-action="remove-exercise">Remove</button>`;
      wrap.appendChild(row);
      row.querySelector('input').focus();
    } else if (a === 'remove-exercise') {
      el.closest('.exercise-row').remove();
    } else if (a === 'delete-weigh') {
      S.weighins = S.weighins.filter((w) => w.date !== el.dataset.date);
      save();
      render();
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'why-select') {
      const rec = dayRec(todayKey());
      rec.why = el.value || null;
      save();
      render();
      return;
    }
    if (el.id === 'theme-select') {
      localStorage.setItem(THEME_KEY, el.value);
      applyTheme();
      toast('Appearance updated');
      return;
    }
    if (el.dataset && el.dataset.setting) {
      const path = el.dataset.setting;
      let value;
      if (el.type === 'checkbox') value = el.checked;
      else if (el.type === 'number') value = el.value === '' ? null : Number(el.value);
      else value = el.value;
      if (path === 'reminders.enabled' && value === true && Notification.permission !== 'granted') {
        requestNotifications();
        el.checked = false;
        return;
      }
      if (path === 'why') value = String(value).trim();
      setSetting(path, value);
      save();
      render();
    } else if (el.dataset && el.dataset.file === 'csv' && el.files[0]) {
      importCsvFile(el.files[0], document.getElementById('csv-result'));
    } else if (el.dataset && el.dataset.file === 'json' && el.files[0]) {
      importJson(el.files[0]);
    }
  });

  document.addEventListener('submit', (e) => {
    const form = e.target;
    const kind = form.dataset.form;
    if (!kind) return;
    e.preventDefault();
    const f = new FormData(form);
    const key = todayKey();

    if (kind === 'totals') {
      const num = (v) => (String(v ?? '').trim() === '' ? null : Number(v));
      const rec = dayRec(key);
      rec.totals = {
        energy: num(f.get('energy')),
        protein: num(f.get('protein')),
        netCarbs: num(f.get('netCarbs')),
        fat: num(f.get('fat')),
        source: 'manual',
        completed: true,
        warnings: [],
        importedAt: new Date().toISOString(),
      };
    } else if (kind === 'whys') {
      const seen = new Set();
      S.whys = String(f.get('whys'))
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s && !seen.has(s) && seen.add(s));
    } else if (kind === 'plan-meals') {
      S.plan.meals = String(f.get('meals')).split('\n').map((s) => s.trim()).filter(Boolean);
    } else if (kind === 'plan-treats') {
      S.plan.treats = String(f.get('treats'))
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [name, ...rest] = line.split('|');
          return { name: name.trim(), portion: rest.join('|').trim() || 'one portion' };
        });
    } else if (kind === 'review') {
      S.reviews[key] = {
        followed: String(f.get('followed')).trim(),
        obstacle: String(f.get('obstacle')).trim(),
        change: String(f.get('change')).trim(),
      };
    } else if (kind === 'weigh') {
      const value = Number(f.get('value'));
      const date = String(f.get('date'));
      if (!Number.isFinite(value) || !date) return;
      S.weighins = S.weighins.filter((w) => w.date !== date).concat({ date, value });
    } else if (kind === 'exercises') {
      const rows = [...form.querySelectorAll('.exercise-row')].map((r) => ({
        name: r.querySelector('[name="name"]').value,
        seconds: Math.round(Number(r.querySelector('[name="minutes"]').value) * 60),
      }));
      const list = cleanExercises(rows);
      if (list.length === 0 || list.length !== rows.length) {
        toast(`Each exercise needs a name and at least ${MIN_EXERCISE_SECONDS / 60} minute${MIN_EXERCISE_SECONDS === 60 ? '' : 's'}`);
        return;
      }
      S.exercises = list;
      S.rotation = 0;
    } else if (kind === 'tiers') {
      S.settings.rewardTiers = String(f.get('tiers'))
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [pts, ...rest] = line.split('|');
          return { points: Math.max(1, Math.round(Number(pts.trim())) || 0), label: rest.join('|').trim() || 'Reward' };
        })
        .filter((t) => t.points > 0);
    }

    save();
    toast('Saved');
    render();
  });

  window.addEventListener('hashchange', render);

  // sync.js loads as a module after this script; attach when it is ready.
  window.addEventListener('dwsync-ready', attachSync);
  if (window.dwSync) attachSync();

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkReminders();
  });

  setInterval(checkReminders, 60 * 1000);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.error('Service worker failed', err));
    });
  }

  if (!location.hash) history.replaceState(null, '', '#today');
  applyTheme();
  render();
  checkReminders();
})();
