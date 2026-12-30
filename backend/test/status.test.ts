import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => {
  const gameServers = [
    { slug: 'classic', label: 'Classic', id: 'java-1.5.2', host: 'game.test', port: 21337, hetznerName: 'zendcraft-classic' },
    { slug: 'survival', label: 'Survival', id: 'java-survival', host: 'survival.test', port: 25565, hetznerName: 'zendcraft-survival' },
  ];
  return {
    gameServer: { hetznerToken: 'token', name: 'zendcraft-classic' },
    gameServers,
    findGameServer: (slug: string) => gameServers.find((s) => s.slug === slug),
  };
});
vi.mock('../src/config', () => config);

const findServer = vi.hoisted(() => vi.fn());
vi.mock('../src/gameServer/hetzner', () => ({ findServer }));

const pingLegacy = vi.hoisted(() => vi.fn());
vi.mock('../src/minecraft/legacyPing', () => ({ pingLegacy }));
const panel = vi.hoisted(() => ({ record: {} as Record<string, string> }));
vi.mock('../src/sessions/store', () => ({ updatePanel: async () => panel.record, getRealm: async () => ({}) }));

import app from '../src/app';

let server: Server;
let base: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

beforeEach(() => {
  vi.resetAllMocks();
  config.gameServer.hetznerToken = 'token';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const status = async () => (await fetch(`${base}/api/servers/classic`)).json();
const ping = { protocolVersion: 61, version: '1.5.2', motd: '§aZendCraft§r.net', playersOnline: 2, playersMax: 20 };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe('GET /api/servers/:slug', () => {
  it('is sleeping when the server does not exist, without pinging', async () => {
    findServer.mockResolvedValue(null);
    expect(await status()).toMatchObject({ state: 'sleeping', online: false, playerCount: 0 });
    expect(pingLegacy).not.toHaveBeenCalled();
  });

  it('is sleeping while the server saves its world and deletes itself', async () => {
    findServer.mockResolvedValue({ status: 'running', created: minutesAgo(200), goingToSleep: true });
    expect(await status()).toMatchObject({ state: 'sleeping' });
    expect(pingLegacy).not.toHaveBeenCalled();
  });

  it('is online with players, max, a MOTD without colour codes and since when', async () => {
    const created = minutesAgo(60);
    findServer.mockResolvedValue({ status: 'running', created });
    pingLegacy.mockResolvedValue(ping);
    expect(await status()).toEqual({
      slug: 'classic',
      label: 'Classic',
      server: 'java-1.5.2',
      state: 'online',
      online: true,
      playerCount: 2,
      maxPlayers: 20,
      motd: 'ZendCraft.net',
      since: created.toISOString(),
    });
  });

  it('counts online from when Minecraft came up, as the Discord status message does', async () => {
    findServer.mockResolvedValue({ status: 'running', created: minutesAgo(60) });
    pingLegacy.mockResolvedValue(ping);
    panel.record = { state: 'up', upAt: '2026-12-30T10:03:00Z' };
    expect(await status()).toMatchObject({ state: 'online', since: '2026-12-30T10:03:00Z' });
    panel.record = { state: 'asleep', upAt: '2026-12-29T10:03:00Z' }; // a stale one: the machine's time
    expect((await status()).since).not.toBe('2026-12-29T10:03:00Z');
    panel.record = {};
  });

  it('is waking when a fresh server does not answer yet', async () => {
    findServer.mockResolvedValue({ status: 'running', created: minutesAgo(2) });
    pingLegacy.mockRejectedValue(new Error('refused'));
    expect(await status()).toMatchObject({ state: 'waking', online: false });
  });

  it('is offline when an older server does not answer', async () => {
    findServer.mockResolvedValue({ status: 'running', created: minutesAgo(30) });
    pingLegacy.mockRejectedValue(new Error('timed out'));
    expect(await status()).toMatchObject({ state: 'offline', online: false });
  });

  it('falls back to the ping when Hetzner fails', async () => {
    findServer.mockRejectedValue(new Error('Hetzner API answered 503'));
    pingLegacy.mockResolvedValue(ping);
    expect(await status()).toMatchObject({ state: 'online', playerCount: 2 });
  });

  it('only pings when there is no Hetzner token', async () => {
    config.gameServer.hetznerToken = '';
    pingLegacy.mockRejectedValue(new Error('timed out'));
    expect(await status()).toMatchObject({ state: 'offline' });
    expect(findServer).not.toHaveBeenCalled();
  });
});

describe('several servers', () => {
  it('lists every server with its own status', async () => {
    findServer.mockImplementation(async (_token: string, name: string) =>
      name === 'zendcraft-classic' ? { status: 'running', created: minutesAgo(60) } : null,
    );
    pingLegacy.mockResolvedValue(ping);
    const { servers } = await (await fetch(`${base}/api/servers`)).json();
    expect(servers.map((s: { slug: string; state: string }) => [s.slug, s.state])).toEqual([
      ['classic', 'online'],
      ['survival', 'sleeping'],
    ]);
    expect(pingLegacy).toHaveBeenCalledWith('game.test', 21337, expect.any(Number));
  });

  it('checks the server asked for', async () => {
    findServer.mockResolvedValue({ status: 'running', created: minutesAgo(60) });
    pingLegacy.mockResolvedValue(ping);
    expect(await (await fetch(`${base}/api/servers/survival`)).json()).toMatchObject({ slug: 'survival', state: 'online' });
    expect(findServer).toHaveBeenCalledWith('token', 'zendcraft-survival', expect.any(Number));
    expect(pingLegacy).toHaveBeenCalledWith('survival.test', 25565, expect.any(Number));
  });

  it('answers 404 for an unknown server', async () => {
    expect((await fetch(`${base}/api/servers/nope`)).status).toBe(404);
  });

  it('keeps the old Classic path for pages opened before', async () => {
    findServer.mockResolvedValue(null);
    expect(await (await fetch(`${base}/api/java-server-status`)).json()).toMatchObject({ slug: 'classic', state: 'sleeping' });
  });
});
