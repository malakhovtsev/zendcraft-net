import { handleCommand, Interaction } from './commands';
import { isFromDiscord } from './verify';

// Lambda function URL event (payload format 2.0), the parts used here.
interface UrlEvent {
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

const json = (statusCode: number, body: unknown) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export async function handler(event: UrlEvent) {
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : (event.body ?? '');
  const signature = event.headers['x-signature-ed25519'] ?? '';
  const timestamp = event.headers['x-signature-timestamp'] ?? '';

  if (!isFromDiscord(process.env.DISCORD_PUBLIC_KEY ?? '', signature, timestamp, body)) {
    return json(401, { error: 'invalid request signature' });
  }

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === 1) return json(200, { type: 1 }); // PING, when the endpoint is saved
  if (interaction.type === 2) return json(200, await handleCommand(interaction)); // slash command
  return json(400, { error: 'unsupported interaction type' });
}
