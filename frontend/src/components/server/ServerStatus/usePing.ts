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

// null while measuring or when it failed; a test value skips measuring.
export function usePing(url: string | undefined, enabled: boolean, testValue?: number | null) {
  const [ping, setPing] = useState<number | null>(null)

  useEffect(() => {
    if (testValue != null) {
      setPing(testValue)
      return
    }
    if (!url || !enabled) return
    let cancelled = false
    measure(url).then((ms) => !cancelled && setPing(ms))
    return () => {
      cancelled = true
    }
  }, [url, enabled, testValue])

  return ping
}

// The in-game server list's thresholds.
export function signalBars(ms: number): number {
  if (ms < 150) return 5
  if (ms < 300) return 4
  if (ms < 600) return 3
  if (ms < 1000) return 2
  return 1
}
