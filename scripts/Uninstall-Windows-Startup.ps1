#requires -Version 5.1
[CmdletBinding()]
param([string]$TaskName = 'WACRM')
$ErrorActionPreference = 'Stop'
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "Removed scheduled task '$TaskName'. Your WACRM files and Supabase data were not deleted." -ForegroundColor Green
