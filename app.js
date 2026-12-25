/* Pushyara — app shell. Data files are fetched from ./data. All untrusted text goes through esc()/sanitize(). */
(function () {
'use strict';
const BRAND = 'Pushyara';
const PASS = 0.7;                                   // mastery threshold
const TIERS = { free: 0, learner: 1, pro: 2, owner: 3 };
const stageTier = n => n <= 0 ? 'free' : n <= 6 ? 'learner' : 'pro';
const DAY = 864e5;

/* ---------- utilities ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayStr = (d = new Date()) => ymd(new Date(d.getTime() - 4 * 3600e3)); // study day runs 4 AM to 4 AM, so an 11 PM session that ends after midnight still counts
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
                set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const ALLOWED = new Set(['P','H2','H3','H4','UL','OL','LI','STRONG','EM','B','I','BR','TABLE','THEAD','TBODY','TR','TH','TD','DIV','SPAN','BLOCKQUOTE','CODE','SMALL','SUP','SUB','HR']);
const CLASSES = new Set(['you','schools','cross','keypts','note','eyebrow','skt','muted','tbl','mono','small','tm','status']);
function sanitize(html) {
  const t = document.createElement('template');
  t.innerHTML = String(html).replace(/\{\{term:([a-z0-9_-]+)\|([^}]*)\}\}/gi, (m, k, l) => `<span class="tm" data-k="${esc(k)}">${esc(l)}</span>`);
  (function walk(node) {
    for (const ch of [...node.childNodes]) {
      if (ch.nodeType === 8) { ch.remove(); continue; }
      if (ch.nodeType !== 1) continue;
      if (!ALLOWED.has(ch.tagName)) { if (['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','FORM','INPUT','TEXTAREA','SELECT','BUTTON','IMG','VIDEO','AUDIO','LINK','META','BASE','TEMPLATE','NOSCRIPT'].includes(ch.tagName)) { ch.remove(); continue; }
        ch.replaceWith(...ch.childNodes); walk(node); return; }
      for (const a of [...ch.attributes]) {
        const n = a.name.toLowerCase();
        if (n === 'class') { const keep = a.value.split(/\s+/).filter(c => CLASSES.has(c)); keep.length ? ch.setAttribute('class', keep.join(' ')) : ch.removeAttribute('class'); }
        else if ((n === 'colspan' || n === 'rowspan') && /^\d{1,2}$/.test(a.value)) {}
        else if (n === 'data-k' && ch.classList.contains('tm') && /^[a-z0-9_-]+$/i.test(a.value)) {}
        else if (n === 'lang' && /^[a-z-]{2,8}$/i.test(a.value)) {}
        else ch.removeAttribute(a.name);
      }
      walk(ch);
    }
  })(t.content);
  for (const s of t.content.querySelectorAll('span.tm')) {
    const k = s.dataset.k, b = document.createElement('button');
    b.className = 'term'; b.type = 'button'; b.dataset.term = k; b.textContent = s.textContent;
    if (hasTerm(k)) s.replaceWith(b); else s.replaceWith(document.createTextNode(s.textContent));
  }
  for (const tb of t.content.querySelectorAll('table')) if (!tb.parentElement || !tb.parentElement.classList.contains('tbl')) { const w = document.createElement('div'); w.className = 'tbl'; tb.replaceWith(w); w.appendChild(tb); }
  return t.content;
}
async function getJSON(path) { const r = await fetch(path); if (!r.ok) throw new Error(path + ' ' + r.status); return r.json(); }
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* ---------- state ---------- */
let MANIFEST = null, TERMS = {}, FIELDS = [], fieldById = Object.create(null), LESSONS = [], byId = Object.create(null);
const stageCache = {};
let ledger = store.get('jp-ledger', []);
let progress = store.get('jp-progress', { done: {}, scores: {}, plan: null, onboarded: false });
if (!progress || typeof progress !== 'object') progress = {};
if (!progress.scores || typeof progress.scores !== 'object') progress.scores = {};
if (!progress.done || typeof progress.done !== 'object') progress.done = {};
for (const k of Object.keys(progress.scores)) if (progress.scores[k] == null) delete progress.scores[k];
// stage gates are a suggestion; progress.gate === true is the learner's own choice to lock them (the old progress.strict default is ignored)
if (!Array.isArray(ledger)) ledger = [];
for (const [k, v] of Object.entries(progress.scores)) if (typeof v === 'number') progress.scores[k] = { best: v, last: v, n: 1, hist: [] };
const BACKEND = window.BACKEND, WEB = BACKEND.kind === 'web' ? window.WEB : null;
let daily = null, uid = null, owner = false, tts = null;
let syncState = 'local';
const openedAnyway = new Set();
window.APP = { esc, sanitize, getJSON, store, backend: BACKEND, get uid() { return uid; }, get owner() { return owner; }, openDlg, closeDlg, setSync, todayStr, kundliSVG: null };

/* A plain way to reach a person. Number checked on pib.gov.in (Ministry of Health release, PRID 2321522): toll-free, all day and night. */
function supportHTML(hi) {
  return `<p class="small muted support">${hi ? 'मन भारी हो या बहुत चिंता हो, तो भारत सरकार की निःशुल्क, चौबीस घंटे चलने वाली हेल्पलाइन टेली-मानस से बात करें:' : 'If you are feeling low or very worried, you can talk to someone at Tele-MANAS, the Government of India’s free 24-hour helpline:'} <a href="tel:14416">14416</a></p>`;
}

/* ---------- tiers and gating ---------- */
function plan() { return BACKEND.kind === 'web' ? ['free', 'learner', 'pro'][BACKEND.tier()] || 'free' : owner && !progress.previewPlan ? 'owner' : (progress.previewPlan || progress.plan || 'free'); }
function hasTier(n) { return TIERS[plan()] >= TIERS[stageTier(n)]; }
function lessonDone(id) { const s = progress.scores[id]; return !!(progress.done[id] && s && s.best >= PASS); }
function stageComplete(st) { return st.lessons.every(l => lessonDone(l.id)); }
const gateOn = () => progress.gate === true;
function stageAhead(n) {   // the earlier stage still to be passed, or null
  if (n <= 0) return null;
  const prev = MANIFEST.stages.find(s => s.n === n - 1); return prev && !stageComplete(prev) ? prev.n : null;
}
const stageUnlocked = n => !gateOn() || stageAhead(n) == null;
function access(l) { // returns null if open, else reason
  if (l.field) return l.idx === 0 || hasTier(1) ? null : 'learner';   // first lesson of every field is free, no mastery gate
  if (l.extra) return hasTier(1) ? null : 'learner';
  if (!hasTier(l.stage)) return stageTier(l.stage);
  if (!stageUnlocked(l.stage)) return 'mastery';
  return null;
}
const courseLesson = l => !l.extra && !l.field;
const maxStage = () => Math.max(...MANIFEST.stages.map(x => x.n));
function nextLesson() { return LESSONS.find(l => courseLesson(l) && !lessonDone(l.id) && !access(l)) || null; }
function fieldNext(f) { return LESSONS.find(l => l.field === f.id && !lessonDone(l.id) && !access(l)) || null; }
function widerLesson() {   // next unread field lesson, a different field each study day
  const open = FIELDS.map(fieldNext).filter(Boolean);
  return open.length ? open[Math.floor(Date.parse(todayStr()) / DAY) % open.length] : null;
}
function progressOf(list) { return { done: list.filter(l => lessonDone(l.id)).length, total: list.length }; }
function reviewDue() {
  const now = Date.now(), out = [];
  for (const l of LESSONS) { const s = progress.scores[l.id]; if (!s || !progress.done[l.id]) continue;
    const last = s.at ? Date.parse(s.at) : Date.parse(progress.done[l.id]); const gap = [3, 7, 21, 60][Math.min(s.n - 1, 3)] * DAY;
    if (s.best < 0.9 && now - last > gap) out.push(l); }
  return out.slice(0, 5);
}
function streak() {
  const days = new Set(Object.values(progress.done || {}).concat(Object.values(progress.scores || {}).map(s => s && s.at ? todayStr(new Date(s.at)) : null)).filter(Boolean)); let n = 0; const d = new Date(Date.now() - 4 * 3600e3);
  if (!days.has(ymd(d))) d.setDate(d.getDate() - 1);
  while (days.has(ymd(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

/* ---------- sync ---------- */
function setSync(t) { syncState = t; const s = $('#sync'); if (s) s.dataset.state = t; if (s) s.textContent = t === 'account' ? 'Saved to your account' : t === 'full' ? 'Not saved: storage limit reached' : t === 'error' ? 'Not synced — will retry' : t === 'saving' ? 'Saving…' : 'Saved on this device'; }
function mergeProgress(a, b) {
  const out = { ...a, done: { ...a.done }, scores: { ...a.scores } };
  for (const [k, v] of Object.entries(b.done || {})) if (!out.done[k] || v < out.done[k]) out.done[k] = v;
  for (const [k, v0] of Object.entries(b.scores || {})) { const v = typeof v0 === 'number' ? { best: v0, last: v0, n: 1, hist: [] } : v0, c = out.scores[k];
    out.scores[k] = !c ? v : { best: Math.max(c.best, v.best), last: (c.at || '') >= (v.at || '') ? c.last : v.last, at: (c.at || '') >= (v.at || '') ? c.at : v.at, n: Math.max(c.n || 1, v.n || 1), hist: (c.hist || []).concat(v.hist || []).filter((x, i, arr) => arr.findIndex(y => y.at === x.at) === i).slice(-20) }; }
  for (const k of ['plan', 'strict', 'gate', 'myChart', 'onboarded', 'previewPlan']) if (out[k] == null && b[k] != null) out[k] = b[k];
  return out;
}
let saveTimer = null, saving = false, changed = new Set(), lastSave = null;
function save(lessonId) { if (lessonId) changed.add(lessonId); store.set('jp-progress', progress); clearTimeout(saveTimer); saveTimer = setTimeout(pushProgress, 600); }
async function pushProgress() {
  if (!BACKEND.signedIn()) return; if (saving) { clearTimeout(saveTimer); saveTimer = setTimeout(pushProgress, 800); return; }
  saving = true; setSync('saving'); const ids = [...changed]; changed = new Set();
  try { await BACKEND.saveProgress(progress, ids); setSync('account'); }
  catch (e) { ids.forEach(i => changed.add(i)); setSync('error'); clearTimeout(saveTimer); saveTimer = setTimeout(pushProgress, 30000); }
  saving = false;
}
window.addEventListener('online', () => pushProgress());
function pushLedger(x) { if (BACKEND.signedIn()) BACKEND.saveLedger(x).then(() => setSync(BACKEND.refused && BACKEND.refused() ? 'full' : 'account'), () => { setSync('error'); clearTimeout(saveTimer); saveTimer = setTimeout(pushProgress, 30000); }); }
/* web only: nothing personal stays on the device after sign out, account deletion or a different person signing in */
function clearLocal() {
  clearTimeout(saveTimer); changed = new Set();
  openedAnyway.clear();
  for (const k of ['jp-progress', 'jp-ledger', 'jp-reports', 'jp-queue', 'jp-pos', 'jp-uid', 'jp-tier', 'jp-last']) { try { localStorage.removeItem(k); } catch (e) {} }
  progress = { done: {}, scores: {}, plan: null, onboarded: true }; ledger = []; daily = null; uid = null; fullIndex = null; indexing = null;
  setSync('local');
}
const hasDeviceData = () => Object.keys(progress.scores).length > 0 || ledger.length > 0 || store.get('jp-reports', []).length > 0;
function askAttach() {   // web: someone else may have used this phone before this sign-in
  return new Promise(done => {
    const n = h(`<h2 id="dlg-title">Add what is on this device to your account?</h2><p>This device already has lesson progress, ledger entries or saved charts that are not in any account. Add them only if they are yours.</p><div class="row"><button class="btn accent" type="button" data-a="yes">Yes, they are mine</button><button class="btn ghost" type="button" data-a="no">No, delete them from this device</button></div>`);
    const end = v => { dlgMust = false; closeDlg(); done(v); };
    n.querySelector('[data-a=yes]').onclick = () => end(true); n.querySelector('[data-a=no]').onclick = () => end(false);
    openDlg(n, () => {}); dlgMust = true;
  });
}
const savedSession = () => { try { return Object.keys(localStorage).some(k => /^sb-.*-auth-token/.test(k)); } catch (e) { return true; } };
let accountRun = null;
function initAccount() { if (!accountRun) accountRun = runAccount().finally(() => { accountRun = null; }); return accountRun; }
async function runAccount() {
  const isWeb = BACKEND.kind === 'web';
  try {
    const me = await BACKEND.init();
    if (!me) {
      if (isWeb) {   // a saved sign-in has ended and nothing is waiting to be sent: leave nothing personal behind
        const q = store.get('jp-queue', {});
        if (store.get('jp-uid', null) && !savedSession() && !(q.lessons || []).length && !(q.ledger || []).length) clearLocal();
        setSync('local'); softRender();
      }
      return;
    }
    owner = me.owner; uid = me.uid;
    if (!uid) { await applyEdition(); softRender(); return; }
    if (isWeb) {
      const last = store.get('jp-uid', null);
      if (last && last !== uid) { clearLocal(); uid = me.uid; }
      else if (!last && hasDeviceData() && !(await askAttach())) { clearLocal(); uid = me.uid; }
      store.set('jp-uid', uid);
    }
    fullIndex = null; indexing = null; await applyEdition();
    const remote = await BACKEND.loadProgress();
    if (remote) progress = mergeProgress(progress, remote);
    const prefs = await BACKEND.loadSettings();
    if (prefs) { if (prefs.gate != null) progress.gate = !!prefs.gate; if (prefs.myChart) progress.myChart = prefs.myChart; if (prefs.onboarded) progress.onboarded = true; }
    store.set('jp-progress', progress);
    if (isWeb) for (const [id, v] of Object.entries(progress.scores)) { const r = remote && remote.scores[id]; if (!r || r.best !== v.best || r.n !== v.n || r.at !== v.at) changed.add(id); }
    await pushProgress();
    try { daily = await BACKEND.loadDaily(); } catch (e) {}
    try { ledger = await BACKEND.loadLedger(ledger); store.set('jp-ledger', ledger); } catch (e) {}
    if (isWeb) { try { await BACKEND.flush(); } catch (e) { setSync('error'); } if (window.REPORT) await window.REPORT.upload(); if (WEB) await WEB.refresh(); }
    softRender();
  } catch (e) { setSync(BACKEND.signedIn() ? 'error' : 'local'); softRender(); }
}
/* web: a plan can be switched on while the app is open, so look again when the learner comes back to it */
let lastCheck = 0;
async function recheck(force) {
  if (BACKEND.kind !== 'web' || !BACKEND.signedIn() || (!force && Date.now() - lastCheck < 30000)) return;
  lastCheck = Date.now();
  try { const before = BACKEND.tier(), noteBefore = WEB.orderNote(); await BACKEND.init(); await WEB.refresh(); if (BACKEND.tier() !== before || WEB.orderNote() !== noteBefore) { fullIndex = null; indexing = null; softRender(); if (byId[route]) render(); } } catch (e) {}
}
window.addEventListener('focus', () => recheck());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });

/* ---------- data ---------- */
const PLANET_TERMS = {
  'graha-sun': ['Sun · सूर्य (Surya)', 'One of the nine grahas. Read for the self, vitality, father and authority. Rules Leo.'],
  'graha-moon': ['Moon · चंद्र (Chandra)', 'One of the nine grahas. Read for the mind, mood and mother. Rules Cancer. Its sign is your rashi.'],
  'graha-mars': ['Mars · मंगल (Mangal)', 'One of the nine grahas. Read for energy, courage, land and siblings. Rules Aries and Scorpio.'],
  'graha-mercury': ['Mercury · बुध (Budh)', 'One of the nine grahas. Read for speech, learning and trade. Rules Gemini and Virgo.'],
  'graha-jupiter': ['Jupiter · गुरु (Guru, Brihaspati)', 'One of the nine grahas. Read for wisdom, teachers, children and dharma. Rules Sagittarius and Pisces.'],
  'graha-venus': ['Venus · शुक्र (Shukra)', 'One of the nine grahas. Read for love, marriage, comfort and art. Rules Taurus and Libra.'],
  'graha-saturn': ['Saturn · शनि (Shani)', 'One of the nine grahas. Read for work, patience, delay and service. Rules Capricorn and Aquarius.'],
  'graha-rahu': ['Rahu · राहु', 'The Moon’s north node, a calculated point and not a body. Read for hunger, ambition and the unfamiliar.'],
  'graha-ketu': ['Ketu · केतु', 'The Moon’s south node, a calculated point and not a body. Read for detachment and things already known.']
};
/* what a learner types -> what the lessons say */
const ALIASES = [
  ['birth chart', 'kundli', 'kundali', 'kundly', 'janampatri', 'janam patri', 'janam kundli', 'horoscope', 'कुंडली', 'कुण्डली', 'जन्मपत्री', 'जन्म कुंडली'],
  ['sun', 'surya', 'ravi', 'सूर्य', 'रवि'], ['moon', 'chandra', 'chandrama', 'चंद्र', 'चन्द्र', 'चंद्रमा', 'चन्द्रमा'],
  ['mars', 'mangal', 'kuja', 'मंगल'], ['mercury', 'budh', 'budha', 'बुध'], ['jupiter', 'guru', 'brihaspati', 'गुरु', 'बृहस्पति'],
  ['venus', 'shukra', 'sukra', 'शुक्र'], ['saturn', 'shani', 'sani', 'शनि'], ['rahu', 'राहु', 'राहू'], ['ketu', 'केतु'],
  ['sign', 'rashi', 'raashi', 'राशि'], ['house', 'ghar', 'bhava', 'bhav', 'घर', 'भाव'], ['marriage', 'shaadi', 'shadi', 'vivah', 'विवाह', 'शादी'],
  ['planet', 'graha', 'ग्रह'], ['nakshatra', 'नक्षत्र'], ['dasha', 'दशा'], ['lagna', 'ascendant', 'लग्न'], ['yoga', 'योग'], ['karma', 'कर्म']
];
function searchTerms(q) {
  const out = [q];
  for (const g of ALIASES) if (g.slice(1).includes(q) || g[0] === q) for (const w of g) if (!out.includes(w)) out.push(w);
  return out;
}
const hasTerm = k => Object.prototype.hasOwnProperty.call(TERMS, k);
function addTerms(more) { for (const [k, v] of Object.entries(more || {})) if (!hasTerm(k) && Array.isArray(v)) TERMS[k] = [String(v[0]), String(v[1])]; }
async function loadManifest() {
  const [m, t, extra, fields] = await Promise.all([getJSON('data/manifest.json'), getJSON('data/terms.json'),
    BACKEND.kind === 'web' ? {} : getJSON('data/terms-extra.json').catch(() => ({})), getJSON('data/fields.json').catch(() => [])]);
  MANIFEST = m; TERMS = t; addTerms(extra); addTerms(PLANET_TERMS); FIELDS = Array.isArray(fields) ? fields : [];
  for (const f of FIELDS) fieldById[f.id] = f;
  indexLessons();
}
/* The course files are written around the owner's own chart. In the artifact only the owner reads them; everyone else gets data/public/.
   The website has public files only, under data/. */
const usePublic = () => BACKEND.kind === 'artifact' && !isOwnerView();
/* titles, stage goals and the glossary also have a public edition; put it on for anyone but the owner, and take it off for the owner */
let edition = null, ownTerms = null;
async function applyEdition() {
  if (BACKEND.kind === 'web') return;
  const want = usePublic() ? 'public' : 'own'; if (edition === want) return;
  edition = want; fullIndex = null; indexing = null;
  if (!ownTerms) ownTerms = { ...TERMS };
  TERMS = { ...ownTerms };
  const docs = want === 'public' ? await Promise.all(MANIFEST.stages.map(s => loadFile(`data/public/stage-${String(s.n).padStart(2, '0')}.json`).catch(() => null))) : [];
  const terms = want === 'public' ? await getJSON('data/public/terms.json').catch(() => null) : null;
  if (terms) Object.assign(TERMS, terms);
  MANIFEST.stages.forEach((st, i) => {
    const d = docs[i];
    if (!st.own) st.own = { title: st.title, goal: st.goal, lessons: st.lessons };
    st.title = (d && d.title) || st.own.title; st.goal = (d && d.goal) || st.own.goal;
    // the public edition has its own lesson list (a shorter Stage 0); without it, show numbers rather than the owner's titles
    st.lessons = d ? d.lessons.map(x => ({ id: x.id, title: x.title, mins: x.mins || 20 })) : want === 'public' ? st.own.lessons.map(l => ({ ...l, title: `Lesson ${l.id}` })) : st.own.lessons;
  });
  indexLessons();
}
function indexLessons() {
  LESSONS = [];
  for (const st of MANIFEST.stages) for (const l of st.lessons) LESSONS.push({ ...l, stage: st.n });
  for (const l of MANIFEST.extras) LESSONS.push({ ...l, stage: 1, extra: true });
  for (const f of FIELDS) (f.lessons || []).forEach((l, idx) => LESSONS.push({ ...l, field: f.id, idx, file: f.file }));
  byId = Object.create(null); for (const l of LESSONS) if (!byId[l.id]) byId[l.id] = l;
}
function lessonFile(l) { return l.field ? l.file : l.extra ? `data/${usePublic() ? 'public/' : ''}extras.json` : `data/${usePublic() ? 'public/' : ''}stage-${String(l.stage).padStart(2, '0')}.json`; }
function loadFile(file) {
  if (!stageCache[file]) stageCache[file] = getJSON(file).then(d => { addTerms(d.terms); return d; }, e => { delete stageCache[file]; throw e; });
  return stageCache[file];
}
async function loadLesson(id) {
  const l = byId[id]; if (!l) return null;
  const found = BACKEND.kind === 'web' ? await BACKEND.lesson(l, lessonFile(l), loadFile)
    : ((await loadFile(lessonFile(l))).lessons || []).find(x => String(x.id) === String(id));
  if (!found || found.locked != null || found.limit) return found || null;
  const quiz = (found.quiz || []).map(q => ({ q: String(q.q), o: (q.o || []).map(String), a: Number(q.a), w: String(q.w || '') })).filter(q => Number.isInteger(q.a) && q.a >= 0 && q.a < q.o.length);
  return { ...found, title: String(found.title || l.title), listen: String(found.listen || ''), quiz };
}
const isOwnerView = () => plan() === 'owner';
const titleOf = l => l.title;

/* ---------- dialogs ---------- */
const dlg = $('#dlg'), dlgBody = $('#dlg-body');
let dlgGuard = null, dlgMust = false;
function openDlg(node, guard) { dlgBody.textContent = ''; dlgBody.append(node); dlgGuard = guard || null; if (!dlg.open) dlg.showModal(); const f = dlgBody.querySelector('button,[href],input'); f && f.focus(); }
function closeDlg() { if (dlgMust) return; dlgGuard = null; if (dlg.open) dlg.close(); }
dlg.addEventListener('cancel', e => { if (dlgGuard) { e.preventDefault(); dlgGuard(); } });
dlg.addEventListener('click', e => { if (e.target === dlg) { if (dlgGuard) dlgGuard(); else closeDlg(); } });
function h(html) { const t = document.createElement('template'); t.innerHTML = html; return t.content; } // trusted, app-authored templates only
function openTerm(k) {
  if (!hasTerm(k)) return; const t = TERMS[k];
  const n = h(`<h2 id="dlg-title"></h2><p></p><div class="row"><button class="btn" type="button">Got it</button></div>`);
  n.querySelector('h2').textContent = t[0]; n.querySelector('p').textContent = t[1]; n.querySelector('button').onclick = closeDlg; openDlg(n);
}
document.addEventListener('click', e => { const t = e.target.closest('button.term[data-term]'); if (t) { e.preventDefault(); openTerm(t.dataset.term); } });

function confetti(n) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas'); c.className = 'confetti'; c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio; document.body.appendChild(c);
  const x = c.getContext('2d'), cs = getComputedStyle(document.documentElement), cols = ['--gold', '--warm', '--sea', '--good'].map(v => cs.getPropertyValue(v).trim());
  const ps = Array.from({ length: n }, () => ({ x: c.width / 2, y: c.height * .55, vx: (Math.random() - .5) * 18 * devicePixelRatio, vy: (-Math.random() * 16 - 6) * devicePixelRatio, r: (4 + Math.random() * 5) * devicePixelRatio, c: cols[Math.floor(Math.random() * 4)], a: Math.random() * 6 }));
  let t = 0; (function f() { x.clearRect(0, 0, c.width, c.height); for (const p of ps) { p.vy += .45 * devicePixelRatio; p.x += p.vx; p.y += p.vy; p.a += .2; x.fillStyle = p.c; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); x.restore(); }
    if (++t < 110) requestAnimationFrame(f); else c.remove(); })();
}
function updateStreakPill() { const n = $('#streak-n'); if (n) n.textContent = streak(); }

/* ---------- views ---------- */
const view = $('#view');
let route = '';
function setTab(t) { for (const a of document.querySelectorAll('nav.tabs a')) a.setAttribute('aria-current', a.dataset.tab === t ? 'page' : 'false'); }
function heroArt() {
  return `<svg class="emblem" viewBox="-40 -40 80 80" aria-hidden="true">${emblem()}</svg>
  <svg class="ocean" viewBox="0 0 400 70" preserveAspectRatio="none" aria-hidden="true">
    <path class="w1" d="M0 30 C50 14 90 14 140 28 S240 46 300 30 S370 16 400 24 V70 H0Z"/>
    <path class="w2" d="M0 48 C60 34 110 36 170 48 S280 62 340 46 S385 40 400 44 V70 H0Z"/>
    <path class="w3" d="M0 62 C70 52 130 56 200 63 S320 70 400 58 V70 H0Z"/></svg>`;
}
function star(x, y, r) {
  let p = ''; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * .45 : r; p += (i ? 'L' : 'M') + (x + q * Math.cos(a)).toFixed(2) + ' ' + (y + q * Math.sin(a)).toFixed(2); }
  return p + 'Z';
}
function emblem() {   // crescent tilted -35 degrees; three stars on the mouth arc complete the circle
  const stars = [-42, 0, 42].map(d => { const a = d * Math.PI / 180; return star(31 * Math.cos(a), 31 * Math.sin(a), d ? 5.5 : 7); }).join('');
  return `<g transform="rotate(-35)"><path class="moon" d="M12.89 -33.61A36 36 0 1 0 12.89 33.61A34 34 0 0 1 12.89 -33.61Z"/><path class="stars" d="${stars}"/></g>`;
}
function lessonLabel(l) { return l.field ? `${fieldById[l.field].title} · Lesson ${l.idx + 1}` : l.extra ? 'Sister science' : `Stage ${l.stage} · Lesson ${l.id}`; }
const numOf = l => l.field ? l.idx + 1 : l.extra ? '✦' : l.id;
function lessonRow(l) {
  const r = access(l), d = lessonDone(l.id), sc = progress.scores[l.id];
  if (r) return `<li><span class="locked"><span class="num">${esc(numOf(l))}</span><span>${esc(titleOf(l))}</span><span class="end">${esc(lockLabel(r))}</span></span></li>`;
  return `<li><a href="#${esc(l.id)}"><span class="num">${esc(numOf(l))}</span><span>${esc(titleOf(l))}</span><span class="end ${d ? 'done-mark' : ''}">${d ? '✓ ' + Math.round(sc.best * 100) + '%' : sc ? 'Retake · ' + Math.round(sc.best * 100) + '%' : esc(l.mins) + ' min'}</span></a></li>`;
}
function lockLabel(r) { return r === 'mastery' ? 'Pass the stage before' : r === 'learner' ? '₹399 plan' : r === 'pro' ? '₹999 plan' : ''; }

const orderNote = () => WEB ? WEB.orderNote() : '';
function chartLabel() { return window.REPORT && window.REPORT.hasChart() ? 'My chart' : 'Make my chart (free, 1 minute)'; }
const chartLink = cls => `<a class="btn ${cls || 'ghost small'}" href="#mychart">${chartLabel()}</a>`;

function renderToday() {
  setTab('today');
  const nx = nextLesson(), wide = widerLesson();
  const all = progressOf(LESSONS.filter(l => !l.extra));
  const scores = Object.values(progress.scores).map(s => s.best); const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 100) + '%' : '—';
  const rev = reviewDue();
  const held = !nx && LESSONS.find(l => courseLesson(l) && !lessonDone(l.id));
  const heldWhy = held && access(held);
  const s0 = MANIFEST.stages.find(s => s.n === 0), in0 = s0 && !stageComplete(s0);
  const passed = in0 ? progressOf(s0.lessons) : all;
  view.innerHTML = `${orderNote()}
  <section class="card hero" aria-labelledby="t-h">${heroArt()}
    <div class="eyebrow">Tonight’s lesson</div>
    ${nx ? `<h1 class="t" id="t-h">${esc(titleOf(nx))}</h1><div class="muted">${esc(lessonLabel(nx))} · ${nx.mins} min</div>
      <div class="row"><a class="btn accent" href="#${esc(nx.id)}">Start</a><a class="btn ghost" href="#learn">All lessons</a></div>`
    : held ? `<h1 class="t" id="t-h">${esc(titleOf(held))}</h1><p class="muted">${heldWhy === 'mastery' ? 'Your next course lesson opens when the stage before it is passed.' : `Your next course lesson is part of the ${esc(lockLabel(heldWhy))}.${soonNote()}`}</p><div class="row"><a class="btn accent" href="#${heldWhy === 'mastery' ? 'learn' : 'plans'}">${heldWhy === 'mastery' ? 'See your path' : 'See plans'}</a></div>`
    : `<h1 class="t" id="t-h">You are up to date.</h1><p class="muted">Review a past lesson below, or explore another field.</p><div class="row"><a class="btn accent" href="#world">Open the world map</a></div>`}
  </section>
  ${wide ? `<a class="card wider" href="#${esc(wide.id)}"><span class="eyebrow">From the wider world</span><strong>${esc(titleOf(wide))}</strong><span class="small muted">${esc(lessonLabel(wide))} · ${esc(wide.mins)} min</span></a>` : ''}
  <div class="grid2 stats3">
    <div class="card stat"><span class="eyebrow">Streak</span><b>${streak()} night${streak() === 1 ? '' : 's'}</b></div>
    <div class="card stat"><span class="eyebrow">${in0 ? 'Passed in Stage 0' : 'Passed'}</span><b>${passed.done} of ${passed.total}</b><div class="progressbar" aria-hidden="true"><i style="width:${Math.round(passed.done / Math.max(1, passed.total) * 100)}%"></i></div></div>
    <div class="card stat"><span class="eyebrow">Avg score</span><b>${avg}</b></div>
  </div>
  <section class="card row between" style="margin-top:12px"><span><strong>Your own chart</strong><span class="small muted block">Signs, houses, nakshatras and running periods, for the lessons.</span></span>${chartLink('accent small')}</section>
  ${isOwnerView() || daily ? `<section class="card" style="margin-top:12px" id="brief" aria-label="Tomorrow's brief"></section>` : ''}
  ${rev.length ? `<h2>Review due</h2><p class="muted">Short quiz retakes, spaced out so the ideas stick.</p><ul class="lessons">${rev.map(l => `<li><a href="#${esc(l.id)}"><span class="num">${esc(numOf(l))}</span><span>${esc(titleOf(l))}</span><span class="end">${Math.round(progress.scores[l.id].best * 100)}%</span></a></li>`).join('')}</ul>` : ''}
  ${isOwnerView() || daily ? `<h2>The <span class="hl">half hour</span> routine</h2>
  <ol><li><strong>10 min</strong>: read tomorrow’s brief and plan the day</li><li><strong>15 to 20 min</strong>: tonight’s lesson</li><li><strong>5 min</strong>: its quiz (70% to pass)</li><li><strong>5 min</strong>: log one prediction in the <a href="#ledger">Ledger</a>, and score an old one</li></ol>`
  : `<h2>Your <span class="hl">15 minutes</span></h2>
  <ol><li><strong>About 10 min</strong>: tonight’s lesson</li><li><strong>About 5 min</strong>: its quiz (70% to pass)</li><li>Optional, once you reach timing in Stage 5: log a prediction in the <a href="#ledger">Ledger</a></li></ol>`}`;
  renderBrief();
}
function renderBrief() {
  const el = $('#brief'); if (!el) return; el.textContent = '';
  const add = (tag, txt, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; n.textContent = txt; el.appendChild(n); return n; };
  if (!daily || typeof daily !== 'object') { add('div', 'Tomorrow’s brief', 'eyebrow'); add('p', 'Your scheduled task writes it here each night before 11 PM: grade for the day, Moon and tara, Rahu Kaal, what to do and avoid, and the week and month ahead — each checked across several systems.', 'muted'); return; }
  const s = v => typeof v === 'string' ? v : '';
  const GRADE_WORD = { A: 'Strong day', B: 'Steady day', C: 'Go-slow day' };
  const top = add('div', `Brief for ${s(daily.date)}`, 'eyebrow');
  if (['A', 'B', 'C'].includes(daily.grade)) { const g = document.createElement('span'); g.className = 'grade ' + daily.grade; g.textContent = daily.grade; g.style.marginLeft = '8px'; top.appendChild(g); const w = document.createElement('span'); w.textContent = ' ' + GRADE_WORD[daily.grade]; w.style.marginLeft = '6px'; top.appendChild(w); }
  if (daily.headline) add('h3', s(daily.headline));
  if (daily.summary) add('p', s(daily.summary));
  const times = [['Best time for important work', daily.best_time], ['Don’t start new things', daily.rahu_kaal]].filter(f => typeof f[1] === 'string' && f[1]);
  if (times.length) { const ul = document.createElement('ul'); for (const [k, v] of times) { const li = document.createElement('li'), b = document.createElement('strong'); b.textContent = k + ': '; li.append(b, document.createTextNode(v)); ul.appendChild(li); } el.appendChild(ul); }
  const AREAS = [['career', 'Career and work'], ['money', 'Money'], ['health', 'Health and energy'], ['family', 'Family and home'], ['love', 'Love and relationships']];
  const TONE = { good: ['Supportive', 'pill teal'], mixed: ['Mixed', 'pill'], careful: ['Go slow', 'pill rose'] };
  const areas = daily.areas && typeof daily.areas === 'object' ? daily.areas : null;
  if (areas) {
    add('div', 'Your life, area by area', 'eyebrow');
    const grid = document.createElement('div'); grid.style.cssText = 'display:grid;gap:12px;margin:8px 0 4px';
    for (const [k, label] of AREAS) {
      const a = areas[k]; if (!a || typeof a !== 'object') continue;
      const c = document.createElement('div'); c.className = 'card'; c.style.padding = '16px 18px';
      const h = document.createElement('div'); h.className = 'row'; const t = document.createElement('strong'); t.textContent = label; h.appendChild(t);
      if (TONE[a.tone]) { const p = document.createElement('span'); p.className = TONE[a.tone][1]; p.textContent = TONE[a.tone][0]; h.appendChild(p); }
      c.appendChild(h);
      for (const [lk, ll] of [['today', 'Tomorrow'], ['week', 'This week'], ['month', 'This month'], ['action', 'What to do']]) {
        if (typeof a[lk] !== 'string' || !a[lk]) continue;
        const p = document.createElement('p'); p.style.margin = '6px 0 0'; const b = document.createElement('strong'); b.textContent = ll + ': '; p.append(b, document.createTextNode(a[lk])); c.appendChild(p);
      }
      grid.appendChild(c);
    }
    el.appendChild(grid);
  }
  const list = (label, arr) => { if (!Array.isArray(arr) || !arr.length) return; add('div', label, 'eyebrow'); const ul = document.createElement('ul'); for (const x of arr) if (typeof x === 'string') { const li = document.createElement('li'); li.textContent = x; ul.appendChild(li); } el.appendChild(ul); };
  list('Do', daily.do); list('Avoid', daily.avoid);
  if (daily.week) { add('div', 'Next 7 days', 'eyebrow'); add('p', s(daily.week)); }
  if (daily.month) { add('div', 'Next 30 days', 'eyebrow'); add('p', s(daily.month)); }
  if (daily.lesson) add('p', 'Sky lesson: ' + s(daily.lesson), 'muted');
  const facts = [['Moon', daily.moon], ['Tithi', daily.tithi], ['Tara', daily.tara], ['Dasha', daily.dasha], ['Cross-check', daily.crosscheck]].filter(f => typeof f[1] === 'string' && f[1]);
  if (facts.length) {
    const d = document.createElement('details'); d.style.marginTop = '14px'; const sm = document.createElement('summary'); sm.className = 'small muted'; sm.textContent = 'How this was worked out'; d.appendChild(sm);
    const ul = document.createElement('ul'); ul.className = 'small muted'; for (const [k, v] of facts) { const li = document.createElement('li'), b = document.createElement('strong'); b.textContent = k + ': '; li.append(b, document.createTextNode(v)); ul.appendChild(li); } d.appendChild(ul); el.appendChild(d);
  }
}

/* the lesson opened last on this device; if it is passed, the next one in the same course or field */
function continueLesson() {
  let id = store.get('jp-last', null);
  if (!byId[id]) id = (Object.entries(progress.scores).filter(([k, s]) => byId[k] && s.at).sort((a, b) => b[1].at.localeCompare(a[1].at))[0] || [])[0];
  const l = byId[id]; if (!l) return null;
  if (!lessonDone(l.id)) return access(l) === 'learner' || access(l) === 'pro' ? null : { l, note: progress.scores[l.id] ? `Quiz not passed yet: ${Math.round(progress.scores[l.id].best * 100)}%` : 'Opened, quiz not taken' };
  const nx = l.field ? fieldNext(fieldById[l.field]) : l.extra ? LESSONS.find(x => x.extra && !lessonDone(x.id) && !access(x)) : nextLesson();
  return nx ? { l: nx, note: 'Next after the one you passed' } : null;
}
function continueCard() {
  const c = continueLesson(); if (!c) return '';
  return `<section class="card" id="resume" aria-label="Continue where you stopped" style="margin:14px 0"><div class="eyebrow">Continue where you stopped</div><p style="margin:.2em 0"><strong>${esc(titleOf(c.l))}</strong><span class="small muted block">${esc(lessonLabel(c.l))} · ${esc(c.note)}</span></p><a class="btn accent" href="#${esc(c.l.id)}">Continue</a></section>`;
}
/* what the Learn tab lists: '' every stage, 'stage-7', 'extra', or 'field-ved' */
function learnFilter() {
  const v = store.get('jp-show', ''), id = String(v).slice(6);
  const ok = v === 'extra' || (String(v).startsWith('stage-') && MANIFEST.stages.some(s => String(s.n) === id)) || (String(v).startsWith('field-') && fieldById[id]);
  return ok ? v : '';
}
function filterHTML(show) {
  const o = (v, t) => `<option value="${esc(v)}"${v === show ? ' selected' : ''}>${esc(t)}</option>`;
  return `<label class="f" for="learn-show">Show</label><select id="learn-show">${o('', 'All Jyotish stages')}<optgroup label="One stage">${MANIFEST.stages.map(s => o('stage-' + s.n, `Stage ${s.n} · ${s.title}`)).join('')}${o('extra', 'Sister subjects')}</optgroup><optgroup label="One field">${FIELDS.filter(f => (f.lessons || []).length).map(f => o('field-' + f.id, f.title)).join('')}</optgroup></select>`;
}
function renderLearn() {
  setTab('learn');
  const nx = nextLesson(), show = learnFilter(), only = show.startsWith('stage-') ? Number(show.slice(6)) : null;
  const here = only != null ? only : nx ? nx.stage : -1, resume = continueCard();
  const wire = () => { const s = $('#learn-show'); s.onchange = () => { store.set('jp-show', s.value); renderLearn(); $('#learn-show').focus(); }; };
  const parts = [`<h1>Your <span class="hl">path</span></h1><p class="muted">The Jyotish course: ${MANIFEST.stages.length} stages, easy to hard. Each lesson ends in a quiz, and 70% passes it. ${gateOn() ? 'A stage opens when the one before it is passed.' : 'Stages are best taken in order.'}</p>
    <div class="row">${chartLink()}<a class="btn ghost small" href="#terms">Terms</a><a class="btn ghost small" href="#sources">Source library</a><a class="btn ghost small" href="#world">Other fields</a></div>${resume}${filterHTML(show)}`];
  if (show.startsWith('field-')) {
    const f = fieldById[show.slice(6)], list = LESSONS.filter(l => l.field === f.id), p = progressOf(list);
    view.innerHTML = parts.join('') + `<h2>${esc(f.title)}</h2><p class="muted">${p.done} of ${p.total} passed · <a href="#f-${esc(f.id)}">About this field</a></p><ul class="lessons">${list.map(lessonRow).join('')}</ul>`;
    return wire();
  }
  parts.push('<div class="path">');
  for (const st of MANIFEST.stages) {
    if (show && st.n !== only) continue;
    const mastered = st.lessons.filter(l => lessonDone(l.id)).length, frac = mastered / Math.max(1, st.lessons.length);
    const tierLock = !hasTier(st.n) ? lockLabel(stageTier(st.n)) : '', gate = !stageUnlocked(st.n);
    const cls = frac === 1 ? 'done' : (tierLock || gate) ? 'locked' : '';
    const C = 2 * Math.PI * 30, ring = cls === 'done' || !frac ? '' : `<svg viewBox="0 0 66 66" aria-hidden="true"><circle cx="33" cy="33" r="30" fill="none" stroke="var(--primary)" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(C * frac).toFixed(1)} ${C.toFixed(1)}"/></svg>`;
    const SC = ['--gold', '--sea', '--good', '--primary'];
    parts.push(`<details class="stage${st.n === here ? ' here' : ''}" ${st.n === here ? 'open' : ''}><summary><span class="node ${cls}" style="--c:var(${SC[st.n % SC.length]})">${ring}<b>${cls === 'done' ? '✓' : st.n}</b></span><span class="tt"><b>${esc(st.title)}</b><span class="small muted">${esc(st.level)} · ${mastered}/${st.lessons.length} passed</span></span>${tierLock ? `<span class="lock">${esc(tierLock)}</span>` : gate ? `<span class="lock">Locked</span>` : ''}<span class="chev" aria-hidden="true">›</span></summary>
      <div class="inner">${st.goal ? `<p class="small muted" style="margin-top:0">Done when you can: ${esc(st.goal.replace(/^done when you can:?\s*/i, ''))}</p>` : ''}
      <ul class="lessons">${st.lessons.map(l => lessonRow(byId[l.id])).join('')}</ul></div></details>`);
  }
  if (!show || show === 'extra') parts.push(`<details class="stage"${show ? ' open' : ''}><summary><span class="node"><b>✦</b></span><span class="tt"><b>Sister subjects</b><span class="small muted">Electives</span></span><span class="chev" aria-hidden="true">›</span></summary><div class="inner"><ul class="lessons">${MANIFEST.extras.map(l => lessonRow(byId[l.id])).join('')}</ul></div></details>`);
  parts.push('</div>');
  view.innerHTML = parts.join('');
  wire();
  const hereEl = view.querySelector('details.here'); hereEl && here > 0 && !resume && !show && hereEl.scrollIntoView({ block: 'start' });
}

/* ---------- world map ---------- */
const SHORT = { ved: 'Vedas', dar: 'Darshanas', kar: 'Karma', yog: 'Yoga', man: 'Mantra', ayu: 'Ayurveda', sam: 'Omens', vas: 'Vastu', pal: 'Palmistry', num: 'Numbers', wes: 'Western', chi: 'Chinese', tar: 'Tarot', her: 'Hermetic', psy: 'Mind', sky: 'Sky', evi: 'Evidence' };
const GROUPS = [['indian', 'Indian traditions', 'The sister subjects that grew up beside Jyotish.'], ['world', 'World traditions', 'How other cultures read time, names, cards and signs.'], ['mind', 'Mind and evidence', 'The shore around everything: psychology, astronomy and fair testing.']];
const fieldProgress = f => progressOf(LESSONS.filter(l => l.field === f.id));
const courseProgress = () => progressOf(LESSONS.filter(courseLesson));
function mapNode(href, x, y, r, label, p, cls, name, inside) {
  const C = 2 * Math.PI * r, frac = p.total ? p.done / p.total : 0;
  return `<a href="#${esc(href)}" class="mn ${cls}${frac === 1 ? ' full' : ''}" aria-label="${esc(name)}: ${p.total ? `${p.done} of ${p.total} lessons passed` : 'lessons coming'}"><circle class="dot" cx="${x}" cy="${y}" r="${r}"/>${frac ? `<circle class="arc" cx="${x}" cy="${y}" r="${r}" stroke-dasharray="${(C * frac).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 ${x} ${y})"/>` : ''}<text class="in" x="${x}" y="${y + 4}">${esc(inside != null ? inside : p.total ? `${p.done}/${p.total}` : '·')}</text><text class="lb" x="${x}" y="${y + r + 14}">${esc(label)}</text></a>`;
}
function worldSVG() {
  const cx = 180, cy = 335, at = (rx, ry, deg) => [Math.round(cx + rx * Math.cos(deg * Math.PI / 180)), Math.round(cy + ry * Math.sin(deg * Math.PI / 180))];
  const ring = (group, rx, ry, angles, cls) => FIELDS.filter(f => f.group === group).map((f, i) => { const [x, y] = at(rx, ry, angles[i % angles.length]); return mapNode('f-' + f.id, x, y, 25, SHORT[f.id] || f.title, fieldProgress(f), cls, f.title); }).join('');
  const shoreAt = { sky: [180, 40], psy: [44, 634], evi: [316, 634] };
  const shore = FIELDS.filter(f => f.group === 'mind').map(f => { const [x, y] = shoreAt[f.id] || [180, 634]; return mapNode('f-' + f.id, x, y, 25, SHORT[f.id] || f.title, fieldProgress(f), 'mind', f.title); }).join('');
  const sam = fieldById.sam, sky = fieldById.sky, c = courseProgress(), none = { done: 0, total: 0 };
  return `<svg class="world" viewBox="0 0 360 690" role="group" aria-label="Map of the whole domain: Jyotish at the centre, Indian traditions around it, world traditions outside them, mind and evidence around everything">
    <rect class="shore" x="0" y="0" width="360" height="690" rx="26"/>
    <ellipse class="sea2" cx="${cx}" cy="${cy}" rx="178" ry="288"/><ellipse class="sea1" cx="${cx}" cy="${cy}" rx="166" ry="200"/>
    <ellipse class="orbit" cx="${cx}" cy="${cy}" rx="150" ry="262"/><ellipse class="orbit" cx="${cx}" cy="${cy}" rx="134" ry="164"/>
    <circle class="isle" cx="${cx}" cy="${cy}" r="92"/>
    <text class="ring-name" x="${cx}" y="128">WORLD TRADITIONS</text><text class="ring-name" x="${cx}" y="548">INDIAN TRADITIONS</text><text class="ring-name" x="${cx}" y="676">MIND AND EVIDENCE</text>
    ${ring('indian', 134, 164, [-90, -50, -10, 30, 70, 110, 150, 190, 230], 'indian')}
    ${ring('world', 150, 262, [-125, -55, 55, 90, 125], 'world-n')}
    ${shore}
    ${mapNode('learn', cx, cy + 2, 30, 'Jyotish', c, 'core', 'Jyotish course', `${c.done}/${c.total}`)}
    ${mapNode(sky ? 'f-sky' : 'learn', cx, cy - 60, 25, 'Siddhanta', none, 'branch', 'Siddhanta, the astronomy branch', 'Sky')}
    ${mapNode('learn', cx - 54, cy + 30, 25, 'Hora', none, 'branch', 'Hora, the birth chart branch', 'You')}
    ${mapNode(sam ? 'f-sam' : 'learn', cx + 54, cy + 30, 25, 'Samhita', none, 'branch', 'Samhita, the world branch', 'World')}
  </svg>`;
}
function fieldRow(href, title, sub, p) {
  return `<li><a href="#${esc(href)}"><span><strong>${esc(title)}</strong><span class="small muted block">${esc(sub)}</span></span><span class="end">${p.total ? `${p.done}/${p.total}` : 'Coming'}</span></a></li>`;
}
function renderWorld() {
  setTab('world');
  view.innerHTML = `<h1>The <span class="hl">world</span> of this knowledge</h1><p class="muted">Jyotish sits in the middle. Around it are its sister Indian traditions, then the world’s other traditions, and around everything the study of the mind and of evidence. Tap any circle.</p>
    <div class="mapwrap">${worldSVG()}</div>
    <h2>Centre: Jyotish</h2><ul class="lessons">${fieldRow('learn', 'The Jyotish course', 'Siddhanta (the astronomy), Hora (the person) and Samhita (the world).', courseProgress())}</ul>
    ${GROUPS.map(([g, name, about]) => { const list = FIELDS.filter(f => f.group === g); return list.length ? `<h2>${name}</h2><p class="muted">${about}</p><ul class="lessons">${list.map(f => fieldRow('f-' + f.id, f.title, f.blurb, fieldProgress(f))).join('')}</ul>` : ''; }).join('')}
    <p><a href="#sources">Source library: the books behind the lessons</a></p>`;
}
function renderField(id) {
  setTab('world');
  const f = fieldById[id]; if (!f) return renderWorld();
  const list = LESSONS.filter(l => l.field === id), p = progressOf(list), nx = fieldNext(f);
  const group = (GROUPS.find(g => g[0] === f.group) || [])[1] || 'Field';
  view.innerHTML = `<p><a href="#world">← World map</a></p><span class="eyebrow">${esc(group)}</span><h1>${esc(f.title)}</h1><p>${esc(f.blurb)}</p><p class="muted">${esc(f.goal)}</p>
    ${list.length ? `<div class="card"><div class="row between"><strong>${p.done} of ${p.total} passed</strong>${nx ? `<a class="btn accent" href="#${esc(nx.id)}">${p.done || progress.scores[nx.id] ? 'Continue' : 'Start'}</a>` : p.done === p.total ? '<span class="pill teal">All passed</span>' : '<a class="btn accent" href="#plans">See plans</a>'}</div><div class="progressbar" style="margin-top:12px" aria-hidden="true"><i style="width:${Math.round(p.done / p.total * 100)}%"></i></div></div>
    ${hasTier(1) ? '' : `<p class="small muted">The first lesson is free. The rest are part of the ₹399 plan.${soonNote()}</p>`}
    <ul class="lessons" style="margin-top:14px">${list.map(lessonRow).join('')}</ul>` : '<div class="card"><p>The lessons for this field are still being written.</p></div>'}`;
}

/* ---------- search ---------- */
let searchQ = '', fullIndex = null, indexing = null;
function plainText(html) {
  const t = document.createElement('template');   // template content is inert: nothing loads or runs
  t.innerHTML = String(html || '').replace(/\{\{term:[a-z0-9_-]+\|([^}]*)\}\}/gi, '$1').replace(/<\/(p|h2|h3|h4|li|td|th|div|tr)>/g, ' </$1>');
  return t.content.textContent.replace(/\s+/g, ' ').trim();
}
function buildIndex() {
  if (!indexing) indexing = (async () => {
    const files = [...new Set(LESSONS.filter(l => BACKEND.kind !== 'web' || (l.field ? l.idx === 0 : !l.extra && l.stage === 0)).map(lessonFile))], out = Object.create(null); let failed = 0;
    await Promise.all(files.map(async file => { try { const d = await loadFile(file); for (const l of d.lessons || []) if (byId[l.id]) out[l.id] = plainText(l.body); } catch (e) { failed++; } }));
    fullIndex = out; if (failed) indexing = null;
  })();
  return indexing;
}
/* web: lesson text is searched on the server, which returns titles and short pieces of the lessons this account may read */
let remote = { q: null, hits: null }, remoteT = null, localOnly = false;
function remoteSearch(q) {
  clearTimeout(remoteT);
  remoteT = setTimeout(async () => {
    let hits = []; let error = false;
    try { hits = await BACKEND.search(searchTerms(q)); if (hits === null) { hits = []; localOnly = true; await buildIndex(); } } catch (e) { error = true; }
    if (searchQ.trim().toLowerCase() !== q) return;
    remote = { q, hits, error }; if (route === 'search') drawResults();
  }, 350);
}
function drawResults() {
  const box = $('#s-results'), status = $('#s-status'); if (!box) return;
  box.textContent = '';
  const q = searchQ.trim().toLowerCase(), web = BACKEND.kind === 'web';
  if (q.length < 2) { status.textContent = 'Type at least two letters.'; return; }
  const qs = searchTerms(q), has = text => { const t = String(text).toLowerCase(); return qs.some(w => t.includes(w)); };
  const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
  const snippet = text => { const low = text.toLowerCase(); let i = -1, len = 0; for (const w of qs) { i = low.indexOf(w); if (i >= 0) { len = w.length; break; } } if (i < 0) return null; const a = Math.max(0, i - 60), b = Math.min(text.length, i + len + 90);
    const p = el('span', 'small muted block'); p.append((a ? '… ' : '') + text.slice(a, i), el('mark', '', text.slice(i, i + len)), text.slice(i + len, b) + (b < text.length ? ' …' : '')); return p; };
  let n = 0;
  const section = (title, items) => { if (!items.length) return; box.appendChild(el('h2', '', title)); const ul = el('ul', 'lessons'); for (const x of items.slice(0, 30)) ul.appendChild(x); box.appendChild(ul); n += items.length; if (items.length > 30) box.appendChild(el('p', 'small muted', `Showing 30 of ${items.length}. Type more to narrow.`)); };
  const row = (href, title, sub, snip, end) => { const li = el('li'), a = el(href ? 'a' : 'button', href ? '' : 'opt'); if (href) a.href = '#' + href; else a.type = 'button';
    const body = el('span'); body.append(el('strong', '', title)); if (sub) body.append(el('span', 'small muted block', sub)); if (snip) body.append(snip); a.append(body); if (end) a.append(el('span', 'end', end)); li.append(a); return li; };
  section('Terms', Object.keys(TERMS).filter(k => has(TERMS[k][0]) || (q.length > 3 && has(TERMS[k][1]))).sort((a, b) => has(TERMS[b][0]) - has(TERMS[a][0])).slice(0, 8).map(k => { const li = row('', TERMS[k][0], '', snippet(TERMS[k][1]) || el('span', 'small muted block', TERMS[k][1].slice(0, 110))); li.firstChild.onclick = () => openTerm(k); return li; }));
  section('Fields', FIELDS.filter(f => has(f.title + ' ' + f.blurb)).map(f => row('f-' + f.id, f.title, f.blurb)));
  const seen = new Set();
  section('Lesson titles', LESSONS.filter(l => has(titleOf(l))).map(l => { seen.add(l.id); const r = access(l); return row(l.id, titleOf(l), lessonLabel(l), null, r ? lockLabel(r) : ''); }));
  const hits = [];
  if (web && !localOnly) {
    if (remote.q !== q) remoteSearch(q);
    else for (const x of remote.hits) { const l = byId[x.lesson_id]; if (l && !seen.has(l.id)) hits.push(row(l.id, titleOf(l), lessonLabel(l), snippet(x.snippet) || el('span', 'small muted block', x.snippet))); }
  } else if (fullIndex) for (const l of LESSONS) { if (seen.has(l.id) || access(l) === 'learner' || access(l) === 'pro' || !fullIndex[l.id]) continue; const s = snippet(fullIndex[l.id]); if (s) hits.push(row(l.id, titleOf(l), lessonLabel(l), s)); }
  section('Inside lessons', hits);
  const waiting = web && !localOnly ? remote.q !== q : !fullIndex;
  status.textContent = waiting ? 'Searching inside lessons…' : `${n ? `${n} result${n === 1 ? '' : 's'}.` : 'Nothing found. Try a shorter word.'}${web && remote.error ? ' Lesson text could not be searched just now.' : ''}`;
}
function renderSearch() {
  setTab('');
  view.innerHTML = `<h1>Search</h1><label class="f" for="s-q">Lessons, fields and terms</label><input id="s-q" type="search" placeholder="e.g. kundli, shani, राहु, dasha" autocomplete="off"><p class="status" id="s-status" role="status"></p><div id="s-results"></div>`;
  const input = $('#s-q'); input.value = searchQ;
  input.oninput = () => { searchQ = input.value; drawResults(); };
  drawResults(); if (BACKEND.kind !== 'web') buildIndex().then(() => { if (route === 'search') drawResults(); });
  requestAnimationFrame(() => input.focus({ preventScroll: true }));
}

/* ---------- sources ---------- */
function sourceItem(x) {
  const li = document.createElement('li');
  if (x && typeof x === 'object') {
    const t = x.t || x.u || '';
    if (typeof x.u === 'string' && x.u.startsWith('https://')) { const a = document.createElement('a'); a.href = x.u; a.target = '_blank'; a.rel = 'noopener'; a.textContent = t; li.append(a); }
    else li.textContent = t;
  } else li.textContent = x;
  return li;
}
async function renderSources() {
  setTab('learn');
  view.innerHTML = '<p class="muted">Loading…</p>';
  let list; try { list = await getJSON('data/sources.json'); } catch (e) { list = null; }
  if (list && BACKEND.kind !== 'web') { const more = await getJSON('data/sources-b2.json').catch(() => []); list = list.concat(more.filter(m => !list.some(x => x.u === m.u))); }   // the website's file already holds both
  if (route !== 'sources') return;
  view.innerHTML = `<h1>Source <span class="hl">library</span></h1><p class="muted">The original books and translations collected for this course. Old translations have errors, and scanned copies have misread words. Where a date is uncertain, it says so.</p><ul class="srclist"></ul>`;
  const ul = view.querySelector('ul');
  if (!list) { ul.outerHTML = '<p>The library could not be loaded. Check your connection and try again.</p>'; return; }
  for (const x of list) { const li = sourceItem({ t: x.t, u: x.u }); li.className = 'card';
    for (const [cls, v] of [['small block', x.by], ['muted block', x.note]]) if (v) { const s = document.createElement('span'); s.className = cls; s.textContent = v; li.append(s); }
    ul.append(li); }
}

const soonNote = () => WEB && WEB.paymentsOpen() ? '' : ' Payment is coming soon.';
function lockedHTML(meta, r) {
  const next = nextLesson();
  return `<article class="lesson">${orderNote()}<div class="meta"><span class="eyebrow">${esc(lessonLabel(meta))}</span></div><h1>${esc(titleOf(meta))}</h1><div class="card"><p>${r === 'mastery' ? `You have locked stages until the one before is passed. We suggest finishing Stage ${stageAhead(meta.stage)} first.` : `This lesson is part of the ${esc(lockLabel(r))}.${soonNote()}`}</p><div class="row">${r === 'mastery' ? `<button class="btn" type="button" id="anyway">Open anyway</button>${next ? `<a class="btn ghost" href="#${esc(next.id)}">Go to my next lesson</a>` : ''}` : '<a class="btn accent" href="#plans">See plans</a>'}${meta.field ? `<a class="btn ghost" href="#f-${esc(meta.field)}">Back to the field</a>` : ''}</div></div></article>`;
}
function suggestHTML(meta, ahead) {
  const next = nextLesson();
  return `<article class="lesson"><div class="meta"><span class="eyebrow">${esc(lessonLabel(meta))}</span></div><h1>${esc(titleOf(meta))}</h1><div class="card"><p>We suggest finishing Stage ${ahead} first. This lesson builds on it.</p><div class="row">${next && next.id !== meta.id ? `<a class="btn accent" href="#${esc(next.id)}">Go to my next lesson</a>` : ''}<button class="btn ghost" type="button" id="anyway">Open anyway</button></div></div></article>`;
}
const SIZES = [1, 1.15, 1.3, 1.5];
function setSize(step) {
  const i = Math.max(0, Math.min(SIZES.length - 1, (store.get('jp-size', 0) || 0) + step));
  store.set('jp-size', i); document.documentElement.style.fontSize = i ? SIZES[i] * 100 + '%' : '';
}

let ttsBound = false;
async function renderLesson(id) {
  const meta = byId[id]; if (!meta) return renderToday();
  setTab(meta.field ? 'world' : 'learn');
  let r = access(meta);
  if (r === 'mastery' && openedAnyway.has(id)) r = null;
  const wire = () => { const b = $('#anyway'); if (b) b.onclick = () => { openedAnyway.add(id); renderLesson(id); }; };
  if (r) { view.innerHTML = lockedHTML(meta, r); wire(); if (r !== 'mastery') recheck(true); return; }
  if (courseLesson(meta) && !openedAnyway.has(id) && !progress.scores[id]) {
    const ahead = stageAhead(meta.stage), started = LESSONS.some(x => courseLesson(x) && x.stage === meta.stage && progress.scores[x.id]);
    if (ahead != null && !started) { view.innerHTML = suggestHTML(meta, ahead); wire(); return; }
  }
  view.innerHTML = `<p class="muted">Loading lesson…</p>`;
  let l; try { l = await loadLesson(id); } catch (e) { l = null; }
  if (route !== id) return;  // user navigated away meanwhile
  if (l && l.locked != null) { view.innerHTML = lockedHTML(meta, ['learner', 'learner', 'pro'][l.locked]); return; }
  if (l && l.limit) { view.innerHTML = `<h1>That is plenty for one day</h1><p>This account has opened the most new lessons allowed in one day. Lessons you have already opened still work. New ones open again tomorrow.</p><a class="btn" href="#learn">Back to lessons</a>`; return; }
  if (!l) { view.innerHTML = `<h1>Lesson not available</h1><p>This lesson could not be loaded. Check your connection and try again.${BACKEND.kind === 'web' && meta.idx !== 0 ? ' Paid lessons need internet.' : ''}</p><a class="btn" href="#learn">Back to lessons</a>`; return; }
  const group = LESSONS.filter(x => x.field === meta.field && !!x.extra === !!meta.extra), idx = group.indexOf(meta), prev = group[idx - 1], next = group[idx + 1], s = progress.scores[id];
  view.innerHTML = `<article class="lesson">${meta.field ? `<p><a href="#f-${esc(meta.field)}">← ${esc(fieldById[meta.field].title)}</a></p>` : ''}<div class="meta"><span class="eyebrow">${esc(lessonLabel(meta))}</span><span>${esc(meta.mins)} min</span>${lessonDone(id) ? `<span class="pill teal">Passed · ${Math.round(s.best * 100)}%</span>` : s ? `<span class="pill rose">Best ${Math.round(s.best * 100)}% — retake to pass</span>` : ''}</div>
    <h1 id="lesson-h"></h1><div class="row"><span class="row" role="group" aria-label="Text size"><button class="chip" type="button" id="a-minus" aria-label="Smaller text">A−</button><button class="chip" type="button" id="a-plus" aria-label="Larger text">A+</button></span><span id="listen-row" hidden><button class="btn ghost small" id="listen" type="button">Listen to the summary</button></span></div>
    <nav id="toc" aria-label="In this lesson"></nav><div id="lesson-body"></div>
    <div class="card" style="margin-top:24px"><div class="eyebrow">Check yourself</div><p>${l.quiz.length ? `${l.quiz.length} questions. Get ${Math.ceil(PASS * l.quiz.length - 1e-9)} of ${l.quiz.length} right to pass.` : 'No questions yet.'}</p><button class="btn accent" id="quiz-btn" type="button">${lessonDone(id) ? 'Retake the quiz' : 'Take the quiz'}</button></div>
    <nav class="lesson-nav" aria-label="Lesson navigation">${prev ? `<a class="btn ghost" href="#${esc(prev.id)}">← ${esc(titleOf(prev))}</a>` : '<span></span>'}${next && !access(next) ? `<a class="btn ghost" href="#${esc(next.id)}">${esc(titleOf(next))} →</a>` : '<span></span>'}</nav></article>`;
  store.set('jp-last', id);
  $('#lesson-h').textContent = l.title;
  const body = $('#lesson-body'); const content = sanitize(l.body || ''); body.append(content);
  for (const box of body.querySelectorAll('.you')) { const d = document.createElement('div'); d.className = 'row'; d.innerHTML = chartLink(); box.appendChild(d); }
  $('#a-minus').onclick = () => { setSize(-1); fitTables(body); }; $('#a-plus').onclick = () => { setSize(1); fitTables(body); };
  if (Array.isArray(l.sources) && l.sources.length) { const s = document.createElement('section'); s.className = 'sources'; const hd = document.createElement('h3'); hd.textContent = 'Where this comes from'; const ol = document.createElement('ol'); for (const x of l.sources) ol.append(sourceItem(x)); s.append(hd, ol); body.appendChild(s); }
  const hs = body.querySelectorAll('h2');
  if (hs.length > 2) { const t = $('#toc'); const ol = document.createElement('ol'); ol.className = 'toc small'; hs.forEach((h2, i) => { h2.id = 'sec-' + i; const li = document.createElement('li'), a = document.createElement('a'); a.href = '#' + id; a.textContent = h2.textContent; a.onclick = e => { e.preventDefault(); h2.scrollIntoView({ behavior: 'smooth' }); }; li.appendChild(a); ol.appendChild(li); }); t.append(ol); }
  fitTables(body);
  if (window.REPORT && window.REPORT.find) window.REPORT.find(meta).then(html => {   // only values the engine has, from the saved chart
    if (html && route === id && body.isConnected && !$('#find')) body.insertAdjacentHTML('afterend', html);
  }, () => {});
  $('#quiz-btn').onclick = () => openQuiz(meta, l);
  if (tts && l.listen) { $('#listen-row').hidden = false; $('#listen').onclick = () => { const b = $('#listen'); if (b.dataset.on) tts.stop(); else tts.speak(String(l.listen).slice(0, 2000)).catch(() => {}); }; }
  const pos = store.get('jp-pos', {})[id]; window.scrollTo(0, pos && !lessonDone(id) ? pos : 0);
  $('#readbar').hidden = false;
}

/* phones: tables of four columns or more become one card per row, "label: value"; number grids keep scrolling */
function fitTables(root) {
  for (const w of root.querySelectorAll('.tbl')) {
    const tb = w.querySelector('table'); if (!tb) continue;
    const rows = [...tb.querySelectorAll('tr')], head = rows[0] ? [...rows[0].children] : [];
    const cells = rows.slice(1).flatMap(r => [...r.children]);
    const words = cells.filter(c => !/^[\d\s.,°'′″:\/+–-]*$/.test(c.textContent.trim())).length;
    if (head.length >= 4 && head.every(c => c.tagName === 'TH') && !tb.querySelector('[colspan],[rowspan]') && words > cells.length / 3) {
      w.classList.add('cards');
      for (const r of rows) { if (r === rows[0]) r.classList.add('hdr'); else [...r.children].forEach((c, i) => c.setAttribute('data-label', head[i] ? head[i].textContent.trim() : '')); }
    }
    w.classList.toggle('scrolls', w.scrollWidth > w.clientWidth + 4);
    if (w.classList.contains('scrolls') && !(w.previousElementSibling && w.previousElementSibling.classList.contains('swipe'))) { const p = document.createElement('p'); p.className = 'swipe small muted'; p.textContent = 'Swipe the table sideways for more →'; w.before(p); }
  }
}
function openQuiz(meta, l) {
  const qs = l.quiz.map(q => ({ ...q, order: shuffle(q.o.map((_, i) => i)) }));
  if (!qs.length) { const n = h(`<h2 id="dlg-title">No quiz for this lesson yet</h2><p>This lesson has no questions yet, so it cannot be passed.</p><div class="row"><button class="btn" type="button">Close</button></div>`); n.querySelector('button').onclick = closeDlg; openDlg(n); return; }
  let i = 0, right = 0, answered = false; const missed = [];
  const guard = () => { if (i === 0 && !answered) return closeDlg();
    const n = h(`<h2 id="dlg-title">Leave the quiz?</h2><p>Your answers so far will not be saved.</p><div class="row"><button class="btn" type="button" data-a="stay">Keep going</button><button class="btn ghost" type="button" data-a="leave">Leave</button></div>`);
    n.querySelector('[data-a=stay]').onclick = step; n.querySelector('[data-a=leave]').onclick = closeDlg; openDlg(n, guard); };
  const step = () => {
    if (i >= qs.length) return finish();
    const q = qs[i]; answered = false;
    const n = h(`<div class="qdots" aria-hidden="true">${qs.map((x, j) => `<i class="${j < i ? (x.ok ? 'ok' : 'no') : j === i ? 'cur' : ''}"></i>`).join('')}</div><div class="eyebrow">Question ${i + 1} of ${qs.length}</div><h2 id="dlg-title"></h2><div class="opts"></div><p id="why" role="status" aria-live="polite" hidden></p><div class="row"><button class="btn accent" type="button" id="next-q" hidden>${i + 1 < qs.length ? 'Next question' : 'See result'}</button></div>`);
    n.querySelector('h2').textContent = q.q;
    const box = n.querySelector('.opts');
    q.order.forEach(k => { const b = document.createElement('button'); b.type = 'button'; b.className = 'opt'; b.textContent = q.o[k]; b.dataset.k = k;
      b.onclick = () => { if (answered) return; answered = true; for (const x of box.children) { x.disabled = true; if (+x.dataset.k === q.a) x.classList.add('right'); }
        q.ok = k === q.a; if (q.ok) right++; else { b.classList.add('wrong'); missed.push(q); }
        const w = dlgBody.querySelector('#why'); w.hidden = false; w.textContent = (k === q.a ? 'Correct. ' : 'Not quite. ') + q.w;
        const nb = dlgBody.querySelector('#next-q'); nb.hidden = false; nb.onclick = () => { i++; step(); }; nb.focus(); };
      box.appendChild(b); });
    openDlg(n, guard);
  };
  const finish = () => {
    const score = right / qs.length, at = new Date().toISOString(), prev = progress.scores[meta.id];
    progress.scores[meta.id] = { best: Math.max(prev ? prev.best : 0, score), last: score, at, n: (prev ? prev.n : 0) + 1, hist: ((prev && prev.hist) || []).concat([{ at, s: score }]).slice(-20) };
    const passed = score >= PASS; if (passed && !progress.done[meta.id]) progress.done[meta.id] = todayStr();
    save(meta.id);
    const field = meta.field ? fieldById[meta.field] : null;
    const nx = field ? fieldNext(field) : meta.extra ? null : nextLesson();
    const st = !field && !meta.extra && MANIFEST.stages.find(x => x.n === meta.stage); const stageDone = passed && st && stageComplete(st);
    const fp = field && fieldProgress(field), fieldDone = passed && fp && fp.done === fp.total;
    if (passed) confetti(stageDone || fieldDone ? 260 : 120);
    const title = stageDone ? `Stage ${meta.stage} passed` : fieldDone ? 'Field passed' : passed ? 'Lesson passed' : score < 0.5 ? 'Not yet' : 'Almost there';
    const msg = stageDone ? `You have passed every lesson of “${esc(st.title)}”. You can now: ${esc((st.goal || 'move on to the next stage').replace(/^done when you can:?\s*/i, ''))}`
      : fieldDone ? `You have passed every lesson of “${esc(field.title)}”.` : passed ? `Passed. ${streak()} night streak.` : `You got ${right} of ${qs.length}. Reread what you missed, then try again, tonight or tomorrow.`;
    const main = !passed ? '<button class="btn accent" type="button" data-a="reread">Reread what I missed</button><button class="btn ghost" type="button" data-a="retry">Retake</button>' : nx && nx.id !== meta.id ? `<a class="btn accent" href="#${esc(nx.id)}">Next: ${esc(titleOf(nx))}</a>` : `<a class="btn accent" href="#${field ? 'f-' + esc(field.id) : 'today'}">${field ? 'Back to the field' : 'Back to Today'}</a>`;
    const list = missed.length && !passed ? `<ul>${missed.map(q => `<li>${esc(q.q)}<span class="small muted block">${esc(q.w)}</span></li>`).join('')}</ul>` : '';
    const n = h(`<div class="big-result">${right}/${qs.length}</div><h2 id="dlg-title">${title}</h2><p>${msg}</p>${list}<div class="row">${main}<button class="btn ghost" type="button" data-a="close">Close</button></div>`);
    n.querySelector('[data-a=close]').onclick = () => { closeDlg(); renderLesson(meta.id); };
    const rb = n.querySelector('[data-a=retry]'); if (rb) rb.onclick = () => openQuiz(meta, l);
    const rr = n.querySelector('[data-a=reread]'); if (rr) rr.onclick = async () => { closeDlg(); await renderLesson(meta.id); const k = document.querySelector('#lesson-body .keypts') || $('#lesson-body'); if (k) k.scrollIntoView({ block: 'start' }); };
    const nl = n.querySelector('a'); if (nl) nl.onclick = () => closeDlg();
    openDlg(n);
  };
  step();
}

function renderTerms() {
  setTab('learn');
  const seen = new Set(), keys = Object.keys(TERMS).sort((a, b) => TERMS[a][0].localeCompare(TERMS[b][0]))
    .filter(k => { const n = TERMS[k][0].split('·')[0].trim().toLowerCase(); if (seen.has(n)) return false; seen.add(n); return true; });
  const letter = k => (TERMS[k][0].normalize('NFD').match(/[A-Za-z]/) || ['#'])[0].toUpperCase();
  const letters = [...new Set(keys.map(letter))].sort();
  view.innerHTML = `<p><a href="#learn">← Learn</a></p><h1>Terms</h1><label class="f" for="term-q">Find a term</label><input id="term-q" type="search" placeholder="e.g. nakshatra, dasha, neecha" autocomplete="off"><div class="row az" id="az" aria-label="Jump to a letter">${letters.map(c => `<button type="button" class="chip">${c}</button>`).join('')}</div><ul class="lessons" id="term-list" style="margin-top:12px"></ul>`;
  const list = $('#term-list'), q = $('#term-q');
  const draw = () => { list.textContent = ''; const f = q.value.trim().toLowerCase(), qs = f ? searchTerms(f) : []; $('#az').hidden = !!f;
    for (const k of keys) { const t = TERMS[k]; if (f && !qs.some(w => (t[0] + ' ' + t[1]).toLowerCase().includes(w))) continue;
      const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.className = 'opt'; b.dataset.term = k; b.classList.add('term-row'); b.dataset.letter = letter(k);
      b.textContent = t[0]; b.onclick = () => openTerm(k); li.appendChild(b); list.appendChild(li); } };
  q.oninput = draw; draw();
  for (const c of $('#az').children) c.onclick = () => { const x = list.querySelector(`[data-letter="${c.textContent}"]`); if (x) { x.scrollIntoView({ block: 'center' }); x.focus({ preventScroll: true }); } };
}

function setGate(v) { progress.gate = !!v; progress.strict = !!v; save(); }
function renderPlans() {
  setTab('plans');
  if (WEB) return WEB.plans();
  const soon = '<button class="btn ghost small" type="button" disabled>Coming soon</button>';
  const fieldCount = FIELDS.length;
  view.innerHTML = `<h1>Plans</h1><p class="muted">Payment is not live yet, so nothing can be bought here today. Your progress stays when a plan ends. These are the planned prices. No remedies or gemstones are ever sold.</p>
  <div class="grid2 plans">
    <div class="card plan"><span class="eyebrow">Free</span><div class="price">₹0</div><ul><li>Stage 0: orientation</li><li>The first lesson of each of the ${fieldCount} wider fields</li><li>Glossary, search and source library</li><li>Prediction ledger</li></ul></div>
    <div class="card plan"><span class="eyebrow">Learner</span><div class="price">₹399<span class="small muted"> / month</span></div><ul><li>Stages 0 to 6: foundations to yogas</li><li>Every lesson in all ${fieldCount} fields</li><li>Sister subjects elective</li></ul>${soon}</div>
    <div class="card plan featured"><span class="eyebrow">Practitioner</span><div class="price">₹999<span class="small muted"> / month</span></div><ul><li>Everything in Learner</li><li>Stages 7 to ${maxStage()}: vargas, strength, Jaimini, muhurta and matching, KP and Tajika, synthesis${MANIFEST.stages.some(x => x.n === 13) ? ', reading the originals' : ''}${maxStage() > 13 ? ', and the deeper stages after them' : ''}</li></ul>${soon}</div>
    <div class="card plan"><span class="eyebrow">Life Report</span><div class="price">₹499<span class="small muted"> once</span></div><ul><li>Your chart, read from life purpose down to this week</li><li>What is yours to do, and what is not</li><li>Gita guidance for your periods</li></ul><p class="small muted">The chart, your running period and “Who you are” are free.</p><a class="btn ghost small" href="#report">Open the Life Report</a></div>
  </div>
  ${owner ? `<p class="status">As the owner you have every plan.</p><h2>Owner settings</h2><div class="card form"><label class="f" for="pv">Preview the app as</label><select id="pv"><option value="">Owner (everything)</option><option value="free">Free</option><option value="learner">Learner ₹399</option><option value="pro">Practitioner ₹999</option></select>
     <label class="row" style="gap:8px"><input type="checkbox" id="strict" style="width:auto;min-height:auto"> Lock each stage until the one before is passed</label></div>` : `<div class="card form" style="margin-top:12px"><label class="row" style="gap:8px"><input type="checkbox" id="strict" style="width:auto;min-height:auto"> Lock each stage until the one before is passed</label></div>`}`;
  const pv = $('#pv'); if (pv) { pv.value = progress.previewPlan || ''; pv.onchange = async () => { progress.previewPlan = pv.value || null; save(); await applyEdition(); }; }
  const sc = $('#strict'); sc.checked = gateOn(); sc.onchange = () => setGate(sc.checked);
}

/* A prediction is written with everything needed to judge it before the window opens. Old entries lack the newer fields and keep what they had;
   the old answer "Partly" is shown and counted as unclear, and stays stored as it was. */
const outcomeOf = x => x.outcome === 'partial' ? 'unclear' : x.outcome || 'open';
const longWindow = (from, to) => Date.parse(to) - Date.parse(from) > 2 * 365.25 * DAY;
const LONG_NOTE = 'This window is over 2 years. Something that fits is likely to happen in a span that long, so it tests little. Narrow it if you can.';
const SENS = { stable: 'Stable under other settings', flips: 'Flips under other settings', unchecked: 'Sensitivity not checked' };
const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
function ledgerStats() {
  const scored = ledger.filter(x => ['hit', 'miss'].includes(outcomeOf(x))), hits = scored.filter(x => outcomeOf(x) === 'hit').length;
  const based = scored.filter(x => num(x.base) != null), avg = based.length ? Math.round(based.reduce((a, x) => a + x.base, 0) / based.length) : null;
  return { scored: scored.length, unclear: ledger.filter(x => outcomeOf(x) === 'unclear').length, rate: scored.length ? Math.round(hits / scored.length * 100) : null, avg, based: based.length,
    basedRate: based.length ? Math.round(based.filter(x => outcomeOf(x) === 'hit').length / based.length * 100) : null };
}
function renderLedger() {
  setTab('ledger');
  const st = ledgerStats(), pct = v => v == null ? '—' : v + '%';
  view.innerHTML = `<h1>Prediction ledger</h1><p class="muted">Write a prediction and how you will score it before the window opens, then score it after. Over months this shows whether a technique does better than chance for you.</p>
  ${ledger.length ? `<div class="grid2 stats3"><div class="card stat"><span class="eyebrow">Logged</span><b>${ledger.length}</b></div><div class="card stat"><span class="eyebrow">Hit rate</span><b>${pct(st.rate)}</b></div><div class="card stat"><span class="eyebrow">Average base rate</span><b>${pct(st.avg)}</b></div></div>
  <p class="small muted">Hit rate counts hits and misses (${st.scored}). Unclear (${st.unclear}) is left out. ${st.based ? `The base rate is how often such things happen anyway, taken from ${st.based} scored ${st.based === 1 ? 'entry' : 'entries'} that ${st.based === 1 ? 'has' : 'have'} one${st.based < st.scored ? `; the hit rate for those alone is ${st.basedRate}%` : ''}.` : 'No scored entry has a base rate yet.'}</p>` : ''}
  <h2>New prediction</h2>
  <form class="card form" id="lf"><label class="f" for="l-claim">Prediction (specific enough to be wrong)</label><textarea id="l-claim" required maxlength="400" placeholder="e.g. Between 3 and 10 March, a pending refund arrives."></textarea>
    <div class="two"><label class="f">Window from<input type="date" id="l-from" required></label><label class="f">Window to<input type="date" id="l-to" required></label></div>
    <p class="note small" id="l-long" role="status" hidden>${LONG_NOTE}</p>
    <label class="f" for="l-rule">Scoring rule: what will count as a hit, and what as a miss?</label><textarea id="l-rule" required maxlength="300" placeholder="e.g. Hit: the money is in my account by 10 March. Miss: it is not."></textarea>
    <label class="f" for="l-base">Base rate: in how many of 100 windows this long would it happen anyway?</label><input id="l-base" type="number" min="0" max="100" step="1" required inputmode="numeric" placeholder="e.g. 30">
    <label class="f" for="l-basis">Basis (planet, house, dasha, transit)</label><input id="l-basis" maxlength="200" placeholder="e.g. Jupiter transit over the natal Moon">
    <label class="f" for="l-layers">How many separate layers agree? (dasha, transit, divisional chart, points)</label><select id="l-layers" required><option value="">Choose…</option>${[1, 2, 3, 4].map(n => `<option value="${n}">${n}</option>`).join('')}</select>
    <label class="f" for="l-sens">Sensitivity: does it hold with the birth time 5 minutes either way and a second ayanamsa?</label><select id="l-sens"><option value="unchecked">Not checked</option><option value="stable">Stable</option><option value="flips">Flips</option></select>
    <label class="f" for="l-conf">Confidence</label><select id="l-conf"><option>Low</option><option selected>Medium</option><option>High</option></select>
    <div class="row"><button class="btn accent" type="submit">Log it</button></div></form>
  <h2>Your predictions</h2><div id="l-list"></div>${supportHTML()}`;
  const f = $('#lf'); const t = todayStr(); $('#l-from').value = t; $('#l-to').value = todayStr(new Date(Date.now() + 30 * DAY));
  const flag = () => { $('#l-to').setCustomValidity(''); $('#l-long').hidden = !longWindow($('#l-from').value, $('#l-to').value); };
  $('#l-from').oninput = $('#l-to').oninput = flag;
  f.onsubmit = e => { e.preventDefault(); const base = Number($('#l-base').value);
    const x = { id: 'p' + Date.now().toString(36), made: new Date().toISOString(), claim: $('#l-claim').value.trim().slice(0, 400), from: $('#l-from').value, to: $('#l-to').value, basis: $('#l-basis').value.trim().slice(0, 200), conf: $('#l-conf').value,
      rule: $('#l-rule').value.trim().slice(0, 300), base: Math.max(0, Math.min(100, Math.round(base))), layers: Number($('#l-layers').value), sens: $('#l-sens').value, outcome: 'open' };
    if (!x.claim || !x.rule) return; if (x.to < x.from) { $('#l-to').setCustomValidity('The end date is before the start date.'); $('#l-to').reportValidity(); return; } ledger.unshift(x); store.set('jp-ledger', ledger); pushLedger(x); renderLedger(); };
  const list = $('#l-list');
  if (!ledger.length) { list.innerHTML = '<p class="muted">Nothing logged yet. Start with one prediction for tomorrow.</p>'; return; }
  for (const x of ledger.slice(0, 100)) {
    const c = document.createElement('div'); c.className = 'card entry'; c.style.marginBottom = '10px';
    const add = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; n.textContent = text; c.append(n); return n; };
    add('div', 'meta', [`${x.from} → ${x.to}`, x.conf && `${x.conf} confidence`, x.basis, x.layers && `${x.layers} ${x.layers === 1 ? 'layer agrees' : 'layers agree'}`, x.sens && SENS[x.sens], num(x.base) != null && `base rate ${x.base}%`].filter(Boolean).join(' · '));
    add('p', '', x.claim);
    if (x.rule) add('p', 'small muted', 'Scoring rule: ' + x.rule);
    if (longWindow(x.from, x.to)) add('p', 'note small', LONG_NOTE);
    if (x.outcome === 'partial' || x.was === 'partial') add('p', 'small muted', x.outcome === 'partial' ? 'Scored “Partly” earlier; now counted as unclear.' : 'First scored “Partly”.');
    const row = add('div', 'row', '');
    for (const [k, lab, cls] of [['hit', 'Hit', ''], ['miss', 'Miss', ' no'], ['unclear', 'Unclear', ' mid']]) { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip' + cls; b.textContent = lab; b.setAttribute('aria-pressed', outcomeOf(x) === k ? 'true' : 'false');
      b.onclick = () => { const next = outcomeOf(x) === k ? 'open' : k; if (x.outcome === 'partial') x.was = 'partial'; x.outcome = next; x.scored = new Date().toISOString(); store.set('jp-ledger', ledger); pushLedger(x); renderLedger(); }; row.appendChild(b); }
    list.appendChild(c);
  }
}

function renderWelcome() {
  setTab('');
  const course = LESSONS.filter(courseLesson).length, wide = LESSONS.filter(l => l.field).length;
  view.innerHTML = `<section class="card hero welcome">${heroArt()}<div class="eyebrow">Welcome to Pushyara</div><h1 class="t">Learn to read a kundli.</h1>
  <p class="tagline">15 minutes a day. First stage free.</p>
  <div class="row"><button class="btn accent" type="button" id="go">Begin with Stage 0</button><a class="btn ghost" href="#world">See the whole map</a></div></section>
  <p>${MANIFEST.stages.length} stages and ${course} lessons take you from the nine planets to reading a full chart. Around them is a map of ${FIELDS.length} wider fields${wide ? ` with ${wide} lessons` : ''}, from the Vedas and yoga to tarot, the sky itself and how to test a claim.</p>
  <ul><li><strong>One lesson a night.</strong> Read it, take its short quiz.</li><li><strong>Honest by design.</strong> The astronomy is calculated. Interpretation is tradition, so you test it yourself, and no accuracy is promised.</li><li><strong>Your own chart.</strong> Make it free and use it in the exercises.</li></ul>${supportHTML()}`;
  $('#go').onclick = () => { progress.onboarded = true; save(); const nx = nextLesson(); location.hash = nx ? nx.id : 'today'; };
}

/* ---------- router ---------- */
let lastRoute = null;
function render() {
  updateStreakPill();
  requestAnimationFrame(() => { const h1 = view.querySelector('h1,.t'); document.title = (h1 ? h1.textContent.trim().slice(0, 60) + ' · ' : '') + BRAND; if (document.activeElement === document.body || !document.body.contains(document.activeElement)) view.focus({ preventScroll: true }); });
  let hsh = (location.hash || '').slice(1); try { hsh = decodeURIComponent(hsh); } catch (e) {}
  route = hsh || 'today';
  $('#readbar').hidden = true;
  view.removeAttribute('lang');
  if (hsh !== lastRoute) { lastRoute = hsh; window.scrollTo(0, 0); }
  if (!MANIFEST) { view.innerHTML = '<p class="muted">Loading…</p>'; return; }
  if (!progress.onboarded && !hsh) return renderWelcome();
  if (route === 'learn') return renderLearn();
  if (route === 'terms') return renderTerms();
  if (route === 'world') return renderWorld();
  if (route.startsWith('f-')) return renderField(route.slice(2));
  if (route === 'search') return renderSearch();
  if (route === 'sources') return renderSources();
  if (route === 'plans') return renderPlans();
  if (route === 'ledger') return renderLedger();
  if (route === 'welcome') return renderWelcome();
  if (route === 'mychart' || route === 'report' || route.startsWith('r-')) { setTab('report'); return window.REPORT ? window.REPORT.render(route) : (view.innerHTML = '<p>Loading…</p>'); }
  if (WEB && WEB.route(route, view)) return setTab(route === 'admin' ? '' : 'plans');
  if (byId[route]) return renderLesson(route);
  return renderToday();
}
function softRender() {   // after the account loads; lessons re-render only if the owner view or a lock changed
  if (['today', 'learn', 'world', 'plans', 'ledger', 'search', 'mychart'].includes(route) || route.startsWith('f-') || !route) return render();
  if (byId[route] && (isOwnerView() || view.querySelector('a[href="#plans"], #anyway') || !view.querySelector('#lesson-body'))) render();
}
window.APP.gateOn = gateOn; window.APP.setGate = setGate; window.APP.myChart = () => progress.myChart || null; window.APP.setMyChart = id => { progress.myChart = id; save(); };
window.APP.isOwnerView = isOwnerView; window.APP.counts = () => ({ maxStage: maxStage(), course: LESSONS.filter(courseLesson).length, field: LESSONS.filter(l => l.field).length, extra: LESSONS.filter(l => l.extra).length, firstField: (LESSONS.find(l => l.field && l.idx === 0) || {}).id }); window.APP.fitTables = fitTables; window.APP.sync = initAccount; window.APP.signedOut = clearLocal; window.APP.save = save; window.APP.render = render; window.APP.view = view; window.APP.setTab = setTab; window.APP.TERMS = () => TERMS; window.APP.wheelSVG = heroArt; window.APP.support = supportHTML;
window.addEventListener('hashchange', () => { if (tts) { try { tts.stop(); } catch (e) {} } closeDlg(); render(); });
let scrollT = null;
window.addEventListener('scroll', () => {
  const rb = $('#readbar'); if (rb.hidden) return;
  const max = document.documentElement.scrollHeight - innerHeight; rb.firstElementChild.style.width = (max > 0 ? Math.min(100, scrollY / max * 100) : 0) + '%';
  clearTimeout(scrollT); scrollT = setTimeout(() => { if (byId[route]) { const p = store.get('jp-pos', {}); p[route] = Math.round(scrollY); store.set('jp-pos', p); } }, 400);
}, { passive: true });
$('#brand').onclick = () => { location.hash = 'today'; };

(async () => {
  setSync('local'); setSize(0);
  try { await loadManifest(); } catch (e) { view.innerHTML = '<h1>Could not load the course</h1><p>Check your connection and reload.</p>'; return; }
  await applyEdition();
  render();
  initAccount();
  try { tts = await window.claude?.use?.('tts'); if (tts && !ttsBound) { ttsBound = true; tts.onState?.(({ state }) => { const b = $('#listen'); if (!b) return; const on = state !== 'idle'; if (on) b.dataset.on = '1'; else delete b.dataset.on; b.textContent = on ? 'Stop' : 'Listen to the summary'; }); }
    if (tts && byId[route]) { const r = $('#listen-row'); if (r && r.hidden) render(); } } catch (e) { tts = null; }
})();
})();
