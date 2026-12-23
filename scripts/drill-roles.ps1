# Disposable cluster drill: db-roles.sql, migrate as owner, app/operator least privilege,
# real flows as those roles, backup, restore, compare. Run after cargo build (debug) with
# PostgreSQL 18 client and server tools installed. Uses its own temporary cluster on
# 127.0.0.1:55490 with random passwords that are never printed, then deletes it.
param([ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$BuildFolder)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $env:ProgramFiles 'PostgreSQL\18\bin'
$env:PATH = "$bin;$env:PATH"
$work = Join-Path ([IO.Path]::GetTempPath()) ('aegis-drill-' + [guid]::NewGuid().ToString('N'))
$port = '55490'
$exe = "$root\target\debug\aegis.exe"
if ($BuildFolder) { $exe = "$root\target\$BuildFolder\debug\aegis.exe" }
$env:AEGIS_TEST_BIN=$exe
if (Test-Path $work) { throw 'Old drill directory exists.' }
New-Item -ItemType Directory $work | Out-Null
$pw = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$db = 'aegis_check_' + [guid]::NewGuid().ToString('N')
$server = $null
function Step($name) { Write-Output "== $name" }
function Run-Psql([string]$user, [string]$database, [string[]]$extra) {
    & psql -X -h 127.0.0.1 -p $port -U $user -d $database -v ON_ERROR_STOP=1 @extra
    if ($LASTEXITCODE -ne 0) { throw "psql failed as $user" }
}
function Url($user, $role) {
    $u = "postgres://${user}:$pw@127.0.0.1:$port/$db" + '?sslmode=disable'
    if ($role) { $u += "&options=-crole%3D$role" }
    $u
}
function Expect-Denied($user, $sql) {
    $ErrorActionPreference = 'Continue'
    & psql -X -h 127.0.0.1 -p $port -U $user -d $db -v ON_ERROR_STOP=1 -tAc $sql *> $null
    if ($LASTEXITCODE -eq 0) { throw "$user was allowed: $sql" }
    Write-Output "denied as expected: $user $sql"
}
function Start-Server {
    $env:DATABASE_URL = Url 'drill_app' ''
    $env:AEGIS_AUTO_MIGRATE = '0'; $env:AEGIS_PORT = '4198'; $env:AEGIS_LOCAL_HTTP = '1'; $env:AEGIS_REQUESTS_PER_MIN = '100000'
    $p = Start-Process -FilePath $exe -WorkingDirectory $root -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 50; $i++) {
        if ($p.HasExited) { throw 'Server exited (schema check or grants?).' }
        try { Invoke-RestMethod 'http://127.0.0.1:4198/api/market' -Method POST -ContentType 'application/json' -Body '{"action":"browse"}' | Out-Null; return $p } catch { Start-Sleep -Milliseconds 200 }
    }
    throw 'Server did not answer.'
}
function Stop-Server($p) { if ($p -and !$p.HasExited) { Stop-Process -InputObject $p; $p.WaitForExit() } }
try {
    Step 'init cluster'
    $pwfile = Join-Path $work 'pw.tmp'
    Set-Content -LiteralPath $pwfile -Value $pw -Encoding ASCII -NoNewline
    & initdb -D "$work\data" -U drill_admin -A scram-sha-256 --encoding=UTF8 --locale=C "--pwfile=$pwfile" *> "$work\initdb.log"
    Remove-Item -LiteralPath $pwfile
    if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }
    Start-Process -FilePath "$bin\pg_ctl.exe" -ArgumentList @('-D', "`"$work\data`"", '-l', "`"$work\pg.log`"", '-o', "`"-p $port -h 127.0.0.1`"", 'start') -WindowStyle Hidden | Out-Null
    for ($i = 0; $i -lt 50; $i++) { & pg_isready -h 127.0.0.1 -p $port *> $null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep -Milliseconds 300 }
    $env:PGPASSWORD = $pw
    & createdb -h 127.0.0.1 -p $port -U drill_admin $db
    if ($LASTEXITCODE -ne 0) { throw 'createdb failed' }

    Step 'db-roles bootstrap pass'
    $env:AEGIS_APP_PASSWORD = $pw
    Run-Psql drill_admin $db @('-q', '-f', "$root\scripts\db-roles.sql")
    Remove-Item Env:AEGIS_APP_PASSWORD
    # Release, CLI and backup logins as LAUNCH.md describes. aegis_app logs in itself.
    Run-Psql drill_admin $db @('-q', '-c', "CREATE ROLE drill_release LOGIN PASSWORD '$pw' IN ROLE aegis_owner; CREATE ROLE drill_cli LOGIN PASSWORD '$pw' IN ROLE aegis_operator; CREATE ROLE drill_app LOGIN PASSWORD '$pw' IN ROLE aegis_app; CREATE ROLE drill_purge LOGIN PASSWORD '$pw' IN ROLE aegis_retention; GRANT CONNECT ON DATABASE $db TO drill_release, drill_cli, drill_app, drill_purge;")

    Step 'server refuses an unmigrated schema'
    $ErrorActionPreference = 'Continue'
    try { $s = Start-Server; Stop-Server $s; throw 'Server started without migrations.' } catch { if ($_.Exception.Message -eq 'Server started without migrations.') { throw }; Write-Output "refused as expected: $($_.Exception.Message)" }
    $ErrorActionPreference = 'Stop'

    Step 'migrate as aegis_owner'
    $env:DATABASE_URL = Url 'drill_release' 'aegis_owner'
    & $exe migrate
    if ($LASTEXITCODE -ne 0) { throw 'migrate failed' }

    Step 'grants-only pass'
    Run-Psql drill_admin $db @('-q', '-v', 'grants_only=on', '-f', "$root\scripts\db-roles.sql")
    Run-Psql drill_admin $db @('-q', '-c', 'SET ROLE aegis_owner; GRANT SELECT (version, success, checksum) ON public._sqlx_migrations TO aegis_app, aegis_operator, aegis_retention;')

    Step 'privilege boundaries'
    Expect-Denied drill_app 'CREATE TABLE x (i int)'
    Expect-Denied drill_app 'CREATE TEMP TABLE x (i int)'
    Expect-Denied drill_app 'SET ROLE aegis_owner'
    # Staff edits go through the app with a staff check in SQL; it may never grant staff or rewrite the log.
    Expect-Denied drill_app "INSERT INTO staff (account_id, added_at) VALUES ('x', 0)"
    Expect-Denied drill_app 'DELETE FROM staff'
    Expect-Denied drill_app "UPDATE staff_actions SET detail = 'x'"
    Expect-Denied drill_app 'DELETE FROM staff_actions'
    Expect-Denied drill_app "UPDATE account_users SET username = 'x'"
    Expect-Denied drill_app 'DELETE FROM _sqlx_migrations'
    Expect-Denied drill_app "UPDATE reports SET note = 'x'"
    Expect-Denied drill_app 'UPDATE player_reviews SET rating = 5'
    Expect-Denied drill_app 'DELETE FROM player_reviews'
    Expect-Denied drill_app 'UPDATE reviews SET rating = 5'
    Expect-Denied drill_app 'DELETE FROM account_users'
    Expect-Denied drill_app 'UPDATE payments SET total = 0'
    Expect-Denied drill_app 'UPDATE payments SET checkout_terms = NULL'
    Expect-Denied drill_app 'UPDATE payments SET invoice_issuer = NULL'
    Expect-Denied drill_app "UPDATE payout_accounts SET checkout_env = 'test'"
    Expect-Denied drill_app 'UPDATE payments SET coach_share = 1'
    Expect-Denied drill_app 'DELETE FROM transfers'
    Expect-Denied drill_app "UPDATE payout_accounts SET account_id = 'x'"
    Expect-Denied drill_app 'DELETE FROM payments'
    Expect-Denied drill_app 'DELETE FROM coach_strikes'
    Expect-Denied drill_app 'UPDATE disputes SET amount = 1'
    Expect-Denied drill_app 'DELETE FROM refunds'
    Expect-Denied drill_app 'DELETE FROM recon_runs'
    Expect-Denied drill_app 'UPDATE account_google SET sub_hash = sub_hash'
    Expect-Denied drill_app 'UPDATE google_logins SET binding_hash = binding_hash'
    Expect-Denied drill_app 'UPDATE google_logins SET purpose = purpose'
    Expect-Denied drill_app 'UPDATE push_devices SET token = token'
    Expect-Denied drill_app "SELECT push_add('x','message','x')"
    Expect-Denied drill_purge 'SELECT token FROM push_devices'
    Expect-Denied drill_app 'UPDATE recon_items SET ours=1'
    Expect-Denied drill_app 'UPDATE refunds SET amount = 1'
    Expect-Denied drill_app "UPDATE fee_invoices SET number = 'x'"
    Expect-Denied drill_app 'DELETE FROM payment_events'
    Expect-Denied drill_app 'DELETE FROM notices WHERE false'
    Expect-Denied drill_cli 'CREATE TABLE x (i int)'
    Expect-Denied drill_cli 'DELETE FROM session_messages'
    Expect-Denied drill_cli "SELECT close_market_account('x', '\x00', 'x')"
    Expect-Denied drill_cli 'DELETE FROM account_users'
    Expect-Denied drill_cli 'DELETE FROM reports'
    Expect-Denied drill_cli 'SELECT total FROM payments'
    Expect-Denied drill_cli 'SELECT player, coach FROM payments'
    Expect-Denied drill_cli 'SELECT provider_payment FROM payments'
    Expect-Denied drill_cli "UPDATE payments SET checkout_env = 'test'"
    Expect-Denied drill_cli 'SELECT provider_account FROM payout_accounts'
    Expect-Denied drill_cli 'SELECT amount FROM transfers'
    Expect-Denied drill_cli 'SELECT amount FROM refunds'
    Expect-Denied drill_purge "UPDATE account_users SET verified = true"
    Expect-Denied drill_purge "UPDATE coach_profiles SET status = 'approved'"
    Expect-Denied drill_purge "INSERT INTO session_messages (room, sender, body, sent_at) VALUES ('x', 'x', 'x', 0)"
    Expect-Denied drill_purge "SELECT body FROM session_messages"
    Expect-Denied drill_purge "SELECT evidence FROM coach_profiles"

    Step 'marketplace flow as aegis_app, CLI as aegis_operator'
    $env:AEGIS_TEST_SQL_USER = 'drill_admin'
    $env:AEGIS_TEST_PURGE_URL = Url 'drill_purge' 'aegis_retention'
    foreach ($t in 'market', 'account-delete', 'purge', 'teammates', 'training-sync', 'account-safety', 'offers', 'staff', 'trust', 'payments', 'checkout', 'booking-rules', 'refunds', 'records', 'google', 'push') {
        if ($t -eq 'booking-rules') {
            # The CHECK needs an existing profile from the preceding checkout fixture.
            Expect-Denied drill_app "UPDATE coach_profiles SET booking_mode='x'"
        }
        if ($t -in 'booking-rules','refunds','records','google','push') {
            $previousRegister = $env:AEGIS_REGISTER_PER_HOUR
            $previousWrites = $env:AEGIS_WRITES_PER_MIN
            $env:AEGIS_REGISTER_PER_HOUR = '10'
            $env:AEGIS_WRITES_PER_MIN = '150'
        }
        if ($t -eq 'google') { $env:AEGIS_GOOGLE = 'fake'; $env:AEGIS_LOGIN_PER_15_MIN = '60'; $env:AEGIS_TEST_CHECKOUT_DB = $db }
        $pushKeys = $null
        if ($t -eq 'push') { . "$root\scripts\push-test-env.ps1"; $pushKeys = Set-PushTestEnv; $env:AEGIS_TEST_CHECKOUT_DB = $db }
        if ($t -in 'checkout','booking-rules','refunds','records') {
            $env:AEGIS_PAYMENTS = 'fake'
            $env:AEGIS_TEST_CHECKOUT_DB = $db
        } else {
            Remove-Item Env:AEGIS_PAYMENTS -ErrorAction SilentlyContinue
        }
        try {
            $server = Start-Server
        } finally {
            if ($t -in 'booking-rules','refunds','records','google','push') {
                $env:AEGIS_REGISTER_PER_HOUR = $previousRegister
                $env:AEGIS_WRITES_PER_MIN = $previousWrites
            }
        }
        $env:DATABASE_URL = Url 'drill_cli' 'aegis_operator'
        Push-Location $root
        node "tests\$t.mjs"
        $code = $LASTEXITCODE
        Pop-Location
        Stop-Server $server; $server = $null
        Remove-Item Env:AEGIS_PAYMENTS,Env:AEGIS_TEST_CHECKOUT_DB,Env:AEGIS_GOOGLE,Env:AEGIS_LOGIN_PER_15_MIN -ErrorAction SilentlyContinue
        if ($pushKeys) { Clear-PushTestEnv $pushKeys }
        if ($code -ne 0) {
            # The cluster log goes with the cluster, so show its last errors here. Statements may hold test data only.
            Select-String -LiteralPath "$work\pg.log" -Pattern 'ERROR:|FATAL:' | Select-Object -Last 5 | ForEach-Object { Write-Output $_.Line }
            throw "$t failed under least-privilege roles"
        }
    }

    Step 'backup'
    New-Item -ItemType Directory "$work\backups" | Out-Null
    $env:PGHOST = '127.0.0.1'; $env:PGPORT = $port; $env:PGUSER = 'drill_admin'; $env:PGDATABASE = $db
    $archive = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$root\scripts\backup-db.ps1" -Directory "$work\backups" -Keep 7
    if ($LASTEXITCODE -ne 0) { throw 'backup failed' }
    Write-Output "archive: $(Split-Path -Leaf $archive)"

    Step 'restore into a new database'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$root\scripts\restore-db.ps1" -Archive $archive -NewDatabase aegis_drill_01
    if ($LASTEXITCODE -ne 0) { throw 'restore failed' }
    $ErrorActionPreference = 'Continue'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$root\scripts\restore-db.ps1" -Archive $archive -NewDatabase aegis_drill_01 *> $null
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -eq 0) { throw 'restore reused an existing database name' }
    Write-Output 'repeat restore name refused as expected'

    Step 'compare source and restore'
    $q = "SELECT string_agg(t || '=' || n, ' ' ORDER BY t) FROM (SELECT 'users' t, count(*) n FROM account_users UNION ALL SELECT 'requests', count(*) FROM coach_requests UNION ALL SELECT 'messages', count(*) FROM session_messages UNION ALL SELECT 'reports', count(*) FROM reports UNION ALL SELECT 'held_names', count(*) FROM deleted_usernames UNION ALL SELECT 'migrations', count(*) FROM _sqlx_migrations WHERE success UNION ALL SELECT 'functions', count(*) FROM pg_proc WHERE proname = 'close_market_account') c"
    $a = & psql -X -h 127.0.0.1 -p $port -U drill_admin -d $db -tAc $q
    $b = & psql -X -h 127.0.0.1 -p $port -U drill_admin -d aegis_drill_01 -tAc $q
    Write-Output "source:   $a"; Write-Output "restored: $b"
    if ($a -ne $b) { throw 'Restored counts differ.' }
    $excl = & psql -X -h 127.0.0.1 -p $port -U drill_admin -d aegis_drill_01 -tAc "SELECT count(*) FROM pg_constraint WHERE contype = 'x'"
    Write-Output "exclusion constraints in restore: $excl"
    if ([int]$excl -lt 1) { throw 'Booking exclusion constraint missing after restore.' }
    Write-Output 'DRILL PASSED'
} finally {
    Stop-Server $server
    if (Test-Path "$work\data\PG_VERSION") { & pg_ctl -D "$work\data" -m fast -w stop *> $null }
    Remove-Item Env:PGPASSWORD, Env:DATABASE_URL, Env:AEGIS_APP_PASSWORD -ErrorAction SilentlyContinue
    Start-Sleep 1
    $resolved=(Resolve-Path -LiteralPath $work).Path
    if ((Split-Path -Parent $resolved) -ne [IO.Path]::GetTempPath().TrimEnd('\') -or
        (Split-Path -Leaf $resolved) -notmatch '^aegis-drill-[0-9a-f]{32}$' -or
        ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected drill directory. Refusing cleanup.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path $work) { Write-Output 'WARNING: drill directory not removed' } else { Write-Output 'drill cluster removed' }
}
