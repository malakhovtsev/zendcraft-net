import { GameServerConfig } from '../config';
import { botConfigured, discord } from './botApi';

// A mark after a server's Discord category name while it's up
// ("Classic - Online 🟢"), nothing otherwise. Discord allows two renames per
// channel per 10 minutes, so it follows only up/down, never player counts.
// Needs Manage Channels on the category (and only there).

const DOT = ' - Online 🟢';
const OLD = [DOT, ': Online 🟢', ' [Online 🟢]', ' 🟢 Online', ' 🟢 Live', ' 🟢']; // earlier marks, removed too

export async function setLiveDot(server: GameServerConfig, live: boolean) {
  if (!server.discordCategoryId) return;
  await setCategoryDot(server.discordCategoryId, live);
}

// Any category: the Bedrock Realm's follows whether it's paid up.
export async function setCategoryDot(categoryId: string, live: boolean) {
  if (!botConfigured()) return;
  const { name } = (await discord(`/channels/${categoryId}`)) as { name: string };
  const old = OLD.find((m) => name.endsWith(m));
  const base = old ? name.slice(0, -old.length) : name;
  const wanted = live ? base + DOT : base;
  if (wanted !== name) {
    await discord(`/channels/${categoryId}`, { method: 'PATCH', body: JSON.stringify({ name: wanted }) });
  }
}
