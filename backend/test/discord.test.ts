import { generateKeyPairSync, sign } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getServerStatus: vi.fn(),
  findServer: vi.fn(),
  lambdaSend: vi.fn(),
  ssmSend: vi.fn(),
  listOnline: vi.fn(),
  listSessions: vi.fn(),
}));

vi.mock('../src/sessions/store', () => ({ listOnline: mocks.listOnline, listSessions: mocks.listSessions }));

vi.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: class {
    send = mocks.ssmSend;
  },
  PutParameterCommand: class {
    constructor(public input: { Name: string; Value: string; Type: string }) {}
  },
}));

vi.mock('@aws-sdk/client-lambda', () => ({
  LambdaClient: class {
    send = mocks.lambdaSend;
  },
  InvokeCommand: class {
    constructor(public input: { Payload: string; InvocationType: string }) {}
  },
}));

vi.mock('../src/config', () => ({
  gameServer: { hetznerToken: 'hetzner-token', name: 'zendcraft-classic' },
  javaServer: { host: 'java.example', port: 21337 },
  gameServers: [
    { slug: 'classic', label: 'Classic', id: 'java-1.5.2', host: 'java.example', port: 21337, hetznerName: 'zendcraft-classic', discordCategoryId: 'cat-classic', wakeRoleId: 'role-classic' },
    { slug: 'creative', label: 'Creative', id: 'java-creative', host: 'creative.example', port: 25565, hetznerName: 'zendcraft-creative', discordCategoryId: 'cat-creative', wakeRoleId: 'role-creative' },
  ],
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
const { adminConfig, duration } = await import('../src/discord/admin');

function signed(body: unknown, key = privateKey) {
  const raw = JSON.stringify(body);
  const timestamp = '1766650000';
  const signature = sign(null, Buffer.from(timestamp + raw), key).toString('hex');
  return { headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp }, body: raw };
}

const command = (name: string, roles: string[] = [], category: string | null = 'cat-classic') => ({
  type: 2,
  application_id: 'app-1',
  token: 'interaction-token',
  data: { name },
  member: { roles },
  channel: { parent_id: category },
});
const content = (res: { body: string }) => JSON.parse(res.body).data.content as string;

// Runs a command the way production does: the first answer, then the
// background follow-up, whose edit to the reply is returned.
async function run(cmd: ReturnType<typeof command>, githubStatus = 204) {
  const first = JSON.parse((await handler(signed(cmd)))!.body);
  if (first.type !== 5) return { first, edit: null, fetchSpy: null };

  const event = JSON.parse(mocks.lambdaSend.mock.calls[0][0].input.Payload);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
    String(url).startsWith('https://api.github.com')
      ? new Response(githubStatus === 204 ? null : 'nope', { status: githubStatus })
      : new Response('{}', { status: 200 }),
  );
  await handler(event);
  const editCall = fetchSpy.mock.calls.find(([url]) => String(url).includes('/webhooks/'))!;
  return { first, edit: { url: String(editCall[0]), content: JSON.parse(editCall[1]!.body as string).content as string }, fetchSpy };
}

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.getServerStatus.mockReset();
  mocks.findServer.mockReset();
  mocks.lambdaSend.mockReset().mockResolvedValue({});
  mocks.ssmSend.mockReset().mockResolvedValue({});
  wakeConfig.replyParameter = '';
  wakeConfig.githubToken = 'gh-token';
  adminConfig.channelId = 'admin-channel';
  mocks.listOnline.mockReset().mockResolvedValue([]);
  mocks.listSessions.mockReset().mockResolvedValue([]);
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
  it('answers "thinking" at once, then edits in players', async () => {
    mocks.getServerStatus.mockResolvedValue({
      state: 'online',
      ping: { motd: '§aZendCraft', playersOnline: 2, playersMax: 20 },
    });
    const { first, edit } = await run(command('status'));
    expect(first).toEqual({ type: 5 });
    expect(mocks.lambdaSend.mock.calls[0][0].input.InvocationType).toBe('Event');
    expect(edit!.url).toBe('https://discord.com/api/v10/webhooks/app-1/interaction-token/messages/@original');
    expect(edit!.content).toBe('🟢 **Classic** is online: ZendCraft, 2/20 playing.');
    expect(mocks.getServerStatus.mock.calls[0][0].server.slug).toBe('classic');
  });

  it('checks the server of the category it is used in', async () => {
    mocks.getServerStatus.mockResolvedValue({ state: 'sleeping' });
    const { edit } = await run(command('status', [], 'cat-creative'));
    expect(edit!.content).toContain('**Creative** is asleep');
    expect(mocks.getServerStatus).toHaveBeenCalledTimes(1);
  });

  it('lists every server outside their categories', async () => {
    mocks.getServerStatus.mockResolvedValue({ state: 'sleeping' });
    const { edit } = await run(command('status', [], null));
    expect(edit!.content.split('\n')).toHaveLength(2);
    expect(edit!.content).toContain('**Classic**');
    expect(edit!.content).toContain('**Creative**');
  });

  it('points at /wake-up when sleeping', async () => {
    mocks.getServerStatus.mockResolvedValue({ state: 'sleeping' });
    expect((await run(command('status'))).edit!.content).toContain('/wake-up');
  });

  it('still edits the reply when the check throws', async () => {
    mocks.getServerStatus.mockRejectedValue(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run(command('status'))).edit!.content).toContain('went wrong');
  });
});

describe('/wake-up', () => {
  it('refuses members without the role, privately and at once', async () => {
    const { first } = await run(command('wake-up', ['someone-else']));
    expect(first.data.flags).toBe(64);
    expect(mocks.lambdaSend).not.toHaveBeenCalled();
  });

  it('points to the servers\' channels when used elsewhere', async () => {
    const { first } = await run(command('wake-up', ['role-classic'], 'cat-other'));
    expect(first.data.flags).toBe(64);
    expect(first.data.content).toContain('<#cat-classic>, <#cat-creative>');
    expect(mocks.lambdaSend).not.toHaveBeenCalled();
  });

  it('needs the role of the server being woken', async () => {
    const { first } = await run(command('wake-up', ['role-classic'], 'cat-creative'));
    expect(first.data.content).toContain('Creative role');
    expect(mocks.lambdaSend).not.toHaveBeenCalled();
  });

  it('wakes the server of the category it is used in', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { fetchSpy } = await run(command('wake-up', ['role-creative'], 'cat-creative'));
    expect(mocks.findServer).toHaveBeenCalledWith('hetzner-token', 'zendcraft-creative');
    const [, init] = fetchSpy!.mock.calls.find(([u]) => String(u).includes('github'))!;
    expect(JSON.parse(init!.body as string).inputs).toEqual({ server: 'creative' });
  });

  it('does nothing when the server already exists', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date() });
    const { edit, fetchSpy } = await run(command('wake-up', ['role-classic']));
    expect(edit!.content).toContain('already awake');
    expect(fetchSpy!.mock.calls.some(([url]) => String(url).includes('github'))).toBe(false);
  });

  it('starts the wake workflow on main', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { edit, fetchSpy } = await run(command('wake-up', ['role-classic']));
    expect(edit!.content).toContain('Waking up!');
    const [url, init] = fetchSpy!.mock.calls.find(([u]) => String(u).includes('github'))!;
    expect(url).toBe('https://api.github.com/repos/malakhovtsev/zendcraft-net/actions/workflows/game-server-wake.yml/dispatches');
    expect(JSON.parse(init!.body as string)).toEqual({ ref: 'main', inputs: { server: 'classic' } });
  });

  it('leaves the reply token for the workflow before starting it', async () => {
    mocks.findServer.mockResolvedValue(null);
    wakeConfig.replyParameter = '/zendcraft/discord/wake-reply';
    const { fetchSpy } = await run(command('wake-up', ['role-classic']));
    const put = mocks.ssmSend.mock.calls[0][0].input;
    expect(put.Name).toBe('/zendcraft/discord/wake-reply');
    expect(put.Type).toBe('SecureString');
    expect(JSON.parse(put.Value)).toMatchObject({ server: 'classic', token: expect.any(String), applicationId: expect.any(String) });
    // Saved before the workflow can look for it
    const github = fetchSpy!.mock.invocationCallOrder[fetchSpy!.mock.calls.findIndex(([u]) => String(u).includes('github'))];
    expect(mocks.ssmSend.mock.invocationCallOrder[0]).toBeLessThan(github);
  });

  it('still wakes the server if the token can\'t be saved', async () => {
    mocks.findServer.mockResolvedValue(null);
    wakeConfig.replyParameter = '/zendcraft/discord/wake-reply';
    mocks.ssmSend.mockRejectedValue(new Error('denied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run(command('wake-up', ['role-classic']))).edit!.content).toContain('Waking up!');
  });

  it('says so when GitHub refuses', async () => {
    mocks.findServer.mockResolvedValue(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run(command('wake-up', ['role-classic']), 403)).edit!.content).toContain("Couldn't start");
  });
});

const admin = (name: string, nickname?: string, channel = 'admin-channel') => ({
  ...command(name, [], null),
  channel_id: channel,
  data: { name, ...(nickname === undefined ? {} : { options: [{ name: 'nickname', type: 3, value: nickname }] }) },
});

describe('admin commands', () => {
  it('only run in the admin channel, so player names stay there', async () => {
    const { first } = await run(admin('list', undefined, 'general'));
    expect(first.data.flags).toBe(64);
    expect(first.data.content).toContain('admin channel');
    expect(mocks.listOnline).not.toHaveBeenCalled();
  });

  it('are off without an admin channel', async () => {
    adminConfig.channelId = '';
    const { first } = await run(admin('list', undefined, ''));
    expect(first.data.flags).toBe(64);
  });

  it('/list names who is on, per server', async () => {
    mocks.listOnline.mockImplementation(async (id: string) =>
      id === 'java-1.5.2' ? [{ player: 'Steve', since: '2026-12-25T10:00:00Z' }] : [],
    );
    const { edit } = await run(admin('list'));
    expect(edit!.content).toBe(`**Classic**: Steve (since <t:${Date.parse("2026-12-25T10:00:00Z") / 1000}:R>)\n**Creative**: nobody on.`);
  });

  it('/check finds the last session and the total, ignoring case', async () => {
    mocks.listSessions.mockImplementation(async (id: string) =>
      id === 'java-1.5.2'
        ? [
            { player: 'Steve', start: '2026-12-24T10:00:00Z', end: '2026-12-24T11:00:00Z', seconds: 3600 },
            { player: 'Steve', start: '2026-12-25T10:00:00Z', end: '2026-12-25T10:20:00Z', seconds: 1200 },
            { player: 'Alex', start: '2026-12-25T12:00:00Z', end: '2026-12-25T13:00:00Z', seconds: 3600 },
          ]
        : [],
    );
    const { edit } = await run(admin('check', 'steve'));
    expect(edit!.content).toBe(
      `**steve**\n**Classic**: last seen <t:${Date.parse("2026-12-25T10:20:00Z") / 1000}:R>; 2 sessions, 1 h 20 min in all.\n**Creative**: never played here.`,
    );
  });

  it('/check says when someone is on now', async () => {
    mocks.listOnline.mockResolvedValue([{ player: 'Steve', since: '2026-12-25T10:00:00Z' }]);
    expect((await run(admin('check', 'Steve'))).edit!.content).toContain('on now');
  });

  it('/check refuses what cannot be a nickname', async () => {
    const { first } = await run(admin('check', 'a b; op me'));
    expect(first.data.flags).toBe(64);
    expect(mocks.lambdaSend).not.toHaveBeenCalled();
  });

  it('formats durations', () => {
    expect([duration(20), duration(1200), duration(3600), duration(4800)]).toEqual(['1 min', '20 min', '1 h', '1 h 20 min']);
  });
});
