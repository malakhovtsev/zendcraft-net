import { createHash } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GameServerConfig } from '../config';

// /modern setup: what a configurable server (Modern) runs. Everything is
// resolved and pinned here, when an admin asks, so a wake only downloads
// exact files and checks them:
//   - Minecraft: Mojang's server jar for a release, with its SHA-1
//   - Fabric (optional): its server launcher for that release, SHA-256
//     computed here (Fabric publishes none)
//   - mods (optional, Fabric only): from Modrinth by slug, newest build for
//     that release and Fabric, with Modrinth's SHA-512; required
//     dependencies come along
// It's saved as <id>/setup.json next to the backups; the agent applies it
// before Minecraft starts. Versions only go up: Minecraft upgrades a world
// but can't load one from a newer version.

const MOJANG = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FABRIC = 'https://meta.fabricmc.net/v2';
const MODRINTH = 'https://api.modrinth.com/v2';
const UA = { 'User-Agent': 'zendcraft-discord (https://zendcraft.net)' };
// What Ubuntu 26.04 (the servers' image) packages. Older Minecraft needs
// Java 8, which it doesn't.
const JAVA = [17, 21, 25];
const MAX_MODS = 30;
export const SLUG = /^[a-z0-9_-]{1,64}$/;

export interface Mod {
  slug: string;
  title: string;
  version: string;
  file: string;
  url: string;
  sha512: string;
  clientToo?: boolean; // players need it too
  added?: string; // yyyy-mm-dd it first appeared in this server's setup (status message: "new")
}

// Where and on what it runs: a Hetzner type per place and size. Germany's
// shared-CPU types aren't sold in the US, whose are pricier.
export const MACHINES = {
  eu: { place: 'Germany', location: 'fsn1', types: { 4: 'cx23', 8: 'cx33' }, perHour: { 4: 0.0104, 8: 0.016 } },
  us: { place: 'US East', location: 'ash', types: { 4: 'cpx21', 8: 'cpx31' }, perHour: { 4: 0.0601, 8: 0.1178 } },
} as const;
export type Region = keyof typeof MACHINES;
export type MemoryGb = 4 | 8;
// Minecraft's share, leaving the rest to the system
const HEAP = { 4: { min: '1G', max: '3G' }, 8: { min: '2G', max: '6G' } } as const;
// servers.json's (Modern: Germany, 8 GB), for a setup that names none
const DEFAULT_MACHINE = { region: 'eu', memoryGb: 8 } as const;

export interface Machine {
  region: Region;
  memoryGb: MemoryGb;
  location: string; // Hetzner's
  type: string;
  memory: { min: string; max: string }; // Java's heap
}

export function machine(region: Region, memoryGb: MemoryGb): Machine {
  const m = MACHINES[region];
  return { region, memoryGb, location: m.location, type: m.types[memoryGb], memory: HEAP[memoryGb] };
}

export interface Setup {
  id: string; // changes whenever the software does; the agent compares it
  minecraft: string;
  java: number;
  server: { url: string; sha1: string };
  fabric?: { loader: string; url: string; sha256: string };
  mods: Mod[];
  machine?: Machine; // read by the wake workflow; servers.json's when absent
  setAt: string;
  setBy?: string; // Discord user id
}

const s3 = new S3Client({});
const bucket = () => process.env.BACKUP_BUCKET || '';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return (await res.json()) as T;
}

export async function currentSetup(server: GameServerConfig): Promise<Setup | null> {
  try {
    const o = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: `${server.id}/setup.json` }));
    return JSON.parse(await o.Body!.transformToString()) as Setup;
  } catch (err) {
    if ((err as Error).name === 'NoSuchKey') return null;
    throw err;
  }
}

// The version the server last reported running (it publishes it for the site).
export async function runningVersion(server: GameServerConfig): Promise<string | undefined> {
  try {
    const info = await getJson<{ version?: string }>(`https://zendcraft.net/info/${server.id}.json`);
    return info.version;
  } catch {
    return undefined;
  }
}

interface Manifest {
  versions: { id: string; type: string; url: string; releaseTime: string }[];
}

// Releases, newest first, as Mojang lists them.
async function releases() {
  return (await getJson<Manifest>(MOJANG)).versions.filter((v) => v.type === 'release');
}

interface ModrinthProject {
  id: string;
  slug: string;
  title: string;
  project_type: string;
  server_side: string;
  client_side: string;
}
interface ModrinthVersion {
  version_number: string;
  version_type: string;
  files: { url: string; filename: string; primary: boolean; hashes: { sha512: string } }[];
  dependencies: { project_id: string | null; dependency_type: string }[];
}

// A mod, and what it requires, for this release on Fabric.
async function resolveMod(idOrSlug: string, minecraft: string, into: Map<string, Mod>, problems: string[]) {
  const project = await getJson<ModrinthProject>(`${MODRINTH}/project/${encodeURIComponent(idOrSlug)}`).catch(() => null);
  if (!project) return problems.push(`\`${idOrSlug}\` isn't on Modrinth`);
  if (into.has(project.slug)) return;
  if (project.project_type !== 'mod') return problems.push(`\`${project.slug}\` isn't a mod`);
  if (project.server_side === 'unsupported') return problems.push(`\`${project.slug}\` only works on players' side`);
  const query = `loaders=${encodeURIComponent('["fabric"]')}&game_versions=${encodeURIComponent(JSON.stringify([minecraft]))}`;
  const versions = await getJson<ModrinthVersion[]>(`${MODRINTH}/project/${project.id}/version?${query}`);
  const pick = versions.find((v) => v.version_type === 'release') ?? versions[0];
  const file = pick?.files.find((f) => f.primary) ?? pick?.files[0];
  if (!pick || !file) return problems.push(`\`${project.slug}\` has no Fabric build for ${minecraft}`);
  if (into.size >= MAX_MODS) return problems.push(`more than ${MAX_MODS} mods`);
  into.set(project.slug, {
    slug: project.slug,
    title: project.title,
    version: pick.version_number,
    file: file.filename,
    url: file.url,
    sha512: file.hashes.sha512,
    ...(project.client_side === 'required' && { clientToo: true }),
  });
  for (const dep of pick.dependencies) {
    if (dep.dependency_type === 'required' && dep.project_id) await resolveMod(dep.project_id, minecraft, into, problems);
  }
}

async function sha256Of(url: string) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
}

export interface SetupRequest {
  version?: string; // empty: keep (or the running version)
  loader?: 'vanilla' | 'fabric';
  mods?: string[]; // slugs; [] clears; undefined keeps
  region?: Region;
  memoryGb?: MemoryGb;
  by?: string;
}

// Works out the new setup, or why not. Saves nothing.
export async function resolveSetup(
  server: GameServerConfig,
  current: Setup | null,
  running: string | undefined,
  req: SetupRequest,
): Promise<{ setup: Setup } | { problem: string }> {
  const moved = req.region || req.memoryGb;
  const where = moved
    ? machine(
        req.region ?? current?.machine?.region ?? DEFAULT_MACHINE.region,
        req.memoryGb ?? current?.machine?.memoryGb ?? DEFAULT_MACHINE.memoryGb,
      )
    : current?.machine;
  const stamp = { setAt: new Date().toISOString(), ...(req.by && { setBy: req.by }) };
  // Only moving: the software stays exactly as it is (nothing re-downloaded).
  if (current && !req.version && !req.loader && !req.mods) {
    return { setup: { ...current, ...(where && { machine: where }), ...stamp } };
  }

  const all = await releases();
  const now = current?.minecraft ?? running;
  const minecraft = req.version || now;
  const target = all.find((v) => v.id === minecraft);
  if (!target) return { problem: `\`${minecraft}\` isn't a Minecraft release.` };
  // The list is newest first, so a lower index is newer.
  const nowIndex = all.findIndex((v) => v.id === now);
  if (nowIndex >= 0 && all.indexOf(target) > nowIndex) {
    return { problem: `${server.label} runs ${now}; a world can't go back to ${minecraft}. Only \`/${server.slug} reset\` can.` };
  }

  const detail = await getJson<{ javaVersion?: { majorVersion: number }; downloads: { server?: { url: string; sha1: string } } }>(target.url);
  if (!detail.downloads.server) return { problem: `${minecraft} has no server download.` };
  const needs = detail.javaVersion?.majorVersion ?? 8;
  const java = JAVA.find((j) => j >= needs);
  if (!java || needs < 16) return { problem: `${minecraft} needs Java ${needs}, which the servers don't have.` };

  // Kept mods are re-resolved for the version (a dependency may change too).
  const slugs = req.mods ?? current?.mods.map((m) => m.slug) ?? [];
  const loader = req.loader ?? (current?.fabric || slugs.length ? 'fabric' : 'vanilla');
  if (loader === 'vanilla' && slugs.length) return { problem: 'Mods need Fabric: add `loader:fabric`.' };

  let fabric: Setup['fabric'];
  if (loader === 'fabric') {
    const loaders = await getJson<{ loader: { version: string; stable: boolean } }[]>(`${FABRIC}/versions/loader/${minecraft}`).catch(() => []);
    const installers = await getJson<{ version: string; stable: boolean }[]>(`${FABRIC}/versions/installer`);
    const l = loaders.find((x) => x.loader.stable) ?? loaders[0];
    const i = installers.find((x) => x.stable) ?? installers[0];
    if (!l || !i) return { problem: `Fabric doesn't support ${minecraft} yet.` };
    const url = `${FABRIC}/versions/loader/${minecraft}/${l.loader.version}/${i.version}/server/jar`;
    fabric = { loader: l.loader.version, url, sha256: await sha256Of(url) };
  }

  const mods = new Map<string, Mod>();
  const problems: string[] = [];
  for (const slug of slugs) await resolveMod(slug, minecraft!, mods, problems);
  if (problems.length) return { problem: `Not saved: ${problems.join('; ')}.` };
  // A mod already in the setup keeps its date (none for those from before
  // dates were kept); a new one is new from today.
  const before = new Map(current?.mods.map((m) => [m.slug, m.added]) ?? []);
  const today = new Date().toISOString().slice(0, 10);
  for (const m of mods.values()) {
    const added = before.has(m.slug) ? before.get(m.slug) : today;
    if (added) m.added = added;
  }

  const body = {
    minecraft: minecraft!,
    java,
    server: { url: detail.downloads.server.url, sha1: detail.downloads.server.sha1 },
    ...(fabric && { fabric }),
    mods: [...mods.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
  };
  const id = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);
  return { setup: { id, ...body, ...(where && { machine: where }), ...stamp } };
}

export async function saveSetup(server: GameServerConfig, setup: Setup) {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: `${server.id}/setup.json`,
      Body: JSON.stringify(setup, null, 1),
      ContentType: 'application/json',
    }),
  );
}

// One short reply: what the next wake runs.
export function describe(server: GameServerConfig, s: Setup | null, running?: string) {
  if (!s) return `**${server.label}** runs ${running ?? 'its first setup'}, vanilla, no mods.`;
  const parts = [`Java ${s.minecraft}`, s.fabric ? `Fabric ${s.fabric.loader}` : 'vanilla'];
  if (s.mods.length) parts.push(`${s.mods.length} mod${s.mods.length === 1 ? '' : 's'}`);
  if (s.machine) parts.push(`${MACHINES[s.machine.region].place} ${s.machine.memoryGb} GB`);
  const lines = [`**${server.label}**: ${parts.join(' · ')}`];
  if (s.mods.length) lines.push(s.mods.map((m) => `${m.title} ${m.version}`).join(', '));
  const clientToo = s.mods.filter((m) => m.clientToo).map((m) => m.title);
  if (clientToo.length) lines.push(`-# Players need these too: ${clientToo.join(', ')}`);
  if (s.machine) lines.push(`-# $${MACHINES[s.machine.region].perHour[s.machine.memoryGb]} an hour while up`);
  if (running && running !== s.minecraft) lines.push(`-# Running ${running} until the next wake`);
  return lines.join('\n');
}
