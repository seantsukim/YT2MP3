// jobs.js: decides WHICH video is downloaded WHEN, and keeps track of the results.
//
// Vocabulary used throughout the project:
//
// - JOB: one press of the Download button. It has a random ID, a quality and a
//   folder.
// - ITEM: one video inside a job. Its status moves through these values:
//
//   queued -> downloading -> converting -> done
//                  |              |
//                  +--------------+------> failed
//
// This file knows nothing about HTTP (that is app.js) or about how downloading
// works (that is ytdlp.js). Keeping those apart makes each part testable by
// itself.
//
// Everything is held in memory only. When the app stops, all jobs are gone, which
// is fine for a small app that runs on the user's own computer.

import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { downloadMp3, youtubeSource } from './ytdlp.js';

/**
 * Turns any video title into a file name that is allowed on Windows, macOS and
 * Linux. The rules are those of Windows, which is the strictest of the three.
 *
 * @param {unknown} title Any text.
 * @returns {string} A name without extension. It is never empty.
 */
export function safeName(title) {
  // Replace the characters that Windows forbids, plus invisible control characters
  // (codes 0-31 and 127), with spaces. Because this includes / and \, a title can
  // never point to another folder. Then collapse runs of spaces.
  const cleaned = String(title)
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Limit the length, because file systems have a maximum (often 255 bytes for a
  // name). 120 characters is well within that for nearly all titles, though not
  // for one made up entirely of emoji. [...text] splits into whole characters,
  // whereas text.slice() could cut an emoji in half.
  //
  // Then remove dots and spaces from both ends: Windows doesn't allow them at the
  // end, and a leading dot hides a file on macOS and Linux.
  const name = [...cleaned].slice(0, 120).join('').replace(/^[. ]+|[. ]+$/g, '');
  // A title such as "???" leaves nothing over, but a file does need a name.
  if (!name) return 'audio';
  // Windows reserves these names for devices, a leftover from MS-DOS. "CON.mp3"
  // cannot be created there, so add an underscore.
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `${name}_` : name;
}

/**
 * Gives a file a name that isn't used yet within the same job: "Song.mp3", then
 * "Song (2).mp3", "Song (3).mp3" and so on. Without this, two videos with the same
 * title would collide inside the ZIP.
 *
 * @param {string} title The video's title.
 * @param {Set<string>} taken Names in use so far, in lowercase. The new name is
 *   ADDED to it, so pass the same Set for every file of a job.
 * @returns {string} The file name, including ".mp3".
 */
export function uniqueName(title, taken) {
  const base = safeName(title);
  let name = `${base}.mp3`;
  // Compare in lowercase, because Windows and macOS normally treat "Song" and
  // "song" as the same file.
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).mp3`;
  taken.add(name.toLowerCase());
  return name;
}

/**
 * Holds every job and works through their videos with a small, shared pool of
 * workers.
 *
 * "Shared" is the important word: the limit applies to the whole app, not to each
 * job. However long a playlist is, and however many tabs are open, YouTube never
 * sees more than `concurrency` downloads at once.
 *
 * Events. Each job has an EventEmitter called `events`. app.js listens to it to
 * keep the page up to date:
 *
 *   'item' (index)   that item changed; read job.items[index]
 *   'finished'       every item is done or failed
 *   'removed'        the job was cancelled or has expired
 */
export class JobQueue {
  // The "#" makes these private: code outside the class cannot touch them.
  //
  // #queue holds the waiting work, oldest first, as { job, index } pairs. #active
  // is how many downloads are running right now.
  #queue = [];
  #active = 0;

  /**
   * @param {object} options
   * @param {string} options.dir Folder in which every job gets a subfolder.
   * @param {number} [options.concurrency] Most downloads at the same time. Raising
   *   it makes playlists faster, but also makes YouTube more likely to block the
   *   connection.
   * @param {number} [options.ttlMs] "Time to live": how long the files of a
   *   finished job are kept, in milliseconds. The default is one hour.
   * @param {Function} [options.download] The function that does the real work.
   *   Being able to pass another one ("dependency injection") is what lets the
   *   tests run without YouTube.
   */
  constructor({ dir, concurrency = 2, ttlMs = 60 * 60 * 1000, download = downloadMp3 }) {
    Object.assign(this, { dir, concurrency, ttlMs, download });
    // Every job that is still known, by ID. A Map finds a job directly, without
    // searching.
    this.jobs = new Map();
  }

  /**
   * Registers a job and starts on it as soon as there is room.
   *
   * It returns once the job is REGISTERED, not when it is finished. The caller
   * gets the ID immediately and follows the progress through job.events.
   *
   * @param {object} request
   * @param {string[]} request.ids Valid video IDs. app.js has already checked
   *   them.
   * @param {string} request.quality One of QUALITIES in ytdlp.js.
   * @param {string} [request.title] Used as the name of the ZIP file.
   * @returns {Promise<object>} The job.
   */
  async create({ ids, quality, title }) {
    // The complete state of a job:
    //
    // - id: random and practically impossible to guess; it is also the folder
    //   name.
    // - items: one entry per video. #work() adds file, name, channel or error
    //   later on.
    // - names: file names already in use; see uniqueName().
    // - events: see the class description. setMaxListeners(0) lifts Node's warning
    //   above 10 listeners, since several pages may watch one job.
    // - abort: the cancel switch shared by all downloads of this job.
    // - finished: true once every item is done or failed.
    const job = {
      id: randomUUID(),
      title: safeName(title || 'YouTube audio'),
      quality,
      items: ids.map((id) => ({ id, status: 'queued', progress: 0 })),
      names: new Set(),
      events: new EventEmitter().setMaxListeners(0),
      abort: new AbortController(),
      finished: false,
    };
    // Every job has its own folder, so cleaning up is simply deleting that folder.
    job.dir = path.join(this.dir, job.id);
    await mkdir(job.dir, { recursive: true });
    this.jobs.set(job.id, job);
    // Queue one task per video, then let the pool take as many as it has room for.
    job.items.forEach((_, index) => this.#queue.push({ job, index }));
    this.#pump();
    return job;
  }

  /**
   * The job with this ID, or undefined if it never existed, was cancelled or has
   * expired.
   */
  get(id) { return this.jobs.get(id); }

  /**
   * Cancels whatever is left of a job and deletes its files. Used for the Cancel
   * button, for expiry and when the app shuts down. Unknown IDs are ignored, so
   * calling it twice is harmless.
   *
   * The order of the steps matters:
   *
   * 1. Forget the job, so that new requests can no longer find it.
   * 2. Take its waiting videos out of the queue, so that they never start.
   * 3. Stop the downloads that are running now.
   * 4. Tell the pages that are watching, so that they close their connection.
   * 5. Delete the folder. Windows can keep a file locked for a moment after a
   *    program was stopped, hence the retries.
   */
  async remove(id) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    clearTimeout(job.timer);
    this.#queue = this.#queue.filter((task) => task.job !== job);
    job.abort.abort();
    job.events.emit('removed');
    await rm(job.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  /**
   * Fills free places in the pool with waiting work. This small method is the
   * whole scheduler.
   *
   * It is called when work is added, and again whenever a download ends. So each
   * finished video immediately makes room for the next, until the queue is empty.
   *
   * No locking is needed: Node runs JavaScript on one thread, and nothing in this
   * loop waits ("await"), so two calls can never take the same task.
   */
  #pump() {
    while (this.#active < this.concurrency && this.#queue.length) {
      this.#active++;
      // Deliberately NOT awaited: several downloads have to run side by side.
      // finally() runs after success and failure alike, so an error can never keep
      // a place occupied for good.
      this.#work(this.#queue.shift()).finally(() => {
        this.#active--;
        this.#pump();
      });
    }
  }

  /**
   * Downloads one item and records how it went.
   *
   * It never throws. Any error is stored on the item itself, which is why one
   * broken video does not stop the rest of a playlist.
   */
  async #work({ job, index }) {
    const item = job.items[index];
    // The only way an item should be changed: apply the new values AND announce
    // them, so that the page can never miss a change.
    const update = (patch) => {
      Object.assign(item, patch);
      job.events.emit('item', index);
    };
    update({ status: 'downloading' });
    try {
      // The file on disk is simply called "0.mp3", "1.mp3" and so on. The readable
      // name is applied only when the user saves it, so unusual titles never get
      // near the file system here.
      const result = await this.download(youtubeSource(item.id), {
        dir: job.dir,
        name: String(index),
        quality: job.quality,
        signal: job.abort.signal,
        onProgress: (status, progress) => update({ status, progress }),
      });
      // Choose the name now, because the real title is only certain after the
      // download. There is no "await" between checking and claiming a name, so two
      // downloads that finish together cannot end up with the same one.
      const name = uniqueName(result.title, job.names);
      update({ status: 'done', progress: 1, file: result.file, name, channel: result.channel });
    } catch (err) {
      update({ status: 'failed', error: err.message });
    }
    // Was this the last one? Every worker checks after its own item, and only the
    // last to finish finds all of them settled.
    if (job.items.every((i) => i.status === 'done' || i.status === 'failed')) {
      job.finished = true;
      job.events.emit('finished');
      // The browser has its copy by now, so ours only needs to stay for a while,
      // in case the user wants to save it again. unref() means that this timer by
      // itself doesn't keep the program running.
      job.timer = setTimeout(() => this.remove(job.id), this.ttlMs);
      job.timer.unref();
    }
  }
}

/**
 * What the browser may see of an item: everything except `file`, which would
 * reveal where the project is on this computer. The syntax takes `file` out and
 * collects all other fields in a new object.
 */
export const publicItem = ({ file, ...item }) => item;
