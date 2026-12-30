import { Router } from 'express';
import { findGameServer, GameServerConfig, gameServers } from '../config';
import { cleanMotd, getServerStatus } from '../gameServer/status';
import { expiryDay, isActive, realmSettings } from '../realm';
import { getRealm, updatePanel } from '../sessions/store';

const router = Router();

// Online since: when Minecraft came up (its "up" event, which the Discord
// status message counts from too), else when the machine was created.
async function onlineSince(server: GameServerConfig, created?: Date) {
  try {
    const panel = await updatePanel(server.id, {});
    if (panel?.state === 'up' && panel.upAt) return panel.upAt;
  } catch (err) {
    console.warn('No status message record for the online time', err);
  }
  return created?.toISOString() ?? null;
}

async function statusOf(server: GameServerConfig) {
  const { state, ping, since } = await getServerStatus({ server });
  return {
    slug: server.slug,
    label: server.label,
    server: server.id,
    state,
    online: state === 'online',
    playerCount: ping?.playersOnline ?? 0,
    maxPlayers: ping?.playersMax ?? null,
    motd: ping ? cleanMotd(ping.motd) : null,
    since: state === 'online' ? await onlineSince(server, since) : null,
  };
}

// Every server's status, checked in parallel.
router.get('/servers', async (_req, res) => {
  res.json({ servers: await Promise.all(gameServers.map(statusOf)) });
});

router.get('/servers/:slug', async (req, res) => {
  const server = findGameServer(req.params.slug);
  if (!server) {
    res.status(404).json({ error: 'unknown server' });
    return;
  }
  res.json(await statusOf(server));
});

// The Bedrock Realm: paid up or not, from the date its admin keeps in
// Discord. Nothing about who plays.
router.get('/realm', async (_req, res) => {
  try {
    const { until, settings, addons } = await getRealm();
    const active = isActive(until);
    res.json({
      active,
      until: active ? until : null,
      expiredOn: !active && until ? expiryDay(until) : null, // the day it stopped
      settings: realmSettings(settings),
      addons: Array.isArray(addons) ? addons.filter((a) => typeof a === 'string') : [],
    });
  } catch (err) {
    console.error('Realm status failed', err);
    res.status(503).json({ error: 'unavailable' });
  }
});

// The original Classic-only path, for pages still open from before.
router.get('/java-server-status', async (_req, res) => {
  res.json(await statusOf(gameServers[0]));
});

export default router;
