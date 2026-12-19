'use strict';
/* BizManager ERP (online): JOB COSTING
   - a costing sheet for every quotation / order (materials by area, printing, design, finishing, fabrication,
     outsourced work, installation & site costs, overheads, reprints / wastage)
   - estimate versus actual, selling price from cost + margin, customer price levels, job templates
   - stock deducted when the job is finished, profit reports
   - payment stages and warranty on orders, site survey and installation tracking on job cards
   Costing data lives in its own store ("costing") so only roles given access can ever read it. */

/* ---------------------------------------------------------------------
   Constants
   --------------------------------------------------------------------- */
const COST_CATS = [
  ['material', 'Materials', 'area'], ['printing', 'Printing & machine', 'area'], ['design', 'Design time', 'hours'],
  ['finishing', 'Finishing', 'qty'], ['fabrication', 'Fabrication (sign boards)', 'qty'], ['outsource', 'Outsourced work', 'fixed'],
  ['install', 'Installation & site', 'fixed'], ['reprint', 'Reprints & wastage', 'fixed']
];
const COST_MODES = [['area', 'Area (w x h)'], ['qty', 'Quantity'], ['hours', 'Hours'], ['thousand', 'Per 1,000'], ['fixed', 'Fixed amount']];
const JOB_TYPES = ['Flex banner', 'Vinyl / self-adhesive', 'ACP / sign board', 'LED / lit sign', 'Vehicle branding', 'Indoor print', 'Outdoor / other', 'Offset print', 'Other'];
const REPRINT_REASONS = ['Printing error', 'Design error', 'Customer changed mind', 'Material defect', 'Machine fault', 'Installation damage', 'Other'];
const SITE_STATUS = ['Not scheduled', 'Scheduled', 'In progress', 'Installed', 'Signed off by customer'];
const APPROVAL_STATUS = ['Not needed', 'Pending', 'Approved'];
const PAY_PRESETS = [
  ['Advance 50% + balance on delivery', [['Advance', 50], ['On delivery', 50]]],
  ['Advance 30% + balance after installation', [['Advance', 30], ['After installation', 70]]],
  ['Advance 50% + 40% on delivery + 10% retention', [['Advance', 50], ['On delivery', 40], ['Retention (after warranty check)', 10]]],
  ['Full payment on completion', [['On completion', 100]]]
];
const BUILTIN_TPL = [
  { id: 'b-flex', name: 'Flex banner (outdoor)', type: 'Flex banner', lines: [['material', 'Flex 280gsm', 'area'], ['printing', 'Ink (large format)', 'area'], ['printing', 'Machine time', 'hours'], ['finishing', 'Hemming & eyelets', 'qty'], ['design', 'Design time', 'hours'], ['install', 'Transport', 'fixed']] },
  { id: 'b-vinyl', name: 'Self-adhesive sticker', type: 'Vinyl / self-adhesive', lines: [['material', 'Self-adhesive vinyl', 'area'], ['material', 'Lamination film', 'area'], ['printing', 'Ink (large format)', 'area'], ['printing', 'Machine time', 'hours'], ['finishing', 'Plotter cutting', 'hours'], ['finishing', 'Application tape', 'area'], ['design', 'Design time', 'hours']] },
  { id: 'b-acp', name: 'ACP sign board', type: 'ACP / sign board', lines: [['material', 'ACP sheet', 'area'], ['material', 'Printed vinyl', 'area'], ['printing', 'Ink (large format)', 'area'], ['fabrication', 'Aluminium frame', 'qty'], ['fabrication', 'Fabrication labour', 'hours'], ['design', 'Design time', 'hours'], ['install', 'Installation crew', 'hours'], ['install', 'Transport', 'fixed'], ['install', 'Lift / crane hire', 'fixed'], ['install', 'Permit / approval fee', 'fixed']] },
  { id: 'b-led', name: 'LED / lit sign', type: 'LED / lit sign', lines: [['material', 'ACP sheet', 'area'], ['material', 'Acrylic sheet', 'area'], ['fabrication', 'LED modules', 'qty'], ['fabrication', 'Power supply', 'qty'], ['fabrication', 'Fabrication labour', 'hours'], ['outsource', 'Electrician', 'fixed'], ['design', 'Design time', 'hours'], ['install', 'Installation crew', 'hours'], ['install', 'Transport', 'fixed'], ['install', 'Lift / crane hire', 'fixed']] },
  { id: 'b-vehicle', name: 'Vehicle branding', type: 'Vehicle branding', lines: [['material', 'Wrap vinyl', 'area'], ['material', 'Lamination film', 'area'], ['printing', 'Ink (large format)', 'area'], ['printing', 'Machine time', 'hours'], ['design', 'Design time', 'hours'], ['install', 'Installation crew', 'hours']] },
  { id: 'b-indoor', name: 'Indoor print (poster / standee)', type: 'Indoor print', lines: [['material', 'Photo paper / PP film', 'area'], ['material', 'Mounting board', 'area'], ['printing', 'Ink (large format)', 'area'], ['finishing', 'Lamination', 'area'], ['design', 'Design time', 'hours']] },
  { id: 'b-offset', name: 'Offset print job', type: 'Offset print', lines: [['material', 'Paper', 'qty'], ['printing', 'Plates', 'qty'], ['printing', 'Make-ready', 'fixed'], ['printing', 'Impressions', 'thousand'], ['finishing', 'Cutting', 'fixed'], ['finishing', 'Binding / finishing', 'fixed'], ['design', 'Design time', 'hours']] }
];

/* ---------------------------------------------------------------------
   Rate card (one record in the costing store) and helpers
   --------------------------------------------------------------------- */
const RC_DEFAULT = () => ({ id: 'ratecard', unit: 'sqft', overheadPct: 10, overheadFixed: 0, marginPct: 30, minCharge: 0, wastePct: 5, levels: [{ name: 'Standard', adj: 0 }, { name: 'Agency / Trade', adj: -10 }, { name: 'Walk-in', adj: 5 }], items: [], templates: [] });
const costList = () => S.costing || [];
const rateCard = () => ({ ...RC_DEFAULT(), ...(costList().find(r => r.id === 'ratecard') || {}) });
const costRec = orderId => costList().find(r => r.id === orderId && r.id !== 'ratecard');
const unitLbl = () => rateCard().unit === 'sqm' ? 'sq m' : 'sq ft';
const cn = v => +v || 0;
const hasVal = v => v !== '' && v != null && !isNaN(+v);
const costLevels = () => rateCard().levels || [];
const levelAdj = rec => { const l = costLevels().find(x => x.name === rec.level); return l ? cn(l.adj) : 0; };

function lineArea(l) { return r3(cn(l.w) * cn(l.h) * (cn(l.pcs) || 1) * (1 + cn(l.waste) / 100)); }
function lineEst(l) {
  if (l.unplanned) return 0;
  switch (l.mode) {
    case 'area': return r2(lineArea(l) * cn(l.rate));
    case 'qty': return r2(cn(l.qty) * cn(l.rate));
    case 'hours': return r2(cn(l.hours) * cn(l.rate));
    case 'thousand': return r2(cn(l.imp) / 1000 * cn(l.rate));
    default: return r2(cn(l.rate));
  }
}
const lineAct = l => hasVal(l.actual) ? r2(l.actual) : null;
const lineEff = l => l.unplanned ? (lineAct(l) ?? 0) : (lineAct(l) ?? lineEst(l));
function stockUse(l) { if (hasVal(l.stockQty)) return cn(l.stockQty); return l.mode === 'area' ? lineArea(l) : l.mode === 'hours' ? 0 : l.mode === 'thousand' ? cn(l.imp) / 1000 : l.mode === 'qty' ? cn(l.qty) : 1; }

function costTotals(rec) {
  const L = rec.lines || [], pct = cn(rec.overheadPct), fix = cn(rec.overheadFixed);
  const est = r2(L.reduce((a, l) => a + lineEst(l), 0)), act = r2(L.reduce((a, l) => a + lineEff(l), 0));
  const ovEst = r2(est * pct / 100 + fix), ovAct = r2(act * pct / 100 + fix);
  const costEst = r2(est + ovEst), costAct = r2(act + ovAct);
  const m = Math.min(cn(rec.marginPct), 95), adj = levelAdj(rec);
  let sug = costEst / (1 - m / 100) * (1 + adj / 100); sug = Math.ceil(sug - 1e-9);
  if (cn(rec.minCharge) > sug) sug = cn(rec.minCharge);
  const price = hasVal(rec.finalPrice) ? r2(rec.finalPrice) : sug;
  const hasActual = !!rec.closed || L.some(l => lineAct(l) != null);
  const basis = hasActual ? costAct : costEst, profit = r2(price - basis), pm = price ? r2(profit / price * 100) : 0;
  const matWaste = r2(L.filter(l => l.cat === 'material' && l.mode === 'area' && !l.unplanned).reduce((a, l) => { const w = cn(l.waste); return a + lineEst(l) * (w / 100) / (1 + w / 100); }, 0));
  const reprint = r2(L.filter(l => l.cat === 'reprint').reduce((a, l) => a + lineEff(l), 0));
  return { est, act, ovEst, ovAct, costEst, costAct, sug, price, hasActual, basis, profit, pm, estProfit: r2(price - costEst), estPm: price ? r2((price - costEst) / price * 100) : 0, variance: r2(costAct - costEst), varPct: costEst ? r2((costAct - costEst) / costEst * 100) : 0, matWaste, reprint, wasteTotal: r2(matWaste + reprint), area: r3(L.filter(l => l.cat === 'material' && l.mode === 'area' && !l.unplanned).reduce((a, l) => a + lineArea(l), 0)) };
}
const mkLine = (cat, desc = '', mode, extra = {}) => {
  const rc = rateCard(), it = rc.items.find(x => x.name.toLowerCase() === String(desc).toLowerCase() && x.cat === cat);
  const dm = (COST_CATS.find(c => c[0] === cat) || [])[2] || 'fixed';
  const l = { id: uid(), cat, desc, mode: mode || it?.mode || dm, w: '', h: '', pcs: 1, waste: cat === 'material' ? cn(rc.wastePct) : 0, qty: 1, hours: '', imp: '', rate: it ? cn(it.rate) : '', actual: '', ...extra };
  return l;
};
const ordById = id => S.orders.find(o => o.id === id);
const orderRevenue = o => { const t = calc(o); return t.taxable; };
function newCostRec(o) {
  const rc = rateCard(), c = cust(o.customerId);
  return { id: o.id, orderId: o.id, type: '', level: c?.priceLevel || (rc.levels[0]?.name || ''), lines: [], overheadPct: cn(rc.overheadPct), overheadFixed: cn(rc.overheadFixed), marginPct: cn(rc.marginPct), minCharge: cn(rc.minCharge), finalPrice: '', closed: false, notes: '', createdAt: Date.now() };
}
const costStatus = rec => !rec ? 'No sheet' : rec.closed ? 'Closed' : (rec.lines || []).some(l => lineAct(l) != null) ? 'In progress' : 'Estimate';
function costPending(rec) { return (rec?.lines || []).filter(l => l.invId && !l.deducted && stockUse(l) > 0); }
const jobsOfOrder = id => S.jobs.filter(j => j.orderId === id);
const jobFinished = id => { const js = jobsOfOrder(id); return js.length > 0 && js.every(j => j.stage >= STAGES.length - 1); };

/* ---------------------------------------------------------------------
   The costing sheet (pop-up)
   --------------------------------------------------------------------- */
let CS = null, CSO = null;          // working copy of the record and its order
const csTotals = () => costTotals(CS);
function csDatalists() {
  const rc = rateCard();
  return COST_CATS.map(([k]) => `<datalist id="csdl-${k}">${rc.items.filter(i => i.cat === k).map(i => `<option value="${esc(i.name)}">`).join('')}</datalist>`).join('');
}
function csLineHtml(l) {
  const u = unitLbl(), inv = S.inventory.find(i => i.id === l.invId);
  const num = (f, lab, w = 70, step = 'any') => `<label class="cs-f"><small>${lab}</small><input type="number" min="0" step="${step}" inputmode="decimal" style="width:${w}px" data-csf="${f}" value="${esc(l[f] ?? '')}"></label>`;
  let inputs = '';
  if (l.unplanned) inputs = `<span class="muted cs-note">Not in the estimate. Enter what it actually cost.</span>`;
  else if (l.mode === 'area') inputs = num('w', `Width (${u === 'sq m' ? 'm' : 'ft'})`, 76) + num('h', `Height (${u === 'sq m' ? 'm' : 'ft'})`, 76) + num('pcs', 'Pieces', 60) + num('waste', 'Waste %', 60) + num('rate', `Rate / ${u}`, 86);
  else if (l.mode === 'qty') inputs = num('qty', 'Qty', 70) + num('rate', 'Rate each', 90);
  else if (l.mode === 'hours') inputs = num('hours', 'Hours', 70) + num('rate', 'Rate / hour', 90);
  else if (l.mode === 'thousand') inputs = num('imp', 'Impressions', 90) + num('rate', 'Rate / 1,000', 90);
  else inputs = num('rate', 'Amount', 110);
  const area = !l.unplanned && l.mode === 'area' ? `<span class="muted cs-note">${nq.format(lineArea(l))} ${u} incl. waste</span>` : '';
  let extra = '';
  if (l.cat === 'material' || l.cat === 'fabrication') {
    const sel = `<label class="cs-f"><small>Take from stock</small><select data-csf="invId" style="min-width:150px"><option value="">— not from stock —</option>${opts(S.inventory.map(i => [i.id, i.name]).sort((a, b) => a[1].localeCompare(b[1])), l.invId || '')}</select></label>`;
    extra = sel + (l.invId ? `<label class="cs-f"><small>Stock to use${inv?.unit ? ` (${esc(inv.unit)})` : ''}</small><input type="number" min="0" step="any" style="width:90px" data-csf="stockQty" value="${esc(l.stockQty ?? '')}" placeholder="${nq.format(stockUse({ ...l, stockQty: '' }))}"></label>${l.deducted ? `<span class="badge b-delivered">Stock deducted</span>` : ''}` : '');
  }
  if (l.cat === 'design' || l.cat === 'install' || l.cat === 'fabrication') extra += `<label class="cs-f"><small>Staff member</small><select data-csf="empId" style="min-width:140px"><option value="">— not set —</option>${opts(S.employees.filter(e => e.active !== false).map(e => [e.id, e.name]), l.empId || '')}</select></label>`;
  if (l.cat === 'outsource') extra += `<label class="cs-f"><small>Supplier</small><select data-csf="supId" style="min-width:150px"><option value="">— not set —</option>${opts(S.suppliers.map(s => [s.id, s.name]), l.supId || '')}</select></label>`;
  if (l.cat === 'reprint') extra += `<label class="cs-f"><small>Reason</small><select data-csf="reason" style="min-width:160px"><option value="">— choose —</option>${opts(REPRINT_REASONS, l.reason || '')}</select></label>`;
  const modeSel = l.unplanned ? '' : `<select data-csf="mode" aria-label="Calculate by" class="cs-mode">${opts(COST_MODES, l.mode)}</select>`;
  return `<div class="cs-line" data-lid="${l.id}"><div class="cs-r1"><input class="cs-desc" list="csdl-${l.cat}" data-csf="desc" placeholder="Item / description" value="${esc(l.desc)}">${modeSel}<button class="icon-btn" type="button" data-act="csDel" data-lid="${l.id}" aria-label="Remove line">${ic('x', 16)}</button></div>
    <div class="cs-r2">${inputs}${area}<span class="cs-amt">Estimate <b data-est="${l.id}">${nf.format(lineEst(l))}</b></span><label class="cs-f"><small>Actual cost</small><input type="number" min="0" step="any" inputmode="decimal" style="width:96px" data-csf="actual" value="${esc(l.actual ?? '')}" placeholder="${l.unplanned ? '' : 'as estimate'}"></label></div>
    ${extra ? `<div class="cs-r3">${extra}</div>` : ''}</div>`;
}
function csGroupHtml([k, label]) {
  const ls = CS.lines.filter(l => l.cat === k && !l.unplanned);
  const sub = r2(ls.reduce((a, l) => a + lineEst(l), 0));
  return `<div class="cs-group"><div class="cs-gh"><b>${esc(label)}</b><span class="muted" data-gsub="${k}">${ls.length ? money(sub) : ''}</span><button class="btn btn-sm" type="button" data-act="csAdd" data-cat="${k}">${ic('plus', 14)} Add</button></div>${ls.map(csLineHtml).join('')}</div>`;
}
function csTotalsHtml() {
  const t = csTotals(), c = S.settings.currency, row = (a, b, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="r">${b}</td></tr>`;
  const pc = v => `<b style="color:${v < 0 ? 'var(--danger)' : 'inherit'}">${money(v)}</b>`;
  return `<table class="cs-tot"><thead><tr><th></th><th class="r">Estimate</th><th class="r">Actual</th></tr></thead><tbody>
    <tr><td>Direct costs</td><td class="r">${nf.format(t.est)}</td><td class="r">${t.hasActual ? nf.format(t.act) : '—'}</td></tr>
    <tr><td>Overheads</td><td class="r">${nf.format(t.ovEst)}</td><td class="r">${t.hasActual ? nf.format(t.ovAct) : '—'}</td></tr>
    <tr class="cs-sum"><td><b>Total cost</b></td><td class="r"><b>${nf.format(t.costEst)}</b></td><td class="r"><b>${t.hasActual ? nf.format(t.costAct) : '—'}</b></td></tr>
    <tr><td>Selling price <small class="muted">(${esc(c)})</small></td><td class="r" colspan="2"><b>${nf.format(t.price)}</b></td></tr>
    <tr><td>Profit</td><td class="r">${pc(t.estProfit)} <small>${t.estPm}%</small></td><td class="r">${t.hasActual ? `${pc(t.profit)} <small>${t.pm}%</small>` : '—'}</td></tr>
    ${t.hasActual ? `<tr><td>Cost variance</td><td class="r" colspan="2"><b style="color:${t.variance > 0 ? 'var(--danger)' : 'var(--success,#059669)'}">${t.variance > 0 ? '+' : ''}${nf.format(t.variance)} (${t.varPct > 0 ? '+' : ''}${t.varPct}%)</b></td></tr>` : ''}
    ${t.wasteTotal ? `<tr><td>Wastage + reprints</td><td class="r" colspan="2">${nf.format(t.wasteTotal)}</td></tr>` : ''}
    ${t.area ? `<tr><td>Printed / material area</td><td class="r" colspan="2">${nq.format(t.area)} ${unitLbl()}</td></tr>` : ''}</tbody></table>`;
}
function csPriceHtml() {
  const t = csTotals(), o = CSO, rev = o ? orderRevenue(o) : 0;
  return `<div class="cs-price"><div class="grid2">
    ${field('Profit margin % <small class="muted">(profit as a share of the selling price)</small>', `<input type="number" min="0" max="95" step="any" data-csf="marginPct" value="${esc(CS.marginPct)}">`)}
    ${field('Customer price level', `<select data-csf="level"><option value="">— none —</option>${opts(costLevels().map(l => [l.name, `${l.name} (${cn(l.adj) > 0 ? '+' : ''}${cn(l.adj)}%)`]), CS.level || '')}</select>`)}
    ${field('Overhead % of direct cost', `<input type="number" min="0" step="any" data-csf="overheadPct" value="${esc(CS.overheadPct)}">`)}
    ${field('Overhead fixed per job', `<input type="number" min="0" step="any" data-csf="overheadFixed" value="${esc(CS.overheadFixed || '')}">`)}
    ${field('Minimum charge', `<input type="number" min="0" step="any" data-csf="minCharge" value="${esc(CS.minCharge || '')}">`)}
    ${field(`Final selling price <small class="muted">(blank = suggested ${nf.format(t.sug)})</small>`, `<input type="number" min="0" step="any" data-csf="finalPrice" value="${esc(CS.finalPrice ?? '')}" placeholder="${nf.format(t.sug)}">`)}
  </div><p class="muted" style="margin:8px 0 0">Suggested price: <b>${money(t.sug)}</b> = cost ÷ (1 − margin)${levelAdj(CS) ? ` ${levelAdj(CS) > 0 ? '+' : ''}${levelAdj(CS)}% for the price level` : ''}.${o ? ` Order value now: <b>${money(rev)}</b>${Math.abs(rev - t.price) > 0.5 ? ` (${rev > t.price ? '+' : ''}${nf.format(rev - t.price)} vs costing price)` : ''}.` : ''}</p></div>`;
}
function csBodyHtml() {
  const o = CSO, c = cust(o.customerId), jobs = jobsOfOrder(o.id), allTpl = [...BUILTIN_TPL, ...(rateCard().templates || [])], pend = costPending(CS);
  const linkedExp = typeof orderCost === 'function' ? orderCost(o.id) : 0;
  return `${csDatalists()}<div class="row" style="justify-content:space-between;margin-bottom:8px"><div><b style="font-size:17px">${esc(o.no)}</b> ${badge(costStatus(CS))} ${CS.closed ? '' : ''}<div class="muted">${esc(c?.name || '')}${o.title ? ' · ' + esc(o.title) : ''}</div></div>
    <div class="muted" style="text-align:right">${jobs.length ? `Job ${jobs.map(j => esc(j.no) + ' (' + esc(STAGES[j.stage] || '') + ')').join(', ')}` : 'No job card yet'}<br>Sizes in ${unitLbl()}</div></div>
    ${jobFinished(o.id) && pend.length && !CS.closed ? `<div class="alert info"><span>The job is finished but <b>${pend.length}</b> stock item(s) have not been deducted yet.</span><button class="btn btn-sm" data-act="csDeduct">Deduct stock now</button></div>` : ''}
    <div class="grid2" style="margin-bottom:10px">${field('Job type', `<select data-csf="type"><option value="">— choose —</option>${opts(JOB_TYPES, CS.type || '')}</select>`)}
      <div class="field"><span>Start from a template</span><div class="row"><select id="cs-tpl" style="flex:1"><option value="">— choose —</option>${allTpl.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select><button class="btn" type="button" data-act="csTpl">Add lines</button></div></div></div>
    ${COST_CATS.map(csGroupHtml).join('')}
    <div class="cs-group"><div class="cs-gh"><b>Unplanned costs</b><span class="muted">things not in the estimate</span><button class="btn btn-sm" type="button" data-act="csAdd" data-cat="other">${ic('plus', 14)} Add</button></div>${CS.lines.filter(l => l.unplanned).map(csLineHtml).join('')}</div>
    <div class="cs-bottom"><div id="cs-totals">${csTotalsHtml()}</div><div id="cs-price">${csPriceHtml()}</div></div>
    ${linkedExp ? `<p class="muted" style="margin:8px 0 0">Expenses linked to this order in the Expenses screen: <b>${money(linkedExp)}</b> (for reference, not added above).</p>` : ''}
    ${field('Notes', `<textarea data-csf="notes" rows="2">${esc(CS.notes || '')}</textarea>`, 'cs-notes')}`;
}
function csFoot() {
  const o = CSO, w = can('costing', 'w');
  return `${w && CS.createdAt && costRec(o.id) ? `<button class="btn btn-danger grow" data-act="csDelete">Delete sheet</button>` : '<span class="grow"></span>'}
    ${w ? `<button class="btn" data-act="csSaveTpl">Save as template</button>` : ''}${can('orders', 'w') && cn(csTotals().price) ? `<button class="btn" data-act="csUsePrice">Use price on order</button>` : ''}
    ${w ? (CS.closed ? `<button class="btn" data-act="csReopen">Reopen</button>` : `<button class="btn" data-act="csClose">Finish costing</button>`) : ''}
    <button class="btn" data-close>Close</button>${w ? `<button class="btn btn-primary" data-act="csSave">Save</button>` : ''}`;
}
function csRender() {
  const root = $('#cs-root'); if (!root) return;
  const sc = root.closest('.modal-body') || root.parentElement, top = sc ? sc.scrollTop : 0;
  root.innerHTML = csBodyHtml(); if (sc) sc.scrollTop = top; applyPerms(root);
  const ro = !can('costing', 'w'); if (ro) $$('[data-csf],[data-act^=cs]', root).forEach(el => { if (!/^(csDeduct)$/.test(el.dataset.act || '')) el.disabled = true; });
}
function csRefreshNumbers() {
  if (!CS) return;
  CS.lines.forEach(l => { const e = $(`[data-est="${l.id}"]`); if (e) e.textContent = nf.format(lineEst(l)); });
  COST_CATS.forEach(([k]) => { const e = $(`[data-gsub="${k}"]`); const ls = CS.lines.filter(l => l.cat === k && !l.unplanned); if (e) e.textContent = ls.length ? money(r2(ls.reduce((a, l) => a + lineEst(l), 0))) : ''; });
  const t = $('#cs-totals'); if (t) t.innerHTML = csTotalsHtml();
  const p = $('#cs-price p.muted'); if (p) { const tmp = document.createElement('div'); tmp.innerHTML = csPriceHtml(); p.innerHTML = tmp.querySelector('p.muted').innerHTML; }
  const fp = $('#cs-price [data-csf=finalPrice]'); if (fp) fp.placeholder = nf.format(csTotals().sug);
}
ACT.costOpen = async ({ id }) => {
  const o = ordById(id); if (!o) return;
  if (!can('costing', 'r')) return toast('You do not have access to job costing');
  const rec = costRec(id);
  CSO = o; CS = rec ? JSON.parse(JSON.stringify(rec)) : newCostRec(o);
  openModal('Job costing', `<div id="cs-root">${csBodyHtml()}</div>`, csFoot(), 'lg');
  csRender();
};
/* typing in the sheet: update the working copy, then the numbers */
function csField(t) {
  if (!CS || !t.dataset.csf) return false;
  const lid = t.closest('[data-lid]')?.dataset.lid, f = t.dataset.csf, l = lid ? CS.lines.find(x => x.id === lid) : null, v = t.value;
  const target = l || CS;
  const isNum = t.type === 'number'; target[f] = isNum ? (v === '' ? '' : +v) : v;
  if (l && t.tagName === 'SELECT' || (l && f === 'desc' && t.type !== 'number')) { /* decided below on 'change' */ }
  return { l, f };
}
document.addEventListener('input', e => { const t = e.target; if (!t.dataset?.csf || !CS) return; if (t.tagName === 'SELECT') return; csField(t); csRefreshNumbers(); });
document.addEventListener('change', e => {
  const t = e.target; if (!t.dataset?.csf || !CS) return;
  const r = csField(t); if (!r) return; const { l, f } = r;
  if (l) {
    if (f === 'desc') { const it = rateCard().items.find(x => x.cat === l.cat && x.name.toLowerCase() === String(l.desc).toLowerCase()); if (it && !hasVal(l.rate)) { l.mode = it.mode; l.rate = cn(it.rate); } }
    if (f === 'invId') { const inv = S.inventory.find(i => i.id === l.invId); if (inv) { if (!l.desc) l.desc = inv.name; if (!hasVal(l.rate) && cn(inv.cost)) l.rate = cn(inv.cost); } l.deducted = l.deducted && false; }
    if (f === 'empId' && l.mode === 'hours' && !hasVal(l.rate) && typeof rateOf === 'function' && can('pay_rates', 'r')) { const r2_ = rateOf(l.empId)?.hourRate; if (r2_) l.rate = r2_; }
    if (['desc', 'mode', 'invId', 'empId'].includes(f)) { csRender(); return; }
  }
  if (f === 'level' || f === 'type') { csRender(); return; }
  csRefreshNumbers();
});
ACT.csAdd = ({ cat }) => {
  if (cat === 'other') CS.lines.push({ id: uid(), cat: 'other', desc: '', mode: 'fixed', rate: 0, actual: '', unplanned: true });
  else CS.lines.push(mkLine(cat));
  csRender(); const ls = $$('.cs-line'); ls[ls.length - 1]?.scrollIntoView?.({ block: 'nearest' });
};
ACT.csDel = ({ lid }) => { CS.lines = CS.lines.filter(l => l.id !== lid); csRender(); };
ACT.csTpl = () => {
  const id = $('#cs-tpl').value; if (!id) return toast('Choose a template first');
  const t = [...BUILTIN_TPL, ...(rateCard().templates || [])].find(x => x.id === id); if (!t) return;
  if (CS.lines.length && !confirm('Add the template lines below the lines already on this sheet?')) return;
  (t.lines || []).forEach(x => { const [cat, desc, mode, rate] = Array.isArray(x) ? x : [x.cat, x.desc, x.mode, x.rate]; const l = mkLine(cat, desc, mode); if (rate && !hasVal(l.rate)) l.rate = rate; CS.lines.push(l); });
  if (!CS.type && t.type) CS.type = t.type;
  csRender(); toast('Template lines added. Fill in the sizes and rates.');
};
function csClean() {
  CS.lines = CS.lines.filter(l => l.desc.trim() || cn(l.rate) || hasVal(l.actual));
  CS.lines.forEach(l => { l.desc = l.desc.trim(); });
}
async function csPersist(extra) {
  csClean(); Object.assign(CS, extra || {}); CS.updatedAt = Date.now(); CS.updatedBy = meName();
  await DB.put('costing', CS);
}
ACT.csSave = async () => {
  if (CS.lines.some(l => l.cat === 'reprint' && !l.reason && (cn(l.rate) || hasVal(l.actual)))) return toast('Choose a reason for each reprint line');
  await csPersist(); closeModal(); await reload(); toast('Costing saved');
};
ACT.csDelete = async () => {
  if (!confirm('Delete the costing sheet for this order? Stock already deducted stays deducted.')) return;
  await DB.del('costing', CS.id); closeModal(); await reload(); toast('Costing sheet deleted');
};
ACT.csClose = async () => {
  const t = csTotals();
  if (!confirm(`Finish costing? Lines without an actual cost will use their estimate.\nTotal cost ${nf.format(t.costAct)}, profit ${nf.format(r2(t.price - t.costAct))}.`)) return;
  await csPersist({ closed: true, closedAt: Date.now(), closedBy: meName() }); await reload(); ACT.costOpen({ id: CS.id }); toast('Costing finished');
};
ACT.csReopen = async () => { await csPersist({ closed: false }); await reload(); ACT.costOpen({ id: CS.id }); toast('Costing reopened'); };
ACT.csUsePrice = async () => {
  const t = csTotals(), o = ordById(CS.id);
  if (!confirm(`Replace the item lines of ${o.no} with ONE line "${o.title || 'Job'}" at ${nf.format(t.price)}?\n(Quantity 1. Discount and tax rate stay as they are.)`)) return;
  o.items = [{ desc: o.title || 'Job as per costing', qty: 1, rate: t.price }]; await DB.put('orders', o); await csPersist(); await reload(); toast('Order price updated'); ACT.costOpen({ id: o.id });
};
ACT.csSaveTpl = async () => {
  const name = (prompt('Template name (for example "Shop front ACP board"):') || '').trim(); if (!name) return;
  const lines = CS.lines.filter(l => !l.unplanned && l.desc.trim()).map(l => [l.cat, l.desc.trim(), l.mode, hasVal(l.rate) ? cn(l.rate) : '']);
  if (!lines.length) return toast('Add some lines first');
  const rc = rateCard(); rc.templates = (rc.templates || []).filter(t => t.name.toLowerCase() !== name.toLowerCase());
  rc.templates.push({ id: uid(), name, type: CS.type || '', lines }); await saveRateCard(rc); toast('Template saved'); csRender();
};
/* ---- stock deduction when the job is finished ---- */
async function costDeduct(rec, order) {
  const todo = costPending(rec); let n = 0;
  for (const l of todo) {
    const q = stockUse(l); if (!(q > 0)) continue;
    await DB.adjustStock(l.invId, -q, 'out', `Job ${order?.no || rec.id} (costing)`, today());
    l.deducted = true; l.deductedQty = q; l.deductedAt = Date.now(); n++;
  }
  if (n) { rec.updatedAt = Date.now(); await DB.put('costing', rec); }
  return n;
}
ACT.csDeduct = async () => {
  if (!can('inventory', 'w')) return toast('You need permission to change stock');
  csClean(); const n = await costDeduct(CS, CSO); await reload(); ACT.costOpen({ id: CS.id }); toast(n ? `Stock deducted for ${n} item(s)` : 'Nothing to deduct');
};
/* called by the production board when a job card reaches the last step */
async function costJobDone(j) {
  if (!j || j.stage < STAGES.length - 1 || !can('costing', 'w') || !can('inventory', 'w')) return;
  const rec = costRec(j.orderId); if (!rec || !costPending(rec).length || !jobFinished(j.orderId)) return;
  const copy = JSON.parse(JSON.stringify(rec)); const n = await costDeduct(copy, ordById(j.orderId));
  if (n) toast(`Stock deducted for ${n} costing item(s)`);
}
async function saveRateCard(rc) { rc.id = 'ratecard'; await DB.put('costing', rc); await reload(); }

/* ---------------------------------------------------------------------
   Job Costing page: Jobs / Rate card / Reports
   --------------------------------------------------------------------- */
const ctab = () => ['jobs', 'rates', 'reports'].includes(UI.ctab) ? UI.ctab : 'jobs';
ACT.csTab = ({ v }) => { UI.ctab = v; UI.q = ''; UI.f = ''; refresh(); };
VIEWS.costing = () => {
  const tab = ctab(), tabs = [['jobs', 'Jobs'], ['rates', 'Rate card & templates'], ['reports', 'Reports']];
  const bar = tab === 'jobs' ? `<div class="toolbar"><input type="search" placeholder="Search number, customer or job…" data-ui="q" value="${esc(UI.q)}"><select data-ui="f"><option value="">All</option>${opts([['none', 'Needs costing'], ['Estimate', 'Estimate only'], ['In progress', 'Actuals being entered'], ['Closed', 'Finished costing'], ['stock', 'Stock not deducted']], UI.f)}</select><button class="btn" data-act="csCsv">${ic('download', 16)} CSV</button></div>`
    : tab === 'reports' ? `<div class="toolbar"><label class="muted">From <input type="date" data-ui="cfrom" value="${esc(UI.cfrom || '')}" style="width:auto"></label><label class="muted">To <input type="date" data-ui="cto" value="${esc(UI.cto || '')}" style="width:auto"></label></div>` : '';
  return `<div class="page-head"><h2>Job Costing</h2></div><div class="tabs">${tabs.map(([k, l]) => `<button class="tab${tab === k ? ' on' : ''}" data-act="csTab" data-v="${k}">${l}</button>`).join('')}</div>${bar}<div class="card" id="list">${LIST.costing()}</div>`;
};
function costRows() {
  const q = (UI.q || '').toLowerCase();
  let rows = [...S.orders].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(o => ({ o, rec: costRec(o.id) }));
  if (q) rows = rows.filter(({ o }) => [o.no, o.title, cust(o.customerId)?.name].join(' ').toLowerCase().includes(q));
  if (UI.f === 'none') rows = rows.filter(r => !r.rec); else if (UI.f === 'stock') rows = rows.filter(r => r.rec && costPending(r.rec).length && jobFinished(r.o.id)); else if (UI.f) rows = rows.filter(r => costStatus(r.rec) === UI.f);
  return rows;
}
LIST.costing = () => {
  const tab = ctab(); if (tab === 'rates') return ratesHtml(); if (tab === 'reports') return reportsHtml();
  const rows = costRows();
  if (!rows.length) return empty('No orders found', 'Create an order or quotation first, then open its costing sheet here.');
  return `<table class="rtable"><thead><tr><th>Order</th><th>Type</th><th class="r">Est. cost</th><th class="r">Price</th><th class="r">Est. profit</th><th class="r">Actual cost</th><th class="r">Profit</th><th>Costing</th></tr></thead><tbody>${rows.map(({ o, rec }) => {
    const t = rec ? costTotals(rec) : null, rev = orderRevenue(o), pend = rec && costPending(rec).length && jobFinished(o.id);
    return `<tr data-act="costOpen" data-id="${o.id}"><td data-label="Order"><b>${esc(o.no)}</b> <small>${esc(cust(o.customerId)?.name || '')}${o.title ? ' · ' + esc(o.title) : ''}</small></td><td data-label="Type">${esc(rec?.type || '—')}</td><td class="r" data-label="Est. cost">${t ? nf.format(t.costEst) : '—'}</td><td class="r" data-label="Price">${t ? nf.format(t.price) : (rev ? nf.format(rev) : '—')}</td><td class="r" data-label="Est. profit">${t ? `${nf.format(t.estProfit)} <small>${t.estPm}%</small>` : '—'}</td><td class="r" data-label="Actual cost">${t?.hasActual ? nf.format(t.costAct) : '—'}</td><td class="r" data-label="Profit">${t?.hasActual ? `<b style="color:${t.profit < 0 ? 'var(--danger)' : 'inherit'}">${nf.format(t.profit)}</b> <small>${t.pm}%</small>` : '—'}</td><td data-label="Costing">${badge(costStatus(rec))}${pend ? ' <span class="badge b-overdue">Stock?</span>' : ''}</td></tr>`;
  }).join('')}</tbody></table>`;
};
ACT.csCsv = () => {
  const rows = [['Order', 'Customer', 'Job', 'Job type', 'Price level', 'Estimated cost', 'Selling price', 'Estimated profit', 'Actual cost', 'Profit', 'Profit %', 'Wastage + reprints', 'Costing status']];
  costRows().forEach(({ o, rec }) => { if (!rec) return; const t = costTotals(rec); rows.push([o.no, cust(o.customerId)?.name || '', o.title, rec.type, rec.level, t.costEst, t.price, t.estProfit, t.hasActual ? t.costAct : '', t.hasActual ? t.profit : '', t.hasActual ? t.pm : '', t.wasteTotal, costStatus(rec)]); });
  download('job-costing.csv', csv(rows), 'text/csv');
};

/* ---- Rate card tab ---- */
function ratesHtml() {
  const rc = rateCard(), w = can('costing', 'w'), catName = k => (COST_CATS.find(c => c[0] === k) || [])[1] || k;
  return `<h3 style="margin-top:0">Defaults for new sheets</h3><div class="grid3">
    ${field('Measuring unit', `<select data-rc="unit"><option value="sqft"${rc.unit === 'sqft' ? ' selected' : ''}>Square feet (sq ft)</option><option value="sqm"${rc.unit === 'sqm' ? ' selected' : ''}>Square metres (sq m)</option></select>`)}
    ${field('Profit margin %', `<input type="number" min="0" max="95" step="any" data-rc="marginPct" value="${esc(rc.marginPct)}">`)}${field('Overhead % of direct cost', `<input type="number" min="0" step="any" data-rc="overheadPct" value="${esc(rc.overheadPct)}">`)}
    ${field('Overhead fixed per job', `<input type="number" min="0" step="any" data-rc="overheadFixed" value="${esc(rc.overheadFixed || '')}">`)}${field('Minimum charge', `<input type="number" min="0" step="any" data-rc="minCharge" value="${esc(rc.minCharge || '')}">`)}${field('Material wastage %', `<input type="number" min="0" step="any" data-rc="wastePct" value="${esc(rc.wastePct)}">`)}</div>
    <p class="muted" style="margin:6px 0 0">Margin 30% means profit is 30% of the selling price. These are only starting values: every sheet can change them.</p>
    <h3>Customer price levels</h3><p class="muted" style="margin-top:0">The % changes the suggested price (for example Agency / Trade −10%). Give each customer a level in the Customers screen.</p>
    <table class="rtable"><thead><tr><th>Level</th><th class="r">Price change %</th><th></th></tr></thead><tbody>${rc.levels.map((l, i) => `<tr><td data-label="Level"><input data-lv="${i}" data-f="name" value="${esc(l.name)}"></td><td class="r" data-label="Price change %"><input type="number" step="any" style="width:90px;text-align:right" data-lv="${i}" data-f="adj" value="${esc(l.adj)}"></td><td>${w ? `<button class="btn btn-sm" data-act="rcDelLevel" data-i="${i}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table>${w ? `<div style="margin-top:8px"><button class="btn btn-sm" data-act="rcAddLevel">${ic('plus', 14)} Add level</button></div>` : ''}
    <h3>Cost items (rates)</h3><p class="muted" style="margin-top:0">Your usual materials, machine rates, labour rates and site costs. Typing an item name on a costing sheet fills in its rate automatically.</p>
    ${rc.items.length ? `<table class="rtable"><thead><tr><th>Item</th><th>Group</th><th>Calculated by</th><th class="r">Rate</th><th></th></tr></thead><tbody>${[...rc.items].sort((a, b) => a.cat.localeCompare(b.cat) || a.name.localeCompare(b.name)).map(i => `<tr data-act="rcItemForm" data-id="${i.id}"><td data-label="Item"><b>${esc(i.name)}</b></td><td data-label="Group">${esc(catName(i.cat))}</td><td data-label="Calculated by">${esc((COST_MODES.find(m => m[0] === i.mode) || [])[1] || i.mode)}</td><td class="r" data-label="Rate">${nf.format(cn(i.rate))}</td><td></td></tr>`).join('')}</tbody></table>` : '<p class="muted">No items yet.</p>'}
    ${w ? `<div class="row" style="margin-top:8px"><button class="btn btn-sm btn-primary" data-act="rcItemForm">${ic('plus', 14)} Add item</button>${rc.items.length ? '' : `<button class="btn btn-sm" data-act="rcStarter">Create starter list (rates left blank)</button>`}</div>` : ''}
    <h3>Job templates</h3><p class="muted" style="margin-top:0">Ready-made line lists. Built-in templates are always available; you can add your own with "Save as template" on any costing sheet.</p>
    <table class="rtable"><thead><tr><th>Template</th><th>Type</th><th class="r">Lines</th><th></th></tr></thead><tbody>${[...BUILTIN_TPL.map(t => ({ ...t, b: 1 })), ...(rc.templates || [])].map(t => `<tr><td data-label="Template"><b>${esc(t.name)}</b>${t.b ? ' <small>built-in</small>' : ''}</td><td data-label="Type">${esc(t.type || '—')}</td><td class="r" data-label="Lines">${(t.lines || []).length}</td><td>${!t.b && w ? `<button class="btn btn-sm" data-act="rcDelTpl" data-id="${t.id}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table>`;
}
async function rcPatch(fn) { const rc = rateCard(); fn(rc); await saveRateCard(rc); }
document.addEventListener('change', async e => {
  const t = e.target; if (!t.dataset) return;
  try {
    if (t.dataset.rc && can('costing', 'w')) { const k = t.dataset.rc; await rcPatch(rc => { rc[k] = k === 'unit' ? t.value : (t.value === '' ? 0 : +t.value); }); toast('Saved'); }
    else if (t.dataset.lv !== undefined && can('costing', 'w')) { const i = +t.dataset.lv, f = t.dataset.f; await rcPatch(rc => { rc.levels[i][f] = f === 'adj' ? (+t.value || 0) : t.value.trim(); }); toast('Saved'); }
  } catch (err) { showErr(err); }
});
ACT.rcAddLevel = () => rcPatch(rc => rc.levels.push({ name: 'New level', adj: 0 }));
ACT.rcDelLevel = async ({ i }) => { if (confirm('Remove this price level?')) await rcPatch(rc => rc.levels.splice(+i, 1)); };
ACT.rcDelTpl = async ({ id }) => { if (confirm('Delete this template?')) await rcPatch(rc => { rc.templates = (rc.templates || []).filter(t => t.id !== id); }); };
ACT.rcStarter = () => rcPatch(rc => {
  const seen = new Set(rc.items.map(i => i.cat + '|' + i.name.toLowerCase()));
  BUILTIN_TPL.forEach(t => t.lines.forEach(([cat, name, mode]) => { const k = cat + '|' + name.toLowerCase(); if (!seen.has(k)) { seen.add(k); rc.items.push({ id: uid(), name, cat, mode, rate: 0 }); } }));
});
ACT.rcItemForm = ({ id } = {}) => {
  if (!can('costing', 'w')) return;
  const it = rateCard().items.find(x => x.id === id) || { cat: 'material', mode: 'area' };
  openModal(id ? 'Edit cost item' : 'New cost item', `<div class="stack">${field('Item name *', `<input id="rc-name" value="${esc(it.name)}" placeholder="e.g. Flex 280gsm, Machine time, Installation crew">`)}
    <div class="grid2">${field('Group', `<select id="rc-cat">${opts(COST_CATS.map(c => [c[0], c[1]]), it.cat)}</select>`)}${field('Calculated by', `<select id="rc-mode">${opts(COST_MODES, it.mode)}</select>`)}</div>
    ${field(`Rate (${esc(S.settings.currency)}) <small class="muted">per ${unitLbl()}, per piece, per hour, per 1,000 or the fixed amount</small>`, `<input id="rc-rate" type="number" min="0" step="any" value="${esc(it.rate ?? '')}">`)}</div>`,
    `${id ? `<button class="btn btn-danger grow" data-act="rcDelItem" data-id="${id}">Delete</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-act="rcSaveItem" data-id="${id || ''}">Save</button>`, 'sm');
};
ACT.rcSaveItem = async ({ id }) => {
  const name = $('#rc-name').value.trim().replace(/\s+/g, ' '); if (!name) return toast('Enter the item name');
  await rcPatch(rc => {
    const cat = $('#rc-cat').value, same = rc.items.find(x => x.id !== id && x.cat === cat && x.name.toLowerCase() === name.toLowerCase());   // same name in the same group: keep one
    const rec = { id: id || same?.id || uid(), name, cat, mode: $('#rc-mode').value, rate: +$('#rc-rate').value || 0 };
    rc.items = rc.items.filter(x => x.id !== id && x.id !== same?.id); rc.items.push(rec);
  });
  closeModal(); toast('Saved');
};
ACT.rcDelItem = async ({ id }) => { if (!confirm('Delete this cost item?')) return; await rcPatch(rc => { rc.items = rc.items.filter(x => x.id !== id); }); closeModal(); };

/* ---- Reports tab ---- */
function repData() {
  const from = UI.cfrom || '0000-01-01', to = UI.cto || '9999-12-31';
  return S.orders.map(o => ({ o, rec: costRec(o.id) })).filter(({ o, rec }) => rec && (o.date || '') >= from && (o.date || '') <= to).map(({ o, rec }) => { const t = costTotals(rec), rev = orderRevenue(o) || t.price; return { o, rec, t, rev, cost: t.basis, profit: r2(rev - t.basis) }; });
}
function groupSum(rows, keyFn) {
  const m = new Map(); rows.forEach(r => { const k = keyFn(r) || '—', g = m.get(k) || { k, n: 0, rev: 0, cost: 0, profit: 0 }; g.n++; g.rev += r.rev; g.cost += r.cost; g.profit += r.profit; m.set(k, g); });
  return [...m.values()].map(g => ({ ...g, rev: r2(g.rev), cost: r2(g.cost), profit: r2(g.profit), pm: g.rev ? r2(g.profit / g.rev * 100) : 0 })).sort((a, b) => b.profit - a.profit);
}
function reportsHtml() {
  const rows = repData(); if (!rows.length) return empty('Nothing to report yet', 'Costing sheets will appear here as you create them. Use the dates above to narrow the period.');
  const pc = v => `<b style="color:${v < 0 ? 'var(--danger)' : 'inherit'}">${nf.format(v)}</b>`;
  const grp = (title, g, label) => `<h3>${title}</h3><table class="rtable"><thead><tr><th>${label}</th><th class="r">Jobs</th><th class="r">Revenue</th><th class="r">Cost</th><th class="r">Profit</th><th class="r">Margin</th></tr></thead><tbody>${g.map(x => `<tr><td data-label="${label}"><b>${esc(x.k)}</b></td><td class="r" data-label="Jobs">${x.n}</td><td class="r" data-label="Revenue">${nf.format(x.rev)}</td><td class="r" data-label="Cost">${nf.format(x.cost)}</td><td class="r" data-label="Profit">${pc(x.profit)}</td><td class="r" data-label="Margin">${x.pm}%</td></tr>`).join('')}</tbody></table>`;
  const tot = rows.reduce((a, r) => ({ rev: a.rev + r.rev, cost: a.cost + r.cost, profit: a.profit + r.profit, waste: a.waste + r.t.wasteTotal }), { rev: 0, cost: 0, profit: 0, waste: 0 });
  const mat = new Map(); rows.forEach(r => (r.rec.lines || []).filter(l => l.cat === 'material' && !l.unplanned && l.desc).forEach(l => { const k = l.desc.toLowerCase(), g = mat.get(k) || { k: l.desc, cost: 0, area: 0, waste: 0, n: 0 }; g.cost += lineEff(l); if (l.mode === 'area') { g.area += lineArea(l); const w = cn(l.waste); g.waste += lineEst(l) * (w / 100) / (1 + w / 100); } g.n++; mat.set(k, g); }));
  const reason = new Map(); rows.forEach(r => (r.rec.lines || []).filter(l => l.cat === 'reprint').forEach(l => { const k = l.reason || 'No reason given'; reason.set(k, r2((reason.get(k) || 0) + lineEff(l))); }));
  const acc = rows.filter(r => r.t.hasActual && r.t.costEst); const avgAbs = acc.length ? r2(acc.reduce((a, r) => a + Math.abs(r.t.varPct), 0) / acc.length) : null;
  const over = acc.filter(r => r.t.varPct > 5).sort((a, b) => b.t.varPct - a.t.varPct).slice(0, 8);
  const exp = []; S.orders.forEach(o => { const m = o.warranty?.months && warrantyEnd(o); if (m) exp.push({ o, end: m }); });
  const soon = exp.filter(x => x.end >= today() && x.end <= addDays(today(), 60)).sort((a, b) => a.end.localeCompare(b.end));
  return `<div class="grid3" style="margin-bottom:6px"><div class="card"><small>Revenue (before tax)</small><b style="font-size:20px">${money(r2(tot.rev))}</b></div><div class="card"><small>Cost</small><b style="font-size:20px">${money(r2(tot.cost))}</b></div><div class="card"><small>Profit</small><b style="font-size:20px">${money(r2(tot.profit))}</b> <small>${tot.rev ? r2(tot.profit / tot.rev * 100) : 0}%</small></div></div>
    <p class="muted" style="margin:0">${rows.length} job(s) with a costing sheet. Cost uses actual costs where entered, otherwise the estimate. Revenue is the order value before tax (or the costing price if the order has no lines).</p>
    ${grp('Profit by job type', groupSum(rows, r => r.rec.type), 'Job type')}${grp('Profit by customer', groupSum(rows, r => cust(r.o.customerId)?.name), 'Customer')}
    <h3>Profit by job</h3><table class="rtable"><thead><tr><th>Order</th><th class="r">Revenue</th><th class="r">Cost</th><th class="r">Profit</th><th class="r">Margin</th></tr></thead><tbody>${[...rows].sort((a, b) => b.profit - a.profit).slice(0, 30).map(r => `<tr data-act="costOpen" data-id="${r.o.id}"><td data-label="Order"><b>${esc(r.o.no)}</b> <small>${esc(cust(r.o.customerId)?.name || '')}</small></td><td class="r" data-label="Revenue">${nf.format(r.rev)}</td><td class="r" data-label="Cost">${nf.format(r.cost)}</td><td class="r" data-label="Profit">${pc(r.profit)}</td><td class="r" data-label="Margin">${r.rev ? r2(r.profit / r.rev * 100) : 0}%</td></tr>`).join('')}</tbody></table>
    <h3>Materials used</h3>${mat.size ? `<table class="rtable"><thead><tr><th>Material</th><th class="r">Jobs</th><th class="r">Area (${unitLbl()})</th><th class="r">Cost</th><th class="r">Wastage cost</th></tr></thead><tbody>${[...mat.values()].sort((a, b) => b.cost - a.cost).map(g => `<tr><td data-label="Material"><b>${esc(g.k)}</b></td><td class="r" data-label="Jobs">${g.n}</td><td class="r" data-label="Area">${g.area ? nq.format(r2(g.area)) : '—'}</td><td class="r" data-label="Cost">${nf.format(r2(g.cost))}</td><td class="r" data-label="Wastage">${nf.format(r2(g.waste))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No material lines.</p>'}
    <h3>Wastage and reprints</h3><p class="muted" style="margin-top:0">Total: <b>${money(r2(tot.waste))}</b> (material waste allowance + reprint lines)</p>${reason.size ? `<table class="rtable"><thead><tr><th>Reprint reason</th><th class="r">Cost</th></tr></thead><tbody>${[...reason].sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td data-label="Reason">${esc(k)}</td><td class="r" data-label="Cost">${nf.format(v)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No reprints recorded.</p>'}
    <h3>Estimate accuracy</h3>${avgAbs == null ? '<p class="muted">Enter actual costs on finished jobs to see how close your estimates are.</p>' : `<p style="margin-top:0">On <b>${acc.length}</b> job(s) with actuals, estimates were off by <b>${avgAbs}%</b> on average.</p>${over.length ? `<table class="rtable"><thead><tr><th>Most over budget</th><th class="r">Estimate</th><th class="r">Actual</th><th class="r">Over by</th></tr></thead><tbody>${over.map(r => `<tr data-act="costOpen" data-id="${r.o.id}"><td data-label="Order"><b>${esc(r.o.no)}</b> <small>${esc(r.o.title || '')}</small></td><td class="r" data-label="Estimate">${nf.format(r.t.costEst)}</td><td class="r" data-label="Actual">${nf.format(r.t.costAct)}</td><td class="r" data-label="Over by"><b style="color:var(--danger)">${r.t.varPct}%</b></td></tr>`).join('')}</tbody></table>` : ''}`}
    <h3>Warranties ending in the next 60 days</h3>${soon.length ? `<table class="rtable"><thead><tr><th>Order</th><th>Customer</th><th>Ends</th></tr></thead><tbody>${soon.map(x => `<tr data-act="orderView" data-id="${x.o.id}"><td data-label="Order"><b>${esc(x.o.no)}</b></td><td data-label="Customer">${esc(cust(x.o.customerId)?.name || '')}</td><td data-label="Ends">${fmtDate(x.end)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">None.</p>'}`;
}
document.addEventListener('change', e => { const t = e.target; if (t.dataset && (t.dataset.ui === 'cfrom' || t.dataset.ui === 'cto')) { UI[t.dataset.ui] = t.value; refreshList(); } });

/* ---------------------------------------------------------------------
   Payment stages and warranty (kept on the order, visible to sales)
   --------------------------------------------------------------------- */
function payStages(o) {
  const plan = o.payPlan || []; if (!plan.length) return null;
  const inv = S.invoices.find(i => i.orderId === o.id), total = inv ? invTotal(inv) : calc(o).total, paid = inv ? paidAmt(inv) : 0;
  let left = paid; const rows = plan.map(s => { const amt = r2(total * cn(s.pct) / 100), got = Math.max(0, Math.min(amt, left)); left = r2(left - got); return { ...s, amt, got, st: got >= amt - 0.5 ? 'Paid' : got > 0 ? 'Partly paid' : 'Due' }; });
  return { rows, total, paid, inv };
}
function warrantyEnd(o) {
  const w = o.warranty; if (!w || !cn(w.months)) return '';
  let from = w.from || '';
  if (w.basis === 'install') { const j = jobsOfOrder(o.id).find(x => x.site?.installedDate); from = j?.site?.installedDate || ''; }
  if (!from) return '';
  const d = new Date(from + 'T00:00:00'); d.setMonth(d.getMonth() + cn(w.months)); return ymd(d);
}
function orderExtrasHtml(o) {
  if (o.type === 'quote') return '';
  const ps = payStages(o), w = can('orders', 'w'), we = warrantyEnd(o), wr = o.warranty;
  const pay = ps ? `<table class="rtable" style="margin-top:6px"><thead><tr><th>Stage</th><th class="r">%</th><th class="r">Amount</th><th>Status</th></tr></thead><tbody>${ps.rows.map(s => `<tr><td data-label="Stage">${esc(s.label)}</td><td class="r" data-label="%">${nq.format(cn(s.pct))}</td><td class="r" data-label="Amount">${money(s.amt)}</td><td data-label="Status">${badge(s.st)}</td></tr>`).join('')}</tbody></table><p class="muted" style="margin:4px 0 0">${ps.inv ? `Paid so far ${money(ps.paid)} of ${money(ps.total)}.` : 'No invoice yet, so every stage shows Due. Amounts use the order total.'}</p>` : '<p class="muted" style="margin:6px 0 0">No payment stages set (for example 50% advance, balance on delivery).</p>';
  const war = wr && cn(wr.months) ? `<dl class="kv" style="margin-top:6px"><dt>Warranty</dt><dd>${nq.format(cn(wr.months))} month(s) from ${wr.basis === 'install' ? 'installation date' : fmtDate(wr.from) || 'a set date'}</dd><dt>Ends</dt><dd>${we ? `<b>${fmtDate(we)}</b>${we < today() ? ' <span class="badge b-overdue">Expired</span>' : ''}` : '<span class="muted">starts when the installation date is entered on the job card</span>'}</dd>${wr.notes ? `<dt>Terms</dt><dd>${esc(wr.notes)}</dd>` : ''}</dl>` : '<p class="muted" style="margin:6px 0 0">No warranty recorded.</p>';
  return `<hr><div class="row" style="justify-content:space-between"><b>Payment stages</b>${w ? `<button class="btn btn-sm" data-act="payPlanForm" data-id="${o.id}">Edit</button>` : ''}</div>${pay}<div class="row" style="justify-content:space-between;margin-top:12px"><b>Warranty</b>${w ? `<button class="btn btn-sm" data-act="warrantyForm" data-id="${o.id}">Edit</button>` : ''}</div>${war}`;
}
ACT.payPlanForm = ({ id }) => {
  const o = ordById(id), plan = o.payPlan?.length ? o.payPlan : [];
  const row = (s = {}) => `<div class="row pp-row" style="gap:8px;margin-bottom:6px"><input class="pp-l" style="flex:1" placeholder="Stage name" value="${esc(s.label || '')}"><input class="pp-p" type="number" min="0" max="100" step="any" style="width:90px" placeholder="%" value="${esc(s.pct ?? '')}"><button class="icon-btn" type="button" data-act="ppDel" aria-label="Remove">${ic('x', 16)}</button></div>`;
  openModal('Payment stages', `<p class="muted" style="margin-top:0">Split the order value into stages. The status of each stage follows the payments recorded on the invoice.</p>
    <div class="field"><span>Quick presets</span><select id="pp-pre" data-change="ppPreset"><option value="">— choose —</option>${PAY_PRESETS.map((p, i) => `<option value="${i}">${esc(p[0])}</option>`).join('')}</select></div><div id="pp-rows" style="margin-top:10px">${plan.map(row).join('') || row()}</div>
    <button class="btn btn-sm" type="button" data-act="ppAdd">${ic('plus', 14)} Add stage</button><p class="muted" id="pp-sum" style="margin-bottom:0"></p>`,
    `<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-act="payPlanSave" data-id="${id}">Save</button>`, 'sm');
  window.__ppRow = row; ppSum();
};
const ppSum = () => { const s = $$('.pp-p').reduce((a, i) => a + cn(i.value), 0), e = $('#pp-sum'); if (e) e.innerHTML = `Total: <b style="color:${Math.abs(s - 100) > 0.01 ? 'var(--danger)' : 'inherit'}">${nq.format(s)}%</b> ${Math.abs(s - 100) > 0.01 ? '(should be 100%)' : ''}`; };
document.addEventListener('input', e => { if (e.target.classList?.contains('pp-p')) ppSum(); });
ACT.ppAdd = () => { $('#pp-rows').insertAdjacentHTML('beforeend', window.__ppRow()); };
ACT.ppDel = (d, el) => { el.closest('.pp-row').remove(); ppSum(); };
CHG.ppPreset = el => { const p = PAY_PRESETS[+el.value]; if (!p) return; $('#pp-rows').innerHTML = p[1].map(([label, pct]) => window.__ppRow({ label, pct })).join(''); ppSum(); };
ACT.payPlanSave = async ({ id }) => {
  const o = ordById(id), plan = $$('.pp-row').map(r => ({ label: $('.pp-l', r).value.trim(), pct: cn($('.pp-p', r).value) })).filter(s => s.label || s.pct);
  if (plan.some(s => !s.label)) return toast('Give every stage a name');
  if (plan.length && Math.abs(plan.reduce((a, s) => a + s.pct, 0) - 100) > 0.01) return toast('The stages must add up to 100%');
  o.payPlan = plan.map(s => ({ id: uid(), ...s })); await DB.put('orders', o); await reload(); toast('Payment stages saved'); ACT.orderView({ id });
};
ACT.warrantyForm = ({ id }) => {
  const o = ordById(id), w = o.warranty || { basis: 'install', months: '' };
  openModal('Warranty', `<div class="stack">${field('Warranty period (months)', `<input id="wa-m" type="number" min="0" step="1" value="${esc(w.months ?? '')}" placeholder="0 = no warranty">`)}
    ${field('Starts from', `<select id="wa-b" data-change="waBasis"><option value="install"${w.basis !== 'date' ? ' selected' : ''}>Installation date (from the job card)</option><option value="date"${w.basis === 'date' ? ' selected' : ''}>A date I choose</option></select>`)}
    <div id="wa-dw" ${w.basis === 'date' ? '' : 'hidden'}>${field('Start date', `<input id="wa-d" type="date" value="${esc(w.from || today())}">`)}</div>${field('Warranty terms / notes', `<textarea id="wa-n" rows="3" placeholder="e.g. Fading and peeling covered. Damage by weather or third parties not covered.">${esc(w.notes || '')}</textarea>`)}</div>`,
    `<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-act="warrantySave" data-id="${id}">Save</button>`, 'sm');
};
CHG.waBasis = el => { $('#wa-dw').hidden = el.value !== 'date'; };
ACT.warrantySave = async ({ id }) => {
  const o = ordById(id), m = cn($('#wa-m').value);
  o.warranty = m ? { months: m, basis: $('#wa-b').value, from: $('#wa-b').value === 'date' ? $('#wa-d').value : '', notes: $('#wa-n').value.trim() } : null;
  await DB.put('orders', o); await reload(); toast('Warranty saved'); ACT.orderView({ id });
};

/* ---------------------------------------------------------------------
   Site survey and installation on the job card (photos go to file storage, not the database)
   --------------------------------------------------------------------- */
const siteOf = j => j.site || {};
function sitePhotoHtml(j, p, i) { return `<div class="ref">${p.thumb ? `<img class="thumb" src="${esc(p.thumb)}" alt="">` : '<span class="thumb">IMG</span>'}<div><b>${esc(p.kind)}</b><small>${esc(p.name || '')} · ${fmtDT ? fmtDT(p.ts) : ''}</small></div><div class="row"><button class="btn btn-sm" data-act="spOpen" data-id="${j.id}" data-i="${i}">Open</button>${can('jobs', 'w') ? `<button class="btn btn-sm" data-act="spDel" data-id="${j.id}" data-i="${i}">Remove</button>` : ''}</div></div>`; }
function siteHtml(j) {
  const s = siteOf(j), w = can('jobs', 'w'), emp = id => S.employees.find(e => e.id === id)?.name || '';
  const has = s.surveyDate || s.measurements || s.status || (s.photos || []).length || s.approval;
  return `<h4 class="sec-h">Site survey & installation ${w ? `<button class="btn btn-sm" style="margin-left:8px" data-act="siteForm" data-id="${j.id}">${has ? 'Edit' : 'Add details'}</button>` : ''}</h4>
    ${has ? `<dl class="kv"><dt>Installation</dt><dd>${badge(s.status || 'Not scheduled')}${s.scheduled ? ` scheduled ${fmtDate(s.scheduled)}` : ''}${s.installedDate ? ` · installed ${fmtDate(s.installedDate)}` : ''}</dd>
      ${s.crew?.length ? `<dt>Crew</dt><dd>${esc(s.crew.map(emp).filter(Boolean).join(', '))}</dd>` : ''}${s.surveyDate ? `<dt>Site survey</dt><dd>${fmtDate(s.surveyDate)}${s.surveyBy ? ' by ' + esc(emp(s.surveyBy)) : ''}</dd>` : ''}${s.measurements ? `<dt>Measurements</dt><dd style="white-space:pre-wrap">${esc(s.measurements)}</dd>` : ''}
      ${s.approval && s.approval !== 'Not needed' ? `<dt>Location approval</dt><dd>${badge(s.approval)}${s.approvalNote ? ' ' + esc(s.approvalNote) : ''}</dd>` : ''}${s.signName ? `<dt>Customer sign-off</dt><dd>${esc(s.signName)} on ${fmtDate(s.signDate)}</dd>` : ''}${s.notes ? `<dt>Notes</dt><dd style="white-space:pre-wrap">${esc(s.notes)}</dd>` : ''}</dl>` : '<p class="muted" style="margin:0">Nothing recorded yet.</p>'}
    ${(s.photos || []).length ? `<div class="reflist">${s.photos.map((p, i) => sitePhotoHtml(j, p, i)).join('')}</div>` : ''}`;
}
ACT.siteForm = ({ id }) => {
  const j = S.jobs.find(x => x.id === id), s = siteOf(j), emps = S.employees.filter(e => e.active !== false);
  openModal(`Site & installation · ${j.no}`, `<div class="grid2">${field('Installation status', `<select id="st-status">${opts(SITE_STATUS, s.status || 'Not scheduled')}</select>`)}${field('Scheduled date', `<input id="st-sched" type="date" value="${esc(s.scheduled || '')}">`)}
    ${field('Installed on', `<input id="st-inst" type="date" value="${esc(s.installedDate || '')}">`)}${field('Location approval (council / owner)', `<select id="st-appr">${opts(APPROVAL_STATUS, s.approval || 'Not needed')}</select>`)}
    ${field('Site survey date', `<input id="st-sdate" type="date" value="${esc(s.surveyDate || '')}">`)}${field('Survey done by', `<select id="st-sby"><option value="">— not set —</option>${opts(emps.map(e => [e.id, e.name]), s.surveyBy || '')}</select>`)}</div>
    <div class="stack" style="margin-top:12px">${field('Measurements and site notes', `<textarea id="st-meas" rows="3" placeholder="Wall size, height from ground, fixing surface, power point...">${esc(s.measurements || '')}</textarea>`)}${field('Approval reference / note', `<input id="st-anote" value="${esc(s.approvalNote || '')}">`)}
    <div class="field"><span>Installation crew</span><div class="row" style="flex-wrap:wrap;gap:6px 14px">${emps.map(e => `<label class="row" style="gap:6px"><input type="checkbox" class="st-crew" value="${e.id}"${(s.crew || []).includes(e.id) ? ' checked' : ''}> ${esc(e.name)}</label>`).join('') || '<span class="muted">Add staff first.</span>'}</div></div>
    <div class="grid2">${field('Customer signed off - name', `<input id="st-sign" value="${esc(s.signName || '')}">`)}${field('Sign-off date', `<input id="st-sd" type="date" value="${esc(s.signDate || '')}">`)}</div>${field('Other notes', `<textarea id="st-notes" rows="2">${esc(s.notes || '')}</textarea>`)}
    <div class="field"><span>Add photos (resized automatically)</span><div class="row" style="gap:8px;flex-wrap:wrap">${['Survey', 'Before', 'After'].map(k => `<button type="button" class="btn btn-sm" data-act="spPick" data-kind="${k}">${ic('image', 14)} ${k} photo</button>`).join('')}<input type="file" id="sp-file" accept="image/*" multiple hidden data-change="spFile"></div><small class="muted" id="sp-hint">Photos are saved at up to 1280 px and kept in file storage.</small></div></div>`,
    `<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-act="siteSave" data-id="${id}">Save</button>`, 'lg');
  window.__spKind = 'Survey';
};
ACT.spPick = ({ kind }) => { window.__spKind = kind; $('#sp-file').click(); };
async function photoBlob(file, px = 1280) {
  const u = URL.createObjectURL(file); const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that picture')); i.src = u; });
  const sc = Math.min(1, px / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * sc)); c.height = Math.max(1, Math.round(img.naturalHeight * sc));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
  return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.78));
}
window.__spNew = [];
CHG.spFile = async el => {
  const files = [...el.files]; el.value = ''; if (!files.length) return; const kind = window.__spKind || 'Survey';
  const hint = $('#sp-hint'); try {
    for (const f of files) {
      if (!/^image\//.test(f.type)) { toast('Only pictures can be added here'); continue; }
      hint.textContent = 'Resizing ' + f.name + '…'; const blob = await photoBlob(f), thumb = await resizeImage(f, 'logo');
      window.__spNew.push({ id: uid(), kind, name: f.name, size: blob.size, thumb, blob, ts: Date.now(), by: meName() });
    }
    hint.textContent = `${window.__spNew.length} new photo(s) ready, saved when you press Save.`;
  } catch (e) { showErr(e); }
};
ACT.siteSave = async ({ id }) => {
  const j = S.jobs.find(x => x.id === id), old = siteOf(j), photos = [...(old.photos || [])], added = [];
  const s = { ...old, status: $('#st-status').value, scheduled: $('#st-sched').value, installedDate: $('#st-inst').value, approval: $('#st-appr').value, approvalNote: $('#st-anote').value.trim(), surveyDate: $('#st-sdate').value, surveyBy: $('#st-sby').value, measurements: $('#st-meas').value.trim(), crew: $$('.st-crew:checked').map(x => x.value), signName: $('#st-sign').value.trim(), signDate: $('#st-sd').value, notes: $('#st-notes').value.trim() };
  if (s.status === 'Installed' && !s.installedDate) s.installedDate = today();
  if (s.status === 'Signed off by customer' && !s.signDate) s.signDate = today();
  if (s.photos && photos.length + window.__spNew.length > 24) return toast('Up to 24 photos per job card');
  try {
    for (const p of window.__spNew) { const path = `ref/${id}/s-${p.id}`; await Files.upload(path, p.blob); added.push(path); photos.push({ id: p.id, kind: p.kind, name: p.name, size: p.size, thumb: p.thumb, path, fileType: 'image/jpeg', ts: p.ts, by: p.by }); }
  } catch (e) { await Files.remove(added).catch(() => {}); return showErr(e); }
  s.photos = photos; if (old.status !== s.status) jobLog(j, `Installation status: ${s.status}`);
  j.site = s; try { await DB.put('jobs', j); } catch (e) { await Files.remove(added).catch(() => {}); throw e; }
  window.__spNew = []; closeModal(); await reload(); toast('Site details saved'); ACT.jobView({ id });
};
ACT.spOpen = async ({ id, i }) => {
  const p = S.jobs.find(x => x.id === id)?.site?.photos?.[+i]; if (!p?.path) return;
  const win = window.open('', '_blank');
  try { const b = await Files.download(p.path); const u = URL.createObjectURL(b); if (win) win.location = u; else window.open(u, '_blank'); } catch (e) { win?.close(); showErr(e); }
};
ACT.spDel = async ({ id, i }) => {
  if (!confirm('Remove this photo?')) return; const j = S.jobs.find(x => x.id === id), p = j.site.photos[+i];
  j.site.photos.splice(+i, 1); await DB.put('jobs', j); Files.remove([p.path]).catch(() => {}); await reload(); ACT.jobView({ id });
};

/* small summary + button shown at the bottom of an order / quotation */
function costSummaryHtml(o) {
  if (!can('costing', 'r')) return '';
  const rec = costRec(o.id), t = rec ? costTotals(rec) : null;
  return `<hr><div class="row" style="justify-content:space-between"><b>Job costing sheet</b><button class="btn btn-sm" data-act="costOpen" data-id="${o.id}">${ic('costing', 14)} ${rec ? 'Open' : 'Start'} costing</button></div>
    ${t ? `<dl class="kv" style="margin-top:6px"><dt>Status</dt><dd>${badge(costStatus(rec))}${rec.type ? ' ' + esc(rec.type) : ''}</dd><dt>Estimated cost</dt><dd>${money(t.costEst)}</dd><dt>Selling price</dt><dd>${money(t.price)} <small>(order value ${money(orderRevenue(o))})</small></dd><dt>${t.hasActual ? 'Profit (actual)' : 'Profit (estimate)'}</dt><dd><b style="color:${(t.hasActual ? t.profit : t.estProfit) < 0 ? 'var(--danger)' : 'inherit'}">${money(t.hasActual ? t.profit : t.estProfit)}</b> <small>${t.hasActual ? t.pm : t.estPm}%</small></dd></dl>` : '<p class="muted" style="margin:6px 0 0">No costing sheet yet.</p>'}`;
}
