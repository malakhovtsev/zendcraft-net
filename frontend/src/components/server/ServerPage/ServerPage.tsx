'use client';

import { useCallback, useEffect, useState } from 'react';
import Flag from '@/components/server/Flag/Flag';
import Platforms from '@/components/server/Platforms/Platforms';
import Hint from '@/components/ui/Hint/Hint';
import WorldMap from '@/components/map/WorldMap/WorldMap';
import YouTubeShorts from '@/components/media/YouTubeShorts/YouTubeShorts';
import Timeline, { Entry } from '@/components/server/Timeline/Timeline';
import ServerStatus, { ServerStatusData } from '@/components/server/ServerStatus/ServerStatus';
import { DISCORD_INVITE, LOCATIONS, ServerConfig } from '@/config/servers';
import styles from './ServerPage.module.css';
import { modEntries, modLabel, useRecommended } from '@/config/mods';

const POLL_MS = 10_000;

// Preview without a real server (servers with a live status only):
//   ?test-players-count=3   online with 3 players
//   ?test-state=sleeping    or waking / offline / unavailable
//   ?test-ping=250          signal bars for a 250 ms ping
//   ?test-uptime=80         online for 1 h 20 min (with test-players-count)
function testPing(): number | null {
  const ping = new URLSearchParams(window.location.search).get('test-ping');
  return ping === null ? null : Math.max(0, Number(ping) || 0);
}

function testStatus(): ServerStatusData | null {
  const params = new URLSearchParams(window.location.search);
  const players = params.get('test-players-count');
  const state = params.get('test-state');
  if (state === 'sleeping' || state === 'waking' || state === 'offline' || state === 'unavailable') {
    return { state, online: false, playerCount: 0 };
  }
  if (players !== null) {
    const uptime = Number(params.get('test-uptime'))
    const since = uptime > 0 ? new Date(Date.now() - uptime * 60_000).toISOString() : null
    return { state: 'online', online: true, playerCount: Math.max(0, Number(players) || 0), maxPlayers: 20, since };
  }
  return null;
}

// Polls the status API, for servers we run.
function useLiveStatus(api: string | null) {
  const [status, setStatus] = useState<ServerStatusData | null>(null);
  const [loading, setLoading] = useState(api !== null);

  useEffect(() => {
    if (!api) return;
    const test = testStatus();
    if (test) {
      setStatus(test);
      setLoading(false);
      return;
    }
    const fetchStatus = async () => {
      try {
        const response = await fetch(api);
        if (!response.ok) throw new Error(`Status API answered ${response.status}`);
        setStatus(await response.json());
      } catch {
        // The API itself failed; that says nothing about the game server.
        setStatus({ state: 'unavailable', online: false, playerCount: 0 });
      } finally {
        setLoading(false);
      }
    };
    fetchStatus();
    const interval = setInterval(fetchStatus, POLL_MS);
    return () => clearInterval(interval);
  }, [api]);

  return { status, loading };
}

// What a game server publishes about itself on each wake.
interface ServerInfo {
  version?: string
  difficulty?: string
  gameMode?: string
  mods?: string[]
  // The mods players need too (titles, or { title, slug, added }); absent
  // when the server can't tell
  clientMods?: unknown
  location?: string // Hetzner's, e.g. fsn1
  gameRules?: Record<string, boolean | number> // only the ones the world changed
}

// Gamerules in words: Minecraft's own names, a few made friendlier.
const RULE_NAMES: Record<string, string> = {
  tnt_explodes: 'TNT explodes',
  mob_griefing: 'Mob griefing',
  advance_weather: 'Weather cycle',
  advance_time: 'Daylight cycle',
  fire_spread_radius_around_player: 'Fire spread',
  spawn_mobs: 'Mob spawning',
  spawn_monsters: 'Monster spawning',
  show_death_messages: 'Death messages',
  keep_inventory: 'Keep inventory',
  pvp: 'PvP',
}

// A bulleted list for a hover (inside a paragraph, where <ul> can't go).
function bullets(items: string[]) {
  return items.map((item) => (
    <span key={item} className={styles.bullet}>
      • {item}
    </span>
  ))
}

function ruleLine([rule, value]: [string, boolean | number]) {
  const name = RULE_NAMES[rule] ?? rule.charAt(0).toUpperCase() + rule.slice(1).replaceAll('_', ' ')
  const shown =
    typeof value === 'boolean'
      ? value ? 'On' : 'Off'
      : rule === 'fire_spread_radius_around_player' && value === 0
        ? 'Off'
        : String(value)
  return `${name}: ${shown}`
}

// The config's details, with the values the server last published.
function useDetails(server: ServerConfig) {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    if (!server.info) return;
    fetch(server.info)
      .then((r) => (r.ok ? r.json() : null))
      .then(setInfo)
      .catch(() => {}); // keep the fallbacks
  }, [server.info]);

  const published: Record<string, string | undefined> = {
    Version: info?.version,
    Difficulty: info?.difficulty,
    'Game mode': info?.gameMode,
  };
  const details = server.details.map(([label, value]): [string, string] => [label, published[label] || value]);
  const rules = Object.entries(info?.gameRules ?? {}).map(ruleLine).sort();
  return { details, mods: info?.mods ?? [], clientMods: info?.clientMods === undefined ? undefined : modEntries(info.clientMods).map((m) => m.title), rules, place: info?.location ? LOCATIONS[info.location] : undefined };
}

// A Realm's Active or Expired, read once (it changes on paydays, not minutes).
function useRealmStatus(realm: { api: string } | null) {
  const [status, setStatus] = useState<ServerStatusData | null>(null);
  // Its settings as the admin set them in Discord (Achievements, Difficulty…)
  const [settings, setSettings] = useState<Record<string, string>>({});
  // Its Marketplace add-ons, as admins list them with /addon
  const [addons, setAddons] = useState<string[]>([]);
  const api = realm?.api ?? null;

  useEffect(() => {
    if (!api) return;
    fetch(api)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Realm status answered ${r.status}`))))
      .then(({ active, until, expiredOn, settings, addons }: { active: boolean; until: string | null; expiredOn?: string | null; settings?: Record<string, string>; addons?: string[] }) => {
        setSettings(settings ?? {});
        setAddons(addons ?? []);
        setStatus(
          active && until
            ? { online: true, playerCount: 0, activeUntil: until }
            : { online: false, expired: true, expiredOn, playerCount: 0 },
        );
      })
      .catch(() => setStatus({ state: 'unavailable', online: false, playerCount: 0 }));
  }, [api]);

  return { status, settings, addons, loading: api !== null && status === null };
}

export default function ServerPage({ server }: { server: ServerConfig }) {
  const live = server.status.kind === 'live' ? server.status : null;
  const { status: liveStatus, loading } = useLiveStatus(live?.api ?? null);
  const [pingOverride, setPingOverride] = useState<number | null>(null);
  useEffect(() => setPingOverride(testPing()), []);

  const realm = useRealmStatus(server.status.kind === 'realm' ? server.status : null);

  const status: ServerStatusData | null =
    realm.status ??
    (server.status.kind === 'coming'
      ? { online: false, comingSoon: true, playerCount: 0 }
      : server.status.kind === 'paused'
        ? { online: false, paused: true, playerCount: 0, pausedReason: server.status.reason }
        : liveStatus);
  const { details, mods, clientMods, rules, place } = useDetails(server);
  // Mods worth adding on the player's side (also in the Discord status message)
  const recommended = (useRecommended(server.slug) ?? []).map(modLabel);
  // Where it last ran, if it published that (it can move)
  const region = place?.region ?? server.region;
  const RegionFlag = region.flag ? Flag[region.flag] : null;
  const otherRegions = (server.regions ?? []).filter((r) => r !== region.name);
  // A map that can't be loaded (none drawn yet, e.g. a new world) isn't shown
  const [mapMissing, setMapMissing] = useState(false);
  const hideMap = useCallback(() => setMapMissing(true), []);

  return (
    <main className={styles.main}>
      <h2>
        {server.title}
        <Platforms on={server.title.startsWith('Java') ? ['windows', 'mac', 'linux'] : ['windows', 'android', 'ios', 'xbox', 'playstation', 'switch']} />
      </h2>
      <br />

      {server.tagline && (
        <>
          <p>
            This is the main{' '}
            <Hint text={server.tagline.hint}>
              <b>{server.tagline.word}</b>
            </Hint>{' '}
            {server.noun ?? 'server'}
          </p>
          <br />
        </>
      )}

      <ServerStatus
        loading={live ? loading : realm.loading}
        status={status}
        showPlayers={live !== null}
        pingUrl={live ? (place?.pingUrl ?? live.pingUrl) : undefined}
        pingPlace={live ? (place?.pingPlace ?? live.pingPlace) : undefined}
        testPing={live ? pingOverride : null}
      />
      <p>
        Region:{' '}
        {/* A server that can move says where else it can run, on hover */}
        {otherRegions.length > 0 ? (
          <Hint text={`Can also run in ${otherRegions.join(' or ')} on request.`}>
            <b>{region.name}</b>
          </Hint>
        ) : (
          <b>{region.name}</b>
        )}{' '}
        {RegionFlag && <RegionFlag />}
      </p>
      {details.map(([label, configured]) => [label, realm.settings[label] ?? configured]).map(([label, value]) => (
        <p key={label}>
          {label}: <b>{value}</b>
        </p>
      ))}
      {rules.length > 0 && (
        <p>
          Gamerules changed:{' '}
          <Hint text={bullets(rules)}>
            <b>{rules.length}</b>
          </Hint>
        </p>
      )}
      {mods.length > 0 && (
        <p>
          <Hint text="They run fully on the server: players don't install them">
            <span>Server mods</span>
          </Hint>
          :{' '}
          <Hint text={bullets(mods)}>
            <b>{mods.length}</b>
          </Hint>
        </p>
      )}
      {clientMods && clientMods.length > 0 && (
        <p>
          <Hint text="Install these in your game to join">
            <span>Required client mods</span>
          </Hint>
          :{' '}
          <Hint text={bullets(clientMods)}>
            <b>{clientMods.length}</b>
          </Hint>
        </p>
      )}
      {recommended.length > 0 && (
        <p>
          <Hint text="Not needed to join, but they make the game look or run better. All of them are on Modrinth">
            <span>Optional client mods</span>
          </Hint>
          :{' '}
          <Hint text={bullets(recommended)}>
            <b>{recommended.length}</b>
          </Hint>
        </p>
      )}
      {realm.addons.length > 0 && (
        <p>
          Add-ons:{' '}
          <Hint text={bullets(realm.addons)}>
            <b>{realm.addons.length}</b>
          </Hint>
        </p>
      )}
      <br />

      {server.joinOnDiscord && (
        <p>
          Instructions to join are on{' '}
          <strong>
            <a href={DISCORD_INVITE} target="_blank" rel="noreferrer">
              Discord
            </a>
          </strong>
        </p>
      )}

      {(() => {
        const map = server.map && !mapMissing && (
          <WorldMap
            title={
              <Hint text="Everywhere explored so far, redrawn after every session. While the server is online, heads show where players are.">
                <b>World Map</b>
              </Hint>
            }
            tilesUrl={server.map.tiles}
            liveUrl={server.map.live}
            live={!loading && status?.state === 'online'}
            startRadius={server.map.startRadius}
            onUnavailable={hideMap}
            fullBleed={!server.timeline}
          />
        );
        // A history: the map is its first point, "Today"
        if (server.timeline) {
          return (
            <>
              <br />
              <br />
              <Timeline
                today={
                  <Entry id="today" year={String(new Date().getFullYear())} title="Today" text="The city as it is now, live while the server is up. Feel free to move the map around." dot="var(--status-good)">
                    {map}
                  </Entry>
                }
                entries={server.timeline}
              />
            </>
          );
        }
        return (
          <>
            {map && (
              <>
                <br />
                {map}
              </>
            )}
            {/* Join, then the map, then the videos */}
            {server.shorts && (
              <>
                <br />
                <br />
                <p>{server.shorts.intro}</p>
                <br />
                <YouTubeShorts ids={server.shorts.ids} />
              </>
            )}
          </>
        );
      })()}
    </main>
  );
}
