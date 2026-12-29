import { connect } from 'node:tls';
import * as store from '../sessions/store';
import { discord } from './botApi';

// Once a day (with the Realm's check): things that expire on their own, so
// the admin channel hears about them well ahead instead of a wake failing a
// year from now. Each warning is posted once per step (30, 7, 1 days, then
// expired); a check that can't tell is reported once too, and forgotten
// when it works again.

const DAY = 86_400_000;
const STEPS = [30, 7, 1, 0];
const UA = { 'User-Agent': 'zendcraft-health' };

interface Check {
  key: string;
  what: string; // "The GitHub token"
  fix: string; // what to do about it
  expires: () => Promise<Date | null>; // null: never expires
}

const CHECKS: Check[] = [
  {
    key: 'github-token',
    what: 'The GitHub token',
    fix: 'Wakes stop working without it. Make a new fine-grained token with the same access, put it in infra/terraform.tfvars as github_wake_token, then terraform apply.',
    async expires() {
      const token = process.env.GITHUB_WAKE_TOKEN;
      if (!token) return null;
      // GitHub says when the token used expires, on any call.
      const r = await fetch('https://api.github.com/rate_limit', {
        headers: { ...UA, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (r.status === 401) throw new Error('GitHub no longer accepts it');
      const at = r.headers.get('github-authentication-token-expiration'); // "2027-03-01 12:00:00 UTC"
      return at ? new Date(at.replace(' UTC', 'Z').replace(' ', 'T')) : null;
    },
  },
  {
    key: 'domain',
    what: 'zendcraft.net',
    fix: 'Check auto-renew and the card on file at Namecheap.',
    async expires() {
      // The .net registry's public record (RDAP).
      const r = await fetch('https://rdap.verisign.com/net/v1/domain/zendcraft.net', {
        headers: UA,
        signal: AbortSignal.timeout(5000),
      });
      const events = ((await r.json()) as { events?: { eventAction: string; eventDate: string }[] }).events ?? [];
      const at = events.find((e) => e.eventAction === 'expiration')?.eventDate;
      if (!at) throw new Error("the registry didn't say");
      return new Date(at);
    },
  },
  {
    key: 'certificate',
    what: "The site's HTTPS certificate",
    fix: 'It renews itself, so this means renewal is stuck: check it in AWS Certificate Manager (us-east-1).',
    expires: () =>
      new Promise((resolve, reject) => {
        const socket = connect({ host: 'zendcraft.net', port: 443, servername: 'zendcraft.net', timeout: 5000 }, () => {
          const { valid_to } = socket.getPeerCertificate();
          socket.end();
          resolve(new Date(valid_to));
        });
        socket.on('timeout', () => socket.destroy(new Error('timed out')));
        socket.on('error', reject);
      }),
  },
];

// Calendar days from today to the day it expires (UTC): 0 on the day itself.
const daysUntil = (expires: Date, now: Date) =>
  Math.round((Date.UTC(expires.getUTCFullYear(), expires.getUTCMonth(), expires.getUTCDate()) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / DAY);

// The step a date is at ("2027-03-01:7"), or null while it's further off.
export function step(expires: Date, now = new Date()): string | null {
  const days = daysUntil(expires, now);
  if (days > STEPS[0]) return null;
  const at = days < 0 ? -1 : STEPS.filter((s) => days <= s).pop()!;
  return `${expires.toISOString().slice(0, 10)}:${at}`;
}

export function warning(check: Pick<Check, 'what' | 'fix'>, expires: Date, now = new Date()) {
  const days = daysUntil(expires, now);
  const date = expires.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const when = days < 0 ? `expired on ${date}` : days === 0 ? `expires today (${date})` : `expires in ${days} day${days === 1 ? '' : 's'} (${date})`;
  return `${days < 7 ? '⚠️' : '⏰'} **${check.what} ${when}**\n-# ${check.fix}`;
}

export async function healthDaily(now = new Date()) {
  const channel = process.env.DISCORD_ADMIN_CHANNEL_ID;
  if (!channel) return;
  const sent = await store.getHealthSent();
  const post = (content: string) =>
    discord(`/channels/${channel}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    });
  let changed = false;
  for (const check of CHECKS) {
    let mark: string | null;
    let message = '';
    try {
      const expires = await check.expires();
      mark = expires && step(expires, now);
      if (mark) message = warning(check, expires!, now);
    } catch (err) {
      mark = `problem:${(err as Error).message}`;
      message = `⚠️ **Couldn't check when ${check.what.replace(/^The /, 'the ')} expires**\n-# ${(err as Error).message}. ${check.fix}`;
    }
    if (mark === (sent[check.key] ?? null)) continue;
    if (mark) await post(message);
    if (mark) sent[check.key] = mark;
    else delete sent[check.key];
    changed = true;
  }
  if (changed) await store.setHealthSent(sent);
}
