# Phase 4 Launcher Report — Hisense 55E7NQ (`55E70LEVS`)

Erstellt am 2026-11-27 nach erfolgreicher Aktivierung des nativen Lane-3-Launchers (`free-my-tv-75u8qtuk`) auf dem Hisense 55E7NQ (`V0000.09.60A.Q0707`, `MTK9603`, `CHB`). Sensible Keys, Tokens, Seriennummern und Geräte-IDs wurden weggelassen.

## 1. USB-Stick-Backup (Write-Once)

- Auf dem FAT32-USB-Stick (`/dev/shm/shm_tmp/lo_004`) wurden alle **23 Backup-Dateien** unter `ALVIDAA_BACKUP/` gesichert:
  - `stock_2026-11-27/` (alle 9 Originaldateien inkl. `operationui_app.js`, `manifest.json`, `SHA256SUMS.txt`)
  - `preroot_2026-11-27/`
  - `rollback.ps1`, `PHASE2_COMPATIBILITY.md`, `PHASE3_SAFETYNET.md`
- Alle 23 Dateien wurden direkt auf dem Stick per MD5 verifiziert (`100% MD5 MATCH`).
- Ein zweiter Testlauf bestätigte den Überschreibschutz (`already protected: 23, to copy: 0`); `DISABLE_ALVIDAA` blieb unverändert.

## 2. Aktiver USB-Failsafe (`re.installer` v1.0.1)

- `/APPS/installer.ipk` (`Version: 1.0.1`, `Architecture: mtk9603`) aktualisiert und über `opkg --force-reinstall` verifiziert.
- Erkennt `postinst` beim Booten `DISABLE_ALVIDAA` auf einem eingesteckten USB-Stick und weicht die aktive `app.js` vom On-Device-Backup (`/var/local/alvidaa/backup/app.js.stock`) ab, stößt er automatisch `/var/local/alvidaa/switch-home.sh rollback` an (Original-UI + SSH).

## 3. Nativer Launcher (`free-my-tv-75u8qtuk`, Lane 3)

- **SDK- & Build-Verifikation:**
  - Stock-`operationui_app.js` (`CHB`, `323476` B, MD5 `45626039103fb60060618545dba6f0f5`, SHA-256 `5c9e0aeaa2eb5653cc8fda0fab7690ed0bacefd2f3801c8f61be9e99c41720d3`) ist byte-identisch zum im `alvidaa`-Repo dokumentierten `65a85qevs`-Profil.
  - Node-Unit-Tests (`native-home-75u8qtuk.test.cjs`, `native-platform-75u8qtuk.test.cjs`): `2 pass, 0 fail`.
  - Gebautes Candidate-Bundle: `357006` B, MD5 `341272056712b3d12e2c4a08de96bb71`, SHA-256 `4f2ffcce7aed45c8b0083759e5b80f4a5adab8a156c818207bc6df1ae9227414`.
- **On-Device-Deployment (`switch-home.sh`):**
  - `switch-home.sh dry`: bestanden (`SystemUI` unter `secure_exec` neugestartet).
  - `switch-home.sh install`: bestanden (`OK mode=install old=5296 new=5526`), JS-Cache (`compiled_js`/`uncompiled_js`) unter `/var/local/alvidaa/backup/` gesichert und sauber neu initialisiert.
- **Live-Verifikation am TV:**
  - Native Oberfläche aktiv (`Native · 19 apps · 9 inputs`), alle App-Kacheln/Icons laden, **TV Settings** öffnet die nativen deutschen Systemeinstellungen.

## 4. Nächste Schritte (Phase 5 / UI-Feinschliff)

1. **Kaltstart-Verifikation ohne Stick:** USB-Stick abziehen, TV einmal stromlos neu starten und prüfen, dass der neue Launcher direkt startet.
2. **Schickere Oberfläche (via `switch-home.sh switch`):**
   - Entweder Upgrade auf das polierte Web-Parity-Design **`free-my-tv-web-50u7dse`** (mit `artCache`-Assets) oder
   - gezieltes Feintuning von `free-my-tv-75u8qtuk` (deutsche Labels, unerwünschte System-Tiles ausblenden, eigenes Wallpaper/Farbschema).
3. **Optional:** Lokale Werbe-/Telemetrie-Blockade (`dnsmasq` / `ALV_BLOCK`).
