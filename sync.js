'use strict';
// Keeps items and sales the same on every connected device.
// Everything is saved on the device first, then sent; without internet it waits and sends later.
const syncReady = !!(window.SYNC && SYNC.url && SYNC.key);
let shop = load('shop', null);          // {code, rev}
// Read everything once more after updating, to pick up shared settings older versions skipped.
if (shop && !load('knowsSettings', false)) { shop.rev = 0; save('shop', shop); }
save('knowsSettings', true);
let out = load('outbox', {});           // changes not sent yet: 'item:id' or 'sale:id' -> record
let syncing = false, syncState = '', fails = 0, waitTill = 0;

const queue = rec => { if (shop) out[rec.kind + ':' + rec.id] = { ...rec, n: newId() }; };
const saveOut = () => save('outbox', out);
const rpc = async (fn, body) => {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(SYNC.url + '/rest/v1/rpc/' + fn, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', apikey: SYNC.key }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(j?.message || 'Error ' + r.status), { refused: j?.message === 'wrong code' });
    return j;
  } finally { clearTimeout(t); }
};

function setState(s) {
  syncState = s;
  $('syncNote').textContent = !shop ? 'This device only' : s === 'ok' ? 'All devices synced' : s === 'refused' ? 'Shop code not accepted' : Object.keys(out).length ? 'Offline, will sync' : 'Connecting';
  $('syncNote').className = shop && s !== 'ok' ? 'wait' : '';
}

function applyRows(rows) {
  let changed = false;
  const byId = new Map(items.map(i => [i.id, i])), saleIds = new Map(sales.map(s => [s.id, s]));
  for (const r of rows) {
    if (out[r.kind + ':' + r.id]) continue; // this device has a newer change waiting to go
    if (r.kind === 'setting') { if (r.id === 'fees' && r.data) { fees = r.data; save('fees', fees); } continue; }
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
  if ($('salesDlg').open) refreshSales();
  return true;
}

async function syncNow() {
  if (!syncReady || !shop || syncing) return;
  syncing = true;
  try {
    for (;;) {
      const batch = Object.entries(out).slice(0, 200);
      const res = await rpc('till_sync', { p_version: 2, p_code: shop.code, p_since: shop.rev, p_changes: batch.map(([, { n, ...r }]) => r) });
      for (const [k, r] of batch) if (out[k]?.n === r.n) delete out[k];
      saveOut();
      if (!applyRows(res.rows)) break;
      shop.rev = res.rev; save('shop', shop);
      if (!res.more && !Object.keys(out).length) break;
    }
    fails = 0; setState('ok');
  } catch (e) { if (++fails >= 3) waitTill = Date.now() + 25000; setState(e.refused ? 'refused' : 'wait'); }
  syncing = false;
}

// First device: its items and all its past sales become the shared copy.
async function startSharing() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const code = [...crypto.getRandomValues(new Uint8Array(20))].map(b => abc[b % abc.length]).join('');
  if (!await rpc('till_start', { p_code: code })) throw new Error('taken');
  save('before-sharing', { items, sales, fees });
  shop = { code, rev: 0 }; save('shop', shop);
  items.forEach(i => queue({ kind: 'item', id: i.id, data: i }));
  sales.forEach(s => queue({ kind: 'sale', id: s.id, data: s }));
  if (fees) queue({ kind: 'setting', id: 'fees', data: fees });
  saveOut(); save('items', items);
  await syncNow();
}

// Every other device: takes the shared prices, and adds any sales and new items of its own.
async function joinShop(code) {
  const probe = await rpc('till_sync', { p_version: 2, p_code: code, p_since: 0 });
  const rows = [...probe.rows]; let rev = probe.rev, more = probe.more;
  while (more) { const p = await rpc('till_sync', { p_version: 2, p_code: code, p_since: rev }); rows.push(...p.rows); rev = p.rev; more = p.more; }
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
  saveOut(); items = extra; sales = own;
  save('items', items); applyRows(rows); save('shop', shop); renderGrid(); renderToday();
  await syncNow();
}

// ---- Screen ----
const readCode = s => (s.trim().match(/([a-z2-9]{20})\/?$/) || [])[1] || '';
const joinLink = () => location.origin + location.pathname + '#shop=' + shop.code;
function openShare(pre) {
  $('shOn').hidden = !shop; $('shOff').hidden = !!shop; $('shErr').textContent = ''; $('shCode').value = pre || '';
  $('shStartBox').hidden = !!pre;
  if (shop) $('shLink').value = joinLink();
  showView('pShare', shop ? 'Shared devices' : pre ? 'Connect this device' : 'Share across devices');
}
const shareError = e => { $('shErr').textContent = e.refused ? 'That shop code was not accepted. Check the link and try again.' : e.message === 'taken' ? 'Sharing was already started on another device. Open its link here, or paste it above.' : 'Could not connect. Check the internet and try again. Nothing on this device was changed.'; };
async function shareRun(btn, fn) {
  btn.disabled = true; $('shErr').textContent = '';
  try { await fn(); openShare(); } catch (e) { shareError(e); }
  btn.disabled = false; setState(syncState);
}
if (syncReady) {
  $('openShare').hidden = false; $('syncNote').hidden = false;
  $('openShare').onclick = () => openShare();
  $('shStart').onclick = () => shareRun($('shStart'), startSharing);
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
  setInterval(() => { if (!document.hidden && (!fails || Date.now() > waitTill)) syncNow(); }, 5000); // without internet it tries less often, to save the battery
  addEventListener('online', syncNow);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
}
// The same till open in a second tab.
addEventListener('storage', e => {
  if (!['till.items', 'till.sales', 'till.outbox', 'till.shop', 'till.fees'].includes(e.key)) return;
  items = load('items', items); sales = load('sales', sales); out = load('outbox', {}); shop = load('shop', null); fees = load('fees', null);
  renderGrid(); renderToday();
});
