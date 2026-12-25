'use client'

import { useEffect, useRef, useState } from 'react'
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
  players?: [number, number][] // where players last were; nobody named
  renderedAt?: string
}

interface WorldMapProps {
  tilesUrl: string // folder with {z}/{x}/{y}.png and map.json
}

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

const WorldMap = ({ tilesUrl }: WorldMapProps) => {
  const container = useRef<HTMLDivElement>(null)
  const [meta, setMeta] = useState<MapMeta | null>(null)
  const [error, setError] = useState(false)
  const [cursor, setCursor] = useState<[number, number] | null>(null)

  useEffect(() => {
    fetch(`${tilesUrl}/map.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setMeta)
      .catch(() => setError(true))
  }, [tilesUrl])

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

      map = L.map(container.current, {
        crs: L.CRS.Simple,
        minZoom: 0,
        maxZoom: meta.maxZoom + 2,
        maxBounds: land.pad(0.3),
        scrollWheelZoom: false, // the page scrolls past it; zoom with the buttons or pinch
        attributionControl: false,
        zoomSnap: 0.25, // so the explored land can fill the frame
        zoomDelta: 1,
      })
      L.tileLayer(`${tilesUrl}/{z}/{x}/{y}.png`, {
        tileSize: meta.tileSize,
        maxNativeZoom: meta.maxZoom,
        bounds,
        noWrap: true,
        errorTileUrl: BLANK, // unexplored areas have no tile
        className: styles.pixelated,
      }).addTo(map)

      L.circleMarker(toLatLng(meta.spawn[0], meta.spawn[1]), {
        radius: 6,
        color: '#000',
        weight: 2,
        fillColor: '#ffff55',
        fillOpacity: 1,
      })
        .bindTooltip('Spawn', { direction: 'top', offset: [0, -6] })
        .addTo(map)

      const head = L.icon({ iconUrl: '/images/map/head.svg', iconSize: [16, 16], className: styles.head })
      for (const [x, z] of meta.players ?? []) {
        L.marker(toLatLng(x + 0.5, z + 0.5), { icon: head, keyboard: false })
          .bindTooltip('A player was last here', { direction: 'top', offset: [0, -8] })
          .addTo(map)
      }

      map.fitBounds(land)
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
      map?.remove()
    }
  }, [meta, tilesUrl])

  if (error) return <p>The map isn&apos;t available right now.</p>

  return (
    <div className={styles.frame}>
      <div ref={container} className={styles.map} />
      <div className={styles.footer}>
        <span>{cursor ? `X ${cursor[0]}  Z ${cursor[1]}` : 'Hover the map for coordinates'}</span>
        {meta?.renderedAt && <span>Updated {new Date(meta.renderedAt).toLocaleDateString()}</span>}
      </div>
    </div>
  )
}

export default WorldMap
