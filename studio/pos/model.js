import { trackSharedChange } from './shared.js';

const sample = {
  restaurant: [
    ['Masala Chai', 'Drinks', '101', 25, 5, 80], ['Cold Coffee', 'Drinks', '102', 90, 5, 32],
    ['Veg Sandwich', 'Snacks', '103', 80, 5, 24], ['Paneer Tikka', 'Snacks', '104', 190, 5, 18],
    ['Veg Thali', 'Meals', '105', 170, 5, 28], ['Dal Rice Bowl', 'Meals', '106', 120, 5, 30],
    ['Chocolate Brownie', 'Desserts', '107', 75, 5, 9], ['Gulab Jamun', 'Desserts', '108', 50, 5, 4],
  ],
  retail: [
    ['Basmati Rice · 1 kg', 'Grocery', '201', 112, 5, 35], ['Chana Dal · 500 g', 'Grocery', '202', 66, 5, 28],
    ['Notebook · A5', 'Stationery', '203', 60, 12, 24], ['Ballpoint Pen', 'Stationery', '204', 15, 18, 48],
    ['Cotton Hand Towel', 'Home', '205', 140, 5, 14], ['Steel Water Bottle', 'Home', '206', 290, 18, 8],
    ['Hand Soap · 100 g', 'Personal care', '207', 40, 18, 22], ['Bath Sponge', 'Personal care', '208', 65, 18, 5],
  ],
};

export const modes = { restaurant: 'Restaurant', retail: 'Retail' };
export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function newBill(mode, fulfillment = 'takeaway') {
  return { id: newId(), mode, lines: [], fulfillment, table: '' };
}

let accountOwner;
export function selectDesktopStore(owner) {
  if (connection && owner !== accountOwner) throw new Error('The counter is already open.');
  accountOwner = owner;
}

function initialState() {
  return {
    mode: 'restaurant', sequence: 0, revision: 0, holds: [], sales: [], movements: [],
    ingredients: accountOwner ? [] : [
      { id: 'milk', name: 'Milk', unit: 'ml', stock: 10000 },
      { id: 'coffee', name: 'Coffee', unit: 'g', stock: 1300 },
      { id: 'cheese', name: 'Cheese', unit: 'g', stock: 2200 },
    ],
    bills: { restaurant: newBill('restaurant'), retail: newBill('retail') },
    items: accountOwner ? [] : Object.entries(sample).flatMap(([mode, items]) => items.map(([name, category, sku, price, tax, stock]) => ({
      id: mode + '-' + sku, mode, name, category, sku, price: price * 100, tax, stock,
      recipe: ({ '101': { milk: 90 }, '102': { milk: 180, coffee: 12 }, '103': { cheese: 25 } })[sku] || {},
    }))),
  };
}

let connection;
function database() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(accountOwner ? `asm-counter-desktop-${accountOwner}` : 'asm-counter-demo', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('counter');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
  }).catch(error => { connection = undefined; throw error; });
  return connection;
}

export async function updateState(change, record = false) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('counter', change ? 'readwrite' : 'readonly');
    const store = tx.objectStore('counter');
    let state, result, failure;
    tx.oncomplete = () => resolve({ state, result });
    tx.onabort = () => reject(failure || tx.error || new Error('Could not save the change.'));
    const read = store.get('main');
    read.onsuccess = () => {
      state = read.result ?? initialState();
      state.register ??= { active: null, closed: [] };
      if (!change) return;
      try {
        const before = record && state.shared ? { items: structuredClone(state.items), sales: { length: state.sales.length },
          businessName: state.businessName, businessType: state.businessType } : null;
        result = change(state);
        if (before) trackSharedChange(before,state);
        state.revision += 1;
        store.put(state, 'main');
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
  });
}

export function totalsFor(lines) {
  let subtotal = 0, tax = 0;
  for (const line of lines) {
    const amount = line.price * line.qty;
    subtotal += amount;
    tax += Math.round(amount * Math.round(line.tax * 100) / 10000);
  }
  return { subtotal, tax, total: subtotal + tax };
}

export function paymentTotals(sales) {
  const amounts = { Cash: 0, UPI: 0, Card: 0 };
  for (const sale of sales) {
    for (const payment of sale.payments) amounts[payment.method] += payment.amount;
  }
  return amounts;
}
