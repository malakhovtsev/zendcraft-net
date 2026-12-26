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
});
