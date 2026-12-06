(function () {
  const overlays = [...document.querySelectorAll('.business-overlay')];
  if (!overlays.length) return;

  const background = [...document.querySelectorAll('body > main, body > header, body > footer, .business-skip')];
  const focusable = 'a[href], button, input, select, textarea, iframe, [tabindex]';
  const closeButtons = {
    authModal: 'authClose',
    orderModal: 'orderModalClose',
    popup: 'popupClose'
  };
  let activeOverlay;
  let returnFocus;

  function controls(overlay) {
    return [...overlay.querySelectorAll(focusable)]
      .filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
  }

  function sync() {
    const visible = overlays.findLast(overlay => !overlay.classList.contains('hidden'));
    if (visible === activeOverlay) return;
    if (visible && !activeOverlay) returnFocus = document.activeElement;
    activeOverlay = visible;
    document.documentElement.classList.toggle('pricing-dialog-open', Boolean(visible));
    background.forEach(node => { node.inert = Boolean(visible); });
    if (visible) {
      (visible.querySelector('input:not([type="checkbox"])') || controls(visible)[0])?.focus();
    } else {
      const focusTarget = returnFocus?.getClientRects().length ? returnFocus : document.querySelector('.asm-brand');
      focusTarget?.focus();
    }
  }

  const observer = new MutationObserver(sync);
  overlays.forEach(overlay => observer.observe(overlay, { attributes: true, attributeFilter: ['class'] }));

  document.addEventListener('keydown', event => {
    if (!activeOverlay) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      document.getElementById(closeButtons[activeOverlay.id])?.click();
    }
    if (event.key !== 'Tab') return;
    const targets = controls(activeOverlay);
    const first = targets[0];
    const last = targets.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  });

  const loginTab = document.getElementById('loginTab');
  const registerTab = document.getElementById('registerTab');
  function syncTabs() {
    loginTab?.setAttribute('aria-pressed', String(!document.getElementById('loginForm').classList.contains('hidden')));
    registerTab?.setAttribute('aria-pressed', String(!document.getElementById('registerForm').classList.contains('hidden')));
  }
  loginTab?.addEventListener('click', syncTabs);
  registerTab?.addEventListener('click', syncTabs);
  syncTabs();
})();
