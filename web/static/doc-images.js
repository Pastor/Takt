// Each rendered document owns authenticated requests and isolated img Blob URLs.
import * as md from "./md.js";
export class DocImages {
  constructor(root, read, objectURL = URL) {
    this.root = root; this.read = read; this.urls = objectURL;
    this.context = null; this.text = null; this.epoch = 0; this.renderEpoch = 0; this.cache = new Map();
  }
  clear() {
    this.epoch++; this.renderEpoch++; this.context = null; this.text = null;
    this.root.replaceChildren();
    for (const entry of this.cache.values()) if (entry.url) this.urls.revokeObjectURL(entry.url);
    this.cache.clear();
  }
  show(text, project, file, resourcesVersion = "", visible = true) {
    if (!visible) { this.clear(); return; }
    const context = JSON.stringify([project, file, resourcesVersion]);
    if (this.context !== context) { this.clear(); this.context = context; }
    if (this.text === text) return;
    this.text = text; const render = ++this.renderEpoch;
    this.root.replaceChildren(md.render(text, this.root.ownerDocument));
    const images = [...this.root.querySelectorAll("img[data-resource]")];
    const wanted = new Set(images.map(image => image.dataset.resource));
    for (const [name, entry] of this.cache) {
      if (wanted.has(name)) continue;
      if (entry.url) this.urls.revokeObjectURL(entry.url);
      this.cache.delete(name);
    }
    if (!project) return;
    for (const image of images) {
      const name = image.dataset.resource;
      let entry = this.cache.get(name);
      if (!entry) {
        entry = {url:null}; this.cache.set(name,entry);
        entry.promise = this.read(project,name).then(blob => {
          if (this.cache.get(name) !== entry) return null;
          entry.url = this.urls.createObjectURL(blob); return entry.url;
        });
      }
      entry.promise.then(url => {
        if (url && render === this.renderEpoch && this.cache.get(name) === entry) image.src = url;
      }).catch(() => { if (render === this.renderEpoch) image.dataset.failed = "true"; });
    }
  }
}
