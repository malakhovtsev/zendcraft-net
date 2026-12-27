import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { discordBot, GameServerConfig } from '../config';
import * as store from '../sessions/store';
import { Death, Session } from '../sessions/types';
import { duration } from './format';

// Each server's leaderboard: one message in its Discord category's
// leaderboard channel, which the bot edits whenever someone leaves, dies or
// the server stops. Names show here because only that server's players can
// see the channel; never on the site.

const TOP = 10;
const MEDALS = ['🥇', '🥈', '🥉'];
const API = 'https://discord.com/api/v10';

const escape = (name: string) => name.replace(/[_*~`|\\]/g, (c) => `\\${c}`);
const day = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:D>`;
const distance = (blocks: number) => (blocks >= 1000 ? `${(blocks / 1000).toFixed(1)} km` : `${blocks} m`);

// Totals per player, case-insensitive (the first spelling seen is shown).
function totals<T>(items: T[], name: (t: T) => string, amount: (t: T) => number) {
  const byName = new Map<string, { name: string; total: number }>();
  for (const item of items) {
    const key = name(item).toLowerCase();
    const entry = byName.get(key) ?? { name: name(item), total: 0 };
    entry.total += amount(item);
    byName.set(key, entry);
  }
  return [...byName.values()].filter((e) => e.total > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

function board(title: string, since: string | undefined, rows: { name: string; total: number }[], show: (n: number) => string) {
  if (!rows.length || !since) return [];
  return [
    `${title} (since ${day(since)})`,
    ...rows.slice(0, TOP).map((r, i) => `${MEDALS[i] ?? `${i + 1}.`} ${escape(r.name)}: ${show(r.total)}`),
    '',
  ];
}

const earliest = (times: string[]) => [...times].sort()[0];

export function leaderboardText(label: string, sessions: Session[], deaths: Death[], now = new Date()) {
  const tracked = sessions.filter((s) => s.blocks !== undefined);
  const lines = [
    `## 🏆 ${label} leaderboard`,
    '',
    ...board('⏱️ **Time played**', earliest(sessions.map((s) => s.start)), totals(sessions, (s) => s.player, (s) => s.seconds), duration),
    ...board('🚶 **Distance travelled**', earliest(tracked.map((s) => s.start)), totals(tracked, (s) => s.player, (s) => s.blocks!), distance),
    ...board('💀 **Deaths**', earliest(deaths.map((d) => d.at)), totals(deaths, (d) => d.player, () => 1), String),
  ];
  if (lines.length === 2) lines.push('Nobody has played yet.', '');
  lines.push(`-# Updated <t:${Math.floor(now.getTime() / 1000)}:R>, after each session.`);
  return lines.join('\n');
}

const ssm = new SSMClient({});
let token: string | undefined;
let botId: string | undefined;

async function discord(path: string, init: RequestInit = {}) {
  token ??= (
    await ssm.send(new GetParameterCommand({ Name: discordBot.tokenParameter, WithDecryption: true }))
  ).Parameter?.Value;
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`Discord answered ${res.status} for ${init.method ?? 'GET'} ${path.split('?')[0]}`);
  return res.status === 204 ? null : res.json();
}

// Edits the bot's message in the channel, or posts it the first time.
export async function refreshLeaderboard(server: GameServerConfig) {
  const channel = server.leaderboardChannelId;
  if (!channel || !discordBot.tokenParameter) return;
  const [sessions, deaths] = await Promise.all([store.listSessions(server.id), store.listDeaths(server.id)]);
  const body = JSON.stringify({ content: leaderboardText(server.label, sessions, deaths), allowed_mentions: { parse: [] } });
  botId ??= ((await discord('/users/@me')) as { id: string }).id;
  const recent = (await discord(`/channels/${channel}/messages?limit=20`)) as { id: string; author: { id: string } }[];
  const mine = recent.find((m) => m.author.id === botId);
  if (mine) await discord(`/channels/${channel}/messages/${mine.id}`, { method: 'PATCH', body });
  else await discord(`/channels/${channel}/messages`, { method: 'POST', body });
}
