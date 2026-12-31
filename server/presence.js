// presence.js: knows whether any browser page is still open.
//
// THE PROBLEM. Someone who starts the app with a double-click expects it to be
// gone after closing the page. But a web server isn't told when a tab is closed.
//
// THE SOLUTION. Every page holds one connection open (GET /api/presence/:id in
// app.js). A connection ends when its page does. When the last one has ended, wait
// a little and then stop. The waiting is needed because RELOADING a page also ends
// its connection, and a new one follows a moment later.
//
// THE COMPLICATION. To save memory, browsers put background tabs to sleep, and
// that ends their connection too. The user still sees the tab and expects it to
// work. So pages report when they go to the background, and get longer to come
// back.
//
// THE TRAP. Pages also say goodbye when they close, but if that closes the entire
// browser, the message can get lost. Never write code that depends on the goodbye
// arriving.
//
// The browser's side of this is at the end of public/app.js.

/**
 * Counts open pages and calls onEmpty when there have been none for a while.
 *
 * There is only ever ONE timer. It runs exactly when no page is open.
 */
export class Presence {
  // One entry per open page: { id, res, hidden }.
  #pages = new Set();
  #timer;

  /**
   * @param {object} options All times are in milliseconds. The tests pass much
   *   shorter ones.
   * @param {() => void} options.onEmpty Called when it is time to stop.
   * @param {number} [options.closedMs] Grace period after a page was closed. It
   *   has to be long enough for a reload.
   * @param {number} [options.asleepMs] Grace period for a background tab, which
   *   may be asleep.
   * @param {number} [options.startMs] How long to wait for the very first page.
   */
  constructor({ onEmpty, closedMs = 4000, asleepMs = 60 * 1000, startMs = 10 * 60 * 1000 }) {
    Object.assign(this, { onEmpty, closedMs, asleepMs });
    // Start counting right away. Otherwise the app would run forever if the
    // browser failed to open. It is generous, because the user may first have to
    // answer a security question.
    this.#wait(startMs); // in case no page ever opens
  }

  /**
   * (Re)starts the countdown. Clearing the old timer first guarantees that there
   * is only one.
   */
  #wait(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.onEmpty, ms);
  }

  /**
   * Registers a page and holds on to its connection.
   *
   * @param {string} id Random ID that the page chose for itself.
   * @param {import('express').Response} res The answer that is kept open. It is an
   *   event stream (see /events in app.js).
   */
  add(id, res) {
    clearTimeout(this.#timer);
    // A page is open, so any countdown (stopped just above) no longer applies.
    const page = { id, res, hidden: false };
    this.#pages.add(page);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    // Tell the page that we are counting. It uses this to know that it was started
    // by a launcher and should show "The app has stopped" when the connection is
    // lost.
    res.write('event: ready\ndata: {}\n\n');
    // Fires when the page is gone, for whatever reason. If it was the last one,
    // start the countdown. The length depends on whether the page was in the
    // background.
    res.on('close', () => {
      this.#pages.delete(page);
      if (!this.#pages.size && !this.closed) this.#wait(page.hidden ? this.asleepMs : this.closedMs);
    });
  }

  /**
   * A page says that it is closing or reloading.
   *
   * This may arrive before or after its connection ends, as they travel
   * separately. If it comes before, the mark makes the 'close' handler above use
   * the short countdown, even if the tab was in the background. If it comes after,
   * that countdown is already running, and is replaced by a short one here.
   */
  leave(id) {
    for (const page of this.#pages) if (page.id === id) page.hidden = false;
    if (!this.#pages.size && !this.closed) this.#wait(this.closedMs);
  }

  /**
   * A page went to the background (true) or came back to the front (false).
   */
  setHidden(id, hidden) {
    for (const page of this.#pages) if (page.id === id) page.hidden = hidden;
  }

  /**
   * The server is stopping: no more countdowns, and let go of all pages. Setting
   * `closed` first keeps the 'close' handlers in add() from starting a new
   * countdown.
   */
  close() {
    this.closed = true;
    clearTimeout(this.#timer);
    for (const { res } of this.#pages) res.end();
  }
}
