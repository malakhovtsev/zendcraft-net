'use client'

import { useId } from 'react'
import styles from './ServerStatus.module.css'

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
}

const ServerStatus = ({ loading, status, showPlayers = true }: ServerStatusProps) => {
  const tooltipId = useId()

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
    statusText = 'Paused'
    lampAlt = 'Paused'
  } else if (state === 'online') {
    statusText = 'Online'
    statusClass = styles.online
    lampIcon = '/images/status/lamp-on.png'
    lampAlt = 'Online'
  } else if (state === 'sleeping') {
    statusText = 'Sleeping'
    statusClass = styles.sleeping
    lampIcon = '/images/status/bed.svg'
    lampAlt = 'Sleeping'
    hint = 'It sleeps while nobody plays. Ask on Discord to wake it up.'
  } else if (state === 'waking') {
    statusText = 'Waking up...'
    statusClass = styles.waking
    lampIcon = '/images/status/bed.svg'
    lampAlt = 'Waking up'
    hint = 'Usually ready in a couple of minutes.'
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
        <img
          className={`${styles.lampIcon} ${lampIcon.endsWith('.svg') ? styles.shaped : ''}`}
          src={lampIcon}
          alt={lampAlt}
        />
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
            {/* Signal bars in the spirit of the in-game server list. */}
            <span className={styles.bars} aria-hidden="true">
              {[1, 2, 3, 4, 5].map((n) => (
                <span key={n} className={styles.bar} />
              ))}
            </span>
          </span>
        </>
      )}
    </p>
  )
}

export default ServerStatus
