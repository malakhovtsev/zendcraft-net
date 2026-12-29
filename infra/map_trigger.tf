# Redraws a world's map whenever a new backup of it lands (every sleep, and
# nightly while the server runs): S3 calls this tiny function, which starts
# the "Render World Map" workflow. It uses the same narrow GitHub token as
# /wake-up. A Lambda rather than an EventBridge API destination, because that
# keeps its token in Secrets Manager at a monthly charge.

locals {
  map_trigger_function_name = "zendcraft-map-trigger"

  # Servers whose world is drawn as a map ("map": true in servers.json)
  map_servers = { for slug, s in local.game_servers : slug => s if try(s.map, false) }
}

data "archive_file" "map_trigger" {
  type        = "zip"
  output_path = "${path.module}/.terraform/map-trigger.zip"

  source {
    filename = "index.mjs"
    content  = <<-JS
      // Starts the map workflow for the server whose backup just landed
      // (keys are <id>/world.tar.gz); S3 retries the call if this throws.
      export const handler = async (event) => {
        const key = decodeURIComponent(event.Records[0].s3.object.key.replace(/\+/g, ' '))
        const server = JSON.parse(process.env.SERVERS_BY_ID)[key.split('/')[0]]
        if (!server) return console.log('No map for ' + key)
        const url = 'https://api.github.com/repos/' + process.env.GITHUB_REPO +
          '/actions/workflows/map-render.yml/dispatches'
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'zendcraft-map-trigger',
          },
          body: JSON.stringify({ ref: 'main', inputs: { server } }),
          signal: AbortSignal.timeout(8000),
        })
        if (!res.ok) throw new Error('GitHub answered ' + res.status + ': ' + (await res.text()))
        console.log('Map render started for ' + server)
      }
    JS
  }
}

resource "aws_iam_role" "map_trigger" {
  name               = "zendcraft-map-trigger-lambda"
  assume_role_policy = data.aws_iam_policy_document.api_assume.json
}

resource "aws_iam_role_policy_attachment" "map_trigger_logs" {
  role       = aws_iam_role.map_trigger.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudwatch_log_group" "map_trigger" {
  name              = "/aws/lambda/${local.map_trigger_function_name}"
  retention_in_days = 14
}

resource "aws_lambda_function" "map_trigger" {
  function_name    = local.map_trigger_function_name
  role             = aws_iam_role.map_trigger.arn
  runtime          = "nodejs24.x"
  handler          = "index.handler"
  filename         = data.archive_file.map_trigger.output_path
  source_code_hash = data.archive_file.map_trigger.output_base64sha256
  architectures    = ["arm64"]
  memory_size      = 128
  timeout          = 10

  environment {
    variables = {
      GITHUB_REPO   = "malakhovtsev/zendcraft-net"
      GITHUB_TOKEN  = var.github_wake_token
      SERVERS_BY_ID = jsonencode({ for slug, s in local.map_servers : s.id => slug })
    }
  }

  depends_on = [aws_cloudwatch_log_group.map_trigger, aws_iam_role_policy_attachment.map_trigger_logs]
}

resource "aws_lambda_permission" "map_trigger_from_s3" {
  statement_id   = "AllowWorldBackupsBucket"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.map_trigger.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = aws_s3_bucket.world_backups.arn
  source_account = data.aws_caller_identity.current.account_id
}

resource "aws_s3_bucket_notification" "world_backups" {
  bucket = aws_s3_bucket.world_backups.id

  dynamic "lambda_function" {
    for_each = local.map_servers
    content {
      lambda_function_arn = aws_lambda_function.map_trigger.arn
      events              = ["s3:ObjectCreated:*"]
      filter_prefix       = "${lambda_function.value.id}/"
      filter_suffix       = "world.tar.gz"
    }
  }

  depends_on = [aws_lambda_permission.map_trigger_from_s3]
}
