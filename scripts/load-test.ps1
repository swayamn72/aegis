# Run after cargo build. Prefer a current release build for comparable measurements.
$ErrorActionPreference = 'Stop'
if (Get-NetTCPConnection -LocalPort 4197 -State Listen -ErrorAction SilentlyContinue) { throw 'Load test port already occupied.' }
. "$PSScriptRoot\local-postgres.ps1"

$root = Split-Path -Parent $PSScriptRoot
$binary = Join-Path $root 'target\release\aegis.exe'
if (!(Test-Path -LiteralPath $binary -PathType Leaf)) { $binary = Join-Path $root 'target\debug\aegis.exe' }
$binPath = (Resolve-Path -LiteralPath $binary).Path
$pgBin = Join-Path $env:ProgramFiles 'PostgreSQL\18\bin'
$pgArgs = @('-h', '127.0.0.1', '-p', '55483', '-U', 'aegis_dev', '-w')
$dbName = 'aegis_check_' + [guid]::NewGuid().ToString('N')
$url = [uri]$env:DATABASE_URL
if ($url.Host -ne '127.0.0.1' -or $url.Port -ne 55483 -or $url.AbsolutePath -cne '/postgres') {
    throw 'Expected the isolated local PostgreSQL cluster.'
}
$server = $null
$created = $false
try {
    $env:PGPASSWORD = $url.UserInfo.Split(':')[1]
    & "$pgBin\createdb.exe" @pgArgs $dbName
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated load database.' }
    $created = $true
    $testUrl = [UriBuilder]::new($url)
    $testUrl.Path = $dbName
    $env:DATABASE_URL = $testUrl.Uri.AbsoluteUri
    $env:AEGIS_PORT = '4197'; $env:AEGIS_REQUESTS_PER_MIN = '10000000'
    $env:AEGIS_LOAD_BASE = 'http://127.0.0.1:4197'
    Write-Host "Load test using $binPath"
    $server = Start-Process -FilePath $binPath -WorkingDirectory $root -WindowStyle Hidden -PassThru
    Remove-Item Env:DATABASE_URL
    for ($i = 0; $i -lt 50; $i++) {
        if ($server.HasExited) { throw 'Load server failed to start.' }
        try {
            Invoke-RestMethod "$env:AEGIS_LOAD_BASE/api/market" -Method POST -ContentType 'application/json' -Body '{"action":"browse"}' -TimeoutSec 5 -MaximumRedirection 0 | Out-Null
            break
        } catch { Start-Sleep -Milliseconds 200 }
    }
    if ($i -eq 50) { throw 'Timed out waiting for marketplace migrations.' }
    foreach ($script in 'seed-load.sql', 'explain-directory.sql') {
        & "$pgBin\psql.exe" @pgArgs -X -v ON_ERROR_STOP=1 -P pager=off -d $dbName -f "$PSScriptRoot\$script"
        if ($LASTEXITCODE -ne 0) { throw "$script failed." }
    }
    Remove-Item Env:PGPASSWORD
    node "$root\tests\load.mjs"
    if ($LASTEXITCODE -ne 0) { throw 'Load test failed.' }
} finally {
    try {
        if ($server -and !$server.HasExited -and $server.Path -eq $binPath) {
            Stop-Process -InputObject $server
            $server.WaitForExit()
        }
        if ($created -and $dbName -match '^aegis_check_[a-f0-9]{32}$') {
            $env:PGPASSWORD = $url.UserInfo.Split(':')[1]
            & "$pgBin\dropdb.exe" @pgArgs $dbName
            if ($LASTEXITCODE -ne 0) { throw "Could not drop $dbName." }
        }
    } finally {
        Remove-Item Env:PGPASSWORD, Env:DATABASE_URL, Env:AEGIS_PORT, Env:AEGIS_LOAD_BASE -ErrorAction SilentlyContinue
    }
}
