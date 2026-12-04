#requires -Version 5.1
[CmdletBinding()]
param([int]$Port = 3000)
$ErrorActionPreference = 'Stop'
$connections = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if (-not $connections) { Write-Host "No listener found on port $Port."; exit 0 }
$processIds = @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
foreach ($processId in $processIds) {
    if ($processId -eq $PID) { continue }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId"
    if ($process -and $process.CommandLine -match 'next|npm|node') {
        Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
        Write-Host "Stopped WACRM process $processId."
    } else {
        Write-Warning "Port $Port is owned by process $processId which does not look like WACRM; not stopping it."
    }
}
