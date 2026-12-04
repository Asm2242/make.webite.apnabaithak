const menu = [
  { id: "paneer", name: "Paneer Butter Masala", note: "Paneer in a buttery tomato gravy", terms: "पनीर पनिर मक्खनी paneer panir panner makhani butter masala", options: [["Half", 120], ["Full", 220]] },
  { id: "dal", name: "Dal Tadka", note: "Yellow dal tempered with cumin and garlic", terms: "दाल तड़का dal daal tadka", options: [["Half", 85], ["Full", 155]] },
  { id: "rice", name: "Jeera Rice", note: "Basmati with toasted cumin", terms: "जीरा राइस चावल jeera jira chawal rice", options: [["Half", 70], ["Full", 130]] },
  { id: "naan", name: "Butter Naan", note: "Tandoor-baked flatbread", terms: "बटर नान रोटी butter naan nan roti", options: [["1 piece", 35]] },
];

const addresses = [
  { name: "Home", detail: "Sample Flat A · Eldeco City, Lucknow" },
  { name: "Work", detail: "Sample Office B · IIM Road, Lucknow" },
];
const riders = ["Aman", "Riya"];
const roles = ["customer", "admin", "rider"];
const stages = ["Order received", "Confirmed", "Preparing", "Ready for pickup", "Rider assigned", "On the way", "Delivered"];
const checkpoints = ["Restaurant", "Eldeco main gate", "Delivery address"];
const storageKey = "asm-apna-baithak-demo-1";
const prices = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const roleBody = document.querySelector("#role-body");
const guideBody = document.querySelector("#guide-body");
const announcement = document.querySelector("#announcement");
let state = load();
let query = "";

function fresh() {
  return { role: "customer", cart: {}, portions: {}, address: 0, payment: "cash", coupon: false, checkout: false, order: null };
}

function load() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (saved && roles.includes(saved.role) && saved.cart && saved.portions
      && Object.hasOwn(addresses, saved.address) && ["cash", "online"].includes(saved.payment)
      && (!saved.order || validOrder(saved.order))) return saved;
  } catch {
    // The demo also works when browser storage is unavailable.
  }
  return fresh();
}

function validOrder(order) {
  return Number.isInteger(order.stage) && Object.hasOwn(stages, order.stage)
    && Object.hasOwn(addresses, order.address) && Object.hasOwn(checkpoints, order.progress)
    && (order.stage < 4 || Object.hasOwn(riders, order.rider))
    && Array.isArray(order.lines) && order.lines.every((line) => line && typeof line.name === "string")
    && order.pricing && (!order.rating || [1, 2, 3, 4, 5].includes(order.rating));
}

function save() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Keep the working session in memory.
  }
}

function escape(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function button(label, action, { data = "", style = "", disabled = false } = {}) {
  return `<button type="button" class="button ${style}" data-action="${action}" ${data}${disabled ? " disabled" : ""}>${label}</button>`;
}

function heading(role, title, detail, extra = "") {
  return `<div class="panel-heading">
    <div><p class="eyebrow">${role}</p><h3 id="role-title" tabindex="-1">${title}</h3><p>${detail}</p></div>
    ${extra}
  </div>`;
}

function empty(text) {
  return `<p class="empty">${text}</p>`;
}

function getLines(cart) {
  return menu.flatMap((item) => item.options.flatMap(([portion, cost], index) => {
    const key = `${item.id}-${index}`;
    const quantity = Number(cart[key]);
    return Number.isInteger(quantity) && quantity > 0 && quantity <= 9
      ? [{ key, name: item.name, portion, cost, quantity }] : [];
  }));
}

function totals(lines, coupon) {
  const subtotal = lines.reduce((sum, line) => sum + line.cost * line.quantity, 0);
  const delivery = subtotal ? 25 : 0;
  const discount = coupon ? Math.min(30, subtotal) : 0;
  return { subtotal, delivery, discount, total: subtotal + delivery - discount };
}

function money(amount) {
  return prices.format(amount);
}

function receipt(pricing) {
  const discount = pricing.discount ? `<div class="total-line discount"><span>DEMO30</span><span>−${money(pricing.discount)}</span></div>` : "";
  return `<div class="total-line"><span>Items subtotal</span><span>${money(pricing.subtotal)}</span></div>
    <div class="total-line"><span>Demo delivery fee</span><span>${money(pricing.delivery)}</span></div>
    ${discount}<div class="total-line total"><span>Total</span><span>${money(pricing.total)}</span></div>`;
}

function summaryLines(lines) {
  return `<ul class="cart-list">${lines.map(({ name, portion, cost, quantity }) => `<li class="cart-item"><div><strong>${escape(name)}</strong><p class="muted">${Number(quantity)} × ${escape(portion)}</p></div><span class="price">${money(quantity * cost)}</span></li>`).join("")}</ul>`;
}

function menuItems() {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = menu.filter((item) => words.every((word) => `${item.name.toLowerCase()} ${item.terms}`.includes(word)));
  if (!results.length) return `<li class="empty">No matches. Try paneer, daal or चावल.</li>`;
  return results.map((item) => {
    const current = state.portions[item.id] || 0;
    const price = item.options.map(([, cost]) => money(cost)).join(" / ");
    return `<li class="menu-item">
      <div class="menu-item-top"><strong><span class="veg-mark" aria-label="Vegetarian">●</span> ${item.name}</strong><span class="price">${price}</span></div>
      <p class="muted">${item.note}</p>
      <div class="option-row">
        ${item.options.length > 1 ? `<select class="select" data-portion="${item.id}" aria-label="${item.name} portion">${item.options.map(([option, cost], index) => `<option value="${index}"${current === index ? " selected" : ""}>${option} · ${money(cost)}</option>`).join("")}</select>` : ""}
        ${button("Add", "add", { data: `data-item="${item.id}" aria-label="Add ${item.name}"` })}
      </div>
    </li>`;
  }).join("");
}

function renderCart() {
  const lines = getLines(state.cart);
  if (!lines.length) return `<h4>Your cart</h4>${empty("Add a dish from the menu to start your sample order.")}`;
  const pricing = totals(lines, state.coupon);
  return `<div class="stack">
    <h4>Your cart</h4>
    <ul class="cart-list">${lines.map(({ key, name, portion, cost, quantity }) => `<li class="cart-item">
      <div><strong>${name}</strong><p class="muted">${portion} · ${money(cost)}</p></div>
      <div class="quantity">${button("−", "decrease", { style: "secondary", data: `data-key="${key}" aria-label="Remove one ${name}, ${portion}"` })}<span>${quantity}</span>${button("+", "increase", { style: "secondary", data: `data-key="${key}" aria-label="Add one ${name}, ${portion}"`, disabled: quantity >= 9 })}</div>
    </li>`).join("")}</ul>
    <div>${receipt(pricing)}</div>
    ${button("Confirm delivery details", "checkout", { style: "wide" })}
  </div>`;
}

function browse() {
  return heading("Customer", "Browse the menu", "Try a half or full portion, or search in English, Hindi or Hinglish.")
    + `<div class="split">
      <div class="box">
        <label class="control-label" for="food-search">Search dishes</label>
        <input id="food-search" class="field" type="search" autocomplete="off" value="${escape(query)}" placeholder="Try panner, daal or चावल">
        <ul id="menu-list" class="menu-list">${menuItems()}</ul>
      </div>
      <div id="cart" class="box tinted">${renderCart()}</div>
    </div>`;
}

function checkout() {
  const lines = getLines(state.cart);
  const pricing = totals(lines, state.coupon);
  return heading("Customer", "Confirm your details", "Choose a saved sample address and a demo payment method.",
    button("Back to menu", "back", { style: "secondary" }))
    + `<div class="split">
      <div class="box stack">
        <fieldset><legend>Saved addresses</legend>
          ${addresses.map(({ name, detail }, index) => `<label class="choice"><input type="radio" name="address" value="${index}"${index === state.address ? " checked" : ""}>${name}<small>${detail}</small></label>`).join("")}
        </fieldset>
        <fieldset><legend>Payment method</legend>
          <label class="choice"><input type="radio" name="payment" value="cash"${state.payment === "cash" ? " checked" : ""}>Cash on delivery<small>The rider records simulated cash collection.</small></label>
          <label class="choice"><input type="radio" name="payment" value="online"${state.payment === "online" ? " checked" : ""}>Online payment simulation<small>Marked paid in the demo.</small></label>
        </fieldset>
      </div>
      <div class="box tinted stack">
        <h4>Order summary</h4>
        ${summaryLines(lines)}
        <form id="coupon-form"><label class="control-label" for="coupon">Demo coupon</label>
          <div class="option-row"><input id="coupon" class="field" autocomplete="off" value="${state.coupon ? "DEMO30" : ""}" placeholder="DEMO30" maxlength="20" aria-describedby="coupon-note"><button class="button secondary" type="submit">Apply</button></div>
          <p id="coupon-note" class="coupon-note">${state.coupon ? "₹30 sample discount applied." : "Try DEMO30 for ₹30 off."}</p>
        </form>
        <div>${receipt(pricing)}</div>
        ${button("Place demo order", "place", { style: "wide" })}
      </div>
    </div>`;
}

function status(order) {
  return `<span class="status${order.stage === 6 ? " complete" : ""}">${stages[order.stage]}</span>`;
}

function orderLabel(order) {
  return `<div class="order-label"><strong>Order #AB-DEMO</strong>${status(order)}</div>`;
}

function route(order) {
  const progress = order.progress;
  const visibleNames = [...checkpoints.slice(0, 2), addresses[order.address].name];
  return `<div class="box route-box">
    <h4>Simulated rider tracking</h4>
    <ol class="route" aria-label="Demo delivery checkpoints">
      ${visibleNames.map((name, index) => `<li${index === progress ? ' aria-current="step"' : ""}${index < progress ? ' class="passed"' : ""}><span aria-hidden="true"></span>${name}</li>`).join("")}
    </ol>
    <p class="muted">${order.stage === 6 ? "Delivered to the sample address." : `${riders[order.rider]} · ${[ "At the restaurant", "Approaching the address", "Arrived at the address" ][progress]}`}</p>
  </div>`;
}

function timeline(order) {
  return `<ol class="timeline">${stages.map((label, index) => `<li${index <= order.stage ? ' class="reached"' : ""}${index === order.stage ? ' aria-current="step"' : ""}>${label}</li>`).join("")}</ol>`;
}

function rating(order) {
  return `<div class="box stack">
    <h4>Rate your demo delivery</h4>
    <div class="action-row rating" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map((value) => button(String(value), "rate", { style: "secondary", data: `data-rating="${value}" aria-label="${value} out of 5" aria-pressed="${order.rating === value}"` })).join("")}</div>
    <p class="muted">${order.rating ? `Thanks. Your sample rating is ${order.rating} out of 5.` : "Choose a score from 1 to 5."}</p>
  </div>`;
}

function customerOrder(order) {
  return heading("Customer", "My order", "Check the kitchen and rider updates for your sample delivery.")
    + `<div class="split">
       <div class="box stack">${orderLabel(order)}${timeline(order)}
         ${order.stage < 4 ? button("Open Admin", "role", { style: "secondary", data: 'data-role="admin"' })
            : order.stage < 6 ? button("Open Rider", "role", { style: "secondary", data: 'data-role="rider"' })
            : ""}
       </div>
       <div class="stack">
         ${order.stage >= 5 ? route(order) : empty("Rider tracking appears after pickup.")}
         <div class="box stack"><h4>Order summary</h4>${summaryLines(order.lines)}${receipt(order.pricing)}<p class="muted">${addresses[order.address].detail}</p></div>
         ${order.stage === 6 ? rating(order) : ""}
       </div>
    </div>`;
}

function eventLog(order) {
  const entries = stages.slice(0, order.stage + 1);
  if (order.stage >= 5 && order.progress > 0) entries.push(`Rider reached ${checkpoints[order.progress].toLowerCase()}`);
  if (order.cashCollected) entries.push("Rider recorded demo cash collection");
  if (order.rating) entries.push(`Customer rated delivery ${order.rating}/5`);
  return `<div class="box tinted"><h4>Order activity</h4><ul class="activity">${entries.reverse().map((entry) => `<li>${entry}</li>`).join("")}</ul></div>`;
}

function admin(order) {
  const metrics = `<div class="metrics" aria-label="Demo order counts">
    <div class="metric"><strong>${order?.stage === 0 ? 1 : 0}</strong>New orders</div>
    <div class="metric"><strong>${order && order.stage >= 1 && order.stage <= 3 ? 1 : 0}</strong>Kitchen</div>
    <div class="metric"><strong>${order?.stage === 6 ? 1 : 0}</strong>Completed</div>
  </div>`;
  const title = heading("Admin", "Kitchen & dispatch", "Confirm the order, prepare it and assign a rider.");
  if (!order) return title + `<div class="stack">${metrics}${empty("No sample orders yet.")}${button("Open Customer", "role", { data: 'data-role="customer"' })}</div>`;
  const kitchenActions = ["Confirm order", "Start preparing", "Mark ready"];
  let control = "";
  if (order.stage < 3) {
    control = button(kitchenActions[order.stage], "advance", { data: "data-next" });
  } else if (order.stage === 3) {
    control = `<div><label class="control-label" for="rider-select">Available rider</label><select id="rider-select" class="select">${riders.map((name, index) => `<option value="${index}">${name}</option>`).join("")}</select></div>${button("Assign rider", "assign", { data: "data-next" })}`;
  } else if (order.stage < 6) {
    control = `<p class="muted">Assigned to ${riders[order.rider]}.</p>${button("Open Rider", "role", { data: 'data-role="rider" data-next' })}`;
  } else {
    control = `<p class="muted">${riders[order.rider]} completed the delivery.</p>${button("See customer view", "role", { data: 'data-role="customer" data-next' })}`;
  }
  return title + `<div class="stack">
    ${metrics}
    <div class="split">
      <div class="box stack">${orderLabel(order)}${summaryLines(order.lines)}<div class="total-line total"><span>Order total</span><span>${money(order.pricing.total)}</span></div><p class="muted">${order.payment === "cash" ? "Cash on delivery" : "Paid online · demo"}</p>${control}</div>
      ${eventLog(order)}
    </div>
  </div>`;
}

function rider(order) {
  const title = heading("Rider", "Delivery workspace", "Pick up the order and simulate the route to the sample address.");
  if (!order || order.stage < 4) {
    return title + `<div class="stack">${empty("No rider job yet. Assign a rider from the Admin view.")}${button("Open Admin", "role", { data: 'data-role="admin"' })}</div>`;
  }
  let control = "";
  if (order.stage === 4) {
    control = button("Confirm pickup", "pickup", { data: "data-next" });
  } else if (order.stage === 5 && order.progress < 2) {
    const label = order.progress === 0 ? "Move to main gate" : "Arrive at delivery address";
    control = button(label, "move", { data: "data-next" });
  } else if (order.stage === 5 && order.payment === "cash" && !order.cashCollected) {
    control = button(`Record ${money(order.pricing.total)} demo cash`, "collect", { data: "data-next" });
  } else if (order.stage === 5) {
    control = button("Mark delivered", "deliver", { data: "data-next" });
  } else {
    control = button("View customer tracking", "role", { data: 'data-role="customer" data-next' });
  }
  const paid = order.payment === "online" ? "Paid online · demo" : order.cashCollected ? "Demo cash collected" : `Demo cash due · ${money(order.pricing.total)}`;
  return title + `<div class="split">
    <div class="box stack">
      ${orderLabel(order)}
      <div><h4>Assigned to ${riders[order.rider]}</h4><p class="muted">${addresses[order.address].detail}</p></div>
      <p class="status cash">${paid}</p>
      <div>${control}</div>
    </div>
    ${order.stage >= 5 ? route(order) : empty("The route becomes available after you confirm pickup.")}
  </div>`;
}

const tutorial = [
  { role: "customer", title: "Choose your meal", help: "Add a dish. Paneer, dal and rice come in half and full portions." },
  { role: "customer", title: "Place a sample order", help: "Confirm a saved address, choose a payment method and place the demo order. Try code DEMO30." },
  { role: "admin", title: "Run the kitchen", help: "Confirm the incoming order, start preparing it and mark it ready." },
  { role: "admin", title: "Assign a rider", help: "Choose an available rider and assign the packed order." },
  { role: "rider", title: "Pick up and deliver", help: "Confirm pickup, move through both checkpoints, and complete the delivery. Record cash first for COD." },
  { role: "customer", title: "Track and rate the delivery", help: "Open My order to review its delivery timeline and choose a rating." },
];

function currentStep() {
  const order = state.order;
  if (!order) return getLines(state.cart).length ? 1 : 0;
  if (order.stage <= 2) return 2;
  if (order.stage === 3) return 3;
  if (order.stage < 6) return 4;
  return order.rating ? 6 : 5;
}

function renderGuide() {
  const index = currentStep();
  const step = tutorial[index];
  const initialRole = step ? step.role[0].toUpperCase() + step.role.slice(1) : "";
  guideBody.innerHTML = `<div class="guide-current">
    <strong>${step ? step.title : "Walkthrough complete"}</strong>
    <p>${step ? step.help : "You’ve placed, prepared and delivered a sample order. Reset the demo to try again."}</p>
    ${step && step.role !== state.role ? button(`Go to ${initialRole}`, "role", { style: "secondary", data: `data-role="${step.role}"` }) : ""}
  </div>
  <ol class="guide-list">${tutorial.map(({ title }, position) => `<li${position < index ? ' class="done"' : ""}${position === index ? ' aria-current="step"' : ""}><span class="step-marker" aria-hidden="true">${position < index ? "✓" : position + 1}</span>${title}</li>`).join("")}</ol>`;
}

function render() {
  document.querySelectorAll(".role-picker button").forEach((control) => {
    control.setAttribute("aria-pressed", String(control.dataset.role === state.role));
  });
  const customer = () => state.order ? customerOrder(state.order) : state.checkout ? checkout() : browse();
  const layouts = { customer, admin: () => admin(state.order), rider: () => rider(state.order) };
  roleBody.innerHTML = layouts[state.role]();
  renderGuide();
}

function commit(message, focus = "#role-title") {
  save();
  render();
  if (focus) roleBody.querySelector(focus)?.focus({ preventScroll: true });
  announcement.textContent = message;
}

function changeCart(button) {
  if (state.role !== "customer" || state.order || state.checkout) return;
  const { action, item, key } = button.dataset;
  const food = menu.find((entry) => entry.id === item);
  const cartKey = food ? `${food.id}-${state.portions[food.id] || 0}` : key;
  if (!menu.some((entry) => entry.options.some((_, index) => cartKey === `${entry.id}-${index}`))) return;
  const current = state.cart[cartKey] || 0;
  const count = Math.max(0, Math.min(9, current + (action === "decrease" ? -1 : 1)));
  if (!count) delete state.cart[cartKey];
  else state.cart[cartKey] = count;
  save();
  document.querySelector("#cart").innerHTML = renderCart();
  if (action !== "add") {
    const target = roleBody.querySelector(`[data-action="${action}"][data-key="${cartKey}"]:not(:disabled)`)
      || roleBody.querySelector("[data-action='checkout']")
      || roleBody.querySelector("#food-search");
    target?.focus({ preventScroll: true });
  }
  renderGuide();
  announcement.textContent = count ? `Cart updated. ${count} for this portion.` : "Item removed from the cart.";
}

document.addEventListener("input", (event) => {
  if (event.target.id === "food-search") {
    query = event.target.value;
    document.querySelector("#menu-list").innerHTML = menuItems();
  }
});

document.addEventListener("change", (event) => {
  const input = event.target;
  if (input.dataset.portion) state.portions[input.dataset.portion] = Number(input.value);
  else if (input.name === "address") state.address = Number(input.value);
  else if (input.name === "payment") state.payment = input.value;
  else return;
  save();
});

document.addEventListener("submit", (event) => {
  if (event.target.id !== "coupon-form") return;
  event.preventDefault();
  const field = document.querySelector("#coupon");
  const code = field.value.trim().toUpperCase();
  if (code === "DEMO30") {
    state.coupon = true;
    commit("Sample coupon applied.", "#coupon");
  } else {
    const note = document.querySelector("#coupon-note");
    note.textContent = state.coupon ? "DEMO30 is already applied." : "Use DEMO30 to apply this sample discount.";
    note.classList.add("error");
    announcement.textContent = note.textContent;
    field.focus();
  }
});

document.addEventListener("click", (event) => {
  const control = event.target.closest("button[data-action]");
  if (!control || control.disabled) return;
  const { action, role, rating: score } = control.dataset;
  const order = state.order;
  switch (action) {
    case "reset":
      state = fresh();
      query = "";
      commit("Demo reset. The customer menu is ready.", null);
      break;
    case "role":
      if (!roles.includes(role)) return;
      state.role = role;
      commit(`${role} view opened.`, control.closest(".role-picker") ? null : "#role-title");
      if (!control.closest(".role-picker")) roleBody.closest(".role-panel").scrollIntoView({ block: "start" });
      break;
    case "add":
    case "increase":
    case "decrease":
      changeCart(control);
      break;
    case "checkout":
      if (!getLines(state.cart).length) return;
      state.checkout = true;
      commit("Confirm your sample address and payment option.");
      break;
    case "back":
      state.checkout = false;
      commit("Menu opened.");
      break;
    case "place": {
      const lines = getLines(state.cart);
      if (order || !state.checkout || !lines.length) return;
      state.order = { lines, pricing: totals(lines, state.coupon), address: state.address, payment: state.payment, stage: 0, rider: null, progress: 0, cashCollected: false, rating: 0 };
      state.checkout = false;
      commit("Demo order placed. Open Admin to confirm it.");
      break;
    }
    case "advance":
      if (state.role !== "admin" || !order || order.stage >= 3) return;
      order.stage++;
      commit(stages[order.stage], "[data-next], #rider-select");
      break;
    case "assign":
      if (state.role !== "admin" || order?.stage !== 3) return;
      order.rider = Number(document.querySelector("#rider-select").value);
      order.stage = 4;
      commit(`${riders[order.rider]} is assigned. Open Rider to confirm pickup.`, "[data-next]");
      break;
    case "pickup":
      if (state.role !== "rider" || order?.stage !== 4) return;
      order.stage = 5;
      commit("Pickup confirmed. The delivery route is active.", "[data-next]");
      break;
    case "move":
      if (state.role !== "rider" || order?.stage !== 5 || order.progress >= 2) return;
      order.progress++;
      commit(`Rider reached ${checkpoints[order.progress]}.`, "[data-next]");
      break;
    case "collect":
      if (state.role !== "rider" || order?.stage !== 5 || order.progress !== 2 || order.payment !== "cash") return;
      order.cashCollected = true;
      commit("Demo cash collection recorded.", "[data-next]");
      break;
    case "deliver":
      if (state.role !== "rider" || order?.stage !== 5 || order.progress !== 2 || (order.payment === "cash" && !order.cashCollected)) return;
      order.stage = 6;
      commit("Demo order delivered. Open Customer to rate it.", "[data-next]");
      break;
    case "rate": {
      const value = Number(score);
      if (state.role !== "customer" || order?.stage !== 6 || ![1, 2, 3, 4, 5].includes(value)) return;
      order.rating = value;
      commit(`Sample rating saved. ${value} out of 5.`, `[data-rating="${value}"]`);
      break;
    }
  }
});

render();
