// links.js: understands YouTube links.
//
// This is the app's first line of defence. Text typed by a user is untrusted, so
// it is reduced to one or two short IDs with a strict format, and everything
// afterwards works with those IDs only. The original text is thrown away. As a
// result no strange input can ever reach yt-dlp or a file path.
//
// These are pure functions: no network, no files, no stored state. That makes them
// easy to test (see test/unit.test.js) and safe to call from anywhere.

// What a video ID looks like: exactly 11 letters, digits, underscores or hyphens.
// In a regular expression \w means "letter, digit or underscore", and ^ and $
// force the WHOLE text to match, so nothing extra can be smuggled in before or
// after.
const VIDEO_ID = /^[\w-]{11}$/;

// What a playlist ID looks like. Same characters, but YouTube uses several lengths
// for different kinds of playlist, so a range is accepted.
const LIST_ID = /^[\w-]{10,64}$/;

// The only websites accepted. This is an allowlist of exact names on purpose. A
// looser test such as "contains youtube.com" would also accept
// https://youtube.com.evil.example.
//
// To support another YouTube address, add it here and add a case to
// test/unit.test.js.
const HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtu.be', 'www.youtube-nocookie.com',
]);

/**
 * Whether a value is a well-formed video ID. The typeof check comes first because
 * this is also used on data from web requests, which may hold numbers, objects or
 * null. It says nothing about whether the video exists; only YouTube knows that.
 */
export const isVideoId = (id) => typeof id === 'string' && VIDEO_ID.test(id);

/**
 * Builds the standard watch-page URL for a video ID. Expects an ID already checked
 * by isVideoId or parseLink.
 */
export const videoUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

/**
 * Builds the standard playlist-page URL for a playlist ID already checked by
 * parseLink.
 */
export const playlistUrl = (id) => `https://www.youtube.com/playlist?list=${id}`;

/**
 * Pulls the video ID and/or playlist ID out of whatever the user pasted.
 *
 * Recognised shapes, each optionally with ?list=... as well:
 *
 *   https://www.youtube.com/watch?v=VIDEO
 *   https://youtu.be/VIDEO
 *   https://www.youtube.com/shorts/VIDEO    (also /live/ and /embed/)
 *   https://www.youtube.com/playlist?list=LIST
 *
 * One link can contain both IDs: a video that was opened from a playlist. Both are
 * returned, and the caller (POST /api/info in app.js) decides which one is wanted.
 *
 * @param {unknown} input Raw text from the user. Anything is allowed, even null.
 * @returns {{videoId: string|null, listId: string|null}|null} The IDs found, or
 *   null if this is not a usable YouTube link. It never throws, so callers need no
 *   try/catch.
 */
export function parseLink(input) {
  // Normalise first. "?? ''" covers null and undefined, String() covers other
  // types, and trim() removes the spaces that often come along when copying.
  let text = String(input ?? '').trim();
  // People often paste links without the https:// part. The URL parser below
  // requires it, so add it when missing.
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  // Let the platform's own URL parser take the text apart. It handles escaping,
  // ports and odd cases far better than a home-made regular expression would. It
  // throws on nonsense, which here simply means "not a link".
  let url;
  try { url = new URL(text); } catch { return null; }
  // hostname excludes any port and is always lowercase, so this exact lookup is
  // enough.
  if (!HOSTS.has(url.hostname)) return null;

  // Split the path into its parts: "/shorts/abc" becomes ['shorts', 'abc'].
  // filter(Boolean) removes the empty text that comes before the leading slash.
  const [first, second] = url.pathname.split('/').filter(Boolean);
  // Find the video ID. Where it sits depends on the shape of the link:
  // - ordinary watch links: in the ?v= parameter (the starting assumption);
  // - youtu.be short links: the first part of the path;
  // - shorts, live and embed links: the second part of the path.
  let videoId = url.searchParams.get('v');
  if (url.hostname === 'youtu.be') videoId = first;
  else if (['shorts', 'live', 'embed'].includes(first)) videoId = second;

  // The playlist ID, when there is one, is always in the ?list= parameter.
  const listId = url.searchParams.get('list');
  // Everything up to here only LOCATED the IDs. Now check that they are well
  // formed; anything that isn't becomes null, exactly as if it had been missing.
  const result = {
    videoId: isVideoId(videoId) ? videoId : null,
    listId: listId && LIST_ID.test(listId) ? listId : null,
  };
  // A link with neither ID (YouTube's home page, a channel page...) is of no use
  // to us.
  return result.videoId || result.listId ? result : null;
}
