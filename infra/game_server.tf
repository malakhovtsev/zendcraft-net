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

# The server runs outside AWS for hours or days, so it needs a long-lived key.
# It can read and add backups but never delete one.
resource "aws_iam_user" "game_server" {
  name = "zendcraft-game-server"
}

data "aws_iam_policy_document" "game_server_backups" {
  statement {
    actions   = ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObject"]
    resources = ["${aws_s3_bucket.world_backups.arn}/java-1.5.2/*"]
  }
}

# While players are online, the server publishes where they are (no names)
# for the site's map, and on each wake its version and difficulty: small
# files, served through CloudFront.
data "aws_iam_policy_document" "game_server_live_map" {
  statement {
    actions   = ["s3:PutObject"]
    resources = [
      "${aws_s3_bucket.frontend.arn}/live/java-1.5.2.json",
      "${aws_s3_bucket.frontend.arn}/info/java-1.5.2.json",
    ]
  }
}

resource "aws_iam_user_policy" "game_server_live_map" {
  name   = "live-map"
  user   = aws_iam_user.game_server.name
  policy = data.aws_iam_policy_document.game_server_live_map.json
}

resource "aws_iam_user_policy" "game_server_backups" {
  name   = "world-backups"
  user   = aws_iam_user.game_server.name
  policy = data.aws_iam_policy_document.game_server_backups.json
}

resource "aws_iam_access_key" "game_server" {
  user = aws_iam_user.game_server.name
}

# Where the wake workflow picks the key up to hand it to a new server.
resource "aws_ssm_parameter" "game_server_backup_key" {
  name = "/zendcraft/game-server/backup-key"
  type = "SecureString"
  value = jsonencode({
    access_key_id     = aws_iam_access_key.game_server.id
    secret_access_key = aws_iam_access_key.game_server.secret
  })
}

output "world_backups_bucket" {
  value = aws_s3_bucket.world_backups.bucket
}
