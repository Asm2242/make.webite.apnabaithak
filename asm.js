import "/js/analytics.js";

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const compactHeader = matchMedia("(max-width: 57rem)");
const toggle = document.querySelector(".menu-toggle");
const nav = toggle && document.getElementById(toggle.getAttribute("aria-controls"));

if (toggle && nav) {
  function setMenu(open) {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "Close menu" : "Menu";
    nav.hidden = compactHeader.matches && !open;
  }

  function syncHeader() {
    toggle.hidden = !compactHeader.matches;
    setMenu(false);
  }

  toggle.addEventListener("click", () => setMenu(toggle.getAttribute("aria-expanded") !== "true"));
  nav.addEventListener("click", (event) => {
    if (event.target.closest("a")) setMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
      setMenu(false);
      toggle.focus();
    }
  });
  compactHeader.addEventListener("change", syncHeader);
  syncHeader();
}

if ("IntersectionObserver" in window && !reduceMotion.matches) {
  const reveal = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.removeAttribute("data-reveal-pending");
      reveal.unobserve(entry.target);
    }
  }, { threshold: .06, rootMargin: "12px" });
  for (const section of document.querySelectorAll(".reveal")) {
    if (section.getBoundingClientRect().top <= innerHeight) continue;
    section.setAttribute("data-reveal-pending", "");
    reveal.observe(section);
  }
}

if (matchMedia("(pointer: fine)").matches) {
  for (const button of document.querySelectorAll(".magnetic")) {
    button.addEventListener("pointermove", event => {
      if (reduceMotion.matches) return;
      const box = button.getBoundingClientRect();
      const x = (event.clientX - box.left - box.width / 2) * .11;
      const y = (event.clientY - box.top - box.height / 2) * .11;
      button.style.translate = `${x}px ${y}px`;
    });
    button.addEventListener("pointerleave", () => { button.style.translate = ""; });
  }
  for (const tile of document.querySelectorAll(".service-tile")) {
    tile.addEventListener("pointermove", event => {
      if (reduceMotion.matches) return;
      const bounds = tile.getBoundingClientRect();
      const x = (event.clientX - bounds.left) / bounds.width - .5;
      const y = (event.clientY - bounds.top) / bounds.height - .5;
      tile.style.rotate = `${y} ${-x} 0 ${Math.min(Math.hypot(x, y) * 6, 3)}deg`;
    });
    tile.addEventListener("pointerleave", () => { tile.style.rotate = ""; });
  }
}

const code = new URLSearchParams(location.search).get("ref")?.trim().toUpperCase();
if (code && /^REF-[A-Z0-9]{1,30}$/.test(code)) {
  for (const link of document.querySelectorAll("a[href]")) {
    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname !== "/pricing.html") continue;
    url.searchParams.set("ref", code);
    link.href = url.href;
  }
}

const homeAuth = document.querySelector(".legacy-modal#authModal");
if (homeAuth) {
  let opener;
  const setOpenState = () => {
    const open = !homeAuth.classList.contains("hidden");
    if (open) {
      opener = document.activeElement;
      homeAuth.querySelector("#authClose").focus();
    } else if (opener?.isConnected && opener.getClientRects().length) {
      opener.focus();
    }
  };
  new MutationObserver(setOpenState).observe(homeAuth, { attributes: true, attributeFilter: ["class"] });
  homeAuth.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.stopPropagation();
      homeAuth.classList.add("hidden");
      return;
    }
    if (event.key !== "Tab") return;
    const controls = [...homeAuth.querySelectorAll("button, input, a[href], iframe")].filter(control => !control.disabled && control.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  });
}

if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); }, { once: true });
}
