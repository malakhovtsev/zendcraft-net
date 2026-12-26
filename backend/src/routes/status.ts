import { Router } from 'express';
import { findGameServer, GameServerConfig, gameServers } from '../config';
import { cleanMotd, getServerStatus } from '../gameServer/status';

const router = Router();

async function statusOf(server: GameServerConfig) {
  const { state, ping } = await getServerStatus({ server });
  return {
    slug: server.slug,
    label: server.label,
    server: server.id,
    state,
    online: state === 'online',
    playerCount: ping?.playersOnline ?? 0,
    maxPlayers: ping?.playersMax ?? null,
    motd: ping ? cleanMotd(ping.motd) : null,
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

// The original Classic-only path, for pages still open from before.
router.get('/java-server-status', async (_req, res) => {
  res.json(await statusOf(gameServers[0]));
});

export default router;
