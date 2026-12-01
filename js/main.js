(function () {
  const SESSION_KEY = 'mw_session_user';

  function currentUser() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { return null; }
  }
  function setCurrentUser(u) { if (u) localStorage.setItem(SESSION_KEY, JSON.stringify(u)); else localStorage.removeItem(SESSION_KEY); }

  async function api(path, opts) {
    const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}));
    const data = await res.json();
    if (!res.ok) throw new Error(data.msg || 'Request failed. Please try again.');
    return data;
  }

  async function registerUser(name, email, password, phone) {
    try {
      const r = await api('/api/users', { method: 'POST', body: JSON.stringify({ action: 'register', name, email, password, phone }) });
      if (r.ok) { setCurrentUser(r.user); return r; }
      return r;
    } catch (e) {
      // fallback localStorage
      const users = JSON.parse(localStorage.getItem('mw_users') || '[]');
      if (users.find(u => u.email === email)) return { ok: false, msg: 'Email already registered' };
      const u = { id: Date.now() + '-' + Math.random().toString(36).slice(2,6), name, email, password, phone, referralCode: 'REF-' + Math.random().toString(36).slice(2,8).toUpperCase(), credits: 0, orders: 0 };
      users.push(u); localStorage.setItem('mw_users', JSON.stringify(users)); setCurrentUser(u);
      return { ok: true, user: u };
    }
  }

  async function loginUser(email, password) {
    try {
      const r = await api('/api/users', { method: 'POST', body: JSON.stringify({ action: 'login', email, password }) });
      if (r.ok) { setCurrentUser(r.user); return r; }
      return r;
    } catch (e) {
      const users = JSON.parse(localStorage.getItem('mw_users') || '[]');
      const u = users.find(x => x.email === email && x.password === password);
      if (!u) return { ok: false, msg: 'Invalid credentials' };
      setCurrentUser(u); return { ok: true, user: u };
    }
  }

  function logoutUser() { setCurrentUser(null); }

  async function addOrder(order) {
    const u = currentUser();
    const payload = Object.assign({}, order, { userId: u ? u.id : null });
    try {
      const r = await api('/api/orders', { method: 'POST', body: JSON.stringify(payload) });
      if (r.user) setCurrentUser(r.user);
      return r;
    } catch (e) {
      if (order.type === 'Plan Order') throw e;
      const list = JSON.parse(localStorage.getItem('mw_orders') || '[]');
      const o = Object.assign({}, order, { id: Date.now() + '-' + Math.random().toString(36).slice(2,7), date: new Date().toLocaleString(), status: 'New' });
      list.unshift(o); localStorage.setItem('mw_orders', JSON.stringify(list));
      return { ok: true, id: o.id };
    }
  }

  async function loadOrders() {
    try { return await api('/api/orders'); } catch (e) { return JSON.parse(localStorage.getItem('mw_orders') || '[]'); }
  }

  async function loadUsers() {
    try { return await api('/api/users'); } catch (e) { return JSON.parse(localStorage.getItem('mw_users') || '[]'); }
  }

  async function loadNewsletter() {
    try { return await api('/api/newsletter'); } catch (e) { return (JSON.parse(localStorage.getItem('mw_newsletter') || '[]')).map(e => ({ email: e })); }
  }

  async function saveNewsletter(email) {
    try { await api('/api/newsletter', { method: 'POST', body: JSON.stringify({ email }) }); }
    catch (e) {
      const list = JSON.parse(localStorage.getItem('mw_newsletter') || '[]');
      if (!list.includes(email)) list.push(email);
      localStorage.setItem('mw_newsletter', JSON.stringify(list));
    }
  }

  // UI
  const menuBtn = document.getElementById('menuBtn');
  const mobileMenu = document.getElementById('mobileMenu');
  if (menuBtn && mobileMenu) menuBtn.addEventListener('click', () => mobileMenu.classList.toggle('hidden'));

  const authModal = document.getElementById('authModal');
  function openAuth() { if (authModal) authModal.classList.remove('hidden'); }
  function closeAuth() { if (authModal) authModal.classList.add('hidden'); }
  const authOpenBtns = document.querySelectorAll('#authOpenBtn, .auth-open-btn');
  authOpenBtns.forEach(b => b.addEventListener('click', openAuth));
  const authClose = document.getElementById('authClose');
  if (authClose) authClose.addEventListener('click', closeAuth);
  if (authModal) authModal.addEventListener('click', e => { if (e.target.id === 'authModal') closeAuth(); });

  const loginTab = document.getElementById('loginTab');
  const registerTab = document.getElementById('registerTab');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  if (loginTab) loginTab.addEventListener('click', () => { loginTab.classList.add('bg-blue-600'); registerTab.classList.remove('bg-blue-600'); loginForm.classList.remove('hidden'); registerForm.classList.add('hidden'); });
  if (registerTab) registerTab.addEventListener('click', () => { registerTab.classList.add('bg-blue-600'); loginTab.classList.remove('bg-blue-600'); registerForm.classList.remove('hidden'); loginForm.classList.add('hidden'); });

  if (loginForm) loginForm.addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const r = await loginUser(f.email.value.trim(), f.password.value);
    if (r.ok) { closeAuth(); updateAuthUI(); alert('Welcome ' + r.user.name); }
    else alert(r.msg);
  });
  if (registerForm) registerForm.addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const r = await registerUser(f.name.value.trim(), f.email.value.trim(), f.password.value, f.phone.value.trim());
    if (r.ok) { closeAuth(); updateAuthUI(); alert('Account created. Your referral code: ' + r.user.referralCode); }
    else alert(r.msg);
  });
  const skipLoginBtn = document.getElementById('skipLoginBtn');
  if (skipLoginBtn) skipLoginBtn.addEventListener('click', () => { closeAuth(); alert('Continuing as guest'); });

  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', () => { logoutUser(); updateAuthUI(); });

  function updateAuthUI() {
    const u = currentUser();
    const codeField = document.getElementById('refCode');
    const copyButton = document.getElementById('copyRef');
    if (codeField) codeField.value = u?.referralCode || '';
    if (copyButton) copyButton.disabled = !u?.referralCode;
    document.getElementById('refSignIn')?.classList.toggle('hidden', Boolean(u));
    const openBtns = document.querySelectorAll('#authOpenBtn, .auth-open-btn');
    const lbs = document.querySelectorAll('#logoutBtn, .logout-btn');
    const userInfo = document.getElementById('userInfo');
    if (u) {
      openBtns.forEach(b => b.classList.add('hidden'));
      lbs.forEach(b => b.classList.remove('hidden'));
      if (userInfo) { userInfo.classList.remove('hidden'); userInfo.textContent = u.name + ' (Credits: ₹' + (u.credits||0) + ', Code: ' + u.referralCode + ')'; }
    } else {
      openBtns.forEach(b => b.classList.remove('hidden'));
      lbs.forEach(b => b.classList.add('hidden'));
      if (userInfo) userInfo.classList.add('hidden');
    }
  }
  updateAuthUI();

  const referralParam = new URLSearchParams(location.search).get('ref')?.trim().toUpperCase() || '';
  const referralCode = /^REF-[A-Z0-9]{1,30}$/.test(referralParam) ? referralParam : '';
  if (referralCode) {
    document.querySelectorAll('a[href="pricing.html"]').forEach((link) => {
      link.href = 'pricing.html?ref=' + encodeURIComponent(referralCode);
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
          ...orderPayload('', orderForm.elements.phone.value), action: 'quote', userId: currentUser()?.id || null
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
      await addOrder({ type: 'Consultation', name: f.name.value.trim(), phone: f.phone.value.trim(), business: f.business.value.trim(), plan: f.plan.value });
      showPopup(`Thank you ${f.name.value.trim()}!<br/>We'll call you at ${f.phone.value.trim()} shortly.<br/>Business: ${f.business.value.trim()}<br/>Plan: ${f.plan.value}<br/><span class="text-emerald-400">Saved to database.</span>`);
      f.reset();
    });
  }

  // Newsletter
  const nf = document.getElementById('newsletterForm');
  if (nf) nf.addEventListener('submit', async e => {
    e.preventDefault();
    const email = e.target.email.value.trim();
    await saveNewsletter(email);
    alert('Subscribed: ' + email);
    e.target.reset();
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
