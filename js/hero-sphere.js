const canvas = document.querySelector("#hero-canvas");
const visual = document.querySelector("[data-hero-visual]");
const hero = visual?.closest(".home-hero");
const canDraw = canvas && "ResizeObserver" in window;
const context = canDraw ? canvas.getContext("2d", { alpha: true }) : null;

if (hero && visual) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const picker = hero.querySelector(".scene-picker");
  const motionControl = picker.querySelector(".motion-toggle");
  const sceneKey = "asm-hero-scene";
  const motionKey = "asm-hero-paused";
  function preference(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch { /* The controls also work without persistent storage. */ }
    return null;
  }
  const savedScene = preference(sceneKey);
  if (["aurora", "orbit", "grid"].includes(savedScene)) {
    hero.dataset.scene = savedScene;
    picker.querySelector(`input[value="${savedScene}"]`).checked = true;
  }
  picker.hidden = false;
  const lowPower = matchMedia("(pointer: coarse)").matches ||
    (navigator.deviceMemory && navigator.deviceMemory < 4) ||
    (navigator.hardwareConcurrency && navigator.hardwareConcurrency < 5) ||
    matchMedia("(max-width: 44rem)").matches;
  const count = lowPower ? 100 : 160;
  const points = [];
  const links = [];
  const stars = [];
  const pointer = { x: 0, y: 0 };
  const tilt = { x: 0, y: 0 };
  const spacing = lowPower ? .39 : .3;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let frameId = 0;
  let lastFrame = 0;
  let angle = .32;
  let visible = true;
  let paused = preference(motionKey) === "true";
  let ready = false;

  for (let index = 0; index < count; index++) {
    const y = 1 - index * 2 / (count - 1);
    const radius = Math.sqrt(1 - y * y);
    const theta = index * Math.PI * (3 - Math.sqrt(5));
    points.push({ x: radius * Math.cos(theta), y, z: radius * Math.sin(theta) });
  }

  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i];
      const b = points[j];
      if ((a.x-b.x)**2 + (a.y-b.y)**2 + (a.z-b.z)**2 < spacing**2) links.push([i, j]);
    }
  }

  for (let index = 1; index <= (lowPower ? 22 : 40); index++) {
    const x = Math.sin(index * 1281) * 43758.5453;
    const y = Math.sin(index * 993) * 13758.5453;
    stars.push({ x: x - Math.floor(x), y: y - Math.floor(y), radius: index % 7 ? 1 : 2 });
  }

  function render() {
    if (!context || hero.dataset.scene !== "orbit" || !canvasWidth || !canvasHeight || motion.matches) return;
    const ratio = Math.min(devicePixelRatio || 1, lowPower ? 1.2 : 1.65);
    const pixelWidth = Math.floor(canvasWidth * ratio);
    const pixelHeight = Math.floor(canvasHeight * ratio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const cx = canvasWidth / 2;
    const cy = canvasHeight / 2;
    const size = Math.min(cx, cy) * .73;
    const cosine = Math.cos(angle + tilt.x * .42);
    const sine = Math.sin(angle + tilt.x * .42);
    const pitch = tilt.y * .22 - .18;
    const pitchCos = Math.cos(pitch);
    const pitchSin = Math.sin(pitch);
    const projected = points.map(point => {
      const x = point.x * cosine + point.z * sine;
      const rz = point.z * cosine - point.x * sine;
      const y = point.y * pitchCos + rz * pitchSin;
      const z = rz * pitchCos - point.y * pitchSin;
      const perspective = 3.7 / (3.7 - z);
      return { x: cx + x * size * perspective, y: cy + y * size * perspective, z, perspective };
    });
    context.clearRect(0, 0, canvasWidth, canvasHeight);
    context.fillStyle = "#90b3dc";
    for (const star of stars) {
      context.globalAlpha = star.radius === 2 ? .43 : .29;
      context.fillRect(star.x * canvasWidth, star.y * canvasHeight, star.radius, star.radius);
    }
    context.globalAlpha = .29;
    context.strokeStyle = "#77e3ef";
    context.lineWidth = 1;
    context.beginPath();
    context.ellipse(cx, cy, size * 1.19, size * .42, -.34 + tilt.x * .12, 0, 2 * Math.PI);
    context.stroke();
    context.globalAlpha = .24;
    context.strokeStyle = "#a294ff";
    context.beginPath();
    context.ellipse(cx, cy, size * 1.2, size * .76, .83 + tilt.y * .14, 0, 2 * Math.PI);
    context.stroke();

    for (const [aIndex, bIndex] of links) {
      const a = projected[aIndex];
      const b = projected[bIndex];
      const depth = (a.z + b.z) / 2;
      context.globalAlpha = depth > 0 ? .23 + depth * .43 : .1;
      context.strokeStyle = depth > 0 ? "#82eaf1" : "#938ffa";
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }
    for (const [index, point] of projected.entries()) {
      const bright = index % 7 === 0;
      const front = point.z > .05;
      context.globalAlpha = front ? .66 + point.z * .3 : .28;
      context.fillStyle = front ? (bright ? "#e5feff" : "#8cf2ff") : "#a39afa";
      context.beginPath();
      context.arc(point.x, point.y, (bright ? 2.15 : 1.3) * point.perspective, 0, 2 * Math.PI);
      context.fill();
    }
    if (!lowPower) {
      context.globalAlpha = .44;
      context.fillStyle = "#9bdce9";
      context.font = "11px monospace";
      context.fillText("{  }", canvasWidth * .16, canvasHeight * .27 + Math.sin(angle) * 10);
      context.fillText("01", canvasWidth * .86, canvasHeight * .59 + Math.sin(angle + 2) * 12);
      context.fillText("</>", canvasWidth * .62, canvasHeight * .89 + Math.sin(angle + 1) * 6);
    }
    context.globalAlpha = 1;
    if (!ready) { visual.classList.add("canvas-ready"); ready = true; }
  }

  function tick(time) {
    frameId = 0;
    if (paused || !visible || document.hidden || motion.matches || hero.dataset.scene !== "orbit") return;
    if (time - lastFrame >= (lowPower ? 42 : 24)) {
      const elapsed = lastFrame ? Math.min(time - lastFrame, 52) : 16;
      lastFrame = time;
      angle += elapsed * .00022;
      tilt.x += (pointer.x - tilt.x) * .085;
      tilt.y += (pointer.y - tilt.y) * .085;
      render();
    }
    frameId = requestAnimationFrame(tick);
  }

  function syncAnimation() {
    hero.classList.toggle("motion-off", paused || motion.matches || !visible || document.hidden);
    motionControl.hidden = motion.matches;
    motionControl.textContent = paused ? "Resume animation" : "Pause animation";
    if (motion.matches) {
      visual.classList.remove("canvas-ready");
      ready = false;
    } else {
      render();
    }
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    lastFrame = 0;
    if (context && hero.dataset.scene === "orbit" && !paused && visible && !document.hidden && !motion.matches) {
      frameId = requestAnimationFrame(tick);
    }
  }

  if (context) new ResizeObserver(([entry]) => {
    canvasWidth = entry.contentRect.width;
    canvasHeight = entry.contentRect.height;
    render();
  }).observe(visual);

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      syncAnimation();
    }).observe(visual);
  }

  hero.addEventListener("pointermove", event => {
    if (event.pointerType === "touch" || paused || motion.matches) return;
    const bounds = hero.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    pointer.x = x * 2 - 1;
    pointer.y = y * 2 - 1;
    hero.style.setProperty("--cursor-x", `${x * 100}%`);
    hero.style.setProperty("--cursor-y", `${y * 100}%`);
  });
  hero.addEventListener("pointerleave", () => { pointer.x = 0; pointer.y = 0; });
  picker.addEventListener("change", event => {
    if (event.target.name !== "hero-scene") return;
    hero.dataset.scene = event.target.value;
    preference(sceneKey, event.target.value);
    syncAnimation();
  });
  motionControl.addEventListener("click", () => {
    paused = !paused;
    preference(motionKey, String(paused));
    syncAnimation();
  });
  motion.addEventListener("change", syncAnimation);
  document.addEventListener("visibilitychange", syncAnimation);
  syncAnimation();
}
