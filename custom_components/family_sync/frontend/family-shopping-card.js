// Family shopping card: a store sidebar + one list per store.
// Data lives in two Home Assistant to-do lists so it works for non-admin users
// and also shows in the HA app:
//   stores_entity  - one item per store (item name = store name)
//   items_entity   - shopping items; the store is kept in the description as "Store: <name>"
const PALETTE = ["#F97316", "#0EA5E9", "#22C55E", "#EAB308", "#A855F7", "#EF4444", "#14B8A6", "#6366F1", "#D97706", "#EC4899"];
const ALL = "__all__";
const OTHER = "Other";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const storeOf = (item) => {
  const m = String(item.description || "").match(/^\s*store:\s*(.+?)\s*$/im);
  return m ? m[1] : OTHER;
};

class FamilyShoppingCard extends HTMLElement {
  setConfig(config) {
    if (!config.items_entity || !config.stores_entity) throw new Error("items_entity and stores_entity are required");
    this._config = { title: "Shopping", ...config };
    this._items = [];
    this._stores = [];
    this._sel = ALL;
    this._editing = false;
    this._showDone = false;
    this._confirm = null;
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this.shadowRoot) this._build();
    if (first || !this._unsubs) this._subscribe();
  }

  getCardSize() { return 10; }
  getGridOptions() { return { columns: 12, rows: 8 }; }

  disconnectedCallback() {
    (this._unsubs || []).forEach((p) => p.then((u) => u && u()).catch(() => {}));
    this._unsubs = null;
  }
  connectedCallback() {
    if (this._hass && !this._unsubs) this._subscribe();
  }

  _subscribe() {
    if (!this._hass?.connection) return;
    const sub = (entity, key) =>
      this._hass.connection.subscribeMessage(
        (msg) => { this[key] = msg.items || []; this._render(); },
        { type: "todo/item/subscribe", entity_id: entity }
      );
    this._unsubs = [sub(this._config.items_entity, "_items"), sub(this._config.stores_entity, "_stores")];
  }

  _color(name) {
    if (name === OTHER) return "#64748B";
    const store = this._stores.find((s) => s.summary === name);
    const m = String(store?.description || "").match(/^\s*color:\s*(#[0-9a-f]{6})\s*$/im);
    if (m) return m[1];
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }

  _storeNames() {
    const names = this._stores.map((s) => s.summary).filter(Boolean);
    names.sort((a, b) => a.localeCompare(b));
    return names;
  }

  _call(entity, service, data) {
    return this._hass.callService("todo", service, data, { entity_id: entity });
  }

  /* ---------- actions ---------- */
  async _addStore(name) {
    name = name.trim();
    if (!name || this._storeNames().some((n) => n.toLowerCase() === name.toLowerCase())) return;
    await this._call(this._config.stores_entity, "add_item", { item: name });
    this._sel = name;
  }
  async _renameStore(from, to) {
    if (this._storeNames().some((n) => n.toLowerCase() === to.toLowerCase())) return this._render();
    const store = this._stores.find((s) => s.summary === from);
    if (!store) return;
    await this._call(this._config.stores_entity, "update_item", { item: store.uid, rename: to });
    for (const i of this._items.filter((x) => storeOf(x) === from)) {
      const desc = String(i.description || "").replace(/^\s*store:\s*.+$/im, `Store: ${to}`);
      await this._call(this._config.items_entity, "update_item", { item: i.uid, description: desc });
    }
    if (this._sel === from) this._sel = to;
  }

  async _removeStore(name) {
    const store = this._stores.find((s) => s.summary === name);
    const uids = this._items.filter((i) => storeOf(i) === name).map((i) => i.uid);
    if (uids.length) await this._call(this._config.items_entity, "remove_item", { item: uids });
    if (store) await this._call(this._config.stores_entity, "remove_item", { item: [store.uid] });
    if (this._sel === name) this._sel = ALL;
  }
  async _addItem(text, store) {
    text = text.trim();
    if (!text) return;
    const data = { item: text };
    if (store && store !== OTHER) data.description = `Store: ${store}`;
    await this._call(this._config.items_entity, "add_item", data);
  }
  _toggle(uid) {
    const it = this._items.find((i) => i.uid === uid);
    if (!it) return;
    this._call(this._config.items_entity, "update_item", {
      item: uid, status: it.status === "completed" ? "needs_action" : "completed",
    });
  }
  _clearDone(store) {
    const uids = this._items.filter((i) => i.status === "completed" && (store === ALL || storeOf(i) === store)).map((i) => i.uid);
    if (uids.length) this._call(this._config.items_entity, "remove_item", { item: uids });
  }

  /* ---------- UI ---------- */
  _build() {
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; }
        ha-card { display:flex; overflow:hidden; min-height: calc(100vh - var(--header-height, 56px) - 16px); }
        .side { width: 250px; min-width: 210px; background: color-mix(in srgb, var(--primary-color) 8%, var(--card-background-color)); padding: 16px 12px; display:flex; flex-direction:column; gap:6px; }
        .side h2 { margin: 0 6px 8px; font-size: 1.3rem; }
        .store { display:flex; align-items:center; gap:10px; padding: 12px 12px; border-radius: 14px; cursor:pointer; font-size:1.05rem; border:none; background:none; color: var(--primary-text-color); text-align:left; width:100%; }
        .store.sel { background: var(--card-background-color); box-shadow: 0 2px 8px rgba(0,0,0,.08); font-weight:600; }
        .dot { width:14px; height:14px; border-radius:50%; flex:none; }
        .dot.big { width:30px; height:30px; box-shadow: 0 0 0 3px #fff, 0 0 0 5px var(--divider-color); cursor:pointer; }
        .store .n { margin-left:auto; font-size:.85rem; color: var(--secondary-text-color); background: rgba(0,0,0,.06); border-radius:999px; padding: 2px 9px; }
        .pencil { width:48px; height:48px; min-width:48px; border-radius:50%; border:none; cursor:pointer; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); display:flex; align-items:center; justify-content:center; }
        .pencil.on { background: var(--primary-color); color: var(--text-primary-color,#fff); }
        .store.edit { cursor:default; background: var(--card-background-color); }
        .srename, .irename { flex:1; min-height:40px; font-size:1rem; border:2px solid var(--divider-color); }
        .item.edit { cursor:default; gap:10px; }
        .item .x, .store .x { flex:none; display:flex; align-items:center; justify-content:center; }
        .item .x { border:none; background: var(--error-color,#ef4444); color:#fff; border-radius:999px; width:36px; height:36px; font-size:1rem; cursor:pointer; }
        .store .x { margin-left:auto; border:none; background: var(--error-color,#ef4444); color:#fff; border-radius:999px; width:30px; height:30px; font-size:1rem; cursor:pointer; }
        .spacer { flex:1; }
        .addstore { display:flex; gap:6px; margin-top:8px; }
        input, select { font: inherit; font-size: 1.05rem; padding: 0 12px; min-height: 46px; border-radius: 12px; border: 1px solid var(--divider-color); background: var(--card-background-color); color: var(--primary-text-color); box-sizing:border-box; min-width:0; }
        .addstore input { flex:1; }
        button.btn { font: inherit; border:none; border-radius:12px; min-height:46px; padding: 0 16px; cursor:pointer; background: var(--primary-color); color: var(--text-primary-color,#fff); font-weight:600; }
        button.ghost { background: transparent; color: var(--secondary-text-color); font-weight:500; }
        .main { flex:1; padding: 18px 22px; display:flex; flex-direction:column; gap: 14px; min-width:0; }
        .head { display:flex; align-items:center; gap:12px; }
        .head h1 { margin:0; font-size:1.6rem; }
        .head .bar { width:8px; height:34px; border-radius:6px; }
        .add { display:flex; gap:8px; flex-wrap:wrap; }
        .add input { flex:1; min-width: 200px; }
        .group h3 { margin: 10px 0 6px; font-size:1.05rem; display:flex; align-items:center; gap:8px; }
        .item { display:flex; align-items:center; gap:14px; padding: 10px 12px; border-radius: 12px; background: var(--card-background-color); box-shadow: 0 1px 3px rgba(0,0,0,.08); margin-bottom:8px; font-size:1.1rem; cursor:pointer; border-left: 6px solid var(--c); }
        .box { width:30px; height:30px; border-radius:9px; border:2px solid var(--c); display:flex; align-items:center; justify-content:center; color:#fff; flex:none; }
        .item.done { opacity:.55; }
        .item.done .t { text-decoration: line-through; }
        .item.done .box { background: var(--c); }
        .empty { color: var(--secondary-text-color); padding: 30px 6px; text-align:center; font-size:1.05rem; }
        .donebar { display:flex; gap:8px; align-items:center; }
        .confirm { position:fixed; inset:0; background: rgba(0,0,0,.45); display:flex; align-items:center; justify-content:center; z-index:10; }
        .confirm[hidden] { display:none; }
        .confirm > div { color: var(--primary-text-color); background: var(--card-background-color); border-radius:18px; padding: 22px; max-width: 360px; display:flex; flex-direction:column; gap:14px; }
        .confirm .row { display:flex; gap:10px; justify-content:flex-end; }
        .danger { background: var(--error-color,#ef4444) !important; }
      </style>
      <ha-card><div class="side"></div><div class="main"></div></ha-card>
      <div class="confirm" hidden></div>`;
    this.shadowRoot.addEventListener("click", (e) => this._onClick(e));
    this.shadowRoot.addEventListener("focusout", (e) => {
      const el = e.target;
      if (!el.matches?.(".srename, .irename")) return;
      const to = el.value.trim();
      if (!to || to === el.dataset.from) { el.value = el.dataset.from; return; }
      if (el.matches(".srename")) this._renameStore(el.dataset.from, to);
      else this._call(this._config.items_entity, "update_item", { item: el.dataset.uid, rename: to });
    });
    this.shadowRoot.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      if (e.target.matches?.(".srename, .irename")) { e.preventDefault(); e.target.blur(); return; }
      if (e.target.id === "newstore") this._submitStore();
      if (e.target.id === "newitem") this._submitItem();
    });
  }

  _submitStore() {
    const el = this.shadowRoot.getElementById("newstore");
    const v = el.value;
    el.value = "";
    this._addStore(v);
  }
  _submitItem() {
    const el = this.shadowRoot.getElementById("newitem");
    const sel = this.shadowRoot.getElementById("itemstore");
    const v = el.value;
    el.value = "";
    this._addItem(v, this._sel === ALL ? sel?.value : this._sel);
    el.focus();
  }

  _onClick(e) {
    const t = e.target.closest("[data-a]");
    if (!t) return;
    const a = t.dataset.a;
    if (a === "sel") { this._sel = t.dataset.s; this._showDone = false; this._render(); }
    else if (a === "addstore") this._submitStore();
    else if (a === "additem") this._submitItem();
    else if (a === "toggle") this._toggle(t.dataset.uid);
    else if (a === "edit") { this._editing = !this._editing; this._render(); }
    else if (a === "delitem") this._call(this._config.items_entity, "remove_item", { item: [t.dataset.uid] });
    else if (a === "storecolor") {
      e.stopPropagation();
      const name = t.dataset.s;
      const store = this._stores.find((s) => s.summary === name);
      if (store) window.familyPickColor?.(this._color(name), `${name} color`).then((hex) => {
        if (hex) this._call(this._config.stores_entity, "update_item", { item: store.uid, description: `Color: ${hex}` });
      });
    }
    else if (a === "delstore") { e.stopPropagation(); this._confirm = t.dataset.s; this._renderConfirm(); }
    else if (a === "confirm-yes") { const s = this._confirm; this._confirm = null; this._renderConfirm(); this._removeStore(s); }
    else if (a === "confirm-no") { this._confirm = null; this._renderConfirm(); }
    else if (a === "showdone") { this._showDone = !this._showDone; this._render(); }
    else if (a === "cleardone") this._clearDone(this._sel);
  }

  _renderConfirm() {
    const c = this.shadowRoot.querySelector(".confirm");
    if (!this._confirm) { c.hidden = true; c.innerHTML = ""; return; }
    const n = this._items.filter((i) => storeOf(i) === this._confirm).length;
    c.innerHTML = `<div><div style="font-size:1.15rem;font-weight:600">Remove ${esc(this._confirm)}?</div>
      <div>${n ? `This also deletes its ${n} item${n === 1 ? "" : "s"}.` : "It has no items."}</div>
      <div class="row"><button class="btn ghost" data-a="confirm-no">Cancel</button><button class="btn danger" data-a="confirm-yes">Remove</button></div></div>`;
    c.hidden = false;
  }

  _itemHtml(i) {
    const c = this._color(storeOf(i));
    const done = i.status === "completed";
    if (this._editing) {
      return `<div class="item edit" style="--c:${c}"><input class="irename" data-uid="${esc(i.uid)}" data-from="${esc(i.summary)}" value="${esc(i.summary)}" aria-label="Item name">
        <span class="x" data-a="delitem" data-uid="${esc(i.uid)}" title="Delete item">✕</span></div>`;
    }
    return `<div class="item ${done ? "done" : ""}" style="--c:${c}" data-a="toggle" data-uid="${esc(i.uid)}">
      <span class="box">${done ? "✓" : ""}</span><span class="t">${esc(i.summary)}</span></div>`;
  }

  _render() {
    if (!this.shadowRoot) return;
    // keep typed text across re-renders
    const keep = {};
    ["newitem", "newstore", "itemstore"].forEach((id) => { const el = this.shadowRoot.getElementById(id); if (el) keep[id] = el.value; });
    const focused = this.shadowRoot.activeElement?.id;

    const stores = this._storeNames();
    const hasOther = this._items.some((i) => storeOf(i) === OTHER || !stores.includes(storeOf(i)));
    const lanes = [...stores, ...(hasOther ? [OTHER] : [])];
    if (this._sel !== ALL && !lanes.includes(this._sel)) this._sel = ALL;
    const openCount = (s) => this._items.filter((i) => i.status !== "completed" && (s === ALL || (s === OTHER ? !stores.includes(storeOf(i)) : storeOf(i) === s))).length;

    this.shadowRoot.querySelector(".side").innerHTML = `
      <h2>${esc(this._config.title)}</h2>
      <button class="store ${this._sel === ALL ? "sel" : ""}" data-a="sel" data-s="${ALL}"><span class="dot" style="background:var(--primary-color)"></span>All stores<span class="n">${openCount(ALL)}</span></button>
      ${lanes.map((s) => this._editing && s !== OTHER
        ? `<div class="store edit"><span class="dot big" data-a="storecolor" data-s="${esc(s)}" title="Change color" style="background:${this._color(s)}"></span>
            <input class="srename" data-from="${esc(s)}" value="${esc(s)}" aria-label="Store name">
            <span class="x" data-a="delstore" data-s="${esc(s)}" title="Remove store">✕</span></div>`
        : `<button class="store ${this._sel === s ? "sel" : ""}" data-a="sel" data-s="${esc(s)}"><span class="dot" style="background:${this._color(s)}"></span>${esc(s)}<span class="n">${openCount(s)}</span></button>`).join("")}
      <div class="spacer"></div>
      <div class="addstore"><input id="newstore" placeholder="New store" autocomplete="off"><button class="btn" data-a="addstore">Add</button></div>`;

    const inStore = (i) => (this._sel === OTHER ? !stores.includes(storeOf(i)) : storeOf(i) === this._sel);
    const visible = this._items.filter((i) => this._sel === ALL || inStore(i));
    const open = visible.filter((i) => i.status !== "completed");
    const done = visible.filter((i) => i.status === "completed");
    const title = this._sel === ALL ? "All stores" : this._sel;
    const color = this._sel === ALL ? "var(--primary-color)" : this._color(this._sel);

    let body;
    if (this._sel === ALL) {
      const groups = lanes.map((s) => [s, open.filter((i) => (s === OTHER ? !stores.includes(storeOf(i)) : storeOf(i) === s))]).filter(([, l]) => l.length);
      body = groups.length
        ? groups.map(([s, l]) => `<div class="group"><h3><span class="dot" style="background:${this._color(s)}"></span>${esc(s)}</h3>${l.map((i) => this._itemHtml(i)).join("")}</div>`).join("")
        : `<div class="empty">${stores.length ? "Nothing to buy. Add something above." : "Add a store on the left, then add what you need."}</div>`;
    } else {
      body = open.length ? open.map((i) => this._itemHtml(i)).join("") : `<div class="empty">Nothing on the ${esc(title)} list.</div>`;
    }

    this.shadowRoot.querySelector(".main").innerHTML = `
      <div class="head"><span class="bar" style="background:${color}"></span><h1>${esc(title)}</h1><span style="flex:1"></span>
        <button class="pencil ${this._editing ? "on" : ""}" data-a="edit" title="${this._editing ? "Done editing" : "Edit stores and items"}"><ha-icon icon="${this._editing ? "mdi:check" : "mdi:pencil"}"></ha-icon></button></div>
      <div class="add">
        <input id="newitem" placeholder="Add an item${this._sel === ALL ? "" : " to " + esc(title)}" autocomplete="off">
        ${this._sel === ALL ? `<select id="itemstore">${[...stores, OTHER].map((s) => `<option>${esc(s)}</option>`).join("")}</select>` : ""}
        <button class="btn" data-a="additem">Add</button>
      </div>
      <div>${body}</div>
      ${done.length ? `<div class="donebar"><button class="btn ghost" data-a="showdone">${this._showDone ? "Hide" : "Show"} done (${done.length})</button>
        <button class="btn ghost" data-a="cleardone">Clear done</button></div>
        ${this._showDone ? done.map((i) => this._itemHtml(i)).join("") : ""}` : ""}`;

    Object.entries(keep).forEach(([id, v]) => { const el = this.shadowRoot.getElementById(id); if (el && v) el.value = v; });
    if (focused) this.shadowRoot.getElementById(focused)?.focus();
  }
}

customElements.define("family-shopping-card", FamilyShoppingCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "family-shopping-card", name: "Family shopping", description: "Store sidebar with a list per store" });
