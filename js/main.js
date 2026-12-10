(function () {
  let account = null;
  let accountRevision = 0;
  let sessionChecked = false;
  let sessionRestore;

  function currentUser() { return account; }
  function setCurrentUser(user) {
    account = user;
    sessionChecked = true;
    accountRevision++;
  }

  // Old offline accounts were never synchronized. Keep their non-secret records
  // and retire the credentials and unsigned session from the browser.
  try {
    localStorage.removeItem('mw_session_user');
    const stored = localStorage.getItem('mw_users');
    if (stored) {
      let users;
      try { users = JSON.parse(stored); } catch { users = null; }
      if (Array.isArray(users)) {
        const profiles = users.filter(user => user && typeof user === 'object').map(({ password, password_hash, ...user }) => user);
        localStorage.setItem('mw_users', JSON.stringify(profiles));
      } else localStorage.removeItem('mw_users');
    }
  } catch { /* Browser storage may be disabled. */ }

  async function api(path, opts) {
    const res = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
    const data = await res.json();
    if (!res.ok) {
      const error = new Error(data.msg || 'Request failed. Please try again.');
      if (data.code === 'google_link_password_required') {
        error.code = data.code;
        error.email = data.email;
      }
      throw error;
    }
    return data;
  }

  async function readCustomerSession() {
    const requestSession = async () => {
      const data = await api('/api/users?action=session', {
        cache: 'no-store', signal: AbortSignal.timeout?.(4000),
      });
      if (!data.ok || !Object.hasOwn(data, 'user')) throw new Error('Could not check your sign-in. Try again.');
      return data.user;
    };
    try {
      return await requestSession();
    } catch {
      await new Promise(resolve => setTimeout(resolve, 300));
      return requestSession();
    }
  }

  async function accountAction(body) {
    try {
      const response = await api('/api/users', { method: 'POST', body: JSON.stringify(body) });
      if (!response.ok) return response;
      const user = body.action === 'google' ? await readCustomerSession() : response.user || null;
      if (body.action === 'google' && (!user || user.id !== response.user?.id)) {
        throw new Error('Your browser did not save your sign-in. Allow cookies for this site and try again.');
      }
      setCurrentUser(user);
      return { ...response, user };
    } catch (e) {
      return { ok: false, msg: e.message || 'Account services are temporarily unavailable.', code: e.code, email: e.email };
    }
  }

  function registerUser(name, email, password, phone) {
    return accountAction({ action: 'register', name, email, password, phone });
  }

  function loginUser(email, password) { return accountAction({ action: 'login', email, password }); }
  function logoutUser() { return accountAction({ action: 'logout' }); }

  async function addOrder(order) {
    const r = await api('/api/orders', { method: 'POST', body: JSON.stringify(order) });
    if (r.user) setCurrentUser(r.user);
    return r;
  }

  async function loadOrders() {
    try { return await api('/api/orders'); } catch (e) { return JSON.parse(localStorage.getItem('mw_orders') || '[]'); }
  }

  async function loadUsers() {
    return api('/api/users');
  }

  async function loadNewsletter() {
    try { return await api('/api/newsletter'); } catch (e) { return (JSON.parse(localStorage.getItem('mw_newsletter') || '[]')).map(e => ({ email: e })); }
  }

  function saveNewsletter(email) {
    return api('/api/newsletter', { method: 'POST', body: JSON.stringify({ email }) });
  }

  // UI
  const menuBtn = document.getElementById('menuBtn');
  const mobileMenu = document.getElementById('mobileMenu');
  if (menuBtn && mobileMenu) menuBtn.addEventListener('click', () => mobileMenu.classList.toggle('hidden'));

  const authModal = document.getElementById('authModal');
  const posSignin = document.getElementById('pos-signin');
  const desktopSignin = posSignin && new URLSearchParams(location.search).get('signin') === 'pos';
  const desktopGoogle = desktopSignin && new URLSearchParams(location.search).get('provider') === 'google';
  const desktopProof = desktopGoogle && /^[a-f0-9]{32}$/.test(location.hash.slice(1)) ? location.hash : '';
  function finishGoogleSignIn() {
    if (desktopProof) location.assign('/pos-native-link.html?setup=1' + desktopProof);
  }

  if (desktopSignin) posSignin.hidden = false;
  const desktopGoogleButton = document.getElementById('pos-signin-google');
  if (desktopGoogleButton) desktopGoogleButton.hidden = !desktopGoogle;
  desktopGoogleButton?.addEventListener('click', openAuth);
  function openAuth() {
    if (!authModal) return;
    authModal.classList.remove('hidden');
    showGoogle();
  }
  function closeAuth() { if (authModal) authModal.classList.add('hidden'); }
  const authOpenBtns = document.querySelectorAll('#authOpenBtn, .auth-open-btn');
  authOpenBtns.forEach(b => b.addEventListener('click', async () => {
    if (!sessionChecked) await restoreCustomerSession();
    if (!currentUser()) openAuth();
  }));
  const authClose = document.getElementById('authClose');
  if (authClose) authClose.addEventListener('click', closeAuth);
  if (authModal) authModal.addEventListener('click', e => { if (e.target.id === 'authModal') closeAuth(); });

  const googleTrigger = document.getElementById('loadGoogleSignIn');
  const googleButton = document.getElementById('googleSignInButton');
  const googleStatus = document.getElementById('googleSignInStatus');
  const connectGoogle = document.getElementById('connectGoogle');
  let googleScript;
  let googlePreparing = false;
  let googleReadyUntil = 0;
  let pendingGoogle = null;
  if (authModal && googleButton) {
    new MutationObserver(() => {
      if (!authModal.classList.contains('hidden') || !pendingGoogle) return;
      pendingGoogle = null;
      googleStatus.textContent = '';
    }).observe(authModal, { attributes: true, attributeFilter: ['class'] });
  }
  function loadGoogleScript() {
    if (window.google?.accounts?.id) return Promise.resolve();
    googleScript ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = resolve;
      script.onerror = () => { googleScript = null; script.remove(); reject(new Error('Google Sign-In could not load.')); };
      document.head.append(script);
    });
    return googleScript;
  }
  async function showGoogle() {
    if (!googleTrigger || googlePreparing || pendingGoogle) return;
    if (googleButton.childElementCount && Date.now() < googleReadyUntil) return;
    googlePreparing = true;
    googleButton.replaceChildren();
    googleTrigger.classList.add('hidden');
    googleTrigger.disabled = true;
    googleStatus.textContent = 'Loading Google Sign-In…';
    try {
      const [config] = await Promise.all([api('/api/users', {
        method: 'POST', body: JSON.stringify({ action: 'google-start' }),
      }), loadGoogleScript()]);
      if (authModal.classList.contains('hidden')) return;
      window.google.accounts.id.initialize({
        client_id: config.clientId, nonce: config.nonce, ux_mode: 'popup',
        callback: async ({ credential }) => {
          googleReadyUntil = 0;
          googleStatus.textContent = 'Verifying your Google account…';
          const result = await accountAction({ action: 'google', credential });
          if (result.ok) { closeAuth(); updateAuthUI(); finishGoogleSignIn(); }
          else if (!authModal.classList.contains('hidden')) {
            googleStatus.textContent = result.msg;
            googleButton.replaceChildren();
            if (result.code === 'google_link_password_required' && loginForm && result.email) {
              pendingGoogle = { credential, email: result.email };
              loginTab.click();
              loginForm.elements.email.value = result.email;
              loginForm.elements.password.focus();
            } else {
              googleTrigger.classList.remove('hidden');
            }
          }
        },
      });
      googleButton.replaceChildren();
      window.google.accounts.id.renderButton(googleButton, {
        theme: 'outline', text: 'continue_with', size: 'large', shape: 'pill', logo_alignment: 'left',
        width: Math.min(400, Math.floor(googleButton.getBoundingClientRect().width)),
      });
      googleReadyUntil = Date.now() + 270000;
      googleStatus.textContent = '';
      googleTrigger.classList.add('hidden');
    } catch (error) {
      googleStatus.textContent = error.message || 'Google Sign-In is temporarily unavailable.';
      googleTrigger.classList.remove('hidden');
    } finally {
      googlePreparing = false;
      googleTrigger.disabled = false;
    }
  }
  googleTrigger?.addEventListener('click', showGoogle);
  connectGoogle?.addEventListener('click', openAuth);

  const loginTab = document.getElementById('loginTab');
  const registerTab = document.getElementById('registerTab');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  if (loginTab) loginTab.addEventListener('click', () => { loginTab.classList.add('bg-blue-600'); registerTab.classList.remove('bg-blue-600'); loginForm.classList.remove('hidden'); registerForm.classList.add('hidden'); });
  if (registerTab) registerTab.addEventListener('click', () => { registerTab.classList.add('bg-blue-600'); loginTab.classList.remove('bg-blue-600'); registerForm.classList.remove('hidden'); loginForm.classList.add('hidden'); });

  if (loginForm) loginForm.addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const submit = f.querySelector('[type="submit"]');
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    const email = f.email.value.trim();
    if (pendingGoogle && email.toLowerCase() !== pendingGoogle.email.toLowerCase()) {
      pendingGoogle = null;
      googleStatus.textContent = '';
      googleTrigger.classList.remove('hidden');
    }
    const link = pendingGoogle;
    const r = await loginUser(email, f.password.value);
    f.password.value = '';
    if (r.ok && link && pendingGoogle === link) {
      pendingGoogle = null;
      googleStatus.textContent = 'Connecting Google to your ASM account…';
      const result = await accountAction({ action: 'google', credential: link.credential });
      updateAuthUI();
      if (result.ok) { closeAuth(); finishGoogleSignIn(); }
      else {
        googleStatus.textContent = 'Signed in successfully. Google link did not finish. ' + result.msg;
        googleTrigger.classList.remove('hidden');
      }
    } else if (r.ok) {
      closeAuth();
      updateAuthUI();
      if (!desktopSignin) alert('Welcome ' + r.user.name);
    } else if (link) {
      googleStatus.textContent = r.msg;
      f.elements.password.focus();
    } else alert(r.msg);
    if (submit) submit.disabled = false;
  });
  if (registerForm) registerForm.addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const submit = f.querySelector('[type="submit"]');
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    const r = await registerUser(f.elements.name.value.trim(), f.elements.email.value.trim(), f.elements.password.value, f.elements.phone.value.trim());
    if (submit) submit.disabled = false;
    f.elements.password.value = '';
    if (r.ok) { closeAuth(); updateAuthUI(); if (!desktopSignin) alert('Account created. Your referral code: ' + r.user.referralCode); }
    else alert(r.msg);
  });
  const skipLoginBtn = document.getElementById('skipLoginBtn');
  if (skipLoginBtn) skipLoginBtn.addEventListener('click', () => { closeAuth(); alert('Continuing as guest'); });

  document.querySelectorAll('#logoutBtn, .logout-btn').forEach(logoutBtn => {
    logoutBtn.addEventListener('click', async () => {
      if (logoutBtn.disabled) return;
      logoutBtn.disabled = true;
      const result = await logoutUser();
      logoutBtn.disabled = false;
      if (result.ok) updateAuthUI();
      else alert(result.msg);
    });
  });

  function updateAuthUI() {
    const u = currentUser();
    if (desktopSignin) document.getElementById('pos-signin-message').textContent = desktopGoogle
      ? 'Use the Google account for your trial. You’ll return to the desktop activation page after signing in.'
      : u ? 'Signed in. Return to the ASMs POS window to continue.'
        : 'Sign in with your ASM email or use Continue with Google.';
    const checking = !sessionChecked && Boolean(sessionRestore);
    document.getElementById('accountChecking')?.classList.toggle('hidden', !checking);
    connectGoogle?.classList.toggle('hidden', !u);
    const codeField = document.getElementById('refCode');
    const copyButton = document.getElementById('copyRef');
    if (codeField) {
      codeField.value = u?.referralCode || '';
      codeField.placeholder = checking ? 'Checking sign-in…' : 'Sign in for your code';
    }
    if (copyButton) copyButton.disabled = !u?.referralCode;
    const openBtns = document.querySelectorAll('#authOpenBtn, .auth-open-btn');
    const lbs = document.querySelectorAll('#logoutBtn, .logout-btn');
    const userInfo = document.getElementById('userInfo');
    if (u) {
      openBtns.forEach(b => b.classList.add('hidden'));
      lbs.forEach(b => b.classList.remove('hidden'));
      if (userInfo) { userInfo.classList.remove('hidden'); userInfo.textContent = u.name + ' (Credits: ₹' + (u.credits||0) + ', Code: ' + u.referralCode + ')'; }
    } else {
      openBtns.forEach(b => b.classList.toggle('hidden', checking || (desktopGoogle && b.id === 'pos-signin-default')));
      lbs.forEach(b => b.classList.add('hidden'));
      if (userInfo) userInfo.classList.add('hidden');
    }
  }
  function restoreCustomerSession() {
    if (sessionRestore) return sessionRestore;
    const revision = accountRevision;
    sessionRestore = readCustomerSession().then(user => {
      if (revision === accountRevision) setCurrentUser(user);
    }).catch(() => {
      // A failed request says nothing about whether the session is valid.
    }).finally(() => {
      sessionRestore = null;
      updateAuthUI();
    });
    updateAuthUI();
    return sessionRestore;
  }

  if (authModal || document.getElementById('refCode') || document.querySelector('.plan-card')) {
    restoreCustomerSession().then(() => {
      if (desktopGoogle || (desktopSignin && !currentUser())) openAuth();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) restoreCustomerSession();
    });
    window.addEventListener('online', restoreCustomerSession);
  } else {
    updateAuthUI();
  }

  const referralParam = new URLSearchParams(location.search).get('ref')?.trim().toUpperCase() || '';
  const referralCode = /^REF-[A-Z0-9]{1,30}$/.test(referralParam) ? referralParam : '';
  if (referralCode) {
    document.querySelectorAll('a[href="pricing.html"], a[href="/pricing.html"]').forEach((link) => {
      const target = new URL(link.getAttribute('href'), location.href);
      target.searchParams.set('ref', referralCode);
      link.href = target.href;
    });
  }
  const referralStatus = document.getElementById('referralStatus');
  const codeInput = document.getElementById('refCode');
  document.getElementById('copyRef')?.addEventListener('click', async () => {
    if (!codeInput?.value) return;
    const link = new URL('/pricing.html', location.origin);
    link.searchParams.set('ref', codeInput.value);
    try {
      await navigator.clipboard.writeText(link.href);
      referralStatus.textContent = 'Referral link copied.';
    } catch {
      codeInput.select();
      referralStatus.textContent = 'Copy your code from the field above.';
    }
  });

  // Pricing
  let pendingOrder = null;
  const orderModal = document.getElementById('orderModal');
  const orderForm = document.getElementById('orderDetailsForm');

  document.querySelectorAll('.plan-card').forEach(card => {
    const base = parseInt(card.dataset.base, 10);
    const totalEl = card.querySelector('.total');
    const addons = card.querySelectorAll('.addon');
    const btn = card.querySelector('.order-btn');
    if (!totalEl) return;
    function updateTotal() {
      let extra = 0;
      addons.forEach(cb => { if (cb.checked) extra += parseInt(cb.dataset.price, 10); });
      totalEl.textContent = '₹' + (base + extra).toLocaleString('en-IN');
      recalcOrderTotal();
    }
    addons.forEach(cb => cb.addEventListener('change', updateTotal));
    if (btn) {
      btn.addEventListener('click', () => {
        if (orderSending) return;
        const selected = Array.from(addons).filter(cb => cb.checked).map(cb => cb.parentElement.textContent.trim());
        pendingOrder = { plan: card.dataset.plan, addons: selected, baseTotal: totalEl.textContent, discount: 0, referrerId: null, coupon: '' };
        if (orderModal) {
          if (couponInput) couponInput.value = referralCode;
          orderModal.classList.remove('hidden');
          const uf = document.getElementById('userInfo');
          const u = currentUser();
          if (uf) {
            if (u) { uf.classList.remove('hidden'); uf.textContent = 'Logged in as ' + u.name; }
            else uf.classList.add('hidden');
          }
          recalcOrderTotal();
        } else {
          const name = prompt('Enter your Full Name:');
          const phone = prompt('Enter your Phone Number:');
          if (name && phone) saveOrderFromModal(name, phone);
        }
      });
    }
  });

  const couponInput = document.getElementById('couponInput');
  const applyCouponBtn = document.getElementById('applyCouponBtn');
  const orderTotalDisplay = document.getElementById('orderTotalDisplay');
  const discountDisplay = document.getElementById('discountDisplay');

  const quoteStatus = document.getElementById('couponStatus');
  const submitOrder = orderForm?.querySelector('[type="submit"]');
  let quoteRevision = 0;
  let orderSending = false;
  const money = (value) => '₹' + Number(value).toLocaleString('en-IN');

  function recalcOrderTotal() {
    quoteRevision++;
    if (!pendingOrder || !orderTotalDisplay) return;
    discountDisplay.textContent = 'Discount: ₹0';
    orderTotalDisplay.textContent = 'Total: ' + pendingOrder.baseTotal;
    if (quoteStatus) quoteStatus.textContent = couponInput?.value.trim() ? 'Apply the code to check your discount.' : '';
  }

  function orderPayload(name, phone) {
    return {
      type: 'Plan Order', plan: pendingOrder.plan, addons: pendingOrder.addons,
      name, phone, coupon: couponInput?.value.trim() || ''
    };
  }

  applyCouponBtn?.addEventListener('click', async () => {
    if (!pendingOrder || !quoteStatus) return;
    const revision = ++quoteRevision;
    quoteStatus.textContent = 'Checking code…';
    try {
      const r = await api('/api/orders', {
        method: 'POST', body: JSON.stringify({
          ...orderPayload('', orderForm.elements.phone.value), action: 'quote'
        })
      });
      if (revision !== quoteRevision) return;
      discountDisplay.textContent = 'Discount: ' + money(r.discount);
      orderTotalDisplay.textContent = 'Total: ' + money(r.total);
      quoteStatus.textContent = r.discount > 0 ? money(r.discount) + ' off applied.' : 'No discount applied.';
    } catch (e) {
      if (revision !== quoteRevision) return;
      discountDisplay.textContent = 'Discount: ₹0';
      orderTotalDisplay.textContent = 'Total: ' + (pendingOrder?.baseTotal || '₹0');
      quoteStatus.textContent = e.message;
    }
  });
  couponInput?.addEventListener('input', recalcOrderTotal);
  orderForm?.elements.phone?.addEventListener('input', recalcOrderTotal);

  async function saveOrderFromModal(name, phone) {
    if (!pendingOrder || orderSending) return false;
    orderSending = true;
    if (submitOrder) submitOrder.disabled = true;
    if (quoteStatus) quoteStatus.textContent = 'Saving your order…';
    try {
      const r = await addOrder(orderPayload(name, phone));
      if (!r.ok) throw new Error(r.msg || 'Could not save your order.');
      updateAuthUI();
      showPopup(`Order saved.<br/>Total: ${r.total}<br/>Discount: ${money(r.discount)}`);
      pendingOrder = null;
      return true;
    } catch (e) {
      if (quoteStatus) quoteStatus.textContent = e.message;
      return false;
    } finally {
      orderSending = false;
      if (submitOrder) submitOrder.disabled = false;
    }
  }

  if (orderForm) {
    orderForm.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      if (await saveOrderFromModal(f.elements.name.value.trim(), f.elements.phone.value.trim())) {
        orderForm.reset();
        orderModal?.classList.add('hidden');
      }
    });
  }
  const orderClose = document.getElementById('orderModalClose');
  if (orderClose) orderClose.addEventListener('click', () => { if (orderSending) return; if (orderModal) orderModal.classList.add('hidden'); pendingOrder = null; });
  if (orderModal) orderModal.addEventListener('click', e => { if (!orderSending && e.target.id === 'orderModal') { orderModal.classList.add('hidden'); pendingOrder = null; } });

  const skipOrderLogin = document.getElementById('skipOrderLogin');
  if (skipOrderLogin) skipOrderLogin.addEventListener('click', async () => {
    if (orderSending) return;
    const name = prompt('Enter your Full Name (guest):');
    const phone = prompt('Enter your Phone Number:');
    if (name && phone && await saveOrderFromModal(name.trim(), phone.trim())) orderModal?.classList.add('hidden');
  });

  // Contact form
  const form = document.getElementById('consultForm');
  if (form) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      try {
        await addOrder({ type: 'Consultation', name: f.elements.name.value.trim(), phone: f.elements.phone.value.trim(), business: f.elements.business.value.trim(), plan: f.elements.plan.value });
        showPopup('Thank you. Your consultation request has been received.');
        f.reset();
      } catch (error) {
        alert(error.message);
      }
    });
  }

  // Newsletter
  const nf = document.getElementById('newsletterForm');
  if (nf) nf.addEventListener('submit', async e => {
    e.preventDefault();
    const email = nf.elements.email.value.trim();
    const submit = nf.querySelector('[type="submit"]');
    const status = document.getElementById('newsletter-status');
    const report = message => { if (status) status.textContent = message; else alert(message); };
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    try {
      const result = await saveNewsletter(email);
      if (!result.ok) throw new Error(result.msg || 'Could not subscribe. Please try again.');
      report('You’re subscribed.');
      nf.reset();
    } catch (error) {
      report(error.message || 'Could not subscribe. Please try again.');
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  window.showPopup = function (msg) {
    const el = document.getElementById('popupMsg');
    if (el) el.innerHTML = msg;
    const p = document.getElementById('popup');
    if (p) p.classList.remove('hidden');
  };
  const close = document.getElementById('popupClose');
  if (close) close.addEventListener('click', () => document.getElementById('popup').classList.add('hidden'));
  const popup = document.getElementById('popup');
  if (popup) popup.addEventListener('click', e => { if (e.target.id === 'popup') popup.classList.add('hidden'); });

  // Expose for admin page
  window.MW = { loadOrders, loadUsers, loadNewsletter, api };
})();
