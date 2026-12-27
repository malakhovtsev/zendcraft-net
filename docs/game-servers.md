# Game servers

Each game server only exists while people play. Between sessions there is no machine at all, just the world in a versioned S3 bucket, so it costs close to nothing for most of the year.

* **Wake:** `/wake-up` in Discord (or the button on GitHub) runs a [GitHub Actions workflow](../.github/workflows/game-server-wake.yml) that creates a fresh Hetzner server whose [cloud-init](../game-server/render-user-data.py) installs its Java, restores the world from S3, starts Minecraft as a locked-down systemd service under its own user, enables the firewall, and points its address (`java.zendcraft.net` for Classic, `creative.zendcraft.net` for Creative, in Germany and Virginia) at the new machine. Playable in about a minute. Each server is an entry in [`servers.json`](../game-server/servers.json) (machine, port, address, Java, memory, idle time, Discord category and wake role) that the workflow, the cloud-init and Terraform all read; each gets its own AWS key, limited to its own backups and site files, and servers can be awake at the same time.
* **Sleep:** a [timer on the server](../game-server/zendcraft.py) pings it every 5 minutes; after the server's idle time without players (2 hours for Classic, 30 minutes for Creative) it stops Minecraft, uploads the world, reads the upload back to verify it, and only then deletes the server through the Hetzner API. If the backup fails, the server stays up. While it saves and deletes itself, it carries a `state=sleeping` label on Hetzner: it counts as asleep, and a wake that comes in meanwhile waits for it to be gone before building the new one, so the new server always restores that last backup and two machines never share a world. While it runs, it also backs up nightly, pausing world saves (`save-off` / `save-all`) around the copy. Woken from Discord, the `/wake-up` reply edits itself to say when Minecraft is ready (the bot leaves the reply's token in SSM for the wake workflow, since workflow inputs are public); problems such as a failed backup go to an admin-only Discord channel through a webhook.
* **Status:** the API asks Hetzner (read-only token) whether the server exists, so the site shows *Sleeping* or *Waking up…* instead of *Offline*; *Offline* then means something is actually wrong.

## The agent

Everything a server does for itself (restore, backups, sleep, play events, stats, admin commands) is one Python script, [`zendcraft.py`](../game-server/zendcraft.py). It isn't part of the user data (Hetzner caps that at 32 KiB): each new server downloads it from GitHub at the exact commit the wake ran from and checks it against a SHA-256 the user data carries, so a server runs exactly the reviewed code of that moment. If that fails, the server deletes itself before touching the world. A change to the agent reaches each server at its next wake.

## Adding a server

1. Add an entry to [`game-server/servers.json`](../game-server/servers.json): machine type and location, port, address, Java package, memory, idle time, Discord category and wake role, and `"map": true` for a world map.
2. Add its page to [`frontend/src/config/servers.ts`](../frontend/src/config/servers.ts).
3. `terraform apply` in [`infra/`](../infra/) (its AWS key, backups, command queue, bot config), then `npm run discord:register` in `backend/` for the server choices in admin commands.
4. Upload a world to `<id>/world.tar.gz` in the backups bucket if it has one, and wake it.

See [AGENTS.md](../AGENTS.md) for the rules (the 32 KiB user-data limit, never deleting an unverified backup).

## Server software and mods

The backup holds the whole server folder, not just the world, so a server's jar, mod loader and mods come back with it on every wake; nothing is downloaded per wake. Creative runs Fabric with server-side WorldEdit (players join with plain 1.17.1); how it was installed and the versions are in its `history` in `servers.json`. To change a server's software, change its folder on a running server and let the next backup carry it.

## Rolling back

Every backup (each sleep, and nightly while a server runs) is a version of `<id>/world.tar.gz`; the bucket keeps the 10 newest earlier versions, and older ones for 90 days. Game servers can upload but never delete, so a compromised server can't erase the history. `/rollback` in the admin channel lists them and restores one while the server sleeps (see [Discord bot](discord-bot.md)); the next `/wake-up` starts from it, and the map redraws from it.
