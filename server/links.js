const VIDEO_ID = /^[\w-]{11}$/;
const LIST_ID = /^[\w-]{10,64}$/;
const HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtu.be', 'www.youtube-nocookie.com',
]);

export const isVideoId = (id) => typeof id === 'string' && VIDEO_ID.test(id);
export const videoUrl = (id) => `https://www.youtube.com/watch?v=${id}`;
export const playlistUrl = (id) => `https://www.youtube.com/playlist?list=${id}`;

/**
 * Pulls the video and/or playlist ID out of a pasted link. Later steps rebuild
 * URLs from these IDs, so the raw input never reaches yt-dlp.
 * Returns null when it isn't a usable YouTube link.
 */
export function parseLink(input) {
  let text = String(input ?? '').trim();
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (!HOSTS.has(url.hostname)) return null;

  const [first, second] = url.pathname.split('/').filter(Boolean);
  let videoId = url.searchParams.get('v');
  if (url.hostname === 'youtu.be') videoId = first;
  else if (['shorts', 'live', 'embed'].includes(first)) videoId = second;

  const listId = url.searchParams.get('list');
  const result = {
    videoId: isVideoId(videoId) ? videoId : null,
    listId: listId && LIST_ID.test(listId) ? listId : null,
  };
  return result.videoId || result.listId ? result : null;
}
