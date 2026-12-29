'use strict';
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const rand = c => 'R' + (c / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ' ');
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('till.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('till.' + k, JSON.stringify(v)); return true; } catch { toast('Could not save. This browser is blocking storage.'); return false; } };
const cents = s => { s = String(s).trim().replace(/^R\s*/i, '').replace(/\s/g, '').replace(',', '.'); return /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(s) ? Math.round(parseFloat(s) * 100) : NaN; };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// How this shop is set up: its name, icon, colours, categories, services and who may change prices.
let look = load('look', {}), flags = load('flags', {}); // flags: sales the sellers reported as mistakes
const BASE_CATS = ['Drinks', 'Smokes', 'Food', 'Sweets', 'Home'];
let CATS = look.cats?.length ? look.cats : BASE_CATS;
const canOwe = () => !look.noOwe; // customers may take now and pay later, see owe.js
const lastCat = () => CATS.at(-1); // where items without a category go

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
const startFees = () => Object.fromEntries(Object.entries(window.DEFAULT_SERVICES || {}).map(([k, v]) => [k, v.map(([to, x]) => ({ to: Math.round(to * 100), fee: Math.round((isRange(k) ? x : x - to) * 100) }))]));
let fees = load('fees', null);             // type -> [{to, fee}] in cents, lowest first. Cashback: up to 'to'. Others: exactly 'to'.
if (!load('priceList', false)) { if (fees) { fees = null; save('fees', null); } save('priceList', true); } // trial fees make way for the shop's own list
const short = c => c % 100 ? rand(c) : rand(c).slice(0, -3);
const isRange = k => k === 'cashback' || k === 'card', feeName = k => k === 'card' ? 'Card payments' : SERVICES[k]; // ranges: 'up to this amount', and the fee is typed by itself
const svcName = x => SERVICES[x.type] + ' ' + short(x.amount);
const feeList = type => (fees || startFees())[type] || (type === 'card' ? startFees().card : null) || [];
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

const cartLines = () => Object.entries(cart).map(([id, qty]) => ({ item: items.find(i => i.id === id), qty })).filter(l => l.item);
const missing = l => l.item.dep ? Math.min(noBottle[l.item.id] || 0, l.qty) : 0;
const total = () => cartLines().reduce((s, l) => s + l.item.price * l.qty + (l.item.dep || 0) * missing(l), 0) + extras.reduce((s, x) => s + x.amount + x.fee, 0);
const dayKey = t => new Date(t).toDateString();

function toast(msg, undo, big, word) {
  clearTimeout(toastTimer); undoFn = undo || null; (document.querySelector('dialog[open]') || document.body).append($('toast')); // on top of an open screen
  $('toastMsg').textContent = msg; $('undo').hidden = !undo; $('undo').textContent = word || 'Undo'; $('toast').classList.toggle('bigToast', !!big); $('toast').hidden = false;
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
let payBy = 'cash', split = false, who = null; // split: false, or where the rest goes: 'card' or 'owe'. who: the customer whose account it goes on
const pickWho = then => openOwe(true, id => { who = id; if (then) then(); renderChange(); });
const setPayBy = p => { payBy = p; split = false; $('cash').value = ''; renderChange(); if (p === 'owe' && !who) pickWho(); };
for (const b of $('payBy').children) b.onclick = () => setPayBy(b.dataset.pay);
$('split').onclick = () => { split = 'card'; renderChange(); };
$('splitOwe').onclick = () => { if (who) { split = 'owe'; renderChange(); } else pickWho(() => { split = 'owe'; }); };
$('owePick').onclick = () => pickWho();

// The shop's own charge for paying by card, when it is switched on. Above the top range it starts again: with R6 for R100, R250 is R6 + R6 + the charge for R50.
function cardFeeFor(amount) {
  const l = feeList('card'), top = l.at(-1);
  if (!fees?.cardOn || !top || !(amount > 0)) return 0;
  const full = Math.floor(amount / top.to), rest = amount - full * top.to;
  return full * top.fee + (rest > 0 ? l.find(r => rest <= r.to).fee : 0);
}
const cashbackPart = () => extras.reduce((s, x) => s + (x.type === 'cashback' ? x.amount + x.fee : 0), 0); // has its own fee already
function showOwing(owed) {
  $('owePick').textContent = who ? whoName(who) + ' (change)' : 'Choose the customer';
  const was = who ? balances()[who] || 0 : 0; $('oweWas').hidden = !(who && was > 0); $('oweOld').textContent = rand(was); $('oweNew').parentElement.hidden = !who; $('oweNew').textContent = rand(Math.max(0, was + owed));
}

function renderChange() {
  const out = cashOut(), card = out > 0 || payBy === 'card', owing = !card && payBy === 'owe';
  $('payBy').hidden = out > 0;
  for (const b of $('payBy').children) b.setAttribute('aria-pressed', b.dataset.pay === payBy);
  for (const id of ['cashRow', 'notes', 'changeRow']) $(id).hidden = card || owing;
  $('cardNote').hidden = !card; $('cardGiveRow').hidden = !out; $('splits').hidden = $('oweNote').hidden = $('cardFeeRow').hidden = true;
  $('done').textContent = card ? 'Card approved, next customer' : 'Done, next customer';
  if (owing) { $('cash').value = ''; split = false; $('oweNote').hidden = false; showOwing(total()); $('done').textContent = who ? 'Put it on ' + whoName(who) + '’s account' : 'Choose the customer first'; $('done').disabled = !hasSale() || !who; return; }
  if (card) { $('cash').value = ''; split = false; const fee = cardFeeFor(total() - cashbackPart()); $('cardFeeRow').hidden = !fee; $('cardFee').textContent = rand(fee); $('cardCharge').textContent = rand(total() + fee); $('cardGive').textContent = rand(out); $('done').disabled = !hasSale(); return; }
  const raw = $('cash').value.trim(), sum = total(), given = cents(raw);
  const bad = raw && isNaN(given), diff = raw && !bad ? given - sum : 0;
  if (!(given > 0 && diff < 0)) split = false;
  $('changeRow').classList.toggle('short', !!bad || (diff < 0 && !split));
  $('changeLabel').textContent = bad ? 'Check the cash amount' : split === 'card' ? 'Charge on card' : split ? 'Goes on their account' : diff < 0 ? 'Still short' : 'Change';
  const fee = split === 'card' ? cardFeeFor(-diff) : 0; $('change').textContent = bad ? '' : rand(Math.abs(diff) + fee);
  $('cardNote').hidden = !fee; if (fee) { $('cardFeeRow').hidden = false; $('cardFee').textContent = rand(fee); $('cardCharge').textContent = rand(fee - diff); }
  $('cashClear').hidden = !raw;
  $('splits').hidden = !(given > 0 && diff < 0) || !!split; $('split').textContent = 'Other ' + rand(-diff) + ' on card'; $('splitOwe').textContent = 'Other ' + rand(-diff) + ' owing'; $('splitOwe').hidden = !canOwe(); $('splits').classList.toggle('one', !canOwe());
  if (split === 'owe') { $('oweNote').hidden = false; showOwing(-diff); }
  if (split) $('done').textContent = split === 'card' ? 'Card approved, next customer' : 'Put it on ' + whoName(who) + '’s account';
  $('done').disabled = !hasSale() || !!bad || (diff < 0 && !split);
}

function change(id, d) {
  const n = (cart[id] || 0) + d;
  if (n > 0) cart[id] = n; else delete cart[id];
  if (noBottle[id] > n) { if (n > 0) noBottle[id] = n; else delete noBottle[id]; save('noBottle', noBottle); }
  save('cart', cart); renderCart();
}
function resetSale() { last = []; cart = {}; noBottle = {}; extras = []; save('extras', extras); save('cart', cart); save('noBottle', noBottle); $('cash').value = ''; payBy = 'cash'; split = false; who = null; document.body.classList.remove('paying'); renderCart(); }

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
function buildTabs() {
  if (tab !== 'All' && !CATS.includes(tab)) tab = 'All';
  const n = CATS.length + 1; $('tabs').style.gridTemplateColumns = 'repeat(' + (n > 6 ? Math.ceil(n / 2) : n) + ', auto)';
  $('tabs').replaceChildren(...['All', ...CATS].map(c => {
    const b = el('button', '', c); b.setAttribute('aria-pressed', c === tab);
    b.onclick = () => { tab = c; $('search').value = ''; renderGrid(); $('shop').scrollTop = 0; };
    return b;
  }));
  $('fCat').replaceChildren(...CATS.map(c => new Option(c, c)));
  for (const b of $('services').children) b.hidden = !!look.svc && !look.svc.includes(b.dataset.svc);
  const shown = [...$('services').children].filter(b => !b.hidden).length; $('services').hidden = !shown; $('services').style.gridTemplateColumns = 'repeat(' + (shown || 1) + ', auto)';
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
  const old = cart, oldB = noBottle, oldX = extras, cash = $('cash').value, oldP = payBy, oldS = split, oldW = who; resetSale();
  toast('Sale cleared', () => { cart = old; extras = oldX; save('extras', extras); noBottle = oldB; save('noBottle', noBottle); $('cash').value = cash; payBy = oldP; split = oldS; who = oldW; save('cart', cart); renderCart(); });
};

$('done').onclick = () => {
  const lines = cartLines(); if (!hasSale()) return;
  const out = cashOut(), oldX = extras;
  const goods = total(), given = cents($('cash').value), old = cart, oldB = noBottle, cash = $('cash').value, oldP = payBy, oldS = split, oldW = who, allCard = out || payBy === 'card';
  const fee = allCard ? cardFeeFor(goods - cashbackPart()) : split === 'card' ? cardFeeFor(goods - given) : 0, sum = goods + fee;
  const onCard = allCard ? true : split === 'card' ? sum - given : 0; // true: all of it, or the part in cents
  const owe = allCard ? 0 : payBy === 'owe' ? sum : split === 'owe' ? sum - given : 0; if (owe && !who) return;
  const sale = { id: newId(), t: Date.now(), total: sum, cash: isNaN(given) ? null : given, lines: lines.flatMap(l => [{ name: l.item.name, price: l.item.price, qty: l.qty }, ...(missing(l) ? [{ name: 'Bottle deposit', price: l.item.dep, qty: missing(l) }] : [])]).concat(extras.flatMap(x => x.type !== 'cashback' ? [{ name: svcName(x), price: x.amount + x.fee, qty: 1, face: x.amount }] : [
    { name: SERVICES[x.type], price: x.amount, qty: 1, svc: x.type }, ...(x.fee ? [{ name: SERVICES[x.type] + ' fee', price: x.fee, qty: 1 }] : [])])).concat(fee ? [{ name: 'Card charge', price: fee, qty: 1 }] : []),
    ...(owe ? { owe, who, whoName: whoName(who) } : {}), ...(out ? { out } : {}), ...(onCard ? { card: onCard } : {}) };
  sales.push(sale);
  if (!save('sales', sales)) { sales.pop(); return; }
  queue({ kind: 'sale', id: sale.id, data: sale }); saveOut(); syncNow();
  resetSale(); renderToday();
  goHome();
  toast(owe ? rand(owe) + ' on ' + whoName(oldW) + '’s account' : out ? 'Give ' + rand(out) + ' cash' : given > sum ? 'Give change ' + rand(given - sum) : onCard === true ? 'Sold ' + rand(sum) + ' on card' : onCard ? 'Sold ' + rand(given) + ' cash, ' + rand(onCard) + ' card' : 'Sold ' + rand(sum), () => {
    if (onlyAdmin()) reportSale(sale); else dropSale(sale); // on a shared till only the admin removes sales
    cart = old; extras = oldX; save('extras', extras); noBottle = oldB; save('noBottle', noBottle); $('cash').value = cash; payBy = oldP; split = oldS; who = oldW; save('cart', cart); renderCart(); renderToday();
    if (onlyAdmin()) toast('Reported to the admin. Now ring it up correctly.');
  }, out || (!owe && given > sum), onlyAdmin() ? 'Mistake' : '');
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
// Devices keep about two months of sales. Older ones are read from the shop's shared copy when someone looks back.
const KEEP_DAYS = 62;
let older = new Map(), olderFrom = null, firstSale = load('firstSale', null), olderBusy = false, olderFailed = false;
const keptFrom = () => Date.now() - KEEP_DAYS * 86400000;
const allSales = () => older.size ? [...new Map([...older, ...sales.map(s => [s.id, s])]).values()].sort((a, b) => a.t - b.t) : sales;
const salesIn = ([from, to]) => allSales().filter(s => s.t >= from && s.t < to);
async function loadOlder(from) {
  if (!shop || olderBusy || (olderFrom !== null && from >= olderFrom) || (firstSale !== null && olderFrom !== null && olderFrom <= firstSale)) return true;
  olderBusy = true; olderFailed = false;
  try {
    const r = await rpc('till_history', { p_code: shop.code, p_from: from, p_to: olderFrom ?? Math.ceil(keptFrom() + 86400000) });
    for (const s of r.rows) older.set(s.id, s);
    olderFrom = from; firstSale = r.first; save('firstSale', firstSale);
  } catch { olderFailed = true; }
  olderBusy = false; return !olderFailed;
}

const cardPart = s => s.card === true ? s.total : s.card || 0; // how much of a sale was charged on card
const paidBy = s => { if (s.paid) return s.card ? 'Card' : 'Cash'; const c = cardPart(s), o = s.owe || 0, m = s.total - c - o, parts = [m && ['Cash', m], c && ['Card', c], o && ['Owing', o]].filter(Boolean); return parts.length < 2 ? parts[0]?.[0] || 'Cash' : parts.map(([n, v], i) => (i ? n.toLowerCase() : n) + ' ' + rand(v)).join(', '); };
const sumNet = l => l.reduce((s, x) => s + net(x), 0);
function periodName(mode, [from, to]) {
  if (mode === 'month') return fmtDay(from, { month: 'long', year: 'numeric' });
  if (mode === 'day') return dayName(from);
  return fmtDay(from, { day: 'numeric', month: 'short' }) + ' to ' + fmtDay(to - 1, { day: 'numeric', month: 'short' });
}

const groupNames = () => [...CATS, 'Other items', 'Airtime', 'Electricity', 'Vouchers', 'Cashback fees', 'Card charges', 'Bottle deposits'];
const serviceOf = l => Object.values(SERVICES).find(n => l.name === n + ' fee' || ((l.svc || l.face != null) && l.name.startsWith(n)));
// Which group one line of a sale belongs to.
function summariseLine(l, cat) {
  const v = serviceOf(l);
  if (v) return v === 'Cashback' ? 'Cashback fees' : v === 'Voucher' ? 'Vouchers' : v;
  return l.name === 'Card charge' ? 'Card charges' : l.name === 'Bottle deposit' ? 'Bottle deposits' : CATS.includes(cat.get(l.name)) ? cat.get(l.name) : 'Other items';
}
// Splits a list of sales into groups that add up exactly to the sales total.
function summarise(list) {
  const cat = new Map(items.map(i => [i.name, i.cat])), groups = {}, sold = {}, cb = { out: 0, fee: 0, card: 0, n: 0 }, pay = { cash: 0, card: 0, machine: 0, owe: 0, backCash: 0, backCard: 0 }; let n = 0;
  for (const s of list) {
    if (s.paid) { if (s.card) { pay.backCard += s.paid; pay.machine += s.paid; } else pay.backCash += s.paid; continue; } // old debt coming in, not a new sale
    const c = cardPart(s), o = s.owe || 0; n++; pay.machine += c; pay.card += c - (s.out || 0); pay.owe += o; pay.cash += s.total - c - o; // cash + card + owing = the sales total
    if (s.out) { cb.out += s.out; cb.card += s.total; cb.n++; }
    for (const l of s.lines) {
      if (l.svc === 'cashback') continue;
      const c = l.price * l.qty, g = summariseLine(l, cat);
      if (g === 'Cashback fees') cb.fee += c;
      else if (g !== 'Bottle deposits' && g !== 'Card charges' && !(serviceOf(l) && l.name.endsWith(' fee'))) { const x = sold[l.name] ??= { q: 0, c: 0 }; x.q += l.qty; x.c += c; }
      groups[g] = (groups[g] || 0) + c;
    }
  }
  return { total: sumNet(list), n, cb, pay, groups: groupNames().filter(g => groups[g]).map(g => [g, groups[g]]), sold: Object.entries(sold).sort((a, b) => b[1].q - a[1].q || b[1].c - a[1].c) };
}
// Puts right a sale that was saved with the wrong way of paying.
async function setPaid(s, card) {
  const { card: _, ...rest } = s, charge = card ? 0 : s.lines.filter(l => l.name === 'Card charge').reduce((n, l) => n + l.price, 0); // no card, so no card charge
  const fixed = card ? { ...rest, cash: null, card: true } : { ...rest, total: s.total - charge, lines: s.lines.filter(l => l.name !== 'Card charge') }, next = sales.map(x => x.id === s.id ? fixed : x);
  if (onlyAdmin()) return adminSave([{ kind: 'sale', id: s.id, data: fixed }]);
  if (!save('sales', next)) return;
  sales = next; queue({ kind: 'sale', id: s.id, data: fixed }); saveOut(); syncNow();
}
const saleText = s => s.lines.filter(l => l.name !== 'Cashback fee' && l.name !== 'Card charge').map(l => l.svc ? l.name + ' ' + short(l.price) : (l.qty > 1 ? l.qty + ' × ' : '') + l.name).join(', ');

function refreshSales() { const b = $('salesBody'), y = b.scrollTop; renderSales(); b.scrollTop = y; }
function showPeriod(mode, at) { Object.assign(hist, { mode, at, all: false, open: null, sure: null }); renderSales(); $('salesBody').scrollTop = 0; }
function renderSales() {
  const { mode, at } = hist, range = period(mode, at), list = salesIn(range), sum = summarise(list), body = $('salesBody');
  const isNow = Date.now() >= range[0] && Date.now() < range[1], first = Math.min(sales.length ? sales[0].t : Date.now(), firstSale ?? Infinity);
  const back = period(mode, at, -1)[0]; // this view also compares with the period before
  if (shop && +back < keptFrom() && !olderFailed && (olderFrom === null || +back < olderFrom) && !(olderFrom !== null && firstSale !== null && olderFrom <= firstSale)) loadOlder(+back).then(() => { if ($('salesDlg').open) refreshSales(); });
  for (const b of $('histModes').children) if (b.dataset.mode) b.setAttribute('aria-pressed', b.dataset.mode === mode);
  $('openOwe').hidden = !canOwe() && !sales.some(s => s.who); $('histModes').style.gridTemplateColumns = 'repeat(' + ($('openOwe').hidden ? 3 : 4) + ', 1fr)';
  $('histName').textContent = periodName(mode, range);
  $('histNow').textContent = isNow ? { day: 'Today', week: 'This week', month: 'This month' }[mode] : '';
  $('histPrev').disabled = range[0] <= first; $('histNext').disabled = isNow;
  body.replaceChildren();
  if (olderBusy || (olderFailed && +range[0] < keptFrom())) body.append(el('p', 'quiet', olderBusy ? 'Getting older sales…' : 'Older sales need internet. Connect and open this again.'));
  const add = (...n) => body.append(...n), head = t => add(el('h3', '', t));
  const row = (label, small, right) => { const r = el('div', 'rec'), s = el('span', '', label); if (small) s.append(el('small', '', small)); r.append(s, el('b', '', right)); return r; };

  const hero = el('div', 'hero'), prev = period(mode, at, -1), before = salesIn(prev).filter(s => !s.paid);
  hero.append(el('strong', '', rand(sum.total)), el('span', '', plural(sum.n, 'sale') + (sum.n > 1 ? ', about ' + rand(Math.round(sum.total / sum.n)) + ' each' : '')));
  if (before.length) hero.append(el('small', '', { day: fmtDay(prev[0], { weekday: 'long' }), week: 'Week before', month: fmtDay(prev[0], { month: 'long' }) }[mode] + ': ' + rand(sumNet(before))));
  add(hero);
  if (!list.length) { add(el('p', 'quiet', isNow ? 'No sales yet.' : 'No sales on record.')); $('histFoot').hidden = true; return; }
  $('histFoot').hidden = false;

  head('How customers paid');
  add(row('Cash', '', rand(sum.pay.cash)), row('Card', sum.pay.machine !== sum.pay.card ? 'Card machine should show ' + rand(sum.pay.machine) : '', rand(sum.pay.card)));
  if (sum.pay.owe) add(row('Owing', 'Taken now, to be paid later', rand(sum.pay.owe)));
  const debts = sum.pay.backCash + sum.pay.backCard, left = sum.pay.cash + sum.pay.backCash - sum.cb.out;
  if (debts) { head('Old debts paid back'); add(row('Paid back', 'Not in the sales total: it was counted when they took the items' + (sum.pay.backCard ? '. ' + rand(sum.pay.backCard) + ' was on card' : ''), rand(debts))); }
  if (sum.cb.n || sum.pay.backCash) { head('Cash to expect'); add(row('Cash from these sales', 'Cash sales' + (sum.pay.backCash ? ', plus debts paid in cash' : '') + (sum.cb.n ? ', minus cashback given out' : ''), (left < 0 ? '−' : '') + rand(Math.abs(left)))); }

  if (mode !== 'day') {
    head('Day by day');
    const days = [];
    for (let d = period('day', range[0]); d[0] < range[1] && d[0] <= Date.now(); d = period('day', d[0], 1)) { const l = salesIn(d); if (l.length || mode === 'week') days.push([d[0], sumNet(l), l.filter(s => !s.paid).length]); }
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
    const what = el('span', '', s.paid ? whoName(s.who) + ' paid back' : saleText(s)); if (s.paid) what.append(el('small', '', s.card ? 'Card' : 'Cash')); else if (s.owe) what.append(el('small', '', (s.owe < s.total ? 'Part cash, rest owing: ' : 'Owing: ') + whoName(s.who))); else if (cardPart(s)) what.append(el('small', '', cardPart(s) >= s.total ? 'Card' : 'Cash and card'));
    if (flags[s.id]) what.append(el('small', 'flag', 'Reported as a mistake'));
    b.append(el('time', '', time), what, el('b', '', rand(s.paid || s.total)));
    b.onclick = () => { hist.open = open ? null : s.id; hist.sure = null; refreshSales(); };
    add(b);
    if (!open) continue;
    const box = el('div', 'saleBox');
    for (const l of s.lines) box.append(row((l.qty > 1 ? l.qty + ' × ' : '') + l.name, l.qty > 1 ? rand(l.price) + ' each' : '', rand(l.price * l.qty)));
    if (s.paid) box.append(row('Paid towards what they owe', '', rand(s.paid)));
    else if (s.owe) { if (s.owe < s.total) box.append(row('Paid in cash', '', rand(s.total - s.owe))); box.append(row('On ' + whoName(s.who) + '’s account', '', rand(s.owe))); }
    else if (s.out) box.append(row('Charged on card', '', rand(s.total)), row('Cash given to customer', '', rand(s.out)));
    else if (cardPart(s)) { if (cardPart(s) < s.total) box.append(row('Paid in cash', '', rand(s.total - cardPart(s)))); box.append(row('Paid on card', '', rand(cardPart(s)))); }
    else if (s.cash != null) box.append(row('Cash received', '', rand(s.cash)), row('Change given', '', rand(s.cash - s.total)));
    const x = el('button', 'text remove', hist.sure === s.id ? 'Tap again to remove it' : s.paid ? 'Remove this payment' : 'Remove this sale');
    x.setAttribute('aria-label', x.textContent + ', ' + time);
    x.onclick = async () => { if (hist.sure === s.id) { x.disabled = true; hist.open = hist.sure = null; if (onlyAdmin()) await adminRemove(s); else dropSale(s); renderToday(); } else hist.sure = s.id; refreshSales(); };
    if (onlyAdmin() && !adminToken) {
      if (flags[s.id]) box.append(el('p', 'quiet', 'The admin has been told about this sale.'));
      else { const m = el('button', 'text remove', 'Report a mistake'); m.onclick = () => { reportSale(s); refreshSales(); }; box.append(m); }
      add(box); continue;
    }
    if (!s.out && !s.owe && !s.paid && (!s.card || s.card === true)) { const m = el('button', 'text', s.card ? 'This was cash, not card' : 'This was card, not cash'); m.onclick = async () => { m.disabled = true; await setPaid(s, !s.card); refreshSales(); }; box.append(m); }
    box.append(x); add(box);
  }
}
for (const [m, n] of [['day', 'Day'], ['week', 'Week'], ['month', 'Month']]) { const b = el('button', '', n); b.dataset.mode = m; b.onclick = () => showPeriod(m, hist.at); $('histModes').append(b); }
{ const b = el('button', '', 'Owings'); b.id = 'openOwe'; b.onclick = () => { $('salesDlg').close(); openOwe(false); }; $('histModes').append(b); }
$('histPrev').onclick = () => showPeriod(hist.mode, +period(hist.mode, hist.at, -1)[0]);
$('histNext').onclick = () => showPeriod(hist.mode, Math.min(+period(hist.mode, hist.at, 1)[0], Date.now()));
$('histSend').onclick = async () => {
  const range = period(hist.mode, hist.at), s = summarise(salesIn(range));
  const text = [shopName() + ', ' + periodName(hist.mode, range), 'Sales: ' + rand(s.total) + ' (' + plural(s.n, 'sale') + ')', 'Cash: ' + rand(s.pay.cash), 'Card: ' + rand(s.pay.card), ...(s.pay.owe ? ['Owing: ' + rand(s.pay.owe)] : []), ...(s.pay.backCash + s.pay.backCard ? ['Old debts paid back: ' + rand(s.pay.backCash + s.pay.backCard)] : []), '', ...s.groups.map(([g, c]) => g + ': ' + rand(c)),
    ...(s.cb.n ? ['', 'Cashback given out: ' + rand(s.cb.out), 'Charged on card for those sales: ' + rand(s.cb.card)] : []), ...(s.sold.length ? ['', 'Top sellers:', ...s.sold.slice(0, 5).map(([n, x]) => x.q + ' × ' + n)] : [])].join('\n');
  const say = m => { $('histSend').textContent = m; setTimeout(() => { $('histSend').textContent = 'Send summary'; }, 2500); };
  try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); say('Copied, now paste it'); } }
  catch (e) { if (e.name !== 'AbortError') say('Could not send'); }
};
$('openSales').onclick = () => { olderFailed = false; showPeriod('day', Date.now()); $('salesDlg').showModal(); $('salesBody').scrollTop = 0;
  if (shop && olderFrom === null) loadOlder(Math.floor(keptFrom())).then(() => { if ($('salesDlg').open) refreshSales(); }); // also finds out how far back the history goes
};

// ---- Prices ----
let editing = null; // id of the item being edited, or null for a new one

function showView(id, title) {
  for (const v of ['pList', 'pEdit', 'pPaste', 'pBottles', 'pShare', 'pFees', 'pFiles']) $(v).hidden = v !== id;
  $('pTitle').textContent = title;
  $('pBack').hidden = id === 'pList'; $('pClose').hidden = id !== 'pList';
}
const canPrice = () => !shop || !look.lock || !!adminToken; // the shop can let only its admin change prices
const showList = () => {
  const ok = canPrice(); for (const id of ['addItem', 'openPaste', 'openBottles', 'openFees', 'openFiles']) $(id).hidden = !ok;
  $('addItem').parentElement.hidden = $('openBottles').parentElement.hidden = !ok; $('pLocked').hidden = ok; showView('pList', 'Items and prices'); renderCards();
};

function renderCards() {
  const q = $('pSearch').value.trim().toLowerCase();
  const shown = items.filter(i => i.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  $('cards').replaceChildren(...shown.map(i => {
    const b = el('button', 'card'), t = el('span', '', i.name);
    t.append(el('small', '', (i.cat || lastCat()) + (i.dep ? ', bottle ' + rand(i.dep) : '')));
    const ok = canPrice(); b.setAttribute('aria-label', (ok ? 'Edit ' : '') + i.name + ', ' + rand(i.price)); b.disabled = !ok;
    b.append(t, el('b', '', rand(i.price)), el('i', '', ok ? 'Edit' : ''));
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
  $('fCat').value = i?.cat || (tab === 'All' ? lastCat() : tab);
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
  const b = el('button', '', name); b.dataset.svc = k; b.onclick = () => openService(k); $('services').append(b);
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
  const cb = isRange(box.dataset.type);
  const d = el('div', 'fRow'), t = el('input', 'to'), f = el('input', 'fee'), x = el('button', '', '×');
  for (const [i, l, v] of [[t, cb ? 'Up to amount' : 'Amount', r?.to], [f, cb ? 'Fee' : 'Customer pays', r && (cb ? r.fee : r.to + r.fee)]]) { i.inputMode = 'decimal'; i.placeholder = '0'; i.autocomplete = 'off'; i.setAttribute('aria-label', l + ' in rand'); if (v != null) i.value = v % 100 ? (v / 100).toFixed(2) : v / 100; }
  x.type = 'button'; x.setAttribute('aria-label', 'Delete this row'); x.onclick = () => d.remove();
  d.append(el('span', '', cb ? 'Up to R' : 'R'), t, el('span', '', cb ? 'add R' : 'pays R'), f, x); box.append(d); return t;
}
$('openFees').onclick = () => {
  $('feeErr').textContent = '';
  $('feeRows').replaceChildren(...['cashback', 'airtime', 'voucher', 'electricity', 'card'].map(k => {
    const s = el('section'), box = el('div'), add = el('button', 'text', isRange(k) ? 'Add a range' : 'Add an amount'); s.dataset.type = box.dataset.type = k;
    feeList(k).forEach(r => feeRow(box, r)); add.type = 'button'; add.onclick = () => feeRow(box).focus();
    s.append(el('h3', '', feeName(k)));
    if (k === 'card') {
      const l = el('label', 'tick'), c = el('input'); c.type = 'checkbox'; c.id = 'cardOn'; c.checked = !!fees?.cardOn; l.append(c, ' Add a charge when the customer pays by card');
      const show = () => { box.hidden = add.hidden = note.hidden = !c.checked; }, note = el('small', '', 'Above the last range it starts again, so R250 is charged as R100 + R100 + R50.'); c.onchange = show;
      s.append(el('p', 'warnBox', 'South African card payment rules do not allow a shop to charge extra for paying by card. Ask the bank or company that gave you the card machine before you switch this on.'), l, note, box, add); show(); return s;
    }
    s.append(el('small', '', k === 'cashback' ? 'Each range includes the amount it ends on.' : 'With no amounts here, you type any amount and no fee is added.'));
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
      const to = cents(t.value), v = cents(f.value), fee = isRange(s.dataset.type) ? v : v - to, bad = !(to > 0) ? t : isNaN(v) ? f : null;
      if (bad) { $('feeErr').textContent = feeName(s.dataset.type) + ': fill in both amounts in each row.'; bad.focus(); return; }
      if (fee < 0) { $('feeErr').textContent = svcName({ type: s.dataset.type, amount: to }) + ' is priced below its own value.'; f.focus(); return; }
      if (l.some(x => x.to === to)) { $('feeErr').textContent = feeName(s.dataset.type) + ': ' + short(to) + ' is there twice.'; t.focus(); return; }
      l.push({ to, fee });
    }
    next[s.dataset.type] = l.sort((a, b) => a.to - b.to);
  }
  next.cardOn = $('cardOn').checked && next.card.length > 0;
  const before = fees;
  if (putFees(next)) { showList(); pMessage('Service prices saved', () => { putFees(before || startFees()); pMessage('Change undone'); }); }
};

// ---- Bottle deposits ----
const isDrink = c => /drink|beer|cider|wine|spirit|liquor|quart|alcohol|cooler/i.test(c || '');
$('openBottles').onclick = () => {
  const set = items.filter(i => i.dep), first = !set.length;
  $('bAll').value = ((set.length ? set[0].dep : BOTTLE_DEPOSIT) / 100).toFixed(2); $('bErr').textContent = '';
  $('bRows').replaceChildren(...items.filter(i => i.dep || isDrink(i.cat)).sort((a, b) => a.name.localeCompare(b.name)).map(i => {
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
    if (same) { if (same.price !== p.price) { same.price = p.price; changed++; } } else { next.push({ id: newId(), ...p, cat: lastCat() }); added++; }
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
