'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './Compare.module.css';

const PLAY_MS = 5000; // one sweep from before to after and back

// Before and after, one over the other, split by a handle. It plays by itself
// once mostly in view (sweeping across and back, with a bar at the bottom
// showing it's playing); dragging hands control to the visitor for good.
export default function Compare({ before, after, beforeLabel = 'Before', afterLabel = 'After', alt }: { before: string; after: string; beforeLabel?: string; afterLabel?: string; alt: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(50); // the handle, % from the left: before on its left, after on its right
  const [mode, setMode] = useState<'waiting' | 'playing' | 'played' | 'manual'>('waiting');
  const [progress, setProgress] = useState(0);

  // Plays each time 60% of it comes on screen, until the visitor drags it
  // (not for people who turned motion off: they drag it themselves)
  const [inView, setInView] = useState(false);
  const [still, setStill] = useState(false); // motion turned off: no autoplay
  useEffect(() => setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches), []);
  useEffect(() => {
    if (!frame.current) return;
    const seen = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.6 });
    seen.observe(frame.current);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (inView && mode === 'waiting' && !still) setMode('playing');
  }, [inView, mode, still]);

  // The sweep: the handle goes from the right edge (all before) to the left
  // (all after), then back to the middle;
  // then it waits to be scrolled back into view to play again
  useEffect(() => {
    if (mode !== 'playing') return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / PLAY_MS);
      const ease = (x: number) => (1 - Math.cos(Math.PI * x)) / 2;
      setSplit(t < 0.7 ? 100 - 100 * ease(t / 0.7) : 50 * ease((t - 0.7) / 0.3));
      setProgress(t);
      if (t < 1) raf = requestAnimationFrame(step);
      else setMode('played');
    };
    setSplit(100);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [mode]);
  useEffect(() => {
    if (mode === 'played' && !inView) {
      setMode('waiting');
      setProgress(0);
    }
  }, [mode, inView]);

  const moveTo = useCallback((clientX: number) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    setSplit(Math.max(0, Math.min(100, ((clientX - box.left) / box.width) * 100)));
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    setMode('manual');
    e.currentTarget.setPointerCapture(e.pointerId);
    moveTo(e.clientX);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) moveTo(e.clientX);
  };

  return (
    <div
      ref={frame}
      className={styles.frame}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      role="slider"
      aria-label={`${beforeLabel} and ${afterLabel}: ${alt}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(split)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        setMode('manual');
        setSplit((s) => Math.max(0, Math.min(100, s + (e.key === 'ArrowRight' ? 5 : -5))));
      }}
    >
      <img src={after} alt={`${afterLabel}: ${alt}`} draggable={false} loading="lazy" />
      <img src={before} alt={`${beforeLabel}: ${alt}`} draggable={false} loading="lazy" className={styles.top} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
      <span className={styles.handle} style={{ left: `${split}%` }} aria-hidden />
      <span className={`${styles.label} ${styles.left}`}>{beforeLabel}</span>
      <span className={`${styles.label} ${styles.right}`}>{afterLabel}</span>
      <div className={styles.bar}>
        {mode === 'manual' || mode === 'played' || still ? (
          <span>Drag to compare</span>
        ) : (
          <>
            <span>{mode === 'playing' ? '▶ Playing' : '▶'}</span>
            <span className={styles.track}>
              <span className={styles.fill} style={{ width: `${progress * 100}%` }} />
            </span>
          </>
        )}
      </div>
    </div>
  );
}
