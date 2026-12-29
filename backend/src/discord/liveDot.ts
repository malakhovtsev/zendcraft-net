import { GameServerConfig } from '../config';
import { botConfigured, discord } from './botApi';

// A coloured dot leading a server's status channel name, in the site's
// status colours: "🟢-status" while it's up, "🟠-status" while it's asleep
// or waking, "🔴-status" when a wake didn't start (and the Realm: green while
// paid up, red once expired, as on the site). The name keeps its shape, only the colour changes. Discord
// allows two renames per channel per 10 minutes, so it follows only up and
// down, never player counts (waking stays orange: a wake is one rename).
// Needs Manage Channels on the channel.

export type Light = 'green' | 'orange' | 'red';
const DOTS: Record<Light, string> = { green: '🟢', orange: '🟠', red: '🔴' };
// A leading dot (or the 🌐 the channels started with) is replaced.
const LEAD = /^(?:🟢|🟠|🔴|🌐)-?/u;

export async function setLiveDot(server: GameServerConfig, light: Light) {
  if (!server.panelChannelId) return;
  await setChannelDot(server.panelChannelId, light);
}

// Any channel: the Bedrock Realm's status channel follows whether it's paid up.
export async function setChannelDot(channelId: string, light: Light) {
  if (!botConfigured()) return;
  const { name } = (await discord(`/channels/${channelId}`)) as { name: string };
  const wanted = `${DOTS[light]}-${name.replace(LEAD, '')}`;
  if (wanted !== name) {
    await discord(`/channels/${channelId}`, { method: 'PATCH', body: JSON.stringify({ name: wanted }) });
  }
}
