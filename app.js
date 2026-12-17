/* ================= helpers ================= */
const $ = (s, r) => (r || document).querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Math.round(n || 0).toLocaleString('en-US');
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const norm = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const keyOf = (c, b) => norm(c).toUpperCase() + '|' + norm(b).toUpperCase();
const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
const natural = (a, b) => String(a).localeCompare(String(b), undefined, {numeric: true});
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const pdate = s => { const p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/* Transport: inside Apps Script it uses google.script.run; when hosted elsewhere (GitHub Pages PWA)
   config.js sets SWR_API_URL and calls go to the Apps Script web app as JSON. */
function rpc(fn, a) {
  const url = (window.SWR_API_URL || '').trim();
  if (!url) return new Promise((res, rej) => google.script.run.withSuccessHandler(res).withFailureHandler(rej)[fn](...a));
  if (/PASTE_/.test(url)) return Promise.reject(new Error('The app is not connected yet. Open config.js and paste your Apps Script web app URL.'));
  return fetch(url, {method: 'POST', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify({fn, args: a}), redirect: 'follow'})
    .then(r => { if (!r.ok) throw new Error('Server error (' + r.status + ').'); return r.json(); })
    .then(j => { if (!j.ok) throw new Error(j.error); return j.data; },
      e => { throw (e instanceof TypeError ? new Error(navigator.onLine === false ? 'You are offline. Reconnect and try again.' : 'Could not reach the server. Check the web app URL in config.js and that the deployment allows "Anyone".') : e); });
}
function run(fn, ...args) {
  const a = fn === 'login' ? args : [S.token, ...args];
  return rpc(fn, a).catch(e => {
    if (/SESSION:/.test(e && e.message ? e.message : String(e))) showLogin(errMsg(e));
    throw e;
  });
}
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = err ? 'err' : ''; t.style.display = 'block';
  clearTimeout(toast.h); toast.h = setTimeout(() => t.style.display = 'none', err ? 7000 : 3500);
}
function busy(on) { $('#busy').style.display = on ? 'flex' : 'none'; }
const errMsg = e => (e && e.message ? e.message : String(e)).replace(/^Error:\s*/, '').replace(/^SESSION:\s*/, '');

/* ================= state ================= */
const S = {
  data: null, stats: null, tab: 'dash',
  period: {preset: 'quarter', from: '', to: ''},
  f: {chain: '', region: '', route: '', basis: '', view: 'both', metric: 'cq', unvisited: false},
  sel: {}, bq: '', bstatus: 'active', blist: '', log: null, vlog: null, users: null, token: '', quarter: '', ql: {c: '', p: ''}, hasPrev: false
};
const isSuper = () => !!(S.data && S.data.me && S.data.me.isSuper);

/* ================= sign-in ================= */
try { S.token = sessionStorage.getItem('swr_token') || ''; } catch (e) {}
function saveToken(t) { S.token = t || ''; try { t ? sessionStorage.setItem('swr_token', t) : sessionStorage.removeItem('swr_token'); } catch (e) {} }
function showLogin(msg) {
  saveToken(''); S.data = null; S.users = null; S.quarter = ''; closeModal(); busy(false);
  $('#view').innerHTML = ''; $('#login').style.display = 'flex';
  $('#l-msg').textContent = msg || ''; $('#l-code').value = ''; setTimeout(() => $('#l-code').focus(), 50);
}
function deviceId() {
  try { let d = localStorage.getItem('swr_dev'); if (!d) { d = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('swr_dev', d); } return d; }
  catch (e) { return (deviceId.m = deviceId.m || Math.random().toString(36).slice(2) + Date.now().toString(36)); }
}
async function doLogin() {
  const code = $('#l-code').value;
  if (!norm(code)) { $('#l-msg').textContent = 'Enter your access code.'; return; }
  busy(true);
  try {
    const r = await run('login', code, deviceId());
    saveToken(r.token); $('#login').style.display = 'none';
    Object.assign(S, {tab: 'dash', sel: {}, log: null, vlog: null, users: null, stats: null});
    S.f.chain = ''; S.f.route = ''; S.period.from = ''; S.period.preset = 'quarter'; S.quarter = '';
    await reload();
  } catch (e) { busy(false); $('#l-msg').textContent = errMsg(e); }
}
async function doLogout() { const t = S.token; showLogin('Signed out.'); try { if (t) await rpc('logout', [t]); } catch (e) {} }

/* ================= load & derive ================= */
async function reload(keepTab) {
  if (!S.token) return showLogin();
  busy(true);
  try {
    S.data = await run('getData', S.quarter);
    build();
    if (!S.period.from) applyPreset(S.period.preset, true);
    render();
  } catch (e) { if (!S.token) { busy(false); return; } toast(errMsg(e), true); $('#view').innerHTML = '<div class="card"><h3>Could not load data</h3><p>' + esc(errMsg(e)) + '</p></div>'; }
  busy(false);
}
function build() {
  const d = S.data, qd = d.quarter, items = [], cur = {}, prv = {};
  S.quarter = qd.id; S.ql = {c: qd.label, p: qd.prevLabel || 'previous quarter'}; S.hasPrev = !!qd.prev;
  d.cur.forEach(r => cur[keyOf(r.chain, r.branch)] = r);
  d.prv.forEach(r => prv[keyOf(r.chain, r.branch)] = r);
  d.branches.forEach(b => {
    const k = keyOf(b.chain, b.branch), c = cur[k], p = prv[k];
    items.push({chain: b.chain, branch: b.branch, region: b.region, closed: b.closed, closedPrev: b.closedPrev, note: b.note, k,
      list: c ? 'plan' : 'nm', merch: !!c, route: c ? c.route : '', basis: c ? c.basis : '', cm: c ? c.target : 0, cq: c ? c.target * 3 : 0, wk: c && c.weekly != null ? c.weekly : null,
      prev: p ? p.route : '', pm: p ? p.target : 0, pq: p ? p.target * 3 : 0, hadPrev: !!p});
  });
  $('#qsel').innerHTML = d.quarters.map(q => '<option value="' + q.id + '"' + (q.id === qd.id ? ' selected' : '') + '>' + esc(q.label) + (q.started ? '' : ' (not started)') + '</option>').join('');
  S.items = items;
  S.byKey = {}; items.forEach(i => S.byKey[i.k] = i);
  S.active = items.filter(i => !i.closed);
  S.closedN = items.length - S.active.length;
  S.rep = {}; d.reps.forEach(r => S.rep[r.chain] = r.rep);
  S.sm = {}; (S.stats ? S.stats.stats : []).forEach(s => S.sm[s.key] = s);
  $('#n-branches').textContent = S.active.length;
  $('#n-nm').textContent = S.active.filter(i => !i.merch).length;
  const me = d.me || {};
  $('#nav-settings').style.display = me.isSuper ? '' : 'none';
  if (!me.isSuper && S.tab === 'settings') S.tab = 'dash';
  $('#foot').innerHTML = '<span class="who">' + esc(me.name || d.user || 'user') + '</span><br><span>' + (me.isSuper ? 'Superuser · all chains' : 'Sales rep · ' + esc((me.chains || []).join(', '))) +
    '</span><br><span class="hide-m">Today: ' + esc(d.today) + '</span>' + (S.closedN ? '<br><span class="hide-m">' + S.closedN + ' closed branch(es) hidden from reports</span>' : '') + '<br><a onclick="doLogout()">Sign out</a>';
}
function rebuildStats() { S.sm = {}; (S.stats ? S.stats.stats : []).forEach(s => S.sm[s.key] = s); }

const flt = (items, F) => items.filter(i =>
  (!F.chain || i.chain === F.chain) && (!F.region || i.region === F.region) &&
  (!F.route || (i.merch && i.route === F.route)) && (!F.basis || (i.merch && i.basis === F.basis)));
const tot = a => ({n: a.length, pm: sum(a, x => x.pm), pq: sum(a, x => x.pq), cm: sum(a, x => x.cm), cq: sum(a, x => x.cq)});
const repOf = c => S.rep[c] || '';
const stat = k => S.sm[k] || {visits: 0, days: 0, weeks: 0, last: ''};

function setQuarter(q) { S.quarter = q; S.period.preset = 'quarter'; S.period.from = ''; S.sel = {}; S.log = null; S.vlog = null; S.f.route = ''; reload(); }

/* ================= period ================= */
function applyPreset(p, silent) {
  const t = pdate(S.data.today), dow = (t.getDay() + 6) % 7, y = t.getFullYear(), m = t.getMonth();
  let a = t, b = t;
  if (p === 'week') a = addDays(t, -dow);
  else if (p === 'lastweek') { a = addDays(t, -dow - 7); b = addDays(a, 6); }
  else if (p === 'month') a = new Date(y, m, 1);
  else if (p === 'lastmonth') { a = new Date(y, m - 1, 1); b = new Date(y, m, 0); }
  else if (p === 'quarter' || p === 'lastq') {
    const qd = S.data.quarter, usePrev = p === 'lastq' && qd.prev;
    a = pdate(usePrev ? qd.prevStart : qd.start); b = pdate(usePrev ? qd.prevEnd : qd.end);
    if (!usePrev && b > t) b = t;          // current quarter: up to today
    if (b < a) b = a;                      // quarter that has not begun
  }
  else if (p === 'ytd') a = new Date(y, 0, 1);
  if (p !== 'custom') { S.period.from = ymd(a); S.period.to = ymd(b); }
  S.period.preset = p;
}
async function changePeriod(p, from, to) {
  if (p === 'custom') { S.period.preset = 'custom'; if (from) S.period.from = from; if (to) S.period.to = to; }
  else applyPreset(p);
  if (S.period.from > S.period.to) { toast('"From" date is after "To" date.', true); return; }
  busy(true);
  try { S.vlog = null; render(); }
  catch (e) { toast(errMsg(e), true); }
  busy(false);
}
function periodBar() {
  const P = S.period, o = (v, l) => '<option value="' + v + '"' + (P.preset === v ? ' selected' : '') + '>' + l + '</option>';
  return '<label>Visit period<select onchange="changePeriod(this.value)">' + o('week', 'This week') + o('lastweek', 'Last week') + o('month', 'This month') +
    o('lastmonth', 'Last month') + o('quarter', 'Selected quarter') + o('lastq', 'Previous quarter') + o('ytd', 'Year to date') + o('custom', 'Custom…') + '</select></label>' +
    '<label>From<input type="date" value="' + P.from + '" onchange="changePeriod(\'custom\',this.value,null)"></label>' +
    '<label>To<input type="date" value="' + P.to + '" onchange="changePeriod(\'custom\',null,this.value)"></label>';
}

/* ================= filter bar ================= */
function setF(k, v) { S.f[k] = v; if (k === 'chain') S.f.route = ''; render(); }
function sel(label, key, opts, all) {
  return '<label>' + label + '<select onchange="setF(\'' + key + '\',this.value)">' +
    (all ? '<option value="">' + all + '</option>' : '') +
    opts.map(o => { const v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(v) + '"' + (S.f[key] === v ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select></label>';
}
function routesFor(chain) {
  const r = {}; S.active.filter(i => i.merch && (!chain || i.chain === chain)).forEach(i => r[i.route] = 1);
  return Object.keys(r).sort(natural);
}
function filterBar(o) {
  o = o || {};
  let h = '<div class="bar noprint">' + sel('Chain', 'chain', S.data.chains, 'All chains') + sel('Region', 'region', S.data.regions, 'Nairobi + Upcountry');
  if (o.route) h += sel('Route', 'route', routesFor(S.f.chain), 'All routes');
  if (o.basis) h += sel('Basis', 'basis', S.data.bases, 'All bases');
  if (o.view) h += sel('Targets shown', 'view', [['both', S.ql.p + ' + ' + S.ql.c], ['pm', S.ql.p + ' only'], ['cm', S.ql.c + ' only']]);
  if (o.period) h += periodBar();
  return h + (o.extra || '') + '<span class="sp"></span>' + (o.actions || '') + '</div>';
}
function header(title, sub, actions) {
  return '<div class="top"><div><h1>' + title + '</h1><div class="sub">' + sub + '</div></div><span class="sp"></span>' + (actions || '') + '</div>';
}

/* ================= render router ================= */
function render() {
  if (!S.data) return;
  if (S.tab === 'settings' && !isSuper()) S.tab = 'dash';
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  if (!S.data.quarter.started && S.tab !== 'settings') { $('#view').innerHTML = startPanel(); return; }
  const fn = {dash: rDash, report: rReport, branches: rBranches, nm: rNM, visits: rVisits, rev: rRev, settings: rSettings}[S.tab];
  $('#view').innerHTML = lockBanner() + fn();
  if (S.tab === 'visits' && !S.vlog) loadVlog();
  if (S.tab === 'rev' && !S.log) loadLog();
  if (S.tab === 'settings' && !S.users) loadUsers();
}
function lockBanner() {
  const qd = S.data.quarter;
  return qd.started && !qd.editable ? '<div class="card warnbox"><b>' + esc(qd.label) + ' has ended</b> — it is view-only. A superuser can still correct it.</div>' : '';
}
function startBanner() {
  const qd = S.data.quarter;
  if (!qd.started || !qd.pending.length || !qd.canStart) return '';
  return '<div class="card warnbox"><b>' + esc(qd.pending.join(', ')) + '</b> ' + (qd.pending.length > 1 ? 'have' : 'has') + ' no ' + esc(qd.label) + ' plan yet. <button class="btn pri sm" data-a="startq">Start from ' + esc(qd.prevLabel) + '</button></div>';
}
function startPanel() {
  const qd = S.data.quarter;
  let h = header(esc(qd.label), 'This quarter has not been started yet');
  if (qd.canStart) {
    h += '<div class="card"><h2>Start ' + esc(qd.label) + '</h2><p>This copies the <b>' + esc(qd.prevLabel) + '</b> plan (route, basis and monthly target of every active branch) into <b>' + esc(qd.label) + '</b> for ' + (isSuper() ? 'every chain' : 'your chain(s)') + '. ' +
      esc(qd.prevLabel) + ' stays exactly as it is. You can then revise routes and targets for ' + esc(qd.label) + ', and the two quarters will be compared side by side.</p>' +
      '<div class="bar"><button class="btn pri" data-a="startq">Start ' + esc(qd.label) + ' from ' + esc(qd.prevLabel) + '</button></div></div>';
  } else if (!qd.prev) {
    h += '<div class="card"><p>There is no plan data to start from. Ask the system owner to run <b>setup</b> from the Apps Script editor.</p></div>';
  } else {
    h += '<div class="card"><p>' + esc(qd.label) + ' has not been started for the chains you manage, and there is nothing left to copy from ' + esc(qd.prevLabel) + '.</p></div>';
  }
  return h;
}
document.querySelectorAll('.nav').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; S.sel = {}; window.scrollTo(0, 0); render(); });

/* ================= DASHBOARD ================= */
function hbars(rows, opts) {
  opts = opts || {};
  const max = Math.max(1, ...rows.map(r => r.v));
  return rows.map(r => '<div class="hb"><span class="l" title="' + esc(r.l) + '">' + esc(r.l) + '</span><span class="t"><i class="' + (r.a ? 'a' : '') + '" style="width:' + (r.v / max * 100).toFixed(1) + '%"></i></span><span class="v">' + (r.t || fmt(r.v)) + '</span></div>').join('') || '<div class="empty">No data</div>';
}
function coverageRows(F) {
  const base = S.active.filter(i => (!F.region || i.region === F.region));
  return S.data.chains.filter(c => (!F.chain || c === F.chain)).map(c => {
    const a = base.filter(i => i.chain === c), m = a.filter(i => i.merch), n = a.filter(i => !i.merch);
    return {chain: c, rep: repOf(c), m, n, all: a, t: tot(m)};
  }).filter(r => r.all.length);
}
const prevSet = F => flt(S.items.filter(i => i.hadPrev && !i.closedPrev), F);
const ptot = a => ({n: a.length, pm: sum(a, x => x.pm), pq: sum(a, x => x.pq)});
const chg = (c, p) => p ? (c >= p ? '+' : '−') + Math.abs(pct(c - p, p)) + '%' : '—';
function insights(F) {
  const out = [], L = S.ql, qd = S.data.quarter, A = flt(S.active, F), M = A.filter(i => i.merch), N = A.filter(i => !i.merch), T = tot(M), P = ptot(prevSet(F));
  if (!A.length) return [{cls: '', t: 'No branches match the current filter', d: ''}];
  if (qd.pending.length) out.push({cls: 'warn', t: 'No ' + L.c + ' plan yet for: ' + qd.pending.join(', '), d: 'Their branches show as not merchandised until the quarter is started for them. Use "Start from ' + L.p + '" to copy the ' + L.p + ' plan across.'});
  const cov = pct(M.length, A.length);
  const byChainNM = {}; N.forEach(i => byChainNM[i.chain] = (byChainNM[i.chain] || 0) + 1);
  const worst = Object.keys(byChainNM).sort((a, b) => byChainNM[b] - byChainNM[a]).slice(0, 3).map(c => c + ' (' + byChainNM[c] + ')').join(', ');
  out.push({cls: cov >= 90 ? 'ok' : cov >= 75 ? 'warn' : 'bad', t: 'Coverage: ' + cov + '% of active branches are on a route',
    d: M.length + ' merchandised and ' + N.length + ' not merchandised out of ' + A.length + ' active branches.' + (N.length ? ' Largest gaps: ' + worst + '.' : ' Every active branch is assigned.')});
  if (T.cq) {
    const chains = {}; M.forEach(i => chains[i.chain] = (chains[i.chain] || 0) + i.cq);
    const top = Object.keys(chains).sort((a, b) => chains[b] - chains[a]), share = pct(chains[top[0]], T.cq);
    out.push({cls: share > 50 ? 'warn' : '', t: top[0] + ' carries ' + share + '% of the ' + L.c + ' quarterly target',
      d: top.slice(0, 3).map(c => c + ' KES ' + fmt(chains[c])).join(' · ') + (share > 50 ? '. High concentration — a slip at this chain moves the whole quarter.' : '.')});
    if (S.hasPrev && P.pq) {
      const g = T.cq - P.pq, up = g >= 0;
      out.push({cls: '', t: 'Targets ' + (up ? 'rise ' : 'fall ') + Math.abs(pct(g, P.pq)) + '% from ' + L.p + ' to ' + L.c,
        d: 'Quarterly target goes from KES ' + fmt(P.pq) + ' (' + L.p + ') to KES ' + fmt(T.cq) + ' (' + L.c + '): ' + (up ? '+' : '−') + 'KES ' + fmt(Math.abs(g)) + '. Monthly: KES ' + fmt(P.pm) + ' → KES ' + fmt(T.cm) + '.'});
    }
    const rg = {}; M.forEach(i => { const r = rg[i.region] || (rg[i.region] = {n: 0, v: 0}); r.n++; r.v += i.cq; });
    out.push({cls: '', t: 'Region split (' + L.c + ' quarterly)', d: Object.keys(rg).map(r => r + ': ' + rg[r].n + ' branches, KES ' + fmt(rg[r].v) + ' (' + pct(rg[r].v, T.cq) + '%)').join(' · ')});
  }
  if (S.hasPrev && !qd.pending.length) {
    const added = M.filter(i => !i.hadPrev), dropped = N.filter(i => i.hadPrev && !i.closedPrev);
    if (added.length) out.push({cls: '', t: added.length + ' branch(es) newly merchandised in ' + L.c, d: 'They had no route or target in ' + L.p + '.'});
    if (dropped.length) out.push({cls: 'warn', t: dropped.length + ' branch(es) dropped from the plan since ' + L.p, d: 'They were merchandised in ' + L.p + ' but are not in ' + L.c + '. See Route Revisions.'});
  }
  return out;
}
function invoiceCards(F) {
  const inv = S.data.invoices, L = S.ql, hp = S.hasPrev;
  if (!inv) return '';
  if (!inv.found) return '<div class="card"><h2>Actual invoices — ' + esc(L.c) + '</h2><p class="muted">The "Invoices" sheet was not found in this workbook.</p></div>';
  const chains = S.data.chains.filter(c => !F.chain || c === F.chain), Mall = S.active.filter(i => i.merch);
  const tgt = c => sum(Mall.filter(i => i.chain === c), i => i.cq), val = c => (inv.q[c] || 0), pv = c => (inv.prev[c] || 0);
  const total = sum(chains, val), totalPrev = sum(chains, pv), totalTgt = sum(chains, tgt);
  const ach = (v, t) => !F.region && t ? pct(v, t) + '% of ' + esc(L.c) + ' target' : (t ? 'KES ' + fmt(t) + ' target' : 'no target set');
  let h = '<div class="card"><h2>Actual invoices — ' + esc(L.c) + '</h2><div class="kpis">' +
    '<div class="kpi a"><small>Total invoiced</small><b>' + fmt(total) + '</b><span>' + (hp && totalPrev ? chg(total, totalPrev) + ' vs ' + esc(L.p) + ' (KES ' + fmt(totalPrev) + ') · ' : '') + ach(total, totalTgt) + '</span></div>' +
    chains.map(c => '<div class="kpi"><small>' + esc(c) + '</small><b>' + fmt(val(c)) + '</b><span>' + (hp && pv(c) ? chg(val(c), pv(c)) + ' vs ' + esc(L.p) + ' · ' : '') + ach(val(c), tgt(c)) + '</span></div>').join('') + '</div>' +
    '<p class="legend">Sum of the Invoices sheet for ' + esc(L.c) + ', in KES, per chain.' + (F.region ? ' Invoice figures are per chain, so the region filter does not apply to them.' : '') + '</p>';
  if (inv.unmatched.length) h += '<p class="legend"><span class="chip warn">Not matched to a chain</span> ' + inv.unmatched.map(u => esc(u.name) + ' (KES ' + fmt(u.amount) + ')').join(', ') + ' — check the spelling in the Invoices sheet, column L.</p>';
  return h + '</div>';
}
function rDash() {
  const F = {chain: S.f.chain, region: S.f.region}, A = flt(S.active, F), M = A.filter(i => i.merch), N = A.filter(i => !i.merch), T = tot(M), L = S.ql, hp = S.hasPrev;
  const P = ptot(prevSet(F)), routes = new Set(M.map(i => i.route)).size, cov = coverageRows(F);
  let h = header('Dashboard &amp; Insights', esc(L.c) + ' · active branches only · quarterly target = monthly × 3' + (hp ? ' · compared with ' + esc(L.p) : ''), '<button class="btn" onclick="S.tab=\'report\';render()">Open full chain report →</button>');
  h += startBanner() + filterBar({});
  h += '<div class="kpis">' +
    '<div class="kpi"><small>Active branches</small><b>' + A.length + '</b><span>' + M.length + ' merchandised · ' + N.length + ' not</span></div>' +
    '<div class="kpi ' + (pct(M.length, A.length) >= 90 ? 'g' : 'r') + '"><small>Coverage</small><b>' + pct(M.length, A.length) + '%</b><span>' + N.length + ' branches without a route</span></div>' +
    '<div class="kpi"><small>Routes</small><b>' + routes + '</b><span>' + (routes ? (M.length / routes).toFixed(1) : 0) + ' branches per route</span></div>' +
    (hp ? '<div class="kpi"><small>' + esc(L.p) + ' quarterly target</small><b>' + fmt(P.pq) + '</b><span>Monthly ' + fmt(P.pm) + ' × 3</span></div>' : '') +
    '<div class="kpi a"><small>' + esc(L.c) + ' quarterly target</small><b>' + fmt(T.cq) + '</b><span>' + (hp && P.pq ? chg(T.cq, P.pq) + ' vs ' + esc(L.p) + ' · ' : '') + 'Monthly ' + fmt(T.cm) + ' × 3</span></div></div>';
  h += invoiceCards(F);
  h += '<div class="card"><h2>Key insights</h2><div class="insights">' + insights(F).map(i => '<div class="ins ' + i.cls + '"><div><b>' + esc(i.t) + '</b>' + esc(i.d) + '</div></div>').join('') + '</div></div>';
  const cols = [['Chain', r => '<b>' + esc(r.chain) + '</b>', 'TOTAL'], ['Sales rep', r => esc(r.rep) || '<span class="muted">unassigned</span>', ''],
    ['Merchandised', r => r.m.length, M.length, 1], ['Not merch.', r => r.n.length ? '<span class="chip warn">' + r.n.length + '</span>' : '0', N.length, 1],
    ['Total', r => r.all.length, A.length, 1], ['Coverage', r => pct(r.m.length, r.all.length) + '%', pct(M.length, A.length) + '%', 1]];
  if (hp) cols.push([L.p + ' monthly', r => fmt(r.p.pm), fmt(P.pm), 1], [L.p + ' quarterly', r => fmt(r.p.pq), fmt(P.pq), 1]);
  cols.push([L.c + ' monthly', r => fmt(r.t.cm), fmt(T.cm), 1], [L.c + ' quarterly', r => '<b>' + fmt(r.t.cq) + '</b>', fmt(T.cq), 1]);
  if (hp) cols.push(['Change', r => chg(r.t.cq, r.p.pq), chg(T.cq, P.pq), 1]);
  cols.push(['Share of ' + L.c, r => pct(r.t.cq, T.cq) + '%', '100%', 1]);
  const rows = cov.map(r => Object.assign({}, r, {p: ptot(prevSet({chain: r.chain, region: F.region}))}));
  h += '<div class="card"><h2>Chain summary — merchandised vs not merchandised</h2><div class="tw"><table><thead><tr>' + cols.map(c => '<th' + (c[3] ? ' class="r"' : '') + '>' + esc(c[0]) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(r => '<tr>' + cols.map(c => '<td' + (c[3] ? ' class="r"' : '') + '>' + c[1](r) + '</td>').join('') + '</tr>').join('') +
    '<tr class="tot">' + cols.map(c => '<td' + (c[3] ? ' class="r"' : '') + '>' + c[2] + '</td>').join('') + '</tr></tbody></table></div></div>';
  const byChain = cov.map(r => ({l: r.chain, v: r.t.cq, a: 1})).sort((a, b) => b.v - a.v);
  const rg = S.data.regions.map(g => ({l: g, v: sum(M.filter(i => i.region === g), i => i.cq)}));
  const rt = {}; M.forEach(i => rt[i.route] = (rt[i.route] || 0) + i.cq);
  const byRoute = Object.keys(rt).map(k => ({l: k, v: rt[k]})).sort((a, b) => b.v - a.v).slice(0, 12);
  h += '<div class="grid2"><div class="card"><h2>' + esc(L.c) + ' quarterly target by chain</h2>' + hbars(byChain) + '<h2 style="margin-top:18px">By region</h2>' + hbars(rg) + '</div>' +
    '<div class="card"><h2>Top routes by ' + esc(L.c) + ' quarterly target</h2>' + hbars(byRoute) + '</div></div>';
  return h;
}
/* ================= CHAIN REPORT ================= */
function reportData() {
  const F = S.f, A = flt(S.active, F);
  const noMerchOnlyFilter = F.route || F.basis;      // route/basis filters only make sense for merchandised branches
  return {F, M: A.filter(i => i.merch), N: noMerchOnlyFilter ? [] : A.filter(i => !i.merch), hideNM: !!noMerchOnlyFilter};
}
function rReport() {
  const R = reportData(), F = S.f, v = F.view, L = S.ql, showQ3 = S.hasPrev && v !== 'cm', showQ4 = v !== 'pm';
  const chains = S.data.chains.filter(c => (!F.chain || c === F.chain) && (R.M.some(i => i.chain === c) || R.N.some(i => i.chain === c)));
  const T = tot(R.M);
  const nTgt = (showQ3 ? 2 : 0) + (showQ4 ? 2 : 0), nCols = 3 + nTgt + 1;
  let h = header('Chain Reports', esc(L.c) + ' · merchandised and not-merchandised branches per chain · closed branches excluded',
    '<button class="btn" onclick="exportExcel()">Download Excel</button> <button class="btn dark" onclick="window.print()">Print / Save PDF</button>');
  h += filterBar({route: 1, basis: 1, view: 1});
  h += '<p class="legend noprint">Quarterly target = monthly target × 3. Weekly visit frequency is the planned number of visits per branch per week for ' + esc(L.c) + '.' + (R.hideNM ? ' <b>Not-merchandised branches are hidden while a route or basis filter is set.</b>' : '') + '</p>';
  // coverage
  const cov = chains.map(c => ({chain: c, m: R.M.filter(i => i.chain === c), n: R.N.filter(i => i.chain === c)}));
  h += '<div class="card"><h2>Branch coverage check — no branch left out</h2><div class="tw"><table><thead><tr><th>Chain</th><th>Sales rep</th><th class="r">Merchandised</th><th class="r">Not merchandised</th><th class="r">Total branches</th><th class="r">Nairobi</th><th class="r">Upcountry</th><th class="r">Coverage</th></tr></thead><tbody>' +
    cov.map(r => { const all = r.m.concat(r.n); return '<tr><td><b>' + esc(r.chain) + '</b></td><td>' + (esc(repOf(r.chain)) || '<span class="muted">unassigned</span>') + '</td><td class="r">' + r.m.length + '</td><td class="r">' + r.n.length + '</td><td class="r"><b>' + all.length + '</b></td><td class="r">' + all.filter(i => i.region === 'Nairobi').length + '</td><td class="r">' + all.filter(i => i.region === 'Upcountry').length + '</td><td class="r">' + pct(r.m.length, all.length) + '%</td></tr>'; }).join('') +
    '<tr class="tot"><td colspan="2">ALL CHAINS</td><td class="r">' + R.M.length + '</td><td class="r">' + R.N.length + '</td><td class="r">' + (R.M.length + R.N.length) + '</td><td class="r">' + R.M.concat(R.N).filter(i => i.region === 'Nairobi').length + '</td><td class="r">' + R.M.concat(R.N).filter(i => i.region === 'Upcountry').length + '</td><td class="r">' + pct(R.M.length, R.M.length + R.N.length) + '%</td></tr></tbody></table></div></div>';
  // matrix
  const mchains = chains.filter(c => R.M.some(i => i.chain === c)), mroutes = Array.from(new Set(R.M.map(i => i.route))).sort(natural);
  const metrics = [['cq', L.c + ' quarterly target']].concat(S.hasPrev ? [['pq', L.p + ' quarterly target']] : [], [['cm', L.c + ' monthly target']], S.hasPrev ? [['pm', L.p + ' monthly target']] : [], [['n', 'Number of branches']]);
  const mv = (arr) => F.metric === 'n' ? arr.length : sum(arr, i => i[F.metric]);
  h += '<div class="card"><h2>Route totals across chains</h2><div class="bar noprint">' + sel('Metric', 'metric', metrics) + '</div><div class="tw"><table><thead><tr><th>Route</th>' + mchains.map(c => '<th class="r">' + esc(c) + '</th>').join('') + '<th class="r">Route total</th></tr></thead><tbody>' +
    mroutes.map(rt => { const a = R.M.filter(i => i.route === rt); return '<tr><td><b>' + esc(rt) + '</b></td>' + mchains.map(c => { const x = mv(a.filter(i => i.chain === c)); return '<td class="r">' + (x ? fmt(x) : '<span class="muted">–</span>') + '</td>'; }).join('') + '<td class="r"><b>' + fmt(mv(a)) + '</b></td></tr>'; }).join('') +
    '<tr class="tot"><td>TOTAL</td>' + mchains.map(c => '<td class="r">' + fmt(mv(R.M.filter(i => i.chain === c))) + '</td>').join('') + '<td class="r">' + fmt(mv(R.M)) + '</td></tr></tbody></table></div></div>';
  // per-chain detail
  const th = '<th>Branch</th><th>Basis</th><th>Region</th>' + (showQ3 ? '<th class="r">' + esc(L.p) + ' monthly</th><th class="r">' + esc(L.p) + ' quarterly</th>' : '') + (showQ4 ? '<th class="r">' + esc(L.c) + ' monthly</th><th class="r">' + esc(L.c) + ' quarterly</th>' : '') + '<th class="r">Weekly visit frequency</th>';
  const tcells = (t, pre) => (showQ3 ? '<td class="r">' + fmt(t.pm) + '</td><td class="r">' + fmt(t.pq) + '</td>' : '') + (showQ4 ? '<td class="r">' + fmt(t.cm) + '</td><td class="r">' + fmt(t.cq) + '</td>' : '');
  chains.forEach((c, ci) => {
    const m = R.M.filter(i => i.chain === c), n = R.N.filter(i => i.chain === c), ct = tot(m);
    h += '<div class="card ' + (ci ? 'pb' : '') + '"><div class="chainhead"><h3>' + esc(c) + '</h3><span class="chip blue">Rep: ' + (esc(repOf(c)) || 'unassigned') + '</span></div>' +
      '<div class="cov"><span class="chip ok">Merchandised: ' + m.length + '</span><span class="chip warn">Not merchandised: ' + n.length + '</span><span class="chip">Total branches: ' + (m.length + n.length) + '</span></div><div class="tw"><table><thead><tr>' + th + '</tr></thead><tbody>';
    Array.from(new Set(m.map(i => i.route))).sort(natural).forEach(rt => {
      const a = m.filter(i => i.route === rt).sort((x, y) => natural(x.branch, y.branch)), t = tot(a);
      h += '<tr class="gh"><td colspan="' + nCols + '">' + esc(rt) + ' · ' + a.length + ' branch' + (a.length > 1 ? 'es' : '') + '</td></tr>';
      a.forEach(i => {
        h += '<tr><td>' + esc(i.branch) + (i.prev && i.prev !== i.route ? ' <span class="chip a" title="Route in ' + esc(L.p) + '">was ' + esc(i.prev) + '</span>' : '') + '</td><td>' + esc(i.basis) + '</td><td>' + esc(i.region) + '</td>' + tcells(i) +
          '<td class="r">' + (i.wk == null ? '<span class="muted">—</span>' : fmt(i.wk)) + '</td></tr>'; });
      h += '<tr class="sub"><td colspan="3">Route total — ' + esc(rt) + ' (' + a.length + ')</td>' + tcells(t) + '<td class="r">' + fmt(sum(a, i => i.wk || 0)) + '</td></tr>';
    });
    h += '<tr class="tot"><td colspan="3">' + esc(c).toUpperCase() + ' — MERCHANDISED TOTAL (' + m.length + ')</td>' + tcells(ct) + '<td class="r">' + fmt(sum(m, i => i.wk || 0)) + '</td></tr>';
    if (n.length) {
      h += '<tr class="gh"><td colspan="' + nCols + '">NOT MERCHANDISED · ' + n.length + ' branch' + (n.length > 1 ? 'es' : '') + ' — no route, no target</td></tr>';
      n.sort((x, y) => natural(x.branch, y.branch)).forEach(i => h += '<tr><td>' + esc(i.branch) + '</td><td class="muted">—</td><td>' + esc(i.region) + '</td><td colspan="' + (nCols - 3) + '"><span class="chip warn">Not merchandised</span></td></tr>');
    }
    h += '</tbody></table></div></div>';
  });
  if (!chains.length) h += '<div class="card empty">No branches match these filters.</div>';
  return h;
}
/* ---- Excel (.xlsx) writer: no library needed, works offline ---- */
const CRC_T = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {                     // files: [{name, data(string)}] -> Uint8Array (uncompressed zip)
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  files.forEach(f => {
    const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
    const head = Uint8Array.from([0x50, 0x4b, 3, 4, 20, 0, 0, 8, 0, 0, 0, 0, 0x21, 0, ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), 0, 0]);
    parts.push(head, name, data);
    central.push(Uint8Array.from([0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 8, 0, 0, 0, 0, 0x21, 0, ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u32(off)]), name);
    off += head.length + name.length + data.length;
  });
  const cdSize = central.reduce((n, x) => n + x.length, 0);
  const end = Uint8Array.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(off), 0, 0]);
  const all = parts.concat(central, [end]), out = new Uint8Array(all.reduce((n, x) => n + x.length, 0)); let p = 0;
  all.forEach(x => { out.set(x, p); p += x.length; });
  return out;
}
function xlsxBlob(rows, sheetName, widths) {   // rows[0] = header; numbers stay numbers
  const xe = v => String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const sheetData = rows.map((r, ri) => '<row r="' + (ri + 1) + '"' + (ri === 0 ? ' ht="30" customHeight="1"' : '') + '>' + r.map((v, ci) => {
    const ref = col(ci) + (ri + 1);
    if (v === '' || v == null) return '';
    if (ri === 0) return '<c r="' + ref + '" s="1" t="inlineStr"><is><t>' + xe(v) + '</t></is></c>';
    if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '" s="2"><v>' + v + '</v></c>';
    return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xe(v) + '</t></is></c>';
  }).join('') + '</row>').join('');
  const last = col(rows[0].length - 1) + rows.length;
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:' + last + '"/>' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
    '<cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' + sheetData + '</sheetData><autoFilter ref="A1:' + last + '"/></worksheet>';
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    {name: '[Content_Types].xml', data: X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'},
    {name: '_rels/.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
    {name: 'xl/workbook.xml', data: X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + xe(sheetName.slice(0, 31)) + '" sheetId="1" r:id="rId1"/></sheets></workbook>'},
    {name: 'xl/_rels/workbook.xml.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'},
    {name: 'xl/styles.xml', data: X + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF26343F"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'},
    {name: 'xl/worksheets/sheet1.xml', data: sheet}
  ];
  return new Blob([zipStore(files)], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
function exportExcel() {
  const L = S.ql, R = reportData(), rows = [['Quarter', 'Chain', 'Sales Rep', 'Status', 'Route', 'Route in ' + L.p, 'Branch', 'Basis', 'Region', L.p + ' Monthly', L.p + ' Quarterly', L.c + ' Monthly', L.c + ' Quarterly', 'Weekly Visit Frequency']];
  R.M.concat(R.N).sort((a, b) => natural(a.chain, b.chain) || natural(a.route, b.route) || natural(a.branch, b.branch)).forEach(i => {
    rows.push([L.c, i.chain, repOf(i.chain), i.merch ? 'Merchandised' : 'Not merchandised', i.route, i.prev, i.branch, i.basis, i.region, i.pm, i.pq, i.cm, i.cq, i.merch && i.wk != null ? i.wk : '']);
  });
  const a = document.createElement('a'); a.href = URL.createObjectURL(xlsxBlob(rows, 'Route Report ' + L.c, [10, 14, 18, 16, 16, 16, 30, 20, 12, 14, 14, 14, 14, 14]));
  a.download = 'Steelwool_Route_Report_' + S.data.quarter.id + '_' + S.data.today + '.xlsx'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ================= BRANCHES ================= */
function rBranches() {
  const F = S.f, q = S.bq.toLowerCase();
  let items = S.items.filter(i => (!F.chain || i.chain === F.chain) && (!F.region || i.region === F.region) &&
    (S.bstatus === 'all' || (S.bstatus === 'closed') === i.closed) && (!S.blist || i.list === S.blist) &&
    (!q || (i.branch + ' ' + i.route + ' ' + i.chain).toLowerCase().includes(q)));
  items.sort((a, b) => natural(a.chain, b.chain) || natural(a.route, b.route) || natural(a.branch, b.branch));
  const shown = items.slice(0, 400), n = Object.keys(S.sel).length;
  let h = header('Branches', esc(S.ql.c) + ' · add, edit, revise routes and close or reopen branches', '<button class="btn pri" data-a="add">+ Add branch</button>');
  h += '<div class="bar">' + sel('Chain', 'chain', S.data.chains, 'All chains') + sel('Region', 'region', S.data.regions, 'All regions') +
    '<label>List<select onchange="S.blist=this.value;render()"><option value="">Merchandised + Not merchandised</option><option value="plan"' + (S.blist === 'plan' ? ' selected' : '') + '>Merchandised only</option><option value="nm"' + (S.blist === 'nm' ? ' selected' : '') + '>Not Merchandised only</option></select></label>' +
    '<label>Status<select onchange="S.bstatus=this.value;render()"><option value="active">Active</option><option value="closed"' + (S.bstatus === 'closed' ? ' selected' : '') + '>Closed</option><option value="all"' + (S.bstatus === 'all' ? ' selected' : '') + '>All</option></select></label>' +
    '<label>Search<input id="bq" value="' + esc(S.bq) + '" placeholder="branch, route…" oninput="S.bq=this.value;clearTimeout(window._bt);window._bt=setTimeout(()=>{render();const e=$(\'#bq\');e.focus();e.setSelectionRange(e.value.length,e.value.length)},250)"></label><button class="btn" data-a="recent" title="The last 5 edits made on any branch">🕘 Recent edits</button></div>';
  if (n) h += '<div class="sel-bar"><b>' + n + ' selected</b><button class="btn sm" data-a="bulk-revise">Revise route</button><button class="btn sm" data-a="bulk-weekly">Set weekly visits</button><button class="btn sm" data-a="bulk-close">Mark closed</button><button class="btn sm" data-a="bulk-open">Reopen</button><button class="btn sm" data-a="bulk-unassign">Move to Not Merchandised</button><button class="btn sm" data-a="bulk-assign">Assign to route…</button><button class="btn sm" data-a="bulk-delete">Delete</button><button class="btn sm" data-a="clearsel">Clear</button></div>';
  h += '<div class="card" style="padding:0"><div class="tw"><table><thead><tr><th><input type="checkbox" data-selall></th><th>Chain</th><th>Branch</th><th>Status</th><th>Route</th><th>Route in ' + esc(S.ql.p) + '</th><th>Basis</th><th>Region</th><th class="r">' + esc(S.ql.p) + ' monthly</th><th class="r">' + esc(S.ql.c) + ' monthly</th><th class="r">' + esc(S.ql.c) + ' quarterly</th><th></th></tr></thead><tbody>' +
    shown.map(i => '<tr class="' + (i.closed ? 'closed' : '') + '"><td><input type="checkbox" data-sel="' + esc(i.k) + '"' + (S.sel[i.k] ? ' checked' : '') + '></td><td>' + esc(i.chain) + '</td><td><b>' + esc(i.branch) + '</b></td><td>' + (i.closed ? '<span class="chip bad">Closed</span>' : i.merch ? '<span class="chip ok">Merchandised</span>' : '<span class="chip warn">Not merchandised</span>') + '</td><td>' + esc(i.route) + '</td><td>' + (i.prev && i.prev !== i.route ? esc(i.prev) : '<span class="muted">' + esc(i.prev) + '</span>') + '</td><td>' + esc(i.basis) + '</td><td>' + esc(i.region) + '</td><td class="r">' + (i.hadPrev ? fmt(i.pm) : '') + '</td><td class="r">' + (i.merch ? fmt(i.cm) : '') + '</td><td class="r">' + (i.merch ? fmt(i.cq) : '') + '</td><td><button class="btn sm" data-a="edit" data-k="' + esc(i.k) + '">Edit</button> ' + (i.closed ? '<button class="btn sm" data-a="reopen" data-k="' + esc(i.k) + '">Reopen</button>' : '<button class="btn sm bad" data-a="close" data-k="' + esc(i.k) + '">Close</button>') + '</td></tr>').join('') +
    (shown.length ? '' : '<tr><td colspan="12" class="empty">No branches match.</td></tr>') + '</tbody></table></div></div>' +
    (items.length > shown.length ? '<p class="muted">Showing first ' + shown.length + ' of ' + items.length + ' — narrow the filters to see the rest.</p>' : '');
  return h;
}

/* ================= NOT MERCHANDISED ================= */
function rNM() {
  const F = S.f, N = S.active.filter(i => !i.merch && (!F.chain || i.chain === F.chain) && (!F.region || i.region === F.region)).sort((a, b) => natural(a.chain, b.chain) || natural(a.branch, b.branch));
  const n = Object.keys(S.sel).length;
  let h = header('Not Merchandised', esc(S.ql.c) + ' · branches with no route this quarter. Assign them and they join the quarter\'s plan.',
    '<button class="btn" data-a="add-nm">+ Add not-merchandised branch</button>');
  h += '<div class="bar">' + sel('Chain', 'chain', S.data.chains, 'All chains') + sel('Region', 'region', S.data.regions, 'All regions') + '<span class="sp"></span>' +
    '<button class="btn pri" data-a="bulk-assign"' + (n ? '' : ' disabled') + '>Assign ' + (n || '') + ' selected to a route →</button></div>';
  const byC = {}; N.forEach(i => byC[i.chain] = (byC[i.chain] || 0) + 1);
  h += '<div class="cov">' + Object.keys(byC).map(c => '<span class="chip warn">' + esc(c) + ': ' + byC[c] + '</span>').join('') + '<span class="chip">Total: ' + N.length + '</span></div>';
  h += '<div class="card" style="padding:0"><div class="tw"><table><thead><tr><th><input type="checkbox" data-selall></th><th>Chain</th><th>Sales rep</th><th>Branch</th><th>Region</th><th></th></tr></thead><tbody>' +
    N.map(i => '<tr><td><input type="checkbox" data-sel="' + esc(i.k) + '"' + (S.sel[i.k] ? ' checked' : '') + '></td><td>' + esc(i.chain) + '</td><td>' + (esc(repOf(i.chain)) || '<span class="muted">—</span>') + '</td><td><b>' + esc(i.branch) + '</b></td><td>' + esc(i.region) + '</td><td><button class="btn sm pri" data-a="assign" data-k="' + esc(i.k) + '">Assign to route</button> <button class="btn sm bad" data-a="close" data-k="' + esc(i.k) + '">Closed</button></td></tr>').join('') +
    (N.length ? '' : '<tr><td colspan="6" class="empty">🎉 Every active branch is on a route.</td></tr>') + '</tbody></table></div></div>';
  return h;
}

/* ================= VISITS ================= */
function rVisits() {
  const F = S.f, M = flt(S.active.filter(i => i.merch), F).sort((a, b) => natural(a.chain, b.chain) || natural(a.route, b.route) || natural(a.branch, b.branch));
  const L = S.ql;
  const rows = M;
  const qv = i => i.wk ? i.wk * 12 : 0, yld = i => qv(i) ? i.cq / qv(i) : null;
  const withF = rows.filter(i => qv(i) > 0), noF = rows.length - withF.length;
  const totWk = sum(rows, i => i.wk || 0), totQv = sum(rows, qv), totYield = totQv ? sum(withF, i => i.cq) / totQv : null;
  let h = header('Visits &amp; Frequency', esc(L.c) + ' · planned visit frequency and yield per visit', '');
  h += filterBar({route: 1, period: 1});
  h += '<div class="kpis"><div class="kpi"><small>Branches in view</small><b>' + rows.length + '</b><span>merchandised &amp; active</span></div>' +
    '<div class="kpi"><small>Planned visits per week</small><b>' + fmt(totWk) + '</b><span>all branches in view</span></div>' +
    '<div class="kpi a"><small>Planned visits per quarter</small><b>' + fmt(totQv) + '</b><span>weekly × 12</span></div>' +
    '<div class="kpi"><small>Avg yield per visit</small><b>' + (totYield == null ? '—' : fmt(totYield)) + '</b><span>' + esc(L.c) + ' quarterly target ÷ quarterly visits</span></div>' +
    '</div>';
  h += '<p class="legend">Quarterly visit frequency = weekly visit frequency × 12. Avg yield per visit = ' + esc(L.c) + ' quarterly target ÷ quarterly visit frequency.' +
    (noF ? ' <span class="chip warn">' + noF + ' branch(es) have no weekly frequency set</span> — set it with <b>Branches → select → Set weekly visits</b>.' : '') + '</p>';
  h += '<div class="card" style="padding:0"><div class="tw"><table><thead><tr><th>Chain</th><th>Route</th><th>Branch</th><th>Region</th><th class="r">Weekly visit frequency</th><th class="r">Quarterly visit frequency</th><th class="r">Monthly target</th><th class="r">Quarterly target</th><th class="r">Avg yield per visit</th></tr></thead><tbody>' +
    rows.map(i => '<tr><td>' + esc(i.chain) + '</td><td>' + esc(i.route) + '</td><td><b>' + esc(i.branch) + '</b></td><td>' + esc(i.region) + '</td><td class="r">' + (i.wk == null ? '<span class="muted">—</span>' : fmt(i.wk)) + '</td><td class="r">' + (qv(i) ? fmt(qv(i)) : '<span class="muted">—</span>') + '</td><td class="r">' + fmt(i.cm) + '</td><td class="r">' + fmt(i.cq) + '</td><td class="r"><b>' + (yld(i) == null ? '<span class="muted">—</span>' : fmt(yld(i))) + '</b></td></tr>').join('') +
    (rows.length ? '<tr class="tot"><td>TOTAL</td><td></td><td></td><td></td><td class="r">' + fmt(totWk) + '</td><td class="r">' + fmt(totQv) + '</td><td class="r">' + fmt(sum(rows, i => i.cm)) + '</td><td class="r">' + fmt(sum(rows, i => i.cq)) + '</td><td class="r">' + (totYield == null ? '—' : fmt(totYield)) + '</td></tr>' : '<tr><td colspan="9" class="empty">Nothing to show.</td></tr>') + '</tbody></table></div></div>';
  h += '<div class="card"><h2>Visit log (' + esc(S.period.from) + ' → ' + esc(S.period.to) + ')</h2><div id="vlog">' + vlogHtml() + '</div></div>';
  return h;
}
async function loadVlog() {
  try { S.vlog = await run('getVisits', {from: S.period.from, to: S.period.to, chain: S.f.chain, limit: 300}); const e = $('#vlog'); if (e) e.innerHTML = vlogHtml(); } catch (e) { toast(errMsg(e), true); }
}
function vlogHtml() {
  if (!S.vlog) return '<div class="muted">Loading…</div>';
  const v = S.vlog;
  return '<div class="tw"><table><thead><tr><th>Date</th><th>Chain</th><th>Branch</th><th>Route</th><th>Rep</th><th>Note</th><th></th></tr></thead><tbody>' +
    v.rows.map(r => '<tr><td>' + r.date + '</td><td>' + esc(r.chain) + '</td><td>' + esc(r.branch) + '</td><td>' + esc(r.route) + '</td><td>' + esc(r.rep) + '</td><td class="wrap">' + esc(r.note) + '</td><td><button class="btn sm bad" data-a="delvisit" data-id="' + esc(r.id) + '">Delete</button></td></tr>').join('') +
    (v.rows.length ? '' : '<tr><td colspan="7" class="empty">No visits recorded in this period.</td></tr>') + '</tbody></table></div>' + (v.total > v.rows.length ? '<p class="muted">Showing latest ' + v.rows.length + ' of ' + v.total + '.</p>' : '');
}

/* ================= REVISIONS ================= */
function rRev() {
  const L = S.ql;
  let h = header('Route Revisions', esc(L.c) + (S.hasPrev ? ' compared with ' + esc(L.p) + ', the quarter immediately before it' : ''), '');
  if (!S.hasPrev) return h + '<div class="card"><p>' + esc(L.c) + ' is the first quarter on record, so there is nothing to compare it with yet. Once the next quarter is started, its routes and targets will be compared with ' + esc(L.c) + ' here.</p></div><div class="card"><h2>Change log (latest 100)</h2><div id="clog">' + logHtml() + '</div></div>';
  const M = S.active.filter(i => i.merch), N = S.active.filter(i => !i.merch);
  const moved = M.filter(i => i.hadPrev && i.prev !== i.route).sort((a, b) => natural(a.chain, b.chain) || natural(a.branch, b.branch));
  const added = M.filter(i => !i.hadPrev).sort((a, b) => natural(a.chain, b.chain) || natural(a.branch, b.branch));
  const dropped = N.filter(i => i.hadPrev && !i.closedPrev).sort((a, b) => natural(a.chain, b.chain) || natural(a.branch, b.branch));
  const P = ptot(prevSet({})), T = tot(M);
  const routes = Array.from(new Set(M.map(i => i.route).concat(M.filter(i => i.hadPrev).map(i => i.prev)).concat(dropped.map(i => i.prev)))).filter(Boolean).sort(natural);
  const tr = (cells) => '<tr>' + cells.map(c => '<td' + (c[1] ? ' class="' + c[1] + '"' : '') + '>' + c[0] + '</td>').join('') + '</tr>';
  h += startBanner();
  h += '<div class="kpis"><div class="kpi a"><small>Route changes</small><b>' + moved.length + '</b><span>of ' + M.filter(i => i.hadPrev).length + ' branches on both plans</span></div>' +
    '<div class="kpi g"><small>Newly merchandised</small><b>' + added.length + '</b><span>not on the ' + esc(L.p) + ' plan</span></div>' +
    '<div class="kpi r"><small>Dropped from plan</small><b>' + dropped.length + '</b><span>on ' + esc(L.p) + ', not on ' + esc(L.c) + '</span></div>' +
    '<div class="kpi"><small>Quarterly target change</small><b>' + chg(T.cq, P.pq) + '</b><span>KES ' + fmt(P.pq) + ' → ' + fmt(T.cq) + '</span></div></div>';
  h += '<div class="grid2"><div class="card"><h2>Branches that changed route</h2><div class="tw"><table><thead><tr><th>Chain</th><th>Branch</th><th>' + esc(L.p) + ' route</th><th>' + esc(L.c) + ' route</th><th class="r">Monthly target</th></tr></thead><tbody>' +
    moved.map(i => tr([[esc(i.chain)], ['<b>' + esc(i.branch) + '</b>'], [esc(i.prev)], ['<span class="chip a">' + esc(i.route) + '</span>'], [fmt(i.pm) + ' → ' + fmt(i.cm), 'r']])).join('') + (moved.length ? '' : '<tr><td colspan="5" class="empty">No route changes.</td></tr>') + '</tbody></table></div></div>' +
    '<div class="card"><h2>Route movement — ' + esc(L.p) + ' vs ' + esc(L.c) + '</h2><div class="tw"><table><thead><tr><th>Route</th><th class="r">Branches ' + esc(L.p) + '</th><th class="r">Branches ' + esc(L.c) + '</th><th class="r">Net</th><th class="r">' + esc(L.p) + ' qtr target</th><th class="r">' + esc(L.c) + ' qtr target</th></tr></thead><tbody>' +
    routes.map(rt => { const b = S.items.filter(i => i.hadPrev && !i.closedPrev && i.prev === rt), a = M.filter(i => i.route === rt), net = a.length - b.length;
      return tr([[esc(rt)], [b.length, 'r'], [a.length, 'r'], [net ? '<span class="chip ' + (net > 0 ? 'ok' : 'warn') + '">' + (net > 0 ? '+' : '') + net + '</span>' : '0', 'r'], [fmt(sum(b, i => i.pq)), 'r'], [fmt(sum(a, i => i.cq)), 'r']]); }).join('') + '</tbody></table></div></div></div>';
  h += '<div class="grid2"><div class="card"><h2>Newly merchandised in ' + esc(L.c) + '</h2><div class="tw"><table><thead><tr><th>Chain</th><th>Branch</th><th>Route</th><th class="r">Monthly target</th></tr></thead><tbody>' +
    added.map(i => tr([[esc(i.chain)], ['<b>' + esc(i.branch) + '</b>'], [esc(i.route)], [fmt(i.cm), 'r']])).join('') + (added.length ? '' : '<tr><td colspan="4" class="empty">None.</td></tr>') + '</tbody></table></div></div>' +
    '<div class="card"><h2>Dropped from the plan since ' + esc(L.p) + '</h2><div class="tw"><table><thead><tr><th>Chain</th><th>Branch</th><th>' + esc(L.p) + ' route</th><th class="r">' + esc(L.p) + ' monthly</th></tr></thead><tbody>' +
    dropped.map(i => tr([[esc(i.chain)], ['<b>' + esc(i.branch) + '</b>'], [esc(i.prev)], [fmt(i.pm), 'r']])).join('') + (dropped.length ? '' : '<tr><td colspan="4" class="empty">None.</td></tr>') + '</tbody></table></div></div></div>';
  h += '<div class="card"><h2>Change log (latest 100)</h2><div id="clog">' + logHtml() + '</div></div>';
  return h;
}
async function loadLog() { try { S.log = await run('getChangeLog', 100); const e = $('#clog'); if (e) e.innerHTML = logHtml(); } catch (e) { toast(errMsg(e), true); } }
function logHtml() {
  if (!S.log) return '<div class="muted">Loading…</div>';
  return '<div class="tw"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Chain</th><th>Branch</th><th>From</th><th>To</th><th>Note</th></tr></thead><tbody>' +
    S.log.map(r => '<tr><td>' + esc(r.ts) + '</td><td>' + esc(r.user) + '</td><td>' + esc(r.action) + '</td><td>' + esc(r.chain) + '</td><td>' + esc(r.branch) + '</td><td>' + esc(r.from) + '</td><td>' + esc(r.to) + '</td><td class="wrap">' + esc(r.note) + '</td></tr>').join('') +
    (S.log.length ? '' : '<tr><td colspan="8" class="empty">No changes logged yet.</td></tr>') + '</tbody></table></div>';
}

/* ================= SETTINGS ================= */
function rSettings() {
  let h = header('Sales Reps &amp; Settings', 'Allocate each chain to the sales rep in charge of it');
  h += '<div class="card"><h2>Chain allocation</h2><div class="tw"><table id="reps"><thead><tr><th>Chain</th><th>Sales rep in charge</th><th>Contact (phone / email)</th></tr></thead><tbody>' +
    S.data.chains.map(c => { const r = S.data.reps.find(x => x.chain === c) || {}; return '<tr><td><input class="rc" value="' + esc(c) + '"></td><td><input class="rr" value="' + esc(r.rep || '') + '" placeholder="Name"></td><td><input class="rt" value="' + esc(r.contact || '') + '"></td></tr>'; }).join('') +
    '</tbody></table></div><div class="bar" style="margin:12px 0 0"><button class="btn" data-a="addchain">+ Add chain</button><button class="btn pri" data-a="savereps">Save allocations</button></div></div>';
  h += '<div class="card"><h2>Starting a new quarter</h2><div class="bar"><label>Suggested target factor (new quarter monthly target = previous quarter × factor; 1 keeps targets unchanged, 1.1 adds 10%)<input id="factor" type="number" step="0.01" min="0.01" value="' + S.data.factor + '"></label><button class="btn pri" data-a="savefactor">Save</button></div></div>';
  h += '<div class="card"><h2>Access codes</h2><p class="legend">Superusers see and change everything. Sales reps see every tab except this one, and only the chains ticked for them. Codes are stored inside the script, not in the sheet.</p><div id="users">' + usersHtml() + '</div>' +
    '<div class="bar" style="margin:12px 0 0"><button class="btn" data-a="adduser">+ Add person</button><button class="btn pri" data-a="saveusers">Save access codes</button></div></div>';
  h += '<div class="card"><h2>How the system treats your data</h2><p class="legend">Every quarter has its own routes and monthly targets (sheet "Quarterly Plan") and is always compared with the quarter immediately before it. Branches live once in the "Branches" sheet; closing a branch takes effect from the chosen quarter onward, so earlier quarters keep their history. Quarters that have ended can only be changed by a superuser. Visits are stored in the "Visits" sheet and every change is recorded in the "Change Log" sheet. The original Route Plan and Not Merchandised sheets are no longer used and can be hidden.</p></div>';
  return h;
}

async function loadUsers() { try { S.users = await run('getUsers'); const e = $('#users'); if (e) e.innerHTML = usersHtml(); } catch (e) { toast(errMsg(e), true); } }
function userRow(u) {
  u = u || {name: '', code: '', role: 'rep', chains: []};
  const has = c => (u.chains || []).some(x => norm(x).toLowerCase() === c.toLowerCase());
  return '<tr><td><input class="un" value="' + esc(u.name) + '" placeholder="Full name"></td><td><input class="uc" value="' + esc(u.code) + '" style="width:110px"></td>' +
    '<td><select class="ur" onchange="this.closest(\'tr\').querySelector(\'.chk\').style.opacity=this.value===\'super\'?.35:1"><option value="rep"' + (u.role === 'super' ? '' : ' selected') + '>Sales rep</option><option value="super"' + (u.role === 'super' ? ' selected' : '') + '>Superuser</option></select></td>' +
    '<td><div class="chk" style="opacity:' + (u.role === 'super' ? .35 : 1) + '">' + S.data.chains.map(c => '<label><input type="checkbox" class="uk" value="' + esc(c) + '"' + (has(c) ? ' checked' : '') + '>' + esc(c) + '</label>').join('') + '</div></td>' +
    '<td><button class="btn sm bad" onclick="this.closest(\'tr\').remove()">Remove</button></td></tr>';
}
function usersHtml() {
  if (!S.users) return '<div class="muted">Loading…</div>';
  return '<div class="tw"><table id="utab"><thead><tr><th>Name</th><th>Access code</th><th>Role</th><th>Chains (sales reps only)</th><th></th></tr></thead><tbody>' + S.users.map(userRow).join('') + '</tbody></table></div>';
}

/* ================= modal & forms ================= */
function openModal(title, body, footer, wide) {
  $('#modal').innerHTML = '<div class="modal-bg" data-a="mclose-bg"><div class="modal ' + (wide ? 'wide' : '') + '"><header><h3>' + title + '</h3><button class="btn sm" data-a="mclose">✕</button></header><div class="body">' + body + '</div><footer>' + footer + '</footer></div></div>';
}
const closeModal = () => $('#modal').innerHTML = '';
const val = id => { const e = $('#' + id); return e ? e.value : ''; };
const optList = (arr, cur) => arr.map(o => '<option' + (o === cur ? ' selected' : '') + '>' + esc(o) + '</option>').join('');
const routeList = () => '<datalist id="routes">' + S.data.routes.map(r => '<option value="' + esc(r) + '">').join('') + '</datalist>';
function routeRegion(route) {
  const a = S.active.filter(i => i.merch && i.route === route); if (!a.length) return '';
  const n = a.filter(i => i.region === 'Nairobi').length; return n >= a.length / 2 ? 'Nairobi' : 'Upcountry';
}
function suggestRegion() { const r = routeRegion(val('f-route')); if (r && $('#f-region')) $('#f-region').value = r; }

function addForm(nm) {
  openModal(nm ? 'Add not-merchandised branch' : 'Add a new branch',
    routeList() + '<div class="form"><label>Chain<select id="f-chain">' + optList(S.data.chains, S.f.chain) + '</select></label><label>Branch name<input id="f-branch" placeholder="e.g. NAIVAS WESTGATE"></label>' +
    '<label class="full">Merchandising status in ' + esc(S.ql.c) + '<select id="f-merch" onchange="$(\'#mfields\').style.display=this.value===\'1\'?\'contents\':\'none\'"><option value="1"' + (nm ? '' : ' selected') + '>Merchandised — add to the ' + esc(S.ql.c) + ' plan</option><option value="0"' + (nm ? ' selected' : '') + '>Not merchandised — add to the Not Merchandised list</option></select></label>' +
    '<div id="mfields" style="display:' + (nm ? 'none' : 'contents') + '"><label>Route<input id="f-route" list="routes" onchange="suggestRegion()" placeholder="Pick or type a route"></label><label>Basis<select id="f-basis">' + optList(S.data.bases) + '</select></label>' +
    '<label>' + esc(S.ql.c) + ' monthly target (KES)<input id="f-target" type="number" min="0" oninput="targetHint()"><span class="hint" id="th"></span></label><label>Weekly visits<input id="f-weekly" type="number" min="0" step="0.5" placeholder="e.g. 2"></label></div>' +
    '<label>Region<select id="f-region">' + optList(S.data.regions, 'Nairobi') + '</select></label><label>Note (optional)<input id="f-note"></label></div>',
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn pri" data-a="save-add">Save branch</button>');
}
function targetHint() { const q = +val('f-target'); if ($('#th')) $('#th').textContent = q ? S.ql.c + ' quarterly: KES ' + fmt(q * 3) : ''; }
function editForm(k) {
  const i = S.byKey[k], L = S.ql;
  const was = i.hadPrev ? '<span class="hint">' + esc(L.p) + ': ' + esc(i.prev) + ' · KES ' + fmt(i.pm) + ' monthly</span>' : (S.hasPrev ? '<span class="hint">Not on the ' + esc(L.p) + ' plan</span>' : '');
  openModal('Edit ' + esc(i.branch) + ' — ' + esc(L.c), routeList() + '<div class="form"><label>Chain<select id="f-chain">' + optList(S.data.chains, i.chain) + '</select></label><label>Branch name<input id="f-branch" value="' + esc(i.branch) + '"></label>' +
    (i.merch ? '<label>' + esc(L.c) + ' route<input id="f-route" list="routes" value="' + esc(i.route) + '">' + was + '</label><label>Basis<select id="f-basis">' + optList(S.data.bases, i.basis) + '</select></label><label>' + esc(L.c) + ' monthly target<input id="f-target" type="number" min="0" value="' + i.cm + '" oninput="targetHint()"><span class="hint" id="th"></span></label><label>Weekly visits<input id="f-weekly" type="number" min="0" step="0.5" value="' + (i.wk == null ? '' : i.wk) + '"></label>' : '') +
    '<label>Region<select id="f-region">' + optList(S.data.regions, i.region) + '</select></label><label>Note for change log<input id="f-note" placeholder="e.g. route revised for ' + esc(L.c) + '"></label></div>' +
    '<p class="hint">Route, basis and target changes apply to ' + esc(L.c) + ' only. Name, chain and region apply to every quarter.</p>',
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn pri" data-a="save-edit" data-k="' + esc(k) + '">Save changes</button>');
}
function closeForm(keys, closed) {
  const L = S.ql;
  openModal(closed ? 'Mark branch(es) as closed' : 'Reopen branch(es)',
    '<p>' + (closed ? 'Closed from <b>' + esc(L.c) + '</b> onward: removed from reports, coverage counts and target totals for ' + esc(L.c) + ' and later quarters. Earlier quarters keep the branch exactly as it was. You can reopen it at any time.' : 'These branches will count again from <b>' + esc(L.c) + '</b> onward.') + '</p><p><b>' + keys.map(k => esc(S.byKey[k].chain + ' – ' + S.byKey[k].branch)).join('<br>') + '</b></p>' + (closed ? '<label class="form">Reason (optional)<input id="f-note" placeholder="e.g. Store closed for renovation"></label>' : ''),
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn ' + (closed ? 'bad' : 'pri') + '" data-a="save-close" data-closed="' + (closed ? 1 : 0) + '" data-keys="' + esc(JSON.stringify(keys)) + '">' + (closed ? 'Mark closed' : 'Reopen') + '</button>');
}
function reviseForm(keys) {
  openModal('Revise route — ' + esc(S.ql.c), routeList() + '<p>Move <b>' + keys.length + '</b> branch(es) to a new route for <b>' + esc(S.ql.c) + '</b>.' + (S.hasPrev ? ' ' + esc(S.ql.p) + ' keeps its routes, so the two quarters can be compared.' : '') + '</p><div class="form"><label>New route<input id="f-route" list="routes" placeholder="Pick or type a route"></label><label>Reason (optional)<input id="f-note"></label></div>',
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn pri" data-a="save-revise" data-keys="' + esc(JSON.stringify(keys)) + '">Move branches</button>');
}
async function recentEdits() {
  busy(true);
  let rows;
  try { rows = await run('getChangeLog', 5, true); } catch (e) { busy(false); toast(errMsg(e), true); return; }
  busy(false);
  const tone = a => /closed|deleted/i.test(a) ? 'bad' : /reopened|assigned|added/i.test(a) ? 'ok' : /not merchandised/i.test(a) ? 'warn' : 'a';
  const body = '<p class="hint">The last ' + (rows.length || 5) + ' edits made on any branch' + (isSuper() ? '' : ' of your chain(s)') + ', newest first — a reminder of where you stopped.</p>' +
    (rows.length ? rows.map(r => '<div class="ins" style="margin:8px 0"><div><span class="chip ' + tone(r.action) + '">' + esc(r.action) + '</span> <b>' + esc(r.branch) + '</b> <span class="muted">· ' + esc(r.chain) + '</span><br>' +
      (r.from || r.to ? esc(r.from || '—') + ' → ' + esc(r.to || '—') + '<br>' : '') + (r.note ? esc(r.note) + '<br>' : '') +
      '<span class="muted">by <b>' + esc(r.user) + '</b> · ' + esc(r.ts) + '</span></div></div>').join('') : '<div class="muted">No branch edits have been recorded yet.</div>');
  openModal('Recent branch edits', body, '<button class="btn" onclick="closeModal();S.tab=\'rev\';render()">Full change log</button><button class="btn pri" data-a="mclose">Close</button>');
}
function weeklyForm(keys) {
  const chains = Array.from(new Set(keys.map(k => S.byKey[k].chain)));
  openModal('Set weekly visit frequency — ' + esc(S.ql.c), '<p>Applies to <b>' + keys.length + '</b> branch(es) of ' + esc(chains.join(', ')) + ' for <b>' + esc(S.ql.c) + '</b>. Tip: filter the Branches tab by chain and tick the top checkbox to set a whole chain at once.</p>' +
    '<div class="form"><label>Weekly visits per branch<input id="f-weekly" type="number" min="0" step="0.5" placeholder="e.g. 2"><span class="hint">Quarterly visits = weekly × 12. Leave blank to clear.</span></label><label>Note (optional)<input id="f-note"></label></div>',
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn pri" data-a="save-weekly" data-keys="' + esc(JSON.stringify(keys)) + '">Save</button>');
}
function startForm() {
  const qd = S.data.quarter;
  openModal('Start ' + esc(qd.label), '<p>Copies the <b>' + esc(qd.prevLabel) + '</b> plan into <b>' + esc(qd.label) + '</b> for ' + (isSuper() ? 'every chain without a ' + esc(qd.label) + ' plan' : esc(qd.pending.join(', '))) + ': same route, basis and monthly target, for active branches only. ' + esc(qd.prevLabel) + ' is not changed.</p>' +
    '<div class="form"><label>Target factor<input id="f-factor" type="number" step="0.01" min="0.01" value="' + S.data.factor + '"><span class="hint">1 = same targets as ' + esc(qd.prevLabel) + ' · 1.1 = +10% · you can still edit any branch afterwards</span></label><label>Note (optional)<input id="f-note"></label></div>',
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn pri" data-a="save-start">Start ' + esc(qd.label) + '</button>');
}
function assignForm(keys) {
  const items = keys.map(k => S.byKey[k]).filter(i => i && !i.merch);
  if (!items.length) { toast('Select branches from the Not Merchandised list.', true); return; }
  openModal('Add to the ' + esc(S.ql.c) + ' plan', routeList() + '<p>These branches join the <b>' + esc(S.ql.c) + '</b> plan with the route and target you set here.</p>' +
    '<div class="bar"><label>Apply route to all<input id="all-route" list="routes" oninput="document.querySelectorAll(\'.ar\').forEach(e=>e.value=this.value)"></label><label>Apply basis to all<select onchange="document.querySelectorAll(\'.ab\').forEach(e=>e.value=this.value)">' + optList(S.data.bases) + '</select></label><label>Apply monthly target to all<input type="number" min="0" oninput="document.querySelectorAll(\'.aq\').forEach(e=>e.value=this.value)"></label><label>Apply weekly visits to all<input type="number" min="0" step="0.5" oninput="document.querySelectorAll(\'.aw\').forEach(e=>e.value=this.value)"></label></div>' +
    '<div class="tw"><table><thead><tr><th>Chain</th><th>Branch</th><th>Route</th><th>Basis</th><th>' + esc(S.ql.c) + ' monthly target</th><th>Weekly visits</th></tr></thead><tbody>' +
    items.map(i => '<tr data-k="' + esc(i.k) + '"><td>' + esc(i.chain) + '</td><td><b>' + esc(i.branch) + '</b></td><td><input class="ar" list="routes"></td><td><select class="ab">' + optList(S.data.bases) + '</select></td><td><input class="aq" type="number" min="0" style="width:110px"></td><td><input class="aw" type="number" min="0" step="0.5" style="width:80px"></td></tr>').join('') + '</tbody></table></div>',
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn pri" data-a="save-assign">Add ' + items.length + ' branch(es)</button>', true);
}
function visitForm() {
  const chain = S.f.chain || S.data.chains[0], qd = S.data.quarter, vMax = qd.end < S.data.today ? qd.end : S.data.today;
  openModal('Record visit(s)', '<p class="hint">Branches shown are on the ' + esc(S.ql.c) + ' plan. Visit dates are limited to ' + esc(S.ql.c) + '.</p><div class="form"><label>Visit date<input id="v-date" type="date" value="' + vMax + '" min="' + S.data.quarter.start + '" max="' + vMax + '"></label><label>Chain<select id="v-chain">' + optList(S.data.chains, chain) + '</select></label>' +
    '<label>Route (optional filter)<select id="v-route" onchange="visitBranches()"></select></label><label>Sales rep / merchandiser<input id="v-rep" placeholder="defaults to chain rep"></label><label class="full">Note (optional)<input id="v-note"></label></div>' +
    '<h2 style="margin:14px 0 6px;font-size:12px;color:var(--ink2);text-transform:uppercase">Branches visited <label style="display:inline;font-weight:400;margin-left:8px"><input type="checkbox" id="v-all" onchange="document.querySelectorAll(\'.vb\').forEach(e=>e.checked=this.checked)"> select all</label></h2><div id="v-list" class="tw" style="max-height:280px"></div>',
    '<button class="btn" data-a="mclose">Cancel</button><button class="btn pri" data-a="save-visit">Save visits</button>');
  visitRoutes();
}
function visitRoutes() {
  const c = val('v-chain'), r = routesFor(c); $('#v-route').innerHTML = '<option value="">All routes</option>' + r.map(x => '<option>' + esc(x) + '</option>').join('');
  $('#v-rep').placeholder = repOf(c) ? 'default: ' + repOf(c) : 'name of rep'; visitBranches();
}
function visitBranches() {
  const c = val('v-chain'), r = val('v-route'), done = {};
  const a = S.active.filter(i => i.merch && i.chain === c && (!r || i.route === r)).sort((x, y) => natural(x.route, y.route) || natural(x.branch, y.branch));
  $('#v-list').innerHTML = '<table><tbody>' + a.map(i => '<tr><td><input type="checkbox" class="vb" data-k="' + esc(i.k) + '"></td><td>' + esc(i.branch) + '</td><td class="muted">' + esc(i.route) + '</td></tr>').join('') + (a.length ? '' : '<tr><td class="empty">No active branches.</td></tr>') + '</tbody></table>';
}

/* ================= actions (event delegation) ================= */
async function act(fn, ...args) {
  busy(true);
  try { const r = await run(fn, ...args); toast(r && r.message ? r.message : 'Saved'); closeModal(); S.sel = {}; S.log = null; S.vlog = null; await reload(); return true; }
  catch (e) { toast(errMsg(e), true); busy(false); return false; }
}
const selKeys = () => Object.keys(S.sel);
const toItem = k => { const i = S.byKey[k]; return {list: i.list, chain: i.chain, branch: i.branch}; };

document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-a]'); if (!el) return;
  const a = el.dataset.a, k = el.dataset.k;
  if (a === 'mclose-bg') { if (ev.target === el) closeModal(); return; }
  if (a === 'mclose') return closeModal();
  if (a === 'add') return addForm(false);
  if (a === 'add-nm') return addForm(true);
  if (a === 'edit') return editForm(k);
  if (a === 'close') return closeForm([k], true);
  if (a === 'reopen') return closeForm([k], false);
  if (a === 'assign') return assignForm([k]);
  if (a === 'clearsel') { S.sel = {}; return render(); }
  if (a === 'bulk-weekly') { if (selKeys().some(x => !S.byKey[x].merch)) return toast('Only branches on the ' + S.ql.c + ' plan have a visit frequency.', true); return weeklyForm(selKeys()); }
  if (a === 'save-weekly') { const keys = JSON.parse(el.dataset.keys); return act('setFrequency', S.quarter, keys.map(x => ({chain: S.byKey[x].chain, branch: S.byKey[x].branch})), val('f-weekly'), val('f-note')); }
  if (a === 'bulk-revise') { if (selKeys().some(x => !S.byKey[x].merch)) return toast('Only branches on the ' + S.ql.c + ' plan can be revised. Use Assign for Not Merchandised branches.', true); return reviseForm(selKeys()); }
  if (a === 'bulk-close') return closeForm(selKeys(), true);
  if (a === 'bulk-open') return closeForm(selKeys(), false);
  if (a === 'bulk-assign') return assignForm(selKeys());
  if (a === 'bulk-unassign') { if (!confirm('Take ' + selKeys().length + ' branch(es) off the ' + S.ql.c + ' plan (Not Merchandised for this quarter)? Other quarters are not affected.')) return; return act('unassignBranch', S.quarter, selKeys().map(toItem), 'Moved from bulk action'); }
  if (a === 'bulk-delete') { if (!confirm('Permanently delete ' + selKeys().length + ' branch(es) from EVERY quarter, including their route and target history? Use this only for data-entry mistakes — use Close for stores that shut.')) return; return act('deleteBranches', selKeys().map(toItem)); }
  if (a === 'visit') return visitForm();
  if (a === 'delvisit') { if (!confirm('Delete this visit record?')) return; return act('deleteVisits', [el.dataset.id]); }
  if (a === 'recent') return recentEdits();
  if (a === 'startq') return startForm();
  if (a === 'save-start') return act('startQuarter', S.quarter, val('f-factor'), val('f-note'));
  if (a === 'addchain') { const n = prompt('New chain name:'); if (n && norm(n)) { const tb = $('#reps tbody'); const tr = document.createElement('tr'); tr.innerHTML = '<td><input class="rc" value="' + esc(norm(n)) + '"></td><td><input class="rr" placeholder="Name"></td><td><input class="rt"></td>'; tb.appendChild(tr); } return; }
  if (a === 'savereps') { const rows = [...document.querySelectorAll('#reps tbody tr')].map(tr => ({chain: $('.rc', tr).value, rep: $('.rr', tr).value, contact: $('.rt', tr).value})); return act('saveReps', rows); }
  if (a === 'savefactor') return act('saveFactor', val('factor'));
  if (a === 'adduser') { const tb = $('#utab tbody'); if (tb) tb.insertAdjacentHTML('beforeend', userRow()); return; }
  if (a === 'saveusers') {
    const rows = [...document.querySelectorAll('#utab tbody tr')].map(tr => ({name: $('.un', tr).value, code: $('.uc', tr).value, role: $('.ur', tr).value, chains: [...tr.querySelectorAll('.uk:checked')].map(x => x.value)}));
    S.users = null; return act('saveUsers', rows);
  }

  if (a === 'save-add') {
    const m = val('f-merch') === '1';
    return act('addBranch', S.quarter, {chain: val('f-chain'), branch: val('f-branch'), region: val('f-region'), merchandised: m, route: val('f-route'), basis: val('f-basis'), target: val('f-target'), weekly: val('f-weekly'), note: val('f-note')});
  }
  if (a === 'save-edit') { const i = S.byKey[k]; return act('updateBranch', S.quarter, {list: i.list, chain0: i.chain, branch0: i.branch, chain: val('f-chain'), branch: val('f-branch'), region: val('f-region'), route: val('f-route'), basis: val('f-basis'), target: val('f-target'), weekly: val('f-weekly'), note: val('f-note')}); }
  if (a === 'save-close') { const keys = JSON.parse(el.dataset.keys); return act('setClosed', S.quarter, keys.map(toItem), el.dataset.closed === '1', val('f-note')); }
  if (a === 'save-revise') { const keys = JSON.parse(el.dataset.keys); const r = val('f-route'); return act('reviseRoutes', S.quarter, keys.map(x => ({chain: S.byKey[x].chain, branch: S.byKey[x].branch, route: r})), val('f-note')); }
  if (a === 'save-assign') {
    const items = [...document.querySelectorAll('#modal tbody tr[data-k]')].map(tr => { const i = S.byKey[tr.dataset.k]; return {chain: i.chain, branch: i.branch, route: $('.ar', tr).value, basis: $('.ab', tr).value, target: $('.aq', tr).value, weekly: $('.aw', tr).value}; });
    return act('assignToRoute', S.quarter, items, 'Assigned from Not Merchandised');
  }
  if (a === 'save-visit') {
    const items = [...document.querySelectorAll('.vb:checked')].map(e => { const i = S.byKey[e.dataset.k]; return {chain: i.chain, branch: i.branch}; });
    return act('recordVisits', {date: val('v-date'), items, rep: val('v-rep'), note: val('v-note')});
  }
});
document.addEventListener('change', ev => {
  const e = ev.target;
  if (e.dataset && e.dataset.sel !== undefined) { if (e.checked) S.sel[e.dataset.sel] = 1; else delete S.sel[e.dataset.sel]; render(); }
  if (e.dataset && e.dataset.selall !== undefined) { document.querySelectorAll('[data-sel]').forEach(c => { if (e.checked) S.sel[c.dataset.sel] = 1; else delete S.sel[c.dataset.sel]; }); render(); }
});
document.addEventListener('change', ev => { if (ev.target.id === 'v-chain') visitRoutes(); }, true);

reload();
