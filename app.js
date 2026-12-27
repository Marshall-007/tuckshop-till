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
let cart = load('cart', {});               // item id -> quantity
let sales = load('sales', []);             // {t, total, cash, lines:[{name, price, qty}]}
let undoFn = null, toastTimer, tab = 'All';
const CATS = ['Drinks', 'Smokes', 'Food', 'Sweets', 'Home'];

const cartLines = () => Object.entries(cart).map(([id, qty]) => ({ item: items.find(i => i.id === id), qty })).filter(l => l.item);
const total = () => cartLines().reduce((s, l) => s + l.item.price * l.qty, 0);
const dayKey = t => new Date(t).toDateString();

function toast(msg, undo) {
  clearTimeout(toastTimer); undoFn = undo || null;
  $('toastMsg').textContent = msg; $('undo').hidden = !undo; $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}
$('undo').onclick = () => { const f = undoFn; $('toast').hidden = true; if (f) f(); };

function renderGrid() {
  const q = $('search').value.trim().toLowerCase();
  const shown = items.filter(i => q ? i.name.toLowerCase().includes(q) : tab === 'All' || i.cat === tab); // search looks in every category
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', !q && b.textContent === tab);
  $('grid').replaceChildren(...shown.map(i => {
    const b = el('button', 'item'); b.dataset.id = i.id;
    b.append(el('span', '', i.name), el('b', '', rand(i.price)));
    return b;
  }));
  $('empty').hidden = items.length > 0;
  $('finder').hidden = !items.length;
  $('noMatch').hidden = !items.length || shown.length > 0;
  renderCart();
}

function renderCart() {
  const lines = cartLines(), sum = total();
  for (const b of $('grid').children) {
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
    return li;
  }));
  $('noLines').hidden = lines.length > 0;
  $('clear').hidden = !lines.length;
  $('total').textContent = $('barTotal').textContent = rand(sum);
  const n = lines.reduce((s, l) => s + l.qty, 0);
  $('barCount').textContent = n + (n === 1 ? ' item' : ' items');
  $('bar').hidden = !n;
  renderChange();
}

function renderChange() {
  const raw = $('cash').value.trim(), sum = total(), given = cents(raw);
  const bad = raw && isNaN(given), diff = raw && !bad ? given - sum : 0;
  $('changeRow').classList.toggle('short', !!bad || diff < 0);
  $('changeLabel').textContent = bad ? 'Check the cash amount' : diff < 0 ? 'Still short' : 'Change';
  $('change').textContent = bad ? '' : rand(Math.abs(diff));
  $('done').disabled = !cartLines().length || !!bad || diff < 0;
}

function change(id, d) {
  const n = (cart[id] || 0) + d;
  if (n > 0) cart[id] = n; else delete cart[id];
  save('cart', cart); renderCart();
}
function resetSale() { cart = {}; save('cart', cart); $('cash').value = ''; document.body.classList.remove('paying'); renderCart(); }

$('grid').onclick = e => {
  const b = e.target.closest('.item'); if (!b) return;
  change(b.dataset.id, 1);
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
$('bar').onclick = () => document.body.classList.add('paying');
$('closeSale').onclick = () => document.body.classList.remove('paying');

// Tapping notes adds them up: R50 then R20 = R70.
for (const n of [5, 10, 20, 50, 100, 200]) {
  const b = el('button', '', 'R' + n);
  b.setAttribute('aria-label', 'Add R' + n + ' cash');
  b.onclick = () => { $('cash').value = (((cents($('cash').value) || 0) + n * 100) / 100).toFixed(2); renderChange(); };
  $('notes').append(b);
}

$('clear').onclick = () => {
  const old = cart, cash = $('cash').value; resetSale();
  toast('Sale cleared', () => { cart = old; $('cash').value = cash; save('cart', cart); renderCart(); });
};

$('done').onclick = () => {
  const lines = cartLines(); if (!lines.length) return;
  const sum = total(), given = cents($('cash').value), old = cart, cash = $('cash').value;
  const sale = { t: Date.now(), total: sum, cash: isNaN(given) ? null : given, lines: lines.map(l => ({ name: l.item.name, price: l.item.price, qty: l.qty })) };
  sales.push(sale);
  if (!save('sales', sales)) { sales.pop(); return; }
  resetSale(); renderToday();
  if ($('search').value) { $('search').value = ''; renderGrid(); }
  toast(given > sum ? 'Give change ' + rand(given - sum) : 'Sold ' + rand(sum), () => {
    sales = sales.filter(s => s !== sale); save('sales', sales);
    cart = old; $('cash').value = cash; save('cart', cart); renderCart(); renderToday();
  });
};

// ---- Sales ----
const todays = () => sales.filter(s => dayKey(s.t) === dayKey(Date.now()));
function renderToday() { $('todayTotal').textContent = rand(todays().reduce((s, x) => s + x.total, 0)); }
function renderSales() {
  const list = todays(), body = $('salesBody'), sum = el('div', 'sum');
  sum.append(el('span', '', list.length + (list.length === 1 ? ' sale' : ' sales')), el('strong', '', rand(list.reduce((s, x) => s + x.total, 0))));
  body.replaceChildren(sum);
  const rec = (main, small, right) => { const r = el('div', 'rec'), s = el('span', '', main); if (small) s.append(el('small', '', small)); r.append(s, el('b', '', right)); return r; };
  if (list.length) {
    const sold = {};
    for (const s of list) for (const l of s.lines) { const x = sold[l.name] ??= { q: 0, c: 0 }; x.q += l.qty; x.c += l.qty * l.price; }
    body.append(el('h3', '', 'Items sold'));
    for (const [n, x] of Object.entries(sold).sort((a, b) => b[1].q - a[1].q)) body.append(rec(x.q + ' × ' + n, '', rand(x.c)));
    body.append(el('h3', '', 'Each sale'));
    for (const s of [...list].reverse()) {
      const time = new Date(s.t).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' });
      const r = rec(time, s.lines.map(l => l.qty + ' × ' + l.name).join(', '), rand(s.total));
      const b = el('button', 'text', 'Remove'); b.setAttribute('aria-label', 'Remove sale at ' + time);
      b.onclick = () => { if (b.dataset.sure) { sales = sales.filter(x => x !== s); save('sales', sales); renderToday(); renderSales(); } else { b.dataset.sure = 1; b.textContent = 'Sure?'; b.style.color = 'var(--red)'; } };
      r.append(b); body.append(r);
    }
  }
  const days = {};
  for (const s of sales) if (dayKey(s.t) !== dayKey(Date.now())) (days[dayKey(s.t)] ??= { t: s.t, c: 0, n: 0 }), days[dayKey(s.t)].c += s.total, days[dayKey(s.t)].n++;
  const past = Object.values(days).sort((a, b) => b.t - a.t).slice(0, 30);
  if (past.length) {
    body.append(el('h3', '', 'Previous days'));
    for (const d of past) body.append(rec(new Date(d.t).toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long' }), '', rand(d.c)));
  }
}
$('openSales').onclick = () => { renderSales(); $('salesDlg').showModal(); };

// ---- Prices ----
function addRow(i = {}) {
  const r = el('div', 'row'), n = el('input', 'name'), p = el('input', 'price'), x = el('button', '', '×');
  r.dataset.id = i.id || newId();
  const c = el('select', 'cat'); c.setAttribute('aria-label', 'Category');
  c.append(...CATS.map(x => new Option(x, x))); c.value = i.cat || (tab === 'All' ? 'Home' : tab);
  n.value = i.name || ''; n.placeholder = 'Item'; n.setAttribute('aria-label', 'Item name');
  p.value = i.price != null ? (i.price / 100).toFixed(2) : ''; p.placeholder = '0.00'; p.inputMode = 'decimal'; p.setAttribute('aria-label', 'Price in rand');
  x.setAttribute('aria-label', 'Delete item'); x.onclick = () => r.remove();
  p.onkeydown = e => { if (e.key === 'Enter') addRow().focus(); };
  r.append(n, c, p, x); $('rows').append(r); return n;
}
function openPrices() {
  $('rows').replaceChildren(); items.forEach(addRow); if (!items.length) addRow();
  $('pMsg').textContent = ''; $('paste').value = ''; $('pasteBox').open = !items.length;
  $('pricesDlg').showModal();
}
$('openPrices').onclick = $('emptyAdd').onclick = openPrices;
$('addRow').onclick = () => addRow().focus();

function parseLine(s) {
  s = s.trim();
  let m = s.match(/^(.*?)[\s\-–:=,]*(?:\bR)?\s*(\d+(?:[.,]\d{1,2})?)\s*(c?)$/i);
  if (m && m[1].trim()) return { name: m[1].trim(), price: m[3] ? Math.round(parseFloat(m[2].replace(',', '.'))) : cents(m[2]) };
  m = s.match(/^R\s*(\d+(?:[.,]\d{1,2})?)[\s\-–:=,]+(.+)$/i);
  return m ? { name: m[2].trim(), price: cents(m[1]) } : null;
}
$('readPaste').onclick = () => {
  const bad = []; let ok = 0;
  for (const line of $('paste').value.split('\n')) {
    if (!line.trim()) continue;
    const i = parseLine(line); if (!i) { bad.push(line); continue; }
    const same = [...$('rows').children].find(r => r.querySelector('.name').value.trim().toLowerCase() === i.name.toLowerCase());
    if (same) same.querySelector('.price').value = (i.price / 100).toFixed(2); else addRow(i);
    ok++;
  }
  for (const r of [...$('rows').children]) if (ok && !r.querySelector('.name').value.trim() && !r.querySelector('.price').value.trim()) r.remove();
  $('paste').value = bad.join('\n');
  $('pMsg').textContent = bad.length ? 'No price found on ' + (bad.length === 1 ? 'the line' : 'the lines') + ' left in the box.' : ok ? '' : 'Paste your list first.';
  if (ok && !bad.length) { $('pasteBox').open = false; toastInDialog(ok); }
};
function toastInDialog(n) { $('pMsg').textContent = n + (n === 1 ? ' item' : ' items') + ' added. Check them, then save.'; }
$('copyList').onclick = async () => {
  const t = [...$('rows').children].map(r => r.querySelector('.name').value.trim() + ' ' + r.querySelector('.price').value.trim()).filter(s => s.trim()).join('\n');
  try { await navigator.clipboard.writeText(t); $('pMsg').textContent = 'List copied. Paste it into the till on another device.'; }
  catch { $('paste').value = t; $('paste').select(); $('pMsg').textContent = 'Copy the list from the box above.'; }
};
$('savePrices').onclick = () => {
  const next = []; let bad = null;
  for (const r of $('rows').children) {
    const n = r.querySelector('.name'), p = r.querySelector('.price'), name = n.value.trim(), price = cents(p.value);
    n.classList.remove('bad'); p.classList.remove('bad');
    if (!name && !p.value.trim()) continue;
    if (!name) { n.classList.add('bad'); bad ??= n; }
    if (!(price > 0)) { p.classList.add('bad'); bad ??= p; }
    next.push({ id: r.dataset.id, name, price, cat: r.querySelector('.cat').value });
  }
  if (bad) { $('pMsg').textContent = 'Fill in the boxes marked red.'; bad.focus(); return; }
  if (!save('items', next)) return;
  items = next;
  for (const id of Object.keys(cart)) if (!items.some(i => i.id === id)) delete cart[id];
  save('cart', cart); $('pricesDlg').close(); renderGrid();
};

document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderToday(); });
renderGrid(); renderToday();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
