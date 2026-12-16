param(
  [string]$Version = "",
  [string]$Notes = "Cập nhật tối ưu & sửa lỗi"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$verFile = Join-Path $root "version.json"
$htmlFile = Join-Path $root "bbnt-dot2-cloud.html"
$appFile = Join-Path $root "js\app.js"

if (-not $Version) {
  $today = (Get-Date).ToString("yyyy.MM.dd")
  $seq = 1
  if (Test-Path $verFile) {
    try {
      $cur = (Get-Content $verFile -Raw -Encoding UTF8 | ConvertFrom-Json).version
      if ($cur -match "^$([regex]::Escape($today))-(\d+)$") {
        $seq = [int]$Matches[1] + 1
      }
    } catch {}
  }
  $Version = "{0}-{1:D2}" -f $today, $seq
}

$nowIso = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
$jsonObj = [ordered]@{
  version = $Version
  updatedAt = $nowIso
  notes = $Notes
}
$jsonObj | ConvertTo-Json -Depth 3 | Set-Content -Path $verFile -Encoding UTF8

# Update APP_VERSION in js/app.js
$appText = Get-Content $appFile -Raw -Encoding UTF8
$appText = [regex]::Replace($appText, "const APP_VERSION = '[^']+';", "const APP_VERSION = '$Version';")
Set-Content -Path $appFile -Value $appText -Encoding UTF8 -NoNewline

# Update badge & cache-busting ?v= in bbnt-dot2-cloud.html
$htmlText = Get-Content $htmlFile -Raw -Encoding UTF8
$htmlText = [regex]::Replace($htmlText, '(<span id="appVersionBadge"[^>]*>)v[^<]+(</span>)', "`${1}v$Version`${2}")
$htmlText = [regex]::Replace($htmlText, '(\./(?:data|js)/[^"]+\.js)(?:\?v=[^"]+)?', "`$1?v=$Version")
Set-Content -Path $htmlFile -Value $htmlText -Encoding UTF8 -NoNewline

Write-Host "Bumped version -> $Version ($Notes)"
