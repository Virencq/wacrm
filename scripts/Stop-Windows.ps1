#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param([ValidateRange(1,65535)][int]$Port = 3000)
$ErrorActionPreference = 'Stop'
if ($Port -eq 3001) { throw 'Supply the sales port, normally 3000. Port 3001 is reserved for monitoring.' }

# The Next listener may have a different command line after startup.
# Verify the exact supervising script, both listeners and the parent link.
$launcher = [regex]::Escape((Join-Path $PSScriptRoot 'factory.mjs'))
$pattern = '(?:^|\s)"?' + $launcher + '"?\s+"?' + $Port + '"?\s*$'
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
    Where-Object { $_.LocalPort -in @($Port, 3001) })
if (!$listeners.Count) { Write-Host 'WACRM is already stopped.'; exit 0 }

$sales = @($listeners | Where-Object { $_.LocalPort -eq $Port -and $_.LocalAddress -eq '127.0.0.1' })
$monitor = @($listeners | Where-Object { $_.LocalPort -eq 3001 -and $_.LocalAddress -eq '127.0.0.1' })
$verified = $false
if ($sales.Count -eq 1 -and $monitor.Count -eq 1) {
    $crm = Get-CimInstance Win32_Process -Filter "ProcessId=$($sales[0].OwningProcess)"
    $server = Get-CimInstance Win32_Process -Filter "ProcessId=$($monitor[0].OwningProcess)"
    $verified = ($crm.Name -eq 'node.exe' -and $server.Name -eq 'node.exe' -and
        $crm.ParentProcessId -eq $server.ProcessId -and $server.CommandLine -match $pattern -and
        $server.CreationDate -le $crm.CreationDate)
}
if (!$verified) {
    foreach ($listener in $listeners) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        Write-Host "Port $($listener.LocalPort) address $($listener.LocalAddress) PID $($listener.OwningProcess) process $($owner.Name) parent $($owner.ParentProcessId)"
    }
    throw 'Cannot verify both listeners belong to this WACRM installation. No processes stopped.'
}
if ($PSCmdlet.ShouldProcess("WACRM sales PID $($crm.ProcessId) and monitor PID $($server.ProcessId)", 'Stop')) {
    # factory.mjs shuts down its monitor and managed tunnel when Next exits.
    Stop-Process -Id $crm.ProcessId -Force
    Wait-Process -Id $server.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
    if (Get-Process -Id $server.ProcessId -ErrorAction SilentlyContinue) { throw 'Monitoring did not stop.' }
    Write-Host 'Stopped both WACRM services.'
}
