// Setup page for the family dashboard, at /family-setup (administrators only).
// Creates the to-do lists and builds the dashboard.
// Safe to run again: it adds what is missing and never replaces tabs you already have.
const LISTS = ["Family", "Habits", "Shopping", "Stores", "Radio"];
const URL_PATH = "family-calendar";
const COLORS = ["#6366F1", "#C9A227", "#A3423B", "#0D9488", "#EA580C", "#7C3AED"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

class FamilySetupPanel extends HTMLElement {
  set hass(hass) {
    this._hass = hass;
    if (!this._started) { this._started = true; this._load(); }
  }

  async _load() {
    this.attachShadow({ mode: "open" });
    try {
      const entries = (domain) => this._hass.callWS({ type: "config_entries/get", domain });
      const [resources, choreops, music] = await Promise.all([
        this._hass.callWS({ type: "lovelace/resources" }), entries("choreops"), entries("music_assistant"),
      ]);
      this._has = {
        daylight: resources.some((r) => /daylight-calendar-card|skylight-calendar-card/.test(r.url)),
        choreops: choreops.length > 0,
        music: music[0]?.entry_id,
      };
      this._calendars = Object.values(this._hass.states).filter((s) => s.entity_id.startsWith("calendar."));
      this._render();
    } catch (e) {
      this.shadowRoot.innerHTML = `<p style="padding:24px">Setup could not start: ${esc(e.message || e)}</p>`;
    }
  }

  _render() {
    const { daylight, choreops, music } = this._has;
    const row = (ok, name, url, note) => `<li>${ok ? "✅" : "⬜"} <a href="${url}" target="_blank" rel="noopener">${name}</a>${ok ? "" : ` <small>${note}</small>`}</li>`;
    const ready = daylight && this._calendars.length;
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; min-height:100vh; box-sizing:border-box; padding:24px 16px; background:var(--primary-background-color); color:var(--primary-text-color); font-family:Roboto,sans-serif; }
        main { max-width:620px; margin:auto; background:var(--card-background-color); border-radius:20px; padding:24px; }
        h1 { margin-top:0; } ul { list-style:none; padding:0; } li, label { display:block; padding:6px 0; }
        small { color:var(--secondary-text-color); } a { color:var(--primary-color); }
        input[type=text] { font:inherit; padding:10px; width:100%; box-sizing:border-box; border-radius:10px; border:1px solid var(--divider-color); background:var(--card-background-color); color:inherit; }
        button { font:inherit; font-weight:600; margin-top:16px; padding:12px 24px; border:0; border-radius:12px; background:var(--primary-color); color:var(--text-primary-color,#fff); cursor:pointer; }
        button:disabled { opacity:.5; cursor:default; } pre { white-space:pre-wrap; font:inherit; }
      </style>
      <main>
        <h1>Family dashboard setup</h1>
        <ul>
          ${row(daylight, "Daylight Calendar Card", "https://github.com/superdingo101/daylight-calendar-card", "required: install it, then reload this page")}
          ${row(choreops, "ChoreOps", "https://github.com/ccpk1/ChoreOps", "needed for the Chores tab; turn on kiosk mode in its options")}
          ${row(music, "Music Assistant", "https://www.home-assistant.io/integrations/music_assistant/", "needed for the Media tab")}
        </ul>
        <p><small>You can add ChoreOps or Music Assistant later and run this again to get their tabs.</small></p>
        <label>Calendar title<input type="text" id="title" value="Our Family"></label>
        <h3>Calendars to show</h3>
        ${this._calendars.map((c) => `<label><input type="checkbox" value="${esc(c.entity_id)}"> ${esc(c.attributes.friendly_name || c.entity_id)}</label>`).join("")
          || `<p>No calendars yet. <a href="https://www.home-assistant.io/integrations/google/" target="_blank" rel="noopener">Connect Google Calendar</a>, then reload this page.</p>`}
        <button id="go" ${ready ? "" : "disabled"}>Set up</button>
        <pre id="log"></pre>
      </main>`;
    this.shadowRoot.getElementById("go").addEventListener("click", () => this._run());
  }

  _log(text) { this.shadowRoot.getElementById("log").textContent += `${text}\n`; }

  async _run() {
    const $ = (id) => this.shadowRoot.getElementById(id);
    const calendars = [...this.shadowRoot.querySelectorAll("input:checked")].map((i) => i.value);
    $("log").textContent = "";
    if (!calendars.length) return this._log("Pick at least one calendar.");
    $("go").disabled = true;
    try {
      await this._lists();
      await this._dashboard(calendars, $("title").value.trim() || "Our Family");
      await this._hass.callService("persistent_notification", "dismiss", { notification_id: "family_sync_setup" });
      if (this._has.choreops) await this._hass.callService("family_sync", "sync_choreops"); // chore lanes for people added earlier
      this._log("\nDone.");
      const a = document.createElement("a");
      a.href = `/${URL_PATH}/people`;
      a.textContent = "Open the dashboard and add your family";
      $("log").append(a);
    } catch (e) {
      this._log(`\nStopped: ${e.message || e.body?.message || JSON.stringify(e)}`);
    }
    $("go").disabled = false;
  }

  async _lists() {
    for (const name of LISTS) {
      const id = `todo.${name.toLowerCase()}`;
      if (this._hass.states[id]) { this._log(`✓ ${name} list is already there`); continue; }
      const flow = await this._hass.callApi("POST", "config/config_entries/flow", { handler: "local_todo" });
      const res = await this._hass.callApi("POST", `config/config_entries/flow/${flow.flow_id}`, { todo_list_name: name });
      if (res.type !== "create_entry") throw new Error(`could not create the ${name} list (${res.reason || JSON.stringify(res.errors)})`);
      for (let i = 0; i < 20 && !this._hass.states[id]; i++) await new Promise((r) => setTimeout(r, 250));
      if (!this._hass.states[id]) throw new Error(`the ${name} list was created, but not as ${id}. Rename its entity to ${id} and try again.`);
      this._log(`✓ Created the ${name} list`);
    }
  }

  async _dashboard(calendars, title) {
    const res = await fetch(new URL("./family-dashboard.json", import.meta.url));
    if (!res.ok) throw new Error("could not load the dashboard layout");
    const wanted = JSON.parse((await res.text()).replaceAll("weather.home", this.panel.config.weather));
    if (this._hass.config.country !== "US") {
      // alerts and storms are US data: leave those cards out
      const weather = wanted.views.find((v) => v.path === "weather");
      weather.sections.forEach((s) => { s.cards = s.cards.filter((c) => !/weather_alerts|tropical_storms|nhc\.noaa|Tropics/.test(JSON.stringify(c))); });
    }
    wanted.views = wanted.views.filter((v) => (v.path !== "chores" || this._has.choreops) && (v.path !== "media" || this._has.music));
    const card = wanted.views.find((v) => v.path === "calendar").cards[0];
    const state = (id) => this._hass.states[id];
    Object.assign(card, {
      title,
      entities: calendars,
      calendar_names: Object.fromEntries(calendars.map((id) => [id, state(id).attributes.friendly_name || id])),
      colors: Object.fromEntries(calendars.map((id, i) => [id, COLORS[i % COLORS.length]])),
      readonly_calendars: calendars.filter((id) => !((state(id).attributes.supported_features || 0) & 1)),
    });
    const media = wanted.views.find((v) => v.path === "media");
    if (media) media.cards[0].ma_entry = this._has.music;

    const dashboards = await this._hass.callWS({ type: "lovelace/dashboards/list" });
    let current = null;
    if (dashboards.some((d) => d.url_path === URL_PATH)) {
      current = await this._hass.callWS({ type: "lovelace/config", url_path: URL_PATH }).catch((e) => {
        if (e.code === "config_not_found") return null;
        throw e;
      });
    } else {
      await this._hass.callWS({ type: "lovelace/dashboards/create", url_path: URL_PATH, mode: "storage", title: "Family", icon: "mdi:calendar-heart", show_in_sidebar: true, require_admin: false });
    }
    if (current?.views) {
      const missing = wanted.views.filter((v) => !current.views.some((c) => c.path === v.path));
      if (!missing.length) return this._log("✓ Dashboard already has every tab, left as it is");
      const views = [...current.views];
      missing.forEach((v) => {
        // put it right after the tab that normally comes before it
        const before = wanted.views.slice(0, wanted.views.indexOf(v)).reverse().find((w) => views.some((c) => c.path === w.path));
        views.splice(before ? views.findIndex((c) => c.path === before.path) + 1 : views.length, 0, v);
      });
      await this._hass.callWS({ type: "lovelace/config/save", url_path: URL_PATH, config: { ...current, views } });
      return this._log(`✓ Added tabs: ${missing.map((v) => v.title).join(", ")}`);
    }
    await this._hass.callWS({ type: "lovelace/config/save", url_path: URL_PATH, config: wanted });
    this._log("✓ Dashboard created");
  }
}
customElements.define("family-setup-panel", FamilySetupPanel);
