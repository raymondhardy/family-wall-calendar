// Family media card: pick a speaker (wall display, TVs, Echo devices), play radio
// favorites or search internet radio (via Music Assistant / RadioBrowser), and control playback.
// Works for non-admin users: favorites live in a Local To-do list (item = station name,
// description "URI: radiobrowser://radio/<id>").
//   favorites_entity  todo list for favorites (default todo.radio)
//   ma_entry          Music Assistant config entry id (needed for search)
//   default_player    entity selected at start (default media_player.wall_calendar)
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PALETTE = ["#F97316", "#0EA5E9", "#22C55E", "#EAB308", "#A855F7", "#EF4444", "#14B8A6", "#6366F1", "#D97706", "#EC4899"];
const colorOf = (name) => { let h = 0; for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const uriOf = (item) => (String(item.description || "").match(/^\s*uri:\s*(\S+)\s*$/im) || [])[1] || "";
const ICON = {
  play: "M8,5.14V19.14L19,12.14L8,5.14Z",
  pause: "M14,19H18V5H14M6,19H10V5H6V19Z",
  stop: "M18,18H6V6H18V18Z",
  minus: "M19,13H5V11H19V13Z",
  plus: "M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z",
  pencil: "M20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18,2.9 17.35,2.9 16.96,3.29L15.12,5.12L18.87,8.87M3,17.25V21H6.75L17.81,9.93L14.06,6.18L3,17.25Z",
  star: "M12,17.27L18.18,21L16.54,13.97L22,9.24L14.81,8.62L12,2L9.19,8.62L2,9.24L7.45,13.97L5.82,21L12,17.27Z",
  starOff: "M12,15.39L8.24,17.66L9.23,13.38L5.91,10.5L10.29,10.13L12,6.09L13.71,10.13L18.09,10.5L14.77,13.38L15.76,17.66M22,9.24L14.81,8.62L12,2L9.19,8.62L2,9.24L7.45,13.97L5.82,21L12,17.27L18.18,21L16.54,13.97L22,9.24Z",
  search: "M9.5,3A6.5,6.5 0 0,1 16,9.5C16,11.11 15.41,12.59 14.44,13.73L14.71,14H15.5L20.5,19L19,20.5L14,15.5V14.71L13.73,14.44C12.59,15.41 11.11,16 9.5,16A6.5,6.5 0 0,1 3,9.5A6.5,6.5 0 0,1 9.5,3M9.5,5C7,5 5,7 5,9.5C5,12 7,14 9.5,14C12,14 14,12 14,9.5C14,7 12,5 9.5,5Z",
  left: "M15.41,16.58L10.83,12L15.41,7.41L14,6L8,12L14,18L15.41,16.58Z",
  right: "M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z",
  speaker: "M12,12A3,3 0 0,0 9,15A3,3 0 0,0 12,18A3,3 0 0,0 15,15A3,3 0 0,0 12,12M12,20A5,5 0 0,1 7,15A5,5 0 0,1 12,10A5,5 0 0,1 17,15A5,5 0 0,1 12,20M12,4A2,2 0 0,1 14,6A2,2 0 0,1 12,8C10.89,8 10,7.1 10,6C10,4.89 10.89,4 12,4M17,2H7C5.89,2 5,2.89 5,4V20A2,2 0 0,0 7,22H17A2,2 0 0,0 19,20V4C19,2.89 18.1,2 17,2Z",
  tv: "M21,17H3V5H21M21,3H3A2,2 0 0,0 1,5V17A2,2 0 0,0 3,19H8V21H16V19H21A2,2 0 0,0 23,17V5A2,2 0 0,0 21,3Z",
  screen: "M19,3H5A2,2 0 0,0 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V5A2,2 0 0,0 19,3M19,19H5V5H19V19M7,7H9V9H7V7M11,7H17V9H11V7M7,11H17V13H7V11M7,15H17V17H7V15Z",
  echo: "M12,2C8.13,2 5,3.34 5,5V19C5,20.66 8.13,22 12,22C15.87,22 19,20.66 19,19V5C19,3.34 15.87,2 12,2M12,4C15.31,4 17,5.06 17,5.5C17,5.94 15.31,7 12,7C8.69,7 7,5.94 7,5.5C7,5.06 8.69,4 12,4Z",
};
const svg = (p, s = 24) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}"><path fill="currentColor" d="${p}"/></svg>`;
const FAV_PAGE = 9;
const RES_PAGE = 6;

class FamilyMediaCard extends HTMLElement {
  setConfig(config) {
    this._config = { favorites_entity: "todo.radio", default_player: "media_player.wall_calendar", title: "Music & radio", ...config };
    this._favs = [];
    this._sel = this._config.default_player;
    this._tab = "favs";
    this._editing = false;
    this._favPage = 0;
    this._results = null;
    this._resPage = 0;
    this._query = "";
    this._busy = false;
    this._msg = "";
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this.shadowRoot) this._build();
    if (first || !this._unsub) this._subscribe();
    const sig = this._players().map((p) => {
      const s = hass.states[p.id];
      return [p.id, s?.state, s?.attributes.media_title, s?.attributes.media_artist, s?.attributes.volume_level, s?.attributes.is_volume_muted].join("|");
    }).join(";");
    if (sig !== this._sig) { this._sig = sig; this._renderPlayers(); this._renderNow(); }
  }

  getCardSize() { return 10; }
  getGridOptions() { return { columns: 12, rows: 8 }; }
  disconnectedCallback() { this._unsub?.then((u) => u && u()).catch(() => {}); this._unsub = null; }
  connectedCallback() { if (this._hass && !this._unsub) this._subscribe(); }

  _subscribe() {
    if (!this._hass?.connection) return;
    this._unsub = this._hass.connection.subscribeMessage(
      (msg) => { this._favs = msg.items || []; this._renderBody(); },
      { type: "todo/item/subscribe", entity_id: this._config.favorites_entity }
    );
  }

  /* ---------- players ---------- */
  _players() {
    const h = this._hass;
    if (!h) return [];
    const ids = this._config.players || Object.keys(h.states).filter((id) => {
      if (!id.startsWith("media_player.")) return false;
      const p = h.entities?.[id]?.platform;
      return p === "music_assistant" || p === "alexa_media";
    });
    const out = [];
    const seen = new Map();
    for (const id of ids) {
      const s = h.states[id];
      if (!s) continue;
      const platform = h.entities?.[id]?.platform || "";
      const kind = platform === "alexa_media" ? "echo" : "ma";
      const name = s.attributes.friendly_name || id;
      if (kind === "echo" && h.entities?.[id]?.hidden) continue;
      const p = { id, name, kind, unavailable: s.state === "unavailable", features: s.attributes.supported_features || 0 };
      // Music Assistant sometimes shows one TV twice (cast + DLNA); keep the most capable one.
      const key = kind + ":" + name.toLowerCase();
      const prev = seen.get(key);
      if (prev) {
        if ((prev.unavailable && !p.unavailable) || (prev.unavailable === p.unavailable && p.features > prev.features)) {
          out[out.indexOf(prev)] = p; seen.set(key, p);
        }
        continue;
      }
      seen.set(key, p); out.push(p);
    }
    const rank = (p) => (p.id === this._config.default_player ? 0 : p.unavailable ? 3 : p.kind === "echo" ? 2 : 1);
    out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    return out;
  }
  _player() { return this._players().find((p) => p.id === this._sel) || this._players()[0]; }
  _icon(p) {
    if (p.id === this._config.default_player) return ICON.screen;
    if (p.kind === "echo") return ICON.echo;
    return /tv|vizio|bravia|webos|aftm|fire/i.test(p.name + p.id) ? ICON.tv : ICON.speaker;
  }
  _label(p) { return p.id === this._config.default_player ? "This screen" : p.name.replace(/^\[LG\]\s*/, "LG ").replace(/webOS TV /, "").replace(/^AFTM\S*/, "Fire TV"); }

  /* ---------- actions ---------- */
  async _play(name, uri) {
    const p = this._player();
    if (!p) return;
    this._msg = `Starting ${name}…`;
    this._renderNow();
    try {
      if (p.kind === "echo") {
        await this._hass.callService("media_player", "play_media",
          { media_content_type: "custom", media_content_id: `play ${name} on TuneIn` }, { entity_id: p.id });
      } else {
        await this._hass.callService("music_assistant", "play_media", { media_id: uri, media_type: "radio" }, { entity_id: p.id });
      }
      this._msg = "";
    } catch (e) {
      this._msg = `Couldn't play on ${this._label(p)}: ${e.message || e}`;
    }
    this._renderNow();
  }
  _svc(service, data = {}) {
    const p = this._player();
    if (p) this._hass.callService("media_player", service, data, { entity_id: p.id }).catch((e) => { this._msg = e.message || String(e); this._renderNow(); });
  }
  _volume(delta) {
    const s = this._hass.states[this._player()?.id];
    const v = Math.max(0, Math.min(1, Math.round(((s?.attributes.volume_level ?? 0.3) + delta) * 20) / 20));
    this._svc("volume_set", { volume_level: v });
  }
  async _search() {
    const q = (this.shadowRoot.getElementById("q")?.value || "").trim();
    this._query = q;
    if (!q) return;
    if (!this._config.ma_entry) { this._results = []; this._msg = "Search isn't set up (ma_entry missing)."; this._renderBody(); return; }
    this._busy = true; this._results = null; this._resPage = 0; this._renderBody();
    try {
      const r = await this._hass.connection.sendMessagePromise({
        type: "call_service", domain: "music_assistant", service: "search",
        service_data: { config_entry_id: this._config.ma_entry, name: q, media_type: ["radio"], limit: 30 },
        return_response: true,
      });
      const seen = new Set();
      this._results = (r.response?.radio || []).map((x) => ({ name: String(x.name || "").trim(), uri: x.uri }))
        .filter((x) => x.name && !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase()));
    } catch (e) {
      this._results = []; this._msg = `Search failed: ${e.message || e}`;
    }
    this._busy = false;
    this._renderBody();
  }
  _isFav(uri) { return this._favs.find((f) => uriOf(f) === uri); }
  _toggleFav(name, uri) {
    const f = this._isFav(uri);
    const call = (svc, data) => this._hass.callService("todo", svc, data, { entity_id: this._config.favorites_entity });
    if (f) call("remove_item", { item: [f.uid] });
    else call("add_item", { item: name, description: `URI: ${uri}` });
  }

  /* ---------- UI ---------- */
  _build() {
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; }
        ha-card { display:flex; overflow:hidden; height: calc(100vh - var(--header-height, 56px) - 16px); }
        .side { width: 270px; min-width: 220px; background: color-mix(in srgb, var(--primary-color) 8%, var(--card-background-color)); padding: 16px 12px; display:flex; flex-direction:column; gap:6px; overflow:hidden; }
        .side h2 { margin: 0 6px 8px; font-size: 1.3rem; }
        .side .sub { margin: 10px 8px 2px; font-size:.85rem; text-transform:uppercase; letter-spacing:.05em; color: var(--secondary-text-color); }
        .pl { display:flex; align-items:center; gap:12px; padding: 10px 12px; min-height:52px; border-radius: 14px; cursor:pointer; font: inherit; font-size:1.05rem; border:none; background:none; color: var(--primary-text-color); text-align:left; width:100%; box-sizing:border-box; }
        .pl.sel { background: var(--card-background-color); box-shadow: 0 2px 8px rgba(0,0,0,.08); font-weight:600; }
        .pl.off { opacity:.45; }
        .pl .ic { width:38px; height:38px; border-radius:12px; display:flex; align-items:center; justify-content:center; background: rgba(0,0,0,.06); flex:none; }
        .pl.sel .ic { background: var(--primary-color); color: var(--text-primary-color,#fff); }
        .pl .nm { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .pl .st { font-size:.78rem; font-weight:500; color: var(--secondary-text-color); display:block; }
        .eq { display:inline-flex; gap:2px; align-items:flex-end; height:14px; }
        .eq i { width:3px; background: var(--primary-color); animation: eq 1s infinite ease-in-out; }
        .eq i:nth-child(2) { animation-delay:.2s } .eq i:nth-child(3) { animation-delay:.4s }
        @keyframes eq { 0%,100% { height:4px } 50% { height:14px } }
        .main { flex:1; padding: 18px 22px; display:flex; flex-direction:column; gap: 14px; min-width:0; overflow:hidden; }
        .now { display:flex; align-items:center; gap:16px; padding: 14px 16px; border-radius:18px; background: linear-gradient(135deg, color-mix(in srgb, var(--primary-color) 18%, var(--card-background-color)), var(--card-background-color)); box-shadow: 0 1px 4px rgba(0,0,0,.08); }
        .art { width:72px; height:72px; border-radius:14px; flex:none; background-size:cover; background-position:center; display:flex; align-items:center; justify-content:center; color:#fff; font-size:1.8rem; font-weight:700; }
        .info { flex:1; min-width:0; }
        .info .t { font-size:1.25rem; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .info .a { color: var(--secondary-text-color); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .info .m { color: var(--error-color,#ef4444); font-size:.9rem; }
        .ctl { display:flex; align-items:center; gap:8px; }
        .rb { width:52px; height:52px; border-radius:50%; border:none; cursor:pointer; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); display:flex; align-items:center; justify-content:center; flex:none; }
        .rb.big { width:60px; height:60px; background: var(--primary-color); color: var(--text-primary-color,#fff); }
        .rb:disabled { opacity:.4; cursor:default; }
        .vol { min-width:44px; text-align:center; font-weight:600; }
        .tabs { display:flex; gap:8px; align-items:center; }
        .tab { font: inherit; font-size:1.05rem; border:none; border-radius:999px; min-height:46px; padding: 0 20px; cursor:pointer; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); display:flex; align-items:center; gap:8px; }
        .tab.on { background: var(--primary-color); color: var(--text-primary-color,#fff); font-weight:600; }
        .spacer { flex:1; }
        .pencil { width:48px; height:48px; min-width:48px; border-radius:50%; border:none; cursor:pointer; background: var(--secondary-background-color,#f3f4f6); color: var(--primary-text-color); display:flex; align-items:center; justify-content:center; }
        .pencil.on { background: var(--primary-color); color: var(--text-primary-color,#fff); }
        .body { flex:1; min-height:0; display:flex; flex-direction:column; gap:12px; }
        .grid { display:grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(3, minmax(0, 1fr)); gap:12px; flex:1; min-height:0; }
        .tile { position:relative; border:none; border-radius:16px; cursor:pointer; font: inherit; font-size:1.1rem; font-weight:600; color:#fff; text-align:left; padding: 14px 16px; display:flex; align-items:flex-end; background: var(--c); box-shadow: 0 2px 6px rgba(0,0,0,.12); overflow:hidden; }
        .tile span { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
        .tile .x { position:absolute; top:8px; right:8px; width:36px; height:36px; border-radius:50%; border:none; background: rgba(0,0,0,.35); color:#fff; font-size:1.1rem; cursor:pointer; }
        .tile.ph { background: transparent; box-shadow:none; cursor:default; }
        .srch { display:flex; gap:8px; }
        input { font: inherit; font-size: 1.05rem; padding: 0 14px; min-height: 50px; border-radius: 12px; border: 1px solid var(--divider-color); background: var(--card-background-color); color: var(--primary-text-color); box-sizing:border-box; min-width:0; flex:1; }
        button.btn { font: inherit; border:none; border-radius:12px; min-height:50px; padding: 0 18px; cursor:pointer; background: var(--primary-color); color: var(--text-primary-color,#fff); font-weight:600; display:flex; align-items:center; gap:6px; }
        .res { display:flex; flex-direction:column; gap:8px; flex:1; min-height:0; }
        .row { display:flex; align-items:center; gap:12px; padding: 6px 8px 6px 14px; min-height:54px; border-radius:12px; background: var(--card-background-color); box-shadow: 0 1px 3px rgba(0,0,0,.08); border-left: 6px solid var(--c); font-size:1.05rem; }
        .row .n { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .row .rb { width:44px; height:44px; }
        .row .fav { color: #EAB308; }
        .row { flex:none; }
        .pager { flex:none; display:flex; align-items:center; justify-content:center; gap:14px; color: var(--secondary-text-color); }
        .empty { color: var(--secondary-text-color); padding: 30px 6px; text-align:center; font-size:1.05rem; }
      </style>
      <ha-card><div class="side"></div><div class="main"><div class="now"></div><div class="tabs"></div><div class="body"></div></div></ha-card>`;
    this.shadowRoot.addEventListener("click", (e) => this._onClick(e));
    this.shadowRoot.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "q") { e.preventDefault(); e.target.blur(); this._search(); } });
    this._renderTabs();
    this._renderBody();
  }

  _onClick(e) {
    const t = e.target.closest("[data-a]");
    if (!t) return;
    const a = t.dataset.a, d = t.dataset;
    if (a === "sel") { this._sel = d.id; this._msg = ""; this._renderPlayers(); this._renderNow(); }
    else if (a === "play") this._play(d.name, d.uri);
    else if (a === "fav") { e.stopPropagation(); this._toggleFav(d.name, d.uri); }
    else if (a === "delfav") { e.stopPropagation(); this._hass.callService("todo", "remove_item", { item: [d.uid] }, { entity_id: this._config.favorites_entity }); }
    else if (a === "tab") { this._tab = d.t; this._editing = false; this._renderTabs(); this._renderBody(); if (d.t === "search") setTimeout(() => this.shadowRoot.getElementById("q")?.focus(), 50); }
    else if (a === "edit") { this._editing = !this._editing; this._renderTabs(); this._renderBody(); }
    else if (a === "go") this._search();
    else if (a === "pp") this._svc("media_play_pause");
    else if (a === "stop") this._svc("media_stop");
    else if (a === "vdown") this._volume(-0.05);
    else if (a === "vup") this._volume(0.05);
    else if (a === "fpage") { this._favPage += Number(d.d); this._renderBody(); }
    else if (a === "rpage") { this._resPage += Number(d.d); this._renderBody(); }
  }

  _renderPlayers() {
    const side = this.shadowRoot?.querySelector(".side");
    if (!side) return;
    const players = this._players();
    const cur = this._player();
    const item = (p) => {
      const s = this._hass.states[p.id];
      const playing = s?.state === "playing";
      const st = p.unavailable ? "Offline" : playing ? (s.attributes.media_title || "Playing") : "";
      return `<button class="pl ${p.id === cur?.id ? "sel" : ""} ${p.unavailable ? "off" : ""}" data-a="sel" data-id="${esc(p.id)}">
        <span class="ic">${svg(this._icon(p), 22)}</span>
        <span class="nm">${esc(this._label(p))}${st ? `<span class="st">${esc(st)}</span>` : ""}</span>
        ${playing ? `<span class="eq"><i></i><i></i><i></i></span>` : ""}
      </button>`;
    };
    const ma = players.filter((p) => p.kind === "ma"), echo = players.filter((p) => p.kind === "echo");
    side.innerHTML = `<h2>Play on</h2>${ma.map(item).join("")}
      ${echo.length ? `<div class="sub">Echo devices</div>${echo.map(item).join("")}` : ""}`;
  }

  _renderNow() {
    const box = this.shadowRoot?.querySelector(".now");
    if (!box) return;
    const p = this._player();
    const s = p && this._hass.states[p.id];
    if (!s) { box.innerHTML = `<div class="info"><div class="t">No players found</div></div>`; return; }
    const a = s.attributes;
    const active = ["playing", "paused", "buffering"].includes(s.state);
    const title = active ? (a.media_title || a.media_channel || "Playing") : "Nothing playing";
    const sub = active ? [a.media_artist, a.media_album_name].filter(Boolean).join(" · ") || (s.state === "paused" ? "Paused" : "") : `on ${this._label(p)}`;
    const pic = active && a.entity_picture ? `background-image:url('${esc(a.entity_picture)}')` : `background:${colorOf(title)}`;
    const vol = a.volume_level != null ? Math.round(a.volume_level * 100) + "%" : "–";
    const off = p.unavailable;
    box.innerHTML = `
      <div class="art" style="${pic}">${active && a.entity_picture ? "" : svg(this._icon(p), 34)}</div>
      <div class="info"><div class="t">${esc(title)}</div><div class="a">${esc(sub)}</div>${this._msg ? `<div class="m">${esc(this._msg)}</div>` : ""}</div>
      <div class="ctl">
        <button class="rb" data-a="vdown" ${off ? "disabled" : ""} aria-label="Volume down">${svg(ICON.minus)}</button>
        <span class="vol">${vol}</span>
        <button class="rb" data-a="vup" ${off ? "disabled" : ""} aria-label="Volume up">${svg(ICON.plus)}</button>
        <button class="rb" data-a="stop" ${off || !active ? "disabled" : ""} aria-label="Stop">${svg(ICON.stop)}</button>
        <button class="rb big" data-a="pp" ${off || !active ? "disabled" : ""} aria-label="Play or pause">${svg(s.state === "playing" ? ICON.pause : ICON.play, 30)}</button>
      </div>`;
  }

  _renderTabs() {
    const el = this.shadowRoot.querySelector(".tabs");
    el.innerHTML = `
      <button class="tab ${this._tab === "favs" ? "on" : ""}" data-a="tab" data-t="favs">${svg(ICON.star, 20)} Favorites</button>
      <button class="tab ${this._tab === "search" ? "on" : ""}" data-a="tab" data-t="search">${svg(ICON.search, 20)} Find a station</button>
      <span class="spacer"></span>
      ${this._tab === "favs" ? `<button class="pencil ${this._editing ? "on" : ""}" data-a="edit" aria-label="Edit favorites">${svg(ICON.pencil)}</button>` : ""}`;
  }

  _pager(page, pages, a) {
    if (pages <= 1) return "";
    return `<div class="pager">
      <button class="rb" data-a="${a}" data-d="-1" ${page <= 0 ? "disabled" : ""} aria-label="Previous">${svg(ICON.left)}</button>
      <span>${page + 1} / ${pages}</span>
      <button class="rb" data-a="${a}" data-d="1" ${page >= pages - 1 ? "disabled" : ""} aria-label="Next">${svg(ICON.right)}</button></div>`;
  }

  _renderBody() {
    const body = this.shadowRoot?.querySelector(".body");
    if (!body) return;
    if (this._tab === "favs") {
      const favs = [...this._favs].sort((a, b) => a.summary.localeCompare(b.summary));
      if (!favs.length) { body.innerHTML = `<div class="empty">No favorites yet. Tap <b>Find a station</b> and press the star to save one.</div>`; return; }
      const pages = Math.ceil(favs.length / FAV_PAGE);
      this._favPage = Math.max(0, Math.min(this._favPage, pages - 1));
      const shown = favs.slice(this._favPage * FAV_PAGE, (this._favPage + 1) * FAV_PAGE);
      const fill = pages > 1 ? FAV_PAGE - shown.length : 0;
      body.innerHTML = `<div class="grid">${shown.map((f) => `
        <div class="tile" role="button" style="--c:${colorOf(f.summary)}" data-a="${this._editing ? "noop" : "play"}" data-name="${esc(f.summary)}" data-uri="${esc(uriOf(f))}">
          <span>${esc(f.summary)}</span>
          ${this._editing ? `<button class="x" data-a="delfav" data-uid="${esc(f.uid)}" aria-label="Remove">✕</button>` : ""}
        </div>`).join("")}${'<div class="tile ph"></div>'.repeat(fill)}</div>${this._pager(this._favPage, pages, "fpage")}`;
      return;
    }
    const keep = this.shadowRoot.getElementById("q");
    const qv = keep ? keep.value : this._query;
    let list;
    if (this._busy) list = `<div class="empty">Searching…</div>`;
    else if (this._results === null) list = `<div class="empty">Type a station name, city or style (for example “jazz” or “Chicago”).</div>`;
    else if (!this._results.length) list = `<div class="empty">${esc(this._msg || "No stations found.")}</div>`;
    else {
      // As many rows as fit on screen (no scrolling): row 62px, search bar + pager ~130px.
      const per = Math.max(3, Math.min(RES_PAGE * 2, Math.floor(((body.clientHeight || 500) - 130) / 62)));
      const pages = Math.ceil(this._results.length / per);
      this._resPage = Math.max(0, Math.min(this._resPage, pages - 1));
      list = this._results.slice(this._resPage * per, (this._resPage + 1) * per).map((r) => `
        <div class="row" style="--c:${colorOf(r.name)}">
          <span class="n">${esc(r.name)}</span>
          <button class="rb fav" data-a="fav" data-name="${esc(r.name)}" data-uri="${esc(r.uri)}" aria-label="Favorite">${svg(this._isFav(r.uri) ? ICON.star : ICON.starOff)}</button>
          <button class="rb big" data-a="play" data-name="${esc(r.name)}" data-uri="${esc(r.uri)}" aria-label="Play">${svg(ICON.play, 26)}</button>
        </div>`).join("") + this._pager(this._resPage, pages, "rpage");
    }
    if (keep) { body.querySelector(".res").innerHTML = list; return; }
    body.innerHTML = `<div class="srch"><input id="q" placeholder="Search internet radio" value="${esc(qv)}" autocomplete="off" enterkeyhint="search">
      <button class="btn" data-a="go">${svg(ICON.search, 20)} Search</button></div><div class="res">${list}</div>`;
  }
}

customElements.define("family-media-card", FamilyMediaCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "family-media-card", name: "Family media", description: "Radio favorites, station search and speaker picker" });

