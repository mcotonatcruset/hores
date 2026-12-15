import { HOLIDAYS } from './holidays.js';
import { initSync } from './sync.js';
import { firebaseConfig } from './firebase-config.js';

// ---------- Estat ----------
const KEY = 'hores-app-v1';
const WEEK = { 1: 'Dl', 2: 'Dt', 3: 'Dc', 4: 'Dj', 5: 'Dv', 6: 'Ds', 0: 'Dg' };
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

function baseDays() {
  const d = { s: '09:00', e: '17:30', b: 30 };
  return { 1: { ...d }, 2: { ...d }, 3: { ...d }, 4: { ...d }, 5: { s: '08:00', e: '15:00', b: 0 } };
}
function defaultState() {
  return {
    version: 1, updatedAt: 0,
    settings: {
      schedules: [
        { id: 'hivern', name: 'Hivern', active: true, base: true, days: baseDays() },
        { id: 'estiu', name: 'Estiu', active: false, from: '06-15', to: '09-15', days: baseDays() },
      ],
      vacationDays: 22,
      initialBalance: 0,
    },
    entries: {},          // 'YYYY-MM-DD': { in: 'HH:MM', out: 'HH:MM', b?: minuts pausa }
    vacations: {},        // 'YYYY-MM-DD': true
    vacationAdjust: { 2026: 10 }, // dies gastats abans de fer servir l'app
    customHolidays: {},   // 'YYYY-MM-DD': nom
    removedHolidays: {},  // 'YYYY-MM-DD': true
  };
}

let state = load();
let sync = null;
let ui = { tab: 'avui', month: null, vacYear: null, vacMonth: null };

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.version) return { ...defaultState(), ...s };
  } catch {}
  return defaultState();
}
function save() {
  state.updatedAt = Date.now();
  localStorage.setItem(KEY, JSON.stringify(state));
  sync?.push(state);
}

// ---------- Utilitats de temps ----------
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const toMin = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toHHMM = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const nowHHMM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function fmtDur(min, sign = true) {
  const s = min < 0 ? '−' : (sign && min > 0 ? '+' : '');
  const a = Math.abs(Math.round(min));
  return `${s}${Math.floor(a / 60)}:${pad(a % 60)}`;
}
const cls = m => (m < 0 ? 'neg' : m > 0 ? 'pos' : '');
const todayIso = () => iso(new Date());
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const monthName = (y, m) => cap(new Date(y, m, 1).toLocaleDateString('ca-ES', { month: 'long', year: 'numeric' }));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const dayLabel = ds => cap(fromIso(ds).toLocaleDateString('ca-ES', { weekday: 'short', day: 'numeric', month: 'short' }));

// ---------- Lògica ----------
function inRange(md, from, to) {
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}
function scheduleFor(ds) {
  const md = ds.slice(5);
  const ss = state.settings.schedules;
  return ss.find(s => !s.base && s.active && s.from && s.to && inRange(md, s.from, s.to)) || ss.find(s => s.base) || ss[0];
}
function holidayName(ds) {
  if (state.customHolidays[ds]) return state.customHolidays[ds];
  if (HOLIDAYS[ds] && !state.removedHolidays[ds]) return HOLIDAYS[ds];
  return null;
}
function dayInfo(ds) {
  const sched = scheduleFor(ds);
  const dd = sched.days[fromIso(ds).getDay()];
  const hol = holidayName(ds);
  if (!dd) return { type: 'weekend', expected: 0, sched, dd: null };
  if (hol) return { type: 'holiday', name: hol, expected: 0, sched, dd };
  if (state.vacations[ds]) return { type: 'vacation', expected: 0, sched, dd };
  const expected = toMin(dd.e) - toMin(dd.s) - (dd.b || 0);
  return { type: 'work', expected, sched, dd };
}
const isWorkingDay = ds => { const i = dayInfo(ds); return i.type === 'work' || i.type === 'vacation'; };

function breakFor(ds, info = dayInfo(ds)) {
  const e = state.entries[ds];
  if (e && e.b != null && e.b !== '') return Number(e.b);
  return info.type === 'work' ? (info.dd.b || 0) : 0;
}
function worked(ds) {
  const e = state.entries[ds];
  if (!e || !e.in || !e.out) return null;
  return Math.max(0, toMin(e.out) - toMin(e.in) - breakFor(ds));
}
function dayBalance(ds) {
  const w = worked(ds);
  if (w == null) return null;
  return w - dayInfo(ds).expected;
}
function sumBalance(filter = () => true) {
  let t = 0;
  for (const ds of Object.keys(state.entries)) {
    if (!filter(ds)) continue;
    const b = dayBalance(ds);
    if (b != null) t += b;
  }
  return t;
}
const totalBalance = () => (state.settings.initialBalance || 0) + sumBalance();

function vacationStats(year) {
  const total = Number(state.settings.vacationDays) || 0;
  const adjust = Number(state.vacationAdjust[year]) || 0;
  const marked = Object.keys(state.vacations).filter(ds => ds.startsWith(year + '-') && state.vacations[ds] && dayInfo(ds).type === 'vacation').length;
  const used = marked + adjust;
  // dies laborables que queden a l'any (a partir de demà si és l'any actual)
  let start = new Date(year, 0, 1);
  const t = new Date();
  if (t.getFullYear() === year) start = addDays(new Date(t.getFullYear(), t.getMonth(), t.getDate()), 1);
  let workLeft = 0, futureVac = 0;
  for (let d = start; d.getFullYear() === year; d = addDays(d, 1)) {
    const i = dayInfo(iso(d));
    if (i.type === 'work') workLeft++;
    if (i.type === 'vacation') { workLeft++; futureVac++; }
  }
  return { total, adjust, marked, used, left: total - used, workLeft, futureVac };
}

// ---------- UI ----------
const $view = document.getElementById('view');
const $title = document.getElementById('title');
const $dlg = document.getElementById('dlg');

function toast(msg, ms = 2200) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function render() {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  ({ avui: renderToday, historial: renderHistory, vacances: renderVacations, ajustos: renderSettings })[ui.tab]();
}

function typeBadge(info) {
  if (info.type === 'holiday') return `<span class="badge hol">Festiu · ${esc(info.name)}</span>`;
  if (info.type === 'vacation') return `<span class="badge vac">Vacances</span>`;
  if (info.type === 'weekend') return `<span class="badge">Dia lliure</span>`;
  return `<span class="badge">${info.dd.s}–${info.dd.e}${info.dd.b ? ` · ${info.dd.b}′ dinar` : ''} · ${esc(info.sched.name)}</span>`;
}

function renderToday() {
  $title.textContent = 'Avui';
  const ds = todayIso();
  const info = dayInfo(ds);
  const e = state.entries[ds] || {};
  const total = totalBalance();
  const balToday = dayBalance(ds);
  const totalExToday = total - (balToday ?? 0);

  let outLines = '';
  if (e.in && !e.out && info.type === 'work') {
    const brk = breakFor(ds, info);
    const outDay = toMin(e.in) + info.expected + brk;
    const outAll = outDay - totalExToday;
    outLines = `<div class="line"><span>Surt a les</span><i class="dots"></i><b>${toHHMM(outDay)}</b></div>
      ${totalExToday < 0 && outAll - toMin(e.in) <= 16 * 60 ? `<div class="line"><span>I quedes a zero</span><i class="dots"></i><b class="neg">${toHHMM(outAll)}</b></div>` : ''}`;
  }

  const now = new Date();
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  const wk = sumBalance(d => d >= iso(monday) && d <= ds);
  const mo = sumBalance(d => d.startsWith(ds.slice(0, 7)));
  const stampKey = fmtDur(total);
  const anim = renderToday.last !== undefined && renderToday.last !== stampKey ? ' anim' : '';
  renderToday.last = stampKey;

  $view.innerHTML = `
    <div class="card">
      <div class="row"><span class="date">${now.toLocaleDateString('ca-ES', { weekday: 'long', day: 'numeric', month: 'short' })}</span>${info.type !== 'work' ? typeBadge(info) : ''}</div>
      <div class="ruled" style="margin-top:10px">
        <div class="line"><span>Entrada</span><i class="dots"></i><input type="time" data-field="in" value="${e.in || ''}" aria-label="Hora d'entrada" class="${e.in && info.type === 'work' && toMin(e.in) > toMin(info.dd.s) ? 'neg' : ''}"></div>
        <div class="line"><span>Sortida</span><i class="dots"></i><input type="time" data-field="out" value="${e.out || ''}" aria-label="Hora de sortida"></div>
        ${outLines}
        ${balToday != null ? `<div class="line"><span>Saldo del dia</span><i class="dots"></i><b class="${cls(balToday)}">${fmtDur(balToday)}</b></div>` : ''}
      </div>
      ${info.type === 'work' ? `<div class="muted small" style="margin-top:6px">Horari ${info.dd.s}–${info.dd.e}${info.dd.b ? `, ${info.dd.b} min de dinar` : ''}</div>` : ''}
      <div class="grid2" style="margin-top:14px">
        <button class="btn huge in" data-act="in">Fitxar</button>
        <button class="btn huge out" data-act="out" ${e.in ? '' : 'disabled'}>Sortir</button>
      </div>
    </div>
    <div class="card">
      <div class="stamp-wrap"><div class="stamp ${cls(total)}${anim}">
        <small>${total < 0 ? 'A recuperar' : total > 0 ? 'A favor' : 'Al dia'}</small>
        <div class="big">${fmtDur(total)}</div></div></div>
      <div class="grid2" style="margin-top:14px">
        <div class="stat"><span class="muted small">Aquesta setmana</span><b class="${cls(wk)}">${fmtDur(wk)}</b></div>
        <div class="stat"><span class="muted small">Aquest mes</span><b class="${cls(mo)}">${fmtDur(mo)}</b></div>
      </div>
    </div>
    ${vacMini()}`;

  $view.querySelector('[data-act=in]').onclick = () => {
    if (e.in && !confirm(`Ja tens entrada a les ${e.in}. La vols substituir per ara?`)) return;
    setEntry(ds, { in: nowHHMM() }); toast(`Entrada ${nowHHMM()}`);
  };
  $view.querySelector('[data-act=out]').onclick = () => {
    if (e.out && !confirm(`Ja tens sortida a les ${e.out}. La vols substituir per ara?`)) return;
    setEntry(ds, { out: nowHHMM() }); toast(`Sortida ${nowHHMM()}`);
  };
  $view.querySelectorAll('input[data-field]').forEach(inp => inp.onchange = () => setEntry(ds, { [inp.dataset.field]: inp.value }));
}

function vacMini() {
  const y = new Date().getFullYear();
  const v = vacationStats(y);
  return `<div class="card click" id="vacMini" style="cursor:pointer">
    <div class="line"><span>Vacances ${y}</span><i class="dots"></i><b>${v.left} dies</b></div>
    <div class="muted small">Queden ${v.workLeft} dies laborables fins al 31/12.${v.left > 0 && v.left > v.futureVac ? ` Si no els gastes, se te'n pagaran ${v.left - v.futureVac}.` : ''}</div>
  </div>`;
}

function setEntry(ds, patch) {
  const e = { ...(state.entries[ds] || {}), ...patch };
  Object.keys(e).forEach(k => (e[k] === '' || e[k] == null) && delete e[k]);
  if (Object.keys(e).length) state.entries[ds] = e; else delete state.entries[ds];
  save(); render();
}

function renderHistory() {
  $title.textContent = 'Registre';
  const t = new Date();
  if (!ui.month) ui.month = [t.getFullYear(), t.getMonth()];
  const [y, m] = ui.month;
  const today = todayIso();
  const rows = [];
  for (let d = new Date(y, m + 1, 0); d.getMonth() === m && d >= new Date(y, m, 1); d = addDays(d, -1)) {
    const ds = iso(d);
    if (ds > today) continue;
    const info = dayInfo(ds);
    const e = state.entries[ds];
    if (!e && info.type !== 'work') continue;
    const b = dayBalance(ds);
    let right;
    if (b != null) right = `<b class="${cls(b)}">${fmtDur(b)}</b>`;
    else if (e?.in) right = `<span class="muted">en curs</span>`;
    else right = `<span class="muted small">sense fitxar</span>`;
    rows.push(`<li class="click" data-ds="${ds}">
      <div><div class="d" style="">${dayLabel(ds)}</div>
      <div class="muted small">${e ? `${e.in || '--:--'} → ${e.out || '--:--'}` : ''}${info.type !== 'work' ? ` ${info.type === 'holiday' ? '· festiu' : info.type === 'vacation' ? '· vacances' : '· dia lliure'}` : ''}</div></div>
      ${right}</li>`);
  }
  const mBal = sumBalance(ds => ds.startsWith(`${y}-${pad(m + 1)}`));
  $view.innerHTML = `
    <div class="card">
      <div class="nav"><button class="btn sm" data-nav="-1">‹</button><b>${monthName(y, m)}</b><button class="btn sm" data-nav="1">›</button></div>
      <div class="row"><span>Saldo del mes</span><b class="${cls(mBal)}">${fmtDur(mBal)}</b></div>
    </div>
    <div class="card">
      ${rows.length ? `<ul class="list">${rows.join('')}</ul>` : '<div class="muted">Cap dia aquest mes.</div>'}
      <button class="btn" style="margin-top:10px" id="addDay">+ Afegir / editar un altre dia</button>
    </div>
    <div class="muted small" style="padding:0 6px">Els dies "sense fitxar" no compten al saldo fins que hi posis les hores.</div>`;
  $view.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => {
    const d = new Date(y, m + Number(b.dataset.nav), 1); ui.month = [d.getFullYear(), d.getMonth()]; render();
  });
  $view.querySelectorAll('li[data-ds]').forEach(li => li.onclick = () => editDay(li.dataset.ds));
  $view.querySelector('#addDay').onclick = () => editDay(null);
}

function editDay(ds) {
  const e = (ds && state.entries[ds]) || {};
  const info = ds ? dayInfo(ds) : null;
  $dlg.innerHTML = `<form method="dialog" class="stack">
    <h3>${ds ? `<span style="">${dayLabel(ds)}</span>` : 'Editar dia'}</h3>
    ${ds ? `<div>${typeBadge(info)}</div>` : `<label class="f">Dia<input type="date" name="ds" required value="${todayIso()}"></label>`}
    <div class="times">
      <label class="f">Entrada<input type="time" name="in" value="${e.in || ''}"></label>
      <label class="f">Sortida<input type="time" name="out" value="${e.out || ''}"></label>
    </div>
    <label class="f">Pausa (minuts) — buit = la de l'horari<input type="number" inputmode="numeric" name="b" min="0" value="${e.b ?? ''}" placeholder="${info ? breakFor(ds, { ...info }) : ''}"></label>
    <div class="grid2"><button class="btn" value="cancel">Cancel·la</button><button class="btn primary" value="ok">Desa</button></div>
    ${ds && state.entries[ds] ? '<button class="btn danger" value="del">Esborra el registre</button>' : ''}
  </form>`;
  $dlg.showModal();
  $dlg.onclose = () => {
    const f = $dlg.querySelector('form');
    if ($dlg.returnValue === 'del') { delete state.entries[ds]; save(); render(); return; }
    if ($dlg.returnValue !== 'ok') return;
    const day = ds || f.ds.value;
    if (!day) return;
    state.entries[day] = {};
    setEntry(day, { in: f.in.value, out: f.out.value, b: f.b.value === '' ? null : Number(f.b.value) });
  };
}

function renderVacations() {
  $title.textContent = 'Vacances';
  const t = new Date();
  if (!ui.vacYear) ui.vacYear = t.getFullYear();
  if (ui.vacMonth == null) ui.vacMonth = t.getMonth();
  const y = ui.vacYear, m = ui.vacMonth;
  const v = vacationStats(y);
  const first = new Date(y, m, 1);
  const cells = WEEK_ORDER.map(d => `<div class="h">${WEEK[d]}</div>`);
  for (let i = 0; i < (first.getDay() + 6) % 7; i++) cells.push('<div class="c empty"></div>');
  const today = todayIso();
  for (let d = first; d.getMonth() === m; d = addDays(d, 1)) {
    const ds = iso(d); const info = dayInfo(ds);
    const c = { weekend: 'wk', holiday: 'hol', vacation: 'vac', work: '' }[info.type];
    cells.push(`<div class="c ${c} ${ds === today ? 'today' : ''}" data-ds="${ds}" title="${esc(info.name || '')}">${d.getDate()}</div>`);
  }
  $view.innerHTML = `
    <div class="card">
      <div class="nav"><button class="btn sm" data-y="-1">‹</button><b>${y}</b><button class="btn sm" data-y="1">›</button></div>
      <div class="big">${v.left} <span style="font-size:20px;font-weight:600">dies per gastar</span></div>
      <div class="grid2" style="margin-top:10px">
        <div class="stat"><span class="muted small">Total any</span><b>${v.total}</b></div>
        <div class="stat"><span class="muted small">Gastats</span><b>${v.used}</b></div>
      </div>
      <div class="muted small" style="margin-top:10px">Queden ${v.workLeft} dies laborables fins al 31/12. ${v.left > v.futureVac ? `Si no en marques més, <b>${v.left - v.futureVac}</b> es cobraran.` : ''}</div>
      <label class="f" style="margin-top:12px">Dies ja fets abans de fer servir l'app (${y})
        <input type="number" inputmode="numeric" min="0" id="adj" value="${v.adjust}"></label>
    </div>
    <div class="card">
      <div class="nav"><button class="btn sm" data-m="-1">‹</button><b>${monthName(y, m)}</b><button class="btn sm" data-m="1">›</button></div>
      <div class="cal">${cells.join('')}</div>
      <div class="legend"><span><i style="background:var(--vac)"></i>Vacances</span><span><i style="background:var(--hol)"></i>Festiu</span><span>Toca un dia laborable per marcar-lo</span></div>
    </div>`;
  $view.querySelectorAll('[data-y]').forEach(b => b.onclick = () => { ui.vacYear += Number(b.dataset.y); render(); });
  $view.querySelectorAll('[data-m]').forEach(b => b.onclick = () => {
    const d = new Date(y, m + Number(b.dataset.m), 1); ui.vacYear = d.getFullYear(); ui.vacMonth = d.getMonth(); render();
  });
  $view.querySelector('#adj').onchange = ev => { state.vacationAdjust[y] = Number(ev.target.value) || 0; save(); render(); };
  $view.querySelectorAll('.cal .c[data-ds]').forEach(c => c.onclick = () => {
    const ds = c.dataset.ds; const info = dayInfo(ds);
    if (info.type === 'weekend' || info.type === 'holiday') return;
    if (state.vacations[ds]) delete state.vacations[ds]; else state.vacations[ds] = true;
    save(); render();
  });
}

function renderSettings() {
  $title.textContent = 'Ajustos';
  const s = state.settings;
  const year = new Date().getFullYear();
  const schedHtml = s.schedules.map((sc, i) => `
    <div class="card" data-sc="${i}">
      <div class="row"><input value="${esc(sc.name)}" data-k="name" style="font-weight:600;max-width:60%">
        ${sc.base ? '<span class="muted small">Per defecte</span>' : `<label class="switch small"><input type="checkbox" data-k="active" ${sc.active ? 'checked' : ''}> Actiu</label>`}</div>
      ${sc.base ? '' : `<div class="times">
        <label class="f">Des de (MM-DD)<input data-k="from" value="${sc.from || ''}" placeholder="06-15" pattern="\\d{2}-\\d{2}"></label>
        <label class="f">Fins a (MM-DD)<input data-k="to" value="${sc.to || ''}" placeholder="09-15" pattern="\\d{2}-\\d{2}"></label></div>`}
      <div class="muted small" style="margin:12px 0 6px;display:grid;grid-template-columns:34px 1fr 1fr 64px;gap:6px"><span></span><span>Entrada</span><span>Sortida</span><span>Pausa′</span></div>
      ${WEEK_ORDER.map(d => { const dd = sc.days[d]; return `<div class="sched-day">
        <b>${WEEK[d]}</b>
        <input type="time" data-d="${d}" data-f="s" value="${dd?.s || ''}">
        <input type="time" data-d="${d}" data-f="e" value="${dd?.e || ''}">
        <input type="number" inputmode="numeric" min="0" data-d="${d}" data-f="b" value="${dd ? dd.b || 0 : ''}"></div>`; }).join('')}
      <div class="muted small">Deixa entrada i sortida buides per als dies que no treballes.</div>
    </div>`).join('');

  const hols = Object.keys({ ...HOLIDAYS, ...state.customHolidays }).filter(d => d.startsWith(year) || d.startsWith(year + 1)).sort();
  const holHtml = hols.map(ds => {
    const custom = state.customHolidays[ds]; const removed = !custom && state.removedHolidays[ds];
    return `<li><div><div class="d" style="${removed ? ';text-decoration:line-through;opacity:.5' : ''}">${dayLabel(ds)} ${ds.slice(0, 4)}</div>
      <div class="muted small">${esc(custom || HOLIDAYS[ds])}${custom ? ' · afegit per tu' : ''}</div></div>
      <button class="btn sm" data-hol="${ds}">${custom ? 'Treu' : removed ? 'Restaura' : 'No és festiu'}</button></li>`;
  }).join('');

  $view.innerHTML = `
    <h2 class="section-title">HORARIS</h2>
    ${schedHtml}
    <div class="card stack">
      <h2>Saldo i vacances</h2>
      <label class="f">Dies de vacances laborables per any<input type="number" inputmode="numeric" id="vd" value="${s.vacationDays}"></label>
      <label class="f">Saldo inicial (p. ex. -1:30 si ja devies hores)<input id="ib" value="${fmtDur(s.initialBalance || 0)}"></label>
    </div>
    <div class="card">
      <h2>Festius (Girona ciutat)</h2>
      <ul class="list">${holHtml}</ul>
      <hr>
      <div class="muted small">Afegeix festius locals nous o dies que dona l'empresa (ponts, 24/12...):</div>
      <div class="times"><input type="date" id="hd"><input id="hn" placeholder="Nom" style="flex:1"></div>
      <button class="btn" style="margin-top:8px" id="addHol">+ Afegir festiu</button>
    </div>
    <div class="card stack" id="syncCard"></div>
    <div class="card stack">
      <h2>Còpia de seguretat</h2>
      <button class="btn" id="exp">Exporta les dades (.json)</button>
      <label class="btn" style="text-align:center">Importa una còpia<input type="file" id="imp" accept="application/json,.json" hidden></label>
    </div>
    <div class="muted small" style="text-align:center;padding:10px">Hores · v1</div>`;

  // horaris
  $view.querySelectorAll('[data-sc]').forEach(card => {
    const sc = s.schedules[Number(card.dataset.sc)];
    card.querySelectorAll('[data-k]').forEach(inp => inp.onchange = () => {
      sc[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : inp.value.trim(); save();
    });
    card.querySelectorAll('[data-d]').forEach(inp => inp.onchange = () => {
      const d = inp.dataset.d;
      const dd = sc.days[d] || { s: '', e: '', b: 0 };
      dd[inp.dataset.f] = inp.dataset.f === 'b' ? Number(inp.value) || 0 : inp.value;
      if (!dd.s || !dd.e) delete sc.days[d]; else sc.days[d] = dd;
      save();
    });
  });
  $view.querySelector('#vd').onchange = ev => { s.vacationDays = Number(ev.target.value) || 0; save(); };
  $view.querySelector('#ib').onchange = ev => {
    const m = ev.target.value.trim().replace('−', '-').match(/^([+-])?(\d+)(?::(\d{1,2}))?$/);
    if (!m) { toast('Format: -1:30'); return; }
    s.initialBalance = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)); save(); render();
  };
  $view.querySelectorAll('[data-hol]').forEach(b => b.onclick = () => {
    const ds = b.dataset.hol;
    if (state.customHolidays[ds]) delete state.customHolidays[ds];
    else if (state.removedHolidays[ds]) delete state.removedHolidays[ds];
    else state.removedHolidays[ds] = true;
    save(); render();
  });
  $view.querySelector('#addHol').onclick = () => {
    const ds = $view.querySelector('#hd').value; const n = $view.querySelector('#hn').value.trim() || 'Festiu';
    if (!ds) { toast('Tria una data'); return; }
    state.customHolidays[ds] = n; save(); render();
  };
  $view.querySelector('#exp').onclick = exportData;
  $view.querySelector('#imp').onchange = importData;
  renderSyncCard();
}

function renderSyncCard() {
  const el = document.getElementById('syncCard');
  if (!el) return;
  const st = syncStatus;
  if (!st.enabled) {
    el.innerHTML = `<h2>Sincronització</h2><div class="muted small">Les dades es guarden només en aquest dispositiu. Per sincronitzar amb el núvol, configura Firebase (mira GUIA.md).</div>`;
    return;
  }
  if (st.user) {
    el.innerHTML = `<h2>Sincronització</h2><div>Connectat com <b>${esc(st.user)}</b></div>
      <div class="muted small">${st.error ? `Error: ${esc(st.error)}` : 'Les dades es guarden al núvol automàticament.'}</div>
      <button class="btn" id="sc">Configura la drecera NFC (sense Safari)</button>
      <div id="scBox"></div>
      <button class="btn" id="logout">Tanca la sessió</button>`;
    el.querySelector('#logout').onclick = () => sync.signOut();
    el.querySelector('#sc').onclick = () => renderShortcutBox(el.querySelector('#scBox'));
  } else {
    el.innerHTML = `<h2>Sincronització</h2>
      <button class="btn primary" id="g">Entra amb Google</button>
      <div class="muted small">Si Google no funciona des de l'app instal·lada, fes servir correu i contrasenya:</div>
      <input type="email" id="em" placeholder="correu" autocomplete="username">
      <input type="password" id="pw" placeholder="contrasenya (mín. 6)" autocomplete="current-password">
      <div class="grid2"><button class="btn" id="li">Entra</button><button class="btn" id="su">Crea compte</button></div>
      ${st.error ? `<div class="neg small">${esc(st.error)}</div>` : ''}`;
    el.querySelector('#g').onclick = () => sync.signInGoogle();
    el.querySelector('#li').onclick = () => sync.signInEmail(el.querySelector('#em').value, el.querySelector('#pw').value, false);
    el.querySelector('#su').onclick = () => sync.signInEmail(el.querySelector('#em').value, el.querySelector('#pw').value, true);
  }
}

function renderShortcutBox(box) {
  const info = sync?.shortcutInfo();
  if (!info) { box.innerHTML = '<div class="neg small">Inicia sessió primer.</div>'; return; }
  const key = firebaseConfig.apiKey, pid = firebaseConfig.projectId;
  const items = [
    ['URL 1 (token)', `https://securetoken.googleapis.com/v1/token?key=${key}`],
    ['refresh_token', info.refreshToken],
    ['URL 2 (fitxar)', `https://firestore.googleapis.com/v1/projects/${pid}/databases/(default)/documents:commit`],
    ['Text (cos de la URL 2)', `{"writes":[{"transform":{"document":"projects/${pid}/databases/(default)/documents/users/${info.uid}","fieldTransforms":[{"fieldPath":"taps","appendMissingElements":{"values":[{"stringValue":"DATA"}]}}]}}]}`],
  ];
  box.innerHTML = `<div class="muted small">Copia aquests valors a la drecera (passos a GUIA.md, apartat 5).
    <b>El refresh_token dona accés a les teves dades: no el comparteixis.</b></div>
    ${items.map(([k, v], i) => `<div class="small"><b>${esc(k)}</b></div>
      <textarea readonly rows="${v.length > 120 ? 5 : 2}" id="sc${i}">${esc(v)}</textarea>
      <button class="btn" data-copy="sc${i}">Copia</button>`).join('')}`;
  box.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    const v = box.querySelector('#' + b.dataset.copy).value;
    try { await navigator.clipboard.writeText(v); toast('Copiat'); } catch { box.querySelector('#' + b.dataset.copy).select(); }
  });
}

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const name = `hores-${todayIso()}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { navigator.share({ files: [file], title: name }).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
}
async function importData(ev) {
  const f = ev.target.files[0]; if (!f) return;
  try {
    const s = JSON.parse(await f.text());
    if (!s.version || !s.settings) throw new Error();
    if (!confirm('Això substituirà totes les dades actuals. Continuar?')) return;
    state = { ...defaultState(), ...s }; save(); toast('Dades importades'); render();
  } catch { toast('Fitxer no vàlid'); }
}

// ---------- Navegació ----------
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { ui.tab = b.dataset.tab; render(); window.scrollTo(0, 0); });
$view.addEventListener('click', ev => { if (ev.target.closest('#vacMini')) { ui.tab = 'vacances'; render(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && ui.tab === 'avui') render(); });
setInterval(() => { if (ui.tab === 'avui' && !document.hidden && !$dlg.open && document.activeElement?.tagName !== 'INPUT') render(); }, 60_000);

// ---------- Sincronització ----------
let syncStatus = { enabled: false };
const $dot = document.getElementById('syncDot');
function onSyncStatus(st) {
  syncStatus = { ...syncStatus, ...st };
  $dot.className = 'sync-dot' + (syncStatus.error ? ' err' : syncStatus.user ? ' on' : '');
  if (ui.tab === 'ajustos') renderSyncCard();
}
// ---------- Fitxar per enllaç (adhesiu NFC + Dreceres) ----------
// Enllaç: ?nfc=1&hora=HH:MM&data=AAAA-MM-DD. Primer toc del dia = entrada; els següents = sortida.
const params = new URLSearchParams(location.search);
let pendingTap = params.has('nfc') ? { hora: params.get('hora'), data: params.get('data') } : null;
if (pendingTap) history.replaceState(null, '', location.pathname);

// Aplica un toc a les HH:MM del dia ds. Retorna el missatge per mostrar.
function tapAt(ds, hora) {
  const e = state.entries[ds] || {};
  if (!e.in) { setEntry(ds, { in: hora }); return `Entrada ${hora}`; }
  if (toMin(hora) - toMin(e.in) < 5) return `Ja tens entrada a les ${e.in}`;
  if (e.out && toMin(e.out) >= toMin(hora)) return `Sortida ${e.out}`;
  setEntry(ds, { out: hora }); return `Sortida ${hora}`;
}

function applyTap(push) {
  if (!pendingTap) return;
  const t = pendingTap; pendingTap = null;
  if (push === false) { toast("No s'ha pogut carregar el núvol: no s'ha fitxat. Apunta l'hora a mà.", 6000); return; }
  const hora = /^\d{1,2}:\d{2}$/.test(t.hora || '') ? t.hora.padStart(5, '0') : nowHHMM();
  const ds = /^\d{4}-\d{2}-\d{2}$/.test(t.data || '') ? t.data : todayIso();
  const key = `${ds} ${hora}`;
  if (localStorage.getItem('hores-last-tap') === key) return; // ja processat (recàrrega)
  localStorage.setItem('hores-last-tap', key);
  const msg = tapAt(ds, hora);
  push?.(state);
  ui.tab = 'avui'; render();
  toast(syncStatus.enabled && !syncStatus.user ? `${msg} · només en aquest navegador: inicia sessió a Ajustos` : msg, 5000);
}

// Tocs fets amb la drecera en segon pla (sense obrir Safari), guardats al núvol.
// Accepta "AAAA-MM-DD HH:MM" o ISO 8601 amb hora (p. ex. "2026-12-15T10:12:00+01:00", opció de Dreceres).
function parseTap(t) {
  t = String(t).trim();
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})$/.exec(t);
  if (m) return [m[1], `${m[2].padStart(2, '0')}:${m[3]}`];
  if (/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}/.test(t)) {
    const d = new Date(t);
    if (!isNaN(d)) return [iso(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`];
  }
  return null;
}

function applyCloudTaps(taps, clear) {
  const ok = taps.map(parseTap).filter(Boolean).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  const bad = taps.filter(t => !parseTap(t));
  const msgs = ok.map(([ds, hora]) => tapAt(ds, hora));
  clear();
  if (bad.length) toast(`Toc ignorat, data no vàlida: "${bad[0]}". Revisa el format a la drecera.`, 8000);
  else if (msgs.length) toast(msgs.length === 1 ? `Fitxat: ${msgs[0]}` : `${msgs.length} fitxatges aplicats`, 4000);
}

render();
initSync({
  getState: () => state,
  applyRemote: remote => { state = { ...defaultState(), ...remote }; localStorage.setItem(KEY, JSON.stringify(state)); if (!$dlg.open) render(); },
  onStatus: onSyncStatus,
  onReady: push => applyTap(push),
  onTaps: applyCloudTaps,
}).then(s => { sync = s; }).catch(err => {
  onSyncStatus({ enabled: true, error: err.message });
  // Sense connexió amb Firebase no fitxem: es podria trepitjar el que hi ha al núvol.
  if (pendingTap) { pendingTap = null; toast("Sense connexió: no s'ha pogut fitxar. Apunta l'hora a mà.", 6000); }
});

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
