import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { downloadMp3, youtubeSource } from './ytdlp.js';

/** Makes a title safe as a file name on Windows, macOS and Linux. */
export function safeName(title) {
  const cleaned = String(title)
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Slice by code point so an emoji is never cut in half.
  const name = [...cleaned].slice(0, 120).join('').replace(/^[. ]+|[. ]+$/g, '');
  if (!name) return 'audio';
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `${name}_` : name;
}

/** Two videos can share a title, so number the repeats. */
export function uniqueName(title, taken) {
  const base = safeName(title);
  let name = `${base}.mp3`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).mp3`;
  taken.add(name.toLowerCase());
  return name;
}

/**
 * Holds every job and works through their videos with a small shared pool, so
 * a long playlist (or several tabs) never hits YouTube with a burst of requests.
 */
export class JobQueue {
  #queue = [];
  #active = 0;

  constructor({ dir, concurrency = 2, ttlMs = 60 * 60 * 1000, download = downloadMp3 }) {
    Object.assign(this, { dir, concurrency, ttlMs, download });
    this.jobs = new Map();
  }

  async create({ ids, quality, title }) {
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
    job.dir = path.join(this.dir, job.id);
    await mkdir(job.dir, { recursive: true });
    this.jobs.set(job.id, job);
    job.items.forEach((_, index) => this.#queue.push({ job, index }));
    this.#pump();
    return job;
  }

  get(id) { return this.jobs.get(id); }

  /** Cancels whatever is left and deletes the files. */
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

  #pump() {
    while (this.#active < this.concurrency && this.#queue.length) {
      this.#active++;
      this.#work(this.#queue.shift()).finally(() => {
        this.#active--;
        this.#pump();
      });
    }
  }

  async #work({ job, index }) {
    const item = job.items[index];
    const update = (patch) => {
      Object.assign(item, patch);
      job.events.emit('item', index);
    };
    update({ status: 'downloading' });
    try {
      const result = await this.download(youtubeSource(item.id), {
        dir: job.dir,
        name: String(index),
        quality: job.quality,
        signal: job.abort.signal,
        onProgress: (status, progress) => update({ status, progress }),
      });
      const name = uniqueName(result.title, job.names);
      update({ status: 'done', progress: 1, file: result.file, name, channel: result.channel });
    } catch (err) {
      update({ status: 'failed', error: err.message });
    }
    if (job.items.every((i) => i.status === 'done' || i.status === 'failed')) {
      job.finished = true;
      job.events.emit('finished');
      // Files are temporary: the browser has them, so they go after an hour.
      job.timer = setTimeout(() => this.remove(job.id), this.ttlMs);
      job.timer.unref();
    }
  }
}

/** What the browser may see of an item (no server paths). */
export const publicItem = ({ file, ...item }) => item;
