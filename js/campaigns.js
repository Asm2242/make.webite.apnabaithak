const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
for (const campaign of document.querySelectorAll('[data-campaign]')) {
  const video = campaign.querySelector('video');
  const play = campaign.querySelector('[data-campaign-play]');
  const sound = campaign.querySelector('[data-campaign-sound]');
  const fullscreen = campaign.querySelector('[data-campaign-fullscreen]');
  const replay = campaign.querySelector('[data-campaign-replay]');
  const status = campaign.querySelector('.campaign-status');
  let visible = false, manuallyPaused = false;
  const loadVideo = () => {
    if (!video.getAttribute('src')) { video.src = video.dataset.src; video.load(); }
  };
  const sync = () => {
    play.textContent = video.paused ? 'Play' : 'Pause';
    play.setAttribute('aria-pressed', String(!video.paused));
    sound.textContent = video.muted ? 'Sound off' : 'Sound on';
    sound.setAttribute('aria-pressed', String(!video.muted));
  };
  const start = async () => {
    loadVideo();
    try { await video.play(); status.textContent = ''; }
    catch { status.textContent = 'Tap Play to start the preview.'; }
    sync();
  };
  video.muted = true;
  video.controls = false;
  for (const event of ['play','pause','volumechange','ended']) video.addEventListener(event,sync);
  video.addEventListener('error', () => { status.textContent = 'Preview unavailable. Open the video directly using the link below.'; });
  play.addEventListener('click', () => {
    if (video.paused) { manuallyPaused = false; start(); }
    else { manuallyPaused = true; video.pause(); sync(); }
  });
  sound.addEventListener('click', () => { video.muted = !video.muted; sync(); });
  replay.addEventListener('click', () => { manuallyPaused = false; loadVideo(); video.currentTime = 0; start(); });
  fullscreen.addEventListener('click', async () => {
    loadVideo();
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); return; }
      if (video.requestFullscreen) await video.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else { video.controls = true; status.textContent = 'Fullscreen is unavailable here. Use the native player or open the video below.'; }
    } catch { video.controls = true; status.textContent = 'Fullscreen is unavailable here. Use the native player or open the video below.'; }
  });
  document.addEventListener('fullscreenchange', () => {
    video.controls = document.fullscreenElement === video;
    fullscreen.textContent = document.fullscreenElement === video ? 'Exit fullscreen' : 'Fullscreen';
  });
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible && !reduced.matches && !manuallyPaused && !document.hidden) start();
      else if (!visible && !document.fullscreenElement) video.pause();
    },{threshold:.3});
    observer.observe(video);
  } else if (!reduced.matches) { visible = true; start(); }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) video.pause();
    else if (visible && !manuallyPaused && !reduced.matches) start();
  });
  reduced.addEventListener?.('change', () => { if (reduced.matches) video.pause(); else if (visible && !manuallyPaused) start(); });
  sync();
}
