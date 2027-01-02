# Maintenance

What keeps ZendCraft running for years without attention, and the few
things a person still has to do.

## Watched automatically

| What | How | Where it warns |
|---|---|---|
| GitHub token for wakes, domain, HTTPS certificate | the bot's daily expiry check: 30, 7, 1 days ahead ([discord-bot.md](discord-bot.md#expiry-checks)) | admin channel |
| A machine that never went to sleep | `game-server-watch.yml`, every 6 hours | admin channel |
| Backups: latest one per server downloads, matches its checksum, holds a world; each good one is copied to Google Drive (newest 3 per server, plus one from the start of each year kept for good) | `health.yml`, monthly (run it by hand for an all-clear) | admin channel |
| Scheduled workflows switched off after 60 days without commits | `health.yml` re-enables them monthly | (silent) |
| A scheduled workflow failing (map render, watch, health) | a last job in each | admin channel |
| The Bedrock Realm running out | the bot's daily Realm reminder | admin channel |

## Doesn't expire

* Hetzner API token, Discord bot token, Discord admin webhook, Namecheap
  DDNS password: no expiry. They live in GitHub secrets, SSM and
  `infra/terraform.tfvars`; rotate them there if one leaks.
* AWS SSO login: only needed to change infrastructure, never to run it.
* Google Drive token (`RCLONE_CONF`, the ZendCraft Backups account,
  `backups@zendcraft.net`): no expiry while the OAuth app is in production,
  but it uses rclone's shared client ID, rate-limited from 1 April 2027.
  Before then, make our own client ID in that account's Google Cloud project
  and set the secret again from the new `rclone config`.

## Once a year

Nothing breaks on its own here soon, but each has an end date:

| What | Now | Good until | To update |
|---|---|---|---|
| Lambda runtime (bot, map trigger) | `nodejs24.x` | Node 24 ends Apr 2028; AWS deprecates soon after | `runtime` in `infra/discord.tf`, `infra/map_trigger.tf`, `--target` in `backend/package.json`, `terraform apply` |
| API container, CI | `node:24-alpine`, `.nvmrc` 24 | Apr 2028 | `backend/Dockerfile`, `.nvmrc` |
| Classic's machine image | Ubuntu 24.04 (`openjdk-8-jre-headless`) | May 2029 | `game-server/servers.json`; check Java 8 is still packaged |
| Creative and Modern's image | Ubuntu 26.04 (`openjdk-25-jre-headless`) | 2031 | `game-server/servers.json` |
| Terraform AWS provider | `~> 6.0` | until 7.x needs changes | `infra/versions.tf`, `terraform init -upgrade`, plan |
| GitHub Actions | `checkout@v4`, `configure-aws-credentials@v4`, … | until GitHub retires their Node runtime (it warns in run logs) | bump the major in `.github/workflows/` |

Check the Lambda runtimes table at
<https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html> for the
current deprecation dates.

## Day to day, from Discord

Wake, sleep, restart, whitelist, op/deop, kick, ban/unban, rollback, the
budget, online mode, Modern's version and mods, and the Realm's dates and
settings are all admin commands; nothing routine needs AWS, Hetzner or a
terminal.
