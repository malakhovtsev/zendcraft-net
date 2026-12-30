import { LAMP_OFF, LAMP_ON } from './format';
import { PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { getServerStatus } from '../gameServer/status';
import { findServer } from '../gameServer/hetzner';
import { findGameServer, GameServerConfig, gameServer, gameServers } from '../config';
import { addonCommand } from './addons';
import { recommendCommand } from './recommend';
import { budgetCommand, budgetRefusal } from './budget';
import { updatePanel, WAKE_BUTTON } from './panel';
import { currentSetup, describe, MemoryGb, Region, resolveSetup, runningVersion, saveSetup, SLUG } from './setup';
import {
  adminCommands,
  adminConfig,
  adminProblem,
  check,
  isAdminCommand,
  list,
  option,
  pickedServer,
  players,
  rollback,
  runOnServer,
} from './admin';

// Slash commands, as registered with Discord (see register.ts).
export const commandList = (servers: { slug: string; label: string; configurable?: boolean; onlineModeSwitch?: boolean }[]) => [
  { name: 'status', description: "Is this channel's server up, and who is on? Elsewhere: every server.", type: 1 },
  { name: 'wake-up', description: "Wake this channel's server up. Ready in a couple of minutes.", type: 1 },
  ...adminCommands(servers),
];

export interface Interaction {
  type: number;
  application_id: string;
  token: string; // lets us edit the reply for 15 minutes, no bot token needed
  data?: {
    name: string;
    custom_id?: string;
    options?: { name: string; type?: number; value?: string | boolean; options?: { name: string; value?: string | boolean }[] }[];
    components?: { components: { custom_id: string; value?: string }[] }[]; // a submitted form's fields
    values?: string[]; // a dropdown's choice
  };
  member?: { roles: string[]; user?: { id: string }; permissions?: string };
  channel_id?: string;
  channel?: { parent_id?: string | null }; // the channel's category
}


export interface Reply {
  type: 4 | 5; // 4: the answer itself, 5: "thinking...", the answer follows
  data: { content?: string; flags?: number };
  // Runs after the reply is edited in (the background part only).
  after?: () => Promise<void>;
}

const EPHEMERAL = 64; // only the person who ran the command sees it

const say = (content: string, ephemeral = false): Reply => ({
  type: 4,
  data: ephemeral ? { content, flags: EPHEMERAL } : { content },
});

const ssm = new SSMClient({});

export const wakeConfig = {
  // Where the reply's token is left for the wake workflow, which edits the
  // reply once Minecraft is up. Not a workflow input: those are public.
  replyParameter: process.env.WAKE_REPLY_PARAMETER || '',
  githubToken: process.env.GITHUB_WAKE_TOKEN || '',
  repo: process.env.GITHUB_REPO || 'malakhovtsev/zendcraft-net',
  workflow: process.env.WAKE_WORKFLOW || 'game-server-wake.yml',
};

// Commands act on the server whose Discord category they're used in.
export function serverFor(interaction: Interaction): GameServerConfig | undefined {
  const category = interaction.channel?.parent_id;
  return category ? gameServers.find((s) => s.discordCategoryId === category) : undefined;
}

const categories = () =>
  gameServers
    .filter((s) => s.discordCategoryId)
    .map((s) => `<#${s.discordCategoryId}>`)
    .join(', ');

async function statusLine(server: GameServerConfig): Promise<string> {
  const { state, ping } = await getServerStatus({ server });
  const name = `**${server.label}**`;
  switch (state) {
    case 'online': {
      const players = ping!.playersOnline;
      return `${LAMP_ON} ${name} is up · ${players === 0 ? 'nobody on' : `${players} playing`}`;
    }
    case 'waking':
      return `${LAMP_OFF} ${name} is waking up…`;
    case 'sleeping':
      return `${LAMP_OFF} ${name} is asleep · \`/wake-up\` to start`;
    default:
      return `${LAMP_OFF} ${name} isn't answering`;
  }
}

// In a server's channels, that server; anywhere else, all of them.
async function status(interaction: Interaction): Promise<Reply> {
  const one = serverFor(interaction);
  const lines = await Promise.all((one ? [one] : gameServers).map(statusLine));
  return say(lines.join('\n'));
}

type WakeResult = 'started' | 'after-sleep' | 'already' | 'failed' | 'budget';

// Starts the wake workflow (unless it's already up), and shows who woke it
// on the server's status message. `beforeStart` runs just before.
async function startWake(
  target: GameServerConfig,
  userId: string | undefined,
  beforeStart?: () => Promise<void>,
): Promise<WakeResult> {
  // Not cached: a server that just started going to sleep must not look awake.
  const machine = await findServer(gameServer.hetznerToken, target.hetznerName, 3000, 0);
  if (machine && !machine.goingToSleep) return 'already';
  if (await budgetRefusal()) return 'budget';
  await beforeStart?.();

  // Same path as the button on GitHub: the workflow builds the server.
  const url = `https://api.github.com/repos/${wakeConfig.repo}/actions/workflows/${wakeConfig.workflow}/dispatches`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${wakeConfig.githubToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'zendcraft-discord',
    },
    body: JSON.stringify({ ref: 'main', inputs: { server: target.slug } }),
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) {
    console.error('Wake workflow dispatch failed', response.status, await response.text());
    return 'failed';
  }
  try {
    await updatePanel(target, { state: 'waking', wokeBy: userId, wokeAt: new Date().toISOString() });
  } catch (err) {
    console.error('Status message not updated:', (err as Error).message);
  }
  return machine?.goingToSleep ? 'after-sleep' : 'started';
}

async function wakeUp(interaction: Interaction): Promise<Reply> {
  const target = serverFor(interaction);
  if (!target) return say(`Use \`/wake-up\` in a server's channels: ${categories()}.`, true);
  const result = await startWake(target, interaction.member?.user?.id, () => leaveReplyToken(interaction, target));
  if (result === 'already') return say(`${target.label} is already up.`, true);
  if (result === 'failed') return say("Couldn't start the server. Try again in a minute.", true);
  if (result === 'budget') return say((await budgetRefusal()) ?? "Couldn't start the server. Try again in a minute.");
  // After a sleep, the workflow waits for it to finish saving first.
  return say(result === 'after-sleep' ? '☀️ **Waking up…** after it finishes saving.' : '☀️ **Waking up…**');
}

// The Wake up button on the status message. Only a refusal is a reply (and
// only the presser sees it); otherwise the message itself changes.
export async function wakeButton(interaction: Interaction): Promise<string | null> {
  const target = findGameServer(interaction.data!.custom_id!.slice(WAKE_BUTTON.length))!;
  const result = await startWake(target, interaction.member?.user?.id);
  if (result === 'already') return `${target.label} is already up or waking.`;
  if (result === 'failed') return "Couldn't start it. Try again in a minute.";
  if (result === 'budget') return (await budgetRefusal()) ?? "Couldn't start it. Try again in a minute.";
  return null;
}

// Checks for the button that need no network; null: go on.
export function quickButton(interaction: Interaction): Reply | null {
  const id = interaction.data?.custom_id ?? '';
  const server = id.startsWith(WAKE_BUTTON) ? findGameServer(id.slice(WAKE_BUTTON.length)) : undefined;
  if (!server) return say('Unknown button.', true);
  if (!server.wakeRoleId || !wakeConfig.githubToken) return say(`Waking ${server.label} up isn't set up yet.`, true);
  if (!interaction.member?.roles.includes(server.wakeRoleId)) {
    return say(`Only players with the ${server.label} role can wake it up.`, true);
  }
  return null;
}

// Leaves the reply's token for the wake workflow, which edits the reply once
// Minecraft is up.
async function leaveReplyToken(interaction: Interaction, target: GameServerConfig) {
  if (wakeConfig.replyParameter) {
    try {
      await ssm.send(
        new PutParameterCommand({
          Name: wakeConfig.replyParameter,
          Type: 'SecureString',
          Overwrite: true,
          Value: JSON.stringify({
            server: target.slug,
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
}

// Checks that need no network, answered right away (privately). Returns null
// when the command should go on to the slow part.
export function quickReply(interaction: Interaction): Reply | null {
  if (isAdminCommand(interaction.data?.name)) {
    // The replies name players, so only where only admins can read them.
    if (!adminConfig.channelId || interaction.channel_id !== adminConfig.channelId) {
      return say('Admin commands only work in the admin channel.', true);
    }
    const problem = adminProblem(interaction);
    return problem ? say(problem, true) : null;
  }
  switch (interaction.data?.name) {
    case 'status':
      return null;
    case 'wake-up': {
      const server = serverFor(interaction);
      if (!server) return say(`Use \`/wake-up\` in a server's channels: ${categories()}.`, true);
      if (!server.wakeRoleId || !wakeConfig.githubToken) {
        return say(`Waking ${server.label} up from Discord isn't set up yet.`, true);
      }
      if (!interaction.member?.roles.includes(server.wakeRoleId)) {
        return say(`Only players with the ${server.label} role can wake it up.`, true);
      }
      return null;
    }
    default:
      return say('Unknown command.', true);
  }
}

// /modern setup [version] [loader] [mods]: shows, or changes what the next
// wake runs.
async function setup(server: GameServerConfig, interaction: Interaction): Promise<string> {
  const version = option(interaction, 'version').trim();
  const loader = option(interaction, 'loader') as '' | 'vanilla' | 'fabric';
  const modsText = option(interaction, 'mods').trim().toLowerCase();
  const region = option(interaction, 'location') as '' | Region;
  const memory = Number(option(interaction, 'memory')) as 0 | MemoryGb;
  const [current, running] = await Promise.all([currentSetup(server), runningVersion(server)]);
  if (!version && !loader && !modsText && !region && !memory) return describe(server, current, running);

  let mods: string[] | undefined;
  if (modsText) {
    mods = modsText === 'none' ? [] : modsText.split(/[\s,]+/).filter(Boolean);
    const bad = mods.filter((m) => !SLUG.test(m));
    if (bad.length) return `Not Modrinth slugs: ${bad.join(', ')}.`;
  }
  const result = await resolveSetup(server, current, running, {
    version: version || undefined,
    loader: loader || undefined,
    mods,
    region: region || undefined,
    memoryGb: memory || undefined,
    by: interaction.member?.user?.id,
  });
  if ('problem' in result) return result.problem;
  await saveSetup(server, result.setup);
  return `✅ Saved for the next wake\n${describe(server, result.setup, running)}`;
}

// The slow part: asks Hetzner, pings the server, starts the workflow.
export async function handleCommand(interaction: Interaction): Promise<Reply> {
  switch (interaction.data?.name) {
    case 'status':
      return status(interaction);
    case 'wake-up':
      return wakeUp(interaction);
    case 'list':
      return say(await list());
    case 'check':
      return say(await check(option(interaction, 'nickname')));
    case 'budget': {
      const set = option(interaction, 'set');
      return say(await budgetCommand(set === '' ? undefined : Number(set)));
    }
    case 'addon': {
      const sub = interaction.data?.options?.[0]?.name ?? 'list';
      return say(await addonCommand(sub, option(interaction, 'name')));
    }
    case 'recommend': {
      const sub = interaction.data?.options?.[0]?.name ?? 'list';
      return say(await recommendCommand(sub, pickedServer(interaction)!, option(interaction, 'mod')));
    }
    case 'players':
      return say(await players(pickedServer(interaction)!));
    case 'rollback':
      return say(await rollback(interaction));
    case 'whitelist':
    case 'kick':
    case 'ban':
    case 'unban':
    case 'op':
    case 'deop':
    case 'sleep':
    case 'restart':
    case 'online-mode': {
      const { content, after } = await runOnServer(interaction);
      return { ...say(content), after };
    }
    default: {
      const server = gameServers.find((s) => s.configurable && s.slug === interaction.data?.name);
      return server ? say(await setup(server, interaction)) : say('Unknown command.', true);
    }
  }
}
