// Asks Hetzner whether the on-demand game server exists right now. Between
// play sessions it is deleted, so "no server" means sleeping, not broken.

export interface HetznerServer {
  status: string; // initializing, starting, running, stopping, off, ...
  created: Date;
}

const CACHE_MS = 20_000;

let cached: { at: number; server: HetznerServer | null } | null = null;

export async function findServer(token: string, name: string, timeoutMs = 3000): Promise<HetznerServer | null> {
  if (cached && Date.now() - cached.at < CACHE_MS) {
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

  const body = (await response.json()) as { servers: { status: string; created: string }[] };
  const found = body.servers[0];
  const server = found ? { status: found.status, created: new Date(found.created) } : null;
  cached = { at: Date.now(), server };
  return server;
}
