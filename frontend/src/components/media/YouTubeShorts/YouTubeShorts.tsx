'use client';

import styles from './YouTubeShorts.module.css';

// Silent, looping Shorts side by side (stacked on phones).
export default function YouTubeShorts({ ids }: { ids: string[] }) {
  return (
    <div className={styles['shorts-wrapper']}>
      {ids.map((id, i) => (
        <div key={id} className={styles['short-container']}>
          <iframe
            src={`https://www.youtube.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&modestbranding=1&playsinline=1&rel=0`}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            title={`Short ${i + 1}`}
          ></iframe>
        </div>
      ))}
    </div>
  );
}
