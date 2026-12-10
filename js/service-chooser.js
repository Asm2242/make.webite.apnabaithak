const chooser = document.querySelector('[data-service-chooser]');
if (chooser) {
  const nav = chooser.querySelector('nav');
  const links = [...nav.querySelectorAll('a')];
  const panels = links.map(link => document.getElementById(link.getAttribute('aria-controls')));
  const midpoint = Math.floor(links.length / 2);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  function select(index, animate = false) {
    const previous = animate && !motion.matches ? links.map(link => link.getBoundingClientRect()) : [];
    links.forEach((link, i) => {
      const position = (i - index + midpoint + links.length) % links.length;
      link.style.gridColumn = position + 1;
      link.dataset.distance = Math.abs(position - midpoint);
      if (i === index) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
      panels[i].hidden = i !== index;
    });
    previous.forEach((rect, i) => {
      const link = links[i];
      link.getAnimations().forEach(animation => animation.cancel());
      const next = link.getBoundingClientRect();
      link.animate([
        { transform: `translateX(${rect.left - next.left}px)` },
        { transform: 'translateX(0)' },
      ], { duration: 310, easing: 'cubic-bezier(.2,.75,.25,1)' });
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

  chooser.dataset.ready = 'true';
  const requested = panels.findIndex(panel => '#' + panel.id === location.hash);
  select(requested < 0 ? 4 : requested);
}
