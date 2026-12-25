// One-off setup: registers the slash commands and points the application's
// interactions endpoint at our Lambda. Reads DISCORD_BOT_TOKEN from
// backend/.env so the token never appears on a command line.
//   npm run discord:register
import 'dotenv/config';
import { COMMANDS } from './commands';

const APP_ID = process.env.DISCORD_APP_ID || '1585920994466467862';
const ENDPOINT = process.env.DISCORD_ENDPOINT || 'https://zendcraft.net/api/discord/interactions';

async function discord(method: string, path: string, body: unknown) {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) throw new Error('Set DISCORD_BOT_TOKEN in backend/.env');
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

async function main() {
  const commands = (await discord('PUT', `/applications/${APP_ID}/commands`, COMMANDS)) as { name: string }[];
  console.log(`Registered: ${commands.map((c) => '/' + c.name).join(', ')}`);
  // Discord sends a signed PING to the URL before accepting it.
  await discord('PATCH', '/applications/@me', { interactions_endpoint_url: ENDPOINT });
  console.log(`Interactions endpoint: ${ENDPOINT}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
