# Run after cargo build. Creates a disposable DB in Aegis's isolated local cluster only.
# -Test picks tests/<name>.mjs. Each run gets a fresh database and server.
param(
    [ValidatePattern('^[a-z-]+$')][string]$Test = 'market',
    # Optional cargo build --target-dir target\<BuildFolder> while a preview holds the default executable.
    [ValidatePattern('^[A-Za-z0-9_-]+$')][string]$BuildFolder
)
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\local-postgres.ps1"
$dbName = 'aegis_check_' + [guid]::NewGuid().ToString('N')
$pgBin = Join-Path $env:ProgramFiles 'PostgreSQL\18\bin'
$target = Join-Path $PSScriptRoot '..\target'
if ($BuildFolder) { $target = Join-Path $target $BuildFolder }
$binPath = (Resolve-Path -LiteralPath (Join-Path $target 'debug\aegis.exe')).Path
$env:PGPASSWORD = ([uri]$env:DATABASE_URL).UserInfo.Split(':')[1]
$env:AEGIS_PORT = '4198'
# Tests make many calls from one address.
$env:AEGIS_REQUESTS_PER_MIN = '100000'
if ($Test -in 'checkout','booking-rules','refunds','records','payment-ui') {
    $env:AEGIS_PAYMENTS = 'fake'
    $env:AEGIS_LOCAL_HTTP = '1'
    $env:AEGIS_TEST_CHECKOUT_DB = $dbName
} else {
    Remove-Item Env:AEGIS_PAYMENTS -ErrorAction SilentlyContinue
}
if ($Test -in 'google','signin-ui') {
    $env:AEGIS_GOOGLE = 'fake'
    $env:AEGIS_LOCAL_HTTP = '1'
    $env:AEGIS_LOGIN_PER_15_MIN = '60'
    $env:AEGIS_TEST_CHECKOUT_DB = $dbName
} else {
    Remove-Item Env:AEGIS_GOOGLE -ErrorAction SilentlyContinue
}
$pushKeys = $null
if ($Test -eq 'push') {
    . "$PSScriptRoot\push-test-env.ps1"
    $pushKeys = Set-PushTestEnv
    $env:AEGIS_LOCAL_HTTP = '1'
    $env:AEGIS_TEST_CHECKOUT_DB = $dbName
} else {
    Remove-Item Env:AEGIS_PUSH -ErrorAction SilentlyContinue
}
if (Get-NetTCPConnection -LocalPort 4198 -State Listen -ErrorAction SilentlyContinue) {throw 'Test port already occupied.'}
& "$pgBin\createdb.exe" -h 127.0.0.1 -p 55483 -U aegis_dev $dbName
if ($LASTEXITCODE -ne 0) {throw 'Could not create the isolated test database.'}
$env:DATABASE_URL = $env:DATABASE_URL.Replace('/postgres?',('/' + $dbName + '?'))
$server = $null
$second = $null
# live-multi runs a second instance on 4196 with the same ticket secret.
if ($Test -eq 'live-multi') { $env:AEGIS_TICKET_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') }
try {
    if ($Test -in 'booking-rules','booking-eligibility','refunds','records','google','push') {
        $previousRegister = $env:AEGIS_REGISTER_PER_HOUR
        $previousWrites = $env:AEGIS_WRITES_PER_MIN
        $env:AEGIS_REGISTER_PER_HOUR = '10'
        $env:AEGIS_WRITES_PER_MIN = '150'
    }
    $server=Start-Process -FilePath $binPath -WorkingDirectory (Split-Path -Parent $PSScriptRoot) -WindowStyle Hidden -PassThru
    for ($i=0; $i -lt 50; $i++) {
        if ($server.HasExited) {throw 'Test server failed to start.'}
        try {
            Invoke-RestMethod 'http://127.0.0.1:4198/api/market' -Method POST -ContentType 'application/json' -Body '{"action":"browse"}' | Out-Null
            break
        } catch { Start-Sleep -Milliseconds 200 }
    }
    if ($Test -eq 'live-multi') {
        $env:AEGIS_PORT = '4196'
        $second=Start-Process -FilePath $binPath -WorkingDirectory (Split-Path -Parent $PSScriptRoot) -WindowStyle Hidden -PassThru
        for ($i=0; $i -lt 50; $i++) {
            if ($second.HasExited) {throw 'Second test server failed to start.'}
            try { Invoke-RestMethod 'http://127.0.0.1:4196/api/market' -Method POST -ContentType 'application/json' -Body '{"action":"browse"}' | Out-Null; break } catch { Start-Sleep -Milliseconds 200 }
        }
    }
    # Let fixtures run staff commands with the same executable as the test server.
    $previousTestBin = $env:AEGIS_TEST_BIN
    try {
        $env:AEGIS_TEST_BIN = $binPath
        node "$PSScriptRoot\..\tests\$Test.mjs"
    } finally {
        $env:AEGIS_TEST_BIN = $previousTestBin
    }
    if ($LASTEXITCODE -ne 0) {throw 'Marketplace check failed.'}
} finally {
    if ($Test -in 'booking-rules','booking-eligibility','refunds','records','google','push') {
        $env:AEGIS_REGISTER_PER_HOUR = $previousRegister
        $env:AEGIS_WRITES_PER_MIN = $previousWrites
    }
    foreach ($p in @($server, $second)) {
        if ($p -and !$p.HasExited -and $p.Path -eq $binPath) {
            Stop-Process -InputObject $p
            $p.WaitForExit()
        }
    }
    Remove-Item Env:AEGIS_TEST_CHECKOUT_DB,Env:AEGIS_PAYMENTS,Env:AEGIS_GOOGLE,Env:AEGIS_LOGIN_PER_15_MIN -ErrorAction SilentlyContinue
    if ($pushKeys) { Clear-PushTestEnv $pushKeys }
    Remove-Item Env:AEGIS_TICKET_SECRET -ErrorAction SilentlyContinue
    if ($dbName -match '^aegis_check_[a-f0-9]{32}$') {
        & "$pgBin\dropdb.exe" -h 127.0.0.1 -p 55483 -U aegis_dev $dbName
    }
    Remove-Item Env:PGPASSWORD
}
