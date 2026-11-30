// Потребитель версионированного контракта; знания о доказательстве остаются в WASM.
import { offsetToPosition } from './editor.js';

export const STATUSES = ['proven', 'violated', 'not_checked', 'unsupported', 'budget_exhausted'];

/** Отказ версии/неполного ответа не превращается в успешную проверку. */
export function validReport(report) {
  if (report?.schema_version !== 1 || report.scope !== 'file' || !Array.isArray(report.properties)
      || !Array.isArray(report.excluded_models)) return false;
  const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
  const range = value => value === null || (value && ['file', 'start', 'end'].every(k => Number.isInteger(value[k]) && value[k] >= 0) && value.end >= value.start);
  for (const property of report.properties) {
    const b = property?.boundary;
    if (!STATUSES.includes(property?.status) || typeof property.formula !== 'string' || typeof property.kind !== 'string'
        || !(property.dialect === null || typeof property.dialect === 'string') || !range(property.source)
        || !b || !strings(b.model_path) || !strings(b.atoms) || !strings(b.limitations)
        || !['control_kripke', 'data_kripke', 'none'].includes(b.abstraction)
        || !(b.state === null || typeof b.state === 'string')
        || !(b.data_edge_limit === null || (Number.isFinite(b.data_edge_limit) && b.data_edge_limit > 0))
        || !(property.reason === null || typeof property.reason === 'string')
        || !strings(property.unsupported_atoms)) return false;
    const c = property.counterexample;
    if (property.status === 'violated' ? (!c || !strings(c.prefix) || !strings(c.cycle) || !c.cycle.length) : c !== null) return false;
  }
  const incomplete = !report.properties.length || report.properties.some(p => !['proven', 'violated'].includes(p.status));
  const summary = incomplete ? 'incomplete' : report.properties.some(p => p.status === 'violated') ? 'violated' : 'proven';
  return report.summary === summary && strings(report.excluded_models);
}

/** Монотонная ревизия: даже возврат к прежнему тексту не принимает его старый ответ. */
export class VerifySession {
  constructor() { this.epoch = 0; this.sequence = 0; this.key = null; this.result = null; this.pending = null; }
  observe(snapshot) {
    const key = JSON.stringify(snapshot);
    if (key === this.key) return false;
    this.key = key;
    this.epoch++;
    this.pending = null;
    this.result = null;
    return true;
  }
  begin(snapshot) {
    this.observe(snapshot);
    this.result = null;
    this.pending = { id: ++this.sequence, request: { ...snapshot, revision: `model:${this.epoch}` } };
    return this.pending;
  }
  accept(id, reply) {
    if (!this.pending || id !== this.pending.id || reply?.revision !== this.pending.request.revision) return false;
    if (!validReport(reply.report) || !Array.isArray(reply.nodes)
        || !reply.nodes.every(n => n && typeof n.state === 'string' && Array.isArray(n.model_path)
          && n.model_path.every(p => typeof p === 'string') && n.source?.file === 0
          && Number.isInteger(n.source.start) && n.source.start >= 0
          && Number.isInteger(n.source.end) && n.source.end >= n.source.start)
        || reply.filename !== this.pending.request.filename) throw new Error('contract');
    this.result = reply;
    this.pending = null;
    return true;
  }
}

/** Исходный диапазон байтовый; редактор использует смещения строки JavaScript. */
export function sourcePosition(source, range) {
  if (range?.file !== 0) return null;
  const bytes = new TextEncoder().encode(source);
  if (!Number.isInteger(range.start) || range.start < 0 || range.start > bytes.length) return null;
  return offsetToPosition(source, new TextDecoder().decode(bytes.slice(0, range.start)).length);
}

export class VerifyPanel {
  constructor(root, { t, snapshot, wasmUrl, lang, navigate, worker = () => new Worker(new URL('./verify-worker.js', import.meta.url), { type: 'module' }), timeout = 15000 }) {
    Object.assign(this, { root, t, snapshot, wasmUrl, lang, navigate, makeWorker: worker, timeout });
    this.session = new VerifySession();
    this.message = 'idle';
    this.root.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.stopPropagation(); this.close(); }
      if (event.key === 'Tab') {
        const buttons = [...this.root.querySelectorAll('button:not(:disabled)')];
        const first = buttons[0], last = buttons.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    });
  }
  observe() {
    if (!this.session.observe(this.snapshot())) return;
    this.stop();
    this.message = this.message === 'idle' ? 'idle' : 'stale';
    this.render();
  }
  open(opener) {
    this.opener = opener;
    this.observe();
    this.root.hidden = false;
    opener?.setAttribute('aria-pressed', 'true');
    this.render();
    this.root.querySelector('button')?.focus();
  }
  close() {
    if (this.root.hidden) return;
    if (this.session.pending) this.cancel();
    this.root.hidden = true;
    this.opener?.setAttribute('aria-pressed', 'false');
    this.opener?.focus();
  }
  stop() { this.worker?.terminate(); this.worker = null; clearTimeout(this.timer); }
  cancel() {
    this.stop(); this.session.pending = null; this.message = 'cancelled'; this.render();
  }
  run() {
    this.stop();
    const pending = this.session.begin(this.snapshot());
    this.message = 'running';
    this.worker = this.makeWorker();
    this.worker.onmessage = ({ data }) => {
      // Сначала сверяем текущий снимок: события изменения/сети могли ещё не перерисовать панель.
      this.observe();
      if (data.id !== this.session.pending?.id) return;
      try {
        if (data.error || !data.reply?.ok) {
          this.detail = data.error || data.reply?.error?.message;
          this.message = 'failed';
          this.session.pending = null;
        } else if (this.session.accept(data.id, data.reply)) this.message = 'result';
        else return;
      } catch {
        this.session.pending = null; this.message = 'contract';
      }
      this.stop(); this.render();
    };
    this.worker.onerror = event => {
      if (this.session.pending?.id !== pending.id) return;
      this.detail = event.message; this.session.pending = null; this.message = 'failed';
      this.stop(); this.render();
    };
    this.timer = setTimeout(() => {
      if (this.session.pending?.id !== pending.id) return;
      this.stop(); this.session.pending = null; this.message = 'timeout'; this.render();
    }, this.timeout);
    this.worker.postMessage({ ...pending, wasmUrl: this.wasmUrl(), lang: this.lang() });
    this.render();
  }
  element(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  button(key, action) {
    const button = this.element('button', this.words[key], 'pair');
    button.type = 'button'; button.onclick = action; return button;
  }
  label(code, group) {
    return this.words[`${group}.${code}`] ?? code;
  }
  render() {
    const focused = this.root.contains(document.activeElement);
    this.words = verifyWords(this.t);
    const t = key => this.words[key];
    const head = this.element('div', undefined, 'help-head');
    const title = this.element('span', t('title'), 'help-title'); title.id = 'verify-title'; head.append(title);
    head.append(this.button('close', () => this.close()));
    const body = this.element('div', undefined, 'verify-body');
    const actions = this.element('div', undefined, 'modal-actions');
    actions.append(this.button('run', () => this.run()));
    actions.firstChild.disabled = !!this.session.pending || this.snapshot().kind !== 'takt';
    if (this.session.pending) actions.append(this.button('cancel', () => this.cancel()));
    const status = this.element('p', t(this.message), 'verify-status');
    status.setAttribute('role', 'status');
    body.append(actions, this.element('p', t('scope')), status);
    if (this.message === 'failed' && this.detail) body.append(this.element('p', this.detail));
    const result = this.session.result;
    if (result) {
      const { report } = result;
      body.append(this.element('p', `${this.label(report.summary, 'summary')} · ${result.filename} · ${t('revision')} ${result.revision} · ${t('schema')} ${report.schema_version}`, 'verify-summary'));
      body.append(this.element('p', t('abstract'), 'notice'));
      if (!report.properties.length) body.append(this.element('p', t('empty')));
      if (report.excluded_models.length) body.append(this.element('p', `${t('excluded')}: ${report.excluded_models.join(', ')}`));
      const index = this.element('div', undefined, 'verify-index');
      const cards = report.properties.map(property => this.property(property, result));
      report.properties.forEach((property, i) => {
        const button = this.element('button', `${this.label(property.status, 'status')} · ${property.formula}`, 'pair');
        button.type = 'button';
        button.onclick = () => { cards[i].scrollIntoView({ block: 'start' }); cards[i].focus({ preventScroll: true }); };
        index.append(button);
      });
      body.append(index, ...cards);
    }
    this.root.replaceChildren(head, body);
    if (focused) this.root.querySelector('button')?.focus();
  }
  property(property, result) {
    const b = property.boundary;
    const card = this.element('section', undefined, 'verify-property');
    card.dataset.status = property.status;
    card.tabIndex = -1;
    card.append(this.element('h3', `${this.label(property.status, 'status')} · ${property.formula}`));
    card.append(this.element('p', `${this.words['model']}: ${b.model_path.join('/') || '/'}${b.state ? ` · ${b.state}` : ''} · ${this.label(property.kind, 'kind')}${property.dialect ? ` (${property.dialect})` : ''}`));
    card.append(this.element('p', this.label(b.abstraction, 'abstraction')));
    if (b.atoms.length) card.append(this.element('p', `${this.words['atoms']}: ${b.atoms.join(', ')}`));
    if (property.reason) card.append(this.element('p', this.label(property.reason, 'reason')));
    if (property.unsupported_atoms.length) card.append(this.element('p', property.unsupported_atoms.join(', ')));
    if (b.data_edge_limit !== null) card.append(this.element('p', `${this.words['limit']}: ${b.data_edge_limit}`));
    const limits = this.element('ul');
    for (const limitation of b.limitations) limits.append(this.element('li', this.label(limitation, 'limitation')));
    card.append(limits);
    this.navigation(card, property.source, b.model_path, null);
    if (property.counterexample) {
      card.append(this.element('h4', this.words['counterexample']));
      for (const part of ['prefix', 'cycle']) {
        card.append(this.element('p', this.words[part]));
        if (part === 'prefix' && !property.counterexample.prefix.length) card.append(this.element('p', this.words.emptyPrefix));
        const list = this.element('ol');
        for (const state of property.counterexample[part]) {
          const row = this.element('li', undefined, 'verify-step');
          row.append(this.element('span', state));
          const node = result.nodes.find(n => n.state === state && JSON.stringify(n.model_path) === JSON.stringify(b.model_path));
          this.navigation(row, node?.source, b.model_path, state);
          list.append(row);
        }
        card.append(list);
      }
    }
    return card;
  }
  navigation(parent, range, path, state) {
    const position = sourcePosition(this.snapshot().source, range);
    const actions = this.element('span', undefined, 'verify-navigation');
    const source = this.button('source', () => { this.close(); this.navigate({ position, path, state, scheme: false }); });
    source.disabled = !position;
    actions.append(source);
    if (state) {
      const scheme = this.button('scheme', () => { this.close(); this.navigate({ position, path, state, scheme: true }); });
      scheme.disabled = !position;
      actions.append(scheme);
    }
    if (!position) actions.append(this.element('span', this.words['noLocation'], 'muted'));
    parent.append(actions);
  }
}

/** Явные ключи словаря; неизвестный код анализатора остаётся видимым кодом. */
function verifyWords(t) {
  return {
    "title": t("verify.title"),
    "close": t("verify.close"),
    "run": t("verify.run"),
    "cancel": t("verify.cancel"),
    "scope": t("verify.scope"),
    "idle": t("verify.idle"),
    "stale": t("verify.stale"),
    "running": t("verify.running"),
    "cancelled": t("verify.cancelled"),
    "failed": t("verify.failed"),
    "contract": t("verify.contract"),
    "timeout": t("verify.timeout"),
    "result": t("verify.result"),
    "revision": t("verify.revision"),
    "schema": t("verify.schema"),
    "abstract": t("verify.abstract"),
    "empty": t("verify.empty"),
    "excluded": t("verify.excluded"),
    "model": t("verify.model"),
    "atoms": t("verify.atoms"),
    "limit": t("verify.limit"),
    "counterexample": t("verify.counterexample"),
    "prefix": t("verify.prefix"),
    "emptyPrefix": t("verify.emptyPrefix"),
    "cycle": t("verify.cycle"),
    "source": t("verify.source"),
    "scheme": t("verify.scheme"),
    "noLocation": t("verify.noLocation"),
    "summary.proven": t("verify.summary.proven"),
    "summary.violated": t("verify.summary.violated"),
    "summary.incomplete": t("verify.summary.incomplete"),
    "status.proven": t("verify.status.proven"),
    "status.violated": t("verify.status.violated"),
    "status.not_checked": t("verify.status.not_checked"),
    "status.unsupported": t("verify.status.unsupported"),
    "status.budget_exhausted": t("verify.status.budget_exhausted"),
    "abstraction.control_kripke": t("verify.abstraction.control_kripke"),
    "abstraction.data_kripke": t("verify.abstraction.data_kripke"),
    "abstraction.none": t("verify.abstraction.none"),
    "reason.no_start_state": t("verify.reason.no_start_state"),
    "reason.unknown_atom": t("verify.reason.unknown_atom"),
    "reason.predicate_outside_subset": t("verify.reason.predicate_outside_subset"),
    "reason.domain_not_enumerable": t("verify.reason.domain_not_enumerable"),
    "reason.data_edge_limit": t("verify.reason.data_edge_limit"),
    "reason.initial_value_unknown": t("verify.reason.initial_value_unknown"),
    "reason.external_analyzer_not_run": t("verify.reason.external_analyzer_not_run"),
    "limitation.guards_ignored": t("verify.limitation.guards_ignored"),
    "limitation.nested_implementations_not_expanded": t("verify.limitation.nested_implementations_not_expanded"),
    "limitation.local_model_graph_only": t("verify.limitation.local_model_graph_only"),
    "limitation.not_firmware_verification": t("verify.limitation.not_firmware_verification"),
    "limitation.counterexample_may_be_spurious": t("verify.limitation.counterexample_may_be_spurious"),
    "limitation.terminal_states_stutter": t("verify.limitation.terminal_states_stutter"),
    "limitation.assignments_not_executed": t("verify.limitation.assignments_not_executed"),
    "limitation.data_nondeterministic_each_step": t("verify.limitation.data_nondeterministic_each_step"),
    "limitation.predicate_subset_only": t("verify.limitation.predicate_subset_only"),
    "limitation.parameters_use_declaration_defaults": t("verify.limitation.parameters_use_declaration_defaults"),
    "limitation.not_executed_by_verify": t("verify.limitation.not_executed_by_verify"),
    "reason.runtime_guard_not_model_checked": t("verify.reason.runtime_guard_not_model_checked"),
    "kind.ltl": t("verify.kind.ltl"),
    "kind.external": t("verify.kind.external"),
    "kind.guard": t("verify.kind.guard"),
  };
}
