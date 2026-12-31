const $ = (selector, root = document) => root.querySelector(selector);

const QUALITIES = [
  ['320', 'Largest files, about 2.4 MB a minute. YouTube\'s own audio is around 130–160 kbps, so this won\'t sound better than 192.'],
  ['256', 'About 1.9 MB a minute.'],
  ['192', 'About 1.4 MB a minute. Keeps essentially everything YouTube provides.'],
  ['160', 'About 1.2 MB a minute.'],
  ['128', 'About 1 MB a minute. Fine for most listening.'],
  ['96', 'About 0.7 MB a minute. Good for speech.'],
  ['64', 'About 0.5 MB a minute. Smallest files, speech only.'],
];

let info = null;   // what the link points at
let rows = [];     // one per item: { item, el, box }
let job = null;    // { id, rows, stream, finished }
let lookupId = 0;  // goes up whenever the page moves on, so late answers are ignored

// ---------- quality ----------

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
const quality = () => $('input[name=quality]:checked')?.value ?? '192';
function showQualityNote() {
  $('#quality-note').textContent = QUALITIES.find(([value]) => value === quality())[1];
}
$('#quality').addEventListener('change', () => {
  localStorage.setItem('quality', quality());
  showQualityNote();
});
showQualityNote();

// ---------- helpers ----------

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Can\'t reach the app\'s server. Is it still running?');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

function message(text, isError = false) {
  const el = $('#message');
  el.textContent = text ?? '';
  el.hidden = !text;
  el.classList.toggle('error', isError);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function clock(seconds) {
  if (seconds == null) return '';
  const s = Math.round(seconds);
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  if (!parts[0]) parts.shift();
  return parts.map((p, i) => (i ? String(p).padStart(2, '0') : p)).join(':');
}

function save(href) {
  const a = Object.assign(document.createElement('a'), { href, download: '' });
  document.body.append(a);
  a.click();
  a.remove();
}

// ---------- looking up a link ----------

async function lookup(scope) {
  const id = ++lookupId;
  dropJob();
  $('#result').hidden = true;
  $('#find').disabled = true;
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

$('#link-form').addEventListener('submit', (event) => {
  event.preventDefault();
  lookup('video');
});
$('#switch-scope').addEventListener('click', () => {
  lookup(info.type === 'video' ? 'playlist' : 'video');
});

function renderResult() {
  const isList = info.type === 'playlist';
  $('#result-title').textContent = info.title;

  const notes = isList
    ? [plural(info.items.length, 'video')]
    : [info.items[0].channel, clock(info.items[0].duration)];
  if (info.unavailable) notes.push(`${info.unavailable} private or deleted, skipped`);
  if (info.truncated) notes.push(`only the first ${info.items.length} are shown`);
  $('#result-meta').textContent = notes.filter(Boolean).join(' · ');

  $('#switch-scope').hidden = !info.hasBoth;
  $('#switch-scope').textContent = isList
    ? 'Get only the linked video' : 'This video is in a playlist. Get the whole playlist';

  rows = info.items.map((item) => {
    const el = $('#item-template').content.firstElementChild.cloneNode(true);
    const box = $('input', el);
    $('img', el).src = item.thumbnail;
    $('.title', el).textContent = item.title;
    $('.title', el).title = item.title;
    $('.sub', el).textContent = [item.channel, clock(item.duration)].filter(Boolean).join(' · ');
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

const chosen = () => rows.filter((row) => row.box.checked);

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

function showChoice() {
  const count = chosen().length;
  $('#download').disabled = count === 0;
  $('#download').textContent = info.type === 'playlist'
    ? `Download ${plural(count, 'MP3')}` : 'Download MP3';
  $('#select-all').checked = count === rows.length;
  $('#select-all').indeterminate = count > 0 && count < rows.length;
}

$('#items').addEventListener('change', showChoice);
$('#select-all').addEventListener('change', (event) => {
  for (const row of rows) row.box.checked = event.target.checked;
  showChoice();
});

// ---------- downloading ----------

function dropJob() {
  if (!job) return;
  job.stream?.close();
  // A finished job may still be saving to disk; the server clears it later.
  if (!job.finished) fetch(`/api/jobs/${job.id}`, { method: 'DELETE', keepalive: true }).catch(() => {});
  job = null;
}

$('#download').addEventListener('click', async () => {
  dropJob();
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

$('#retry').addEventListener('click', () => {
  const failed = new Set(job.rows.filter((_, i) => job.states[i].status === 'failed'));
  for (const row of rows) row.box.checked = failed.has(row);
  $('#download').click();
});

$('#cancel').addEventListener('click', () => {
  lookupId++;
  dropJob();
  renderResult();
  message('Cancelled.');
});

function follow(next) {
  job = next;
  job.stream = new EventSource(`/api/jobs/${job.id}/events`);
  job.stream.addEventListener('item', (event) => {
    const state = JSON.parse(event.data);
    job.states[state.index] = state;
    showItem(job.rows[state.index].el, state);
    const settled = job.states.filter((s) => s?.status === 'done' || s?.status === 'failed').length;
    message(`${settled} of ${job.rows.length} finished`);
  });
  job.stream.addEventListener('finished', finish);
  job.stream.onerror = () => {
    // The browser reconnects by itself unless the server refused.
    if (job?.stream.readyState !== EventSource.CLOSED) return message('Connection lost. Reconnecting…');
    job = null;
    setMode('choose');
    message('The server restarted and the download was lost. Start it again.', true);
  };
}

function showItem(el, state) {
  const bar = $('progress', el);
  const link = $('.save', el);
  el.className = state.status;
  bar.hidden = !['downloading', 'converting'].includes(state.status);
  if (state.status === 'converting') bar.removeAttribute('value');
  else bar.value = state.progress;
  $('.sub', el).textContent = {
    queued: 'Waiting',
    downloading: state.progress ? `Downloading ${Math.round(state.progress * 100)}%` : 'Downloading',
    converting: 'Converting and tagging',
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
  // One file downloads as an MP3; several come as one ZIP, because browsers
  // block pages that start many downloads at once.
  if (ready.length === 1) save(`/api/jobs/${job.id}/files/${ready[0].index}`);
  else {
    $('#zip').href = `/api/jobs/${job.id}/zip`;
    $('#zip').hidden = false;
    $('#download').hidden = true;
    save($('#zip').href);
  }
  message(`${plural(ready.length, 'file')} saved to your downloads${failed ? `. ${failed} failed, see below` : ''}.`);
}

// Changing the choice after a finished job offers a new download.
for (const selector of ['#items', '#select-all', '#quality']) {
  $(selector).addEventListener('change', () => {
    if (!job?.finished) return;
    $('#zip').hidden = true;
    $('#retry').hidden = true;
    $('#download').hidden = false;
  });
}

// ---------- home ----------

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

// ---------- stopping with the page ----------

// When started by a launcher, the server runs for as long as a page is open.
const pageId = Math.random().toString(36).slice(2);
const presence = new EventSource(`/api/presence/${pageId}`);
let launched = false;
presence.addEventListener('ready', () => {
  launched = true;
  if (document.hidden) tellVisibility();
});
function tellVisibility() {
  if (!launched) return;
  // A closing page also becomes hidden. The delay means it never gets to say so.
  setTimeout(() => {
    const state = document.hidden ? 'hidden' : 'visible';
    fetch(`/api/presence/${pageId}/${state}`, { method: 'POST' }).catch(() => {});
  }, 1000);
}
document.addEventListener('visibilitychange', tellVisibility);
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
addEventListener('pagehide', () => {
  presence.close();
  if (launched) navigator.sendBeacon(`/api/presence/${pageId}/leave`);
});
// Coming back with the Back button restores a page whose connections are gone.
addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });

// Leaving mid-download stops the work instead of fetching files nobody will get.
addEventListener('pagehide', () => { if (job && !job.finished) dropJob(); });
