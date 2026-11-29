param(
  [string]$BaseUrl = "http://localhost:3100"
)

$ErrorActionPreference = "Stop"
$script:failures = @()

function Invoke-Route {
  param(
    [string]$Uri,
    $WebSession
  )

  $options = @{
    Uri = $Uri
    UseBasicParsing = $true
    TimeoutSec = 20
  }
  if ($null -ne $WebSession) {
    $options.WebSession = $WebSession
  }

  try {
    $response = Invoke-WebRequest @options
    return [pscustomobject]@{
      StatusCode = [int]$response.StatusCode
      Content = [string]$response.Content
      ContentType = [string]$response.Headers["Content-Type"]
    }
  } catch [System.Net.WebException] {
    if ($null -eq $_.Exception.Response) {
      throw
    }
    $content = if ($_.ErrorDetails -and $_.ErrorDetails.Message) {
      [string]$_.ErrorDetails.Message
    } else {
      $reader = [System.IO.StreamReader]::new($_.Exception.Response.GetResponseStream())
      $content = $reader.ReadToEnd()
      $reader.Dispose()
      $content
    }
    return [pscustomobject]@{
      StatusCode = [int]$_.Exception.Response.StatusCode
      Content = $content
      ContentType = [string]$_.Exception.Response.ContentType
    }
  }
}

function Assert-Route {
  param(
    [string]$Label,
    [int]$ExpectedStatus,
    [object]$Result,
    [scriptblock]$ContentCheck
  )

  $problems = @()
  if ($Result.StatusCode -ne $ExpectedStatus) {
    $problems += "status $($Result.StatusCode), expected $ExpectedStatus"
  }
  if ($null -ne $ContentCheck -and -not (& $ContentCheck $Result.Content)) {
    $problems += "content check failed"
  }

  if ($problems.Count -gt 0) {
    Write-Host "  FAIL  $Label - $($problems -join '; ')"
    $script:failures += $Label
    return
  }

  Write-Host "  PASS  $Label"
}

$publicRoutes = @(
  "/",
  "/about",
  "/contact",
  "/help",
  "/legal/privacy",
  "/legal/terms",
  "/legal/cookies",
  "/legal/security",
  "/auth/login",
  "/auth/sign-up",
  "/auth/forgot-password",
  "/auth/reset-password"
)

Write-Host "WorkPulse route smoke test -> $BaseUrl"
Write-Host ""
Write-Host "Public pages"

foreach ($route in $publicRoutes) {
  $result = Invoke-Route -Uri "$BaseUrl$route"
  Assert-Route -Label $route -ExpectedStatus 200 -Result $result -ContentCheck {
    param($content)
    $content -match "<title>.+</title>"
  }
}

Write-Host ""
Write-Host "SEO and media"

$robots = Invoke-Route -Uri "$BaseUrl/robots.txt"
Assert-Route -Label "/robots.txt" -ExpectedStatus 200 -Result $robots -ContentCheck {
  param($content)
  $content -match "Sitemap:"
}

$sitemap = Invoke-Route -Uri "$BaseUrl/sitemap.xml"
Assert-Route -Label "/sitemap.xml" -ExpectedStatus 200 -Result $sitemap -ContentCheck {
  param($content)
  $content -match "<loc>.+/legal/privacy</loc>"
}

$icon = Invoke-Route -Uri "$BaseUrl/icon.svg"
Assert-Route -Label "/icon.svg" -ExpectedStatus 200 -Result $icon -ContentCheck {
  param($content)
  $content -match "<svg"
}

$ogImage = Invoke-Route -Uri "$BaseUrl/opengraph-image"
Assert-Route -Label "/opengraph-image" -ExpectedStatus 200 -Result $ogImage -ContentCheck {
  param($content)
  $content.Length -gt 0
}

$missingPath = "/this-route/does-not-exist"
$missing = Invoke-Route -Uri "$BaseUrl$missingPath"
Assert-Route -Label "$missingPath (404)" -ExpectedStatus 404 -Result $missing -ContentCheck {
  param($content)
  $content -match "ROUTE NOT FOUND"
}

Write-Host ""
Write-Host "Authenticated workspace"

$null = Invoke-WebRequest -Uri "$BaseUrl/auth/login" -UseBasicParsing -SessionVariable wpSession -TimeoutSec 20
$loginBody = @{
  email = "admin@workpulse.local"
  password = "Admin@WorkPulse2024"
} | ConvertTo-Json
$null = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/auth/login" -ContentType "application/json" -Body $loginBody -WebSession $wpSession -TimeoutSec 20

$privateRoutes = @(
  "/dashboard",
  "/profile",
  "/settings",
  "/employees",
  "/cycles",
  "/assessments"
)

foreach ($route in $privateRoutes) {
  $result = Invoke-Route -Uri "$BaseUrl$route" -WebSession $wpSession
  Assert-Route -Label $route -ExpectedStatus 200 -Result $result -ContentCheck {
    param($content)
    $content -match "noindex"
  }
}

Write-Host ""
if ($script:failures.Count -eq 0) {
  Write-Host "All routes passed."
  exit 0
}

Write-Host "$($script:failures.Count) route(s) failed:"
$script:failures | ForEach-Object { Write-Host "  - $_" }
exit 1
