// app.js (browser): everything the page does.
//
// Plain JavaScript, without a framework or build step: this exact file is what the
// browser runs. Edit it, reload the page, and you see the change.
//
// The page is a small state machine:
//
//   START     only the link box is visible
//     |  lookup()
//   CHOOSE    title, quality and list of videos      setMode('choose')
//     |  Download button
//   RUNNING   progress bars and a Cancel button      setMode('running')
//     |  finish()
//   CHOOSE    again, now with Save, ZIP and Retry buttons
//
// Home goes back to START from anywhere.
//
// The page never talks to YouTube itself, except for the small preview pictures.
// All real work is done by the server, through the API at the top of
// server/app.js.
//
// SECURITY: titles and channel names come from strangers on the internet. They are
// always inserted with textContent, never with innerHTML, so a title that contains
// HTML is shown as text and cannot run as code. Please keep it that way.

/**
 * Short for querySelector: finds the first element that matches a CSS selector, in
 * the whole page or within `root`. Used everywhere below.
 */
const $ = (selector, root = document) => root.querySelector(selector);

// The quality choices, best first: [kilobits per second, explanation]. The numbers
// must also be in QUALITIES in server/ytdlp.js, or the server refuses them. The
// sizes follow from the bitrate: 320 kbit/s is 40 kB a second, or 2.4 MB a minute.
const QUALITIES = [
  ['320', 'Largest files, about 2.4 MB a minute. YouTube\'s own audio is around 130–160 kbps, so this won\'t sound better than 192.'],
  ['256', 'About 1.9 MB a minute.'],
  ['192', 'About 1.4 MB a minute. Keeps essentially everything YouTube provides.'],
  ['160', 'About 1.2 MB a minute.'],
  ['128', 'About 1 MB a minute. Fine for most listening.'],
  ['96', 'About 0.7 MB a minute. Good for speech.'],
  ['64', 'About 0.5 MB a minute. Smallest files, speech only.'],
];

// The state of the page. Nearly everything depends on these four variables.
//
// - info: the server's answer about the link (see fetchVideo and fetchPlaylist in
//   server/ytdlp.js), or null on the start screen.
// - rows: ties each video to its place on the screen: its element and its
//   checkbox.
// - job: the running or last finished download, or null. Its rows and states lists
//   run in parallel: states[3] is the latest news about rows[3].
// - lookupId: see below at lookup(). It solves the problem of answers that arrive
//   when the user has already moved on.
let info = null;   // what the link points at
let rows = [];     // one per item: { item, el, box }
let job = null;    // { id, rows, stream, finished }
let lookupId = 0;  // goes up whenever the page moves on, so late answers are ignored

// ---------- quality ----------

// Build the quality buttons from the list above and select the one used last time.
// localStorage is a small store that the browser keeps for each site between
// visits.
//
// They are ordinary radio buttons that CSS makes look like a row of buttons, so
// the keyboard and screen readers work without extra effort.
const savedQuality = localStorage.getItem('quality') ?? '192';
for (const [value] of QUALITIES) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), {
    type: 'radio', name: 'quality', value, checked: value === savedQuality,
  });
  const text = Object.assign(document.createElement('span'), { textContent: `${value} kbps` });
  label.append(input, text);
  $('.segments').append(label);
}

/**
 * The selected quality. The fallback covers a saved value that no longer exists.
 */
const quality = () => $('input[name=quality]:checked')?.value ?? '192';

/**
 * Shows the explanation that belongs to the selected quality.
 */
function showQualityNote() {
  $('#quality-note').textContent = QUALITIES.find(([value]) => value === quality())[1];
}

// Events "bubble" up from the radio buttons, so one listener on the group is
// enough. Remember the choice for next time.
$('#quality').addEventListener('change', () => {
  localStorage.setItem('quality', quality());
  showQualityNote();
});
showQualityNote();

// ---------- helpers ----------

/**
 * Sends JSON to the server with POST and returns the JSON answer.
 *
 * Every kind of failure becomes an Error with a sentence that can be shown to the
 * user, so callers need only one catch block.
 *
 * @param {string} path For example '/api/info'.
 * @param {object} body Sent as JSON.
 * @returns {Promise<object>}
 */
async function api(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  // fetch() fails only if there was no answer at all. An answer such as "404" is
  // NOT a failure to fetch(), which is why res.ok is checked separately below.
  } catch {
    throw new Error('Can\'t reach the app\'s server. Is it still running?');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

/**
 * Shows a line of text under the link box, or hides that line when called without
 * text. The element has role="status", so screen readers read out each change.
 */
function message(text, isError = false) {
  const el = $('#message');
  el.textContent = text ?? '';
  el.hidden = !text;
  el.classList.toggle('error', isError);
}

/**
 * plural(1, 'file') is "1 file", and plural(3, 'file') is "3 files".
 */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Formats a number of seconds as people write it: 75 becomes "1:15", and 3700
 * becomes "1:01:40". An unknown duration becomes an empty text. ("== null" is also
 * true for undefined.)
 */
function clock(seconds) {
  if (seconds == null) return '';
  const s = Math.round(seconds);
  // Hours, minutes, seconds. Drop the hours when there are none, and add a leading
  // zero to every part but the first.
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  if (!parts[0]) parts.shift();
  return parts.map((p, i) => (i ? String(p).padStart(2, '0') : p)).join(':');
}

/**
 * Makes the browser download an address, just as if the user had clicked a link to
 * it. Browsers offer no direct way to do this from a script, so make a real link,
 * click it and remove it again.
 */
function save(href) {
  const a = Object.assign(document.createElement('a'), { href, download: '' });
  document.body.append(a);
  a.click();
  a.remove();
}

// ---------- looking up a link ----------

/**
 * Asks the server what the link in the box points at, and shows the result.
 *
 * STALE ANSWERS. The user may press Home, or look up something else, while we
 * wait. The old answer still arrives later and must not overwrite the new screen.
 * So each lookup takes a number, and anything that moves the page on raises
 * lookupId. If our number is no longer the current one when the answer comes, we
 * ignore it.
 *
 * @param {'video'|'playlist'} scope Which one to take if the link contains both.
 */
async function lookup(scope) {
  const id = ++lookupId;
  dropJob();
  $('#result').hidden = true;
  $('#find').disabled = true;
  // Only a rough guess, to set expectations while waiting. The server really
  // decides.
  message(scope === 'playlist' || /[?&]list=/.test($('#url').value)
    ? 'Reading the link. Playlists can take a few seconds…' : 'Reading the link…');
  try {
    const data = await api('/api/info', { url: $('#url').value, scope });
    if (id !== lookupId) return;
    info = data;
    message();
    renderResult();
  } catch (err) {
    if (id === lookupId) message(err.message, true);
  } finally {
    if (id === lookupId) $('#find').disabled = false;
  }
}

// Listening for "submit" covers both a click on Find and the Enter key. Without
// preventDefault() the browser would reload the page.
$('#link-form').addEventListener('submit', (event) => {
  event.preventDefault();
  lookup('video');
});

// For a link with both IDs: look the same link up again, but as the other kind.
$('#switch-scope').addEventListener('click', () => {
  lookup(info.type === 'video' ? 'playlist' : 'video');
});

/**
 * Draws the result area from `info`: title, summary and one row for each video. It
 * rebuilds everything, so it also serves to reset the list after Cancel.
 */
function renderResult() {
  const isList = info.type === 'playlist';
  $('#result-title').textContent = info.title;

  // The line under the title. Parts that are unknown are empty, and are filtered
  // out.
  const notes = isList
    ? [plural(info.items.length, 'video')]
    : [info.items[0].channel, clock(info.items[0].duration)];
  if (info.unavailable) notes.push(`${info.unavailable} private or deleted, skipped`);
  if (info.truncated) notes.push(`only the first ${info.items.length} are shown`);
  $('#result-meta').textContent = notes.filter(Boolean).join(' · ');

  $('#switch-scope').hidden = !info.hasBoth;
  $('#switch-scope').textContent = isList
    ? 'Get only the linked video' : 'This video is in a playlist. Get the whole playlist';

  // Each row is a copy of the <template> in index.html. That keeps the HTML in the
  // HTML file, instead of building it out of pieces here.
  rows = info.items.map((item) => {
    const el = $('#item-template').content.firstElementChild.cloneNode(true);
    const box = $('input', el);
    $('img', el).src = item.thumbnail;
    $('.title', el).textContent = item.title;
    $('.title', el).title = item.title;
    $('.sub', el).textContent = [item.channel, clock(item.duration)].filter(Boolean).join(' · ');
    // The checkbox has no visible label of its own, so give screen readers one.
    // For a single video there is nothing to choose, so it is hidden, but it stays
    // checked because chosen() depends on it.
    box.setAttribute('aria-label', item.title);
    box.hidden = !isList;
    return { item, el, box };
  });
  $('#items').replaceChildren(...rows.map((row) => row.el));
  $('#select-all').checked = true;
  setMode('choose');
  $('#result').hidden = false;
}

// ---------- choosing ----------

/**
 * The rows whose checkbox is ticked.
 */
const chosen = () => rows.filter((row) => row.box.checked);

/**
 * Switches the page between choosing and downloading: which buttons are visible,
 * and what can be changed. While a download runs, the inputs are locked so that
 * the screen always matches what is being downloaded.
 *
 * @param {'choose'|'running'} mode
 */
function setMode(mode) {
  const running = mode === 'running';
  const isList = info.type === 'playlist';
  $('#quality').disabled = running;
  $('#url').disabled = running;
  $('#find').disabled = running;
  $('#switch-scope').disabled = running;
  $('#cancel').hidden = !running;
  $('#zip').hidden = true;
  $('#retry').hidden = true;
  $('#download').hidden = running;
  $('#select-all-label').hidden = !isList || running;
  for (const row of rows) row.box.disabled = running;
  showChoice();
}

/**
 * Updates everything that depends on which boxes are ticked.
 */
function showChoice() {
  const count = chosen().length;
  $('#download').disabled = count === 0;
  $('#download').textContent = info.type === 'playlist'
    ? `Download ${plural(count, 'MP3')}` : 'Download MP3';
  $('#select-all').checked = count === rows.length;
  // "Indeterminate" is the dash that a checkbox shows for "some, but not all".
  $('#select-all').indeterminate = count > 0 && count < rows.length;
}

// One listener on the whole list handles all of its checkboxes, thanks to
// bubbling.
$('#items').addEventListener('change', showChoice);
$('#select-all').addEventListener('change', (event) => {
  for (const row of rows) row.box.checked = event.target.checked;
  showChoice();
});

// ---------- downloading ----------

/**
 * Lets go of the current job, and cancels it on the server if it is still running.
 *
 * "keepalive" lets the request finish even when the page is just closing. Errors
 * are ignored: if the server can't be reached, there is nothing left to cancel.
 */
function dropJob() {
  if (!job) return;
  job.stream?.close();
  // A finished job may still be saving to disk; the server clears it later.
  if (!job.finished) fetch(`/api/jobs/${job.id}`, { method: 'DELETE', keepalive: true }).catch(() => {});
  job = null;
}

// Start a download of the ticked videos: tidy up the rows, ask the server for a
// job, then follow its progress.
$('#download').addEventListener('click', async () => {
  dropJob();
  // See "stale answers" at lookup(): remember where we are, to notice if the user
  // leaves.
  const ticket = lookupId;
  const picked = chosen();
  for (const row of rows) {
    row.el.className = '';
    $('.save', row.el).hidden = true;
    $('progress', row.el).hidden = true;
  }
  setMode('running');
  message(`Preparing ${plural(picked.length, 'file')}…`);
  try {
    const { id } = await api('/api/jobs', {
      ids: picked.map((row) => row.item.id), quality: quality(), title: info.title,
    });
    // The user pressed Home or Cancel while the job was being created. It exists
    // on the server now, but nobody wants it any more, so cancel it there.
    if (ticket !== lookupId) {
      fetch(`/api/jobs/${id}`, { method: 'DELETE' }).catch(() => {});
      return;
    }
    follow({ id, rows: picked, states: [] });
  } catch (err) {
    if (ticket !== lookupId) return;
    setMode('choose');
    message(err.message, true);
  }
});

// Tick only the videos that failed, then do exactly what the Download button does.
$('#retry').addEventListener('click', () => {
  const failed = new Set(job.rows.filter((_, i) => job.states[i].status === 'failed'));
  for (const row of rows) row.box.checked = failed.has(row);
  $('#download').click();
});

// Raising lookupId also covers a job that is still being created at this moment.
$('#cancel').addEventListener('click', () => {
  lookupId++;
  dropJob();
  renderResult();
  message('Cancelled.');
});

/**
 * Follows a job's progress through server-sent events. EventSource keeps one
 * connection open and calls the listeners for each message.
 *
 * @param {{id: string, rows: Array, states: Array}} next The new job.
 */
function follow(next) {
  job = next;
  job.stream = new EventSource(`/api/jobs/${job.id}/events`);
  // One video changed. state.index is its position in the list of IDs that we
  // sent, which is also its position in job.rows.
  job.stream.addEventListener('item', (event) => {
    const state = JSON.parse(event.data);
    job.states[state.index] = state;
    showItem(job.rows[state.index].el, state);
    const settled = job.states.filter((s) => s?.status === 'done' || s?.status === 'failed').length;
    message(`${settled} of ${job.rows.length} finished`);
  });
  job.stream.addEventListener('finished', finish);
  job.stream.onerror = () => {
    // EventSource reconnects by itself after a hiccup, and the server then sends
    // the full state again, so we only need to say what is going on. CLOSED means
    // that it has given up, because the server answered but doesn't know the job:
    // it was restarted.
    if (job?.stream.readyState !== EventSource.CLOSED) return message('Connection lost. Reconnecting…');
    job = null;
    setMode('choose');
    message('The server restarted and the download was lost. Start it again.', true);
  };
}

/**
 * Updates one row: status text, progress bar and Save button.
 *
 * @param {HTMLElement} el The row.
 * @param {object} state The item as sent by the server; see publicItem in
 *   server/jobs.js.
 */
function showItem(el, state) {
  const bar = $('progress', el);
  const link = $('.save', el);
  // Lets the style sheet react to the status, e.g. ".failed .sub" is red.
  el.className = state.status;
  bar.hidden = !['downloading', 'converting'].includes(state.status);
  // A progress bar without a value shows an animation that means "busy". Use that for
  // the parts of converting without a percentage: the very beginning (0), or all of it if
  // the length of the video is unknown, and adding the tags at the end (1).
  if (state.status === 'converting' && [0, 1].includes(state.progress)) bar.removeAttribute('value');
  else bar.value = state.progress;
  // A small table instead of a chain of ifs: pick the text that belongs to the
  // status.
  $('.sub', el).textContent = {
    queued: 'Waiting',
    downloading: state.progress ? `Downloading ${Math.round(state.progress * 100)}%` : 'Downloading',
    converting: { 0: 'Converting', 1: 'Adding tags and cover' }[state.progress]
      ?? `Converting ${Math.round(state.progress * 100)}%`,
    done: ['Ready', state.channel].filter(Boolean).join(' · '),
    failed: state.error,
  }[state.status];
  if (state.status === 'done') {
    link.href = `/api/jobs/${job.id}/files/${state.index}`;
    link.download = '';
    link.setAttribute('aria-label', `Save ${state.name}`);
    link.hidden = false;
  }
}

/**
 * All videos are done or failed: hand over the files and show what can be done
 * next.
 */
function finish() {
  job.stream.close();
  job.finished = true;
  const ready = job.states.filter((s) => s.status === 'done');
  const failed = job.states.length - ready.length;
  setMode('choose');
  if (failed && info.type === 'playlist') {
    $('#retry').textContent = `Retry ${failed} failed`;
    $('#retry').hidden = false;
  }

  if (!ready.length) {
    message(failed === 1 ? 'The download failed.' : 'None of the downloads worked.', true);
    return;
  }
  // One file is saved as an MP3. Several come as one ZIP, because browsers block
  // pages that start many downloads at once. The ZIP button stays, to save it
  // again.
  if (ready.length === 1) save(`/api/jobs/${job.id}/files/${ready[0].index}`);
  else {
    $('#zip').href = `/api/jobs/${job.id}/zip`;
    $('#zip').hidden = false;
    $('#download').hidden = true;
    save($('#zip').href);
  }
  message(`${plural(ready.length, 'file')} saved to your downloads${failed ? `. ${failed} failed, see below` : ''}.`);
}

// After a finished download, the main button is "Save all as ZIP". As soon as the
// user changes the selection or the quality, that ZIP no longer matches what is on
// the screen, so offer Download again.
for (const selector of ['#items', '#select-all', '#quality']) {
  $(selector).addEventListener('change', () => {
    if (!job?.finished) return;
    $('#zip').hidden = true;
    $('#retry').hidden = true;
    $('#download').hidden = false;
  });
}

// ---------- home ----------

// Back to an empty start screen. Everything that lookup() or setMode() can change
// has to be undone here, so if you add something there, check this list too. The
// chosen quality is kept on purpose.
$('#home').addEventListener('click', () => {
  const running = !$('#cancel').hidden && !$('#result').hidden;
  if (running && !confirm('Stop the download and go back to the start?')) return;
  lookupId++;
  dropJob();
  info = null;
  rows = [];
  $('#items').replaceChildren();
  $('#result').hidden = true;
  $('#cancel').hidden = true;
  message();
  $('#find').disabled = false;
  $('#url').disabled = false;
  $('#url').value = '';
  $('#url').focus();
});

// ---------- new version ----------

/**
 * Shows a notice if there is a newer version of the app. The reasons for having it, and
 * for not updating automatically, are in server/updates.js.
 *
 * Nothing waits for this, so the page can be used right away. If anything goes wrong there
 * is simply no notice, because it has nothing to do with what the user came for.
 */
async function showUpdate() {
  try {
    const { current, newer, url } = await (await fetch('/api/update')).json();
    if (!newer) return;
    $('#update span').textContent = `Version ${newer} is available. You have ${current}.`;
    $('#update a').href = url;
    $('#update').hidden = false;
  } catch {
    // No notice.
  }
}
showUpdate();

// ---------- stopping with the page ----------

// PRESENCE: when the app was started by a launcher, the server runs for as long as
// a page is open. Holding this connection open is how it knows about us. The
// server's side, and the reasons for all of this, are in server/presence.js.
//
// With `npm start`, the server answers 204 instead. Then "ready" never comes,
// `launched` stays false, and the presence code below does nothing.
//
// pageId only has to differ between open pages; it isn't a secret.
const pageId = Math.random().toString(36).slice(2);
const presence = new EventSource(`/api/presence/${pageId}`);
let launched = false;
presence.addEventListener('ready', () => {
  launched = true;
  if (document.hidden) tellVisibility();
});

/**
 * Tells the server whether this tab is in the background, because browsers may put
 * such tabs to sleep, and that must not look like closing the page.
 */
function tellVisibility() {
  if (!launched) return;
  // A page that is being CLOSED also becomes hidden for a moment. Waiting a second
  // means that it never gets to report that, since it no longer exists by then.
  setTimeout(() => {
    const state = document.hidden ? 'hidden' : 'visible';
    fetch(`/api/presence/${pageId}/${state}`, { method: 'POST' }).catch(() => {});
  }, 1000);
}
document.addEventListener('visibilitychange', tellVisibility);

// The connection was lost. Wait a moment and ask again, to be sure that the server
// is really gone. If it is, replace the page with a message, and try to close it.
// Browsers only let a script close a tab in some cases, hence the message.
presence.onerror = async () => {
  if (!launched) return;
  // Make sure it's really gone, not a hiccup.
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  if (await fetch('/api/health').catch(() => null)) return;
  presence.close();
  $('main').hidden = true;
  $('#stopped').hidden = false;
  window.close(); // Browsers may refuse this, hence the message.
};

// The page is being closed or reloaded: say goodbye, so the server can stop
// sooner. sendBeacon() is made for this moment; a normal request could be cut off.
// It can still get lost, so the server doesn't depend on it.
addEventListener('pagehide', () => {
  presence.close();
  if (launched) navigator.sendBeacon(`/api/presence/${pageId}/leave`);
});

// Browsers can keep a page in memory and show it again with the Back button. Its
// connections are gone by then, so load it afresh.
addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });

// Leaving in the middle of a download cancels it, rather than letting the server
// fetch files that nobody will receive.
addEventListener('pagehide', () => { if (job && !job.finished) dropJob(); });
