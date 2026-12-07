import { newId, paymentTotals } from './model.js';
import { t } from './language.js';

const labels = { open: 'Open shift', in: 'Cash in', out: 'Cash out', close: 'Close shift' };
const amountLabels = { open: 'Opening cash (₹)', in: 'Amount (₹)', out: 'Amount (₹)', close: 'Counted cash (₹)' };

export function registerTotals(shift, allSales) {
  const sales = allSales.filter(sale => sale.shiftId === shift.id);
  const payments = paymentTotals(sales);
  let cashIn = 0, cashOut = 0;
  for (const entry of shift.entries) {
    if (entry.type === 'in') cashIn += entry.amount;
    else cashOut += entry.amount;
  }
  const expected = shift.opening + payments.Cash + cashIn - cashOut;
  return { bills: sales.length, sales: payments.Cash + payments.UPI + payments.Card, payments, cashIn, cashOut, expected };
}

export function registerController({ el, getState, canManage, change, money, dateText, html, empty, metric, notify, print }) {
  const form = el('shift-form');
  const dialog = el('shift-dialog');
  let action, reviewedShift, reviewedExpected, saving = false;

  function render() {
    const { register, sales, businessName } = getState();
    const shift = register.active;
    const nameInput = el('receipt-settings-form').elements.businessName;
    if (document.activeElement !== nameInput) nameInput.value = businessName || '';
    el('shift-status').textContent = shift
      ? [t('Shift open'), dateText(shift.start), shift.staff].filter(Boolean).join(' · ')
      : t('Open a shift to track the cash drawer for this counter.');
    el('shift-open').hidden = Boolean(shift);
    for (const id of ['shift-in', 'shift-out', 'shift-close', 'shift-metrics']) el(id).hidden = !shift;
    el('shift-movements').innerHTML = '';
    if (shift) {
      const totals = registerTotals(shift, sales);
      el('shift-metrics').innerHTML = [metric('Opening cash', money(shift.opening)), metric('Cash sales', money(totals.payments.Cash)), metric('Expected cash', money(totals.expected))].join('');
      el('shift-movements').innerHTML = shift.entries.slice().reverse().map(entry => `<div class="record"><div><strong>${html(t(labels[entry.type]))} · ${money(entry.amount)}</strong><small>${html(entry.reason)} · ${html(dateText(entry.time))}</small></div></div>`).join('') || empty('No cash movements yet.');
    }
    el('shift-history').innerHTML = register.closed.slice().reverse().map(closed => `<div class="record"><div><strong>${html(dateText(closed.end))}${closed.staff ? ` · ${html(closed.staff)}` : ''}</strong><small>${html(t('Expected cash'))} ${money(closed.totals.expected)} · ${html(t('Counted cash'))} ${money(closed.counted)} · ${html(t('Difference'))} ${money(closed.difference)}</small></div><button type="button" class="secondary" data-shift-report="${html(closed.id)}">${html(t('Shift report'))}</button></div>`).join('') || empty('No closed shifts yet.');
  }

  function open(mode) {
    const shift = getState().register.active;
    action = mode;
    reviewedShift = shift?.id;
    reviewedExpected = shift ? registerTotals(shift, getState().sales).expected : undefined;
    form.reset();
    el('shift-dialog-title').textContent = t(labels[mode]);
    el('shift-submit').textContent = t(labels[mode]);
    el('shift-error').textContent = '';
    el('shift-staff-label').hidden = mode !== 'open';
    el('shift-amount-label').textContent = t(amountLabels[mode]);
    el('shift-reason-label').hidden = mode === 'open' || mode === 'close';
    form.elements.reason.required = mode === 'in' || mode === 'out';
    form.elements.amount.min = form.elements.reason.required ? '0.01' : '0';
    const preview = el('shift-preview');
    preview.hidden = mode !== 'close';
    preview.textContent = mode === 'close' ? `${t('Expected cash')} · ${money(reviewedExpected)}` : '';
    dialog.showModal();
    form.elements.amount.focus();
  }

  function printReport(shift) {
    const { totals } = shift;
    const rows = [
      ['Opening cash', shift.opening], ['Cash sales', totals.payments.Cash], ['UPI', totals.payments.UPI], ['Card', totals.payments.Card],
      ['Cash in', totals.cashIn], ['Cash out', totals.cashOut], ['Expected cash', totals.expected], ['Counted cash', shift.counted], ['Difference', shift.difference],
    ];
    print('Shift report', `<h3>${html(shift.businessName || 'ASMs POS')}</h3><p>${html(dateText(shift.start))} – ${html(dateText(shift.end))}</p>${shift.staff ? `<p>${html(t('Cashier name'))} · ${html(shift.staff)}</p>` : ''}<p>${totals.bills} ${html(t('Bills'))} · ${money(totals.sales)}</p><hr>${rows.map(([label, amount]) => `<div class="print-line"><span>${html(t(label))}</span><strong>${money(amount)}</strong></div>`).join('')}`);
  }

  el('view-register').addEventListener('click', event => {
    if (!canManage()) return;
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.shift) open(button.dataset.shift);
    if (button.dataset.shiftReport) {
      const shift = getState().register.closed.find(entry => entry.id === button.dataset.shiftReport);
      if (shift) printReport(shift);
    }
  });

  form.elements.amount.addEventListener('input', () => {
    if (action !== 'close') return;
    const amount = form.elements.amount.value;
    const expected = `${t('Expected cash')} · ${money(reviewedExpected)}`;
    el('shift-preview').textContent = amount === '' ? expected : `${expected} · ${t('Difference')} ${money(Math.round(Number(amount) * 100) - reviewedExpected)}`;
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !canManage()) return;
    const mode = action;
    const shiftId = reviewedShift;
    const expected = reviewedExpected;
    const fields = new FormData(form);
    const amount = Math.round(Number(fields.get('amount')) * 100);
    const reason = fields.get('reason').trim();
    saving = true;
    el('shift-submit').disabled = true;
    try {
      if (!fields.get('amount') || !Number.isSafeInteger(amount) || amount < 0) throw new Error('Enter a valid cash amount.');
      const closed = await change(next => {
        const { register } = next;
        const shift = register.active;
        if (mode === 'open') {
          if (shift) throw new Error('A cash shift is already open.');
          register.active = { id: newId(), start: Date.now(), opening: amount, staff: fields.get('staff').trim(), entries: [], businessName: next.businessName };
          return;
        }
        if (!shift || shift.id !== shiftId) throw new Error('The shift changed. Reopen this form.');
        const totals = registerTotals(shift, next.sales);
        if (mode === 'close') {
          if (totals.expected !== expected) throw new Error('The cash balance changed. Reopen the closing form.');
          const report = { ...shift, end: Date.now(), totals, counted: amount, difference: amount - totals.expected };
          register.closed.push(report);
          register.active = null;
          return report;
        }
        if (amount <= 0 || !reason) throw new Error('Enter an amount and a reason.');
        if (mode === 'out' && amount > totals.expected) throw new Error('Cash out exceeds the expected cash balance.');
        shift.entries.push({ id: newId(), type: mode, time: Date.now(), amount, reason });
      });
      dialog.close();
      if (closed) printReport(closed);
      else notify(mode === 'open' ? 'Shift opened.' : 'Cash movement saved.');
    } catch (error) {
      el('shift-error').textContent = t(error.message);
    } finally {
      saving = false;
      el('shift-submit').disabled = false;
    }
  });

  el('receipt-settings-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!canManage()) return;
    const businessName = event.target.elements.businessName.value.trim();
    try {
      await change(next => { next.businessName = businessName; });
      notify('Business name saved.');
    } catch (error) { notify(error.message); }
  });

  return { render };
}
