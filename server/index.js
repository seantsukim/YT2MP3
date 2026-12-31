// `npm start`: runs until stopped with Ctrl+C. The double-click launchers use
// scripts/launch.js instead.
import { start } from './start.js';

const port = Number(process.env.PORT ?? 3000);
// Local only by default. Set HOST=0.0.0.0 to reach it from other devices.
const host = process.env.HOST ?? '127.0.0.1';

try {
  await start({ port, host });
  console.log(`Open http://localhost:${port}`);
} catch (err) {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${port} is in use. Try: PORT=${port + 1} npm start`
    : err.message);
  process.exit(1);
}
