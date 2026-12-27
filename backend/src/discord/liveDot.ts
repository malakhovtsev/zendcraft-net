import { GameServerConfig } from '../config';
import { botConfigured, discord } from './botApi';

// A green dot after a server's Discord category name while it's up
// ("☕ Java Classic 🟢 Live"), nothing otherwise. Discord allows two renames per
// channel per 10 minutes, so it follows only up/down, never player counts.
// Needs Manage Channels on the category (and only there).

const DOT = ' 🟢 Live';
const OLD = [DOT, ' 🟢 Online', ' 🟢']; // Online didn't fit the sidebar // earlier marks, removed too

export async function setLiveDot(server: GameServerConfig, live: boolean) {
  if (!server.discordCategoryId || !botConfigured()) return;
  const { name } = (await discord(`/channels/${server.discordCategoryId}`)) as { name: string };
  const old = OLD.find((m) => name.endsWith(m));
  const base = old ? name.slice(0, -old.length) : name;
  const wanted = live ? base + DOT : base;
  if (wanted !== name) {
    await discord(`/channels/${server.discordCategoryId}`, { method: 'PATCH', body: JSON.stringify({ name: wanted }) });
  }
}
