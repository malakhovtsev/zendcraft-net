import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listSessions: vi.fn(),
  listDeaths: vi.fn(),
  ssmSend: vi.fn(),
}));

vi.mock('../src/config', () => ({
  discordBot: { tokenParameter: '/zendcraft/discord/bot-token' },
  gameServer: { hetznerToken: '' },
  gameServers: [],
  findGameServer: () => undefined,
  sessions: { table: 'test' },
}));
vi.mock('../src/sessions/store', () => ({
  listSessions: mocks.listSessions,
  listDeaths: mocks.listDeaths,
  listStats: async () => [],
}));
vi.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: class {
    send = mocks.ssmSend;
  },
  GetParameterCommand: class {
    constructor(public input: unknown) {}
  },
  PutParameterCommand: class {},
}));

const { leaderboardText, refreshLeaderboard } = await import('../src/discord/leaderboard');

const s = (player: string, start: string, seconds: number, blocks?: number) => ({
  player,
  start,
  end: start,
  seconds,
  ...(blocks !== undefined ? { blocks } : {}),
});
const t = (iso: string) => Math.floor(Date.parse(iso) / 1000);

describe('leaderboardText', () => {
  const now = new Date('2026-12-30T00:00:00Z');

  it("1.5.2: a table of recorded time, distance and deaths, and who's most", () => {
    const text = leaderboardText(
      'Classic',
      [
        s('Steve', '2025-07-11T00:00:00Z', 3600),
        s('alex_1', '2025-08-01T00:00:00Z', 7200),
        s('Steve', '2026-12-28T00:00:00Z', 600, 2500),
        s('ALEX_1', '2026-12-29T00:00:00Z', 60, 300),
      ],
      [
        { player: 'Steve', at: '2026-12-28T00:10:00Z', cause: 'drowned' },
        { player: 'steve', at: '2026-12-28T00:20:00Z', cause: 'fell from a high place' },
      ],
      [],
      now,
    );
    expect(text).toBe(
      [
        '## 🏆 Classic leaderboard',
        '```',
        '   Player Time  Km Died',
        '🥇 alex_1   2h 0.3    0',
        ' 2 Steve    1h 2.5    2',
        '```',
        '🏆 **Leaders**',
        '```',
        'Time played alex_1    2 h',
        'Distance    Steve  2.5 km',
        'Deaths      Steve       2',
        '```',
        `-# Time played since <t:${t('2025-07-11T00:00:00Z')}:D>`,
        `-# Distance and deaths since <t:${t('2026-12-28T00:00:00Z')}:D>`,
        `-# Updated <t:${t('2026-12-30T00:00:00Z')}:R>`,
      ].join('\n'),
    );
  });

  it("1.7+: Minecraft's own stats, with mob kills and blocks placed", () => {
    const stat = (player: string, seconds: number, blocks: number, deaths: number, mobKills: number, placed: number) => ({
      player,
      at: '2026-12-29T00:00:00Z',
      seconds,
      blocks,
      deaths,
      mobKills,
      placed,
    });
    const text = leaderboardText('Creative', [], [], [stat('Bob', 349, 1587, 0, 0, 3), stat('Alex', 172532, 940740, 2, 96, 25859)], now);
    expect(text).toBe(
      [
        '## 🏆 Creative leaderboard',
        '```',
        '   Player Time  Km Died Kills Blocks',
        '🥇 Alex    48h 941    2    96  25.9k',
        ' 2 Bob      6m 1.6    0     0      3',
        '```',
        '🏆 **Leaders**',
        '```',
        'Time played   Alex     48 h',
        'Distance      Alex 940.7 km',
        'Deaths        Alex        2',
        'Mobs killed   Alex       96',
        'Blocks placed Alex   25,859',
        '```',
        "-# Minecraft's own stats, all time",
        `-# Updated <t:${t('2026-12-30T00:00:00Z')}:R>`,
      ].join('\n'),
    );
  });

  it('before any recording: zeros, and says when the rest starts', () => {
    const text = leaderboardText('Classic', [s('Steve', '2025-07-11T00:00:00Z', 3600)], [], [], now);
    expect(text).toContain('🥇 Steve    1h  0    0');
    expect(text).toContain('-# Distance and deaths count from the next session');
    expect(text).not.toContain('Deaths      ');
  });

  it('cuts names longer than 12 characters, in both tables', () => {
    const stat = { at: '', seconds: 3600, blocks: 1, deaths: 1, mobKills: 1, placed: 1 };
    const text = leaderboardText('Creative', [], [], [{ player: 'Sixteen_chars_xy', ...stat }]);
    expect(text).not.toContain('Sixteen_chars_xy');
    expect(text.match(/Sixteen_cha…/g)).toHaveLength(6);
  });

  it('says when nobody has played', () => {
    expect(leaderboardText('Creative', [], [])).toContain('Nobody has played yet.');
  });
});

describe('refreshLeaderboard', () => {
  const server = { slug: 'classic', label: 'Classic', id: 'java-1.5.2', host: '', port: 1, hetznerName: '', leaderboardChannelId: 'chan' };
  let calls: { method: string; path: string; body?: string; auth?: string }[] = [];
  let existing: { id: string; author: { id: string } }[] = [];

  beforeEach(() => {
    calls = [];
    mocks.listSessions.mockResolvedValue([s('Steve', '2025-07-11T00:00:00Z', 3600)]);
    mocks.listDeaths.mockResolvedValue([]);
    mocks.ssmSend.mockResolvedValue({ Parameter: { Value: 'bot-token' } });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://discord.com/api/v10', '');
      calls.push({ method: init.method ?? 'GET', path, body: init.body as string, auth: (init.headers as Record<string, string>).Authorization });
      const json = path === '/users/@me' ? { id: 'bot' } : path.includes('?limit') ? existing : {};
      return { ok: true, status: 200, json: async () => json };
    });
  });

  it('posts the first time, with the bot token and no pings', async () => {
    existing = [{ id: 'm1', author: { id: 'someone' } }];
    await refreshLeaderboard(server);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('/channels/chan/messages');
    expect(post.auth).toBe('Bot bot-token');
    expect(JSON.parse(post.body!)).toMatchObject({ allowed_mentions: { parse: [] } });
    expect(JSON.parse(post.body!).content).toContain('🥇 Steve');
  });

  it('edits its own message after that', async () => {
    existing = [{ id: 'm1', author: { id: 'someone' } }, { id: 'm2', author: { id: 'bot' } }];
    await refreshLeaderboard(server);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toContain('PATCH /channels/chan/messages/m2');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('does nothing for a server without a leaderboard channel', async () => {
    await refreshLeaderboard({ ...server, leaderboardChannelId: '' });
    expect(calls).toEqual([]);
  });
});
