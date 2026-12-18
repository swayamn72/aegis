# Use libpq PG* settings and a private, existing directory per cluster.
param(
    [Parameter(Mandatory)][string]$Directory,
    [ValidateRange(1, 3650)][int]$Keep = 7
)
$ErrorActionPreference = 'Stop'
$database = $env:PGDATABASE
if (!$database -or $database -cnotmatch '\A[a-z_][a-z0-9_]{0,62}\z') {
    throw 'Set PGDATABASE to a plain lowercase database name.'
}
$folder = Get-Item -LiteralPath $Directory
if ($folder -isnot [System.IO.DirectoryInfo]) { throw 'Expected a backup directory.' }

$stamp = [DateTime]::UtcNow.ToString("yyyyMMdd'T'HHmmssfffffff'Z'", [Globalization.CultureInfo]::InvariantCulture)
$prefix = "aegis-$database-"
$archive = Join-Path $folder.FullName "$prefix$stamp.dump"
$partial = "$archive.$([guid]::NewGuid()).partial"
try {
    # Write directly to disk. Never pipe binary data through PowerShell.
    try {
        pg_dump --no-password --format=custom --file $partial *> $null
        if ($LASTEXITCODE -ne 0) { throw 'Dump failed.' }
        pg_restore --list $partial *> $null
        if ($LASTEXITCODE -ne 0) { throw 'Unreadable archive.' }
    } catch {
        throw 'Backup failed. Check PostgreSQL tools, access and disk space.'
    }
    [System.IO.File]::Move($partial, $archive)
} finally {
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
}

# Only completed dumps of this database, newest UTC names first.
Get-ChildItem -LiteralPath $folder.FullName -File -Filter "$prefix*.dump" |
    Where-Object { $_.Name -cmatch "\A${prefix}[0-9]{8}T[0-9]{13}Z\.dump\z" } |
    Sort-Object Name -Descending |
    Select-Object -Skip $Keep |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName }
Write-Output $archive
