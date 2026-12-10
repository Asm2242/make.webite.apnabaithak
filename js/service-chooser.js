const chooser = document.querySelector('[data-service-chooser]');
if (chooser) {
  const links = [...chooser.querySelectorAll('nav a')];
  const panels = links.map(link => document.getElementById(link.getAttribute('aria-controls')));
  function select(index) {
    links.forEach((link, i) => {
      if (i === index) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
      panels[i].hidden = i !== index;
    });
  }
  links.forEach((link, i) => link.addEventListener('click', event => {
    event.preventDefault();
    select(i);
  }));
  select(Math.max(0, panels.findIndex(panel => '#' + panel.id === location.hash)));
}
