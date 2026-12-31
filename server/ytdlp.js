// ytdlp.js: the only file that knows how to talk to yt-dlp.
//
// yt-dlp (https://github.com/yt-dlp/yt-dlp) is a separate program, not a
// JavaScript library. This file starts it as a child process, translates what we
// want into command line options, and translates its output back into JavaScript
// values. In design terms it is an ADAPTER: if yt-dlp were ever replaced, only
// this file should need to change.
//
// What the rest of the app uses:
//
//   fetchVideo(id)      look up one video, without downloading it
//   fetchPlaylist(id)   list a playlist, without downloading it
//   downloadMp3(...)    download one video and turn it into a tagged MP3
//   QUALITIES, MAX_PLAYLIST   limits that app.js checks requests against
//
// How a download works, from start to finish:
//
// 1. yt-dlp asks YouTube which audio and video streams the video has.
// 2. It downloads the best audio-only stream (usually Opus or AAC).
// 3. It runs ffmpeg to convert that to MP3 at the chosen bitrate.
// 4. It writes the tags and embeds the thumbnail as cover art.
// 5. It prints a line that this file recognises as "finished".

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG_PATH, UPDATE_FLAG, YTDLP_PATH } from './binaries.js';
import { playlistUrl, videoUrl } from './links.js';

// Shown when a failure looks like yt-dlp no longer understands YouTube's site. It
// is a named constant because run() also COMPARES against it, to decide whether to
// request an update. See UPDATE_FLAG in binaries.js.
const OUTDATED = 'YouTube changed something. Close the app and open it again to get the update.';

// Most playlist entries we will list or download in one go. It keeps the page
// usable and avoids sending YouTube thousands of requests from one click.
export const MAX_PLAYLIST = 500;

// The MP3 bitrates we accept, in kilobits per second. They are strings because
// that is how they arrive from the web page. app.js rejects any other value.
//
// To add one: add it here AND to the QUALITIES list in public/app.js, which holds
// the description shown to the user.
export const QUALITIES = ['320', '256', '192', '160', '128', '96', '64'];

// Options used for every run of yt-dlp, whatever it is doing.
const COMMON = [
  // Ignore any personal yt-dlp settings on this computer, so results are
  // predictable.
  '--ignore-config',
  // Never self-update in the middle of a job. scripts/setup.js handles updates.
  '--no-update',
  // Keep stderr limited to real errors, because friendlyError() reads it.
  '--no-warnings',
  // Use our own ffmpeg rather than searching the computer for one.
  '--ffmpeg-location', FFMPEG_PATH,
  // Some stream addresses only work after running a piece of YouTube's own player
  // JavaScript, so yt-dlp needs a JavaScript engine. We already have one:
  // process.execPath is the path of the Node program running this very file.
  '--js-runtimes', `node:${process.execPath}`,
  // The options from here on are about being a considerate client. First: wait
  // this many seconds between the requests yt-dlp makes while looking things up.
  '--sleep-requests', '0.75',
  // Give up on a connection that has been silent for this many seconds.
  '--socket-timeout', '20',
  // Try a failed download again up to 5 times, and a failed page read up to 3
  // times.
  '--retries', '5',
  '--extractor-retries', '3',
  // "Exponential back-off" between download retries: wait 1 second, then 2, 4,
  // 8... but never more than 30. If a server is struggling, hammering it makes
  // things worse.
  '--retry-sleep', 'exp=1:30',
];

/**
 * Runs yt-dlp once and waits for it to end. Everything else in this file is built
 * on it.
 *
 * Child processes report back through events. This wraps those events in a
 * Promise, so that callers can simply write "await run(...)" and use try/catch for
 * errors.
 *
 * @param {string[]} args Options for this run, added after COMMON.
 * @param {object} [options]
 * @param {AbortSignal} [options.signal] Cancels the run when it is aborted.
 * @param {(line: string) => void} [options.onLine] Called for each line of output
 *   as it appears. When given, the output is NOT collected as well. It also gets the
 *   lines on stderr that start with "@"; see below.
 * @returns {Promise<string>} Everything yt-dlp printed, or '' when onLine was
 *   used.
 * @throws {Error} With a message that is suitable for showing to the user.
 */
function run(args, { signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    // Already cancelled before we began? Then don't start a program at all.
    if (signal?.aborted) return reject(new Error('Cancelled'));
    // "POSIX" is the family of systems that includes macOS and Linux. Windows
    // handles groups of processes differently, which matters for cancelling below.
    const posix = process.platform !== 'win32';
    // SECURITY: spawn receives the options as a list and starts the program
    // directly, without a command shell. Nothing in the arguments is ever
    // interpreted as a command. Never replace this with exec() or a single command
    // string.
    const child = spawn(YTDLP_PATH, [...COMMON, ...args], {
      // yt-dlp starts further programs (ffmpeg, node). On POSIX systems "detached"
      // puts it in a process group of its own, which its children join, so that
      // kill() can stop all of them together.
      detached: posix,
      // On Windows, don't pop up an extra console window for every download.
      windowsHide: true,
      // The child's three standard streams: no keyboard input (so it can never sit
      // waiting for an answer), and stdout and stderr connected to us.
      stdio: ['ignore', 'pipe', 'pipe'],
      // Pass on our environment (it may contain proxy settings) and make Python,
      // in which yt-dlp is written, print UTF-8. Otherwise titles with accents or
      // non-Latin letters could be garbled on Windows.
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    // Stops yt-dlp and everything it started. Stopping only yt-dlp could leave an
    // ffmpeg running in the background.
    const kill = () => {
      // No process ID means that the program never started, so there is nothing to
      // stop.
      if (!child.pid) return;
      // Windows: taskkill with /T (the whole process tree) and /F (force). Errors
      // are ignored because the process may well have ended by itself in the
      // meantime.
      if (!posix) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']).on('error', () => {});
      // POSIX: a NEGATIVE process ID means "every process in this group". This
      // throws if the group no longer exists, which is fine: that was the goal.
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    };
    // Connect the cancel switch. The matching removeEventListener calls below
    // matter: one signal is shared by all videos of a job, so without them a long
    // playlist would pile up listeners for processes that ended long ago.
    signal?.addEventListener('abort', kill, { once: true });

    // Output collected so far. stdout carries results; stderr carries error
    // messages.
    let out = '';
    let err = '';
    // Decode as UTF-8 text. Doing it through setEncoding also copes with a
    // character whose bytes are split over two chunks of data.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    // Two ways of reading results. With onLine, readline cuts the stream into
    // lines and hands over each one immediately, which gives live progress.
    // Without it, collect everything and return it at the end, for example one big
    // JSON document.
    if (onLine) createInterface({ input: child.stdout }).on('line', onLine);
    else child.stdout.on('data', (s) => { out += s; });
    // Our own "@C" lines about converting arrive on stderr, unlike the other "@" lines.
    // That is how yt-dlp works: with --print, it keeps stdout for results and sends its
    // messages to stderr. So sort them out here: lines with an "@" are news for onLine,
    // and everything else is a real error message.
    //
    // Keep only the last 8000 characters of errors. The useful part comes at the
    // end, and this way a very chatty failure cannot use up memory.
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (onLine && line.startsWith('@')) onLine(line);
      else err = `${err}${line}\n`.slice(-8000);
    });

    // "error" means that the program could not be started at all, for example
    // because the file is missing or was quarantined by a virus scanner.
    // Restarting the app helps, because scripts/setup.js downloads yt-dlp again
    // when it is gone.
    child.on('error', (e) => {
      signal?.removeEventListener('abort', kill);
      reject(new Error(`Could not start yt-dlp (${e.code}). Close the app and start it again.`));
    });
    // "close" means that the program has ended AND all of its output has been
    // read. ("exit" can fire while output is still on its way, so it would be the
    // wrong event.)
    child.on('close', (code) => {
      signal?.removeEventListener('abort', kill);
      // Check for cancellation before looking at the exit code. A process that we
      // killed also reports a failure, but "Cancelled" is the true reason.
      if (signal?.aborted) return reject(new Error('Cancelled'));
      // By convention, exit code 0 means success and anything else means failure.
      if (code === 0) return resolve(out);
      // Two audiences: the full technical text goes to the launcher's window for
      // whoever is debugging, and a readable sentence goes to the user.
      console.error(err.trim());
      const text = friendlyError(err);
      // Ask the next start to look for a newer yt-dlp. This is best effort: if the
      // marker cannot be written, that must not hide the real error, so failures
      // are ignored.
      if (text === OUTDATED) writeFile(UPDATE_FLAG, '').catch(() => {});
      reject(new Error(text));
    });
  });
}

/**
 * Turns yt-dlp's technical error output into one sentence that a user can act on.
 *
 * HOW TO ADD A MESSAGE: insert a [pattern, message] pair in the list below, and a
 * case in the "errors are readable" test in test/unit.test.js. The FIRST matching
 * pattern wins, so put specific patterns above general ones. The /i after a
 * pattern means that upper and lower case are treated alike.
 *
 * @param {string} stderr What yt-dlp wrote to stderr.
 * @returns {string} The sentence to show. There is always one, even for unknown
 *   errors.
 */
export function friendlyError(stderr) {
  const rules = [
    // Problems with this internet connection as a whole. These come first, because
    // their texts can also contain words that later patterns look for.
    [/not a bot/i, 'YouTube is asking this network to prove it isn\'t a bot. Wait a while, or try from a home connection.'],
    [/HTTP Error 429|rate.?limited/i, 'YouTube is rate limiting this connection. Wait a while and try again.'],
    // Problems with this particular video or playlist. Trying again won't help.
    [/confirm your age|age.?restricted/i, 'This video is age restricted and needs a signed-in account.'],
    [/private video/i, 'This video is private.'],
    [/members.only|join this channel/i, 'This video is for channel members only.'],
    [/playlist does not exist|playlist type is unviewable/i, 'This playlist is private or doesn\'t exist.'],
    [/not (made this video )?available in your country/i, 'This video is blocked in your country.'],
    [/live event|premieres? in/i, 'This video hasn\'t started yet.'],
    // Has to come before the next line. The full text is "Requested format is not
    // available", which "not available" would match as well, but it means that
    // yt-dlp is outdated, not that the video is gone.
    [/requested format/i, OUTDATED],
    [/video unavailable|not available|has been removed|terminated/i, 'This video is unavailable.'],
    // The network between us and YouTube: a proxy, DNS, or no connection at all.
    [/tunnel connection failed|unable to connect to proxy|resolve|network is unreachable|timed out|connection refused/i, 'Couldn\'t reach YouTube. Check the network connection.'],
    // Signs that YouTube changed its site and yt-dlp needs an update.
    [/HTTP Error 403|unable to extract|signature|nsig/i, OUTDATED],
  ];
  // find() returns the first pair whose pattern matches. "[pattern]" picks out the
  // first element of each pair.
  const hit = rules.find(([pattern]) => pattern.test(stderr));
  if (hit) return hit[1];
  // Nothing matched: fall back to yt-dlp's own words. Its last "ERROR:" line is
  // normally the most relevant one, so search from the end. Drop the prefix and
  // limit the length, so an unexpected wall of text cannot break the page's
  // layout.
  const line = stderr.split('\n').reverse().find((l) => l.startsWith('ERROR:'));
  return line ? line.replace(/^ERROR:\s*/, '').slice(0, 300) : 'The download failed.';
}

// Private and deleted videos stay in playlists as placeholders with exactly these
// titles. They cannot be downloaded, so fetchPlaylist() counts them and leaves
// them out.
const HIDDEN = /^\[(private|deleted) video\]$/i;

/**
 * Reduces yt-dlp's description of a video (often hundreds of fields) to the few
 * that the page needs. Both lookups below use it, so a video looks the same to the
 * page whether it came from a single link or a playlist.
 *
 * The fallbacks matter, because playlist listings contain less information than
 * full lookups. "||" also replaces an empty text, whereas "??" replaces only null
 * and undefined, so a duration of 0 survives.
 *
 * The thumbnail here is only the small preview for the page. The cover art inside
 * the MP3 is chosen by yt-dlp during the download, at a higher resolution.
 */
function toItem(entry) {
  return {
    id: entry.id,
    title: entry.title || entry.id,
    channel: entry.channel || entry.uploader || '',
    duration: entry.duration ?? null,
    thumbnail: `https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`,
  };
}

/**
 * Looks up one video without downloading it.
 *
 * - "-J" prints all details as a single JSON document and downloads nothing.
 * - "--no-playlist" sticks to this one video.
 * - "--" means "no more options after this". Whatever follows is treated as an
 *   address, even if it were to start with a hyphen. IDs are already checked; this
 *   is a second layer.
 *
 * @param {string} id A valid video ID.
 * @param {AbortSignal} [signal] Cancels the lookup. app.js doesn't use it at
 *   present.
 * @returns {Promise<object>} The same shape as fetchPlaylist, with a single item,
 *   so the page can treat both in the same way.
 */
export async function fetchVideo(id, signal) {
  const info = JSON.parse(await run(['-J', '--no-playlist', '--', videoUrl(id)], { signal }));
  return { type: 'video', title: info.title, items: [toItem(info)], unavailable: 0 };
}

/**
 * Lists the videos in a playlist without downloading them.
 *
 * @param {string} id A valid playlist ID.
 * @param {AbortSignal} [signal] Cancels the lookup. app.js doesn't use it at
 *   present.
 * @returns {Promise<object>} See playlistInfo below.
 */
export async function fetchPlaylist(id, signal) {
  // "Flat" mode reads only the list itself and does not open every video in it.
  // For a playlist of 200 videos, that is a handful of requests instead of
  // hundreds.
  return playlistInfo(JSON.parse(await run(
    ['-J', '--flat-playlist', '--yes-playlist', '--playlist-end', String(MAX_PLAYLIST), '--', playlistUrl(id)],
    { signal },
  )));
}

/**
 * Turns yt-dlp's description of a playlist into what the page needs. It is separate
 * from fetchPlaylist so that it can be tested without YouTube.
 *
 * @param {object} info The JSON document printed by yt-dlp.
 * @returns {object} title; items (see toItem), each video once; unavailable, the
 *   number of private or deleted videos left out; and truncated, true when the
 *   playlist is longer than MAX_PLAYLIST.
 */
export function playlistInfo(info) {
  // Be defensive: the list can be absent, and single entries can be null.
  const entries = info.entries ?? [];
  const usable = entries.filter((e) => e?.id && e.title && !HIDDEN.test(e.title));
  // A playlist can contain the same video more than once, but it only needs to be
  // downloaded once. The page also matches its rows to the server's items by
  // position, so both must work with the same list, without duplicates. A Map
  // holds each ID once and keeps the order in which the IDs first appeared.
  const unique = [...new Map(usable.map((e) => [e.id, e])).values()];
  return {
    type: 'playlist',
    title: info.title || 'Playlist',
    items: unique.map(toItem),
    unavailable: entries.length - usable.length,
    // playlist_count is the full length according to YouTube, when it is known.
    truncated: (info.playlist_count ?? 0) > entries.length,
  };
}

/**
 * Builds the options that turn one source into a finished, tagged MP3. This is the
 * recipe for everything about the resulting file, so it is the place to change
 * tags, format or cover art. It only builds a list; nothing runs here.
 *
 * @param {string[]} source What to download, already in the form of yt-dlp
 *   arguments. Normally this comes from youtubeSource(); the tests pass a local
 *   file instead.
 * @param {object} options
 * @param {string} options.dir Folder to write to.
 * @param {string} options.name File name without extension. "<name>.mp3" is the
 *   result.
 * @param {string} options.quality One of QUALITIES.
 * @returns {string[]} Arguments for run().
 */
export function downloadArgs(source, { dir, name, quality }) {
  return [
    '--no-playlist',
    // Prefer the best audio-only stream. "/best" is the fallback for the rare
    // video that has only combined streams; the picture is then discarded.
    '--format', 'bestaudio/best',
    // Convert to MP3. The "K" makes the number a constant bitrate ("192K").
    // Without it, yt-dlp would read small numbers as a 0-10 variable quality
    // scale.
    '--extract-audio', '--audio-format', 'mp3', '--audio-quality', `${quality}K`,
    // Write the text tags (title, date, description...) into the file. Chapters
    // are left out, because many music players handle them poorly in MP3s.
    '--embed-metadata', '--no-embed-chapters',
    // Force the artist tags to be the CHANNEL that uploaded the video. Left alone,
    // yt-dlp would prefer the credited musician when YouTube lists one.
    //
    // How to read the syntax, which is FROM:TO. FROM is "the channel, or else the
    // uploader, or else the text Unknown channel". TO is the field to store it in;
    // fields that start with "meta_" override the tag of that name.
    '--parse-metadata', '%(channel,uploader|Unknown channel)s:%(meta_artist)s',
    '--parse-metadata', '%(channel,uploader|Unknown channel)s:%(meta_album_artist)s',
    // Embed the video's thumbnail as cover art. YouTube often serves WebP images,
    // which many players cannot show inside an MP3, so convert to JPEG first.
    '--embed-thumbnail', '--convert-thumbnails', 'jpg',
    // Where to save. "%(ext)s" is filled in by yt-dlp. It has to be variable
    // because the file has another extension (such as .webm) until it has been
    // converted.
    '--paths', dir, '--output', `${name}.%(ext)s`,
    // Show progress even though --print would normally silence it, and put each
    // update on a line of its own instead of redrawing one line.
    '--progress', '--newline',
    // The next options make yt-dlp print lines in a small format of our own, which
    // onLine in downloadMp3() reads:
    //
    //   @P <bytes so far> <total bytes>    downloading
    //   @C started <step> <seconds>        a step after downloading begins...
    //   @C finished <step> <seconds>       ...and ends
    //   @D <JSON>                          finished, with the final details
    //
    // The steps are called ExtractAudio (converting), Metadata, EmbedThumbnail and so on,
    // and <seconds> is the length of the video.
    //
    // This is much sturdier than picking apart yt-dlp's normal messages, which are
    // meant for people and can change in any version.
    '--progress-template', 'download:@P %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s',
    '--progress-template', 'postprocess:@C %(progress.status)s %(progress.postprocessor)s %(info.duration)s',
    // "after_move" is the very last stage, when the file is complete and in place.
    // The final "j" formats the three listed fields as JSON.
    '--print', 'after_move:@D %(.{title,channel,uploader})j',
    // The source goes last, because youtubeSource() starts with "--", which ends
    // the options.
    ...source,
  ];
}

/**
 * Downloads one video and converts it into a tagged MP3. JobQueue in jobs.js calls
 * this once for each video.
 *
 * @param {string[]} source See downloadArgs.
 * @param {object} options dir, name and quality as in downloadArgs, plus:
 * @param {AbortSignal} [options.signal] Cancels the download.
 * @param {(status: 'downloading'|'converting', fraction: number) => void}
 *   [options.onProgress] Called often while working. The fraction runs from 0 to
 *   1. For 'converting', 0 can also mean that it isn't known, and 1 means that only
 *   the tags and the cover are left to do.
 * @returns {Promise<{file: string, title: string, channel: string}>} Where the
 *   file is, and the details taken from YouTube itself (not from the browser,
 *   which could send anything).
 * @throws {Error} With a user-friendly message; see run().
 */
export async function downloadMp3(source, { dir, name, quality, signal, onProgress }) {
  // Filled in when the "@D" line arrives. If it is still empty at the end,
  // something went wrong.
  let done;
  const file = path.join(dir, `${name}.mp3`);

  // PROGRESS OF CONVERTING. This matters for long videos: three hours of audio download
  // in seconds but take minutes to convert, and without news the app looks stuck.
  //
  // yt-dlp doesn't tell how far ffmpeg is. But the MP3 has a constant bitrate, so its
  // final size is known beforehand: seconds x kilobits per second x 1000 / 8 bytes. So
  // look twice a second how big the file already is.
  let timer = null; // not null while we are measuring
  function startMeasuring(seconds) {
    const expected = seconds * Number(quality) * 125;
    // The length is unknown ("NA" becomes NaN), so there is nothing to compare with.
    if (!(expected > 0)) return;
    timer = setInterval(async () => {
      // There is no file yet in the first moments.
      const info = await stat(file).catch(() => null);
      // Look at the timer again: measuring may have stopped while we waited for stat().
      // Late news would turn a finished video back into "converting". And stay below 1,
      // because the size is an estimate and 1 has a meaning of its own.
      if (timer && info) onProgress?.('converting', Math.min(info.size / expected, 0.99));
    }, 500);
  }
  function stopMeasuring() {
    clearInterval(timer);
    timer = null;
  }

  // Set when converting begins. The news comes through two channels (see run), so the
  // last "@P" can arrive after that. It must not turn the status back.
  let converting = false;
  await run(downloadArgs(source, { dir, name, quality }), {
    signal,
    onLine(line) {
      // "@P 1048576 4194304" becomes a fraction. When the total size is unknown,
      // yt-dlp prints "NA". Number('NA') is NaN, and "NaN > 0" is false, so
      // progress is then reported as 0. The total can also be an estimate, so
      // never go above 1.
      if (line.startsWith('@P ')) {
        if (converting) return;
        const [, got, total] = line.split(' ').map(Number);
        onProgress?.('downloading', total > 0 ? Math.min(got / total, 1) : 0);
      } else if (line.startsWith('@C ')) {
        // Only this step counts. Others are over in a moment, and some of them, such as
        // preparing the cover, even happen before the download.
        const [, state, step, seconds] = line.split(' ');
        if (step !== 'ExtractAudio') return;
        converting = true;
        if (state === 'started') {
          onProgress?.('converting', 0);
          startMeasuring(Number(seconds));
        } else {
          stopMeasuring();
          onProgress?.('converting', 1);
        }
      }
      // Everything after the three characters "@D " is JSON. All other lines are
      // ignored.
      else if (line.startsWith('@D ')) done = JSON.parse(line.slice(3));
    },
  // Also after a failure or Cancel, or the timer would go on forever.
  }).finally(stopMeasuring);
  // Exit code 0 without a "@D" line should not happen. If it ever does, report it
  // here rather than hand out the path of a file that may not exist.
  if (!done) throw new Error('The download finished without producing a file.');
  return {
    file,
    title: done.title,
    channel: done.channel || done.uploader || '',
  };
}

/**
 * The normal kind of source for downloadArgs: a YouTube video. "--" ends the
 * options, so that the address can never be mistaken for one.
 */
export const youtubeSource = (id) => ['--', videoUrl(id)];
