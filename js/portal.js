'use strict';
/* BizManager ERP: customer portal (separate page, customers only).
   A customer never reads the database tables. Everything comes from a few database functions that return
   only that customer's own, customer-safe data (see supabase/update-6-portal.sql). */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = x => Math.round((+x || 0) * 100) / 100;
const nf = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nq = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date());
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmtDate = s => { if (!s) return '—'; s = String(s); const d = new Date(s.length > 10 ? s : s + 'T00:00:00'); return isNaN(d) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const fmtDT = x => { if (!x) return '—'; const d = new Date(+x || x); return isNaN(d) ? '—' : fmtDate(ymd(d)) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }); };
const slug = s => String(s).toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const badge = s => `<span class="badge b-${slug(s)}">${esc(s)}</span>`;
const safeImg = u => (typeof u === 'string' && /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(u)) ? u : '';
const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((n || 0) / 1024)) + ' KB';
const PRESETS = { blue: '#2563eb', emerald: '#059669', crimson: '#dc2626', purple: '#7c3aed', orange: '#ea580c', teal: '#0d9488', pink: '#db2777', slate: '#334155' };

let P = { data: null, tab: 'dashboard', q: '' };
const money = n => `${esc(P.data?.shop?.currency || '')} ${nf.format(n || 0)}`.trim();

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200);
}
function openModal(title, body, footer = '', cls = '') {
  $('#modal-root').innerHTML = `<div class="overlay"><div class="modal ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Close">✕</button></div><div class="modal-body">${body}</div>${footer ? `<div class="modal-foot">${footer}</div>` : ''}</div></div>`;
  document.body.classList.add('modal-open');
}
function closeModal() { $('#modal-root').innerHTML = ''; document.body.classList.remove('modal-open'); }
const field = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`;

/* ---------- money (same rules as the shop's own invoices) ---------- */
function calc(doc) {
  const sub = r2((doc.items || []).reduce((a, i) => a + (+i.qty || 0) * (+i.rate || 0), 0));
  const disc = Math.min(r2(doc.discount), sub), taxable = r2(sub - disc), tax = r2(taxable * (+doc.taxRate || 0) / 100);
  return { sub, disc, taxable, tax, total: r2(taxable + tax) };
}
const paid = i => r2((i.payments || []).reduce((a, p) => a + (+p.amount || 0), 0));
const balance = i => r2(calc(i).total - paid(i));
function invStatus(i) {
  const b = balance(i);
  if (b <= 0.005) return 'Paid';
  if (i.dueDate && i.dueDate < today()) return 'Overdue';
  return paid(i) > 0 ? 'Partial' : 'Unpaid';
}
const totalsHtml = d => { const c = calc(d); return `<div class="pt-sum"><div><span>Subtotal</span><span>${money(c.sub)}</span></div>${c.disc ? `<div><span>Discount</span><span>- ${money(c.disc)}</span></div>` : ''}${c.tax ? `<div><span>${esc(P.data.shop.taxLabel || 'Tax')} (${+d.taxRate}%)</span><span>${money(c.tax)}</span></div>` : ''}<div class="t"><span>Total</span><span>${money(c.total)}</span></div></div>`; };
const itemsHtml = items => `<table class="pt-table"><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${(items || []).map(i => `<tr><td>${esc(i.desc)}${i.size ? `<small>${esc(i.size)}</small>` : ''}</td><td class="r">${nq.format(+i.qty || 0)}</td><td class="r">${nf.format(+i.rate || 0)}</td><td class="r">${nf.format(r2((+i.qty || 0) * (+i.rate || 0)))}</td></tr>`).join('')}</tbody></table>`;

/* ---------- progress ---------- */
const ORDER_FLOW = ['Pending', 'Design', 'In Production', 'Completed', 'Delivered'];
const ORDER_LABEL = { Pending: 'Received', Design: 'Design', 'In Production': 'Production', Completed: 'Ready', Delivered: 'Delivered' };
const stages = () => (Array.isArray(P.data.shop.stages) && P.data.shop.stages.length ? P.data.shop.stages : ['Design', 'Pre-press', 'Printing', 'Finishing', 'Quality Check', 'Ready']).map(String);
const jobsOf = o => P.data.jobs.filter(j => j.orderId === o.id);
function stepBar(names, idx) {
  return `<div class="pt-steps">${names.map((n, i) => `<i class="${i < idx ? 'done' : i === idx ? 'cur' : ''}" title="${esc(n)}"></i>`).join('')}</div>`;
}
function orderProgress(o) {
  if (o.type === 'quote') return '';
  if (o.status === 'Cancelled') return '<small>Cancelled</small>';
  const js = jobsOf(o);
  if (js.length && !['Completed', 'Delivered'].includes(o.status)) {
    const st = stages();
    return js.map(j => { const i = Math.min(Math.max(+j.stage || 0, 0), st.length - 1); return `<div style="margin-top:6px"><small style="display:flex;justify-content:space-between"><span>${esc(j.title || j.no)}</span><b style="color:var(--text)">${esc(st[i])}</b></small>${stepBar(st, i)}</div>`; }).join('');
  }
  const i = Math.max(0, ORDER_FLOW.indexOf(o.status));
  return `<div style="margin-top:6px">${stepBar(ORDER_FLOW.map(s => ORDER_LABEL[s]), o.status === 'Delivered' ? 99 : i)}<div class="pt-stepnames"><span>${ORDER_LABEL.Pending}</span><b style="color:var(--text)">${esc(ORDER_LABEL[o.status] || o.status)}</b><span>${ORDER_LABEL.Delivered}</span></div></div>`;
}

/* ---------- derived numbers for the dashboard ---------- */
const realOrders = () => P.data.orders.filter(o => o.type === 'order');
const quotes = () => P.data.orders.filter(o => o.type === 'quote');
const inProgress = () => realOrders().filter(o => ['Pending', 'Design', 'In Production'].includes(o.status));
const awaitingArt = () => P.data.artworks.filter(a => a.status === 'Awaiting approval');
const outstanding = () => r2(P.data.invoices.reduce((a, i) => a + Math.max(0, balance(i)), 0));
const threadOf = r => (r.thread && r.thread.length) ? r.thread : (r.reply ? [{ by: 'shop', name: 'Shop', text: r.reply, ts: r.createdAt }] : []);
const seenGet = id => { try { return +localStorage.getItem('pp-seen-' + id) || 0; } catch (e) { return 0; } };
const seenSet = (id, ts) => { try { localStorage.setItem('pp-seen-' + id, String(ts)); } catch (e) { /* ignore */ } };
const lastMsg = r => threadOf(r).slice(-1)[0];
const bubblesHtml = r => threadOf(r).map(m => `<div class="msg${m.by === 'customer' ? ' me' : ''}"><small>${m.by === 'customer' ? 'You' : esc(m.name || 'Shop')} · ${fmtDT(m.ts)}</small>${esc(m.text)}</div>`).join('') || '<p class="muted">No messages yet. Write to us below.</p>';
const unreadReq = r => { const m = lastMsg(r); return !!m && m.by === 'shop' && (+m.ts || 0) > seenGet(r.id); };
const openReq = () => P.data.requests.filter(r => ['New', 'In review'].includes(r.status));

/* ---------- screens ---------- */
const TABS = [['dashboard', 'Dashboard'], ['orders', 'Orders'], ['invoices', 'Invoices'], ['artwork', 'Artwork'], ['requests', 'My requests']];
function chrome() {
  const d = P.data, sh = d.shop, c = d.customer || {};
  const logo = safeImg(sh.logo);
  $('#pt-top').innerHTML = `<div class="shop">${logo ? `<img src="${logo}" alt="">` : ''}<span>${esc(sh.name || 'Customer portal')}</span></div><div class="who"><b>${esc(c.name || '')}</b>${esc(c.contact || '')}</div><button class="btn" data-act="signOut">Sign out</button>`;
  const badgeN = { artwork: awaitingArt().length, invoices: P.data.invoices.filter(i => ['Overdue'].includes(invStatus(i))).length, requests: P.data.requests.filter(unreadReq).length };
  $('#pt-tabs').innerHTML = TABS.map(([k, l]) => `<a href="#/${k}" class="${P.tab === k ? 'active' : ''}">${l}${badgeN[k] ? `<i>${badgeN[k]}</i>` : ''}</a>`).join('');
  $('#pt-foot').innerHTML = [sh.phone && `Call or WhatsApp ${esc(sh.phone)}`, sh.email && esc(sh.email)].filter(Boolean).join(' · ');
  document.title = (sh.name ? sh.name + ' - ' : '') + 'Customer portal';
}
const VIEW = {};
VIEW.dashboard = () => {
  const ip = inProgress(), aw = awaitingArt(), od = P.data.invoices.filter(i => invStatus(i) === 'Overdue');
  const quoteOpen = quotes().filter(q => q.status === 'Sent').length;
  let banners = '';
  let alertTip = '';
  try { if (!localStorage.getItem('pp-notif-hide')) {
    if ('Notification' in window && Notification.permission === 'default') alertTip = `<div class="pt-banner"><span>Get a pop-up on this device when the shop replies.</span><span><button class="btn btn-sm btn-primary" data-act="notifOn">Turn on</button> <button class="btn btn-sm" data-act="notifHide">Not now</button></span></div>`;
    else if (!('Notification' in window) && isIOS && !isStandalone()) alertTip = `<div class="pt-banner"><span><b>iPhone:</b> to get reply alerts, tap Share, then <b>Add to Home Screen</b>, and open this portal from that icon.</span><button class="btn btn-sm" data-act="notifHide">OK</button></div>`;
  } } catch (e) { /* ignore */ }
  banners += alertTip;
  if (aw.length) banners += `<div class="pt-banner"><span><b>${aw.length}</b> proof${aw.length > 1 ? 's are' : ' is'} waiting for your approval.</span><a class="btn btn-sm btn-primary" href="#/artwork">Review</a></div>`;
  if (od.length) banners += `<div class="pt-banner"><span><b>${od.length}</b> invoice${od.length > 1 ? 's are' : ' is'} overdue.</span><a class="btn btn-sm" href="#/invoices">View</a></div>`;
  const nr = P.data.requests.filter(unreadReq).length;
  if (nr) banners += `<div class="pt-banner"><span><b>${nr}</b> request${nr > 1 ? 's have' : ' has'} a new message from the shop.</span><a class="btn btn-sm btn-primary" href="#/requests">Read</a></div>`;
  if (quoteOpen) banners += `<div class="pt-banner"><span><b>${quoteOpen}</b> quotation${quoteOpen > 1 ? 's are' : ' is'} ready for you.</span><a class="btn btn-sm" href="#/orders">View</a></div>`;
  return `${banners}
  <div class="pt-tiles"><button class="pt-act" data-act="newReq" data-kind="order"><b>＋ New order</b><span>Send us a job to print</span></button><button class="pt-act alt" data-act="newReq" data-kind="quote"><b>＋ Request a quotation</b><span>Ask for a price first</span></button></div>
  <div class="pt-tiles">
    <a class="pt-tile" href="#/orders"><span>Total orders</span><b>${realOrders().length}</b></a>
    <a class="pt-tile" href="#/orders"><span>In progress</span><b>${ip.length}</b></a>
    <a class="pt-tile" href="#/artwork"><span>Awaiting your approval</span><b>${aw.length}</b></a>
    <a class="pt-tile" href="#/invoices"><span>Outstanding balance</span><b style="font-size:20px">${money(outstanding())}</b></a>
    <a class="pt-tile" href="#/requests"><span>Open requests</span><b>${openReq().length}</b></a>
    <a class="pt-tile" href="#/orders"><span>Quotations</span><b>${quotes().length}</b></a>
  </div>
  <div class="pt-grid">
    <div class="pt-card"><h3>Orders in progress</h3>${ip.length ? ip.slice(0, 6).map(o => `<div class="pt-row" data-act="orderOpen" data-id="${esc(o.id)}" style="display:block"><div style="display:flex;justify-content:space-between;gap:8px"><div><b>${esc(o.no)}</b> <small style="display:inline">${esc(o.title || '')}</small></div>${badge(o.status)}</div>${orderProgress(o)}<small>Due ${fmtDate(o.dueDate)}</small></div>`).join('') : '<p class="muted">Nothing in progress right now.</p>'}</div>
    <div class="pt-card"><h3>Recent activity</h3>${[...P.data.requests.slice(0, 3).map(r => ({ t: r.createdAt, h: `<div class="pt-row" data-act="goTab" data-tab="requests"><div><b>${esc(r.no)}</b> ${esc(r.title)}<small>Request sent ${fmtDT(r.createdAt)}</small></div>${badge(r.status)}</div>` })), ...P.data.invoices.slice(0, 3).map(i => ({ t: i.createdAt, h: `<div class="pt-row" data-act="invOpen" data-id="${esc(i.id)}"><div><b>${esc(i.no)}</b><small>Invoice ${fmtDate(i.date)}</small></div><span>${money(calc(i).total)} ${badge(invStatus(i))}</span></div>` }))].sort((a, b) => (b.t || 0) - (a.t || 0)).map(x => x.h).join('') || '<p class="muted">No activity yet. Send your first order above.</p>'}</div>
  </div>`;
};
VIEW.orders = () => {
  let rows = [...P.data.orders]; const q = P.q.trim().toLowerCase();
  if (q) rows = rows.filter(o => [o.no, o.title, o.status].join(' ').toLowerCase().includes(q));
  return `<div class="page-head" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><h2>Orders &amp; quotations</h2><button class="btn btn-primary" data-act="newReq" data-kind="order">＋ New order</button></div>
  <div class="toolbar"><input type="search" placeholder="Search number or job…" data-q value="${esc(P.q)}"></div><div id="plist">${ordersList(rows)}</div>`;
};
const ordersList = rows => rows.length ? `<div class="pt-card" style="padding:4px 16px">${rows.map(o => `<div class="pt-row" data-act="orderOpen" data-id="${esc(o.id)}" style="display:block"><div style="display:flex;justify-content:space-between;gap:8px"><div><b>${esc(o.no)}</b>${o.type === 'quote' ? ' <small style="display:inline">(quotation)</small>' : ''} <small style="display:inline">${esc(o.title || '')}</small></div><div style="text-align:right">${badge(o.status)}<small>${money(calc(o).total)}</small></div></div>${orderProgress(o)}<small>${fmtDate(o.date)} · due ${fmtDate(o.dueDate)}</small></div>`).join('')}</div>` : '<div class="empty"><h4>No orders yet</h4>Your orders and quotations appear here.</div>';
VIEW.invoices = () => {
  let rows = [...P.data.invoices]; const q = P.q.trim().toLowerCase();
  if (q) rows = rows.filter(i => [i.no, i.orderNo].join(' ').toLowerCase().includes(q));
  const tot = r2(P.data.invoices.reduce((a, i) => a + calc(i).total, 0)), pd = r2(P.data.invoices.reduce((a, i) => a + paid(i), 0));
  return `<div class="page-head" style="margin-bottom:12px"><h2>Invoices</h2></div>
  <div class="pt-tiles"><div class="pt-tile"><span>Invoiced</span><b style="font-size:20px">${money(tot)}</b></div><div class="pt-tile"><span>Paid</span><b style="font-size:20px">${money(pd)}</b></div><div class="pt-tile"><span>Balance to pay</span><b style="font-size:20px">${money(outstanding())}</b></div></div>
  <div class="toolbar"><input type="search" placeholder="Search invoice or order number…" data-q value="${esc(P.q)}"></div><div id="plist">${invList(rows)}</div>`;
};
const invList = rows => rows.length ? `<div class="pt-card" style="padding:4px 16px">${rows.map(i => `<div class="pt-row" data-act="invOpen" data-id="${esc(i.id)}"><div><b>${esc(i.no)}</b>${i.orderNo ? ` <small style="display:inline">Order ${esc(i.orderNo)}</small>` : ''}<small>${fmtDate(i.date)} · due ${fmtDate(i.dueDate)}</small></div><div style="text-align:right">${badge(invStatus(i))}<small>${money(calc(i).total)}${balance(i) > 0.005 ? ` · balance ${money(balance(i))}` : ''}</small></div></div>`).join('')}</div>` : '<div class="empty"><h4>No invoices yet</h4>Invoices from the shop appear here.</div>';
VIEW.artwork = () => {
  const rows = P.data.artworks;
  return `<div class="page-head" style="margin-bottom:12px"><h2>Artwork &amp; proofs</h2></div>${rows.length ? `<div class="pt-card" style="padding:4px 16px">${rows.map(a => { const lv = (a.versions || []).slice(-1)[0], th = safeImg(lv?.thumb); return `<div class="pt-row" data-act="artOpen" data-id="${esc(a.id)}"><div class="pt-art">${th ? `<img src="${th}" alt="">` : '<div class="ph">No preview</div>'}<div><b>${esc(a.no)}</b> ${esc(a.title)}<small>${lv ? 'Version ' + lv.n + ' · ' + fmtDate(lv.date) : 'No file yet'}${a.dueDate ? ' · needed by ' + fmtDate(a.dueDate) : ''}</small></div></div>${badge(a.status)}</div>`; }).join('')}</div>` : '<div class="empty"><h4>No artwork yet</h4>When we send you a design proof to check, it appears here.</div>'}`;
};
VIEW.requests = () => {
  const rows = P.data.requests;
  return `<div class="page-head" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><h2>My requests</h2><div class="row" style="display:flex;gap:8px"><button class="btn" data-act="newReq" data-kind="quote">Request quotation</button><button class="btn btn-primary" data-act="newReq" data-kind="order">＋ New order</button></div></div>
  ${rows.length ? `<div class="pt-card" style="padding:4px 16px">${rows.map(r => `<div class="pt-row" data-act="reqOpen" data-id="${esc(r.id)}"><div><b>${esc(r.no)}</b> ${esc(r.title)}<small>${r.kind === 'quote' ? 'Quotation request' : 'Order request'} · ${fmtDT(r.createdAt)}</small>${lastMsg(r) ? `<small style="color:var(--text)">${lastMsg(r).by === 'customer' ? 'You' : 'Shop'}: ${esc(String(lastMsg(r).text).slice(0, 90))}</small>` : ''}</div><div style="text-align:right">${badge(r.status)}${unreadReq(r) ? '<br>' + badge('New reply') : ''}</div></div>`).join('')}</div>` : '<div class="empty"><h4>No requests yet</h4>Use “New order” or “Request a quotation” to send us a job.</div>'}`;
};
function render() {
  if (!P.data) return;
  chrome();
  const v = $('#pt-view'), t = VIEW[P.tab] ? P.tab : 'dashboard';
  v.innerHTML = VIEW[t]();
}

/* ---------- detail windows ---------- */
const ACT = {};
ACT.notifOn = async () => { try { await Notification.requestPermission(); } catch (e) { /* ignore */ } render(); };
ACT.notifHide = () => { try { localStorage.setItem('pp-notif-hide', '1'); } catch (e) { /* ignore */ } render(); };
ACT.goTab = ({ tab }) => { location.hash = '#/' + tab; };
ACT.orderOpen = ({ id }) => {
  const o = P.data.orders.find(x => x.id === id); if (!o) return;
  const invs = P.data.invoices.filter(i => i.orderId === o.id || (o.no && i.orderNo === o.no));
  const arts = P.data.artworks.filter(a => a.orderId === o.id);
  openModal(`${o.no}${o.type === 'quote' ? ' · Quotation' : ''}`, `<div class="row" style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b style="font-size:17px">${esc(o.title || '')}</b><small>${fmtDate(o.date)} · due ${fmtDate(o.dueDate)}</small></div>${badge(o.status)}</div>
    ${orderProgress(o)}<hr style="border:0;border-top:1px solid var(--border);margin:12px 0">${itemsHtml(o.items)}${totalsHtml(o)}
    ${o.notes ? `<p style="white-space:pre-wrap;margin-top:12px"><b>Notes:</b> ${esc(o.notes)}</p>` : ''}
    ${invs.length ? `<hr style="border:0;border-top:1px solid var(--border);margin:12px 0"><b>Invoices</b>${invs.map(i => `<div class="pt-row" data-act="invOpen" data-id="${esc(i.id)}"><span>${esc(i.no)}</span>${badge(invStatus(i))}</div>`).join('')}` : ''}
    ${arts.length ? `<b>Artwork</b>${arts.map(a => `<div class="pt-row" data-act="artOpen" data-id="${esc(a.id)}"><span>${esc(a.no)} ${esc(a.title)}</span>${badge(a.status)}</div>`).join('')}` : ''}`,
    `<button class="btn" data-close>Close</button>${o.type === 'order' ? `<button class="btn btn-primary" data-act="reorder" data-id="${esc(o.id)}">Order again</button>` : ''}`);
};
ACT.reorder = ({ id }) => {
  const o = P.data.orders.find(x => x.id === id); if (!o) return;
  const it = (o.items || []).map(i => `${nq.format(+i.qty || 0)} × ${i.desc}${i.size ? ' (' + i.size + ')' : ''}`).join('\n');
  ACT.newReq({ kind: 'order', title: o.title || '', details: `Same as ${o.no}:\n${it}` });
};
ACT.invOpen = ({ id }) => {
  const i = P.data.invoices.find(x => x.id === id); if (!i) return;
  const sh = P.data.shop, b = balance(i);
  openModal(i.no, `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${fmtDate(i.date)}</b><small>Due ${fmtDate(i.dueDate)}${i.orderNo ? ' · Order ' + esc(i.orderNo) : ''}</small></div>${badge(invStatus(i))}</div>
    <div style="margin-top:10px">${itemsHtml(i.items)}${totalsHtml(i)}</div>
    <div class="pt-sum"><div><span>Paid</span><span>${money(paid(i))}</span></div><div class="t"><span>Balance</span><span>${money(Math.max(0, b))}</span></div></div>
    ${(i.payments || []).length ? `<hr style="border:0;border-top:1px solid var(--border);margin:12px 0"><b>Payments received</b>${i.payments.map(p => `<div class="pt-row" style="cursor:default"><span>${fmtDate(p.date)} <small style="display:inline">${esc(p.method || '')}</small></span><b>${money(p.amount)}</b></div>`).join('')}` : ''}
    ${b > 0.005 && sh.paymentInfo ? `<div class="pt-banner" style="margin-top:12px;display:block"><b>How to pay</b><div style="white-space:pre-wrap">${esc(sh.paymentInfo)}</div></div>` : ''}
    ${i.notes ? `<p style="white-space:pre-wrap"><b>Notes:</b> ${esc(i.notes)}</p>` : ''}`,
    `<button class="btn" data-close>Close</button><button class="btn btn-primary" data-act="printDoc" data-id="${esc(i.id)}">Print</button>`);
};
ACT.printDoc = () => { const body = $('#modal-root .modal-body'); if (!body) return; const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print'); w.document.write(`<!doctype html><title>${esc($('#modal-root h3').textContent)}</title><style>body{font:14px system-ui;margin:24px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px;border-bottom:1px solid #ddd}.r{text-align:right}.pt-sum{max-width:300px;margin-left:auto}.pt-sum div{display:flex;justify-content:space-between}.badge{border:1px solid #999;border-radius:8px;padding:1px 8px}</style><h2>${esc(P.data.shop.name || '')}</h2><h3>${esc($('#modal-root h3').textContent)}</h3>${body.innerHTML}`); w.document.close(); w.focus(); w.print(); };

const fileUrls = new Map();
async function fileUrl(path) {
  if (fileUrls.has(path)) return fileUrls.get(path);
  const u = URL.createObjectURL(await Files.download(path)); fileUrls.set(path, u); return u;
}
ACT.artOpen = ({ id }) => {
  const a = P.data.artworks.find(x => x.id === id); if (!a) return;
  const vs = [...(a.versions || [])].reverse(), wait = a.status === 'Awaiting approval';
  openModal(`${a.no} · ${a.title}`, `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><small>${a.dueDate ? 'Needed by ' + fmtDate(a.dueDate) : ''}</small>${badge(a.status)}</div>
    ${a.status === 'Approved' ? `<p>Approved${a.approvedVersion ? ' (version ' + esc(a.approvedVersion) + ')' : ''} by <b>${esc(a.approvedBy || '')}</b> on ${fmtDate(a.approvedDate)}.</p>` : ''}
    ${wait ? '<div class="pt-banner"><span>Please check the text, spelling, colours, sizes and contact details carefully before you approve. Once approved, we send it to print.</span></div>' : ''}
    ${vs.map((v, k) => { const th = safeImg(v.thumb); return `<div class="pt-ver">${th ? `<img src="${th}" alt="">` : ''}<div style="flex:1;min-width:0"><b>Version ${esc(v.n)}${k === 0 ? ' (latest)' : ''}</b><small>${fmtDate(v.date)}${v.note ? ' · ' + esc(v.note) : ''}</small><small>${esc(v.fileName || '')}${v.size ? ' · ' + kb(v.size) : ''}</small></div>${v.path ? `<button class="btn btn-sm" data-act="artFile" data-id="${esc(a.id)}" data-n="${esc(v.n)}">View file</button>` : ''}</div>`; }).join('') || '<p class="muted">No file yet.</p>'}`,
    `<button class="btn" data-close>Close</button>${wait ? `<button class="btn" data-act="artRevise" data-id="${esc(a.id)}">Request changes</button><button class="btn btn-primary" data-act="artApprove" data-id="${esc(a.id)}">Approve</button>` : ''}`);
};
ACT.artFile = async ({ id, n }) => {
  const v = P.data.artworks.find(x => x.id === id)?.versions?.find(x => String(x.n) === String(n)); if (!v?.path) return;
  const win = window.open('', '_blank');
  try {
    const u = await fileUrl(v.path);
    const viewable = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/.test(v.fileType || '');
    if (viewable && win) win.location = u;
    else { win?.close(); const a = document.createElement('a'); a.href = u; a.download = String(v.fileName || 'proof').replace(/[\\/:*?"<>|]/g, '_'); document.body.appendChild(a); a.click(); a.remove(); }
  } catch (e) { win?.close(); toast(e.message || 'Could not open the file'); }
};
ACT.artApprove = ({ id }) => {
  const a = P.data.artworks.find(x => x.id === id); if (!a) return;
  const lv = (a.versions || []).slice(-1)[0];
  openModal('Approve this proof', `<p>You are approving <b>${esc(a.title)}</b>${lv ? ` (version ${esc(lv.n)})` : ''} for printing. We will print exactly what you see in the proof.</p>${field('Note (optional)', '<input id="ar-note" maxlength="200">')}`,
    `<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-act="artSend" data-id="${esc(id)}" data-do="approve">Yes, approve</button>`, 'sm');
};
ACT.artRevise = ({ id }) => openModal('Request changes', `${field('What should we change? *', '<textarea id="ar-note" rows="4" maxlength="500" placeholder="e.g. Make the logo bigger and change the phone number"></textarea>')}`,
  `<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-act="artSend" data-id="${esc(id)}" data-do="revise">Send</button>`, 'sm');
ACT.artSend = async ({ id, do: act }, btn) => {
  const note = ($('#ar-note')?.value || '').trim();
  if (act === 'revise' && !note) return toast('Please tell us what to change');
  btn.disabled = true;
  try { await Cloud.rpc('portal_artwork_respond', { p_id: id, p_action: act, p_note: note }); }
  catch (e) { btn.disabled = false; return toast(e.message || 'Could not send'); }
  closeModal(); await load(); toast(act === 'approve' ? 'Thank you! The proof is approved.' : 'Thank you. We will send you a new proof.');
};
ACT.reqOpen = ({ id }) => {
  const r = P.data.requests.find(x => x.id === id); if (!r) return;
  const lm = lastMsg(r); if (lm) seenSet(r.id, +lm.ts || Date.now());
  openModal(`${r.no} · ${r.kind === 'quote' ? 'Quotation request' : 'Order request'}`, `<div style="display:flex;justify-content:space-between"><b>${esc(r.title)}</b>${badge(r.status)}</div><dl class="kv"><dt>Sent</dt><dd>${fmtDT(r.createdAt)}</dd><dt>Quantity</dt><dd>${esc(r.qty || '—')}</dd><dt>Needed by</dt><dd>${fmtDate(r.needBy)}</dd><dt>Details</dt><dd style="white-space:pre-wrap">${esc(r.details || '—')}</dd>${(r.files || []).length ? `<dt>Files</dt><dd>${r.files.map(f => esc(f.name)).join(', ')}</dd>` : ''}${r.orderNo ? `<dt>Created</dt><dd>${esc(r.orderNo)}</dd>` : ''}</dl>
    <b>Messages</b><div class="msgs" id="rq-msgs" data-rid="${esc(r.id)}">${bubblesHtml(r)}</div>
    ${r.status === 'Withdrawn' ? '' : `<div class="row" style="display:flex;gap:8px;align-items:flex-end"><textarea id="rq-msg" rows="2" maxlength="1000" placeholder="Write a message to the shop…" style="flex:1"></textarea><button class="btn btn-primary" data-act="msgSend" data-id="${esc(r.id)}">Send</button></div>`}`,
    `<button class="btn" data-close>Close</button>${r.status === 'New' ? `<button class="btn btn-danger" data-act="reqCancel" data-id="${esc(r.id)}">Withdraw request</button>` : ''}`);
};
ACT.msgSend = async ({ id }, btn) => {
  const t = ($('#rq-msg')?.value || '').trim(); if (!t) return toast('Please type a message');
  btn.disabled = true;
  try { await Cloud.rpc('portal_message', { p_id: id, p_text: t }); }
  catch (e) { btn.disabled = false; return toast(e.message || 'Could not send'); }
  await load(); ACT.reqOpen({ id }); const b = $('#rq-msgs'); if (b) b.scrollTop = b.scrollHeight; toast('Message sent');
};
ACT.reqCancel = async ({ id }) => {
  if (!confirm('Withdraw this request?')) return;
  try { await Cloud.rpc('portal_cancel_request', { p_id: id }); } catch (e) { return toast(e.message || 'Could not withdraw'); }
  closeModal(); await load(); toast('Request withdrawn');
};

/* ---------- new order / quotation request ---------- */
const MAX_FILES = 5, MAX_MB = 10;
ACT.newReq = ({ kind, title = '', details = '' }) => {
  openModal(kind === 'quote' ? 'Request a quotation' : 'New order', `<div class="stack" style="display:grid;gap:12px">
    ${field('Type', `<select id="rq-kind"><option value="order"${kind === 'quote' ? '' : ' selected'}>Order: please go ahead and print</option><option value="quote"${kind === 'quote' ? ' selected' : ''}>Quotation: tell me the price first</option></select>`)}
    ${field('What do you need? *', `<input id="rq-title" maxlength="150" placeholder="e.g. Flex banner 6 x 3 ft" value="${esc(title)}">`)}
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">${field('Quantity', '<input id="rq-qty" maxlength="60" placeholder="e.g. 2 pieces">')}${field('Needed by', `<input id="rq-need" type="date" min="${today()}">`)}</div>
    ${field('Details (size, material, colours, text, delivery…)', `<textarea id="rq-details" rows="5" maxlength="4000">${esc(details)}</textarea>`)}
    ${field(`Files (logo, artwork, photos; up to ${MAX_FILES}, ${MAX_MB} MB each)`, '<input id="rq-files" type="file" multiple accept="image/*,application/pdf,.ai,.psd,.cdr,.zip,.doc,.docx,.xls,.xlsx">')}
    <small>We will confirm your request and contact you. Prices are on the quotation or invoice.</small></div>`,
    `<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-act="sendReq">Send to shop</button>`);
};
ACT.sendReq = async ({}, btn) => {
  const title = $('#rq-title').value.trim(); if (title.length < 2) return toast('Please enter what you need');
  const files = [...($('#rq-files').files || [])];
  if (files.length > MAX_FILES) return toast(`Please choose at most ${MAX_FILES} files`);
  if (files.some(f => f.size > MAX_MB * 1048576)) return toast(`Each file must be under ${MAX_MB} MB`);
  btn.disabled = true; btn.textContent = files.length ? 'Uploading…' : 'Sending…';
  try {
    const cid = P.data.customer.id, up = [];
    for (const f of files) {
      const path = `portal/${cid}/${uid()}-${f.name.replace(/[^\w.\-]+/g, '_').slice(-80)}`;
      await Files.upload(path, f);
      up.push({ path, name: f.name, size: f.size, type: f.type || '' });
    }
    const r = await Cloud.rpc('portal_submit', { p_kind: $('#rq-kind').value, p_title: title, p_details: $('#rq-details').value.trim(), p_qty: $('#rq-qty').value.trim(), p_need_by: $('#rq-need').value || '', p_files: up });
    closeModal(); await load(); location.hash = '#/requests'; toast(`Sent! Your reference is ${r?.no || ''}`);
  } catch (e) { btn.disabled = false; btn.textContent = 'Send to shop'; toast(e.message || 'Could not send. Please try again.'); }
};

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  if (e.target.closest('[data-close]')) return closeModal();
  if (e.target.classList?.contains('overlay')) return closeModal();
  const a = e.target.closest('[data-act]');
  if (a) {
    if (a.tagName === 'A') e.preventDefault();
    const fn = ACT[a.dataset.act]; if (!fn) return;
    try { await fn({ ...a.dataset }, a); } catch (err) { toast(err.message || 'Something went wrong'); }
    return;
  }
  const au = e.target.closest('[data-auth]'); if (au) { e.preventDefault(); showAuth(au.dataset.auth); }
});
document.addEventListener('input', e => {
  if (e.target.matches('[data-q]')) { P.q = e.target.value; const l = $('#plist'); if (l) l.innerHTML = P.tab === 'orders' ? ordersList(P.data.orders.filter(o => !P.q.trim() || [o.no, o.title, o.status].join(' ').toLowerCase().includes(P.q.trim().toLowerCase()))) : invList(P.data.invoices.filter(i => !P.q.trim() || [i.no, i.orderNo].join(' ').toLowerCase().includes(P.q.trim().toLowerCase()))); }
});
ACT.signOut = async () => { await Cloud.signOut(); leave(); showAuth('login'); };
function route() {
  const h = (location.hash || '#/dashboard').replace(/^#\/?/, '').split('?')[0];
  P.tab = VIEW[h] ? h : 'dashboard'; P.q = '';
  render(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => { if (P.data) route(); });
window.addEventListener('pp-offline', () => { $('#netbar').hidden = false; });
window.addEventListener('pp-online', () => { $('#netbar').hidden = true; });
window.addEventListener('pp-auth-expired', () => { leave(); showAuth('login', 'Your session expired. Please sign in again.'); });

/* ---------- login ---------- */
const authField = (label, name, type = 'text', extra = '') => `<label class="field"><span>${label}</span><input name="${name}" type="${type}" required ${extra}></label>`;
const AUTHV = {
  setup: () => `<h2>Portal not set up</h2><p class="muted">This page needs the shop's <code>config.js</code> (same file as the main app). Please ask the shop.</p>`,
  login: () => `<h2>Customer portal</h2><p class="muted">Sign in to see your orders, invoices, artwork and job progress.</p>
    <form data-form="login" class="stack">${authField('Email', 'email', 'email', 'autocomplete="username" inputmode="email"')}${authField('Password', 'password', 'password', 'autocomplete="current-password"')}<button class="btn btn-primary" type="submit">Sign in</button></form>
    <div class="auth-links"><a href="#" data-auth="forgot">Forgot password?</a><a href="#" data-auth="signup">First time? Create account</a></div>`,
  signup: () => `<h2>Create your account</h2><p class="muted">Use <b>the same email the shop invited</b> and the <b>invite code</b> the shop sent you (for example on WhatsApp). No code yet? Please ask the shop to invite you.</p>
    <form data-form="signup" class="stack">${authField('Your name', 'name', 'text', 'autocomplete="name"')}${authField('Email', 'email', 'email', 'autocomplete="username" inputmode="email"')}${authField('Invite code', 'code', 'text', 'autocomplete="off" autocapitalize="characters" placeholder="ABCD-2345" maxlength="12"')}${authField('Password (at least 8 characters)', 'password', 'password', 'autocomplete="new-password" minlength="8"')}<button class="btn btn-primary" type="submit">Create account</button></form>
    <div class="auth-links"><a href="#" data-auth="login">I already have an account</a></div>`,
  forgot: () => `<h2>Reset password</h2><form data-form="forgot" class="stack">${authField('Email', 'email', 'email', 'autocomplete="username"')}<button class="btn btn-primary" type="submit">Send reset link</button></form><div class="auth-links"><a href="#" data-auth="login">Back to sign in</a></div>`,
  recovery: () => `<h2>Choose a new password</h2><form data-form="recovery" class="stack">${authField('New password (at least 8 characters)', 'password', 'password', 'autocomplete="new-password" minlength="8"')}<button class="btn btn-primary" type="submit">Save password</button></form>`,
  code: () => `<h2>Enter your invite code</h2><p class="muted">Signed in as <b>${esc(Cloud.session()?.user?.email || '')}</b>. Type the invite code the shop sent you. It works once.</p>
    <form data-form="redeem" class="stack">${authField('Invite code', 'code', 'text', 'autocomplete="off" autocapitalize="characters" placeholder="ABCD-2345" maxlength="12"')}<button class="btn btn-primary" type="submit">Continue</button></form>
    <p class="muted">Wrong email? Sign out and create the account with the email the shop invited.</p><div class="auth-links"><a href="#" data-act="signOut">Sign out</a></div>`,
  noaccess: () => `<h2>No portal access yet</h2><p>This email has not been invited to the customer portal, or access has been switched off.</p><p class="muted">Please contact the shop and ask them to invite <b>${esc(Cloud.session()?.user?.email || 'your email')}</b>.</p><div class="auth-links"><a href="#" data-act="signOut">Sign out</a></div>`,
  staff: () => `<h2>Staff login</h2><p>This is a staff account, so it cannot use the customer portal.</p><div class="auth-links"><a href="index.html">Open the staff app</a><a href="#" data-act="signOut">Sign out</a></div>`,
  offline: () => `<h2>Cannot connect</h2><p class="muted">Please check your internet connection and try again.</p><button class="btn btn-primary" data-act="retry">Try again</button>`
};
function showAuth(name, msg = '', kind = 'err') {
  $('#pt').hidden = true; $('#auth').hidden = false;
  $('#auth').innerHTML = `<div class="auth-card">${msg ? `<div class="auth-msg ${kind}">${esc(msg)}</div>` : ''}<div id="authMsg"></div>${AUTHV[name]()}</div>`;
}
const setMsg = m => { const x = $('#authMsg'); if (x) x.innerHTML = m ? `<div class="auth-msg err">${esc(m)}</div>` : ''; };
ACT.retry = () => start();
const FORMS = {
  async login(f) { await Cloud.signIn(f.get('email'), f.get('password')); await start(); },
  async signup(f) {
    try { localStorage.setItem('pp-invite-code', f.get('code')); } catch (e) { /* ignore */ }
    const r = await Cloud.signUp(f.get('email'), f.get('password'), f.get('name'));
    if (r.signedIn) return start();
    showAuth('login', 'Account created. If we sent you a confirmation email, click the link in it, then sign in here. Your invite code is applied automatically.', 'ok');
  },
  async redeem(f) { await redeem(f.get('code')); await start(); },
  async forgot(f) { await Cloud.recover(f.get('email')); showAuth('login', 'If that email has an account, a reset link is on its way. Open it on this device.', 'ok'); },
  async recovery(f) { await Cloud.updatePassword(f.get('password')); toast('Password changed'); await start(); }
};
document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault();
  const btn = $('button[type=submit]', f); if (btn) btn.disabled = true;
  try { await FORMS[f.dataset.form](new FormData(f)); } catch (err) { setMsg(err.message || 'Something went wrong.'); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
});

const REDEEM_MSG = { wrong: 'That code is not right for this email. Please check it, or ask the shop for a new code.', locked: 'Too many wrong tries. Please ask the shop for a new code.', expired: 'That code has expired. Please ask the shop for a new code.' };
async function redeem(code) {
  const r = await Cloud.rpc('portal_redeem', { p_code: String(code || '') });
  try { localStorage.removeItem('pp-invite-code'); } catch (e) { /* ignore */ }
  if (r !== 'ok') throw new Error(REDEEM_MSG[r] || 'Could not use that code.');
}
/* ---------- loading ---------- */
let timer = null, liveTimer = null;
/* keep an open conversation live: ask for just that request every few seconds while its window is open */
async function liveThread() {
  const box = $('#rq-msgs[data-rid]'); if (!box || document.hidden || !P.data) return;
  const id = box.dataset.rid, r = P.data.requests.find(x => x.id === id); if (!r) return;
  try {
    const t = await Cloud.rpc('portal_thread', { p_id: id }); if (!t || !box.isConnected) return;
    const cur = threadOf(r);
    if ((t.thread || []).length === cur.length && t.status === r.status) return;
    r.thread = t.thread || []; r.status = t.status; r.reply = t.reply;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = bubblesHtml(r); if (near) box.scrollTop = box.scrollHeight;
    const lm = lastMsg(r); if (lm) seenSet(r.id, +lm.ts || Date.now());
  } catch (e) { /* try again next time */ }
}
function leave() { clearInterval(timer); clearInterval(liveTimer); timer = null; knownUnread = null; Cloud.stopSync?.(); P.data = null; closeModal(); }
/* pop-up for a new shop message (needs permission; on phones it must go through the service worker) */
function popup(title, body) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = { body, tag: 'pp-msg', icon: 'icon-192.png', data: { url: './portal.html#/requests' } };
    if ('serviceWorker' in navigator) navigator.serviceWorker.ready.then(r => r.showNotification(title, opts)).catch(() => { try { new Notification(title, opts); } catch (e) { /* ignore */ } });
    else new Notification(title, opts);
  } catch (e) { /* ignore */ }
}
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let knownUnread = null;
async function load() {
  P.data = await Cloud.rpc('portal_overview');
  const nowUnread = new Set(P.data.requests.filter(unreadReq).map(r => r.id));
  if (knownUnread) P.data.requests.filter(r => nowUnread.has(r.id) && !knownUnread.has(r.id)).forEach(r => popup('Message from ' + (P.data.shop.name || 'the shop'), `${r.no}: ${String(lastMsg(r).text).slice(0, 120)}`));
  knownUnread = nowUnread;
  const sh = P.data.shop || {}, color = sh.accent || PRESETS[sh.theme] || PRESETS.blue;
  document.documentElement.style.setProperty('--primary', color);
  document.documentElement.dataset.mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const m = $('meta[name=theme-color]'); if (m) m.content = color;
  render();
}
async function start() {
  try {
    await load();
  } catch (e) {
    if (e.offline) return showAuth('offline');
    if (e.authExpired) return showAuth('login', 'Please sign in again.');
    const prof = await Cloud.loadProfile().catch(() => null);
    if (prof && prof.role === 'pending' && prof.active) {
      let saved = ''; try { saved = localStorage.getItem('pp-invite-code') || ''; } catch (x) { /* ignore */ }
      if (saved) { try { await redeem(saved); return start(); } catch (x) { showAuth('code'); return setMsg(x.message); } }
      return showAuth('code');
    }
    return showAuth(prof && !['customer', 'pending'].includes(prof.role) ? 'staff' : 'noaccess');
  }
  $('#auth').hidden = true; $('#auth').innerHTML = ''; $('#pt').hidden = false;
  route();
  clearInterval(timer);
  clearInterval(liveTimer);
  liveTimer = setInterval(liveThread, 4000);
  timer = setInterval(async () => {
    if (document.hidden || !navigator.onLine || !P.data || $('.overlay') || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName))) return;
    try { await load(); } catch (e) { /* try again next time */ }
  }, 15000);
}
async function boot() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  Cloud.consumeConfigHash?.();
  if (!Cloud.loadConfig()) return showAuth('setup');
  Cloud.restoreSession();
  const h = Cloud.consumeHash();
  if (h?.error) return showAuth('login', h.error);
  if (h?.type === 'recovery') return showAuth('recovery');
  if (!Cloud.session()) return showAuth('login');
  await start();
}
boot();
