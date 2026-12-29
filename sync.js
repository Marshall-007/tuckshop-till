'use strict';
// Keeps items and sales the same on every connected device.
// Everything is saved on the device first, then sent; without internet it waits and sends later.
const syncReady = !!(window.SYNC && SYNC.url && SYNC.key);
let shop = load('shop', null);          // {code, rev}
// Read everything once more after updating, to pick up shared settings older versions skipped.
if (shop && load('knows', 0) < 4) { shop.rev = 0; save('shop', shop); }
save('knows', 4);
let out = load('outbox', {});           // changes not sent yet: 'item:id' or 'sale:id' -> record
let syncing = false, syncState = '', fails = 0, waitTill = 0, lastBusy = Date.now(), lastSync = 0;

const queue = rec => { lastBusy = Date.now(); if (shop) out[rec.kind + ':' + rec.id] = { ...rec, n: newId() }; };
const saveOut = () => save('outbox', out);
const rpc = async (fn, body) => {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(SYNC.url + '/rest/v1/rpc/' + fn, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', apikey: SYNC.key }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(j?.message || 'Error ' + r.status), { refused: j?.message === 'wrong code', off: j?.message === 'switched off' });
    return j;
  } finally { clearTimeout(t); }
};

function setState(s) {
  syncState = s;
  $('syncNote').textContent = !shop ? 'This device only' : s === 'ok' ? 'All devices synced' : s === 'refused' ? 'Shop link not accepted' : s === 'off' ? 'Switched off' : Object.keys(out).length ? 'Offline, will sync' : 'Connecting';
  $('syncNote').className = shop && s !== 'ok' ? 'wait' : '';
  if (shop && (s === 'off' || s === 'ok')) { save('off', s === 'off'); showOff(); }
}

// OMNATIX can switch a shop's till off. Sales already on the device stay on it and are still sent once it is on again.
function showOff() { $('offNote').hidden = !(shop && load('off', false)); }
showOff();

// Keeps the device from filling up: sales older than two months that are already in the shared copy are taken off it.
function trimSales() {
  const from = sales.length > 15000 ? Date.now() - 31 * 86400000 : keptFrom();
  if (!shop || !sales.some(s => s.t < from && !s.who)) return; // what customers owe is always kept
  const keep = sales.filter(s => s.t >= from || s.who || out['sale:' + s.id]);
  if (keep.length !== sales.length && save('sales', keep)) sales = keep;
}

function applyRows(rows) {
  if (rows.length) lastBusy = Date.now();
  let changed = false;
  const byId = new Map(items.map(i => [i.id, i])), saleIds = new Map(sales.map(s => [s.id, s]));
  for (const r of rows) {
    if (out[r.kind + ':' + r.id]) continue; // this device has a newer change waiting to go
    if (r.kind === 'setting') { if (r.id === 'fees' && r.data) { fees = r.data; save('fees', fees); } if (r.id.startsWith('cust-') && r.data) { customers[r.id.slice(5)] = r.data; save('customers', customers); changed = true; } if (r.id === 'look' && r.data) { look = r.data; save('look', look); applyLook(); } continue; }
    if (r.kind === 'flag') { if (r.deleted) delete flags[r.id]; else flags[r.id] = r.data?.t || 1; save('flags', flags); changed = true; continue; }
    if (r.kind !== 'item' && r.kind !== 'sale') continue;
    const map = r.kind === 'item' ? byId : saleIds;
    if (r.deleted) changed = map.delete(r.id) || changed;
    else if (JSON.stringify(map.get(r.id)) !== JSON.stringify({ ...r.data, id: r.id })) { map.set(r.id, { ...r.data, id: r.id }); changed = true; }
  }
  if (!changed) return true;
  items = [...byId.values()]; sales = [...saleIds.values()].sort((a, b) => a.t - b.t);
  if (!save('items', items) || !save('sales', sales)) return false;
  for (const id of Object.keys(cart)) if (!byId.has(id)) delete cart[id];
  save('cart', cart); renderGrid(); renderToday();
  if ($('pricesDlg').open && !$('pList').hidden) renderCards();
  refreshOwe(); renderChange(); if ($('salesDlg').open) refreshSales(); if ($('adminDlg').open && !$('aHome').hidden && !$('aHomeBody').querySelector(':disabled')) renderHome();
  return true;
}

async function syncNow() {
  if (!syncReady || !shop || syncing) return;
  syncing = true; lastSync = Date.now();
  try {
    for (;;) {
      const batch = Object.entries(out).slice(0, 200);
      const res = await rpc('till_sync', { p_version: 4, p_code: shop.code, p_token: adminToken, p_since: shop.rev, p_changes: batch.map(([, { n, ...r }]) => r) });
      for (const [k, r] of batch) if (out[k]?.n === r.n) delete out[k];
      saveOut();
      if (!applyRows(res.rows)) break;
      shop.rev = res.rev; save('shop', shop);
      if (!res.more && !Object.keys(out).length) break;
    }
    fails = 0; setState('ok'); trimSales();
  } catch (e) { if (++fails >= 3) waitTill = Date.now() + 25000; setState(e.refused ? 'refused' : e.off ? 'off' : 'wait'); }
  syncing = false;
}

// A device joining the shop: takes the shared prices, and adds any sales and new items of its own.
async function joinShop(code) {
  const probe = await rpc('till_sync', { p_version: 4, p_code: code, p_since: 0 });
  const rows = [...probe.rows]; let rev = probe.rev, more = probe.more;
  while (more) { const p = await rpc('till_sync', { p_version: 4, p_code: code, p_since: rev }); rows.push(...p.rows); rev = p.rev; more = p.more; }
  const mine = { items, sales, fees };
  save('before-sharing', mine);
  const names = new Set(rows.filter(r => r.kind === 'item' && !r.deleted).map(r => r.data.name.toLowerCase()));
  const known = new Set(rows.map(r => r.kind + ':' + r.id));
  const extra = mine.items.filter(i => !i.id.startsWith('d-') && !known.has('item:' + i.id) && !names.has(i.name.toLowerCase()));
  const own = mine.sales.filter(s => !known.has('sale:' + s.id));
  shop = { code, rev }; out = {};
  extra.forEach(i => queue({ kind: 'item', id: i.id, data: i }));
  own.forEach(s => queue({ kind: 'sale', id: s.id, data: s }));
  if (fees && !known.has('setting:fees')) queue({ kind: 'setting', id: 'fees', data: fees });
  for (const [id, c] of Object.entries(customers)) if (!known.has('setting:cust-' + id)) queue({ kind: 'setting', id: 'cust-' + id, data: c });
  saveOut(); items = extra; sales = own;
  save('items', items); applyRows(rows); save('shop', shop); renderGrid(); renderToday();
  await syncNow();
}

// ---- Screen ----
const readCode = s => (s.trim().match(/([a-z2-9]{20})\/?$/) || [])[1] || '';
const joinLink = () => location.origin + location.pathname + '#shop=' + shop.code;
function openShare(pre) {
  $('shOn').hidden = !shop; $('shOff').hidden = !!shop; $('shErr').textContent = ''; $('shCode').value = pre || '';
  if (shop) $('shLink').value = joinLink();
  showView('pShare', shop ? 'Shared devices' : pre ? 'Connect this device' : 'Share across devices');
}
const shareError = e => { $('shErr').textContent = e.refused ? 'That shop code was not accepted. Check the link and try again.' : e.off ? 'This shop is switched off. Contact OMNATIX on 081 347 1724.' : 'Could not connect. Check the internet and try again. Nothing on this device was changed.'; };
async function shareRun(btn, fn) {
  btn.disabled = true; $('shErr').textContent = '';
  try { await fn(); openShare(); } catch (e) { shareError(e); }
  btn.disabled = false; setState(syncState);
}
if (syncReady) {
  $('openShare').hidden = $('openAdmin').hidden = $('admLink').hidden = false; $('syncNote').hidden = false;
  $('openShare').onclick = () => openShare();
  $('shJoin').onclick = () => { const c = readCode($('shCode').value); if (!c) { $('shErr').textContent = 'Paste the full link from the other device.'; return; } shareRun($('shJoin'), () => joinShop(c)); };
  $('shCopy').onclick = async () => { try { await navigator.clipboard.writeText(joinLink()); $('shCopy').textContent = 'Link copied'; setTimeout(() => { $('shCopy').textContent = 'Copy link'; }, 2500); } catch { $('shLink').select(); } };
  setState('');
  const fromLink = () => {
    if (!location.hash.startsWith('#shop=')) return;
    const c = readCode(location.hash.slice(6)); history.replaceState(null, '', location.pathname);
    if (c && !shop) { if (!$('pricesDlg').open) $('openPrices').click(); openShare(c); }
  };
  fromLink(); addEventListener('hashchange', fromLink);
  syncNow();
  setInterval(() => { if (!document.hidden && (!fails || Date.now() > waitTill) && (Object.keys(out).length || Date.now() - lastSync > (Date.now() - lastBusy < 120000 ? 4500 : 19500))) syncNow(); }, 5000); // quick while the shop is busy, slower when quiet to save data; // without internet it tries less often, to save the battery
  addEventListener('online', syncNow);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
}
// The same till open in a second tab.
addEventListener('storage', e => {
  if (!['till.items', 'till.sales', 'till.outbox', 'till.shop', 'till.fees', 'till.flags', 'till.look', 'till.customers'].includes(e.key)) return;
  items = load('items', items); sales = load('sales', sales); out = load('outbox', {}); shop = load('shop', null); fees = load('fees', null); flags = load('flags', {}); customers = load('customers', {}); look = load('look', {}); applyLook();
  renderGrid(); renderToday();
});
