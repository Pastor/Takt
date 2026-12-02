// GIF проекта: бинарные ответы читаются с авторизацией, URL с токенами нет.
// Object URL живёт только до смены кадра, закрытия панели или смены аккаунта.
import * as api from "./api.js";
import { t, apply } from "./i18n.js";
import { GifViewer } from "./gif-viewer.js";

export function splitMediaName(name) {
  const match = /^(operational|gost|diagnostic)__(.+)\.gif$/.exec(name);
  return match ? { style: match[1], scenario: match[2] } : { style: "gif", scenario: name.replace(/\.gif$/, "") };
}

export class ProjectMedia {
  constructor(anchor) {
    this.project = null; this.level = "none"; this.items = []; this.epoch = 0; this.imageRequest = 0;
    this.url = null; this.blob = null; this.selected = null; this.uploading = false;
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
      <button type="button" data-action="replay" data-i18n="media.replay"></button>
      <button type="button" data-action="download" data-i18n="media.download"></button>
      <button type="button" data-action="upload" data-i18n="media.upload"></button>
      <button type="button" data-action="delete" data-i18n="media.delete"></button>
      <button type="button" data-action="refresh" data-i18n="media.refresh"></button>
      <input type="file" accept=".gif,image/gif" multiple hidden></div>
      <p class="muted media-status" role="status" aria-live="polite" data-field="status"></p>
      <div class="media-body"></div>`;
    document.querySelector(".work").append(this.panel);
    this.scenario = this.panel.querySelector('[data-field="scenario"]');
    this.style = this.panel.querySelector('[data-field="style"]');
    this.status = this.panel.querySelector('[data-field="status"]');
    this.viewer = new GifViewer(this.panel.querySelector(".media-body"), { t });
    this.viewer.onready = () => this.controls();
    this.input = this.panel.querySelector("input");
    this.button.addEventListener("click", () => this.open());
    this.panel.addEventListener("click", event => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (action === "close") this.close();
      if (action === "replay") this.display();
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
    if (this.project?.id !== project?.id) this.close();
    this.project = project; this.level = level; this.button.hidden = !project; this.controls();
  }
  controls() {
    const edit = ["owner", "edit"].includes(this.level);
    this.action("upload").hidden = !edit; this.action("delete").hidden = !edit;
    this.action("upload").disabled = this.uploading;
    this.action("refresh").disabled = this.uploading;
    this.action("delete").disabled = this.uploading || !this.selected;
    this.action("replay").disabled = !this.viewer.clock;
    this.action("download").disabled = !this.blob;
  }
  open() { this.panel.hidden = false; apply(this.panel); this.load(); this.action("close").focus(); }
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
    const epoch = ++this.epoch;
    this.status.textContent = t("media.loading");
    try {
      const items = await api.media(this.project.id);
      if (epoch !== this.epoch || this.panel.hidden) return;
      this.items = items; this.scenario.replaceChildren();
      const scenarios = [...new Set(items.map(item => splitMediaName(item.name).scenario))];
      for (const name of scenarios) this.scenario.add(new Option(name, name));
      const item = items.find(item => item.name === preferred) ?? items.find(item => splitMediaName(item.name).style === "operational") ?? items[0];
      if (item) { this.scenario.value = splitMediaName(item.name).scenario; this.chooseScenario(item.name); }
      else { this.selected = null; this.style.replaceChildren(); this.clearImage(); this.status.textContent = t("media.empty"); }
    } catch (error) { if (epoch === this.epoch) this.problem(error); }
  }
  chooseScenario(preferred) {
    const currentStyle = this.selected ? splitMediaName(this.selected.name).style : null;
    const items = this.items.filter(item => splitMediaName(item.name).scenario === this.scenario.value);
    this.style.replaceChildren();
    for (const item of items) this.style.add(new Option(t(`media.style.${splitMediaName(item.name).style}`), item.name));
    const item = items.find(item => item.name === preferred) ?? items.find(item => splitMediaName(item.name).style === currentStyle) ?? items[0];
    if (item) { this.style.value = item.name; this.show(item.name); }
  }
  async show(name) {
    this.selected = this.items.find(item => item.name === name); this.confirmDelete = false;
    this.action("delete").textContent = t("media.delete"); this.clearImage();
    if (!this.selected || !this.project) return;
    const request = ++this.imageRequest, epoch = this.epoch;
    this.status.textContent = t("media.loading");
    try {
      const blob = await api.mediaBlob(this.project.id, name);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (request !== this.imageRequest || epoch !== this.epoch || this.panel.hidden) return;
      this.blob = blob; this.url = URL.createObjectURL(blob);
      this.viewer.openBytes(bytes, name); this.controls();
      this.status.textContent = `${this.items.length} GIF · ${this.selected.width}×${this.selected.height} · ${(blob.size/1048576).toFixed(2)} ${t("media.mib")}`;
    } catch (error) { if (request === this.imageRequest && epoch === this.epoch) this.problem(error); }
  }
  display() {
    this.viewer.clock?.restart(); this.viewer.update();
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
      for (const [n,file] of files.entries()) {
        if (epoch !== this.epoch || this.panel.hidden) break;
        if (file.size > 10485760 || !/^[A-Za-z0-9_-]+\.gif$/.test(file.name)) throw new Error(t("media.invalid"));
        this.status.textContent = `${t("media.uploading")} ${n+1}/${files.length}: ${file.name}`;
        const old = this.items.find(item => item.name === file.name);
        const saved = await api.writeMedia(id, file.name, file, old?.version ?? 0);
        this.items = this.items.filter(item => item.name !== saved.name).concat(saved); last = saved.name;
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
