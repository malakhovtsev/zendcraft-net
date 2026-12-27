# Notes for coding agents

Read the README and [docs/](docs/) first: they explain the architecture. These are the rules that
aren't obvious from the code and have bitten before.

## Game servers

- **`game-server/servers.json` is the source of truth** for every game server.
  The wake workflow, `render-user-data.py`, Terraform and the Discord bot all
  read it. Adding a server starts there (plus `frontend/src/config/servers.ts`).
- **Hetzner user data is capped at 32 KiB.** `render-user-data.py` embeds only
  the systemd units and small files, gzipped (about 6 KB); the agent
  (`game-server/zendcraft.py`) is downloaded by the server from GitHub at the
  wake's commit and checked against a SHA-256 baked into the user data. If the
  download or check fails, the server deletes itself before restoring
  anything. Keep the agent out of the user data, and keep that fallback: a
  server without its agent can't delete itself and would bill forever. CI's
  "Every server's user data fits" still checks the size on each PR.
- **Machines are disposable.** They are created on wake and delete themselves
  after backing up. Never store anything only on a game server; the world lives
  in S3 (`<id>/world.tar.gz`, versioned).
- **Never delete a server whose backup isn't verified**, and keep the
  `state=sleeping` label handshake in `sleep()` and the wake workflow intact.
- Anything the agent puts on the Minecraft console must be validated
  (nicknames: full match of `[A-Za-z0-9_]{1,16}`) on both the bot and agent side.

## Privacy and secrets

- **Player names never appear anywhere public**: not on the site, not in
  public Discord channels, not in the public repo or its workflow logs. Classic
  (1.5.2) has no account verification, so a whitelisted name works as a key.
  Admin commands that show names only run in the admin channel.
- Secrets live in GitHub secrets, SSM, `infra/terraform.tfvars` or
  `backend/.env` (both gitignored). Never print them, commit them, or pass
  them as workflow inputs (those are public in the run history).

## Working on the repo

- Update the README in the same PR when a change makes it stale (as its own
  commit).
- Run `terraform fmt` in `infra/` before committing Terraform changes; CI checks it.
- Backend tests: `cd backend && npx vitest run`.
- **The API image has production dependencies only.** The Discord bot's AWS
  clients (S3, SQS, Lambda) are devDependencies that esbuild bundles into the
  bot. Code the API loads must not import them, even indirectly (e.g. through
  `discord/admin.ts`); shared helpers go in dependency-free modules like
  `discord/format.ts`. CI loads the app inside the built image to catch this.
