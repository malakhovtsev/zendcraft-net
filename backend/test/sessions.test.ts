import { describe, expect, it } from 'vitest';
import { sessionsFromEvents } from '../src/sessions/replay';
import { parseServerLog } from '../src/sessions/serverLog';

const LOG = `
2025-07-11 01:41:36 [INFO] Starting minecraft server version 1.5.2
2025-07-11 01:50:00 [INFO] /203.0.113.5:4444 lost connection
2025-07-11 01:50:39 [INFO] Alex[/203.0.113.5:54026] logged in with entity id 4329 at (-230.5, 70.0, 142.5)
2025-07-11 01:52:00 [INFO] <Alex> I lost connection: ha
2025-07-11 02:00:39 [INFO] Sam[/198.51.100.7:50918] logged in with entity id 5809 at (1.0, 64.0, 2.0)
2025-07-11 02:10:39 [INFO] Alex lost connection: disconnect.quitting
2025-07-11 02:30:00 [INFO] Stopping server
2025-07-12 10:00:00 [INFO] Starting minecraft server version 1.5.2
2025-07-12 10:01:00 [INFO] Sam[/198.51.100.7:1] logged in with entity id 1 at (1.0, 64.0, 2.0)
2025-07-12 10:31:00 [INFO] Saving chunks
2025-07-12 11:00:00 [INFO] Starting minecraft server version 1.5.2
`;

describe('server.log', () => {
  const events = parseServerLog(LOG);

  it('reads joins, leaves and stops, and skips pings and chat', () => {
    expect(events).toEqual([
      { type: 'join', player: 'Alex', at: '2025-07-11T01:50:39Z' },
      { type: 'join', player: 'Sam', at: '2025-07-11T02:00:39Z' },
      { type: 'leave', player: 'Alex', at: '2025-07-11T02:10:39Z', reason: 'disconnect.quitting' },
      { type: 'stop', at: '2025-07-11T02:30:00Z' },
      { type: 'stop', at: '2025-07-11T02:30:00Z' }, // the next start, after a clean stop
      { type: 'join', player: 'Sam', at: '2025-07-12T10:01:00Z' },
      { type: 'stop', at: '2025-07-12T10:31:00Z' }, // crashed: ends at the last line
    ]);
  });

  it('turns them into sessions', () => {
    expect(sessionsFromEvents(events)).toEqual([
      { player: 'Alex', start: '2025-07-11T01:50:39Z', end: '2025-07-11T02:10:39Z', seconds: 1200, reason: 'disconnect.quitting' },
      { player: 'Sam', start: '2025-07-11T02:00:39Z', end: '2025-07-11T02:30:00Z', seconds: 1761, reason: 'server stopped' },
      { player: 'Sam', start: '2025-07-12T10:01:00Z', end: '2025-07-12T10:31:00Z', seconds: 1800, reason: 'server stopped' },
    ]);
  });

  it('closes a session when the same player joins again without leaving', () => {
    const list = sessionsFromEvents([
      { type: 'join', player: 'Alex', at: '2025-01-01T00:00:00Z' },
      { type: 'join', player: 'Alex', at: '2025-01-01T00:10:00Z' },
      { type: 'leave', player: 'Alex', at: '2025-01-01T00:20:00Z' },
    ]);
    expect(list.map((s) => [s.seconds, s.reason])).toEqual([
      [600, 'rejoined'],
      [600, undefined],
    ]);
  });
});
