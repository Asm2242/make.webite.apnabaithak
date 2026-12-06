const preferenceKey = 'asm-analytics-preference-v1';
const sessionKey = 'asm-analytics-session-v1';
const sourceKey = 'asm-analytics-campaign-v1';
const fields = ['source', 'medium', 'campaign', 'content', 'term'];
const campaignValue = /^[\p{L}\p{N}._ ()\-]{1,80}$/u;
let inMemory = {};
let visited = false;

function read(storage, key) {
  try { return window[storage].getItem(key); } catch { return null; }
}

function write(storage, key, value) {
  try {
    if (value === null) window[storage].removeItem(key);
    else window[storage].setItem(key, value);
  } catch { /* The preference still works for the current page. */ }
}

export function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function currentPreference() {
  return inMemory.preference || read('localStorage', preferenceKey);
}

function identifySession() {
  if (currentPreference() !== 'on') return null;
  let session = read('sessionStorage', sessionKey) || inMemory.session;
  if (!session) {
    session = makeId();
    write('sessionStorage', sessionKey, session);
  }
  inMemory.session = session;
  return session;
}

function currentCampaign() {
  const url = new URLSearchParams(location.search);
  const input = {};
  for (const field of fields) {
    const value = (url.get('utm_' + field) || '').trim();
    if (campaignValue.test(value)) input[field] = value;
  }
  if (Object.keys(input).length) {
    write('sessionStorage', sourceKey, JSON.stringify(input));
    return input;
  }
  try { return JSON.parse(read('sessionStorage', sourceKey)) || {}; } catch { return {}; }
}

export function analyticsAttribution() {
  const session = identifySession();
  return session ? { consent: true, session, campaign: currentCampaign() } : undefined;
}

function classifyPage(page) {
  if (/^\/(portfolio|work|projects|studio)(\/|\.html|$)/.test(page)) return 'portfolio';
  if (/^\/pricing/.test(page)) return 'pricing';
  if (/^\/services?(\/|\.html|$)/.test(page)) return 'services';
  if (/^\/contact/.test(page)) return 'contact';
  if (/^\/about/.test(page)) return 'about';
  return 'home';
}

export function track(event, label) {
  const consent = analyticsAttribution();
  if (!consent) return;
  const page = location.pathname;
  const payload = { id: makeId(), event, label, page, group: classifyPage(page), ...consent };
  fetch('/api/analytics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => { /* A page action does not depend on analytics. */ });
}

function trackPage() {
  if (visited || currentPreference() !== 'on') return;
  visited = true;
  track('visit');
  const group = classifyPage(location.pathname);
  if (group === 'portfolio') track('portfolio_view');
  if (group === 'pricing') track('pricing_view');
}

function setPreference(choice) {
  inMemory.preference = choice;
  write('localStorage', preferenceKey, choice);
  if (choice === 'off') {
    inMemory.session = undefined;
    write('sessionStorage', sessionKey, null);
    write('sessionStorage', sourceKey, null);
    visited = false;
  } else {
    trackPage();
  }
}

export function setupAnalytics() {
  if (document.querySelector('#analytics-preferences')) return;
  const footer = document.querySelector('footer');
  if (!footer) return;
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/js/analytics.css';
  document.head.append(style);
  const preferenceButton = document.createElement('button');
  preferenceButton.type = 'button';
  preferenceButton.className = 'asm-analytics-open';
  preferenceButton.textContent = 'Analytics preferences';
  preferenceButton.setAttribute('aria-haspopup', 'dialog');
  footer.append(preferenceButton);

  const dialog = document.createElement('dialog');
  dialog.id = 'analytics-preferences';
  dialog.className = 'asm-analytics-dialog';
  dialog.setAttribute('aria-labelledby', 'analytics-title');
  dialog.innerHTML = `<h2 id="analytics-title">Analytics preferences</h2>
    <p>Optional analytics measure page visits and enquiry conversions. They use a session identifier and may include campaign tags from the URL.</p>
    <p class="asm-analytics-state" role="status"></p>
    <div class="actions">
      <button class="button button-primary" type="button" data-analytics-choice="on">Allow analytics</button>
      <button class="button button-ghost" type="button" data-analytics-choice="off">Keep analytics off</button>
    </div>
    <a href="/privacy.html">Read the privacy policy</a>`;
  document.body.append(dialog);
  const state = dialog.querySelector('.asm-analytics-state');
  preferenceButton.addEventListener('click', () => {
    state.textContent = currentPreference() === 'on' ? 'Analytics are on.' : 'Analytics are off.';
    dialog.showModal();
  });
  dialog.addEventListener('click', event => {
    const choice = event.target.closest('[data-analytics-choice]')?.dataset.analyticsChoice;
    if (!choice) return;
    setPreference(choice);
    dialog.close();
  });
  dialog.addEventListener('close', () => preferenceButton.focus());
  document.addEventListener('click', event => {
    const target = event.target.closest('[data-asm-track]');
    const label = target?.dataset.asmTrack;
    if (label) track('cta_click', label);
  });
  trackPage();
}

if (!location.pathname.startsWith('/admin')) setupAnalytics();
