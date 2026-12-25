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

// Play sessions (DynamoDB), recorded from events the game server sends.
export const sessions = {
  table: process.env.TABLE_NAME || 'zendcraft',
  // Shared secret the game server sends with its events; empty turns the
  // events endpoint off.
  eventsToken: process.env.GAME_EVENTS_TOKEN || '',
};
