import { GameServerConfig, gameServers } from '../config';
import * as store from '../sessions/store';

// Admin commands. They only run in the admin channel, which only admins can
// see: their replies name players, and Java names must never show anywhere
// public (1.5.2 doesn't check accounts, so a whitelisted name works as a key).
// Discord shows who ran each command, so the channel is also the admin log.

export const adminConfig = {
  // Empty turns the admin commands off.
  channelId: process.env.DISCORD_ADMIN_CHANNEL_ID || '',
};

const ADMINISTRATOR = String(1 << 3); // hidden from everyone else in the command list

const nameOption = {
  name: 'nickname',
  description: 'Minecraft nickname',
  type: 3, // string
  required: true,
  min_length: 1,
  max_length: 16,
};

export const ADMIN_COMMANDS = [
  {
    name: 'list',
    description: "Admins: who's on each server right now",
    type: 1,
    default_member_permissions: ADMINISTRATOR,
  },
  {
    name: 'check',
    description: 'Admins: is a player on now, and when did they last play?',
    type: 1,
    default_member_permissions: ADMINISTRATOR,
    options: [nameOption],
  },
];

export const isAdminCommand = (name?: string) => ADMIN_COMMANDS.some((c) => c.name === name);

// The names Minecraft allows; anything else can't be a player.
export const validName = (name: string) => /^[A-Za-z0-9_]{1,16}$/.test(name);

const time = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:R>`; // "2 hours ago", in each reader's time zone

export function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

async function listOne(server: GameServerConfig) {
  const online = (await store.listOnline(server.id)).sort((a, b) => a.since.localeCompare(b.since));
  if (!online.length) return `**${server.label}**: nobody on.`;
  return `**${server.label}**: ${online.map((p) => `${p.player} (since ${time(p.since)})`).join(', ')}`;
}

export async function list() {
  return (await Promise.all(gameServers.map(listOne))).join('\n');
}

async function checkOne(server: GameServerConfig, name: string) {
  const lower = name.toLowerCase();
  const online = (await store.listOnline(server.id)).find((p) => p.player.toLowerCase() === lower);
  if (online) return `**${server.label}**: on now, since ${time(online.since)}.`;

  const sessions = (await store.listSessions(server.id)).filter((s) => s.player.toLowerCase() === lower);
  if (!sessions.length) return `**${server.label}**: never played here.`;
  const last = sessions.reduce((a, b) => (a.end > b.end ? a : b));
  const total = sessions.reduce((sum, s) => sum + s.seconds, 0);
  return `**${server.label}**: last seen ${time(last.end)}; ${sessions.length} session${sessions.length === 1 ? '' : 's'}, ${duration(total)} in all.`;
}

export async function check(name: string) {
  const lines = await Promise.all(gameServers.map((s) => checkOne(s, name)));
  return [`**${name}**`, ...lines].join('\n');
}
