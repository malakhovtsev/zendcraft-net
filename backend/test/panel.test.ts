import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/discord/botApi', () => ({ botConfigured: () => true, discord: vi.fn() }));
vi.mock('../src/sessions/store', () => ({}));

const { panelMessage } = await import('../src/discord/panel');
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
      '🟢 **Creative** is online · 2 players on\n-# Woken by <@123> <t:1798365600:R> · sleeps after 30 min without players',
    );
    expect(m.components).toEqual([]);
    expect(panelMessage(server, { state: 'up' }, 1).content).toContain('· 1 player on');
  });

  it("failed: says so, and the button's back", () => {
    const m = panelMessage(server, { state: 'failed', ...woke }, 0);
    expect(m.content).toBe("⚠️ **Creative** didn't start\n-# Try again in a few minutes");
    expect(button(m)).toBe('wake:creative');
  });
});
