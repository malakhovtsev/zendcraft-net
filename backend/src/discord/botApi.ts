import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { discordBot } from '../config';

// Discord's API as the bot itself (posting and editing without a command),
// with its token from SSM. Only production dependencies, since the API uses it.

const API = 'https://discord.com/api/v10';
const ssm = new SSMClient({});
let token: string | undefined;
let botId: string | undefined;

export const botConfigured = () => !!discordBot.tokenParameter;

export async function discord(path: string, init: RequestInit = {}) {
  token ??= (
    await ssm.send(new GetParameterCommand({ Name: discordBot.tokenParameter, WithDecryption: true }))
  ).Parameter?.Value;
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`Discord answered ${res.status} for ${init.method ?? 'GET'} ${path.split('?')[0]}`);
  return res.status === 204 ? null : res.json();
}

export async function botUserId() {
  botId ??= ((await discord('/users/@me')) as { id: string }).id;
  return botId;
}
