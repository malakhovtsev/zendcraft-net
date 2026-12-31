'use client';

import { useEffect, useState } from 'react';
import styles from './YouTubeShorts.module.css';

// Silent, looping Shorts side by side (stacked on phones). They play by
// themselves, except for people who turned motion off: they get YouTube's
// play button. Decided in the browser, so the frames load once it's known.
export default function YouTubeShorts({ ids }: { ids: string[] }) {
  const [autoplay, setAutoplay] = useState<boolean | null>(null);
  useEffect(() => setAutoplay(!window.matchMedia('(prefers-reduced-motion: reduce)').matches), []);
  return (
    <div className={styles['shorts-wrapper']}>
      {ids.map((id, i) => (
        <div key={id} className={styles['short-container']}>
          {autoplay !== null && <iframe
            src={`https://www.youtube.com/embed/${id}?autoplay=${autoplay ? 1 : 0}&mute=1&loop=1&playlist=${id}&controls=0&modestbranding=1&playsinline=1&rel=0`}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            title={`Short ${i + 1}`}
          ></iframe>}
        </div>
      ))}
    </div>
  );
}
