import { LAMP_OFF, LAMP_ON } from '../src/discord/format';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ discord: vi.fn(), updatePanel: vi.fn(), listOnline: vi.fn() }));
vi.mock('../src/discord/botApi', () => ({ botConfigured: () => true, discord: mocks.discord }));
vi.mock('../src/sessions/store', () => ({ updatePanel: mocks.updatePanel, listOnline: mocks.listOnline }));

const { panelMessage, updatePanel } = await import('../src/discord/panel');
const server = { slug: 'creative', label: 'Creative', idleSeconds: 1800, host: 'creative.zendcraft.net', port: 25565 } as never;
const ip = '\n\n**Version:** 1.17.1\n**IP:** `creative.zendcraft.net`\n\u200b';
const woke = { wokeBy: '123', wokeAt: '2026-12-27T10:00:00Z' };
const button = (m: { components: { components: { custom_id: string }[] }[] }) => m.components[0]?.components[0]?.custom_id;

describe('status message', () => {
  it('asleep: who woke it last, and the button', () => {
    const m = panelMessage(server, { state: 'asleep', ...woke }, 0, '1.17.1');
    expect(m.content).toBe(`${LAMP_OFF} **Sleeping**\n-# Last woken by <@123> <t:1798365600:R>\n-# Waking up takes up to 5 minutes${ip}`);
    expect(button(m)).toBe('wake:creative');
    expect(m.allowed_mentions).toEqual({ parse: [] }); // never pings
  });

  it('asleep, never woken from Discord: just the state', () => {
    expect(panelMessage(server, {}, 0, '1.17.1').content).toBe(`${LAMP_OFF} **Sleeping**\n-# Waking up takes up to 5 minutes\n\n**Version:** 1.17.1\n**IP:** \`creative.zendcraft.net\`\n\u200b`);
  });

  it('waking: who woke it, button greyed out', () => {
    const m = panelMessage(server, { state: 'waking', ...woke }, 0, '1.17.1');
    expect(m.content).toBe(`${LAMP_OFF} **Waking up…**\n-# Woken by <@123> <t:1798365600:R> · ready in up to 5 minutes${ip}`);
    expect(m.components[0].components[0]).toMatchObject({ disabled: true, style: 2 });
  });

  it('up: players and the idle time, only the page link', () => {
    const m = panelMessage(server, { state: 'up', ...woke }, 2, '1.17.1');
    expect(m.content).toBe(
      `${LAMP_ON} **Online** · 2 players\n-# Woken by <@123> <t:1798365600:R> · sleeps after 30 min without players${ip}`,
    );
    expect(m.components[0].components).toEqual([
      expect.objectContaining({ style: 5, label: 'Server page', url: expect.stringMatching(/^https:\/\/zendcraft\.net\/\w+\/$/) }),
    ]);
    expect(panelMessage(server, { state: 'up' }, 1).content).toContain('· 1 player');
  });

  it('a custom port: in the address, with a note not to share it, and no version until known', () => {
    const classic = { slug: 'classic', label: 'Classic', host: 'java.zendcraft.net', port: 21337 } as never;
    expect(panelMessage(classic, {}, 0).content).toBe(
      `${LAMP_OFF} **Sleeping**\n-# Waking up takes up to 5 minutes\n\n**IP:** \`java.zendcraft.net:21337\`\n-# Custom port for security reasons on older versions, don't share\n\u200b`,
    );
  });

  it('the waker under the state, the port note under the IP', () => {
    const classic = { slug: 'classic', label: 'Classic', host: 'java.zendcraft.net', port: 21337 } as never;
    expect(panelMessage(classic, { state: 'asleep', ...woke }, 0).content).toBe(
      `${LAMP_OFF} **Sleeping**\n-# Last woken by <@123> <t:1798365600:R>\n-# Waking up takes up to 5 minutes\n\n**IP:** \`java.zendcraft.net:21337\`\n-# Custom port for security reasons on older versions, don't share\n\u200b`,
    );
  });

  it("failed: says so, and the button's back", () => {
    const m = panelMessage(server, { state: 'failed', ...woke }, 0, '1.17.1');
    expect(m.content).toBe(`${LAMP_OFF} **Didn't start**\n-# Try again in a few minutes${ip}`);
    expect(button(m)).toBe('wake:creative');
  });
});

describe('updating the status message', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ version: '1.17.1' }));
  });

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

  it('shows the region with its flag: where it last ran, else servers.json', () => {
    const here = { ...server, location: 'fsn1' };
    expect(panelMessage(here, {}, 0, '26.4.1').content).toContain('**Version:** 26.4.1\n**Region:** Germany 🇩🇪\n**IP:**');
    expect(panelMessage(here, {}, 0, '26.4.1', 'ash').content).toContain('**Region:** US East 🇺🇸\n');
    expect(panelMessage(here, {}, 0).content).toContain('**Region:** Germany 🇩🇪\n**IP:**');
  });
});
