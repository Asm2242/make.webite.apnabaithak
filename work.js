const catalog = document.querySelector('.case-list');
const toolbar = document.querySelector('[data-work-toolbar]');

if (catalog && toolbar) {
  const cards = [...catalog.querySelectorAll('[data-work-category]')];
  const filters = [...toolbar.querySelectorAll('[data-work-filter]')];
  const count = toolbar.querySelector('.work-count');

  function filterProjects(key) {
    let shown = 0;
    for (const card of cards) {
      card.hidden = key !== 'all' && card.dataset.workCategory !== key;
      if (!card.hidden) shown += 1;
    }
    for (const filter of filters) {
      filter.setAttribute('aria-pressed', String(filter.dataset.workFilter === key));
    }
    count.textContent = shown === 1 ? '1 project' : `${shown} projects`;
  }

  toolbar.hidden = false;
  toolbar.addEventListener('click', (event) => {
    const selected = event.target.closest('[data-work-filter]');
    if (selected) filterProjects(selected.dataset.workFilter);
  });
  window.addEventListener('hashchange', () => {
    const target = location.hash.slice(1);
    const hiddenProject = cards.find(card => card.id === target && card.hidden);
    if (!hiddenProject) return;
    filterProjects('all');
    hiddenProject.scrollIntoView();
  });

  for (const card of cards) {
    const options = card.querySelector('.preview-choices');
    const views = [...card.querySelectorAll('[data-preview-view]')];
    const fullSize = card.querySelector('.preview-full');
    options.hidden = false;
    options.addEventListener('click', (event) => {
      const chosen = event.target.closest('[data-preview-choice]');
      if (!chosen) return;
      const next = chosen.dataset.previewChoice;
      for (const option of options.children) {
        option.setAttribute('aria-pressed', String(option === chosen));
      }
      for (const view of views) {
        view.hidden = view.dataset.previewView !== next;
        if (!view.hidden) fullSize.href = (view.matches('img') ? view : view.querySelector('img')).getAttribute('src');
      }
    });
  }
}

const demo = document.querySelector('#work-demo');
if (demo?.showModal) {
  const frame = demo.querySelector('.work-demo-frame');
  document.querySelector('[data-guide-demo]').addEventListener('click', (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const iframe = document.createElement('iframe');
    iframe.src = event.currentTarget.href;
    iframe.title = 'Guided Apna Baithak restaurant platform demo';
    frame.replaceChildren(iframe);
    demo.showModal();
  });
  demo.addEventListener('close', () => frame.replaceChildren());
}
