import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GameServerConfig } from '../config';
import { ModEntry, TITLE, updatePanel } from './panel';
import { runningVersion, SLUG } from './setup';

// /recommend add|remove|list: the optional client mods (and resource packs)
// for a server, the ones that make the game look or run better. One static file in the site's
// bucket, info/recommended-mods.json ({ "<server slug>": [{ title, slug,
// added, type? }] }), read live by the server pages, the mods pages and the status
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

interface Version {
  version_type: string;
  dependencies: { project_id: string | null; dependency_type: string }[];
}

async function modrinth<T>(path: string): Promise<T | null> {
  const res = await fetch(`${MODRINTH}${path}`, { headers: UA, signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Modrinth answered ${res.status}`);
  return (await res.json()) as T;
}

// A mod or resource pack players can add, and the mods it requires. Players
// run Fabric clients (Prism) on the version the server runs; a resource pack
// only has to support that version.
async function resolve(
  idOrSlug: string,
  version: string | undefined,
  have: Set<string>, // already listed
  into: Map<string, ModEntry>,
  problems: string[],
  added: string,
) {
  const project = await modrinth<Project>(`/project/${encodeURIComponent(idOrSlug)}`);
  if (!project) return problems.push(`${idOrSlug} isn't on Modrinth`);
  if (have.has(project.slug) || into.has(project.slug)) return;
  const pack = project.project_type === 'resourcepack';
  if (!pack && project.project_type !== 'mod') return problems.push(`${project.title} isn't a mod or resource pack`);
  // "[EMF] Entity Model Features" → "Entity Model Features" (brackets could make links)
  const title = project.title.replace(/^\[[^\]]{1,12}\]\s*/, '');
  if (!TITLE.test(title)) return problems.push(`${project.slug}'s name has characters the status message can't show`);
  if (project.client_side === 'unsupported') return problems.push(`${title} only runs on servers (server mods go in \`setup\`)`);
  const query = [
    `loaders=${encodeURIComponent(JSON.stringify([pack ? 'minecraft' : 'fabric']))}`,
    ...(version ? [`game_versions=${encodeURIComponent(JSON.stringify([version]))}`] : []),
  ].join('&');
  const builds = (await modrinth<Version[]>(`/project/${project.id}/version?${query}`)) ?? [];
  const pick = builds.find((b) => b.version_type === 'release') ?? builds[0];
  if (!pick) return problems.push(`${title} has no ${pack ? '' : 'Fabric '}build for ${version ?? 'this server'}`);
  into.set(project.slug, { title, slug: project.slug, added, ...(pack && { type: 'resourcepack' as const }) });
  for (const dep of pick.dependencies) {
    if (dep.dependency_type === 'required' && dep.project_id) await resolve(dep.project_id, version, have, into, problems, added);
  }
}

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const listed = (mods: ModEntry[]) => (mods.length ? mods.map((m) => `• ${m.title}${m.type === 'resourcepack' ? ' (resource pack)' : ''}`).join('\n') : 'None: the pages hide the list.');
const sameMod = (m: ModEntry, wanted: string) => m.slug === wanted.toLowerCase() || m.title.toLowerCase() === wanted.toLowerCase();

export async function recommendCommand(sub: string, server: GameServerConfig, rawMod: string, now = Date.now()): Promise<string> {
  if (!bucket()) return "**Can't change it here**\n-# The bot has no site bucket set.";
  const lists = await readLists();
  const mods = lists[server.slug] ?? [];
  const wanted = rawMod.trim();

  if (sub === 'add') {
    // Several at once, comma-separated: a resource pack and the mods it needs
    const slugs = [...new Set(wanted.toLowerCase().split(/[\s,]+/).filter(Boolean))];
    if (!slugs.length || !slugs.every((s) => SLUG.test(s))) {
      return "**That isn't a Modrinth slug**\n-# The end of its Modrinth link, e.g. sodium; several with commas";
    }
    const listedSlugs = new Set(mods.flatMap((m) => (m.slug ? [m.slug] : [])));
    const fresh = slugs.filter((s) => !listedSlugs.has(s));
    if (!fresh.length) return `**${slugs.length === 1 ? `${mods.find((m) => m.slug === slugs[0])!.title} is` : 'They are'} already listed**`;
    const version = await runningVersion(server);
    const found = new Map<string, ModEntry>();
    const problems: string[] = [];
    for (const slug of fresh) await resolve(slug, version, listedSlugs, found, problems, today(now));
    if (problems.length) return `**Nothing added**\n${problems.map((p) => `• ${p}`).join('\n')}`;
    if (!found.size) return '**Already listed**';
    if (mods.length + found.size > MAX_RECOMMENDED) return `**That would pass ${MAX_RECOMMENDED}**\n-# Remove some first.`;
    const next = [...mods, ...found.values()].sort((a, b) => a.title.localeCompare(b.title));
    await saveLists({ ...lists, [server.slug]: next });
    await updatePanel(server, {}, next);
    const names = [...found.values()].map((m) => m.title).join(', ');
    return `✅ **Added ${names}**\n-# ${next.length} optional on ${server.label}${version ? '' : " · couldn't check the version"}.`;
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
