// Shared helper for the family cards: the family member list lives in a Home Assistant
// to-do list (default todo.family). Each item = one person; description holds "Color: #RRGGBB".
// Usage inside a card:
//   import { FamilyPeople } from "./family-people.js";
//   this._people = new FamilyPeople(() => this._render());   // then .connect(hass, entity)
//   this._people.list  -> [{ uid, name, color }]
//   this._people.color("Alex")

export const PERSON_FALLBACK = ["#3B82F6", "#10B981", "#EC4899", "#F97316", "#06B6D4", "#EAB308", "#A855F7", "#EF4444", "#14B8A6"];

export const colorOf = (desc) => {
  const m = String(desc || "").match(/^\s*color:\s*(#[0-9a-f]{6})\s*$/im);
  return m ? m[1].toUpperCase() : null;
};

// "Also: Mom, Mommy": other names voice commands accept for this person
export const alsoOf = (desc) => {
  const m = String(desc || "").match(/^\s*also:\s*(.*?)\s*$/im);
  return m ? m[1] : "";
};

export const hashColor = (name, palette = PERSON_FALLBACK) => {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
};

// "ChoreOps: pending" (needs adding), "ChoreOps: remove" (needs removing), "ChoreOps: yes"
export const choreopsState = (desc) => {
  const m = String(desc || "").match(/^\s*choreops:\s*([a-z]+)\s*$/im);
  return m ? m[1].toLowerCase() : null;
};

export const describePerson = ({ color, choreops, also }) =>
  [color ? `Color: ${color}` : null, choreops ? `ChoreOps: ${choreops}` : null, also ? `Also: ${also}` : null]
    .filter(Boolean).join("\n");

/* ---------- ChoreOps sync (admin only: ChoreOps people can only be managed via its settings) ---------- */
const CHOREOPS_HELPER = "sensor.system_choreops_dashboard_helper";

export function choreopsNames(hass) {
  const st = hass?.states || {};
  return Object.values(st[CHOREOPS_HELPER]?.attributes?.user_dashboard_helpers || {})
    .map((id) => st[id]?.attributes?.user_name).filter(Boolean);
}

async function choreopsFlow(hass, steps) {
  const entry = (await hass.callWS({ type: "config_entries/get", domain: "choreops" }))[0];
  if (!entry) throw new Error("ChoreOps is not installed");
  let f = await hass.callApi("POST", "config/config_entries/options/flow", { handler: entry.entry_id });
  try {
    for (const data of steps) {
      f = await hass.callApi("POST", `config/config_entries/options/flow/${f.flow_id}`, data);
      if (f.errors && Object.keys(f.errors).length) throw new Error(JSON.stringify(f.errors));
    }
  } finally {
    if (f?.flow_id) await hass.callApi("DELETE", `config/config_entries/options/flow/${f.flow_id}`).catch(() => {});
  }
}

export const choreopsAdd = (hass, name) => choreopsFlow(hass, [
  { menu_selection: "manage_user" },
  { manage_action: "add" },
  {
    section_identity_profile: { name },
    section_system_usage: { can_be_assigned: true, enable_chore_workflow: true, enable_gamification: false },
    section_admin_approval: {},
  },
]);

export const choreopsRemove = (hass, name) => choreopsFlow(hass, [
  { menu_selection: "manage_user" },
  { manage_action: "delete" },
  { entity_name: name },
  {},
]);

let syncing = false;
// Finish any pending ChoreOps adds/removes. Safe to call often; does nothing for non-admins.
export async function syncChoreOps(hass, entity = "todo.family") {
  if (syncing || !hass?.user?.is_admin || !hass.states[entity]) return;
  syncing = true;
  try {
    const { items } = await hass.callWS({ type: "todo/item/list", entity_id: entity });
    const work = items.filter((i) => ["pending", "remove"].includes(choreopsState(i.description)));
    if (!work.length) return;
    const existing = choreopsNames(hass).map((n) => n.toLowerCase());
    for (const it of work) {
      const name = it.summary.trim();
      const has = existing.includes(name.toLowerCase());
      if (choreopsState(it.description) === "pending") {
        if (!has) await choreopsAdd(hass, name);
        await hass.callService("todo", "update_item",
          { item: it.uid, description: describePerson({ color: colorOf(it.description), choreops: "yes", also: alsoOf(it.description) }) }, { entity_id: entity });
      } else {
        if (has) await choreopsRemove(hass, name);
        await hass.callService("todo", "remove_item", { item: [it.uid] }, { entity_id: entity });
      }
    }
  } catch (e) {
    console.warn("Family: ChoreOps sync failed", e);
  } finally {
    syncing = false;
  }
}

// Touch-friendly "share with…" picker (rendered on document.body, outside card shadow roots).
//   const names = await pickPeople({ title: "Share “Brush Teeth” with", people: [{ name, color, disabled, note }] });
//   -> array of chosen names, or null if cancelled
export function pickPeople({ title, people, confirmLabel = "Share" }) {
  return new Promise((resolve) => {
    const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const chosen = new Set();
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-family:var(--paper-font-body1_-_font-family, Roboto, sans-serif);";
    const render = () => {
      wrap.innerHTML = `
        <div style="background:#fff;color:#1F2937;border-radius:20px;padding:22px;width:min(420px,92vw);max-height:90vh;overflow:auto;box-sizing:border-box;box-shadow:0 10px 40px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:12px">
          <div style="font-size:1.25rem;font-weight:700">${e(title)}</div>
          ${people.length ? people.map((p) => `
            <button data-n="${e(p.name)}" ${p.disabled ? "disabled" : ""} style="display:flex;align-items:center;gap:14px;min-height:60px;padding:8px 14px;border-radius:14px;cursor:${p.disabled ? "default" : "pointer"};font:inherit;font-size:1.1rem;text-align:left;
              border:3px solid ${chosen.has(p.name) ? p.color : "transparent"};background:${p.disabled ? "#F3F4F6" : `color-mix(in srgb, ${p.color} 12%, #fff)`};opacity:${p.disabled ? ".6" : "1"};color:#1F2937">
              <span style="width:36px;height:36px;border-radius:50%;background:${p.color};color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;flex:none">${chosen.has(p.name) ? "✓" : e(p.name[0] || "")}</span>
              <span style="flex:1">${e(p.name)}${p.note ? `<small style="display:block;color:#6B7280;font-size:.85rem">${e(p.note)}</small>` : ""}</span>
            </button>`).join("") : `<div style="color:#6B7280">No one else to share with.</div>`}
          <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:6px">
            <button data-a="cancel" style="font:inherit;min-height:46px;padding:0 18px;border:none;border-radius:12px;background:transparent;color:#6B7280;cursor:pointer">Cancel</button>
            <button data-a="ok" ${chosen.size ? "" : "disabled"} style="font:inherit;font-weight:600;min-height:46px;padding:0 22px;border:none;border-radius:12px;background:#6366F1;color:#fff;cursor:pointer;opacity:${chosen.size ? 1 : .5}">${e(confirmLabel)}${chosen.size ? ` (${chosen.size})` : ""}</button>
          </div>
        </div>`;
    };
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener("click", (ev) => {
      if (ev.target === wrap) return done(null);
      const b = ev.target.closest("button");
      if (!b || b.disabled) return;
      if (b.dataset.a === "cancel") return done(null);
      if (b.dataset.a === "ok") return done([...chosen]);
      const n = b.dataset.n;
      if (n) { chosen.has(n) ? chosen.delete(n) : chosen.add(n); render(); }
    });
    render();
    document.body.appendChild(wrap);
  });
}

export class FamilyPeople {
  constructor(onChange) {
    this.onChange = onChange;
    this.items = [];
    this.loaded = false;
    this._unsub = null;
  }
  connect(hass, entity = "todo.family") {
    this.hass = hass;
    if (this._unsub || !hass?.connection || !hass.states[entity]) return;
    this.entity = entity;
    this._unsub = hass.connection.subscribeMessage(
      (msg) => { this.items = msg.items || []; this.loaded = true; this.onChange?.(); },
      { type: "todo/item/subscribe", entity_id: entity }
    );
  }
  disconnect() {
    this._unsub?.then((u) => u && u()).catch(() => {});
    this._unsub = null;
  }
  get list() {
    return this.items
      .filter((i) => i.summary && choreopsState(i.description) !== "remove")
      .map((i) => ({
        uid: i.uid, name: i.summary.trim(), description: i.description || "",
        color: colorOf(i.description) || hashColor(i.summary.trim()),
        choreops: choreopsState(i.description),
        also: alsoOf(i.description),
      }));
  }
  names() { return this.list.map((p) => p.name); }
  color(name) {
    return this.list.find((p) => p.name.toLowerCase() === String(name).toLowerCase())?.color || hashColor(name);
  }
}
