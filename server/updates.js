// updates.js: finds out whether there is a newer version of this app.
//
// WHY. Only yt-dlp updates itself. The app, and in a ready-made package also Node, ffmpeg
// and the libraries, stay as they were when the user downloaded them. If one of those gets
// a security fix, the user has to hear about it somehow. So the page shows a notice.
//
// It only TELLS the user. It doesn't download or install anything, on purpose: a program
// that replaces itself without asking would hand new code to everyone at once, also if
// somebody else gets control of the GitHub account. It would also need a way to verify
// that code, which we don't have as long as the app isn't signed.
//
// WHAT IT SENDS. One ordinary request to GitHub, without anything about the user, their
// links or their version. GitHub does see their IP address, as with every request.
//
// The parts that use this: the route /api/update in app.js, and "new version" in
// public/app.js.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './binaries.js';

// If you publish your own version of this app, change this to your own repository.
const REPOSITORY = 'seantsukim/YT2MP3';

/**
 * The page of the newest published release. It is used in two ways: the user gets it as the
 * link to click, and we ask it which version is the newest.
 *
 * The second works because this address has no contents. GitHub REDIRECTS it to the page of
 * the newest release, whose address ends in the version: ".../releases/tag/v1.2.0". Drafts
 * and test versions ("pre-releases") are skipped, so those are never recommended to users.
 *
 * GitHub also has an API for this, but it only allows 60 requests an hour from one IP
 * address. Everyone in an office or behind the same VPN shares that address, so there the
 * notice would often fail to appear.
 */
export const DOWNLOAD_PAGE = `https://github.com/${REPOSITORY}/releases/latest`;

/** The version of the app that is running now, for example "1.1.0". It is written down in
 * package.json, which is part of every package. */
export const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

/**
 * Splits a version in its three numbers. The "v" of a tag such as "v1.1.0" is optional.
 *
 * @param {unknown} text
 * @returns {number[]|null} For example [1, 1, 0]. Anything else gives null, so whatever
 *   GitHub might answer, only a real version number can ever reach the page.
 */
function numbers(text) {
  // Up to six digits each is plenty, and keeps the numbers small enough to be exact.
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(text);
  return match && match.slice(1).map(Number);
}

/**
 * Whether version a is newer than version b.
 *
 * It compares number by number, starting with the most important one. Comparing the texts
 * wouldn't work: "1.10.0" comes before "1.9.0" in the alphabet, but it is newer.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean} false if one of them isn't a version.
 */
export function isNewer(a, b) {
  const [left, right] = [numbers(a), numbers(b)];
  if (!left || !right) return false;
  // The first place where they differ decides. There is none if they are the same.
  const place = left.findIndex((number, i) => number !== right[i]);
  return place !== -1 && left[place] > right[place];
}

/**
 * Asks GitHub for the newest version.
 *
 * Only the version is taken from the answer. The link that the user gets is always our own
 * DOWNLOAD_PAGE, so nothing in the answer can lead to another website.
 *
 * IT NEVER THROWS. The user may be offline, GitHub may be down or refuse because of too
 * many requests, or nothing has been published yet. None of that is a reason to bother
 * someone who just wants to convert a video, so each of these counts as "no news". The
 * consequence is that a check that always fails goes unnoticed.
 *
 * @param {object} [options] Only the tests use these.
 * @param {string} [options.url]
 * @param {string} [options.current]
 * @param {number} [options.timeoutMs] Give up after this long. The page doesn't wait for
 *   the answer, so this only keeps a stuck connection from staying around.
 * @returns {Promise<string|null>} The newer version, such as "1.2.0", or null.
 */
export async function checkForUpdate({ url = DOWNLOAD_PAGE, current = VERSION, timeoutMs = 5000 } = {}) {
  try {
    const res = await fetch(url, {
      method: 'HEAD', // only the headers, as we don't need a page
      redirect: 'manual', // don't follow the redirect: where it leads IS the answer
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Take what comes after "/releases/tag/". Without any release, GitHub redirects to
    // ".../releases" instead. Then there is no match, and "undefined" isn't a version.
    const tag = res.headers.get('location')?.match(/\/releases\/tag\/([^/]+)$/)?.[1];
    // The tag of a release is the version with a "v" in front; see build.yml.
    return isNewer(tag, current) ? tag.replace(/^v/, '') : null;
  } catch {
    return null;
  }
}
