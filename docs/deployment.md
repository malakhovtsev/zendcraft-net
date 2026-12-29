# Deployment

* **Infrastructure as code:** All AWS resources are defined with Terraform in [`infra/`](../infra/), with state in S3. The game server is defined by its cloud-init and systemd units in [`game-server/`](../game-server/).
* **CI/CD:** GitHub Actions deploy on every push to `main`, authenticating to AWS through OIDC with short-lived credentials (no stored access keys).
  * **Frontend:** build, sync to S3 (hashed assets cached for a year, images for a day, pages revalidated), invalidate CloudFront.
  * **Backend:** build the API image once in CI and push it to Amazon ECR, tagged with the commit SHA, point the Lambda function at it, then check the live API through CloudFront. The Discord bot is bundled with esbuild and uploaded to its own function.
* **Pull requests:** CI builds and type-checks both apps, runs the backend tests ([Vitest](https://vitest.dev/): the ping parser against a fake server, and every status the API can report, the Discord bot's signature check and commands, the `server.log` parser, and the events endpoint), builds the Docker image, validates Terraform, and checks every game server's cloud-init still fits Hetzner's 32 KiB user-data limit (its files go in gzipped) before merge.
