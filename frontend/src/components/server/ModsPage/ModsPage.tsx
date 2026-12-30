'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isNew, ModEntry, modEntries, modrinthUrl, useRecommended } from '@/config/mods';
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
    <ol className={styles.list}>
      {mods.map((m) => (
        <li key={m.title}>
          {links ? (
            <a href={modrinthUrl(m)} target="_blank" rel="noreferrer">
              {m.title}
            </a>
          ) : (
            m.title
          )}
          {m.type === 'resourcepack' && <span className={styles.kind}>resource pack</span>}
          {isNew(m) && <span className={styles.new}>New</span>}
        </li>
      ))}
    </ol>
  );
}

// One group in its own panel: a yellow heading with the count, what it means,
// then the numbered list.
function Group({ title, note, mods, links }: { title: string; note: string; mods: ModEntry[]; links?: boolean }) {
  return (
    <section className={styles.group}>
      <h3 className={styles.heading}>
        {title} <span className={styles.count}>{mods.length}</span>
      </h3>
      <p className={styles.note}>{note}</p>
      <ModList mods={mods} links={links} />
    </section>
  );
}

export default function ModsPage({ server }: { server: ServerConfig }) {
  const published = usePublished(server.info);
  const recommended = useRecommended(server.slug);
  const optional = recommended ?? [];
  const required = published?.required ?? [];
  const onServer = published?.mods ?? [];

  return (
    <main className={styles.main}>
      <h2>{server.nav} mods</h2>
      <br />
      {/* How to install, only when there's something players can install */}
      {(required.length > 0 || optional.length > 0) && (
        <>
          <p>
            Install them in your own game. In Prism: <b>Mods → Download mods</b>, or from <b>Modrinth</b>.
          </p>
          <br />
        </>
      )}

      {required.length > 0 && <Group title="Required to join" note="Install these in your game first" mods={required} />}
      {optional.length > 0 && (
        <Group title="Optional" note="Not needed to join, but they make the game look or run better" mods={optional} />
      )}
      {onServer.length > 0 && (
        <Group title="On the server" note="They run fully on the server: nothing to install" mods={onServer} links={false} />
      )}

      {published && recommended && !required.length && !optional.length && !onServer.length && (
        <p>
          <b>Vanilla</b>
        </p>
      )}

      <br />
      <p>
        <Link href={`/${server.slug}/`}>Back to {server.nav}</Link>
      </p>
    </main>
  );
}
