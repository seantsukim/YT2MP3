import express from 'express';
import path from 'node:path';
import { ZipFile } from 'yazl';
import { ROOT } from './binaries.js';
import { publicItem } from './jobs.js';
import { isVideoId, parseLink } from './links.js';
import { MAX_PLAYLIST, QUALITIES, fetchPlaylist, fetchVideo } from './ytdlp.js';

const CACHE_MS = 10 * 60 * 1000;

export function createApp({ queue, presence = null, lookup = { fetchVideo, fetchPlaylist } }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(path.join(ROOT, 'public')));

  // Lets the launcher recognise an app that is already running.
  app.get('/api/health', (req, res) => res.json({ app: 'youtube-to-mp3' }));

  // Open pages hold this connection so the launcher's server knows when to stop.
  // 204 tells the browser not to retry when nobody is counting (`npm start`).
  app.get('/api/presence/:id', (req, res) => {
    if (presence) presence.add(req.params.id, res);
    else res.sendStatus(204);
  });
  app.post('/api/presence/:id/:state', (req, res) => {
    const { id, state } = req.params;
    if (state === 'leave') presence?.leave(id);
    else presence?.setHidden(id, state === 'hidden');
    res.sendStatus(204);
  });

  // Looking at the same link twice shouldn't cost YouTube a second request.
  const cache = new Map();
  function cached(key, load) {
    for (const [k, v] of cache) if (v.expires < Date.now()) cache.delete(k);
    if (!cache.has(key)) {
      const value = load();
      cache.set(key, { value, expires: Date.now() + CACHE_MS });
      value.catch(() => cache.delete(key));
    }
    return cache.get(key).value;
  }

  app.post('/api/info', async (req, res) => {
    const link = parseLink(req.body?.url);
    if (!link) {
      return res.status(400).json({ error: 'That isn\'t a YouTube video or playlist link.' });
    }
    // A link can name a video inside a playlist. Take the video unless asked otherwise.
    const wantList = link.listId && (!link.videoId || req.body.scope === 'playlist');
    try {
      const info = wantList
        ? await cached(`list:${link.listId}`, () => lookup.fetchPlaylist(link.listId))
        : await cached(`video:${link.videoId}`, () => lookup.fetchVideo(link.videoId));
      res.json({ ...info, hasBoth: Boolean(link.videoId && link.listId) });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  app.post('/api/jobs', async (req, res) => {
    const { ids, quality, title } = req.body ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_PLAYLIST || !ids.every(isVideoId)) {
      return res.status(400).json({ error: 'Pick at least one video.' });
    }
    if (!QUALITIES.includes(quality)) {
      return res.status(400).json({ error: `Quality must be one of ${QUALITIES.join(', ')}.` });
    }
    const job = await queue.create({ ids: [...new Set(ids)], quality, title });
    res.status(201).json({ id: job.id });
  });

  app.param('job', (req, res, next, id) => {
    req.job = queue.get(id);
    if (req.job) next();
    else res.status(404).json({ error: 'These files have expired. Convert the link again.' });
  });

  // Server-sent events: the full state first, then one message per change.
  app.get('/api/jobs/:job/events', (req, res) => {
    const { job } = req;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const onItem = (index) => send('item', { index, ...publicItem(job.items[index]) });
    const onFinished = () => { send('finished', {}); res.end(); };
    const onRemoved = () => res.end();

    job.items.forEach((_, index) => onItem(index));
    if (job.finished) return onFinished();
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    job.events.on('item', onItem).on('finished', onFinished).on('removed', onRemoved);
    res.on('close', () => {
      clearInterval(ping);
      job.events.off('item', onItem).off('finished', onFinished).off('removed', onRemoved);
    });
  });

  app.get('/api/jobs/:job/files/:index', (req, res) => {
    const item = req.job.items[req.params.index];
    if (item?.status !== 'done') return res.status(404).json({ error: 'That file isn\'t ready.' });
    res.type('audio/mpeg').download(item.file, item.name);
  });

  app.get('/api/jobs/:job/zip', (req, res) => {
    const done = req.job.items.filter((item) => item.status === 'done');
    if (!done.length) return res.status(404).json({ error: 'No files are ready.' });
    const zip = new ZipFile();
    zip.on('error', (err) => res.destroy(err));
    // MP3s are already compressed, so just store them.
    for (const item of done) zip.addFile(item.file, item.name, { compress: false });
    zip.end();
    res.attachment(`${req.job.title}.zip`);
    zip.outputStream.pipe(res);
  });

  app.delete('/api/jobs/:job', async (req, res) => {
    await queue.remove(req.job.id);
    res.sendStatus(204);
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (!err.status) console.error(err);
    res.status(err.status ?? 500).json({ error: err.status ? 'Bad request.' : 'Something went wrong on the server.' });
  });

  return app;
}
