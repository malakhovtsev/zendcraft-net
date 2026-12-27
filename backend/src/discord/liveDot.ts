import { GameServerConfig } from '../config';
import { botConfigured, discord } from './botApi';

// A green dot after a server's Discord category name while it's up
// ("☕ Java Classic 🟢"), nothing otherwise. Discord allows two renames per
// channel per 10 minutes, so it follows only up/down, never player counts.
// Needs Manage Channels on the category (and only there).

const DOT = ' 🟢';

export async function setLiveDot(server: GameServerConfig, live: boolean) {
  if (!server.discordCategoryId || !botConfigured()) return;
  const { name } = (await discord(`/channels/${server.discordCategoryId}`)) as { name: string };
  const base = name.endsWith(DOT) ? name.slice(0, -DOT.length) : name;
  const wanted = live ? base + DOT : base;
  if (wanted !== name) {
    await discord(`/channels/${server.discordCategoryId}`, { method: 'PATCH', body: JSON.stringify({ name: wanted }) });
  }
}
