// Everything below is invented: people, events, chores, stations.
const day = (n) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const at = (n, h, m = 0) => { const d = day(n); d.setHours(h, m); return d.toISOString(); };
const PEOPLE = [["Alex", "#3B82F6"], ["Jordan", "#10B981"], ["Sam", "#EC4899"], ["Riley", "#F97316"]];
const todo = (summary, description = "", done = false) =>
  ({ uid: `${summary}-${description.slice(0, 12)}`, summary, description, status: done ? "completed" : "needs_action" });
const log = (total, pattern) => [...pattern].map((n, i) => `${ymd(day(i - pattern.length))}:${n}/${total}`).filter((s) => !s.includes(":0/")).join(" ");
const habit = (name, who, kind, total, progress, pattern) =>
  todo(name, `Who: ${who}\n${kind}\nDone: ${ymd(new Date())} | ${progress}\nLog: ${log(total, pattern)}`);

const LISTS = {
  "todo.family": PEOPLE.map(([n, c]) => todo(n, `Color: ${c}\nChoreOps: yes`)),
  "todo.habits": [
    habit("Brush teeth", "Alex", "Slots: Morning, Night", 2, "Morning", "2222222"),
    habit("Drink water", "Alex", "Count: 7", 7, "4", "7677577"),
    habit("Stretch", "Jordan", "Slots: Morning", 1, "Morning", "1101111"),
    habit("Read a chapter", "Jordan", "Slots: Night", 1, "", "1111011"),
    habit("Brush teeth", "Sam", "Slots: Morning, Night", 2, "Morning", "2212222"),
    habit("Practice piano", "Sam", "Slots: Night", 1, "", "0111101"),
    habit("Brush teeth", "Riley", "Slots: Morning, Night", 2, "Morning, Night", "2221222"),
    habit("Drink water", "Riley", "Count: 5", 5, "3", "5545355"),
  ],
  "todo.stores": [["Grocery", "#22C55E"], ["Hardware", "#F97316"], ["Pharmacy", "#0EA5E9"]].map(([n, c]) => todo(n, `Color: ${c}`)),
  "todo.shopping": [
    ["Milk", "Grocery"], ["Apples", "Grocery"], ["Tortillas", "Grocery"], ["Coffee", "Grocery"],
    ["AA batteries", "Hardware"], ["Picture hooks", "Hardware"], ["Sunscreen", "Pharmacy"],
  ].map(([n, s]) => todo(n, `Store: ${s}`)),
  "todo.radio": ["Example Jazz", "Example Classical", "City News Radio", "Morning Folk", "Retro Hits"].map((n, i) => todo(n, `URI: demo://${i}`)),
};

const event = (summary, start, end, color) => ({ uid: summary, summary, start, end, description: color ? `Color: ${color}` : "" });
const EVENTS = {
  "calendar.family": [-7, 0, 7].flatMap((w) => {
    const s = w - new Date().getDay();
    return [
      event("Pancake breakfast", at(s, 9), at(s, 10), "Orange"),
      event("Piano lesson", at(s + 1, 16), at(s + 1, 17), "Pink"),
      event("Dentist", at(s + 2, 10, 30), at(s + 2, 11, 30), "Teal"),
      event("Soccer practice", at(s + 3, 17, 30), at(s + 3, 18, 30), "Green"),
      event("Book club", at(s + 4, 19), at(s + 4, 20, 30), "Purple"),
      event("Pizza and movie", at(s + 5, 18), at(s + 5, 21), "Red"),
      event("Farmers market", at(s + 6, 9), at(s + 6, 11), "Yellow"),
    ];
  }),
  "calendar.birthdays": [event("Sam's birthday", { date: ymd(day(4 - new Date().getDay())) }, { date: ymd(day(5 - new Date().getDay())) })],
};

const states = {};
const entities = {};
const put = (id, state, attributes = {}) => { states[id] = { entity_id: id, state, attributes, last_changed: at(0, 8), last_updated: at(0, 8), context: {} }; };
Object.keys(LISTS).forEach((id) => put(id, "1", { friendly_name: id }));
Object.keys(EVENTS).forEach((id) => put(id, "off", { friendly_name: id, supported_features: 7 }));
put("weather.home", "sunny", { temperature: 72, temperature_unit: "°F", friendly_name: "Home" });

const CHORES = {
  Alex: [["Take out trash", "weekly", 0], ["Mow lawn", "biweekly", 0], ["Water plants", "daily", 1]],
  Jordan: [["Laundry", "weekly", 0], ["Wipe counters", "daily", 1]],
  Sam: [["Make bed", "daily", 1], ["Feed the cat", "daily", 0]],
  Riley: [["Pick up toys", "daily", 0], ["Set the table", "daily", 0]],
};
const helpers = {};
PEOPLE.forEach(([name]) => {
  const p = name.toLowerCase();
  const add = (title, freq, done, extra = {}) => {
    const eid = `sensor.${p}_${title.toLowerCase().replace(/\W+/g, "_")}`;
    put(eid, done ? "approved" : "pending", { recurring_frequency: freq, claim_button_eid: "button.demo", ...extra });
    return { name: title, eid };
  };
  const chores = CHORES[name].map((c) => add(...c));
  chores.push(add("Unload dishwasher", "daily", 0, { completion_criteria: "shared_first" }));
  helpers[name] = `sensor.${p}_helper`;
  put(helpers[name], "ok", { user_name: name, chores });
});
put("sensor.system_choreops_dashboard_helper", "ok", { user_dashboard_helpers: helpers });

[["wall_calendar", "Wall calendar", "playing", "music_assistant"], ["living_room_tv", "Living room TV", "idle", "music_assistant"],
  ["kitchen_speaker", "Kitchen speaker", "idle", "music_assistant"], ["garage_speaker", "Garage speaker", "unavailable", "music_assistant"]]
  .forEach(([id, name, state, platform]) => {
    const e = `media_player.${id}`;
    put(e, state, { friendly_name: name, volume_level: 0.25, ...(state === "playing" ? { media_title: "Example Jazz", media_artist: "Internet radio" } : {}) });
    entities[e] = { entity_id: e, platform };
  });

const hass = {
  states, entities, devices: {}, areas: {}, services: { calendar: { create_event: {} } },
  user: { name: "Demo", is_admin: false }, language: "en", themes: { darkMode: false },
  locale: { language: "en", time_format: "12", first_day: "sunday", number_format: "language" },
  config: { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, unit_system: { temperature: "°F" }, state: "RUNNING", components: [] },
  localize: () => "", formatEntityState: (s) => s.state,
  callService: async () => ({}),
  callApi: async (method, path) => EVENTS[path.match(/^calendars\/([^?]+)/)?.[1]] || [],
  callWS: async (m) => {
    if (m.type === "calendar/events") return EVENTS[m.entity_id] || [];
    if (m.type === "history/history_during_period") return {};
    throw new Error("not in demo");
  },
  connection: {
    subscribeMessage: async (cb, m) => { if (LISTS[m.entity_id]) setTimeout(() => cb({ items: LISTS[m.entity_id] })); return () => {}; },
    subscribeEvents: async () => () => {},
    addEventListener() {}, removeEventListener() {},
    sendMessagePromise: async () => ({ response: { radio: [] } }),
  },
};

const www = "../home-assistant/www/";
const tint = (d, background) => ({ condition: "day_of_week", day_of_week: [d], style: { background } });
const CARDS = {
  calendar: ["./vendor/skylight-calendar-card.js", "daylight-calendar-card", {
    title: "Our Family", entities: ["calendar.family", "calendar.birthdays"],
    calendar_names: { "calendar.family": "Family", "calendar.birthdays": "Birthdays" },
    colors: { "calendar.family": "#6366F1", "calendar.birthdays": "#C9A227" },
    default_view: "week", first_day_of_week: 0, language: "en", locale: "en-US", color_scheme: "light",
    display_full_weekday_names: true, header_color: "#FBCFE8", header_text_color: "#831843", grid_color: "#AEB6CF", event_color_mode: "classic",
    day_styles: [tint("sunday", "#FDF2F8"), tint("monday", "#EEF2FF"), tint("tuesday", "#ECFEFF"), tint("wednesday", "#F0FDF4"),
      tint("thursday", "#FFFBEB"), tint("friday", "#FFF1F2"), tint("saturday", "#F5F3FF")],
  }],
  chores: [www + "family-chores-card.js", "family-chores-card", {}],
  habits: [www + "family-habits-card.js", "family-habits-card", { title: "Daily habits", habits_entity: "todo.habits" }],
  shopping: [www + "family-shopping-card.js", "family-shopping-card", { title: "Stores", items_entity: "todo.shopping", stores_entity: "todo.stores" }],
  media: [www + "family-media-card.js", "family-media-card", {}],
  people: [www + "family-people-card.js", "family-people-card", { title: "Family" }],
};

// Minimal stand-in for Home Assistant's card container
customElements.define("ha-card", class extends HTMLElement {
  connectedCallback() {
    if (!this.style.background) this.style.background = "var(--ha-card-background)";
    this.style.borderRadius = "20px";
    if (getComputedStyle(this).display === "inline") this.style.display = "block";
  }
});

// Stand-in for Home Assistant's icons: only the edit pencil matters here
customElements.define("ha-icon", class extends HTMLElement {
  connectedCallback() { if (/pencil/.test(this.getAttribute("icon"))) this.textContent = "✎"; }
});

const params = new URLSearchParams(location.search);
const [src, tag, config] = CARDS[params.get("card")] || CARDS.habits;
await import(www + "family-extras.js"); // event colors and the color picker
await import(src);
const card = document.createElement(tag);
card.setConfig({ type: `custom:${tag}`, ...config });
card.hass = hass;
document.body.append(card);
if (params.get("person")) {
  setTimeout(() => [...card.shadowRoot.querySelectorAll(".open")].find((b) => b.textContent === params.get("person"))?.click(), 500);
}