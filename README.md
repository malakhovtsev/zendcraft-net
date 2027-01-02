<a href="https://zendcraft.net" target="_blank">
  <img src="https://github.com/user-attachments/assets/3b7436bd-6489-44c2-9489-43a9949801cb" width="500" />
</a>

<hr>

[![Deploy Frontend](https://github.com/malakhovtsev/zendcraft-net/actions/workflows/frontend-deploy.yml/badge.svg)](https://github.com/malakhovtsev/zendcraft-net/actions/workflows/frontend-deploy.yml)
[![Deploy Backend](https://github.com/malakhovtsev/zendcraft-net/actions/workflows/backend-deploy.yml/badge.svg)](https://github.com/malakhovtsev/zendcraft-net/actions/workflows/backend-deploy.yml)
[![Monthly Health Check](https://github.com/malakhovtsev/zendcraft-net/actions/workflows/health.yml/badge.svg)](https://github.com/malakhovtsev/zendcraft-net/actions/workflows/health.yml)

**ZendCraft** is a small Minecraft community for friends. It started as a server of the same name in 2016; this project, begun in 2025, is its successor: the website, a Discord bot, and game servers that exist only while someone is playing.

| Server | What it is | Where it runs |
|---|---|---|
| **[Creative](https://zendcraft.net/creative/)** | The city world we've built since 2016, now on Java 26.4.1 with WorldEdit and Distant Horizons | Hetzner 🇩🇪 Germany, on demand |
| **[Modern](https://zendcraft.net/modern/)** | Survival on a new world, on the newest Java version | Hetzner 🇩🇪 Germany, on demand |
| **[Classic](https://zendcraft.net/classic/)** | Java 1.5.2, the version many of us started on | Hetzner 🇩🇪 Germany, on demand |
| **[Bedrock](https://zendcraft.net/bedrock/)** | Survival on a Minecraft Realm, for phones and consoles | Minecraft Realm 🌐 (Microsoft), kept from a Discord panel |

## Screenshots

Each server has its own page: live status with uptime, signal bars from your own ping to the datacenter, and what's installed. While a server is up, anonymous heads show where players are on the world map, moving at each autosave (sample data: three players at made-up spots, no names).

<img src="docs/screenshots/live.webp" width="700" alt="Creative's page online with 3 players, and the world map with three anonymous player heads" />

Creative's page is a timeline of its three cities, from 2016 to today. The before/after sliders play once when they scroll into view, then you can drag them.

<img src="docs/screenshots/timeline.webp" width="600" alt="A before/after slider: a field that became a forest park in 2022" />

<details>
<summary>More: Modern, the mods page and phones</summary>

Modern's page with the world map of its first month.

<img src="docs/screenshots/modern.webp" width="700" alt="Modern's page: sleeping, Germany, 26.4.1, with its world map" />

Every mod a server runs, read live from Modrinth: what's needed to join, what's optional, and what runs on the server only.

<img src="docs/screenshots/mods.webp" width="700" alt="Creative's mods page: optional client mods and server mods" />

On phones the map takes half the screen and one finger scrolls past it.

<img src="docs/screenshots/phones.webp" width="700" alt="Creative's page on a phone: the menu, the map and the timeline" />
</details>

## How it works

```mermaid
flowchart LR
    player([Player]) -- "Wake up" --> discord[Discord]
    discord --> cf
    bot -- "starts workflow" --> gha["GitHub Actions<br/>wake workflow"]
    gha -- "creates" --> vm["Hetzner machine<br/>Minecraft + agent"]
    gha -. "agent from GitHub,<br/>SHA-256 checked" .-> vm
    s3[("S3<br/>worlds, versioned")] -- "restore" --> vm
    vm -- "backup, verify,<br/>then delete itself" --> s3
    vm -- "DDNS" --> dns["DNS<br/>creative.zendcraft.net, …"]
    vm -- "joins, leaves, stats" --> api
    sqs[["SQS<br/>admin commands"]] --> vm
    bot --> sqs

    browser([Visitor]) --> cf[CloudFront]
    cf -- "/*" --> site[("S3<br/>static site")]
    cf -- "/api/*" --> api["Lambda<br/>status API"]
    cf -- "/api/discord/*" --> bot["Lambda<br/>Discord bot"]
    api --> ddb[("DynamoDB<br/>sessions, stats")]
    api -- "ping" --> vm
```

**Machines are disposable.** Pressing **Wake up** in Discord starts a GitHub Actions workflow that creates a fresh Hetzner machine. The machine downloads its agent from GitHub at that exact commit, checks it against a SHA-256 it was given, restores the world from S3 and points the server's address at itself. About a minute later it's joinable.

**The world lives in S3, not on a machine.** After 30 minutes without players, the agent stops Minecraft, uploads the world, reads the upload back to check it, and only then deletes its own machine. If the backup fails, the machine stays up and the admin channel hears about it. Once a month each world is checked and copied to Google Drive as well, so it survives even losing the AWS account.

**Nothing runs while nobody plays.** Between sessions there is no game machine at all. The site is static files, and the API and bot are Lambda functions that cost nothing while idle.

## What it costs

ZendCraft is a hobby, so the rule is: **no surprise bills**, and about $20 a year at most.

- **Idle:** the site, API, bot, map tiles and world backups on AWS cost about $7 a year at December 2026's pace, a busy month of building. Nearly all of it is S3: uploads and downloads of tiles and backups; storing the worlds is about $1.40 a year.
- **Playing:** Hetzner bills each started hour: about $0.016 an hour for Creative (cx33, 8 GB), $0.010 for Classic or Modern (cx23). December 2026, a month of testing and play, came to 43 machine-hours and $0.70.
- **Before:** the API used to run on an always-on EC2 machine at about $14 a month. Moving it to Lambda in December 2026 took the whole project from about $170 a year to under $10.

**The guards,** so a bug or a forgotten server can't run up a bill:

| Guard | What it stops |
|---|---|
| 30-minute idle sleep | a machine left running after everyone's gone |
| 12-hour session limit | a wake that never ends, players or not (with a chat warning 10 minutes ahead) |
| Stuck-server watch, every 6 hours | a machine that can't back up and so can't delete itself; it tells the admin channel with the cost so far |
| Monthly wake budget ($3 by default) | more play than planned; `/wake-up` refuses until next month or an admin raises it |
| Hetzner's monthly price cap | the worst case: a stuck machine costs at most $6.49 (cx23) or $9.99 (cx33) a month |

**Why Hetzner in Germany, not AWS:** a similar machine costs several times more on AWS, and Hetzner's monthly cap puts a ceiling on mistakes. We also tried Hetzner's US East location, at about six times the price; Germany plays fine from the US, so everything moved there.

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
* **Backend:** [Node.js](https://nodejs.org/) 24, [Express](https://expressjs.com/), TypeScript, Docker, Vitest
* **Discord bot:** interactions over HTTPS on Lambda, with a daily redraw from EventBridge
* **Game servers:** Hetzner Cloud, cloud-init, systemd, a Python agent, Fabric and [Modrinth](https://modrinth.com/) for mods
* **Map:** Python, NumPy, Pillow
* **AWS:** CloudFront, S3, Lambda, DynamoDB, SQS, EventBridge, ECR, ACM, IAM, SSM
* **Infrastructure and CI/CD:** [Terraform](https://www.terraform.io/), GitHub Actions

## Contributing

Rules that aren't obvious from the code (the 32 KiB user-data limit, keeping player names private, where secrets live) are in [AGENTS.md](AGENTS.md), which coding agents read automatically.

## License

Copyright © 2025 Andrii Malakhovtsev. All rights reserved. The source is public for viewing and reference only; see [LICENSE](LICENSE).

Not affiliated with Mojang or Microsoft. Minecraft is a trademark of Mojang AB.
