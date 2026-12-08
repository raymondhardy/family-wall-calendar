// Kiosk exit card: a button + PIN pad that asks the wall display's local
// service (127.0.0.1:8765) to close the fullscreen browser.
const KIOSK_API = "http://127.0.0.1:8765";

class KioskExitCard extends HTMLElement {
  setConfig(config) {
    this._config = { title: "Wall display", button: "Exit kiosk", ...config };
    this._pin = "";
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._render();
  }
  set hass(_) {}
  getCardSize() { return 1; }
  getGridOptions() { return { columns: 12, rows: 1 }; }

  _render() {
    const c = this._config;
    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 12px 16px; display: flex; align-items: center; gap: 12px; }
        .t { flex: 1; font-weight: 500; }
        .s { color: var(--secondary-text-color); font-size: 13px; }
        button { font: inherit; cursor: pointer; border: none; border-radius: 12px; }
        .open { background: var(--primary-color); color: var(--text-primary-color, #fff); padding: 10px 16px; display: flex; gap: 6px; align-items: center; }
        .ov { position: fixed; inset: 0; background: rgba(0,0,0,.55); display: none; align-items: center; justify-content: center; z-index: 9999; }
        .ov.show { display: flex; }
        .pad { background: var(--card-background-color, #fff); color: var(--primary-text-color); border-radius: 20px; padding: 24px; width: 320px; box-shadow: 0 10px 40px rgba(0,0,0,.4); }
        .h { font-size: 20px; font-weight: 600; text-align: center; }
        .dots { display: flex; justify-content: center; gap: 12px; margin: 16px 0 6px; min-height: 18px; }
        .dot { width: 14px; height: 14px; border-radius: 50%; background: var(--primary-color); }
        .msg { text-align: center; min-height: 20px; color: var(--error-color, #db4437); font-size: 14px; margin-bottom: 8px; }
        .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
        .k { height: 64px; font-size: 26px; background: var(--secondary-background-color, #eee); color: var(--primary-text-color); }
        .k:active { filter: brightness(.85); }
        .go { background: var(--primary-color); color: var(--text-primary-color, #fff); font-size: 18px; }
        .cancel { width: 100%; margin-top: 12px; padding: 12px; background: transparent; color: var(--secondary-text-color); }
      </style>
      <ha-card>
        <ha-icon icon="mdi:monitor-lock"></ha-icon>
        <div class="t">${c.title}<div class="s">Close the fullscreen calendar on this screen</div></div>
        <button class="open"><ha-icon icon="mdi:exit-to-app"></ha-icon>${c.button}</button>
      </ha-card>
      <div class="ov">
        <div class="pad">
          <div class="h">Enter PIN</div>
          <div class="dots"></div>
          <div class="msg"></div>
          <div class="grid">
            ${[1,2,3,4,5,6,7,8,9].map(n => `<button class="k" data-k="${n}">${n}</button>`).join("")}
            <button class="k" data-k="del">⌫</button>
            <button class="k" data-k="0">0</button>
            <button class="k go" data-k="ok">OK</button>
          </div>
          <button class="cancel">Cancel</button>
        </div>
      </div>`;
    const $ = s => this.shadowRoot.querySelector(s);
    $(".open").addEventListener("click", () => this._openPad());
    $(".cancel").addEventListener("click", () => this._close());
    $(".ov").addEventListener("click", e => { if (e.target === $(".ov")) this._close(); });
    this.shadowRoot.querySelectorAll(".k").forEach(b =>
      b.addEventListener("click", () => this._key(b.dataset.k)));
  }

  async _openPad() {
    this._pin = "";
    this._msg("");
    this._dots();
    this.shadowRoot.querySelector(".ov").classList.add("show");
    try {
      const r = await fetch(`${KIOSK_API}/status`, { cache: "no-store" });
      if (!r.ok) throw new Error();
    } catch {
      this._msg("This only works on the wall display.");
    }
  }
  _close() { this.shadowRoot.querySelector(".ov").classList.remove("show"); this._pin = ""; }
  _msg(t) { this.shadowRoot.querySelector(".msg").textContent = t; }
  _dots() {
    this.shadowRoot.querySelector(".dots").innerHTML =
      Array.from(this._pin).map(() => '<span class="dot"></span>').join("");
  }
  _key(k) {
    if (k === "del") this._pin = this._pin.slice(0, -1);
    else if (k === "ok") return this._submit();
    else if (this._pin.length < 8) this._pin += k;
    this._msg("");
    this._dots();
  }
  async _submit() {
    if (!this._pin) return;
    try {
      const r = await fetch(`${KIOSK_API}/exit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: this._pin }),
      });
      if (r.ok) { this._msg(""); this.shadowRoot.querySelector(".h").textContent = "Closing…"; return; }
      this._msg(r.status === 429 ? "Too many tries. Wait 5 minutes." : "Wrong PIN");
    } catch {
      this._msg("This only works on the wall display.");
    }
    this._pin = "";
    this._dots();
  }
}
customElements.define("kiosk-exit-card", KioskExitCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "kiosk-exit-card", name: "Kiosk exit", description: "PIN-protected button to close the wall display kiosk" });
