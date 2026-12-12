// Physical descriptions use authenticated project files and the existing view flow.
import * as api from "./api.js";
import { t, apply } from "./i18n.js";
import { readPhys } from "./phys/schema.js";
import { PhysViewer } from "./phys-viewer.js";

export class ProjectPhys {
  constructor(anchor, runtime) {
    this.runtime = runtime; this.project = null; this.epoch = 0; this.entries = [];
    this.button = document.createElement("button"); this.button.type = "button"; this.button.className = "icon-btn"; this.button.hidden = true;
    this.button.dataset.i18nAttr = "aria-label:phys.title;data-tip:phys.title"; this.button.setAttribute("aria-label", t("phys.title")); this.button.dataset.tip = t("phys.title");
    this.button.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19h18M5 19V5h7v14M5 10h7M5 15h7M16 6h4v9h-4zM18 3v3M18 15v4"/></svg>';
    anchor.before(this.button);
    this.panel = document.createElement("section"); this.panel.className = "help project-media project-phys"; this.panel.hidden = true; this.panel.setAttribute("aria-label", t("phys.title"));
    this.panel.innerHTML = `<div class="help-head"><span class="help-title" data-i18n="phys.title"></span><button type="button" data-action="close" data-i18n="media.close"></button></div>
      <div class="media-tools"><label><span data-i18n="media.scenario"></span><select data-field="scenario"></select></label><label><span data-i18n="media.style"></span><select data-field="style"></select></label><button type="button" data-action="refresh" data-i18n="media.refresh"></button></div>
      <p class="muted media-status" data-field="status" role="status" aria-live="polite"></p><div class="media-body"></div>`;
    document.querySelector(".work").append(this.panel);
    this.scenario = this.panel.querySelector('[data-field="scenario"]'); this.style = this.panel.querySelector('[data-field="style"]'); this.status = this.panel.querySelector('[data-field="status"]');
    this.viewer = new PhysViewer(this.panel.querySelector(".media-body"), { t });
    this.button.addEventListener("click", () => this.open());
    this.panel.querySelector('[data-action="close"]').addEventListener("click", () => this.close());
    this.panel.querySelector('[data-action="refresh"]').addEventListener("click", () => this.load());
    this.scenario.addEventListener("change", () => this.choose());
    this.style.addEventListener("change", () => this.show());
    this.panel.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.stopPropagation(); this.close(); }
      if (event.key === "Tab") {
        const controls = [...this.panel.querySelectorAll("button,select,input")].filter(node => !node.disabled && !node.closest("[hidden]"));
        if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus(); }
        if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus(); }
      }
    });
    api.onSessionChange(() => this.close());
    document.addEventListener("takt-resource-close", () => this.close());
    apply(this.button); apply(this.panel);
  }
  setProject(project) {
    if (this.project?.id !== project?.id || this.project?.revision !== project?.revision) this.close();
    this.project = project;
    this.button.hidden = !(project?.files ?? []).some(file => file.kind === "phys");
  }
  open() {
    document.dispatchEvent(new Event("takt-resource-close"));
    this.panel.hidden = false; apply(this.panel); this.load(); this.panel.querySelector('[data-action="close"]').focus();
  }
  close() {
    const wasOpen = !this.panel.hidden; this.epoch++; this.viewer.close(); this.files = null; this.plans = []; this.entries = []; this.panel.hidden = true;
    if (wasOpen && !this.button.hidden) this.button.focus();
  }
  async load() {
    if (!this.project) return;
    const epoch = ++this.epoch, project = this.project, runtime = this.runtime();
    this.viewer.close(); this.scenario.disabled = true; this.style.disabled = true; this.status.textContent = t("media.loading");
    try {
      const kinds = new Map(project.files.map(file => [file.name, file.kind]));
      const wanted = project.files.filter(file => ["takt", "phys", "scenario"].includes(file.kind));
      const replies = await Promise.all(wanted.map(async file => [file.name, (await api.file(project.id, file.name)).text]));
      if (epoch !== this.epoch || this.panel.hidden) return;
      this.files = Object.fromEntries(replies);
      for (const [name, text] of Object.entries(runtime.files ?? {})) if (kinds.get(name) === "takt") this.files[name] = text;
      if (runtime.file && runtime.kind === "phys") this.files[runtime.file] = runtime.source;
      if (runtime.scenarioFile && kinds.get(runtime.scenarioFile) === "scenario") this.files[runtime.scenarioFile] = runtime.scenario;
      this.plans = wanted.filter(file => file.kind === "phys").map(file => ({ file: file.name, text: this.files[file.name], plan: readPhys(this.files[file.name]) }));
      this.entries = [];
      for (const entry of this.plans) {
        if (kinds.get(entry.plan.model) !== "takt") throw new Error(t("phys.missingFile", { file: entry.plan.model }));
        for (const scenario of entry.plan.scenarios) {
          if (kinds.get(scenario.file) !== "scenario") throw new Error(t("phys.missingFile", { file: scenario.file }));
          if (!this.entries.some(item => item.file === scenario.file)) this.entries.push(scenario);
        }
      }
      this.scenario.replaceChildren(new Option(t("media.chooseScenario"), ""));
      for (const entry of this.entries) this.scenario.add(new Option(entry.name, entry.file));
      this.scenario.disabled = !this.entries.length; this.style.replaceChildren(); this.status.textContent = t(this.entries.length ? "media.chooseScenario" : "media.empty");
    } catch (error) { if (epoch === this.epoch) this.status.textContent = t("phys.error", { message: error.message, path: error.path ?? "" }); }
  }
  choose() {
    this.viewer.close(); this.style.replaceChildren();
    const plans = this.plans.filter(entry => entry.plan.scenarios.some(item => item.file === this.scenario.value));
    for (const entry of plans) this.style.add(new Option(entry.plan.name, entry.file));
    this.style.disabled = !plans.length;
    if (plans.length) this.show();
  }
  show() {
    const entry = this.plans.find(item => item.file === this.style.value), scenarioFile = this.scenario.value;
    if (!entry || !scenarioFile) return;
    const runtime = this.runtime(), key = `takt:phys-frequency:${this.project.id}:${entry.file}:${scenarioFile}`;
    let frequency = this.project.run_frequencies?.[scenarioFile] || entry.plan.frequency;
    try { const saved = Number(localStorage.getItem(key)); if (Number.isInteger(saved) && saved >= 1 && saved <= 10000) frequency = saved; } catch { /* Preferences are optional. */ }
    this.viewer.onfrequency = value => { try { localStorage.setItem(key, String(value)); } catch { /* Preferences are optional. */ } };
    this.viewer.open({ plan: entry.text, scenario: this.files[scenarioFile], files: this.files, wasmUrl: runtime.wasmUrl, lang: runtime.lang, frequency });
    this.status.textContent = t("phys.selection", { scenario: scenarioFile, model: entry.plan.model });
  }
}
