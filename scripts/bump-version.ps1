$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$indexPath = Join-Path $repoRoot 'index.html'
if (-not (Test-Path $indexPath)) { exit 0 }

$syncSetsPath = Join-Path $PSScriptRoot 'sync-sets.ps1'
if (Test-Path $syncSetsPath) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $syncSetsPath
}

$now = Get-Date
$todayIso = $now.ToString('yyyy-MM-dd')
$todayShort = $now.ToString('yy.MM.dd')

$count = 0
if (Get-Command git -ErrorAction SilentlyContinue) {
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $logOut = & git -C $repoRoot log --since="$todayIso 00:00:00" --format=%H 2>$null
        if ($LASTEXITCODE -eq 0 -and $logOut) {
            $count = @($logOut | Where-Object { $_ -and $_.Trim().Length -gt 0 }).Count
        }
    } catch {
        $count = 0
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$html = [System.IO.File]::ReadAllText($indexPath, $utf8NoBom)

$nextNum = $count + 1
$curMatch = [regex]::Match($html, '<span id="appVersion"[^>]*>v' + [regex]::Escape($todayShort) + '\.(\d+)</span>')
if ($curMatch.Success) {
    $curNum = [int]$curMatch.Groups[1].Value
    if ($curNum -ge $nextNum) {
        $nextNum = $curNum + 1
    }
}

$ver = "v$todayShort.$nextNum"
$assetVer = "$todayShort.$nextNum"

$verRe = New-Object System.Text.RegularExpressions.Regex('(<span id="appVersion"[^>]*>)[^<]*(</span>)')
if ($verRe.IsMatch($html)) {
    $html = $verRe.Replace($html, "`${1}$ver`${2}", 1)
}

$html = [regex]::Replace($html, '((?:href|src)="(?:css|js|sets)/[^"?]+)(?:\?v=[^"]*)?"', "`${1}?v=$assetVer`"")

[System.IO.File]::WriteAllText($indexPath, $html, $utf8NoBom)
Write-Host "Stamped Flashdeck version $ver" -ForegroundColor Cyan