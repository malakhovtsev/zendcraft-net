import { gameServers } from '../config';
import { DEFAULT_BUDGET, monthOf } from '../gameServer/prices';
import * as store from '../sessions/store';

// The monthly wake budget: what this month's machines have cost so far
// (each machine reports its billed hours as it deletes itself), against a
// limit admins set with /budget. /wake-up and the button refuse past it.
// A machine still running isn't counted until it sleeps, and its session
// limit (12 h) keeps that small.

const usd = (n: number) => `$${n.toFixed(2)}`;
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });

async function thisMonth(now = new Date()) {
  const month = monthOf(now);
  const per = await Promise.all(gameServers.map(async (s) => ({ label: s.label, ...(await store.monthSpend(s.id, month)) })));
  const limit = (await store.getBudget()) ?? DEFAULT_BUDGET;
  return { month, per, total: per.reduce((sum, p) => sum + p.cost, 0), limit };
}

const breakdown = (per: { label: string; hours: number }[]) =>
  per
    .filter((p) => p.hours)
    .map((p) => `${p.label} ${p.hours} h`)
    .join(' · ') || 'no wakes yet';

// Why a wake is refused, or null if the budget allows it.
export async function budgetRefusal(): Promise<string | null> {
  const { total, limit } = await thisMonth();
  if (total < limit) return null;
  return `**This month's budget is used up** (${usd(total)} of ${usd(limit)}).\n-# An admin can raise it with \`/budget\`.`;
}

// /budget [set]: the month so far, or a new limit.
export async function budgetCommand(setTo?: number): Promise<string> {
  if (setTo !== undefined) await store.setBudget(setTo);
  const { month, per, total, limit } = await thisMonth();
  if (setTo !== undefined) return `✅ **Budget: ${usd(limit)} a month**\n-# ${monthName(month)} so far: ${usd(total)}`;
  return `**${monthName(month)}: ${usd(total)} of ${usd(limit)}**\n-# ${breakdown(per)}`;
}
