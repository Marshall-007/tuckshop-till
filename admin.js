'use strict';
// ---- Admin console ----
// The password is checked by the shop's private database, never here. The key it gives back lives only in memory,
// so closing or reloading the till locks the console again.
let adminToken = null, adminSeen = 0;
const DEFAULT_LOOK = { name: 'Tuck Shop', main: '#17233d', accent: '#ffc72c' };
const LOOKS = [['Navy and yellow', '#17233d', '#ffc72c'], ['Black and green', '#0d0d0d', '#40ba57'], ['Green and gold', '#0b4d2c', '#ffd166'], ['Maroon and sand', '#5a1224', '#ffd9a0'], ['Purple and pink', '#3a1c5c', '#ffb3d1'], ['Teal and orange', '#0b3c49', '#ffb14a']];
const shopName = () => look.name || DEFAULT_LOOK.name;
const onlyAdmin = () => !!shop; // on a shared till, only the admin may remove or change a saved sale

// ---- Shop name, icon and colours ----
const isColour = c => /^#[0-9a-f]{6}$/i.test(c || '');
const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const lighter = (c, part) => 'rgb(' + rgb(c).map(v => Math.round(v * part + 255 * (1 - part))).join(',') + ')';
const light = c => rgb(c).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const goodColours = (main, accent) => isColour(main) && isColour(accent) && contrast(main, '#ffffff') >= 7 && contrast(main, accent) >= 4.5;
function paint(node, main, accent) {
  for (const [k, v] of [['--ink', main], ['--ink2', lighter(main, .88)], ['--sun', accent], ['--tint', lighter(accent, .23)]]) node.style.setProperty(k, v);
}
function applyLook() {
  const ok = goodColours(look.main, look.accent), main = ok ? look.main : DEFAULT_LOOK.main, accent = ok ? look.accent : DEFAULT_LOOK.accent;
  paint(document.documentElement, main, accent);
  document.querySelector('meta[name=theme-color]').content = main;
  $('shopName').textContent = shopName(); document.title = shopName() + ' Till';
  const has = /^data:image\/(png|jpeg|webp);base64,/.test(look.logo || ''); $('shopIcon').hidden = !has; if (has) $('shopIcon').src = look.logo;
  CATS = look.cats?.length ? look.cats : BASE_CATS; buildTabs(); renderGrid();
  $('payBy').children[2].hidden = !canOwe(); $('payBy').style.gridTemplateColumns = 'repeat(' + (canOwe() ? 3 : 2) + ', 1fr)';
}
applyLook();

// ---- Reported mistakes ----
// A seller can only report a sale. It still counts until the admin removes it.
function reportSale(s) {
  flags[s.id] = Date.now(); save('flags', flags);
  queue({ kind: 'flag', id: s.id, data: { t: flags[s.id] } }); saveOut(); syncNow();
}
const reported = () => sales.filter(s => flags[s.id]);

// ---- Locking ----
async function lockAdmin() {
  const t = adminToken; $('admBar').hidden = true; if ($('adminDlg').open) $('adminDlg').close();
  if (t && Object.keys(out).length) { while (syncing) await new Promise(r => setTimeout(r, 100)); await syncNow(); } // prices the admin just changed go first
  adminToken = null; if (t) rpc('till_admin_close', { p_token: t }).catch(() => {});
  if ($('salesDlg').open) refreshSales(); if ($('pricesDlg').open) showList();
}
addEventListener('pointerdown', () => { if (adminToken) adminSeen = Date.now(); }, true);
setInterval(() => { if (adminToken && Date.now() - adminSeen > 10 * 60000) lockAdmin(); }, 5000);

async function adminSave(changes) {
  try {
    await rpc('till_admin_save', { p_code: shop.code, p_token: adminToken, p_changes: changes });
    while (syncing) await new Promise(r => setTimeout(r, 100));
    await syncNow(); return true;
  } catch (e) {
    if (e.message === 'not admin') { lockAdmin(); toast('Admin closed. Open it again with the password.'); }
    else toast('Not saved. Admin changes need internet.');
    return false;
  }
}
async function adminRemove(s) {
  if (!await adminSave([{ kind: 'sale', id: s.id, deleted: true }, ...(flags[s.id] ? [{ kind: 'flag', id: s.id, deleted: true }] : [])])) return false;
  toast((s.paid ? 'Payment of ' : 'Sale of ') + rand(s.paid || s.total) + ' removed', async () => { if (adminToken) await adminSave([{ kind: 'sale', id: s.id, data: s }]); refreshAdmin(); });
  return true;
}
const refreshAdmin = () => { if ($('salesDlg').open) refreshSales(); if ($('adminDlg').open && !$('aHome').hidden) renderHome(); };

// ---- Screens ----
function adminView(id, title) {
  for (const v of ['aLogin', 'aHome', 'aLook', 'aSetup', 'aPass']) $(v).hidden = v !== id;
  $('aTitle').textContent = title; $('aBack').hidden = id === 'aLogin' || id === 'aHome'; $('aClose').hidden = !$('aBack').hidden;
}
function openAdmin() {
  if ($('pricesDlg').open) $('pricesDlg').close(); if ($('salesDlg').open) $('salesDlg').close();
  if (adminToken) { adminView('aHome', 'Admin'); renderHome(); }
  else { $('aPw').value = ''; $('aErr').textContent = shop ? '' : 'Connect this device to the shop first: Prices, then Share devices.'; $('aGo').disabled = !shop; adminView('aLogin', 'Admin'); }
  if (!$('adminDlg').open) $('adminDlg').showModal();
  if (!adminToken && shop) $('aPw').focus();
}
$('openAdmin').onclick = $('admOpen').onclick = $('admLink').onclick = openAdmin; $('admLock').onclick = $('aLock').onclick = lockAdmin; $('aBack').onclick = openAdmin;
$('aShow').onclick = () => { const p = $('aPw'), show = p.type === 'password'; p.type = show ? 'text' : 'password'; $('aShow').textContent = show ? 'Hide' : 'Show'; };
$('aLogin').onsubmit = async e => {
  e.preventDefault(); if (!shop || !$('aPw').value) return;
  $('aGo').disabled = true; $('aErr').textContent = '';
  try {
    const r = await rpc('till_admin_open', { p_code: shop.code, p_password: $('aPw').value });
    if (r.ok) { adminToken = r.token; adminSeen = Date.now(); $('admBar').hidden = false; $('aPw').value = ''; $('aPw').type = 'password'; $('aShow').textContent = 'Show'; openAdmin(); }
    else $('aErr').textContent = r.none ? 'No admin password has been set for this shop.' : r.wait ? 'Too many wrong tries. Try again in ' + plural(r.wait, 'minute') + '.' : r.left ? 'Wrong password. ' + plural(r.left, 'try').replace('trys', 'tries') + ' left.' : 'Too many wrong tries. Try again in 15 minutes.';
  } catch { $('aErr').textContent = 'Could not connect. Admin needs internet.'; }
  $('aGo').disabled = false;
};

const aRow = (label, small, right) => { const r = el('div', 'rec'), s = el('span', '', label); if (small) s.append(el('small', '', small)); r.append(s, el('b', '', right)); return r; };
function renderHome() {
  try { $('aOwner').hidden = !localStorage.getItem('owner.key'); } catch { /* stays hidden */ } // only on a device where the owner has opened the Shops page
  const box = $('aHomeBody'), list = reported().reverse(); box.replaceChildren();
  box.append(el('h3', '', list.length ? plural(list.length, 'reported mistake') : 'Reported mistakes'));
  if (!list.length) box.append(el('p', 'quiet', 'Nothing reported. Sellers can report a sale, but only you can remove it.'));
  for (const s of list) {
    const c = el('div', 'flagged'), b = el('div', 'two even'), rm = el('button', 'secondary danger', s.paid ? 'Remove payment' : 'Remove sale'), keep = el('button', 'secondary', 'Keep it');
    c.append(aRow(s.paid ? whoName(s.who) + ' paid back' : saleText(s), fmtDay(s.t, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + new Date(s.t).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) + '. ' + paidBy(s), rand(s.paid || s.total)));
    rm.onclick = async () => { rm.disabled = keep.disabled = true; await adminRemove(s); renderHome(); };
    keep.onclick = async () => { rm.disabled = keep.disabled = true; await adminSave([{ kind: 'flag', id: s.id, deleted: true }]); renderHome(); };
    b.append(rm, keep); c.append(b); box.append(c);
  }
  box.append(el('h3', '', 'Payments'));
  for (const [name, mode] of [['Today', 'day'], ['This week', 'week'], ['This month', 'month']]) { const s = summarise(salesIn(period(mode, Date.now()))); box.append(aRow(name, 'Cash ' + rand(s.pay.cash) + ', card ' + rand(s.pay.card) + (s.pay.owe ? ', owing ' + rand(s.pay.owe) : ''), rand(s.total))); }
}
$('aSales').onclick = () => { $('adminDlg').close(); $('openSales').click(); };

// ---- Look screen ----
let draft = {};
function showDraft() {
  paint($('aPreview'), isColour(draft.main) ? draft.main : DEFAULT_LOOK.main, isColour(draft.accent) ? draft.accent : DEFAULT_LOOK.accent);
  $('pvName').textContent = $('aName').value.trim() || DEFAULT_LOOK.name;
  $('pvIcon').hidden = !draft.logo; if (draft.logo) $('pvIcon').src = draft.logo; $('aNoIcon').hidden = !draft.logo;
  $('aMain').value = draft.main; $('aAccent').value = draft.accent;
  for (const b of $('aLooks').children) b.setAttribute('aria-pressed', b.dataset.c === draft.main + draft.accent);
  const ok = goodColours(draft.main, draft.accent);
  $('aLookErr').textContent = ok ? '' : 'These colours are too hard to read together. Make the main colour darker, or the button colour lighter.';
  $('aLookSave').disabled = !ok;
}
for (const [n, m, a] of LOOKS) {
  const b = el('button', 'swatch', n), dot = el('i'); b.type = 'button'; dot.style.background = `linear-gradient(90deg, ${m} 50%, ${a} 50%)`; b.prepend(dot); b.dataset.c = m + a;
  b.onclick = () => { draft.main = m; draft.accent = a; showDraft(); }; $('aLooks').append(b);
}
$('openLook').onclick = () => { draft = { main: look.main || DEFAULT_LOOK.main, accent: look.accent || DEFAULT_LOOK.accent, logo: look.logo || '' }; $('aName').value = shopName(); $('aIcon').value = ''; adminView('aLook', 'Name, icon and colours'); showDraft(); };
$('aName').oninput = showDraft; $('aMain').oninput = () => { draft.main = $('aMain').value; showDraft(); }; $('aAccent').oninput = () => { draft.accent = $('aAccent').value; showDraft(); };
$('aNoIcon').onclick = () => { draft.logo = ''; $('aIcon').value = ''; showDraft(); };
$('aIcon').onchange = async () => {
  const f = $('aIcon').files[0]; if (!f) return;
  const url = URL.createObjectURL(f), img = new Image();
  try {
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    for (const size of [160, 128, 96, 64]) { // shrunk so it travels to every device quickly
      const c = document.createElement('canvas'), k = size / Math.max(img.width, img.height); c.width = c.height = size;
      c.getContext('2d').drawImage(img, (size - img.width * k) / 2, (size - img.height * k) / 2, img.width * k, img.height * k);
      draft.logo = c.toDataURL('image/png'); if (draft.logo.length < 40000) break;
    }
    showDraft();
  } catch { $('aLookErr').textContent = 'That file could not be read as a picture. Use a PNG or JPG.'; }
  URL.revokeObjectURL(url);
};
$('aLook').onsubmit = async e => {
  e.preventDefault(); $('aLookSave').disabled = true;
  const next = { ...look, name: $('aName').value.trim().slice(0, 24) || DEFAULT_LOOK.name, main: draft.main, accent: draft.accent, logo: draft.logo };
  if (await adminSave([{ kind: 'setting', id: 'look', data: next }])) { openAdmin(); toast('Saved. Every device changes by itself.'); }
  $('aLookSave').disabled = false;
};

// ---- Shop setup screen ----
function catRow(name) {
  const r = el('div', 'catRow'), i = el('input'), x = el('button', '', '×'); i.value = name; i.maxLength = 16; i.dataset.was = name; i.setAttribute('aria-label', 'Category name');
  x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + (name || 'this category')); x.onclick = () => r.remove(); r.append(i, x); return r;
}
$('openSetup').onclick = () => {
  $('aCats').replaceChildren(...CATS.map(catRow)); $('aSetupErr').textContent = ''; $('aLockPrices').checked = !!look.lock; $('aOwe').checked = canOwe();
  $('aSvc').replaceChildren(...Object.entries(SERVICES).map(([k, n]) => { const l = el('label', 'tick'), c = el('input'); c.type = 'checkbox'; c.value = k; c.checked = !look.svc || look.svc.includes(k); l.append(c, ' ' + n); return l; }));
  adminView('aSetup', 'Shop setup');
};
$('aAddCat').onclick = () => { const r = catRow(''); $('aCats').append(r); r.firstChild.focus(); };
$('aSetup').onsubmit = async e => {
  e.preventDefault(); const rows = [...$('aCats').querySelectorAll('input')].map(i => [i.dataset.was, i.value.trim()]).filter(r => r[1]), cats = rows.map(r => r[1]), err = m => { $('aSetupErr').textContent = m; };
  if (!cats.length) return err('Keep at least one category.');
  if (cats.length > 11) return err('Use 11 categories or fewer, so the buttons stay easy to tap.');
  if (new Set(cats.map(c => c.toLowerCase())).size < cats.length || cats.some(c => c.toLowerCase() === 'all')) return err('Each category needs its own name.');
  $('aSetupSave').disabled = true;
  const to = new Map(rows.filter(r => r[0]).map(r => [r[0], r[1]])), moved = items.map(i => { const c = to.get(i.cat) || (cats.includes(i.cat) ? i.cat : cats.at(-1)); return c === i.cat ? i : { ...i, cat: c }; }), touched = moved.filter((i, k) => i !== items[k]).map(i => i.id);
  if (await adminSave([{ kind: 'setting', id: 'look', data: { ...look, cats, svc: [...$('aSvc').querySelectorAll(':checked')].map(c => c.value), lock: $('aLockPrices').checked, noOwe: !$('aOwe').checked } }])) {
    if (touched.length) { putItems(moved, touched); renderGrid(); }
    openAdmin(); toast('Saved. Every device changes by itself.');
  }
  $('aSetupSave').disabled = false;
};

// ---- Password screen ----
$('openPass').onclick = () => { $('aNew').value = $('aNew2').value = ''; $('aPassErr').textContent = ''; adminView('aPass', 'Change password'); };
$('aPass').onsubmit = async e => {
  e.preventDefault(); const a = $('aNew').value;
  if (a.length < 8) { $('aPassErr').textContent = 'Use at least 8 characters.'; return; }
  if (a !== $('aNew2').value) { $('aPassErr').textContent = 'The two passwords are not the same.'; return; }
  try { await rpc('till_admin_password', { p_code: shop.code, p_token: adminToken, p_new: a }); openAdmin(); toast('Password changed'); }
  catch (x) { $('aPassErr').textContent = x.message === 'not admin' ? 'Admin has closed. Open it again with the current password.' : 'Not changed. Check the internet and try again.'; }
};
