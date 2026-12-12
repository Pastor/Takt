// GIF проекта: бинарные ответы читаются с авторизацией, URL с токенами нет.
// Object URL живёт только до смены кадра, закрытия панели или смены аккаунта.
import * as api from "./api.js";
import { t, apply } from "./i18n.js";
import { GifViewer } from "./gif-viewer.js";

export class ProjectMedia {
  constructor(anchor) {
    this.project = null; this.level = "none"; this.items = []; this.epoch = 0; this.imageRequest = 0;
    this.url = null; this.blob = null; this.selected = null; this.uploading = false; this.metadata = { version: 1, examples: [] }; this.metadataVersion = 0;
    this.button = document.createElement("button");
    this.button.type = "button"; this.button.className = "icon-btn"; this.button.hidden = true;
    this.button.dataset.i18nAttr = "aria-label:media.title;data-tip:media.title";
    this.button.setAttribute("aria-label", t("media.title")); this.button.dataset.tip = t("media.title");
    this.button.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="1"/><path d="m10 9 5 3-5 3zM7 4.5v15M17 4.5v15"/></svg>';
    anchor.before(this.button);
    this.panel = document.createElement("section");
    this.panel.className = "help project-media"; this.panel.hidden = true;
    this.panel.setAttribute("aria-label", t("media.title"));
    this.panel.innerHTML = `<div class="help-head"><span class="help-title" data-i18n="media.title"></span>
      <button type="button" data-action="close" data-i18n="media.close"></button></div>
      <div class="media-tools"><label><span data-i18n="media.scenario"></span><select data-field="scenario"></select></label>
      <label><span data-i18n="media.style"></span><select data-field="style"></select></label>
      <button type="button" data-action="download" data-i18n="media.download"></button>
      <button type="button" data-action="upload" data-i18n="media.upload"></button>
      <button type="button" data-action="delete" data-i18n="media.delete"></button>
      <button type="button" data-action="refresh" data-i18n="media.refresh"></button>
      <input type="file" accept=".gif,.json,image/gif,application/json" multiple hidden></div>
      <p class="muted" data-field="scenario-file" hidden></p>
      <p class="muted media-status" role="status" aria-live="polite" data-field="status"></p>
      <div class="media-body"></div>`;
    document.querySelector(".work").append(this.panel);
    this.scenario = this.panel.querySelector('[data-field="scenario"]');
    this.style = this.panel.querySelector('[data-field="style"]');
    this.status = this.panel.querySelector('[data-field="status"]');
    this.scenarioFile = this.panel.querySelector('[data-field="scenario-file"]');
    this.viewer = new GifViewer(this.panel.querySelector(".media-body"), { t });
    this.viewer.onready = () => { this.controls(); this.paintStatus(); };
    this.input = this.panel.querySelector("input");
    this.button.addEventListener("click", () => this.open());
    this.panel.addEventListener("click", event => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (action === "close") this.close();
      if (action === "download") this.download();
      if (action === "refresh") this.load();
      if (action === "upload") this.input.click();
      if (action === "delete") this.remove();
    });
    this.scenario.addEventListener("change", () => this.chooseScenario());
    this.style.addEventListener("change", () => this.show(this.style.value));
    this.input.addEventListener("change", () => this.upload([...this.input.files]));
    this.panel.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.stopPropagation(); this.close(); }
      if (event.key === "Tab") {
        const controls = [...this.panel.querySelectorAll("button,select")].filter(el => !el.disabled && !el.hidden);
        if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus(); }
        if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus(); }
      }
    });
    api.onSessionChange(() => this.close());
    document.addEventListener("takt-resource-close", () => this.close());
    apply(this.button); apply(this.panel); this.controls();
  }

  action(name) { return this.panel.querySelector(`[data-action="${name}"]`); }
  setProject(project, level) {
    if (this.project?.id !== project?.id) {
      this.close(); this.example = null; this.selected = null;
      this.metadata = { version: 1, examples: [] }; this.metadataVersion = 0;
      this.scenario.replaceChildren(); this.scenario.disabled = true;
      this.style.replaceChildren(); this.style.disabled = true;
      this.scenarioFile.hidden = true;
    }
    this.project = project; this.level = level; this.button.hidden = !project; this.controls();
  }
  controls() {
    const edit = ["owner", "edit"].includes(this.level);
    this.action("upload").hidden = !edit; this.action("delete").hidden = !edit;
    this.action("upload").disabled = this.uploading;
    this.action("refresh").disabled = this.uploading;
    this.action("delete").disabled = this.uploading || !this.selected || this.selected.source;
    this.action("download").disabled = !this.blob;
  }
  open() { document.dispatchEvent(new Event("takt-resource-close")); this.panel.hidden = false; apply(this.panel); this.load(); this.action("close").focus(); }
  close() {
    const wasOpen = !this.panel.hidden;
    this.panel.hidden = true; this.epoch++; this.imageRequest++; this.clearImage();
    if (wasOpen && !this.button.hidden) this.button.focus();
  }
  clearImage() {
    this.viewer.close(); this.blob = null;
    if (this.url) URL.revokeObjectURL(this.url); this.url = null; this.controls();
  }
  problem(error) { this.status.textContent = error.key ? t(error.key, error.params) : error.message; }
  async load(preferred = this.selected?.name) {
    if (!this.project) return;
    const epoch = ++this.epoch, exampleName = this.example?.name;
    this.status.textContent = t("media.loading");
    this.scenario.disabled = true; this.style.disabled = true; this.clearImage();
    try {
      const [items, actions] = await Promise.all([api.media(this.project.id), api.actions(this.project.id)]);
      if (epoch !== this.epoch || this.panel.hidden) return;
      this.items = items; this.metadata = actions.metadata; this.metadataVersion = actions.version;
      this.scenario.replaceChildren(new Option(t("media.chooseScenario"), ""));
      this.metadata.examples.forEach((example, index) => this.scenario.add(new Option(example.name, String(index))));
      this.scenario.disabled = !this.metadata.examples.length;
      const index = this.metadata.examples.findIndex(example => example.name === exampleName);
      this.scenario.value = index < 0 ? "" : String(index);
      this.chooseScenario(preferred);
    } catch (error) { if (epoch === this.epoch) this.problem(error); }
  }
  chooseScenario(preferred) {
    const index = this.scenario.value;
    this.example = index === "" ? null : this.metadata.examples[Number(index)];
    this.scenarioFile.hidden = !this.example?.scenario;
    this.scenarioFile.textContent = this.example?.scenario ? t("media.scenarioFile", { name: this.example.scenario }) : "";
    const current = preferred ?? this.selected?.name;
    this.style.replaceChildren(); this.imageRequest++; this.selected = null; this.clearImage();
    const views = this.example?.views ?? [];
    this.style.disabled = !views.length;
    if (!views.length) {
      this.status.textContent = t(this.example ? "media.noViews" : this.metadata.examples.length ? "media.chooseScenario" : "media.empty");
      return;
    }
    for (const view of views) this.style.add(new Option(view.name, view.file));
    this.style.value = views.some(view => view.file === current) ? current : views[0].file;
    this.show(this.style.value);
  }
  paintStatus() {
    if (!this.blob) return;
    const count = new Set(this.metadata.examples.flatMap(example => example.views.map(view => view.file))).size;
    this.status.textContent = `${count} GIF · ${this.viewer.canvas.width}×${this.viewer.canvas.height} · ${(this.blob.size/1048576).toFixed(2)} ${t("media.mib")}`;
  }
  async show(name) {
    const view = this.example?.views.find(view => view.file === name);
    this.selected = view ? this.items.find(item => item.name === name) ?? { name, source: true } : null;
    this.confirmDelete = false; this.action("delete").textContent = t("media.delete"); this.clearImage();
    if (!this.selected || !this.project) return;
    const request = ++this.imageRequest, epoch = this.epoch;
    this.status.textContent = t("media.loading");
    try {
      const blob = this.selected.source
        ? new Blob([Uint8Array.from(atob((await api.file(this.project.id, name)).text), c => c.charCodeAt(0))], { type: "image/gif" })
        : await api.mediaBlob(this.project.id, name);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (request !== this.imageRequest || epoch !== this.epoch || this.panel.hidden) return;
      this.blob = blob; this.url = URL.createObjectURL(blob);
      this.viewer.openBytes(bytes, name); this.controls();
    } catch (error) { if (request === this.imageRequest && epoch === this.epoch) this.problem(error); }
  }
  download() {
    if (!this.url || !this.selected) return;
    const link = document.createElement("a"); link.href = this.url; link.download = this.selected.name; link.click();
  }
  async upload(files) {
    if (!this.project || !files.length || this.uploading) return;
    const id = this.project.id, epoch = this.epoch;
    this.uploading = true; this.controls(); let last = null, failure = null;
    try {
      for (const [n,file] of [...files].sort((a,b) => Number(a.name.endsWith(".json"))-Number(b.name.endsWith(".json"))).entries()) {
        if (epoch !== this.epoch || this.panel.hidden) break;
        if (file.name === "metadata.json") {
          if (file.size > 65536) throw new Error(t("media.invalidMetadata"));
          const saved = await api.writeActions(id, JSON.parse(await file.text()), this.metadataVersion);
          this.metadata = saved.metadata; this.metadataVersion = saved.version;
          continue;
        }
        if (file.size > 10485760 || !/^[A-Za-z0-9_-]+\.gif$/.test(file.name)) throw new Error(t("media.invalid"));
        this.status.textContent = `${t("media.uploading")} ${n+1}/${files.length}: ${file.name}`;
        const old = this.items.find(item => item.name === file.name);
        const saved = await api.writeMedia(id, file.name, file, old?.version ?? 0);
        this.items = this.items.filter(item => item.name !== saved.name).concat(saved); last = saved.name;
        const actions = await api.actions(id); this.metadataVersion = actions.version;
      }
    } catch (error) { failure = error; }
    finally {
      this.uploading = false; this.input.value = ""; this.controls();
      if (epoch === this.epoch && !this.panel.hidden) { await this.load(last); if (failure) this.problem(failure); }
    }
  }
  async remove() {
    if (!this.project || !this.selected) return;
    if (!this.confirmDelete) { this.confirmDelete = true; this.action("delete").textContent = t("media.confirmDelete"); return; }
    const epoch = this.epoch, item = this.selected;
    try { await api.removeMedia(this.project.id, item.name, item.version); if (epoch === this.epoch) await this.load(); }
    catch (error) { if (epoch === this.epoch) this.problem(error); }
  }
}
