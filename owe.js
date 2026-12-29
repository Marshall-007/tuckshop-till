'use strict';
// ---- Customers who owe ----
// A sale on account is a normal sale with 'owe' (how much of it is owed) and 'who' (the customer).
// Money paid back is kept with the sales as {total: 0, paid, who}, so it is protected and counted the same way.
let customers = load('customers', {});      // id -> {name, phone}
const balances = () => { const b = {}; for (const s of sales) if (s.who) b[s.who] = (b[s.who] || 0) + (s.owe || 0) - (s.paid || 0); return b; };
const whoName = id => customers[id]?.name || sales.findLast(s => s.who === id)?.whoName || 'Customer';
const whoIds = () => [...new Set([...Object.keys(customers), ...sales.filter(s => s.who).map(s => s.who)])];
const oweWa = p => { const d = (p || '').replace(/\D/g, ''); return d.startsWith('0') ? '27' + d.slice(1) : d; };
let oweAt = { pick: false, id: null, then: null, all: false }, payCard = false;

function saveCustomer(id, c) { customers = { ...customers, [id]: c }; if (!save('customers', customers)) return false; queue({ kind: 'setting', id: 'cust-' + id, data: c }); saveOut(); syncNow(); return true; }
function oweView(v, title) { for (const x of ['oList', 'oEdit', 'oOne']) $(x).hidden = x !== v; $('oTitle').textContent = title; $('oBack').hidden = v === 'oList'; $('oClose').hidden = v !== 'oList'; }

function openOwe(pick, then) {
  oweAt = { pick: !!pick, id: null, then: then || null, all: false }; $('oSearch').value = ''; showOweList();
  if (!$('oweDlg').open) $('oweDlg').showModal();
}
function showOweList() {
  oweView('oList', oweAt.pick ? 'Whose account?' : 'Customers who owe'); renderOweList();
}
function renderOweList() {
  const b = balances(), q = $('oSearch').value.trim().toLowerCase(), all = whoIds(), total = all.reduce((s, id) => s + Math.max(0, b[id] || 0), 0);
  $('oSum').hidden = oweAt.pick; $('oTotal').textContent = rand(total); $('oCount').textContent = 'owed by ' + plural(all.filter(id => b[id] > 0).length, 'customer');
  const list = all.filter(id => (whoName(id) + ' ' + (customers[id]?.phone || '')).toLowerCase().includes(q)).filter(id => oweAt.pick || q || oweAt.all || b[id])
    .sort((x, y) => oweAt.pick ? whoName(x).localeCompare(whoName(y)) : (b[y] || 0) - (b[x] || 0) || whoName(x).localeCompare(whoName(y)));
  $('oRows').replaceChildren(...list.map(id => {
    const r = el('button', 'card'), n = el('span', '', whoName(id)), v = b[id] || 0; r.type = 'button';
    n.append(el('small', '', customers[id]?.phone || 'No phone number')); r.append(n, el('b', v > 0 ? 'owes' : '', v < 0 ? rand(-v) + ' ahead' : v ? rand(v) : 'Paid up'));
    r.onclick = () => { if (oweAt.pick) { const f = oweAt.then; $('oweDlg').close(); f(id); } else showOne(id); }; return r;
  }));
  const paidUp = all.filter(id => !b[id]).length;
  if (!oweAt.pick && !q && paidUp && !oweAt.all) { const m = el('button', 'text more', 'Show ' + plural(paidUp, 'customer') + ' who ' + (paidUp === 1 ? 'is' : 'are') + ' paid up'); m.onclick = () => { oweAt.all = true; renderOweList(); }; $('oRows').append(m); }
  if (!list.length) $('oRows').prepend(el('p', 'quiet', q ? 'No customer matches that.' : oweAt.pick ? 'No customers yet. Add the first one.' : 'Nobody owes anything.'));
}
$('oSearch').oninput = renderOweList;
function editCustomer(id) {
  oweAt.id = id; const c = customers[id] || {}, typed = $('oSearch').value.trim();
  $('oName').value = id ? whoName(id) : /^[\d\s+]+$/.test(typed) ? '' : typed; $('oPhone').value = c.phone || (!id && /^[\d\s+]+$/.test(typed) ? typed : ''); $('oErr').textContent = '';
  oweView('oEdit', id ? 'Edit customer' : 'Add a customer'); ($('oName').value ? $('oPhone') : $('oName')).focus();
}
$('oAdd').onclick = () => editCustomer(null);
$('oEdit').onsubmit = e => {
  e.preventDefault(); const name = $('oName').value.trim(), phone = $('oPhone').value.trim(), d = phone.replace(/\D/g, ''), id = oweAt.id || newId();
  if (!name) { $('oErr').textContent = 'Enter the customer’s name.'; return; }
  if (phone && (d.length < 9 || d.length > 13)) { $('oErr').textContent = 'Check the phone number, or leave it empty.'; return; }
  if (whoIds().some(x => x !== id && whoName(x).toLowerCase() === name.toLowerCase())) { $('oErr').textContent = 'There is already a customer with this name. Add a surname or nickname.'; return; }
  if (!saveCustomer(id, { name, phone })) return;
  if (oweAt.pick && !oweAt.id) { const f = oweAt.then; $('oweDlg').close(); f(id); } else showOne(id);
};
function showOne(id) {
  oweAt.id = id; const v = balances()[id] || 0; payCard = false;
  oweView('oOne', whoName(id)); $('oBal').textContent = rand(Math.abs(v)); $('oBalText').textContent = v > 0 ? 'still owed' : v < 0 ? 'paid ahead' : 'Nothing owed';
  $('oPay').hidden = !(v > 0); $('oAmt').value = v > 0 ? (v / 100).toFixed(2) : ''; $('oPayErr').textContent = ''; showPayCard();
  const p = oweWa(customers[id]?.phone), a = $('oRemind'); a.hidden = !(v > 0 && p);
  a.href = 'https://wa.me/' + p + '?text=' + encodeURIComponent('Hi ' + whoName(id) + ', this is ' + shopName() + '. Your account is ' + rand(v) + '. Please pay when you can. Thank you.');
  const rows = sales.filter(s => s.who === id).reverse();
  $('oHist').replaceChildren(...rows.slice(0, 60).map(s => { const r = el('div', 'rec'), n = el('span', '', s.paid ? 'Paid' + (s.card ? ' by card' : ' in cash') : saleText(s)); n.append(el('small', '', fmtDay(s.t, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + new Date(s.t).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) + (flags[s.id] ? '. Reported as a mistake' : ''))); r.append(n, el('b', s.paid ? 'paidIn' : '', (s.paid ? '− ' : '') + rand(s.paid || s.owe))); return r; }));
  $('oweDlg').querySelector('#oOne .dlgBody').scrollTop = 0;
}
const showPayCard = () => { for (const b of $('oHow').children) b.setAttribute('aria-pressed', (b.dataset.how === 'card') === payCard); };
for (const b of $('oHow').children) b.onclick = () => { payCard = b.dataset.how === 'card'; showPayCard(); };
$('oChange').onclick = () => editCustomer(oweAt.id);
$('oBack').onclick = () => { if (!$('oEdit').hidden && oweAt.id) showOne(oweAt.id); else showOweList(); };
$('oPay').onsubmit = e => {
  e.preventDefault(); const id = oweAt.id, v = balances()[id] || 0, a = cents($('oAmt').value);
  if (!(a > 0)) { $('oPayErr').textContent = 'Enter the amount paid.'; return; }
  if (a > v) { $('oPayErr').textContent = whoName(id) + ' only owes ' + rand(v) + '.'; return; }
  const s = { id: newId(), t: Date.now(), total: 0, cash: null, lines: [], paid: a, who: id, whoName: whoName(id), ...(payCard ? { card: true } : {}) };
  sales.push(s); if (!save('sales', sales)) { sales.pop(); return; }
  queue({ kind: 'sale', id: s.id, data: s }); saveOut(); syncNow(); showOne(id);
  toast(rand(a) + ' paid' + (a < v ? ', ' + rand(v - a) + ' still owed' : '. All paid up'), () => { if (onlyAdmin()) { reportSale(s); toast('Reported to the admin.'); } else dropSale(s); showOne(id); }, false, onlyAdmin() ? 'Mistake' : '');
};
function refreshOwe() { if (!$('oweDlg').open) return; if (!$('oList').hidden) renderOweList(); else if (!$('oOne').hidden && document.activeElement !== $('oAmt')) { const c = payCard; showOne(oweAt.id); payCard = c; showPayCard(); } }
