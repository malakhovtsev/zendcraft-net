import { createHash, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import { gameServers, sessions } from '../config';
import { refreshLeaderboard } from '../discord/leaderboard';
import { setLiveDot } from '../discord/liveDot';
import { updatePanel } from '../discord/panel';
import { applyEvents } from '../sessions/events';
import * as store from '../sessions/store';
import { GameEvent } from '../sessions/types';

// The game server's agent reports joins, leaves and stops here. It's the only
// writer, so it authenticates with a shared token. Not in Authorization:
// CloudFront replaces that header with its own signature on the way here.

// Every configured game server (GAME_SERVERS, from servers.json) may report.
const SERVERS = new Set(gameServers.map((s) => s.id));
const PLAYER = /^[A-Za-z0-9_]{1,16}$/;
const MAX_EVENTS = 100;

const digest = (s: string) => createHash('sha256').update(s).digest();

function authorized(token: string | undefined): boolean {
  if (!sessions.eventsToken || !token) return false;
  // Equal-length digests, so the comparison takes the same time either way.
  return timingSafeEqual(digest(token), digest(sessions.eventsToken));
}

// A distance in blocks: a whole number, and no more than anyone could travel.
const validBlocks = (b: unknown) => Number.isInteger(b) && (b as number) >= 0 && (b as number) <= 10_000_000;
const shortText = (t: unknown) => typeof t === 'string' && t.length <= 200;
const STAT_KEYS = ['seconds', 'blocks', 'deaths', 'mobKills', 'placed'];
const validStats = (s: unknown) =>
  typeof s === 'object' &&
  s !== null &&
  Object.keys(s).length === STAT_KEYS.length &&
  STAT_KEYS.every((k) => Number.isInteger((s as Record<string, unknown>)[k]) && ((s as Record<string, number>)[k] >= 0) && (s as Record<string, number>)[k] <= 1e12);

function validEvent(e: unknown): e is GameEvent {
  if (typeof e !== 'object' || e === null) return false;
  const { type, player, at, reason, blocks, cause, stats } = e as Record<string, unknown>;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return false;
  if (type === 'alive') {
    const { sleepsAt } = e as Record<string, unknown>;
    return sleepsAt === undefined || (typeof sleepsAt === 'string' && sleepsAt.length <= 40 && !Number.isNaN(Date.parse(sleepsAt)));
  }
  if (type === 'up' || type === 'wake-failed') return true;
  if (type === 'billed') {
    const { machine, serverType, hours } = e as Record<string, unknown>;
    return (
      typeof machine === 'string' && /^[0-9]{1,20}$/.test(machine) &&
      typeof serverType === 'string' && /^[a-z0-9]{1,20}$/.test(serverType) &&
      Number.isInteger(hours) && (hours as number) >= 1 && (hours as number) <= 744
    );
  }
  if (type === 'stop') {
    if (blocks === undefined) return true;
    if (typeof blocks !== 'object' || blocks === null || Array.isArray(blocks)) return false;
    const entries = Object.entries(blocks);
    return entries.length <= 100 && entries.every(([name, b]) => PLAYER.test(name) && validBlocks(b));
  }
  if (type !== 'join' && type !== 'leave' && type !== 'death' && type !== 'stats') return false;
  if (typeof player !== 'string' || !PLAYER.test(player)) return false;
  if (type === 'death') return shortText(cause);
  if (type === 'stats') return validStats(stats);
  if (type === 'join') return true;
  return (reason === undefined || shortText(reason)) && (blocks === undefined || validBlocks(blocks));
}

// For the status message: when it came up (its timer), since when nobody's
// been on, and when the agent says it'll sleep (its "sleeps in 16 minutes").
// The agent says "up" twice a wake, so only the first counts; joins and
// leaves move "empty since"; each alive brings the agent's own sleep time.
async function upTimes(server: string, events: GameEvent[]): Promise<store.PanelRecord> {
  const times: store.PanelRecord = {};
  const up = events.find((e) => e.type === 'up');
  if (up && (await store.updatePanel(server, {}))?.state !== 'up') {
    times.upAt = up.at;
    times.emptySince = up.at;
    times.sleepsAt = '';
  }
  const moved = [...events].reverse().find((e) => e.type === 'join' || e.type === 'leave');
  if (moved) times.emptySince = (await store.listOnline(server)).length ? '' : moved.at;
  const latest = [...events].reverse().find((e) => ['alive', 'join', 'leave', 'up'].includes(e.type));
  if (latest?.type === 'alive') times.sleepsAt = latest.sleepsAt ?? '';
  else if (latest?.type === 'join') times.sleepsAt = '';
  return times;
}

const router = Router();

router.post('/game-events', express.json({ limit: '64kb' }), async (req, res) => {
  if (!authorized(req.get('x-game-events-token'))) return res.status(401).json({ error: 'unauthorized' });

  const { server, events } = req.body ?? {};
  if (!SERVERS.has(server)) return res.status(400).json({ error: 'unknown server' });
  if (!Array.isArray(events) || events.length > MAX_EVENTS || !events.every(validEvent)) {
    return res.status(400).json({ error: `events must be up to ${MAX_EVENTS} join, leave, death, stats, up, alive, stop or billed events` });
  }

  await applyEvents(server, events);
  // A finished session or a death changes the leaderboard. Never fails the
  // events: the next change refreshes it anyway.
  const config = gameServers.find((s) => s.id === server)!;
  if (events.some((e: GameEvent) => !['join', 'up', 'alive', 'wake-failed', 'billed'].includes(e.type))) {
    try {
      await refreshLeaderboard(config);
    } catch (err) {
      console.error('Leaderboard not refreshed:', (err as Error).message);
    }
  }
  // Discord: the dot leading its status channel's name and its status
  // message. Up (or anyone joining or leaving, in case "up" was missed) means
  // online; stop means asleep; the wake workflow giving up means it failed.
  // An alive only refreshes a server that's up: one that arrives after the
  // stop (sent as the machine went to sleep) mustn't show it up again.
  const changes = (types: string[]) => [...events].reverse().find((e: GameEvent) => types.includes(e.type));
  let last = changes(['up', 'join', 'leave', 'stop', 'wake-failed']) ?? changes(['alive']);
  if (last?.type === 'alive' && (await store.updatePanel(config.id, {}))?.state !== 'up') last = undefined;
  if (last) {
    const live = last.type !== 'stop' && last.type !== 'wake-failed';
    // Not for the once-a-minute alive: a channel can only be renamed twice
    // in 10 minutes, and the dot is already green.
    if (last.type !== 'alive') {
      try {
        await setLiveDot(config, live ? 'green' : last.type === 'stop' ? 'orange' : 'red');
      } catch (err) {
        console.error('Live dot not updated:', (err as Error).message);
      }
    }
    try {
      await updatePanel(config, {
        state: live ? 'up' : last.type === 'stop' ? 'asleep' : 'failed',
        ...(live && (await upTimes(config.id, events))),
        // When it went to sleep: "last online 30 minutes ago"
        ...(last.type === 'stop' && { sleptAt: last.at }),
      });
    } catch (err) {
      console.error('Status message not updated:', (err as Error).message);
    }
  }
  res.json({ applied: events.length });
});

export default router;
