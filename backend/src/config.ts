import dotenv from 'dotenv';

dotenv.config();

export const PORT = Number(process.env.PORT) || 3000;

export const javaServer = {
  host: process.env.JAVA_SERVER_HOST || 'localhost',
  port: parseInt(process.env.JAVA_SERVER_PORT || '25565'),
};

// The game server is created on demand and deleted when idle. With a read-only
// Hetzner token the API can tell "sleeping" (no server) from "offline".
export const gameServer = {
  hetznerToken: process.env.HCLOUD_READ_TOKEN || '',
  name: process.env.GAME_SERVER_NAME || 'zendcraft-classic',
};

// Every game server the API reports on: GAME_SERVERS is a JSON list that
// Terraform builds from game-server/servers.json. Without it (local runs),
// just Classic from the settings above.
export interface GameServerConfig {
  slug: string; // servers.json key, e.g. classic
  label: string;
  id: string; // e.g. java-1.5.2
  host: string;
  port: number;
  hetznerName: string;
  // The Discord category whose channels mean this server, and the role that
  // may wake it. Empty: not reachable that way.
  discordCategoryId?: string;
  wakeRoleId?: string;
  commandQueueUrl?: string; // admin commands for its agent (/whitelist, /kick)
  leaderboardChannelId?: string; // where the bot keeps its leaderboard message
  panelChannelId?: string; // where the bot keeps its status message with the Wake up button
  idleSeconds?: number; // asleep after this long without players
  location?: string; // Hetzner's, from servers.json (a server's setup may move it)
  configurable?: boolean; // its version, Fabric and mods are set from Discord (/<slug> setup)
  onlineModeSwitch?: boolean; // /online-mode can turn its account checks off and on
}

export const gameServers: GameServerConfig[] = process.env.GAME_SERVERS
  ? JSON.parse(process.env.GAME_SERVERS)
  : [
      {
        slug: 'classic',
        label: 'Classic',
        id: 'java-1.5.2',
        host: javaServer.host,
        port: javaServer.port,
        hetznerName: gameServer.name,
        discordCategoryId: process.env.DISCORD_CATEGORY_ID,
        wakeRoleId: process.env.DISCORD_WAKE_ROLE_ID,
      },
    ];

export const findGameServer = (slug: string) => gameServers.find((s) => s.slug === slug);

// The bot's own token, for posting without a command (the leaderboard): an
// SSM parameter name, so the token isn't in the function's settings.
export const discordBot = {
  tokenParameter: process.env.DISCORD_BOT_TOKEN_PARAMETER || '',
};

// Play sessions (DynamoDB), recorded from events the game server sends.
export const sessions = {
  table: process.env.TABLE_NAME || 'zendcraft',
  // Shared secret the game server sends with its events; empty turns the
  // events endpoint off.
  eventsToken: process.env.GAME_EVENTS_TOKEN || '',
};
