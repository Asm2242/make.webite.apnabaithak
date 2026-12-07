import { modes, newBill, newId, totalsFor, updateState } from './model.js';
import { applyLanguage, t } from './language.js';
import { createCloudSync } from './cloud.js';

const el = id => document.getElementById(id);
const buttons = [...document.querySelectorAll('[data-view]')];
const moneyFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const money = paise => moneyFormat.format(paise / 100);
const dateText = date => new Date(date).toLocaleString('en-IN');
const html = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const rupees = value => Math.round(Number(value) * 100);
const empty = message => `<p class="empty">${html(t(message))}</p>`;
let state, activeView = 'billing', category = '', draftId, noticeTimer, installPrompt, editingItem, editingMode;
const peers = typeof BroadcastChannel === 'function' ? new BroadcastChannel('asm-counter') : null;
const cloud = createCloudSync(el, () => state, notify);

function notify(message) {
  el('notice').textContent = t(message);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el('notice').textContent = ''; }, 4200);
}

const currentBill = () => state.bills[state.mode];
const itemsInMode = () => state.items.filter(item => item.mode === state.mode);
const soldInMode = () => state.sales.filter(sale => sale.mode === state.mode);
const today = timestamp => new Date(timestamp).toDateString() === new Date().toDateString();
const selectedSales = () => soldInMode().filter(sale => el('period').value === 'all' || today(sale.time)).reverse();

function billLabel(bill) {
  if (bill.mode === 'retail') return t('Retail sale');
  if (bill.fulfillment !== 'dine-in') return t('Takeaway');
  return bill.table ? `${t('Table')} ${bill.table}` : t('Dine-in');
}

function switchView(view) {
  activeView = view;
  render();
  el('page-title').focus();
}

async function change(update) {
  const { state: saved, result } = await updateState(update);
  state = saved;
  peers?.postMessage('changed');
  cloud.schedule();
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
  el('catalog-title').textContent = t(state.mode === 'restaurant' ? 'Menu' : 'Products');
  el('catalog-count').textContent = `${results.length} ${t('items')}`;
  el('categories').innerHTML = ['', ...categories].map(value => `<button type="button" data-action="category" data-category="${html(value)}" aria-pressed="${value === category}">${html(value || t('All items'))}</button>`).join('');
  el('products').innerHTML = results.map(item => `<button type="button" class="product" data-action="add" data-id="${html(item.id)}" ${item.stock <= 0 ? 'disabled' : ''}>
    <span><strong>${html(item.name)}</strong><small>${html(item.category)} · ${html(item.sku)}</small></span>
    <span><span class="amount">${money(item.price)}</span><small>${item.stock > 0 ? `${item.stock} ${html(t('in stock'))}` : html(t('Out of stock'))}</small></span>
  </button>`).join('') || empty('No matching items.');
}

function renderBill() {
  const bill = currentBill();
  const count = bill.lines.reduce((sum, line) => sum + line.qty, 0);
  if (draftId !== bill.id) {
    draftId = bill.id;
    el('payment').value = 'Cash';
    el('cash').value = '';
  }
  el('restaurant-options').hidden = state.mode !== 'restaurant';
  el('fulfillment').value = bill.fulfillment;
  el('table-label').hidden = bill.fulfillment !== 'dine-in';
  if (document.activeElement !== el('table-number')) el('table-number').value = bill.table;
  el('bill-count').textContent = `${count} ${t('items')}`;
  el('cart-lines').innerHTML = bill.lines.map(line => `<div class="cart-item"><div><strong>${html(line.name)}</strong><small>${money(line.price * line.qty)}</small></div>
    <div class="qty"><button type="button" class="secondary" data-action="minus" data-id="${html(line.id)}" aria-label="${html(t('Remove one') + ' ' + line.name)}">−</button><span>${line.qty}</span><button type="button" class="secondary" data-action="add" data-id="${html(line.id)}" aria-label="${html(t('Add one') + ' ' + line.name)}">+</button></div></div>`).join('') || empty('Add an item to start a bill.');
  const totals = totalsFor(bill.lines);
  el('totals').innerHTML = `<div><dt>${html(t('Subtotal'))}</dt><dd>${money(totals.subtotal)}</dd></div><div><dt>GST</dt><dd>${money(totals.tax)}</dd></div><div class="total"><dt>${html(t('Total'))}</dt><dd>${money(totals.total)}</dd></div>`;
  for (const id of ['complete-sale', 'hold', 'kot']) el(id).disabled = !count;
  el('kot').hidden = state.mode !== 'restaurant';
  el('jump-bill').hidden = !count || activeView !== 'billing';
  el('jump-bill').textContent = `${t('View bill')} · ${money(totals.total)}`;
  renderSplit(totals.total);
}

function renderSplit(total = totalsFor(currentBill().lines).total) {
  const split = el('payment').value === 'split';
  el('cash-label').hidden = !split;
  el('cash').required = split;
  el('cash').max = Math.max(.01, (total - 1) / 100);
  el('split-note').hidden = !split;
  if (split) el('split-note').textContent = `${t('Remaining on UPI')} · ${money(Math.max(0, total - rupees(el('cash').value)))}`;
}

function renderHeld() {
  const records = state.holds.filter(bill => bill.mode === state.mode);
  el('held-count').textContent = records.length || '';
  if (activeView !== 'held') return;
  el('held-list').innerHTML = records.map(bill => `<div class="record"><div><strong>${html(billLabel(bill))} · ${money(totalsFor(bill.lines).total)}</strong><small>${html(dateText(bill.heldAt))}</small></div><button type="button" class="primary" data-action="resume" data-id="${html(bill.id)}">${html(t('Resume'))}</button></div>`).join('') || empty('No held bills yet.');
}

function renderInventory() {
  const items = itemsInMode();
  const low = items.filter(item => item.stock <= 5).length;
  el('stock-summary').textContent = `${items.length} ${t('items')} · ${low} ${t('low stock')}`;
  el('inventory-list').innerHTML = items.map(item => `<div class="record"><div><strong>${html(item.name)}</strong><small>${html(item.category)} · ${html(item.sku)} · ${money(item.price)} + ${item.tax}% GST</small><small class="${item.stock <= 5 ? 'stock-low' : ''}">${item.stock} ${html(t('in stock'))}</small></div><button type="button" class="secondary" data-action="edit-product" data-id="${html(item.id)}">${html(t('Edit'))}</button></div>`).join('') || empty('No items yet.');
  el('raw-section').hidden = state.mode !== 'restaurant';
  el('raw-list').innerHTML = state.ingredients.map(ingredient => `<div class="record"><div><strong>${html(ingredient.name)}</strong><small>${ingredient.stock} ${html(ingredient.unit)}</small></div><button type="button" class="secondary" data-action="adjust" data-id="${html(ingredient.id)}">${html(t('Adjust stock'))}</button></div>`).join('');
  el('waste-list').innerHTML = state.movements.filter(entry => entry.kind === 'waste').slice(-6).reverse().map(entry => `<div class="record"><div><strong>${html(entry.name)} · ${entry.qty} ${html(entry.unit)}</strong><small>${html(dateText(entry.time))}${entry.note ? ' · ' + html(entry.note) : ''}</small></div></div>`).join('') || empty('No wastage recorded.');
}

function renderSales() {
  const sales = selectedSales();
  const total = sales.reduce((sum, sale) => sum + sale.total, 0);
  const cash = sales.flatMap(sale => sale.payments).filter(payment => payment.method === 'Cash').reduce((sum, payment) => sum + payment.amount, 0);
  el('sales-metrics').innerHTML = [[t('Total sales'), money(total)], [t('Bills'), sales.length], [t('Cash recorded'), money(cash)]].map(([label, value]) => `<div class="metric"><small>${html(label)}</small><strong>${value}</strong></div>`).join('');
  el('sales-list').innerHTML = sales.map(sale => `<div class="record"><div><strong>${html(sale.number)} · ${money(sale.total)}</strong><small>${html(dateText(sale.time))} · ${html(billLabel(sale))} · ${html(sale.payments.map(payment => payment.method).join(' + '))}</small></div><button type="button" class="secondary" data-action="receipt" data-id="${html(sale.id)}">${html(t('Receipt'))}</button></div>`).join('') || empty('No sales for this period.');
}

function render() {
  if (!state) return;
  el('mode').value = state.mode;
  const headings = { billing: 'Billing counter', held: 'Held bills', inventory: 'Inventory', sales: 'Sales', cloud: 'Cloud backup' };
  el('page-title').textContent = t(headings[activeView]);
  for (const button of buttons) {
    const visible = button.dataset.view === activeView;
    if (visible) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    el(`view-${button.dataset.view}`).hidden = !visible;
  }
  renderHeld();
  el('jump-bill').hidden = true;
  if (activeView === 'billing') { catalog(); renderBill(); }
  if (activeView === 'inventory') renderInventory();
  if (activeView === 'sales') renderSales();
  if (activeView === 'cloud') cloud.render();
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

async function holdBill() {
  const { id, mode } = currentBill();
  const table = el('table-number').value.trim();
  await change(next => {
    const bill = matchingBill(next, id, mode);
    if (!bill.lines.length) return;
    requireTable(bill, table);
    next.holds.push({ ...bill, heldAt: Date.now() });
    next.bills[mode] = newBill(mode);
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
  const payment = el('payment').value;
  const cash = rupees(el('cash').value);
  const sale = await change(next => {
    const bill = matchingBill(next, id, mode);
    const totals = totalsFor(bill.lines);
    if (bill.fulfillment !== fulfillment || JSON.stringify(bill.lines) !== JSON.stringify(lines)) {
      throw new Error('The bill changed. Check the items and try again.');
    }
    requireTable(bill, table);
    if (payment === 'split' && !(cash > 0 && cash < totals.total)) throw new Error('Enter a cash amount smaller than the bill total.');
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
    const sale = { ...bill, ...totals, payments, time: Date.now(), number: `ASM-${String(next.sequence).padStart(4, '0')}` };
    next.sales.push(sale);
    next.bills[mode] = newBill(mode);
    return sale;
  });
  showPrint(sale);
}

function showPrint(record, kitchen = false) {
  el('print-title').textContent = t(kitchen ? 'Kitchen order ticket' : 'Receipt');
  el('print-content').innerHTML = `<h3>ASM Counter · ${html(t(kitchen ? 'Kitchen order ticket' : 'Demo receipt'))}</h3><p>${html(record.number || record.id.slice(0, 6).toUpperCase())} · ${html(billLabel(record))}</p><p>${html(dateText(record.time || Date.now()))}</p><hr>${record.lines.map(line => `<div class="print-line"><span>${line.qty} × ${html(line.name)}</span>${kitchen ? '' : `<span>${money(line.qty * line.price)}</span>`}</div>`).join('')}${kitchen ? '' : `<hr><div class="print-line"><span>GST</span><span>${money(record.tax)}</span></div><div class="print-line"><strong>${html(t('Total'))}</strong><strong>${money(record.total)}</strong></div><p>${html(record.payments.map(payment => `${t(payment.method)} ${money(payment.amount)}`).join(' + '))}</p><hr><small>${html(t('Demo only. No payment was processed.'))}</small>`}`;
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
      if (item) Object.assign(item, fields);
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
  const payments = sales.flatMap(sale => sale.payments);
  const count = method => payments.filter(payment => payment.method === method).reduce((sum, payment) => sum + payment.amount, 0);
  const waste = state.movements.filter(entry => entry.kind === 'waste' && today(entry.time));
  const text = [`ASM Counter · ${new Date().toLocaleDateString('en-IN')}`, `${sales.length} ${t('Bills')} · ${money(sales.reduce((sum, sale) => sum + sale.total, 0))}`, `Cash ${money(count('Cash'))} · UPI ${money(count('UPI'))} · Card ${money(count('Card'))}`, `${t('Wastage')}: ${waste.map(entry => `${entry.name} ${entry.qty}${entry.unit}`).join(', ') || t('None')}`].join('\n');
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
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
  if (!state) return;
  if (view) { switchView(view); return; }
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
      case 'receipt': { const sale = state.sales.find(record => record.id === id); if (sale) showPrint(sale); break; }
      case 'print': window.print(); break;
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
      case 'connect-cloud': await cloud.connect(change); break;
      case 'disconnect-cloud': await cloud.disconnect(change); break;
      case 'sync-now': await cloud.sync(); break;
    }
  });
});

el('mode').addEventListener('change', event => run(async () => {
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
el('payment').addEventListener('change', () => renderSplit());
el('cash').addEventListener('input', () => renderSplit());
el('checkout-form').addEventListener('submit', event => { event.preventDefault(); run(completeSale); });
el('period').addEventListener('change', renderSales);
el('language').addEventListener('change', event => { applyLanguage(event.target.value); connectionStatus(); render(); });
window.addEventListener('online', () => { connectionStatus(); cloud.schedule(); });
window.addEventListener('offline', connectionStatus);
window.addEventListener('focus', () => run(refresh));
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; });
if (peers) peers.onmessage = () => run(refresh);

applyLanguage();
connectionStatus();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
updateState(next => { next.deviceId ||= newId(); }).then(result => {
  state = result.state;
  el('startup').hidden = true;
  render();
  cloud.schedule();
}).catch(() => { el('startup').textContent = t('Local storage is unavailable. Allow site storage to use this demo.'); });
