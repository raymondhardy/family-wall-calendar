/*
 * family-chores-card — swim-lane chore board for ChoreOps.
 * Lanes are built from ChoreOps' system dashboard helper, so every ChoreOps
 * profile automatically gets a lane. Chores assigned with "Anyone" use
 * completion_criteria shared_first and live in the Shared lane.
 */
import { FamilyPeople, pickPeople } from "./family-people.js?v=3";

const DONE_STATES = ["approved", "completed", "completed_by_other", "done"];
const FREQUENCIES = [
  ["none", "Once"],
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["biweekly", "Every 2 weeks"],
  ["monthly", "Monthly"],
];
// Fallback palette for people without a color in the card config (e.g. a new baby lane).
const COLORS = ["#F97316", "#06B6D4", "#EAB308", "#EF4444", "#14B8A6", "#A855F7"];
const DEFAULT_PERSON_COLORS = {}; // colors normally come from the People tab
const SHARED_COLOR = "#8B5CF6";

/* ---------- dates & schedule (person week view) ---------- */
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - x.getDay()); return x; };
const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const RANGES = [["7", "Week"], ["14", "2 weeks"], ["28", "4 weeks"]];
// Is a chore expected on this date? (null = no fixed day, e.g. weekly with no due date)
function scheduledOn(c, date) {
  const days = (c.days || []).map((d) => String(d).slice(0, 3).toLowerCase());
  const dayOk = !days.length || days.includes(DAY_KEYS[date.getDay()]);
  const due = c.due ? new Date(c.due) : null;
  const diffDays = due ? Math.round((startOfDay(date) - startOfDay(due)) / 86400000) : null;
  switch (c.freq) {
    case "daily": return dayOk;
    case "weekly": return due ? diffDays % 7 === 0 : days.length ? dayOk : null;
    case "biweekly": return due ? diffDays % 14 === 0 : null;
    case "monthly": return due ? date.getDate() === due.getDate() : null;
    default: return due ? diffDays === 0 : null;
  }
}
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

class FamilyChoresCard extends HTMLElement {
  setConfig(config) {
    this._config = {
      title: "Chores",
      system_helper: "sensor.system_choreops_dashboard_helper",
      shared_lane_name: "Shared",
      hide_done_once_after_hours: 24,
      ...config,
    };
    this._colors = { ...DEFAULT_PERSON_COLORS, ...(config.colors || {}) };
    this._sig = null;
    // People tab (todo.family) decides lane order and colors
    this._people = new FamilyPeople(() => { this._sig = null; if (this._hass) this.hass = this._hass; });
  }

  disconnectedCallback() { this._people?.disconnect(); }
  connectedCallback() { if (this._hass) this._people.connect(this._hass, this._config.family_entity || "todo.family"); }

  _color(name) {
    const fromPeople = this._people?.list.find((p) => p.name.toLowerCase() === String(name).toLowerCase());
    if (fromPeople) return fromPeople.color;
    if (this._colors[name]) return this._colors[name];
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return COLORS[h % COLORS.length];
  }

  set hass(hass) {
    this._hass = hass;
    if (!this.shadowRoot) this._build();
    this._people.connect(hass, this._config.family_entity || "todo.family");
    const model = this._model();
    const sig = JSON.stringify(model) + JSON.stringify(this._people.list);
    if (sig !== this._sig) {
      this._sig = sig;
      this._lastModel = model;
      this._renderLanes(model);
      this._renderWho(model);
    }
  }

  getCardSize() {
    return 8;
  }

  /* ---------- data ---------- */
  _model() {
    const st = this._hass.states;
    const sys = st[this._config.system_helper];
    const helperIds = Object.values(sys?.attributes?.user_dashboard_helpers || {});
    const people = [];
    const shared = new Map();
    for (const hid of helperIds) {
      const h = st[hid];
      if (!h) continue;
      const name = h.attributes.user_name || hid;
      const lane = { name, chores: [] };
      for (const c of h.attributes.chores || []) {
        const s = st[c.eid];
        const a = s?.attributes || {};
        const state = s?.state ?? c.state;
        const item = {
          name: c.name,
          state,
          eid: c.eid,
          due: a.due_date || null,
          days: a.applicable_days || [],
          freq: a.recurring_frequency || "",
          // Kiosk: "claim" works for anyone when ChoreOps kiosk mode is on;
          // chores are created with auto_approve so a claim completes them.
          button: a.claim_button_eid || a.approve_button_eid || null,
        };
        // One-time chores never reset: hide them a while after they're done.
        const finishedAt = Date.parse(a.last_approved || a.last_completed || "");
        if (
          (!item.freq || item.freq === "none") &&
          DONE_STATES.includes(state) &&
          finishedAt &&
          Date.now() - finishedAt > this._config.hide_done_once_after_hours * 3600 * 1000
        ) {
          continue;
        }
        if (String(a.completion_criteria || "").startsWith("shared")) {
          const key = c.name;
          const sc = shared.get(key) || { name: c.name, freq: item.freq, due: item.due, days: item.days, done: false, doneBy: null, who: [] };
          sc.who.push({ name, button: item.button, eid: c.eid, state });
          if (DONE_STATES.includes(state)) {
            sc.done = true;
            sc.doneBy = a.completed_by || a.claimed_by || sc.doneBy;
          }
          if (a.global_state && DONE_STATES.includes(a.global_state)) sc.done = true;
          shared.set(key, sc);
        } else {
          lane.chores.push(item);
        }
      }
      people.push(lane);
    }
    const sortChores = (a, b) => Number(a.done ?? DONE_STATES.includes(a.state)) - Number(b.done ?? DONE_STATES.includes(b.state)) || a.name.localeCompare(b.name);
    people.forEach((p) => p.chores.sort(sortChores));
    return { people, shared: [...shared.values()].sort(sortChores) };
  }

  /* ---------- layout ---------- */
  _build() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display:block; }
        ha-card { padding: 16px; }
        .top { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:16px; }
        h1 { font-size: 1.6rem; margin:0 12px 0 0; font-weight:600; }
        .add { display:flex; gap:8px; flex-wrap:wrap; align-items:center; flex:1; }
        .add input, .add select {
          font: inherit; font-size: 1.05rem; padding: 12px 14px; border-radius: 12px;
          border: 1px solid var(--divider-color); background: var(--card-background-color);
          color: var(--primary-text-color); min-height: 48px; box-sizing: border-box;
        }
        .add input { flex: 1 1 220px; min-width: 180px; }
        .add button, .chip, .done {
          font: inherit; cursor: pointer; border: none; border-radius: 12px; min-height: 48px;
        }
        .add button { padding: 0 22px; font-size: 1.05rem; font-weight: 600; background: var(--primary-color); color: var(--text-primary-color, #fff); }
        .add button:disabled { opacity: .5; cursor: default; }
        .msg { width:100%; font-size:.95rem; min-height:1.2em; color: var(--secondary-text-color); }
        .msg.err { color: var(--error-color, #db4437); }
        .lanes { display:grid; grid-auto-flow: column; grid-auto-columns: minmax(240px, 1fr); gap: 14px; overflow-x:auto; padding-bottom: 6px; }
        .lane { border-radius: 20px; background: color-mix(in srgb, var(--lane) 14%, var(--card-background-color)); display:flex; flex-direction:column; min-height: 320px; box-shadow: 0 4px 14px color-mix(in srgb, var(--lane) 18%, transparent); }
        .lane .chore { border-left: 5px solid var(--lane); }
        .lane .done { background: var(--lane); }
        .lane-head { padding: 14px 16px; border-radius: 20px 20px 0 0; color:#fff; display:flex; justify-content:space-between; align-items:center; font-weight:600; font-size:1.15rem; }
        .count { font-size:.9rem; font-weight:500; opacity:.95; background: rgba(255,255,255,.22); padding: 2px 10px; border-radius: 999px; }
        .list { padding: 10px; display:flex; flex-direction:column; gap:10px; }
        .chore { background: var(--card-background-color); border-radius: 12px; padding: 10px 12px; display:flex; flex-direction:column; gap:8px; box-shadow: var(--ha-card-box-shadow, 0 1px 2px rgba(0,0,0,.15)); }
        .row { display:flex; align-items:center; gap:10px; }
        .name { flex:1; font-size: 1.05rem; line-height:1.3; }
        .freq { font-size:.8rem; color: var(--secondary-text-color); }
        .chore.is-done .name { text-decoration: line-through; color: var(--secondary-text-color); }
        .chore.is-overdue { outline: 2px solid var(--error-color, #db4437); }
        .done { width: 52px; min-width:52px; font-size: 1.4rem; background: var(--primary-color); color: var(--text-primary-color, #fff); }
        .chore.is-done .done { background: var(--success-color, #43a047); cursor: default; }
        .chips { display:flex; gap:6px; flex-wrap:wrap; }
        .chip { padding: 0 14px; min-height: 40px; font-size: .95rem; color:#fff; }
        .empty { color: var(--secondary-text-color); text-align:center; padding: 24px 8px; font-size:.95rem; }
        .hint { margin-top: 12px; font-size: .85rem; color: var(--secondary-text-color); }
        .pencil { width:48px; height:48px; min-width:48px; border-radius:50%; border:none; cursor:pointer; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); display:flex; align-items:center; justify-content:center; }
        .pencil.on { background: var(--primary-color); color: var(--text-primary-color,#fff); }
        .rename { flex:1; font: inherit; font-size:1.05rem; padding: 8px 10px; border-radius:10px; border:2px solid var(--lane, var(--primary-color)); background: var(--card-background-color); color: var(--primary-text-color); min-width:0; }
        /* edit mode: name on its own line, buttons underneath (lanes can be narrow) */
        .row:has(.rename) { flex-wrap: wrap; justify-content: flex-end; }
        .row .rename { flex: 1 1 100%; }
        .share { width:44px; min-width:44px; height:44px; border-radius:50%; border:none; cursor:pointer; background: color-mix(in srgb, var(--lane, var(--primary-color)) 18%, var(--card-background-color)); color: var(--lane, var(--primary-color)); display:flex; align-items:center; justify-content:center; }
        .del { width:44px; min-width:44px; height:44px; border-radius:50%; border:none; cursor:pointer; background: var(--error-color,#ef4444); color:#fff; font-size:1.1rem; }
        .confirm { position:fixed; inset:0; background: rgba(0,0,0,.45); display:flex; align-items:center; justify-content:center; z-index:10; }
        .confirm[hidden] { display:none; }
        .confirm > div { color: var(--primary-text-color); background: var(--card-background-color); border-radius:18px; padding:22px; max-width:380px; display:flex; flex-direction:column; gap:14px; }
        .confirm .r { display:flex; gap:10px; justify-content:flex-end; }
        .confirm button { font: inherit; border:none; border-radius:12px; min-height:44px; padding: 0 18px; cursor:pointer; }
        .confirm .no { background:transparent; color: var(--secondary-text-color); }
        .confirm .yes { background: var(--error-color,#ef4444); color:#fff; font-weight:600; }
        .open { background:none; border:none; color:#fff; font: inherit; font-weight:600; font-size:1.15rem; cursor:pointer; padding: 2px 0; display:flex; align-items:center; gap:6px; }
        .open::after { content: "›"; font-size:1.4rem; opacity:.85; }
        .lanes[hidden], .pv[hidden], .hint[hidden] { display:none; }
        /* person view */
        .pv button { font: inherit; border:none; border-radius:12px; cursor:pointer; }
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
        .cell { width:34px; height:34px; border-radius:50%; margin:auto; display:flex; align-items:center; justify-content:center; font-size:.85rem; font-weight:700; }
        .cell.full { background: var(--c); color:#fff; }
        .cell.other { background: color-mix(in srgb, var(--c) 35%, transparent); }
        .cell.miss { border: 2px solid var(--divider-color); color: var(--secondary-text-color); }
        .cell.up { border: 2px dashed color-mix(in srgb, var(--c) 60%, transparent); }
        .legend { display:flex; gap:16px; flex-wrap:wrap; font-size:.85rem; color: var(--secondary-text-color); margin: 10px 4px; align-items:center; }
        .legend .cell { width:20px; height:20px; display:inline-flex; margin:0 6px 0 0; font-size:.7rem; vertical-align:middle; }
        .todaybox { margin-top: 18px; }
        .todaybox h2 { margin: 0 0 10px; font-size: 1.25rem; }
        .todaybox .lane { min-height: 0; }
        .empty2 { color: var(--secondary-text-color); padding: 20px; text-align:center; }
      </style>
      <ha-card>
        <div class="top">
          <h1></h1>
          <form class="add" autocomplete="off">
            <input name="chore" placeholder="Add a chore…" maxlength="60" />
            <select name="who"></select>
            <select name="freq">${FREQUENCIES.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
            <button type="submit">Add</button>
            <div class="msg"></div>
          </form>
          <button class="pencil" data-edit title="Edit chores"><ha-icon icon="mdi:pencil"></ha-icon></button>
        </div>
        <div class="lanes"></div>
        <div class="pv" hidden></div>
        <div class="hint">Tap ✓ to mark a chore done. Shared chores: tap the name of whoever did it. Tap a name for their week.</div>
      </ha-card>
      <div class="confirm" hidden></div>`;
    root.querySelector("h1").textContent = this._config.title;
    const form = root.querySelector("form");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      this._add(form);
    });
    root.querySelector(".pv").addEventListener("click", (e) => {
      const t = e.target.closest("[data-pv]");
      if (t) {
        const a = t.dataset.pv;
        if (a === "back") this._person = null;
        else if (a === "range") { this._range = t.dataset.r; this._offset = 0; }
        else if (a === "prev") this._offset++;
        else if (a === "next") this._offset = Math.max(0, this._offset - 1);
        else if (a === "today") this._offset = 0;
        return this._renderLanes(this._lastModel);
      }
      const btn = e.target.closest("[data-press]");
      if (btn && !btn.disabled) this._press(btn);
    });
    root.querySelector(".lanes").addEventListener("click", (e) => {
      const op = e.target.closest("[data-person]");
      if (op) { this._person = op.dataset.person; this._range = this._range || "7"; this._offset = 0; return this._renderLanes(this._lastModel); }
      const share = e.target.closest("[data-share]");
      if (share) return this._share(share.dataset.share);
      const del = e.target.closest("[data-del]");
      if (del) return this._askDelete(del.dataset.del);
      const btn = e.target.closest("[data-press]");
      if (btn && !btn.disabled) this._press(btn);
    });
    root.querySelector("[data-edit]").addEventListener("click", (e) => {
      this._editing = !this._editing;
      const b = e.currentTarget;
      b.classList.toggle("on", this._editing);
      b.innerHTML = `<ha-icon icon="${this._editing ? "mdi:check" : "mdi:pencil"}"></ha-icon>`;
      b.title = this._editing ? "Done editing" : "Edit chores";
      if (this._lastModel) this._renderLanes(this._lastModel);
    });
    const commit = (input) => {
      const from = input.dataset.from, to = input.value.trim();
      if (to && to !== from) this._rename(from, to);
      else input.value = from;
    };
    root.querySelector(".lanes").addEventListener("keydown", (e) => {
      if (e.target.matches(".rename") && e.key === "Enter") { e.preventDefault(); e.target.blur(); }
    });
    root.querySelector(".lanes").addEventListener("focusout", (e) => {
      if (e.target.matches(".rename")) commit(e.target);
    });
    root.querySelector(".confirm").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const name = this._confirmName;
      this._confirmName = null;
      e.currentTarget.hidden = true;
      if (b.classList.contains("yes") && name) this._delete(name);
    });
  }

  _askDelete(name) {
    this._confirmName = name;
    const c = this.shadowRoot.querySelector(".confirm");
    c.innerHTML = `<div><div style="font-size:1.15rem;font-weight:600">Delete “${esc(name)}”?</div>
      <div>It's removed for everyone it's assigned to.</div>
      <div class="r"><button class="no">Cancel</button><button class="yes">Delete</button></div></div>`;
    c.hidden = false;
  }

  // Assign an existing chore to more people (each gets their own ✓ in their lane).
  async _share(name) {
    const model = this._lastModel;
    if (!model) return;
    const assigned = new Set();
    model.people.forEach((p) => { if (p.chores.some((c) => c.name === name)) assigned.add(p.name); });
    model.shared.filter((s) => s.name === name).forEach((s) => s.who.forEach((w) => assigned.add(w.name)));
    const people = model.people.map((p) => ({
      name: p.name, color: this._color(p.name),
      disabled: assigned.has(p.name), note: assigned.has(p.name) ? "Already has it" : "",
    }));
    const chosen = await pickPeople({ title: `Share “${name}” with`, people });
    if (!chosen?.length) return;
    try {
      const r = await this._hass.callWS({ type: "call_service", domain: "choreops", service: "update_chore",
        service_data: { name }, return_response: true });
      const id = r?.response?.id;
      if (!id) throw new Error("chore not found");
      await this._hass.callService("choreops", "update_chore", { id, assignment_action: "add", assigned_user_names: chosen });
      this._msg(`Shared “${name}” with ${chosen.join(", ")}.`);
    } catch (e) {
      this._msg(`Couldn't share: ${e?.message || e}`, true);
    }
  }

  async _delete(name) {
    try {
      await this._hass.callService("choreops", "delete_chore", { name });
      this._msg(`Deleted “${name}”.`);
    } catch (e) {
      this._msg(`Couldn't delete: ${e?.message || e}`, true);
    }
  }

  async _rename(from, to) {
    try {
      const r = await this._hass.callWS({ type: "call_service", domain: "choreops", service: "update_chore",
        service_data: { name: from }, return_response: true });
      const id = r?.response?.id;
      if (!id) throw new Error("chore not found");
      await this._hass.callService("choreops", "update_chore", { id, name: to });
      this._msg(`Renamed to “${to}”.`);
    } catch (e) {
      this._msg(`Couldn't rename: ${e?.message || e}`, true);
    }
  }

  _renderWho(model) {
    const sel = this.shadowRoot.querySelector("select[name=who]");
    const current = sel.value;
    const names = model.people.map((p) => p.name);
    sel.innerHTML =
      names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("") +
      `<option value="__anyone__">Anyone (${esc(this._config.shared_lane_name)})</option>`;
    if ([...sel.options].some((o) => o.value === current)) sel.value = current;
  }

  _laneHtml(title, color, chores, shared) {
    const open = chores.filter((c) => !(shared ? c.done : DONE_STATES.includes(c.state))).length;
    const freqLabel = (f) => (FREQUENCIES.find(([v]) => v === f) || [null, f && f !== "none" ? f : ""])[1];
    const items = chores.length
      ? chores
          .map((c) => {
            const done = shared ? c.done : DONE_STATES.includes(c.state);
            const overdue = !done && c.state === "overdue";
            const freq = freqLabel(c.freq);
            if (this._editing) {
              return `<div class="chore"><div class="row"><input class="rename" data-from="${esc(c.name)}" value="${esc(c.name)}" aria-label="Chore name">
                <button class="share" data-share="${esc(c.name)}" title="Share with someone else" aria-label="Share ${esc(c.name)}"><ha-icon icon="mdi:account-multiple-plus"></ha-icon></button>
                <button class="del" data-del="${esc(c.name)}" aria-label="Delete ${esc(c.name)}">✕</button></div></div>`;
            }
            if (shared) {
              const chips = done
                ? `<span class="freq">Done${c.doneBy ? " by " + esc(c.doneBy) : ""}</span>`
                : c.who
                    .map((w) => `<button class="chip" style="background:${this._color(w.name)}" data-press="${esc(w.button)}" title="Done by ${esc(w.name)}">${esc(w.name)}</button>`)
                    .join("");
              return `<div class="chore ${done ? "is-done" : ""}"><div class="row"><div class="name">${esc(c.name)}${freq ? `<div class="freq">${esc(freq)}</div>` : ""}</div></div><div class="chips">${chips}</div></div>`;
            }
            return `<div class="chore ${done ? "is-done" : ""} ${overdue ? "is-overdue" : ""}"><div class="row"><div class="name">${esc(c.name)}${freq ? `<div class="freq">${esc(freq)}${overdue ? " · overdue" : ""}</div>` : ""}</div><button class="done" ${done || !c.button ? "disabled" : ""} data-press="${esc(c.button || "")}" aria-label="Mark ${esc(c.name)} done">✓</button></div></div>`;
          })
          .join("")
      : `<div class="empty">Nothing here yet</div>`;
    const head = shared ? `<span>${esc(title)}</span>` : `<button class="open" data-person="${esc(title)}">${esc(title)}</button>`;
    return `<div class="lane" style="--lane:${color}"><div class="lane-head" style="background:${color}">${head}<span class="count">${open} to do</span></div><div class="list">${items}</div></div>`;
  }

  /* ---------- person week view ---------- */
  _personChores(model, name) {
    const lane = model.people.find((p) => p.name === name);
    const own = (lane?.chores || []).map((c) => ({ ...c, shared: false }));
    const sh = model.shared.filter((s) => s.who.some((w) => w.name === name)).map((s) => {
      const me = s.who.find((w) => w.name === name);
      return { name: s.name, freq: s.freq, due: s.due, days: s.days, eid: me.eid, button: me.button, state: me.state, shared: true, done: s.done };
    });
    return [...own, ...sh].sort((a, b) => a.name.localeCompare(b.name));
  }

  async _loadHistory(eids, start, end) {
    const key = `${eids.join(",")}|${ymd(start)}|${ymd(end)}`;
    if (this._histKey === key || this._histLoading === key) return;
    this._histLoading = key;
    try {
      const res = await this._hass.callWS({
        type: "history/history_during_period", start_time: start.toISOString(), end_time: end.toISOString(),
        entity_ids: eids, minimal_response: true, no_attributes: true, significant_changes_only: false,
      });
      const done = {};
      const first = {};
      for (const [eid, list] of Object.entries(res || {})) {
        done[eid] = {};
        // first time we see the chore at all: days before it existed aren't "missed"
        const times = list.map((e) => (e.lu ?? e.lc ?? 0) * 1000).filter(Boolean);
        if (times.length) first[eid] = ymd(new Date(Math.min(...times)));
        for (const e of list) {
          const t = (e.lu ?? e.lc ?? 0) * 1000;
          if (!t || t < start.getTime()) continue;
          if (DONE_STATES.includes(e.s)) done[eid][ymd(new Date(t))] = e.s === "completed_by_other" ? "other" : "me";
        }
      }
      this._hist = done;
      this._first = first;
      this._histKey = key;
    } catch (err) {
      console.warn("chores history", err);
      this._hist = {};
      this._histKey = key;
    } finally {
      this._histLoading = null;
    }
    if (this._person) this._renderLanes(this._lastModel);
  }

  _renderPerson(model) {
    const pv = this.shadowRoot.querySelector(".pv");
    const p = this._person;
    const c = this._color(p);
    const chores = this._personChores(model, p);
    const days = Number(this._range || "7");
    const start = addDays(startOfWeek(new Date()), -7 * this._offset - (days - 7));
    const cols = Array.from({ length: days }, (_, i) => addDays(start, i));
    const end = addDays(cols[cols.length - 1], 1);
    const t = ymd(new Date());
    this._loadHistory(chores.map((x) => x.eid).filter(Boolean), start, end);
    const hist = this._hist || {};
    const fmt = (d, o) => d.toLocaleDateString(undefined, o);
    const label = this._offset === 0 && days === 7 ? "This week" :
      `${fmt(cols[0], { month: "short", day: "numeric" })} – ${fmt(cols[cols.length - 1], { month: "short", day: "numeric" })}`;
    const freqLabel = (f) => (FREQUENCIES.find(([v]) => v === f) || [null, f && f !== "none" ? f : ""])[1];

    let doneCount = 0, upcoming = 0;
    const rows = chores.map((ch) => {
      const cells = cols.map((d) => {
        const k = ymd(d);
        const liveDone = k === t && DONE_STATES.includes(ch.state);
        const h = liveDone ? (ch.state === "completed_by_other" ? "other" : "me") : hist[ch.eid]?.[k];
        const sched = scheduledOn(ch, d);
        let cls = "", txt = "";
        if (h === "me") { cls = "full"; txt = "✓"; doneCount++; }
        else if (h === "other") { cls = "other"; txt = "✓"; }
        else if (k > t && sched) { cls = "up"; upcoming++; }
        else if (k === t && sched) { cls = "up"; upcoming++; }
        else if (k < t && sched && ch.freq === "daily" && this._first?.[ch.eid] && k >= this._first[ch.eid]) { cls = "miss"; txt = "–"; }
        return `<td class="${k === t ? "today" : ""}">${cls ? `<div class="cell ${cls}">${txt}</div>` : ""}</td>`;
      }).join("");
      const sub = [freqLabel(ch.freq) || "Once", ch.shared ? "shared" : ""].filter(Boolean).join(" · ");
      return `<tr><td class="hn">${esc(ch.name)}<small>${esc(sub)}</small></td>${cells}</tr>`;
    }).join("");
    const head = cols.map((d) => `<th class="${ymd(d) === t ? "today" : ""}">${fmt(d, { weekday: "short" })}<span class="dn">${d.getDate()}</span></th>`).join("");
    const todayOpen = chores.filter((x) => !DONE_STATES.includes(x.state)).length;
    const lane = model.people.find((x) => x.name === p);

    pv.innerHTML = `<div style="--c:${c}">
      <div class="pv-head">
        <button class="back" data-pv="back">← Everyone</button>
        <span class="pv-name"><span class="sw"></span>${esc(p)}</span>
        <div class="seg">${RANGES.map(([v, l]) => `<button class="${(this._range || "7") === v ? "on" : ""}" data-pv="range" data-r="${v}">${l}</button>`).join("")}</div>
        <div class="nav"><button data-pv="prev" aria-label="Earlier">‹</button><span class="lbl">${esc(label)}</span>
          <button data-pv="next" aria-label="Later" ${this._offset === 0 ? "disabled" : ""}>›</button>
          ${this._offset ? `<button data-pv="today" style="font-size:.95rem;padding:0 12px">Today</button>` : ""}</div>
      </div>
      <div class="summary">
        <div class="stat"><b>${todayOpen}</b>left today</div>
        <div class="stat"><b>${doneCount}</b>done ${days === 7 ? "this week" : "in this view"}</div>
        <div class="stat"><b>${upcoming}</b>coming up</div>
      </div>
      ${chores.length ? `<div class="gridwrap"><table><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
        <div class="legend"><span><span class="cell full">✓</span>done</span><span><span class="cell other">✓</span>done by someone else</span>
          <span><span class="cell up"></span>due / coming up</span><span><span class="cell miss">–</span>missed (daily)</span></div>`
        : `<div class="empty2">No chores for ${esc(p)} yet.</div>`}
      ${this._offset === 0 && lane ? `<div class="todaybox"><h2>Today</h2>${this._laneHtml(p, c, lane.chores, false)}</div>` : ""}
    </div>`;
  }

  _renderLanes(model) {
    if (!model) return;
    const lanes = this.shadowRoot.querySelector(".lanes");
    const pv = this.shadowRoot.querySelector(".pv");
    const hint = this.shadowRoot.querySelector(".hint");
    if (this._person && model.people.some((p) => p.name === this._person)) {
      lanes.hidden = true; hint.hidden = true; pv.hidden = false;
      return this._renderPerson(model);
    }
    this._person = null;
    lanes.hidden = false; hint.hidden = false; pv.hidden = true;
    if (!model.people.length) {
      lanes.innerHTML = `<div class="empty">ChoreOps has no profiles yet.</div>`;
      return;
    }
    // Order lanes like the People tab; anyone on People without a ChoreOps profile yet gets a placeholder lane.
    const family = this._people.list;
    const pos = (n) => { const i = family.findIndex((p) => p.name.toLowerCase() === n.toLowerCase()); return i < 0 ? 999 : i; };
    const people = [...model.people].sort((a, b) => pos(a.name) - pos(b.name));
    const missing = family.filter((f) => !model.people.some((p) => p.name.toLowerCase() === f.name.toLowerCase()));
    const placeholder = (f) => `<div class="lane" style="--lane:${f.color}"><div class="lane-head" style="background:${f.color}"><span>${esc(f.name)}</span><span class="count">…</span></div>
      <div class="list"><div class="empty">${f.choreops === "pending" ? "Setting up…" : "Not set up for chores."}</div></div></div>`;
    lanes.innerHTML =
      people.map((p) => this._laneHtml(p.name, this._color(p.name), p.chores, false)).join("") +
      missing.map(placeholder).join("") +
      this._laneHtml(this._config.shared_lane_name, SHARED_COLOR, model.shared, true);
  }

  /* ---------- actions ---------- */
  _msg(text, err = false) {
    const m = this.shadowRoot.querySelector(".msg");
    m.textContent = text;
    m.classList.toggle("err", err);
    clearTimeout(this._msgT);
    if (text) this._msgT = setTimeout(() => (m.textContent = ""), 5000);
  }

  async _add(form) {
    const name = form.chore.value.trim();
    if (!name) return this._msg("Type a chore name first.", true);
    const who = form.who.value;
    const all = (this._lastModel?.people || []).map((p) => p.name);
    const anyone = who === "__anyone__";
    const data = {
      name,
      assigned_user_names: anyone ? all : [who],
      frequency: form.freq.value,
      completion_criteria: anyone ? "shared_first" : "independent",
      auto_approve: true,
    };
    const btn = form.querySelector("button");
    btn.disabled = true;
    try {
      await this._hass.callService("choreops", "create_chore", data);
      form.chore.value = "";
      this._msg(`Added “${name}” for ${anyone ? "anyone" : who}.`);
    } catch (e) {
      this._msg(`Couldn't add chore: ${e?.message || e}`, true);
    } finally {
      btn.disabled = false;
    }
  }

  async _press(btn) {
    const entity_id = btn.dataset.press;
    if (!entity_id) return;
    btn.disabled = true;
    try {
      await this._hass.callService("button", "press", { entity_id });
    } catch (e) {
      btn.disabled = false;
      this._msg(`Couldn't mark done: ${e?.message || e}`, true);
    }
  }
}

customElements.define("family-chores-card", FamilyChoresCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "family-chores-card", name: "Family Chores", description: "Swim-lane chore board for ChoreOps" });
