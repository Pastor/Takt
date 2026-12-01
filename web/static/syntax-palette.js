// Палитра принадлежит аккаунту. Анонимный режим всегда начинает с C;
// ответы прежней сессии и чтение, начатое до ручного выбора, не меняют экран.
export function normalizePalette(value) {
  return ['a', 'b', 'c'].includes(value) ? value : 'c';
}

export class SyntaxPalette {
  constructor({ signed, read, write, paint, failed = () => {} }) {
    Object.assign(this, { signed, read, write, paint, failed });
    this.value = 'c';
    this.epoch = 0;
    this.revision = 0;
    this.queue = Promise.resolve();
  }

  show(value) {
    this.value = normalizePalette(value);
    this.paint(this.value);
  }

  async accountChanged() {
    const epoch = ++this.epoch;
    const revision = ++this.revision;
    this.queue = Promise.resolve();
    this.show('c');
    if (!this.signed()) return;
    try {
      const reply = await this.read();
      if (epoch === this.epoch && revision === this.revision) this.show(reply?.syntax_palette);
    } catch (error) {
      if (epoch === this.epoch && revision === this.revision) this.failed(error);
    }
  }

  async choose(value) {
    if (!this.signed() || !['a', 'b', 'c'].includes(value)) return;
    const epoch = this.epoch;
    const revision = ++this.revision;
    this.show(value);
    // Пишем последовательно: быстрая серия A/B/C сохраняет последний выбор.
    this.queue = this.queue.then(async () => {
      if (epoch !== this.epoch) return;
      try {
        await this.write(value);
      } catch (error) {
        if (epoch === this.epoch && revision === this.revision) {
          this.failed(error);
          await this.accountChanged();
        }
      }
    });
    await this.queue;
  }
}
