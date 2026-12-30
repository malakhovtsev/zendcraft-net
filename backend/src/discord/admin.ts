import { CopyObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectVersionsCommand, S3Client } from '@aws-sdk/client-s3';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { GameServerConfig, findGameServer, gameServer, gameServers } from '../config';
import { findServer } from '../gameServer/hetzner';
import * as store from '../sessions/store';
import { duration } from './format';
import { Death, Session } from '../sessions/types';

// Admin commands. They only run in the admin channel, which only admins can
// see: their replies name players, and Java names must never show anywhere
// public (1.5.2 doesn't check accounts, so a whitelisted name works as a key).
// Discord shows who ran each command, so the channel is also the admin log.

export const adminConfig = {
  // Empty turns the admin commands off.
  channelId: process.env.DISCORD_ADMIN_CHANNEL_ID || '',
  // Where each server keeps players.json (whitelist, ops, bans), next to its backups
  backupBucket: process.env.BACKUP_BUCKET || '',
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

// Registered from servers.json (see register.ts); without it, the only server.
const serverOption = (servers: { slug: string; label: string }[]) => ({
  name: 'server',
  description: 'Which server (needed when there are several)',
  type: 3,
  required: false,
  choices: servers.map((s) => ({ name: s.label, value: s.slug })),
});

export function adminCommands(servers: { slug: string; label: string; configurable?: boolean; onlineModeSwitch?: boolean }[]) {
  const server = serverOption(servers);
  return [
    // /modern setup: a server whose software is set from here
    ...servers
      .filter((s) => s.configurable)
      .map((s) => ({
        name: s.slug,
        description: `Admins: ${s.label}'s version, Fabric, mods, location and memory`,
        type: 1,
        default_member_permissions: ADMINISTRATOR,
        options: [
          {
            name: 'setup',
            description: 'Show, or change for the next wake (versions only go up)',
            type: 1,
            options: [
              { name: 'version', description: 'A Minecraft release, e.g. 26.4.1', type: 3, max_length: 20 },
              {
                name: 'loader',
                description: 'Vanilla, or Fabric for mods',
                type: 3,
                choices: [
                  { name: 'Vanilla', value: 'vanilla' },
                  { name: 'Fabric', value: 'fabric' },
                ],
              },
              { name: 'mods', description: 'Modrinth slugs, comma-separated (e.g. lithium, worldedit); "none" removes all', type: 3, max_length: 500 },
              {
                name: 'location',
                description: 'Where the next wake starts it (the US costs more an hour)',
                type: 3,
                choices: [
                  { name: 'Germany', value: 'eu' },
                  { name: 'US East', value: 'us' },
                ],
              },
              {
                name: 'memory',
                description: '4 GB for vanilla, 8 GB for mods or a big world',
                type: 4,
                choices: [
                  { name: '4 GB', value: 4 },
                  { name: '8 GB', value: 8 },
                ],
              },
            ],
          },
        ],
      })),
    {
      name: 'budget',
      description: "Admins: what this month's wakes cost, against the monthly budget",
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [{ name: 'set', description: 'A new monthly budget, in dollars', type: 10, min_value: 0, max_value: 100 }],
    },
    {
      name: 'list',
      description: "Admins: who's on each server right now",
      type: 1,
      default_member_permissions: ADMINISTRATOR,
    },
    {
      name: 'check',
      description: 'Admins: is a player on now, when did they last play, are they whitelisted?',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [nameOption],
    },
    {
      name: 'whitelist',
      description: "Admins: a server's whitelist",
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [
        { name: 'add', description: 'Let a player in', type: 1, options: [nameOption, server] },
        { name: 'remove', description: 'Take a player off the whitelist', type: 1, options: [nameOption, server] },
        { name: 'show', description: "Who's on the whitelist", type: 1, options: [server] },
      ],
    },
    {
      name: 'kick',
      description: 'Admins: kick a player off a server',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [nameOption, server],
    },
    {
      name: 'ban',
      description: 'Admins: ban a player from a server (kicks them if on)',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [nameOption, server],
    },
    {
      name: 'unban',
      description: 'Admins: lift a ban',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [nameOption, server],
    },
    {
      name: 'players',
      description: "Admins: everyone a server knows: whitelisted, op, banned, last seen",
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [{ ...server, required: true }],
    },
    {
      name: 'rollback',
      description: "Admins: list a server's backups, or bring an earlier one back while it sleeps",
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [
        { ...server, required: true },
        { name: 'version', description: 'Which backup (a number from the list); leave out to see the list', type: 4, min_value: 2 },
        { name: 'confirm', description: "Type the server's name to confirm", type: 3 },
      ],
    },
    {
      name: 'op',
      description: 'Admins: make a player an operator (weather, time, gamemode, teleport...)',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [nameOption, server],
    },
    {
      name: 'deop',
      description: "Admins: take a player's operator rights away",
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [nameOption, server],
    },
    {
      name: 'sleep',
      description: 'Admins: save the world and put a server to sleep now',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [
        server,
        { name: 'force', description: 'Even with players on (they get disconnected)', type: 5, required: false },
      ],
    },
    {
      name: 'online-mode',
      description: 'Admins: let players in without a Minecraft account (off), or check accounts again (on)',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [
        { ...serverOption(servers.filter((s) => s.onlineModeSwitch)), required: true },
        { name: 'on', description: 'True: check accounts (the default). False: let anyone with a whitelisted name in', type: 5, required: true },
      ],
    },
    {
      name: 'addon',
      description: "Admins: the Bedrock Realm's add-ons, listed on its page",
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [
        {
          name: 'add',
          description: 'List an add-on on the Bedrock page',
          type: 1,
          options: [{ name: 'name', description: 'As in the Marketplace, e.g. Actions & Stuff', type: 3, required: true, max_length: 60 }],
        },
        {
          name: 'remove',
          description: 'Take an add-on off the page',
          type: 1,
          options: [{ name: 'name', description: 'As listed', type: 3, required: true, max_length: 60 }],
        },
        { name: 'list', description: 'The add-ons on the page', type: 1 },
      ],
    },
    {
      name: 'recommend',
      description: 'Admins: optional client mods for a server, listed on its pages and status message',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: (() => {
        const modded = { ...serverOption(servers.filter((s) => s.configurable)), required: true };
        return [
          {
            name: 'add',
            description: 'Recommend a mod or resource pack from Modrinth (the mods it requires come along)',
            type: 1,
            options: [modded, { name: 'mod', description: 'Modrinth slugs: the end of each link, e.g. sodium; several with commas', type: 3, required: true, max_length: 300 }],
          },
          {
            name: 'remove',
            description: 'Stop recommending a mod',
            type: 1,
            options: [modded, { name: 'mod', description: 'Its slug or name, as listed', type: 3, required: true, max_length: 64 }],
          },
          { name: 'list', description: 'The mods recommended for a server', type: 1, options: [modded] },
        ];
      })(),
    },
    {
      name: 'restart',
      description: 'Admins: restart Minecraft on a server (the world stays)',
      type: 1,
      default_member_permissions: ADMINISTRATOR,
      options: [server],
    },
  ];
}

const ADMIN_NAMES = ['addon', 'recommend', 'budget', 'list', 'check', 'players', 'rollback', 'whitelist', 'kick', 'ban', 'unban', 'op', 'deop', 'sleep', 'restart', 'online-mode'];
// Commands that act on one server, so need one picked when there are several
const ON_A_SERVER = ['recommend', 'players', 'rollback', 'whitelist', 'kick', 'ban', 'unban', 'op', 'deop', 'sleep', 'restart', 'online-mode'];
export const isAdminCommand = (name?: string) =>
  ADMIN_NAMES.includes(name ?? '') || gameServers.some((s) => s.configurable && s.slug === name);

// The names Minecraft allows; anything else can't be a player.
export const validName = (name: string) => /^[A-Za-z0-9_]{1,16}$/.test(name);

interface Option {
  name: string;
  type?: number;
  value?: string | boolean;
  options?: Option[];
}

export interface AdminInteraction {
  application_id: string;
  token: string;
  data?: { name: string; options?: Option[] };
}

// The options of the command, or of its subcommand (/whitelist add ...).
function optionsOf(interaction: AdminInteraction) {
  const top = interaction.data?.options ?? [];
  const sub = top.find((o) => o.type === 1);
  return { sub: sub?.name, options: sub ? (sub.options ?? []) : top };
}

export const option = (interaction: AdminInteraction, name: string) =>
  String(optionsOf(interaction).options.find((o) => o.name === name)?.value ?? '');

// The server an admin command is for: the one picked, or the only one.
export function pickedServer(interaction: AdminInteraction): GameServerConfig | undefined {
  const slug = option(interaction, 'server');
  if (slug) return findGameServer(slug);
  return gameServers.length === 1 ? gameServers[0] : undefined;
}

// Checks before the slow part; a message means refuse with it.
export function adminProblem(interaction: AdminInteraction): string | null {
  const command = interaction.data?.name;
  const { sub } = optionsOf(interaction);
  const needsName =
    ['check', 'kick', 'ban', 'unban', 'op', 'deop'].includes(command ?? '') || (command === 'whitelist' && (sub === 'add' || sub === 'remove'));
  if (needsName && !validName(option(interaction, 'nickname'))) {
    return "That isn't a Minecraft nickname: up to 16 letters, digits and underscores.";
  }
  if (ON_A_SERVER.includes(command ?? '') && !pickedServer(interaction)) {
    return `Pick a server: ${gameServers.map((s) => s.label).join(', ')}.`;
  }
  if (command === 'online-mode' && !pickedServer(interaction)?.onlineModeSwitch) {
    return 'That server can\'t switch account checks.';
  }
  return null;
}

const time = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:R>`; // "2 hours ago", in each reader's time zone

export { duration } from './format';

// --- players.json: the server's own lists, saved on each wake and change ---

interface PlayerLists {
  whitelist: string[];
  ops: string[];
  banned: string[];
  at: string;
}

const s3 = new S3Client({});

async function playerLists(server: GameServerConfig): Promise<PlayerLists | null> {
  if (!adminConfig.backupBucket) return null;
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: adminConfig.backupBucket, Key: `${server.id}/players.json` }));
    return JSON.parse(await object.Body!.transformToString()) as PlayerLists;
  } catch (err) {
    if ((err as Error).name === 'NoSuchKey') return null;
    throw err;
  }
}

const has = (names: string[] | undefined, name: string) => !!names?.some((n) => n.toLowerCase() === name.toLowerCase());

// --- /list, /check: from the play sessions, so they work while servers sleep ---

async function listOne(server: GameServerConfig) {
  const online = (await store.listOnline(server.id)).sort((a, b) => a.since.localeCompare(b.since));
  if (!online.length) return `**${server.label}**: nobody on.`;
  return `**${server.label}**: ${online.map((p) => `${p.player} (since ${time(p.since)})`).join(', ')}`;
}

// --- /rollback: bring an earlier backup back ---

// Every backup is a version of <id>/world.tar.gz (the bucket keeps the 10
// newest earlier ones, and older ones for 90 days). Rolling back copies the
// chosen version over the current one, so the replaced backup stays in the
// history too and a rollback can itself be undone.

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
const at = (when: Date) => `<t:${Math.floor(when.getTime() / 1000)}:f> (<t:${Math.floor(when.getTime() / 1000)}:R>)`;

async function backups(server: GameServerConfig) {
  const key = `${server.id}/world.tar.gz`;
  const page = await s3.send(new ListObjectVersionsCommand({ Bucket: adminConfig.backupBucket, Prefix: key }));
  return (page.Versions ?? [])
    .filter((v) => v.Key === key && v.VersionId && v.LastModified)
    .sort((a, b) => b.LastModified!.getTime() - a.LastModified!.getTime())
    .map((v) => ({ id: v.VersionId!, when: v.LastModified!, size: v.Size ?? 0 }));
}

export async function rollback(interaction: AdminInteraction): Promise<string> {
  const server = pickedServer(interaction)!;
  const list = await backups(server);
  if (!list.length) return `**${server.label}** has no backups yet.`;
  const pick = Number(option(interaction, 'version') || 0);

  if (!pick) {
    const lines = list.slice(0, 15).map((b, i) => `\`${i + 1}\` ${at(b.when)} · ${megabytes(b.size)}${i === 0 ? ' · **current**' : ''}`);
    return [
      `**${server.label}**'s backups, newest first:`,
      ...lines,
      `-# To bring one back: \`/rollback server:${server.slug} version:<number> confirm:${server.label}\`, while it sleeps.`,
    ].join('\n');
  }

  const chosen = list[pick - 1];
  if (!chosen) return `There's no backup ${pick}; **${server.label}** has ${list.length}. Leave out \`version\` to see them.`;
  if ((option(interaction, 'confirm') || '').toLowerCase() !== server.label.toLowerCase()) {
    return `To roll **${server.label}** back to the backup from ${at(chosen.when)}, run it again with \`confirm:${server.label}\`.`;
  }
  // Only while it sleeps: an awake server would overwrite it at its next backup.
  const machine = await findServer(gameServer.hetznerToken, server.hetznerName, 3000, 0);
  if (machine) {
    return `**${server.label}** ${machine.goingToSleep ? 'is still going to sleep' : 'is awake'}. Roll back once it sleeps (\`/sleep\` first).`;
  }
  const key = `${server.id}/world.tar.gz`;
  // Restores check the backup's checksum, so it must come along.
  const head = await s3.send(new HeadObjectCommand({ Bucket: adminConfig.backupBucket, Key: key, VersionId: chosen.id }));
  if (!head.Metadata?.sha256) return 'That backup has no checksum, so a wake would refuse it. Pick another.';
  await s3.send(
    new CopyObjectCommand({
      Bucket: adminConfig.backupBucket,
      Key: key,
      CopySource: `${adminConfig.backupBucket}/${key}?versionId=${encodeURIComponent(chosen.id)}`,
      MetadataDirective: 'COPY',
    }),
  );
  return `⏪ **${server.label}** is rolled back to the backup from ${at(chosen.when)}. The one it replaced is kept too (\`/rollback server:${server.slug}\` lists it). \`/wake-up\` when you're ready.`;
}

// --- /players: everyone a server knows, in one table ---

// "5 min ago", "3 h ago", "12 d ago": plain text, since a code block shows
// Discord's timestamps as raw tags.
export function ago(iso: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

const PLAYERS_SHOWN = 40; // a Discord message holds 2,000 characters

export function playersTable(
  label: string,
  lists: PlayerLists | null,
  sessions: Session[],
  online: { player: string }[],
  now = Date.now(),
) {
  const rows = new Map<string, { name: string; wl: boolean; op: boolean; ban: boolean; seen?: string; on: boolean }>();
  const row = (name: string) => {
    const key = name.toLowerCase();
    if (!rows.has(key)) rows.set(key, { name, wl: false, op: false, ban: false, on: false });
    return rows.get(key)!;
  };
  for (const n of lists?.whitelist ?? []) row(n).wl = true;
  for (const n of lists?.ops ?? []) row(n).op = true;
  for (const n of lists?.banned ?? []) row(n).ban = true;
  for (const s of sessions) {
    const r = row(s.player);
    if (!r.seen || s.end > r.seen) r.seen = s.end;
  }
  for (const p of online) row(p.player).on = true;
  if (!rows.size) return `**${label}** doesn't know any players yet.`;

  // On now first, then by last seen, then never seen, by name.
  const sorted = [...rows.values()].sort(
    (a, b) => Number(b.on) - Number(a.on) || (b.seen ?? '').localeCompare(a.seen ?? '') || a.name.localeCompare(b.name),
  );
  const shown = sorted.slice(0, PLAYERS_SHOWN);
  const width = Math.max(6, ...shown.map((r) => r.name.length));
  const mark = (b: boolean) => (b ? '✓' : '·');
  const lines = [
    `${'Player'.padEnd(width)} WL Op Ban Last seen`,
    ...shown.map(
      (r) => `${r.name.padEnd(width)} ${mark(r.wl)}  ${mark(r.op)}  ${mark(r.ban)}  ${r.on ? 'on now' : r.seen ? ago(r.seen, now) : 'never'}`,
    ),
  ];
  const more = sorted.length > shown.length ? `\n…and ${sorted.length - shown.length} more.` : '';
  const asOf = lists ? `Lists as of ${time(lists.at)}.` : 'No whitelist, ops or bans saved yet; they are saved each time it wakes.';
  return `**${label}**: ${sorted.length} player${sorted.length === 1 ? '' : 's'}\n\`\`\`\n${lines.join('\n')}\n\`\`\`${more}\n-# ${asOf}`;
}

export async function players(server: GameServerConfig) {
  const [lists, sessions, online] = await Promise.all([
    playerLists(server).catch(() => null),
    store.listSessions(server.id),
    store.listOnline(server.id),
  ]);
  return playersTable(server.label, lists, sessions, online);
}

export async function list() {
  return (await Promise.all(gameServers.map(listOne))).join('\n');
}

// Distance and deaths, recorded since 2026-12; nothing until there's some.
export function statsLine(sessions: Session[], deaths: Death[]) {
  const tracked = sessions.filter((s) => s.blocks !== undefined);
  const parts: string[] = [];
  if (tracked.length) {
    const blocks = tracked.reduce((sum, s) => sum + s.blocks!, 0);
    parts.push(`travelled ${blocks >= 1000 ? `${(blocks / 1000).toFixed(1)} km` : `${blocks} m`}`);
  }
  if (deaths.length) parts.push(`died ${deaths.length} time${deaths.length === 1 ? '' : 's'}`);
  if (!parts.length) return '';
  const since = [...tracked.map((s) => s.start), ...deaths.map((d) => d.at)].sort()[0];
  const text = parts.join(', ');
  return ` ${text[0].toUpperCase()}${text.slice(1)} (since ${time(since)}).`;
}

async function checkOne(server: GameServerConfig, name: string) {
  const lower = name.toLowerCase();
  const [online, sessions, lists, deaths] = await Promise.all([
    store.listOnline(server.id),
    store.listSessions(server.id),
    playerLists(server).catch(() => null),
    store.listDeaths(server.id),
  ]);
  const tags = lists
    ? [has(lists.whitelist, name) ? 'whitelisted' : 'not whitelisted', ...(has(lists.ops, name) ? ['op'] : []), ...(has(lists.banned, name) ? ['banned'] : [])]
    : [];
  const suffix = tags.length ? ` (${tags.join(', ')})` : '';

  const mine = sessions.filter((s) => s.player.toLowerCase() === lower);
  const stats = statsLine(mine, deaths.filter((d) => d.player.toLowerCase() === lower));
  const now = online.find((p) => p.player.toLowerCase() === lower);
  if (now) return `**${server.label}**: on now, since ${time(now.since)}.${suffix}${stats}`;
  if (!mine.length) return `**${server.label}**: never played here.${suffix}`;
  const last = mine.reduce((a, b) => (a.end > b.end ? a : b));
  const total = mine.reduce((sum, s) => sum + s.seconds, 0);
  return `**${server.label}**: last seen ${time(last.end)}; ${mine.length} session${mine.length === 1 ? '' : 's'}, ${duration(total)} in all.${suffix}${stats}`;
}

export async function check(name: string) {
  const lines = await Promise.all(gameServers.map((s) => checkOne(s, name)));
  return [`**${name}**`, ...lines].join('\n');
}

// --- /whitelist, /kick: run on the server's console by its agent ---

const sqs = new SQSClient({});

export interface AdminReply {
  content: string;
  // Runs once the reply shows, so the server's edit can't come first.
  after?: () => Promise<void>;
}

async function send(server: GameServerConfig, body: Record<string, unknown>) {
  if (!server.commandQueueUrl) throw new Error(`no command queue for ${server.slug}`);
  await sqs.send(new SendMessageCommand({ QueueUrl: server.commandQueueUrl, MessageBody: JSON.stringify(body) }));
}

async function showWhitelist(server: GameServerConfig): Promise<AdminReply> {
  const lists = await playerLists(server);
  if (!lists) return { content: `No whitelist saved for **${server.label}** yet; it's saved each time it wakes.` };
  const names = lists.whitelist;
  if (!names.length) return { content: `**${server.label}**'s whitelist is empty (as of ${time(lists.at)}).` };
  return { content: `**${server.label}**'s whitelist, ${names.length} (as of ${time(lists.at)}): ${names.join(', ')}` };
}

export async function runOnServer(interaction: AdminInteraction): Promise<AdminReply> {
  const server = pickedServer(interaction)!;
  const name = interaction.data?.name;
  const { sub } = optionsOf(interaction);
  if (name === 'whitelist' && sub === 'show') return showWhitelist(server);

  const player = option(interaction, 'nickname');
  const command = name === 'whitelist' ? `whitelist-${sub}` : name!;
  // /online-mode's true or false
  const accounts = command === 'online-mode' ? { on: option(interaction, 'on') === 'true' } : {};
  // Fresh: a server that just started going to sleep counts as asleep.
  const machine = await findServer(gameServer.hetznerToken, server.hetznerName, 3000, 0);
  const awake = !!machine && !machine.goingToSleep;

  if (!awake) {
    const now = machine ? 'is going to sleep' : 'is asleep';
    if (command === 'kick') return { content: `**${server.label}** ${now}, so nobody's on.` };
    if (command === 'sleep') return { content: `**${server.label}** ${now} already.` };
    if (command === 'restart') return { content: `**${server.label}** ${now}; \`/wake-up\` starts it fresh.` };
    // Waits on the queue; the agent runs it once Minecraft is up.
    await send(server, { command, player, ...accounts, reply: null, at: new Date().toISOString() });
    if (command === 'online-mode') {
      const to = accounts.on ? 'checks accounts again' : 'lets players in without an account';
      return { content: `😴 **${server.label}** ${now}; it ${to} once it wakes.` };
    }
    const verb = {
      'whitelist-add': 'gets added',
      'whitelist-remove': 'comes off the whitelist',
      op: 'becomes an operator',
      ban: 'gets banned',
      unban: 'gets unbanned',
      deop: 'stops being an operator',
    }[command];
    return { content: `😴 **${server.label}** ${now}; **${player}** ${verb} when it next wakes.` };
  }

  if (command === 'sleep' && option(interaction, 'force') !== 'true') {
    const online = await store.listOnline(server.id);
    if (online.length) {
      const who = online.map((p) => p.player).join(', ');
      return { content: `**${server.label}** has ${online.length} on (${who}). \`/sleep force:True\` puts it to sleep anyway.` };
    }
  }

  return {
    content: `⏳ Sending to **${server.label}**…`,
    after: () =>
      send(server, {
        command,
        ...(player ? { player } : {}),
        ...accounts,
        // The agent edits this reply with the result (the token lasts 15 minutes).
        reply: { applicationId: interaction.application_id, token: interaction.token },
        at: new Date().toISOString(),
      }),
  };
}
