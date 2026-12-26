import { PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { cleanMotd, getServerStatus } from '../gameServer/status';
import { findServer } from '../gameServer/hetzner';
import { findGameServer, gameServer, gameServers } from '../config';

// Slash commands, as registered with Discord (see register.ts).
export const COMMANDS = [
  { name: 'status', description: 'Is the Classic (Java 1.5.2) server up, and who is on?', type: 1 },
  { name: 'wake-up', description: 'Wake the Classic server up. Ready in a couple of minutes.', type: 1 },
];

export interface Interaction {
  type: number;
  application_id: string;
  token: string; // lets us edit the reply for 15 minutes, no bot token needed
  data?: { name: string };
  member?: { roles: string[]; user?: { id: string } };
}

export interface Reply {
  type: 4 | 5; // 4: the answer itself, 5: "thinking...", the answer follows
  data: { content?: string; flags?: number };
}

const EPHEMERAL = 64; // only the person who ran the command sees it

const say = (content: string, ephemeral = false): Reply => ({
  type: 4,
  data: ephemeral ? { content, flags: EPHEMERAL } : { content },
});

const ssm = new SSMClient({});

export const wakeConfig = {
  roleId: process.env.DISCORD_WAKE_ROLE_ID || '',
  // Where the reply's token is left for the wake workflow, which edits the
  // reply once Minecraft is up. Not a workflow input: those are public.
  replyParameter: process.env.WAKE_REPLY_PARAMETER || '',
  githubToken: process.env.GITHUB_WAKE_TOKEN || '',
  repo: process.env.GITHUB_REPO || 'malakhovtsev/zendcraft-net',
  workflow: process.env.WAKE_WORKFLOW || 'game-server-wake.yml',
  // Which server in game-server/servers.json /wake-up builds
  server: process.env.WAKE_SERVER || 'classic',
};

async function status(): Promise<Reply> {
  const { state, ping } = await getServerStatus();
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
  const target = findGameServer(wakeConfig.server) ?? gameServers[0];
  const server = await findServer(gameServer.hetznerToken, target.hetznerName);
  if (server) {
    return say('The server is already awake (or waking up). Check `/status`.', true);
  }

  if (wakeConfig.replyParameter) {
    try {
      await ssm.send(
        new PutParameterCommand({
          Name: wakeConfig.replyParameter,
          Type: 'SecureString',
          Overwrite: true,
          Value: JSON.stringify({
            server: wakeConfig.server,
            applicationId: interaction.application_id,
            token: interaction.token, // valid for 15 minutes
            at: new Date().toISOString(),
          }),
        }),
      );
    } catch (err) {
      console.error("Couldn't leave the reply for the workflow; it won't be updated", err);
    }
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
    body: JSON.stringify({ ref: 'main', inputs: { server: wakeConfig.server } }),
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) {
    console.error('Wake workflow dispatch failed', response.status, await response.text());
    return say("Couldn't start the server. Try again in a minute.", true);
  }
  return say('☀️ **Waking up!** This message changes when it\'s ready, usually in a couple of minutes.');
}

// Checks that need no network, answered right away (privately). Returns null
// when the command should go on to the slow part.
export function quickReply(interaction: Interaction): Reply | null {
  switch (interaction.data?.name) {
    case 'status':
      return null;
    case 'wake-up':
      if (!wakeConfig.roleId || !wakeConfig.githubToken) {
        return say('Waking up from Discord isn\'t set up yet.', true);
      }
      if (!interaction.member?.roles.includes(wakeConfig.roleId)) {
        return say('Only players with the Classic role can wake the server up.', true);
      }
      return null;
    default:
      return say('Unknown command.', true);
  }
}

// The slow part: asks Hetzner, pings the server, starts the workflow.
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
