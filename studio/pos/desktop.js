import { backupEndpoint } from './cloud.js';
import { t } from './language.js';

const ownerKey = 'asm-counter-desktop-owner';
const profiles = 'asm-counter-desktop-pin:';
const iterations = 160000;
const login = 'https://www.asmtechnologies.in/?signin=pos';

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

export async function enterFullscreen() {
  if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
    try { await document.documentElement.requestFullscreen(); } catch { /* The counter stays usable in the app window. */ }
  }
}

export function setupDesktop(el, startCounter) {
  const pinForm = el('desktop-pin-form');
  const businessForm = el('desktop-business-form');
  const message = el('desktop-message');
  let owner, profile, busy = false, started = false, polling, waitingForSignin = false;

  function setStage(stage) {
    const titles = { signin: 'Sign in to your counter', create: 'Create your 6-digit PIN', unlock: 'Enter your 6-digit PIN', business: 'Set up your business' };
    const descriptions = {
      signin: 'Use your ASM account in your browser. Return here after signing in.',
      create: 'Use this PIN to unlock billing on this PC, including when you are offline.',
      unlock: 'Use the PIN you created for this counter.',
      business: 'Choose the category that matches your counter. Your first catalog starts empty.',
    };
    el('desktop-title').textContent = t(titles[stage]);
    el('desktop-help').textContent = t(descriptions[stage]);
    el('desktop-signin').hidden = stage !== 'signin';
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
    if (busy || profile) return;
    if (!navigator.onLine) { if (showStatus) message.textContent = t('Go online for the first sign-in.'); return; }
    busy = true;
    el('desktop-check').disabled = true;
    if (showStatus) message.textContent = t('Checking ASM sign-in…');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(`${backupEndpoint}?action=desktop-session`, { cache: 'no-store', credentials: 'include', signal: controller.signal });
      if (response.status === 401) {
        if (showStatus) message.textContent = t('Complete sign-in in your browser, then return here.');
        return;
      }
      const data = await response.json();
      if (!response.ok || !data.ok || typeof data.owner !== 'string' || !data.owner) throw new Error('Could not check sign-in.');
      owner = data.owner;
      profile = readProfile(owner);
      waitingForSignin = false;
      clearInterval(polling);
      if (profile) localStorage.setItem(ownerKey, owner);
      setStage(profile ? 'unlock' : 'create');
    } catch {
      if (showStatus) message.textContent = t('Could not check sign-in. Try again when online.');
    } finally {
      busy = false;
      clearTimeout(timeout);
      el('desktop-check').disabled = false;
    }
  }

  async function openCounter(business) {
    if (!started) {
      await startCounter(owner, business);
      started = true;
    }
    document.documentElement.classList.remove('desktop-locked');
    await enterFullscreen();
    el('page-title').focus();
  }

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
        const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
        profile = { salt, hash: await pinHash(pin, salt), failures: 0, blockedUntil: 0, configured: false };
        saveProfile();
        pinForm.reset();
        setStage('business');
        return;
      }
      if (profile.blockedUntil > Date.now()) {
        message.textContent = t('Too many PIN attempts. Wait 30 seconds and try again.');
        return;
      }
      if (await pinHash(pin, profile.salt) !== profile.hash) {
        profile.failures += 1;
        if (profile.failures >= 5) { profile.blockedUntil = Date.now() + 30000; profile.failures = 0; }
        saveProfile();
        message.textContent = t('Incorrect PIN. Try again.');
        pinForm.elements.pin.select();
        return;
      }
      profile.failures = 0;
      profile.blockedUntil = 0;
      saveProfile();
      pinForm.reset();
      if (profile.configured) await openCounter();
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
      await openCounter({ name, kind, address: fields.get('address').trim(), phone: fields.get('phone').trim() });
      profile.configured = true;
      saveProfile();
      businessForm.reset();
    } catch {
      message.textContent = t('Could not save the business details. Try again.');
    } finally { busy = false; }
  });

  el('desktop-login-link').href = login;
  el('desktop-login-link').addEventListener('click', () => {
    waitingForSignin = true;
    clearInterval(polling);
    polling = setInterval(() => { if (document.visibilityState === 'visible') checkSignin(false); }, 2500);
  });
  const resumeSignin = () => { if (waitingForSignin) checkSignin(false); };
  el('desktop-check').addEventListener('click', () => checkSignin());
  window.addEventListener('focus', resumeSignin);
  window.addEventListener('online', resumeSignin);
  document.addEventListener('visibilitychange', resumeSignin);
  el('desktop-lock').addEventListener('click', () => {
    document.documentElement.classList.add('desktop-locked');
    pinForm.reset();
    setStage('unlock');
  });
  try {
    owner = localStorage.getItem(ownerKey);
    profile = readProfile(owner);
    setStage(profile ? 'unlock' : 'signin');
    if (!profile) checkSignin(false);
  } catch {
    setStage('signin');
    message.textContent = t('Allow browser storage to set up this counter.');
  }
}
