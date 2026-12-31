# World map

one [renderer](../map/render.py) for every Java world since 1.2: 1.5.2's numeric block IDs (which current tools mostly don't read), 1.13+ block palettes (including 1.18+ and 26.x, which moved the overworld to `dimensions/minecraft/overworld/region`, the spawn to `spawn.pos` and writes palette entries in new shapes), and upgraded worlds that mix both. It draws every explored chunk top-down, shaded by relief and water depth, and cuts it into tiles. 1.13+ block colours are [worked out](../map/blocks.py) from the matching Minecraft client, which it downloads from Mojang and checks: each block's top texture, averaged; terrain uses the same colours as Classic so both maps read alike. Every new backup of a server with `"map": true` (each sleep, and nightly while it runs) makes S3 call a [tiny Lambda](../infra/map_trigger.tf) that starts the [map workflow](../.github/workflows/map-render.yml) for that server, which redraws it if the world changed; its page embeds it with Leaflet (Creative's opens on the city rather than everything explored). On phones it's at most half the screen tall, and one finger scrolls the page while two move and zoom the map (a one-finger touch shows a hint saying so): a map filling the screen used to trap the scroll. While anyone is online, the game server's agent publishes where they are (no names or skins, shuffled) to one small file behind CloudFront, read from the player files, so they move at each autosave (about every 45 s on 1.5.2, every 5 minutes on modern versions). The file is written again at least once a minute even when nobody moved, a heartbeat: the page hides heads from a file older than 2 minutes, taking it for a server that stopped updating it. The page only polls it while the server is online, and shows generic heads.

To render a world locally:

```bash
pip install -r map/requirements.txt
python map/render.py path/to/world out/tiles --client-jar auto   # 1.13+ worlds fetch their client for colours
```
