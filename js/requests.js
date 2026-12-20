'use strict';
/* BizManager ERP (online): customer-portal side for STAFF - the "Portal Requests" list and the invite buttons on a customer. */

Object.assign(ACT_NEED, {
  reqOpen: ['requests', 'r'], reqSave: ['requests', 'w'], reqConvert: ['requests', 'w'], reqDel: ['requests', 'd'],
  portalInvite: ['customers', 'w'], portalSet: ['customers', 'w'], portalCopy: ['customers', 'r']
});

const REQ_STATUS = ['New', 'In review', 'Converted', 'Declined', 'Withdrawn'];
const reqKind = r => r.kind === 'quote' ? 'Quotation request' : 'Order request';
const reqCust = r => cust(r.customerId)?.name || '—';
const reqThread = r => (r.thread && r.thread.length) ? r.thread : (r.reply ? [{ by: 'shop', name: 'Shop', text: r.reply, ts: r.updatedAt || r.createdAt }] : []);
const bubbles = (r, mine) => `<div class="msgs" id="rq-msgs" data-rid="${esc(r.id)}">${bubblesHtml(r)}</div>`;

/* ---------- list ---------- */
VIEWS.requests = () => {
  const n = s => S.requests.filter(r => r.status === s).length;
  return `<div class="page-head"><h2>Portal Requests</h2></div>
  <div class="grid4" style="margin-bottom:14px"><div class="stat s-orange"><span>New</span><b>${n('New')}</b></div><div class="stat s-blue"><span>In review</span><b>${n('In review')}</b></div><div class="stat s-green"><span>Converted</span><b>${n('Converted')}</b></div><div class="stat s-pink"><span>Declined / withdrawn</span><b>${n('Declined') + n('Withdrawn')}</b></div></div>
  <div class="toolbar"><input type="search" placeholder="Search number, customer or title…" data-ui="q" value="${esc(UI.q)}"><select data-ui="f"><option value="">All statuses</option>${opts(REQ_STATUS, UI.f)}</select></div>
  <div id="list">${LIST.requests()}</div>`;
};
LIST.requests = () => {
  let rows = [...S.requests].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (UI.f) rows = rows.filter(r => r.status === UI.f);
  const q = UI.q.trim().toLowerCase();
  if (q) rows = rows.filter(r => [r.no, r.title, reqCust(r)].join(' ').toLowerCase().includes(q));
  if (!rows.length) return empty('No requests yet', 'When a customer sends a new order or quotation request from the customer portal, it shows up here. Invite a customer from their record in Customers.');
  return `<table class="rtable"><thead><tr><th>No.</th><th>Customer / Request</th><th>Type</th><th>Received</th><th>Needed by</th><th>Status</th></tr></thead><tbody>${rows.map(r => `<tr data-act="reqOpen" data-id="${r.id}"><td data-label="No."><b>${esc(r.no)}</b></td><td data-label="Customer"><div>${esc(reqCust(r))}</div><small>${esc(r.title || '')}</small></td><td data-label="Type">${esc(reqKind(r))}</td><td data-label="Received">${fmtDT(r.createdAt)}</td><td data-label="Needed by">${fmtDate(r.needBy)}</td><td data-label="Status">${badge(r.status)}${r.custMsg ? ' ' + badge('New message') : ''}</td></tr>`).join('')}</tbody></table>`;
};

/* ---------- one request ---------- */
const bubblesHtml = r => reqThread(r).map(m => `<div class="msg${m.by === 'shop' ? ' me' : ''}"><small>${esc(m.by === 'customer' ? (m.name || 'Customer') : (m.name || 'Shop'))} · ${fmtDT(m.ts)}</small>${esc(m.text)}</div>`).join('') || '<p class="muted">No messages yet.</p>';
ACT.reqOpen = ({ id }) => {
  const r = S.requests.find(x => x.id === id); if (!r) return;
  const files = (r.files || []).map((f, i) => `<div class="row" style="padding:3px 0"><a href="#" data-act="reqFile" data-id="${r.id}" data-i="${i}">${esc(f.name || 'file')}</a><small style="display:inline">${f.size ? esc(kb(f.size)) : ''}</small></div>`).join('');
  const done = r.status === 'Converted';
  openModal(`${r.no} · ${reqKind(r)}`, `<dl class="kv"><dt>Customer</dt><dd>${esc(reqCust(r))}</dd><dt>Received</dt><dd>${fmtDT(r.createdAt)}</dd><dt>Title</dt><dd><b>${esc(r.title)}</b></dd><dt>Quantity</dt><dd>${esc(r.qty || '—')}</dd><dt>Needed by</dt><dd>${fmtDate(r.needBy)}</dd><dt>Details</dt><dd style="white-space:pre-wrap">${esc(r.details || '—')}</dd><dt>Files</dt><dd>${files || '—'}</dd>${done && r.orderNo ? `<dt>Created</dt><dd><a href="#" data-act="orderView" data-id="${esc(r.orderId || '')}">${esc(r.orderNo)}</a></dd>` : ''}</dl>
    <div class="grid2" style="margin-top:12px">${field('Status', `<select id="rq-status">${opts(REQ_STATUS, r.status)}</select>`)}</div>
    <div style="margin-top:10px"><b>Conversation</b>${bubbles(r, 'shop')}${field('Reply to the customer (they see it in the portal)', `<textarea id="rq-reply" rows="3" maxlength="1000" placeholder="e.g. We will send your quotation today."></textarea>`)}<div style="margin-top:6px;text-align:right"><button class="btn btn-primary btn-sm" data-act="reqSend" data-id="${r.id}">Send reply</button></div></div>`,
    `${can('requests', 'd') ? `<button class="btn btn-danger" data-act="reqDel" data-id="${r.id}">Delete</button>` : ''}<button class="btn" data-act="reqSave" data-id="${r.id}">Save</button>${done ? '' : `<button class="btn" data-act="reqConvert" data-id="${r.id}" data-type="order">Create order</button><button class="btn btn-primary" data-act="reqConvert" data-id="${r.id}" data-type="quote">Create quotation</button>`}`);
};
const reqPut = async r => { r.updatedAt = Date.now(); await DB.put('requests', r); };
/* add a shop message to the thread (works on the newest copy, because the customer may have written meanwhile) */
async function reqAddMsg(id, text, status) {
  const r = (await DB.get('requests', id)) || S.requests.find(x => x.id === id); if (!r) return null;
  if (status) r.status = status;
  if (text) {
    r.thread = [...reqThread(r), { by: 'shop', name: meName() || 'Shop', text, ts: Date.now() }];
    r.reply = text; if (r.status === 'New' && !status) r.status = 'In review';
  }
  r.custMsg = false;
  await reqPut(r); return r;
}
ACT.reqSend = async ({ id }) => {
  const text = ($('#rq-reply')?.value || '').trim(); if (!text) return toast('Type a message first');
  try { await reqAddMsg(id, text, $('#rq-status')?.value === S.requests.find(x => x.id === id)?.status ? '' : $('#rq-status').value); }
  catch (e) { return toast(e.message || 'Could not send. Please try again.'); }
  await reload(); toast('Sent'); ACT.reqOpen({ id }); const b = $('#rq-msgs'); if (b) b.scrollTop = b.scrollHeight;
};
ACT.reqSave = async ({ id }) => {
  const r = S.requests.find(x => x.id === id); if (!r) return;
  try { await reqAddMsg(id, ($('#rq-reply')?.value || '').trim(), $('#rq-status').value); }
  catch (e) { return toast(e.message || 'Could not save. Please try again.'); }
  closeModal(); await reload(); toast('Saved');
};
ACT.reqDel = async ({ id }) => {
  if (!confirm('Delete this request? Uploaded files stay in storage.')) return;
  await DB.del('requests', id); closeModal(); await reload(); toast('Deleted');
};
ACT.reqFile = async ({ id, i }) => {
  const f = S.requests.find(x => x.id === id)?.files?.[+i]; if (!f) return;
  try { download(String(f.name || 'file').replace(/[\\/:*?"<>|]/g, '_'), await Files.download(f.path), f.type || 'application/octet-stream'); }
  catch (e) { toast(e.message || 'Could not open the file'); }
};
ACT.reqConvert = async ({ id, type }) => {
  const r = S.requests.find(x => x.id === id); if (!r) return;
  if (!can('orders', 'w')) return toast('You do not have permission to create orders');
  const isQ = type === 'quote';
  const o = {
    id: uid(), customerId: r.customerId, type: isQ ? 'quote' : 'order', title: r.title, date: today(), dueDate: r.needBy || addDays(today(), 7),
    items: [{ desc: r.title, size: '', qty: parseFloat(r.qty) || 1, rate: 0 }], discount: 0, taxRate: S.settings.taxRate || 0,
    notes: `From portal request ${r.no}.${r.details ? '\n' + r.details : ''}`, status: isQ ? 'Draft' : 'Pending', createdAt: Date.now()
  };
  o.no = await nextNo(isQ ? 'quote' : 'order');
  await DB.put('orders', o);
  r.status = 'Converted'; r.orderId = o.id; r.orderNo = o.no;
  r.thread = [...reqThread(r), { by: 'shop', name: meName() || 'Shop', text: isQ ? `Your quotation ${o.no} is being prepared.` : `Your order ${o.no} has been created.`, ts: Date.now() }]; r.reply = r.thread[r.thread.length - 1].text; r.custMsg = false;
  await reqPut(r); closeModal(); await reload(); toast(`${o.no} created. Add the rates and details.`); ACT.orderView({ id: o.id });
};

/* ---------- invite buttons inside a customer's record ---------- */
const portalUrl = () => location.origin + location.pathname.replace(/[^/]*$/, '') + 'portal.html';
const PORTAL_ST = { invited: 'Invited, waiting for sign-up', active: 'Active', off: 'Switched off' };
async function portalSection(cid) {
  const box = $('#cvp'); if (!box) return;
  let rows;
  try { rows = (await Cloud.rpc('portal_logins')) || []; }
  catch (e) { box.innerHTML = `<p class="muted">The portal is not set up yet. Run <code>update-6-portal.sql</code> in Supabase (see SETUP.md).</p>`; return; }
  if (!$('#cvp')) return;
  const mine = rows.filter(x => x.customer_id === cid);
  const c = cust(cid);
  box.innerHTML = `${mine.map(x => `<div class="row" style="justify-content:space-between;padding:5px 0"><span><b>${esc(x.email)}</b> ${badge(PORTAL_ST[x.status] || x.status)}</span>${x.status === 'off' ? `<button class="btn btn-sm" data-act="portalSet" data-email="${esc(x.email)}" data-on="1" data-id="${cid}">Switch on</button>` : `<button class="btn btn-sm" data-act="portalSet" data-email="${esc(x.email)}" data-on="0" data-id="${cid}">Switch off</button>`}</div>`).join('') || '<p class="muted">No portal login yet.</p>'}
    <div class="row" style="margin-top:8px;flex-wrap:nowrap"><input id="pi-email" type="email" style="flex:1" placeholder="Customer email" value="${esc(mine.length ? '' : c?.email || '')}"><button class="btn btn-primary" data-act="portalInvite" data-id="${cid}">Invite</button></div>
    <p class="muted" style="margin:8px 0 0">After inviting, press Invite to get a one-time code to send to the customer (the portal link is <b>${esc(portalUrl())}</b>). <a href="#" data-act="portalCopy">Copy link</a></p>`;
  applyPerms(box);
}
const _custView = ACT.custView;
ACT.custView = a => {
  _custView(a);
  const body = $('#modal-root .modal-body');
  if (body && can('customers', 'r')) { body.insertAdjacentHTML('beforeend', `<hr><b>Customer portal</b><div id="cvp"><p class="muted">Loading…</p></div>`); portalSection(a.id); }
};
ACT.portalInvite = async ({ id }) => {
  const email = ($('#pi-email')?.value || '').trim();
  if (!email) return toast('Enter the customer email');
  let code;
  try { code = await Cloud.rpc('portal_invite', { p_customer: id, p_email: email }); }
  catch (e) { return toast(e.message || 'Could not invite'); }
  const c = cust(id), name = (c?.contact || c?.name || '').trim();
  const msg = `Hello${name ? ' ' + name : ''}, you can now use our customer portal to send orders and see your jobs, invoices and artwork.\n\n1. Open: ${portalUrl()}\n2. Tap "First time? Create account"\n3. Email: ${email}\n4. Invite code: ${code} (works once, valid for 14 days)`;
  const ph = String(c?.phone || '').replace(/\D/g, ''), wa = /^0\d{9}$/.test(ph) ? '94' + ph.slice(1) : (/^94\d{9}$/.test(ph) ? ph : '');
  openModal('Invite code', `<p>Send this to <b>${esc(email)}</b>. The code is shown <b>only now</b>; if it is lost, press Invite again for a new one.</p><div class="card" style="text-align:center;margin:12px 0"><small>Invite code</small><div style="font-size:30px;font-weight:700;letter-spacing:3px">${esc(code)}</div></div><textarea id="inv-msg" rows="8" readonly style="width:100%">${esc(msg)}</textarea>`,
    `<button class="btn" data-act="invCopy">Copy message</button><a class="btn btn-primary" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}">Send by WhatsApp</a>`, 'sm');
  portalSection(id);
};
ACT.invCopy = async () => {
  const t = $('#inv-msg')?.value || '';
  try { await navigator.clipboard.writeText(t); toast('Message copied'); } catch { $('#inv-msg')?.select(); toast('Press Copy on your keyboard'); }
};
ACT.portalSet = async ({ id, email, on }) => {
  try { await Cloud.rpc('portal_set_active', { p_email: email, p_active: on === '1' }); toast(on === '1' ? 'Portal login switched on' : 'Portal login switched off'); }
  catch (e) { return toast(e.message || 'Could not change'); }
  portalSection(id);
};
ACT.portalCopy = async () => {
  try { await navigator.clipboard.writeText(portalUrl()); toast('Portal link copied'); } catch { prompt('Copy this link:', portalUrl()); }
};

/* keep an open conversation live: look at the request every few seconds while its window is open */
setInterval(async () => {
  const box = $('#rq-msgs[data-rid]'); if (!box || document.hidden) return;
  const id = box.dataset.rid, cur = S.requests.find(x => x.id === id); if (!cur) return;
  try {
    const fresh = await DB.get('requests', id); if (!fresh || !box.isConnected) return;
    const same = (fresh.thread || []).length === (cur.thread || []).length && fresh.status === cur.status;
    if (same) return;
    Object.assign(cur, fresh);
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = bubblesHtml(cur); if (near) box.scrollTop = box.scrollHeight;
    const st = $('#rq-status'); if (st && document.activeElement !== st) st.value = cur.status;
    const last = (cur.thread || []).slice(-1)[0]; if (last && last.by === 'customer') toast('New message from the customer');
  } catch (e) { /* try again next time */ }
}, 4000);
