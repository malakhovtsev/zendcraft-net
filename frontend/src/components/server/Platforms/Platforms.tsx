import Hint from '@/components/ui/Hint/Hint';
import styles from './Platforms.module.css';

// Where a server can be played, as small pixel icons drawn here (one
// character per pixel, '.' empty), after each platform's well-known mark.
const COLORS: Record<string, string> = {
  w: '#f2f2f2', // white, like the site's text
  k: '#2c2c2c', // dark grey: the shadow (solid black) still shows around it
  g: '#a8a8a8', // grey: the penguin's beak and feet
};

const ICONS: Record<string, { name: string; pixels: string[] }> = {
  windows: {
    name: 'Windows',
    pixels: [
      'wwwww.wwwww',
      'wwwww.wwwww',
      'wwwww.wwwww',
      'wwwww.wwwww',
      'wwwww.wwwww',
      '...........',
      'wwwww.wwwww',
      'wwwww.wwwww',
      'wwwww.wwwww',
      'wwwww.wwwww',
      'wwwww.wwwww',
    ],
  },
  mac: {
    name: 'macOS',
    pixels: [
      '......kk...........',
      '.....kk............',
      '...................',
      '..www.www..........',
      '.wwwwwwwww.........',
      'wwwwwwwww..........',
      'wwwwwwww...........',
      'wwwwwwww....www.www',
      'wwwwwwwww...w.w.w..',
      '.wwwwwwwww..w.w.www',
      '.wwwwwwwww..w.w...w',
      '..www.www...www.www',
    ],
  },
  linux: {
    name: 'Linux',
    pixels: [
      '....kkkk....',
      '...kkkkkk...',
      '...kwkkwk...',
      '...kkggkk...',
      '...kkwwkk...',
      '..kkwwwwkk..',
      '..kwwwwwwk..',
      '.kkwwwwwwkk.',
      '.kwwwwwwwwk.',
      '.kwwwwwwwwk.',
      'gggkwwwwkggg',
      'gggg....gggg',
    ],
  },
  android: {
    name: 'Android and Chromebooks',
    pixels: [
      '..w......w..',
      '...w....w...',
      '...wwwwww...',
      '..wwwwwwww..',
      '.wwkwwwwkww.',
      '.wwwwwwwwww.',
      'wwwwwwwwwwww',
    ],
  },
  ios: {
    name: 'iPhone and iPad',
    pixels: [
      '......kk...',
      '.....kk....',
      '...........',
      '..www.www..',
      '.wwwwwwwww.',
      'wwwwwwwww..',
      'wwwwwwww...',
      'wwwwwwww...',
      'wwwwwwwww..',
      '.wwwwwwwww.',
      '.wwwwwwwww.',
      '..www.www..',
    ],
  },
  xbox: {
    name: 'Xbox',
    pixels: [
      '...wwwwww...',
      '....wwww....',
      '.ww..ww..ww.',
      'www......www',
      'www......www',
      'www..ww..www',
      'ww..wwww..ww',
      'ww.wwwwww.ww',
      'w..wwwwww..w',
      '..wwwwwwww..',
      '..wwwwwwww..',
      '....wwww....',
    ],
  },
  playstation: {
    name: 'PlayStation',
    pixels: [
      '......ww........',
      '......wwwww.....',
      '......ww..ww....',
      '......ww..ww....',
      '......ww..ww....',
      '......ww.www....',
      '......ww.ww.....',
      '...ww.ww........',
      '.ww...ww.wwwww..',
      'w.....ww......w.',
      '.wwww.ww.wwwww..',
      '......ww.ww.....',
    ],
  },
  switch: {
    name: 'Nintendo Switch',
    pixels: [
      '.wwww..wwww.',
      'w....w.wwwww',
      'w.ww.w.wwwww',
      'w.ww.w.wwwww',
      'w....w.wwwww',
      'w....w.wwwww',
      'w....w.wwwww',
      'w....w.wwkkw',
      'w....w.wwkkw',
      'w....w.wwwww',
      'w....w.wwwww',
      '.wwww..wwww.',
    ],
  },
};

export type Platform = keyof typeof ICONS;

// Draws a pixel grid (see COLORS); also used by the timeline's small icons
export function Icon({ pixels }: { pixels: string[] }) {
  const width = pixels[0].length;
  return (
    <svg className={styles.icon} viewBox={`0 0 ${width} 12`} width={width * 2} height={24} shapeRendering="crispEdges" aria-hidden>
      {pixels.flatMap((row, y) =>
        [...row].map((c, x) => (c === '.' ? null : <rect key={`${x}-${y}`} x={x} y={y + Math.ceil((12 - pixels.length) / 2)} width={1} height={1} fill={COLORS[c]} />)),
      )}
    </svg>
  );
}

export default function Platforms({ on }: { on: Platform[] }) {
  return (
    <span className={styles.platforms}>
      {on.map((id) => ICONS[id]).map((icon) => (
        <Hint key={icon.name} text={icon.name} underline={false}>
          <span role="img" aria-label={icon.name}>
            <Icon pixels={icon.pixels} />
          </span>
        </Hint>
      ))}
    </span>
  );
}
