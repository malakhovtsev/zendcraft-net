import { gameServer, GameServerConfig, gameServers } from '../config';
import { LegacyStatus, pingLegacy } from '../minecraft/legacyPing';
import { findServer } from './hetzner';

// How long a freshly created server may take to answer before it counts as
// offline rather than still waking up.
const WAKE_GRACE_MS = 15 * 60_000;

export type ServerState = 'online' | 'waking' | 'sleeping' | 'offline';

export interface ServerStatus {
  state: ServerState;
  ping?: LegacyStatus;
  since?: Date; // online: when the machine was created (woken), if known
}

// Discord needs an answer within 3 s, so it passes shorter timeouts.
export async function getServerStatus({
  server = gameServers[0],
  hetznerTimeoutMs = 3000,
  pingTimeoutMs = 5000,
}: { server?: GameServerConfig; hetznerTimeoutMs?: number; pingTimeoutMs?: number } = {}): Promise<ServerStatus> {
  let createdAt: Date | null = null;
  if (gameServer.hetznerToken) {
    try {
      const machine = await findServer(gameServer.hetznerToken, server.hetznerName, hetznerTimeoutMs);
      // No server: asleep. Answer right away instead of waiting for a ping
      // to an address nobody has anymore to time out.
      if (!machine || machine.goingToSleep) return { state: 'sleeping' };
      createdAt = machine.created;
    } catch (err) {
      console.warn('Hetzner lookup failed; falling back to the ping alone', err);
    }
  }

  try {
    const ping = await pingLegacy(server.host, server.port, pingTimeoutMs);
    return { state: 'online', ping, ...(createdAt && { since: createdAt }) };
  } catch {
    const justCreated = createdAt !== null && Date.now() - createdAt.getTime() < WAKE_GRACE_MS;
    return { state: justCreated ? 'waking' : 'offline' };
  }
}

// Minecraft colour codes (e.g. "§a") would show up as literal text.
export function cleanMotd(motd: string): string {
  return motd.replace(/§./g, '');
}
