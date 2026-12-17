#requires -Version 5.1
[CmdletBinding()]
param([ValidateRange(1,65535)][int]$Port = 3000)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$launcher = [regex]::Escape((Join-Path $PSScriptRoot 'factory.mjs'))
$next = [regex]::Escape((Join-Path $root 'node_modules\next\dist\bin\next'))
$listeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if (-not $listeners) { Write-Host "No CRM listener on port $Port."; exit 0 }
foreach ($processId in ($listeners | Select-Object -ExpandProperty OwningProcess -Unique)) {
    $crm = Get-CimInstance Win32_Process -Filter "ProcessId=$processId"
    if (-not $crm -or $crm.Name -ne 'node.exe' -or $crm.CommandLine -notmatch "$next`"? start --hostname 127\.0\.0\.1 --port $Port$") { continue }
    $server = Get-CimInstance Win32_Process -Filter "ProcessId=$($crm.ParentProcessId)"
    if ($server.Name -eq 'node.exe' -and $server.CommandLine -match "$launcher`"? $Port$") {
        # The supervising process closes the monitoring listener when Next exits.
        Stop-Process -Id $processId -Force
        Wait-Process -Id $server.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
        if (Get-Process -Id $server.ProcessId -ErrorAction SilentlyContinue) { throw 'Monitoring did not stop.' }
        Write-Host 'Stopped both WACRM services.'
        exit 0
    }
}
throw "Port $Port is not managed by this WACRM launcher. No processes stopped."
