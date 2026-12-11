import { canWrite, manageLinkedDevices, prepareShared, seatFor, sharedRequest } from './shared.js';
import { modes, newBill, newId, paymentTotals, selectDesktopStore, totalsFor, updateState } from './model.js';
import { applyLanguage, t } from './language.js';
import { createCloudSync } from './cloud.js';
import { registerController, registerTotals } from './register.js';
import { businessTypes, desktopMode, enterFullscreen, setupDesktop } from './desktop.js';

const el = id => document.getElementById(id);
const buttons = [...document.querySelectorAll('[data-view]')];
const moneyFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const money = paise => moneyFormat.format(paise / 100);
const dateText = date => new Date(date).toLocaleString('en-IN');
const html = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const rupees = value => Math.round(Number(value) * 100);
const empty = message => `<p class="empty">${html(t(message))}</p>`;
const metric = (label, value) => `<div class="metric"><small>${html(t(label))}</small><strong>${html(value)}</strong></div>`;
let state, activeView = 'billing', category = '', draftId, noticeTimer, installPrompt, editingItem, editingMode;
let peers, operator;
const employeeViews = new Set(['billing', 'held', 'sales']);
const employeeActions = new Set(['category', 'add', 'minus', 'hold', 'resume', 'jump', 'kot', 'receipt', 'print', 'fullscreen']);
const isUnlocked = () => !desktopMode || Boolean(operator);
const canManage = () => !desktopMode || operator?.role === 'owner';
const canSeeReceipt = sale => canManage() || operator?.id === sale.operatorId;
const canOpen = view => view === 'settings' ? desktopMode && operator?.role === 'owner' && Boolean(state?.shared) : view === 'team' ? operator?.role === 'owner' : canManage() || employeeViews.has(view);
const cloud = createCloudSync(el, () => state, notify, refresh);
const register = registerController({ el, getState: () => state, canManage, change, money, dateText, html, empty, metric, notify, print: showPrintable });

let linkedTimer, linkedCode, linkedUntil, linkedSession = 0;
const settingsOpen = () => activeView === 'settings' && canOpen('settings');

function stopLinkedCode() {
  linkedSession += 1;
  clearTimeout(linkedTimer);
  linkedCode = undefined;
  el('link-code-value').textContent = '';
  el('link-code-card').hidden = true;
  el('generate-link-code').textContent = 'Generate device code';
  el('generate-link-code').disabled = false;
}

async function refreshLinkedDevices() {
  if (!settingsOpen()) return;
  try {
    const result = await manageLinkedDevices(state.cloudOwner,'list');
    if (!settingsOpen()) return;
    el('linked-status').textContent = `${result.devices.length} of ${result.limit} device slots in use.`;
    el('linked-list').replaceChildren(...result.devices.map(device => {
      const row = document.createElement('p');
      row.className = 'record';
      const platform = device.platform === 'windows' ? 'Windows' : 'Mobile or browser';
      row.textContent = platform + (device.current ? ' · This device' : '') + ' · ' + dateText(device.last_seen);
      return row;
    }));
  } catch (error) {
    if (settingsOpen()) el('linked-status').textContent = error.message;
  }
}

async function generateLinkedCode() {
  if (!settingsOpen()) return;
  const session = ++linkedSession;
  clearTimeout(linkedTimer);
  el('generate-link-code').disabled = true;
  el('link-code-card').hidden = true;
  linkedCode = undefined;
  el('link-code-value').textContent = '';
  try {
    const result = await manageLinkedDevices(state.cloudOwner,'issue');
    if (session !== linkedSession || !settingsOpen()) return;
    linkedCode = result.code;
    linkedUntil = Date.now() + result.validFor * 1000;
    el('link-code-value').textContent = linkedCode;
    el('link-code-card').hidden = false;
    el('generate-link-code').textContent = 'Generate new code';
    const tick = () => {
      if (session !== linkedSession || !settingsOpen()) return;
      const seconds = Math.max(0,Math.ceil((linkedUntil-Date.now())/1000));
      if (!seconds) { generateLinkedCode(); return; }
      el('link-code-time').textContent = `New code in ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
      linkedTimer = setTimeout(tick,1000);
    };
    tick();
  } catch (error) {
    if (session !== linkedSession || !settingsOpen()) return;
    el('linked-status').textContent = error.message;
  } finally {
    if (session === linkedSession && settingsOpen()) el('generate-link-code').disabled = false;
  }
}
el('generate-link-code').addEventListener('click',generateLinkedCode);
el('refresh-linked-devices').addEventListener('click',refreshLinkedDevices);
el('copy-link-code').addEventListener('click',async () => {
  if (!linkedCode || Date.now()>=linkedUntil) return;
  try { await navigator.clipboard.writeText(linkedCode); notify('Device code copied.'); }
  catch { notify('Select and copy the device code.'); }
});

function notify(message) {
  el('notice').textContent = t(message);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el('notice').textContent = ''; }, 4200);
}

const currentBill = () => state.bills[state.mode];
const itemsInMode = () => state.items.filter(item => item.mode === state.mode);
const soldInMode = () => state.sales.filter(sale => sale.mode === state.mode && canSeeReceipt(sale));
const today = timestamp => new Date(timestamp).toDateString() === new Date().toDateString();
const lowStock = item => item.stock <= 5;

function selectedSales() {
  const query = el('sales-search').value.trim().toLowerCase();
  const method = el('sales-payment').value;
  return soldInMode().filter(sale => (el('period').value === 'all' || today(sale.time)) &&
    (method === 'all' || (method === 'split' ? sale.payments.length > 1 : sale.payments.some(payment => payment.method === method))) &&
    (!query || [sale.number, sale.table, billLabel(sale)].some(value => (value || '').toLowerCase().includes(query)))).reverse();
}

function billLabel(bill) {
  if (bill.mode === 'retail') return t('Retail sale');
  if (bill.fulfillment !== 'dine-in') return t('Takeaway');
  return bill.table ? `${t('Table')} ${bill.table}` : t('Dine-in');
}

function switchView(view) {
  if (!isUnlocked() || !canOpen(view)) return;
  activeView = view;
  render();
  if (view === 'settings') refreshLinkedDevices();
  else stopLinkedCode();
  el('page-title').focus();
}

async function change(update, syncDelay) {
  const session = operator;
  const { state: saved, result } = await updateState(next => {
    if (!isUnlocked() || session !== operator) throw new Error('Unlock the counter to continue.');
    if (desktopMode && !canWrite(next.cloudOwner)) throw new Error('Billing is paused or the offline allowance ended. Reconnect to check your access.');
    return update(next);
  }, desktopMode);
  state = saved;
  peers?.postMessage('changed');
  cloud.schedule(syncDelay);
  render();
  return result;
}

function matchingBill(next, id, mode) {
  if (next.mode !== mode || next.bills[mode].id !== id) throw new Error('The bill changed on another tab. Check it and try again.');
  return next.bills[mode];
}

function catalog() {
  const items = itemsInMode();
  const categories = [...new Set(items.map(item => item.category))];
  if (!categories.includes(category)) category = '';
  const query = el('search').value.trim().toLocaleLowerCase();
  const results = items.filter(item => (!category || item.category === category) && [item.name, item.category, item.sku].some(value => value.toLocaleLowerCase().includes(query)));
  el('catalog-title').textContent = t(businessTypes[state.businessType]?.catalog || (state.mode === 'restaurant' ? 'Menu' : 'Products'));
  el('search').placeholder = t(state.businessType === 'retail' ? 'Scan barcode or search SKU' : 'Search name or scan barcode');
  el('catalog-count').textContent = `${results.length} ${t('items')}`;
  el('first-item').hidden = items.length > 0 || !canManage();
  el('categories').innerHTML = ['', ...categories].map(value => `<button type="button" data-action="category" data-category="${html(value)}" aria-pressed="${value === category}">${html(value || t('All items'))}</button>`).join('');
  el('products').innerHTML = results.map(item => `<button type="button" class="product" data-action="add" data-id="${html(item.id)}" ${item.stock <= 0 ? 'disabled' : ''}>
    <span><small class="product-category">${html(item.category)}</small><strong>${html(item.name)}</strong><small>${html(item.sku)}</small></span>
    <span class="product-bottom"><span><span class="amount">${money(item.price)}</span><small class="${lowStock(item) ? 'stock-low' : ''}">${item.stock > 0 ? `${item.stock} ${html(t('in stock'))}` : html(t('Out of stock'))}</small></span><span class="product-add" aria-hidden="true">+</span></span>
  </button>`).join('') || empty('No matching items.');
}

function renderBill() {
  const bill = currentBill();
  const count = bill.lines.reduce((sum, line) => sum + line.qty, 0);
  if (draftId !== bill.id) {
    draftId = bill.id;
    el('payment').value = 'Cash';
    el('cash').value = '';
    el('cash-received').value = '';
    el('bill-customer').open = Boolean(bill.customerName || bill.customerPhone);
  }
  el('restaurant-options').hidden = state.mode !== 'restaurant';
  el('fulfillment').value = bill.fulfillment;
  el('table-label').hidden = bill.fulfillment !== 'dine-in';
  if (document.activeElement !== el('table-number')) el('table-number').value = bill.table;
  if (document.activeElement !== el('customer-name')) el('customer-name').value = bill.customerName || '';
  if (document.activeElement !== el('customer-phone')) el('customer-phone').value = bill.customerPhone || '';
  el('bill-count').textContent = `${count} ${t('items')}`;
  el('cart-lines').innerHTML = bill.lines.map(line => `<div class="cart-item"><div><strong>${html(line.name)}</strong><small>${money(line.price * line.qty)}</small></div>
    <div class="qty"><button type="button" class="secondary" data-action="minus" data-id="${html(line.id)}" aria-label="${html(t('Remove one') + ' ' + line.name)}">−</button><span>${line.qty}</span><button type="button" class="secondary" data-action="add" data-id="${html(line.id)}" aria-label="${html(t('Add one') + ' ' + line.name)}">+</button></div></div>`).join('') || empty('Add an item to start a bill.');
  const totals = totalsFor(bill.lines);
  el('totals').innerHTML = `<div><dt>${html(t('Subtotal'))}</dt><dd>${money(totals.subtotal)}</dd></div><div><dt>GST</dt><dd>${money(totals.tax)}</dd></div><div class="total"><dt>${html(t('Total'))}</dt><dd>${money(totals.total)}</dd></div>`;
  for (const id of ['complete-sale', 'hold', 'kot']) el(id).disabled = !count;
  el('kot').hidden = state.mode !== 'restaurant';
  el('jump-bill').hidden = !count || activeView !== 'billing';
  el('jump-bill').textContent = `${t('View bill')} · ${money(totals.total)}`;
  renderPayment(totals.total);
}

function renderPayment(total = totalsFor(currentBill().lines).total) {
  const method = el('payment').value;
  const split = method === 'split';
  el('cash-label').hidden = !split;
  el('cash').required = split;
  el('cash').disabled = !split;
  el('cash').max = Math.max(.01, (total - 1) / 100);
  el('split-note').hidden = !split;
  if (split) el('split-note').textContent = `${t('Remaining on UPI')} · ${money(Math.max(0, total - rupees(el('cash').value)))}`;
  const cashTender = method === 'Cash' && total > 0;
  el('cash-received-label').hidden = !cashTender;
  el('cash-received').disabled = !cashTender;
  const change = rupees(el('cash-received').value) - total;
  el('change-due').hidden = !cashTender || el('cash-received').value === '';
  el('change-due').classList.toggle('cash-short', change < 0);
  el('change-due').textContent = `${t(change < 0 ? 'Still due' : 'Change due')} · ${money(Math.abs(change))}`;
}

function renderHeld() {
  const records = state.holds.filter(bill => bill.mode === state.mode);
  el('held-count').textContent = records.length || '';
  if (activeView !== 'held') return;
  el('held-list').innerHTML = records.map(bill => `<div class="record"><div><strong>${html(billLabel(bill))} · ${money(totalsFor(bill.lines).total)}</strong><small>${html(dateText(bill.heldAt))}</small></div><button type="button" class="primary" data-action="resume" data-id="${html(bill.id)}">${html(t('Resume'))}</button></div>`).join('') || empty('No held bills yet.');
}

function renderInventory() {
  const items = itemsInMode();
  const query = el('stock-search').value.trim().toLowerCase();
  const stock = el('stock-filter').value;
  const results = items.filter(item => (stock === 'all' || (stock === 'low' ? lowStock(item) : item.stock === 0)) &&
    [item.name, item.sku].some(value => value.toLowerCase().includes(query)));
  el('stock-summary').textContent = `${results.length} / ${items.length} ${t('items')} · ${items.filter(lowStock).length} ${t('low stock')}`;
  el('inventory-list').innerHTML = results.map(item => `<div class="record"><div><strong>${html(item.name)}</strong><small>${html(item.category)} · ${html(item.sku)} · ${money(item.price)} + ${item.tax}% GST</small><small class="${lowStock(item) ? 'stock-low' : ''}">${item.stock} ${html(t('in stock'))}</small></div><button type="button" class="secondary" data-action="edit-product" data-id="${html(item.id)}">${html(t('Edit'))}</button></div>`).join('') || empty('No matching items.');
  el('raw-section').hidden = state.mode !== 'restaurant';
  el('raw-list').innerHTML = state.ingredients.map(ingredient => `<div class="record"><div><strong>${html(ingredient.name)}</strong><small>${ingredient.stock} ${html(ingredient.unit)}</small></div><button type="button" class="secondary" data-action="adjust" data-id="${html(ingredient.id)}">${html(t('Adjust stock'))}</button></div>`).join('');
  el('waste-list').innerHTML = state.movements.filter(entry => entry.kind === 'waste').slice(-6).reverse().map(entry => `<div class="record"><div><strong>${html(entry.name)} · ${entry.qty} ${html(entry.unit)}</strong><small>${html(dateText(entry.time))}${entry.note ? ' · ' + html(entry.note) : ''}</small></div></div>`).join('') || empty('No wastage recorded.');
}

function renderSales() {
  const sales = selectedSales();
  const total = sales.reduce((sum, sale) => sum + sale.total, 0);
  const totals = paymentTotals(sales);
  el('sales-metrics').innerHTML = [metric('Total sales', money(total)), metric('Bills', sales.length), metric('Cash recorded', money(totals.Cash))].join('');
  el('sales-list').innerHTML = sales.map(sale => `<div class="record"><div><strong>${html(sale.number)} · ${money(sale.total)}</strong><small>${html(dateText(sale.time))} · ${html(billLabel(sale))} · ${html(sale.payments.map(payment => payment.method).join(' + '))}${sale.operatorName ? ` · ${html(sale.operatorName)}` : ''}</small></div><button type="button" class="secondary" data-action="receipt" data-id="${html(sale.id)}">${html(t('Receipt'))}</button></div>`).join('') || empty('No sales for this period.');
}

function renderOverview() {
  const sales = soldInMode().filter(sale => today(sale.time));
  const total = sales.reduce((sum, sale) => sum + sale.total, 0);
  const low = itemsInMode().filter(lowStock).sort((a, b) => a.stock - b.stock);
  const shift = state.register.active;
  el('overview-metrics').innerHTML = [metric('Sales today', money(total)), metric('Bills', sales.length), metric('Average bill', money(sales.length ? Math.round(total / sales.length) : 0)), metric('Low stock', low.length)].join('');
  el('overview-tenders').innerHTML = Object.entries(paymentTotals(sales)).map(([method, value]) => {
    const share = total ? Math.round(value * 100 / total) : 0;
    return `<div class="tender-row"><div><strong>${html(t(method))}</strong><span>${money(value)}</span></div><meter min="0" max="100" value="${share}" aria-label="${html(t(method))}">${share}%</meter></div>`;
  }).join('');
  el('overview-shift').textContent = shift ? `${t('Shift open')} · ${t('Expected cash')} ${money(registerTotals(shift, state.sales).expected)}` : t('No cash shift open.');
  el('overview-bills').innerHTML = soldInMode().slice(-5).reverse().map(sale => `<div class="record"><div><strong>${html(sale.number)} · ${money(sale.total)}</strong><small>${html(dateText(sale.time))} · ${html(billLabel(sale))}</small></div><button type="button" class="secondary" data-action="receipt" data-id="${html(sale.id)}">${html(t('Receipt'))}</button></div>`).join('') || empty('No sales for this period.');
  el('overview-stock').innerHTML = low.slice(0, 5).map(item => `<div class="record"><strong>${html(item.name)}</strong><small class="stock-low">${item.stock} ${html(t('in stock'))}</small></div>`).join('') || empty('All items are above the low-stock threshold.');
}

function render() {
  if (!state) return;
  el('mode').value = state.mode;
  document.documentElement.dataset.business = state.businessType || '';
  el('mode-label').hidden = Boolean(state.businessType);
  el('desktop-fullscreen').hidden = !state.businessType;
  el('desktop-lock').hidden = !state.businessType;
  el('install-app').hidden = Boolean(state.businessType);
  document.querySelector('.demo-tag').textContent = t(businessTypes[state.businessType]?.label || 'Demo store');
  document.querySelector('.local-note').textContent = t(state.businessType ? 'Bills are saved on this PC and backed up to your ASM account when online.' : 'Sample catalog. Data stays in this browser until you enable cloud backup.');
  const headings = { overview: 'Counter overview', billing: 'Billing counter', held: 'Held bills', register: 'Register', inventory: 'Inventory', sales: 'Sales', team: 'Team', cloud: 'Cloud backup', settings: 'Settings' };
  el('page-title').textContent = t(headings[activeView]);
  el('store-chip').textContent = state.businessName || '';
  el('store-chip').hidden = !state.businessName;
  el('operator-chip').hidden = !operator;
  el('operator-chip').textContent = operator ? t(operator.name) : '';
  el('sales-actions').hidden = !canManage();
  el('sales-description').textContent = t(canManage() ? 'View receipts and export recorded sales.' : 'View the receipts you recorded.');
  for (const button of buttons) {
    const allowed = isUnlocked() && canOpen(button.dataset.view);
    const visible = allowed && button.dataset.view === activeView;
    button.hidden = !allowed;
    if (visible) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    el(`view-${button.dataset.view}`).hidden = !visible;
  }
  renderHeld();
  el('jump-bill').hidden = true;
  if (activeView === 'billing') { catalog(); renderBill(); }
  if (activeView === 'overview') renderOverview();
  if (activeView === 'register' && canManage()) register.render();
  if (activeView === 'inventory' && canManage()) renderInventory();
  if (activeView === 'sales') renderSales();
  if (activeView === 'cloud') cloud.render();
}

function updateOperator(next) {
  operator = next;
  if (!canOpen(activeView)) {
    activeView = 'billing';
    stopLinkedCode();
  }
  if (!next) el('print-content').replaceChildren();
  render();
}

function restoreFocus(action, id) {
  for (const button of document.querySelectorAll('button[data-action][data-id]')) {
    if (button.dataset.action === action && button.dataset.id === id) { button.focus(); break; }
  }
}

async function quantity(id, delta, keepFocus) {
  const { mode } = state;
  const { id: billId } = currentBill();
  await change(next => {
    const bill = matchingBill(next, billId, mode);
    const item = next.items.find(item => item.id === id && item.mode === mode);
    if (!item) throw new Error('Item is unavailable.');
    const line = bill.lines.find(line => line.id === id);
    if ((line?.qty || 0) + delta > Math.min(item.stock, 999)) throw new Error('There is not enough stock for that quantity.');
    if (line) {
      line.qty += delta;
      if (line.qty <= 0) bill.lines = bill.lines.filter(entry => entry !== line);
    } else if (delta > 0) {
      bill.lines.push({ id, name: item.name, price: item.price, tax: item.tax, qty: 1 });
    }
  });
  if (keepFocus) restoreFocus(delta > 0 ? 'add' : 'minus', id);
  if (delta > 0) notify('Item added to bill.');
}

function requireTable(bill, table) {
  if (bill.mode !== 'restaurant' || bill.fulfillment !== 'dine-in') return;
  if (!table) throw new Error('Enter a table number first.');
  bill.table = table;
}

function customerFields() {
  const customerName = el('customer-name').value.trim();
  const customerPhone = el('customer-phone').value.trim();
  if (customerPhone && (!/^\+?[\d\s().-]+$/.test(customerPhone) || !/^\d{7,15}$/.test(customerPhone.replace(/\D/g, '')))) {
    el('bill-customer').open = true;
    el('customer-phone').focus();
    throw new Error('Enter a valid phone number or leave it empty.');
  }
  return { customerName, customerPhone };
}

async function holdBill() {
  const { id, mode } = currentBill();
  const table = el('table-number').value.trim();
  const customer = customerFields();
  await change(next => {
    const bill = matchingBill(next, id, mode);
    if (!bill.lines.length) return;
    requireTable(bill, table);
    next.holds.push({ ...bill, ...customer, heldAt: Date.now() });
    next.bills[mode] = newBill(mode, businessTypes[next.businessType]?.fulfillment);
  });
  notify('Bill held.');
}

async function resumeBill(id) {
  await change(next => {
    const index = next.holds.findIndex(bill => bill.id === id && bill.mode === next.mode);
    if (index < 0) throw new Error('This held bill is no longer available.');
    const [held] = next.holds.splice(index, 1);
    const current = next.bills[held.mode];
    if (current.lines.length) next.holds.push({ ...current, heldAt: Date.now() });
    next.bills[held.mode] = held;
  });
  switchView('billing');
  notify('Bill resumed.');
}

async function completeSale() {
  const { id, mode, lines, fulfillment } = currentBill();
  if (!lines.length) return;
  const table = el('table-number').value.trim();
  const customer = customerFields();
  const payment = el('payment').value;
  const cash = rupees(el('cash').value);
  const received = payment === 'Cash' && el('cash-received').value !== '' ? rupees(el('cash-received').value) : undefined;
  const sale = await change(next => {
    const bill = matchingBill(next, id, mode);
    const totals = totalsFor(bill.lines);
    if (bill.fulfillment !== fulfillment || JSON.stringify(bill.lines) !== JSON.stringify(lines)) {
      throw new Error('The bill changed. Check the items and try again.');
    }
    requireTable(bill, table);
    if (payment === 'split' && !(cash > 0 && cash < totals.total)) throw new Error('Enter a cash amount smaller than the bill total.');
    if (received !== undefined && received < totals.total) throw new Error('Cash received is below the bill total.');
    const use = new Map();
    for (const line of bill.lines) {
      const item = next.items.find(item => item.id === line.id);
      if (!item || item.stock < line.qty) throw new Error(`${line.name}: ${t('not enough stock')}.`);
      item.stock -= line.qty;
      for (const [ingredient, qty] of Object.entries(item.recipe || {})) use.set(ingredient, (use.get(ingredient) || 0) + qty * line.qty);
    }
    for (const [id, qty] of use) {
      const ingredient = next.ingredients.find(entry => entry.id === id);
      if (!ingredient || ingredient.stock < qty) throw new Error(`${ingredient?.name || t('Ingredient')}: ${t('not enough stock')}.`);
      ingredient.stock -= qty;
    }
    const payments = payment === 'split' ? [{ method: 'Cash', amount: cash }, { method: 'UPI', amount: totals.total - cash }] : [{ method: payment, amount: totals.total }];
    next.sequence += 1;
    const sale = { ...bill, ...customer, ...totals, payments, time: Date.now(), number: desktopMode ? `ASM-${bill.id.slice(0,8).toUpperCase()}` : `ASM-${String(next.sequence).padStart(4, '0')}`,
      operatorId: operator?.id, operatorName: operator?.name,
      shiftId: next.register.active?.id, businessName: next.businessName, businessDetails: next.businessDetails, workSale: Boolean(next.businessType),
      cashReceived: received, changeDue: received === undefined ? undefined : received - totals.total };
    next.sales.push(sale);
    next.bills[mode] = newBill(mode, businessTypes[next.businessType]?.fulfillment);
    return sale;
  }, 0);
  if (isUnlocked() && canSeeReceipt(sale)) showPrint(sale);
}

function showPrint(record, kitchen = false) {
  const heading = kitchen ? 'Kitchen order ticket' : record.workSale ? 'Receipt' : 'Demo receipt';
  const branding = (kitchen ? state.businessName : record.businessName) || 'ASMs POS';
  const lines = record.lines.map(line => `<div class="print-line receipt-line"><span>${line.qty} × ${html(line.name)}${kitchen ? '' : `<small>${money(line.price)} ${html(t('each'))}</small>`}</span>${kitchen ? '' : `<span>${money(line.qty * line.price)}</span>`}</div>`).join('');
  const tender = record.cashReceived === undefined ? '' : `<div class="print-line"><span>${html(t('Cash received'))}</span><span>${money(record.cashReceived)}</span></div><div class="print-line"><span>${html(t('Change due'))}</span><span>${money(record.changeDue)}</span></div>`;
  const payment = kitchen ? '' : `<section class="receipt-total"><div class="print-line"><span>${html(t('Subtotal'))}</span><span>${money(record.subtotal)}</span></div><div class="print-line"><span>GST</span><span>${money(record.tax)}</span></div><div class="print-line receipt-grand"><strong>${html(t('Total'))}</strong><strong>${money(record.total)}</strong></div></section><p class="receipt-payments">${html(record.payments.map(payment => `${t(payment.method)} ${money(payment.amount)}`).join(' + '))}</p>${tender}${record.workSale ? '' : `<small>${html(t('Demo only. No payment was processed.'))}</small>`}`;
  const business = kitchen ? '' : [record.businessDetails?.address, record.businessDetails?.phone].filter(Boolean).map(detail => `<p>${html(detail)}</p>`).join('');
  const customer = kitchen ? '' : [
    record.customerName && `<p>${html(t('Customer'))} · ${html(record.customerName)}</p>`,
    record.customerPhone && `<p>${html(t('Phone number'))} · ${html(record.customerPhone)}</p>`,
  ].filter(Boolean).join('');
  const operatorName = (kitchen ? operator?.name : record.operatorName);
  showPrintable(kitchen ? heading : 'Receipt', `<article class="receipt"><header class="receipt-brand"><h3>${html(branding)} · ${html(t(heading))}</h3>${business}</header><div class="receipt-meta"><strong>${html(record.number || record.id.slice(0, 6).toUpperCase())} · ${html(billLabel(record))}</strong><p>${html(dateText(record.time || Date.now()))}</p>${operatorName ? `<p>${html(t('Served by'))} · ${html(operatorName)}</p>` : ''}${customer}</div><div class="receipt-items"><div class="print-line receipt-caption"><strong>${html(t('Item'))}</strong>${kitchen ? '' : `<strong>${html(t('Amount'))}</strong>`}</div>${lines}</div>${payment}</article>`);
}

function showPrintable(title, markup) {
  el('print-title').textContent = t(title);
  el('print-content').innerHTML = markup;
  el('print-dialog').showModal();
}

function openItem(id) {
  editingItem = state.items.find(item => item.id === id);
  editingMode = state.mode;
  el('item-title').textContent = t(editingItem ? 'Edit item' : 'Add item');
  el('item-form').reset();
  el('item-error').textContent = '';
  const fields = el('item-form').elements;
  fields.itemName.value = editingItem?.name || '';
  fields.category.value = editingItem?.category || '';
  fields.sku.value = editingItem?.sku || '';
  fields.price.value = editingItem ? editingItem.price / 100 : '';
  fields.tax.value = editingItem?.tax ?? 0;
  fields.stock.value = editingItem?.stock ?? 0;
  el('recipe-fields').hidden = editingMode !== 'restaurant';
  el('recipe-inputs').innerHTML = state.ingredients.map(({ id, name, unit }) => `<label>${html(t(name))} (${html(unit)})<input name="recipe-${html(id)}" type="number" min="0" max="100000" step="1" value="${editingItem?.recipe?.[id] || 0}"></label>`).join('');
  el('item-dialog').showModal();
}

el('item-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!canManage()) return;
  const fields = new FormData(event.currentTarget);
  const name = fields.get('itemName').trim(), category = fields.get('category').trim(), sku = fields.get('sku').trim();
  const price = rupees(fields.get('price')), tax = Number(fields.get('tax')), stock = Number(fields.get('stock'));
  const recipe = Object.fromEntries(state.ingredients.map(({ id }) => [id, Number(fields.get(`recipe-${id}`))]).filter(([, qty]) => qty > 0));
  try {
    if (!name || !category || !sku) throw new Error('Enter the item name, category and SKU.');
    await change(next => {
      if (next.items.some(item => item.mode === editingMode && item.id !== editingItem?.id && item.sku.toLowerCase() === sku.toLowerCase())) throw new Error('This SKU is already in use.');
      const fields = { name, category, sku, price, tax, stock, recipe: editingMode === 'restaurant' ? recipe : {} };
      const item = next.items.find(item => item.id === editingItem?.id);
      if (item) Object.assign(item, fields, { stock: next.shared ? item.stock + stock - editingItem.stock : stock });
      else next.items.push({ ...fields, id: newId(), mode: editingMode });
    });
    el('item-dialog').close();
    notify('Item saved.');
  } catch (error) { el('item-error').textContent = t(error.message); }
});

function openAdjustment(id) {
  const ingredient = state.ingredients.find(entry => entry.id === id);
  if (!ingredient) return;
  el('adjust-form').reset();
  el('adjust-error').textContent = '';
  el('adjust-form').elements.id.value = ingredient.id;
  el('adjust-title').textContent = `${t('Adjust stock')} · ${t(ingredient.name)}`;
  el('adjust-unit').textContent = ingredient.unit;
  el('adjust-dialog').showModal();
}

el('ingredient-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!canManage()) return;
  const fields = new FormData(event.currentTarget);
  const name = fields.get('ingredientName').trim();
  const unit = fields.get('unit');
  const stock = Number(fields.get('stock'));
  try {
    if (!name) throw new Error('Enter an ingredient name.');
    await change(next => {
      if (next.ingredients.some(entry => entry.name.toLowerCase() === name.toLowerCase())) throw new Error('This ingredient already exists.');
      next.ingredients.push({ id: newId(), name, unit, stock });
    });
    el('ingredient-dialog').close();
    notify('Stock updated.');
  } catch (error) { el('ingredient-error').textContent = t(error.message); }
});

el('adjust-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!canManage()) return;
  const fields = new FormData(event.currentTarget);
  const qty = Number(fields.get('qty'));
  const kind = fields.get('kind');
  try {
    await change(next => {
      const ingredient = next.ingredients.find(entry => entry.id === fields.get('id'));
      if (!ingredient || (kind === 'waste' && qty > ingredient.stock)) throw new Error('There is not enough stock for that quantity.');
      ingredient.stock += kind === 'waste' ? -qty : qty;
      next.movements.push({ id: newId(), ingredient: ingredient.id, name: ingredient.name, unit: ingredient.unit, kind, qty, note: fields.get('note').trim(), time: Date.now() });
    });
    el('adjust-dialog').close();
    notify('Stock updated.');
  } catch (error) { el('adjust-error').textContent = t(error.message); }
});

function exportSales() {
  if (!selectedSales().length) { notify('No sales for this period.'); return; }
  const rows = [['Bill', 'Date (ISO)', 'Type', 'Subtotal in INR', 'GST in INR', 'Total in INR', 'Payment'], ...selectedSales().map(sale => [sale.number, new Date(sale.time).toISOString(), billLabel(sale), sale.subtotal / 100, sale.tax / 100, sale.total / 100, sale.payments.map(payment => payment.method).join(' + ')])];
  const csv = rows.map(row => row.map(value => `"${String(value).replace(/^[\s]*[=+@-]/u, match => "'" + match).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'asm-counter-sales.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dailyReport() {
  const sales = state.sales.filter(sale => today(sale.time));
  const payments = paymentTotals(sales);
  const waste = state.movements.filter(entry => entry.kind === 'waste' && today(entry.time));
  const shifts = state.register.closed.filter(shift => today(shift.end));
  const text = [`${state.businessName || 'ASMs POS'} · ${new Date().toLocaleDateString('en-IN')}`, `${sales.length} ${t('Bills')} · ${money(sales.reduce((sum, sale) => sum + sale.total, 0))}`, `Cash ${money(payments.Cash)} · UPI ${money(payments.UPI)} · Card ${money(payments.Card)}`, `${t('Wastage')}: ${waste.map(entry => `${entry.name} ${entry.qty}${entry.unit}`).join(', ') || t('None')}`];
  if (shifts.length) text.push(`${t('Closed shifts')} ${shifts.length} · ${t('Difference')} ${money(shifts.reduce((sum, shift) => sum + shift.difference, 0))}`);
  window.open(`https://wa.me/?text=${encodeURIComponent(text.join('\n'))}`, '_blank', 'noopener,noreferrer');
}

function connectionStatus() {
  el('connection').textContent = t(navigator.onLine ? 'Online' : 'Offline');
  el('connection').classList.toggle('offline', !navigator.onLine);
}

async function refresh() {
  const { state: stored } = await updateState();
  if (!state || state.revision !== stored.revision) { state = stored; render(); }
}

async function run(action) {
  try { await action(); } catch (error) { notify(error.message || 'Could not save the change.'); }
}

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { view, action, id } = button.dataset;
  if (action === 'close') { button.closest('dialog')?.close(); return; }
  if (action === 'install') {
    if (installPrompt) { installPrompt.prompt(); installPrompt = null; }
    else el('install-dialog').showModal();
    return;
  }
  if (!state || !isUnlocked()) return;
  if (view) { switchView(view); return; }
  if (!canManage() && !employeeActions.has(action)) return;
  run(async () => {
    switch (action) {
      case 'category': category = button.dataset.category; catalog(); el('categories').querySelector('[aria-pressed="true"]')?.focus(); break;
      case 'add': await quantity(id, 1, event.detail === 0); break;
      case 'minus': await quantity(id, -1, event.detail === 0); break;
      case 'hold': await holdBill(); break;
      case 'resume': await resumeBill(id); break;
      case 'jump': el('bill-title').focus(); el('current-bill').scrollIntoView({ block: 'start' }); break;
      case 'kot': {
        const bill = { ...currentBill() };
        requireTable(bill, el('table-number').value.trim());
        showPrint(bill, true);
        break;
      }
      case 'receipt': { const sale = state.sales.find(record => record.id === id); if (sale && canSeeReceipt(sale)) showPrint(sale); break; }
      case 'print': window.print(); break;
      case 'fullscreen':
        if (document.fullscreenElement) await document.exitFullscreen();
        else await enterFullscreen();
        break;
      case 'add-product': openItem(); break;
      case 'edit-product': openItem(id); break;
      case 'adjust': openAdjustment(id); break;
      case 'add-ingredient':
        el('ingredient-form').reset();
        el('ingredient-error').textContent = '';
        el('ingredient-dialog').showModal();
        break;
      case 'export': exportSales(); break;
      case 'daily-report': dailyReport(); break;
      case 'open-register-view': switchView('register'); break;
      case 'low-stock':
        el('stock-search').value = '';
        el('stock-filter').value = 'low';
        switchView('inventory');
        break;
      case 'connect-cloud': await cloud.connect(change); break;
      case 'disconnect-cloud': await cloud.disconnect(change); break;
      case 'sync-now': await cloud.sync(); break;
    }
  });
});

el('mode').addEventListener('change', event => run(async () => {
  if (state.businessType) return;
  const value = event.target.value;
  if (!Object.prototype.hasOwnProperty.call(modes, value)) return;
  category = '';
  el('search').value = '';
  await change(next => { next.mode = value; });
}));
el('search').addEventListener('input', catalog);
el('search-form').addEventListener('submit', event => {
  event.preventDefault();
  const query = el('search').value.trim().toLowerCase();
  const item = itemsInMode().find(entry => entry.sku.toLowerCase() === query);
  if (item) run(async () => {
    await quantity(item.id, 1, false);
    el('search').value = '';
    catalog();
    el('search').focus();
  });
});
el('fulfillment').addEventListener('change', event => run(async () => {
  const { id, mode } = currentBill();
  const value = event.target.value;
  await change(next => { matchingBill(next, id, mode).fulfillment = value; });
}));
el('table-number').addEventListener('change', event => run(async () => {
  const { id, mode } = currentBill();
  const table = event.target.value.trim();
  await change(next => { matchingBill(next, id, mode).table = table; });
}));
for (const [input, field] of [['customer-name', 'customerName'], ['customer-phone', 'customerPhone']]) {
  el(input).addEventListener('change', event => run(async () => {
    const { id, mode } = currentBill();
    const value = event.target.value.trim();
    await change(next => { matchingBill(next, id, mode)[field] = value; });
  }));
}
el('payment').addEventListener('change', () => renderPayment());
el('cash').addEventListener('input', () => renderPayment());
el('cash-received').addEventListener('input', () => renderPayment());
el('checkout-form').addEventListener('submit', event => { event.preventDefault(); run(completeSale); });
el('period').addEventListener('change', renderSales);
el('sales-payment').addEventListener('change', renderSales);
el('sales-search').addEventListener('input', renderSales);
el('stock-filter').addEventListener('change', renderInventory);
el('stock-search').addEventListener('input', renderInventory);
document.addEventListener('keydown', event => {
  if (!state || activeView !== 'billing' || event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey ||
      event.defaultPrevented || document.querySelector('dialog[open]') || event.target.closest?.('input, select, textarea, [contenteditable]')) return;
  event.preventDefault();
  el('search').focus();
});
el('language').addEventListener('change', event => { applyLanguage(event.target.value); connectionStatus(); render(); });
window.addEventListener('online', () => { connectionStatus(); cloud.schedule(); });
window.addEventListener('offline', connectionStatus);
window.addEventListener('focus', () => {
  if (!state) return;
  run(refresh);
  if (desktopMode) cloud.schedule();
});
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; });
document.addEventListener('fullscreenchange', () => {
  el('desktop-fullscreen').textContent = t(document.fullscreenElement ? 'Exit full screen' : 'Full screen');
});

applyLanguage();
connectionStatus();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
async function startCounter(owner, business, workspace) {
  if (owner) {
    selectDesktopStore(owner);
    const {state:existing}=await updateState();
    if (!existing.shared && !workspace) {
      const seat=seatFor(owner);
      workspace=await sharedRequest('pos-workspace',{device:seat.device,proof:seat.proof,cursor:0,events:[]});
    }
  }
  const result = await updateState(next => {
    next.deviceId ||= newId();
    if (!owner) return;
    next.cloudOwner = owner;
    if (business && !next.businessType) {
      const config = businessTypes[business.kind];
      next.businessType = business.kind;
      next.businessName = business.name;
      next.businessDetails = { address: business.address, phone: business.phone };
      next.mode = config.mode;
      next.bills[config.mode] = newBill(config.mode, config.fulfillment);
    }
    if (!next.shared) prepareShared(next,workspace);
  });
  state = result.state;
  if (typeof BroadcastChannel === 'function') {
    peers = new BroadcastChannel(owner ? `asm-counter-${owner}` : 'asm-counter');
    peers.onmessage = () => run(refresh);
  }
  if (owner) el('cloud-signin').href = 'https://www.asmtechnologies.in/?signin=pos';
  el('startup').hidden = true;
  render();
  cloud.schedule(0);
}

if (desktopMode) setupDesktop(el, startCounter, updateOperator);
else startCounter().catch(() => { el('startup').textContent = t('Local storage is unavailable. Allow site storage to use this demo.'); });
