'use client';

import { useState, useEffect } from 'react';
import Flag from '@/components/server/Flag/Flag';
import ServerListEntry, { ServerListStatus, ServerState } from '@/components/server/ServerListEntry/ServerListEntry';

const STATES: ServerState[] = ['online', 'waking', 'sleeping', 'offline'];

// Preview states without a real server:
//   ?test-players-count=3   online with 3 players
//   ?test-state=sleeping    any state: online, waking, sleeping, offline
function testStatus(): ServerListStatus | null {
  const params = new URLSearchParams(window.location.search);
  const players = params.get('test-players-count');
  const state = params.get('test-state') as ServerState | null;
  if (players === null && (state === null || !STATES.includes(state))) return null;
  const testState = state && STATES.includes(state) ? state : 'online';
  return {
    state: testState,
    playerCount: testState === 'online' ? Math.max(0, Number(players ?? 3) || 0) : 0,
    maxPlayers: 20,
    motd: testState === 'online' ? 'ZendCraft.net - Java OG' : null,
  };
}
import styles from '../serverPage.module.css';

export default function JavaOgPage() {
  const [status, setStatus] = useState<ServerListStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [showReason, setShowReason] = useState(false);

  async function fetchStatus() {
    try {
      const response = await fetch('/api/java-server-status');
      const data = await response.json();
      setStatus(data);
    } catch {
      setStatus({ state: 'offline', playerCount: 0 });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const test = testStatus();
    if (test) {
      setStatus(test);
      setLoading(false);
      return;
    }
    fetchStatus();
    const interval = setInterval(fetchStatus, 10000);
    return () => clearInterval(interval);
  }, []);

  return (
    <main className={styles.serverMain}>
      <h2>Java Edition: OG Survival</h2>
      <br />

      <p>
        This is the main{' '}
        <a
          href="#"
          className={styles.reasonLink}
          onClick={(e) => {
            e.preventDefault();
            setShowReason((prev) => !prev);
          }}
          aria-expanded={showReason}
          aria-controls="server-reason"
        >
          <b>NOSTALGIA</b>
        </a>{' '}
        server
      </p>

      <br />
      <ServerListEntry
        name="ZendCraft"
        defaultMotd="ZendCraft.net - Java OG"
        defaultMaxPlayers={20}
        loading={loading}
        status={status}
      />

      <p>
        Region: <b>Germany</b> <Flag.DE />
      </p>
      <p>Version: <b>1.5.2</b></p>
      <p>Difficulty: <b>NORMAL</b></p>

      <br />

      {showReason && (
        <p id="server-reason" className={styles.serverReason}>
          <u>Reason</u>: Was selected to be one of the first and most nostalgic versions among most friends.
        </p>
      )}

      <br />

      <p>
        Instructions to join are on{' '}
        <strong>
          <a href="https://discord.gg/McyvbNsrED" target="_blank" rel="noreferrer">
            Discord
          </a>
        </strong>
      </p>
    </main>
  );
}
