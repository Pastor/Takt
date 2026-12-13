// The physical player uses the existing resource pane and movable toolbar.
import { GIF_SPEEDS } from "./gif.js";
import { Panels, DOCKS } from "./panels.js";
import { PhysRenderer } from "./phys/renderer.js";
import { physicalStatus } from "./phys/status.js";
import { PHYS_LIMITS } from "./phys/schema.js";

// The model clock uses scalar()'s finite ±1e9 range; reserve its longest label.
const TIME_DISPLAY_BOUND = 1e9;
const TIME_DECIMALS = 5;

export class PhysViewer {
  constructor(parent, { t }) {
    this.t = t; this.epoch = 0;
    this.root = document.createElement("section"); this.root.className = "gif-viewer phys-viewer"; this.root.hidden = true;
    this.root.setAttribute("aria-label", t("phys.title")); this.root.dataset.i18nAttr = "aria-label:phys.title";
    this.scene = document.createElement("div"); this.scene.className = "phys-scene";
    this.message = document.createElement("p"); this.message.className = "gif-message"; this.message.setAttribute("role", "status"); this.message.setAttribute("aria-live", "polite"); this.message.setAttribute("aria-atomic", "true");
    this.root.append(this.message, this.scene);
    const docks = {};
    for (const dock of DOCKS) { const node = document.createElement("div"); node.className = `tool-dock tool-dock-${dock}`; node.dataset.dock = dock; this.root.append(node); docks[dock] = node; }
    this.toolbar = document.createElement("div"); this.toolbar.className = "tool-panel gif-toolbar phys-toolbar"; this.toolbar.setAttribute("role", "toolbar"); this.toolbar.setAttribute("aria-label", t("phys.title"));
    const grip = document.createElement("span"); grip.className = "tool-grip"; grip.setAttribute("aria-hidden", "true"); grip.dataset.i18nAttr = "data-tip:gif.move"; grip.dataset.tip = t("gif.move"); grip.append(icon("M9.5 6.5v11M14.5 6.5v11")); this.toolbar.append(grip);
    this.play = this.button({ label: "phys.play" }, "M8 5l11 7-11 7z", () => this.command(this.phase === "running" ? "stop" : "run"));
    this.reset = this.button({ label: "phys.reset" }, "M5 4v16M19 5 8 12l11 7z", () => this.open(this.options));
    this.back = this.button({ label: "phys.back" }, "M5 5v14M19 5 7 12l12 7z", () => this.command("back"));
    this.next = this.button({ label: "phys.next" }, "M19 5v14M5 5l12 7-12 7z", () => this.command("step"));
    this.frequency = document.createElement("input"); this.frequency.type = "number"; this.frequency.min = "1"; this.frequency.max = "10000"; this.frequency.step = "1";
    this.frequency.setAttribute("aria-label", t("trace.tickHz")); this.frequency.dataset.i18nAttr = "aria-label:trace.tickHz;data-tip:phys.frequencyHint"; this.frequency.dataset.tip = t("phys.frequencyHint");
    const hz = document.createElement("span"); hz.dataset.i18n = "phys.hz"; hz.textContent = t("phys.hz"); this.toolbar.append(this.frequency, hz);
    this.frequency.addEventListener("change", () => {
      const frequency = Number(this.frequency.value);
      if (!Number.isInteger(frequency) || frequency < 1 || frequency > 10000) { this.message.textContent = t("phys.badFrequency"); return; }
      this.onfrequency?.(frequency); this.open({ ...this.options, frequency });
    });
    this.speed = document.createElement("select"); this.speed.setAttribute("aria-label", t("gif.speed")); this.speed.dataset.i18nAttr = "aria-label:gif.speed;data-tip:gif.speed"; this.speed.dataset.tip = t("gif.speed");
    for (const speed of GIF_SPEEDS) { const option = document.createElement("option"); option.value = String(speed); option.textContent = `${speed}×`; this.speed.append(option); }
    this.speed.value = String(savedSpeed());
    this.speed.addEventListener("change", () => { try { localStorage.setItem("takt:phys-speed:v1", this.speed.value); } catch { /* Preferences are optional. */ } this.command("speed"); });
    this.position = document.createElement("output"); this.position.className = "phys-position"; this.position.setAttribute("aria-live", "off");
    this.positionReserve = document.createElement("span"); this.positionReserve.className = "phys-position-reserve"; this.positionReserve.setAttribute("aria-hidden", "true");
    this.positionValue = document.createElement("span"); this.positionValue.className = "phys-position-value";
    this.position.append(this.positionReserve, this.positionValue); this.toolbar.append(this.speed, this.position);
    docks.bl.append(this.toolbar); parent.append(this.root);
    const store = { getItem: () => { try { return localStorage.getItem("takt:phys-panels:v1"); } catch { return null; } }, setItem: (_, value) => { try { localStorage.setItem("takt:phys-panels:v1", value); } catch { /* Preferences are optional. */ } } };
    this.panels = new Panels({ scheme: this.root, docks, panels: { phys: this.toolbar } }, { definitions: [{ id: "phys", home: "bl", when: "always" }], store });
    this.controls();
  }
  button({ label: key }, path, action) {
    const button = document.createElement("button"); button.type = "button"; button.className = "icon-btn"; button.dataset.i18nAttr = `aria-label:${key};data-tip:${key}`; button.setAttribute("aria-label", this.t(key)); button.dataset.tip = this.t(key); button.append(icon(path)); button.addEventListener("click", action); this.toolbar.append(button); return button;
  }
  open(options) {
    this.close(); this.viewFailed = false; this.options = options; this.phase = "loading"; this.root.hidden = false; this.message.textContent = this.t("media.loading"); this.scene.replaceChildren(); this.frequency.value = String(options.frequency);
    this.worker = new Worker(new URL("./phys-worker.js", import.meta.url), { type: "module" });
    this.worker.onmessage = ({ data }) => {
      if (data.epoch !== this.epoch) return;
      try {
        if (data.type === "ready") { this.renderer = new PhysRenderer(this.scene, data.plan, data.fields); this.observed = data.plan.bodies.some(body => body.observe); this.phase = "paused"; this.show(data); this.panels.apply(); this.onready?.(); }
        if (data.type === "frame" && !this.viewFailed) { this.phase = data.phase; this.show(data); }
        if (data.type === "busy") { this.phase = "busy"; this.message.textContent = this.t("phys.rewinding"); this.controls(); }
        if (data.type === "error") { this.phase = "error"; this.message.textContent = this.t("phys.error", { message: data.message, path: data.path }); this.controls(); }
      } catch (error) { this.viewFailed = true; this.worker?.postMessage({ type: "stop" }); this.phase = "error"; this.message.textContent = this.t("phys.error", { message: error.message, path: error.path ?? "" }); this.controls(); }
    };
    this.worker.onerror = () => { this.phase = "error"; this.message.textContent = this.t("phys.workerError"); this.controls(); };
    this.worker.postMessage({ ...options, type: "open", epoch: this.epoch }); this.controls();
  }
  command(type) {
    if (!this.worker) return;
    if (type === "back") this.viewFailed = false;
    if (type === "run") { this.phase = "running"; this.controls(); }
    this.worker.postMessage({ type, delay: 1 / Number(this.frequency.value) / Number(this.speed.value) });
  }
  show(data) {
    this.renderer.draw(data.frame); this.frame = data.frame;
    this.positionValue.textContent = positionLabel(this.t, data.frame);
    this.positionReserve.textContent = positionLabel(this.t, {
      index: PHYS_LIMITS.steps, time: TIME_DISPLAY_BOUND,
      modelTime: data.frame.modelTime ? { value: -TIME_DISPLAY_BOUND, unit: data.frame.modelTime.unit } : null,
    });
    this.message.textContent = physicalStatus(this.renderer.plan, this.renderer.fields, data.frame, this.t, { count: data.count, finished: data.phase === "finished" });
    this.controls(); this.onframe?.(data.frame);
  }
  controls() {
    const ready = Boolean(this.renderer), busy = ["loading", "busy"].includes(this.phase), running = this.phase === "running";
    this.play.disabled = !ready || busy || ["error", "finished"].includes(this.phase);
    this.back.disabled = !ready || busy || running || !this.frame?.index;
    this.next.disabled = !ready || busy || running || ["error", "finished"].includes(this.phase);
    this.reset.disabled = !this.options || busy;
    this.frequency.disabled = busy || running || Boolean(this.frame?.index);
    const key = running ? "phys.stop" : "phys.play";
    this.play.dataset.i18nAttr = `aria-label:${key};data-tip:${key}`; this.play.setAttribute("aria-label", this.t(key)); this.play.dataset.tip = this.t(key); this.play.replaceChildren(icon(running ? "M6 6h12v12H6z" : "M8 5l11 7-11 7z"));
  }
  close() { this.epoch++; this.worker?.terminate(); this.worker = null; this.renderer = null; this.frame = null; this.phase = "closed"; this.root.hidden = true; this.controls(); }
}
function positionLabel(t, frame) {
  let label = t("phys.position", { step: frame.index, time: frame.time.toFixed(TIME_DECIMALS) });
  if (frame.modelTime) label += ` · ${t("phys.modelTime", { time: frame.modelTime.value.toFixed(TIME_DECIMALS), unit: frame.modelTime.unit })}`;
  return label;
}
function savedSpeed() { try { const value = Number(localStorage.getItem("takt:phys-speed:v1")); return GIF_SPEEDS.includes(value) ? value : 1; } catch { return 1; } }
function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "icon"); svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
  const node = document.createElementNS(svg.namespaceURI, "path"); node.setAttribute("d", path); svg.append(node); return svg;
}
