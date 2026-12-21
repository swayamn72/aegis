# Throwaway keys and settings for the push check. Dot-source this file.
function Set-PushTestEnv {
    $dir = Join-Path $env:TEMP ('aegis-push-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $dir | Out-Null
    node "$PSScriptRoot\..\tests\push-keys.mjs" $dir
    if ($LASTEXITCODE -ne 0) { throw 'Could not create test keys.' }
    $env:AEGIS_PUSH = 'fake'
    $env:AEGIS_PUSH_FAKE_URL = 'http://127.0.0.1:4197'
    $env:AEGIS_PUSH_FCM_FILE = "$dir\fcm.json"
    $env:AEGIS_PUSH_APNS_FILE = "$dir\apns.p8"
    $env:AEGIS_PUSH_APNS_KEY_ID = 'TESTKEY123'
    $env:AEGIS_PUSH_APNS_TEAM_ID = 'TESTTEAM12'
    $env:AEGIS_PUSH_VAPID_FILE = "$dir\vapid.pem"
    $env:AEGIS_PUSH_CONTACT = 'mailto:test@example.com'
    $dir
}
function Clear-PushTestEnv($dir) {
    Remove-Item Env:AEGIS_PUSH* -ErrorAction SilentlyContinue
    if ($dir -match 'aegis-push-[a-f0-9]{32}$') { Remove-Item -LiteralPath $dir -Recurse -ErrorAction SilentlyContinue }
}
