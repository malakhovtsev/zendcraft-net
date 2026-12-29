'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { findServer, servers } from '@/config/servers';
import styles from './Header.module.css';

export default function Header() {
  const pathname = usePathname();
  const currentPath = pathname || '/';
  const bgRef = useRef<HTMLDivElement>(null);

  const cleanPathname = currentPath.endsWith('/') && currentPath !== '/'
    ? currentPath.slice(0, -1)
    : currentPath;

  // The server a page belongs to: /creative/ and /creative/mods/ alike
  const section = cleanPathname.split('/')[1] ?? '';
  const backgroundImage = `url("${findServer(section)?.headerImage ?? '/images/header/home.webp'}")`;

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    let ticking = false;

    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        if (bgRef.current) {
          bgRef.current.style.transform = `translate3d(0, ${document.body.scrollTop * 0.35}px, 0)`;
        }
        ticking = false;
      });
    };

    document.body.addEventListener('scroll', handleScroll, { passive: true });
    return () => document.body.removeEventListener('scroll', handleScroll);
  }, []);

  return (
    <header className={styles.header}>
      <div ref={bgRef} className={styles.headerBg} style={{ backgroundImage }} />

      <div className={styles.headerContent}>
        <Link href="/">
          <img src="/images/header/logo.png" alt="ZendCraft.net" className={styles.titleImage} />
        </Link>

        <nav className={styles.nav}>
          {servers.map((server) => (
            <Link
              key={server.slug}
              href={`/${server.slug}`}
              className={`${styles.navLink} ${section === server.slug ? styles.navLinkActive : ''}`}
            >
              {server.nav}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}