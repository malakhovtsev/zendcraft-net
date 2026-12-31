'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './Clip.module.css';

// A short silent clip hosted with the site. Only its poster loads with the
// page; the video loads when it's about a screen away, plays on a loop while
// on screen and pauses off it. People who turned motion off get a play button.
export default function Clip({ src, poster, alt }: { src: string; poster: string; alt: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  const [still, setStill] = useState(false);

  useEffect(() => setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches), []);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const approach = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: '100% 0px' });
    const seen = new IntersectionObserver(
      ([e]) => {
        if (still) return;
        if (e.isIntersecting) v.play().catch(() => {});
        else v.pause();
      },
      { threshold: 0.5 },
    );
    approach.observe(v);
    seen.observe(v);
    return () => {
      approach.disconnect();
      seen.disconnect();
    };
  }, [still]);

  return (
    <video
      ref={video}
      className={styles.clip}
      src={near ? src : undefined}
      poster={poster}
      aria-label={alt}
      muted
      loop
      playsInline
      preload="none"
      controls={still}
    />
  );
}
