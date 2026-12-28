import { LAMP_ON } from '../src/discord/format';
import { generateKeyPairSync, sign } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getServerStatus: vi.fn(),
  findServer: vi.fn(),
  lambdaSend: vi.fn(),
  ssmSend: vi.fn(),
  listOnline: vi.fn(),
  listSessions: vi.fn(),
  listDeaths: vi.fn(),
  sqsSend: vi.fn(),
  s3Send: vi.fn(),
}));

vi.mock('@aws-sdk/client-sqs', () => ({
  SQSClient: class {
    send = mocks.sqsSend;
  },
  SendMessageCommand: class {
    constructor(public input: { QueueUrl: string; MessageBody: string }) {}
  },
}));

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    send = mocks.s3Send;
  },
  GetObjectCommand: class {
    constructor(public input: { Bucket: string; Key: string }) {}
  },
  ListObjectVersionsCommand: class {
    kind = 'list';
    constructor(public input: unknown) {}
  },
  HeadObjectCommand: class {
    kind = 'head';
    constructor(public input: unknown) {}
  },
  CopyObjectCommand: class {
    kind = 'copy';
    constructor(public input: unknown) {}
  },
}));

// Wakes are within the monthly budget here (budget.test.ts covers it)
const budget = vi.hoisted(() => ({ refusal: null as string | null }));
vi.mock('../src/discord/budget', () => ({ budgetRefusal: async () => budget.refusal, budgetCommand: async () => 'budget' }));
vi.mock('../src/sessions/store', () => ({
  listOnline: mocks.listOnline,
  listSessions: mocks.listSessions,
  listDeaths: mocks.listDeaths,
}));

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

const SERVERS = vi.hoisted(() =>
  [
    { slug: 'classic', label: 'Classic', id: 'java-1.5.2', host: 'java.example', port: 21337, hetznerName: 'zendcraft-classic', discordCategoryId: 'cat-classic', wakeRoleId: 'role-classic' },
    { slug: 'creative', label: 'Creative', id: 'java-creative', host: 'creative.example', port: 25565, hetznerName: 'zendcraft-creative', discordCategoryId: 'cat-creative', wakeRoleId: 'role-creative', onlineModeSwitch: true },
  ].map((s) => ({ ...s, commandQueueUrl: `https://sqs.example/${s.slug}` })),
);

vi.mock('../src/config', () => ({
  gameServer: { hetznerToken: 'hetzner-token', name: 'zendcraft-classic' },
  javaServer: { host: 'java.example', port: 21337 },
  gameServers: SERVERS,
  findGameServer: (slug: string) => SERVERS.find((s) => s.slug === slug),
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
  mocks.listDeaths.mockReset().mockResolvedValue([]);
  wakeConfig.replyParameter = '';
  wakeConfig.githubToken = 'gh-token';
  adminConfig.channelId = 'admin-channel';
  mocks.listOnline.mockReset().mockResolvedValue([]);
  mocks.listSessions.mockReset().mockResolvedValue([]);
  mocks.sqsSend.mockReset().mockResolvedValue({});
  mocks.s3Send.mockReset().mockRejectedValue(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));
  adminConfig.backupBucket = 'backups';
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
    expect(edit!.content).toBe(`${LAMP_ON} **Classic** is up · 2 playing`);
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
    expect(mocks.findServer).toHaveBeenCalledWith('hetzner-token', 'zendcraft-creative', 3000, 0);
    const [, init] = fetchSpy!.mock.calls.find(([u]) => String(u).includes('github'))!;
    expect(JSON.parse(init!.body as string).inputs).toEqual({ server: 'creative' });
  });

  it('wakes a server that is going to sleep again, after it has saved', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date(), goingToSleep: true });
    const { edit, fetchSpy } = await run(command('wake-up', ['role-classic']));
    expect(edit!.content).toContain('after it finishes saving');
    expect(fetchSpy!.mock.calls.some(([url]) => String(url).includes('github'))).toBe(true);
    // Asked Hetzner afresh, not from the cache
    expect(mocks.findServer).toHaveBeenCalledWith('hetzner-token', 'zendcraft-classic', 3000, 0);
  });

  it('refuses past the monthly budget, without starting anything', async () => {
    mocks.findServer.mockResolvedValue(null);
    budget.refusal = "**This month's budget is used up** ($3.01 of $3.00).";
    try {
      const { edit, fetchSpy } = await run(command('wake-up', ['role-creative'], 'cat-creative'));
      expect(edit!.content).toContain('budget is used up');
      expect(fetchSpy!.mock.calls.some(([url]) => String(url).includes('github'))).toBe(false);
    } finally {
      budget.refusal = null;
    }
  });

  it('does nothing when the server already exists', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date() });
    const { edit, fetchSpy } = await run(command('wake-up', ['role-classic']));
    expect(edit!.content).toContain('already up');
    expect(fetchSpy!.mock.calls.some(([url]) => String(url).includes('github'))).toBe(false);
  });

  it('starts the wake workflow on main', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { edit, fetchSpy } = await run(command('wake-up', ['role-classic']));
    expect(edit!.content).toContain('Waking up…');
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
    expect((await run(command('wake-up', ['role-classic']))).edit!.content).toContain('Waking up…');
  });

  it('says so when GitHub refuses', async () => {
    mocks.findServer.mockResolvedValue(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run(command('wake-up', ['role-classic']), 403)).edit!.content).toContain("Couldn't start");
  });
});

const press = (slug: string, roles: string[]) => ({
  type: 3,
  application_id: 'app-1',
  token: 'interaction-token',
  data: { custom_id: `wake:${slug}` },
  member: { roles, user: { id: 'user-1' } },
});

// Presses the button the way production does; returns the first answer and
// the follow-up's requests.
async function pressButton(p: ReturnType<typeof press>) {
  const first = JSON.parse((await handler(signed(p)))!.body);
  if (first.type !== 6) return { first, calls: [] as string[] };
  const event = JSON.parse(mocks.lambdaSend.mock.calls[0][0].input.Payload);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
  await handler(event);
  return { first, calls: fetchSpy.mock.calls.map(([url, init]) => `${init?.method} ${url} ${init?.body ?? ''}`) };
}

describe('the Wake up button', () => {
  it('refuses players without the role, privately', async () => {
    const { first } = await pressButton(press('creative', ['role-classic']));
    expect(first.data).toEqual({ content: 'Only players with the Creative role can wake it up.', flags: 64 });
  });

  it('starts the wake for its own server, with no reply of its own', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { first, calls } = await pressButton(press('creative', ['role-creative']));
    expect(first.type).toBe(6);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('api.github.com');
    expect(calls[0]).toContain('"server":"creative"');
  });

  it("says privately when it's already up", async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', goingToSleep: false });
    const { calls } = await pressButton(press('creative', ['role-creative']));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/webhooks/app-1/interaction-token');
    expect(calls[0]).toContain('already up or waking');
    expect(calls[0]).toContain('"flags":64');
  });

  it('ignores buttons it never made', async () => {
    const { first } = await pressButton({ ...press('creative', ['role-creative']), data: { custom_id: 'other' } });
    expect(first.data.content).toBe('Unknown button.');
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

  it('/check adds distance and deaths once recorded', async () => {
    mocks.listOnline.mockResolvedValue([]);
    mocks.listSessions.mockImplementation(async (id: string) =>
      id === 'java-1.5.2'
        ? [
            { player: 'Steve', start: '2026-12-20T10:00:00Z', end: '2026-12-20T11:00:00Z', seconds: 3600 },
            { player: 'Steve', start: '2026-12-28T10:00:00Z', end: '2026-12-28T11:00:00Z', seconds: 3600, blocks: 2400 },
            { player: 'Steve', start: '2026-12-29T10:00:00Z', end: '2026-12-29T10:30:00Z', seconds: 1800, blocks: 850 },
          ]
        : [],
    );
    mocks.listDeaths.mockImplementation(async (id: string) =>
      id === 'java-1.5.2'
        ? [
            { player: 'steve', at: '2026-12-28T10:10:00Z', cause: 'was slain by Zombie' },
            { player: 'Alex', at: '2026-12-28T10:11:00Z', cause: 'drowned' },
          ]
        : [],
    );
    const { edit } = await run(admin('check', 'Steve'));
    expect(edit!.content).toContain(
      `Travelled 3.3 km, died 1 time (since <t:${Date.parse('2026-12-28T10:00:00Z') / 1000}:R>).`,
    );
    expect(edit!.content).toContain('**Creative**: never played here.');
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

const sub = (command: string, subcommand: string | null, opts: Record<string, string>) => {
  const options = Object.entries(opts).map(([name, value]) => ({ name, type: 3, value }));
  return {
    ...command_(command),
    data: { name: command, options: subcommand ? [{ name: subcommand, type: 1, options }] : options },
  };
};
const command_ = (name: string) => ({ ...command(name, [], null), channel_id: 'admin-channel' });
const queued = () => JSON.parse(mocks.sqsSend.mock.calls[0][0].input.MessageBody);
const playersJson = (lists: object) =>
  mocks.s3Send.mockReset().mockResolvedValue({ Body: { transformToString: async () => JSON.stringify(lists) } });

describe('/whitelist and /kick', () => {
  it('need a server picked when there are several', async () => {
    const { first } = await run(sub('whitelist', 'add', { nickname: 'Alex' }));
    expect(first.data.content).toBe('Pick a server: Classic, Creative.');
    expect(mocks.lambdaSend).not.toHaveBeenCalled();
  });

  it('refuse a bad nickname before anything reaches a console', async () => {
    const { first } = await run(sub('kick', null, { nickname: 'Alex\nop Alex', server: 'classic' }));
    expect(first.data.flags).toBe(64);
    expect(mocks.lambdaSend).not.toHaveBeenCalled();
  });

  it('hand an awake server the command, after the reply shows', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date() });
    const { edit, fetchSpy } = await run(sub('whitelist', 'add', { nickname: 'Alex', server: 'creative' }));
    expect(edit!.content).toContain('Sending to **Creative**');
    expect(mocks.findServer).toHaveBeenCalledWith('hetzner-token', 'zendcraft-creative', 3000, 0);
    expect(mocks.sqsSend.mock.calls[0][0].input.QueueUrl).toBe('https://sqs.example/creative');
    expect(queued()).toMatchObject({ command: 'whitelist-add', player: 'Alex', reply: { applicationId: 'app-1', token: 'interaction-token' } });
    // The server edits the reply with the result; ours must already be there
    const editAt = fetchSpy!.mock.invocationCallOrder[0];
    expect(editAt).toBeLessThan(mocks.sqsSend.mock.invocationCallOrder[0]);
  });

  it('queue a whitelist change for a sleeping server', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { edit } = await run(sub('whitelist', 'remove', { nickname: 'Alex', server: 'classic' }));
    expect(edit!.content).toContain('asleep; **Alex** comes off the whitelist when it next wakes');
    expect(queued()).toMatchObject({ command: 'whitelist-remove', player: 'Alex', reply: null });
  });

  it("don't queue a kick for a sleeping server", async () => {
    mocks.findServer.mockResolvedValue(null);
    const { edit } = await run(sub('kick', null, { nickname: 'Alex', server: 'classic' }));
    expect(edit!.content).toContain("nobody's on");
    expect(mocks.sqsSend).not.toHaveBeenCalled();
  });

  it('say so when the command cannot be handed over', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date() });
    mocks.sqsSend.mockRejectedValue(new Error('denied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { fetchSpy } = await run(sub('kick', null, { nickname: 'Alex', server: 'classic' }));
    const edits = fetchSpy!.mock.calls.filter(([url]) => String(url).includes('/webhooks/'));
    expect(JSON.parse(edits.at(-1)![1]!.body as string).content).toContain('went wrong');
  });

  it('/whitelist show reads the list the server saved', async () => {
    playersJson({ whitelist: ['alex', 'steve'], ops: [], banned: [], at: '2026-12-25T10:00:00Z' });
    const { edit } = await run(sub('whitelist', 'show', { server: 'classic' }));
    expect(mocks.s3Send.mock.calls[0][0].input).toEqual({ Bucket: 'backups', Key: 'java-1.5.2/players.json' });
    expect(edit!.content).toContain("**Classic**'s whitelist, 2");
    expect(edit!.content).toContain('alex, steve');
  });

  it('/check adds whitelisted, op and banned', async () => {
    playersJson({ whitelist: ['steve'], ops: ['Steve'], banned: [], at: '2026-12-25T10:00:00Z' });
    const { edit } = await run(admin('check', 'STEVE'));
    expect(edit!.content).toContain('never played here. (whitelisted, op)');
  });

  it('replies never ping anyone', async () => {
    const { fetchSpy } = await run(admin('list'));
    const [, init] = fetchSpy!.mock.calls.find(([url]) => String(url).includes('/webhooks/'))!;
    expect(JSON.parse(init!.body as string).allowed_mentions).toEqual({ parse: [] });
  });
});

describe('/sleep and /restart', () => {
  const awake = () => mocks.findServer.mockResolvedValue({ status: 'running', created: new Date(), goingToSleep: false });
  const withForce = (force: boolean) => ({
    ...command_('sleep'),
    data: { name: 'sleep', options: [{ name: 'server', type: 3, value: 'classic' }, { name: 'force', type: 5, value: force }] },
  });

  it('send /sleep to an empty server, with the reply for it to edit', async () => {
    awake();
    const { edit } = await run(sub('sleep', null, { server: 'classic' }));
    expect(edit!.content).toContain('Sending to **Classic**');
    expect(queued()).toMatchObject({ command: 'sleep', reply: { token: 'interaction-token' } });
    expect(queued().player).toBeUndefined();
  });

  it('hold /sleep back while players are on, unless forced', async () => {
    awake();
    mocks.listOnline.mockResolvedValue([{ player: 'Steve', since: '2026-12-25T10:00:00Z' }]);
    const { edit } = await run(sub('sleep', null, { server: 'classic' }));
    expect(edit!.content).toContain('has 1 on (Steve)');
    expect(mocks.sqsSend).not.toHaveBeenCalled();
  });

  it('/sleep force:True sends it with players on', async () => {
    awake();
    mocks.listOnline.mockResolvedValue([{ player: 'Steve', since: '2026-12-25T10:00:00Z' }]);
    await run(withForce(true));
    expect(queued()).toMatchObject({ command: 'sleep' });
  });

  it('say so when the server is already asleep', async () => {
    mocks.findServer.mockResolvedValue(null);
    expect((await run(sub('sleep', null, { server: 'classic' }))).edit!.content).toContain('is asleep already');
  });

  it('say so when the server is going to sleep', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date(), goingToSleep: true });
    expect((await run(sub('restart', null, { server: 'classic' }))).edit!.content).toContain('is going to sleep');
    expect(mocks.sqsSend).not.toHaveBeenCalled();
  });

  it('send /restart to an awake server', async () => {
    awake();
    await run(sub('restart', null, { server: 'classic' }));
    expect(queued()).toMatchObject({ command: 'restart' });
  });

  const onlineMode = (server: string, on: boolean) => ({
    ...command_('online-mode'),
    data: { name: 'online-mode', options: [{ name: 'server', type: 3, value: server }, { name: 'on', type: 5, value: on }] },
  });

  it('/online-mode: sent with true or false, the reply for the server to edit', async () => {
    awake();
    await run(onlineMode('creative', false));
    expect(queued()).toMatchObject({ command: 'online-mode', on: false, reply: { token: 'interaction-token' } });
  });

  it('/online-mode on a sleeping server waits for its wake', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { edit } = await run(onlineMode('creative', false));
    expect(edit!.content).toBe('😴 **Creative** is asleep; it lets players in without an account once it wakes.');
    expect(queued()).toMatchObject({ command: 'online-mode', on: false, reply: null });
  });

  it('/online-mode only for servers that can switch', async () => {
    const { first } = await run(onlineMode('classic', true));
    expect(first.data.content).toContain("can't switch account checks");
    expect(mocks.sqsSend).not.toHaveBeenCalled();
  });

  it('queue whitelist changes for a server going to sleep, without a reply to edit', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date(), goingToSleep: true });
    const { edit } = await run(sub('whitelist', 'add', { nickname: 'Alex', server: 'classic' }));
    expect(edit!.content).toContain('is going to sleep; **Alex** gets added when it next wakes');
    expect(queued().reply).toBeNull();
  });
});

describe('/op and /deop', () => {
  it('hand an awake server /op, with the reply for it to edit', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date(), goingToSleep: false });
    const { edit } = await run(sub('op', null, { nickname: 'Alex', server: 'creative' }));
    expect(edit!.content).toContain('Sending to **Creative**');
    expect(queued()).toMatchObject({ command: 'op', player: 'Alex', reply: { token: 'interaction-token' } });
  });

  it('queue /deop for a sleeping server', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { edit } = await run(sub('deop', null, { nickname: 'Alex', server: 'classic' }));
    expect(edit!.content).toContain('**Alex** stops being an operator when it next wakes');
    expect(queued()).toMatchObject({ command: 'deop', player: 'Alex', reply: null });
  });

  it('refuse what cannot be a nickname', async () => {
    const { first } = await run(sub('op', null, { nickname: 'Alex op Steve', server: 'creative' }));
    expect(first.data.flags).toBe(64);
    expect(mocks.lambdaSend).not.toHaveBeenCalled();
  });

  it('need a server picked', async () => {
    const { first } = await run(sub('op', null, { nickname: 'Alex' }));
    expect(first.data.content).toContain('Pick a server');
  });
});

describe('/ban, /unban and /players', () => {
  it('hand an awake server /ban', async () => {
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date(), goingToSleep: false });
    await run(sub('ban', null, { nickname: 'Griefer', server: 'classic' }));
    expect(queued()).toMatchObject({ command: 'ban', player: 'Griefer', reply: { token: 'interaction-token' } });
  });

  it('queue /unban for a sleeping server', async () => {
    mocks.findServer.mockResolvedValue(null);
    const { edit } = await run(sub('unban', null, { nickname: 'Griefer', server: 'classic' }));
    expect(edit!.content).toContain('**Griefer** gets unbanned when it next wakes');
  });

  it('refuse a ban without a real nickname', async () => {
    const { first } = await run(sub('ban', null, { nickname: 'two words', server: 'classic' }));
    expect(first.data.flags).toBe(64);
  });

  it('/players merges the lists and sessions, on now first, then by last seen', async () => {
    playersJson({ whitelist: ['steve', 'Alex', 'Newbie'], ops: ['Steve'], banned: ['Griefer'], at: '2026-12-25T10:00:00Z' });
    mocks.listOnline.mockResolvedValue([{ player: 'Alex', since: '2026-12-27T09:00:00Z' }]);
    mocks.listSessions.mockResolvedValue([
      { player: 'Steve', start: '2026-12-26T10:00:00Z', end: '2026-12-26T11:00:00Z', seconds: 3600 },
      { player: 'Griefer', start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z', seconds: 3600 },
    ]);
    const { edit } = await run(sub('players', null, { server: 'classic' }));
    const table = edit!.content.split('```')[1].trim().split('\n');
    expect(table[0]).toBe('Player  WL Op Ban Last seen');
    expect(table[1]).toBe('Alex    ✓  ·  ·  on now');
    expect(table[2]).toMatch(/^steve   ✓  ✓  ·  \d+ [hd] ago$/);
    expect(table[3]).toMatch(/^Griefer ·  ·  ✓  \d+ d ago$/);
    expect(table[4]).toBe('Newbie  ✓  ·  ·  never');
    expect(edit!.content).toContain('**Classic**: 4 players');
  });

  it('/players needs a server', async () => {
    const { first } = await run(sub('players', null, {}));
    expect(first.data.content).toContain('Pick a server');
  });
});

describe('/rollback', () => {
  const versions = [
    { Key: 'java-1.5.2/world.tar.gz', VersionId: 'v-old', LastModified: new Date('2026-12-20T10:00:00Z'), Size: 95_000_000 },
    { Key: 'java-1.5.2/world.tar.gz', VersionId: 'v-new', LastModified: new Date('2026-12-27T10:00:00Z'), Size: 96_100_000 },
    { Key: 'java-1.5.2/world.tar.gz.bak', VersionId: 'other', LastModified: new Date('2026-12-28T10:00:00Z'), Size: 1 },
  ];
  const s3 = (sha256: string | undefined = 'abc') =>
    mocks.s3Send.mockReset().mockImplementation(async (cmd: { kind?: string }) =>
      cmd.kind === 'list' ? { Versions: versions } : cmd.kind === 'head' ? { Metadata: sha256 ? { sha256 } : {} } : {},
    );
  const copies = () => mocks.s3Send.mock.calls.map(([c]) => c).filter((c) => c.kind === 'copy');

  it('lists the backups newest first, the current one marked', async () => {
    s3();
    const { edit } = await run(sub('rollback', null, { server: 'classic' }));
    const lines = edit!.content.split('\n');
    expect(lines[1]).toContain(`\`1\` <t:${Date.parse('2026-12-27T10:00:00Z') / 1000}:f>`);
    expect(lines[1]).toContain('96.1 MB · **current**');
    expect(lines[2]).toContain('`2`');
    expect(edit!.content).not.toContain('other');
    expect(copies()).toEqual([]);
  });

  it('asks for the confirmation first', async () => {
    s3();
    const { edit } = await run(sub('rollback', null, { server: 'classic', version: '2', confirm: 'nope' }));
    expect(edit!.content).toContain('run it again with `confirm:Classic`');
    expect(copies()).toEqual([]);
  });

  it('refuses while the server is awake', async () => {
    s3();
    mocks.findServer.mockResolvedValue({ status: 'running', created: new Date(), goingToSleep: false });
    const { edit } = await run(sub('rollback', null, { server: 'classic', version: '2', confirm: 'classic' }));
    expect(edit!.content).toContain('is awake');
    expect(copies()).toEqual([]);
  });

  it('copies the chosen version over the current one, checksum and all', async () => {
    s3();
    mocks.findServer.mockResolvedValue(null);
    const { edit } = await run(sub('rollback', null, { server: 'classic', version: '2', confirm: 'Classic' }));
    expect(copies()).toHaveLength(1);
    expect(copies()[0].input).toEqual({
      Bucket: 'backups',
      Key: 'java-1.5.2/world.tar.gz',
      CopySource: 'backups/java-1.5.2/world.tar.gz?versionId=v-old',
      MetadataDirective: 'COPY',
    });
    expect(edit!.content).toContain('⏪ **Classic** is rolled back');
  });

  it("won't restore a backup without a checksum", async () => {
    s3('');
    mocks.findServer.mockResolvedValue(null);
    const { edit } = await run(sub('rollback', null, { server: 'classic', version: '2', confirm: 'Classic' }));
    expect(edit!.content).toContain('no checksum');
    expect(copies()).toEqual([]);
  });
});
