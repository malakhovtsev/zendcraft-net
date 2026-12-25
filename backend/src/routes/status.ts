import { Router } from 'express';
import { cleanMotd, getServerStatus } from '../gameServer/status';

const router = Router();

router.get('/java-server-status', async (_req, res) => {
  const { state, ping } = await getServerStatus();
  res.json({
    server: 'java-1.5.2',
    state,
    online: state === 'online',
    playerCount: ping?.playersOnline ?? 0,
    maxPlayers: ping?.playersMax ?? null,
    motd: ping ? cleanMotd(ping.motd) : null,
  });
});

export default router;
