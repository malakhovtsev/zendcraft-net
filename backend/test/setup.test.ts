import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    send = vi.fn();
  },
  GetObjectCommand: class {},
  PutObjectCommand: class {},
}));

const { resolveSetup, describe: describeSetup } = await import('../src/discord/setup');
const server = { id: 'java-modern', slug: 'modern', label: 'Modern' } as never;

// Just enough of Mojang, Fabric and Modrinth.
const responses: Record<string, unknown> = {
  'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json': {
    versions: [
      { id: '26.5', type: 'release', url: 'https://meta/26.5.json' },
      { id: '26.5-pre1', type: 'snapshot', url: 'https://meta/pre.json' },
      { id: '26.4.1', type: 'release', url: 'https://meta/26.4.1.json' },
      { id: '1.12.2', type: 'release', url: 'https://meta/1.12.2.json' },
    ],
  },
  'https://meta/26.5.json': { javaVersion: { majorVersion: 25 }, downloads: { server: { url: 'https://piston-data.mojang.com/s', sha1: 'aa' } } },
  'https://meta/26.4.1.json': { javaVersion: { majorVersion: 25 }, downloads: { server: { url: 'https://piston-data.mojang.com/t', sha1: 'bb' } } },
  'https://meta/1.12.2.json': { javaVersion: { majorVersion: 8 }, downloads: { server: { url: 'https://piston-data.mojang.com/u', sha1: 'cc' } } },
  'https://meta.fabricmc.net/v2/versions/loader/26.5': [{ loader: { version: '0.20.1', stable: true } }],
  'https://meta.fabricmc.net/v2/versions/installer': [{ version: '1.1.0', stable: true }],
  'https://meta.fabricmc.net/v2/versions/loader/26.5/0.20.1/1.1.0/server/jar': 'launcher-bytes',
  'https://api.modrinth.com/v2/project/worldedit': { id: 'WE', slug: 'worldedit', title: 'WorldEdit', project_type: 'mod', server_side: 'required', client_side: 'optional' },
  'https://api.modrinth.com/v2/project/fapi': { id: 'FAPI', slug: 'fabric-api', title: 'Fabric API', project_type: 'mod', server_side: 'required', client_side: 'required' },
  'https://api.modrinth.com/v2/project/sodium': { id: 'SOD', slug: 'sodium', title: 'Sodium', project_type: 'mod', server_side: 'unsupported', client_side: 'required' },
  WE: [{ version_number: '7.4', version_type: 'release', files: [{ url: 'https://cdn.modrinth.com/we.jar', filename: 'we.jar', primary: true, hashes: { sha512: 'w' } }], dependencies: [{ project_id: 'fapi', dependency_type: 'required' }] }],
  FAPI: [{ version_number: '0.1', version_type: 'release', files: [{ url: 'https://cdn.modrinth.com/fapi.jar', filename: 'fapi.jar', primary: true, hashes: { sha512: 'f' } }], dependencies: [] }],
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    const versions = url.match(/\/project\/(\w+)\/version\?/);
    const body = versions ? responses[versions[1]] : responses[url];
    if (body === undefined) return new Response('not found', { status: 404 });
    return typeof body === 'string' ? new Response(body) : Response.json(body);
  });
});

describe('/modern setup', () => {
  it('goes up to a newer release, with Fabric, a mod and what it requires', async () => {
    const r = await resolveSetup(server, null, '26.4.1', { version: '26.5', loader: 'fabric', mods: ['worldedit'] });
    if ('problem' in r) throw new Error(r.problem);
    expect(r.setup.minecraft).toBe('26.5');
    expect(r.setup.java).toBe(25);
    expect(r.setup.fabric?.loader).toBe('0.20.1');
    expect(r.setup.mods.map((m) => m.slug)).toEqual(['fabric-api', 'worldedit']);
    expect(r.setup.mods.find((m) => m.slug === 'fabric-api')?.clientToo).toBe(true);
    expect(describeSetup(server, r.setup, '26.4.1')).toBe(
      '**Modern**: Java 26.5 · Fabric 0.20.1 · 2 mods\nFabric API 0.1, WorldEdit 7.4\n-# Players need these too: Fabric API\n-# Running 26.4.1 until the next wake',
    );
  });

  it('dates mods as they first appear, keeping the date of those already there', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-15T12:00:00Z'));
    try {
      const first = await resolveSetup(server, null, '26.4.1', { version: '26.5', loader: 'fabric', mods: ['worldedit'] });
      if ('problem' in first) throw new Error(first.problem);
      expect(first.setup.mods.map((m) => m.added)).toEqual(['2027-01-15', '2027-01-15']);
      // An older setup, from before dates were kept: its mods stay undated
      const old = { ...first.setup, mods: first.setup.mods.map(({ added: _, ...m }) => m) };
      vi.setSystemTime(new Date('2027-02-01T12:00:00Z'));
      const again = await resolveSetup(server, old, '26.5', { mods: ['worldedit'] });
      if ('problem' in again) throw new Error(again.problem);
      expect(again.setup.mods.map((m) => m.added)).toEqual([undefined, undefined]);
      const kept = await resolveSetup(server, first.setup, '26.5', { mods: ['worldedit'] });
      if ('problem' in kept) throw new Error(kept.problem);
      expect(kept.setup.mods.map((m) => m.added)).toEqual(['2027-01-15', '2027-01-15']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never goes down: only a reset can', async () => {
    const r = await resolveSetup(server, null, '26.4.1', { version: '1.12.2' });
    expect(r).toEqual({ problem: "Modern runs 26.4.1; a world can't go back to 1.12.2. Only `/modern reset` can." });
  });

  it('refuses snapshots and unknown versions', async () => {
    expect(await resolveSetup(server, null, '26.4.1', { version: '26.5-pre1' })).toEqual({ problem: "`26.5-pre1` isn't a Minecraft release." });
  });

  it('refuses mods that only run on players\' side, and saves nothing', async () => {
    const r = await resolveSetup(server, null, '26.5', { loader: 'fabric', mods: ['sodium'] });
    expect(r).toEqual({ problem: "Not saved: `sodium` only works on players' side." });
  });

  it('needs Fabric for mods', async () => {
    expect(await resolveSetup(server, null, '26.5', { loader: 'vanilla', mods: ['worldedit'] })).toEqual({
      problem: 'Mods need Fabric: add `loader:fabric`.',
    });
  });

  it('the same request gives the same id (the agent compares it)', async () => {
    const a = await resolveSetup(server, null, '26.4.1', { version: '26.5' });
    const b = await resolveSetup(server, null, '26.4.1', { version: '26.5' });
    expect('setup' in a && 'setup' in b && a.setup.id === b.setup.id).toBe(true);
  });

  it('moves to the US on 8 GB without touching the software', async () => {
    const first = await resolveSetup(server, null, '26.4.1', { version: '26.5', loader: 'fabric', mods: ['worldedit'] });
    if ('problem' in first) throw new Error(first.problem);
    const calls = vi.mocked(fetch).mock.calls.length;
    const moved = await resolveSetup(server, first.setup, '26.5', { region: 'us', memoryGb: 8 });
    if ('problem' in moved) throw new Error(moved.problem);
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls); // nothing looked up again
    expect(moved.setup.id).toBe(first.setup.id); // so the server re-downloads nothing
    expect(moved.setup.mods).toEqual(first.setup.mods);
    expect(moved.setup.machine).toEqual({ region: 'us', memoryGb: 8, location: 'ash', type: 'cpx31', memory: { min: '2G', max: '6G' } });
    expect(describeSetup(server, moved.setup)).toContain('· US East 8 GB\n');
    expect(describeSetup(server, moved.setup)).toContain('-# $0.1178 an hour while up');
  });

  it('keeps the place when only the memory changes, and the machine when only the software does', async () => {
    const eu4 = await resolveSetup(server, null, '26.4.1', { memoryGb: 4 });
    if ('problem' in eu4) throw new Error(eu4.problem);
    expect(eu4.setup.machine).toMatchObject({ region: 'eu', type: 'cx23', memory: { min: '1G', max: '3G' } });
    const upgraded = await resolveSetup(server, eu4.setup, '26.4.1', { version: '26.5' });
    if ('problem' in upgraded) throw new Error(upgraded.problem);
    expect(upgraded.setup.machine).toEqual(eu4.setup.machine);
  });
});
