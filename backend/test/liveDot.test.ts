import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; init?: RequestInit }[] = [];
let name = '🌐-status';
vi.mock('../src/discord/botApi', () => ({
  botConfigured: () => true,
  discord: async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (init?.method === 'PATCH') name = JSON.parse(init.body as string).name;
    return { name };
  },
}));

const { setLiveDot } = await import('../src/discord/liveDot');
const server = { panelChannelId: '42' } as never;
const renames = () => calls.filter((c) => c.init?.method === 'PATCH').length;

describe('status channel dot', () => {
  beforeEach(() => {
    calls.length = 0;
    name = '🌐-status';
  });

  it('leads the status channel with the state colour, keeping the rest of the name', async () => {
    await setLiveDot(server, 'green');
    expect(name).toBe('🟢-status');
    await setLiveDot(server, 'orange');
    expect(name).toBe('🟠-status');
    await setLiveDot(server, 'red');
    expect(name).toBe('🔴-status');
    expect(calls.every((c) => c.path === '/channels/42')).toBe(true);
  });

  it("doesn't rename when the name is already right (rename limit)", async () => {
    name = '🟠-status';
    await setLiveDot(server, 'orange');
    expect(renames()).toBe(0);
  });

  it('adds a dot to a name without one', async () => {
    name = 'status';
    await setLiveDot(server, 'green');
    expect(name).toBe('🟢-status');
  });

  it('does nothing for a server without a status channel', async () => {
    await setLiveDot({} as never, 'green');
    expect(calls).toHaveLength(0);
  });
});
