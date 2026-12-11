import { t } from './language.js';
import { updateState } from './model.js';
import { applyShared, rememberSeat, seatFor, sharedRequest } from './shared.js';

const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const backupEndpoint = location.hostname === 'pos.asmtechnologies.in'
  ? 'https://www.asmtechnologies.in/api/pos-sync'
  : '/api/pos-sync';

async function request(body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(backupEndpoint, body ? {
      method: 'POST', cache: 'no-store', credentials: 'include', signal: controller.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : { cache: 'no-store', credentials: 'include', signal: controller.signal });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.msg || 'Cloud backup is unavailable.');
      error.status = response.status;
      throw error;
    }
    return data;
  } finally { clearTimeout(timeout); }
}

export function createCloudSync(el, getState, notify, refresh) {
  let timer, pending, synced = -1, status = '', devices = [], daily, authNeeded = false;

  function render() {
    const state = getState();
    const connected = Boolean(state?.cloudOwner);
    const chip = el('sync-chip');
    chip.hidden = !state?.businessType;
    if (!chip.hidden) chip.textContent = t(authNeeded ? 'Sign in to sync' : pending ? 'Syncing' : state.revision === synced ? 'Synced' : 'Saved on this PC');
    el('connect-cloud').hidden = connected;
    el('disconnect-cloud').hidden = !connected || Boolean(getState()?.businessType);
    el('sync-now').hidden = !connected;
    el('sync-now').disabled = Boolean(pending) || !navigator.onLine;
    el('cloud-signin').hidden = !authNeeded;
    el('cloud-status').textContent = t(status || (connected ? 'Waiting to sync.' : 'Backups are off for this browser.'));
    const totals = el('cloud-metrics');
    totals.textContent = connected && daily ? `${t('Today')} (IST) · ${daily.bills} ${t('Bills')} · ${t('Total sales')} ${amount.format(daily.gross / 100)} · ${t('Cash recorded')} ${amount.format(daily.cash / 100)}` : '';
    const list = el('cloud-devices');
    list.replaceChildren(...(connected ? devices.map(device => {
      const row = document.createElement('p');
      row.className = 'record';
      const source = device.id === getState().deviceId ? 'This counter' : `Counter · ${device.id.slice(0, 6)}`;
      row.textContent = `${source} · ${device.bills} bills backed up · ${new Date(device.updated).toLocaleString('en-IN')}`;
      return row;
    }) : []));
  }

  function schedule(delay = 650) {
    clearTimeout(timer);
    const active = getState();
    if (!active?.cloudOwner || (!active.shared && active.revision === synced)) return;
    if (active.businessType) render();
    if (!navigator.onLine) {
      status = 'Waiting for internet to sync.';
      render();
      return;
    }
    timer = setTimeout(() => sync(), delay);
  }

  async function sync() {
    if (pending) return pending;
    clearTimeout(timer);
    const local = getState();
    if (!local.cloudOwner || !navigator.onLine) { schedule(); return; }
    const { cloudOwner: owner, ...snapshot } = local;
    status = 'Syncing with your ASM account…';
    pending = (async () => {
      let retry = 650;
      try {
        const result = snapshot.shared ? await exchange(owner) :
          snapshot.businessType ? await uploadNewRecords(owner, snapshot) : await request({ owner, snapshot });
        if (getState().cloudOwner === owner) {
          synced = getState().revision;
          devices = result.devices || [];
          daily = result.daily;
          status = result.access && result.access.state !== 'active' ? `Workspace ${result.access.state}. Sales are read-only.` :
            `Last synced ${new Date().toLocaleTimeString('en-IN')}`;
          if (snapshot.shared) retry = 15000;
          authNeeded = false;
        }
      } catch (error) {
        authNeeded = error.status === 401 || error.status === 403;
        if (snapshot.shared && error.status === 401) {
          const seat = seatFor(owner);
          if (seat) rememberSeat(owner,seat,{...seat.access,state:'revoked'});
        }
        const retryable = !error.status || error.status >= 500 || error.status === 429;
        status = retryable ? 'Backup queued. Retrying when the connection is available.' : error.message;
        retry = retryable ? 30000 : 0;
      } finally {
        pending = null;
        render();
        if (retry) schedule(retry);
      }
    })();
    render();
    return pending;
  }

  async function exchange(owner) {
    const seat=seatFor(owner);
    if (!seat) throw new Error('Activate this device before syncing.');
    let reply;
    do {
      const {state:latest}=await updateState();
      const pending=latest.shared.pending.slice(0,10);
      reply=await sharedRequest('pos-workspace',{device:seat.device,proof:seat.proof,cursor:latest.shared.cursor,events:pending});
      rememberSeat(owner,seat,reply.access);
      if (reply.events.length || reply.cursor!==latest.shared.cursor) {
        await updateState(next=>applyShared(next,reply));
        await refresh();
      }
      if (reply.access.state!=='active' || (!reply.more && pending.length<10)) break;
      if (!reply.more && !reply.events.length) break;
    } while (true);
    return reply;
  }

  async function uploadNewRecords(owner, snapshot) {
    const { sales, movements, ...register } = snapshot;
    const key = `asms-pos-sync:${owner}:${snapshot.deviceId}`;
    let sent = { sales: 0, movements: 0 };
    try { sent = JSON.parse(localStorage.getItem(key)) || sent; } catch {}
    let result;
    do {
      const saleBatch = sales.slice(sent.sales, sent.sales + 80);
      const movementBatch = movements.slice(sent.movements, sent.movements + 80);
      result = await request({ owner, append: true, snapshot: { ...register, sales: saleBatch, movements: movementBatch } });
      sent = { sales: sent.sales + saleBatch.length, movements: sent.movements + movementBatch.length };
      try { localStorage.setItem(key, JSON.stringify(sent)); } catch {}
    } while (sent.sales < sales.length || sent.movements < movements.length);
    return result;
  }

  async function connect(change) {
    if (!navigator.onLine) { notify('Go online to connect your ASM account.'); return; }
    try {
      const { owner } = await request();
      await change(next => { next.cloudOwner = owner; });
      authNeeded = false;
      await sync();
    } catch (error) {
      authNeeded = error.status === 401;
      status = authNeeded ? 'Sign in on ASM Technologies, then connect this counter.' : error.message;
      render();
    }
  }

  async function disconnect(change) {
    await change(next => { delete next.cloudOwner; });
    authNeeded = false;
    status = '';
    synced = -1;
    devices = [];
    daily = undefined;
    render();
  }

  return { render, schedule, sync, connect, disconnect };
}
