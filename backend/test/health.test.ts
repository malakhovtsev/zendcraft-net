import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sent: {} as Record<string, string>,
  posts: [] as string[],
  tokenExpires: '2027-01-20 12:00:00 UTC' as string | null,
  tokenStatus: 200,
  domainExpires: '2027-09-01T00:00:00Z',
  certExpires: 'Mar 30 00:00:00 2027 GMT',
}));

vi.mock('../src/sessions/store', () => ({
  getHealthSent: async () => ({ ...mocks.sent }),
  setHealthSent: async (s: Record<string, string>) => {
    mocks.sent = { ...s };
  },
}));
vi.mock('../src/discord/botApi', () => ({
  discord: async (_path: string, init: RequestInit) => {
    mocks.posts.push(JSON.parse(init.body as string).content);
    return {};
  },
}));
vi.mock('node:tls', () => ({
  connect: (_opts: unknown, ready: () => void) => {
    const socket = { getPeerCertificate: () => ({ valid_to: mocks.certExpires }), end() {}, on() {}, destroy() {} };
    setTimeout(ready, 0);
    return socket;
  },
}));

const { healthDaily, step, warning } = await import('../src/discord/health');

const now = new Date('2027-01-01T14:00:00Z');

describe('expiry checks', () => {
  beforeEach(() => {
    mocks.sent = {};
    mocks.posts.length = 0;
    mocks.tokenExpires = '2027-01-20 12:00:00 UTC';
    mocks.tokenStatus = 200;
    process.env.DISCORD_ADMIN_CHANNEL_ID = 'admin';
    process.env.GITHUB_WAKE_TOKEN = 'token';
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('api.github.com')) {
        return new Response('{}', {
          status: mocks.tokenStatus,
          headers: mocks.tokenExpires ? { 'github-authentication-token-expiration': mocks.tokenExpires } : {},
        });
      }
      return new Response(JSON.stringify({ events: [{ eventAction: 'expiration', eventDate: mocks.domainExpires }] }));
    });
  });

  it('steps: nothing far off, then 30, 7, 1, today, expired', () => {
    const at = (d: string) => step(new Date(d), now);
    expect(at('2027-03-01T00:00:00Z')).toBeNull();
    expect(at('2027-01-25T00:00:00Z')).toBe('2027-01-25:30');
    expect(at('2027-01-06T00:00:00Z')).toBe('2027-01-06:7');
    expect(at('2027-01-02T20:00:00Z')).toBe('2027-01-02:1');
    expect(at('2027-01-01T20:00:00Z')).toBe('2027-01-01:0');
    expect(at('2026-12-30T00:00:00Z')).toBe('2026-12-30:-1');
  });

  it('words a warning with the date and what to do', () => {
    expect(warning({ what: 'The GitHub token', fix: 'Make a new one.' }, new Date('2027-01-20T12:00:00Z'), now)).toBe(
      '⏰ **The GitHub token expires in 19 days (20 Jan 2027)**\n-# Make a new one.',
    );
  });

  it('posts each warning once, and again only at the next step', async () => {
    await healthDaily(now);
    expect(mocks.posts).toHaveLength(1); // only the token is within 30 days
    expect(mocks.posts[0]).toContain('The GitHub token expires in 19 days');
    await healthDaily(now);
    expect(mocks.posts).toHaveLength(1);
    await healthDaily(new Date('2027-01-15T14:00:00Z'));
    expect(mocks.posts).toHaveLength(2);
    expect(mocks.posts[1]).toMatch(/^⚠️ \*\*The GitHub token expires in 5 days/);
  });

  it('a new token far off clears the warning', async () => {
    await healthDaily(now);
    mocks.tokenExpires = '2028-01-01 00:00:00 UTC';
    await healthDaily(now);
    expect(mocks.sent['github-token']).toBeUndefined();
    expect(mocks.posts).toHaveLength(1);
  });

  it('reports a token GitHub refuses, once', async () => {
    mocks.tokenStatus = 401;
    await healthDaily(now);
    await healthDaily(now);
    expect(mocks.posts).toEqual([expect.stringContaining("Couldn't check when the GitHub token expires**\n-# GitHub no longer accepts it.")]);
  });

  it('a token without an expiry never warns', async () => {
    mocks.tokenExpires = null;
    await healthDaily(now);
    expect(mocks.posts).toHaveLength(0);
  });
});
