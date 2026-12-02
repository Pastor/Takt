import { GifCanvas, GifClock, GIF_SPEEDS } from "./gif.js";
import { Panels, DOCKS } from "./panels.js";

/** Resource view shares the source pane, leaving the editable model intact. */
export class GifViewer {
  constructor(parent, { t }) {
    this.t = t;
    this.root = document.createElement("section");
    this.root.className = "gif-viewer"; this.root.hidden = true;
    this.root.setAttribute("aria-label", t("gif.title"));
    this.root.dataset.i18nAttr = "aria-label:gif.title";
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.message = document.createElement("p"); this.message.className = "gif-message";
    this.message.setAttribute("role", "status");
    this.root.append(this.canvas, this.message);
    const docks = {};
    for (const dock of DOCKS) {
      const node = document.createElement("div");
      node.className = `tool-dock tool-dock-${dock}`; node.dataset.dock = dock;
      this.root.append(node); docks[dock] = node;
    }
    this.toolbar = document.createElement("div");
    this.toolbar.className = "tool-panel gif-toolbar";
    this.toolbar.dataset.i18nAttr = "aria-label:gif.title";
    this.toolbar.setAttribute("role", "toolbar"); this.toolbar.setAttribute("aria-label", t("gif.title"));
    const grip = document.createElement("span"); grip.className = "tool-grip"; grip.setAttribute("aria-hidden", "true");
    grip.dataset.tip = t("gif.move"); grip.dataset.i18nAttr = "data-tip:gif.move";
    grip.append(icon("M9.5 6.5v11M14.5 6.5v11")); this.toolbar.append(grip);
    this.playButton = this.button(t("gif.play"), "M8 5l11 7-11 7z", () => {
      if (this.clock?.playing) this.clock.pause(); else this.clock?.play(); this.update();
    });
    const reset = this.button(t("gif.reset"), "M6 6h12v12H6z", () => { this.clock?.reset(); this.update(); });
    const restart = this.button(t("gif.restart"), "M5 4v16M19 5 8 12l11 7z", () => { this.clock?.restart(); this.update(); });
    reset.dataset.i18nAttr = "data-tip:gif.reset;aria-label:gif.reset";
    restart.dataset.i18nAttr = "data-tip:gif.restart;aria-label:gif.restart";
    this.speed = document.createElement("select");
    this.speed.dataset.i18nAttr = "data-tip:gif.speed;aria-label:gif.speed";
    this.speed.setAttribute("aria-label", t("gif.speed")); this.speed.dataset.tip = t("gif.speed");
    for (const value of GIF_SPEEDS) { const option = document.createElement("option"); option.value = String(value); option.textContent = `${value}×`; this.speed.append(option); }
    this.speed.value = String(savedSpeed());
    this.speed.addEventListener("change", () => {
      const speed = Number(this.speed.value);
      if (!GIF_SPEEDS.includes(speed)) return;
      this.clock?.setSpeed(speed);
      try { localStorage.setItem("takt:gif-speed:v1", String(speed)); } catch { /* Storage can be disabled; playback still works. */ }
    });
    this.toolbar.append(this.speed); docks.bl.append(this.toolbar); parent.append(this.root);
    const store = { getItem: () => { try { return localStorage.getItem("takt:gif-panels:v1"); } catch { return null; } }, setItem: (_, value) => { try { localStorage.setItem("takt:gif-panels:v1", value); } catch { /* private storage */ } } };
    this.panels = new Panels({ scheme: this.root, docks, panels: { gif: this.toolbar } }, {
      definitions: [{ id: "gif", home: "bl", when: "always" }], store,
    });
    document.addEventListener("takt-resource-close", () => this.close());
  }
  button(label, path, action) {
    const button = document.createElement("button"); button.type = "button"; button.className = "icon-btn";
    button.dataset.tip = label; button.setAttribute("aria-label", label); button.append(icon(path));
    button.addEventListener("click", action); this.toolbar.append(button); return button;
  }
  open(body) {
    try {
      if (body.encoding !== "base64") throw new Error("encoding");
      this.openBytes(Uint8Array.from(atob(body.text), c => c.charCodeAt(0)), body.name);
    } catch { this.close(); this.root.hidden = false; this.failed(); }
  }
  /** Shared adapter for authenticated project-media responses, without base64 copies. */
  openBytes(bytes, name) {
    this.close(); this.root.hidden = false; this.toolbar.hidden = true; this.canvas.hidden = true;
    this.message.textContent = ""; delete this.message.dataset.i18n; this.speed.value = String(savedSpeed());
    this.canvas.setAttribute("aria-label", name);
    const generation = this.generation;
    try {
      if (!(bytes instanceof Uint8Array)) throw new Error("bytes");
      this.worker = new Worker(new URL("./gif-worker.js", import.meta.url), { type: "module" });
      this.worker.onmessage = ({ data }) => {
        if (generation !== this.generation) return;
        if (data.error) { this.failed(); return; }
        this.worker.terminate(); this.worker = null;
        try {
          this.renderer = new GifCanvas(this.canvas, data.gif);
          this.clock = new GifClock(data.gif, (index, reset) => { if (reset) this.renderer.reset(); this.renderer.draw(index); });
          this.clock.onchange = () => this.update(); this.clock.onerror = () => this.failed(); this.clock.setSpeed(Number(this.speed.value));
          this.canvas.hidden = false; this.toolbar.hidden = false; this.panels.apply(); this.update(); this.onready?.();
        } catch { this.failed(); }
      };
      this.worker.onerror = () => { if (generation === this.generation) this.failed(); };
      this.worker.postMessage(bytes.buffer, [bytes.buffer]);
    } catch { this.failed(); }
  }
  update() {
    const playing = this.clock?.playing;
    const key = playing ? "gif.pause" : "gif.play";
    this.playButton.dataset.i18nAttr = `data-tip:${key};aria-label:${key}`;
    this.playButton.setAttribute("aria-label", this.t(key)); this.playButton.dataset.tip = this.t(key);
    this.playButton.replaceChildren(icon(playing ? "M8 5v14M16 5v14" : "M8 5l11 7-11 7z"));
  }
  failed() {
    this.release(); this.toolbar.hidden = true; this.canvas.hidden = true;
    this.message.dataset.i18n = "gif.error";
    this.message.textContent = this.t("gif.error");
  }
  release() {
    this.generation = (this.generation ?? 0) + 1;
    this.worker?.terminate(); this.worker = null;
    this.clock?.dispose(); this.clock = null; this.renderer = null;
    this.canvas.width = this.canvas.height = 0;
  }
  close() { this.release(); this.root.hidden = true; this.toolbar.hidden = true; }
}

function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon"); svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
  const node = document.createElementNS(svg.namespaceURI, "path"); node.setAttribute("d", path); svg.append(node); return svg;
}

function savedSpeed() {
  try {
    const speed = Number(localStorage.getItem("takt:gif-speed:v1"));
    return GIF_SPEEDS.includes(speed) ? speed : 1;
  } catch { return 1; }
}
