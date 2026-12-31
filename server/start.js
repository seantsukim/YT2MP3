// start.js: puts the pieces together, and takes them apart again.
//
// It creates the queue, the presence counter and the web app, starts listening,
// and makes sure that everything is cleaned up when the app stops. Both entry
// points use it: index.js (npm start) and scripts/launch.js (the double-click
// launchers).

import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from './app.js';
import { ROOT } from './binaries.js';
import { JobQueue } from './jobs.js';
import { Presence } from './presence.js';

// Temporary files go in downloads/<process ID>/<job ID>/. The level with the
// process ID keeps two running copies of the app from deleting each other's files.
const DOWNLOADS = path.join(ROOT, 'downloads');

/**
 * Whether a process with this ID exists at the moment.
 *
 * Despite its name, process.kill(pid, 0) stops nothing. Signal 0 only checks
 * whether a signal COULD be sent. It throws if there is no such process. EPERM
 * means "not allowed", which still proves that the process exists.
 */
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/**
 * Clears what earlier runs left behind, for example after a crash or a power cut,
 * and returns the folder that this run should use.
 *
 * A folder is deleted if:
 *
 * - its name isn't a process ID, so it isn't one of ours;
 * - it carries our own ID, left by an old process that happened to have the same
 *   one;
 * - the process it belongs to no longer exists.
 *
 * The folder itself is not created here. JobQueue does that when the first job
 * arrives.
 *
 * @returns {Promise<string>}
 */
async function prepareDownloads() {
  await mkdir(DOWNLOADS, { recursive: true });
  for (const name of await readdir(DOWNLOADS)) {
    // Number() gives NaN for names that aren't numbers, and "!NaN" is true.
    const pid = Number(name);
    if (!pid || pid === process.pid || !isRunning(pid)) {
      await rm(path.join(DOWNLOADS, name), { recursive: true, force: true });
    }
  }
  return path.join(DOWNLOADS, String(process.pid));
}

/**
 * Starts the server. Resolves once it is listening, and rejects if it cannot, for
 * example because the port is taken.
 *
 * @param {object} options
 * @param {number} options.port
 * @param {string} options.host '127.0.0.1' for this computer only.
 * @param {boolean} [options.autoExit] When true, the WHOLE PROCESS ends shortly
 *   after the last browser page is closed. The launchers use this.
 */
export async function start({ port, host, autoExit = false }) {
  const dir = await prepareDownloads();
  const queue = new JobQueue({ dir });
  // stop() is defined further down. That works because function declarations are
  // available in the whole function, and because it cannot be called until much
  // later anyway.
  const presence = autoExit ? new Presence({ onEmpty: () => stop() }) : null;
  const app = createApp({ queue, presence });
  // Turn Express's callback into a Promise, so that a failure becomes an ordinary
  // exception.
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, (err) => (err ? reject(err) : resolve(s)));
  });

  // Set once shutting down has begun, so that it isn't started twice.
  let stopping = false;
  /**
   * Shuts the app down and ends the process. There are two ways:
   *
   * - Gracefully (the default), when the last page was closed. The browser may
   *   still be saving a ZIP at that moment, so wait for running transfers to
   *   finish.
   * - Immediately (now: true), for Ctrl+C or a closed terminal window. The user
   *   wants it gone, and the system may only allow a moment. This may also
   *   interrupt a graceful stop that is still waiting, hence "stopping && !now".
   */
  async function stop({ now = false } = {}) {
    if (stopping && !now) return;
    stopping = true;
    presence?.close();
    if (!now) {
      console.log('Page closed. Stopping.');
      // server.close() refuses new connections and waits until the existing ones
      // have ended. Browsers like to keep finished connections open for reuse,
      // though, which would make us wait for nothing. So close the idle ones twice
      // a second. Connections that are still sending data are not touched.
      const sweep = setInterval(() => server.closeIdleConnections(), 500);
      await new Promise((resolve) => { server.close(resolve); });
      clearInterval(sweep);
    }
    // Stop all downloads and delete everything this run has stored. The list of
    // IDs is copied first ([...]), because remove() changes the Map while we go
    // through it.
    await Promise.all([...queue.jobs.keys()].map((id) => queue.remove(id)));
    await rm(dir, { recursive: true, force: true });
    process.exit(0);
  }
  // How a system asks a program to stop: SIGINT is Ctrl+C, SIGTERM is a normal
  // "please end", and SIGHUP is what closing the terminal window sends.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => stop({ now: true }));
  }
}
