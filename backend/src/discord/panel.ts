import { BELL, LAMP_OFF, LAMP_ON } from './format';
import { GameServerConfig } from '../config';
import * as store from '../sessions/store';
import { PanelRecord } from '../sessions/store';
import { botConfigured, discord } from './botApi';

// One message per server in its read-only status channel, kept up to date:
//   IP and region (where to connect)
//
//   Version, required mods, optional mods (what to run)
//
//   **Status:** Sleeping (unlit lamp), as the site words it
//   -# Last woken by @someone 3 days ago
//   [(bell) Wake up] [Server page]
// The button wakes it (see wakeButton in commands.ts); game events and the
// wake workflow move it along. Names are Discord mentions that never ping,
// in a channel only the server's players can see.

export const WAKE_BUTTON = 'wake:'; // + slug

const when = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:R>`;
const idle = (s = 0) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);

// What players type in Multiplayer: the port only when it isn't Minecraft's.
export const address = (s: GameServerConfig) => (s.port === 25565 ? s.host : `${s.host}:${s.port}`);

// The version the server last published for the site (it reports its own).
// Hetzner locations as the site shows them, flag after the name
const REGIONS: Record<string, string> = {
  fsn1: 'Germany 🇩🇪',
  nbg1: 'Germany 🇩🇪',
  hel1: 'Finland 🇫🇮',
  ash: 'US East 🇺🇸',
  hil: 'US West 🇺🇸',
};

export interface PanelInfo {
  version?: string;
  location?: string;
  // Mods players must install: [] none, undefined can't tell
  required?: string[];
  recommended?: string[]; // worth adding on the player's side
}

// Mod names as Modrinth titles them; anything else is dropped.
const modNames = (v: unknown) =>
  Array.isArray(v) ? v.filter((m): m is string => typeof m === 'string' && /^[\p{L}\p{N} '&:!.+,()-]{1,60}$/u.test(m)) : undefined;

const getJson = async (url: string): Promise<Record<string, unknown>> => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// What the server last published about itself (its version, where it ran,
// which mods players need) and the site's recommended mods for it.
async function publishedInfo(server: GameServerConfig): Promise<PanelInfo> {
  const [info, recommended] = await Promise.all([
    getJson(`https://zendcraft.net/info/${server.id}.json`),
    getJson('https://zendcraft.net/recommended-mods.json'),
  ]);
  const ok = (v: unknown) => (typeof v === 'string' && /^[\w.+ -]{1,40}$/.test(v) ? v : undefined);
  return {
    version: ok(info.version),
    location: ok(info.location),
    // No mods at all: nothing to install. Mods without the list, or nothing
    // published yet: can't tell, so it says nothing.
    required: !info.version ? undefined : info.mods === undefined ? [] : modNames(info.clientMods),
    recommended: modNames(recommended[server.slug]),
  };
}

const codeBlock = (lines: string[]) => ['```', ...lines, '```'].join('\n');

// The channel sits in the server's category, so the message doesn't name it.
// Words and colours as on the site: green online, orange off, red broken.
export function panelMessage(server: GameServerConfig, p: PanelRecord, online: number, info: PanelInfo = {}) {
  const { version, required, recommended } = info;
  const region = REGIONS[info.location ?? server.location ?? ''];
  // Where to connect (always there: people copy it while it's still waking
  // up), with the port's note.
  const connect = [
    `**IP:** \`${address(server)}\``,
    region && `**Region:** ${region}`,
    server.port !== 25565 && "-# Custom port for security reasons on older versions, don't share",
  ]
    .filter(Boolean)
    .join('\n');
  // What to run: the version, and the mods to install (required) or add.
  const game = [
    version && `**Version:** ${version}`,
    required && (required.length ? `**Required client mods:**\n${codeBlock(required)}` : '**Required client mods:** none'),
    recommended?.length && `**Optional client mods:**\n${codeBlock(recommended)}\n-# Not needed to join: they make the game look or run better. Find them in Prism (Mods → Download mods)`,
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
      state = `**Status:** Online ${LAMP_ON}\n**Players:** ${online}`;
      notes.push(`${by ? `Woken by ${by} · ` : ''}sleeps after ${idle(server.idleSeconds)} without players`);
      break;
    case 'failed':
      state = `**Status:** Didn't start ${LAMP_OFF}`;
      notes.push('Try again in a few minutes');
      break;
    default:
      state = `**Status:** Sleeping ${LAMP_OFF}`;
      if (by) notes.push(`Last woken by ${by}`);
      notes.push('Waking up takes up to 5 minutes');
  }
  // Three blocks: where to connect, what to run, then the state with its
  // note (who woke it...) last, right above the Wake up button it goes
  // with. Discord trims trailing blank lines; an invisible last one keeps
  // the buttons from sitting right under the text.
  const content = [connect, game, state + notes.map((n) => `\n-# ${n}`).join(''), '\u200b'].filter(Boolean).join('\n\n');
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
// again if someone deleted it).
export async function updatePanel(server: GameServerConfig, change: PanelRecord = {}) {
  if (!server.panelChannelId || !botConfigured()) return;
  // A stop while waking is the old machine finishing its sleep (someone
  // pressed Wake up during it); the new one is on its way.
  const p = await store.updatePanel(server.id, change, change.state === 'asleep');
  if (!p) return;
  const [online, info] = await Promise.all([
    p.state === 'up' ? store.listOnline(server.id).then((l) => l.length) : 0,
    publishedInfo(server),
  ]);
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
