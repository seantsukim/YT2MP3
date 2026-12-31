import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from './app.js';
import { ROOT } from './binaries.js';
import { JobQueue } from './jobs.js';
import { Presence } from './presence.js';

const DOWNLOADS = path.join(ROOT, 'downloads');

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** Each run has its own folder. Clears the ones whose run is over. */
async function prepareDownloads() {
  await mkdir(DOWNLOADS, { recursive: true });
  for (const name of await readdir(DOWNLOADS)) {
    const pid = Number(name);
    if (!pid || pid === process.pid || !isRunning(pid)) {
      await rm(path.join(DOWNLOADS, name), { recursive: true, force: true });
    }
  }
  return path.join(DOWNLOADS, String(process.pid));
}

/**
 * Starts the server and resolves once it is listening. With `autoExit`, the
 * whole process ends shortly after the last browser page is closed.
 */
export async function start({ port, host, autoExit = false }) {
  const dir = await prepareDownloads();
  const queue = new JobQueue({ dir });
  const presence = autoExit ? new Presence({ onEmpty: () => stop() }) : null;
  const app = createApp({ queue, presence });
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, (err) => (err ? reject(err) : resolve(s)));
  });

  let stopping = false;
  async function stop({ now = false } = {}) {
    if (stopping && !now) return;
    stopping = true;
    presence?.close();
    if (!now) {
      console.log('Page closed. Stopping.');
      // Lets a file that is still being saved finish first.
      const sweep = setInterval(() => server.closeIdleConnections(), 500);
      await new Promise((resolve) => { server.close(resolve); });
      clearInterval(sweep);
    }
    await Promise.all([...queue.jobs.keys()].map((id) => queue.remove(id)));
    await rm(dir, { recursive: true, force: true });
    process.exit(0);
  }
  // SIGHUP is what closing the launcher's terminal window sends.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => stop({ now: true }));
  }
}
