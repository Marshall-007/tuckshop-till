'use strict';
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const rand = c => 'R' + (c / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ' ');
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('till.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('till.' + k, JSON.stringify(v)); return true; } catch { toast('Could not save. This browser is blocking storage.'); return false; } };
const cents = s => { s = String(s).trim().replace(/^R\s*/i, '').replace(/\s/g, '').replace(',', '.'); return /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(s) ? Math.round(parseFloat(s) * 100) : NaN; };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// All money is held in whole cents.
let items = load('items', null) || (window.DEFAULT_ITEMS || []).map(([name, price, cat]) => ({ id: 'd-' + name, name, cat, price: Math.round(price * 100) }));
// Returnable glass bottles: extra charged, in cents, when the customer brings no empty.
const BOTTLE_DEPOSIT = 250;
const LIKELY_BOTTLES = ['Amstel Lager', 'Black Label', 'Castle Lager', 'Castle Lite', 'Hansa', 'Heineken', 'Lion Lager', 'Milk Stout', 'Windhoek'];
const withBottles = list => list.map(i => i.dep === undefined && LIKELY_BOTTLES.includes(i.name) ? { ...i, dep: BOTTLE_DEPOSIT } : i);
if (!load('items', null)) items = withBottles(items);
else if (!load('bottlesSet', false)) { items = withBottles(items); save('items', items); } // once, for lists saved before deposits existed
save('bottlesSet', true);
// 1.25L bottles were added later. A connected device gets this from the shared copy instead.
const is125 = i => /1[.,]25\s*l/i.test(i.name);
if (!load('bottles125', false)) {
  if (!load('shop', null)) { items = items.map(i => is125(i) && !i.dep ? { ...i, dep: BOTTLE_DEPOSIT } : i); if (load('items', null)) save('items', items); }
  save('bottles125', true);
} else if (!load('items', null)) items = items.map(i => is125(i) && !i.dep ? { ...i, dep: BOTTLE_DEPOSIT } : i);
let cart = load('cart', {});               // item id -> quantity
let noBottle = load('noBottle', {});       // item id -> how many were sold without an empty bottle
let extras = load('extras', []);           // services in this sale: {id, type, amount, fee}
const SERVICES = { airtime: 'Airtime', voucher: 'Voucher', electricity: 'Electricity', cashback: 'Cashback' };
const startFees = () => Object.fromEntries(Object.entries(window.DEFAULT_SERVICES || {}).map(([k, v]) => [k, v.map(([to, x]) => ({ to: Math.round(to * 100), fee: Math.round((k === 'cashback' ? x : x - to) * 100) }))]));
let fees = load('fees', null);             // type -> [{to, fee}] in cents, lowest first. Cashback: up to 'to'. Others: exactly 'to'.
if (!load('priceList', false)) { if (fees) { fees = null; save('fees', null); } save('priceList', true); } // trial fees make way for the shop's own list
const short = c => c % 100 ? rand(c) : rand(c).slice(0, -3);
const svcName = x => SERVICES[x.type] + ' ' + short(x.amount);
const feeList = type => (fees || startFees())[type] || [];
// The fee for an amount, 0 when that service has no list, or null when the amount is not covered.
function feeFor(type, amount) {
  const l = feeList(type);
  if (!l.length) return type === 'cashback' ? null : 0;
  return l.find(r => type === 'cashback' ? amount <= r.to : amount === r.to)?.fee ?? null;
}
const cashOut = () => extras.reduce((s, x) => s + (x.type === 'cashback' ? x.amount : 0), 0);
const hasSale = () => cartLines().length + extras.length > 0;
const net = s => s.total - (s.out || 0);   // cash handed out for cashback is not a sale
let sales = load('sales', []);             // {t, total, cash, lines:[{name, price, qty}]}
// Sales from before syncing existed get a permanent id once.
if (sales.some(s => !s.id)) { sales = sales.map(s => s.id ? s : { ...s, id: 's-' + s.t.toString(36) + '-' + Math.random().toString(36).slice(2, 8) }); save('sales', sales); }
function dropSale(s) { sales = sales.filter(x => x.id !== s.id); save('sales', sales); queue({ kind: 'sale', id: s.id, deleted: true }); saveOut(); syncNow(); }
let undoFn = null, toastTimer, tab = 'All';
const CATS = ['Drinks', 'Smokes', 'Food', 'Sweets', 'Home'];

const cartLines = () => Object.entries(cart).map(([id, qty]) => ({ item: items.find(i => i.id === id), qty })).filter(l => l.item);
const missing = l => l.item.dep ? Math.min(noBottle[l.item.id] || 0, l.qty) : 0;
const total = () => cartLines().reduce((s, l) => s + l.item.price * l.qty + (l.item.dep || 0) * missing(l), 0) + extras.reduce((s, x) => s + x.amount + x.fee, 0);
const dayKey = t => new Date(t).toDateString();

function toast(msg, undo, big) {
  clearTimeout(toastTimer); undoFn = undo || null;
  $('toastMsg').textContent = msg; $('undo').hidden = !undo; $('toast').classList.toggle('bigToast', !!big); $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, big ? 60000 : 6000); // money to hand over stays until the next customer
}
$('undo').onclick = () => { const f = undoFn; $('toast').hidden = true; if (f) f(); };

// Best sellers go first so they never need scrolling. The order is fixed for the day, so tiles don't move while selling.
let sellers = { day: '', ids: [] };
function topSellers() {
  const today = dayKey(Date.now());
  if (sellers.day === today && sellers.ids.length) return sellers.ids.filter(id => items.some(i => i.id === id));
  const from = Date.now() - 30 * 86400000, count = {}, start = new Date().setHours(0, 0, 0, 0);
  for (let k = sales.length - 1; k >= 0 && sales[k].t > from; k--) if (sales[k].t < start) for (const l of sales[k].lines) count[l.name] = (count[l.name] || 0) + 1; // how many sales it was in
  const ids = items.filter(i => count[i.name]).sort((a, b) => count[b.name] - count[a.name]).slice(0, 12).map(i => i.id);
  sellers = { day: today, ids: ids.length >= 3 ? ids : [] };
  return sellers.ids;
}
let last = [];                             // what was tapped, latest at the end, for taking off mistakes
function renderGrid() {
  const q = $('search').value.trim().toLowerCase();
  const shown = items.filter(i => q ? i.name.toLowerCase().includes(q) : tab === 'All' || i.cat === tab); // search looks in every category
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', !q && b.textContent === tab);
  const best = !q && tab === 'All' ? topSellers() : [];
  const tile = i => {
    const b = el('button', 'item'); b.dataset.id = i.id;
    b.append(el('span', '', i.name), el('b', '', rand(i.price)));
    return b;
  };
  $('grid').replaceChildren(...(best.length ? [el('h2', 'gh', 'Most sold'), ...best.map(id => tile(items.find(i => i.id === id))), el('h2', 'gh', 'All items')] : []), ...shown.map(tile));
  $('empty').hidden = items.length > 0;
  $('finder').hidden = !items.length;
  $('noMatch').hidden = !items.length || shown.length > 0;
  renderCart();
}

function renderCart() {
  const lines = cartLines(), sum = total();
  for (const b of $('grid').querySelectorAll('.item')) {
    const n = cart[b.dataset.id] || 0;
    b.classList.toggle('on', n > 0);
    let badge = b.querySelector('i');
    if (n) { if (!badge) b.append(badge = el('i')); badge.textContent = n; } else if (badge) badge.remove();
  }
  $('lines').replaceChildren(...lines.map(({ item, qty }) => {
    const li = el('li'), q = el('div', 'qty');
    const btn = (d, s, word) => { const b = el('button', '', s); b.setAttribute('aria-label', word + ' ' + item.name); b.onclick = () => change(item.id, d); return b; };
    q.append(btn(-1, '−', 'Remove one'), el('b', '', qty), btn(1, '+', 'Add one'));
    li.append(el('div', 'n', item.name), q, el('div', 'p', rand(item.price * qty)));
    if (item.dep) {
      const out = missing({ item, qty }), row = el('div', 'bottle' + (out ? ' on' : '')), bq = el('div', 'qty');
      const set = n => { if (n > 0) noBottle[item.id] = n; else delete noBottle[item.id]; save('noBottle', noBottle); renderCart(); };
      const bb = (d, s, word) => { const b = el('button', '', s); b.setAttribute('aria-label', word + item.name); b.disabled = d < 0 ? !out : out >= qty; b.onclick = () => set(out + d); return b; };
      bq.append(bb(-1, '−', 'One less without a bottle: '), el('b', '', out), bb(1, '+', 'One more without a bottle: '));
      const t = el('div', 'n', 'No bottle'); t.append(el('small', '', rand(item.dep) + ' each'));
      row.append(t, bq, el('div', 'p', rand(item.dep * out))); li.append(row);
    }
    return li;
  }));
  $('lines').append(...extras.map(x => {
    const li = el('li', 'svc'), n = el('div', 'n', svcName(x)), b = el('button', 'text', 'Remove');
    if (x.type === 'cashback') n.append(el('small', '', '+ ' + rand(x.fee) + ' fee'));
    b.setAttribute('aria-label', 'Remove ' + svcName(x));
    b.onclick = () => { extras = extras.filter(y => y !== x); save('extras', extras); renderCart(); };
    li.append(n, b, el('div', 'p', rand(x.amount + x.fee))); return li;
  }));
  $('noLines').hidden = hasSale();
  $('clear').hidden = !hasSale();
  $('total').textContent = $('barTotal').textContent = rand(sum);
  const n = lines.reduce((s, l) => s + l.qty, 0) + extras.length;
  $('barCount').textContent = n + (n === 1 ? ' item' : ' items');
  last = last.filter(id => cart[id]);
  const l = items.find(i => i.id === last.at(-1)); $('barLast').textContent = l ? l.name : ''; $('barBack').hidden = !l;
  $('bar').hidden = !n;
  renderChange();
}

// How this customer pays: all cash, all card, or part cash with the rest on card.
let payBy = 'cash', split = false;
const setPayBy = p => { payBy = p; split = false; $('cash').value = ''; renderChange(); };
for (const b of $('payBy').children) b.onclick = () => setPayBy(b.dataset.pay);
$('split').onclick = () => { split = true; renderChange(); };

function renderChange() {
  const out = cashOut(), card = out > 0 || payBy === 'card';
  $('payBy').hidden = out > 0;
  for (const b of $('payBy').children) b.setAttribute('aria-pressed', b.dataset.pay === payBy);
  for (const id of ['cashRow', 'notes', 'changeRow']) $(id).hidden = card;
  $('cardNote').hidden = !card; $('cardGiveRow').hidden = !out; $('split').hidden = true;
  $('done').textContent = card ? 'Card approved, next customer' : 'Done, next customer';
  if (card) { $('cash').value = ''; split = false; $('cardCharge').textContent = rand(total()); $('cardGive').textContent = rand(out); $('done').disabled = !hasSale(); return; }
  const raw = $('cash').value.trim(), sum = total(), given = cents(raw);
  const bad = raw && isNaN(given), diff = raw && !bad ? given - sum : 0;
  if (!(given > 0 && diff < 0)) split = false;
  $('changeRow').classList.toggle('short', !!bad || (diff < 0 && !split));
  $('changeLabel').textContent = bad ? 'Check the cash amount' : split ? 'Charge on card' : diff < 0 ? 'Still short' : 'Change';
  $('change').textContent = bad ? '' : rand(Math.abs(diff));
  $('cashClear').hidden = !raw;
  $('split').hidden = !(given > 0 && diff < 0) || split; $('split').textContent = 'Put the other ' + rand(-diff) + ' on card';
  if (split) $('done').textContent = 'Card approved, next customer';
  $('done').disabled = !hasSale() || !!bad || (diff < 0 && !split);
}

function change(id, d) {
  const n = (cart[id] || 0) + d;
  if (n > 0) cart[id] = n; else delete cart[id];
  if (noBottle[id] > n) { if (n > 0) noBottle[id] = n; else delete noBottle[id]; save('noBottle', noBottle); }
  save('cart', cart); renderCart();
}
function resetSale() { last = []; cart = {}; noBottle = {}; extras = []; save('extras', extras); save('cart', cart); save('noBottle', noBottle); $('cash').value = ''; payBy = 'cash'; split = false; document.body.classList.remove('paying'); renderCart(); }

function addItem(id) {
  if (!hasSale()) $('toast').hidden = true; // next customer has started
  last.push(id); change(id, 1);
  try { navigator.vibrate?.(12); } catch {}
}
$('barBack').onclick = () => { const id = last.pop(); if (id) change(id, -1); };
$('cashClear').onclick = () => { $('cash').value = ''; renderChange(); };
$('cash').onfocus = () => $('cash').select();
const goHome = () => { tab = 'All'; $('search').value = ''; renderGrid(); $('shop').scrollTop = 0; };
// On a laptop: just type to search, Enter adds the first match, Escape clears.
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  if (e.key.length === 1 && /[a-z]/i.test(e.key)) $('search').focus();
});
$('search').onkeydown = e => {
  if (e.key === 'Escape') goHome();
  if (e.key !== 'Enter' || !$('search').value.trim()) return;
  const b = $('grid').querySelector('.item'); if (b) { addItem(b.dataset.id); $('search').select(); }
};
$('grid').onclick = e => {
  const b = e.target.closest('.item'); if (!b) return;
  addItem(b.dataset.id);
  $('lines').lastElementChild?.scrollIntoView({ block: 'nearest' });
};
$('search').oninput = () => { renderGrid(); $('shop').scrollTop = 0; };
$('search').onfocus = () => $('search').select();
for (const c of ['All', ...CATS]) {
  const b = el('button', '', c);
  b.onclick = () => { tab = c; $('search').value = ''; renderGrid(); $('shop').scrollTop = 0; };
  $('tabs').append(b);
}
$('cash').oninput = renderChange;
$('cash').onkeydown = e => { if (e.key === 'Enter' && !$('done').disabled) $('done').click(); };
$('barPay').onclick = () => document.body.classList.add('paying');
$('closeSale').onclick = () => document.body.classList.remove('paying');

// Tapping notes adds them up: R50 then R20 = R70.
for (const n of [5, 10, 20, 50, 100, 200]) {
  const b = el('button', '', 'R' + n);
  b.setAttribute('aria-label', 'Add R' + n + ' cash');
  b.onclick = () => { $('cash').value = (((cents($('cash').value) || 0) + n * 100) / 100).toFixed(2); renderChange(); };
  $('notes').append(b);
}

$('clear').onclick = () => {
  const old = cart, oldB = noBottle, oldX = extras, cash = $('cash').value, oldP = payBy, oldS = split; resetSale();
  toast('Sale cleared', () => { cart = old; extras = oldX; save('extras', extras); noBottle = oldB; save('noBottle', noBottle); $('cash').value = cash; payBy = oldP; split = oldS; save('cart', cart); renderCart(); });
};

$('done').onclick = () => {
  const lines = cartLines(); if (!hasSale()) return;
  const out = cashOut(), oldX = extras;
  const sum = total(), given = cents($('cash').value), old = cart, oldB = noBottle, cash = $('cash').value, oldP = payBy, oldS = split;
  const onCard = out || payBy === 'card' ? true : split ? sum - given : 0; // true: all of it, or the part in cents
  const sale = { id: newId(), t: Date.now(), total: sum, cash: isNaN(given) ? null : given, lines: lines.flatMap(l => [{ name: l.item.name, price: l.item.price, qty: l.qty }, ...(missing(l) ? [{ name: 'Bottle deposit', price: l.item.dep, qty: missing(l) }] : [])]).concat(extras.flatMap(x => x.type !== 'cashback' ? [{ name: svcName(x), price: x.amount + x.fee, qty: 1, face: x.amount }] : [
    { name: SERVICES[x.type], price: x.amount, qty: 1, svc: x.type }, ...(x.fee ? [{ name: SERVICES[x.type] + ' fee', price: x.fee, qty: 1 }] : [])])),
    ...(out ? { out } : {}), ...(onCard ? { card: onCard } : {}) };
  sales.push(sale);
  if (!save('sales', sales)) { sales.pop(); return; }
  queue({ kind: 'sale', id: sale.id, data: sale }); saveOut(); syncNow();
  resetSale(); renderToday();
  goHome();
  toast(out ? 'Give ' + rand(out) + ' cash' : given > sum ? 'Give change ' + rand(given - sum) : onCard === true ? 'Sold ' + rand(sum) + ' on card' : onCard ? 'Sold ' + rand(given) + ' cash, ' + rand(onCard) + ' card' : 'Sold ' + rand(sum), () => {
    dropSale(sale);
    cart = old; extras = oldX; save('extras', extras); noBottle = oldB; save('noBottle', noBottle); $('cash').value = cash; payBy = oldP; split = oldS; save('cart', cart); renderCart(); renderToday();
  }, out || given > sum);
  updateIfIdle();
};

// ---- Sales ----
const todays = () => sales.filter(s => dayKey(s.t) === dayKey(Date.now()));
function renderToday() { $('todayTotal').textContent = rand(todays().reduce((s, x) => s + net(x), 0)); }
const fmtDay = (t, o) => new Date(t).toLocaleDateString('en-ZA', o);
const dayName = t => fmtDay(t, { weekday: 'long', day: 'numeric', month: 'long' });
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const hist = { mode: 'day', at: Date.now(), all: false, open: null, sure: null };

// The start and end of the day, week (from Monday) or month that holds time t, moved by a number of steps.
function period(mode, t, step = 0) {
  const d = new Date(t), y = d.getFullYear(), m = d.getMonth(), n = d.getDate();
  if (mode === 'month') return [new Date(y, m + step, 1), new Date(y, m + step + 1, 1)];
  if (mode === 'week') { const mon = n - (d.getDay() + 6) % 7 + 7 * step; return [new Date(y, m, mon), new Date(y, m, mon + 7)]; }
  return [new Date(y, m, n + step), new Date(y, m, n + step + 1)];
}
const salesIn = ([from, to]) => sales.filter(s => s.t >= from && s.t < to);
const cardPart = s => s.card === true ? s.total : s.card || 0; // how much of a sale was charged on card
const paidBy = s => { const c = cardPart(s); return !c ? 'Cash' : c >= s.total ? 'Card' : 'Cash ' + rand(s.total - c) + ', card ' + rand(c); };
const sumNet = l => l.reduce((s, x) => s + net(x), 0);
function periodName(mode, [from, to]) {
  if (mode === 'month') return fmtDay(from, { month: 'long', year: 'numeric' });
  if (mode === 'day') return dayName(from);
  return fmtDay(from, { day: 'numeric', month: 'short' }) + ' to ' + fmtDay(to - 1, { day: 'numeric', month: 'short' });
}

const GROUPS = ['Drinks', 'Smokes', 'Food', 'Sweets', 'Home', 'Other items', 'Airtime', 'Electricity', 'Vouchers', 'Cashback fees', 'Bottle deposits'];
const serviceOf = l => Object.values(SERVICES).find(n => l.name === n + ' fee' || ((l.svc || l.face != null) && l.name.startsWith(n)));
// Which group one line of a sale belongs to.
function summariseLine(l, cat) {
  const v = serviceOf(l);
  if (v) return v === 'Cashback' ? 'Cashback fees' : v === 'Voucher' ? 'Vouchers' : v;
  return l.name === 'Bottle deposit' ? 'Bottle deposits' : CATS.includes(cat.get(l.name)) ? cat.get(l.name) : 'Other items';
}
// Splits a list of sales into groups that add up exactly to the sales total.
function summarise(list) {
  const cat = new Map(items.map(i => [i.name, i.cat])), groups = {}, sold = {}, cb = { out: 0, fee: 0, card: 0, n: 0 }, pay = { cash: 0, card: 0, machine: 0 };
  for (const s of list) {
    const c = cardPart(s); pay.machine += c; pay.card += c - (s.out || 0); pay.cash += s.total - c; // cash + card = the sales total
    if (s.out) { cb.out += s.out; cb.card += s.total; cb.n++; }
    for (const l of s.lines) {
      if (l.svc === 'cashback') continue;
      const c = l.price * l.qty, g = summariseLine(l, cat);
      if (g === 'Cashback fees') cb.fee += c;
      else if (g !== 'Bottle deposits' && !(serviceOf(l) && l.name.endsWith(' fee'))) { const x = sold[l.name] ??= { q: 0, c: 0 }; x.q += l.qty; x.c += c; }
      groups[g] = (groups[g] || 0) + c;
    }
  }
  return { total: sumNet(list), n: list.length, cb, pay, groups: GROUPS.filter(g => groups[g]).map(g => [g, groups[g]]), sold: Object.entries(sold).sort((a, b) => b[1].q - a[1].q || b[1].c - a[1].c) };
}
// Puts right a sale that was saved with the wrong way of paying.
function setPaid(s, card) {
  const { card: _, ...rest } = s, fixed = card ? { ...rest, cash: null, card: true } : rest, next = sales.map(x => x.id === s.id ? fixed : x);
  if (!save('sales', next)) return;
  sales = next; queue({ kind: 'sale', id: s.id, data: fixed }); saveOut(); syncNow();
}
const saleText = s => s.lines.filter(l => l.name !== 'Cashback fee').map(l => l.svc ? l.name + ' ' + short(l.price) : (l.qty > 1 ? l.qty + ' × ' : '') + l.name).join(', ');

function refreshSales() { const b = $('salesBody'), y = b.scrollTop; renderSales(); b.scrollTop = y; }
function showPeriod(mode, at) { Object.assign(hist, { mode, at, all: false, open: null, sure: null }); renderSales(); $('salesBody').scrollTop = 0; }
function renderSales() {
  const { mode, at } = hist, range = period(mode, at), list = salesIn(range), sum = summarise(list), body = $('salesBody');
  const isNow = Date.now() >= range[0] && Date.now() < range[1], first = sales.length ? sales[0].t : Date.now();
  for (const b of $('histModes').children) b.setAttribute('aria-pressed', b.dataset.mode === mode);
  $('histName').textContent = periodName(mode, range);
  $('histNow').textContent = isNow ? { day: 'Today', week: 'This week', month: 'This month' }[mode] : '';
  $('histPrev').disabled = range[0] <= first; $('histNext').disabled = isNow;
  body.replaceChildren();
  const add = (...n) => body.append(...n), head = t => add(el('h3', '', t));
  const row = (label, small, right) => { const r = el('div', 'rec'), s = el('span', '', label); if (small) s.append(el('small', '', small)); r.append(s, el('b', '', right)); return r; };

  const hero = el('div', 'hero'), prev = period(mode, at, -1), before = salesIn(prev);
  hero.append(el('strong', '', rand(sum.total)), el('span', '', plural(sum.n, 'sale') + (sum.n > 1 ? ', about ' + rand(Math.round(sum.total / sum.n)) + ' each' : '')));
  if (before.length) hero.append(el('small', '', { day: fmtDay(prev[0], { weekday: 'long' }), week: 'Week before', month: fmtDay(prev[0], { month: 'long' }) }[mode] + ': ' + rand(sumNet(before))));
  add(hero);
  if (!list.length) { add(el('p', 'quiet', isNow ? 'No sales yet.' : 'No sales on record.')); $('histFoot').hidden = true; return; }
  $('histFoot').hidden = false;

  head('How customers paid');
  add(row('Cash', '', rand(sum.pay.cash)), row('Card', sum.cb.n ? 'Card machine should show ' + rand(sum.pay.machine) + ', with cashback' : '', rand(sum.pay.card)));
  if (sum.cb.n) add(row('Cash left from sales', 'Cash sales minus the cashback you gave out', (sum.pay.cash < sum.cb.out ? '−' : '') + rand(Math.abs(sum.pay.cash - sum.cb.out))));

  if (mode !== 'day') {
    head('Day by day');
    const days = [];
    for (let d = period('day', range[0]); d[0] < range[1] && d[0] <= Date.now(); d = period('day', d[0], 1)) { const l = salesIn(d); if (l.length || mode === 'week') days.push([d[0], sumNet(l), l.length]); }
    const max = Math.max(...days.map(d => d[1]), 1);
    for (const [d, c, n] of days) {
      const b = el('button', 'dayRow'), bar = el('i'); bar.style.width = Math.max(c / max * 100, c ? 2 : 0) + '%';
      const track = el('span', 'track'); track.append(bar);
      b.append(el('span', '', fmtDay(d, { weekday: 'short', day: 'numeric' })), track, el('b', '', n ? rand(c) : 'No sales'));
      b.setAttribute('aria-label', dayName(d) + ', ' + plural(n, 'sale') + ', ' + rand(c)); b.disabled = !n;
      b.onclick = () => showPeriod('day', +d); add(b);
    }
  }

  head('Where the money came from');
  for (const [g, c] of sum.groups) add(row(g, '', rand(c)));
  if (sum.sold.length) {
    head('What sold');
    for (const [n, x] of hist.all ? sum.sold : sum.sold.slice(0, 5)) { const r = row(n, '', rand(x.c)); r.prepend(el('em', '', x.q)); add(r); }
    if (sum.sold.length > 5) { const b = el('button', 'text more', hist.all ? 'Show fewer' : 'Show all ' + sum.sold.length + ' items'); b.onclick = () => { hist.all = !hist.all; refreshSales(); }; add(b); }
  }
  if (sum.cb.n) {
    head('Cashback');
    add(row('Cash given out', 'The customers\u2019 own money, not in the sales total', rand(sum.cb.out)), row('Fees earned', 'Already in the sales total', rand(sum.cb.fee)), row('Charged on card', 'Full amount of ' + plural(sum.cb.n, 'sale') + ' with cashback', rand(sum.cb.card)));
  }
  if (mode !== 'day') return;

  head('Each sale');
  for (const s of [...list].reverse()) {
    const time = new Date(s.t).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }), open = hist.open === s.id;
    const b = el('button', 'saleRow'); b.setAttribute('aria-expanded', open);
    const what = el('span', '', saleText(s)); if (cardPart(s)) what.append(el('small', '', cardPart(s) >= s.total ? 'Card' : 'Cash and card'));
    b.append(el('time', '', time), what, el('b', '', rand(s.total)));
    b.onclick = () => { hist.open = open ? null : s.id; hist.sure = null; refreshSales(); };
    add(b);
    if (!open) continue;
    const box = el('div', 'saleBox');
    for (const l of s.lines) box.append(row((l.qty > 1 ? l.qty + ' × ' : '') + l.name, l.qty > 1 ? rand(l.price) + ' each' : '', rand(l.price * l.qty)));
    if (s.out) box.append(row('Charged on card', '', rand(s.total)), row('Cash given to customer', '', rand(s.out)));
    else if (cardPart(s)) { if (cardPart(s) < s.total) box.append(row('Paid in cash', '', rand(s.total - cardPart(s)))); box.append(row('Paid on card', '', rand(cardPart(s)))); }
    else if (s.cash != null) box.append(row('Cash received', '', rand(s.cash)), row('Change given', '', rand(s.cash - s.total)));
    const x = el('button', 'text remove', hist.sure === s.id ? 'Tap again to remove it' : 'Remove this sale');
    x.setAttribute('aria-label', x.textContent + ', ' + time);
    x.onclick = () => { if (hist.sure === s.id) { hist.open = hist.sure = null; dropSale(s); renderToday(); } else hist.sure = s.id; refreshSales(); };
    if (!s.out && (!s.card || s.card === true)) { const m = el('button', 'text', s.card ? 'This was cash, not card' : 'This was card, not cash'); m.onclick = () => { setPaid(s, !s.card); refreshSales(); }; box.append(m); }
    box.append(x); add(box);
  }
}
for (const [m, n] of [['day', 'Day'], ['week', 'Week'], ['month', 'Month']]) { const b = el('button', '', n); b.dataset.mode = m; b.onclick = () => showPeriod(m, hist.at); $('histModes').append(b); }
$('histPrev').onclick = () => showPeriod(hist.mode, +period(hist.mode, hist.at, -1)[0]);
$('histNext').onclick = () => showPeriod(hist.mode, Math.min(+period(hist.mode, hist.at, 1)[0], Date.now()));
$('histSend').onclick = async () => {
  const range = period(hist.mode, hist.at), s = summarise(salesIn(range));
  const text = ['Tuck Shop, ' + periodName(hist.mode, range), 'Sales: ' + rand(s.total) + ' (' + plural(s.n, 'sale') + ')', 'Cash: ' + rand(s.pay.cash), 'Card: ' + rand(s.pay.card), '', ...s.groups.map(([g, c]) => g + ': ' + rand(c)),
    ...(s.cb.n ? ['', 'Cashback given out: ' + rand(s.cb.out), 'Charged on card for those sales: ' + rand(s.cb.card)] : []), ...(s.sold.length ? ['', 'Top sellers:', ...s.sold.slice(0, 5).map(([n, x]) => x.q + ' × ' + n)] : [])].join('\n');
  const say = m => { $('histSend').textContent = m; setTimeout(() => { $('histSend').textContent = 'Send summary'; }, 2500); };
  try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); say('Copied, now paste it'); } }
  catch (e) { if (e.name !== 'AbortError') say('Could not send'); }
};
$('openSales').onclick = () => { showPeriod('day', Date.now()); $('salesDlg').showModal(); $('salesBody').scrollTop = 0; };

// ---- Prices ----
let editing = null; // id of the item being edited, or null for a new one
$('fCat').append(...CATS.map(c => new Option(c, c)));

function showView(id, title) {
  for (const v of ['pList', 'pEdit', 'pPaste', 'pBottles', 'pShare', 'pFees', 'pFiles']) $(v).hidden = v !== id;
  $('pTitle').textContent = title;
  $('pBack').hidden = id === 'pList'; $('pClose').hidden = id !== 'pList';
}
const showList = () => { showView('pList', 'Items and prices'); renderCards(); };

function renderCards() {
  const q = $('pSearch').value.trim().toLowerCase();
  const shown = items.filter(i => i.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  $('cards').replaceChildren(...shown.map(i => {
    const b = el('button', 'card'), t = el('span', '', i.name);
    t.append(el('small', '', (i.cat || 'Home') + (i.dep ? ', bottle ' + rand(i.dep) : '')));
    b.setAttribute('aria-label', 'Edit ' + i.name + ', ' + rand(i.price));
    b.append(t, el('b', '', rand(i.price)), el('i', '', 'Edit'));
    b.onclick = () => openEdit(i);
    return b;
  }));
  $('pNone').hidden = shown.length > 0;
  $('pNone').textContent = items.length ? 'No item matches that. Tap Add an item to create it.' : 'No items yet. Tap Add an item to start.';
}

function openEdit(i) {
  editing = i ? i.id : null;
  $('now').hidden = $('fDelete').hidden = !i;
  if (i) { $('nowName').textContent = i.name; $('nowPrice').textContent = 'Now ' + rand(i.price); }
  $('fName').value = i ? i.name : (items.some(x => x.name.toLowerCase().includes($('pSearch').value.trim().toLowerCase())) ? '' : $('pSearch').value.trim());
  $('fPrice').value = i ? (i.price / 100).toFixed(2) : '';
  $('fCat').value = i?.cat || (tab === 'All' ? 'Home' : tab);
  $('fDep').value = i?.dep ? (i.dep / 100).toFixed(2) : '';
  $('fErr').textContent = '';
  showView('pEdit', i ? 'Edit item' : 'Add an item');
  if (i) { $('fPrice').focus(); $('fPrice').select(); } else ($('fName').value ? $('fPrice') : $('fName')).focus();
}

function putItems(next, touched) {
  if (!save('items', next)) return false;
  items = next;
  for (const id of touched) { const i = next.find(x => x.id === id); queue(i ? { kind: 'item', id, data: i } : { kind: 'item', id, deleted: true }); }
  saveOut(); syncNow();
  return true;
}
// Saves a new list straight away and offers Undo.
function saveItems(next, msg) {
  const was = new Map(items.map(i => [i.id, i])), now = new Map(next.map(i => [i.id, i])), cartBefore = { ...cart };
  const touched = [...new Set([...was.keys(), ...now.keys()])].filter(id => JSON.stringify(was.get(id)) !== JSON.stringify(now.get(id)));
  if (!putItems(next, touched)) return false;
  for (const id of Object.keys(cart)) if (!items.some(i => i.id === id)) delete cart[id];
  save('cart', cart); renderGrid();
  pMessage(msg, () => {
    // Put back only what this change touched, so newer changes from other devices stay.
    const cur = new Map(items.map(i => [i.id, i]));
    for (const id of touched) if (was.has(id)) cur.set(id, was.get(id)); else cur.delete(id);
    putItems([...cur.values()], touched); cart = { ...cartBefore, ...cart }; save('cart', cart); renderGrid(); renderCards(); pMessage('Change undone'); });
  return true;
}
let pUndoFn = null;
function pMessage(msg, undo) { pUndoFn = undo || null; $('pMsg').hidden = !msg; $('pMsg').firstElementChild.textContent = msg || ''; $('pUndo').hidden = !undo; }
$('pUndo').onclick = () => pUndoFn && pUndoFn();

function openPrices() { $('pSearch').value = ''; pMessage(''); showList(); $('pricesDlg').showModal(); $('pList').querySelector('.dlgBody').scrollTop = 0; }
$('openPrices').onclick = $('emptyAdd').onclick = openPrices;
$('pSearch').oninput = () => { renderCards(); $('pList').querySelector('.dlgBody').scrollTop = 0; };
$('pSearch').onfocus = () => $('pSearch').select();
$('addItem').onclick = () => openEdit(null);
$('pBack').onclick = showList;

$('pEdit').onsubmit = e => {
  e.preventDefault();
  const name = $('fName').value.trim(), price = cents($('fPrice').value), cat = $('fCat').value;
  const fail = (m, f) => { $('fErr').textContent = m; f.focus(); };
  if (!name) return fail('Enter the item name.', $('fName'));
  if (!(price > 0)) return fail('Enter a price, like 12.50.', $('fPrice'));
  const rawDep = $('fDep').value.trim(), dep = rawDep ? cents(rawDep) : 0;
  if (isNaN(dep)) return fail('Check the bottle deposit, or leave it empty.', $('fDep'));
  if (items.some(i => i.id !== editing && i.name.toLowerCase() === name.toLowerCase())) return fail('You already have an item called ' + name + '.', $('fName'));
  const ok = editing ? saveItems(items.map(i => i.id === editing ? { ...i, name, price, cat, dep } : i), name + ' saved at ' + rand(price))
    : saveItems([...items, { id: newId(), name, price, cat, dep }], name + ' added at ' + rand(price));
  if (ok) { if (!editing) $('pSearch').value = ''; showList(); }
};
$('fDelete').onclick = () => {
  const i = items.find(x => x.id === editing);
  if (i && saveItems(items.filter(x => x !== i), i.name + ' deleted')) showList();
};

function parseLine(s) {
  s = s.trim();
  let m = s.match(/^(.*?)[\s\-–:=,]*(?:\bR)?\s*(\d+(?:[.,]\d{1,2})?)\s*(c?)$/i);
  if (m && m[1].trim()) return { name: m[1].trim(), price: m[3] ? Math.round(parseFloat(m[2].replace(',', '.'))) : cents(m[2]) };
  m = s.match(/^R\s*(\d+(?:[.,]\d{1,2})?)[\s\-–:=,]+(.+)$/i);
  return m ? { name: m[2].trim(), price: cents(m[1]) } : null;
}
// ---- Services ----
let svc = null;
for (const [k, name] of Object.entries(SERVICES)) {
  const b = el('button', '', name); b.onclick = () => openService(k); $('services').append(b);
}
for (const n of [10, 20, 30, 50, 80, 100]) {
  const b = el('button', '', 'R' + n); b.type = 'button'; b.onclick = () => { $('svcAmt').value = n + '.00'; renderService(); }; $('svcQuick').append(b);
}
function openService(k) {
  svc = k; $('svcTitle').textContent = SERVICES[k]; $('svcAmt').value = '';
  $('svcLabel').textContent = k === 'cashback' ? 'Cash the customer wants, in rand' : 'Amount in rand';
  // A price list means one tap per item. Without one, type any amount.
  const list = k === 'cashback' ? [] : feeList(k);
  $('svcFixed').hidden = !list.length;
  for (const id of ['svcAmtBox', 'svcQuick', 'svcSum', 'svcFoot']) $(id).hidden = list.length > 0;
  $('svcFixed').replaceChildren(...list.map(r => {
    const b = el('button', '', short(r.to)); b.type = 'button'; b.append(el('small', '', 'pays ' + short(r.to + r.fee)));
    b.onclick = () => addService({ id: newId(), type: k, amount: r.to, fee: r.fee }); return b;
  }));
  renderService(); $('svcDlg').showModal(); if (!list.length) $('svcAmt').focus();
}
function renderService() {
  const raw = $('svcAmt').value.trim(), a = cents(raw), fee = a > 0 ? feeFor(svc, a) : 0, top = feeList(svc).at(-1), row = (l, v, big) => { const d = el('div', big ? 'big' : ''); d.append(el('span', '', l), el('b', '', v)); return d; };
  let err = '';
  if (svc === 'cashback' && !top) err = 'Set the cashback ranges first: Prices, then Service prices.';
  else if (raw && !(a > 0)) err = 'Enter an amount, like 100.';
  else if (fee === null) err = 'The most you can give is ' + short(top.to) + '.';
  $('svcErr').textContent = err;
  const ok = a > 0 && !err; $('svcAdd').disabled = !ok;
  $('svcSum').replaceChildren(...(ok ? [row(SERVICES[svc], rand(a)), row('Fee', rand(fee)), row(svc === 'cashback' ? 'Charge on card' : 'Customer pays', rand(a + fee), true)] : []));
  return ok ? { id: newId(), type: svc, amount: a, fee } : null;
}
$('svcAmt').oninput = renderService;
$('svcForm').onsubmit = e => { e.preventDefault(); const x = renderService(); if (x) addService(x); };
function addService(x) {
  if (!hasSale()) $('toast').hidden = true;
  const alone = !hasSale(); extras.push(x); save('extras', extras); $('svcDlg').close(); renderCart(); if (alone || x.type === 'cashback') document.body.classList.add('paying'); $('lines').lastElementChild?.scrollIntoView({ block: 'nearest' });
}

function feeRow(box, r) {
  const cb = box.dataset.type === 'cashback';
  const d = el('div', 'fRow'), t = el('input', 'to'), f = el('input', 'fee'), x = el('button', '', '×');
  for (const [i, l, v] of [[t, cb ? 'Up to amount' : 'Amount', r?.to], [f, cb ? 'Fee' : 'Customer pays', r && (cb ? r.fee : r.to + r.fee)]]) { i.inputMode = 'decimal'; i.placeholder = '0'; i.autocomplete = 'off'; i.setAttribute('aria-label', l + ' in rand'); if (v != null) i.value = v % 100 ? (v / 100).toFixed(2) : v / 100; }
  x.type = 'button'; x.setAttribute('aria-label', 'Delete this row'); x.onclick = () => d.remove();
  d.append(el('span', '', cb ? 'Up to R' : 'R'), t, el('span', '', cb ? 'add R' : 'pays R'), f, x); box.append(d); return t;
}
$('openFees').onclick = () => {
  $('feeErr').textContent = '';
  $('feeRows').replaceChildren(...['cashback', 'airtime', 'voucher', 'electricity'].map(k => {
    const s = el('section'), box = el('div'), add = el('button', 'text', k === 'cashback' ? 'Add a range' : 'Add an amount'); s.dataset.type = box.dataset.type = k;
    feeList(k).forEach(r => feeRow(box, r)); add.type = 'button'; add.onclick = () => feeRow(box).focus();
    s.append(el('h3', '', SERVICES[k])); s.append(el('small', '', k === 'cashback' ? 'Each range includes the amount it ends on.' : 'With no amounts here, you type any amount and no fee is added.'));
    s.append(box, add); return s;
  }));
  showView('pFees', 'Service prices'); $('pFees').querySelector('.dlgBody').scrollTop = 0;
};
function putFees(next) { if (!save('fees', next)) return false; fees = next; queue({ kind: 'setting', id: 'fees', data: next }); saveOut(); syncNow(); return true; }
$('feeSave').onclick = () => {
  const next = {};
  for (const s of $('feeRows').children) {
    const l = [];
    for (const r of s.querySelectorAll('.fRow')) {
      const t = r.querySelector('.to'), f = r.querySelector('.fee');
      if (!t.value.trim() && !f.value.trim()) continue;
      const to = cents(t.value), v = cents(f.value), fee = s.dataset.type === 'cashback' ? v : v - to, bad = !(to > 0) ? t : isNaN(v) ? f : null;
      if (bad) { $('feeErr').textContent = SERVICES[s.dataset.type] + ': fill in both amounts in each row.'; bad.focus(); return; }
      if (fee < 0) { $('feeErr').textContent = svcName({ type: s.dataset.type, amount: to }) + ' is priced below its own value.'; f.focus(); return; }
      if (l.some(x => x.to === to)) { $('feeErr').textContent = SERVICES[s.dataset.type] + ': ' + short(to) + ' is there twice.'; t.focus(); return; }
      l.push({ to, fee });
    }
    next[s.dataset.type] = l.sort((a, b) => a.to - b.to);
  }
  const before = fees;
  if (putFees(next)) { showList(); pMessage('Service prices saved', () => { putFees(before || startFees()); pMessage('Change undone'); }); }
};

// ---- Bottle deposits ----
$('openBottles').onclick = () => {
  const set = items.filter(i => i.dep), first = !set.length;
  $('bAll').value = ((set.length ? set[0].dep : BOTTLE_DEPOSIT) / 100).toFixed(2); $('bErr').textContent = '';
  $('bRows').replaceChildren(...items.filter(i => i.cat === 'Drinks' || i.dep).sort((a, b) => a.name.localeCompare(b.name)).map(i => {
    const r = el('div', 'bRow'), l = el('label'), c = el('input'), p = el('input', 'bAmt');
    c.type = 'checkbox'; c.checked = first ? LIKELY_BOTTLES.includes(i.name) : !!i.dep; r.dataset.id = i.id;
    p.inputMode = 'decimal'; p.placeholder = '0.00'; p.setAttribute('aria-label', 'Deposit for ' + i.name);
    p.value = i.dep ? (i.dep / 100).toFixed(2) : c.checked ? $('bAll').value : ''; p.hidden = !c.checked;
    c.onchange = () => { p.hidden = !c.checked; p.value = c.checked ? $('bAll').value : ''; };
    l.append(c, el('span', '', i.name)); r.append(l, p); return r;
  }));
  showView('pBottles', 'Bottle deposits');
  $('pBottles').querySelector('.dlgBody').scrollTop = 0;
};
$('bAll').oninput = () => { $('bErr').textContent = ''; for (const r of $('bRows').children) if (r.querySelector('[type=checkbox]').checked) r.querySelector('.bAmt').value = $('bAll').value; };
$('bSave').onclick = () => {
  const deps = {};
  for (const r of $('bRows').children) {
    if (!r.querySelector('[type=checkbox]').checked) { deps[r.dataset.id] = 0; continue; }
    const p = r.querySelector('.bAmt'), v = cents(p.value);
    if (!(v > 0)) { const f = $('bAll').value.trim() ? p : $('bAll'); $('bErr').textContent = 'Enter the deposit amount for each ticked drink.'; f.focus(); return; }
    deps[r.dataset.id] = v;
  }
  const n = Object.values(deps).filter(Boolean).length;
  if (saveItems(items.map(i => i.id in deps ? { ...i, dep: deps[i.id] } : i), n ? 'Bottle deposit set on ' + n + (n === 1 ? ' drink' : ' drinks') : 'Bottle deposits turned off')) showList();
};

$('openPaste').onclick = () => { $('paste').value = ''; $('pasteErr').textContent = ''; showView('pPaste', 'Paste a list'); };
$('readPaste').onclick = () => {
  const bad = [], next = items.map(i => ({ ...i })); let added = 0, changed = 0;
  for (const line of $('paste').value.split('\n')) {
    if (!line.trim()) continue;
    const p = parseLine(line); if (!p || !(p.price > 0)) { bad.push(line.trim()); continue; }
    const same = next.find(i => i.name.toLowerCase() === p.name.toLowerCase());
    if (same) { if (same.price !== p.price) { same.price = p.price; changed++; } } else { next.push({ id: newId(), ...p, cat: 'Home' }); added++; }
  }
  if (bad.length) { $('pasteErr').textContent = 'Nothing saved yet. No price found on: ' + bad.join(', '); return; }
  if (!added && !changed) { $('pasteErr').textContent = $('paste').value.trim() ? 'Those prices are already in your list.' : 'Paste your list first.'; return; }
  if (saveItems(next, added + ' added, ' + changed + (changed === 1 ? ' price' : ' prices') + ' changed')) showList();
};
$('copyList').onclick = async () => {
  const t = items.map(i => i.name + ' ' + (i.price / 100).toFixed(2)).join('\n');
  try { await navigator.clipboard.writeText(t); $('pasteErr').textContent = 'List copied.'; }
  catch { $('paste').value = t; $('paste').select(); $('pasteErr').textContent = 'Copy the list from the box above.'; }
};

document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderToday(); });
renderGrid(); renderToday();
setInterval(() => { renderToday(); if (sellers.day !== dayKey(Date.now()) && !hasSale() && !$('search').value) renderGrid(); updateIfIdle(); }, 20000); // the day rolls over at midnight even if the till stays open
// New versions download in the background and switch over only between customers.
let updateReady = false;
function updateIfIdle() {
  if (updateReady && !hasSale() && !$('cash').value && !$('search').value && $('toast').hidden && !document.querySelector('dialog[open]')) { updateReady = false; location.reload(); }
}
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { updateReady = true; updateIfIdle(); } });
  const check = () => navigator.serviceWorker.getRegistration().then(r => r?.update()).catch(() => {});
  check(); setInterval(check, 30 * 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}

// ---- Working without internet ----
// The till only opens without internet once the whole app is saved on the device. Until then it says so and keeps trying.
const asApp = matchMedia('(display-mode: standalone)').matches || !!navigator.standalone;
const canSave = 'serviceWorker' in navigator && 'caches' in window && !/; wv\)|FBAN|FBAV|Instagram/.test(navigator.userAgent);
let offlineOk = null, wasWaiting = false, installAsk = null;
async function checkSaved() {
  let ok = false;
  if (canSave) try {
    const r = await navigator.serviceWorker.getRegistration();
    ok = !!(r?.active && await caches.match('./'));
    if (!ok && !r?.installing && !r?.waiting) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  } catch { /* counts as not saved */ }
  offlineOk = ok; showStrip();
  if (!ok && canSave) setTimeout(checkSaved, wasWaiting ? 4000 : 1500);
}
function showStrip() {
  if (offlineOk === null) return;
  $('offState').textContent = offlineOk ? 'Saved on this device. Opens without internet.' : 'Not saved for use without internet yet.';
  $('offState').className = offlineOk ? '' : 'wait';
  const s = $('strip'), offer = offlineOk && installAsk && !asApp && !load('noInstall', false);
  let msg = '';
  if (!canSave) msg = 'To use the till without internet, open this page in Chrome or Safari.';
  else if (!offlineOk) { if (wasWaiting) msg = navigator.onLine ? 'Keep the till open. Saving it so it works without internet.' : 'Not saved yet. Connect to the internet once so the till can work without it.'; else wasWaiting = true; }
  else if (wasWaiting === 'shown') msg = 'Ready. The till now works without internet.' + (offer ? ' Add it to your home screen?' : '');
  else if (offer) msg = 'Add the till to your home screen, so it is easy to open without internet.';
  if (msg && !offlineOk) wasWaiting = 'shown';
  $('stripMsg').textContent = msg; s.hidden = !msg; s.classList.toggle('good', !!offlineOk);
  $('stripYes').hidden = !offer; $('stripNo').hidden = !offlineOk; $('stripNo').textContent = offer ? 'Not now' : 'OK';
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installAsk = e; showStrip(); });
addEventListener('appinstalled', () => { installAsk = null; wasWaiting = false; showStrip(); });
$('stripNo').onclick = () => { if (installAsk) save('noInstall', true); wasWaiting = false; showStrip(); };
$('stripYes').onclick = async () => { const e = installAsk; installAsk = null; wasWaiting = false; showStrip(); try { await e.prompt(); } catch { /* closed */ } };
addEventListener('online', () => { if (!offlineOk) checkSaved(); }); addEventListener('offline', showStrip);
checkSaved();
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
