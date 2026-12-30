import { FLAG_DE, FLAG_US, LAMP_OFF, LAMP_ON } from '../src/discord/format';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ discord: vi.fn(), updatePanel: vi.fn(), listOnline: vi.fn() }));
vi.mock('../src/discord/botApi', () => ({ botConfigured: () => true, discord: mocks.discord }));
vi.mock('../src/sessions/store', () => ({ updatePanel: mocks.updatePanel, listOnline: mocks.listOnline }));

const { panelMessage, playersDot, updatePanel } = await import('../src/discord/panel');
const server = { slug: 'creative', label: 'Creative', idleSeconds: 1800, host: 'creative.zendcraft.net', port: 25565 } as never;
// What a player needs to join comes first, then the server's state (no
// region here: the test server has no location), right above the buttons
const top = '**IP:** `creative.zendcraft.net`\n**Version:** 1.17.1\n\n';
const end = '';
const woke = { wokeBy: '123', wokeAt: '2026-12-27T10:00:00Z' };
const button = (m: { components: { components: { custom_id: string }[] }[] }) => m.components[0]?.components[0]?.custom_id;

describe('status message', () => {
  it('asleep: who woke it last, and the button', () => {
    const m = panelMessage(server, { state: 'asleep', ...woke }, 0, { version: '1.17.1' });
    expect(m.content).toBe(`${top}**Status:** Sleeping ${LAMP_OFF}\n-# Last woken by <@123> <t:1798365600:R> · takes up to 5 minutes to wake${end}`);
    expect(button(m)).toBe('wake:creative');
    expect(m.allowed_mentions).toEqual({ parse: [] }); // never pings
  });

  it('asleep after a recorded sleep: when it was last online, then who last woke it', () => {
    const m = panelMessage(server, { state: 'asleep', ...woke, sleptAt: '2026-12-30T10:00:00Z' }, 0, { version: '1.17.1' });
    expect(m.content).toContain(`**Status:** Sleeping ${LAMP_OFF}\n-# Last online <t:1798624800:R> · last woken by <@123>`);
    expect(m.content).not.toContain('up to 5 minutes');
  });

  it('asleep, never woken from Discord: just the state', () => {
    expect(panelMessage(server, {}, 0, { version: '1.17.1' }).content).toBe(`${top}**Status:** Sleeping ${LAMP_OFF}\n-# Takes up to 5 minutes to wake${end}`);
  });

  it('waking: who woke it, button greyed out', () => {
    const m = panelMessage(server, { state: 'waking', ...woke }, 0, { version: '1.17.1' });
    expect(m.content).toBe(`${top}**Status:** Waking up… ${LAMP_OFF}\n-# Woken by <@123> <t:1798365600:R> · ready in up to 5 minutes${end}`);
    expect(m.components[0].components[0]).toMatchObject({ disabled: true, style: 2 });
  });

  it('up: how long, players and the idle time, only the page link', () => {
    const now = Date.parse('2026-12-27T11:25:00Z');
    const m = panelMessage(server, { state: 'up', ...woke, upAt: '2026-12-27T10:03:00Z' }, 2, { version: '1.17.1' }, now);
    expect(m.content).toBe(`${top}**Status:** Online ${LAMP_ON} 1h 22m\n**Players:** 2 🟢\n-# Woken by <@123> · sleeps after 30 min without players${end}`);
    expect(m.components[0].components).toEqual([
      expect.objectContaining({ style: 5, label: 'Server page', url: expect.stringMatching(/^https:\/\/zendcraft\.net\/\w+\/$/) }),
    ]);
    expect(panelMessage(server, { state: 'up' }, 1).content).toContain('**Players:** 1');
  });

  it('up and empty: when it sleeps, counting down on its own', () => {
    const now = Date.parse('2026-12-29T12:10:00Z');
    const m = panelMessage(server, { state: 'up', upAt: '2026-12-29T12:00:00Z', emptySince: '2026-12-29T12:04:00Z' }, 0, {}, now);
    expect(m.content).toContain(`**Status:** Online ${LAMP_ON} 0h 10m\n**Players:** 0 🟠\n-# Sleeps <t:${Date.parse('2026-12-29T12:34:00Z') / 1000}:R> if nobody joins`);
    // Someone on, or the countdown already over: the plain rule
    expect(panelMessage(server, { state: 'up', emptySince: '' }, 1, {}, now).content).toContain('Sleeps after 30 min without players');
    expect(panelMessage(server, { state: 'up', emptySince: '2026-12-29T11:00:00Z' }, 0, {}, now).content).toContain('Sleeps after 30 min');
  });

  it("up and empty: the agent's own sleep time wins, then going to sleep once it's passed", () => {
    const now = Date.parse('2026-12-29T12:10:00Z');
    const p = { state: 'up' as const, upAt: '2026-12-29T12:00:00Z', emptySince: '2026-12-29T12:00:00Z', sleepsAt: '2026-12-29T12:35:00Z' };
    expect(panelMessage(server, p, 0, {}, now).content).toContain(`-# Sleeps <t:${Date.parse(p.sleepsAt) / 1000}:R> if nobody joins`);
    expect(panelMessage(server, p, 0, {}, Date.parse('2026-12-29T12:36:00Z')).content).toContain('-# Going to sleep…');
    expect(panelMessage(server, p, 1, {}, now).content).toContain('Sleeps after 30 min without players');
  });

  it('a custom port: in the address, with a note not to share it, and no version until known', () => {
    const classic = { slug: 'classic', label: 'Classic', host: 'java.zendcraft.net', port: 21337 } as never;
    expect(panelMessage(classic, {}, 0).content).toBe(
      `**IP:** \`java.zendcraft.net:21337\`\n-# Custom port for security reasons on older versions, don't share\n\n**Status:** Sleeping ${LAMP_OFF}\n-# Takes up to 5 minutes to wake`,
    );
  });

  it('the waker under the state, the port note under the IP, the state last', () => {
    const classic = { slug: 'classic', label: 'Classic', host: 'java.zendcraft.net', port: 21337 } as never;
    expect(panelMessage(classic, { state: 'asleep', ...woke }, 0).content).toBe(
      `**IP:** \`java.zendcraft.net:21337\`\n-# Custom port for security reasons on older versions, don't share\n\n**Status:** Sleeping ${LAMP_OFF}\n-# Last woken by <@123> <t:1798365600:R> · takes up to 5 minutes to wake`,
    );
  });

  it("failed: says so, and the button's back", () => {
    const m = panelMessage(server, { state: 'failed', ...woke }, 0, { version: '1.17.1' });
    expect(m.content).toBe(`${top}**Status:** Didn't start ${LAMP_OFF}\n-# Try again in a few minutes${end}`);
    expect(button(m)).toBe('wake:creative');
  });

  it('mods: a link to the mods page with the counts', () => {
    const m = panelMessage(server, {}, 0, { version: '26.4.1', recommended: [{ title: 'Distant Horizons' }, { title: 'Sodium' }] });
    expect(m.content).toBe(
      `**IP:** \`creative.zendcraft.net\`\n**Version:** 26.4.1\n**Mods:** [2 optional](<https://zendcraft.net/creative/mods/>)\n\n**Status:** Sleeping ${LAMP_OFF}\n-# Takes up to 5 minutes to wake`,
    );
  });

  it('required ones counted first; mods added in the last 30 days are new; no mods, no line', () => {
    const now = Date.parse('2027-01-20T12:00:00Z');
    const info = {
      required: [{ title: 'Create', added: '2027-01-15' }],
      recommended: [{ title: 'Sodium', added: '2026-12-01' }, { title: 'Iris', added: '2027-01-02' }],
    };
    expect(panelMessage(server, {}, 0, info, now).content).toContain('**Mods:** [1 required, 2 optional](<https://zendcraft.net/creative/mods/>) · *2 new*\n');
    expect(panelMessage(server, {}, 0, info, Date.parse('2027-03-01T00:00:00Z')).content).toContain('optional](<https://zendcraft.net/creative/mods/>)\n');
    expect(panelMessage(server, {}, 0, { version: '26.4.1' }).content).not.toContain('Mods');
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

  it('mods from what the server published and the site\'s list; names checked', async () => {
    mocks.updatePanel.mockReset().mockResolvedValue({ state: 'asleep', messageId: 'm' });
    mocks.discord.mockReset().mockResolvedValue(null);
    const sent = async (info: object, recommended: object = { creative: [{ title: 'Sodium', slug: 'sodium' }] }) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
        Response.json(String(url).endsWith('info/recommended-mods.json') ? recommended : info),
      );
      await updatePanel(configured, {});
      return JSON.parse(mocks.discord.mock.lastCall![1].body).content as string;
    };
    expect(await sent({ version: '1.5.2' })).toContain('**Mods:** [1 optional]');
    expect(await sent({ version: '26.4.1', mods: ['Lithium'], clientMods: [] })).toContain('**Mods:** [1 optional]');
    // Older servers publish plain titles, newer ones { title, slug, added }
    expect(await sent({ version: '26.4.1', clientMods: ['Create'] })).toContain('[1 required, 1 optional]');
    expect(await sent({ version: '26.4.1', clientMods: [{ title: 'Create', slug: 'create' }] })).toContain('[1 required, 1 optional]');
    expect(await sent({}, {})).not.toContain('Mods');
    expect(await sent({ version: '26.4.1' }, { creative: [{ title: '**bold**' }, 'Sodium'] })).toContain('[1 optional]');
  });

  it('the players dot: orange when empty, green with anyone on, fire past half full', () => {
    expect([playersDot(0, 10), playersDot(1, 10), playersDot(5, 10), playersDot(6, 10), playersDot(3)]).toEqual(['🟠', '🟢', '🟢', '🔥', '🟢']);
  });

  it('up: players out of the limit the server published, when it did', async () => {
    mocks.updatePanel.mockReset().mockResolvedValue({ state: 'up', messageId: 'm' });
    mocks.listOnline.mockResolvedValue([{ player: 'Steve', since: '2026-12-30T10:00:00Z' }]);
    mocks.discord.mockReset().mockResolvedValue(null);
    const players = async (info: object) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => Response.json(String(url).endsWith('recommended-mods.json') ? {} : info));
      await updatePanel(configured, {});
      return (JSON.parse(mocks.discord.mock.lastCall![1].body).content as string).match(/\*\*Players:\*\* (\S+)/)![1];
    };
    expect(await players({ version: '26.4.1', maxPlayers: 10 })).toBe('1/10');
    expect(await players({ version: '26.4.1' })).toBe('1');
    expect(await players({ maxPlayers: '10' })).toBe('1');
    expect(await players({ maxPlayers: 0 })).toBe('1');
  });

  it('the region with its flag goes under the IP: where it last ran, else servers.json', () => {
    const here = { ...server, location: 'fsn1' };
    expect(panelMessage(here, {}, 0, { version: '26.4.1' }).content).toContain(
      `**IP:** \`creative.zendcraft.net\`\n**Region:** Germany ${FLAG_DE}\n**Version:** 26.4.1\n\n`,
    );
    expect(panelMessage(here, {}, 0, { location: 'ash' }).content).toContain(`**Region:** US East ${FLAG_US}\n`);
    expect(panelMessage(here, {}, 0).content).toContain(`**Region:** Germany ${FLAG_DE}\n`);
  });
});
