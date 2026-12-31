// guard.js: makes sure that only our own page can use the server.
//
// "It only listens on this computer" sounds safe, but it isn't enough. The user's BROWSER
// also runs on this computer, and it runs code from every website that is visited. Two
// known attacks make use of that:
//
// - DNS REBINDING. evil.example first points to the attacker's server, which delivers a
//   web page. Then its DNS record is changed to 127.0.0.1. To the browser, the page and
//   our app are now the same website, so the page may talk to us and read the answers.
//   What gives it away is the Host header, which still says "evil.example".
//
// - CROSS-SITE REQUESTS. A web page may send some requests straight to
//   http://localhost:3000. It cannot read the answers, but sending them could already
//   have an effect, such as keeping the app running forever.
//   What gives it away is the Sec-Fetch-Site or Origin header, which browsers add and web
//   pages cannot change.
//
// This is NOT a login. Other programs on this computer can send any header they like, but
// those can already do anything that the user can. And with HOST=0.0.0.0, other people on
// the network can still use the app.

import { isIP } from 'node:net';
import os from 'node:os';

/**
 * Whether a Host header names this computer.
 *
 * Accepted are "localhost", the computer's own name (for use on a home network with
 * HOST=0.0.0.0) and any plain IP address. IP addresses are safe because the attack above
 * needs a NAME: that is the only thing whose meaning an attacker can change.
 *
 * To run the app behind a web server with its own domain name, add that name here. Do
 * put a login in front of it.
 *
 * @param {string|undefined} header For example "localhost:3000" or "[::1]:3000".
 * @returns {boolean}
 */
export function isOwnHost(header) {
  let name;
  // The URL parser removes the port and deals with IPv6, which it keeps in brackets.
  try { name = new URL(`http://${header}`).hostname; } catch { return false; }
  const own = os.hostname().toLowerCase();
  return name === 'localhost'
    || isIP(name.replace(/^\[|\]$/g, '')) !== 0
    || name === own
    || name === `${own}.local`;
}

/**
 * Whether a request was sent by a page of another website.
 *
 * @param {import('node:http').IncomingHttpHeaders} headers
 * @returns {boolean}
 */
export function isFromOtherSite(headers) {
  // Current browsers say it outright. "none" means that the user did it, for example by
  // typing the address. Note that "same-site" is refused: another program's page on
  // http://localhost:8080 counts as the same SITE as ours, but not as the same ORIGIN.
  const site = headers['sec-fetch-site'];
  if (site) return site !== 'same-origin' && site !== 'none';

  // Older browsers only send Origin, and only with some requests. No Origin at all means
  // it wasn't a web page, but for example our own launcher asking if we are running.
  if (!headers.origin) return false;
  // Origin can also be the word "null", which isn't a valid URL. Refuse that as well.
  try { return new URL(headers.origin).host !== headers.host; } catch { return true; }
}

/**
 * Express middleware that applies both checks. It has to be registered before all routes.
 *
 * The second check is only for the API. Following a link from another website to our start
 * page is harmless and should simply work.
 */
export function guard(req, res, next) {
  if (!isOwnHost(req.headers.host)
    || (req.path.startsWith('/api/') && isFromOtherSite(req.headers))) {
    return res.status(403).json({ error: 'This app can only be used from its own page.' });
  }
  next();
}
