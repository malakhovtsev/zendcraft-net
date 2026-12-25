'use client';

import { useState, useEffect } from 'react';
import Flag from '@/components/server/Flag/Flag';
import Hint from '@/components/ui/Hint/Hint';
import WorldMap from '@/components/map/WorldMap/WorldMap';
import ServerStatus, { ServerStatusData } from '@/components/server/ServerStatus/ServerStatus';
import styles from '../serverPage.module.css';

// Preview without a real server:
//   ?test-players-count=3   online with 3 players
//   ?test-state=sleeping    or waking / offline / unavailable
//   ?test-ping=250          signal bars for a 250 ms ping
function testPing(): number | null {
  const ping = new URLSearchParams(window.location.search).get('test-ping');
  return ping === null ? null : Math.max(0, Number(ping) || 0);
}

function testStatus(): ServerStatusData | null {
  const params = new URLSearchParams(window.location.search);
  const players = params.get('test-players-count');
  const state = params.get('test-state');
  if (state === 'sleeping' || state === 'waking' || state === 'offline' || state === 'unavailable') {
    return { state, online: false, playerCount: 0 };
  }
  if (players !== null) {
    return { state: 'online', online: true, playerCount: Math.max(0, Number(players) || 0), maxPlayers: 20 };
  }
  return null;
}

export default function ClassicPage() {
  const [status, setStatus] = useState<ServerStatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pingOverride, setPingOverride] = useState<number | null>(null);

  async function fetchStatus() {
    try {
      const response = await fetch('/api/java-server-status');
      if (!response.ok) throw new Error(`Status API answered ${response.status}`);
      setStatus(await response.json());
    } catch {
      // The API itself failed; that says nothing about the game server.
      setStatus({ state: 'unavailable', online: false, playerCount: 0 });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPingOverride(testPing());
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
        <Hint text="Picked as one of the first and most nostalgic versions among most of our friends.">
          <b>NOSTALGIA</b>
        </Hint>{' '}
        server
      </p>

      <br />
      {/* Hetzner's test server in Falkenstein, the game server's datacenter. */}
      <ServerStatus
        loading={loading}
        status={status}
        showPlayers={true}
        pingUrl="https://fsn1-speed.hetzner.com/"
        pingPlace="Germany"
        testPing={pingOverride}
      />

      <p>
        Region: <b>Germany</b> <Flag.DE />
      </p>
      <p>Version: <b>1.5.2</b></p>
      <p>Difficulty: <b>NORMAL</b></p>

      <br />


      <p>
        Instructions to join are on{' '}
        <strong>
          <a href="https://discord.gg/McyvbNsrED" target="_blank" rel="noreferrer">
            Discord
          </a>
        </strong>
      </p>

      <br />
      <h3>
        <Hint text="Everywhere explored so far, redrawn after every session. While the server is online, heads show where players are.">
          <b>World Map</b>
        </Hint>
      </h3>
      <br />
      <WorldMap
        tilesUrl="/map-tiles/java-1.5.2"
        liveUrl="/live/java-1.5.2.json"
        live={!loading && status?.state === 'online'}
      />
    </main>
  );
}
