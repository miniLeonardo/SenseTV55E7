<#
.SYNOPSIS
    Restores original (stock) TV files from .\backups\stock_*\ with SHA-256 verification and exact ownership/permissions.

.DESCRIPTION
    Verifies local backup integrity against SHA256SUMS.txt and manifest.json,
    uploads files via SCP (-O) to a staging path on the TV, verifies remote SHA-256
    before atomic move, and restores original uid:gid and octal permissions.

.EXAMPLE
    .\rollback.ps1 -DryRun
    .\rollback.ps1 -Only operationui_app.js
    .\rollback.ps1
    .\rollback.ps1 -RemovePersistence
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$TvIp = "192.168.8.202",
    [int]$Port = 8008,
    [string]$KeyPath = ".\.ssh\sensetv_ed25519",
    [string]$BackupDir = "",
    [string[]]$Only = @(),
    [switch]$VerifyOnly,
    [switch]$DryRun,
    [switch]$RemovePersistence
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not [System.IO.Path]::IsPathRooted($KeyPath)) {
    $KeyPath = Join-Path $RepoRoot $KeyPath
}

if (-not $BackupDir) {
    $candidates = Get-ChildItem -Path (Join-Path $RepoRoot "backups") -Directory -Filter "stock_*" -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending
    if (-not $candidates) {
        throw "No stock_* backup directory found under .\backups\"
    }
    $BackupDir = $candidates[0].FullName
} elseif (-not [System.IO.Path]::IsPathRooted($BackupDir)) {
    $BackupDir = Join-Path $RepoRoot $BackupDir
}

$ManifestPath = Join-Path $BackupDir "manifest.json"
$SumsPath = Join-Path $BackupDir "SHA256SUMS.txt"

if (-not (Test-Path $ManifestPath)) { throw "Missing manifest: $ManifestPath" }
if (-not (Test-Path $SumsPath)) { throw "Missing checksums file: $SumsPath" }

Write-Host "Using backup: $BackupDir" -ForegroundColor Cyan

# 1. Parse and verify SHA256SUMS.txt against local files
$sumsMap = @{}
foreach ($line in (Get-Content -Encoding UTF8 $SumsPath)) {
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }
    if ($trimmed -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
        $sumsMap[$Matches[2].Trim()] = $Matches[1].ToLower()
    } else {
        throw "Malformed line in SHA256SUMS.txt: $trimmed"
    }
}

$manifest = Get-Content -Raw -Encoding UTF8 $ManifestPath | ConvertFrom-Json
if ($manifest -isnot [System.Array]) { $manifest = @($manifest) }

foreach ($entry in $manifest) {
    $localFile = Join-Path $BackupDir $entry.local_rel
    if (-not (Test-Path $localFile)) {
        throw "Backup file missing: $localFile"
    }
    $actual = (Get-FileHash -Algorithm SHA256 -Path $localFile).Hash.ToLower()
    $expectedManifest = ([string]$entry.sha256).ToLower()
    if ($actual -ne $expectedManifest) {
        throw "SHA-256 mismatch (manifest) for $($entry.local_rel): expected $expectedManifest, got $actual"
    }
    if (-not $sumsMap.ContainsKey($entry.local_rel)) {
        throw "Missing entry in SHA256SUMS.txt for $($entry.local_rel)"
    }
    if ($actual -ne $sumsMap[$entry.local_rel]) {
        throw "SHA-256 mismatch (SHA256SUMS.txt) for $($entry.local_rel): expected $($sumsMap[$entry.local_rel]), got $actual"
    }
}
Write-Host ("Verified {0} local backup file(s) against SHA256SUMS.txt and manifest.json." -f $manifest.Count) -ForegroundColor Green

if ($VerifyOnly) {
    exit 0
}

if (-not (Test-Path $KeyPath)) {
    throw "SSH private key not found: $KeyPath"
}

$sshBaseArgs = @(
    "-o", "ConnectTimeout=8",
    "-o", "LogLevel=ERROR",
    "-o", "StrictHostKeyChecking=no",
    "-o", "UserKnownHostsFile=NUL",
    "-o", "BatchMode=yes",
    "-p", "$Port",
    "-i", $KeyPath,
    "root@$TvIp"
)
$scpBaseArgs = @(
    "-O",
    "-o", "ConnectTimeout=8",
    "-o", "LogLevel=ERROR",
    "-o", "StrictHostKeyChecking=no",
    "-o", "UserKnownHostsFile=NUL",
    "-o", "BatchMode=yes",
    "-P", "$Port",
    "-i", $KeyPath
)

function Invoke-TvSsh {
    param([string]$RemoteCmd)
    $out = & ssh @sshBaseArgs $RemoteCmd 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "SSH failed ($LASTEXITCODE): $($out -join "`n")"
    }
    return ($out -join "`n")
}

# 2. Verify SSH connectivity
$idCheck = Invoke-TvSsh "grep '^Uid:' /proc/self/status"
if ($idCheck -notmatch 'Uid:\s+0\s+') {
    throw "Expected root (Uid 0) over SSH, got: $idCheck"
}
Write-Host "SSH connection verified (Uid 0 on $TvIp`:$Port)." -ForegroundColor Green

# 3. Filter entries to restore
$targets = @()
foreach ($entry in $manifest) {
    if (-not $entry.restore) { continue }
    if ($Only.Count -gt 0) {
        $matched = $false
        foreach ($f in $Only) {
            if ($entry.tv_path -like "*$f*" -or $entry.local_rel -like "*$f*") {
                $matched = $true
                break
            }
        }
        if (-not $matched) { continue }
    }
    $targets += $entry
}

if ($targets.Count -eq 0) {
    throw "No restorable files matched filter."
}

# 4. Inspect or restore each target
foreach ($entry in $targets) {
    $localFile = Join-Path $BackupDir $entry.local_rel
    $tvPath = [string]$entry.tv_path
    $expectedSha = ([string]$entry.sha256).ToLower()
    $expectedMd5 = (Get-FileHash -Algorithm MD5 -Path $localFile).Hash.ToLower()
    $uid = [string]$entry.uid
    $gid = [string]$entry.gid
    $mode = [string]$entry.mode

    $remoteState = Invoke-TvSsh "if [ -f '$tvPath' ]; then /usr/local/bin/busybox md5sum '$tvPath' | /usr/local/bin/busybox cut -d' ' -f1; /usr/local/bin/busybox stat -c '%u:%g %a' '$tvPath'; else echo 'ABSENT'; echo '0:0 0'; fi"
    $lines = $remoteState -split "`r?`n" | Where-Object { $_ -ne "" }
    $curMd5 = if ($lines.Count -ge 1) { $lines[0].Trim().ToLower() } else { "UNKNOWN" }
    $curPerm = if ($lines.Count -ge 2) { $lines[1].Trim() } else { "UNKNOWN" }

    if ($DryRun) {
        $status = if ($curMd5 -eq $expectedMd5 -and $curPerm -eq "${uid}:${gid} ${mode}") { "MATCH" } else { "WOULD_RESTORE" }
        Write-Host ("[{0}] {1} (current={2} {3} -> backup md5={4} sha256={5} {6}:{7} {8})" -f $status, $tvPath, $curMd5.Substring(0, [Math]::Min(12, $curMd5.Length)), $curPerm, $expectedMd5.Substring(0, 12), $expectedSha.Substring(0, 12), $uid, $gid, $mode)
        continue
    }

    if (-not $PSCmdlet.ShouldProcess($tvPath, "Restore from $($entry.local_rel) ($uid`:$gid $mode)")) {
        continue
    }

    $tmpTv = "$tvPath.rollback-tmp"
    & scp @scpBaseArgs $localFile "root@${TvIp}:$tmpTv" 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "SCP upload failed for $tvPath"
    }

    $applyCmd = @(
        "set -e",
        "BB=/usr/local/bin/busybox",
        "GOT=`$(`$BB md5sum '$tmpTv' | `$BB cut -d' ' -f1)",
        "if [ `"`$GOT`" != `"$expectedMd5`" ]; then rm -f '$tmpTv'; echo `"HASH_MISMATCH `$GOT`"; exit 2; fi",
        "`$BB chown ${uid}:${gid} '$tmpTv'",
        "`$BB chmod ${mode} '$tmpTv'",
        "`$BB mv -f '$tmpTv' '$tvPath'",
        "FINAL=`$(`$BB md5sum '$tvPath' | `$BB cut -d' ' -f1)",
        "PERM=`$(`$BB stat -c '%u:%g %a' '$tvPath')",
        "echo `"RESTORED `$FINAL `$PERM`""
    ) -join "; "

    $res = Invoke-TvSsh $applyCmd
    if ($res -notmatch "RESTORED $expectedMd5 ${uid}:${gid} ${mode}") {
        throw "Remote verification failed for $tvPath`: $res"
    }

    $verifyTmp = [System.IO.Path]::GetTempFileName()
    try {
        & scp @scpBaseArgs "root@${TvIp}:$tvPath" $verifyTmp 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "SCP readback verification failed for $tvPath" }
        $readbackSha = (Get-FileHash -Algorithm SHA256 -Path $verifyTmp).Hash.ToLower()
        if ($readbackSha -ne $expectedSha) {
            throw "Post-restore SHA-256 mismatch for $tvPath`: expected $expectedSha, got $readbackSha"
        }
    } finally {
        Remove-Item -ErrorAction SilentlyContinue $verifyTmp
    }
    Write-Host ("[RESTORED] {0} (sha256={1}..., {2}:{3} {4})" -f $tvPath, $expectedSha.Substring(0, 12), $uid, $gid, $mode) -ForegroundColor Green
}

if ($RemovePersistence) {
    if ($DryRun) {
        Write-Host "[DRY-RUN] Would remove re_sshd service, opkg package re.installer, /APPS/installer.ipk, /APPS/shell, and /APPS/.re_sshd (after stopping Dropbear)." -ForegroundColor Yellow
    } else {
        $cleanupCmd = @(
            "export PATH=/APPS/.re_sshd:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "rm -rf /APPS/pkgs/tv.vidaa.jsservice.basic/CHA/services/re_sshd",
            "opkg remove re.installer 2>/dev/null || true",
            "rm -f /APPS/installer.ipk /APPS/shell",
            "echo 'Persistence entries removed (existing sshd stays active until reboot or manual kill; /APPS/.re_sshd can be removed after reboot or kill)'"
        ) -join "; "
        $out = Invoke-TvSsh $cleanupCmd
        Write-Host $out -ForegroundColor Yellow
    }
}

if (-not $DryRun) {
    Invoke-TvSsh "sync" | Out-Null
    Write-Host "Rollback complete and synced." -ForegroundColor Cyan
}
