# The game server only exists while it's played; between sessions its world
# lives here. Every backup is a new version of the same object, so a bad
# backup never replaces the history.

resource "aws_s3_bucket" "world_backups" {
  bucket = "zendcraft-world-backups-${data.aws_caller_identity.current.account_id}"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "world_backups" {
  bucket                  = aws_s3_bucket.world_backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "world_backups" {
  bucket = aws_s3_bucket.world_backups.id

  versioning_configuration {
    status = "Enabled"
  }
}

# Old versions go after 90 days, but the newest 10 always stay, however old.
resource "aws_s3_bucket_lifecycle_configuration" "world_backups" {
  bucket     = aws_s3_bucket.world_backups.id
  depends_on = [aws_s3_bucket_versioning.world_backups]

  rule {
    id     = "prune-old-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days           = 90
      newer_noncurrent_versions = 10
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# The game servers, the same list the wake workflow builds them from.
locals {
  game_servers = jsondecode(file("${path.module}/../game-server/servers.json"))

  # What the API and the bot need to check each one (GAME_SERVERS).
  game_servers_json = jsonencode([for slug, s in local.game_servers : {
    slug        = slug
    label       = s.label
    id          = s.id
    host        = "${s.dnsHost}.zendcraft.net"
    port        = s.port
    hetznerName = s.hetzner.name
    location    = s.hetzner.location
    # Discord: commands in this category act on this server; this role wakes it
    discordCategoryId = try(s.discord.categoryId, "")
    wakeRoleId        = try(s.discord.wakeRoleId, "")
    # Where the bot keeps this server's leaderboard
    leaderboardChannelId = try(s.discord.leaderboardChannelId, "")
    # Where the bot keeps its status message with the Wake up button
    panelChannelId = try(s.discord.panelChannelId, "")
    idleSeconds    = s.idleSeconds
    # Its version, Fabric and mods are set from Discord (/<slug> setup)
    configurable = try(s.configurable, false)
    # Account checks switch on and off from Discord (/online-mode)
    onlineModeSwitch = try(s.onlineModeSwitch, false)
    # Where admin commands for it go
    commandQueueUrl = aws_sqs_queue.game_server_commands[slug].url
  }])
}

# Each server runs outside AWS for hours or days, so it needs a long-lived key:
# one per server, so a server can only touch its own world and site files.
# It can read and add backups but never delete one.
resource "aws_iam_user" "game_server" {
  for_each = local.game_servers
  name     = "zendcraft-game-server-${each.key}"
}

data "aws_iam_policy_document" "game_server_backups" {
  for_each = local.game_servers

  statement {
    actions   = ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObject"]
    resources = ["${aws_s3_bucket.world_backups.arn}/${each.value.id}/*"]
  }
}

resource "aws_iam_user_policy" "game_server_backups" {
  for_each = local.game_servers
  name     = "world-backups"
  user     = aws_iam_user.game_server[each.key].name
  policy   = data.aws_iam_policy_document.game_server_backups[each.key].json
}

# While players are online, a server publishes where they are (no names) for
# the site's map, and on each wake its version and difficulty: small files,
# served through CloudFront.
data "aws_iam_policy_document" "game_server_live_map" {
  for_each = local.game_servers

  statement {
    actions = ["s3:PutObject"]
    resources = [
      "${aws_s3_bucket.frontend.arn}/live/${each.value.id}.json",
      "${aws_s3_bucket.frontend.arn}/info/${each.value.id}.json",
    ]
  }
}

resource "aws_iam_user_policy" "game_server_live_map" {
  for_each = local.game_servers
  name     = "live-map"
  user     = aws_iam_user.game_server[each.key].name
  policy   = data.aws_iam_policy_document.game_server_live_map[each.key].json
}

resource "aws_iam_access_key" "game_server" {
  for_each = local.game_servers
  user     = aws_iam_user.game_server[each.key].name
}

# Where the wake workflow picks a server's key up to hand it to the new server.
resource "aws_ssm_parameter" "game_server_backup_key" {
  for_each = local.game_servers
  name     = "/zendcraft/game-server/${each.key}/backup-key"
  type     = "SecureString"
  value = jsonencode({
    access_key_id     = aws_iam_access_key.game_server[each.key].id
    secret_access_key = aws_iam_access_key.game_server[each.key].secret
  })
}

# Classic's resources from before there was a list.
moved {
  from = aws_iam_user.game_server
  to   = aws_iam_user.game_server["classic"]
}
moved {
  from = aws_iam_user_policy.game_server_backups
  to   = aws_iam_user_policy.game_server_backups["classic"]
}
moved {
  from = aws_iam_user_policy.game_server_live_map
  to   = aws_iam_user_policy.game_server_live_map["classic"]
}
moved {
  from = aws_iam_access_key.game_server
  to   = aws_iam_access_key.game_server["classic"]
}
moved {
  from = aws_ssm_parameter.game_server_backup_key
  to   = aws_ssm_parameter.game_server_backup_key["classic"]
}

output "world_backups_bucket" {
  value = aws_s3_bucket.world_backups.bucket
}

# Admin commands for a running server (/whitelist, /kick): the Discord bot
# leaves them here and the server's agent picks them up and runs them on the
# console. Commands sent while the server sleeps wait for its next wake.
resource "aws_sqs_queue" "game_server_commands" {
  for_each                  = local.game_servers
  name                      = "zendcraft-${each.key}-commands"
  message_retention_seconds = 14 * 24 * 3600
  receive_wait_time_seconds = 20
  sqs_managed_sse_enabled   = true
}

data "aws_iam_policy_document" "game_server_commands" {
  for_each = local.game_servers

  statement {
    actions   = ["sqs:GetQueueUrl", "sqs:ReceiveMessage", "sqs:DeleteMessage"]
    resources = [aws_sqs_queue.game_server_commands[each.key].arn]
  }
}

resource "aws_iam_user_policy" "game_server_commands" {
  for_each = local.game_servers
  name     = "commands"
  user     = aws_iam_user.game_server[each.key].name
  policy   = data.aws_iam_policy_document.game_server_commands[each.key].json
}
