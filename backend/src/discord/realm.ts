import { LAMP_OFF, LAMP_ON } from './format';
import { addDays, addMonth, daysLeft, expiryDay, isActive, longDate, parseDate, REALM_SETTINGS, realmSettings, today } from '../realm';
import * as store from '../sessions/store';
import { RealmRecord } from '../sessions/store';
import { discord } from './botApi';
import { setChannelDot } from './liveDot';

// The Bedrock Realm's admin panel: one message in a hidden channel, with
// buttons for the admin who pays for it. Nothing signs in to Microsoft; the
// date is what the admin sets here, and the site shows Active or Expired
// (as Realms says once nobody pays) from it. A daily run (EventBridge) redraws it and reminds before it runs out.

export const REALM_BUTTON = 'realm:'; // + paid, date, reminder, ended
export const REMIND_DAYS = 5;

const channelId = () => process.env.DISCORD_REALM_CHANNEL_ID || '';
// Bedrock's status channel, for everyone with the role: open or paused, and Join
const statusChannelId = () => process.env.DISCORD_REALM_STATUS_CHANNEL_ID || '';
// Realm invite links as Minecraft shares them
const INVITE = /^https:\/\/realms\.gg\/[A-Za-z0-9_-]{4,40}$/;
const ADMINISTRATOR = BigInt(1 << 3);

// The channel is hidden, but only admins may press, whoever can see it.
export const isAdmin = (permissions?: string) => !!permissions && (BigInt(permissions) & ADMINISTRATOR) !== BigInt(0);

const reminderOn = (r: RealmRecord) => r.reminder !== false;

// "Game mode: Survival"
const nice = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();

export function realmPanel(r: RealmRecord, on = today()) {
  const active = isActive(r.until, on);
  const settings = realmSettings(r.settings);
  let content: string;
  if (active) {
    const left = daysLeft(r.until!, on);
    const reminder = reminderOn(r) ? `reminder ${REMIND_DAYS} days before` : 'no reminder';
    content = `🟢 **Realm paid until ${longDate(r.until!)}**\n-# ${left === 0 ? 'Last day' : `${left} day${left === 1 ? '' : 's'} left`} · ${reminder}`;
  } else if (r.until) {
    content = `🔴 **Realm expired on ${longDate(expiryDay(r.until))}**\n-# The site shows it as expired`;
  } else {
    content = '🔴 **No paid-until date set**\n-# The site shows it as expired';
  }
  const button = (id: string, label: string, style: number, disabled = false) => ({
    type: 2,
    custom_id: REALM_BUTTON + id,
    label,
    style,
    disabled,
  });
  // One setting a line
  content += Object.entries(settings)
    .map(([name, value]) => `\n- ${name}: **${nice(value)}**`)
    .join('');
  // One option per setting's other values (a dropdown holds up to 25)
  const options = Object.entries(REALM_SETTINGS).flatMap(([name, values]) =>
    values
      .filter((v) => v !== settings[name])
      .map((v) => ({ label: `${name}: ${v === 'ON' || v === 'OFF' ? v.toLowerCase() : nice(v)}`, value: `${name}=${v}` })),
  );
  return {
    content,
    components: [
      {
        type: 1,
        components: [{ type: 3, custom_id: REALM_BUTTON + 'setting', placeholder: 'Change a setting…', options }],
      },
      {
        type: 1,
        components: [
          button('paid', 'Paid +1 month', 3),
          button('date', 'Set date', 2),
          button('reminder', `Reminder: ${reminderOn(r) ? 'on' : 'off'}`, 2),
          button('invite', r.inviteLink ? 'Invite link ✓' : 'Invite link', 2),
          button('ended', 'Realm ended', 4, !active),
        ],
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

// What everyone sees, like a Java server's status message: open (with Join)
// while paid up, expired after; the site's page linked either way.
const PAGE = { type: 2, style: 5, label: 'Server page', url: 'https://zendcraft.net/bedrock/' };

export function realmStatus(r: RealmRecord, on = today()) {
  if (!isActive(r.until, on)) {
    const since = r.until ? `On ${longDate(expiryDay(r.until))}; ask` : 'Ask';
    return {
      content: `${LAMP_OFF} **The Realm has expired**\n-# ${since} an admin if you want it back`,
      components: [{ type: 1, components: [PAGE] }],
      allowed_mentions: { parse: [] },
    };
  }
  const join = r.inviteLink ? [{ type: 2, style: 5, label: 'Join', url: r.inviteLink }] : [];
  return {
    content: `${LAMP_ON} **The Realm is open**\n-# Paid until ${longDate(r.until!)}`,
    components: [{ type: 1, components: [...join, PAGE] }],
    allowed_mentions: { parse: [] },
  };
}

// Keeps one message up to date in a channel, posting it again if it's gone
// (or never was). Returns the new message's id when it posted one.
async function keep(channel: string, messageId: string | undefined, message: object) {
  const body = JSON.stringify(message);
  if (messageId) {
    try {
      await discord(`/channels/${channel}/messages/${messageId}`, { method: 'PATCH', body });
      return null;
    } catch (err) {
      // Post it again only if it was deleted, not when Discord had a hiccup
      if (!String(err).includes('answered 404')) throw err;
    }
  }
  return ((await discord(`/channels/${channel}/messages`, { method: 'POST', body })) as { id: string }).id;
}

// Redraws the panel and the public status message.
export async function showRealmPanel(r?: RealmRecord) {
  r ??= await store.getRealm();
  if (channelId()) {
    const id = await keep(channelId(), r.panelMessageId, realmPanel(r));
    if (id) await store.setRealm({ panelMessageId: id });
  }
  if (statusChannelId()) {
    const id = await keep(statusChannelId(), r.statusMessageId, realmStatus(r));
    if (id) await store.setRealm({ statusMessageId: id });
    // "🟢-status" while it's paid up, "🔴-status" once expired (the site
    // shows expired in red), like the Java servers' status channels.
    try {
      await setChannelDot(statusChannelId(), isActive(r.until) ? 'green' : 'red');
    } catch (err) {
      console.error('Bedrock status channel rename failed', err);
    }
  }
}

// The forms behind Set date and Invite link, opened at once (a form can't
// wait for the background).
export function realmForm(action: string) {
  const field =
    action === 'invite'
      ? { label: 'Invite link (Realm settings → Members)', min_length: 20, max_length: 60, placeholder: 'https://realms.gg/…' }
      : { label: 'Last paid day (YYYY-MM-DD)', min_length: 10, max_length: 10, placeholder: addMonth(today()) };
  return {
    type: 9,
    data: {
      custom_id: REALM_BUTTON + action,
      title: action === 'invite' ? 'Realm invite link' : 'Realm paid until',
      components: [{ type: 1, components: [{ type: 4, custom_id: 'value', style: 1, required: true, ...field }] }],
    },
  };
}

export const FORMS = ['date', 'invite'];

// A button or the date form: changes the record, then redraws the panel.
// Returns a private note for the presser, or null.
export async function realmAction(action: string, text?: string): Promise<string | null> {
  const r = await store.getRealm();
  const now = today();
  const changes: Parameters<typeof store.setRealm>[0] = {};
  switch (action) {
    case 'paid':
      // A month on from the paid-until date, or from today if it ran out
      changes.until = addMonth(isActive(r.until, now) ? r.until! : now);
      changes.remindedFor = null;
      break;
    case 'date': {
      const until = parseDate(text ?? '');
      if (!until) return '**Not a date.**\n-# Use YYYY-MM-DD, e.g. 2027-02-03';
      changes.until = until;
      changes.remindedFor = null;
      break;
    }
    case 'invite': {
      const link = (text ?? '').trim();
      if (!INVITE.test(link)) return '**Not a Realm invite link.**\n-# It looks like https://realms.gg/AbCdEf';
      changes.inviteLink = link;
      break;
    }
    case 'setting': {
      const [name, value] = (text ?? '').split('=');
      if (!REALM_SETTINGS[name]?.includes(value)) return 'Unknown setting.';
      changes.settings = { ...realmSettings(r.settings), [name]: value };
      break;
    }
    case 'reminder':
      changes.reminder = !reminderOn(r);
      break;
    case 'ended':
      changes.until = addDays(now, -1);
      changes.remindedFor = null;
      break;
    default:
      return 'Unknown button.';
  }
  await store.setRealm(changes);
  await showRealmPanel({ ...r, ...cleaned(changes) });
  return null;
}

const cleaned = (changes: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v === null ? undefined : v])) as RealmRecord;

// Daily: redraw (so a date passing shows), and remind once per date.
export async function realmDaily(on = today()) {
  if (!channelId() && !statusChannelId()) return;
  const r = await store.getRealm();
  await showRealmPanel(r);
  if (!channelId() || !reminderOn(r) || !isActive(r.until, on) || r.remindedFor === r.until) return;
  const left = daysLeft(r.until!, on);
  if (left > REMIND_DAYS) return;
  const when = left === 0 ? 'today' : `in ${left} day${left === 1 ? '' : 's'}`;
  await discord(`/channels/${channelId()}/messages`, {
    method: 'POST',
    body: JSON.stringify({
      content: `⏰ **Realm runs out ${when}** (${longDate(r.until!)})\n-# Still playing? Renew, then press Paid +1 month. If not, turn off the renewal in your Microsoft account.`,
      allowed_mentions: { parse: [] },
    }),
  });
  await store.setRealm({ remindedFor: r.until! });
}
