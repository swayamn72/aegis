# Run the exported app against a new, seeded and disposable local database.
# Start: powershell -ExecutionPolicy Bypass -File app\test\start.ps1
# Stop:  powershell -ExecutionPolicy Bypass -File app\test\start.ps1 -Stop
[CmdletBinding()]
param([switch]$Stop, [ValidateRange(0,9)][int]$Lane = 0, [ValidateSet('off','fake','test','cashfree')][string]$Payments = 'off')
$ErrorActionPreference = 'Stop'
# The dot-sourced script has its own -Stop, which would replace this value.
$stopRun = [bool]$Stop
$root = Split-Path (Split-Path $PSScriptRoot)
$script = Join-Path $PSScriptRoot 'serve.mjs'
$name = if ($Lane) { "app-test-$Lane" } else { 'app-test' }
$out = Join-Path $root ".aegis\$name.out"
$log = Join-Path $root ".aegis\$name.log"
$state = Join-Path $root ".aegis\$name.json"
$previous = @{}
foreach ($key in 'DATABASE_URL','AEGIS_LOCAL_HTTP','APP_TEST_LANE','APP_TEST_PAYMENTS') {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
try {
    # This supplies the database password through the environment only.
    . (Join-Path $root 'scripts\local-postgres.ps1') | Out-Null
    $env:APP_TEST_LANE = $Lane
    $env:APP_TEST_PAYMENTS = $Payments
    if ($stopRun) {
        & node $script --stop
        if ($LASTEXITCODE -ne 0) { throw 'Could not stop the app test server.' }
        return
    }
    if (Test-Path -LiteralPath $state) {
        throw 'The app test server is already recorded as running. Stop it first with -Stop.'
    }
    New-Item -ItemType Directory -Force (Join-Path $root '.aegis') | Out-Null
    $node = Start-Process -FilePath 'node' -ArgumentList "`"$script`"" -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $out -RedirectStandardError $log
    while (!($line = Get-Content -LiteralPath $out -TotalCount 1)) {
        if ($node.HasExited) { throw "The app test server did not start. See $log" }
        Start-Sleep -Milliseconds 500
    }
    Write-Output $line
} finally {
    foreach ($key in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')
    }
}
