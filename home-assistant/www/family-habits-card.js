// Family habits card.
// Lanes come from the People list (todo.family). Tap a person's header for their week view.
// Each habit is an item in habits_entity; its description holds:
//   Who: Alex
//   Slots: Morning, Night          (or)   Count: 7
//   Done: 2026-11-27 | Morning     (or)   Done: 2026-11-27 | 3      <- today's progress
//   Log: 2026-11-25:2/2 2026-11-26:1/2 2026-11-27:1/2               <- daily history (~6 weeks)
import { FamilyPeople, pickPeople } from "./family-people.js?v=3";

const SLOT_ICON = { Morning: "☀️", Night: "🌙" };
const EVERYONE = "__everyone__";
const LOG_DAYS = 42;
const RANGES = [["7", "Week"], ["14", "2 weeks"], ["28", "4 weeks"]];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => ymd(new Date());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - x.getDay()); return x; }; // Sunday
const field = (desc, key) => {
  const m = String(desc || "").match(new RegExp(`^\\s*${key}:\\s*(.*?)\\s*$`, "im"));
  return m ? m[1] : "";
};

function parseHabit(item) {
  const d = item.description || "";
  const count = parseInt(field(d, "Count"), 10);
  const slots = field(d, "Slots").split(",").map((s) => s.trim()).filter(Boolean);
  const [date, prog = ""] = field(d, "Done").split("|").map((s) => s.trim());
  const isToday = date === today();
  const log = {};
  field(d, "Log").split(/\s+/).filter(Boolean).forEach((e) => {
    const [day, frac] = e.split(":");
    const [n, t] = (frac || "").split("/").map(Number);
    if (day && t) log[day] = { n, t };
  });
  const h = { uid: item.uid, name: item.summary, who: field(d, "Who"), log };
  if (count > 0) {
    Object.assign(h, { kind: "count", target: count, done: isToday ? Math.min(parseInt(prog, 10) || 0, count) : 0 });
    h.total = count; h.n = h.done;
  } else {
    h.kind = "slots";
    h.slots = slots.length ? slots : ["Morning"];
    h.doneSlots = isToday ? prog.split(",").map((s) => s.trim()).filter(Boolean) : [];
    h.total = h.slots.length; h.n = h.slots.filter((s) => h.doneSlots.includes(s)).length;
  }
  h.complete = h.n >= h.total;
  // today's entry always reflects live progress
  h.log[today()] = { n: h.n, t: h.total };
  // streak: consecutive full days ending today (or yesterday if today isn't finished yet)
  let streak = 0;
  let day = h.complete ? new Date() : addDays(new Date(), -1);
  while (true) {
    const e = h.log[ymd(day)];
    if (!e || e.n < e.t) break;
    streak++;
    day = addDays(day, -1);
  }
  h.streak = streak;
  return h;
}

function describe(h, progress, n) {
  const lines = [`Who: ${h.who}`, h.kind === "count" ? `Count: ${h.target}` : `Slots: ${h.slots.join(", ")}`];
  if (progress !== null && progress !== "" && progress !== 0) lines.push(`Done: ${today()} | ${progress}`);
  const log = { ...h.log };
  if (n > 0) log[today()] = { n, t: h.total };
  else delete log[today()];
  const cutoff = ymd(addDays(new Date(), -LOG_DAYS));
  const entries = Object.keys(log).filter((d) => d >= cutoff && log[d].n > 0).sort().map((d) => `${d}:${log[d].n}/${log[d].t}`);
  if (entries.length) lines.push(`Log: ${entries.join(" ")}`);
  return lines.join("\n");
}

class FamilyHabitsCard extends HTMLElement {
  setConfig(config) {
    if (!config.habits_entity) throw new Error("habits_entity is required");
    this._config = { title: "Habits", family_entity: "todo.family", ...config };
    this._items = [];
    this._editing = false;
    this._confirm = null;
    this._person = null;
    this._range = "7";
    this._offset = 0; // weeks back
    this._people = new FamilyPeople(() => { this._renderWho(); this._render(); });
  }

  set hass(hass) {
    this._hass = hass;
    if (!this.shadowRoot) this._build();
    if (!this._unsub) this._subscribe();
    this._people.connect(hass, this._config.family_entity);
  }
  connectedCallback() {
    if (this._hass && !this._unsub) this._subscribe();
    if (this._hass) this._people.connect(this._hass, this._config.family_entity);
    clearInterval(this._tick);
    this._tick = setInterval(() => this._render(), 60 * 1000); // midnight rollover / part of day
  }
  disconnectedCallback() {
    this._unsub?.then((u) => u && u()).catch(() => {});
    this._unsub = null;
    this._people.disconnect();
    clearInterval(this._tick);
  }
  getCardSize() { return 8; }

  _subscribe() {
    if (!this._hass?.connection) return;
    this._unsub = this._hass.connection.subscribeMessage(
      (msg) => { this._items = msg.items || []; this._render(); },
      { type: "todo/item/subscribe", entity_id: this._config.habits_entity }
    );
  }

  _names() { return this._people.names(); }
  _color(name) { return this._people.color(name); }
  _partOfDay() { const h = new Date().getHours(); return h < 12 ? "Morning" : h >= 17 ? "Night" : null; }
  _habits() { return this._items.map(parseHabit); }

  _update(h, progress, n) {
    return this._hass.callService("todo", "update_item", { item: h.uid, description: describe(h, progress, n) },
      { entity_id: this._config.habits_entity });
  }

  /* ---------- actions ---------- */
  async _add() {
    const r = this.shadowRoot;
    const name = r.getElementById("hname").value.trim();
    const who = r.getElementById("hwho").value;
    const how = r.getElementById("hhow").value;
    const n = parseInt(r.getElementById("hcount").value, 10) || 0;
    const msg = r.querySelector(".msg");
    if (!name) { msg.textContent = "Type a habit name first."; return; }
    if (!who) { msg.textContent = "Add people on the People tab first."; return; }
    if (how === "count" && (n < 1 || n > 20)) { msg.textContent = "Pick a number from 1 to 20."; return; }
    const slots = { both: ["Morning", "Night"], morning: ["Morning"], night: ["Night"] }[how];
    const people = who === EVERYONE ? this._names() : [who];
    for (const p of people) {
      const h = { who: p, kind: how === "count" ? "count" : "slots", target: n, slots, log: {}, total: 1 };
      await this._hass.callService("todo", "add_item", { item: name, description: describe(h, null, 0) },
        { entity_id: this._config.habits_entity });
    }
    r.getElementById("hname").value = "";
    msg.textContent = `Added "${name}"${people.length > 1 ? " for everyone" : ` for ${people[0]}`}.`;
  }
  _toggleSlot(h, slot) {
    const done = h.doneSlots.includes(slot) ? h.doneSlots.filter((s) => s !== slot) : [...h.doneSlots, slot];
    const ordered = h.slots.filter((s) => done.includes(s));
    this._update(h, ordered.join(", "), ordered.length);
  }
  _tapDot(h, i) {
    const next = i + 1 === h.done ? h.done - 1 : Math.max(h.done, i + 1);
    const v = Math.max(0, Math.min(h.target, next));
    this._update(h, v, v);
  }
  // Copy a habit (same name + schedule, fresh history) to other people.
  async _share(h) {
    const habits = this._habits();
    const has = (n) => habits.some((x) => x.who === n && x.name.trim().toLowerCase() === h.name.trim().toLowerCase());
    const people = this._people.list.filter((p) => p.name !== h.who)
      .map((p) => ({ name: p.name, color: p.color, disabled: has(p.name), note: has(p.name) ? "Already has it" : "" }));
    const chosen = await pickPeople({ title: `Share “${h.name}” with`, people });
    if (!chosen?.length) return;
    for (const n of chosen) {
      const copy = { who: n, kind: h.kind, target: h.target, slots: h.slots, log: {}, total: h.total };
      await this._hass.callService("todo", "add_item", { item: h.name, description: describe(copy, null, 0) },
        { entity_id: this._config.habits_entity });
    }
    this.shadowRoot.querySelector(".msg").textContent = `Shared “${h.name}” with ${chosen.join(", ")}.`;
  }

  _remove(uid) {
    return this._hass.callService("todo", "remove_item", { item: [uid] }, { entity_id: this._config.habits_entity });
  }

  /* ---------- UI ---------- */
  _build() {
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; }
        ha-card { padding: 16px; }
        .top { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom: 6px; }
        h1 { font-size:1.6rem; margin: 0 10px 0 0; }
        .add { display:flex; gap:8px; flex-wrap:wrap; flex:1; align-items:center; }
        input, select { font: inherit; font-size:1.05rem; padding: 0 12px; min-height:48px; border-radius:12px; border:1px solid var(--divider-color); background: var(--card-background-color); color: var(--primary-text-color); box-sizing:border-box; }
        #hname { flex: 1; min-width: 200px; }
        #hcount { width: 90px; }
        button { font: inherit; cursor:pointer; border:none; border-radius:12px; }
        .btn { min-height:48px; padding: 0 20px; background: var(--primary-color); color: var(--text-primary-color,#fff); font-weight:600; font-size:1.05rem; }
        .ghost { background: transparent; color: var(--secondary-text-color); min-height:40px; padding: 0 12px; }
        .msg { min-height: 1.3em; color: var(--secondary-text-color); font-size:.95rem; margin: 4px 2px 12px; }
        .lanes { display:grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
        .lane { --c: #888; border-radius:20px; background: color-mix(in srgb, var(--c) 13%, var(--card-background-color)); min-height: 300px; display:flex; flex-direction:column; box-shadow: 0 4px 14px color-mix(in srgb, var(--c) 18%, transparent); }
        .lane-head { background: var(--c); color:#fff; border-radius: 20px 20px 0 0; padding: 12px 16px; font-weight:600; font-size:1.15rem; display:flex; justify-content:space-between; align-items:center; gap:8px; }
        .open { background:none; color:#fff; font-weight:600; font-size:1.15rem; padding: 4px 0; display:flex; align-items:center; gap:6px; }
        .open::after { content: "›"; font-size: 1.4rem; opacity:.85; }
        .hr { display:flex; align-items:center; gap:8px; }
        .clear { background: rgba(255,255,255,.92); color: var(--c); font-weight:600; font-size:.9rem; min-height:34px; padding: 0 12px; border-radius:999px; }
        .count { background: rgba(255,255,255,.25); border-radius:999px; padding: 2px 10px; font-size:.9rem; font-weight:500; }
        .list { padding: 12px; display:flex; flex-direction:column; gap:10px; }
        .habit { background: var(--card-background-color); border-radius: 14px; padding: 12px; border-left: 5px solid var(--c); box-shadow: 0 1px 3px rgba(0,0,0,.08); display:flex; flex-direction:column; gap:10px; }
        .habit.complete { opacity: .7; }
        .row { display:flex; align-items:center; gap:8px; }
        .name { font-size: 1.1rem; font-weight:500; flex:1; }
        .streak { font-size:.9rem; color: var(--secondary-text-color); white-space:nowrap; }
        .check { color: var(--c); font-size: 1.3rem; font-weight:700; }
        .pencil { width:48px; height:48px; min-width:48px; border-radius:50%; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); display:flex; align-items:center; justify-content:center; }
        .pencil.on { background: var(--primary-color); color: var(--text-primary-color,#fff); }
        .rename { flex:1; font: inherit; font-size:1.05rem; padding: 8px 10px; min-height:44px; border-radius:10px; border:2px solid var(--c); min-width:0; }
        .share { width:40px; height:40px; min-width:40px; border-radius:50%; background: color-mix(in srgb, var(--c) 18%, var(--card-background-color)); color: var(--c); display:flex; align-items:center; justify-content:center; }
        .x { background: var(--error-color,#ef4444); color:#fff; width:32px; height:32px; border-radius:50%; }
        .slots { display:flex; gap:8px; flex-wrap:wrap; }
        .slot { min-height:46px; padding: 0 16px; font-size: 1rem; background: var(--secondary-background-color, #f3f4f6); color: var(--primary-text-color); border: 2px solid transparent; }
        .slot.now { border-color: var(--c); }
        .slot.on { background: var(--c); color:#fff; }
        .dots { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
        .dot { width:38px; height:38px; border-radius:50%; border: 3px solid var(--c); background: transparent; padding:0; }
        .dot.on { background: var(--c); }
        .tally { font-size: .95rem; color: var(--secondary-text-color); margin-left: 4px; }
        .empty { color: var(--secondary-text-color); text-align:center; padding: 24px 8px; }
        .more { align-self:center; }
        /* person view */
        .pv-head { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom: 14px; }
        .back { min-height:44px; padding: 0 14px; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); font-weight:600; }
        .pv-name { font-size: 1.7rem; font-weight:700; display:flex; align-items:center; gap:10px; }
        .pv-name .sw { width:18px; height:18px; border-radius:50%; background: var(--c); }
        .seg { display:flex; background: var(--secondary-background-color,#f3f4f6); border-radius:12px; padding:3px; }
        .seg button { min-height:38px; padding: 0 14px; background:none; color: var(--primary-text-color); }
        .seg button.on { background: var(--c); color:#fff; font-weight:600; }
        .nav { display:flex; align-items:center; gap:6px; margin-left:auto; }
        .nav button { min-height:40px; min-width:44px; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); font-size:1.2rem; }
        .nav .lbl { min-width: 170px; text-align:center; font-weight:600; }
        .summary { display:flex; gap:12px; flex-wrap:wrap; margin-bottom: 14px; }
        .stat { background: color-mix(in srgb, var(--c) 12%, var(--card-background-color)); border-radius:14px; padding: 10px 16px; }
        .stat b { font-size: 1.4rem; display:block; }
        .gridwrap { overflow-x:auto; border-radius:16px; box-shadow: 0 2px 10px rgba(0,0,0,.06); background: var(--card-background-color); }
        table { border-collapse: collapse; width:100%; }
        th, td { padding: 8px 6px; text-align:center; border-bottom: 1px solid var(--divider-color); }
        th { font-size:.85rem; color: var(--secondary-text-color); font-weight:600; }
        th.today, td.today { background: color-mix(in srgb, var(--c) 12%, transparent); }
        th.today { color: var(--c); }
        th .dn { display:block; font-size:1.05rem; color: var(--primary-text-color); }
        td.hn { text-align:left; padding-left: 14px; font-weight:500; white-space:nowrap; }
        td.hn small { display:block; color: var(--secondary-text-color); font-weight:400; }
        .cell { width:34px; height:34px; border-radius:50%; margin:auto; display:flex; align-items:center; justify-content:center; font-size:.8rem; font-weight:700; }
        .cell.full { background: var(--c); color:#fff; }
        .cell.part { background: color-mix(in srgb, var(--c) 35%, transparent); color: var(--primary-text-color); }
        .cell.miss { border: 2px solid var(--divider-color); color: var(--secondary-text-color); }
        .cell.up { border: 2px dashed color-mix(in srgb, var(--c) 55%, transparent); }
        .cell.none { color: var(--disabled-text-color, #ccc); }
        .todaybox { margin-top: 18px; }
        .todaybox h2 { margin: 0 0 10px; font-size: 1.25rem; }
        .todaylist { display:grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
        .confirm { position:fixed; inset:0; background: rgba(0,0,0,.45); display:flex; align-items:center; justify-content:center; z-index:10; }
        .confirm[hidden] { display:none; }
        .confirm > div { color: var(--primary-text-color); background: var(--card-background-color); border-radius:18px; padding:22px; max-width:360px; display:flex; flex-direction:column; gap:14px; }
        .confirm .r { display:flex; gap:10px; justify-content:flex-end; }
        .danger { background: var(--error-color,#ef4444); color:#fff; min-height:44px; padding: 0 18px; font-weight:600; }
      </style>
      <ha-card>
        <div class="top">
          <h1>${esc(this._config.title)}</h1>
          <div class="add">
            <input id="hname" placeholder="New habit, e.g. Brush teeth" autocomplete="off">
            <select id="hwho"></select>
            <select id="hhow">
              <option value="both">Morning &amp; night</option>
              <option value="morning">Morning</option>
              <option value="night">Night</option>
              <option value="count">Times a day…</option>
            </select>
            <input id="hcount" type="number" min="1" max="20" value="7" hidden>
            <button class="btn" data-a="add">Add</button>
          </div>
          <button class="pencil" data-a="edit" title="Edit habits"><ha-icon icon="mdi:pencil"></ha-icon></button>
        </div>
        <div class="msg"></div>
        <div class="body"></div>
      </ha-card>
      <div class="confirm" hidden></div>`;
    const r = this.shadowRoot;
    r.getElementById("hhow").addEventListener("change", (e) => { r.getElementById("hcount").hidden = e.target.value !== "count"; });
    r.getElementById("hname").addEventListener("keydown", (e) => { if (e.key === "Enter") this._add(); });
    r.addEventListener("click", (e) => this._onClick(e));
    r.addEventListener("keydown", (e) => { if (e.target.matches?.(".rename") && e.key === "Enter") { e.preventDefault(); e.target.blur(); } });
    r.addEventListener("focusout", (e) => {
      const el = e.target;
      if (!el.matches?.(".rename")) return;
      const to = el.value.trim();
      if (to && to !== el.dataset.from) {
        this._hass.callService("todo", "update_item", { item: el.dataset.uid, rename: to }, { entity_id: this._config.habits_entity });
      } else el.value = el.dataset.from;
    });
  }

  _renderWho() {
    const sel = this.shadowRoot?.getElementById("hwho");
    if (!sel) return;
    const cur = this._person || sel.value;
    const people = this._names();
    sel.innerHTML = people.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("") +
      (people.length > 1 ? `<option value="${EVERYONE}">Everyone</option>` : "");
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }

  _onClick(e) {
    const t = e.target.closest("[data-a]");
    if (!t) return;
    const a = t.dataset.a;
    const h = t.dataset.uid ? this._habits().find((x) => x.uid === t.dataset.uid) : null;
    if (a === "add") this._add();
    else if (a === "edit") {
      this._editing = !this._editing;
      t.classList.toggle("on", this._editing);
      t.innerHTML = `<ha-icon icon="${this._editing ? "mdi:check" : "mdi:pencil"}"></ha-icon>`;
      t.title = this._editing ? "Done editing" : "Edit habits";
      this._render();
    }
    else if (a === "slot" && h) this._toggleSlot(h, t.dataset.slot);
    else if (a === "dot" && h) this._tapDot(h, Number(t.dataset.i));
    else if (a === "del" && h) { this._confirm = h; this._renderConfirm(); }
    else if (a === "share" && h) this._share(h);
    else if (a === "yes") { const c = this._confirm; this._confirm = null; this._renderConfirm(); this._remove(c.uid); }
    else if (a === "no") { this._confirm = null; this._renderConfirm(); }
    else if (a === "clear") this._setCleared(t.dataset.p, true);
    else if (a === "show") this._setCleared(t.dataset.p, false);
    else if (a === "person") { this._person = t.dataset.p; this._offset = 0; this._renderWho(); this._render(); }
    else if (a === "back") { this._person = null; this._render(); }
    else if (a === "range") { this._range = t.dataset.r; this._offset = 0; this._render(); }
    else if (a === "prev") { this._offset++; this._render(); }
    else if (a === "next") { this._offset = Math.max(0, this._offset - 1); this._render(); }
    else if (a === "thisweek") { this._offset = 0; this._render(); }
  }

  _renderConfirm() {
    const c = this.shadowRoot.querySelector(".confirm");
    if (!this._confirm) { c.hidden = true; c.innerHTML = ""; return; }
    c.innerHTML = `<div><div style="font-size:1.15rem;font-weight:600">Remove "${esc(this._confirm.name)}" for ${esc(this._confirm.who)}?</div>
      <div>Its history is removed too.</div>
      <div class="r"><button class="ghost" data-a="no">Cancel</button><button class="danger" data-a="yes">Remove</button></div></div>`;
    c.hidden = false;
  }

  _controlsHtml(h) {
    const now = this._partOfDay();
    if (h.kind === "count") {
      return `<div class="dots">${Array.from({ length: h.target }, (_, i) =>
        `<button class="dot ${i < h.done ? "on" : ""}" data-a="dot" data-uid="${esc(h.uid)}" data-i="${i}" aria-label="${i + 1}"></button>`).join("")}
        <span class="tally">${h.done}/${h.target}</span></div>`;
    }
    return `<div class="slots">${h.slots.map((s) =>
      `<button class="slot ${h.doneSlots.includes(s) ? "on" : ""} ${s === now ? "now" : ""}" data-a="slot" data-uid="${esc(h.uid)}" data-slot="${esc(s)}">${SLOT_ICON[s] || ""} ${esc(s)}</button>`).join("")}</div>`;
  }

  _habitHtml(h) {
    if (this._editing) {
      return `<div class="habit"><div class="row"><input class="rename" data-uid="${esc(h.uid)}" data-from="${esc(h.name)}" value="${esc(h.name)}" aria-label="Habit name">
        <button class="share" data-a="share" data-uid="${esc(h.uid)}" title="Share with someone else" aria-label="Share"><ha-icon icon="mdi:account-multiple-plus"></ha-icon></button>
        <button class="x" data-a="del" data-uid="${esc(h.uid)}" aria-label="Remove">✕</button></div></div>`;
    }
    return `<div class="habit ${h.complete ? "complete" : ""}">
      <div class="row"><span class="name">${esc(h.name)}</span>
        ${h.streak > 1 ? `<span class="streak">🔥 ${h.streak}</span>` : ""}
        ${this._editing ? `<button class="x" data-a="del" data-uid="${esc(h.uid)}" aria-label="Remove">✕</button>` : h.complete ? `<span class="check">✓</span>` : ""}</div>
      ${this._controlsHtml(h)}</div>`;
  }

  _render() {
    const body = this.shadowRoot?.querySelector(".body");
    if (!body || !this._hass) return;
    const habits = this._habits();
    if (this._person) return this._renderPerson(body, habits);
    const people = this._names();
    habits.forEach((h) => { if (h.who && !people.includes(h.who)) people.push(h.who); });
    if (!people.length) {
      body.innerHTML = `<div class="empty">No people yet. Add your family on the People tab.</div>`;
      return;
    }
    const order = (a, b) => a.name.localeCompare(b.name) || String(a.uid).localeCompare(String(b.uid));
    const cleared = this._cleared();
    body.innerHTML = `<div class="lanes">${people.map((p) => {
      const mine = habits.filter((h) => h.who === p).sort(order);
      const doneCount = mine.filter((h) => h.complete).length;
      const hide = cleared.includes(p);
      const shown = hide ? mine.filter((h) => !h.complete) : mine;
      let list = shown.map((h) => this._habitHtml(h)).join("");
      if (!mine.length) list = `<div class="empty">No habits yet</div>`;
      else if (!shown.length) list = `<div class="empty">All done for today 🎉</div>`;
      if (hide && doneCount) list += `<button class="ghost more" data-a="show" data-p="${esc(p)}">✓ ${doneCount} done today · Show</button>`;
      const clearBtn = doneCount && !hide ? `<button class="clear" data-a="clear" data-p="${esc(p)}">Clear done</button>` : "";
      return `<div class="lane" style="--c:${this._color(p)}">
        <div class="lane-head"><button class="open" data-a="person" data-p="${esc(p)}">${esc(p)}</button>
          <span class="hr">${clearBtn}<span class="count">${mine.length ? `${doneCount}/${mine.length} done` : "—"}</span></span></div>
        <div class="list">${list}</div></div>`;
    }).join("")}</div>`;
  }

  _renderPerson(body, habits) {
    const p = this._person;
    const c = this._color(p);
    const mine = habits.filter((h) => h.who === p).sort((a, b) => a.name.localeCompare(b.name));
    const days = Number(this._range);
    const start = addDays(startOfWeek(new Date()), -7 * this._offset - (days - 7));
    const cols = Array.from({ length: days }, (_, i) => addDays(start, i));
    const t = today();
    const first = cols[0], last = cols[cols.length - 1];
    const fmt = (d, o) => d.toLocaleDateString(undefined, o);
    const label = this._offset === 0 && days === 7 ? "This week" :
      `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, { month: "short", day: "numeric" })}`;

    let doneDays = 0, dueDays = 0;
    const rows = mine.map((h) => {
      const cells = cols.map((d) => {
        const k = ymd(d);
        const e = h.log[k];
        let cls, txt = "";
        if (k > t) { cls = "up"; }
        else if (e && e.n >= e.t) { cls = "full"; txt = "✓"; doneDays++; dueDays++; }
        else if (e && e.n > 0) { cls = "part"; txt = `${e.n}/${e.t}`; dueDays++; }
        else { cls = k === t ? "miss" : "miss"; txt = k === t ? "" : "–"; dueDays++; }
        return `<td class="${k === t ? "today" : ""}"><div class="cell ${cls}">${txt}</div></td>`;
      }).join("");
      const sub = h.kind === "count" ? `${h.target}× a day` : h.slots.join(" & ");
      return `<tr><td class="hn">${esc(h.name)}${h.streak > 1 ? ` · 🔥${h.streak}` : ""}<small>${esc(sub)}</small></td>${cells}</tr>`;
    }).join("");
    const head = cols.map((d) => `<th class="${ymd(d) === t ? "today" : ""}">${fmt(d, { weekday: "short" })}<span class="dn">${d.getDate()}</span></th>`).join("");
    const todayDone = mine.filter((h) => h.complete).length;
    const best = mine.reduce((m, h) => Math.max(m, h.streak), 0);

    body.innerHTML = `<div style="--c:${c}">
      <div class="pv-head">
        <button class="back" data-a="back">← Everyone</button>
        <span class="pv-name"><span class="sw"></span>${esc(p)}</span>
        <div class="seg">${RANGES.map(([v, l]) => `<button class="${this._range === v ? "on" : ""}" data-a="range" data-r="${v}">${l}</button>`).join("")}</div>
        <div class="nav"><button data-a="prev" aria-label="Earlier">‹</button><span class="lbl">${esc(label)}</span>
          <button data-a="next" aria-label="Later" ${this._offset === 0 ? "disabled" : ""}>›</button>
          ${this._offset ? `<button data-a="thisweek" style="font-size:.95rem;padding:0 12px">Today</button>` : ""}</div>
      </div>
      <div class="summary">
        <div class="stat"><b>${todayDone}/${mine.length}</b>done today</div>
        <div class="stat"><b>${dueDays ? Math.round((doneDays / dueDays) * 100) : 0}%</b>${days === 7 ? "this week" : "these weeks"} so far</div>
        <div class="stat"><b>🔥 ${best}</b>best streak</div>
      </div>
      ${mine.length ? `<div class="gridwrap"><table><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>` :
        `<div class="empty">No habits for ${esc(p)} yet. Add one above.</div>`}
      ${mine.length && this._offset === 0 ? `<div class="todaybox"><h2>Today</h2><div class="todaylist">${mine.map((h) => this._habitHtml(h)).join("")}</div></div>` : ""}
    </div>`;
  }

  // "Clear done" hides finished habits for the rest of today (per person, per browser).
  _cleared() {
    try {
      const v = JSON.parse(localStorage.getItem("family-habits-cleared") || "{}");
      return v.date === today() ? v.people || [] : [];
    } catch { return []; }
  }
  _setCleared(person, on) {
    const list = this._cleared().filter((p) => p !== person);
    if (on) list.push(person);
    try { localStorage.setItem("family-habits-cleared", JSON.stringify({ date: today(), people: list })); } catch {}
    this._render();
  }
}

customElements.define("family-habits-card", FamilyHabitsCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "family-habits-card", name: "Family habits", description: "Daily habits per person with a week view" });
