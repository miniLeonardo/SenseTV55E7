# Phase 3 Safety Net Report — Hisense 55E7NQ (`55E70LEVS`)

Erstellt am 2026-11-27 nach erfolgreicher Einrichtung und Kaltstart-Verifikation des lokalen, boot-persistenten Key-only Root-SSH-Zugangs sowie Erstellung vollständiger Backups und des getesteten Rollback-Skripts. Keine UI- oder Launcher-Dateien wurden in Phase 3 verändert. Sensible Keys, Tokens, MAC-Adressen und Seriennummern wurden weggelassen.

## 1. SSH-Zugang & Boot-Persistenz

- **Chain auf `V0000.09.60A.Q0707` (`MTK9603`, `armv7l`):**
  1. `basic/fetcher` (`fetchFile`) staged FaaS-Helper und Minimal-IPK (`re.installer`, `Architecture: mtk9603`) als `uid 314` (`gid 616`) nach `/APPS/`.
  2. `/var/run/superwatch_socket` (`0660 root:616`, Befehl `82`) führt `opkg install` + `postinst` als `uid 0` (`CapEff: 000001ffffffffff`) aus.
  3. **Dropbear (`DROPBEAR_2026.94`, statisches `armv7l`-ELF via `zig cc -target arm-linux-musleabihf -static -s`):**
     - Passwort-Authentifizierung zur Compile-Zeit deaktiviert (`DROPBEAR_SVR_PASSWORD_AUTH 0`), `DROPBEAR_SVR_MULTIUSER 1`, inkl. statischem `scp` in `DEFAULT_ROOT_PATH`.
     - Läuft ausschließlich per `ed25519`-Public-Key auf Port **`8008`** (abgesichert über `FIREWALL_IN_EULAON`-Regel `ACCEPT dpt:8008`).
     - Gegenprobe bestätigt: Login ohne Key schlägt mit `Permission denied (publickey)` fehl (`Exit 255`).
  4. **Boot-Persistenz (`re_sshd`):**
     - `tv.vidaa.jsservice.basic/CHA/services/re_sshd/` (`@sdk/baseService.js` mit `await super.start()`) + Eintrag in `serviceList.json` (`autoStart: true`).
     - Unveränderte Original-`serviceList.json` auf dem TV unter `/APPS/.re_sshd/serviceList.json.pristine` sowie lokal im Backup gesichert.
- **Kaltstart-Verifikation (TV 10 Sekunden komplett stromlos):**
  - Nach Kaltstart war `re_sshd` nach ~30 s aktiv (`boot_marker.txt`: `attempt 1 uninstall=[90:0] install=[91:0]` → `ARMED: dropbear up`), `ssh -p 8008` lieferte `Uid: 0`, `CapEff: 000001ffffffffff` bei `uptime 74.38s`.

## 2. USB-Failsafe (`DISABLE_ALVIDAA`)

- Auf dieser Firmware werden FAT32-USB-Sticks dynamisch als Loop-Mount unter `/dev/shm/shm_tmp/lo_*` eingehängt (z. B. `/dev/shm/shm_tmp/lo_004` vor Reboot, `/dev/shm/shm_tmp/lo_002` nach Kaltstart; `vfat,rw,nosuid,nodev,noexec`).
- Der Failsafe-Check im `postinst` prüft beim Start unter `/dev/shm/shm_tmp/lo_*/DISABLE_ALVIDAA` (sowie `/dev/shm/shm_tmp/*/DISABLE_ALVIDAA`, `/tmp/mnt/usb*`, `/mnt/usb*`, `/tmp/usbdisk*`) auf die Marker-Datei `DISABLE_ALVIDAA`.
- **Verifiziert vor und nach Kaltstart:** Mit eingestecktem FAT32-Stick wurde `ALVIDAA_DISABLED=1` korrekt erkannt (`/dev/shm/shm_tmp/lo_002/DISABLE_ALVIDAA` nach Kaltstart). Bei gesetztem Marker werden künftige UI-Anpassungen übersprungen und nur Original-UI + SSH gestartet.

## 3. System-Inspektion (nach Kaltstart)

- **Kernel & CPU:** `Linux 5.15.189-ge4e40c3a1844-dirty #1 SMP PREEMPT armv7l GNU/Linux`
- **SELinux:** aktiv & enforcing (`/sys/fs/selinux/enforce` = `1`).
- **Relevante Mounts & Speicher (`busybox df -h`):**
  - `/` (`squashfs`, `ro,seclabel`, 109.9M / 100% belegt) — read-only / dm-verity-geschützt (`/usr/local`, `/opt`, `/3rd`, `/application`, `/vendor/lib` ebenfalls `ro` auf `/dev/dm-*`).
  - `/APPS` (`/dev/mmcblk0p54`, `ext4`, `rw,seclabel,nosuid,nodev`, **kein `noexec`**, 1.1G gesamt, **871.3M frei**, 24% belegt).
  - `/var/local` (`/dev/mmcblk0p49`, `ext4`, `rw,seclabel,nosuid,nodev,noexec`, 464.6M gesamt, 326.9M frei, 28% belegt).
  - `/OAD` (`/dev/mmcblk0p55`, `ext4`, `rw`, 1.5G gesamt, 1.4G frei — unberührt).
- **UI- & Konfigurationspfade:**
  - `operation-ui`: `/APPS/pkgs/tv.vidaa.app.operationui/current -> CHB` (`305:909`), Launcher-Bundle unter `/APPS/pkgs/tv.vidaa.app.operationui/CHB/apps/launcher/js/app.js` (`323476` Bytes, Modus `0640`).
  - Cobalt-JS-Cache: `/var/local/hisenseUI/cobalt_home/.cache/cobalt/` (`compiled_js`, `uncompiled_js`, `311:311`).
  - `serviceList.json`: `/APPS/pkgs/tv.vidaa.jsservice.basic/CHA/services/serviceList.json` (Original `314:314`, Modus `0440`, aktuell mit `re_sshd` Modus `0640`).
  - `Appinfo.json`: `/APPS/websdk/Appinfo.json` (`314:902`, Modus `0664`).
  - `domain_list.json`: `/APPS/domain/domain_list.json` (`314:314`, Modus `0664`).
  - `allAppsInfo.txt`: `/APPS/hisenseUI_shared_data/launcher/allAppsInfo.txt` (`311:713`, Modus `0640`).

## 4. Stock-Backups & Rollback-Skript (`rollback.ps1`)

- **Lokale Backups (gitignored unter `.\backups\`):**
  - Pre-Root-Snapshot: `.\backups\preroot_2026-11-27\` (inkl. `SHA256SUMS.txt`).
  - Vollständiges Stock-Backup per `scp -O`: `.\backups\stock_2026-11-27\` mit `manifest.json` (exakte Pfade, `uid:gid`, Oktalmodus, SHA-256, MD5) und `SHA256SUMS.txt`.
- **Gesicherte Originaldateien & SHA-256-Summen (`stock_2026-11-27`):**
  - `operationui_app.js` (`323476` B, `305:909 0640`): `5c9e0aeaa2eb5653cc8fda0fab7690ed0bacefd2f3801c8f61be9e99c41720d3`
  - `operationui_packageinfo.json` (`1293` B, `305:909 0640`): `719b6c78d7b68f6f1aaf882509b98d9791305511d763e1221a3179e79369e8d8`
  - `serviceList.json` (`377` B, `314:314 0440`, Pristine): `52b783c48ad55035e6bdb23091897d4959e5b8c4a903513191f69b9fb4f00aee`
  - `Appinfo.json` (`2163` B, `314:902 0664`): `47c81adaa005b0bd372a74fbcab9c10539ec3095df698348c59a664c84be2b59`
  - `domain_list.json` (`3102` B, `314:314 0664`): `a861362f33f42382588b3d3f07f95828f068c9104303ff5aace2f35bff22a2d5`
  - `allAppsInfo.txt` (`8840` B, `311:713 0640`): `22958a5e051a3214fb8b477994a3a6e93cc9995c40884b365642c2a4e721eefd`
  - `ModelInfo.ini` (`360` B, `341:906 0664`): `d70b87222d0c534f06035f18f181f5671c57d5d3f56eca415d54750ccab9b003`
  - Read-only Referenzen (`restore: false`): `rc.local.ref` (`0a4888e8...`) & `startgui.sh.ref` (`1ce8b595...`).
- **Getestetes Wiederherstellungsskript:** [rollback.ps1](rollback.ps1)
  - `-VerifyOnly`: alle 9 Backup-Dateien gegen `SHA256SUMS.txt` & `manifest.json` verifiziert.
  - `-DryRun`: Live-SSH-Abgleich aller 7 wiederherstellbaren Ziele gegen MD5/Besitzer/Rechte bestanden (`MATCH` auf allen unveränderten Stock-Dateien, `WOULD_RESTORE` ausschließlich auf `serviceList.json`).
  - `-Only domain_list.json`: Live-Restore-Test (SCP-Staging, Remote-MD5-Check, `chown`/`chmod`, atomares `mv -f`, SCP-Readback-SHA256-Check) erfolgreich bestanden.
