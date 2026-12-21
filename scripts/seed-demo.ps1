# Seed the local development database with demo data, then restart the preview.
# Usage: powershell -File scripts\seed-demo.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
. "$PSScriptRoot\local-postgres.ps1"
# Stop the running preview and start a seeding server with roomy local limits.
Get-Process aegis -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Resolve-Path 'target\debug\aegis.exe').Path } | Stop-Process -Force
Start-Sleep 1
$env:AEGIS_REGISTER_PER_HOUR = '500'; $env:AEGIS_LOGIN_PER_15_MIN = '500'; $env:AEGIS_WRITES_PER_MIN = '2000'
$server = Start-Process -FilePath 'target\debug\aegis.exe' -PassThru -WindowStyle Hidden
try {
    for ($i = 0; $i -lt 30 -and -not (Get-NetTCPConnection -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
    node "$PSScriptRoot\seed-demo.mjs"
    if ($LASTEXITCODE -ne 0) { throw 'Seeding failed.' }
} finally {
    Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
}
