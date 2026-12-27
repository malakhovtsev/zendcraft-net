import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ discord: vi.fn(), updatePanel: vi.fn(), listOnline: vi.fn() }));
vi.mock('../src/discord/botApi', () => ({ botConfigured: () => true, discord: mocks.discord }));
vi.mock('../src/sessions/store', () => ({ updatePanel: mocks.updatePanel, listOnline: mocks.listOnline }));

const { panelMessage, updatePanel } = await import('../src/discord/panel');
const server = { slug: 'creative', label: 'Creative', idleSeconds: 1800 } as never;
const woke = { wokeBy: '123', wokeAt: '2026-12-27T10:00:00Z' };
const button = (m: { components: { components: { custom_id: string }[] }[] }) => m.components[0]?.components[0]?.custom_id;

describe('status message', () => {
  it('asleep: who woke it last, and the button', () => {
    const m = panelMessage(server, { state: 'asleep', ...woke }, 0);
    expect(m.content).toBe('😴 **Creative** is asleep\n-# Last woken by <@123> <t:1798365600:R>');
    expect(button(m)).toBe('wake:creative');
    expect(m.allowed_mentions).toEqual({ parse: [] }); // never pings
  });

  it('asleep, never woken from Discord: just the state', () => {
    expect(panelMessage(server, {}, 0).content).toBe('😴 **Creative** is asleep');
  });

  it('waking: who woke it, button greyed out', () => {
    const m = panelMessage(server, { state: 'waking', ...woke }, 0);
    expect(m.content).toBe('☀️ **Creative** is waking up…\n-# Woken by <@123> <t:1798365600:R>');
    expect(m.components[0].components[0]).toMatchObject({ disabled: true, style: 2 });
  });

  it('up: players and the idle time, no button', () => {
    const m = panelMessage(server, { state: 'up', ...woke }, 2);
    expect(m.content).toBe(
      '🟢 **Creative** is online · 2 players\n-# Woken by <@123> <t:1798365600:R> · sleeps after 30 min without players',
    );
    expect(m.components).toEqual([]);
    expect(panelMessage(server, { state: 'up' }, 1).content).toContain('· 1 player');
  });

  it("failed: says so, and the button's back", () => {
    const m = panelMessage(server, { state: 'failed', ...woke }, 0);
    expect(m.content).toBe("⚠️ **Creative** didn't start\n-# Try again in a few minutes");
    expect(button(m)).toBe('wake:creative');
  });
});

describe('updating the status message', () => {
  it('only a stop is held back by a pending wake', async () => {
    mocks.updatePanel.mockReset().mockResolvedValue({ state: 'up', messageId: 'm' });
    mocks.listOnline.mockResolvedValue([]);
    mocks.discord.mockReset().mockResolvedValue(null);
    await updatePanel({ ...(server as object), id: 'java-creative', panelChannelId: 'chan' } as never, { state: 'up' });
    expect(mocks.updatePanel).toHaveBeenCalledWith('java-creative', { state: 'up' }, false);
  });

  const configured = { ...(server as object), id: 'java-creative', panelChannelId: 'chan' } as never;

  it("a stop doesn't undo a wake that's on its way (pressed during a sleep)", async () => {
    mocks.updatePanel.mockReset().mockResolvedValue(null); // the store found it waking
    mocks.discord.mockReset();
    await updatePanel(configured, { state: 'asleep' });
    expect(mocks.updatePanel).toHaveBeenCalledWith('java-creative', { state: 'asleep' }, true);
    expect(mocks.discord).not.toHaveBeenCalled();
  });

  it('a stop otherwise shows it asleep', async () => {
    mocks.updatePanel.mockReset().mockResolvedValue({ state: 'up', messageId: 'm' });
    mocks.listOnline.mockResolvedValue([]);
    mocks.discord.mockReset().mockResolvedValue(null);
    await updatePanel(configured, { state: 'asleep' });
    expect(mocks.updatePanel).toHaveBeenLastCalledWith('java-creative', { state: 'asleep' }, true);
    expect(mocks.discord).toHaveBeenCalledWith('/channels/chan/messages/m', expect.objectContaining({ method: 'PATCH' }));
  });
});
