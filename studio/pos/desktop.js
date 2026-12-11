import { activateSeat, pairedCustomer, seatFor, startGooglePair, redeemDeviceCode } from './shared.js';
import { backupEndpoint } from './cloud.js';
import { t } from './language.js';
import { newId } from './model.js';

const ownerKey = 'asm-counter-desktop-owner';
const profiles = 'asm-counter-desktop-pin:';
const staffPrefix = 'asm-counter-staff:';
const ownerProfile = { id: 'owner', name: 'Owner', role: 'owner' };
const iterations = 160000;
const login = 'https://www.asmtechnologies.in/?signin=pos&provider=google';

export const businessTypes = {
  restaurant: { label: 'Restaurant', mode: 'restaurant', fulfillment: 'dine-in', catalog: 'Restaurant menu' },
  cafe: { label: 'Café', mode: 'restaurant', fulfillment: 'takeaway', catalog: 'Café menu' },
  retail: { label: 'Retail shop', mode: 'retail', fulfillment: 'takeaway', catalog: 'Shop products' },
};

export const desktopMode = new URLSearchParams(location.search).get('desktop') === '1';

async function pinHash(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const hash = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new Uint8Array(salt), iterations, hash: 'SHA-256' }, key, 256);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function makePin(pin) {
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await pinHash(pin, salt), failures: 0, blockedUntil: 0 };
}

export async function enterFullscreen() {
  if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
    try { await document.documentElement.requestFullscreen(); } catch { /* The counter stays usable in the app window. */ }
  }
}

export function setupDesktop(el, startCounter, updateOperator) {
  const pinForm = el('desktop-pin-form');
  const businessForm = el('desktop-business-form');
  const message = el('desktop-message');
  let owner, profile, busy = false, started = false, polling, waitingForSignin = false;
  let activeOperator, selected = ownerProfile.id, workspace;
  const staffForm = el('staff-form');
  const removeForm = el('staff-remove-form');
  let pendingRemoval;

  const staffKey = () => staffPrefix + owner;
  const staffRoster = () => JSON.parse(localStorage.getItem(staffKey()) || '[]');
  const attemptKey = id => `${staffKey()}:attempts:${id}`;
  const canManage = () => activeOperator?.role === 'owner';

  function staffOperator(entry) {
    return { id: entry.id, name: entry.name, role: 'employee' };
  }

  function renderProfiles() {
    const available = [ownerProfile, ...staffRoster().map(staffOperator)];
    if (!available.some(entry => entry.id === selected)) selected = ownerProfile.id;
    const controls = available.map(entry => {
      const label = document.createElement('label');
      label.className = 'pin-profile';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'operator';
      input.value = entry.id;
      input.checked = entry.id === selected;
      const name = document.createElement('strong');
      name.textContent = t(entry.name);
      const role = document.createElement('small');
      role.textContent = t(entry.role === 'owner' ? 'Administrator' : 'Employee');
      const copy = document.createElement('span');
      copy.append(name, role);
      label.append(input, copy);
      return label;
    });
    el('desktop-profile-list').replaceChildren(...controls);
  }

  function renderTeam() {
    if (!canManage()) { el('team-list').replaceChildren(); return; }
    const rows = staffRoster().map(entry => {
      const row = document.createElement('div');
      row.className = 'record';
      const name = document.createElement('strong');
      name.textContent = entry.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'secondary';
      remove.dataset.removeEmployee = entry.id;
      remove.setAttribute('aria-label', `${t('Remove employee')} ${entry.name}`);
      remove.textContent = t('Remove');
      row.append(name, remove);
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = t('No employee profiles yet.');
      rows.push(empty);
    }
    el('team-list').replaceChildren(...rows);
  }

  async function editRoster(operation) {
    const manager = activeOperator;
    if (!canManage()) throw new Error('Unlock the owner profile to change the team.');
    const apply = async () => {
      const latest = staffRoster();
      const next = await operation(latest);
      if (activeOperator !== manager) throw new Error('Unlock the owner profile to change the team.');
      if (JSON.stringify(latest) !== JSON.stringify(staffRoster())) throw new Error('The team changed on another tab. Try again.');
      localStorage.setItem(staffKey(), JSON.stringify(next));
    };
    if (navigator.locks) await navigator.locks.request(staffKey(), apply);
    else await apply();
    renderTeam();
  }

  function setStage(stage) {
    const titles = { signin: 'Sign in to your counter', create: 'Create your 6-digit PIN', unlock: 'Enter your 6-digit PIN', business: 'Set up your business' };
    const descriptions = {
      signin: 'Use your ASM account in your browser. Return here after signing in.',
      create: 'Use this PIN to unlock the owner profile, including when offline.',
      unlock: 'Choose your profile and enter its PIN.',
      business: 'Choose the category that matches your counter. Your first catalog starts empty.',
    };
    el('desktop-title').textContent = t(titles[stage]);
    el('desktop-help').textContent = t(descriptions[stage]);
    el('desktop-signin').hidden = stage !== 'signin';
    el('desktop-link-form').hidden = stage !== 'signin';
    el('desktop-profiles').hidden = stage !== 'unlock';
    if (stage === 'unlock') renderProfiles();
    pinForm.hidden = stage !== 'create' && stage !== 'unlock';
    businessForm.hidden = stage !== 'business';
    el('desktop-pin-confirm').hidden = stage !== 'create';
    pinForm.elements.confirmPin.required = stage === 'create';
    pinForm.elements.confirmPin.disabled = stage !== 'create';
    el('desktop-pin-button').textContent = t(stage === 'create' ? 'Save PIN' : 'Unlock counter');
    message.textContent = '';
    if (!pinForm.hidden) pinForm.elements.pin.focus();
    if (!businessForm.hidden) businessForm.elements.businessName.focus();
  }

  function readProfile(id) {
    if (!id) return null;
    const saved = JSON.parse(localStorage.getItem(profiles + id) || 'null');
    return saved && Array.isArray(saved.salt) && typeof saved.hash === 'string' ? saved : null;
  }

  function saveProfile() {
    localStorage.setItem(profiles + owner, JSON.stringify(profile));
    localStorage.setItem(ownerKey, owner);
  }

  async function checkSignin(showStatus = true) {
    if (busy) return;
    if (!navigator.onLine) { if (showStatus) message.textContent = t('Go online for the first sign-in.'); return; }
    busy = true;
    el('desktop-check').disabled = true;
    if (showStatus) message.textContent = t('Checking ASM sign-in…');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const paired = await pairedCustomer();
      if (paired?.waiting) {
        if (showStatus) message.textContent = t('Complete Google sign-in in your browser, then return here.');
        return;
      }
      if (paired) owner = paired.owner;
      else {
        const response = await fetch(`${backupEndpoint}?action=desktop-session`, { cache:'no-store',credentials:'include',signal:controller.signal });
        if (response.status===401) {
          if (showStatus) message.textContent = t('Complete sign-in in your browser, then return here.');
          return;
        }
        const data = await response.json();
        if (!response.ok || !data.ok || typeof data.owner!=='string' || !data.owner) throw new Error('Could not check sign-in.');
        owner=data.owner;
      }
      const activation = await activateSeat(owner,el('desktop-code').value,true,paired?.link);
      workspace = activation.workspace;
      profile = readProfile(owner);
      waitingForSignin = false;
      clearInterval(polling);
      if (profile) localStorage.setItem(ownerKey, owner);
      setStage(profile ? 'unlock' : 'create');
    } catch (error) {
      if (showStatus) message.textContent = error.message || t('Could not check sign-in. Try again when online.');
    } finally {
      busy = false;
      clearTimeout(timeout);
      el('desktop-check').disabled = false;
    }
  }

  async function openCounter(operator, business) {
    activeOperator = operator;
    updateOperator(operator);
    if (!started) {
      try { await startCounter(owner, business, workspace); }
      catch (error) { activeOperator = null; updateOperator(null); throw error; }
      started = true;
    }
    document.documentElement.classList.remove('desktop-locked');
    await enterFullscreen();
    renderTeam();
    el('page-title').focus();
  }

  el('desktop-link-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const submit = form.querySelector('button');
    busy = true;
    submit.disabled = true;
    message.textContent = 'Linking this device…';
    try {
      const activation = await redeemDeviceCode(form.elements.code.value);
      owner = activation.owner;
      workspace = activation.workspace;
      profile = readProfile(owner);
      localStorage.setItem(ownerKey,owner);
      waitingForSignin = false;
      clearInterval(polling);
      form.reset();
      setStage(profile ? 'unlock' : 'create');
    } catch (error) { message.textContent = error.message; }
    finally { busy=false; submit.disabled=false; }
  });

  pinForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !owner) return;
    const pin = pinForm.elements.pin.value;
    if (!/^[0-9]{6}$/.test(pin)) { message.textContent = t('Enter exactly six digits.'); return; }
    busy = true;
    el('desktop-pin-button').disabled = true;
    try {
      if (!profile) {
        if (pin !== pinForm.elements.confirmPin.value) { message.textContent = t('The two PINs do not match.'); return; }
        profile = { ...await makePin(pin), configured: false };
        saveProfile();
        pinForm.reset();
        if (workspace?.events?.some(event=>event.kind==='business')) {
          await openCounter(ownerProfile);
          profile.configured = true;
          saveProfile();
        } else setStage('business');
        return;
      }
      const id = selected;
      const staff = id === ownerProfile.id ? null : staffRoster().find(entry => entry.id === id);
      if (id !== ownerProfile.id && !staff) { setStage('unlock'); return; }
      const credential = staff || readProfile(owner);
      const attempt = staff ? JSON.parse(localStorage.getItem(attemptKey(id)) || '{"failures":0,"blockedUntil":0}') : credential;
      if (attempt.blockedUntil > Date.now()) {
        message.textContent = t('Too many PIN attempts. Wait 30 seconds and try again.');
        return;
      }
      const verified = await pinHash(pin, credential.salt) === credential.hash;
      if (id !== selected || (staff && !staffRoster().some(entry => entry.id === id && entry.hash === staff.hash))) return;
      if (!verified) {
        attempt.failures += 1;
        if (attempt.failures >= 5) { attempt.blockedUntil = Date.now() + 30000; attempt.failures = 0; }
        if (staff) localStorage.setItem(attemptKey(id), JSON.stringify(attempt));
        else { profile = attempt; saveProfile(); }
        message.textContent = t('Incorrect PIN. Try again.');
        pinForm.elements.pin.select();
        return;
      }
      if (staff) localStorage.removeItem(attemptKey(id));
      else { profile = { ...credential, failures: 0, blockedUntil: 0 }; saveProfile(); }
      pinForm.reset();
      if (profile.configured) await openCounter(staff ? staffOperator(staff) : ownerProfile);
      else setStage('business');
    } catch {
      message.textContent = t('Could not open the counter. Check browser storage and try again.');
    } finally {
      busy = false;
      el('desktop-pin-button').disabled = false;
    }
  });

  businessForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !profile) return;
    const fields = new FormData(businessForm);
    const name = fields.get('businessName').trim();
    const kind = fields.get('businessType');
    if (!name || !Object.prototype.hasOwnProperty.call(businessTypes, kind)) { message.textContent = t('Enter a business name and choose a category.'); return; }
    busy = true;
    try {
      await openCounter(ownerProfile, { name, kind, address: fields.get('address').trim(), phone: fields.get('phone').trim() });
      profile.configured = true;
      saveProfile();
      businessForm.reset();
    } catch {
      message.textContent = t('Could not save the business details. Try again.');
    } finally { busy = false; }
  });

  el('desktop-profile-list').addEventListener('change', event => {
    selected = event.target.value;
    pinForm.reset();
    message.textContent = '';
    pinForm.elements.pin.focus();
  });

  el('add-employee').addEventListener('click', () => {
    if (!canManage()) return;
    staffForm.reset();
    el('staff-error').textContent = '';
    el('staff-dialog').showModal();
  });

  staffForm.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = staffForm.querySelector('[type=submit]');
    if (!canManage() || submit.disabled) return;
    const values = new FormData(staffForm);
    const name = values.get('employeeName').trim();
    const pin = values.get('employeePin');
    submit.disabled = true;
    try {
      if (!name) throw new Error('Enter an employee name.');
      if (!/^[0-9]{6}$/.test(pin) || pin !== values.get('employeeConfirm')) throw new Error('The two PINs do not match.');
      await editRoster(async roster => {
        if ([ownerProfile, ...roster].some(entry => entry.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error('This profile name is already in use.');
        const existing = [readProfile(owner), ...roster];
        const matches = await Promise.all(existing.map(async entry => await pinHash(pin, entry.salt) === entry.hash));
        if (matches.some(Boolean)) throw new Error('Use a PIN that another profile does not already use.');
        return [...roster, { id: newId(), name, ...await makePin(pin) }];
      });
      staffForm.reset();
      el('staff-dialog').close();
    } catch (error) { el('staff-error').textContent = t(error.message); }
    finally { submit.disabled = false; }
  });

  el('team-list').addEventListener('click', event => {
    const button = event.target.closest('[data-remove-employee]');
    if (!canManage() || !button) return;
    const employee = staffRoster().find(entry => entry.id === button.dataset.removeEmployee);
    if (!employee) return;
    pendingRemoval = employee.id;
    el('staff-remove-message').textContent = `${t('Remove employee')} ${employee.name}? ${t('Their recorded bills will remain.')}`;
    el('staff-remove-error').textContent = '';
    el('staff-remove-dialog').showModal();
  });

  removeForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!canManage() || !pendingRemoval) return;
    const target = pendingRemoval;
    try {
      await editRoster(roster => roster.filter(entry => entry.id !== target));
      localStorage.removeItem(attemptKey(target));
      el('staff-remove-dialog').close();
    } catch (error) { el('staff-remove-error').textContent = t(error.message); }
  });

  el('desktop-login-link').href = login;
  el('desktop-login-link').addEventListener('click', async event => {
    event.preventDefault();
    const browser = window.open('about:blank','_blank');
    if (!browser) { message.textContent='Allow the sign-in window, then try again.'; return; }
    browser.opener=null;
    try {
      browser.location.href=await startGooglePair();
      waitingForSignin=true;
      clearInterval(polling);
      polling=setInterval(()=>{if(document.visibilityState==='visible') checkSignin(false);},2500);
    } catch (error) { browser.close(); message.textContent=error.message; }
  });
  const resumeSignin = () => { if (waitingForSignin) checkSignin(false); };
  el('desktop-check').addEventListener('click', () => checkSignin());
  window.addEventListener('focus', resumeSignin);
  window.addEventListener('online', resumeSignin);
  document.addEventListener('visibilitychange', resumeSignin);
  function lock() {
    activeOperator = null;
    updateOperator(null);
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    document.documentElement.classList.add('desktop-locked');
    pinForm.reset();
    setStage('unlock');
  }
  el('desktop-lock').addEventListener('click', lock);
  window.addEventListener('storage', event => {
    if (event.key !== staffKey()) return;
    if (activeOperator?.role === 'employee' && !staffRoster().some(entry => entry.id === activeOperator.id)) lock();
    if (!el('desktop-profiles').hidden) renderProfiles();
    renderTeam();
  });
  try {
    owner = localStorage.getItem(ownerKey);
    profile = readProfile(owner);
    if (!owner || !seatFor(owner)) profile = null;
    setStage(profile ? 'unlock' : 'signin');
    if (!profile) checkSignin(false);
  } catch {
    setStage('signin');
    message.textContent = t('Allow browser storage to set up this counter.');
  }
}
