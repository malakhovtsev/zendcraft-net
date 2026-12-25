import { generateKeyPairSync, sign } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getServerStatus: vi.fn(),
  findServer: vi.fn(),
}));

vi.mock('../src/config', () => ({
  gameServer: { hetznerToken: 'hetzner-token', name: 'zendcraft-classic' },
  javaServer: { host: 'java.example', port: 21337 },
}));
vi.mock('../src/gameServer/status', async (orig) => ({
  ...(await orig<typeof import('../src/gameServer/status')>()),
  getServerStatus: mocks.getServerStatus,
}));
vi.mock('../src/gameServer/hetzner', () => ({ findServer: mocks.findServer }));

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicKeyHex = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('hex');
process.env.DISCORD_PUBLIC_KEY = publicKeyHex;

const { handler } = await import('../src/discord/handler');
const { wakeConfig } = await import('../src/discord/commands');

function signed(body: unknown, key = privateKey) {
  const raw = JSON.stringify(body);
  const timestamp = '1766650000';
  const signature = sign(null, Buffer.from(timestamp + raw), key).toString('hex');
  return { headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp }, body: raw };
}

const command = (name: string, roles: string[] = []) => ({ type: 2, data: { name }, member: { roles } });
const content = (res: { body: string }) => JSON.parse(res.body).data.content as string;

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.getServerStatus.mockReset();
  mocks.findServer.mockReset();
  Object.assign(wakeConfig, { roleId: 'role-whitelisted', githubToken: 'gh-token' });
});

describe('signature check', () => {
  it('answers Discord\'s PING', async () => {
    const res = await handler(signed({ type: 1 }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ type: 1 });
  });

  it('rejects a request signed with another key', async () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    expect((await handler(signed({ type: 1 }, other))).statusCode).toBe(401);
  });

  it('rejects a body changed after signing', async () => {
    const req = signed(command('status'));
    req.body = req.body.replace('status', 'wake-up');
    expect((await handler(req)).statusCode).toBe(401);
  });

  it('rejects missing headers', async () => {
    expect((await handler({ headers: {}, body: '{"type":1}' })).statusCode).toBe(401);
  });
});

describe('/status', () => {
  it('reports players when online', async () => {
    mocks.getServerStatus.mockResolvedValue({
      state: 'online',
      ping: { motd: '§aZendCraft', playersOnline: 2, playersMax: 20 },
    });
    expect(content(await handler(signed(command('status'))))).toBe('🟢 **Online**: ZendCraft, 2/20 playing.');
  });

  it('points at /wake-up when sleeping', async () => {
    mocks.getServerStatus.mockResolvedValue({ state: 'sleeping' });
    expect(content(await handler(signed(command('status'))))).toContain('/wake-up');
  });
});

describe('/wake-up', () => {
  it('refuses members without the role, privately', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const body = JSON.parse((await handler(signed(command('wake-up', ['someone-else'])))).body);
    expect(body.data.flags).toBe(64);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does nothing when the server already exists', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date() });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(content(await handler(signed(command('wake-up', ['role-whitelisted']))))).toContain('already awake');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('starts the wake workflow on main', async () => {
    mocks.findServer.mockResolvedValue(null);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    expect(content(await handler(signed(command('wake-up', ['role-whitelisted']))))).toContain('Waking up!');
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/malakhovtsev/zendcraft-net/actions/workflows/game-server-wake.yml/dispatches');
    expect(JSON.parse(init!.body as string)).toEqual({ ref: 'main' });
  });

  it('says so when GitHub refuses', async () => {
    mocks.findServer.mockResolvedValue(null);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 403 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(content(await handler(signed(command('wake-up', ['role-whitelisted']))))).toContain("Couldn't start");
  });
});
