import Link from 'next/link';
import WorldMap from '@/components/map/WorldMap/WorldMap';
import styles from '../../serverPage.module.css';

export const metadata = { title: 'World map · Classic · ZendCraft' };

export default function ClassicMapPage() {
  return (
    <main className={styles.serverMain}>
      <h2>Classic World Map</h2>
      <br />
      <p>
        The land around spawn, redrawn from the latest world backup. Further out stays unexplored, for you to find.
      </p>
      <br />
      <WorldMap tilesUrl="/map-tiles/java-1.5.2" />
      <br />
      <p>
        <Link href="/classic">← Back to the server</Link>
      </p>
    </main>
  );
}
