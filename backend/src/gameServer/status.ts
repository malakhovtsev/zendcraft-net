import { gameServer, javaServer } from '../config';
import { LegacyStatus, pingLegacy } from '../minecraft/legacyPing';
import { findServer } from './hetzner';

// How long a freshly created server may take to answer before it counts as
// offline rather than still waking up.
const WAKE_GRACE_MS = 15 * 60_000;

export type ServerState = 'online' | 'waking' | 'sleeping' | 'offline';

export interface ServerStatus {
  state: ServerState;
  ping?: LegacyStatus;
}

// Discord needs an answer within 3 s, so it passes shorter timeouts.
export async function getServerStatus({ hetznerTimeoutMs = 3000, pingTimeoutMs = 5000 } = {}): Promise<ServerStatus> {
  let createdAt: Date | null = null;
  if (gameServer.hetznerToken) {
    try {
      const server = await findServer(gameServer.hetznerToken, gameServer.name, hetznerTimeoutMs);
      // No server: asleep. Answer right away instead of waiting for a ping
      // to an address nobody has anymore to time out.
      if (!server) return { state: 'sleeping' };
      createdAt = server.created;
    } catch (err) {
      console.warn('Hetzner lookup failed; falling back to the ping alone', err);
    }
  }

  try {
    const ping = await pingLegacy(javaServer.host, javaServer.port, pingTimeoutMs);
    return { state: 'online', ping };
  } catch {
    const justCreated = createdAt !== null && Date.now() - createdAt.getTime() < WAKE_GRACE_MS;
    return { state: justCreated ? 'waking' : 'offline' };
  }
}

// Minecraft colour codes (e.g. "§a") would show up as literal text.
export function cleanMotd(motd: string): string {
  return motd.replace(/§./g, '');
}
