'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Hint from '@/components/ui/Hint/Hint'
import styles from './ServerStatus.module.css'
import { signal, usePing } from './usePing'

// 'unavailable' is the site's own: the status API couldn't be reached.
export type ServerState = 'online' | 'waking' | 'sleeping' | 'offline' | 'unavailable'

export interface ServerStatusData {
  online: boolean
  playerCount: number
  paused?: boolean
  // Planned, not built yet.
  comingSoon?: boolean
  // Shown on hover when paused.
  pausedReason?: string
  // A Realm that's paid up: Active, until this day (yyyy-mm-dd).
  activeUntil?: string
  // A Realm nobody pays for any more, and since when (yyyy-mm-dd), if known.
  expired?: boolean
  expiredOn?: string | null
  // On-demand servers report this; others only report online.
  state?: ServerState
  maxPlayers?: number | null
  // Online: when it was woken (ISO), for how long it's been up.
  since?: string | null
}

interface ServerStatusProps {
  loading: boolean
  status?: ServerStatusData | null
  showPlayers?: boolean
  // A small URL in the game server's datacenter, to time the round trip to.
  pingUrl?: string
  // Where that datacenter is, for the tooltip ("Germany").
  pingPlace?: string
  testPing?: number | null
}

const ServerStatus = ({ loading, status, showPlayers = true, pingUrl, pingPlace, testPing }: ServerStatusProps) => {
  const ping = usePing(pingUrl, !loading && status?.state === 'online', testPing)
  const sig = typeof ping === 'number' ? signal(ping) : null

  if (loading) {
    return (
      <p>
        Status:{' '}
        <span className={styles.statusGroup}>
          <span className={`${styles.statusText} ${styles.loading}`}>Loading...</span>
        </span>
      </p>
    )
  }

  const isPaused = status?.paused ?? false
  const state: ServerState = status?.state ?? (status?.online ? 'online' : 'offline')
  const isOnline = state === 'online'
  const playerCount = status?.playerCount ?? 0

  let statusText = 'Offline'
  let statusClass = styles.offline
  let lampIcon = '/images/status/lamp-off.png'
  let lampAlt = 'Offline'
  let hint: ReactNode = null

  if (status?.comingSoon) {
    // Not running on purpose, like Paused: orange, lamp off.
    statusText = 'Coming in the future'
    statusClass = styles.sleeping
    lampAlt = 'Coming in the future'
  } else if (status?.activeUntil) {
    statusText = 'Active'
    statusClass = styles.online
    lampIcon = '/images/status/lamp-on.png'
    lampAlt = 'Active'
    const until = new Date(`${status.activeUntil}T00:00:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    })
    hint = `Open until at least ${until}.`
  } else if (status?.expired) {
    // Red, as Realms shows it
    statusText = 'Expired'
    statusClass = styles.offline
    lampAlt = 'Expired'
    const on = status.expiredOn
      ? ` on ${new Date(`${status.expiredOn}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`
      : ''
    hint = `The Realm expired${on}. Ask on Discord if you want it back.`
  } else if (isPaused) {
    // Stopped on purpose, like sleeping: orange, not the red of a fault.
    statusText = 'Paused'
    statusClass = styles.sleeping
    lampAlt = 'Paused'
    hint = status?.pausedReason ?? 'Not running for now.'
  } else if (state === 'online') {
    statusText = 'Online'
    statusClass = styles.online
    lampIcon = '/images/status/lamp-on.png'
    lampAlt = 'Online'
  } else if (state === 'sleeping') {
    statusText = 'Sleeping'
    statusClass = styles.sleeping
    lampAlt = 'Sleeping'
    hint = (
      <>
        It sleeps while nobody plays, to save resources.
        <br />
        Use /wake-up on Discord to start it.
      </>
    )
  } else if (state === 'waking') {
    statusText = 'Waking up...'
    statusClass = styles.sleeping
    lampAlt = 'Waking up'
    hint = 'Ready in up to 5 minutes.'
  } else if (state === 'offline') {
    hint = "The server is up but isn't answering. Something's wrong."
  } else if (state === 'unavailable') {
    statusText = 'Unavailable'
    statusClass = styles.unavailable
    lampAlt = 'Status unavailable'
    hint = "Couldn't check the server right now. Trying again..."
  }

  return (
    <p>
      Status:{' '}
      <span className={styles.statusGroup}>
        {hint ? (
          <Hint text={hint}>
            <span className={`${styles.statusText} ${statusClass}`}>{statusText}</span>
          </Hint>
        ) : (
          <span className={`${styles.statusText} ${statusClass}`}>{statusText}</span>
        )}
        <img className={styles.lampIcon} src={lampIcon} alt={lampAlt} />
        {isOnline && !isPaused && status?.since && <OnlineFor since={status.since} />}
      </span>

      {isOnline && !isPaused && showPlayers && (
        <>
          <br />
          Players:{' '}
          <span className={styles.statusGroup}>
            <span className={`${styles.statusText} ${playerCount > 0 ? styles.online : styles.empty}`}>
              {playerCount}/{status?.maxPlayers ?? 20}
            </span>
            {/* Signal bars like the in-game server list, from a real ping. */}
            {/* In the same Hint as the result, so both sit in exactly the same spot */}
            {ping === 'measuring' && (
              <Hint text="Measuring the ping…" underline={false}>
                <PingSweep />
              </Hint>
            )}
            {sig && (
              <Hint text={`~${ping} ms from you to the server${pingPlace ? ` in ${pingPlace}` : ''}`} underline={false}>
                <span className={`${styles.bars} ${styles[sig.level]}`} role="img" aria-label={`Ping about ${ping} ms`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <span key={n} className={`${styles.bar} ${n <= sig.bars ? styles.barOn : ''}`} />
                  ))}
                </span>
              </Hint>
            )}
          </span>
        </>
      )}
    </p>
  )
}

// "25:13", then "1:20:05": how long it's been up, like a call timer, ticking
// each second; hours only once there is one.
export function upFor(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const rest = `${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`
  return hours ? `${hours}:${rest}` : rest
}

// After the lamp, like a call's timer: how long it's been up.
function OnlineFor({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const start = Date.parse(since)
  if (Number.isNaN(start)) return null
  return (
    <Hint text="How long it's been online, since it was woken" underline={false}>
      <span className={`${styles.statusText} ${styles.online} ${styles.timer}`}>{upFor(now - start)}</span>
    </Hint>
  )
}

// While the ping is measured: one blue bar sweeping back and forth.
const SWEEP = [0, 1, 2, 3, 4, 3, 2, 1]

function PingSweep() {
  const [step, setStep] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setStep((s) => (s + 1) % SWEEP.length), 150)
    return () => clearInterval(timer)
  }, [])
  return (
    <span className={styles.bars} role="img" aria-label="Measuring ping">
      {[0, 1, 2, 3, 4].map((n) => (
        <span key={n} className={`${styles.bar} ${n === SWEEP[step] ? styles.barScan : ''}`} />
      ))}
    </span>
  )
}

export default ServerStatus
