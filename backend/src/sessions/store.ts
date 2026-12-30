import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { sessions as config } from '../config';
import { Death, OnlinePlayer, PlayerStats, Session } from './types';

// One table, keyed per game server:
//   pk SERVER#java-1.5.2   sk ONLINE#<player>                  who's on now
//   pk SERVER#java-1.5.2   sk SESSION#<start>#<player>         finished sessions
//   pk SERVER#java-1.5.2   sk DEATH#<at>#<player>              deaths (since 2026-12)
//   pk SERVER#java-creative sk STATS#<player>                  Minecraft's own stats (1.7+)
//   pk SERVER#java-1.5.2   sk PANEL                            the Discord wake panel
//   pk SERVER#java-modern  sk BILL#<machine id>                one machine's billed hours (once)
//   pk SERVER#java-modern  sk SPEND#2026-12                    hours and dollars that month
//   pk CONFIG              sk BUDGET                           the monthly wake budget
//   pk CONFIG              sk REALM                            the Bedrock Realm's paid-until date
//   pk CONFIG              sk HEALTH                           expiry warnings already posted
// A session's key is its start time and player, so writing it twice (a
// replayed event, a re-run import) changes nothing.

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const pk = (server: string) => `SERVER#${server}`;

export function sessionItem(server: string, s: Session) {
  return { pk: pk(server), sk: `SESSION#${s.start}#${s.player}`, ...s };
}

async function queryAll(server: string, prefix: string) {
  const items: Record<string, unknown>[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page = await db.send(
      new QueryCommand({
        TableName: config.table,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': pk(server), ':prefix': prefix },
        ExclusiveStartKey: start,
      }),
    );
    items.push(...(page.Items ?? []));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

export async function listOnline(server: string): Promise<OnlinePlayer[]> {
  return (await queryAll(server, 'ONLINE#')).map((i) => ({ player: i.player as string, since: i.since as string }));
}

export async function listSessions(server: string): Promise<Session[]> {
  return (await queryAll(server, 'SESSION#')).map(({ pk: _pk, sk: _sk, ...s }) => s as unknown as Session);
}

export async function listDeaths(server: string): Promise<Death[]> {
  return (await queryAll(server, 'DEATH#')).map((i) => ({ player: i.player, at: i.at, cause: i.cause }) as Death);
}

// Keyed by time and player, so a replayed event writes the same item.
export async function recordDeath(server: string, d: Death) {
  await db.send(new PutCommand({ TableName: config.table, Item: { pk: pk(server), sk: `DEATH#${d.at}#${d.player}`, ...d } }));
}

export interface StoredStats extends PlayerStats {
  player: string;
  at: string;
}

export async function listStats(server: string): Promise<StoredStats[]> {
  return (await queryAll(server, 'STATS#')).map(({ pk: _pk, sk: _sk, ...s }) => s as unknown as StoredStats);
}

// All-time totals, so the latest report simply replaces the last.
export async function putStats(server: string, player: string, at: string, stats: PlayerStats) {
  await db.send(
    new PutCommand({ TableName: config.table, Item: { pk: pk(server), sk: `STATS#${player}`, player, at, ...stats } }),
  );
}

export async function markOnline(server: string, player: string, since: string) {
  await db.send(
    new PutCommand({ TableName: config.table, Item: { pk: pk(server), sk: `ONLINE#${player}`, player, since } }),
  );
}

// Records the session and takes the player off the online list in one step;
// does nothing if someone else closed it first.
export async function closeSession(server: string, session: Session) {
  try {
    await db.send(
      new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: config.table, Item: sessionItem(server, session) } },
          {
            Delete: {
              TableName: config.table,
              Key: { pk: pk(server), sk: `ONLINE#${session.player}` },
              ConditionExpression: 'since = :since',
              ExpressionAttributeValues: { ':since': session.start },
            },
          },
        ],
      }),
    );
  } catch (err) {
    if ((err as Error).name !== 'TransactionCanceledException') throw err;
  }
}

export async function removeOnline(server: string, player: string) {
  await db.send(new DeleteCommand({ TableName: config.table, Key: { pk: pk(server), sk: `ONLINE#${player}` } }));
}

// For the one-off import: plain batch writes, 25 at a time.
export async function putSessions(server: string, list: Session[]) {
  for (let i = 0; i < list.length; i += 25) {
    let pending: Record<string, unknown>[] | undefined = list
      .slice(i, i + 25)
      .map((s) => ({ PutRequest: { Item: sessionItem(server, s) } }));
    while (pending?.length) {
      const result = await db.send(new BatchWriteCommand({ RequestItems: { [config.table]: pending } }));
      pending = result.UnprocessedItems?.[config.table] as Record<string, unknown>[] | undefined;
    }
  }
}

// The Discord wake panel: its message, the state it shows, and who last woke
// the server (a Discord user id).
export interface PanelRecord {
  messageId?: string;
  state?: 'asleep' | 'waking' | 'up' | 'failed';
  wokeBy?: string;
  wokeAt?: string;
  sleptAt?: string; // when it last went to sleep (its "stop" event): "last online"
  upAt?: string; // when Minecraft last came up (its "up" event)
  sleepsAt?: string; // the agent's own "sleeps at" while empty; '' when it gave none
  emptySince?: string; // up with nobody on since then ("sleeps in 16 minutes"); '' while someone is
}

// Sets the given fields and returns the whole record; with `unlessWaking`,
// returns null instead (changing nothing) if it says waking: checked and
// written in one step, so a press in between can't be undone.
export async function updatePanel(server: string, change: PanelRecord, unlessWaking = false): Promise<PanelRecord | null> {
  const entries = Object.entries(change).filter(([, v]) => v !== undefined);
  if (!entries.length) {
    const r = await db.send(
      new QueryCommand({
        TableName: config.table,
        KeyConditionExpression: 'pk = :pk AND sk = :sk',
        ExpressionAttributeValues: { ':pk': pk(server), ':sk': 'PANEL' },
      }),
    );
    return (r.Items?.[0] as PanelRecord) ?? {};
  }
  const names = Object.fromEntries(entries.map(([k]) => [`#${k}`, k]));
  const values: Record<string, unknown> = Object.fromEntries(entries.map(([k, v]) => [`:${k}`, v]));
  if (unlessWaking) {
    names['#st'] = 'state';
    values[':waking'] = 'waking';
  }
  try {
    const r = await db.send(
      new UpdateCommand({
        TableName: config.table,
        Key: { pk: pk(server), sk: 'PANEL' },
        UpdateExpression: 'SET ' + entries.map(([k]) => `#${k} = :${k}`).join(', '),
        ...(unlessWaking && { ConditionExpression: 'attribute_not_exists(#st) OR #st <> :waking' }),
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: 'ALL_NEW',
      }),
    );
    return (r.Attributes as PanelRecord) ?? {};
  } catch (err) {
    if (unlessWaking && (err as Error).name === 'ConditionalCheckFailedException') return null;
    throw err;
  }
}

// --- what the machines cost (the monthly wake budget) ---

// Adds one machine's billed hours to its month, once: a resent report for
// the same machine changes nothing.
export async function recordBilling(server: string, machine: string, hours: number, cost: number, at: string) {
  try {
    await db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: config.table,
              Item: { pk: pk(server), sk: `BILL#${machine}`, hours, cost, at },
              ConditionExpression: 'attribute_not_exists(sk)',
            },
          },
          {
            Update: {
              TableName: config.table,
              Key: { pk: pk(server), sk: `SPEND#${at.slice(0, 7)}` },
              UpdateExpression: 'ADD hours :h, cost :c',
              ExpressionAttributeValues: { ':h': hours, ':c': cost },
            },
          },
        ],
      }),
    );
  } catch (err) {
    if ((err as Error).name !== 'TransactionCanceledException') throw err;
  }
}

export async function monthSpend(server: string, month: string): Promise<{ hours: number; cost: number }> {
  const r = await db.send(
    new QueryCommand({
      TableName: config.table,
      KeyConditionExpression: 'pk = :pk AND sk = :sk',
      ExpressionAttributeValues: { ':pk': pk(server), ':sk': `SPEND#${month}` },
    }),
  );
  const item = r.Items?.[0];
  return { hours: Number(item?.hours ?? 0), cost: Number(item?.cost ?? 0) };
}

export async function getBudget(): Promise<number | undefined> {
  const r = await db.send(
    new QueryCommand({
      TableName: config.table,
      KeyConditionExpression: 'pk = :pk AND sk = :sk',
      ExpressionAttributeValues: { ':pk': 'CONFIG', ':sk': 'BUDGET' },
    }),
  );
  const v = r.Items?.[0]?.monthlyUsd;
  return v === undefined ? undefined : Number(v);
}

export async function setBudget(monthlyUsd: number) {
  await db.send(
    new UpdateCommand({
      TableName: config.table,
      Key: { pk: 'CONFIG', sk: 'BUDGET' },
      UpdateExpression: 'SET monthlyUsd = :v',
      ExpressionAttributeValues: { ':v': monthlyUsd },
    }),
  );
}

// The Bedrock Realm, kept by hand from Discord: Microsoft's Realms API would
// need an account signed in, so the date comes from the admin who pays.
export interface RealmRecord {
  until?: string; // paid until (yyyy-mm-dd, inclusive)
  reminder?: boolean; // remind before it runs out (on unless turned off)
  remindedFor?: string; // the date already reminded about
  panelMessageId?: string; // the admin panel in its hidden channel
  inviteLink?: string; // https://realms.gg/<code>, for the Join button
  statusMessageId?: string; // the public status message in the Bedrock channel
  settings?: Record<string, string>; // Achievements, Difficulty… as the site lists them
  addons?: string[]; // Marketplace add-ons, as /addon lists them
}

export async function getRealm(): Promise<RealmRecord> {
  const r = await db.send(
    new QueryCommand({
      TableName: config.table,
      KeyConditionExpression: 'pk = :pk AND sk = :sk',
      ExpressionAttributeValues: { ':pk': 'CONFIG', ':sk': 'REALM' },
    }),
  );
  const { until, reminder, remindedFor, panelMessageId, inviteLink, statusMessageId, settings, addons } = (r.Items?.[0] ?? {}) as RealmRecord;
  return { until, reminder, remindedFor, panelMessageId, inviteLink, statusMessageId, settings, addons };
}

// Sets the given fields; null removes one. Names go through #placeholders,
// since some (until) are DynamoDB reserved words.
export async function setRealm(changes: { [K in keyof RealmRecord]?: RealmRecord[K] | null }) {
  const set: string[] = [];
  const remove: string[] = [];
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    names[`#${key}`] = key;
    if (value === null) remove.push(`#${key}`);
    else {
      set.push(`#${key} = :${key}`);
      values[`:${key}`] = value;
    }
  }
  if (!set.length && !remove.length) return;
  await db.send(
    new UpdateCommand({
      TableName: config.table,
      Key: { pk: 'CONFIG', sk: 'REALM' },
      UpdateExpression: [set.length && `SET ${set.join(', ')}`, remove.length && `REMOVE ${remove.join(', ')}`]
        .filter(Boolean)
        .join(' '),
      ExpressionAttributeNames: names,
      ...(set.length ? { ExpressionAttributeValues: values } : {}),
    }),
  );
}

// Which expiry warnings the daily health check already posted, so each goes
// out once: check name → what was sent ("2027-03-01:7", or a problem).
export async function getHealthSent(): Promise<Record<string, string>> {
  const r = await db.send(
    new QueryCommand({
      TableName: config.table,
      KeyConditionExpression: 'pk = :pk AND sk = :sk',
      ExpressionAttributeValues: { ':pk': 'CONFIG', ':sk': 'HEALTH' },
    }),
  );
  return ((r.Items?.[0]?.sent as Record<string, string>) ?? {});
}

export async function setHealthSent(sent: Record<string, string>) {
  await db.send(new PutCommand({ TableName: config.table, Item: { pk: 'CONFIG', sk: 'HEALTH', sent } }));
}
