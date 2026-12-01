const canvas = document.querySelector(".wave");
const context = canvas.getContext("2d");
const toggle = document.querySelector(".motion");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
let width = 0;
let height = 0;
let frame = 0;
let time = 0;
let lastFrame = null;
let paused = reduced.matches;
let inView = true;

function draw() {
  if (!context || !width || !height) return;
  context.clearRect(0, 0, width, height);
  const gradient = context.createLinearGradient(0, 0, width, height * 0.35);
  gradient.addColorStop(0, "#61736400");
  gradient.addColorStop(.48, "#a7c27566");
  gradient.addColorStop(1, "#e1ff7899");
  context.strokeStyle = gradient;
  context.lineWidth = 1;
  for (let band = 0; band < 30; band++) {
    const offset = band * height / 52;
    context.beginPath();
    for (let x = 0; x <= width + 12; x += 12) {
      const unit = x / width;
      const y = height * .32 + offset + Math.sin(unit * 6.2 + time + band * .085) * height * .13 +
        Math.cos(unit * 10.7 - time * .6 + band * .025) * height * .08;
      if (x === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }
}

function tick(now) {
  if (lastFrame !== null) time += Math.min(now - lastFrame, 35) / 2300;
  lastFrame = now;
  draw();
  frame = requestAnimationFrame(tick);
}

function syncMotion() {
  document.body.classList.toggle("motion-paused", paused);
  toggle.textContent = paused ? "Play animation" : "Pause animation";
  cancelAnimationFrame(frame);
  lastFrame = null;
  draw();
  if (context && !paused && inView && !document.hidden) frame = requestAnimationFrame(tick);
}

function resize() {
  if (!context) return;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 1.7);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
}

toggle.hidden = false;
toggle.addEventListener("click", () => { paused = !paused; syncMotion(); });
reduced.addEventListener("change", () => { paused = reduced.matches; syncMotion(); });
document.addEventListener("visibilitychange", syncMotion);
new ResizeObserver(resize).observe(canvas);
new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; syncMotion(); }).observe(canvas);
resize();
syncMotion();
