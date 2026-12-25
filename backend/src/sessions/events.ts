import * as store from './store';
import { GameEvent, Session } from './types';

const seconds = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 1000);

function session(player: string, start: string, end: string, reason?: string): Session {
  return { player, start, end, seconds: seconds(start, end), ...(reason ? { reason } : {}) };
}

// Applies the game server's events in order. Safe to replay: a leave with no
// open session, or one older than it, is ignored.
export async function applyEvents(server: string, events: GameEvent[]) {
  for (const event of events) {
    const online = await store.listOnline(server);
    if (event.type === 'join') {
      const open = online.find((o) => o.player === event.player);
      if (open && open.since >= event.at) continue;
      // Joined again without a leave in between (missed event): close the old one.
      if (open) await store.closeSession(server, session(open.player, open.since, event.at, 'rejoined'));
      await store.markOnline(server, event.player, event.at);
    } else if (event.type === 'leave') {
      const open = online.find((o) => o.player === event.player);
      if (!open || open.since >= event.at) continue;
      await store.closeSession(server, session(open.player, open.since, event.at, event.reason));
    } else {
      for (const open of online.filter((o) => o.since < event.at)) {
        await store.closeSession(server, session(open.player, open.since, event.at, 'server stopped'));
      }
    }
  }
}
