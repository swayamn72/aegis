# Run after cargo build. Creates a disposable DB in Aegis's isolated local cluster only.
# -Test picks tests/<name>.mjs. Each run gets a fresh database and server.
param([ValidatePattern('^[a-z-]+$')][string]$Test = 'market')
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\local-postgres.ps1"
$dbName = 'aegis_check_' + [guid]::NewGuid().ToString('N')
$pgBin = Join-Path $env:ProgramFiles 'PostgreSQL\18\bin'
$binPath = (Resolve-Path -LiteralPath "$PSScriptRoot\..\target\debug\aegis.exe").Path
$env:PGPASSWORD = ([uri]$env:DATABASE_URL).UserInfo.Split(':')[1]
$env:AEGIS_PORT = '4198'
if (Get-NetTCPConnection -LocalPort 4198 -State Listen -ErrorAction SilentlyContinue) {throw 'Test port already occupied.'}
& "$pgBin\createdb.exe" -h 127.0.0.1 -p 55483 -U aegis_dev $dbName
if ($LASTEXITCODE -ne 0) {throw 'Could not create the isolated test database.'}
$env:DATABASE_URL = $env:DATABASE_URL.Replace('/postgres?',('/' + $dbName + '?'))
$server = $null
try {
    $server=Start-Process -FilePath $binPath -WorkingDirectory (Split-Path -Parent $PSScriptRoot) -WindowStyle Hidden -PassThru
    for ($i=0; $i -lt 50; $i++) {
        if ($server.HasExited) {throw 'Test server failed to start.'}
        try {
            Invoke-RestMethod 'http://127.0.0.1:4198/api/market' -Method POST -ContentType 'application/json' -Body '{"action":"browse"}' | Out-Null
            break
        } catch { Start-Sleep -Milliseconds 200 }
    }
    node "$PSScriptRoot\..\tests\$Test.mjs"
    if ($LASTEXITCODE -ne 0) {throw 'Marketplace check failed.'}
} finally {
    if ($server -and !$server.HasExited -and $server.Path -eq $binPath) {
        Stop-Process -InputObject $server
        $server.WaitForExit()
    }
    if ($dbName -match '^aegis_check_[a-f0-9]{32}$') {
        & "$pgBin\dropdb.exe" -h 127.0.0.1 -p 55483 -U aegis_dev $dbName
    }
    Remove-Item Env:PGPASSWORD
}
