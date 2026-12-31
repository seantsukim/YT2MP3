import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG_PATH, UPDATE_FLAG, YTDLP_PATH } from './binaries.js';
import { playlistUrl, videoUrl } from './links.js';

const OUTDATED = 'YouTube changed something. Close the app and open it again to get the update.';
export const MAX_PLAYLIST = 500;
export const QUALITIES = ['320', '256', '192', '160', '128', '96', '64'];

const COMMON = [
  '--ignore-config',
  '--no-update',
  '--no-warnings',
  '--ffmpeg-location', FFMPEG_PATH,
  // YouTube needs a JavaScript runtime. Use the Node that is running this server.
  '--js-runtimes', `node:${process.execPath}`,
  // Go easy on YouTube: pause between requests, and back off when one fails.
  '--sleep-requests', '0.75',
  '--socket-timeout', '20',
  '--retries', '5',
  '--extractor-retries', '3',
  '--retry-sleep', 'exp=1:30',
];

/** Runs yt-dlp. Resolves with stdout; rejects with a message fit for the user. */
function run(args, { signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'));
    const posix = process.platform !== 'win32';
    // yt-dlp starts child processes (ffmpeg, node), so it gets its own process
    // group and cancelling stops the whole group.
    const child = spawn(YTDLP_PATH, [...COMMON, ...args], {
      detached: posix,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    const kill = () => {
      if (!child.pid) return;
      if (!posix) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']).on('error', () => {});
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    };
    signal?.addEventListener('abort', kill, { once: true });

    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    if (onLine) createInterface({ input: child.stdout }).on('line', onLine);
    else child.stdout.on('data', (s) => { out += s; });
    child.stderr.on('data', (s) => { err = (err + s).slice(-8000); });

    child.on('error', (e) => {
      signal?.removeEventListener('abort', kill);
      reject(new Error(`Could not start yt-dlp (${e.code}). Close the app and start it again.`));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', kill);
      if (signal?.aborted) return reject(new Error('Cancelled'));
      if (code === 0) return resolve(out);
      console.error(err.trim());
      const text = friendlyError(err);
      if (text === OUTDATED) writeFile(UPDATE_FLAG, '').catch(() => {});
      reject(new Error(text));
    });
  });
}

export function friendlyError(stderr) {
  const rules = [
    [/not a bot/i, 'YouTube is asking this network to prove it isn\'t a bot. Wait a while, or try from a home connection.'],
    [/HTTP Error 429|rate.?limited/i, 'YouTube is rate limiting this connection. Wait a while and try again.'],
    [/confirm your age|age.?restricted/i, 'This video is age restricted and needs a signed-in account.'],
    [/private video/i, 'This video is private.'],
    [/members.only|join this channel/i, 'This video is for channel members only.'],
    [/playlist does not exist|playlist type is unviewable/i, 'This playlist is private or doesn\'t exist.'],
    [/not (made this video )?available in your country/i, 'This video is blocked in your country.'],
    [/live event|premieres? in/i, 'This video hasn\'t started yet.'],
    [/video unavailable|not available|has been removed|terminated/i, 'This video is unavailable.'],
    [/tunnel connection failed|unable to connect to proxy|resolve|network is unreachable|timed out|connection refused/i, 'Couldn\'t reach YouTube. Check the network connection.'],
    [/HTTP Error 403|requested format|unable to extract|signature|nsig/i, OUTDATED],
  ];
  const hit = rules.find(([pattern]) => pattern.test(stderr));
  if (hit) return hit[1];
  const line = stderr.split('\n').reverse().find((l) => l.startsWith('ERROR:'));
  return line ? line.replace(/^ERROR:\s*/, '').slice(0, 300) : 'The download failed.';
}

const HIDDEN = /^\[(private|deleted) video\]$/i;

function toItem(entry) {
  return {
    id: entry.id,
    title: entry.title || entry.id,
    channel: entry.channel || entry.uploader || '',
    duration: entry.duration ?? null,
    thumbnail: `https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`,
  };
}

export async function fetchVideo(id, signal) {
  const info = JSON.parse(await run(['-J', '--no-playlist', '--', videoUrl(id)], { signal }));
  return { type: 'video', title: info.title, items: [toItem(info)], unavailable: 0 };
}

export async function fetchPlaylist(id, signal) {
  // Flat mode reads the playlist page only, not every video in it.
  const info = JSON.parse(await run(
    ['-J', '--flat-playlist', '--yes-playlist', '--playlist-end', String(MAX_PLAYLIST), '--', playlistUrl(id)],
    { signal },
  ));
  const entries = info.entries ?? [];
  const usable = entries.filter((e) => e?.id && e.title && !HIDDEN.test(e.title));
  return {
    type: 'playlist',
    title: info.title || 'Playlist',
    items: usable.map(toItem),
    unavailable: entries.length - usable.length,
    truncated: (info.playlist_count ?? 0) > entries.length,
  };
}

/** Arguments that turn one source into a tagged MP3 called `<name>.mp3` in dir. */
export function downloadArgs(source, { dir, name, quality }) {
  return [
    '--no-playlist',
    '--format', 'bestaudio/best',
    '--extract-audio', '--audio-format', 'mp3', '--audio-quality', `${quality}K`,
    // Tags: cover art is the video's thumbnail, artist is the uploading channel.
    '--embed-metadata', '--no-embed-chapters',
    '--parse-metadata', '%(channel,uploader|Unknown channel)s:%(meta_artist)s',
    '--parse-metadata', '%(channel,uploader|Unknown channel)s:%(meta_album_artist)s',
    '--embed-thumbnail', '--convert-thumbnails', 'jpg',
    '--paths', dir, '--output', `${name}.%(ext)s`,
    '--progress', '--newline',
    '--progress-template', 'download:@P %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s',
    '--progress-template', 'postprocess:@C',
    '--print', 'after_move:@D %(.{title,channel,uploader})j',
    ...source,
  ];
}

/** Downloads one video. Resolves with { file, title, channel }. */
export async function downloadMp3(source, { dir, name, quality, signal, onProgress }) {
  let done;
  await run(downloadArgs(source, { dir, name, quality }), {
    signal,
    onLine(line) {
      if (line.startsWith('@P ')) {
        const [, got, total] = line.split(' ').map(Number);
        onProgress?.('downloading', total > 0 ? Math.min(got / total, 1) : 0);
      } else if (line.startsWith('@C')) onProgress?.('converting', 1);
      else if (line.startsWith('@D ')) done = JSON.parse(line.slice(3));
    },
  });
  if (!done) throw new Error('The download finished without producing a file.');
  return {
    file: path.join(dir, `${name}.mp3`),
    title: done.title,
    channel: done.channel || done.uploader || '',
  };
}

export const youtubeSource = (id) => ['--', videoUrl(id)];
