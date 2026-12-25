/* Pushyara website only: sign-in, account, plans and UPI orders, admin. The claude.ai artifact does not load this file. */
(function () {
'use strict';
const CFG = window.PUSHYARA_CONFIG, $ = s => document.querySelector(s);
const PRODUCTS = { learner_month: ['Learner, 31 days', 'Stages 0 to 6, every lesson in every field, and the sister subjects elective.'],
  practitioner_month: ['Practitioner, 31 days', 'Everything in Learner, plus Stages 7 and above.'] };
const product = id => id === 'practitioner_month' ? [PRODUCTS[id][0], `Everything in Learner, plus Stages 7 to ${A().counts().maxStage}.`] : PRODUCTS[id];
const PRICE = { learner_month: 399, practitioner_month: 999 };   // shown only; the server sets the amount of every order
const STATUS = { created: 'Waiting for your payment reference', submitted: 'Reference received, being checked', paid: 'Paid', rejected: 'Not accepted', refunded: 'Refunded' };
const A = () => window.APP, B = () => window.BACKEND;
const esc = s => A().esc(s);
const support = () => String(CFG.SUPPORT || '').trim();
// no payment can start until there is a UPI ID, a way to reach us, and no blank left in the legal pages (set by the build)
const soonUPI = () => !String(CFG.UPI_ID || '').trim() || !support() || !CFG.LEGAL_READY;
const supportLine = () => support() ? `Help: ${esc(support())}` : 'Help contact: to be added before payments open.';
const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Outside India'];
const want = r => { try { if (r) sessionStorage.setItem('jp-return', r); else sessionStorage.removeItem('jp-return'); } catch (e) {} };
const wanted = () => { try { return sessionStorage.getItem('jp-return'); } catch (e) { return null; } };
let myOrders = [];
async function refresh() {
  if (!B().signedIn()) { myOrders = []; return; }
  try { myOrders = need(await B().sb.from('orders').select('*').eq('user_id', B().user().id).order('created_at', { ascending: false })); } catch (e) {}
}
function orderNote() {
  if (!B().signedIn()) return '';
  if (myOrders.some(o => o.status === 'submitted')) return '<div class="card banner" role="status"><p><strong>We have your payment reference and are checking it.</strong> You do not need to pay again. <a href="#orders">My orders</a></p></div>';
  if (myOrders[0] && myOrders[0].status === 'rejected') return '<div class="card banner" role="status"><p><strong>We could not match your payment reference.</strong> <a href="#orders">Send a new reference</a></p></div>';
  return '';
}
const day = d => d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const here = r => (location.hash || '').slice(1) === r;
const need = r => { if (r.error) throw r.error; return r.data; };
let isAdmin = false, pendingEmail = null, opening = null;   // opening: true while the server has no accounts yet

function view() { return A().view; }
function msg(sel, text) { const n = $(sel); if (n) n.textContent = text; }
function friendly(e) {
  const m = String((e && e.message) || e || '');
  if (/fetch|network/i.test(m)) return 'No connection. Check your internet and try again.';
  if (/expired|invalid.*(otp|token|code)|token.*invalid/i.test(m)) return 'That code is wrong or has expired. Ask for a new one.';
  if (/rate|too many|security purposes/i.test(m)) return 'Too many tries. Please wait a little and try again.';
  if (/check constraint|12-digit/i.test(m)) return 'The UPI reference is exactly 12 digits.';
  if (/orders_utr|duplicate/i.test(m)) return 'That reference number has already been used.';
  if (/sales are closed/i.test(m)) return 'Payments are not open yet.';
  if (/confirm your age/i.test(m)) return 'Please confirm that you are 18 or older.';
  if (/too many orders/i.test(m)) return 'Too many orders today. Please try tomorrow.';
  return 'That did not work. Please try again.';
}

/* ---------- sign in ---------- */
function signin() {
  if (B().signedIn()) return account();
  if (opening === null) { B().isClosed().then(async c => { opening = c; if (!c) await A().sync();   // a saved sign-in is read first, so reloading the account page does not ask again
    if (/^(signin|account|orders|admin|pay-)/.test(location.hash.slice(1))) A().render(); }); view().innerHTML = '<p class="muted">Loading…</p>'; return; }
  if (opening) {
    view().innerHTML = `<h1>Sign-in opens soon</h1><p>Accounts are not switched on yet. The free lessons, your own chart, search and the ledger all work without one, and stay on this device.</p><div class="row"><a class="btn accent" href="#today">Go to Today</a></div>
    <p class="small" style="margin-top:24px"><button class="btn ghost small" type="button" id="clear">Clear this device</button> <span class="muted">Removes progress, ledger and charts kept in this browser.</span></p>`;
    $('#clear').onclick = clearDevice; return;
  }
  view().innerHTML = `<h1>Sign in</h1><p class="muted">No password. We email you a one-time code. Signing in keeps your progress on every device and lets you buy a plan.</p>
  <form class="card form" id="s1"><label class="f" for="em">Email</label><input id="em" type="email" required autocomplete="email" maxlength="200">
    <label class="row tick"><input type="checkbox" id="age" required> <span>I am 18 or older.</span></label>
    <label class="row tick"><input type="checkbox" id="ok" required> <span>I accept the <a href="terms.html" target="_blank" rel="noopener">terms</a> and the <a href="privacy.html" target="_blank" rel="noopener">privacy notice</a>.</span></label>
    <label class="row tick"><input type="checkbox" id="mk"> <span>Send me occasional news and offers by email (optional).</span></label>
    <div class="row"><button class="btn accent" type="submit">Email me a code</button></div></form>
  <form class="card form" id="s2" hidden><p id="sent"></p><label class="f" for="cd">Code from the email</label><input id="cd" inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6,10}" maxlength="10">
    <div class="row"><button class="btn accent" type="submit">Sign in</button><button class="btn ghost" type="button" id="back">Use another email</button></div></form>
  <p class="status" id="err" role="alert"></p><p class="small muted">${supportLine()}</p>
  <p class="small"><button class="btn ghost small" type="button" id="clear">Clear this device</button> <span class="muted">On a shared phone: removes progress, ledger and charts kept in this browser.</span></p>`;
  $('#clear').onclick = clearDevice;
  const s1 = $('#s1'), s2 = $('#s2');
  const step2 = () => { s1.hidden = true; s2.hidden = false; $('#sent').textContent = `We sent a code to ${pendingEmail.email}. It can take a minute; check the spam folder too.`; $('#cd').focus(); };
  if (pendingEmail) step2();
  $('#back').onclick = () => { pendingEmail = null; s2.hidden = true; s1.hidden = false; };
  s1.onsubmit = async e => {
    e.preventDefault(); if (!$('#age').checked || !$('#ok').checked) return msg('#err', 'Please tick that you are 18 or older and accept the terms and the privacy notice.');
    const email = $('#em').value.trim(), marketing = $('#mk').checked, btn = s1.querySelector('button'); btn.disabled = true; msg('#err', '');
    try { need(await B().sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })); pendingEmail = { email, marketing, at: new Date().toISOString() }; step2(); }
    catch (x) { msg('#err', friendly(x)); }
    btn.disabled = false;
  };
  s2.onsubmit = async e => {
    e.preventDefault(); const btn = s2.querySelector('button'); btn.disabled = true; msg('#err', '');
    try {
      const d = need(await B().sb.auth.verifyOtp({ email: pendingEmail.email, token: $('#cd').value.trim(), type: 'email' }));
      const id = d.user.id, sb = B().sb;
      const p = need(await sb.from('profiles').select('terms_accepted_at,adult_confirmed_at').eq('id', id));
      const change = {};
      if (!p[0] || !p[0].adult_confirmed_at) change.adult_confirmed_at = pendingEmail.at;
      if (!p[0] || !p[0].terms_accepted_at) change.terms_accepted_at = pendingEmail.at;
      if (pendingEmail.marketing) change.marketing_ok = true;
      if (Object.keys(change).length) need(await sb.from('profiles').update(change).eq('id', id));
      pendingEmail = null; await A().sync(); await refreshAdmin();
      const back = wanted(); want(null); location.hash = back || 'account';
    } catch (x) { msg('#err', friendly(x)); btn.disabled = false; }
  };
}

async function clearDevice() {
  const b = $('#clear'); if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete it from this device'; return; }
  try { await B().sb.auth.signOut({ scope: 'local' }); } catch (x) {}   // a sign-in left behind on this phone goes too
  B().forget(); A().signedOut(); location.hash = 'today'; A().render();
}

/* ---------- account ---------- */
async function account() {
  if (!B().signedIn()) return signin();
  const u = B().user(), tierName = ['Free', 'Learner', 'Practitioner'][B().tier()];
  await refresh(); if (!here('account')) return;
  view().innerHTML = `<h1>Your account</h1>${orderNote()}<div class="card"><p><strong>${esc(u.email)}</strong></p><p>Plan: ${esc(isAdmin ? 'Admin (everything open)' : tierName)}<span id="until" class="muted"></span></p>
    <div class="row"><a class="btn accent" href="#plans">Plans</a><a class="btn ghost" href="#orders">My orders</a>${isAdmin ? '<a class="btn ghost" href="#admin">Admin</a>' : ''}<button class="btn ghost" type="button" id="out">Sign out</button></div></div>
  <h2>Email choices</h2><div class="card form"><label class="row tick"><input type="checkbox" id="mk"> <span>Send me occasional news and offers by email.</span></label><p class="status" id="mk-s" role="status"></p></div>
  <h2>Saved birth charts</h2><div id="charts" class="muted">Loading…</div>
  <h2>Your data</h2><div class="card form"><p>Get a copy of what is stored about you.</p><div class="row"><button class="btn ghost" type="button" id="exp">Export my data</button></div><div id="exp-box"></div></div>
  <h2>Delete account</h2><div class="card form"><p>This removes your account, progress, ledger, saved charts, reports and plan. It cannot be undone, and time left on a plan is lost. For orders you paid or sent a reference for, a copy with no name or email (amount, date, state and payment reference) is kept for 8 years for accounts and tax. Export first if you want a copy.</p>
    ${myOrders.some(o => o.status === 'submitted') ? '<p class="status" role="alert">A payment of yours is still being checked. If you delete now we cannot switch on the plan.</p>' : ''}
    <label class="f" for="del">Type DELETE to confirm</label><input id="del" autocomplete="off"><div class="row"><button class="btn ghost" type="button" id="del-go" disabled>Delete my account</button></div><p class="status" id="del-s" role="alert"></p></div>`;
  $('#out').onclick = signOut;
  $('#del').oninput = () => { $('#del-go').disabled = $('#del').value.trim() !== 'DELETE'; };
  $('#del-go').onclick = async () => {
    if ($('#del').value.trim() !== 'DELETE') return; $('#del-go').disabled = true; msg('#del-s', 'Deleting…');
    try { need(await B().sb.rpc('delete_my_account')); await B().sb.auth.signOut({ scope: 'local' }); B().forget(); A().signedOut(); isAdmin = false; view().innerHTML = '<h1>Account deleted</h1><p>Your account and its data have been removed, and this device has been cleared.</p><a class="btn" href="#today">Back to the start</a>'; }
    catch (x) {
      if (B().missing(x)) return msg('#del-s', `Nothing has been deleted: this button is not switched on yet. To have your account and its data deleted, write to ${support()} from ${u.email} and ask for it. We will do it for you. You can remove saved charts above now.`);
      msg('#del-s', friendly(x)); $('#del-go').disabled = false;
    }
  };
  $('#exp').onclick = exportData;
  const sb = B().sb;
  try {
    const p = need(await sb.from('profiles').select('marketing_ok').eq('id', u.id)); const mk = $('#mk'); if (mk) { mk.checked = !!(p[0] && p[0].marketing_ok);
      mk.onchange = async () => { try { need(await sb.from('profiles').update({ marketing_ok: mk.checked }).eq('id', u.id)); msg('#mk-s', 'Saved.'); } catch (x) { mk.checked = !mk.checked; msg('#mk-s', friendly(x)); } }; }
    const e = need(await sb.from('entitlements').select('tier,ends_at').eq('user_id', u.id)).filter(x => x.tier === B().tier() && x.ends_at && Date.parse(x.ends_at) > Date.now()).sort((a, b) => b.ends_at.localeCompare(a.ends_at))[0];
    if (e && !isAdmin) msg('#until', ` · until ${day(e.ends_at)}`);
  } catch (x) {}
  drawCharts();
}
async function drawCharts() {
  const box = $('#charts'); if (!box) return;
  try {
    const rows = need(await B().sb.from('charts').select('id,label,birth_date,place').eq('user_id', B().user().id));
    box.textContent = ''; box.className = '';
    if (!rows.length) { box.innerHTML = '<p class="muted">None yet. Charts you make in the <a href="#report">Life Report</a> are saved here.</p>'; return; }
    for (const c of rows) {
      const d = document.createElement('div'); d.className = 'card row between'; d.style.marginBottom = '10px';
      const a = document.createElement('a'); a.href = '#r-' + c.id; a.textContent = `${c.label} · ${day(c.birth_date)} · ${c.place}`;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost small'; b.textContent = 'Remove';
      b.onclick = async () => { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to remove'; return; }
        try { await B().deleteChart(c.id); A().store.set('jp-reports', A().store.get('jp-reports', []).filter(r => r.id !== c.id)); drawCharts(); } catch (x) { b.textContent = 'Try again'; } };
      d.append(a, b); box.append(d);
    }
  } catch (x) { box.textContent = friendly(x); }
}
async function exportData() {
  const box = $('#exp-box'), sb = B().sb, uid = B().user().id; box.textContent = 'Collecting…';
  try {
    const out = { exported_at: new Date().toISOString(), email: B().user().email };
    out.profile = need(await sb.from('profiles').select('*').eq('id', uid));
    for (const t of ['settings', 'lesson_progress', 'ledger', 'charts', 'reports', 'orders', 'entitlements', 'daily_briefs', 'consent_events']) out[t] = need(await sb.from(t).select('*').eq('user_id', uid));
    const text = JSON.stringify(out, null, 2);
    box.textContent = '';
    const ta = document.createElement('textarea'); ta.readOnly = true; ta.value = text; ta.rows = 10; ta.setAttribute('aria-label', 'Your data');
    const raw = document.createElement('details'), sm = document.createElement('summary'); sm.textContent = 'Show the raw data'; raw.append(sm, ta);
    const a = document.createElement('a'); a.className = 'btn accent small'; a.textContent = 'Download file'; a.download = 'pushyara-my-data.json'; a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    box.append(a, raw);
  } catch (x) { box.textContent = friendly(x); }
}
async function signOut() {
  const b = $('#out'); b.disabled = true;
  try { await B().flush(); }
  catch (x) { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.disabled = false; b.textContent = 'Unsaved changes will be lost. Tap again'; return; } }
  try { await B().sb.auth.signOut({ scope: 'local' }); } catch (x) {}
  B().forget(); A().signedOut(); isAdmin = false; myOrders = []; want(null);
  location.hash = 'today';
}

/* ---------- plans, payment, orders ---------- */
async function plans() {
  const n = A().counts();
  let until = null;
  if (B().signedIn() && B().tier() > 0) { try { const rows = need(await B().sb.from('entitlements').select('tier,ends_at').eq('user_id', B().user().id)); until = rows.filter(x => x.tier === B().tier() && x.ends_at && Date.parse(x.ends_at) > Date.now()).map(x => x.ends_at).sort().pop() || null; } catch (e) {} if (!here('plans')) return; }
  if (opening === null) B().isClosed().then(c => { opening = c; if (c && here('plans')) plans(); });
  const card = (id, tier, featured) => {
    const current = B().tier() === tier && until;
    const action = opening ? '<button class="btn ghost small" type="button" disabled>Sign-in opens soon</button>'
      : soonUPI() ? '<button class="btn ghost small" type="button" disabled>Payments open soon</button>'
      : B().signedIn() ? `<a class="btn accent small" href="#pay-${id}">${current ? 'Add 31 days' : 'Buy'}</a>` : `<a class="btn accent small" href="#signin" data-want="pay-${id}">Sign in to buy</a>`;
    return `<div class="card plan${featured ? ' featured' : ''}"><span class="eyebrow">${esc(product(id)[0])}</span><div class="price">₹${PRICE[id]}</div><p>${esc(product(id)[1])}</p>${current ? `<p><strong>Your current plan, until ${esc(day(until))}</strong></p>` : ''}${action}</div>`;
  };
  view().innerHTML = `<h1>Plans</h1>${orderNote()}<p class="muted">${soonUPI() ? 'Payments open soon.' : 'Pay by UPI. Each plan is a one-time payment for 31 days and does not renew by itself.'} Your progress stays when a plan ends. No remedies or gemstones are ever sold.</p>
  <p>${n.course} Jyotish lessons and ${n.field} lessons in the wider fields. Try before you pay: <a href="#0-1">the first Jyotish lesson</a>, <a href="#0-2">the next one</a> and <a href="#${esc(n.firstField)}">a field lesson</a>. At one lesson a night, that is about 31 lessons in 31 days.</p>
  <div class="grid2 plans"><div class="card plan"><span class="eyebrow">Free</span><div class="price">₹0</div><ul><li>Stage 0</li><li>The first lesson of every field</li><li>Your own chart, glossary, search, source library, ledger</li></ul></div>${card('learner_month', 1)}${card('practitioner_month', 2, true)}
    <div class="card plan"><span class="eyebrow">Life Report</span><div class="price">₹499<span class="small muted"> once</span></div><p>Free now: your chart, your running period and “Who you are”. The other chapters are not on sale yet.</p><a class="btn ghost small" href="#report">Open the Life Report</a></div></div>
  ${B().signedIn() ? '<p><a href="#orders">My orders</a></p>' : ''}<p class="small muted">${supportLine()}</p>
  <div class="card form" style="margin-top:12px"><label class="row tick"><input type="checkbox" id="strict"> <span>Lock each stage until the one before is passed (otherwise it is only a suggestion)</span></label></div>`;
  for (const a of view().querySelectorAll('[data-want]')) a.onclick = () => want(a.dataset.want);
  const sc = $('#strict'); sc.checked = A().gateOn(); sc.onchange = () => A().setGate(sc.checked);
}
async function pay(product_id) {
  if (!PRODUCTS[product_id]) return plans();
  if (!B().signedIn()) { want('pay-' + product_id); return signin(); }
  if (soonUPI()) { view().innerHTML = '<h1>Payments open soon</h1><p>Plans cannot be bought yet.</p><a class="btn" href="#plans">Back to plans</a>'; return; }
  await refresh(); if (!here('pay-' + product_id)) return;
  view().innerHTML = `<h1>${esc(PRODUCTS[product_id][0])}</h1>${orderNote()}<p>${esc(product(product_id)[1])}</p><form class="card form" id="of"><p>₹${PRICE[product_id]}, one-time payment by UPI. The price includes any GST. Your plan starts after a person has checked the payment, which can take a day. <a href="terms.html#refunds" target="_blank" rel="noopener">Refund terms</a>.</p>
    <label class="f" for="st">State you live in (for the invoice)</label><select id="st" required><option value="">Choose…</option>${STATES.map(x => `<option>${x}</option>`).join('')}</select>
    <label class="row tick"><input type="checkbox" id="age" required> <span>I am 18 or older.</span></label>
    <div class="row"><button class="btn accent" type="submit">Create my order</button></div><p class="status" id="err" role="alert"></p></form><p class="small muted">${supportLine()}</p>`;
  $('#of').onsubmit = async e => {
    e.preventDefault(); const b = $('#of button'); if (!$('#st').value || !$('#age').checked) return msg('#err', 'Choose your state and tick that you are 18 or older.'); b.disabled = true;
    try {
      need(await B().sb.from('profiles').update({ adult_confirmed_at: new Date().toISOString() }).eq('id', B().user().id));
      const d = need(await B().sb.rpc('create_order', { p_product: product_id, p_state: $('#st').value }));
      if (here('pay-' + product_id)) upiStep(Array.isArray(d) ? d[0] : d);
    } catch (x) { msg('#err', friendly(x)); b.disabled = false; }
  };
}
function upiStep(o) {
  const link = `upi://pay?pa=${encodeURIComponent(CFG.UPI_ID)}&pn=Pushyara&am=${encodeURIComponent(o.amount_inr)}&cu=INR&tn=${encodeURIComponent('Order ' + o.ref)}`;
  view().innerHTML = `<h1>Pay ₹${esc(o.amount_inr)}</h1><div class="card form"><p>Order ${esc(o.ref)}. Pay <strong>₹${esc(o.amount_inr)}</strong> to this UPI ID and write <strong>Order ${esc(o.ref)}</strong> in the note. If you have already paid, do not pay again; just send the reference below.</p>
    <p class="upi">${esc(CFG.UPI_ID)}</p><div class="row"><a class="btn accent" href="${esc(link)}">Open my UPI app</a><span class="small muted">On a computer, pay from your phone.</span></div></div>
  <form class="card form" id="uf" style="margin-top:12px"><label class="f" for="utr">12-digit UPI reference (UTR) shown after paying</label><input id="utr" required autocomplete="off" inputmode="numeric" maxlength="16" placeholder="12 digits"><div class="row"><button class="btn accent" type="submit">Send reference</button></div><p class="status" id="err" role="alert"></p></form><p class="small muted">${supportLine()}</p>`;
  $('#uf').onsubmit = async e => {
    e.preventDefault(); const utr = $('#utr').value.replace(/\s/g, '');
    if (!/^[0-9]{12}$/.test(utr)) return msg('#err', 'The UPI reference is exactly 12 digits.');
    const b = $('#uf button'); b.disabled = true;
    try { need(await B().sb.rpc('submit_utr', { p_order: o.id, p_utr: utr })); await refresh(); if (here('orders')) orders(); else location.hash = 'orders'; }
    catch (x) { msg('#err', friendly(x)); b.disabled = false; }
  };
}
async function orders() {
  if (!B().signedIn()) { want('orders'); return signin(); }
  view().innerHTML = '<h1>My orders</h1><p class="muted">Loading…</p>';
  try {
    await A().sync();   // picks up a plan that was just switched on
    const rows = need(await B().sb.from('orders').select('*').eq('user_id', B().user().id).order('created_at', { ascending: false }));
    myOrders = rows;
    if (!here('orders')) return;
    view().innerHTML = `<h1>My orders</h1>${orderNote()}${rows.length ? '' : '<p class="muted">No orders yet.</p>'}<div id="list"></div><div class="row"><a class="btn ghost" href="#plans">Plans</a><button class="btn ghost" type="button" id="again">Check again</button></div><p class="small muted">${supportLine()}</p>`;
    $('#again').onclick = orders;
    for (const o of rows) {
      const d = document.createElement('div'); d.className = 'card'; d.style.marginBottom = '10px';
      d.innerHTML = `<p><strong>Order ${esc(o.ref)}</strong> · ${esc((PRODUCTS[o.product] || [o.product])[0])} · ₹${esc(o.amount_inr)}</p><p class="status">${esc(day(o.created_at))} · ${esc(STATUS[o.status] || o.status)}${o.utr ? ' · UTR ' + esc(o.utr) : ''}</p>`;
      if ((o.status === 'created' || o.status === 'rejected') && !soonUPI()) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn accent small'; b.textContent = o.status === 'rejected' ? 'Send a new reference' : 'Pay or enter reference'; b.onclick = () => upiStep(o); d.append(b); }
      $('#list').append(d);
    }
  } catch (x) { if (here('orders')) view().innerHTML = `<h1>My orders</h1><p>${esc(friendly(x))}</p>`; }
}

/* ---------- admin: the database enforces who may do this; this screen only hides what would fail anyway ---------- */
async function refreshAdmin() {
  isAdmin = false;
  if (!B().signedIn() || B().tier() !== 2) return;
  try {
    const sb = B().sb, uid = B().user().id;
    const mine = need(await sb.from('entitlements').select('tier,starts_at,ends_at').eq('user_id', uid)).some(e => e.tier === 2 && (!e.ends_at || Date.parse(e.ends_at) > Date.now()));
    const others = need(await sb.from('orders').select('id').neq('user_id', uid).limit(1)).length > 0;
    isAdmin = !mine || others;   // tier 2 without a paid plan, or able to see other people's orders
  } catch (e) {}
}
async function admin() {
  view().innerHTML = '<p class="muted">Loading…</p>';
  await refreshAdmin();
  if (!here('admin')) return;
  if (!isAdmin) { view().innerHTML = '<h1>Not available</h1><p>This page is for the site administrator.</p><a class="btn" href="#today">Go to Today</a>'; return; }
  const sb = B().sb;
  try {
    const open = need(await sb.from('orders').select('*').eq('status', 'submitted').order('created_at', { ascending: true }));
    const paid = need(await sb.from('orders').select('*').eq('status', 'paid').order('created_at', { ascending: false }).limit(20));
    const counts = need(await sb.rpc('admin_counts'));
    const ids = [...new Set(open.concat(paid).map(o => o.user_id))];
    const names = ids.length ? need(await sb.from('profiles').select('id,name,phone').in('id', ids)) : [];
    if (!here('admin')) return;
    view().innerHTML = `<h1>Admin</h1><div class="grid2"><div class="card stat"><span class="eyebrow">Customers</span><b id="n-cust">${esc(counts.customers)}</b></div><div class="card stat"><span class="eyebrow">Active plans</span><b id="n-plan">${esc(counts.active_plans)}</b></div><div class="card stat"><span class="eyebrow">Paid, 30 days</span><b>₹${esc(counts.paid_30_days_inr)}</b></div></div>
      <h2>Orders to check</h2><p class="muted">Find the reference and the exact amount in the bank statement before marking an order paid.</p><div id="list">${open.length ? '' : '<p>Nothing waiting.</p>'}</div>
      <h2>Recently paid</h2><p class="muted">Send the money back from the bank first. This button only records the refund and ends that plan.</p><div id="paid">${paid.length ? '' : '<p>None yet.</p>'}</div><p class="status" id="err" role="alert"></p>`;
    const card = (o, box) => {
      const who = names.find(n => n.id === o.user_id) || {};
      const d = document.createElement('div'); d.className = 'card'; d.style.marginBottom = '10px';
      d.innerHTML = `<p><strong>Order ${esc(o.ref)}</strong> · ${esc(o.product)} · ₹${esc(o.amount_inr)}</p><p>UTR <strong>${esc(o.utr)}</strong></p><p class="status">${esc(day(o.created_at))} · ${esc(o.state || '')} · ${esc(who.name || 'No name')} ${esc(who.phone || '')}</p><div class="row"></div>`;
      $(box).append(d); return d.querySelector('.row');
    };
    const act = (row, label, sure, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn small ' + cls; b.textContent = label;
      b.onclick = async () => { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = sure; return; } b.disabled = true; try { need(await fn()); admin(); } catch (x) { msg('#err', friendly(x)); b.disabled = false; } };
      row.append(b); };
    for (const o of open) { const row = card(o, '#list');
      act(row, 'Mark paid', 'Money received? Tap again', 'accent', () => sb.rpc('admin_mark_paid', { p_order: o.id, p_utr: o.utr }));
      act(row, 'Reject', 'Not in the statement? Tap again', 'ghost', () => sb.rpc('admin_reject_order', { p_order: o.id })); }
    for (const o of paid) act(card(o, '#paid'), 'Record refund', 'Money sent back? Tap again', 'ghost', () => sb.rpc('admin_refund_order', { p_order: o.id }));
  } catch (x) { if (here('admin')) view().innerHTML = `<h1>Admin</h1><p>${esc(friendly(x))}</p>`; }
}

window.WEB = {
  paymentsOpen: () => !soonUPI(),
  plans, refresh, orderNote,
  route(r) {
    if (r === 'signin') signin(); else if (r === 'account') account(); else if (r === 'orders') orders(); else if (r === 'admin') admin(); else if (r.startsWith('pay-')) pay(r.slice(4)); else return false;
    return true;
  }
};

/* ---------- page furniture ---------- */
const link = document.createElement('a'); link.className = 'iconbtn'; link.href = '#account'; link.setAttribute('aria-label', 'Account'); link.id = 'acct';
link.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>';
$('#streak-pill').before(link);
const foot = document.createElement('footer'); foot.className = 'foot small';
foot.innerHTML = `<a href="privacy.html">Privacy</a> <a href="terms.html">Terms and refunds</a> <a href="#signin">Sign in or clear this device</a> <span class="muted">Jyotish here is taught as tradition. Do not base big decisions on it.</span> <span class="muted">${support() ? 'Help: ' + support().replace(/[<>&]/g, '') : ''}</span> <span class="muted">Feeling low or very worried? Tele-MANAS, free, 24 hours: <a href="tel:14416">14416</a></span>`;
document.querySelector('.wrap').append(foot);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
