// Family people card: add/remove family members and pick their colors.
// (These are not Home Assistant logins.) Stored in a to-do list (default todo.family).
// New people are also set up in ChoreOps by Home Assistant's "Family sync" integration.
import { FamilyPeople, describePerson, choreopsNames } from "./family-people.js";

const PRESETS = ["#3B82F6", "#10B981", "#EC4899", "#F97316", "#06B6D4", "#EAB308", "#A855F7", "#EF4444", "#14B8A6", "#64748B"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

class FamilyPeopleCard extends HTMLElement {
  setConfig(config) {
    this._config = { title: "People", family_entity: "todo.family", ...config };
    this._people = new FamilyPeople(() => this._render());
    this._newColor = null;
    this._confirm = null;
  }
  set hass(hass) {
    this._hass = hass;
    if (!this.shadowRoot) this._build();
    this._people.connect(hass, this._config.family_entity);
  }
  connectedCallback() { if (this._hass) this._people.connect(this._hass, this._config.family_entity); }
  disconnectedCallback() { this._people.disconnect(); }
  getCardSize() { return 6; }

  _svc(service, data) {
    return this._hass.callService("todo", service, data, { entity_id: this._config.family_entity });
  }
  _msg(t) { this.shadowRoot.querySelector(".msg").textContent = t; }

  async _add() {
    const input = this.shadowRoot.getElementById("pname");
    const name = input.value.trim().replace(/\s+/g, " ");
    if (!name) return this._msg("Type a name first.");
    if (this._people.names().some((n) => n.toLowerCase() === name.toLowerCase())) return this._msg(`${name} is already on the list.`);
    const used = this._people.list.map((p) => p.color);
    const color = this._newColor || PRESETS.find((c) => !used.includes(c)) || PRESETS[0];
    const inChoreOps = choreopsNames(this._hass).some((n) => n.toLowerCase() === name.toLowerCase());
    await this._svc("add_item", { item: name, description: describePerson({ color, choreops: inChoreOps ? "yes" : "pending" }) });
    input.value = "";
    this._newColor = null;
    this._msg(`Added ${name}. Setting up their Chores lane…`);
    await this._syncNow();
    this._msg(`Added ${name}.`);
    this._render();
  }

  // Home Assistant's "Family sync" integration adds/removes the ChoreOps person (works for any user).
  async _syncNow() {
    try {
      await this._hass.callService("family_sync", "sync_choreops", {});
    } catch (e) {
      console.warn("family_sync not available", e);
    }
  }

  async _pickColor(person) {
    const hex = await window.familyPickColor?.(person.color, `${person.name}'s color`);
    if (!hex) return;
    await this._svc("update_item", { item: person.uid, description: describePerson({ color: hex, choreops: person.choreops, also: person.also }) });
  }

  async _saveAlso(person, value) {
    const also = value.split(",").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean).join(", ");
    if (also === (person.also || "")) return;
    await this._svc("update_item", { item: person.uid, description: describePerson({ color: person.color, choreops: person.choreops, also }) });
    this._msg(also ? `Voice commands now know ${person.name} as ${also} too.` : `Removed the other names for ${person.name}.`);
  }

  async _remove(person, alsoChores) {
    if (alsoChores && person.choreops !== "pending") {
      // mark for removal; Family sync removes them from ChoreOps and then deletes the list entry
      await this._svc("update_item", { item: person.uid, description: describePerson({ color: person.color, choreops: "remove", also: person.also }) });
      await this._syncNow();
    } else {
      await this._svc("remove_item", { item: [person.uid] });
    }
  }

  _build() {
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; }
        ha-card { padding: 20px; max-width: 760px; margin: 0 auto; }
        h1 { margin: 0 0 4px; font-size: 1.6rem; }
        .titlebar { display:flex; align-items:center; justify-content:space-between; }
        .pencil { width:48px; height:48px; min-width:48px; border-radius:50%; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); display:flex; align-items:center; justify-content:center; }
        .pencil.on { background: var(--primary-color); color: var(--text-primary-color,#fff); }
        .sub { color: var(--secondary-text-color); margin-bottom: 16px; }
        .add { display:flex; gap:10px; flex-wrap:wrap; align-items:center; background: var(--secondary-background-color,#f3f4f6); border-radius: 16px; padding: 14px; }
        input { font: inherit; font-size:1.1rem; padding: 0 14px; min-height:50px; border-radius:12px; border:1px solid var(--divider-color); background: var(--card-background-color); color: var(--primary-text-color); flex: 1; min-width: 200px; box-sizing:border-box; }
        button { font: inherit; cursor:pointer; border:none; border-radius:12px; }
        .btn { min-height:50px; padding: 0 22px; background: var(--primary-color); color: var(--text-primary-color,#fff); font-weight:600; font-size:1.05rem; }
        .chips { display:flex; gap:8px; flex-wrap:wrap; width:100%; }
        .chip { width:38px; height:38px; border-radius:50%; border:3px solid transparent; padding:0; box-shadow: 0 1px 3px rgba(0,0,0,.2); }
        .chip.sel { border-color: var(--primary-text-color); transform: scale(1.1); }
        .chip.more { background: conic-gradient(#ef4444,#f59e0b,#eab308,#22c55e,#06b6d4,#3b82f6,#a855f7,#ec4899,#ef4444); color:#fff; font-weight:700; font-size:20px; text-shadow: 0 1px 2px rgba(0,0,0,.6); }
        .msg { min-height:1.3em; color: var(--secondary-text-color); margin: 10px 4px; }
        .list { display:flex; flex-direction:column; gap:10px; }
        .person { display:flex; align-items:center; gap:14px; padding: 12px 14px; border-radius: 16px; background: color-mix(in srgb, var(--c) 12%, var(--card-background-color)); border-left: 8px solid var(--c); }
        .sw { width:48px; height:48px; border-radius:50%; background: var(--c); box-shadow: 0 1px 4px rgba(0,0,0,.25); flex:none; color:#fff; font-weight:700; font-size:1.2rem; }
        .who { flex:1; }
        .who b { font-size: 1.2rem; display:block; }
        .who small { color: var(--secondary-text-color); }
        .who input.also { margin-top: 8px; width: 100%; min-height: 44px; font-size: 1rem; }
        .rm { min-height:44px; padding: 0 16px; background: transparent; color: var(--error-color,#ef4444); font-weight:600; }
        .empty { color: var(--secondary-text-color); text-align:center; padding: 30px; }
        .confirm { position:fixed; inset:0; background: rgba(0,0,0,.45); display:flex; align-items:center; justify-content:center; z-index:10; }
        .confirm[hidden] { display:none; }
        .confirm > div { color: var(--primary-text-color); background: var(--card-background-color); border-radius:18px; padding:22px; max-width:400px; display:flex; flex-direction:column; gap:14px; }
        .confirm label { display:flex; gap:10px; align-items:flex-start; font-size: 1rem; }
        .confirm input[type=checkbox] { width:24px; height:24px; min-height:0; min-width:0; flex:none; margin:0; padding:0; }
        .confirm label { text-align:left; cursor:pointer; }
        .confirm .r { display:flex; gap:10px; justify-content:flex-end; }
        .ghost { background: transparent; color: var(--secondary-text-color); min-height:44px; padding: 0 14px; }
        .danger { background: var(--error-color,#ef4444); color:#fff; min-height:44px; padding: 0 18px; font-weight:600; }
      </style>
      <ha-card>
        <div class="titlebar"><h1>${esc(this._config.title)}</h1>
          <button class="pencil" data-a="edit" title="Edit people"><ha-icon icon="mdi:pencil"></ha-icon></button></div>
        <div class="sub">Family members used by Chores and Habits. Tap a color circle to change it.</div>
        <div class="add">
          <input id="pname" placeholder="Name" autocomplete="off">
          <button class="btn" data-a="add">Add person</button>
          <div class="chips"></div>
        </div>
        <div class="msg"></div>
        <div class="list"></div>
      </ha-card>
      <div class="confirm" hidden></div>`;
    const r = this.shadowRoot;
    r.getElementById("pname").addEventListener("keydown", (e) => { if (e.key === "Enter") this._add(); });
    r.addEventListener("click", (e) => this._onClick(e));
    const saveAlso = (el) => { const p = this._people.list.find((x) => x.uid === el.dataset.uid); if (p) this._saveAlso(p, el.value); };
    r.addEventListener("change", (e) => { if (e.target.classList?.contains("also")) saveAlso(e.target); });
    r.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.classList?.contains("also")) e.target.blur(); });
  }

  async _onClick(e) {
    const t = e.target.closest("[data-a]");
    if (!t) return;
    const a = t.dataset.a;
    const person = t.dataset.uid ? this._people.list.find((p) => p.uid === t.dataset.uid) : null;
    if (a === "edit") {
      this._editing = !this._editing;
      t.classList.toggle("on", this._editing);
      t.innerHTML = `<ha-icon icon="${this._editing ? "mdi:check" : "mdi:pencil"}"></ha-icon>`;
      t.title = this._editing ? "Done editing" : "Edit people";
      this._render();
    }
    else if (a === "add") this._add();
    else if (a === "newcolor") { this._newColor = t.dataset.c; this._renderChips(); }
    else if (a === "newmore") { const hex = await window.familyPickColor?.(this._newColor, "Color"); if (hex) { this._newColor = hex; this._renderChips(); } }
    else if (a === "color" && person) this._pickColor(person);
    else if (a === "rm" && person) { this._confirm = person; this._renderConfirm(); }
    else if (a === "no") { this._confirm = null; this._renderConfirm(); }
    else if (a === "yes") {
      const p = this._confirm;
      const also = this.shadowRoot.getElementById("alsochores")?.checked;
      this._confirm = null;
      this._renderConfirm();
      await this._remove(p, also);
      this._msg(`Removed ${p.name}${also ? " (and their Chores lane)" : ""}.`);
    }
  }

  _renderConfirm() {
    const c = this.shadowRoot.querySelector(".confirm");
    const p = this._confirm;
    if (!p) { c.hidden = true; c.innerHTML = ""; return; }
    c.innerHTML = `<div><div style="font-size:1.2rem;font-weight:600">Remove ${esc(p.name)}?</div>
      <div>Their habits stay on the Habits tab until you remove them there.</div>
      ${p.choreops === "yes" ? `<label><input type="checkbox" id="alsochores"> Also remove ${esc(p.name)} from Chores. This deletes their chores and chore history.</label>` : ""}
      <div class="r"><button class="ghost" data-a="no">Cancel</button><button class="danger" data-a="yes">Remove</button></div></div>`;
    c.hidden = false;
  }

  _renderChips() {
    const used = this._people.list.map((p) => p.color);
    const sel = this._newColor || PRESETS.find((c) => !used.includes(c)) || PRESETS[0];
    const custom = this._newColor && !PRESETS.includes(this._newColor) ? [this._newColor] : [];
    this.shadowRoot.querySelector(".chips").innerHTML =
      [...PRESETS, ...custom].map((c) => `<button class="chip ${c === sel ? "sel" : ""}" style="background:${c}" data-a="newcolor" data-c="${c}" aria-label="${c}"></button>`).join("") +
      `<button class="chip more" data-a="newmore" aria-label="Custom color">+</button>`;
  }

  _render() {
    if (!this.shadowRoot) return;
    this._renderChips();
    const list = this._people.list;
    const status = (p) => p.choreops === "pending" ? (this._hass?.services?.choreops ? "Chores lane: setting up…" : "Habits only")
      : p.choreops === "yes" || choreopsNames(this._hass).some((n) => n.toLowerCase() === p.name.toLowerCase()) ? "Chores and Habits" : "Habits only";
    this.shadowRoot.querySelector(".list").innerHTML = list.length
      ? list.map((p) => `<div class="person" style="--c:${p.color}">
          <button class="sw" data-a="color" data-uid="${esc(p.uid)}" aria-label="Change ${esc(p.name)}'s color">${esc(p.name[0] || "")}</button>
          <div class="who"><b>${esc(p.name)}</b><small>${esc(status(p))}${p.also && !this._editing ? ` · also called ${esc(p.also)}` : ""}</small>
            ${this._editing ? `<input class="also" data-uid="${esc(p.uid)}" value="${esc(p.also || "")}" placeholder="Also called, e.g. Mom (for voice)" autocomplete="off">` : ""}</div>
          ${this._editing ? `<button class="rm" data-a="rm" data-uid="${esc(p.uid)}">Remove</button>` : ""}</div>`).join("")
      : `<div class="empty">No people yet. Add your family above.</div>`;
  }
}

customElements.define("family-people-card", FamilyPeopleCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "family-people-card", name: "Family people", description: "Add/remove family members and their colors" });
