import { createHash, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import { gameServers, sessions } from '../config';
import { refreshLeaderboard } from '../discord/leaderboard';
import { setLiveDot } from '../discord/liveDot';
import { updatePanel } from '../discord/panel';
import { applyEvents } from '../sessions/events';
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

const router = Router();

router.post('/game-events', express.json({ limit: '64kb' }), async (req, res) => {
  if (!authorized(req.get('x-game-events-token'))) return res.status(401).json({ error: 'unauthorized' });

  const { server, events } = req.body ?? {};
  if (!SERVERS.has(server)) return res.status(400).json({ error: 'unknown server' });
  if (!Array.isArray(events) || events.length > MAX_EVENTS || !events.every(validEvent)) {
    return res.status(400).json({ error: `events must be up to ${MAX_EVENTS} join, leave, death, stats, up, stop or billed events` });
  }

  await applyEvents(server, events);
  // A finished session or a death changes the leaderboard. Never fails the
  // events: the next change refreshes it anyway.
  const config = gameServers.find((s) => s.id === server)!;
  if (events.some((e: GameEvent) => !['join', 'up', 'wake-failed', 'billed'].includes(e.type))) {
    try {
      await refreshLeaderboard(config);
    } catch (err) {
      console.error('Leaderboard not refreshed:', (err as Error).message);
    }
  }
  // Discord: the dot leading its status channel's name and its status
  // message. Up (or anyone joining or leaving, in case "up" was missed) means
  // online; stop means asleep; the wake workflow giving up means it failed.
  const last = [...events].reverse().find((e: GameEvent) => ['up', 'join', 'leave', 'stop', 'wake-failed'].includes(e.type));
  if (last) {
    const live = last.type !== 'stop' && last.type !== 'wake-failed';
    try {
      await setLiveDot(config, live ? 'green' : last.type === 'stop' ? 'orange' : 'red');
    } catch (err) {
      console.error('Live dot not updated:', (err as Error).message);
    }
    try {
      await updatePanel(config, { state: live ? 'up' : last.type === 'stop' ? 'asleep' : 'failed' });
    } catch (err) {
      console.error('Status message not updated:', (err as Error).message);
    }
  }
  res.json({ applied: events.length });
});

export default router;
