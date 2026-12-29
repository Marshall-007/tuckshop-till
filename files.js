'use strict';
// Reads and writes Excel (.xlsx) and CSV files on the device itself. Nothing is uploaded anywhere.

class FileProblem extends Error {} // carries a message meant for the person

// ---- Reading ----
async function unzip(buf) {
  const v = new DataView(buf), u = new Uint8Array(buf), files = {};
  let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new FileProblem('That does not look like an Excel file.');
  for (let n = v.getUint16(e + 10, true), p = v.getUint32(e + 16, true); n--;) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl)), from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = u.subarray(from, from + size);
    files[name] = async () => {
      if (!method) return new TextDecoder().decode(raw);
      if (!window.DecompressionStream) throw new FileProblem('This browser is too old to open Excel files. Save the file as CSV and try again.');
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    p += 46 + nl + xl + cl;
  }
  return files;
}
const tags = (n, t) => [...n.getElementsByTagNameNS('*', t)];
async function readXlsx(buf) {
  const z = await unzip(buf), xml = async f => new DOMParser().parseFromString(await z[f](), 'application/xml');
  if (!z['xl/workbook.xml']) throw new FileProblem('That does not look like an Excel file.');
  const rels = Object.fromEntries(tags(await xml('xl/_rels/workbook.xml.rels'), 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const shared = z['xl/sharedStrings.xml'] ? tags(await xml('xl/sharedStrings.xml'), 'si').map(si => tags(si, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('')) : [];
  const sheets = [];
  for (const s of tags(await xml('xl/workbook.xml'), 'sheet')) {
    if (s.getAttribute('state') && s.getAttribute('state') !== 'visible') continue;
    const target = rels[s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')], path = target?.startsWith('/') ? target.slice(1) : 'xl/' + target;
    if (!z[path]) continue;
    const rows = [];
    tags(await xml(path), 'row').forEach((r, k) => {
      const row = rows[(+r.getAttribute('r') || k + 1) - 1] = [];
      tags(r, 'c').forEach((c, j) => {
        const ref = (c.getAttribute('r') || '').match(/^[A-Z]+/), col = ref ? [...ref[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : j;
        const t = c.getAttribute('t'), val = tags(c, 'v')[0]?.textContent;
        row[col] = t === 's' ? shared[+val] : t === 'inlineStr' ? tags(c, 't').map(x => x.textContent).join('') : t === 'str' || t === 'b' || t === 'e' ? val : val == null || val === '' ? undefined : +val;
      });
    });
    sheets.push({ name: s.getAttribute('name'), rows: Array.from(rows, r => Array.from(r || [], c => c ?? '')) });
  }
  return sheets;
}
function readCsv(buf) {
  const u = new Uint8Array(buf); let text;
  if ((u[0] === 0xff && u[1] === 0xfe) || (u[0] === 0xfe && u[1] === 0xff)) text = new TextDecoder(u[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buf);
  else try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); }
  let sep = text.match(/^\uFEFF?sep=(.)\r?\n/i); if (sep) text = text.slice(sep[0].length); sep = sep?.[1];
  if (!sep) { const top = text.split(/\r?\n/).slice(0, 5).join('\n').replace(/"[^"]*"/g, ''); sep = [';', '\t', ','].map(s => [s, top.split(s).length]).sort((a, b) => b[1] - a[1])[0][0]; }
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && !cell) q = true;
    else if (ch === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (ch === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += ch;
  }
  rows.at(-1).push(cell);
  return [{ name: 'CSV', rows: rows.map(r => r.map(c => c.trim().replace(/^'(?=[=+\-@])/, ''))) }];
}

// ---- Understanding a price list ----
const filePrice = x => {
  if (typeof x === 'number') return Math.round(x * 100);
  let s = String(x).trim(); const c = s.match(/^(\d+)\s*c$/i); if (c) return +c[1];
  s = s.replace(/^(R|ZAR)\s*/i, '').replace(/[\s\u00a0]/g, ''); if (/,.*\./.test(s)) s = s.replace(/,/g, '');
  return cents(s);
};
const fileCat = x => { const s = String(x ?? '').trim(); return CATS.find(c => c.toLowerCase() === s.toLowerCase()) || [[/drink|juice|beer|alcohol|beverage/i, 'Drinks'], [/cigar|smok|tobacco|lighter/i, 'Smokes'], [/sweet|snack|bak(ed|ery)|chips/i, 'Sweets'], [/grocer|food|pantry|dairy|meat/i, 'Food'], [/house|toilet|clean|home|other/i, 'Home']].find(([r]) => r.test(s))?.[1]; };
function findColumns(rows) {
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const h = rows[r].map(c => String(c).trim().toLowerCase()), at = (...res) => { for (const re of res) { const k = h.findIndex(x => re.test(x)); if (k >= 0) return k; } return -1; };
    const name = at(/^(item|product|name|description)\b/, /\b(item|product|name)\b/), price = at(/sell/, /^(new )?price/, /price(?!.*cost)/, /amount|rand/), service = at(/^service$/);
    if (service >= 0) return { r, service, amount: at(/^amount/), pays: at(/pays/), fee: at(/fee/) };
    if (h.includes('quantity') && at(/^date$/) >= 0) return { sales: true };
    if (name >= 0 && price >= 0 && name !== price) return { r, name, price, cat: at(/categ|group|type|section/), dep: at(/deposit|bottle/) };
  }
  // No headings: the first column of words and the first column of prices after it.
  const body = rows.filter(r => r.some(c => c !== '')), w = Math.max(0, ...body.map(r => r.length));
  const share = (c, f) => body.filter(r => r[c] !== undefined && r[c] !== '' && f(r[c])).length / (body.length || 1);
  for (let n = 0; n < w; n++) if (share(n, x => typeof x === 'string' && isNaN(filePrice(x))) > 0.6)
    for (let p = n + 1; p < w; p++) if (share(p, x => filePrice(x) > 0) > 0.6) return { r: -1, name: n, price: p, cat: -1, dep: -1 };
  return null;
}
function planImport(sheets) {
  const next = items.map(i => ({ ...i })), byName = new Map(next.map(i => [i.name.trim().toLowerCase(), i])), was = new Map(items.map(i => [i.id, i]));
  const plan = { added: [], changed: [], same: 0, skipped: [], services: 0, next, fees: null }, seen = new Map();
  let found = false, sawSales = false;
  for (const { rows } of sheets) {
    const c = findColumns(rows); if (!c) continue;
    if (c.sales) { sawSales = true; continue; }
    if (c.service != null && c.service >= 0) { planServices(rows, c, plan); continue; }
    if (found) continue; // one price list per file; other sheets are usually the same list again
    found = true;
    rows.forEach((row, k) => {
      if (k <= c.r || !row.some(x => x !== '')) return;
      const name = String(row[c.name] ?? '').trim(), raw = row[c.price] ?? '', price = filePrice(raw), key = name.toLowerCase(), skip = why => plan.skipped.push('Row ' + (k + 1) + (name ? ', ' + name : '') + ': ' + why);
      if (!name) return skip('no item name');
      if (raw === '') return skip('no price');
      if (price === 0) return skip('the price is 0');
      if (!(price > 0)) return skip('the price “' + raw + '” is not an amount');
      if (seen.has(key)) return seen.get(key) === price ? undefined : skip('listed twice, so the first price is used');
      seen.set(key, price);
      const cat = c.cat >= 0 ? fileCat(row[c.cat]) : undefined, d = c.dep >= 0 && String(row[c.dep] ?? '').trim() !== '' ? filePrice(row[c.dep]) : undefined; // blank leaves the deposit alone, 0 removes it
      if (d !== undefined && isNaN(d)) return skip('the bottle deposit is not an amount');
      const old = byName.get(key);
      if (!old) { const i = { id: newId(), name, price, cat: cat || 'Home', dep: d || 0 }; next.push(i); byName.set(key, i); plan.added.push(i); return; }
      const what = [];
      if (old.price !== price) { what.push(rand(old.price) + ' to ' + rand(price)); old.price = price; }
      if (cat && cat !== (old.cat || 'Home')) { what.push((old.cat || 'Home') + ' to ' + cat); old.cat = cat; }
      if (d !== undefined && d !== (old.dep || 0)) { what.push('bottle deposit ' + rand(old.dep || 0) + ' to ' + rand(d)); old.dep = d; }
      if (what.length) plan.changed.push([old, what.join(', ')]); else plan.same++;
    });
  }
  if (!found && !plan.fees) throw new FileProblem(sawSales ? 'This is a sales export, not a price list. Sales cannot be imported.' : 'I could not find item names and prices in this file. It needs a column called Item and a column called Price.');
  return plan;
}
function planServices(rows, c, plan) {
  const now = fees || startFees(), next = {};
  rows.forEach((row, k) => {
    if (k <= c.r || !row.some(x => x !== '')) return;
    const type = Object.keys(SERVICES).find(t => SERVICES[t].toLowerCase() === String(row[c.service]).trim().toLowerCase()), to = filePrice(row[c.amount] ?? ''), skip = why => plan.skipped.push('Service prices, row ' + (k + 1) + ': ' + why);
    if (!type) return skip('unknown service “' + row[c.service] + '”');
    const paid = c.pays >= 0 ? filePrice(row[c.pays] ?? '') : NaN, fee = isNaN(paid) ? filePrice(row[c.fee] ?? '') : paid - to;
    if (!(to > 0) || !(fee >= 0)) return skip('the amounts are not right');
    const l = next[type] ??= []; if (l.some(x => x.to === to)) return skip(short(to) + ' is listed twice'); l.push({ to, fee });
  });
  for (const l of Object.values(next)) l.sort((a, b) => a.to - b.to);
  const all = { ...now, ...next };
  plan.services = Object.keys(next).filter(t => JSON.stringify(next[t]) !== JSON.stringify(now[t] || [])).length;
  if (Object.keys(next).length) plan.fees = all;
}

// ---- Writing ----
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let at = 0, dirSize = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), d = enc.encode(text); let crc = -1; for (const b of d) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8); crc = ~crc >>> 0;
    const h = (sig, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let p = 0; const w2 = x => { v.setUint16(p, x, true); p += 2; }, w4 = x => { v.setUint32(p, x, true); p += 4; }; w4(sig); if (extra) w2(20); w2(20); w2(0x800); w2(0); w2(0); w2(0x21); w4(crc); w4(d.length); w4(d.length); w2(n.length); w2(0); if (extra) { w2(0); w2(0); w2(0); w4(0); w4(at); } return v.buffer; };
    dir.push(h(0x02014b50, true), n); dirSize += 46 + n.length;
    parts.push(h(0x04034b50), n, d); at += 30 + n.length + d.length;
  }
  const e = new DataView(new ArrayBuffer(22)), c = Object.keys(files).length; e.setUint32(0, 0x06054b50, true); e.setUint16(8, c, true); e.setUint16(10, c, true); e.setUint32(12, dirSize, true); e.setUint32(16, at, true);
  return new Blob([...parts, ...dir, e.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const money = c => ({ m: c / 100 }), day = t => { const d = new Date(t); return { d: Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000 + 25569 }; };
const colName = n => (n >= 26 ? String.fromCharCode(64 + Math.floor(n / 26)) : '') + String.fromCharCode(65 + n % 26);
function makeXlsx(sheets) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', O = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/';
  const cell = (v, r, c, bold) => { const ref = ' r="' + colName(c) + (r + 1) + '"'; if (v == null || v === '') return ''; if (v.m != null) return '<c' + ref + ' s="2"><v>' + v.m + '</v></c>'; if (v.d != null) return '<c' + ref + ' s="3"><v>' + v.d + '</v></c>'; if (typeof v === 'number') return '<c' + ref + '><v>' + v + '</v></c>'; return '<c' + ref + ' t="inlineStr"' + (bold ? ' s="1"' : '') + '><is><t xml:space="preserve">' + esc(v) + '</t></is></c>'; };
  const files = {
    '[Content_Types].xml': head + '<Types xmlns="' + P + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>',
    '_rels/.rels': head + '<Relationships xmlns="' + P + 'relationships"><Relationship Id="rId1" Type="' + O + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': head + '<workbook xmlns="' + M + '" xmlns:r="' + O + '"><sheets>' + sheets.map((s, i) => '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': head + '<Relationships xmlns="' + P + 'relationships">' + sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + O + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + O + '/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml': head + '<styleSheet xmlns="' + M + '"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' };
  sheets.forEach((s, i) => {
    const width = c => Math.min(40, Math.max(11, ...s.rows.slice(0, 300).map(r => (typeof r[c] === 'string' ? r[c].length : 0) + 2)));
    files['xl/worksheets/sheet' + (i + 1) + '.xml'] = head + '<worksheet xmlns="' + M + '"><sheetViews><sheetView workbookViewId="0"' + (i ? '' : ' tabSelected="1"') + '><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + s.rows[0].map((_, c) => '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + width(c) + '" customWidth="1"/>').join('') + '</cols><sheetData>' + s.rows.map((r, k) => '<row r="' + (k + 1) + '">' + r.map((v, c) => cell(v, k, c, !k)).join('') + '</row>').join('') + '</sheetData></worksheet>';
  });
  return zip(files);
}
function makeCsv(rows) {
  const val = v => v == null ? '' : v.m != null ? v.m.toFixed(2) : v.d != null ? new Date((v.d - 25569) * 86400000).toISOString().slice(0, 10) : typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : String(v);
  return new Blob(['\uFEFF' + rows.map(r => r.map(v => { const s = val(v); return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv' });
}
async function giveFile(blob, name) {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1), file = new File([blob], name, { type: blob.type });
  if (ios && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const itemRows = () => [['Item', 'Category', 'Price', 'Bottle deposit'], ...[...items].sort((a, b) => a.name.localeCompare(b.name)).map(i => [i.name, i.cat || 'Home', money(i.price), i.dep ? money(i.dep) : ''])];
const serviceRows = () => [['Service', 'Amount (cashback: up to)', 'Customer pays', 'Fee'], ...Object.keys(SERVICES).flatMap(k => feeList(k).map(r => [SERVICES[k], money(r.to), k === 'cashback' ? '' : money(r.to + r.fee), money(r.fee)]))];
function salesRows(list) {
  const cat = new Map(items.map(i => [i.name, i.cat])), rows = [['Date', 'Time', 'Sale', 'Item', 'Type', 'Quantity', 'Price each', 'Amount', 'Cashback given out', 'Paid by']];
  list.forEach((s, n) => { for (const l of s.lines) {
    const cb = l.svc === 'cashback', type = cb ? 'Cashback' : summariseLine(l, cat);
    rows.push([day(s.t), new Date(s.t).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }), n + 1, l.name, type, l.qty, cb ? '' : money(l.price), cb ? '' : money(l.price * l.qty), cb ? money(l.price) : '', paidBy(s)]);
  } });
  return rows;
}
function dayRows(list) {
  const days = new Map(); for (const s of list) { const k = dayKey(s.t); if (!days.has(k)) days.set(k, []); days.get(k).push(s); }
  const sums = [...days.values()].map(l => [l[0].t, summarise(l)]), used = GROUPS.filter(g => sums.some(([, s]) => s.groups.some(x => x[0] === g)));
  return [['Date', 'Number of sales', 'Sales total', 'Cash', 'Card', ...used, 'Cashback given out', 'Charged on card with cashback'], ...sums.map(([t, s]) => [day(t), s.n, money(s.total), money(s.pay.cash), money(s.pay.card), ...used.map(g => money(s.groups.find(x => x[0] === g)?.[1] || 0)), money(s.cb.out), money(s.cb.card)])];
}
const stamp = (t = Date.now()) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const salesBook = list => [{ name: 'Daily totals', rows: dayRows(list) }, { name: 'Every sale', rows: salesRows(list) }];

// ---- Screen ----
let importPlan = null;
function openFiles() { importPlan = null; $('fileErr').textContent = ''; $('fileMain').hidden = false; $('filePlan').hidden = $('fileFoot').hidden = true; showView('pFiles', 'Import and export'); $('pFiles').querySelector('.dlgBody').scrollTop = 0; }
$('openFiles').onclick = openFiles;
$('pickFile').onclick = () => $('fileInput').click();
$('fileInput').onchange = async () => {
  const f = $('fileInput').files[0]; $('fileInput').value = ''; if (!f) return;
  $('fileErr').textContent = '';
  try {
    if (f.size > 10e6) throw new FileProblem('That file is too big to be a price list.');
    const buf = await f.arrayBuffer(), u = new Uint8Array(buf);
    if (u[0] === 0xd0 && u[1] === 0xcf) throw new FileProblem('This is an old or password-protected Excel file. Save it as a normal .xlsx or as CSV, then try again.');
    showPlan(planImport(u[0] === 0x50 && u[1] === 0x4b ? await readXlsx(buf) : readCsv(buf)), f.name);
  } catch (e) { $('fileErr').textContent = e instanceof FileProblem ? e.message : 'That file could not be read. Try saving it as CSV.'; }
};
function showPlan(p, name) {
  importPlan = p;
  const box = $('filePlan'), n = p.added.length + p.changed.length + p.services, row = (a, b, c) => { const r = el('div', 'rec'), s = el('span', '', a); s.append(el('small', '', b)); r.append(s, el('b', '', c)); return r; };
  box.replaceChildren(el('p', '', name), el('strong', 'planSum', n ? [p.added.length && p.added.length + ' new', p.changed.length && p.changed.length + ' changed', p.services && p.services + (p.services === 1 ? ' service' : ' services') + ' changed'].filter(Boolean).join(', ') : 'Nothing to change'),
    el('p', '', (p.same ? p.same + ' already match. ' : '') + 'Items that are not in the file stay as they are.'));
  if (p.skipped.length) { box.append(el('h3', '', plural(p.skipped.length, 'row') + ' left out')); const u = el('ul', 'skips'); u.append(...p.skipped.slice(0, 50).map(s => el('li', '', s))); box.append(u); }
  if (p.changed.length) box.append(el('h3', '', 'Changed'), ...p.changed.map(([i, w]) => row(i.name, w, rand(i.price))));
  if (p.added.length) box.append(el('h3', '', 'New'), ...p.added.map(i => row(i.name, i.cat + (i.dep ? ', bottle ' + rand(i.dep) : ''), rand(i.price))));
  $('fileMain').hidden = true; box.hidden = false; $('fileFoot').hidden = !n; showView('pFiles', 'Check the changes'); $('pFiles').querySelector('.dlgBody').scrollTop = 0;
}
$('fileSave').onclick = () => {
  const p = importPlan; if (!p) return;
  const feesBefore = fees, msg = p.added.length + ' added, ' + p.changed.length + ' changed' + (p.services ? ', service prices updated' : '');
  if (!saveItems(p.next, msg)) return;
  const undoItems = pUndoFn;
  if (p.services) { putFees(p.fees); pMessage(msg, () => { undoItems(); putFees(feesBefore || startFees()); pMessage('Change undone'); }); }
  importPlan = null; showList();
};
$('expItemsX').onclick = () => giveFile(makeXlsx([{ name: 'Items', rows: itemRows() }, { name: 'Service prices', rows: serviceRows() }]), 'Tuck Shop prices ' + stamp() + '.xlsx');
$('expItemsC').onclick = () => giveFile(makeCsv(itemRows()), 'Tuck Shop prices ' + stamp() + '.csv');
$('expSalesX').onclick = () => giveFile(makeXlsx(salesBook(sales)), 'Tuck Shop all sales ' + stamp() + '.xlsx');
$('expSalesC').onclick = () => giveFile(makeCsv(salesRows(sales)), 'Tuck Shop all sales ' + stamp() + '.csv');
$('histExport').onclick = () => { const r = period(hist.mode, hist.at); giveFile(makeXlsx(salesBook(salesIn(r))), 'Tuck Shop sales ' + (hist.mode === 'day' ? stamp(r[0]) : stamp(r[0]) + ' to ' + stamp(r[1] - 1)) + '.xlsx'); };
