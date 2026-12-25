import { GameEvent, Session } from './types';

// The same rules as applyEvents, in memory: turns a whole log's events into
// finished sessions for the import.
export function sessionsFromEvents(events: GameEvent[]): Session[] {
  const open = new Map<string, string>();
  const done: Session[] = [];
  const close = (player: string, end: string, reason?: string) => {
    const start = open.get(player)!;
    open.delete(player);
    if (end <= start) return;
    done.push({ player, start, end, seconds: Math.round((Date.parse(end) - Date.parse(start)) / 1000), ...(reason ? { reason } : {}) });
  };
  for (const e of events) {
    if (e.type === 'join') {
      if (open.has(e.player)) close(e.player, e.at, 'rejoined');
      open.set(e.player, e.at);
    } else if (e.type === 'leave') {
      if (open.has(e.player)) close(e.player, e.at, e.reason);
    } else {
      for (const player of [...open.keys()]) close(player, e.at, 'server stopped');
    }
  }
  return done;
}
