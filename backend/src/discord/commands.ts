import { cleanMotd, getServerStatus } from '../gameServer/status';
import { findServer } from '../gameServer/hetzner';
import { gameServer } from '../config';

// Slash commands, as registered with Discord (see register.ts).
export const COMMANDS = [
  { name: 'status', description: 'Is the Classic (Java 1.5.2) server up, and who is on?', type: 1 },
  { name: 'wake-up', description: 'Wake the Classic server up. Ready in a couple of minutes.', type: 1 },
];

export interface Interaction {
  type: number;
  data?: { name: string };
  member?: { roles: string[]; user?: { id: string } };
}

export interface Reply {
  type: 4; // CHANNEL_MESSAGE_WITH_SOURCE
  data: { content: string; flags?: number };
}

const EPHEMERAL = 64; // only the person who ran the command sees it

const say = (content: string, ephemeral = false): Reply => ({
  type: 4,
  data: ephemeral ? { content, flags: EPHEMERAL } : { content },
});

export const wakeConfig = {
  roleId: process.env.DISCORD_WAKE_ROLE_ID || '',
  githubToken: process.env.GITHUB_WAKE_TOKEN || '',
  repo: process.env.GITHUB_REPO || 'malakhovtsev/zendcraft-net',
  workflow: process.env.WAKE_WORKFLOW || 'game-server-wake.yml',
};

// Discord allows 3 s for an answer, cold start included.
const FAST = { hetznerTimeoutMs: 1500, pingTimeoutMs: 1500 };

async function status(): Promise<Reply> {
  const { state, ping } = await getServerStatus(FAST);
  switch (state) {
    case 'online': {
      const players = ping!.playersOnline;
      const who = players === 0 ? 'nobody on yet' : `${players}/${ping!.playersMax} playing`;
      return say(`🟢 **Online**: ${cleanMotd(ping!.motd)}, ${who}.`);
    }
    case 'waking':
      return say('⏳ **Waking up**, usually ready in a couple of minutes.');
    case 'sleeping':
      return say('😴 **Sleeping** while nobody plays. Use `/wake-up` to start it.');
    default:
      return say("🔴 **Offline**: the server exists but isn't answering.");
  }
}

async function wakeUp(interaction: Interaction): Promise<Reply> {
  if (!wakeConfig.roleId || !wakeConfig.githubToken) {
    return say('Waking up from Discord isn\'t set up yet.', true);
  }
  if (!interaction.member?.roles.includes(wakeConfig.roleId)) {
    return say('Only whitelisted players can wake the server up.', true);
  }

  const server = await findServer(gameServer.hetznerToken, gameServer.name, 1500);
  if (server) {
    return say('The server is already awake (or waking up). Check `/status`.', true);
  }

  // Same path as the button on GitHub: the workflow builds the server.
  const url = `https://api.github.com/repos/${wakeConfig.repo}/actions/workflows/${wakeConfig.workflow}/dispatches`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${wakeConfig.githubToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'zendcraft-discord',
    },
    body: JSON.stringify({ ref: 'main' }),
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) {
    console.error('Wake workflow dispatch failed', response.status, await response.text());
    return say("Couldn't start the server. Try again in a minute.", true);
  }
  return say('☀️ **Waking up!** Ready in a couple of minutes at the usual address. Check `/status`.');
}

export async function handleCommand(interaction: Interaction): Promise<Reply> {
  switch (interaction.data?.name) {
    case 'status':
      return status();
    case 'wake-up':
      return wakeUp(interaction);
    default:
      return say('Unknown command.', true);
  }
}
