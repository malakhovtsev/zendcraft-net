import { GameServerConfig } from '../config';
import * as store from '../sessions/store';
import { PanelRecord } from '../sessions/store';
import { botConfigured, discord } from './botApi';

// One message per server in its read-only status channel, kept up to date:
//   😴 **Classic** is asleep            [☀️ Wake up]
//   -# Last woken by @someone 3 days ago
// The button wakes it (see wakeButton in commands.ts); game events and the
// wake workflow move it along. Names are Discord mentions that never ping,
// in a channel only the server's players can see.

export const WAKE_BUTTON = 'wake:'; // + slug

const when = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:R>`;
const idle = (s = 0) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);

export function panelMessage(server: GameServerConfig, p: PanelRecord, online: number) {
  const name = `**${server.label}**`;
  const by = p.wokeBy && p.wokeAt ? `<@${p.wokeBy}> ${when(p.wokeAt)}` : '';
  let content: string;
  switch (p.state) {
    case 'waking':
      content = `☀️ ${name} is waking up…` + (by ? `\n-# Woken by ${by}` : '');
      break;
    case 'up':
      content =
        `🟢 ${name} is online · ${online} ${online === 1 ? 'player' : 'players'}` +
        `\n-# ${by ? `Woken by ${by} · ` : ''}sleeps after ${idle(server.idleSeconds)} without players`;
      break;
    case 'failed':
      content = `⚠️ ${name} didn't start\n-# Try again in a few minutes`;
      break;
    default:
      content = `😴 ${name} is asleep` + (by ? `\n-# Last woken by ${by}` : '');
  }
  // While it's up there's nothing to press; while waking, greyed out. A wake
  // that fails (or is cancelled) reports wake-failed, which brings it back,
  // and /wake-up still works.
  const waking = p.state === 'waking';
  const components =
    p.state === 'up'
      ? []
      : [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: waking ? 2 : 3,
                label: 'Wake up',
                emoji: { name: '☀️' },
                custom_id: WAKE_BUTTON + server.slug,
                disabled: waking,
              },
            ],
          },
        ];
  return { content, components, allowed_mentions: { parse: [] } };
}

// Saves the change and redraws the message (posting it the first time, or
// again if someone deleted it).
export async function updatePanel(server: GameServerConfig, change: PanelRecord = {}) {
  if (!server.panelChannelId || !botConfigured()) return;
  // A stop while waking is the old machine finishing its sleep (someone
  // pressed Wake up during it); the new one is on its way.
  if (change.state === 'asleep' && (await store.updatePanel(server.id, {})).state === 'waking') return;
  const p = await store.updatePanel(server.id, change);
  const online = p.state === 'up' ? (await store.listOnline(server.id)).length : 0;
  const body = JSON.stringify(panelMessage(server, p, online));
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
