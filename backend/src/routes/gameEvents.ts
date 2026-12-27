import { createHash, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import { gameServers, sessions } from '../config';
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

function validEvent(e: unknown): e is GameEvent {
  if (typeof e !== 'object' || e === null) return false;
  const { type, player, at, reason } = e as Record<string, unknown>;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return false;
  if (type === 'stop') return true;
  if (type !== 'join' && type !== 'leave') return false;
  if (typeof player !== 'string' || !PLAYER.test(player)) return false;
  return reason === undefined || (typeof reason === 'string' && reason.length <= 200);
}

const router = Router();

router.post('/game-events', express.json({ limit: '64kb' }), async (req, res) => {
  if (!authorized(req.get('x-game-events-token'))) return res.status(401).json({ error: 'unauthorized' });

  const { server, events } = req.body ?? {};
  if (!SERVERS.has(server)) return res.status(400).json({ error: 'unknown server' });
  if (!Array.isArray(events) || events.length > MAX_EVENTS || !events.every(validEvent)) {
    return res.status(400).json({ error: `events must be up to ${MAX_EVENTS} join, leave or stop events` });
  }

  await applyEvents(server, events);
  res.json({ applied: events.length });
});

export default router;
