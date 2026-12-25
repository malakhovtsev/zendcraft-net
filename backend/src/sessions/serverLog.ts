import { GameEvent } from './types';

// Reads Minecraft 1.5.2's server.log into play events. The game server's
// agent follows the same rules live; this reads the history for the import.
//   2025-07-11 01:50:39 [INFO] Name[/1.2.3.4:5678] logged in with entity id 4329 at (...)
//   2025-07-11 01:50:45 [INFO] Name lost connection: disconnect.quitting
//   2025-07-11 03:00:00 [INFO] Stopping server
//   2025-07-11 03:05:00 [INFO] Starting minecraft server version 1.5.2
const LINE = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) \[INFO\] (.*)$/;
const JOIN = /^([A-Za-z0-9_]{1,16})\[\/[^\]]+\] logged in with entity id/;
const LEAVE = /^([A-Za-z0-9_]{1,16}) lost connection: (.*)$/;

// The servers run in UTC.
const iso = (stamp: string) => stamp.replace(' ', 'T') + 'Z';

export function parseServerLog(text: string): GameEvent[] {
  const events: GameEvent[] = [];
  let last: string | null = null;
  for (const line of text.split('\n')) {
    const m = LINE.exec(line);
    if (!m) continue;
    const at = iso(m[1]);
    const msg = m[2];
    let join: RegExpExecArray | null;
    let leave: RegExpExecArray | null;
    if ((join = JOIN.exec(msg))) {
      events.push({ type: 'join', player: join[1], at });
    } else if ((leave = LEAVE.exec(msg))) {
      events.push({ type: 'leave', player: leave[1], at, reason: leave[2].trim() });
    } else if (msg === 'Stopping server') {
      events.push({ type: 'stop', at });
    } else if (msg.startsWith('Starting minecraft server') && last) {
      // Started again without a clean stop (crash, power loss): whoever was
      // on left by the last line before it.
      events.push({ type: 'stop', at: last });
    }
    last = at;
  }
  return events;
}
