#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param([ValidateRange(1,65535)][int]$Port = 3000)
$ErrorActionPreference = 'Stop'
# Only stop the Next child of this checkout and port.
$launcher = [regex]::Escape((Join-Path $PSScriptRoot 'factory.mjs'))
$pattern = '(?:^|\s)"?' + $launcher + '"?\s+"?' + $Port + '"?\s*$'
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
    Where-Object { $_.LocalPort -eq $Port })
if (!$listeners.Count) { Write-Host 'WACRM is already stopped.'; exit 0 }

$sales = @($listeners | Where-Object { $_.LocalPort -eq $Port -and $_.LocalAddress -eq '127.0.0.1' })
$verified = $false
if ($sales.Count -eq 1) {
    $crm = Get-CimInstance Win32_Process -Filter "ProcessId=$($sales[0].OwningProcess)"
    if ($crm) { $server = Get-CimInstance Win32_Process -Filter "ProcessId=$($crm.ParentProcessId)" }
    $verified = ($crm.Name -eq 'node.exe' -and $server.Name -eq 'node.exe' -and
        $crm.ParentProcessId -eq $server.ProcessId -and $server.CommandLine -match $pattern -and
        $server.CreationDate -le $crm.CreationDate)
}
if (!$verified) {
    foreach ($listener in $listeners) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        Write-Host "Port $($listener.LocalPort) address $($listener.LocalAddress) PID $($listener.OwningProcess) process $($owner.Name) parent $($owner.ParentProcessId)"
    }
    throw 'Cannot verify the listener belongs to this WACRM installation. No processes stopped.'
}
if ($PSCmdlet.ShouldProcess("WACRM PID $($crm.ProcessId) and launcher PID $($server.ProcessId)", 'Stop')) {
    # factory.mjs shuts down any managed tunnel when Next exits.
    Stop-Process -Id $crm.ProcessId -Force
    Wait-Process -Id $server.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
    if (Get-Process -Id $server.ProcessId -ErrorAction SilentlyContinue) { throw 'Launcher did not stop.' }
    Write-Host 'Stopped WACRM.'
}
