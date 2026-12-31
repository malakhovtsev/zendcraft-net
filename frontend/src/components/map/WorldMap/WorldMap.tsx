'use client'

import { ReactNode, useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import styles from './WorldMap.module.css'

// What map/render.py writes next to the tiles.
interface MapMeta {
  spawn: [number, number]
  origin: [number, number] // block X/Z of the map's top-left corner
  width: number // blocks
  height: number
  explored: [number, number, number, number] // x0, z0, x1, z1 of the drawn land
  maxZoom: number // the zoom where 1 pixel = 1 block
  tileSize: number
  renderedAt?: string
}

interface WorldMapProps {
  tilesUrl: string // folder with {z}/{x}/{y}.png and map.json
  // Where online players are right now ({updatedAt, players: [[x, z]]}, no
  // names), published by the game server about every 45 s.
  liveUrl?: string
  // Only poll it while the server is online.
  live?: boolean
  // Open on this many blocks around spawn instead of all the explored land
  // (for a world explored far beyond where people build).
  startRadius?: number
  // A label inside the map, beside the zoom buttons (the section's title)
  title?: ReactNode
  // Called if the map can't be loaded (none drawn yet), instead of showing
  // an error; the page then leaves the whole section out.
  onUnavailable?: () => void
  // Phones: the full screen width (false inside something indented, like the
  // timeline, where it would stick out past the screen's edge)
  fullBleed?: boolean
}

const SCALE_STEPS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
const LIVE_EVERY_MS = 10_000
const STALE_MS = 2 * 60_000 // older than this, the game server stopped updating it

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

const WorldMap = ({ tilesUrl, liveUrl, live = false, startRadius, title, onUnavailable, fullBleed = true }: WorldMapProps) => {
  const container = useRef<HTMLDivElement>(null)
  const heads = useRef<import('leaflet').LayerGroup | null>(null)
  const project = useRef<((x: number, z: number) => import('leaflet').LatLng) | null>(null)
  const headIcon = useRef<import('leaflet').Icon | null>(null)
  const [ready, setReady] = useState(false)
  const [meta, setMeta] = useState<MapMeta | null>(null)
  const [error, setError] = useState(false)
  const [scaleBar, setScaleBar] = useState<{ blocks: number; px: number } | null>(null)
  const [cursor, setCursor] = useState<[number, number] | null>(null)
  // Phones: a one-finger drag scrolls the page, so say how to move the map
  const [twoFingers, setTwoFingers] = useState(false)
  const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const oneFingerScrolls = useRef(false) // set with the map: Leaflet knows phones
  const onTouch = (e: React.TouchEvent) => {
    clearTimeout(hintTimer.current)
    if (!oneFingerScrolls.current || e.touches.length !== 1) return setTwoFingers(false)
    setTwoFingers(true)
    hintTimer.current = setTimeout(() => setTwoFingers(false), 1500)
  }

  useEffect(() => {
    fetch(`${tilesUrl}/map.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setMeta)
      .catch(() => {
        setError(true)
        onUnavailable?.()
      })
  }, [tilesUrl, onUnavailable])

  useEffect(() => {
    if (!meta || !container.current) return
    let map: import('leaflet').Map | undefined
    let cancelled = false

    // Leaflet touches window on import, so it loads in the browser only.
    import('leaflet').then((L) => {
      if (cancelled || !container.current) return
      // In Leaflet's flat CRS one unit is one pixel at zoom 0, where a pixel
      // covers 2^maxZoom blocks. North (negative Z) is up.
      const scale = 2 ** meta.maxZoom
      const toLatLng = (x: number, z: number) =>
        L.latLng(-(z - meta.origin[1]) / scale, (x - meta.origin[0]) / scale)
      const [ex0, ez0, ex1, ez1] = meta.explored
      const land = L.latLngBounds(toLatLng(ex0, ez1), toLatLng(ex1, ez0))
      const bounds = L.latLngBounds(
        toLatLng(meta.origin[0], meta.origin[1] + meta.height),
        toLatLng(meta.origin[0] + meta.width, meta.origin[1]),
      )

      oneFingerScrolls.current = L.Browser.mobile
      map = L.map(container.current, {
        crs: L.CRS.Simple,
        minZoom: 0,
        maxZoom: meta.maxZoom + 2,
        maxBounds: land.pad(0.3),
        scrollWheelZoom: false, // the page scrolls past it; zoom with the buttons or pinch
        // Phones: one finger scrolls the page, two move and zoom the map
        // (otherwise a map filling the screen traps the scroll)
        dragging: !L.Browser.mobile,
        attributionControl: false,
        zoomSnap: 0.25, // so the explored land can fill the frame
        zoomDelta: 1,
      })
      // Each render reuses the same tile paths, often at a new scale, so the
      // render time goes in the URL: browsers never mix tiles of two renders.
      const version = encodeURIComponent(meta.renderedAt)
      L.tileLayer(`${tilesUrl}/{z}/{x}/{y}.png?v=${version}`, {
        tileSize: meta.tileSize,
        maxNativeZoom: meta.maxZoom,
        bounds,
        noWrap: true,
        errorTileUrl: BLANK, // unexplored areas have no tile
        className: styles.pixelated,
      })
        // Between whole zoom levels tiles are scaled to fractional sizes, and
        // the rounding leaves hairline gaps where the dark background shows
        // as black grid lines. Half a pixel more makes neighbours overlap.
        .on('tileloadstart', (e: import('leaflet').TileEvent) => {
          const size = `${meta.tileSize + 0.5}px`
          e.tile.style.width = size
          e.tile.style.height = size
        })
        .addTo(map)

      L.circleMarker(toLatLng(meta.spawn[0], meta.spawn[1]), {
        radius: 6,
        color: '#000',
        weight: 2,
        fillColor: '#ffff55',
        fillOpacity: 1,
      })
        .bindTooltip('Spawn', { direction: 'top', offset: [0, -6] })
        .addTo(map)

      headIcon.current = L.icon({ iconUrl: '/images/map/head.svg', iconSize: [16, 16], className: styles.head })
      heads.current = L.layerGroup().addTo(map)
      project.current = toLatLng
      setReady(true)

      // A scale bar in blocks: the roundest length that draws 40-120 px wide.
      const updateScale = () => {
        const pxPerBlock = 2 ** map!.getZoom() / scale
        const blocks = SCALE_STEPS.find((b) => b * pxPerBlock >= 40) ?? SCALE_STEPS[SCALE_STEPS.length - 1]
        setScaleBar({ blocks, px: Math.round(blocks * pxPerBlock) })
      }
      map.on('zoomend', updateScale)
      map.fitBounds(
        startRadius
          ? L.latLngBounds(
              toLatLng(meta.spawn[0] - startRadius, meta.spawn[1] + startRadius),
              toLatLng(meta.spawn[0] + startRadius, meta.spawn[1] - startRadius),
            )
          : land,
      )
      updateScale()
      map.on('mousemove', (e) => {
        setCursor([
          Math.floor(e.latlng.lng * scale + meta.origin[0]),
          Math.floor(-e.latlng.lat * scale + meta.origin[1]),
        ])
      })
      map.on('mouseout', () => setCursor(null))
    })

    return () => {
      cancelled = true
      heads.current = null
      setReady(false)
      map?.remove()
    }
  }, [meta, tilesUrl, startRadius])

  // Live heads: polled only while the server is online, cleared otherwise.
  useEffect(() => {
    const layer = heads.current
    if (!ready || !layer) return
    if (!live || !liveUrl) {
      layer.clearLayers()
      return
    }
    let stopped = false
    const update = async () => {
      try {
        const response = await fetch(liveUrl)
        if (!response.ok) throw new Error(String(response.status))
        const data: { updatedAt: string; players: [number, number][] } = await response.json()
        if (stopped) return
        const fresh = Date.now() - Date.parse(data.updatedAt) < STALE_MS
        layer.clearLayers()
        for (const [x, z] of fresh ? data.players : []) {
          import('leaflet').then((L) => {
            if (stopped || !project.current || !headIcon.current) return
            L.marker(project.current(x + 0.5, z + 0.5), { icon: headIcon.current, keyboard: false })
              .bindTooltip('A player is here', { direction: 'top', offset: [0, -8] })
              .addTo(layer)
          })
        }
      } catch {
        if (!stopped) layer.clearLayers()
      }
    }
    update()
    const timer = setInterval(update, LIVE_EVERY_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [ready, live, liveUrl])

  if (error) return <p>The map isn&apos;t available right now.</p>

  return (
    <div className={`${styles.frame} ${fullBleed ? styles.fullBleed : ''}`}>
      {title && <div className={styles.title}>{title}</div>}
      <div ref={container} onTouchStart={onTouch} onTouchMove={onTouch} className={styles.map} />
      {twoFingers && <div className={styles.twoFingers}>Use two fingers to move the map</div>}
      <div className={styles.footer}>
        {cursor ? (
          <span>{`X ${cursor[0]}  Z ${cursor[1]}`}</span>
        ) : (
          <span className={styles.hoverHint}>Hover for coordinates</span>
        )}
        {scaleBar && (
          <span className={styles.scale}>
            <span className={styles.scaleBar} style={{ width: scaleBar.px }} />
            {scaleBar.blocks.toLocaleString()} blocks
          </span>
        )}
        {meta?.renderedAt && <span>{new Date(meta.renderedAt).toLocaleDateString()}</span>}
      </div>
    </div>
  )
}

export default WorldMap
