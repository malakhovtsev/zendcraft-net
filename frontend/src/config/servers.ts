// Every server the site shows, in nav order. A page, its nav button and its
// header image come from here, so adding a server starts with an entry.
// Only what the server can't report itself lives here: version and
// difficulty are fallbacks until the game server publishes the real values.

import { creativeTimeline, type TimelineEntry } from './timeline'

export type FlagCode = 'DE' | 'US' | 'FI' | 'EARTH'

// "2026-12" → "Dec 2026", like the site's other short dates.
export const monthYear = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })

// How the page learns the server's status.
export type StatusSource =
  // A server we run: the status API, plus a browser ping to its datacenter.
  | { kind: 'live'; api: string; pingUrl: string; pingPlace: string }
  | { kind: 'coming' } // planned, not running yet
  | { kind: 'paused'; reason: string }
  // A Realm: paid up (Active) or not (Expired, as Realms says), from the
  // date its admin keeps in Discord
  | { kind: 'realm'; api: string }

// A server that can move (/modern setup) publishes its Hetzner location;
// these are what the page shows and pings for each.
export const LOCATIONS: Record<string, { region: ServerConfig['region']; pingUrl: string; pingPlace: string }> = {
  fsn1: { region: { name: 'Germany', flag: 'DE' }, pingUrl: 'https://fsn1-speed.hetzner.com/', pingPlace: 'Germany' },
  ash: { region: { name: 'US East', flag: 'US' }, pingUrl: 'https://ash-speed.hetzner.com/', pingPlace: 'US East' },
  // Where a wake lands when Falkenstein has no machine free
  nbg1: { region: { name: 'Germany', flag: 'DE' }, pingUrl: 'https://nbg1-speed.hetzner.com/', pingPlace: 'Germany' },
  hel1: { region: { name: 'Finland', flag: 'FI' }, pingUrl: 'https://hel1-speed.hetzner.com/', pingPlace: 'Finland' },
  hil: { region: { name: 'US West', flag: 'US' }, pingUrl: 'https://hil-speed.hetzner.com/', pingPlace: 'US West' },
}

export interface ServerConfig {
  slug: string // the page's path, /<slug>/
  nav: string // its button under the logo
  title: string
  // "This is the main <WORD> server", the word explained on hover
  tagline?: { word: string; hint: string }
  headerImage: string
  region: { name: string; flag?: FlagCode }
  status: StatusSource
  // e.g. Version, Difficulty. For a server with `info`, the values it last
  // published replace these, which are only fallbacks.
  details: [label: string, value: string][]
  // What the game server publishes about itself on each wake
  info?: string
  joinOnDiscord?: boolean
  // What it is in "This is the main … server" (a Realm isn't a server)
  noun?: string
  // Every region it can run in (an admin moves it from Discord): the ones
  // it isn't in now are named under Region
  regions?: string[]
  // World map tiles and live player positions, if the world has a map;
  // startRadius opens it on that many blocks around spawn
  map?: { tiles: string; live: string; startRadius?: number }
  // YouTube Shorts with a line above them
  shorts?: { intro: string; ids: string[] }
  // Its history as a timeline under the map, which becomes "Today" (replaces shorts)
  timeline?: TimelineEntry[]
}

export const DISCORD_INVITE = 'https://discord.gg/McyvbNsrED'

export const servers: ServerConfig[] = [
  {
    slug: 'creative',
    nav: 'Creative',
    title: 'Java Edition: Creative Mode',
    tagline: {
      word: 'CREATIVE',
      hint: 'Unlimited blocks, flying and no mobs: just building, in the old city map from 2016 to 2022.',
    },
    headerImage: '/images/header/java-creative.webp',
    region: { name: 'Germany', flag: 'DE' },
    // Hetzner's test server in Falkenstein, the game server's datacenter.
    status: { kind: 'live', api: '/api/servers/creative', pingUrl: 'https://fsn1-speed.hetzner.com/', pingPlace: 'Germany' },
    details: [['Version', '26.4.1']],
    info: '/info/java-creative.json',
    joinOnDiscord: true,
    // The world reaches thousands of blocks past the city; open on the city
    map: { tiles: '/map-tiles/java-creative', live: '/live/java-creative.json', startRadius: 500 },
    timeline: creativeTimeline,
  },
  {
    slug: 'modern',
    nav: 'Modern',
    title: 'Java Edition: Modern Survival',
    tagline: {
      word: 'MODERN',
      hint: 'Survival on the newest version of Minecraft.',
    },
    // Until it has its own picture
    headerImage: '/images/header/java-modern.webp',
    region: { name: 'Germany', flag: 'DE' },
    // Hetzner's test server in Falkenstein, the game server's datacenter.
    status: { kind: 'live', api: '/api/servers/modern', pingUrl: 'https://fsn1-speed.hetzner.com/', pingPlace: 'Germany' },
    details: [
      ['Version', '26.4.1'],
      ['Difficulty', 'NORMAL'],
      // Changes with each reset (a new season)
      ['World started', monthYear('2026-12')],
    ],
    info: '/info/java-modern.json',
    regions: ['Germany', 'US East'],
    joinOnDiscord: true,
    map: { tiles: '/map-tiles/java-modern', live: '/live/java-modern.json' },
  },
  {
    slug: 'classic',
    nav: 'Classic',
    title: 'Java Edition: OG Survival',
    tagline: {
      word: 'NOSTALGIA',
      hint: 'Picked as one of the first and most nostalgic versions among most of our friends.',
    },
    headerImage: '/images/header/java-og.webp',
    region: { name: 'Germany', flag: 'DE' },
    // Hetzner's test server in Falkenstein, the game server's datacenter.
    status: { kind: 'live', api: '/api/servers/classic', pingUrl: 'https://fsn1-speed.hetzner.com/', pingPlace: 'Germany' },
    details: [
      ['Version', '1.5.2'],
      ['Difficulty', 'NORMAL'],
    ],
    info: '/info/java-1.5.2.json',
    joinOnDiscord: true,
    map: { tiles: '/map-tiles/java-1.5.2', live: '/live/java-1.5.2.json' },
  },
  {
    slug: 'bedrock',
    nav: 'Bedrock',
    title: 'Bedrock Edition: Realm',
    noun: 'Realm',
    tagline: {
      word: 'SURVIVAL',
      hint: "The only edition that's always on the newest version and on every platform at the same time.",
    },
    headerImage: '/images/header/bedrock.webp',
    // A Realm runs near whoever joins, so it has no one region
    region: { name: 'Automatic', flag: 'EARTH' },
    status: { kind: 'realm', api: '/api/realm' },
    joinOnDiscord: true,
    details: [
      ['Achievements', 'ON'],
      ['Show Coordinates', 'ON'],
      ['Difficulty', 'EASY'],
      ['Game mode', 'SURVIVAL'],
    ],
  },
]

export const findServer = (slug: string) => servers.find((s) => s.slug === slug)
