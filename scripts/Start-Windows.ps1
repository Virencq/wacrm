#requires -Version 5.1
[CmdletBinding()]
param([int]$Port = 3000, [switch]$Build)
$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot
$envFile = Join-Path $RepoRoot '.env.local'
if (-not (Test-Path $envFile)) { throw "Missing .env.local. Run .\scripts\Setup-Windows.ps1 first." }

$envText = Get-Content $envFile -Raw
$meta = [regex]::Match($envText, '(?m)^META_APP_SECRET=(.*)$')
if (-not $meta.Success -or $meta.Groups[1].Value -notmatch '[a-zA-Z0-9]' -or $meta.Groups[1].Value -match 'your-|placeholder|example|change[-_]?me|replace[-_]?me') {
    Write-Warning "Check META_APP_SECRET before connecting WhatsApp. CRM can run without it. Inbound webhooks require a valid Meta app secret."
}
foreach ($key in @('NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','ENCRYPTION_KEY')) {
    $m = [regex]::Match($envText, "(?m)^$key=(.*)$")
    if (-not $m.Success -or [string]::IsNullOrWhiteSpace($m.Groups[1].Value) -or $m.Groups[1].Value -match 'your-|placeholder|example') {
        throw "Missing or placeholder value for $key in .env.local."
    }
}
if (-not (Test-Path (Join-Path $RepoRoot 'node_modules'))) { throw "Dependencies missing. Run .\scripts\Setup-Windows.ps1." }
$version = [version]((& node --version).Trim().TrimStart('v'))
if ($version -lt [version]'22.12.0') { throw "WACRM requires Node.js 22.12.0 or newer." }

$env:HOSTNAME = '127.0.0.1'
$env:PORT = "$Port"
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $Port is in use. Stop the existing WACRM instance before building or starting. Run .\scripts\Stop-Windows.ps1 -Port $Port."
}
if ($Build -or -not (Test-Path (Join-Path $RepoRoot '.next\BUILD_ID'))) {
    Write-Host "Building WACRM..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Build failed: exit code $LASTEXITCODE" }
}
Write-Host "Starting WACRM. Keep this window open. Ctrl+C stops the server." -ForegroundColor Cyan
node --env-file=.env.local (Join-Path $PSScriptRoot 'factory.mjs') $Port
exit $LASTEXITCODE
