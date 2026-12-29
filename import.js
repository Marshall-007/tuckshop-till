'use strict';
// ---- Screen ----
let importPlan = null;
function openFiles() { importPlan = null; $('fileErr').textContent = ''; $('fileMain').hidden = false; $('filePlan').hidden = $('fileFoot').hidden = true; showView('pFiles', 'Import and export'); $('pFiles').querySelector('.dlgBody').scrollTop = 0; }
$('openFiles').onclick = openFiles;
$('pickFile').onclick = () => $('fileInput').click();
$('fileInput').onchange = async () => {
  const f = $('fileInput').files[0]; $('fileInput').value = ''; if (!f) return;
  $('fileErr').textContent = '';
  try {
    showPlan(planImport(await readList(f)), f.name);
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
$('expItemsX').onclick = () => giveFile(makeXlsx([{ name: 'Items', rows: itemRows() }, { name: 'Service prices', rows: serviceRows() }]), shopName().replace(/[^\p{L}\p{N} _-]/gu, '') + ' prices ' + stamp() + '.xlsx');
$('expItemsC').onclick = () => giveFile(makeCsv(itemRows()), shopName().replace(/[^\p{L}\p{N} _-]/gu, '') + ' prices ' + stamp() + '.csv');
$('expSalesX').onclick = async () => { if (!await loadOlder(0)) toast('Older sales need internet, so this file has the last two months only.'); giveFile(makeXlsx(salesBook(allSales())), shopName().replace(/[^\p{L}\p{N} _-]/gu, '') + ' all sales ' + stamp() + '.xlsx'); };
$('expSalesC').onclick = async () => { if (!await loadOlder(0)) toast('Older sales need internet, so this file has the last two months only.'); giveFile(makeCsv(salesRows(allSales())), shopName().replace(/[^\p{L}\p{N} _-]/gu, '') + ' all sales ' + stamp() + '.csv'); };
$('histExport').onclick = () => { const r = period(hist.mode, hist.at); giveFile(makeXlsx(salesBook(salesIn(r))), shopName().replace(/[^\p{L}\p{N} _-]/gu, '') + ' sales ' + (hist.mode === 'day' ? stamp(r[0]) : stamp(r[0]) + ' to ' + stamp(r[1] - 1)) + '.xlsx'); };
