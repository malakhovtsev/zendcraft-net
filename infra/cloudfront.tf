data "aws_acm_certificate" "site" {
  provider    = aws.us_east_1
  domain      = "zendcraft.net"
  statuses    = ["ISSUED"]
  most_recent = true
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

# Forwards query strings and viewer headers, but not Host: the function URL
# only answers to its own hostname, and the request is signed for it.
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

locals {
  s3_origin_id      = "site"
  backend_origin_id = "backend"
  discord_origin_id = "discord"
}

resource "aws_cloudfront_distribution" "site" {
  aliases             = ["www.zendcraft.net", "zendcraft.net"]
  default_root_object = "index.html"
  enabled             = true
  http_version        = "http2"
  is_ipv6_enabled     = true
  price_class         = "PriceClass_All"

  tags = {
    Name = "zendcraft-distribution"
  }

  # The private site bucket, read through Origin Access Control.
  origin {
    origin_id                = local.s3_origin_id
    domain_name              = aws_s3_bucket.frontend.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }

  # The Discord bot's function URL: open, the function checks Discord's
  # signature itself (see discord.tf).
  origin {
    origin_id   = local.discord_origin_id
    domain_name = trimsuffix(trimprefix(aws_lambda_function_url.discord.function_url, "https://"), "/")

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # The API function URL. Origin Access Control signs every request, and the
  # URL rejects anything unsigned.
  origin {
    origin_id                = local.backend_origin_id
    domain_name              = trimsuffix(trimprefix(aws_lambda_function_url.api.function_url, "https://"), "/")
    origin_access_control_id = aws_cloudfront_origin_access_control.api.id

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # Live server status, so never cached.
  # Discord's interactions, to the bot function. Never cached; all headers
  # pass through because the signature check needs them.
  ordered_cache_behavior {
    path_pattern             = "/api/discord/*"
    target_origin_id         = local.discord_origin_id
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
  }

  # The game server's agent POSTs play events here. Origin Access Control
  # signs the request; the agent sends the body's SHA-256 so it can.
  ordered_cache_behavior {
    path_pattern             = "/api/game-events"
    target_origin_id         = local.backend_origin_id
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
  }

  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = local.backend_origin_id
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    compress                 = true
  }

  default_cache_behavior {
    target_origin_id       = local.s3_origin_id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
    compress               = true

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.redirect_www_to_apex.arn
    }
  }

  # Missing pages get the site's own 404 page.
  custom_error_response {
    error_code            = 404
    response_code         = 404
    response_page_path    = "/404.html"
    error_caching_min_ttl = 60
  }

  custom_error_response {
    error_code            = 403
    response_code         = 404
    response_page_path    = "/404.html"
    error_caching_min_ttl = 60
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = data.aws_acm_certificate.site.arn
    minimum_protocol_version = "TLSv1.2_2021"
    ssl_support_method       = "sni-only"
  }
}

# Runs on every site request (not /api):
# - www.zendcraft.net redirects to zendcraft.net, same path and query;
# - the old page URLs (/java-og, /java) redirect to /classic and /creative;
# - /classic redirects to /classic/, as the static export expects;
# - /classic/ is served from classic/index.html, since the bucket is read
#   through its REST API, which has no index documents.
resource "aws_cloudfront_function" "redirect_www_to_apex" {
  name    = "redirect-www-to-apex"
  comment = "www to apex redirect, trailing slashes, index.html"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-EOT
    function redirect(location) {
      return {
        statusCode: 301,
        statusDescription: 'Moved Permanently',
        headers: { location: { value: location } }
      };
    }

    function queryString(querystring) {
      var query = Object.keys(querystring).map(function (key) {
        var param = querystring[key];
        var values = param.multiValue ? param.multiValue : [param];
        return values.map(function (v) { return key + '=' + v.value; }).join('&');
      }).join('&');
      return query ? '?' + query : '';
    }

    var MOVED = { 'java-og': '/classic/', 'java': '/creative/' };

    function handler(event) {
      var request = event.request;
      var uri = request.uri;

      if (request.headers.host.value === 'www.zendcraft.net') {
        return redirect('https://zendcraft.net' + uri + queryString(request.querystring));
      }

      var first = uri.split('/')[1];
      if (MOVED[first] && (uri === '/' + first || uri.indexOf('/' + first + '/') === 0)) {
        return redirect(MOVED[first] + queryString(request.querystring));
      }

      if (uri.endsWith('/')) {
        request.uri = uri + 'index.html';
      } else if (uri.split('/').pop().indexOf('.') === -1) {
        return redirect(uri + '/' + queryString(request.querystring));
      }
      return request;
    }
  EOT
}
