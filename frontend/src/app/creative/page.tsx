'use client';

import YouTubeShorts from '@/components/media/YouTubeShorts/YouTubeShorts';
import Flag from '@/components/server/Flag/Flag';
import ServerStatus from '@/components/server/ServerStatus/ServerStatus';

export default function CreativePage() {
  return (
    <main style={{ padding: '2rem', textAlign: 'center' }}>
      <h2>Java Edition: Creative Mode</h2>
      <br />
      <ServerStatus loading={false} status={{ online: false, comingSoon: true, playerCount: 0 }} />
      <p>Region: <b>US East <Flag.US /></b></p>
      <br />
      <p>Planned to be based on my old city map: </p>
      <br />
      <YouTubeShorts />
    </main>
  );
}
