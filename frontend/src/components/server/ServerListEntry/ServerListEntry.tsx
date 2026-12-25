import styles from './ServerListEntry.module.css'

export type ServerState = 'online' | 'waking' | 'sleeping' | 'offline'

export interface ServerListStatus {
  state: ServerState
  playerCount: number
  maxPlayers?: number | null
  motd?: string | null
}

interface ServerListEntryProps {
  name: string
  // Shown when the server can't be pinged, e.g. while it sleeps.
  defaultMotd: string
  defaultMaxPlayers: number
  loading: boolean
  status: ServerListStatus | null
}

const LABELS: Record<ServerState, string> = {
  online: 'Online',
  waking: 'Waking up',
  sleeping: 'Sleeping',
  offline: 'Offline',
}

const HINTS: Partial<Record<ServerState, string>> = {
  sleeping: 'Sleeping while nobody plays. Ask on Discord to wake it up.',
  waking: 'Waking up... usually ready in a couple of minutes.',
  offline: "Can't reach the server right now.",
}

// Signal bars in the spirit of the in-game server list. They show the
// server's state, not latency: the site pings from AWS, not from players.
function Indicator({ state, loading }: { state: ServerState; loading: boolean }) {
  if (!loading && state === 'sleeping') {
    return <img className={styles.bed} src="/images/status/bed.svg" alt="" />
  }
  if (!loading && state === 'offline') {
    return <span className={styles.cross}>✕</span>
  }
  const mode = loading || state === 'waking' ? styles.pinging : styles.online
  return (
    <span className={`${styles.bars} ${mode}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={styles.bar} />
      ))}
    </span>
  )
}

const ServerListEntry = ({ name, defaultMotd, defaultMaxPlayers, loading, status }: ServerListEntryProps) => {
  const state: ServerState = status?.state ?? 'offline'
  const online = !loading && state === 'online'
  const players = status?.playerCount ?? 0
  const max = status?.maxPlayers ?? defaultMaxPlayers
  const hint = loading ? null : HINTS[state]

  return (
    <div
      className={styles.entry}
      role="status"
      aria-label={loading ? `${name}: checking` : `${name}: ${LABELS[state]}${online ? `, ${players} of ${max} players` : ''}`}
    >
      <span className={styles.name}>{name}</span>
      <span className={styles.indicator} title={loading ? 'Checking...' : LABELS[state]}>
        <Indicator state={state} loading={loading} />
      </span>
      <span className={styles.motd}>{status?.motd || defaultMotd}</span>
      <span className={styles.count}>
        {online && (
          <>
            <span className={players > 0 ? styles.countActive : undefined}>{players}</span>/{max}
          </>
        )}
      </span>
      {hint && <span className={`${styles.hint} ${styles[state]}`}>{hint}</span>}
    </div>
  )
}

export default ServerListEntry
