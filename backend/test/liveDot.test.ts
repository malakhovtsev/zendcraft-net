import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; init?: RequestInit }[] = [];
let name = '☕ Java Classic';
vi.mock('../src/discord/botApi', () => ({
  botConfigured: () => true,
  discord: async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (init?.method === 'PATCH') name = JSON.parse(init.body as string).name;
    return { name };
  },
}));

const { setLiveDot } = await import('../src/discord/liveDot');
const server = { discordCategoryId: '42' } as never;
const renames = () => calls.filter((c) => c.init?.method === 'PATCH').length;

describe('live dot', () => {
  beforeEach(() => {
    calls.length = 0;
    name = '☕ Java Classic';
  });

  it('adds the dot when up and removes it when stopped', async () => {
    await setLiveDot(server, true);
    expect(name).toBe('☕ Java Classic - Online 🟢');
    await setLiveDot(server, false);
    expect(name).toBe('☕ Java Classic');
  });

  it("doesn't rename when the name is already right (rename limit)", async () => {
    await setLiveDot(server, false);
    name = '☕ Java Classic - Online 🟢';
    await setLiveDot(server, true);
    expect(renames()).toBe(0);
  });

  it('replaces the earlier marks', async () => {
    for (const old of ['☕ Java Classic 🟢', '☕ Java Classic 🟢 Online', '☕ Java Classic [Online 🟢]', '☕ Java Classic: Online 🟢']) {
      name = old;
      await setLiveDot(server, true);
      expect(name).toBe('☕ Java Classic - Online 🟢');
    }
  });

  it('does nothing for a server without a category', async () => {
    await setLiveDot({} as never, true);
    expect(calls).toHaveLength(0);
  });
});
