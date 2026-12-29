import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { handleCommand, Interaction, quickButton, quickReply, Reply, wakeButton } from './commands';
import { healthDaily } from './health';
import { redrawPanels } from './panel';
import { FORMS, isAdmin, REALM_BUTTON, realmAction, realmDaily, realmForm } from './realm';
import { isFromDiscord } from './verify';

// Discord gives 3 s for the first answer, and asking Hetzner (Germany) and
// pinging the server can take longer from a cold start. So a command is
// answered at once with "thinking...", and the function invokes itself in the
// background to work out the real reply and edit it in.

// Lambda function URL event (payload format 2.0), the parts used here.
interface UrlEvent {
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

// What the function sends itself. Only it may invoke itself directly: the
// public permission is limited to calls through the function URL.
interface FollowUpEvent {
  followUp: Interaction;
}

// EventBridge, once a day: the Realm panel's redraw and reminder, the
// expiry checks (tokens, domain, certificate) and the status messages' redraw.
interface DailyEvent {
  realmDaily: true;
}

const json = (statusCode: number, body: unknown) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const lambda = new LambdaClient({});

export async function handler(event: UrlEvent | FollowUpEvent | DailyEvent) {
  if ('followUp' in event) return followUp(event.followUp);
  if ('realmDaily' in event) {
    // Each on its own: one failing mustn't stop the other.
    const results = await Promise.allSettled([realmDaily(), healthDaily(), redrawPanels()]);
    for (const r of results) if (r.status === 'rejected') console.error('Daily task failed:', r.reason);
    return;
  }

  const body = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : (event.body ?? '');
  const signature = event.headers['x-signature-ed25519'] ?? '';
  const timestamp = event.headers['x-signature-timestamp'] ?? '';

  if (!isFromDiscord(process.env.DISCORD_PUBLIC_KEY ?? '', signature, timestamp, body)) {
    return json(401, { error: 'invalid request signature' });
  }

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === 1) return json(200, { type: 1 }); // PING, when the endpoint is saved
  if (interaction.type < 2 || interaction.type > 5 || interaction.type === 4) {
    return json(400, { error: 'unsupported interaction type' });
  }

  // 2: a slash command; 3: a button (Wake up, or the Realm panel's); 5: a form sent (the Realm's date)
  const realm = (interaction.data?.custom_id ?? '').startsWith(REALM_BUTTON);
  if (interaction.type === 5 && !realm) return json(400, { error: 'unknown form' });
  const quick = realm ? quickRealm(interaction) : interaction.type === 3 ? quickButton(interaction) : quickReply(interaction);
  if (quick) return json(200, quick);

  await lambda.send(
    new InvokeCommand({
      FunctionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
      InvocationType: 'Event',
      Payload: JSON.stringify({ followUp: interaction } satisfies FollowUpEvent),
    }),
  );
  // A button press (or form) changes the message itself, so no "thinking..." (6)
  return json(200, { type: interaction.type === 2 ? 5 : 6 });
}

// The Realm panel: admins only, and Set date opens its form at once.
function quickRealm(interaction: Interaction) {
  if (!isAdmin(interaction.member?.permissions)) {
    return { type: 4, data: { content: 'Only admins can change the Realm.', flags: 64 } };
  }
  // Set date and Invite link open their form at once
  const action = (interaction.data?.custom_id ?? '').slice(REALM_BUTTON.length);
  if (interaction.type === 3 && FORMS.includes(action)) return realmForm(action);
  return null;
}

const FAILED = 'Something went wrong. Try again in a minute.';

async function followUp(interaction: Interaction) {
  const id = interaction.data?.custom_id ?? '';
  if (id.startsWith(REALM_BUTTON)) {
    let note: string | null;
    try {
      // A form's field, or the dropdown's choice
      const text = interaction.data?.components?.[0]?.components?.[0]?.value ?? interaction.data?.values?.[0];
      note = await realmAction(id.slice(REALM_BUTTON.length), text);
    } catch (err) {
      console.error('Realm panel failed', err);
      note = FAILED;
    }
    if (note) await privateMessage(interaction, note);
    return;
  }
  if (interaction.type === 3) {
    let refusal: string | null;
    try {
      refusal = await wakeButton(interaction);
    } catch (err) {
      console.error('Wake button failed', err);
      refusal = FAILED;
    }
    if (refusal) await privateMessage(interaction, refusal);
    return;
  }
  let reply: Reply | null = null;
  try {
    reply = await handleCommand(interaction);
  } catch (err) {
    console.error('Command failed', err);
  }
  await editReply(interaction, reply?.data.content ?? FAILED);

  // e.g. hand a command to the game server, which edits the reply itself
  if (reply?.after) {
    try {
      await reply.after();
    } catch (err) {
      console.error('Command failed', err);
      await editReply(interaction, FAILED);
    }
  }
}

async function editReply(interaction: Interaction, content: string) {
  const url = `https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    // Player names in replies never ping anyone
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) console.error('Editing the reply failed', response.status, await response.text());
}

// A message only the presser sees.
async function privateMessage(interaction: Interaction, content: string) {
  const url = `https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, flags: 64, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) console.error('Private message failed', response.status, await response.text());
}
