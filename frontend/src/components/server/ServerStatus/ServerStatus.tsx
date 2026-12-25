'use client'

import { useId } from 'react'
import styles from './ServerStatus.module.css'
import { signal, usePing } from './usePing'

// 'unavailable' is the site's own: the status API couldn't be reached.
export type ServerState = 'online' | 'waking' | 'sleeping' | 'offline' | 'unavailable'

export interface ServerStatusData {
  online: boolean
  playerCount: number
  paused?: boolean
  // On-demand servers report this; others only report online.
  state?: ServerState
  maxPlayers?: number | null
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
  const tooltipId = useId()
  const pingTooltipId = useId()
  const ping = usePing(pingUrl, !loading && status?.state === 'online', testPing)
  const sig = ping === null ? null : signal(ping)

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
  let hint: string | null = null

  if (isPaused) {
    // Stopped on purpose, like sleeping: orange, not the red of a fault.
    statusText = 'Paused'
    statusClass = styles.sleeping
    lampAlt = 'Paused'
  } else if (state === 'online') {
    statusText = 'Online'
    statusClass = styles.online
    lampIcon = '/images/status/lamp-on.png'
    lampAlt = 'Online'
  } else if (state === 'sleeping') {
    statusText = 'Sleeping'
    statusClass = styles.sleeping
    lampAlt = 'Sleeping'
    hint = 'It sleeps while nobody plays. Use /wake-up on Discord to start it.'
  } else if (state === 'waking') {
    statusText = 'Waking up...'
    statusClass = styles.sleeping
    lampAlt = 'Waking up'
    hint = 'Usually ready in a couple of minutes.'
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
      {/* The hint shows on hover, or on focus for keyboards and taps. */}
      <span
        className={`${styles.statusGroup} ${hint ? styles.tooltipHost : ''}`}
        tabIndex={hint ? 0 : undefined}
        aria-describedby={hint ? tooltipId : undefined}
      >
        <span className={`${styles.statusText} ${statusClass} ${hint ? styles.hasHint : ''}`}>{statusText}</span>
        <img className={styles.lampIcon} src={lampIcon} alt={lampAlt} />
        {hint && (
          <span id={tooltipId} role="tooltip" className={styles.tooltip}>
            {hint}
          </span>
        )}
      </span>

      {isOnline && !isPaused && showPlayers && (
        <>
          <br />
          Players online:{' '}
          <span className={styles.statusGroup}>
            <span className={`${styles.statusText} ${playerCount > 0 ? styles.online : styles.offline}`}>
              {playerCount}/{status?.maxPlayers ?? 20}
            </span>
            {/* Signal bars like the in-game server list, from a real ping. */}
            {ping !== null && sig && (
              <span
                className={`${styles.bars} ${styles[sig.level]} ${styles.tooltipHost}`}
                tabIndex={0}
                role="img"
                aria-label={`Ping about ${ping} ms`}
                aria-describedby={pingTooltipId}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <span key={n} className={`${styles.bar} ${n <= sig.bars ? styles.barOn : ''}`} />
                ))}
                <span id={pingTooltipId} role="tooltip" className={styles.tooltip}>
                  ~{ping} ms from you to the server{pingPlace ? ` in ${pingPlace}` : ''}
                </span>
              </span>
            )}
          </span>
        </>
      )}
    </p>
  )
}

export default ServerStatus
