import { LAMP_OFF, LAMP_ON } from '../src/discord/format';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ discord: vi.fn(), updatePanel: vi.fn(), listOnline: vi.fn() }));
vi.mock('../src/discord/botApi', () => ({ botConfigured: () => true, discord: mocks.discord }));
vi.mock('../src/sessions/store', () => ({ updatePanel: mocks.updatePanel, listOnline: mocks.listOnline }));

const { panelMessage, updatePanel } = await import('../src/discord/panel');
const server = { slug: 'creative', label: 'Creative', idleSeconds: 1800, host: 'creative.zendcraft.net', port: 25565 } as never;
// What a player needs to join comes first, then the server's state (no
// region here: the test server has no location), then the invisible spacer
// above the buttons
const top = '**IP:** `creative.zendcraft.net`\n**Version:** 1.17.1\n\n';
const end = '\n\n\u200b';
const woke = { wokeBy: '123', wokeAt: '2026-12-27T10:00:00Z' };
const button = (m: { components: { components: { custom_id: string }[] }[] }) => m.components[0]?.components[0]?.custom_id;

describe('status message', () => {
  it('asleep: who woke it last, and the button', () => {
    const m = panelMessage(server, { state: 'asleep', ...woke }, 0, { version: '1.17.1' });
    expect(m.content).toBe(`${top}**Status:** Sleeping ${LAMP_OFF}\n-# Last woken by <@123> <t:1798365600:R> · takes up to 5 minutes to wake${end}`);
    expect(button(m)).toBe('wake:creative');
    expect(m.allowed_mentions).toEqual({ parse: [] }); // never pings
  });

  it('asleep, never woken from Discord: just the state', () => {
    expect(panelMessage(server, {}, 0, { version: '1.17.1' }).content).toBe(`${top}**Status:** Sleeping ${LAMP_OFF}\n-# Takes up to 5 minutes to wake${end}`);
  });

  it('waking: who woke it, button greyed out', () => {
    const m = panelMessage(server, { state: 'waking', ...woke }, 0, { version: '1.17.1' });
    expect(m.content).toBe(`${top}**Status:** Waking up… ${LAMP_OFF}\n-# Woken by <@123> <t:1798365600:R> · ready in up to 5 minutes${end}`);
    expect(m.components[0].components[0]).toMatchObject({ disabled: true, style: 2 });
  });

  it('up: players and the idle time, only the page link', () => {
    const m = panelMessage(server, { state: 'up', ...woke }, 2, { version: '1.17.1' });
    expect(m.content).toBe(
      `${top}**Status:** Online ${LAMP_ON}\n**Players:** 2\n-# Woken by <@123> <t:1798365600:R> · sleeps after 30 min without players${end}`,
    );
    expect(m.components[0].components).toEqual([
      expect.objectContaining({ style: 5, label: 'Server page', url: expect.stringMatching(/^https:\/\/zendcraft\.net\/\w+\/$/) }),
    ]);
    expect(panelMessage(server, { state: 'up' }, 1).content).toContain('**Players:** 1');
  });

  it('a custom port: in the address, with a note not to share it, and no version until known', () => {
    const classic = { slug: 'classic', label: 'Classic', host: 'java.zendcraft.net', port: 21337 } as never;
    expect(panelMessage(classic, {}, 0).content).toBe(
      `**IP:** \`java.zendcraft.net:21337\`\n-# Custom port for security reasons on older versions, don't share\n\n**Status:** Sleeping ${LAMP_OFF}\n-# Takes up to 5 minutes to wake\n\n\u200b`,
    );
  });

  it('the waker under the state, the port note under the IP, the state last', () => {
    const classic = { slug: 'classic', label: 'Classic', host: 'java.zendcraft.net', port: 21337 } as never;
    expect(panelMessage(classic, { state: 'asleep', ...woke }, 0).content).toBe(
      `**IP:** \`java.zendcraft.net:21337\`\n-# Custom port for security reasons on older versions, don't share\n\n**Status:** Sleeping ${LAMP_OFF}\n-# Last woken by <@123> <t:1798365600:R> · takes up to 5 minutes to wake\n\n\u200b`,
    );
  });

  it("failed: says so, and the button's back", () => {
    const m = panelMessage(server, { state: 'failed', ...woke }, 0, { version: '1.17.1' });
    expect(m.content).toBe(`${top}**Status:** Didn't start ${LAMP_OFF}\n-# Try again in a few minutes${end}`);
    expect(button(m)).toBe('wake:creative');
  });

  it('mods: optional ones on one line with the Prism tip; no required line when none are needed', () => {
    const m = panelMessage(server, {}, 0, { version: '26.4.1', recommended: ['Distant Horizons', 'Sodium'] });
    expect(m.content).toBe(
      `**IP:** \`creative.zendcraft.net\`\n**Version:** 26.4.1\n**Optional client mods:** Distant Horizons, Sodium\n-# Get them in Prism: Mods → Download mods\n\n**Status:** Sleeping ${LAMP_OFF}\n-# Takes up to 5 minutes to wake\n\n\u200b`,
    );
  });

  it('mods players need come first; no mods, no tip', () => {
    expect(panelMessage(server, {}, 0, { required: ['Create'], recommended: ['Sodium'] }).content).toContain(
      '**Required client mods:** Create\n**Optional client mods:** Sodium\n-# Get them in Prism',
    );
    expect(panelMessage(server, {}, 0, { version: '26.4.1' }).content).not.toMatch(/mods|Prism/);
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

  it('required mods from what the server published; no line when there are none or it can\'t tell', async () => {
    mocks.updatePanel.mockReset().mockResolvedValue({ state: 'asleep', messageId: 'm' });
    mocks.discord.mockReset().mockResolvedValue(null);
    const sent = async (info: object, recommended: object = { creative: ['Sodium'] }) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
        Response.json(String(url).endsWith('recommended-mods.json') ? recommended : info),
      );
      await updatePanel(configured, {});
      return JSON.parse(mocks.discord.mock.lastCall![1].body).content as string;
    };
    expect(await sent({ version: '1.5.2' })).toContain('**Version:** 1.5.2\n**Optional client mods:** Sodium\n');
    expect(await sent({ version: '26.4.1', mods: ['Lithium'], clientMods: [] })).not.toContain('Required');
    expect(await sent({ version: '26.4.1', mods: ['Lithium', 'Create'], clientMods: ['Create'] })).toContain('**Required client mods:** Create\n');
    expect(await sent({ version: '26.4.1', mods: ['Mystery'] })).not.toContain('Required');
    expect(await sent({}, {})).not.toMatch(/mods|Prism/);
    expect(await sent({ version: '26.4.1' }, { creative: ['**bold**', 'Sodium'] })).toContain('**Optional client mods:** Sodium\n');
  });

  it('the region with its flag sits with the status: where it last ran, else servers.json', () => {
    const here = { ...server, location: 'fsn1' };
    expect(panelMessage(here, {}, 0, { version: '26.4.1' }).content).toContain(
      `**Version:** 26.4.1\n\n**Region:** Germany 🇩🇪\n**Status:** Sleeping ${LAMP_OFF}`,
    );
    expect(panelMessage(here, {}, 0, { location: 'ash' }).content).toContain('**Region:** US East 🇺🇸\n');
    expect(panelMessage(here, {}, 0).content).toContain('**Region:** Germany 🇩🇪\n');
  });
});
