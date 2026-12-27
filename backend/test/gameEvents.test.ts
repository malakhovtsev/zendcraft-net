import { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  online: [] as { player: string; since: string }[],
  closeSession: vi.fn(),
  markOnline: vi.fn(),
}));

vi.mock('../src/config', () => ({
  gameServer: { hetznerToken: '', name: 'zendcraft-classic' },
  javaServer: { host: 'localhost', port: 1 },
  sessions: { table: 'test', eventsToken: 'secret-token' },
  gameServers: [{ id: 'java-1.5.2' }, { id: 'java-creative' }],
}));
vi.mock('../src/sessions/store', () => ({
  listOnline: async () => mocks.online,
  closeSession: mocks.closeSession,
  markOnline: mocks.markOnline,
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
});
