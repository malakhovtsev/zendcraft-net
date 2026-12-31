# Architecture

Everything is served from `zendcraft.net` through a single CloudFront distribution:

```
                          ┌─ /*              → S3 (static Next.js export, private, read by CloudFront only)
browser ─ HTTPS ─ CloudFront ─ /api/discord/*  → Lambda (Discord bot: /status, /wake-up, admin commands)
                          └─ /api/*          → Lambda (Express in a container) ─ legacy ping → Minecraft server
```

Game servers run on Hetzner only while someone plays; see [Game servers](game-servers.md).

## Frontend

A Next.js (TypeScript) site exported as static files to S3. `www.zendcraft.net` permanently redirects to `zendcraft.net` through a CloudFront Function. Every server page is built from [one config](../frontend/src/config/servers.ts) by a shared component, so a new server starts as an entry there. Each title ends with pixel icons of where that edition runs (Java: Windows, macOS, Linux; Bedrock: Windows, Android and Chromebooks, iPhone and iPad, Xbox, PlayStation, Switch), drawn in [Platforms](../frontend/src/components/server/Platforms/Platforms.tsx) as one character per pixel; many players don't know which edition runs where. Creative's page is a timeline ([its entries](../frontend/src/config/timeline.ts)): the live map as Today, then the city's story oldest first, from the first city in 2016 to the three cities merged in 2022, with screenshots, before/after sliders and short silent clips hosted with the site (only their posters load with the page). Its dates were read from inside the old worlds: each world keeps its `level.dat` from the moment it was created. Whatever moves by itself (the sliders, the clips, the Shorts, the header) stays still for visitors who turned on reduced motion. The footer says the project is free and non-commercial, and not affiliated with Mojang, Microsoft or the platforms whose logos it shows. Version, difficulty and game mode come from the server itself: on each wake its agent reads them from the server list ping and `server.properties` (and lists any mods) and publishes them for the page, which falls back to the config before a server's first wake. Server pages show signal bars from the visitor's real round trip to the game server's datacenter, timed in the browser against Hetzner's test server there, and, while a server is online, how long it's been up (`Online 🟨 25:13`, then `1:20:05` past the first hour), ticking each second in the browser from the time the API gives (no requests for the ticking).

## API

A Node.js/Express service that reports every game server's status (`GET /api/servers`, or one with `/api/servers/:slug`), from the server list Terraform builds out of `servers.json`: asleep if Hetzner has no machine for it, otherwise from the pre-1.7 [server list ping](../backend/src/minecraft/legacyPing.ts), implemented directly over TCP. While it's online the answer includes `since`, for the page's timer: when Minecraft came up (the `up` event the Discord status message counts from too, so both agree), or when Hetzner created the machine if that's missing.

## Edge

CloudFront terminates TLS with an auto-renewing ACM certificate and forwards `/api/*` uncached to the backend.

## Serverless backend

The API image runs on AWS Lambda through [Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter), so the same Express app and [Dockerfile](../backend/Dockerfile) also run as a plain container. CloudFront reaches it through a Lambda function URL that only accepts requests signed by CloudFront (Origin Access Control), and it costs nothing while idle.

## Play sessions

an [agent on the game server](../game-server/zendcraft.py) follows the Minecraft log (`server.log` before 1.7, `logs/latest.log` after) and reports joins, leaves and stops to `POST /api/game-events` (a shared token in its own header, since CloudFront signs the request on to Lambda with `Authorization`; the agent only moves on once events are accepted). The API keeps who's online and every finished session in DynamoDB, on demand and inside the free tier, and replaying an event changes nothing. Since December 2026 it also records stats: deaths, from the death messages in the log, and distance travelled, from the player positions it samples (straight lines between saves, ignoring dimension changes and teleports), stored with each session. 1.5.2 keeps no stats on the server, so this is Classic's only record of them; they appear in `/check` in Discord, never on the site, like everything with a name. Past sessions were [imported](../backend/src/sessions/import.ts) from Minecraft 1.5.2's `server.log`, back to July 2025.

## More

* [Game servers](game-servers.md): wake, sleep, backups, status
* [World map](world-map.md): the renderer and live player positions
* [Discord bot](discord-bot.md): slash commands and admin commands
* [Deployment](deployment.md): Terraform, CI/CD, pull request checks
