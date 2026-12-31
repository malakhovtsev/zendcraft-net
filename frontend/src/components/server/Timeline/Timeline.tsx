'use client';

import type { ReactNode } from 'react';
import Clip from '@/components/media/Clip/Clip';
import Compare from '@/components/media/Compare/Compare';
import YouTubeShorts from '@/components/media/YouTubeShorts/YouTubeShorts';
import { Icon } from '@/components/server/Platforms/Platforms';
import type { TimelineEntry, TimelineMedia, TimelineMoment } from '@/config/timeline';
import styles from './Timeline.module.css';

function Media({ media }: { media: TimelineMedia }) {
  if (media.type === 'shorts') return <YouTubeShorts ids={media.ids} />;
  if (media.type === 'compare') return <Compare {...media} />;
  if (media.type === 'clip') return <Clip {...media} />;
  if (media.type === 'gallery')
    return (
      <div className={`${styles.gallery} ${media.images.length % 2 ? styles.oddGallery : ''}`}>
        {media.images.map((img) => (
          <a key={img.src} href={img.src} target="_blank" rel="noreferrer" className={styles.image}>
            <img src={img.src} alt={img.alt} loading="lazy" />
          </a>
        ))}
      </div>
    );
  return (
    <a href={media.src} target="_blank" rel="noreferrer" className={styles.image}>
      <img src={media.src} alt={media.alt} loading="lazy" />
    </a>
  );
}

const MOMENT_ICONS: Record<NonNullable<TimelineMoment['icon']>, string[]> = {
  tiktok: [
    '...wwwwww...',
    '.wwwwwwwwww.',
    '.wwwwww.www.',
    'wwwwwww..www',
    'wwwwwww.w.ww',
    'wwwwwww.wwww',
    'wwwwwww.wwww',
    'wwwww...wwww',
    'wwww....wwww',
    '.wwww..wwww.',
    '.wwwwwwwwww.',
    '...wwwwww...',
  ],
};

// A smaller point under an entry: an icon and a line, maybe a link.
function Moment({ icon, text, href, media }: TimelineMoment) {
  const body = (
    <>
      {icon && <Icon pixels={MOMENT_ICONS[icon]} />}
      <span>{text}</span>
    </>
  );
  return (
    <li className={styles.moment}>
      <span className={styles.smallDot} aria-hidden />
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className={styles.momentBody}>
          {body}
        </a>
      ) : (
        <span className={styles.momentBody}>{body}</span>
      )}
      {media && (
        <div className={styles.momentMedia}>
          <Media media={media} />
        </div>
      )}
    </li>
  );
}

// One point on the line: its year, a title, a few words and a picture or video.
export function Entry({ id, year, version, title, text, dot, children }: { id?: string; year: string; version?: string; title: ReactNode; text?: ReactNode; dot?: string; children?: ReactNode }) {
  return (
    <li id={id} className={styles.entry}>
      <span className={styles.dot} style={dot ? { background: dot } : undefined} aria-hidden />
      <p className={styles.year}>
        {year}
        {version && <span className={styles.version}> · Minecraft {version}</span>}
      </p>
      <h3 className={styles.title}>{title}</h3>
      {text && <p className={styles.text}>{text}</p>}
      {children && <div className={styles.media}>{children}</div>}
    </li>
  );
}

// Today first (the live map), then the story from the beginning: the
// entries oldest first, so the reader gets there without spoilers, and a
// button at the end back up to the map. `entries` are given newest first.
export default function Timeline({ today, entries }: { today?: ReactNode; entries: TimelineEntry[] }) {
  const backToToday = () => {
    const map = document.getElementById('today');
    if (!map) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <ol className={styles.timeline}>
      {today}
      <li className={styles.divider}>How it got here</li>
      {[...entries].reverse().map((e) => [
        <Entry key={`${e.year}-${e.title}`} year={e.year} version={e.version} title={e.title} text={e.text}>
          {e.media && (
            <div className={styles.stack}>
              {(Array.isArray(e.media) ? e.media : [e.media]).map((m, i) => (
                <Media key={i} media={m} />
              ))}
            </div>
          )}
        </Entry>,
        ...(e.moments ?? []).map((m) => <Moment key={`${e.year}-${m.text}`} {...m} />),
      ])}
      <li className={styles.back}>
        <button type="button" onClick={backToToday}>
          ↑ Back to today&apos;s map
        </button>
      </li>
    </ol>
  );
}
