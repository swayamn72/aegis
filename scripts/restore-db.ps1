# Use a trusted archive and an isolated PG* target with the aegis_owner role.
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][string]$NewDatabase
)
$ErrorActionPreference = 'Stop'
if (!$env:PGHOST -or !$env:PGUSER -or $env:PGHOST.Contains(',')) {
    throw 'Set PGHOST to one restore host and PGUSER to the restore login.'
}
# Exclude options, connection strings and identifiers PostgreSQL would truncate.
if ($NewDatabase -cnotmatch '\A[a-z_][a-z0-9_]{0,62}\z') {
    throw 'Use a new lowercase database name (letters, digits and underscores, max 63).'
}
$file = Get-Item -LiteralPath $Archive
if ($file -isnot [System.IO.FileInfo]) { throw 'Expected a dump file.' }

$sanity = @'
SET ROLE aegis_owner;
DO $$
BEGIN
    IF (SELECT count(*) FROM public._sqlx_migrations WHERE success AND version IN (1,2,3)) <> 3
       OR EXISTS (SELECT FROM public._sqlx_migrations WHERE NOT success)
       OR NOT EXISTS (SELECT FROM pg_extension WHERE extname = 'btree_gist') THEN
        RAISE EXCEPTION 'Missing migrations or extension';
    END IF;
    PERFORM id FROM public.account_users LIMIT 1;
    PERFORM id FROM public.coach_requests LIMIT 1;
    PERFORM seq FROM public.session_messages LIMIT 1;
    PERFORM id FROM public.player_devices LIMIT 1;
END;
$$;
'@

# Keep native diagnostics (including connection details and COPY data) out of logs.
$failure = 'Cannot read the dump archive.'
try {
    pg_restore --list $file.FullName *> $null
    if ($LASTEXITCODE -ne 0) { throw $failure }

    # CREATE DATABASE is the atomic existence check. Never reuse or drop a target.
    $failure = 'Creation refused. Database already exists or creation failed.'
    createdb --no-password --maintenance-db=postgres --template=template0 --owner=aegis_owner $NewDatabase *> $null
    if ($LASTEXITCODE -ne 0) { throw $failure }

    $failure = 'Restore failed. Inspect the new database before retrying with another name.'
    pg_restore --no-password --exit-on-error --single-transaction --no-owner --no-privileges --role=aegis_owner --dbname $NewDatabase $file.FullName *> $null
    if ($LASTEXITCODE -ne 0) { throw $failure }

    $failure = 'Restored database failed the sanity check. Keep it isolated.'
    psql -X --no-password --set ON_ERROR_STOP=1 --dbname $NewDatabase --command $sanity *> $null
    if ($LASTEXITCODE -ne 0) { throw $failure }
} catch {
    throw $failure
}
Write-Output 'Restore and sanity check passed.'
