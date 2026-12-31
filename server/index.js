// index.js: the entry point for developers. This is what `npm start` runs.
//
// Started this way, the server runs until you press Ctrl+C. People who
// double-click a launcher get scripts/launch.js instead, which also opens the
// browser and stops the app when the page is closed. Both use start() from
// start.js for the actual work.

import { start } from './start.js';

// Settings come from environment variables, for example: PORT=8080 npm start
const port = Number(process.env.PORT ?? 3000);

// 127.0.0.1 means that only this computer can connect. HOST=0.0.0.0 also lets
// other devices on the network in. Be careful with that: the app has no login, so
// anyone who can reach it can use it.
const host = process.env.HOST ?? '127.0.0.1';

// ES modules allow "await" at the top level, so no wrapper function is needed.
try {
  await start({ port, host });
  console.log(`Open http://localhost:${port}`);
} catch (err) {
  // EADDRINUSE means that another program is already using this port. That is by
  // far the most likely problem, so it gets a helpful message. Exit code 1 tells
  // whatever started us that it failed.
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${port} is in use. Try: PORT=${port + 1} npm start`
    : err.message);
  process.exit(1);
}
