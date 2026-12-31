/**
 * Knows whether any browser page is open. Every page holds one connection.
 * When the last one ends, the app stops within seconds. The exception is a page
 * that was in the background and didn't say goodbye: the browser may have put
 * that tab to sleep, so it gets longer to come back. A goodbye can get lost when
 * the whole browser closes, so nothing else may depend on it.
 */
export class Presence {
  #pages = new Set();
  #timer;

  constructor({ onEmpty, closedMs = 4000, asleepMs = 60 * 1000, startMs = 10 * 60 * 1000 }) {
    Object.assign(this, { onEmpty, closedMs, asleepMs });
    this.#wait(startMs); // in case no page ever opens
  }

  #wait(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.onEmpty, ms);
  }

  /** Holds a page's connection (a server-sent event stream). */
  add(id, res) {
    clearTimeout(this.#timer);
    const page = { id, res, hidden: false };
    this.#pages.add(page);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('event: ready\ndata: {}\n\n');
    res.on('close', () => {
      this.#pages.delete(page);
      if (!this.#pages.size && !this.closed) this.#wait(page.hidden ? this.asleepMs : this.closedMs);
    });
  }

  /** A page is closing or reloading. May arrive before or after its connection ends. */
  leave(id) {
    for (const page of this.#pages) if (page.id === id) page.hidden = false;
    if (!this.#pages.size && !this.closed) this.#wait(this.closedMs);
  }

  /** The page went to the background, or came back. */
  setHidden(id, hidden) {
    for (const page of this.#pages) if (page.id === id) page.hidden = hidden;
  }

  close() {
    this.closed = true;
    clearTimeout(this.#timer);
    for (const { res } of this.#pages) res.end();
  }
}
