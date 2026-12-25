/* Pushyara backend adapter. app.js and report.js talk only to window.BACKEND.
   artifact: wraps window.claude (db, user) with the same document paths and progress format as before.
   web: supabase-js v2, used only when config.js has set window.PUSHYARA_CONFIG.
   Interface: kind, init(), signedIn(), loadProgress(), saveProgress(progress, changedIds), loadSettings(), loadDaily(),
   loadLedger(localItems), saveLedger(item), listReports(), saveReport(r), lesson(meta, file, loadFile), search(words) (web), paidTexts(lang) (web), newId() */
(function () {
'use strict';
const clone = x => JSON.parse(JSON.stringify(x));

function artifact() {
  let db = null, uid = null;
  return {
    kind: 'artifact',
    signedIn: () => !!(db && uid),
    async init() {
      const [d, u] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('user')]);
      if (!d || !u) return null;
      const id = await u.id(); const owner = (await u.isOwner?.()) ?? false;
      if (!id) return { uid: null, owner };
      db = d; uid = id;
      return { uid, owner };
    },
    async loadProgress() { const s = await db.doc(`data/users/${uid}/progress`).get(); return s.exists ? clone(s.data() || {}) : null; },
    async saveProgress(progress) { await db.doc(`data/users/${uid}/progress`).set(clone(progress)); },
    async loadSettings() { return null; },
    async loadDaily() { const s = await db.doc(`data/users/${uid}/daily`).get(); return s.exists ? s.data() : null; },
    async loadLedger(local) {
      const ls = await db.collection(`data/users/${uid}/ledger`).get();
      const remote = []; for (const x of (ls.docs || [])) remote.push({ id: x.id, ...clone(x.data() || {}) });
      const ids = new Set(remote.map(x => x.id)); for (const x of local) if (!ids.has(x.id)) { remote.push(x); db.doc(`data/users/${uid}/ledger/${x.id}`).set(x).catch(() => {}); }
      return remote;
    },
    async saveLedger(x) { await db.doc(`data/users/${uid}/ledger/${x.id}`).set(x); },
    async listReports() { const s = await db.collection(`data/users/${uid}/reports`).get(); return (s.docs || []).map(d => ({ id: d.id, ...clone(d.data() || {}) })); },
    async saveReport(r) { await db.doc(`data/users/${uid}/reports/${r.id}`).set(clone(r)); }
  };
}

function web(cfg) {
  const sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  let user = null, tier = 0, cache = Object.create(null);
  const ok = r => { if (r.error) throw r.error; return r.data; };
  const reset = () => { cache = Object.create(null); };
  let refused = 0;   // entries the server will never accept, so the screen can say so
  // what still has to reach the server; survives reloads and offline spells
  const queue = () => { const q = get('jp-queue', {}); return { lessons: q.lessons || [], ledger: q.ledger || [], settings: !!q.settings }; };
  const enqueue = (kind, ids) => { const q = queue(); if (kind === 'settings') q.settings = true; else q[kind] = [...new Set(q[kind].concat(ids))]; set('jp-queue', q); };
  const dequeue = (kind, id) => { const q = queue(); if (kind === 'settings') q.settings = false; else q[kind] = q[kind].filter(x => x !== id); set('jp-queue', q); };
  const permanent = e => e && /^(23|22)/.test(String(e.code || ''));   // bad row or unknown lesson: retrying can never work
  /* Accounts are closed, and the site is a read-only library that says sign-in opens soon, in two cases:
     1. there is no contact yet, or the privacy and terms pages still have blanks: nobody can agree to them or ask for their data to be deleted;
     2. the server has no my_tier() yet. A network failure proves nothing, so that is asked again. */
  let closed = cfg.SUPPORT && String(cfg.SUPPORT).trim() && cfg.LEGAL_READY ? null : true;
  const noFunction = r => !!(r && r.error) && (r.error.code === 'PGRST202' || r.error.code === '42883' || /could not find the function/i.test(r.error.message || ''));
  async function isClosed() {
    if (closed === null) { try { const r = await sb.rpc('my_tier'); if (noFunction(r)) closed = true; else if (!r.error || r.error.code) closed = false; } catch (e) {} }
    return closed === true;
  }
  let flushing = null;
  function flush() {
    if (!flushing) flushing = (async () => {
      if (!user) return;
      const uid = user.id, p = get('jp-progress', {});
      for (const id of queue().lessons) {
        const s = p.scores && p.scores[id];
        if (!s) { dequeue('lessons', id); continue; }
        const at = s.at || new Date().toISOString();
        const r = await sb.from('lesson_progress').upsert({ user_id: uid, lesson_id: id, best: s.best, last: s.last, attempts: Math.min(100000, Math.max(1, s.n || 1)), last_at: at, done_on: (p.done && p.done[id]) || null, hist: (s.hist || []).slice(-20) }, { onConflict: 'user_id,lesson_id' });
        if (r.error && !permanent(r.error)) throw r.error;
        dequeue('lessons', id);
      }
      if (queue().settings) {
        ok(await sb.from('settings').upsert({ user_id: uid, data: { gate: p.gate === true, onboarded: !!p.onboarded, myChart: p.myChart || null }, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }));
        dequeue('settings');
      }
      const ledger = get('jp-ledger', []);
      for (const id of queue().ledger) {
        const x = ledger.find(i => i.id === id);
        if (x) { const r = await sb.from('ledger').upsert({ user_id: uid, id, data: x, updated_at: new Date().toISOString() }, { onConflict: 'user_id,id' }); if (r.error && !permanent(r.error)) throw r.error; if (r.error) refused++; }
        dequeue('ledger', id);
      }
    })().finally(() => { flushing = null; });
    return flushing;
  }
  const minTier = l => l.field ? (l.idx === 0 ? 0 : 1) : l.extra ? 1 : l.stage <= 0 ? 0 : l.stage <= 6 ? 1 : 2;
  const toDoc = (l, row) => ({ id: l.id, title: l.title, mins: l.mins, body: row.body, listen: row.listen || '', sources: row.sources || [], quiz: row.quiz || [] });
  const QUALITY = { exact: 'certificate', 15: 'family', 60: 'approx', unknown: 'unknown' };
  const CONF = { certificate: 'exact', family: '15', approx: '60', unknown: 'unknown' };
  const chartRow = r => ({ id: r.id, user_id: user.id, label: String(r.input.name).slice(0, 80), birth_date: r.input.date, birth_time: r.input.time, place: String(r.input.place).slice(0, 120), lat: r.input.lat, lon: r.input.lon, tz: String(r.input.tz || 'Asia/Kolkata').slice(0, 60), time_quality: QUALITY[r.input.conf] || 'unknown' });
  const isUuid = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const newId = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

  async function saveReport(r) {
    if (!isUuid(r.id)) return;
    ok(await sb.from('charts').upsert(chartRow(r), { onConflict: 'id' }));
    // ticks, notes and tracker answers have no column in charts; they ride in the ledger table under an "rs-" id
    const state = { kind: 'report-state', lang: r.lang, confirms: r.confirms, outcomes: r.outcomes, ifthen: r.ifthen };
    ok(await sb.from('ledger').upsert({ user_id: user.id, id: 'rs-' + r.id, data: state, updated_at: new Date().toISOString() }, { onConflict: 'user_id,id' }));
  }

  return {
    kind: 'web', sb, newId, saveReport, flush, isClosed, missing: e => noFunction({ error: e }),
    refused: () => { const n = refused; refused = 0; return n; },
    signedIn: () => !!user,
    user: () => user,
    tier: () => tier,
    async init() {
      if (await isClosed()) { user = null; tier = 0; return null; }
      const { data } = await sb.auth.getSession();
      const next = data && data.session ? data.session.user : null;
      if ((next && next.id) !== (user && user.id)) reset();
      user = next;
      if (!user) { tier = 0; return null; }
      const r = await sb.rpc('my_tier');
      if (!r.error) { const t = Number(r.data) || 0; if (t !== tier) reset(); tier = t; set('jp-tier', { uid: user.id, tier }); }
      else { const c = get('jp-tier', null); tier = c && c.uid === user.id ? c.tier : 0; }
      return { uid: user.id, owner: false, tier, email: user.email };
    },
    forget() { user = null; tier = 0; reset(); },
    async loadProgress() {
      const rows = ok(await sb.from('lesson_progress').select('lesson_id,best,last,attempts,last_at,done_on,hist').eq('user_id', user.id));
      const out = { done: {}, scores: {} };
      for (const x of rows) { out.scores[x.lesson_id] = { best: x.best, last: x.last, n: x.attempts, at: new Date(x.last_at).toISOString(), hist: x.hist || [] }; if (x.done_on) out.done[x.lesson_id] = x.done_on; }
      return out;
    },
    async loadSettings() { const rows = ok(await sb.from('settings').select('data').eq('user_id', user.id)); return rows[0] ? rows[0].data : null; },
    async saveProgress(progress, changedIds) {
      if (changedIds && changedIds.length) enqueue('lessons', changedIds);
      enqueue('settings');
      await flush();
    },
    async loadDaily() { const rows = ok(await sb.from('daily_briefs').select('data').eq('user_id', user.id).order('day', { ascending: false }).limit(1)); return rows[0] ? rows[0].data : null; },
    async loadLedger(local) {
      const rows = ok(await sb.from('ledger').select('id,data').eq('user_id', user.id));
      const map = new Map(rows.filter(x => !String(x.id).startsWith('rs-')).map(x => [x.id, { ...x.data, id: x.id }]));
      const pending = new Set(queue().ledger), mine = [];
      for (const x of local) if (!map.has(x.id) || pending.has(x.id)) { map.set(x.id, x); mine.push(x.id); }
      if (mine.length) enqueue('ledger', mine);
      return [...map.values()].sort((a, b) => String(b.made).localeCompare(String(a.made)));
    },
    async saveLedger(x) { enqueue('ledger', [x.id]); await flush(); },
    async listReports() {
      const [c, s] = await Promise.all([sb.from('charts').select('*').eq('user_id', user.id), sb.from('ledger').select('id,data').eq('user_id', user.id).like('id', 'rs-%')]);
      const states = Object.fromEntries(ok(s).map(x => [x.id.slice(3), x.data]));
      return ok(c).map(x => { const st = states[x.id] || {}; return { id: x.id, created: x.created_at, lang: st.lang || 'en', confirms: st.confirms || {}, outcomes: st.outcomes || {}, ifthen: st.ifthen || ['', '', ''], letter: '',
        input: { name: x.label, date: x.birth_date, time: String(x.birth_time).slice(0, 5), conf: CONF[x.time_quality] || 'unknown', place: x.place, lat: x.lat, lon: x.lon, tz: x.tz } }; });
    },
    async deleteChart(id) { ok(await sb.from('ledger').delete().eq('user_id', user.id).eq('id', 'rs-' + id)); ok(await sb.from('charts').delete().eq('id', id)); },
    /* lesson text: free lessons are public files; everything else comes through read_lesson(), which checks the plan and a daily limit on the server */
    async lesson(l, file, loadFile) {
      if (minTier(l) === 0) return (await loadFile(file)).lessons.find(x => String(x.id) === String(l.id)) || null;
      if (cache[l.id]) return cache[l.id];
      const r = await sb.rpc('read_lesson', { p_lesson: l.id, p_lang: 'en' });
      if (r.error) { if (/daily limit/i.test(r.error.message || '')) return { limit: true }; throw r.error; }
      const row = Array.isArray(r.data) ? r.data[0] : r.data;
      return row && row.body != null ? (cache[l.id] = toDoc(l, row)) : { locked: minTier(l) };
    },
    async search(words) { const r = await sb.rpc('search_lessons', { p_words: words.slice(0, 12) }); if (noFunction(r)) return null; return ok(r) || []; },   // null: search the free files here instead
    /* the paid chapters of the Life Report: the table opens only for an account with a paid report order */
    async paidTexts(lang) {
      if (!user) return null;
      const rows = ok(await sb.from('report_texts').select('key,data').eq('lang', lang));
      return rows.length ? Object.fromEntries(rows.map(x => [x.key, x.data])) : null;
    }
  };
}

window.BACKEND = window.PUSHYARA_CONFIG && window.supabase ? web(window.PUSHYARA_CONFIG) : artifact();
})();
