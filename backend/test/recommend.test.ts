import { beforeEach, describe, expect, it, vi } from 'vitest';

// The site bucket: one object, kept in memory.
let stored: string | null = null;
const send = vi.fn(async (command: { input: { Body?: string } }) => {
  if (command.constructor.name === 'PutObjectCommand') {
    stored = command.input.Body!;
    return {};
  }
  if (stored === null) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
  return { Body: { transformToString: async () => stored } };
});
vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    send = send;
  },
  GetObjectCommand: class GetObjectCommand {
    constructor(public input: object) {}
  },
  PutObjectCommand: class PutObjectCommand {
    constructor(public input: object) {}
  },
}));

const updatePanel = vi.fn();
vi.mock('../src/discord/panel', async (original) => ({ ...(await original<object>()), updatePanel }));

const { recommendCommand } = await import('../src/discord/recommend');
const creative = { id: 'java-creative', slug: 'creative', label: 'Creative' } as never;
const NOW = Date.parse('2026-12-29T12:00:00Z');

// Just enough of Modrinth and the server's published info.
const responses: Record<string, unknown> = {
  'https://zendcraft.net/info/java-creative.json': { version: '26.4.1' },
  'https://api.modrinth.com/v2/project/iris': { id: 'IRIS', slug: 'iris', title: 'Iris Shaders', project_type: 'mod', client_side: 'required' },
  'https://api.modrinth.com/v2/project/old': { id: 'OLD', slug: 'old', title: 'Old Mod', project_type: 'mod', client_side: 'required' },
  'https://api.modrinth.com/v2/project/lithium': { id: 'LI', slug: 'lithium', title: 'Lithium', project_type: 'mod', client_side: 'unsupported' },
  'https://api.modrinth.com/v2/project/shaders': { id: 'SH', slug: 'shaders', title: 'Some Shaders', project_type: 'shader', client_side: 'required' },
  'https://api.modrinth.com/v2/project/fresh-animations': { id: 'FA', slug: 'fresh-animations', title: 'Fresh Animations', project_type: 'resourcepack', client_side: 'required' },
  'https://api.modrinth.com/v2/project/entity-model-features': { id: 'EMF', slug: 'entity-model-features', title: '[EMF] Entity Model Features', project_type: 'mod', client_side: 'required' },
  'https://api.modrinth.com/v2/project/ETF': { id: 'ETF', slug: 'entitytexturefeatures', title: '[ETF] Entity Texture Features', project_type: 'mod', client_side: 'required' },
  IRIS: [{ version_type: 'release', dependencies: [] }],
  OLD: [],
  FA: [{ version_type: 'release', dependencies: [] }],
  EMF: [{ version_type: 'release', dependencies: [{ project_id: 'ETF', dependency_type: 'required' }] }],
  ETF: [{ version_type: 'release', dependencies: [] }],
};

beforeEach(() => {
  vi.restoreAllMocks();
  updatePanel.mockReset();
  process.env.SITE_BUCKET = 'site';
  stored = JSON.stringify({ creative: [{ title: 'Sodium', slug: 'sodium', added: '2026-12-01' }], modern: [{ title: 'Sodium', slug: 'sodium' }] });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    const id = url.match(/project\/([\w-]+)\/version\?/)?.[1];
    const body = id ? responses[id] : responses[url];
    return body === undefined ? new Response('', { status: 404 }) : Response.json(body);
  });
});

const saved = () => JSON.parse(stored!);

describe('/recommend', () => {
  it('adds a mod from Modrinth with its name, slug and today, sorted, and redraws the status message', async () => {
    const reply = await recommendCommand('add', creative, ' Iris ', NOW);
    expect(reply).toContain('Added Iris Shaders');
    expect(saved().creative).toEqual([
      { title: 'Iris Shaders', slug: 'iris', added: '2026-12-29' },
      { title: 'Sodium', slug: 'sodium', added: '2026-12-01' },
    ]);
    expect(saved().modern).toHaveLength(1); // other servers untouched
    expect(updatePanel).toHaveBeenCalledWith(creative, {}, saved().creative);
  });

  it('refuses what players could not use', async () => {
    expect(await recommendCommand('add', creative, 'old', NOW)).toContain('no Fabric build for 26.4.1');
    expect(await recommendCommand('add', creative, 'lithium', NOW)).toContain('only runs on servers');
    expect(await recommendCommand('add', creative, 'shaders', NOW)).toContain("isn't a mod or resource pack");
    expect(await recommendCommand('add', creative, 'nope', NOW)).toContain("isn't on Modrinth");
    expect(await recommendCommand('add', creative, 'not a slug!', NOW)).toContain("isn't a Modrinth slug");
    expect(await recommendCommand('add', creative, 'sodium', NOW)).toContain('already listed');
    expect(updatePanel).not.toHaveBeenCalled();
  });

  it('adds a resource pack with the mods it needs in one go, each checked for its own loader', async () => {
    const reply = await recommendCommand('add', creative, 'fresh-animations, entity-model-features', NOW);
    expect(reply).toContain('Added Fresh Animations, Entity Model Features, Entity Texture Features');
    expect(saved().creative.map((m: { slug: string; type?: string }) => [m.slug, m.type])).toEqual([
      ['entity-model-features', undefined],
      ['entitytexturefeatures', undefined],
      ['fresh-animations', 'resourcepack'],
      ['sodium', undefined],
    ]);
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => decodeURIComponent(String(u)));
    expect(asked).toContainEqual(expect.stringContaining('project/FA/version?loaders=["minecraft"]&game_versions=["26.4.1"]'));
    expect(asked).toContainEqual(expect.stringContaining('project/EMF/version?loaders=["fabric"]'));
    expect(await recommendCommand('list', creative, '', NOW)).toContain('• Fresh Animations (resource pack)');
  });

  it('adds nothing when one of several fails', async () => {
    expect(await recommendCommand('add', creative, 'iris, old', NOW)).toContain('Nothing added');
    expect(saved().creative).toHaveLength(1);
    expect(updatePanel).not.toHaveBeenCalled();
  });

  it('removes by slug or name, and drops the server when none are left', async () => {
    expect(await recommendCommand('remove', creative, 'SODIUM', NOW)).toContain('Removed Sodium');
    expect(saved()).toEqual({ modern: [{ title: 'Sodium', slug: 'sodium' }] });
    expect(updatePanel).toHaveBeenCalledWith(creative, {}, []);
    expect(await recommendCommand('remove', creative, 'Sodium', NOW)).toContain("isn't listed");
  });

  it('lists them, and starts an empty list when the file is missing', async () => {
    expect(await recommendCommand('list', creative, '', NOW)).toContain('• Sodium');
    stored = null;
    expect(await recommendCommand('list', creative, '', NOW)).toContain('None');
    expect(await recommendCommand('add', creative, 'iris', NOW)).toContain('Added');
    expect(saved()).toEqual({ creative: [{ title: 'Iris Shaders', slug: 'iris', added: '2026-12-29' }] });
  });
});
