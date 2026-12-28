import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ monthSpend: vi.fn(), getBudget: vi.fn(), setBudget: vi.fn() }));
vi.mock('../src/sessions/store', () => mocks);
vi.mock('../src/config', () => ({
  gameServers: [
    { id: 'java-1.5.2', label: 'Classic' },
    { id: 'java-modern', label: 'Modern' },
  ],
}));

const { budgetCommand, budgetRefusal } = await import('../src/discord/budget');
const { hourlyCost } = await import('../src/gameServer/prices');

const spend = (byId: Record<string, { hours: number; cost: number }>) =>
  mocks.monthSpend.mockImplementation(async (id: string) => byId[id] ?? { hours: 0, cost: 0 });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-28T12:00:00Z') });
});

describe('monthly wake budget', () => {
  it('allows a wake under the budget ($3 unless set)', async () => {
    spend({ 'java-modern': { hours: 70, cost: 1.19 } });
    expect(await budgetRefusal()).toBeNull();
    expect(mocks.monthSpend).toHaveBeenCalledWith('java-modern', '2026-12');
  });

  it('refuses once the month reaches it', async () => {
    spend({ 'java-modern': { hours: 150, cost: 2.55 }, 'java-1.5.2': { hours: 40, cost: 0.46 } });
    expect(await budgetRefusal()).toBe('**This month\'s budget is used up** ($3.01 of $3.00).\n-# An admin can raise it with `/budget`.');
    mocks.getBudget.mockResolvedValue(5);
    expect(await budgetRefusal()).toBeNull();
  });

  it('/budget shows the month, and sets a new limit', async () => {
    spend({ 'java-modern': { hours: 70, cost: 1.19 } });
    expect(await budgetCommand()).toBe('**December: $1.19 of $3.00**\n-# Modern 70 h');
    mocks.getBudget.mockResolvedValue(5);
    expect(await budgetCommand(5)).toBe('✅ **Budget: $5.00 a month**\n-# December so far: $1.19');
    expect(mocks.setBudget).toHaveBeenCalledWith(5);
  });

  it('prices each started hour, the unknown at the dearest', () => {
    expect(hourlyCost('cx33')).toBeCloseTo(0.017);
    expect(hourlyCost('mystery')).toBeCloseTo(0.121);
  });
});
