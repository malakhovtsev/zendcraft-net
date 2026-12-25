// One-off: loads past play sessions from a server.log into the table.
// Safe to re-run (sessions are keyed by start time and player).
//   AWS_PROFILE=zendcraft npx ts-node src/sessions/import.ts path/to/server.log [--dry-run]
import { readFileSync } from 'node:fs';
import { sessionsFromEvents } from './replay';
import { parseServerLog } from './serverLog';
import { putSessions } from './store';

async function main() {
  const [path, flag] = process.argv.slice(2);
  if (!path) throw new Error('usage: import.ts <server.log> [--dry-run]');
  const list = sessionsFromEvents(parseServerLog(readFileSync(path, 'utf8')));
  const hours = list.reduce((sum, s) => sum + s.seconds, 0) / 3600;
  const players = new Set(list.map((s) => s.player)).size;
  console.log(`${list.length} sessions, ${players} players, ${hours.toFixed(1)} hours`);
  if (flag === '--dry-run') return;
  await putSessions('java-1.5.2', list);
  console.log('Imported');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
