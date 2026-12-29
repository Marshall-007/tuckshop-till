'use strict';
// The OMNATIX page: every shop in one place. Opens only with the private link and the password together;
// both are checked by the database, and the key it gives back lives only in memory.
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const rand = c => 'R' + (c / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ' ');
const cents = s => { s = String(s).trim().replace(/^R\s*/i, '').replace(/\s/g, '').replace(',', '.'); return /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(s) ? Math.round(parseFloat(s) * 100) : NaN; };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const dated = d => new Date(d + 'T12:00').toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const base = location.origin + location.pathname.replace(/[^/]*$/, ''), linkOf = code => base + '#shop=' + code;
const DEPOSITS = { Till: 150000, Stock: 550000, Boss: 950000 }, PACKS = { Till: 30000, Stock: 50000, Boss: 90000, 'Own shop': 0 };
const LOOKS = [['Black and green', '#0d0d0d', '#40ba57'], ['Navy and yellow', '#17233d', '#ffc72c'], ['Green and gold', '#0b4d2c', '#ffd166'], ['Maroon and sand', '#5a1224', '#ffd9a0'], ['Purple and pink', '#3a1c5c', '#ffb3d1'], ['Teal and orange', '#0b3c49', '#ffb14a']];

// ---- Starting lists for each type of shop ----
const SPAZA = ['Drinks', 'Smokes', 'Food', 'Sweets', 'Home'], ALL_SVC = ['airtime', 'voucher', 'electricity', 'cashback'];
const TAVERN_ITEMS = {
  Beer: ['Amstel Lager', 'Black Label', 'Castle Lager', 'Castle Lite', 'Chibuku', 'Corona', 'Hansa', 'Heineken', 'Lion Lager', 'Milk Stout', 'Windhoek'],
  Cider: ['Bernini', 'Brutal Fruit', 'Flying Fish (Bottle/Can)', 'Savanna'], Spirits: ['Vodka'],
  'Cold drinks': ['Bahama', 'Canned Cold Drinks (Each)', 'Coke (1.25L)', 'Coke Original (2L)', 'Detroit Energizer', 'Kingsley', 'Pepsi (2L)', 'Reboost', 'Switch & Dragon (Each)', 'Tropika'],
  Smokes: ['Camel Switch', 'Dunhill Courtleigh', 'Lion Matches', 'NTSU', 'RG (Loose)', 'RG Menthol', 'RG Switch (Box)', 'RG Switch (Loose)', 'Rizzler', 'Sharp (Box)', 'Sharp (Loose)', 'Stuyvesant', 'Taxi', 'Wildcat Matches'] };
const KINDS = {
  spaza: { name: 'Spaza or tuck shop', cats: SPAZA, svc: ALL_SVC },
  tavern: { name: 'Tavern', cats: ['Beer', 'Cider', 'Spirits', 'Wine', 'Cold drinks', 'Smokes', 'Food'], svc: ['airtime', 'electricity'] },
  other: { name: 'Any other shop', cats: ['Items', 'Other'], svc: [] } };
const BOTTLES = ['Amstel Lager', 'Black Label', 'Castle Lager', 'Castle Lite', 'Hansa', 'Heineken', 'Lion Lager', 'Milk Stout', 'Windhoek'];
function starter(kind) {
  const all = (window.DEFAULT_ITEMS || []).map(([name, price, cat]) => ({ name, cat, price: Math.round(price * 100), ...(BOTTLES.includes(name) || /1[.,]25\s*l/i.test(name) ? { dep: 250 } : {}) }));
  if (kind === 'spaza') return all;
  if (kind === 'tavern') return Object.entries(TAVERN_ITEMS).flatMap(([cat, names]) => names.map(n => all.find(i => i.name === n)).filter(Boolean).map(i => ({ ...i, cat })));
  return [];
}
// What the price list reader needs to know about.
let items = [], CATS = SPAZA, fees = null; const lastCat = () => CATS.at(-1), SERVICES = { airtime: 'Airtime', voucher: 'Voucher', electricity: 'Electricity', cashback: 'Cashback' }, startFees = () => ({}), short = c => rand(c), isRange = k => k === 'cashback' || k === 'card', feeName = k => k === 'card' ? 'Card payments' : SERVICES[k];
// A list of their own: its categories become the shop's categories when it has a sensible number of them.
function fromSheets(sheets, kind) {
  CATS = KINDS[kind].cats; items = [];
  for (const { rows } of sheets) {
    const c = findColumns(rows); if (!c || !(c.cat >= 0)) continue;
    const own = [...new Map(rows.slice(c.r + 1).map(r => String(r[c.cat] ?? '').trim()).filter(Boolean).map(x => [x.toLowerCase(), x])).values()];
    if (own.length > 1 && own.length <= 10 && own.every(x => x.length <= 16)) { CATS = own.some(x => /^other|home$/i.test(x)) ? own : [...own, 'Other']; }
    break;
  }
  const p = planImport(sheets);
  for (const i of p.added) if (/\s*\(B\)$/i.test(i.name)) { i.name = i.name.replace(/\s*\(B\)$/i, ''); i.dep = i.dep || 250; } // (B) on our sheet means a returnable bottle
  return { items: p.added, cats: CATS, skipped: p.skipped, fees: p.fees };
}
const fromText = t => [{ name: 'Pasted', rows: t.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const m = l.match(/^(.*?)[\s:=-]+(R?\s*\d+(?:[.,]\d{1,2})?|\d+\s*c)$/i); return m ? [m[1].trim(), m[2]] : [l, '']; }) }];

// ---- Talking to the database ----
let key = '', token = null, seen = 0, data = { shops: [], paid_month: 0 }, filter = 'All';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('owner.' + k)) ?? d; } catch { return d; } }, save = (k, v) => { try { localStorage.setItem('owner.' + k, JSON.stringify(v)); } catch { /* the link is simply needed again */ } };
async function rpc(fn, body) {
  const r = await fetch(SYNC.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { 'content-type': 'application/json', apikey: SYNC.key }, body: JSON.stringify(body) }), j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.message || 'Error ' + r.status); return j;
}
let toastTimer; function toast(m) { clearTimeout(toastTimer); (document.querySelector('dialog[open]') || document.body).append($('toast')); $('toastMsg').textContent = m; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000); }
async function act(what, p = {}) {
  try { data = await rpc('till_owner_do', { p_token: token, p_do: what, p }); render(); return data; }
  catch (e) { if (e.message === 'not owner') { lock(); $('oErr').textContent = 'This page closed by itself. Open it again.'; } else toast(navigator.onLine ? 'That did not save. Try again.' : 'No internet. Nothing was changed.'); return null; }
}
const code20 = () => { const abc = 'abcdefghjkmnpqrstuvwxyz23456789', out = []; while (out.length < 20) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < 20) out.push(abc[b % 31]); return out.join(''); };
const easyPass = () => code20().slice(0, 4) + '-' + code20().slice(0, 4) + '-' + code20().slice(0, 4);

// ---- Opening and locking ----
function lock() { if (token) rpc('till_admin_close', { p_token: token }).catch(() => {}); token = null; data = { shops: [], paid_month: 0 }; document.querySelectorAll('dialog[open]').forEach(d => d.close()); $('oList').replaceChildren(); $('shBody').replaceChildren(); $('oMain').hidden = $('oLock').hidden = $('oMore').hidden = true; $('oLogin').hidden = false; $('oErr').textContent = key ? '' : 'Open this page with your private link.'; $('oGo').disabled = !key; }
function readLink() { const m = location.hash.match(/^#key=([a-z0-9]{20,64})$/); if (m) { key = m[1]; save('key', key); history.replaceState(null, '', location.pathname); } else key = load('key', ''); }
readLink(); addEventListener('hashchange', () => { readLink(); lock(); });
$('oShow').onclick = () => { const p = $('oPw'), show = p.type === 'password'; p.type = show ? 'text' : 'password'; $('oShow').textContent = show ? 'Hide' : 'Show'; };
$('oLogin').onsubmit = async e => {
  e.preventDefault(); if (!key || !$('oPw').value) return; $('oGo').disabled = true; $('oErr').textContent = '';
  try {
    const r = await rpc('till_owner_open', { p_key: key, p_password: $('oPw').value });
    if (r.ok) { token = r.token; seen = Date.now(); $('oPw').value = ''; $('oPw').type = 'password'; $('oShow').textContent = 'Show'; $('oLogin').hidden = true; $('oMain').hidden = $('oLock').hidden = $('oMore').hidden = false; await act('list'); }
    else $('oErr').textContent = r.wait ? 'Too many wrong tries. Try again in ' + plural(r.wait, 'minute') + '.' : r.left ? 'Wrong password. Tries left: ' + r.left + '.' : 'Too many wrong tries. Try again in 15 minutes.';
  } catch (x) { $('oErr').textContent = x.message === 'wrong link' ? 'This private link is not right. Open the full link again.' : 'Could not connect. Check the internet.'; }
  $('oGo').disabled = false;
};
$('oLock').onclick = lock;
addEventListener('pointerdown', () => { seen = Date.now(); }, true); addEventListener('keydown', () => { seen = Date.now(); }, true);
setInterval(() => { if (token && Date.now() - seen > 20 * 60000) lock(); }, 10000);
setInterval(() => { if (token && !document.hidden && !document.querySelector('dialog[open]')) act('list'); }, 60000);
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });

// ---- The list ----
const pays = s => s.monthly > 0, late = s => s.active && pays(s) && (!s.paid_until || s.paid_until < iso(new Date()));
const soon = s => s.active && pays(s) && !late(s) && new Date(s.paid_until) - Date.now() < 5 * 86400000;
const FILTERS = { All: () => true, 'Payment late': late, 'No sales this week': s => s.active && !s.week, 'Switched off': s => !s.active };
const usedText = s => { if (!s.last_seen) return 'Not opened yet'; const d = new Date(s.last_seen), m = (Date.now() - d) / 60000; return m < 10 ? 'In use now' : 'Last used ' + (iso(d) === iso(new Date()) ? 'today ' + d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })); };
function chip(s) { const [t, c] = !s.active ? ['Switched off', 'off'] : !pays(s) ? ['No payments', 'plain'] : !s.paid_until ? ['Not paid yet', 'late'] : late(s) ? ['Late since ' + dated(s.paid_until), 'late'] : [(soon(s) ? 'Due ' : 'Paid to ') + dated(s.paid_until), soon(s) ? 'plain' : '']; return el('span', 'chip ' + c, t); }
function render() {
  const on = data.shops.filter(s => s.active), sums = [[on.length, plural(on.length, 'shop').replace(/^\d+ /, '') + ' switched on'], [data.shops.filter(late).length, 'payments late', 'late'], [rand(data.paid_month), 'paid this month'], [rand(on.reduce((n, s) => n + s.monthly, 0)), 'expected per month']];
  $('oSums').replaceChildren(...sums.map(([n, t, c]) => { const d = el('div', c && n ? c : ''); d.append(el('b', '', n), el('span', '', t)); return d; }));
  $('oFilter').replaceChildren(...Object.entries(FILTERS).map(([n, f]) => { const b = el('button', '', n === 'All' ? n : n + ' ' + data.shops.filter(f).length); b.setAttribute('aria-pressed', n === filter); b.onclick = () => { filter = n; render(); }; return b; }));
  const q = $('oSearch').value.trim().toLowerCase(), list = data.shops.filter(s => FILTERS[filter](s) && (s.name + ' ' + s.phone).toLowerCase().includes(q)).sort((a, b) => late(b) - late(a) || a.name.localeCompare(b.name));
  $('oList').replaceChildren(...list.map(s => { const b = el('button', 'shopRow'); b.append(el('strong', '', s.name), chip(s), el('small', '', [KINDS[s.kind]?.name || s.kind, s.package, plural(s.week, 'sale') + ' this week', usedText(s)].join(' · '))); b.onclick = () => openShop(s.id); return b; }));
  if (!list.length) $('oList').append(el('p', 'quiet', 'No shops here.'));
}
$('oSearch').oninput = render;

// ---- One shop ----
const wa = p => { const d = p.replace(/\D/g, ''); return d.startsWith('0') ? '27' + d.slice(1) : d; };
const invite = s => 'Hi, here is your OMNATIX Till for ' + s.name + ':\n' + linkOf(s.code) + '\n\n1. Open the link in Chrome while you have internet.\n2. Tap "Connect this device".\n3. When it says Ready, tap Add to put it on your home screen.\n\nIt then works without internet too. Only share this link with people who sell in your shop.';
const copy = async (t, m) => { try { await navigator.clipboard.writeText(t); toast(m); } catch { toast('Could not copy on this browser.'); } };
function openShop(id) {
  const s = data.shops.find(x => x.id === id); if (!s) return;
  const box = $('shBody'), btn = (t, c, f) => { const b = el('button', c, t); b.onclick = f; return b; }, sure = (t, t2, c, f) => { let armed = false; const b = btn(t, c, () => { if (armed) f(); else { armed = true; b.textContent = t2; } }); return b; };
  const again = async p => { if (await p) openShop(id); };
  $('shTitle').textContent = s.name; box.replaceChildren(); const st = el('div'); st.append(chip(s)); box.append(st, el('p', 'quiet', [KINDS[s.kind]?.name || s.kind, plural(s.items, 'item'), plural(s.week, 'sale') + ' this week', usedText(s)].join(' · ')));
  if (s.code) { const a = el('a', 'primary link', 'Send link on WhatsApp'); a.href = 'https://wa.me/' + wa(s.phone) + '?text=' + encodeURIComponent(invite(s)); a.target = '_blank'; a.rel = 'noopener'; const t = el('div', 'two even'); t.append(btn('Copy link', 'secondary', () => copy(linkOf(s.code), 'Link copied')), btn('Copy message', 'secondary', () => copy(invite(s), 'Message copied'))); box.append(a, t); }
  else box.append(el('p', 'quiet', 'The link shows here the next time one of its devices is online.'));
  box.append(el('h3', '', 'Payments'), btn('Record a payment', 'primary', () => openPay(s)));
  for (const p of s.payments) { const r = el('div', 'rec'), n = el('span', '', p.note || 'Payment'); n.append(el('small', '', dated(p.on) + (p.until ? ', paid up to ' + dated(p.until) : ''))); r.append(n, el('b', '', rand(p.amount))); box.append(r); }
  if (s.payments.length) box.append(sure('Remove the last payment', 'Tap again to remove it', 'text', () => again(act('unpay', { id }))));
  const e = el('div', 'edit form'), lab = (t, i) => { const l = el('label', '', t); l.append(i); return l; }, pk = el('select'), mo = el('input'), ph = el('input'); pk.append(...Object.keys(PACKS).map(k => new Option(k, k))); pk.value = s.package; mo.value = (s.monthly / 100).toFixed(2); mo.inputMode = 'decimal'; ph.value = s.phone; ph.inputMode = 'tel'; pk.onchange = () => { mo.value = (PACKS[pk.value] / 100).toFixed(2); };
  e.append(lab('Package', pk), lab('Per month, in rand', mo), lab('WhatsApp number', ph));
  box.append(el('h3', '', 'Details'), e, btn('Save details', 'secondary', () => { const m = cents(mo.value); if (isNaN(m)) return toast('Check the monthly amount.'); again(act('edit', { id, package: pk.value, monthly: m, phone: ph.value.trim() })).then(() => toast('Saved')); }));
  box.append(el('h3', '', 'Access'), sure('Make a new admin password', 'Tap again: the old password stops working', 'secondary', async () => { const p = easyPass(); if (await act('adminpass', { id, password: p })) { openShop(id); showOnce('New admin password for ' + s.name, p); } }),
    sure('Make a new link (lost or stolen phone)', 'Tap again: every device must connect again', 'secondary', () => again(act('newlink', { id, code: code20() }))),
    s.active ? sure('Switch this shop off', 'Tap again: its tills stop selling', 'secondary danger', () => again(act('switch', { id, on: false }))) : btn('Switch this shop on', 'primary', () => again(act('switch', { id, on: true }))));
  if (!$('shopDlg').open) $('shopDlg').showModal(); $('shBody').scrollTop = 0;
}
function showOnce(title, pass) { const d = el('div', 'flagged'); d.append(el('strong', '', title), el('p', '', pass), el('p', 'quiet', 'Write it down now. It is not shown again.')); const b = el('button', 'secondary', 'Copy password'); b.onclick = () => copy(pass, 'Password copied'); d.append(b); $('shBody').prepend(d); $('shBody').scrollTop = 0; }

// ---- Payments ----
let paying = null;
const plusMonth = d => { const n = new Date(d), k = n.getDate(); n.setMonth(n.getMonth() + 1); if (n.getDate() !== k) n.setDate(0); return n; };
function openPay(s) {
  paying = { id: s.id, note: 'Month' }; const today = new Date(new Date().setHours(12, 0, 0, 0)), from = s.paid_until && s.paid_until > iso(today) ? new Date(s.paid_until + 'T12:00') : s.paid_until && s.payments.length ? new Date(s.paid_until + 'T12:00') : today;
  const kinds = [['Month', s.monthly, plusMonth(from)], ['2 weeks', s.monthly / 2, new Date(+from + 14 * 86400000)], ['Deposit', DEPOSITS[s.package] || 0, plusMonth(from)]];
  const pick = ([n, a, u]) => { paying.note = n; $('payAmt').value = (a / 100).toFixed(2); $('payUntil').value = iso(u); for (const b of $('payKinds').children) b.setAttribute('aria-pressed', b.textContent === n); };
  $('payKinds').replaceChildren(...kinds.map(k => { const b = el('button', '', k[0]); b.type = 'button'; b.onclick = () => pick(k); return b; })); pick(s.payments.length ? kinds[0] : kinds[2]);
  $('payTitle').textContent = 'Payment from ' + s.name; $('payErr').textContent = ''; $('payDlg').showModal();
}
$('payForm').onsubmit = async e => {
  e.preventDefault(); const a = cents($('payAmt').value), u = $('payUntil').value;
  if (!(a > 0)) { $('payErr').textContent = 'Enter the amount they paid.'; return; } if (!u) { $('payErr').textContent = 'Choose the date they are paid up to.'; return; }
  $('paySave').disabled = true; if (await act('pay', { id: paying.id, amount: a, note: paying.note, until: u })) { $('payDlg').close(); openShop(paying.id); toast('Payment saved'); } $('paySave').disabled = false;
};

// ---- Adding a shop ----
let list = null;
$('nPack').append(...Object.keys(PACKS).map(k => new Option(k, k))); $('nKind').append(...Object.entries(KINDS).map(([k, v]) => new Option(v.name, k))); $('nLook').append(...LOOKS.map(([n], i) => new Option(n, i)));
$('nPack').onchange = () => { $('nMonthly').value = (PACKS[$('nPack').value] / 100).toFixed(2); };
$('oAdd').onclick = () => { for (const i of ['nName', 'nPhone', 'nPaste', 'nFile']) $(i).value = ''; $('nPack').value = 'Till'; $('nPack').onchange(); $('nKind').value = 'spaza'; $('nLook').value = 0; $('nPass').value = easyPass(); $('nLock').checked = true; $('nErr').textContent = ''; kindChanged(); $('addDlg').showModal(); $('addForm').querySelector('.dlgBody').scrollTop = 0; };
function kindChanged() {
  const k = $('nKind').value, n = starter(k).length;
  $('nFrom').replaceChildren(new Option('Their own list', 'own'), ...(n ? [new Option('Our starting list for this type (' + n + ' items)', 'start')] : []), ...data.shops.filter(s => s.items).map(s => new Option('Same as ' + s.name + ' (' + plural(s.items, 'item') + ')', s.id)), new Option('Empty, they add items themselves', 'none'));
  fromChanged();
}
async function fromChanged() {
  const k = $('nKind').value, f = $('nFrom').value; $('nOwn').hidden = f !== 'own'; $('nErr').textContent = ''; list = null;
  if (f === 'start') { list = { items: starter(k), cats: KINDS[k].cats }; $('nInfo').textContent = 'Check the prices with the shop before they sell.'; }
  else if (f === 'none') { list = { items: [], cats: KINDS[k].cats }; $('nInfo').textContent = ''; }
  else if (f === 'own') {
    const file = $('nFile').files[0], text = $('nPaste').value.trim(); $('nInfo').textContent = '';
    if (!file && !text) return;
    try { const l = fromSheets(file ? await readList(file) : fromText(text), k); list = l; $('nInfo').textContent = plural(l.items.length, 'item') + ' found in ' + l.cats.join(', ') + '.' + (l.skipped.length ? ' Left out: ' + l.skipped.slice(0, 6).join('; ') + (l.skipped.length > 6 ? ' and ' + (l.skipped.length - 6) + ' more' : '') + '.' : ''); }
    catch (e) { $('nErr').textContent = e instanceof FileProblem ? e.message : 'That list could not be read.'; }
  } else { list = { copy: f, items: [], cats: null }; $('nInfo').textContent = 'Copies the items, prices and service prices. Sales are never copied.'; }
}
$('nKind').onchange = kindChanged; $('nFrom').onchange = $('nFile').onchange = $('nPaste').onchange = fromChanged;
$('addForm').onsubmit = async e => {
  e.preventDefault(); const err = m => { $('nErr').textContent = m; $('nErr').scrollIntoView({ block: 'nearest' }); }, name = $('nName').value.trim(), pass = $('nPass').value.trim(), m = cents($('nMonthly').value), k = $('nKind').value;
  if (!name) return err('Give the shop a name.'); if (isNaN(m)) return err('Check the monthly amount.'); if (pass.length < 8) return err('The admin password needs at least 8 characters.');
  await fromChanged(); if (!list) return $('nErr').textContent || err('Add their price list, or choose another way to start.');
  const [, main, accent] = LOOKS[$('nLook').value], look = { name, main, accent, logo: '', lock: $('nLock').checked, ...(list.copy ? {} : { svc: KINDS[k].svc }), ...(list.cats && list.cats !== SPAZA ? { cats: list.cats } : {}) }; // a copy takes its categories and services from the other shop
  const records = [{ kind: 'setting', id: 'look', data: look }, ...(list.fees ? [{ kind: 'setting', id: 'fees', data: list.fees }] : []), ...list.items.map(i => { const id = i.id || newId(); return { kind: 'item', id, data: { id, name: i.name, price: i.price, cat: i.cat, dep: i.dep || 0 } }; })];
  $('nSave').disabled = true; const r = await act('create', { code: code20(), name, kind: k, package: $('nPack').value, monthly: m, phone: $('nPhone').value.trim(), password: pass, records, ...(list.copy ? { copy: list.copy } : {}) });
  $('nSave').disabled = false; if (r) { $('addDlg').close(); openShop(r.made); showOnce('Admin password for ' + name, pass); }
};

$('oMore').onclick = async () => {
  const box = $('shBody'); $('shTitle').textContent = 'Change your password'; const f = el('form', 'form'), a = el('input'), b = el('input'), m = el('p', 'err'), go = el('button', 'primary big', 'Change password');
  for (const i of [a, b]) { i.type = 'password'; i.autocomplete = 'new-password'; } const la = el('label', '', 'New password'), lb = el('label', '', 'New password again'); la.append(a); lb.append(b); f.append(la, lb, m, go); box.replaceChildren(f); $('shopDlg').showModal();
  f.onsubmit = async e => { e.preventDefault(); if (a.value.length < 8) { m.textContent = 'Use at least 8 characters.'; return; } if (a.value !== b.value) { m.textContent = 'The two passwords are not the same.'; return; } if (await act('password', { password: a.value })) { $('shopDlg').close(); toast('Password changed'); } };
};
lock();
