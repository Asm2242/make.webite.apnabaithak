const chooser = document.querySelector('[data-service-chooser]');
if (chooser) {
  const nav = chooser.querySelector('nav');
  const links = [...nav.querySelectorAll('a')];
  const panels = links.map(link => document.getElementById(link.getAttribute('aria-controls')));
  const midpoint = Math.floor(links.length / 2);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const shifts = new Map();

  let active = -1;

  function select(index, animate = false) {
    if (index === active) return;
    active = index;
    const previous = animate && !motion.matches && typeof links[0].animate === 'function' ? links.map(link => link.getBoundingClientRect()) : [];
    links.forEach((link, i) => {
      shifts.get(link)?.cancel();
      const position = (i - index + midpoint + links.length) % links.length;
      link.style.setProperty('--service-column', position + 1);
      link.dataset.distance = Math.abs(position - midpoint);
      if (i === index) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
      panels[i].hidden = i !== index;
    });
    previous.forEach((rect, i) => {
      const link = links[i];
      const offset = rect.left - link.getBoundingClientRect().left;
      if (Math.abs(offset) < 1) return;
      shifts.set(link, link.animate([
        { transform: `translateX(${offset}px)` },
        { transform: 'translateX(0)' },
      ], { duration: 310, easing: 'cubic-bezier(.2,.75,.25,1)' }));
    });
  }

  links.forEach((link, i) => link.addEventListener('click', event => {
    event.preventDefault();
    select(i, true);
  }));

  nav.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const index = links.indexOf(document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + links.length) % links.length;
    select(next, true);
    links[next].focus({ preventScroll: true });
  });

  let touchStart;
  nav.addEventListener('touchstart', event => {
    touchStart = event.touches.length === 1 ? event.touches[0] : undefined;
  }, { passive: true });
  nav.addEventListener('touchend', event => {
    if (!touchStart) return;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === touchStart.identifier);
    if (!touch) return;
    const delta = touch.clientX - touchStart.clientX;
    const vertical = Math.abs(touch.clientY - touchStart.clientY);
    touchStart = undefined;
    if (Math.abs(delta) < 35 || vertical > Math.abs(delta) / 2 || event.touches.length) return;
    if (event.cancelable) event.preventDefault();
    select((active + (delta < 0 ? 1 : -1) + links.length) % links.length, true);
  }, { passive: false });
  nav.addEventListener('touchcancel', () => {
    touchStart = undefined;
  }, { passive: true });

  const linkedPanel = () => panels.findIndex(panel => '#' + panel.id === location.hash);
  window.addEventListener('hashchange', () => {
    const requested = linkedPanel();
    if (requested >= 0) select(requested);
  });

  chooser.dataset.ready = 'true';
  const requested = linkedPanel();
  select(requested < 0 ? 4 : requested);
}
