<a href="https://zendcraft.net" target="_blank">
  <img src="https://github.com/user-attachments/assets/3b7436bd-6489-44c2-9489-43a9949801cb" width="500" />
</a>

<hr>

**ZendCraft** is a private Minecraft server community designed for whitelisted friends. This repository contains the web portal that provides real-time server status, connection instructions, and community links for our different game modes.

* **Nostalgia Server:** Classic Java 1.5.2 support (Ubuntu on Hetzner).
* **Java Edition:** Creative Mode, the old city world, now on Java 26.4.1 with WorldEdit and Distant Horizons (Ubuntu on Hetzner, Germany).
* **Java Edition:** Modern Survival, a new world on the newest version (Ubuntu on Hetzner, Germany).
* **Bedrock Edition:** Survival on a Minecraft Realm; its paid-until date, invite link and settings are kept from a Discord panel.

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

## How it works

```
                          ┌─ /*              → S3 (static Next.js site)
browser ─ HTTPS ─ CloudFront ─ /api/discord/*  → Lambda (Discord bot)
                          └─ /api/*          → Lambda (status API) ─ ping → game servers on Hetzner
```

Game servers exist only while someone plays. The **Wake up** button in Discord builds a fresh machine and restores the world from S3 in about a minute; when nobody has played for a while, it backs the world up, checks the backup and deletes itself. The whole thing costs less per year than the domain.

## Documentation

* [Architecture](docs/architecture.md): the site, API, edge and play sessions
* [Game servers](docs/game-servers.md): wake, sleep, backups, and adding a server
* [World map](docs/world-map.md): the renderer for 1.5.2 through modern worlds, and live player positions
* [Discord bot](docs/discord-bot.md): the status message with its Wake up button, `/status`, `/wake-up` and the admin commands
* [Deployment](docs/deployment.md): Terraform, CI/CD and pull request checks
* [Maintenance](docs/maintenance.md): what is watched automatically, and the yearly version checklist
* [Local development](docs/development.md)

## Tech Stack

* **Frontend:** [Next.js](https://nextjs.org/) (App Router, static export), TypeScript, Leaflet
* **Backend:** [Node.js](https://nodejs.org/) 24, [Express](https://expressjs.com/), TypeScript, Docker
* **Game servers:** Hetzner Cloud, cloud-init, systemd, a Python agent
* **Map:** Python, NumPy, Pillow
* **AWS:** CloudFront, S3, Lambda, DynamoDB, SQS, ECR, ACM, IAM, SSM
* **Infrastructure and CI/CD:** [Terraform](https://www.terraform.io/), GitHub Actions

## Contributing

Rules that aren't obvious from the code (the 32 KiB user-data limit, keeping player names private, where secrets live) are in [AGENTS.md](AGENTS.md), which coding agents read automatically.

## License

Copyright © 2025 Andrii Malakhovtsev. All rights reserved. The source is public for viewing and reference only; see [LICENSE](LICENSE).

Not affiliated with Mojang or Microsoft. Minecraft is a trademark of Mojang AB.
