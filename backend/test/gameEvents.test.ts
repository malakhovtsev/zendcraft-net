import { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  online: [] as { player: string; since: string }[],
  closeSession: vi.fn(),
  markOnline: vi.fn(),
  recordDeath: vi.fn(),
  putStats: vi.fn(),
  recordBilling: vi.fn(),
  refreshLeaderboard: vi.fn(),
  panel: {} as Record<string, unknown>,
  updatePanel: vi.fn(),
  setLiveDot: vi.fn(),
}));

vi.mock('../src/config', () => ({
  gameServer: { hetznerToken: '', name: 'zendcraft-classic' },
  javaServer: { host: 'localhost', port: 1 },
  sessions: { table: 'test', eventsToken: 'secret-token' },
  gameServers: [{ id: 'java-1.5.2' }, { id: 'java-creative' }],
}));
vi.mock('../src/discord/leaderboard', () => ({ refreshLeaderboard: mocks.refreshLeaderboard }));
vi.mock('../src/discord/panel', () => ({ updatePanel: mocks.updatePanel }));
vi.mock('../src/discord/liveDot', () => ({ setLiveDot: mocks.setLiveDot }));
vi.mock('../src/sessions/store', () => ({
  listOnline: async () => mocks.online,
  closeSession: mocks.closeSession,
  markOnline: mocks.markOnline,
  recordDeath: mocks.recordDeath,
  putStats: mocks.putStats,
  recordBilling: mocks.recordBilling,
  updatePanel: async () => mocks.panel,
}));

const { default: app } = await import('../src/app');
let base = '';
let server: ReturnType<typeof app.listen>;
beforeAll(() => {
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/game-events`;
});
afterAll(() => server.close());
beforeEach(() => {
  mocks.online = [];
  mocks.closeSession.mockReset();
  mocks.markOnline.mockReset();
  mocks.updatePanel.mockReset();
  mocks.setLiveDot.mockReset();
  mocks.panel = {};
});

const post = (body: unknown, token = 'secret-token') =>
  fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-game-events-token': token },
    body: JSON.stringify(body),
  });

describe('POST /api/game-events', () => {
  it('needs the token', async () => {
    expect((await post({ server: 'java-1.5.2', events: [] }, 'wrong')).status).toBe(401);
    expect(mocks.markOnline).not.toHaveBeenCalled();
  });

  it('rejects unknown servers and bad events', async () => {
    expect((await post({ server: 'other', events: [] })).status).toBe(400);
    const bad = { type: 'join', player: 'no spaces allowed', at: '2025-01-01T00:00:00Z' };
    expect((await post({ server: 'java-1.5.2', events: [bad] })).status).toBe(400);
  });

  it('records deaths, and distance on leave and stop', async () => {
    mocks.online = [
      { player: 'Alex', since: '2025-01-01T00:00:00Z' },
      { player: 'Steve', since: '2025-01-01T00:00:00Z' },
    ];
    const at = '2025-01-01T01:00:00Z';
    const res = await post({
      server: 'java-1.5.2',
      events: [
        { type: 'death', player: 'Alex', at, cause: 'was slain by Zombie' },
        { type: 'leave', player: 'Alex', at, reason: 'disconnect.quitting', blocks: 1234 },
        { type: 'stop', at: '2025-01-01T02:00:00Z', blocks: { Steve: 99 } },
      ],
    });
    expect(res.status).toBe(200);
    expect(mocks.recordDeath).toHaveBeenCalledWith('java-1.5.2', { player: 'Alex', at, cause: 'was slain by Zombie' });
    expect(mocks.closeSession).toHaveBeenCalledWith('java-1.5.2', expect.objectContaining({ player: 'Alex', blocks: 1234 }));
    expect(mocks.closeSession).toHaveBeenCalledWith('java-1.5.2', expect.objectContaining({ player: 'Steve', blocks: 99 }));
    expect(mocks.refreshLeaderboard).toHaveBeenCalledWith(expect.objectContaining({ id: 'java-1.5.2' }));
  });

  it("stores Minecraft's stats and refreshes the leaderboard", async () => {
    const stats = { seconds: 100, blocks: 2000, deaths: 1, mobKills: 3, placed: 40 };
    const at = '2025-01-01T01:00:00Z';
    const res = await post({ server: 'java-creative', events: [{ type: 'stats', player: 'Alex', at, stats }] });
    expect(res.status).toBe(200);
    expect(mocks.putStats).toHaveBeenCalledWith('java-creative', 'Alex', at, stats);
    expect(mocks.refreshLeaderboard).toHaveBeenCalledWith(expect.objectContaining({ id: 'java-creative' }));
  });

  it('adds a machine\'s billed hours at its type\'s price, without touching the leaderboard', async () => {
    mocks.refreshLeaderboard.mockReset();
    const at = '2026-12-28T01:00:00Z';
    const res = await post({ server: 'java-creative', events: [{ type: 'billed', at, machine: '123456', serverType: 'cx23', hours: 3 }] });
    expect(res.status).toBe(200);
    expect(mocks.recordBilling).toHaveBeenCalledWith('java-creative', '123456', 3, expect.closeTo(0.0342, 4), at);
    expect(mocks.refreshLeaderboard).not.toHaveBeenCalled();
    for (const bad of [{ hours: 0 }, { hours: 1.5 }, { hours: 1000 }, { machine: 'abc' }, { serverType: 'CX 23' }]) {
      const e = { type: 'billed', at, machine: '1', serverType: 'cx23', hours: 1, ...bad };
      expect((await post({ server: 'java-creative', events: [e] })).status).toBe(400);
    }
  });

  it('rejects bad stats', async () => {
    const at = '2025-01-01T01:00:00Z';
    const good = { seconds: 1, blocks: 1, deaths: 1, mobKills: 1, placed: 1 };
    for (const stats of [undefined, { ...good, seconds: -1 }, { ...good, placed: 1.5 }, { ...good, extra: 1 }, { seconds: 1 }]) {
      expect((await post({ server: 'java-creative', events: [{ type: 'stats', player: 'Alex', at, stats }] })).status).toBe(400);
    }
  });

  it('rejects bad distances and deaths', async () => {
    const at = '2025-01-01T01:00:00Z';
    for (const e of [
      { type: 'leave', player: 'Alex', at, blocks: -1 },
      { type: 'leave', player: 'Alex', at, blocks: 1.5 },
      { type: 'stop', at, blocks: { 'not a name': 5 } },
      { type: 'stop', at, blocks: [5] },
      { type: 'death', player: 'Alex', at },
      { type: 'death', player: 'Alex', at, cause: 'x'.repeat(201) },
    ]) {
      expect((await post({ server: 'java-1.5.2', events: [e] })).status).toBe(400);
    }
  });

  it('leaves the leaderboard alone for joins, and still answers if it fails', async () => {
    mocks.refreshLeaderboard.mockReset();
    await post({ server: 'java-1.5.2', events: [{ type: 'join', player: 'Alex', at: '2025-01-01T00:00:00Z' }] });
    expect(mocks.refreshLeaderboard).not.toHaveBeenCalled();
    mocks.refreshLeaderboard.mockRejectedValue(new Error('Discord down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post({ server: 'java-1.5.2', events: [{ type: 'stop', at: '2025-01-01T02:00:00Z' }] });
    expect(res.status).toBe(200);
  });

  it('takes events from every configured server', async () => {
    const res = await post({ server: 'java-creative', events: [{ type: 'join', player: 'Alex', at: '2025-01-01T00:00:00Z' }] });
    expect(res.status).toBe(200);
    expect(mocks.markOnline).toHaveBeenCalledWith('java-creative', 'Alex', '2025-01-01T00:00:00Z');
  });

  it('marks a joining player online', async () => {
    const res = await post({ server: 'java-1.5.2', events: [{ type: 'join', player: 'Alex', at: '2025-01-01T00:00:00Z' }] });
    expect(res.status).toBe(200);
    expect(mocks.markOnline).toHaveBeenCalledWith('java-1.5.2', 'Alex', '2025-01-01T00:00:00Z');
  });

  it('closes the session on leave, and ignores a replayed leave', async () => {
    mocks.online = [{ player: 'Alex', since: '2025-01-01T00:00:00Z' }];
    await post({ server: 'java-1.5.2', events: [{ type: 'leave', player: 'Alex', at: '2025-01-01T01:00:00Z', reason: 'disconnect.quitting' }] });
    expect(mocks.closeSession).toHaveBeenCalledWith('java-1.5.2', {
      player: 'Alex',
      start: '2025-01-01T00:00:00Z',
      end: '2025-01-01T01:00:00Z',
      seconds: 3600,
      reason: 'disconnect.quitting',
    });

    mocks.online = [];
    mocks.closeSession.mockReset();
    await post({ server: 'java-1.5.2', events: [{ type: 'leave', player: 'Alex', at: '2025-01-01T01:00:00Z' }] });
    expect(mocks.closeSession).not.toHaveBeenCalled();
  });

  it('closes everyone on stop', async () => {
    mocks.online = [
      { player: 'Alex', since: '2025-01-01T00:00:00Z' },
      { player: 'Sam', since: '2025-01-01T00:30:00Z' },
    ];
    await post({ server: 'java-1.5.2', events: [{ type: 'stop', at: '2025-01-01T01:00:00Z' }] });
    expect(mocks.closeSession.mock.calls.map(([, s]) => [s.player, s.seconds, s.reason])).toEqual([
      ['Alex', 3600, 'server stopped'],
      ['Sam', 1800, 'server stopped'],
    ]);
  });

  it('a stop records when it went to sleep, for "last online"', async () => {
    await post({ server: 'java-creative', events: [{ type: 'stop', at: '2026-12-30T11:00:00Z' }] });
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'asleep', sleptAt: '2026-12-30T11:00:00Z' });
  });

  it('the first up starts the timer and the empty countdown; the second up keeps them', async () => {
    const at = '2026-12-30T10:00:00Z';
    await post({ server: 'java-creative', events: [{ type: 'up', at }] });
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'up', upAt: at, emptySince: at, sleepsAt: '' });
    mocks.panel = { state: 'up' };
    await post({ server: 'java-creative', events: [{ type: 'up', at: '2026-12-30T10:00:30Z' }] });
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'up' });
  });

  it('joins clear "empty since"; the last leave sets it', async () => {
    mocks.panel = { state: 'up' };
    mocks.online = [{ player: 'Steve', since: '2026-12-30T10:00:00Z' }];
    await post({ server: 'java-creative', events: [{ type: 'join', player: 'Alex', at: '2026-12-30T10:05:00Z' }] });
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'up', emptySince: '', sleepsAt: '' });
    mocks.online = [];
    await post({ server: 'java-creative', events: [{ type: 'leave', player: 'Steve', at: '2026-12-30T10:09:00Z' }] });
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'up', emptySince: '2026-12-30T10:09:00Z' });
  });

  it('alive redraws the status message (its timer) without renaming the channel', async () => {
    mocks.panel = { state: 'up' };
    mocks.refreshLeaderboard.mockReset();
    expect((await post({ server: 'java-creative', events: [{ type: 'alive', at: '2026-12-30T10:01:00Z' }] })).status).toBe(200);
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'up', sleepsAt: '' });
    // With nobody on, the agent says when it'll sleep
    const sleepsAt = '2026-12-30T10:35:00Z';
    expect((await post({ server: 'java-creative', events: [{ type: 'alive', at: '2026-12-30T10:02:00Z', sleepsAt }] })).status).toBe(200);
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'up', sleepsAt });
    expect((await post({ server: 'java-creative', events: [{ type: 'alive', at: '2026-12-30T10:03:00Z', sleepsAt: 'soon' }] })).status).toBe(400);
    expect(mocks.setLiveDot).not.toHaveBeenCalled();
    expect(mocks.refreshLeaderboard).not.toHaveBeenCalled();
  });

  it('a late alive after the stop leaves it asleep', async () => {
    mocks.panel = { state: 'asleep' };
    await post({ server: 'java-creative', events: [{ type: 'alive', at: '2026-12-30T08:23:46Z' }] });
    expect(mocks.updatePanel).not.toHaveBeenCalled();
    // In one batch, the stop wins over an alive after it
    await post({ server: 'java-creative', events: [{ type: 'stop', at: '2026-12-30T08:23:42Z' }, { type: 'alive', at: '2026-12-30T08:23:46Z' }] });
    expect(mocks.updatePanel).toHaveBeenLastCalledWith({ id: 'java-creative' }, { state: 'asleep', sleptAt: '2026-12-30T08:23:42Z' });
  });
});
