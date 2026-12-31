# The Discord bot: slash commands (/status, /wake-up) arrive as signed HTTPS
# requests from Discord, so nothing runs between them and idle costs nothing.
#
# It is its own small Node function rather than a route in the API image:
# - Discord wants an answer within 3 s, cold start included, which a plain
#   zip starts well inside;
# - Discord POSTs, and CloudFront's signed requests to a function URL (as the
#   API uses) need the sender to hash the body, which Discord doesn't. So this
#   URL is open, and the function itself rejects anything Discord didn't sign.

variable "discord_public_key" {
  description = "The Discord application's public key, to check that interactions come from Discord"
  type        = string
  default     = "5eb948c6e0c7345cb978f959a8f9d43ca67b752ff420946b007504d204f8fd80"
}

variable "discord_admin_channel_id" {
  description = "ID of the admin-only channel (#admin-commands) where admin commands run, since their replies name players; empty turns them off"
  type        = string
  default     = "1585978589218607215"
}

variable "discord_realm_channel_id" {
  description = "ID of the hidden channel with the Bedrock Realm's admin panel (paid-until date, invite link, reminders); empty turns it off"
  type        = string
  default     = "1586907357298958378"
}

variable "discord_realm_status_channel_id" {
  description = "ID of Bedrock's status channel, where the bot keeps the Realm's open/expired message with Join; empty turns it off"
  type        = string
  default     = "1586851967026593903"
}

variable "github_wake_token" {
  description = "Fine-grained GitHub token with Actions: write on this repo only, to start workflows (wake, map render); empty turns /wake-up and map triggers off"
  type        = string
  default     = ""
  sensitive   = true
}

locals {
  discord_function_name = "zendcraft-discord"
}

# Terraform creates the function with a stand-in; the backend deploy workflow
# uploads the real code (backend/src/discord) and owns it from then on.
data "archive_file" "discord_placeholder" {
  type        = "zip"
  output_path = "${path.module}/.terraform/discord-placeholder.zip"

  source {
    filename = "index.js"
    content  = "exports.handler = async () => ({ statusCode: 503, body: 'not deployed yet' });\n"
  }
}

resource "aws_iam_role" "discord" {
  name               = "zendcraft-discord-lambda"
  assume_role_policy = data.aws_iam_policy_document.api_assume.json
}

resource "aws_iam_role_policy_attachment" "discord_logs" {
  role       = aws_iam_role.discord.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# The function answers Discord at once and finishes the command by invoking
# itself in the background.
data "aws_iam_policy_document" "discord_self_invoke" {
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = ["arn:aws:lambda:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:function:${local.discord_function_name}"]
  }
}

resource "aws_iam_role_policy" "discord_self_invoke" {
  name   = "self-invoke"
  role   = aws_iam_role.discord.id
  policy = data.aws_iam_policy_document.discord_self_invoke.json
}

# The /wake-up reply's token, left by the bot for the wake workflow, which
# edits the reply when Minecraft is up (or didn't start). Workflow inputs show
# in the public run history, so it goes through here instead. Expires in 15 min.
resource "aws_ssm_parameter" "discord_wake_reply" {
  name  = "/zendcraft/discord/wake-reply"
  type  = "SecureString"
  value = "{}"

  lifecycle {
    ignore_changes = [value] # written by the bot and the workflow
  }
}

data "aws_iam_policy_document" "discord_wake_reply" {
  statement {
    actions   = ["ssm:PutParameter"]
    resources = [aws_ssm_parameter.discord_wake_reply.arn]
  }
}

resource "aws_iam_role_policy" "discord_wake_reply" {
  name   = "wake-reply"
  role   = aws_iam_role.discord.id
  policy = data.aws_iam_policy_document.discord_wake_reply.json
}

# Admin commands: /list and /check read the play sessions (nothing else in
# the table); /whitelist and /kick go to the servers' command queues; the
# servers' player lists (whitelist, ops, bans) are read from their backups.
# The Wake up button updates the status message's record (UpdateItem).
data "aws_iam_policy_document" "discord_table" {
  statement {
    actions   = ["dynamodb:Query", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.main.arn]
  }

  statement {
    actions   = ["sqs:SendMessage"]
    resources = [for q in aws_sqs_queue.game_server_commands : q.arn]
  }

  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.world_backups.arn}/*/players.json"]
  }

  # /rollback: list a world's backups and copy an earlier one over the
  # current one (never delete: the replaced backup stays in the history).
  # ListBucket (names only) so a file that isn't there reads as missing,
  # not as access denied: S3 hides which keys exist from roles that can't
  # list, and a server that never had /setup has no setup.json.
  statement {
    actions   = ["s3:ListBucketVersions", "s3:ListBucket"]
    resources = [aws_s3_bucket.world_backups.arn]
  }

  statement {
    actions   = ["s3:GetObjectVersion", "s3:PutObject"]
    resources = ["${aws_s3_bucket.world_backups.arn}/*/world.tar.gz"]
  }

  # /modern setup: what a configurable server runs at its next wake.
  statement {
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${aws_s3_bucket.world_backups.arn}/*/setup.json"]
  }

  # /recommend: the optional client mods, one file the site and bot read.
  statement {
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${aws_s3_bucket.frontend.arn}/info/recommended-mods.json"]
  }
}

resource "aws_iam_role_policy" "discord_table" {
  name   = "admin-commands"
  role   = aws_iam_role.discord.id
  policy = data.aws_iam_policy_document.discord_table.json
}

resource "aws_cloudwatch_log_group" "discord" {
  name              = "/aws/lambda/${local.discord_function_name}"
  retention_in_days = 14
}

resource "aws_lambda_function" "discord" {
  function_name    = local.discord_function_name
  role             = aws_iam_role.discord.arn
  runtime          = "nodejs24.x"
  handler          = "index.handler"
  filename         = data.archive_file.discord_placeholder.output_path
  source_code_hash = data.archive_file.discord_placeholder.output_base64sha256
  architectures    = ["arm64"]
  memory_size      = 256
  # The first answer is instant; the background follow-up asks Hetzner, pings
  # the server and starts the workflow.
  # A /rollback copies a world of a few hundred MB inside S3.
  timeout = 60

  environment {
    variables = {
      DISCORD_PUBLIC_KEY       = var.discord_public_key
      GITHUB_WAKE_TOKEN        = var.github_wake_token
      JAVA_SERVER_HOST         = var.java_server_host
      JAVA_SERVER_PORT         = tostring(var.java_server_port)
      HCLOUD_READ_TOKEN        = var.hcloud_read_token
      GAME_SERVER_NAME         = "zendcraft-classic"
      GAME_SERVERS             = local.game_servers_json
      WAKE_REPLY_PARAMETER     = aws_ssm_parameter.discord_wake_reply.name
      TABLE_NAME               = aws_dynamodb_table.main.name
      BACKUP_BUCKET            = aws_s3_bucket.world_backups.bucket
      SITE_BUCKET              = aws_s3_bucket.frontend.bucket # /recommend
      DISCORD_ADMIN_CHANNEL_ID = var.discord_admin_channel_id
      # The Bedrock Realm's panel and status message
      DISCORD_REALM_CHANNEL_ID        = var.discord_realm_channel_id
      DISCORD_REALM_STATUS_CHANNEL_ID = var.discord_realm_status_channel_id
      # Its own token, to edit the status message after a Wake up
      DISCORD_BOT_TOKEN_PARAMETER = aws_ssm_parameter.discord_bot_token.name
    }
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  depends_on = [aws_cloudwatch_log_group.discord, aws_iam_role_policy_attachment.discord_logs]
}

resource "aws_lambda_function_url" "discord" {
  function_name      = aws_lambda_function.discord.function_name
  authorization_type = "NONE"
}

# Since October 2025 an open function URL needs both permissions.
resource "aws_lambda_permission" "discord_url_public" {
  statement_id           = "AllowPublicFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.discord.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "discord_invoke_public" {
  statement_id             = "AllowPublicInvokeViaFunctionUrl"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.discord.function_name
  principal                = "*"
  invoked_via_function_url = true
}

# The bot's own token, so it can post and edit the leaderboard without a
# command. Terraform only creates the parameter; the token is put in by hand
# (aws ssm put-parameter --overwrite), so it's never in Terraform's state.
resource "aws_ssm_parameter" "discord_bot_token" {
  name  = "/zendcraft/discord/bot-token"
  type  = "SecureString"
  value = "unset"

  lifecycle {
    ignore_changes = [value]
  }
}

data "aws_iam_policy_document" "api_discord_bot_token" {
  statement {
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.discord_bot_token.arn]
  }
}

resource "aws_iam_role_policy" "api_discord_bot_token" {
  name   = "discord-bot-token"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api_discord_bot_token.json
}

resource "aws_iam_role_policy" "discord_bot_token" {
  name   = "discord-bot-token"
  role   = aws_iam_role.discord.id
  policy = data.aws_iam_policy_document.api_discord_bot_token.json
}

# Once a day: redraw the Realm's panel and status message (a date passing
# turns it Expired) and remind before it runs out.
resource "aws_cloudwatch_event_rule" "realm_daily" {
  name                = "zendcraft-realm-daily"
  description         = "Bedrock Realm panel redraw and renewal reminder"
  schedule_expression = "cron(0 14 * * ? *)" # 14:00 UTC: morning in the US East, afternoon in Europe
}

resource "aws_cloudwatch_event_target" "realm_daily" {
  rule  = aws_cloudwatch_event_rule.realm_daily.name
  arn   = aws_lambda_function.discord.arn
  input = jsonencode({ realmDaily = true })
}

resource "aws_lambda_permission" "realm_daily" {
  statement_id  = "AllowRealmDaily"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.discord.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.realm_daily.arn
}
