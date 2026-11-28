<#
.SYNOPSIS
  Schnellcheck des SenseTV Custom Launchers auf dem Hisense 55E7NQ.
.DESCRIPTION
  Zeigt laufenden Build (MD5 vs. lokaler Build), SystemUI-Prozess, die letzten [Sense Launcher]-Meldungen,
  JS-Fehler und den CEC-Status beim Tastendruck auf HDMI. Mit -Watch werden neue Meldungen live angezeigt.
.EXAMPLE
  .\custom-launcher\tools\tv-check.ps1
  .\custom-launcher\tools\tv-check.ps1 -Lines 40
  .\custom-launcher\tools\tv-check.ps1 -Watch
#>
param(
    [string]$TvIp = "192.168.8.202",
    [int]$Port = 8008,
    [string]$KeyPath = (Join-Path $PSScriptRoot "..\..\.ssh\sensetv_ed25519"),
    [int]$Lines = 20,
    [switch]$Watch
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path $KeyPath)) { throw "SSH-Key nicht gefunden: $KeyPath" }
$ssh = @("-o", "ConnectTimeout=8", "-o", "LogLevel=ERROR", "-o", "StrictHostKeyChecking=no",
         "-o", "UserKnownHostsFile=NUL", "-o", "BatchMode=yes", "-p", "$Port", "-i", $KeyPath, "root@$TvIp")
$esc = [char]27

function Invoke-Tv([string]$cmd) {
    $out = & ssh @ssh ("export PATH=/basic/bin:/bin:/usr/bin:/sbin:/usr/sbin; " + $cmd) 2>&1
    if ($LASTEXITCODE -ne 0) { throw "SSH fehlgeschlagen: $($out -join ' ')" }
    return $out
}
function Get-LauncherLines {
    # Windows PowerShell 5.1 verschluckt doppelte Anfuehrungszeichen fuer externe Programme -> nur '' verwenden
    $raw = Invoke-Tv 'for f in /var/log/log.txt.2 /var/log/log.txt.1 /var/log/log.txt; do [ -f $f ] && grep -h -a ''Sense Launcher\|Uncaught\|is not defined\|is not a function\|Cannot read prop'' $f; done; true'
    # Meldungen anderer VIDAA-Module ("[lock-screen logger]: ...", "playerFeature ...") ausblenden
    return $raw | ForEach-Object { ($_ -replace "$esc\[[0-9;]*[mK]", "") -replace '^.*?jsplugins: log\(\):[0-9]+: ', '' } |
        Where-Object { $_ -notmatch 'playerFeature' -and ($_ -match '^\[Sense Launcher\]' -or $_ -notmatch '^\[') }
}

$localMd5 = $null
$cand = Join-Path $PSScriptRoot "..\build\candidate-native-home.js"
if (Test-Path $cand) { $localMd5 = (Get-FileHash $cand -Algorithm MD5).Hash.ToLower() }

$state = Invoke-Tv 'md5sum /APPS/pkgs/tv.vidaa.app.operationui/CHB/apps/launcher/js/app.js | sed ''s/ .*//''; pidof SystemUI; cat /var/local/alvidaa/switch.done 2>/dev/null'
$tvMd5 = "$($state[0])".Trim()
Write-Host "== Build" -ForegroundColor Cyan
Write-Host ("TV app.js : {0}" -f $tvMd5)
if ($localMd5) {
    $match = if ($localMd5 -eq $tvMd5) { "identisch" } else { "ABWEICHEND (lokal neuer Build noch nicht ausgerollt?)" }
    Write-Host ("lokal     : {0}  -> {1}" -f $localMd5, $match)
}
if ($tvMd5 -eq "45626039103fb60060618545dba6f0f5") { Write-Host "Achtung: Stock-Launcher aktiv (Rollback)." -ForegroundColor Yellow }
Write-Host ("SystemUI  : PID {0}   letzter Switch: {1}" -f $state[1], ($state[2]))

$all = @(Get-LauncherLines)
Write-Host "`n== Letzte Launcher-Meldungen" -ForegroundColor Cyan
$all | Select-Object -Last $Lines | ForEach-Object {
    if ($_ -match 'failed|Uncaught|not defined|not a function|Cannot read') { Write-Host $_ -ForegroundColor Red } else { Write-Host $_ }
}
$errors = @($all | Where-Object { $_ -match 'failed|Uncaught|not defined|not a function|Cannot read' })
Write-Host ("`nFehler im Log: {0}" -f $errors.Count) -ForegroundColor ($(if ($errors.Count) { "Red" } else { "Green" }))
$errors | Select-Object -Last 5 | ForEach-Object { Write-Host ("  " + $_) -ForegroundColor Red }

$cec = Invoke-Tv 'for f in /var/log/log.txt.1 /var/log/log.txt; do grep -h -a -c m_deviceActive=0 $f; done; for f in /var/log/log.txt.1 /var/log/log.txt; do grep -h -a -c m_deviceActive=1 $f; done; true'
Write-Host "`n== CEC-Tastenweitergabe auf HDMI (aktuelle Logs)" -ForegroundColor Cyan
Write-Host ("nicht weitergegeben (m_deviceActive=0): {0}   weitergegeben (m_deviceActive=1): {1}" -f `
    ([int]$cec[0] + [int]$cec[1]), ([int]$cec[2] + [int]$cec[3]))

if ($Watch) {
    Write-Host "`n== Live (Strg+C beendet)" -ForegroundColor Cyan
    $seen = $all.Count
    while ($true) {
        Start-Sleep -Seconds 3
        $now = @(Get-LauncherLines)
        if ($now.Count -lt $seen) { $seen = 0 }   # Log rotiert
        $now | Select-Object -Skip $seen | ForEach-Object { Write-Host ("{0:HH:mm:ss}  {1}" -f (Get-Date), $_) }
        $seen = $now.Count
    }
}
