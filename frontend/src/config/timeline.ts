// The Creative city's history, newest first, shown under "Today" (the live
// map) on its page. Images live in public/images/timeline/ (WebP); videos are
// YouTube Shorts. Checked for player names before they go in.
export type TimelineMedia =
  | { type: 'image'; src: string; alt: string }
  // Screenshots two to a row (the first one full width if there's an odd number)
  | { type: 'gallery'; images: { src: string; alt: string }[] }
  | { type: 'shorts'; ids: string[] }
  // A short silent clip in public/images/timeline/ (MP4, with a WebP poster)
  | { type: 'clip'; src: string; poster: string; alt: string }
  // Before/after of the same view, plays by itself, then drag to compare
  | { type: 'compare'; before: string; after: string; beforeLabel?: string; afterLabel?: string; alt: string }

// A smaller moment on the line under an entry, e.g. a video elsewhere
export interface TimelineMoment {
  icon?: 'tiktok'
  text: string
  href?: string
  media?: TimelineMedia // shown under its line
}

export interface TimelineEntry {
  year: string // "2022", or "2016–2017"
  version?: string // the Minecraft version it was built in, e.g. "1.12.2"
  title: string
  text?: string
  media?: TimelineMedia | TimelineMedia[] // several show one under the other
  moments?: TimelineMoment[]
}

export const creativeTimeline: TimelineEntry[] = [
  {
    year: '2022',
    version: '1.17.1',
    title: 'Three cities become one',
    text: 'The first two cities were moved into Gorod, the third, and the space between them was built up until they became a single city.',
    moments: [
      {
        text: 'A field beside the second city becomes a forest park',
        media: { type: 'compare', before: '/images/timeline/forest-before.webp', after: '/images/timeline/forest-after.webp', beforeLabel: 'Before', afterLabel: '2022', alt: 'a flat field beside the second city becomes a forest park' },
      },
      {
        text: "Gorod's empty blocks fill in",
        media: { type: 'compare', before: '/images/timeline/park-before.webp', after: '/images/timeline/park-after.webp', beforeLabel: 'Before', afterLabel: '2022', alt: 'empty city blocks become a park with a pool, an island and towers' },
      },
      {
        text: 'The finished city',
        media: { type: 'shorts', ids: ['c3YCBiGu02E', 'Rl4gHAwp--Y'] },
      },
      {
        icon: 'tiktok',
        text: 'TikTok about the city (in Russian), 77K views',
        href: 'https://www.tiktok.com/@zend1337/video/7109927372253678854',
      },
    ],
  },
  // Dates read from inside the old worlds (when each was created, and when
  // its chunks were saved); the maps are the in-game map items players made.
  {
    year: '2019',
    version: '1.12.2',
    title: 'City #3: Gorod',
    text: 'Started on 6 March 2019 and mostly built that spring and summer.',
    media: [
      { type: 'gallery', images: [
        { src: '/images/timeline/city3-2.webp', alt: 'Wooden houses and gardens beside the beach, seen from above' },
        { src: '/images/timeline/city3-3.webp', alt: 'The twisted glass tower and the treehouse' },
        { src: '/images/timeline/city3-4.webp', alt: 'Houses along the railway by the sea' },
        { src: '/images/timeline/city3-1.webp', alt: 'A copper dome and the streets around it' },
      ] },
    ],
  },
  {
    year: '2017',
    version: '1.7.2',
    title: 'City #2: Some Kind-a Town',
    text: 'Started on 18 March 2017.',
    media: [
      { type: 'gallery', images: [
        { src: '/images/timeline/city2-3.webp', alt: 'The bank, the stadium and the police station' },
        { src: '/images/timeline/city2-1.webp', alt: 'The fountain square in front of the police station' },
        { src: '/images/timeline/city2-2.webp', alt: 'Wooden houses beside a big grey hall' },
      ] },
    ],
  },
  {
    year: '2016',
    version: '1.6.4',
    title: 'City #1: Town Illuminati',
    text: 'Where it all began: started on 8 May 2016 on a flat world and built through that summer and winter.',
    media: [
      { type: 'gallery', images: [
        { src: '/images/timeline/city1-1.webp', alt: 'Rails, lamp posts and a café with a red umbrella on its roof' },
        { src: '/images/timeline/city1-2.webp', alt: 'Two white buildings in the flat fields outside the town' },
      ] },
      { type: 'clip', src: '/images/timeline/city1-railway.mp4', poster: '/images/timeline/city1-railway.webp', alt: 'Along the railway through the first city, past the police station' },
      { type: 'clip', src: '/images/timeline/city1-school.mp4', poster: '/images/timeline/city1-school.webp', alt: 'Friends in a classroom of the school' },
      { type: 'clip', src: '/images/timeline/city1-sunset.mp4', poster: '/images/timeline/city1-sunset.webp', alt: 'Grey buildings along the rails at sunset' },
    ],
  },
]
