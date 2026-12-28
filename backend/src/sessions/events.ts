import * as store from './store';
import { hourlyCost } from '../gameServer/prices';
import { GameEvent, Session } from './types';

const seconds = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 1000);

function session(player: string, start: string, end: string, reason?: string, blocks?: number): Session {
  return {
    player,
    start,
    end,
    seconds: seconds(start, end),
    ...(reason ? { reason } : {}),
    ...(blocks !== undefined ? { blocks } : {}),
  };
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
      await store.closeSession(server, session(open.player, open.since, event.at, event.reason, event.blocks));
    } else if (event.type === 'stats') {
      await store.putStats(server, event.player, event.at, event.stats);
    } else if (event.type === 'death') {
      await store.recordDeath(server, { player: event.player, at: event.at, cause: event.cause });
    } else if (event.type === 'billed') {
      await store.recordBilling(server, event.machine, event.hours, event.hours * hourlyCost(event.serverType), event.at);
    } else if (event.type === 'stop') {
      for (const open of online.filter((o) => o.since < event.at)) {
        const blocks = event.blocks?.[open.player];
        await store.closeSession(server, session(open.player, open.since, event.at, 'server stopped', blocks));
      }
    }
  }
}
