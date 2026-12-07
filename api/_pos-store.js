const dateFormatter = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

let schema;
export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function initPos(sql) {
  schema ||= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_backups (
      owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      device_id UUID NOT NULL,
      revision BIGINT NOT NULL,
      snapshot JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (owner_id, device_id)
    )`;
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_report_dispatch (
      owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      report_day DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'claimed',
      PRIMARY KEY (owner_id, report_day)
    )`;
  })().catch(error => { schema = undefined; throw error; });
  return schema;
}

export async function counterSummary(sql, owner) {
  const rows = await sql`SELECT device_id AS id, updated_at AS updated, snapshot->'sales' AS sales,
    snapshot->'movements' AS movements FROM asm_pos_backups WHERE owner_id = ${owner} ORDER BY updated_at DESC`;
  const devices = rows.slice(0, 20).map(({ id, updated, sales }) => ({ id, updated, bills: sales.length }));
  const today = localDay(Date.now());
  const summary = summarizeCounters(rows, today);
  return { devices, daily: { day: today, bills: summary.bills, gross: summary.gross, cash: summary.payments.Cash } };
}

const integer = (x, max) => Number.isSafeInteger(x) && x >= 0 && x <= max;
const bounded = (x, limit) => typeof x === 'string' && x.length > 0 && x.length <= limit;
const money = x => integer(x, 1e12);
const timestamp = x => integer(x, 8640000000000000);

export function isPosSnapshot(snapshot) {
  return snapshot && typeof snapshot.deviceId === 'string' && uuid.test(snapshot.deviceId) &&
    integer(snapshot.revision, 1e12) && Array.isArray(snapshot.sales) && Array.isArray(snapshot.movements) &&
    Array.isArray(snapshot.items) && Array.isArray(snapshot.ingredients) && Array.isArray(snapshot.holds) &&
    snapshot.sales.every(sale => sale && typeof sale.id === 'string' && uuid.test(sale.id) && timestamp(sale.time) && money(sale.total) &&
      Array.isArray(sale.payments) && sale.payments.length > 0 && sale.payments.length <= 2 &&
      sale.payments.every(payment => payment && ['Cash', 'UPI', 'Card'].includes(payment.method) && money(payment.amount)) &&
      sale.payments.reduce((sum, payment) => sum + payment.amount, 0) === sale.total) &&
    snapshot.movements.every(entry => entry && typeof entry.id === 'string' && uuid.test(entry.id) && timestamp(entry.time) &&
      ['waste', 'received'].includes(entry.kind) && bounded(entry.name, 60) && ['g', 'ml', 'each'].includes(entry.unit) && integer(entry.qty, 1000000));
}

export function localDay(time) {
  const fields = Object.fromEntries(dateFormatter.formatToParts(time).map(part => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

export function summarizeCounters(backups, day) {
  const bills = new Map(), movements = new Map(), payments = { Cash: 0, UPI: 0, Card: 0 };
  for (const backup of backups) {
    for (const sale of backup.sales) if (localDay(sale.time) === day) bills.set(sale.id, sale);
    for (const movement of backup.movements) if (movement.kind === 'waste' && localDay(movement.time) === day) movements.set(movement.id, movement);
  }
  let gross = 0;
  for (const sale of bills.values()) {
    gross += sale.total;
    for (const payment of sale.payments) payments[payment.method] += payment.amount;
  }
  const wastes = new Map();
  for (const { name, qty, unit } of movements.values()) {
    const key = `${name.replace(/\s+/g, ' ')} (${unit})`;
    wastes.set(key, (wastes.get(key) || 0) + qty);
  }
  return { bills: bills.size, gross, payments, wastes };
}
