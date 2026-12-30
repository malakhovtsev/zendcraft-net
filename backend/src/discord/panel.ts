import { BELL, FLAG_DE, FLAG_FI, FLAG_US, LAMP_OFF, LAMP_ON } from './format';
import { GameServerConfig, gameServers } from '../config';
import * as store from '../sessions/store';
import { PanelRecord } from '../sessions/store';
import { botConfigured, discord } from './botApi';

// One message per server in its read-only status channel, kept up to date:
//   IP, region, version, mods (a link to the mods page) · 1 new
//
//   **Status:** Sleeping (unlit lamp), as the site words it
//   -# Last woken by @someone 3 days ago · takes up to 5 minutes to wake
//   [(bell) Wake up] [Server page]
// The button wakes it (see wakeButton in commands.ts); game events and the
// wake workflow move it along. Names are Discord mentions that never ping,
// in a channel only the server's players can see.

export const WAKE_BUTTON = 'wake:'; // + slug

const when = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:R>`;
// "0h 6m", "1h 20m": how long it's been up, like the site's timer but
// without seconds (the message is redrawn once a minute, not every second).
// 🟠 nobody on, 🟢 someone on, 🔥 more than half full.
export const playersDot = (online: number, max?: number) => (max && online > max / 2 ? '🔥' : online ? '🟢' : '🟠');

export const upFor = (ms: number) => {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
const idle = (s = 0) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);

// What players type in Multiplayer: the port only when it isn't Minecraft's.
export const address = (s: GameServerConfig) => (s.port === 25565 ? s.host : `${s.host}:${s.port}`);

// The version the server last published for the site (it reports its own).
// Hetzner locations as the site shows them, flag after the name
const REGIONS: Record<string, string> = {
  fsn1: `Germany ${FLAG_DE}`,
  nbg1: `Germany ${FLAG_DE}`,
  hel1: `Finland ${FLAG_FI}`,
  ash: `US East ${FLAG_US}`,
  hil: `US West ${FLAG_US}`,
};

// A mod as the site lists it: its name and the day it was added (marked new
// for 30 days).
export interface ModEntry {
  title: string;
  slug?: string; // its Modrinth project
  added?: string;
  type?: 'resourcepack'; // not a mod
}

export interface PanelInfo {
  version?: string;
  maxPlayers?: number; // server.properties' max-players, as the server publishes it
  location?: string;
  required?: ModEntry[]; // the mods players must install (the server's clientMods)
  recommended?: ModEntry[]; // optional ones worth adding (/recommend)
}

export const TITLE = /^[\p{L}\p{N} '&:!.+,()-]{1,60}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NEW_DAYS = 30;

// Mods from the site's files: plain titles (older servers) or { title, slug,
// added }. Anything that doesn't look like a mod name is dropped.
export function modEntries(v: unknown): ModEntry[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.flatMap((m): ModEntry[] => {
    const e = (typeof m === 'string' ? { title: m } : m) as Partial<ModEntry> | null;
    if (!e || typeof e.title !== 'string' || !TITLE.test(e.title)) return [];
    return [{ title: e.title, ...(typeof e.added === 'string' && DATE.test(e.added) && { added: e.added }) }];
  });
}

export const isNew = (m: ModEntry, now = Date.now()) => !!m.added && now - Date.parse(`${m.added}T00:00:00Z`) < NEW_DAYS * 86_400_000;

const getJson = async (url: string): Promise<Record<string, unknown>> => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// What the server last published about itself (its version, where it ran,
// which mods players need) and the optional mods recommended for it.
async function publishedInfo(server: GameServerConfig): Promise<PanelInfo> {
  const [info, recommended] = await Promise.all([
    getJson(`https://zendcraft.net/info/${server.id}.json`),
    getJson('https://zendcraft.net/info/recommended-mods.json'),
  ]);
  const ok = (v: unknown) => (typeof v === 'string' && /^[\w.+ -]{1,40}$/.test(v) ? v : undefined);
  return {
    version: ok(info.version),
    maxPlayers: Number.isInteger(info.maxPlayers) && (info.maxPlayers as number) > 0 && (info.maxPlayers as number) <= 1000 ? (info.maxPlayers as number) : undefined,
    location: ok(info.location),
    required: modEntries(info.clientMods),
    recommended: modEntries(recommended[server.slug]),
  };
}

// The channel sits in the server's category, so the message doesn't name it.
// Words and colours as on the site: green online, orange off, red broken.
export function panelMessage(server: GameServerConfig, p: PanelRecord, online: number, info: PanelInfo = {}, now = Date.now()) {
  const { version } = info;
  const region = REGIONS[info.location ?? server.location ?? ''];
  // What a player needs before joining: the address (always there: people
  // copy it while it's still waking up) with the port's note, where it runs,
  // the version, and a link to the mods page with how many are new.
  const required = info.required ?? [];
  const optional = info.recommended ?? [];
  const counts = [required.length && `${required.length} required`, optional.length && `${optional.length} optional`].filter(Boolean).join(', ');
  const fresh = [...required, ...optional].filter((m) => isNew(m, now)).length;
  const join = [
    `**IP:** \`${address(server)}\``,
    server.port !== 25565 && "-# Custom port for security reasons on older versions, don't share",
    region && `**Region:** ${region}`,
    version && `**Version:** ${version}`,
    // <…> keeps Discord from adding a preview of the page.
    counts && `**Mods:** [${counts}](<https://zendcraft.net/${server.slug}/mods/>)${fresh ? ` · *${fresh} new*` : ''}`,
  ]
    .filter(Boolean)
    .join('\n');
  const notes: string[] = [];
  const by = p.wokeBy && p.wokeAt ? `<@${p.wokeBy}> ${when(p.wokeAt)}` : '';
  let state: string;
  switch (p.state) {
    case 'waking':
      state = `**Status:** Waking up… ${LAMP_OFF}`;
      notes.push(`${by ? `Woken by ${by} · ` : ''}ready in up to 5 minutes`);
      break;
    case 'up':
      {
        const since = p.upAt || p.wokeAt;
        state = `**Status:** Online ${LAMP_ON}${since ? ` ${upFor(now - Date.parse(since))}` : ''}\n**Players:** ${online}${info.maxPlayers ? `/${info.maxPlayers}` : ''} ${playersDot(online, info.maxPlayers)}`;
      }
      // Who, without "x minutes ago": the timer above already says how long.
      {
        // Empty: when it'll sleep, counting down on its own ("in 16 minutes").
        // The agent says when (its idle check runs every 5 minutes); before
        // its first word, an estimate from when it emptied.
        const agent = online === 0 && p.sleepsAt ? Date.parse(p.sleepsAt) : 0;
        const empty = online === 0 ? p.emptySince || p.upAt || p.wokeAt : undefined;
        const sleeps = agent || (empty && server.idleSeconds ? Date.parse(empty) + server.idleSeconds * 1000 : 0);
        const when =
          sleeps > now
            ? `sleeps <t:${Math.floor(sleeps / 1000)}:R> if nobody joins`
            : agent
              ? 'going to sleep…'
              : `sleeps after ${idle(server.idleSeconds)} without players`;
        notes.push(`${p.wokeBy ? `Woken by <@${p.wokeBy}> · ` : ''}${when}`);
      }
      break;
    case 'failed':
      state = `**Status:** Didn't start ${LAMP_OFF}`;
      notes.push('Try again in a few minutes');
      break;
    default:
      state = `**Status:** Sleeping ${LAMP_OFF}`;
      // When it was last online (it went to sleep), and who woke it then,
      // without a second time; before the first recorded sleep, when it was
      // last woken.
      if (p.sleptAt) {
        notes.push(`Last online ${when(p.sleptAt)}${p.wokeBy ? ` · last woken by <@${p.wokeBy}>` : ''}`);
      } else {
        notes.push(`${by ? `Last woken by ${by} · takes` : 'Takes'} up to 5 minutes to wake`);
      }
  }
  // Two blocks: what a player needs to join, then the state with one note
  // (who woke it...) right above the Wake up button it goes with.
  const serverBlock = [state, ...notes.map((n) => `-# ${n[0].toUpperCase()}${n.slice(1)}`)].filter(Boolean).join('\n');
  const content = [join, serverBlock].join('\n\n');
  // While it's up there's nothing to press; while waking, greyed out. A wake
  // that fails (or is cancelled) reports wake-failed, which brings it back,
  // and /wake-up still works.
  const waking = p.state === 'waking';
  const wake = {
    type: 2,
    style: waking ? 2 : 3,
    label: 'Wake up',
    emoji: BELL,
    custom_id: WAKE_BUTTON + server.slug,
    disabled: waking,
  };
  // Always there: the site's page has the details (map, mods, gamerules).
  const page = { type: 2, style: 5, label: 'Server page', url: `https://zendcraft.net/${server.slug}/` };
  const components = [{ type: 1, components: p.state === 'up' ? [page] : [wake, page] }];
  return { content, components, allowed_mentions: { parse: [] } };
}

// Saves the change and redraws the message (posting it the first time, or
// again if someone deleted it). `recommended`: the list /recommend just saved,
// which the site's cache may not show for another minute.
export async function updatePanel(server: GameServerConfig, change: PanelRecord = {}, recommended?: ModEntry[]) {
  if (!server.panelChannelId || !botConfigured()) return;
  // A stop while waking is the old machine finishing its sleep (someone
  // pressed Wake up during it); the new one is on its way.
  const p = await store.updatePanel(server.id, change, change.state === 'asleep');
  if (!p) return;
  const [online, info] = await Promise.all([
    p.state === 'up' ? store.listOnline(server.id).then((l) => l.length) : 0,
    publishedInfo(server),
  ]);
  if (recommended) info.recommended = recommended;
  const body = JSON.stringify(panelMessage(server, p, online, info));
  const channel = server.panelChannelId;
  if (p.messageId) {
    try {
      await discord(`/channels/${channel}/messages/${p.messageId}`, { method: 'PATCH', body });
      return;
    } catch (err) {
      if (!(err as Error).message.includes(' 404 ')) throw err;
    }
  }
  const posted = (await discord(`/channels/${channel}/messages`, { method: 'POST', body })) as { id: string };
  await store.updatePanel(server.id, { messageId: posted.id });
}

// Once a day (with the Realm's check): every status message drawn again, so
// a mod stops being new after 30 days. One failing doesn't stop the others.
export async function redrawPanels() {
  for (const server of gameServers) {
    try {
      await updatePanel(server);
    } catch (err) {
      console.error(`Couldn't redraw ${server.label}'s status message`, err);
    }
  }
}
