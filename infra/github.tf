locals {
  # GitHub's OIDC subject includes the immutable owner and repo IDs, so a
  # renamed or recreated repo with the same name can't assume the role.
  github_repo = "malakhovtsev@111363234/zendcraft-net@1008671579"
}

data "aws_caller_identity" "current" {}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# Only workflows running on the repo's main branch can assume this role.
data "aws_iam_policy_document" "github_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${local.github_repo}:ref:refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "github_deploy" {
  name               = "zendcraft-github-deploy"
  description        = "Assumed by GitHub Actions on main to deploy zendcraft.net"
  assume_role_policy = data.aws_iam_policy_document.github_assume.json
}

data "aws_iam_policy_document" "github_deploy" {
  statement {
    sid       = "SyncFrontend"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.frontend.arn]
  }

  statement {
    sid       = "WriteFrontendFiles"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.frontend.arn}/*"]
  }

  statement {
    sid       = "InvalidateCache"
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = [aws_cloudfront_distribution.site.arn]
  }

  statement {
    sid       = "LogInToRegistry"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid = "PushApiImage"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:InitiateLayerUpload",
      "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload",
      "ecr:PutImage",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
    ]
    resources = [aws_ecr_repository.api.arn]
  }

  statement {
    sid       = "UpdateApiFunction"
    actions   = ["lambda:UpdateFunctionCode", "lambda:GetFunction"]
    resources = [aws_lambda_function.api.arn]
  }

  statement {
    sid       = "UpdateDiscordFunction"
    actions   = ["lambda:UpdateFunctionCode", "lambda:GetFunction"]
    resources = [aws_lambda_function.discord.arn]
  }

  # The map workflow draws each world with a map from its latest backup.
  statement {
    sid       = "ReadWorldBackup"
    actions   = ["s3:GetObject", "s3:GetObjectVersion"]
    resources = [for s in values(local.map_servers) : "${aws_s3_bucket.world_backups.arn}/${s.id}/world.tar.gz"]
  }

  # The wake installs the Java a server's setup (/modern setup) needs.
  statement {
    sid       = "ReadServerSetup"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.world_backups.arn}/*/setup.json"]
  }

  statement {
    sid       = "ReadGameServerSecrets"
    actions   = ["ssm:GetParameter"]
    resources = concat([for p in aws_ssm_parameter.game_server_backup_key : p.arn], [aws_ssm_parameter.game_events_token.arn])
  }

  # Read the /wake-up reply to edit it, then clear it.
  statement {
    sid       = "UpdateWakeReply"
    actions   = ["ssm:GetParameter", "ssm:PutParameter"]
    resources = [aws_ssm_parameter.discord_wake_reply.arn]
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  name   = "deploy"
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_deploy.json
}

output "github_deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}

# Pull request CI only needs to log in to Amazon's public image registry:
# anonymous pulls from GitHub's shared runners keep hitting its rate limit
# (429). This role can do nothing else, so any pull request from the repo
# itself may assume it (forks get no OIDC token).
data "aws_iam_policy_document" "github_ci_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${local.github_repo}:pull_request"]
    }
  }
}

resource "aws_iam_role" "github_ci" {
  name                 = "zendcraft-github-ci"
  description          = "Assumed by pull request CI to pull public ECR images with a login"
  assume_role_policy   = data.aws_iam_policy_document.github_ci_assume.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "public_ecr_pull" {
  statement {
    actions   = ["ecr-public:GetAuthorizationToken", "sts:GetServiceBearerToken"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "github_ci" {
  name   = "public-ecr-pull"
  role   = aws_iam_role.github_ci.id
  policy = data.aws_iam_policy_document.public_ecr_pull.json
}

# The deploy builds the same image, so it logs in too.
resource "aws_iam_role_policy" "github_deploy_public_ecr" {
  name   = "public-ecr-pull"
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.public_ecr_pull.json
}
