// Family dashboard extras (loaded on every page by the family_sync integration):
//  1. Color buttons in the Daylight calendar's create/edit event form. The choice is
//     written into the event description as "Color: <Name>", so it is saved with the
//     event in Google Calendar and shows on every device (via the card's event_styles).
//  2. On the wall display only (HA user "Wall calendar"):
//     - applies the Family Bright theme and keeps the sidebar hidden
//     - after 2 minutes idle shows a black screensaver that swallows the first tap,
//       so the tap that wakes the screen never presses a button, and returns to the
//       calendar tab.
//  3. After an update, shows an "Update ready" button in the top bar of open screens, and
//     reloads them by itself once nobody is using them.
//  4. On the wall display: a panel while its voice assistant listens and answers, with the
//     conversation as text when the Assist Chat Display integration is installed.
//     "Wake up" or "calendar" shows the display straight away, without an answer.
//  5. Crosses off finished days in the calendar.

// (ChoreOps people are synced server-side by the family_sync integration.)

export const FAMILY_EVENT_COLORS = [
  ["Red", "#DC2626"], ["Orange", "#EA580C"], ["Yellow", "#CA8A04"], ["Green", "#16A34A"],
  ["Teal", "#0D9488"], ["Blue", "#2563EB"], ["Purple", "#7C3AED"], ["Pink", "#DB2777"],
  ["Brown", "#92400E"], ["Gray", "#4B5563"],
];

const KIOSK_USER = "Wall calendar";
const KIOSK_THEME = "Family Bright";
const IDLE_MS = 115 * 1000; // GNOME blanks the panel at 120 s
const HOME_PATH = "/family-calendar/calendar";
const COLOR_LINE = /^\s*color:\s*(#[0-9a-f]{3,8}|[a-z]+)\s*$/gim;
const RECENT_KEY = "family-recent-event-colors";
const NAMED = Object.fromEntries(FAMILY_EVENT_COLORS.map(([n, c]) => [n.toLowerCase(), c]));

// Resolve "Color: Orange" / "Color: #FF8800" in an event description to a hex color.
function colorFromDescription(desc) {
  const m = String(desc || "").match(/\bcolor:\s*(#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|[a-z]+\b)/i);
  if (!m) return null;
  const v = m[1].toLowerCase();
  return v.startsWith("#") ? v : NAMED[v] || null;
}

// Teach the Daylight card to use that color (works for named and custom colors).
customElements.whenDefined("daylight-calendar-card").then(() => {
  const C = customElements.get("daylight-calendar-card");
  const orig = C?.prototype?.getCustomEventColor;
  if (!orig || orig.__family) return;
  const patched = function (event) {
    return colorFromDescription(event?.description) || orig.call(this, event);
  };
  patched.__family = true;
  C.prototype.getCustomEventColor = patched;
});

// Cross off finished days. The card can only tint, fade or outline a day, so mark past days
// with a class and draw a slash with our own stylesheet. The card redraws at midnight.
const CROSS_SVG = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">'
  + '<path d="M4 96L96 4" stroke="#64748B" stroke-opacity=".5" stroke-width="3" '
  + 'stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>')}")`;
const CROSS_CSS = `
  .day-cell.family-past-day, .week-day-column.family-past-day,
  .family-past-day .week-standard-day-header, .family-past-day .agenda-day-label { position: relative; }
  .day-cell.family-past-day::before, .week-day-column.family-past-day::before,
  .family-past-day .week-standard-day-header::before, .family-past-day .agenda-day-label::before {
    content: ""; position: absolute; inset: 0; z-index: 3; pointer-events: none;
    background: ${CROSS_SVG} center / 100% 100% no-repeat;
  }`;
let crossSheet = null;
// The card has no shadow root of its own: its days live in the dashboard section around it.
function addCrossSheet(card, tries = 10) {
  const root = card.getRootNode();
  if (!root.adoptedStyleSheets) { // drawn before it was put on the page
    if (tries) setTimeout(addCrossSheet, 300, card, tries - 1);
    return;
  }
  if (!crossSheet) { crossSheet = new CSSStyleSheet(); crossSheet.replaceSync(CROSS_CSS); }
  if (!root.adoptedStyleSheets.includes(crossSheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, crossSheet];
}
customElements.whenDefined("daylight-calendar-card").then(() => {
  const C = customElements.get("daylight-calendar-card");
  const orig = C?.prototype?.getDayStyleAttributes;
  if (!orig || orig.__family) return;
  const patched = function (date, ...rest) {
    const attrs = orig.call(this, date, ...rest);
    const past = new Date(date).setHours(0, 0, 0, 0) < new Date().setHours(0, 0, 0, 0);
    if (!past) return attrs;
    addCrossSheet(this);
    return { ...attrs, className: `${attrs.className} family-past-day`.trim() };
  };
  patched.__family = true;
  C.prototype.getDayStyleAttributes = patched;
});

const recentColors = () => {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").filter((c) => /^#[0-9a-f]{6}$/i.test(c)); } catch { return []; }
};
const rememberColor = (hex) => {
  const list = [hex, ...recentColors().filter((c) => c.toLowerCase() !== hex.toLowerCase())].slice(0, 6);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
};

const PICKER_PRESETS = ["#DC2626", "#EA580C", "#CA8A04", "#16A34A", "#0D9488", "#2563EB", "#7C3AED", "#DB2777",
  "#92400E", "#4B5563", "#3B82F6", "#10B981", "#EC4899", "#F97316", "#06B6D4", "#A855F7"];

/* ---------- compact color picker (fits on screen, no scrolling) ---------- */
const hexToHsl = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return { h: 240, s: 80, l: 60 };
  const n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
};
const hslToHex = (h, s, l) => {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return "#" + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
};

function openPicker(initial, onPick, title = "Custom color", onCancel = null) {
  let { h, s, l } = hexToHsl(initial || "#6366F1");
  let hex = /^#[0-9a-f]{6}$/i.test(initial || "") ? initial.toUpperCase() : hslToHex(h, s, l);
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-family:Roboto,'Noto Sans',sans-serif;";
  wrap.innerHTML = `
    <style>
      .fp { background:#fff; color:#1F2937; border-radius:20px; padding:18px 20px; width:min(460px,94vw); box-sizing:border-box; box-shadow:0 10px 40px rgba(0,0,0,.35); display:flex; flex-direction:column; gap:12px; }
      .fp h3 { margin:0; font-size:1.2rem; display:flex; align-items:center; gap:12px; }
      .fp .prev { width:34px; height:34px; border-radius:50%; box-shadow: inset 0 0 0 2px rgba(0,0,0,.12); }
      .fp .hex { margin-left:auto; font: 600 .95rem monospace; color:#6B7280; }
      .fp .sw { display:grid; grid-template-columns: repeat(8, 1fr); gap:8px; }
      .fp .sw button { aspect-ratio:1; border-radius:50%; border:3px solid transparent; cursor:pointer; padding:0; box-shadow:0 1px 3px rgba(0,0,0,.25); }
      .fp .sw button.on { border-color:#1F2937; }
      .fp label { display:grid; grid-template-columns: 74px 1fr; align-items:center; gap:10px; font-size:.95rem; color:#4B5563; }
      .fp input[type=range] { -webkit-appearance:none; appearance:none; width:100%; height:26px; border-radius:13px; outline:none; margin:0; }
      .fp input[type=range]::-webkit-slider-thumb { -webkit-appearance:none; width:34px; height:34px; border-radius:50%; background:#fff; border:3px solid #1F2937; box-shadow:0 1px 4px rgba(0,0,0,.3); }
      .fp input[type=range]::-moz-range-thumb { width:30px; height:30px; border-radius:50%; background:#fff; border:3px solid #1F2937; box-shadow:0 1px 4px rgba(0,0,0,.3); }
      .fp .btns { display:flex; justify-content:flex-end; gap:10px; }
      .fp .btns button { font:inherit; font-size:1rem; min-height:46px; padding:0 20px; border:none; border-radius:12px; cursor:pointer; }
      .fp .cancel { background:transparent; color:#6B7280; }
      .fp .ok { background:#6366F1; color:#fff; font-weight:600; }
    </style>
    <div class="fp">
      <h3><span class="prev"></span>${title.replace(/[<>&]/g, "")}<span class="hex"></span></h3>
      <div class="sw">${PICKER_PRESETS.map((c) => `<button data-c="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")}</div>
      <label>Hue<input type="range" data-k="h" min="0" max="359"></label>
      <label>Shade<input type="range" data-k="l" min="20" max="80"></label>
      <label>Strength<input type="range" data-k="s" min="15" max="100"></label>
      <div class="btns"><button class="cancel">Cancel</button><button class="ok">Set</button></div>
    </div>`;
  const $ = (q) => wrap.querySelector(q);
  const sliders = { h: $("[data-k=h]"), l: $("[data-k=l]"), s: $("[data-k=s]") };
  const paint = () => {
    $(".prev").style.background = hex;
    $(".hex").textContent = hex;
    sliders.h.value = h; sliders.l.value = Math.min(80, Math.max(20, l)); sliders.s.value = Math.max(15, s);
    sliders.h.style.background = "linear-gradient(90deg," + [0, 60, 120, 180, 240, 300, 359].map((x) => hslToHex(x, Math.max(s, 50), 50)).join(",") + ")";
    sliders.l.style.background = `linear-gradient(90deg,${hslToHex(h, s, 20)},${hslToHex(h, s, 50)},${hslToHex(h, s, 80)})`;
    sliders.s.style.background = `linear-gradient(90deg,${hslToHex(h, 15, l)},${hslToHex(h, 100, l)})`;
    wrap.querySelectorAll(".sw button").forEach((b) => b.classList.toggle("on", b.dataset.c === hex));
  };
  Object.values(sliders).forEach((el) => el.addEventListener("input", () => {
    h = +sliders.h.value; l = +sliders.l.value; s = +sliders.s.value;
    hex = hslToHex(h, s, l);
    paint();
  }));
  const close = (picked) => { wrap.remove(); picked ? onPick(picked) : onCancel?.(); };
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) return close(null);
    const sw = e.target.closest(".sw button");
    if (sw) { hex = sw.dataset.c; ({ h, s, l } = hexToHsl(hex)); return paint(); }
    if (e.target.closest(".cancel")) return close(null);
    if (e.target.closest(".ok")) return close(hex);
  });
  paint();
  document.body.appendChild(wrap);
}

// Shared color picker for the family cards (People, Shopping stores, …):
//   const hex = await window.familyPickColor("#3B82F6", "Alex's color");  // null if cancelled
window.familyPickColor = (initial, title) =>
  new Promise((resolve) => openPicker(initial, (hex) => resolve(String(hex).toUpperCase()), title, () => resolve(null)));

/* ---------- link viewer: outside links open inside the dashboard ---------- */
// The wall display has no browser buttons, so a link that replaced the page would strand it.
// Outside links (markdown links, picture/URL tap actions, window.open) open in an overlay
// with Back / Reload / Close instead.
let linkViewer = null;
const isExternal = (url) => {
  try {
    const u = new URL(url, location.href);
    return /^https?:$/.test(u.protocol) && u.origin !== location.origin;
  } catch { return false; }
};
function closeLinkViewer() { linkViewer?.remove(); linkViewer = null; }
function openLinkViewer(url) {
  closeLinkViewer();
  const u = new URL(url, location.href);
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:fixed;inset:0;z-index:2147482000;background:#fff;display:flex;flex-direction:column;font-family:Roboto,'Noto Sans',sans-serif;";
  wrap.innerHTML = `
    <style>
      .lv-bar { display:flex; align-items:center; gap:8px; padding:8px 10px; background:#6366F1; color:#fff; }
      .lv-bar button { font:inherit; font-size:1rem; font-weight:600; min-height:46px; min-width:46px; padding:0 16px; border:none; border-radius:12px; cursor:pointer; background:rgba(255,255,255,.18); color:#fff; }
      .lv-bar .lv-close { background:#fff; color:#4F46E5; }
      .lv-title { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:1rem; }
      .lv-title small { opacity:.8; margin-left:8px; }
      .lv-frame { flex:1; border:0; width:100%; background:#fff; }
    </style>
    <div class="lv-bar">
      <button class="lv-back" title="Back">← Back</button>
      <button class="lv-reload" title="Reload">⟳</button>
      <div class="lv-title">${u.hostname.replace(/^www\./, "")}<small>If the page stays blank, this site doesn't allow being shown here.</small></div>
      <button class="lv-close" title="Close">✕ Close</button>
    </div>
    <iframe class="lv-frame" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>`;
  const frame = wrap.querySelector("iframe");
  frame.src = u.href;
  let depth = 0;
  frame.addEventListener("load", () => { depth++; });
  wrap.querySelector(".lv-back").addEventListener("click", () => {
    // go back inside the page if we navigated within it, otherwise close
    if (depth > 1) { try { frame.contentWindow.history.back(); depth -= 2; return; } catch { /* cross-origin */ } }
    closeLinkViewer();
  });
  wrap.querySelector(".lv-reload").addEventListener("click", () => { frame.src = frame.src; });
  wrap.querySelector(".lv-close").addEventListener("click", closeLinkViewer);
  document.body.appendChild(wrap);
  linkViewer = wrap;
}
const nativeOpen = window.open.bind(window);

// Decide how to show an outside link:
//  - site allows embedding  -> in-dashboard viewer
//  - site refuses embedding -> wall display: floating GNOME Web window (via the local kiosk
//    service); other devices: a normal new browser tab
async function routeLink(url) {
  let frameable = true;
  try {
    const r = await hass()?.callApi("GET", `family_sync/frameable?url=${encodeURIComponent(url)}`);
    frameable = r?.frameable !== false;
  } catch { /* check unavailable: try the viewer */ }
  if (frameable) return openLinkViewer(url);
  if (isKiosk()) {
    try {
      const r = await fetch("http://127.0.0.1:8765/open", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }),
      });
      if (r.ok) return;
    } catch { /* fall back to the viewer */ }
    return openLinkViewer(url);
  }
  nativeOpen(url, "_blank", "noopener");
}
window.familyOpenLink = routeLink;

// 1) clicks on outside links anywhere in the dashboard (across shadow DOM)
window.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0) return;
  const a = e.composedPath().find((n) => n instanceof HTMLAnchorElement && n.href);
  if (!a || !isExternal(a.href)) return;
  e.preventDefault();
  e.stopPropagation();
  routeLink(a.href);
}, true);

// 2) Home Assistant "url" actions (e.g. tapping the hurricane outlook map) use window.open
window.open = (url, target, features) => {
  if (url && isExternal(String(url))) { routeLink(String(url)); return null; }
  return nativeOpen(url, target, features);
};

/* ---------- helpers ---------- */
function deepQueryAll(root, selector, out = []) {
  if (!root || !root.querySelectorAll) return out;
  root.querySelectorAll(selector).forEach((e) => out.push(e));
  root.querySelectorAll("*").forEach((e) => e.shadowRoot && deepQueryAll(e.shadowRoot, selector, out));
  return out;
}
const haEl = () => document.querySelector("home-assistant");
const hass = () => haEl()?.hass;

/* ---------- 1. event color buttons ---------- */
function currentColor(text) {
  const m = String(text || "").match(/^\s*color:\s*(#[0-9a-f]{3,8}|[a-z]+)\s*$/im);
  return m ? m[1].toLowerCase() : null;
}

function setColor(textarea, name) {
  let text = String(textarea.value || "").replace(COLOR_LINE, "").replace(/\n{3,}/g, "\n\n").trim();
  if (name) text = text ? `${text}\n\nColor: ${name}` : `Color: ${name}`;
  textarea.value = text;
  textarea.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  textarea.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
}

function decorateForm(textarea) {
  if (textarea.dataset.familyColors) return;
  textarea.dataset.familyColors = "1";
  const group = textarea.closest(".form-group") || textarea.parentElement;
  const row = document.createElement("div");
  row.className = "form-group family-color-row";
  row.innerHTML = `
    <style>
      .family-color-row .fc-label { font-weight: 600; margin-bottom: 8px; display:block; }
      .family-color-row .fc-chips { display:flex; flex-wrap:wrap; gap:10px; }
      .family-color-row button { width:40px; height:40px; border-radius:50%; border:3px solid transparent; cursor:pointer;
        box-shadow: 0 1px 3px rgba(0,0,0,.25); padding:0; }
      .family-color-row button.none { background: repeating-linear-gradient(45deg,#fff,#fff 5px,#e5e7eb 5px,#e5e7eb 10px); }
      .family-color-row button.sel { border-color: var(--primary-text-color, #111); transform: scale(1.12); }
      .family-color-row button.add { background: conic-gradient(#ef4444,#f59e0b,#eab308,#22c55e,#06b6d4,#3b82f6,#a855f7,#ec4899,#ef4444);
        color:#fff; font-size:22px; font-weight:700; line-height:34px; text-shadow:0 1px 2px rgba(0,0,0,.6); }
      .family-color-row .sep { width:1px; background: var(--divider-color,#ddd); margin: 4px 2px; }
    </style>
    <span class="fc-label">Color</span>
    <div class="fc-chips"></div>`;
  group.parentElement.insertBefore(row, group);
  const chips = row.querySelector(".fc-chips");
  const render = () => {
    const cur = currentColor(textarea.value);
    const recent = recentColors();
    // a custom color already on this event shows even if it isn't in "recent"
    if (cur && cur.startsWith("#") && !recent.some((c) => c.toLowerCase() === cur)) recent.unshift(cur);
    const chip = (val, bg, title, cls = "") =>
      `<button type="button" class="${cls} ${String(val).toLowerCase() === (cur || "") ? "sel" : ""}" data-c="${val}" title="${title}" style="${bg ? `background:${bg}` : ""}"></button>`;
    chips.innerHTML =
      `<button type="button" class="none ${cur ? "" : "sel"}" data-c="" title="Calendar color"></button>` +
      FAMILY_EVENT_COLORS.map(([n, c]) => chip(n, c, n)).join("") +
      (recent.length ? `<span class="sep"></span>` + recent.map((c) => chip(c, c, c)).join("") : "") +
      `<button type="button" class="add" data-add="1" title="Custom color">+</button>`;
  };
  row.addEventListener("click", (e) => {
    const add = e.target.closest("button[data-add]");
    if (add) {
      e.preventDefault();
      const cur = currentColor(textarea.value);
      openPicker(cur && cur.startsWith("#") ? cur : NAMED[cur] || null, (hex) => {
        hex = String(hex).toUpperCase();
        rememberColor(hex);
        setColor(textarea, hex);
        render();
      });
      return;
    }
    const b = e.target.closest("button[data-c]");
    if (!b) return;
    e.preventDefault();
    setColor(textarea, b.dataset.c);
    render();
  });
  const refresh = render;
  textarea.addEventListener("input", refresh);
  refresh();
}

let scanTimer = null;
function scanForForms() {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    deepQueryAll(document, "textarea#event-description").forEach(decorateForm);
  }, 250);
}
window.addEventListener("click", scanForForms, true);

/* ---------- 2. wall display only ---------- */
function isKiosk() {
  return hass()?.user?.name === KIOSK_USER;
}

function applyKioskPrefs() {
  const ha = haEl();
  const h = hass();
  if (!ha || !h) return;
  if (h.selectedTheme?.theme !== KIOSK_THEME || h.selectedTheme?.dark) {
    ha.dispatchEvent(new CustomEvent("settheme", { detail: { theme: KIOSK_THEME, dark: false }, bubbles: true, composed: true }));
  }
  if (h.dockedSidebar !== "always_hidden") {
    ha.dispatchEvent(new CustomEvent("hass-dock-sidebar", { detail: { dock: "always_hidden" }, bubbles: true, composed: true }));
  }
  // No keyboard shortcuts on the wall display (stray on-screen-keyboard keys could open Assist/search)
  if (h.enableShortcuts !== false) {
    ha.dispatchEvent(new CustomEvent("hass-enable-shortcuts", { detail: false, bubbles: true, composed: true }));
  }
  // Hide Search, Assist and the "+" menu in the top bar
  deepQueryAll(document, "hui-root").forEach((root) => {
    const sr = root.shadowRoot;
    if (!sr || sr.getElementById("family-kiosk-hide2")) return;
    sr.getElementById("family-kiosk-hide")?.remove();
    const style = document.createElement("style");
    style.id = "family-kiosk-hide2";
    // The wall display (non-admin) only has Search + Assist on the right of the top bar: hide that whole group.
    style.textContent = `
      .action-items ha-icon-button,
      .action-items ha-dropdown,
      .action-items ha-button-menu,
      .action-items ha-tooltip { display: none !important; }`;
    sr.appendChild(style);
  });
}

let overlay = null;
let idleTimer = null;
function showSaver() {
  if (overlay) return;
  overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:#000;z-index:2147483647;cursor:none;touch-action:none;";
  const swallow = (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };
  const wake = (e) => {
    swallow(e);
    const el = overlay;
    overlay = null;
    // keep the overlay a moment so the rest of this tap (click/up) is swallowed too
    setTimeout(() => el && el.remove(), 400);
    resetIdle();
  };
  ["click", "pointerup", "touchend", "mouseup"].forEach((t) => overlay.addEventListener(t, swallow, true));
  ["pointerdown", "touchstart", "mousedown", "keydown"].forEach((t) => overlay.addEventListener(t, wake, true));
  document.body.appendChild(overlay);
  goHome();
}
function goHome() {
  closeLinkViewer();
  if (location.pathname !== HOME_PATH) {
    history.replaceState(null, "", HOME_PATH);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
  }
}
function resetIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => isKiosk() && showSaver(), IDLE_MS);
}

/* ---------- 3. reload open screens after an update ---------- */
// An update needs a Home Assistant restart, which makes every open screen reconnect. Each
// then gets the installed version and, if its own files are older, reloads when it is free
// (or straight away with the "Update ready" button in the top bar):
//  - wall display: only while its screensaver is showing
//  - other devices: only on this dashboard, unused for a few minutes, with nothing half-done
const ASLEEP_KEY = "family-reload-asleep";
const TRIES_KEY = "family-reload-tries";
const FREE_MS = 5 * 60 * 1000;
const MY_VERSION = import.meta.url.split("/family_sync_files/")[1]?.split("/")[0];
let newVersion = null;
let gaveUp = false;
let touched = false;
let lastUse = Date.now();
["pointerdown", "keydown", "wheel"].forEach((t) =>
  window.addEventListener(t, () => { touched = true; lastUse = Date.now(); }, { capture: true, passive: true }));

function isTyping() {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return /^(INPUT|TEXTAREA)$/.test(el?.tagName) && !!el.value;
}
function isFree() {
  if (isKiosk()) return !!overlay;
  return location.pathname.startsWith("/family-calendar") && !/[?&]edit=1/.test(location.search)
    && Date.now() - lastUse > FREE_MS && !linkViewer && !isTyping();
}
// The button sits in the dashboard's top bar and only exists while this screen is out of date.
function showUpdateButton() {
  const wanted = newVersion && location.pathname.startsWith("/family-calendar");
  deepQueryAll(document, "hui-root").forEach((root) => {
    const bar = root.shadowRoot?.querySelector(".action-items");
    const old = root.shadowRoot?.getElementById("family-update");
    if (!wanted) return old?.remove();
    if (!bar || old) return;
    const b = document.createElement("button");
    b.id = "family-update";
    b.textContent = "⟳ Update ready";
    b.style.cssText = "font:600 1rem Roboto,'Noto Sans',sans-serif;min-height:44px;padding:0 18px;margin:0 8px;border:0;border-radius:22px;background:#fff;color:#4F46E5;cursor:pointer;white-space:nowrap;";
    b.addEventListener("click", () => location.reload());
    bar.prepend(b);
  });
}
function reloadIfFree() {
  showUpdateButton();
  if (!newVersion || gaveUp || !hass()?.connected || !isFree()) return;
  // A browser may serve its saved copy of the page once or twice, so allow a few tries, but never loop.
  const [version, n] = (sessionStorage.getItem(TRIES_KEY) || "").split("|");
  const tries = version === newVersion ? Number(n) : 0;
  if (tries >= 3) { gaveUp = true; return; } // the button stays
  sessionStorage.setItem(TRIES_KEY, `${newVersion}|${tries + 1}`);
  if (overlay) sessionStorage.setItem(ASLEEP_KEY, "1");
  location.reload();
}

let checking = false;
async function checkVersion() {
  if (checking) return;
  checking = true;
  // Right after a restart the integration may not have started yet
  for (let i = 0; i < 60; i++) {
    try {
      const { version } = await hass().connection.sendMessagePromise({ type: "family_sync/version" });
      newVersion = version === MY_VERSION ? null : version;
      gaveUp = false;
      showUpdateButton();
      break;
    } catch { await new Promise((r) => setTimeout(r, 10000)); }
  }
  checking = false;
}
function watchVersion() {
  const conn = hass()?.connection;
  if (!conn) return setTimeout(watchVersion, 2000);
  conn.addEventListener("ready", checkVersion);
  checkVersion();
  setInterval(reloadIfFree, 10000);
  document.addEventListener("visibilitychange", () => document.hidden || reloadIfFree());
}
if (MY_VERSION) watchVersion();

/* ---------- 4. voice: show what the wall display heard and answered ---------- */
// While the wall display's voice device is listening, thinking or answering, a panel shows
// its state on top of everything (the screensaver too). If the Assist Chat Display
// integration is installed, the panel also shows what was said and the answer as text.
// It closes a few seconds after the answer, or when tapped.
const VOICE_LABELS = { listening: "Listening…", processing: "Thinking…", responding: "Answering…" };
const VOICE_LINGER_MS = 10 * 1000;
let voicePanel = null;
let voiceCard = null;
let voiceHideTimer = null;
let voiceDismissed = false; // tapped away: stay closed until this conversation ends

function voiceSatellite() {
  const all = Object.values(hass()?.states || {}).filter((s) => s.entity_id.startsWith("assist_satellite."));
  return all.find((s) => String(s.attributes.friendly_name || "").toLowerCase().startsWith(KIOSK_USER.toLowerCase()))
    || (all.length === 1 ? all[0] : null);
}
function closeVoicePanel() {
  clearTimeout(voiceHideTimer);
  voiceHideTimer = null;
  voicePanel?.remove();
  voicePanel = null;
  voiceCard = null;
}
function showVoicePanel(sat) {
  if (!voicePanel) {
    voicePanel = document.createElement("div");
    voicePanel.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;"
      + "background:rgba(0,0,0,.55);font-family:Roboto,'Noto Sans',sans-serif;";
    voicePanel.innerHTML = `<div class="box" style="width:min(900px,92vw);max-height:88vh;display:flex;flex-direction:column;gap:12px;
      background:#fff;color:#111827;border-radius:28px;padding:24px 28px;box-shadow:0 20px 60px rgba(0,0,0,.4);">
      <div class="state" style="display:flex;align-items:center;gap:14px;font:700 2.8rem Roboto,'Noto Sans',sans-serif;">
        <span class="dot" style="width:30px;height:30px;border-radius:50%;background:#4F46E5;flex:none;"></span><span class="label"></span>
      </div><div class="chat"></div></div>`;
    // a tap anywhere closes it and never presses what's underneath
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    ["click", "pointerup", "touchend", "mouseup"].forEach((t) => voicePanel.addEventListener(t, swallow, true));
    ["pointerdown", "touchstart", "mousedown"].forEach((t) => voicePanel.addEventListener(t, (e) => {
      swallow(e);
      const el = voicePanel;
      voicePanel = null;
      voiceCard = null;
      voiceDismissed = true;
      setTimeout(() => el?.remove(), 400);
    }, true));
    document.body.appendChild(voicePanel);
    const Card = customElements.get("assist-chat-display-card");
    if (Card) {
      voiceCard = document.createElement("assist-chat-display-card");
      try {
        voiceCard.setConfig({ entity: sat.entity_id, max_messages: 4, message_max_age: 120, display_scale: 160,
          height_mode: "custom", height: "min(60vh, 560px)", show_header: false });
        voicePanel.querySelector(".chat").appendChild(voiceCard);
      } catch { voiceCard = null; }
    }
  }
  if (voiceCard) voiceCard.hass = hass();
  const label = VOICE_LABELS[sat.state];
  voicePanel.querySelector(".label").textContent = label || "";
  voicePanel.querySelector(".state").style.display = label ? "flex" : "none";
  voicePanel.querySelector(".dot").style.background = sat.state === "listening" ? "#DC2626" : "#4F46E5";
}
// The chat card is loaded by dashboards that list it as a resource; load it here too in case.
let chatCardTried = false;
function loadChatCard() {
  if (chatCardTried || customElements.get("assist-chat-display-card")) return;
  chatCardTried = true;
  import("/assist_chat_display/assist-chat-display-card.js").catch(() => {});
}
function voiceTick() {
  loadChatCard();
  const sat = voiceSatellite();
  if (!sat) return;
  const active = sat.state in VOICE_LABELS;
  if (!active) voiceDismissed = false;
  if (active && voiceDismissed) return;
  if (active) {
    clearTimeout(voiceHideTimer);
    voiceHideTimer = null;
    showVoicePanel(sat);
  } else if (voicePanel) {
    showVoicePanel(sat); // keep the answer on screen for a moment
    if (!voiceHideTimer) voiceHideTimer = setTimeout(closeVoicePanel, VOICE_LINGER_MS);
  }
}

// Someone said "wake up" or "calendar": close the screensaver and the voice panel.
function showDisplay(view) {
  voiceDismissed = true; // keeps the panel closed until this conversation ends
  closeVoicePanel();
  overlay?.remove();
  overlay = null;
  if (view === "calendar") goHome();
  resetIdle();
}
function watchDisplay() {
  const conn = hass().connection;
  const subscribe = async () => {
    // Right after a restart the integration may not have started yet
    for (let i = 0; i < 60; i++) {
      try {
        await conn.subscribeMessage((m) => showDisplay(m.view), { type: "family_sync/display" }, { resubscribe: false });
        return;
      } catch { await new Promise((r) => setTimeout(r, 10000)); }
    }
  };
  conn.addEventListener("ready", subscribe);
  subscribe();
}

/* ---------- start the wall display features ---------- */
let kioskStarted = false;
function kioskLoop() {
  if (!isKiosk()) return;
  applyKioskPrefs();
  if (kioskStarted) return;
  kioskStarted = true;
  if (sessionStorage.getItem(ASLEEP_KEY)) { // reloaded while asleep: stay asleep
    sessionStorage.removeItem(ASLEEP_KEY);
    if (!touched) showSaver();
  }
  ["pointerdown", "touchstart", "keydown", "wheel", "mousemove"].forEach((t) =>
    window.addEventListener(t, () => { if (!overlay) resetIdle(); }, { capture: true, passive: true }));
  resetIdle();
  setInterval(voiceTick, 400);
  watchDisplay();
}
setInterval(kioskLoop, 5000);
setTimeout(kioskLoop, 1500);
