import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GameServerConfig } from '../config';
import { ModEntry, TITLE, updatePanel } from './panel';
import { runningVersion, SLUG } from './setup';

// /recommend add|remove|list: the optional client mods for a server, the ones
// that make the game look or run better. One static file in the site's
// bucket, info/recommended-mods.json ({ "<server slug>": [{ title, slug,
// added }] }), read live by the server pages, the mods pages and the status
// messages, so a change needs no deploy.

const KEY = 'info/recommended-mods.json';
const MODRINTH = 'https://api.modrinth.com/v2';
const UA = { 'User-Agent': 'zendcraft-discord (https://zendcraft.net)' };
export const MAX_RECOMMENDED = 25;

type Lists = Record<string, ModEntry[]>;

const s3 = new S3Client({});
const bucket = () => process.env.SITE_BUCKET || '';

export async function readLists(): Promise<Lists> {
  try {
    const o = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: KEY }));
    const parsed = JSON.parse(await o.Body!.transformToString());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Lists) : {};
  } catch (err) {
    if ((err as Error).name === 'NoSuchKey') return {};
    throw err;
  }
}

async function saveLists(lists: Lists) {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: KEY,
      Body: JSON.stringify(lists, null, 2) + '\n',
      ContentType: 'application/json',
      CacheControl: 'max-age=60', // like the servers' info files
    }),
  );
}

interface Project {
  id: string;
  slug: string;
  title: string;
  project_type: string;
  client_side: string;
}

async function modrinth<T>(path: string): Promise<T | null> {
  const res = await fetch(`${MODRINTH}${path}`, { headers: UA, signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Modrinth answered ${res.status}`);
  return (await res.json()) as T;
}

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const listed = (mods: ModEntry[]) => (mods.length ? mods.map((m) => `• ${m.title}`).join('\n') : 'None: the pages hide the list.');
const sameMod = (m: ModEntry, wanted: string) => m.slug === wanted.toLowerCase() || m.title.toLowerCase() === wanted.toLowerCase();

export async function recommendCommand(sub: string, server: GameServerConfig, rawMod: string, now = Date.now()): Promise<string> {
  if (!bucket()) return "**Can't change it here**\n-# The bot has no site bucket set.";
  const lists = await readLists();
  const mods = lists[server.slug] ?? [];
  const wanted = rawMod.trim();

  if (sub === 'add') {
    const slug = wanted.toLowerCase();
    if (!SLUG.test(slug)) return "**That isn't a Modrinth slug**\n-# The end of the mod's Modrinth link, e.g. sodium";
    const already = mods.find((m) => m.slug === slug);
    if (already) return `**${already.title} is already listed**`;
    if (mods.length >= MAX_RECOMMENDED) return `**The list is full** (${MAX_RECOMMENDED})\n-# Remove one first.`;
    const project = await modrinth<Project>(`/project/${encodeURIComponent(slug)}`);
    if (!project) return `**${slug} isn't on Modrinth**`;
    if (project.project_type !== 'mod') return `**${project.title} isn't a mod**`;
    if (!TITLE.test(project.title)) return `**${project.slug}'s name has characters the status message can't show**`;
    if (project.client_side === 'unsupported') return `**${project.title} only runs on servers**\n-# Server mods go in \`/${server.slug} setup\`.`;
    const existing = mods.find((m) => m.slug === project.slug);
    if (existing) return `**${existing.title} is already listed**`;
    // Players run Fabric clients (Prism), on the version the server runs.
    const version = await runningVersion(server);
    if (version) {
      const query = `loaders=${encodeURIComponent('["fabric"]')}&game_versions=${encodeURIComponent(JSON.stringify([version]))}`;
      const builds = (await modrinth<unknown[]>(`/project/${project.id}/version?${query}`)) ?? [];
      if (!builds.length) return `**${project.title} has no Fabric build for ${version}**`;
    }
    const next = [...mods, { title: project.title, slug: project.slug, added: today(now) }].sort((a, b) => a.title.localeCompare(b.title));
    await saveLists({ ...lists, [server.slug]: next });
    await updatePanel(server, {}, next);
    return `✅ **Added ${project.title}**\n-# ${next.length} optional on ${server.label}${version ? '' : " · couldn't check the version"}.`;
  }

  if (sub === 'remove') {
    const gone = mods.find((m) => sameMod(m, wanted));
    if (!gone) return `**${wanted || 'That'} isn't listed**\n${listed(mods)}`;
    const next = mods.filter((m) => m !== gone);
    const { [server.slug]: _, ...others } = lists;
    await saveLists(next.length ? { ...lists, [server.slug]: next } : others);
    await updatePanel(server, {}, next);
    return `✅ **Removed ${gone.title}**\n-# ${next.length ? `${next.length} optional left on ${server.label}.` : 'None left: the pages hide the list.'}`;
  }

  return `**${server.label}: optional mods**\n${listed(mods)}`;
}
