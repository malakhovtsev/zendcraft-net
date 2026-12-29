import { LAMP_OFF, LAMP_ON } from '../src/discord/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMonth, daysLeft, isActive, parseDate } from '../src/realm';

const mocks = vi.hoisted(() => ({
  record: {} as Record<string, unknown>,
  setRealm: vi.fn(),
  discord: vi.fn(),
  dot: vi.fn(),
}));
vi.mock('../src/sessions/store', () => ({
  getRealm: async () => ({ ...mocks.record }),
  setRealm: mocks.setRealm,
}));
vi.mock('../src/discord/botApi', () => ({ discord: mocks.discord }));
vi.mock('../src/discord/liveDot', () => ({ setChannelDot: mocks.dot }));

import { isAdmin, realmAction, realmDaily, realmPanel, realmStatus } from '../src/discord/realm';

const posts = () => mocks.discord.mock.calls.filter(([, init]) => init?.method === 'POST').map(([path, init]) => ({ path, ...JSON.parse(init.body) }));
const patches = () => mocks.discord.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([path, init]) => ({ path, ...JSON.parse(init.body) }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-29T14:00:00Z'));
  process.env.DISCORD_REALM_CHANNEL_ID = 'admin-realm';
  process.env.DISCORD_REALM_STATUS_CHANNEL_ID = 'bedrock-status';
  mocks.record = { panelMessageId: 'panel', statusMessageId: 'status' };
  mocks.setRealm.mockReset();
  mocks.discord.mockReset().mockResolvedValue({ id: 'new', parent_id: 'cat-bedrock' });
  mocks.dot.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('dates', () => {
  it('a month on keeps the day, or the month’s last', () => {
    expect(addMonth('2027-01-03')).toBe('2027-02-03');
    expect(addMonth('2027-01-31')).toBe('2027-02-28');
    expect(addMonth('2027-12-15')).toBe('2028-01-15');
  });
  it('only real dates', () => {
    expect(parseDate('2027-02-03')).toBe('2027-02-03');
    expect(parseDate('2027-02-30')).toBeNull();
    expect(parseDate('3 Feb')).toBeNull();
  });
  it('active through its last day', () => {
    expect(isActive('2027-01-29', '2027-01-29')).toBe(true);
    expect(isActive('2027-01-28', '2027-01-29')).toBe(false);
    expect(isActive(undefined)).toBe(false);
    expect(daysLeft('2027-02-03', '2027-01-29')).toBe(5);
  });
});

describe('panel and status', () => {
  it('paid up: days left, Join with the invite link', () => {
    const r = { until: '2027-02-03', inviteLink: 'https://realms.gg/AbCdEf' };
    expect(realmPanel(r).content).toBe(
      '🟢 **Realm paid until 3 Feb 2027**\n-# 5 days left · reminder 5 days before\n- Achievements: **On**\n- Show Coordinates: **On**\n- Difficulty: **Easy**\n- Game mode: **Survival**',
    );
    expect(realmStatus(r).content).toContain(`${LAMP_ON} **The Realm is open**`);
    expect(realmStatus(r).components[0].components[0]).toMatchObject({ style: 5, label: 'Join', url: 'https://realms.gg/AbCdEf' });
    expect(realmStatus(r).components[0].components[1]).toMatchObject({ style: 5, label: 'Server page', url: 'https://zendcraft.net/bedrock/' });
  });
  it('expired: red, no Join, Realm ended greyed out', () => {
    const r = { until: '2027-01-20', inviteLink: 'https://realms.gg/AbCdEf' };
    expect(realmPanel(r).content).toContain('🔴 **Realm expired on 21 Jan 2027**');
    expect(realmPanel(r).components[1].components.find((b) => b.custom_id === 'realm:ended')!.disabled).toBe(true);
    expect(realmStatus(r)).toMatchObject({ content: `${LAMP_OFF} **The Realm has expired**\n-# On 21 Jan 2027; ask an admin if you want it back` });
    expect(realmStatus(r).components[0].components).toEqual([expect.objectContaining({ label: 'Server page' })]);
    expect(realmStatus({}).content).toBe(`${LAMP_OFF} **The Realm has expired**\n-# Ask an admin if you want it back`);
  });
  it('only admins may press', () => {
    expect(isAdmin('8')).toBe(true);
    expect(isAdmin(String(8 + 1024))).toBe(true);
    expect(isAdmin('1024')).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
  });
});

describe('buttons', () => {
  it('Paid +1 month counts from the paid-until date, then redraws both messages', async () => {
    mocks.record.until = '2027-02-03';
    expect(await realmAction('paid')).toBeNull();
    expect(mocks.setRealm).toHaveBeenCalledWith({ until: '2027-03-03', remindedFor: null });
    expect(patches().map((p) => p.path)).toEqual(['/channels/admin-realm/messages/panel', '/channels/bedrock-status/messages/status']);
    expect(patches()[1].content).toContain('The Realm is open');
  });
  it('Paid +1 month after it expired counts from today', async () => {
    mocks.record.until = '2026-12-01';
    await realmAction('paid');
    expect(mocks.setRealm).toHaveBeenCalledWith({ until: '2027-02-28', remindedFor: null });
  });
  it('Set date takes a real date only', async () => {
    expect(await realmAction('date', 'next friday')).toContain('Not a date');
    expect(mocks.setRealm).not.toHaveBeenCalled();
    await realmAction('date', ' 2027-04-10 ');
    expect(mocks.setRealm).toHaveBeenCalledWith({ until: '2027-04-10', remindedFor: null });
  });
  it('Invite link takes a realms.gg link only', async () => {
    expect(await realmAction('invite', 'https://evil.example/x')).toContain('Not a Realm invite link');
    await realmAction('invite', 'https://realms.gg/AbCdEf');
    expect(mocks.setRealm).toHaveBeenCalledWith({ inviteLink: 'https://realms.gg/AbCdEf' });
  });
  it('the dropdown offers each setting\'s other values, and sets one', async () => {
    const options = realmPanel({ settings: { Difficulty: 'HARD' } }).components[0].components[0].options!;
    expect(options.map((o) => o.value)).toContain('Difficulty=EASY');
    expect(options.map((o) => o.value)).not.toContain('Difficulty=HARD');
    expect(options.find((o) => o.value === 'Achievements=OFF')!.label).toBe('Achievements: off');
    expect(await realmAction('setting', 'Difficulty=SPICY')).toBe('Unknown setting.');
    mocks.record.settings = { Difficulty: 'HARD' };
    await realmAction('setting', 'Show Coordinates=OFF');
    expect(mocks.setRealm).toHaveBeenCalledWith({
      settings: { Achievements: 'ON', 'Show Coordinates': 'OFF', Difficulty: 'HARD', 'Game mode': 'SURVIVAL' },
    });
  });

  it('the Bedrock status channel is green while paid up, red once expired', async () => {
    await realmAction('paid');
    expect(mocks.dot).toHaveBeenLastCalledWith('bedrock-status', 'green');
    mocks.record.until = '2027-03-01';
    await realmAction('ended');
    expect(mocks.dot).toHaveBeenLastCalledWith('bedrock-status', 'red');
  });

  it('Realm ended expires it as of yesterday', async () => {
    mocks.record.until = '2027-02-03';
    await realmAction('ended');
    expect(mocks.setRealm).toHaveBeenCalledWith({ until: '2027-01-28', remindedFor: null });
    expect(patches()[1].content).toContain('has expired');
  });
  it('a deleted panel is posted again', async () => {
    mocks.discord.mockImplementation(async (_path: string, init?: { method: string }) => {
      if (init?.method === 'PATCH') throw new Error('Discord answered 404 for PATCH /channels');
      return { id: 'new' };
    });
    await realmAction('reminder');
    expect(posts().map((p) => p.path)).toEqual(['/channels/admin-realm/messages', '/channels/bedrock-status/messages']);
    expect(mocks.setRealm).toHaveBeenCalledWith({ panelMessageId: 'new' });
  });
});

describe('daily', () => {
  it('reminds once, 5 days before', async () => {
    mocks.record.until = '2027-02-03';
    await realmDaily();
    expect(posts()[0].content).toBe('⏰ **Realm runs out in 5 days** (3 Feb 2027)\n-# Still playing? Renew, then press Paid +1 month. If not, turn off the renewal in your Microsoft account.');
    expect(mocks.setRealm).toHaveBeenCalledWith({ remindedFor: '2027-02-03' });

    mocks.discord.mockClear();
    mocks.record.remindedFor = '2027-02-03';
    await realmDaily();
    expect(posts()).toEqual([]);
  });
  it('not yet, or with the reminder off', async () => {
    mocks.record.until = '2027-02-10';
    await realmDaily();
    mocks.record = { until: '2027-02-01', reminder: false, panelMessageId: 'panel', statusMessageId: 'status' };
    await realmDaily();
    expect(posts()).toEqual([]);
    expect(patches()).toHaveLength(4); // both messages redrawn each day
  });
});
