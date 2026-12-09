'use strict';
// Tuna Republik POS website: "Share this device" (live sync between devices).
// The app asks window.claude.use('db') for a shared store (in the Claude artifact that is Claude's own store). On the
// website this file answers with Supabase, so the app code stays the same in both places.
// - A device shares only after someone signs in on it with a POS staff account (Settings or the top bar: "Share this
//   device"). Until then it keeps working on its own data, exactly as before.
// - Data: public.pos4_docs (collection, id, data jsonb). Row-level security lets only signed-in emails listed in
//   public.app_accounts read or write, so the key below is the public anon key, not a secret.
// - The first device to share uploads its data; later devices switch to the shared data (their own is kept as a backup).
// - Offline: the last shared data is kept on the device, and changes made offline are sent when the connection returns.
(() => {
  const URL_ = 'https://bkecnvjjwotbpretrcxm.supabase.co';
  const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJrZWNudmpqd290YnByZXRyY3htIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIzNTMyMDksImV4cCI6MjEwNzkyOTIwOX0.yoh_sq9QViuueAAM1iBv60TC80ZcDOG_dl1s7kPXyno';
  const TABLE = 'pos4_docs', PAGE = 1000;
  const LOCAL = 'tr.data.v1', BACKUP = 'tr.data.v1.beforeShare';
  const FLAG = 'tr4.share', CACHE = 'tr4.cache', OUTBOX = 'tr4.outbox', ME = 'tr4.me', STAMPS = 'tr4.stamps';
  const COLLS = ['orders', 'shifts', 'batches', 'transfers', 'menu', 'expenses', 'ingredients', 'recipes', 'purchases', 'counts', 'users', 'skuprod', 'skuxfer', 'skuadj', 'imports', 'online', 'loans', 'olmenu'];
  if (!globalThis.supabase?.createClient) return; // library did not load: the app keeps working on this device alone
  const sb = globalThis.supabase.createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'tr4.sb.auth' } });
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } }, del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } } };
  const readJSON = (k, d) => { try { return JSON.parse(ls.get(k) ?? 'null') ?? d; } catch { return d; } };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const split = (path) => { const i = String(path).indexOf('/'); return [path.slice(0, i), path.slice(i + 1)]; }; // 'collection/id'
  const isNet = (e) => /fetch|network|load failed|timeout|offline/i.test(String(e?.message ?? e ?? ''));

  // ---------- who is signed in ----------
  let me = null;
  async function whoAmI() {
    const { data, error } = await sb.rpc('pos2_me');
    if (error) return isNet(error) ? undefined : null; // undefined = offline, could not check
    return data?.[0] ?? null;
  }

  // ---------- sign-in box ----------
  function signInBox({ title, intro, cancel }) {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:48px 16px;background:rgba(0,0,0,.35);overflow:auto';
      box.innerHTML = `<form class="card" style="width:100%;max-width:440px;display:grid;gap:12px;padding:24px;background:var(--surface,#fff)">
        <h2 style="margin:0;font-size:20px">${esc(title)}</h2><p class="muted" style="margin:0">${intro}</p>
        <div class="field"><label for="c4-email">Email</label><input id="c4-email" type="email" autocomplete="username" required></div>
        <div class="field"><label for="c4-pw">Password</label><input id="c4-pw" type="password" autocomplete="current-password" required></div>
        <div><button type="button" class="linkbtn" data-c4="forgot">Forgot password?</button></div>
        <div id="c4-err" role="alert" style="color:var(--bad,#b42318);min-height:1em"></div>
        <div class="row" style="display:flex;gap:8px"><button type="button" class="btn grow" data-c4="cancel" style="flex:1">${esc(cancel)}</button><button class="btn primary grow" type="submit" style="flex:1">Sign in</button></div></form>`;
      document.body.appendChild(box); box.querySelector('#c4-email').focus();
      const form = box.querySelector('form'), err = box.querySelector('#c4-err'), btn = form.querySelector('button[type=submit]');
      box.querySelector('[data-c4=cancel]').addEventListener('click', () => { box.remove(); resolve(null); });
      // Forgot password: Supabase emails a link; opening it on this website shows the "Set a new password" box below.
      box.querySelector('[data-c4=forgot]').addEventListener('click', async () => {
        const email = form['c4-email'].value.trim();
        err.style.color = 'var(--bad,#b42318)';
        if (!email.includes('@') || !email.includes('.')) { err.textContent = 'Type your email above first, then tap Forgot password.'; form['c4-email'].focus(); return; }
        err.textContent = 'Sending…';
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' });
        if (error) { err.textContent = isNet(error) ? 'No internet connection. Try again when online.' : /rate|seconds|too many/i.test(error.message) ? 'An email was sent a moment ago. Wait a few minutes, then try again.' : error.message; return; }
        err.style.color = 'var(--ink,#0b0b0b)';
        err.textContent = 'Check your email (also Spam) for “Reset Your Password”. Open the link on this device to set a new password.';
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); btn.disabled = true; btn.textContent = 'Signing in…'; err.textContent = '';
        const { error } = await sb.auth.signInWithPassword({ email: form['c4-email'].value.trim(), password: form['c4-pw'].value });
        let who = null;
        if (!error) { who = await whoAmI(); if (!who) await sb.auth.signOut(); }
        btn.disabled = false; btn.textContent = 'Sign in';
        if (error) { err.textContent = error.message === 'Invalid login credentials' ? 'Wrong email or password.' : isNet(error) ? 'No internet connection. Try again when online.' : error.message; return; }
        if (!who) { err.textContent = 'That account is not set up for the POS.'; return; }
        box.remove(); resolve(who);
      });
    });
  }
  // Opened from the "Reset Your Password" email: Supabase signs this device in for the reset; ask for the new password.
  function newPasswordBox() {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:48px 16px;background:rgba(0,0,0,.35);overflow:auto';
    box.innerHTML = `<form class="card" style="width:100%;max-width:440px;display:grid;gap:12px;padding:24px;background:var(--surface,#fff)">
      <h2 style="margin:0;font-size:20px">Set a new password</h2><p class="muted" style="margin:0">For the Tuna Republik POS staff account. Use at least 8 characters.</p>
      <div class="field"><label for="c4-new">New password</label><input id="c4-new" type="password" autocomplete="new-password" minlength="8" required></div>
      <div class="field"><label for="c4-new2">Type it again</label><input id="c4-new2" type="password" autocomplete="new-password" minlength="8" required></div>
      <div id="c4-err2" role="alert" style="color:var(--bad,#b42318);min-height:1em"></div>
      <div class="row" style="display:flex;gap:8px"><button type="button" class="btn grow" data-c4="later" style="flex:1">Not now</button><button class="btn primary grow" type="submit" style="flex:1">Save password</button></div></form>`;
    document.body.appendChild(box); box.querySelector('#c4-new').focus();
    const form = box.querySelector('form'), err = box.querySelector('#c4-err2'), btn = form.querySelector('button[type=submit]');
    box.querySelector('[data-c4=later]').addEventListener('click', () => box.remove());
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const pw = form['c4-new'].value;
      if (pw.length < 8) { err.textContent = 'Use at least 8 characters.'; return; }
      if (pw !== form['c4-new2'].value) { err.textContent = 'The two passwords are not the same.'; return; }
      btn.disabled = true; btn.textContent = 'Saving…';
      const { error } = await sb.auth.updateUser({ password: pw });
      btn.disabled = false; btn.textContent = 'Save password';
      if (error) { err.textContent = isNet(error) ? 'No internet connection. Try again when online.' : /same|different/i.test(error.message) ? 'That is the old password. Choose a new one.' : error.message; return; }
      form['c4-new'].value = form['c4-new2'].value = '';
      const shared = ls.get(FLAG) === '1';
      form.innerHTML = `<h2 style="margin:0;font-size:20px">Password changed</h2><p class="muted" style="margin:0">Use the new password when you sign in on your other devices.${shared ? '' : ' This device is signed in now.'}</p>
        <div class="row" style="display:flex;gap:8px">${shared ? '<button type="button" class="btn primary grow" data-c4="ok" style="flex:1">OK</button>' : '<button type="button" class="btn grow" data-c4="ok" style="flex:1">Close</button><button type="button" class="btn primary grow" data-c4="share" style="flex:1">Share this device</button>'}</div>`;
      form.querySelector('[data-c4=ok]').addEventListener('click', () => (shared ? location.reload() : box.remove()));
      form.querySelector('[data-c4=share]')?.addEventListener('click', () => { box.remove(); share(); });
    });
  }
  sb.auth.onAuthStateChange((ev) => {
    if (ev !== 'PASSWORD_RECOVERY') return;
    if (document.body) setTimeout(newPasswordBox, 0); else addEventListener('DOMContentLoaded', () => setTimeout(newPasswordBox, 0), { once: true });
  });
  function note(msg) {
    const n = document.createElement('div');
    n.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:rgba(255,255,255,.85);font:600 16px system-ui';
    n.textContent = msg; document.body.appendChild(n); return n;
  }

  // ---------- turn sharing on / off ----------
  async function share() {
    let who = (await sb.auth.getSession()).data.session ? await whoAmI() : null;
    if (!who) who = await signInBox({ title: 'Share this device', intro: 'Sign in with the Tuna Republik POS staff account. Every device signed in with it sees the same orders, menu, photos and settings, live.', cancel: 'Cancel' });
    if (!who) return;
    const wait = note('Connecting…');
    try {
      const { count, error } = await sb.from(TABLE).select('id', { count: 'exact', head: true });
      if (error) throw error;
      if (!count) {
        // first device: its own data becomes the shared data
        wait.textContent = 'Uploading this device’s data…';
        const d = readJSON(LOCAL, {}), rows = [];
        for (const c of COLLS) for (const [id, data] of Object.entries(d[c] ?? {})) if (data) rows.push({ collection: c, id, data });
        if (d.config) rows.push({ collection: 'config', id: 'main', data: d.config });
        for (let i = 0; i < rows.length; i += 40) {
          const { error: e2 } = await sb.from(TABLE).upsert(rows.slice(i, i + 40), { onConflict: 'collection,id' });
          if (e2) throw e2;
          wait.textContent = `Uploading this device’s data… ${Math.min(rows.length, i + 40)} of ${rows.length}`;
        }
      } else {
        wait.remove();
        if (!confirm(`Other devices already share data (${count} records). This device will switch to the shared data. Its own data is kept on it as a backup. Continue?`)) return;
        const own = ls.get(LOCAL); if (own) ls.set(BACKUP, own);
      }
      ls.set(FLAG, '1'); ls.set(ME, JSON.stringify(who)); ls.del(CACHE); ls.del(OUTBOX); ls.del(STAMPS);
      location.reload();
    } catch (e) {
      wait.remove();
      alert('Could not share this device: ' + (isNet(e) ? 'no internet connection.' : (e?.message ?? e)));
    }
  }
  async function stop() {
    if (!confirm('Stop sharing on this device? It keeps a copy of the shared data and works on its own from now on.')) return;
    if (Object.keys(readJSON(OUTBOX, {})).length && !confirm('Some changes made offline have not reached the other devices yet. Stop anyway?')) return;
    // keep the latest shared data as this device's own data
    const d = {}; for (const c of COLLS) d[c] = cache[c] ?? {}; if (cache.config?.main) d.config = cache.config.main;
    ls.set(LOCAL, JSON.stringify(d));
    ls.del(FLAG); ls.del(CACHE); ls.del(OUTBOX); ls.del(ME); ls.del(STAMPS);
    try { await sb.auth.signOut(); } catch { /* offline: the session simply stays unused */ }
    location.reload();
  }

  // ---------- shared documents ----------
  const cache = {};             // collection -> { id: data }
  const subs = {};              // collection -> Set(callback)
  const docSubs = {};           // 'c/id' -> Set(callback)
  const pending = new Map();    // 'c/id' -> writes in flight; realtime echoes for it are ignored meanwhile
  let outbox = readJSON(OUTBOX, {}); // 'c/id' -> data, changes still to send
  let loaded = false;
  const api = { offline: false };
  const snap = (m) => ({ docs: Object.entries(m).map(([id, d]) => ({ id, data: () => d })) });
  const emit = (c) => {
    for (const cb of subs[c] ?? []) cb(snap(cache[c] ?? {}));
    for (const [k, set] of Object.entries(docSubs)) if (k.startsWith(c + '/')) { const d = cache[c]?.[k.slice(c.length + 1)]; for (const cb of set) cb({ exists: d !== undefined, data: () => d }); }
  };
  // stamps: 'c/id' -> the record's server time (updated_at, ms). With them a device catches up by fetching only the
  // records that changed, instead of every record with its photos (the menus alone are about 1.4 MB).
  const stamps = {};
  let seen = 0, lastSync = 0;
  const stamp = (t) => { const v = Date.parse(t ?? ''); return Number.isFinite(v) ? v : 0; };
  let cacheT = 0;
  const keepCache = () => {
    clearTimeout(cacheT);
    cacheT = setTimeout(() => { if (ls.set(CACHE, JSON.stringify(cache))) ls.set(STAMPS, JSON.stringify({ seen, rows: stamps })); else ls.del(STAMPS); }, 800);
  };
  const keepOutbox = () => ls.set(OUTBOX, JSON.stringify(outbox));
  function overlayOutbox(m) { for (const [k, data] of Object.entries(outbox)) { const [c, id] = split(k); (m[c] ??= {})[id] = data; } }
  async function loadAll() {
    const fresh = {}, st = {};
    let top = 0;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb.from(TABLE).select('collection,id,data,updated_at').order('collection').order('id').range(from, from + PAGE - 1);
      if (error) throw error;
      for (const r of data) { (fresh[r.collection] ??= {})[r.id] = r.data; const t = stamp(r.updated_at); st[r.collection + '/' + r.id] = t; if (t > top) top = t; }
      if (data.length < PAGE) break;
    }
    for (const k of Object.keys(stamps)) delete stamps[k];
    Object.assign(stamps, st); seen = top; lastSync = Date.now();
    for (const k of pending.keys()) { const [c, id] = split(k); if (cache[c]?.[id] !== undefined) (fresh[c] ??= {})[id] = cache[c][id]; }
    overlayOutbox(fresh);
    for (const c of new Set([...Object.keys(cache), ...Object.keys(fresh), ...Object.keys(subs)])) { cache[c] = fresh[c] ?? {}; emit(c); }
    loaded = true; api.offline = false; keepCache();
  }
  // Catch up: list the records changed since the newest one this device has (small: no data), fetch only those that are
  // newer than this device's copy, and reload everything only if a record went missing or very many changed.
  async function catchUp() {
    if (!seen) return loadAll();
    const since = new Date(seen - 10000).toISOString();
    const [list, all] = await Promise.all([
      sb.from(TABLE).select('collection,id,updated_at').gte('updated_at', since).order('updated_at').limit(PAGE),
      sb.from(TABLE).select('id', { count: 'exact', head: true }),
    ]);
    if (list.error) throw list.error;
    if (all.error) throw all.error;
    const need = list.data.filter((r) => stamp(r.updated_at) > (stamps[r.collection + '/' + r.id] ?? 0));
    const known = new Set([...Object.keys(stamps), ...need.map((r) => r.collection + '/' + r.id)]).size;
    if (all.count !== known || need.length > 25 || list.data.length >= PAGE) return loadAll();
    const touched = new Set();
    for (const r of need) {
      const { data, error } = await sb.from(TABLE).select('collection,id,data,updated_at').eq('collection', r.collection).eq('id', r.id).maybeSingle();
      if (error) throw error;
      if (data && take(data)) touched.add(data.collection);
    }
    for (const c of touched) emit(c);
    if (need.length) keepCache();
    lastSync = Date.now(); api.offline = false;
  }
  // a record from the server: note its time; use it unless this device has its own newer change waiting to send
  function take(r) {
    const k = r.collection + '/' + r.id, t = stamp(r.updated_at);
    if (t > (stamps[k] ?? 0)) stamps[k] = t;
    if (t > seen) seen = t;
    if (pending.get(k) || outbox[k] !== undefined) return false;
    (cache[r.collection] ??= {})[r.id] = r.data;
    return true;
  }
  function onChange(p) {
    const row = p.eventType === 'DELETE' ? p.old : p.new;
    if (!row?.collection || !row.id) return;
    const k = row.collection + '/' + row.id;
    if (p.eventType === 'DELETE') delete stamps[k]; else { const t = stamp(row.updated_at); if (t > (stamps[k] ?? 0)) stamps[k] = t; if (t > seen) seen = t; }
    if (pending.get(k) || outbox[k] !== undefined) return;
    const m = (cache[row.collection] ??= {});
    if (p.eventType === 'DELETE') delete m[row.id]; else m[row.id] = row.data;
    emit(row.collection); keepCache();
  }
  async function flush() {
    for (const [k, data] of Object.entries(outbox)) {
      const [c, id] = split(k);
      const { error } = await sb.from(TABLE).upsert({ collection: c, id, data }, { onConflict: 'collection,id' });
      if (error) { if (isNet(error)) { api.offline = true; return; } delete outbox[k]; keepOutbox(); continue; }
      if (outbox[k] === data) { delete outbox[k]; keepOutbox(); }
    }
    api.offline = false;
  }
  // Send waiting changes, then catch up. One at a time; a request made meanwhile runs once more afterwards.
  let syncing = null, syncAgain = false;
  function sync() {
    if (syncing) { syncAgain = true; return syncing; }
    syncing = flush().then(() => (api.offline ? null : catchUp())).catch(() => { api.offline = true; })
      .finally(() => { syncing = null; if (syncAgain) { syncAgain = false; sync(); } });
    return syncing;
  }
  // Live changes come through a realtime channel (about a third of a second). Phones and tablets lose it when they sleep
  // or the connection drops, so: a closed channel is opened again (waiting 1, 2, 4 ... 30 s), and the device catches up
  // when it wakes, when the connection returns, on every (re)subscribe and every 30 s while the screen is on.
  let chan = null, chanOk = false, chanT = 0, tries = 0, hiddenAt = 0;
  function subscribe() {
    clearTimeout(chanT);
    if (chan) { const old = chan; chan = null; sb.removeChannel(old).catch(() => {}); }
    chanOk = false;
    const mine = sb.channel('tr4-docs-' + Date.now().toString(36));
    chan = mine;
    mine.on('postgres_changes', { event: '*', schema: 'public', table: TABLE }, onChange).subscribe((status) => {
      if (chan !== mine) return; // an old channel closing
      if (status === 'SUBSCRIBED') { chanOk = true; tries = 0; sync(); return; }
      chanOk = false;
      if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        tries++; clearTimeout(chanT); chanT = setTimeout(subscribe, Math.min(30000, 1000 * 2 ** Math.min(tries - 1, 5)));
      }
    });
  }
  function wake() {
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (!chanOk || away > 60000) subscribe(); // after a long sleep the old connection is usually dead without saying so
    else sync();
  }
  let started = false;
  function start() {
    if (started) return; started = true;
    subscribe();
    addEventListener('online', wake);
    addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else wake(); });
    setInterval(() => {
      if (Object.keys(outbox).length || api.offline) sync();
      else if (!document.hidden && Date.now() - lastSync > 25000) { if (chanOk) sync(); else subscribe(); }
    }, 15000);
  }
  // Apply a change locally at once (so every screen updates), then send it. Offline: keep it and send it later.
  async function write(c, id, data) {
    const k = c + '/' + id;
    pending.set(k, (pending.get(k) ?? 0) + 1);
    (cache[c] ??= {})[id] = data; emit(c); keepCache();
    try {
      const { error } = await sb.from(TABLE).upsert({ collection: c, id, data }, { onConflict: 'collection,id' });
      if (error && !isNet(error)) throw Object.assign(new Error(error.code === '42501' ? 'You do not have permission to save this. Sign in again on this device.' : error.message), { code: error.code });
      if (error) { outbox[k] = data; keepOutbox(); api.offline = true; }
      else if (outbox[k] !== undefined) { delete outbox[k]; keepOutbox(); }
    } catch (e) {
      if (isNet(e)) { outbox[k] = data; keepOutbox(); api.offline = true; return; }
      setTimeout(() => loadAll().catch(() => {}), 0);
      throw e;
    } finally {
      const n = pending.get(k) - 1;
      if (n > 0) pending.set(k, n); else pending.delete(k);
    }
  }
  const db = {
    collection(c) {
      return {
        onSnapshot(cb) {
          (subs[c] ??= new Set()).add(cb);
          if (loaded) cb(snap(cache[c] ?? {}));
          start();
          return () => subs[c].delete(cb);
        },
        doc: (id) => db.doc(c + '/' + id),
      };
    },
    doc(path) {
      const [c, id] = split(path);
      return {
        set: (data) => write(c, id, data),
        onSnapshot(cb) {
          (docSubs[path] ??= new Set()).add(cb);
          if (loaded) { const d = cache[c]?.[id]; cb({ exists: d !== undefined, data: () => d }); }
          start();
          return () => docSubs[path].delete(cb);
        },
      };
    },
  };

  // ---------- start-up ----------
  const ready = (async () => {
    if (ls.get(FLAG) !== '1') return null; // this device has not been shared: it keeps its own data
    const { data } = await sb.auth.getSession();
    let who = data.session ? await whoAmI() : null;
    if (who === undefined) who = readJSON(ME, null) ?? { email: data.session.user.email }; // offline: trust the saved sign-in
    if (!who) {
      if (!document.body) await new Promise((r) => addEventListener('DOMContentLoaded', r, { once: true }));
      who = await signInBox({ title: 'Sign in to keep sharing', intro: 'This device shares live data with your other devices. Sign in again with the POS staff account.', cancel: 'Use this device alone' });
      if (!who) { ls.del(FLAG); location.reload(); return new Promise(() => {}); }
    }
    me = who; ls.set(ME, JSON.stringify(me));
    // show the last shared data at once (also when offline), then refresh from the server
    const saved = readJSON(CACHE, null);
    if (saved) {
      Object.assign(cache, saved); overlayOutbox(cache); loaded = true;
      const st = readJSON(STAMPS, null);
      if (st && st.rows && Number(st.seen) > 0) { Object.assign(stamps, st.rows); seen = Number(st.seen); }
    }
    sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && ls.get(FLAG) === '1') location.reload(); });
    return db;
  })();

  // ---------- new website version ----------
  // An open screen keeps the version it loaded until it reloads. Check for a newer one every minute and when the screen
  // wakes. Reload by itself when nobody is in the middle of something (no cart, dialog or typing for a minute, nothing
  // waiting to send); otherwise show an Update button.
  let ver = null, verNew = false, lastUse = Date.now();
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { lastUse = Date.now(); }, { capture: true, passive: true });
  const etag = (f) => fetch(f, { method: 'HEAD', cache: 'no-store' }).then((r) => (r.ok ? r.headers.get('etag') || '' : ''));
  const busy = () => {
    try { if (globalThis.TRBusy?.()) return true; } catch { return true; }
    return !!document.querySelector('.scrim, #app input:focus, #app textarea:focus') || pending.size > 0 || Object.keys(outbox).length > 0;
  };
  function updateNow() {
    if (document.hidden || (Date.now() - lastUse > 60000 && !busy())) { location.reload(); return; }
    if (!document.body || document.getElementById('tr4-update')) return;
    const b = document.createElement('div');
    b.id = 'tr4-update';
    b.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9998;display:flex;gap:12px;align-items:center;padding:8px 8px 8px 16px;border-radius:12px;background:#0b0b0b;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);max-width:calc(100vw - 32px)';
    b.innerHTML = '<span>A new version of the POS is ready.</span><button type="button" style="min-height:36px;padding:0 16px;border:0;border-radius:8px;background:#F5A04A;color:#0b0b0b;font:700 14px system-ui,sans-serif;cursor:pointer">Update</button>';
    b.querySelector('button').addEventListener('click', () => location.reload());
    document.body.appendChild(b);
  }
  async function checkVersion() {
    if (verNew) return updateNow();
    if (document.hidden) return;
    let v;
    try { v = (await Promise.all(['./', 'app/cloud4.js'].map(etag))).join('|'); } catch { return; }
    if (v.split('|').some((x) => !x)) return; // offline or no answer: nothing to compare
    if (ver === null) { ver = v; return; }
    if (v !== ver) { verNew = true; updateNow(); }
  }
  if (globalThis.fetch && globalThis.document) {
    checkVersion();
    setInterval(checkVersion, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
  }

  // FB Loan documents: a private Storage bucket (loan-files). Only signed-in POS accounts can upload or read; files
  // open through links that expire after 10 minutes. Senior/PWD ID photos use their own private bucket (id-photos),
  // sign-in photos of the User activity log too (login-photos).
  const FILES = 'loan-files', BUCKETS = ['loan-files', 'id-photos', 'login-photos'];
  const bk = (b) => (BUCKETS.includes(b) ? b : FILES);
  async function fileUp(blob, name, bucket) {
    if (!me) throw new Error('turn on live sync on this device (Share this device)');
    const ext = (String(name ?? '').match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? 'bin').toLowerCase();
    const path = new Date().toISOString().slice(0, 7) + '/' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10) + '.' + ext;
    const { error } = await sb.storage.from(bk(bucket)).upload(path, blob, { contentType: blob.type || undefined, upsert: false });
    if (error) throw new Error(isNet(error) ? 'no internet connection' : error.message);
    return path;
  }
  async function fileUrl(path, bucket) {
    const { data, error } = await sb.storage.from(bk(bucket)).createSignedUrl(path, 600);
    if (error) throw new Error(isNet(error) ? 'no internet connection' : error.message);
    return data.signedUrl;
  }
  // Settings > Users > User activity log: its own table (public.pos4_actlog), read on demand and not kept in the
  // device's copy of the shared data, so a long log never fills the phone. Rows can be added and read, never changed.
  async function logAdd(row) {
    if (!me) throw new Error('turn on live sync on this device (Share this device)');
    const { error } = await sb.from('pos4_actlog').insert(row);
    if (error) throw new Error(isNet(error) ? 'no internet connection' : error.message);
  }
  async function logList({ from, to, limit } = {}) {
    if (!me) throw new Error('turn on live sync on this device (Share this device)');
    let q = sb.from('pos4_actlog').select('id,at,kind,user_id,user_name,role,branch,device,photo,photo_note').order('at', { ascending: false }).limit(Math.min(Math.max(+limit || 100, 1), 1000));
    if (from) q = q.gte('at', from);
    if (to) q = q.lt('at', to);
    const { data, error } = await q;
    if (error) throw new Error(isNet(error) ? 'no internet connection' : error.message);
    return data ?? [];
  }
  // Ordering by QR code (website /order): a customer's phone is not signed in, so it may call only the public
  // pos4_pub_* database functions (online menu, photos, payment QR, place an order, its own order's progress).
  async function pub(fn, args) {
    if (!/^pos4_pub_[a-z]+$/.test(String(fn))) throw new Error('not allowed');
    const { data, error } = await sb.rpc(fn, args ?? {});
    if (error) throw new Error(isNet(error) ? 'no internet connection' : error.message || 'request failed');
    return data;
  }
  // patch364: staff-only database functions (POS passwords: pos4_staff_*). The server checks that this device is signed in
  // with the POS staff account; the passwords themselves stay in a locked table that only those functions can reach.
  async function staff(fn, args) {
    if (!/^pos4_staff_[a-z]+$/.test(String(fn))) throw new Error('not allowed');
    const { data, error } = await sb.rpc(fn, args ?? {});
    if (error) throw new Error(isNet(error) ? 'no internet connection' : error.message || 'request failed');
    return data;
  }
  globalThis.TRCloud = { share, stop, fileUp, fileUrl, pub, staff, logAdd, logList, buckets: BUCKETS.slice(), get me() { return me; }, get offline() { return api.offline || Object.keys(outbox).length > 0; } };
  globalThis.claude = Object.assign(globalThis.claude ?? {}, {
    use: async (name) => (name === 'db' ? ready : null),
  });
})();
