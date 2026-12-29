# Game servers

Each game server only exists while people play. Between sessions there is no machine at all, just the world in a versioned S3 bucket, so it costs close to nothing for most of the year.

* **Wake:** `/wake-up` in Discord (or the button on GitHub) runs a [GitHub Actions workflow](../.github/workflows/game-server-wake.yml) that creates a fresh Hetzner server whose [cloud-init](../game-server/render-user-data.py) installs its Java, restores the world from S3, starts Minecraft as a locked-down systemd service under its own user, enables the firewall, and points its address (`java.zendcraft.net` for Classic, `creative.zendcraft.net` for Creative, in Germany and Virginia) at the new machine. Playable in about a minute. Each server is an entry in [`servers.json`](../game-server/servers.json) (machine, port, address, Java, memory, idle time, Discord category and wake role) that the workflow, the cloud-init and Terraform all read; each gets its own AWS key, limited to its own backups and site files, and servers can be awake at the same time.
* **Sleep:** a [timer on the server](../game-server/zendcraft.py) pings it every 5 minutes; after 30 minutes without players (every server; Hetzner bills each started hour, so a shorter wait saves about an hour per session) it stops Minecraft, uploads the world, reads the upload back to verify it, and only then deletes the server through the Hetzner API. If the backup fails, the server stays up. While it saves and deletes itself, it carries a `state=sleeping` label on Hetzner: it counts as asleep, and a wake that comes in meanwhile waits for it to be gone before building the new one, so the new server always restores that last backup and two machines never share a world. While it runs, it also backs up nightly, pausing world saves (`save-off` / `save-all`) around the copy. Woken from Discord, the `/wake-up` reply edits itself to say when Minecraft is ready (the bot leaves the reply's token in SSM for the wake workflow, since workflow inputs are public); problems such as a failed backup go to an admin-only Discord channel through a webhook.
* **Limits:** a wake lasts at most 12 hours, players or not: players get a chat warning about 10 minutes ahead, then the server sleeps as usual (they can wake it again). Every 6 hours a [watch workflow](../.github/workflows/game-server-watch.yml) looks for any machine up longer than 13 hours, which can only be stuck (say, a backup that keeps failing), and tells the admin channel with the cost so far, on every run until it's gone. With Hetzner's monthly caps, the most a stuck server can ever cost is its cap ($6.49 for cx23, $9.99 for cx33).
* **Status:** the API asks Hetzner (read-only token) whether the server exists, so the site shows *Sleeping* or *Waking up…* instead of *Offline*; *Offline* then means something is actually wrong.

## The agent

Everything a server does for itself (restore, backups, sleep, play events, stats, admin commands) is one Python script, [`zendcraft.py`](../game-server/zendcraft.py). It isn't part of the user data (Hetzner caps that at 32 KiB): each new server downloads it from GitHub at the exact commit the wake ran from and checks it against a SHA-256 the user data carries, so a server runs exactly the reviewed code of that moment. If that fails, the server deletes itself before touching the world. A change to the agent reaches each server at its next wake.

If Minecraft crashes, the agent posts it to the admin channel: a crash report's description and the first lines of its error, or, when Minecraft died without one (out of memory, Java itself) and systemd restarted it, why. Crash reports restored with the backup aren't reposted, and stops on purpose (sleep, `/restart`) count as neither.

## Adding a server

1. Add an entry to [`game-server/servers.json`](../game-server/servers.json): machine type and location, port, address, Java package, memory, idle time, Discord category and wake role, and `"map": true` for a world map.
2. In Namecheap (Advanced DNS), add an **A + Dynamic DNS Record** for its `dnsHost` (any IP, 1 min TTL) before anyone tries the address: the server only updates an existing record, and a lookup before it exists is cached as "no such name" for an hour.
3. Add its page to [`frontend/src/config/servers.ts`](../frontend/src/config/servers.ts).
4. `terraform apply` in [`infra/`](../infra/) (its AWS key, backups, command queue, bot config), then `npm run discord:register` in `backend/` for the server choices in admin commands.
5. Upload a world to `<id>/world.tar.gz` in the backups bucket if it has one, and wake it.

See [AGENTS.md](../AGENTS.md) for the rules (the 32 KiB user-data limit, never deleting an unverified backup).

## Server software and mods

The backup holds the whole server folder, not just the world, so a server's jar, mod loader and mods come back with it on every wake; nothing is downloaded per wake. Creative and Modern take their software from a setup (`/creative setup`, `/modern setup`); Creative runs Fabric with WorldEdit, Lithium, FerriteCore and Distant Horizons, and its story (from the 2022 Forge world to 26.4.1) is in its `history` in `servers.json`. To change a server's software, change its folder on a running server and let the next backup carry it.

A server marked `configurable` in `servers.json` (Modern) is set from Discord instead, with `/modern setup` (see [discord-bot.md](discord-bot.md)). The bot resolves everything when an admin asks and pins it in `<id>/setup.json` next to the backups: Mojang's server jar for the release (with its SHA-1), Fabric's server launcher (SHA-256 computed by the bot, since Fabric publishes none) and each Modrinth mod plus its required dependencies (Modrinth's SHA-512). On restore, before Minecraft starts, the agent compares the saved setup's `id` with the installed one (`zendcraft-setup.json`, in the server folder so it travels with the backup); if they differ it downloads every file, only from Mojang, Fabric or Modrinth, checks each hash, and only then swaps the jars and the `mods/` folder. If anything fails, nothing changes: the server runs its previous setup and the admins are warned. The wake installs the Java the setup needs (17, 21 or 25), and creates the setup's machine if it names one:

| | 4 GB (heap 1–3 GB) | 8 GB (heap 2–6 GB) |
|---|---|---|
| Germany (`fsn1`) | cx23, $0.010/h | cx33, $0.016/h |
| US East (`ash`) | cpx21, $0.060/h | cpx31, $0.118/h |

Germany's shared-CPU types aren't sold in the US, hence the price gap. The workflow refuses any other location or type, and a setup without a machine gets `servers.json`'s. The server publishes its location in `info/<id>.json`, so the website shows the right region and pings the right datacenter; the DNS name follows it on each wake. Versions only go up, because Minecraft upgrades a world but can't open one from a newer version; going down will be `/modern reset`.

Every server also gets the ZendCraft logo as its icon in Minecraft's server list ([`server-icon.png`](../game-server/server-icon.png), 64×64): fetched with the agent at the wake's commit and checked against its SHA-256, then copied into the server folder on restore unless the world brings its own (1.7+ shows it; 1.5.2 ignores it). A failed download only means no icon.

Modern started with no world to restore, and a restore refuses an archive without `world/level.dat`, so its first backup was made by hand: Mojang's server jar (checked against the manifest's SHA-1), `eula.txt`, `server.properties`, and a world generated by running it once, packed like the agent packs (`tar -C <dir> -czf world.tar.gz .`, no macOS metadata) and uploaded with its SHA-256 as `sha256` metadata. A new server needs the same; see Modern's `history` in `servers.json`.

## Rolling back

Every backup (each sleep, and nightly while a server runs) is a version of `<id>/world.tar.gz`; the bucket keeps the 10 newest earlier versions, and older ones for 90 days. Distant Horizons' cache of far terrain (`DistantHorizons.sqlite*`, most of Creative's size) is left out: the mod rebuilds it from the world's chunks and seed after each wake. Once a month, [`health.yml`](../.github/workflows/health.yml) downloads each server's latest backup and checks its SHA-256 and that it holds a world, posting only problems to the admin channel; it also keeps the scheduled workflows enabled (GitHub turns them off in a public repo after 60 days without commits). The scheduled workflows (this one, the map render and the stuck-server watch) tell the admin channel when a run fails. Game servers can upload but never delete, so a compromised server can't erase the history. `/rollback` in the admin channel lists them and restores one while the server sleeps (see [Discord bot](discord-bot.md)); the next `/wake-up` starts from it, and the map redraws from it.
