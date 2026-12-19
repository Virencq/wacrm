#requires -Version 5.1
[CmdletBinding()]
param([switch]$SkipInstall)
$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

Write-Host "Checking Node.js..." -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "Install Node.js 22.12.0 or newer, then reopen PowerShell."
}
$version = [version]((& node --version).Trim().TrimStart('v'))
if ($version -lt [version]'22.12.0') { throw "WACRM requires Node.js 22.12.0 or newer. Found $version." }

$envFile = Join-Path $RepoRoot '.env.local'
if (-not (Test-Path $envFile)) {
    Copy-Item (Join-Path $RepoRoot '.env.local.example') $envFile
    Write-Host "Created .env.local from the example file."
} else {
    Write-Host ".env.local already exists; leaving it unchanged." -ForegroundColor Yellow
}

Start-Process notepad.exe -ArgumentList $envFile -Wait
$envText = Get-Content $envFile -Raw
$meta = [regex]::Match($envText, '(?m)^META_APP_SECRET=(.*)$')
if (-not $meta.Success -or $meta.Groups[1].Value -notmatch '[a-zA-Z0-9]' -or $meta.Groups[1].Value -match 'your-|placeholder|example|change[-_]?me|replace[-_]?me') {
    Write-Warning "Check META_APP_SECRET before connecting WhatsApp. CRM can run without it. Inbound webhooks require a valid Meta app secret."
}
$required = @('NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','ENCRYPTION_KEY')
$missing = @()
foreach ($key in $required) {
    $m = [regex]::Match($envText, "(?m)^$key=(.*)$")
    if (-not $m.Success -or [string]::IsNullOrWhiteSpace($m.Groups[1].Value) -or $m.Groups[1].Value -match 'your-|placeholder|example') { $missing += $key }
}
if ($missing.Count) { throw "Complete these .env.local values and rerun: $($missing -join ', ')" }

if (-not $SkipInstall) {
    Write-Host "Installing locked dependencies with npm ci..." -ForegroundColor Cyan
    npm ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed: exit code $LASTEXITCODE" }
}
Write-Host "Setup completed. Apply Supabase migrations, then run .\scripts\Start-Windows.ps1." -ForegroundColor Green
