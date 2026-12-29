'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isNew, ModEntry, modEntries, modrinthUrl, recommendedFor } from '@/config/mods';
import { ServerConfig } from '@/config/servers';
import styles from './ModsPage.module.css';

// What the server last published: every mod it runs, and the ones players
// need too (absent when it can't tell).
interface Published {
  mods: ModEntry[];
  required?: ModEntry[];
}

function usePublished(info?: string) {
  const [published, setPublished] = useState<Published | null>(null);
  useEffect(() => {
    if (!info) return;
    fetch(info)
      .then((r) => (r.ok ? r.json() : {}))
      .then((i: { mods?: unknown; clientMods?: unknown }) =>
        setPublished({ mods: modEntries(i.mods), required: i.clientMods === undefined ? undefined : modEntries(i.clientMods) }),
      )
      .catch(() => setPublished({ mods: [] }));
  }, [info]);
  return published;
}

function ModList({ mods, links = true }: { mods: ModEntry[]; links?: boolean }) {
  return (
    <ul className={styles.list}>
      {mods.map((m) => (
        <li key={m.title}>
          {links ? (
            <a href={modrinthUrl(m)} target="_blank" rel="noreferrer">
              {m.title}
            </a>
          ) : (
            m.title
          )}
          {isNew(m) && <span className={styles.new}>New</span>}
        </li>
      ))}
    </ul>
  );
}

export default function ModsPage({ server }: { server: ServerConfig }) {
  const published = usePublished(server.info);
  const optional = recommendedFor(server.slug);
  const required = published?.required ?? [];
  const onServer = published?.mods ?? [];

  return (
    <main className={styles.main}>
      <h2>{server.nav} mods</h2>
      <br />
      <p>
        Install them in your own game. In Prism: <b>Mods → Download mods</b>, or from <b>Modrinth</b>.
      </p>
      <br />

      {required.length > 0 && (
        <section>
          <h3>Required to join</h3>
          <ModList mods={required} />
        </section>
      )}

      {optional.length > 0 && (
        <section>
          <h3>Optional</h3>
          <p className={styles.note}>Not needed to join, but they make the game look or run better</p>
          <ModList mods={optional} />
        </section>
      )}

      {onServer.length > 0 && (
        <section>
          <h3>On the server</h3>
          <p className={styles.note}>They run fully on the server: nothing to install</p>
          <ModList mods={onServer} links={false} />
        </section>
      )}

      {published && !required.length && !optional.length && !onServer.length && <p>No mods: plain Minecraft.</p>}

      <br />
      <p>
        <Link href={`/${server.slug}/`}>Back to {server.nav}</Link>
      </p>
    </main>
  );
}
