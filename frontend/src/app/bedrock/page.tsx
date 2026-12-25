'use client';

import Flag from '@/components/server/Flag/Flag';
import Hint from '@/components/ui/Hint/Hint';
import ServerStatus from '@/components/server/ServerStatus/ServerStatus';

export default function BedrockPage() {
  return (
    <main style={{ padding: '2rem', textAlign: 'center' }}>
      <h2>Bedrock Edition</h2>
      <br></br>
      <p>
        This is the main{' '}
        <Hint text="The only edition that's always on the newest version and on every platform at the same time.">
          <b>SURVIVAL</b>
        </Hint>{' '}
        server
      </p>
      <br />
      <ServerStatus
        loading={false}
        status={{ online: false, paused: true, playerCount: 0, pausedReason: 'The Realm is paused for now. Ask on Discord if you want it back.' }}
      />
      <p>Region: <b>US East <Flag.US /></b></p>
      <p>Achievements: <b>ON</b></p>
      <p>Show Coordinates: <b>ON</b></p>
      <p>Difficulty: <b>EASY</b></p>
      <br />
      <br />
    </main>
  );
}
