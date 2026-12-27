import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { discordBot, GameServerConfig } from '../config';
import * as store from '../sessions/store';
import { StoredStats } from '../sessions/store';
import { Death, Session } from '../sessions/types';
import { duration } from './format';

// Each server's leaderboard: one message in its Discord category's
// leaderboard channel, which the bot edits whenever someone leaves, dies or
// the server stops. Names show here because only that server's players can
// see the channel; never on the site.

const TOP = 10;
const API = 'https://discord.com/api/v10';

const escape = (name: string) => name.replace(/[_*~`|\\]/g, (c) => `\\${c}`);
const day = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:D>`;
const distance = (blocks: number) => (blocks >= 1000 ? `${(blocks / 1000).toFixed(1)} km` : `${blocks} m`);
const hours = (seconds: number) => (seconds >= 3600 ? `${Math.round(seconds / 3600).toLocaleString('en-US')} h` : duration(seconds));
const count = (n: number) => n.toLocaleString('en-US');
// Compact forms for the table, so a row fits a phone: 50h, 953 (km), 25.9k
const cellHours = (seconds: number) => (seconds >= 3600 ? `${Math.round(seconds / 3600)}h` : `${Math.max(1, Math.round(seconds / 60))}m`);
const cellKm = (blocks: number) =>
  blocks === 0 ? '0' : blocks < 10_000 ? (blocks / 1000).toFixed(1) : String(Math.round(blocks / 1000));
const cellCount = (n: number) => (n < 10_000 ? String(n) : n < 100_000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`);

interface Row {
  name: string;
  values: Record<string, number | undefined>;
}
interface Column {
  key: string;
  title: string; // table header
  cell: (n: number) => string; // compact, in the table
  leader: string; // its row in the leaders table
  show: (n: number) => string; // in full, there
}

const TIME: Column = { key: 'seconds', title: 'Time', cell: cellHours, leader: 'Time played', show: hours };
const DISTANCE: Column = { key: 'blocks', title: 'Km', cell: cellKm, leader: 'Distance', show: distance };
const DEATHS: Column = { key: 'deaths', title: 'Died', cell: cellCount, leader: 'Deaths', show: count };
const KILLS: Column = { key: 'mobKills', title: 'Kills', cell: cellCount, leader: 'Mobs killed', show: count };
const PLACED: Column = { key: 'placed', title: 'Blocks', cell: cellCount, leader: 'Blocks placed', show: count };

// Totals per player, case-insensitive (the first spelling seen is shown).
function sum<T>(items: T[], name: (t: T) => string, amount: (t: T) => number) {
  const totals = new Map<string, { name: string; total: number }>();
  for (const item of items) {
    const key = name(item).toLowerCase();
    const entry = totals.get(key) ?? { name: name(item), total: 0 };
    entry.total += amount(item);
    totals.set(key, entry);
  }
  return totals;
}

const earliest = (times: string[]) => [...times].sort()[0];

// Names up to 16 characters would push the tables past a phone's width:
// 12 fit, longer ones are cut with "…".
const NAME_WIDTH = 12;
const short = (name: string) => (name.length > NAME_WIDTH ? `${name.slice(0, NAME_WIDTH - 1)}…` : name);

// A monospace table: 🥇 for the leader, by time played.
function table(rows: Row[], columns: Column[]) {
  const top = rows.slice(0, TOP).map((r) => ({ ...r, name: short(r.name) }));
  const width = Math.max(6, ...top.map((r) => r.name.length));
  const cells = top.map((r) => columns.map((c) => (r.values[c.key] === undefined ? '–' : c.cell(r.values[c.key]!))));
  const widths = columns.map((c, i) => Math.max(c.title.length, ...cells.map((row) => row[i].length)));
  const line = (rank: string, name: string, values: string[]) =>
    `${rank} ${name.padEnd(width)} ${values.map((v, i) => v.padStart(widths[i])).join(' ')}`.trimEnd();
  return [
    '```',
    line('  ', 'Player', columns.map((c) => c.title)),
    ...top.map((r, i) => line(i === 0 ? '🥇' : String(i + 1).padStart(2), r.name, cells[i])),
    '```',
  ];
}

// Who leads each stat, as a second table: the stat, its leader, the value.
function leaders(rows: Row[], columns: Column[]) {
  const lines = columns.flatMap((c) => {
    const leader = [...rows].sort((a, b) => (b.values[c.key] ?? 0) - (a.values[c.key] ?? 0))[0];
    const value = leader?.values[c.key];
    return value ? [[c.leader, short(leader.name), c.show(value)]] : [];
  });
  if (!lines.length) return [];
  const widths = [0, 1, 2].map((i) => Math.max(...lines.map((l) => l[i].length)));
  return [
    '🏆 **Leaders**',
    '```',
    ...lines.map(([stat, name, value]) => `${stat.padEnd(widths[0])} ${name.padEnd(widths[1])} ${value.padStart(widths[2])}`),
    '```',
  ];
}

function board(label: string, rows: Row[], columns: Column[], notes: string[], now: Date) {
  const lines = [`## 🏆 ${label} leaderboard`];
  if (!rows.length) lines.push('Nobody has played yet.');
  else lines.push(...table(rows, columns), ...leaders(rows, columns));
  // One small line each, so they don't run together.
  for (const note of [...notes, `Updated <t:${Math.floor(now.getTime() / 1000)}:R>`]) lines.push(`-# ${note}`);
  return lines.join('\n');
}

const byTime = (a: Row, b: Row) => (b.values.seconds ?? 0) - (a.values.seconds ?? 0) || a.name.localeCompare(b.name);

export function leaderboardText(
  label: string,
  sessions: Session[],
  deaths: Death[],
  stats: StoredStats[] = [],
  now = new Date(),
) {
  // Servers that keep Minecraft's own stats (1.7+): those, all time.
  if (stats.length) {
    const rows = stats
      .map(({ player, seconds, blocks, deaths, mobKills, placed }) => ({
        name: player,
        values: { seconds, blocks, deaths, mobKills, placed },
      }))
      .sort(byTime);
    return board(label, rows, [TIME, DISTANCE, DEATHS, KILLS, PLACED], ["Minecraft's own stats, all time"], now);
  }
  // Otherwise (1.5.2) what the agent records: sessions, and since 2026-12
  // distance and deaths.
  const tracked = sessions.filter((s) => s.blocks !== undefined);
  const time = sum(sessions, (s) => s.player, (s) => s.seconds);
  const walked = sum(tracked, (s) => s.player, (s) => s.blocks!);
  const died = sum(deaths, (d) => d.player, () => 1);
  const keys = new Set([...time.keys(), ...walked.keys(), ...died.keys()]);
  const rows = [...keys]
    .map((k) => ({
      name: (time.get(k) ?? walked.get(k) ?? died.get(k))!.name,
      values: {
        seconds: time.get(k)?.total ?? 0,
        blocks: walked.get(k)?.total ?? 0,
        deaths: died.get(k)?.total ?? 0,
      },
    }))
    .sort(byTime);
  const since = earliest(sessions.map((s) => s.start));
  const statsSince = earliest([...tracked.map((s) => s.start), ...deaths.map((d) => d.at)]);
  const notes = [
    ...(since ? [`Time played since ${day(since)}`] : []),
    statsSince ? `Distance and deaths since ${day(statsSince)}` : 'Distance and deaths count from the next session',
  ];
  return board(label, rows, [TIME, DISTANCE, DEATHS], notes, now);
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
  const [sessions, deaths, stats] = await Promise.all([
    store.listSessions(server.id),
    store.listDeaths(server.id),
    store.listStats(server.id),
  ]);
  const content = leaderboardText(server.label, sessions, deaths, stats);
  const body = JSON.stringify({ content, allowed_mentions: { parse: [] } });
  botId ??= ((await discord('/users/@me')) as { id: string }).id;
  const recent = (await discord(`/channels/${channel}/messages?limit=20`)) as { id: string; author: { id: string } }[];
  const mine = recent.find((m) => m.author.id === botId);
  if (mine) await discord(`/channels/${channel}/messages/${mine.id}`, { method: 'PATCH', body });
  else await discord(`/channels/${channel}/messages`, { method: 'POST', body });
}
