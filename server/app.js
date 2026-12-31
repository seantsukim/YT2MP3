// app.js: the web server's routes, or in other words the API between page and
// server.
//
// It is deliberately thin. Each route checks the request, passes the work on to
// another module and translates the outcome into an HTTP answer. Real logic
// belongs elsewhere: links in links.js, queueing in jobs.js, yt-dlp in ytdlp.js.
//
// Overview of the routes:
//
//   GET    /                          the page itself (files in public/)
//   GET    /api/health                "yes, this is the app"
//   GET    /api/presence/:id          a page holds this open while it exists
//   POST   /api/presence/:id/:state   a page is hidden, visible or leaving
//   GET    /api/update                is there a newer version of the app?
//   POST   /api/info                  what does this link point at?
//   POST   /api/jobs                  start converting
//   GET    /api/jobs/:job/events      live progress
//   GET    /api/jobs/:job/files/:n    one finished MP3
//   GET    /api/jobs/:job/zip         all finished MP3s
//   DELETE /api/jobs/:job             cancel
//
// Errors always have the form { "error": "a sentence for the user" }. The page
// shows that sentence as it is, so write these messages for people, not for
// programmers.

import express from 'express';
import path from 'node:path';
import { ZipFile } from 'yazl';
import { ROOT } from './binaries.js';
import { guard } from './guard.js';
import { publicItem } from './jobs.js';
import { isVideoId, parseLink } from './links.js';
// Imported under another name, because createApp has a parameter called checkForUpdate.
import { DOWNLOAD_PAGE, VERSION, checkForUpdate as askGitHub } from './updates.js';
import { MAX_PLAYLIST, QUALITIES, fetchPlaylist, fetchVideo } from './ytdlp.js';

// How long a looked-up link, or the newest version of the app, is remembered, in milliseconds.
const CACHE_MS = 10 * 60 * 1000;

/**
 * Builds the Express application. It does not start listening; start.js does that.
 * Because of this split, the tests can run the app on any free port with their own
 * parts.
 *
 * @param {object} parts The pieces the app is assembled from ("dependency
 *   injection").
 * @param {import('./jobs.js').JobQueue} parts.queue Runs the downloads.
 * @param {import('./presence.js').Presence|null} [parts.presence] Counts open
 *   pages, so the app can stop with the last one. null means: keep running
 *   regardless.
 * @param {object} [parts.lookup] fetchVideo and fetchPlaylist. Replaceable for
 *   tests.
 * @param {() => Promise<string|null>} [parts.checkForUpdate] See updates.js.
 *   Replaceable for tests.
 * @returns {import('express').Express}
 */
export function createApp({
  queue,
  presence = null,
  lookup = { fetchVideo, fetchPlaylist },
  checkForUpdate = askGitHub,
}) {
  const app = express();
  // Don't announce in every answer which software is used.
  app.disable('x-powered-by');
  // MIDDLEWARE runs before the routes, in the order given here. First of all, refuse
  // requests that other websites try to send us. guard.js explains the attacks that this
  // prevents. It has to stay the first, so that nothing can be reached without it.
  app.use(guard);
  // Turn JSON request bodies into req.body. The size limit leaves ample room for 500
  // video IDs and refuses anything absurd.
  app.use(express.json({ limit: '64kb' }));
  // Serve the files in public/ as they are: index.html, app.js and style.css.
  app.use(express.static(path.join(ROOT, 'public')));

  // Used by scripts/launch.js to tell "our app is already running here" apart from
  // "some other program uses this port". The page uses it to see if the server is
  // still alive.
  app.get('/api/health', (req, res) => res.json({ app: 'youtube-to-mp3' }));

  // Presence: every open page keeps this request open for as long as it exists.
  // When started by a launcher, the server uses that to stop after the last page
  // is closed.
  //
  // With `npm start` nobody is counting (presence is null). The answer is then
  // 204, "no content", which tells the browser's EventSource not to connect again.
  app.get('/api/presence/:id', (req, res) => {
    if (presence) presence.add(req.params.id, res);
    else res.sendStatus(204);
  });
  // Extra hints from the page. "leave" means it is closing; "hidden" and "visible"
  // mean that its tab went to the background or came back. presence.js explains
  // why that matters.
  app.post('/api/presence/:id/:state', (req, res) => {
    const { id, state } = req.params;
    if (state === 'leave') presence?.leave(id);
    else presence?.setHidden(id, state === 'hidden');
    res.sendStatus(204);
  });

  // Lookup cache. Looking at the same link twice, or switching between "video" and
  // "playlist" and back, shouldn't cost YouTube another request.
  const cache = new Map();
  /**
   * Returns the remembered result for a key, or calls `load` to get it.
   *
   * It stores the PROMISE, not the finished result. So if a second request for the
   * same link arrives while the first is still running, both share that one
   * lookup.
   *
   * @param {string} key Identifies the lookup, e.g. "video:abc".
   * @param {() => Promise<object>} load Does the lookup when nothing is
   *   remembered.
   * @returns {Promise<object>}
   */
  function cached(key, load) {
    // Clear out expired entries on each call, so the cache cannot grow forever. It
    // stays tiny, so going through all of it costs nothing.
    for (const [k, v] of cache) if (v.expires < Date.now()) cache.delete(k);
    if (!cache.has(key)) {
      const value = load();
      cache.set(key, { value, expires: Date.now() + CACHE_MS });
      // Never remember a failure: the user should be able to try again right away.
      // The error itself still reaches the caller through the promise returned
      // below.
      value.catch(() => cache.delete(key));
    }
    return cache.get(key).value;
  }

  // Is there a newer version? "newer" is a version such as "1.2.0", or null. The answer is
  // remembered like a link, so reloading the page doesn't ask GitHub each time.
  app.get('/api/update', async (req, res) => {
    const newer = await cached('update', checkForUpdate);
    res.json({ current: VERSION, newer, url: DOWNLOAD_PAGE });
  });

  // POST /api/info with { url, scope }: what does this link point at?
  //
  // It answers with the title and the list of videos, plus hasBoth, which is true
  // when the link names a video as well as a playlist. The page then offers to
  // switch between them.
  app.post('/api/info', async (req, res) => {
    const link = parseLink(req.body?.url);
    if (!link) {
      return res.status(400).json({ error: 'That isn\'t a YouTube video or playlist link.' });
    }
    // A link can name a video inside a playlist. Someone who pastes that usually
    // means the video, so the playlist is used only if there is no video, or if
    // the user asked for it.
    const wantList = link.listId && (!link.videoId || req.body.scope === 'playlist');
    try {
      const info = wantList
        ? await cached(`list:${link.listId}`, () => lookup.fetchPlaylist(link.listId))
        : await cached(`video:${link.videoId}`, () => lookup.fetchVideo(link.videoId));
      res.json({ ...info, hasBoth: Boolean(link.videoId && link.listId) });
    // 502 means "a server that I depend on let me down", here YouTube. The message
    // has already been made readable by friendlyError() in ytdlp.js.
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // POST /api/jobs with { ids, quality, title }: start converting.
  //
  // It answers immediately with the job's ID. The page then opens /events to
  // follow it.
  app.post('/api/jobs', async (req, res) => {
    const { ids, quality, title } = req.body ?? {};
    // Check everything again, although our own page only sends valid values. ANY
    // program on this computer can call this address, so the server must not trust
    // its input.
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_PLAYLIST || !ids.every(isVideoId)) {
      return res.status(400).json({ error: 'Pick at least one video.' });
    }
    if (!QUALITIES.includes(quality)) {
      return res.status(400).json({ error: `Quality must be one of ${QUALITIES.join(', ')}.` });
    }
    // new Set() removes duplicate IDs. Our own page never sends any, because
    // playlistInfo() in ytdlp.js has already dropped them; this covers other
    // clients. The order must stay the same: the page matches its rows to our items
    // by position (see follow() in public/app.js). 201 means "created".
    const job = await queue.create({ ids: [...new Set(ids)], quality, title });
    res.status(201).json({ id: job.id });
  });

  // Runs before every route that has ":job" in its path. It looks up the job once
  // and puts it in req.job, so the routes below can rely on it existing.
  app.param('job', (req, res, next, id) => {
    req.job = queue.get(id);
    if (req.job) next();
    else res.status(404).json({ error: 'These files have expired. Convert the link again.' });
  });

  // GET /api/jobs/:job/events: live progress as "server-sent events" (SSE).
  //
  // SSE is one long HTTP answer to which the server keeps adding messages. It fits
  // better than WebSockets here: data flows one way only, it needs no extra
  // library, and the browser reconnects by itself.
  //
  // The complete state is sent first and changes after that. So a page that
  // reconnects is up to date immediately, without the server having to know what
  // it missed.
  app.get('/api/jobs/:job/events', (req, res) => {
    const { job } = req;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    // The SSE wire format: an event name, its data and a blank line to end the
    // message.
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // One handler for each event of a job; see the JobQueue class in jobs.js.
    const onItem = (index) => send('item', { index, ...publicItem(job.items[index]) });
    const onFinished = () => { send('finished', {}); res.end(); };
    const onRemoved = () => res.end();

    // Send the present state. If the job has already finished, there is nothing to
    // wait for.
    job.items.forEach((_, index) => onItem(index));
    if (job.finished) return onFinished();
    // A line starting with ":" is a comment, which browsers ignore. Sending one
    // every 20 seconds keeps anything in between from closing a connection that
    // seems idle.
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    job.events.on('item', onItem).on('finished', onFinished).on('removed', onRemoved);
    // The page is gone, or we ended the answer. Always detach again; otherwise the
    // job would keep writing to dead connections and they could never be freed
    // from memory.
    res.on('close', () => {
      clearInterval(ping);
      job.events.off('item', onItem).off('finished', onFinished).off('removed', onRemoved);
    });
  });

  // GET /api/jobs/:job/files/:index: one finished MP3.
  //
  // SECURITY: the index only selects an entry from our own list. The path on disk
  // comes from the server and never from the request, so other files cannot be
  // reached.
  app.get('/api/jobs/:job/files/:index', (req, res) => {
    const item = req.job.items[req.params.index];
    if (item?.status !== 'done') return res.status(404).json({ error: 'That file isn\'t ready.' });
    // download() adds the header that makes a browser save the file under this
    // name rather than play it. It also handles names with non-English characters.
    res.type('audio/mpeg').download(item.file, item.name);
  });

  // GET /api/jobs/:job/zip: every finished MP3 in one file. Failed items are left
  // out.
  //
  // The ZIP is never stored. It is generated while it is being sent, so even a
  // very large playlist needs hardly any memory and no extra disk space.
  app.get('/api/jobs/:job/zip', (req, res) => {
    const done = req.job.items.filter((item) => item.status === 'done');
    if (!done.length) return res.status(404).json({ error: 'No files are ready.' });
    const zip = new ZipFile();
    // The answer is already on its way when something goes wrong here, so it is
    // too late for an error message. Breaking the connection at least makes the
    // browser report a failed download instead of saving a damaged file.
    zip.on('error', (err) => res.destroy(err));
    // MP3s are already compressed. Compressing them again would cost time and save
    // nothing.
    for (const item of done) zip.addFile(item.file, item.name, { compress: false });
    // end() means "no more files will be added"; the data is produced after that.
    // attachment() sets the name to save under, and pipe() sends the data at the
    // speed the browser can take it.
    zip.end();
    res.attachment(`${req.job.title}.zip`);
    zip.outputStream.pipe(res);
  });

  // DELETE /api/jobs/:job: cancel and delete the files. 204 means "done, nothing
  // to say".
  app.delete('/api/jobs/:job', async (req, res) => {
    await queue.remove(req.job.id);
    res.sendStatus(204);
  });

  // Last resort for errors that nothing above handled. Express recognises an error
  // handler by its FOUR parameters, so keep all of them. It has to be registered
  // last.
  //
  // Express 5 also sends errors from async routes here automatically.
  app.use((err, req, res, next) => {
    // If an answer was already being sent, we cannot start another. Express then
    // closes the connection.
    if (res.headersSent) return next(err);
    // Errors with a status come from Express itself and are the client's fault,
    // such as invalid JSON. The others are bugs of ours: log them in full, but
    // give the browser only a general message, because details could reveal how
    // the server is set up.
    if (!err.status) console.error(err);
    res.status(err.status ?? 500).json({ error: err.status ? 'Bad request.' : 'Something went wrong on the server.' });
  });

  return app;
}
