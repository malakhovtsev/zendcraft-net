'use client'

import { useEffect, useState } from 'react'

// Round trip from the visitor's browser to the game server's datacenter, in
// ms. A browser can't ping a Minecraft server, so it times small requests to
// a test server in the same datacenter.
//
// Chrome blocks reading another site's HTML (Opaque Response Blocking) and
// drops the connection after each such request, so every timed request pays
// for a new connection: TCP + TLS + the request, three round trips. Browsers
// that keep the connection pay one. The first request (which also looks up
// DNS) tells the two apart: requests on a kept connection are far faster.
async function measure(url: string): Promise<number | null> {
  const times: number[] = []
  for (let i = 0; i < 4; i++) {
    const start = performance.now()
    try {
      // Hetzner's test servers drop requests that carry a query string or a
      // Referer, so neither is sent; no-store skips the cache.
      await fetch(url, { mode: 'no-cors', cache: 'no-store', referrerPolicy: 'no-referrer' })
    } catch {
      return null
    }
    times.push(performance.now() - start)
  }
  const first = times[0]
  const best = Math.min(...times.slice(1))
  const keptConnection = best < first / 2
  return Math.round(keptConnection ? best : best / 3)
}

// The ping in ms, 'measuring' until it's known, or null when it isn't
// measured or failed; a test value skips measuring.
export function usePing(url: string | undefined, enabled: boolean, testValue?: number | null): number | 'measuring' | null {
  // Kept with its URL, so a new URL (the server moved) measures again
  const [result, setResult] = useState<{ url: string; ms: number | null } | null>(null)

  useEffect(() => {
    if (testValue != null || !url || !enabled) return
    let cancelled = false
    measure(url).then((ms) => !cancelled && setResult({ url, ms }))
    return () => {
      cancelled = true
    }
  }, [url, enabled, testValue])

  if (testValue != null) return testValue
  if (!url || !enabled) return null
  return result?.url === url ? result.ms : 'measuring'
}

// Stricter than the in-game server list (which calls anything under 150 ms
// perfect): green is smooth, yellow is playable with some lag, red is laggy.
export type Signal = { bars: number; level: 'good' | 'fair' | 'poor' }

export function signal(ms: number): Signal {
  if (ms < 60) return { bars: 5, level: 'good' }
  if (ms < 100) return { bars: 4, level: 'good' }
  if (ms < 150) return { bars: 3, level: 'fair' }
  if (ms < 200) return { bars: 2, level: 'fair' }
  return { bars: 1, level: 'poor' }
}
