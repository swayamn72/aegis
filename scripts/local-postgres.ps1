# Dot source this script in PowerShell to start an isolated local development cluster.
param([switch]$Stop, [string]$Bin = "$env:ProgramFiles\PostgreSQL\18\bin")
$pgHome = Join-Path $env:LOCALAPPDATA 'Aegis\dev'
$pgData = Join-Path $pgHome 'data'
$keyFile = Join-Path $pgHome 'password.dpapi'
$pgPort = 55483
if (!(Test-Path -LiteralPath (Join-Path $Bin 'pg_ctl.exe'))) {throw "Set -Bin to the PostgreSQL bin directory."}
if ($Stop) {
    & "$Bin\pg_ctl.exe" -D $pgData -m fast -w stop
    return
}
if (!(Test-Path -LiteralPath $pgHome)) {New-Item -ItemType Directory -Path $pgHome -Force | Out-Null}
if (!(Test-Path -LiteralPath $keyFile)) {
    if (Test-Path -LiteralPath $pgData) {throw 'Unexpected existing cluster without its key.'}
    $devPass = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    ConvertTo-SecureString -AsPlainText $devPass -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $keyFile
}
$secret = Get-Content -LiteralPath $keyFile | ConvertTo-SecureString
$devPass = [System.Net.NetworkCredential]::new('', $secret).Password
if (!(Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION'))) {
    $tmp = Join-Path $pgHome ([guid]::NewGuid().ToString('N') + '.tmp')
    try {
        Set-Content -LiteralPath $tmp -Value $devPass -Encoding ASCII
        & "$Bin\initdb.exe" -D $pgData -U aegis_dev -A scram-sha-256 --encoding=UTF8 --locale=C "--pwfile=$tmp"
        if ($LASTEXITCODE -ne 0) {throw 'Local PostgreSQL initialization failed.'}
    } finally {Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue}
}
& "$Bin\pg_ctl.exe" -D $pgData status | Out-Null
if ($LASTEXITCODE -ne 0) {
    & "$Bin\pg_ctl.exe" -D $pgData -l (Join-Path $pgHome 'server.log') -o "-p $pgPort -h 127.0.0.1" -w start
    if ($LASTEXITCODE -ne 0) {throw 'Could not start the development database.'}
}
$env:DATABASE_URL = "postgres://aegis_dev:$devPass@127.0.0.1:$pgPort/postgres?sslmode=disable"
Remove-Variable devPass,secret
$env:AEGIS_LOCAL_HTTP = '1'
Write-Output 'Aegis development database is ready on the loopback interface.'
