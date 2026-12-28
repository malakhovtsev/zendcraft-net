import { LAMP_OFF, LAMP_ON, LEVER } from './format';
import { GameServerConfig } from '../config';
import * as store from '../sessions/store';
import { PanelRecord } from '../sessions/store';
import { botConfigured, discord } from './botApi';

// One message per server in its read-only status channel, kept up to date:
//   (unlit lamp) **Sleeping**           [(lever) Wake up] [Server page]
//   -# Last woken by @someone 3 days ago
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

// What the server last published about itself: its version, and where it
// ran (a server that can move, like Modern, says so).
async function publishedInfo(server: GameServerConfig): Promise<{ version?: string; location?: string }> {
  try {
    const res = await fetch(`https://zendcraft.net/info/${server.id}.json`, { signal: AbortSignal.timeout(2000) });
    const info = res.ok ? ((await res.json()) as { version?: unknown; location?: unknown }) : {};
    const ok = (v: unknown) => (typeof v === 'string' && /^[\w.+ -]{1,40}$/.test(v) ? v : undefined);
    return { version: ok(info.version), location: ok(info.location) };
  } catch {
    return {};
  }
}

// The channel sits in the server's category, so the message doesn't name it.
// Words and colours as on the site: green online, orange off, red broken.
export function panelMessage(server: GameServerConfig, p: PanelRecord, online: number, version?: string, location?: string) {
  const region = REGIONS[location ?? server.location ?? ''];
  // A list like the site's: version, region, then how to join (always
  // there: people copy it while it's still waking up) with the port's note.
  const ip = [
    version && `**Version:** ${version}`,
    region && `**Region:** ${region}`,
    `**IP:** \`${address(server)}\``,
    server.port !== 25565 && "-# Custom port for security reasons on older versions, don't share",
    // Discord trims trailing blank lines; an invisible one spaces the buttons.
    '\u200b',
  ]
    .filter(Boolean)
    .join('\n');
  const notes: string[] = [];
  const by = p.wokeBy && p.wokeAt ? `<@${p.wokeBy}> ${when(p.wokeAt)}` : '';
  let state: string;
  switch (p.state) {
    case 'waking':
      state = `${LAMP_OFF} **Waking up…**`;
      notes.push(`${by ? `Woken by ${by} · ` : ''}ready in up to 5 minutes`);
      break;
    case 'up':
      state = `${LAMP_ON} **Online** · ${online} ${online === 1 ? 'player' : 'players'}`;
      notes.push(`${by ? `Woken by ${by} · ` : ''}sleeps after ${idle(server.idleSeconds)} without players`);
      break;
    case 'failed':
      state = `${LAMP_OFF} **Didn't start**`;
      notes.push('Try again in a few minutes');
      break;
    default:
      state = `${LAMP_OFF} **Sleeping**`;
      if (by) notes.push(`Last woken by ${by}`);
      notes.push('Waking up takes up to 5 minutes');
  }
  // Two blocks: the state with its note (who woke it...) right under it,
  // then how to join with the port's note.
  const content = [state + notes.map((n) => `\n-# ${n}`).join(''), ip].join('\n\n');
  // While it's up there's nothing to press; while waking, greyed out. A wake
  // that fails (or is cancelled) reports wake-failed, which brings it back,
  // and /wake-up still works.
  const waking = p.state === 'waking';
  const wake = {
    type: 2,
    style: waking ? 2 : 3,
    label: 'Wake up',
    emoji: LEVER,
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
  const body = JSON.stringify(panelMessage(server, p, online, info.version, info.location));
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
