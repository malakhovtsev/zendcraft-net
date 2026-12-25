import { Router } from 'express';
import { gameServer, javaServer } from '../config';
import { findServer } from '../gameServer/hetzner';
import { LegacyStatus, pingLegacy } from '../minecraft/legacyPing';

// How long a freshly created server may take to answer before it counts as
// offline rather than still waking up.
const WAKE_GRACE_MS = 15 * 60_000;

type State = 'online' | 'waking' | 'sleeping' | 'offline';

const router = Router();

router.get('/java-server-status', async (_req, res) => {
  const reply = (state: State, ping?: LegacyStatus) =>
    res.json({
      server: 'java-1.5.2',
      state,
      online: state === 'online',
      playerCount: ping?.playersOnline ?? 0,
      maxPlayers: ping?.playersMax ?? null,
      // Minecraft colour codes (e.g. "§a") would show up as literal text.
      motd: ping ? ping.motd.replace(/§./g, '') : null,
    });

  let createdAt: Date | null = null;
  if (gameServer.hetznerToken) {
    try {
      const server = await findServer(gameServer.hetznerToken, gameServer.name);
      // No server: asleep. Answer right away instead of waiting for a ping
      // to an address nobody has anymore to time out.
      if (!server) return reply('sleeping');
      createdAt = server.created;
    } catch (err) {
      console.warn('Hetzner lookup failed; falling back to the ping alone', err);
    }
  }

  try {
    const status = await pingLegacy(javaServer.host, javaServer.port);
    return reply('online', status);
  } catch {
    const justCreated = createdAt !== null && Date.now() - createdAt.getTime() < WAKE_GRACE_MS;
    return reply(justCreated ? 'waking' : 'offline');
  }
});

export default router;
