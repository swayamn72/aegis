# Run the locally seeded Carbon preview against Aegis's isolated development cluster.
# Example: .\scripts\start-carbon.ps1 -GoogleClientFile "$env:LOCALAPPDATA\Aegis\google-client.json"
[CmdletBinding()]
param(
    [string]$GoogleClientFile,
    [ValidatePattern('^aegis_carbon_[A-Za-z0-9_]+$')][string]$DatabaseName,
    [ValidateRange(1024,65535)][int]$Port = 4188,
    [ValidatePattern('^[A-Za-z0-9_-]+$')][string]$BuildFolder,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$origin = "http://localhost:$Port"
$callback = "$origin/auth/google/callback"
$root = Split-Path -Parent $PSScriptRoot
if ($GoogleClientFile) {
    # Never put the credential in a command line, a browser bundle or a diagnostic.
    try {
        $client = (Get-Content -LiteralPath $GoogleClientFile -Raw -Encoding UTF8 | ConvertFrom-Json).web
    } catch {
        throw 'Could not read the client JSON. Check the file path and download a Web application client from Google Cloud.'
    }
    if ($client.client_id -cnotmatch '^[a-zA-Z0-9_.-]+\.apps\.googleusercontent\.com$' -or
        $client.client_secret -cnotmatch '^[!-~]{1,200}$' -or !$client.client_secret) {
        throw 'A Google Web application client ID and client secret are required.'
    }
    if ($client.redirect_uris -cnotcontains $callback) {
        throw "Register this authorized redirect URI in Google Cloud and download the updated JSON: $callback"
    }
    Write-Output "Google client settings match $callback"
}
if (!$DatabaseName) {
    # Only inspect filenames created by the preview seeder.
    $previews = @(Get-ChildItem -LiteralPath "$root\.aegis" -File -Filter 'aegis_carbon_*-accounts.txt' |
        Where-Object { $_.Name -cmatch '^aegis_carbon_[A-Za-z0-9_]+-accounts\.txt$' })
    if ($previews.Count -ne 1) { throw 'Specify the seeded preview database with -DatabaseName aegis_carbon_...' }
    $DatabaseName = $previews[0].Name -replace '-accounts\.txt$',''
}
if ($CheckOnly) { return }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $Port is already in use. Stop the existing preview before restarting it."
}
$previous = @{}
foreach ($name in 'DATABASE_URL','AEGIS_LOCAL_HTTP','AEGIS_PORT','AEGIS_PUBLIC_URL','AEGIS_PAYMENTS',
                   'AEGIS_GOOGLE','AEGIS_GOOGLE_CLIENT_ID','AEGIS_GOOGLE_CLIENT_SECRET') {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process')
}
Push-Location -LiteralPath $root
try {
    . "$PSScriptRoot\local-postgres.ps1"
    $env:DATABASE_URL = $env:DATABASE_URL.Replace('/postgres?', ('/' + $DatabaseName + '?'))
    $env:AEGIS_PAYMENTS = 'off'
    $env:AEGIS_PORT = "$Port"
    $env:AEGIS_PUBLIC_URL = $origin
    $env:AEGIS_GOOGLE = 'off'
    if ($GoogleClientFile) {
        $env:AEGIS_GOOGLE_CLIENT_ID = $client.client_id
        $env:AEGIS_GOOGLE_CLIENT_SECRET = $client.client_secret
        $env:AEGIS_GOOGLE = 'on'
    }
    Write-Output "Open $origin/#signin in your browser."
    $target = Join-Path $root 'target'
    if ($BuildFolder) { $target = Join-Path $target $BuildFolder }
    & (Join-Path $target 'debug\aegis.exe')
    if ($LASTEXITCODE -ne 0) { throw 'Aegis stopped. See the server message above.' }
} finally {
    foreach ($name in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process')
    }
    Pop-Location
}
