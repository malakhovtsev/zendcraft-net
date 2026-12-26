// Asks Hetzner whether the on-demand game server exists right now. Between
// play sessions it is deleted, so "no server" means sleeping, not broken.

export interface HetznerServer {
  status: string; // initializing, starting, running, stopping, off, ...
  created: Date;
  // Saving its world and about to delete itself (labelled by the server's
  // own sleep): counts as asleep, and a wake waits for it to be gone.
  goingToSleep: boolean;
}

const CACHE_MS = 20_000;

// Per server name: one server's answer must never stand in for another's.
const cache = new Map<string, { at: number; server: HetznerServer | null }>();

export async function findServer(
  token: string,
  name: string,
  timeoutMs = 3000,
  maxAgeMs = CACHE_MS,
): Promise<HetznerServer | null> {
  const cached = cache.get(name);
  if (cached && Date.now() - cached.at < maxAgeMs) {
    return cached.server;
  }

  const url = `https://api.hetzner.cloud/v1/servers?name=${encodeURIComponent(name)}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Hetzner API answered ${response.status}`);
  }

  const body = (await response.json()) as {
    servers: { status: string; created: string; labels?: Record<string, string> }[];
  };
  const found = body.servers[0];
  const server = found
    ? { status: found.status, created: new Date(found.created), goingToSleep: found.labels?.state === 'sleeping' }
    : null;
  cache.set(name, { at: Date.now(), server });
  return server;
}
