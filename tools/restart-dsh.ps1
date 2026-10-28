<#
  Restart the DeepSeek Harness desktop app so a newly installed profile bundle loads.

  Usage (optionally with a delay so you can finish reading):
    powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\restart-dsh.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\restart-dsh.ps1 -DelaySeconds 20

  The executable is discovered from the running process; pass -Exe to override.
#>
param(
  [int]$DelaySeconds = 0,
  [string]$Exe = ''
)

$name = 'DeepSeek Harness'

if ($DelaySeconds -gt 0) {
  Write-Host "restarting $name in $DelaySeconds s ..."
  Start-Sleep -Seconds $DelaySeconds
}

$procs = Get-Process -Name $name -ErrorAction SilentlyContinue
$resolved = $Exe
if (-not $resolved) {
  $running = $procs | Where-Object { $_.Path } | Select-Object -First 1
  if ($running) { $resolved = $running.Path }
}
if (-not $resolved -or -not (Test-Path -LiteralPath $resolved)) {
  Write-Host "cannot locate the DeepSeek Harness executable; pass -Exe <path>"
  exit 1
}

$main = $procs | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($main) {
  Write-Host "asking pid $($main.Id) to close ..."
  $main.CloseMainWindow() | Out-Null
  if (-not $main.WaitForExit(15000)) {
    Write-Host 'close timed out; terminating'
  }
}

Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

Write-Host "starting $resolved"
Start-Process -FilePath $resolved
Write-Host 'done — the profile reloads dsh-computeruse on boot'
