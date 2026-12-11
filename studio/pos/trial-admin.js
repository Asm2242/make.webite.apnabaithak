const $ = id => document.getElementById(id);
const status = $('trial-status');
const login = $('trial-session');
const workspace = $('trial-workspace');
const globalSwitch = $('trial-global');
let access = { enabled:true, licenses:[] };

async function request(path, body) {
  const response = await fetch(path, body ? {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body),
  } : { cache:'no-store' });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message || result.msg || 'The request failed.'), { status:response.status });
  return result;
}

function node(tag, value, className) {
  const el = document.createElement(tag);
  el.textContent = value;
  if (className) el.className = className;
  return el;
}

const date = value => new Date(value).toLocaleString(undefined, { dateStyle:'medium', timeStyle:'short' });

function render() {
  const badge = $('trial-global-status');
  badge.textContent = access.enabled ? 'On' : 'Paused';
  badge.className = 'pill ' + (access.enabled ? 'on' : 'off');
  globalSwitch.textContent = access.enabled ? 'Pause desktop access' : 'Turn desktop access on';
  globalSwitch.setAttribute('aria-pressed', String(access.enabled));
  const list = $('trial-list');
  list.replaceChildren();
  if (!access.licenses.length) list.append(node('p','No customer approvals yet.','muted'));
  for (const record of access.licenses) {
    const row = node('div','','trial-row');
    const detail = node('div','');
    const expired = record.expires_at && Date.parse(record.expires_at) <= Date.now();
    const unclaimedExpired = !record.activated_at && Date.parse(record.claim_by) <= Date.now();
    const state = !record.enabled ? 'Paused' : expired || unclaimedExpired ? 'Expired' :
      record.activated_at ? 'Activated' : 'Awaiting activation';
    const description = [record.approved_email || 'One-time code', record.trial_days ? '30-day trial' : 'Permanent', state, record.devices + '/' + record.device_limit + ' devices'];
    if (record.activated_at) description.push('Activated ' + date(record.activated_at));
    if (record.expires_at) description.push('Ends ' + date(record.expires_at));
    if (record.last_seen) description.push('Last check-in ' + date(record.last_seen));
    if (!record.activated_at && !unclaimedExpired) description.push('Redeem by ' + date(record.claim_by));
    detail.append(node('strong',record.label),node('p',description.join(' · '),'muted'));
    const button = node('button',record.enabled ? 'Pause' : 'Resume','secondary');
    button.type = 'button';
    button.setAttribute('aria-label',button.textContent+' access for '+record.label);
    button.disabled = expired || unclaimedExpired;
    button.addEventListener('click',() => use(button, async () => {
      await request('/api/pos-trials',{ action:'license',id:record.id,enabled:!record.enabled });
      await load();
      status.textContent = record.label + (record.enabled ? ' paused.' : ' resumed.');
    }));
    const actions = node('div','');
    const slots = node('select','');
    slots.setAttribute('aria-label','Device slots for '+record.label);
    for (const number of [1,2,3]) {
      const option = node('option',number + (number === 1 ? ' device' : ' devices'));
      option.value = number;
      option.selected = number === record.device_limit;
      option.disabled = number < record.devices;
      slots.append(option);
    }
    slots.addEventListener('change',() => use(slots,async () => {
      try {
        await request('/api/pos-trials',{action:'device-limit',id:record.id,limit:Number(slots.value)});
        await load();
      } catch (error) {
        slots.value = record.device_limit;
        throw error;
      }
    }));
    actions.append(slots,button);
    row.append(detail,actions);
    list.append(row);
  }
}

async function load() {
  try {
    access = await request('/api/pos-trials');
  } catch (error) {
    if (error.status !== 401) throw error;
    workspace.hidden = true;
    login.hidden = false;
    status.textContent = '';
    return false;
  }
  workspace.hidden = false;
  login.hidden = true;
  render();
  status.textContent = '';
  return true;
}

async function use(button, action) {
  button.disabled = true;
  status.textContent = '';
  try { await action(); }
  catch (error) {
    if (error.status === 401 && !workspace.hidden) {
      workspace.hidden = true;
      login.hidden = false;
    }
    status.textContent = error.message;
  } finally { button.disabled = false; }
}

$('trial-login').addEventListener('submit',event => {
  event.preventDefault();
  const form = event.currentTarget;
  use(form.querySelector('button'), async () => {
    await request('/api/admin-login',{ password:form.elements.password.value });
    form.reset();
    await load();
  });
});
const createForm = $('trial-create');
function showApprovalMethod() {
  const byEmail = createForm.elements.method.value === 'email';
  $('trial-email').hidden = !byEmail;
  createForm.elements.email.required = byEmail;
  createForm.querySelector('button').textContent = byEmail ? 'Approve access' : 'Create one-time code';
}
createForm.elements.method.addEventListener('change',showApprovalMethod);
showApprovalMethod();
createForm.addEventListener('submit',event => {
  event.preventDefault();
  const form = event.currentTarget;
  use(form.querySelector('button'), async () => {
    const data = Object.fromEntries(new FormData(form));
    const result = await request('/api/pos-trials',{ action:'create',...data });
    $('new-code').textContent = result.code ?? '';
    $('new-trial').hidden = !result.code;
    form.reset();
    showApprovalMethod();
    await load();
    status.textContent = result.code ? 'Activation code created.' : 'Google email approved.';
  });
});
$('copy-code').addEventListener('click',event => use(event.currentTarget,async () => {
  await navigator.clipboard.writeText($('new-code').textContent);
  status.textContent = 'Activation code copied.';
}));
globalSwitch.addEventListener('click',() => {
  if (access.enabled && !confirm('Pause billing on all activated desktops when they next check in?')) return;
  use(globalSwitch, async () => {
    await request('/api/pos-trials',{ action:'control',enabled:!access.enabled });
    await load();
  });
});
$('refresh-trials').addEventListener('click',event => use(event.currentTarget,load));
load().catch(error => { status.textContent = error.message; });
