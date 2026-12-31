/**
 * Knows whether any browser page is open. Every page holds one connection.
 * A page that closes says goodbye first, so the app can stop within seconds.
 * A connection that drops without a goodbye may be a tab the browser put to
 * sleep, so that gets much longer.
 */
export class Presence {
  #pages = new Set();
  #timer;

  constructor({ onEmpty, closedMs = 4000, droppedMs = 10 * 60 * 1000 }) {
    Object.assign(this, { onEmpty, closedMs, droppedMs });
    this.#wait(droppedMs); // in case no page ever opens
  }

  #wait(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.onEmpty, ms);
  }

  /** Holds a page's connection (a server-sent event stream). */
  add(id, res) {
    clearTimeout(this.#timer);
    const page = { id, res, leaving: false };
    this.#pages.add(page);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('event: ready\ndata: {}\n\n');
    res.on('close', () => {
      this.#pages.delete(page);
      if (!this.#pages.size && !this.closed) this.#wait(page.leaving ? this.closedMs : this.droppedMs);
    });
  }

  /** A page is closing or reloading. May arrive before or after its connection ends. */
  leave(id) {
    for (const page of this.#pages) if (page.id === id) page.leaving = true;
    if (!this.#pages.size && !this.closed) this.#wait(this.closedMs);
  }

  close() {
    this.closed = true;
    clearTimeout(this.#timer);
    for (const { res } of this.#pages) res.end();
  }
}
