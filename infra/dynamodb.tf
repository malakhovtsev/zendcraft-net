# Play data: who's online and every finished session, per game server (see
# backend/src/sessions/store.ts). On demand, so it costs nothing while idle
# and stays inside the free tier at this size.
resource "aws_dynamodb_table" "main" {
  name                        = "zendcraft"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  lifecycle {
    prevent_destroy = true
  }
}

data "aws_iam_policy_document" "api_table" {
  statement {
    actions = [
      "dynamodb:GetItem",
      "dynamodb:Query",
      "dynamodb:PutItem",
      "dynamodb:DeleteItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:UpdateItem", # the Discord status message's record
    ]
    resources = [aws_dynamodb_table.main.arn]
  }
}

resource "aws_iam_role_policy" "api_table" {
  name   = "table"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api_table.json
}

# The game server sends this with its events. The wake workflow reads it from
# SSM and passes it to the server like the backup key.
resource "random_password" "game_events_token" {
  length  = 48
  special = false
}

resource "aws_ssm_parameter" "game_events_token" {
  name  = "/zendcraft/game-server/events-token"
  type  = "SecureString"
  value = random_password.game_events_token.result
}
