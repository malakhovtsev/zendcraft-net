# The static site. Private: only this CloudFront distribution can read it,
# through Origin Access Control.
resource "aws_s3_bucket" "frontend" {
  bucket = "zendcraft-site-${data.aws_caller_identity.current.account_id}"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "frontend" {
  bucket                  = aws_s3_bucket.frontend.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ListBucket lets a missing page come back as 404 (shown as the site's 404
# page) instead of S3's 403 for objects it won't confirm exist.
data "aws_iam_policy_document" "frontend_read" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.frontend.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }

  statement {
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.frontend.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "frontend" {
  bucket     = aws_s3_bucket.frontend.id
  policy     = data.aws_iam_policy_document.frontend_read.json
  depends_on = [aws_s3_bucket_public_access_block.frontend]
}

resource "aws_cloudfront_origin_access_control" "frontend" {
  name                              = "zendcraft-site"
  description                       = "Signs CloudFront's requests to the site bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# The old public bucket (www.zendcraft.net, served through the S3 website
# endpoint). Terraform lets go of it here; it's emptied and deleted by hand
# once the private bucket is live.
removed {
  from = aws_s3_bucket.site
  lifecycle {
    destroy = false
  }
}

removed {
  from = aws_s3_bucket_website_configuration.site
  lifecycle {
    destroy = false
  }
}

removed {
  from = aws_s3_bucket_public_access_block.site
  lifecycle {
    destroy = false
  }
}

removed {
  from = aws_s3_bucket_policy.site
  lifecycle {
    destroy = false
  }
}
