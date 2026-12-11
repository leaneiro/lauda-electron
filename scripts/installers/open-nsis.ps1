param(
  [Parameter(Mandatory)] [string] $Installer,
  [Parameter(Mandatory)] [string] $Evidence
)
$ErrorActionPreference = 'Stop'

$DebugPort = 9222
$InstallDir = Join-Path $env:RUNNER_TEMP 'installed-app'
$AppLog = Join-Path $env:RUNNER_TEMP 'app.log'
$AppErrors = Join-Path $env:RUNNER_TEMP 'app-errors.log'

New-Item -ItemType Directory -Force -Path $Evidence | Out-Null
$EvidenceDir = (Resolve-Path $Evidence).Path

$setup = Start-Process -FilePath $Installer -ArgumentList '/S', "/D=$InstallDir" -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "the installer exited with $($setup.ExitCode)" }

$app = Get-ChildItem -Path $InstallDir -Filter '*.exe' | Where-Object { $_.Name -notlike 'Uninstall*' } | Select-Object -First 1
if (-not $app) { throw "the installer put no app in $InstallDir" }

$running = Start-Process -FilePath $app.FullName -ArgumentList "--remote-debugging-port=$DebugPort" -PassThru `
  -RedirectStandardOutput $AppLog -RedirectStandardError $AppErrors

node (Join-Path $PSScriptRoot 'window-check.mjs') $DebugPort (Join-Path $EvidenceDir 'windows.png')
$rendered = $LASTEXITCODE -eq 0
Stop-Process -Id $running.Id -Force -ErrorAction SilentlyContinue

if (-not $rendered) {
  Get-Content $AppLog, $AppErrors -ErrorAction SilentlyContinue
  throw "windows: the window of $($app.Name) did not render"
}
Write-Output "windows: the window of $($app.Name) rendered"
