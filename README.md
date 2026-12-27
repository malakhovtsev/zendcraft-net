<a href="https://zendcraft.net" target="_blank">
  <img src="https://github.com/user-attachments/assets/3b7436bd-6489-44c2-9489-43a9949801cb" width="500" />
</a>

<hr>

**ZendCraft** is a private Minecraft server community designed for whitelisted friends. This repository contains the web portal that provides real-time server status, connection instructions, and community links for our different game modes.

* **Nostalgia Server:** Classic Java 1.5.2 support (Ubuntu on Hetzner).
* **Java Edition:** Creative Mode, the old city world on Java 1.17.1 (Ubuntu on Hetzner, US East).
* **Bedrock Edition:** Survival on a Minecraft Realm.

## Screenshots

The Classic page while the server is online: live status, player count, signal bars from your own ping, and the whole explored world.

<img src="docs/screenshots/classic.png" width="700" alt="Classic server page: status online with 3 players, and the world map" />

Zoomed in near spawn: generic heads show where online players are (no names), refreshed about every 45 seconds. The scale bar is in blocks.

<img src="docs/screenshots/map.png" width="700" alt="World map zoomed in near spawn with three anonymous player heads" />

<details>
<summary>Home page</summary>

<img src="docs/screenshots/home.png" width="700" alt="ZendCraft home page" />
</details>

<sub>Screenshots use sample data: three players online at made-up spots.</sub>

---

## System Architecture

Everything is served from `zendcraft.net` through a single CloudFront distribution:

```
                          ┌─ /*              → S3 (static Next.js export, private, read by CloudFront only)
browser ─ HTTPS ─ CloudFront ─ /api/discord/*  → Lambda (Discord bot: /status, /wake-up, admin commands)
                          └─ /api/*          → Lambda (Express in a container) ─ legacy ping → Minecraft server
```

1. **Frontend:** A Next.js (TypeScript) site exported as static files to S3. `www.zendcraft.net` permanently redirects to `zendcraft.net` through a CloudFront Function. Every server page is built from [one config](frontend/src/config/servers.ts) by a shared component, so a new server starts as an entry there. Version, difficulty and game mode come from the server itself: on each wake its agent reads them from the server list ping and `server.properties` (and lists any mods) and publishes them for the page, which falls back to the config before a server's first wake. Server pages show signal bars from the visitor's real round trip to the game server's datacenter, timed in the browser against Hetzner's test server there.
2. **API:** A Node.js/Express service that reports every game server's status (`GET /api/servers`, or one with `/api/servers/:slug`), from the server list Terraform builds out of `servers.json`: asleep if Hetzner has no machine for it, otherwise from the pre-1.7 [server list ping](backend/src/minecraft/legacyPing.ts), implemented directly over TCP.
3. **Edge:** CloudFront terminates TLS with an auto-renewing ACM certificate and forwards `/api/*` uncached to the backend.
4. **Serverless backend:** The API image runs on AWS Lambda through [Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter), so the same Express app and [Dockerfile](backend/Dockerfile) also run as a plain container. CloudFront reaches it through a Lambda function URL that only accepts requests signed by CloudFront (Origin Access Control), and it costs nothing while idle.
5. **On-demand game server:** The 1.5.2 server only exists while people play. Between sessions there is no server at all, just its world in a versioned S3 bucket, so it costs close to nothing for most of the year.
   * **Wake:** `/wake-up` in Discord (or the button on GitHub) runs a [GitHub Actions workflow](.github/workflows/game-server-wake.yml) that creates a fresh Hetzner server whose [cloud-init](game-server/render-user-data.py) installs its Java, restores the world from S3, starts Minecraft as a locked-down systemd service under its own user, enables the firewall, and points its address (`java.zendcraft.net` for Classic, `creative.zendcraft.net` for Creative, in Germany and Virginia) at the new machine. Playable in about a minute. Each server is an entry in [`servers.json`](game-server/servers.json) (machine, port, address, Java, memory, idle time, Discord category and wake role) that the workflow, the cloud-init and Terraform all read; each gets its own AWS key, limited to its own backups and site files, and servers can be awake at the same time.
   * **Sleep:** a [timer on the server](game-server/zendcraft.py) pings it every 5 minutes; after 2 hours without players it stops Minecraft, uploads the world, reads the upload back to verify it, and only then deletes the server through the Hetzner API. If the backup fails, the server stays up. While it saves and deletes itself, it carries a `state=sleeping` label on Hetzner: it counts as asleep, and a wake that comes in meanwhile waits for it to be gone before building the new one, so the new server always restores that last backup and two machines never share a world. While it runs, it also backs up nightly, pausing world saves (`save-off` / `save-all`) around the copy. Woken from Discord, the `/wake-up` reply edits itself to say when Minecraft is ready (the bot leaves the reply's token in SSM for the wake workflow, since workflow inputs are public); problems such as a failed backup go to an admin-only Discord channel through a webhook.
   * **Status:** the API asks Hetzner (read-only token) whether the server exists, so the site shows *Sleeping* or *Waking up…* instead of *Offline*; *Offline* then means something is actually wrong.
6. **Play sessions:** an [agent on the game server](game-server/zendcraft.py) follows the Minecraft log (`server.log` before 1.7, `logs/latest.log` after) and reports joins, leaves and stops to `POST /api/game-events` (a shared token in its own header, since CloudFront signs the request on to Lambda with `Authorization`; the agent only moves on once events are accepted). The API keeps who's online and every finished session in DynamoDB, on demand and inside the free tier, and replaying an event changes nothing. Past sessions were [imported](backend/src/sessions/import.ts) from Minecraft 1.5.2's `server.log`, back to July 2025.
7. **World map:** one [renderer](map/render.py) for every Java world since 1.2: 1.5.2's numeric block IDs (which current tools mostly don't read), 1.13+ block palettes (including 1.18+), and upgraded worlds that mix both. It draws every explored chunk top-down, shaded by relief and water depth, and cuts it into tiles. 1.13+ block colours are [worked out](map/blocks.py) from the matching Minecraft client, which it downloads from Mojang and checks: each block's top texture, averaged; terrain uses the same colours as Classic so both maps read alike. Every new backup of a server with `"map": true` (each sleep, and nightly while it runs) makes S3 call a [tiny Lambda](infra/map_trigger.tf) that starts the [map workflow](.github/workflows/map-render.yml) for that server, which redraws it if the world changed; its page embeds it with Leaflet (Creative's opens on the city rather than everything explored). While anyone is online, the game server's agent publishes where they are (no names or skins, shuffled) about every 45 s, the server's autosave interval, to one small file behind CloudFront; the page only polls it while the server is online, and shows generic heads.
8. **Discord bot:** Discord delivers slash commands as signed HTTPS requests, so the [bot](backend/src/discord/) is a small Node Lambda with no gateway connection to keep alive: it checks Discord's Ed25519 signature and works out the server from the category of the channel the command was used in (each server has its own category, set in `servers.json`). `/status` reports that server with the same logic as the site, or every server when used elsewhere; `/wake-up` lets members with that server's role start the wake workflow, with a GitHub token limited to that repository's Actions. Admin commands only run in the admin-only channel, since their replies name players; Discord shows who ran each one, so the channel doubles as the admin log. `/list` (who's on each server) and `/check <nickname>` (on now, last seen, time played, whitelisted/op/banned) read the play sessions, so they work while servers sleep. `/whitelist add|remove|show`, `/kick`, `/op`, `/deop`, `/sleep` and `/restart` go on the server's own SQS queue; its agent runs them on the Minecraft console (nicknames are checked on both sides, so nothing else reaches the console) and edits the result into the admin's reply. A whitelist or op change made while a server sleeps waits on the queue for its next wake. `/op` warns when the server doesn't check accounts (Classic), since there a name alone gets full control. `/sleep` runs the same sleep as the idle timer (backup, verify, delete) and edits the reply when the world is safe; it holds back while players are on unless `force:True`. `/restart` restarts Minecraft only, and never in the middle of a backup or a sleep. The agent saves the server's whitelist, ops and bans as `players.json` next to its backups, which `/whitelist show` and `/check` read.

## Infrastructure & Deployment

* **Infrastructure as code:** All AWS resources are defined with Terraform in [`infra/`](infra/), with state in S3. The game server is defined by its cloud-init and systemd units in [`game-server/`](game-server/).
* **CI/CD:** GitHub Actions deploy on every push to `main`, authenticating to AWS through OIDC with short-lived credentials (no stored access keys).
  * **Frontend:** build, sync to S3 (hashed assets cached for a year, pages revalidated), invalidate CloudFront.
  * **Backend:** build the API image once in CI and push it to Amazon ECR, tagged with the commit SHA, point the Lambda function at it, then check the live API through CloudFront. The Discord bot is bundled with esbuild and uploaded to its own function.
* **Pull requests:** CI builds and type-checks both apps, runs the backend tests ([Vitest](https://vitest.dev/): the ping parser against a fake server, and every status the API can report, the Discord bot's signature check and commands, the `server.log` parser, and the events endpoint), builds the Docker image, validates Terraform, and checks every game server's cloud-init still fits Hetzner's 32 KiB user-data limit (its files go in gzipped) before merge.

---

## Tech Stack
* **Frontend:** [Next.js](https://nextjs.org/) (App Router, static export)
* **API Backend:** [Node.js](https://nodejs.org/) 24 & [Express](https://expressjs.com/)
* **Language:** [TypeScript](https://www.typescriptlang.org/)
* **Containers:** [Docker](https://www.docker.com/)
* **Cloud:** AWS (CloudFront, S3, Lambda, ECR, ACM, IAM, SSM), Hetzner Cloud (game server, cloud-init, systemd)
* **Infrastructure:** [Terraform](https://www.terraform.io/)
* **CI/CD:** GitHub Actions

## Local Development

The Node version is pinned in [`.nvmrc`](.nvmrc).

```bash
# API on http://localhost:4000 (set JAVA_SERVER_HOST / JAVA_SERVER_PORT in backend/.env)
cd backend && npm install && npm run dev

# Site on http://localhost:3000 (/api is proxied to the backend)
cd frontend && npm install && npm run dev
```

To run the API from the same image Lambda runs:

```bash
docker build -t zendcraft-api backend
docker run --rm -p 3000:3000 --env-file backend/.env zendcraft-api   # http://localhost:3000/api/servers
```

## Contributing

Rules that aren't obvious from the code (the 32 KiB user-data limit, keeping player names private, where secrets live) are in [AGENTS.md](AGENTS.md), which coding agents read automatically.

## License

Copyright © 2025 Andrii Malakhovtsev. All rights reserved. The source is public for viewing and reference only; see [LICENSE](LICENSE).

Not affiliated with Mojang or Microsoft. Minecraft is a trademark of Mojang AB.
