import { afterEach, describe, expect, it, vi } from 'vitest';
import { findServer } from '../src/gameServer/hetzner';

afterEach(() => vi.restoreAllMocks());

describe('findServer', () => {
  it('caches each server on its own', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      Response.json({
        servers: String(url).includes('zendcraft-classic') ? [{ status: 'running', created: '2026-12-25T10:00:00Z' }] : [],
      }),
    );
    expect(await findServer('t', 'zendcraft-classic')).toMatchObject({ status: 'running' });
    expect(await findServer('t', 'zendcraft-creative')).toBeNull();
    // Cached now: same answers, no new requests
    expect(await findServer('t', 'zendcraft-classic')).toMatchObject({ status: 'running' });
    expect(await findServer('t', 'zendcraft-creative')).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('reads the going-to-sleep label, and can skip the cache', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ servers: [{ status: 'running', created: '2026-12-25T10:00:00Z', labels: { state: 'sleeping' } }] }),
    );
    expect(await findServer('t', 'zendcraft-other', 3000, 0)).toMatchObject({ goingToSleep: true });
    await findServer('t', 'zendcraft-other', 3000, 0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
