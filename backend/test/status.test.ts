import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({
  javaServer: { host: 'game.test', port: 21337 },
  gameServer: { hetznerToken: 'token', name: 'zendcraft-classic' },
}));
vi.mock('../src/config', () => config);

const findServer = vi.hoisted(() => vi.fn());
vi.mock('../src/gameServer/hetzner', () => ({ findServer }));

const pingLegacy = vi.hoisted(() => vi.fn());
vi.mock('../src/minecraft/legacyPing', () => ({ pingLegacy }));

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

const status = async () => (await fetch(`${base}/api/java-server-status`)).json();
const ping = { protocolVersion: 61, version: '1.5.2', motd: '§aZendCraft§r.net', playersOnline: 2, playersMax: 20 };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe('GET /api/java-server-status', () => {
  it('is sleeping when the server does not exist, without pinging', async () => {
    findServer.mockResolvedValue(null);
    expect(await status()).toMatchObject({ state: 'sleeping', online: false, playerCount: 0 });
    expect(pingLegacy).not.toHaveBeenCalled();
  });

  it('is online with players, max and a MOTD without colour codes', async () => {
    findServer.mockResolvedValue({ status: 'running', created: minutesAgo(60) });
    pingLegacy.mockResolvedValue(ping);
    expect(await status()).toEqual({
      server: 'java-1.5.2',
      state: 'online',
      online: true,
      playerCount: 2,
      maxPlayers: 20,
      motd: 'ZendCraft.net',
    });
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
