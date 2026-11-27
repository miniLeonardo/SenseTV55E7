# Phase 1 Audit — Hisense 55E7NQ (`V0002.09.60A.Q0707`)

**Stand:** 2026-11-27  
**Upstream-Referenz:** `carteakey/alvidaa` Commit `0134fd36871e55b61f4014ef1abf24c19172b08d`  
**Ziel-TV:** Hisense 55E7NQ (EU), LAN-IP `192.168.8.202`, Firmware `V0002.09.60A.Q0707` (`X0002.W01.Y01.J01` / `A.Q0707.9.61.00-a20260727u`)

---

## 1. Ergebnis des VM-System- & Netzwerk-Checks (Phase 1A)

### 1.1 Installierte Tools in der Windows-IoT-VM

| Tool | Pfad | Version / Status |
| --- | --- | --- |
| `git` | `C:\Users\VM\scoop\shims\git.exe` | `git version 2.56.0.windows.1` |
| `python` / `python3` | `C:\Users\VM\scoop\apps\python312\current\python.exe` | `Python 3.12.10` (echte Installation, kein Store-Platzhalter) |
| `ssh` / `ssh-keygen` | `C:\WINDOWS\System32\OpenSSH\ssh.exe` | `OpenSSH_for_Windows_9.5p2, LibreSSL 3.8.2` |
| `curl` | `C:\WINDOWS\system32\curl.exe` | `curl 8.22.0 (Windows)` |
| `uv` | — | Nicht installiert (nicht erforderlich; `.venv` über `python -m venv` + `paho-mqtt 2.2.0` eingerichtet) |
| `openssl` | — | Nicht im `PATH` (bei Bedarf für PKCS#12-Extraktion in Phase 2: Git-OpenSSL oder Python `cryptography` nutzen) |
| `winget` | — | Nicht installiert (Paketverwaltung erfolgt über `scoop`) |

### 1.2 Netzwerk, Subnetz & Windows-Firewall

- **VM-IPv4-Adresse:** `192.168.8.193/24` auf Interface `Ethernet` — liegt **direkt im selben Subnetz `192.168.8.x`** wie der TV (`192.168.8.202`), kein NAT dazwischen.
- **TV-Erreichbarkeit:** `Test-NetConnection -ComputerName 192.168.8.202 -Port 36669` → **`TcpTestSucceeded : True`**.
- **Aktuelles Firewall-Profil:** Interface `Ethernet` steht auf **`Public`** (`NetworkCategory: Public`). Alle drei Firewall-Profile (`Domain`, `Private`, `Public`) sind `Enabled: True` (`DefaultInboundAction: NotConfigured` = Blockieren eingehender Verbindungen ohne explizite Regel).

> [!IMPORTANT]
> **Benötigte Windows-Firewall-Regel für Phase 2:**  
> Damit der TV (`192.168.8.202`) den lokalen HTTP-Server der VM (`192.168.8.193:8765` bzw. `8770`) für `fingerprint-full.html` und den API-/Recon-Rückkanal erreichen kann, muss vor Start von Phase 2 (nach Freigabe) entweder das Netzwerkprofil von `Ethernet` auf `Private` umgestellt oder eine gezielte eingehende Firewall-Regel angelegt werden:
> ```powershell
> New-NetFirewallRule -DisplayName "SenseTV55E7 Alvidaa HTTP (TV only)" `
>   -Direction Inbound -Protocol TCP -LocalPort 8765,8770 `
>   -RemoteAddress 192.168.8.202 -Action Allow -Profile Any
> ```
> Die Einschränkung auf `-RemoteAddress 192.168.8.202` hält die Angriffsfläche im restlichen LAN minimal.

---

## 2. Kompatibilitäts- & Risikobewertung für `V0002.09.60A.Q0707`

### 2.1 Einordnung der Firmware-Kennung (`V0002` vs. `V0000` und `09.60A.Q0707`)

Im Upstream-Projekt `alvidaa` sind drei Geräte mit der exakt gleichen Build-Familie `09.60A.Q0707` dokumentiert:

| Modell (Upstream) | Region | SoC | Firmware | Beobachtetes Ergebnis |
| --- | --- | --- | --- | --- |
| `43A5LE` (`43A60LEVS_0002`) | EU_A (ITA) | `MTK9603` | `V0000.09.60A.Q0707` | Pairing + externer Launcher OK; `fileWrite` auf `websdk/Appinfo.json` → `503 appconfig`; Root nicht getestet |
| `55U67LEVS` (`55U6LE`) | EU_A? | `MTK9603` | `V0000.09.60A.Q0707` | Pairing OK; `fileRead` Array-Traversal (`path: ["../proc/uptime"]`) OK; FaaS `basic/fetcher` (`fetchFile`, uid 314) + `superwatch` `82` → **One-shot uid-0 Root** via `opkg postinst` |
| `65A70LAVT` (`65A7NA`) | AU (EM_C) | `MTK9603` (`MT5896`) | `V0000.09.60A.Q0707` | Pairing OK; `fileWrite` → `503`; FaaS `fetchFile` + `rc.local` → `/var/local/otaTest.sh` (Symlink auf `/APPS/boot_hook.sh`, da `/var/local` `noexec`) → boot-persistentes Root SSH (`:8008`) |

**Bedeutung von `V0002` gegenüber `V0000`:**
- Das Präfix `V0000` vs. `V0002` bezeichnet bei Hisense/VIDAA typischerweise die Hardware-/Panel-/Tuner-Konfigurationsvariante bzw. regionale OEM-Revision desselben Firmware-Builds (`09.60A.Q0707`, Build-Datum `2026-07-07`; die Minor-Version `9.61.00-a20260727u` deutet auf einen späten Juli-2026-Stand hin).
- **Wichtiges Risiko:** Auch bei identischer `09.60A.Q0707`-Nummer können sich auf EU-Modellen (`55E7NQ`) **SoC** (`MTK9603` vs. `MTK9618`), **SELinux-Modus** (`enforcing` vs. `permissive`, vgl. `55E7QTUK` vs. `65A70LAVT`), **`serviceList.json`-Autostart-Verhalten** und die **vorhandenen Binaries** (`dropbear`/`nc` vs. Node `phoenix`-Runtime) unterscheiden. Daher dürfen keine Annahmen ohne Phase-2-Recon getroffen werden.

### 2.2 MQTT-Pairing-Besonderheiten bei `09.60`

Auf `09.60`-Builds gelten vier harte Anforderungen (bestätigt auf `43A5LE`, `55U67LEVS`, `65A70LAVT`):
1. **TLS-Client-Zertifikat-Pinning:** Der Broker auf Port `36669` prüft die CA des Client-Zertifikats bereits beim TLS-Handshake (`tlsv1 alert unknown CA` bei selbstsignierten Zertifikaten). Erforderlich ist das offizielle 2024er Client-Zertifikat `CN=VidaaAppAndroidV01` aus der VIDAA-Android-APK (`com.universal.remote.multi` ≥ `1.09.05.001.0`, `res/El.p12` bzw. `res/raw/client_mobile_android.p12`).
2. **Authentifizierungs-Profil:** `modern` (`middle`/`standard` liefern `rc 135`).
3. **MAC-Adressformat (`TV_MAC`):** Großbuchstaben mit Doppelpunkten (`XX:XX:XX:XX:XX:XX`, Wi-Fi-MAC), 12-stelliges Hex ohne Doppelpunkte schlägt mit `rc 135` fehl.
4. **Exklusive MQTT-Identität & ICMP:** Pro gepairtem Token ist nur eine aktive MQTT-Session möglich; ICMP-Ping ist in der Firmware deaktiviert (Erreichbarkeit immer per TCP `36669` prüfen).

### 2.3 Erwartete Hürden & Risiken (09.60-spezifisch)

- **Self-Install-Gate (`503 appconfig`):** Direktes `HiUtils_createRequest` `fileWrite` auf `websdk/Appinfo.json` ist auf `09.60A.Q0707` sehr wahrscheinlich gesperrt (`503 client request permission check error`).
- **Pfad-Traversal-Validator:** `fileRead` akzeptiert auf `55U67LEVS` nur Ein-Element-Arrays (`path: ["../proc/uptime"]`), keine reinen Strings.
- **`opkg`-IPK-Anforderungen:** Der gepatchte Vendor-`opkg` verlangt `AppId` und `AppName` in `control` sowie ein **nicht-leeres `data.tar.gz`** (`rc -1` sonst).
- **Root-Shell & `noexec`/`nosuid`:** Persistente Partitionen (`/var/local`, `/APPS`) können `nosuid` oder `noexec` gemountet sein; falls `dropbear` fehlt, muss ein statisch gelinktes ARMv7-/ARM32-Binary (bzw. je nach Userland `aarch64`) gebaut/verifiziert werden.
- **Lane-3-Kompatibilität:** Vor jedem `operation-ui` (`app.js`) Route-Swap muss die exakte `operation-ui`-Bundle-Struktur (`route[0].component` für `/Launcher`, `_V_SDK_`-Schnittstellen für Inputs/Apps/Settings) in Phase 2/3 ausgelesen werden.

---

## 3. Getrennte AdGuard-Home-Filterlisten

> [!WARNING]
> **DoH- & Hardcoded-DNS-Evasion auf VIDAA:**  
> Laut Upstream-Analyse (`/APPS/domain/domain_list.json`) nutzt VIDAA `dohServers: ["dns.google/dns-query"]` für `vidaahub.com` sowie harte DNS-Anfragen an `8.8.8.8:53` / `8.8.8.8:443` und `8.8.4.4`. Damit AdGuard Home zuverlässig greift, sollten im Router/TrueNAS-Netzwerk **ausgehende Pakete des TVs (`192.168.8.202`) an `8.8.8.8` und `8.8.4.4` (Port `53` und `443`, TCP/UDP)** geblockt (bzw. per `iptables` am TV selbst in Phase 3 zusätzlich abgesichert) werden.

### 3.1 Liste A: OTA-Updates (hart blockieren)

*Hinweis: Erst aktivieren bzw. prüfen, dass keine Firmware-Downloads mehr stattfinden.*

```text
||ota-tv.vidaahub.com^
||upgrade-plc-tv-eu.vidaahub.com^
||upgrade-plc-tv.vidaahub.com^
||ota-tv-eu.vidaahub.com^
```
*(Optional je nach Phase-2-DNS-Log auf AdGuard Home: weitere `ota*` / `upgrade*`-Subdomains von `vidaahub.com` oder `hismarttv.com` ergänzen.)*

### 3.2 Liste B: Werbung & Telemetrie (EU-Endpunkte, blockieren)

Basierend auf den dokumentierten EU-Endpunkten (`55E7QTUK` / `domain_list.json`):

```text
# Tier 1: Telemetrie & Event-Beacons
||evt-eu.vidaahub.com^
||ter-jrnl-eu.vidaahub.com^
||exc-jrnl-eu.vidaahub.com^
||policy-jrnl-eu.vidaahub.com^
||dvcstatus-dataretrv.vidaahub.com^
||file-ul.vidaahub.com^
||file-ul-eu.vidaahub.com^

# Tier 2: Werbung, Monetarisierung & Promo-Kacheln (Stock-Launcher)
||rsc-ads.vidaahub.com^
||rsc-mntz.vidaahub.com^
||recommend-ui-eu.vidaahub.com^
||home-ui-eu.vidaahub.com^
||layout-ui-eu.vidaahub.com^
||topic-ui-eu.vidaahub.com^
||abtest-tv.vidaahub.com^
||sport-vidaa.vidaahub.com^
||file-dl-test.vidaahub.com^
```

### 3.3 Liste C: Zwingend erlaubte Domains (Allowlist / nicht blockieren!)

Diese Domains dürfen **nicht** pauschal per Wildcard `||vidaahub.com^` geblockt werden, damit NTP-Zeit, VIDAA App Store, Auth und Streaming-DRM (Netflix/Prime/Disney+/YouTube) intakt bleiben:

```text
# Zeit / NTP (zwingend für TLS-Zertifikate & EPG/DRM)
@@||time-bas-eu.vidaahub.com^
@@||pool.ntp.org^
@@||time.google.com^

# Auth, Basis-Konfig & Geo (für App Store & Pairing/Session)
@@||vidaa-base-auth-eu.vidaahub.com^
@@||oauth-auth-eu.vidaahub.com^
@@||geo-bas-eu.vidaahub.com^
@@||bas-eu.vidaahub.com^

# VIDAA App Store & App-Metadaten
@@||odinstore-vidaa.vidaahub.com^
@@||appstore-eu.vidaahub.com^
@@||web.vidaahub.com^
@@||domain.vidaahub.com^
```
*(Zudem alle Streaming-DRM-Hosts wie `widevine`, `playready`, `netflix.com`, `nflxvideo.net`, `youtube.com`, `googlevideo.com`, `amazonvideo.com` unangetastet lassen.)*

---

## 4. Konkreter Ablauf für Phase 2 (Read-Only-Recon am TV)

**Vorbedingungen (vor Start von Phase 2):**
1. Ausdrückliches **"GO"** des Benutzers für Phase 2.
2. Freigabe für die gezielte Windows-Firewall-Regel auf Ports `8765`/`8770` (nur von `192.168.8.202`).
3. Extraktion des offiziellen 2024er Client-Zertifikats (`vidaa_cert.pem` / `vidaa_key.pem` aus `com.universal.remote.multi` APK → in `./alvidaa/server/keys/` bzw. lokal, niemals committen).

**Schritte in Phase 2 (100 % Read-Only am TV):**
1. **SSDP- & Port-Check (lesend aus der VM):**
   - SSDP `M-SEARCH` (`ssdp:all`) gegen `192.168.8.202` ausführen, um `transport_protocol`, `mac=`, `region=` und `brand=` zu prüfen (falls SSDP stumm ist, Wi-Fi-MAC aus Router/AdGuard oder TV-Netzwerkinfo nehmen).
2. **MQTT-Pairing (`pair.py`):**
   - `TV_MAC=<XX:XX:XX:XX:XX:XX>` setzen und `.\.venv\Scripts\python.exe alvidaa\server\pair.py 192.168.8.202` starten.
   - Auf dem Fernseher erscheint eine **4-stellige PIN** → im Terminal eingeben → Token wird lokal gespeichert.
3. **Read-Only HTTP-Server starten & `fingerprint-full.html` öffnen:**
   - `alvidaa/launcher/` lokal auf Port `8765` serven (`python -m http.server 8765 --bind 192.168.8.193`).
   - Im TV-Browser (oder per `/api/open` über `vidaa_server.py`) `http://192.168.8.193:8765/fingerprint-full.html` öffnen.
   - **Wichtig:** Ausschließlich `fingerprint-full.html` (100 % read-only) verwenden — **nicht** `recon.html` ohne vorherige Prüfung/Freigabe.
4. **Auswertung der Telemetrie-Daten:**
   - Auslesen von: `Hisense_GetChipSetName()`, `Hisense_GetFirmWareVersion()`, `Hisense_GetModelName()`, `Hisense_GetRegion()`, User-Agent (Kernel/Userland-Architektur `armv7l` vs. `aarch64`), verfügbare Bridges (`HiUtils_createRequest` vs. `WebSDK_createFileRequest`), `fileRead`-Traversal-Verhalten und Vorhandensein von `basic/fetcher` / `superwatch_socket`.

---

## 5. Sicherheits- & Wiederherstellungsplan (4 Sicherheitsnetze + Hardware-Recovery)

Bevor in Phase 4 irgendeine UI-Datei (`operation-ui` / `app.js`) angefasst wird, müssen alle 4 Netze stehen:

1. **Dauerhafter Key-only SSH-Zugang (`ed25519`):**
   - Eigenes `ed25519`-Schlüsselpaar in der VM erzeugen (Privatkey bleibt lokal, durch `.gitignore` geschützt).
   - Dropbear SSH auf dem TV mit deaktiviertem Passwort-Login (`-s` / key-only) und `re_sshd` (bzw. verifiziertem Boot-Mechanismus) einrichten.
   - **Abnahmekriterium:** TV komplett stromlos / Kaltstart → SSH-Login mit `ed25519`-Key funktioniert automatisch ohne Browser-Re-Arm.
2. **Vollständiges lokales SHA256-Backup (`./backups/`):**
   - Vor jeder Änderung werden alle betroffenen Originaldateien (`operation-ui` `app.js`, `serviceList.json`, `Appinfo.json`, ggf. `domain_list.json`) per SSH/SCP in `./backups/<timestamp>/` gesichert und mit `Get-FileHash -Algorithm SHA256` protokolliert.
   - **Zusätzliche Sicherung:** Kopie von `./backups/` außerhalb dieser Windows-VM (z. B. direkt auf dem TrueNAS-Share oder Gaming-PC), falls die VM selbst zurückgesetzt wird.
3. **Getestetes Windows-PowerShell-Rollback-Skript (`./rollback.ps1`):**
   - Stellt per SSH/SCP die gesicherten Originaldateien (inkl. Berechtigungen `chmod`/`chown`) wieder her, entfernt den `re_sshd`-/`operation-ui`-Hook sauber und prüft die SHA256-Hashes zurück.
   - Wird vor der produktiven UI-Umstellung einmal im Trocken-/Testlauf verifiziert.
4. **USB-Killswitch / Failsafe im Boot-Hook:**
   - Sofern ein eigener Boot-Hook (`re_sshd` / `postinst`) genutzt wird, prüft dieser vor dem Start des Custom Launchers bzw. der Modifikation, ob auf einem eingesteckten USB-Stick (`/mnt/usb*/DISABLE_ALVIDAA` oder `/tmp/usbdisk*/DISABLE_ALVIDAA`) die leere Flag-Datei `DISABLE_ALVIDAA` liegt.
   - Ist die Datei vorhanden, wird der Launcher-Swap übersprungen (bzw. die Stock-`app.js` wiederhergestellt) und **nur** die Original-VIDAA-UI + SSH gestartet.
5. **Notfall-Recovery (Factory Reset / USB-Firmware-Recovery):**
   - Da **keine** schreibgeschützten Systempartitionen (`/system`, `/vendor`, Bootloader, Verified Boot) verändert werden, bleiben alle Änderungen auf beschreibbaren Datenpartitionen (`/APPS`, `/var/local`).
   - Im äußersten Notfall (falls UI nicht mehr lädt und kein SSH aktiv ist): Werksreset über das Service-/Recovery-Menü bzw. offizielles Hisense-USB-Firmware-Recovery (`upgrade_loader.pkg` per FAT32-USB-Stick und Power-Taste beim Einschalten) stellt den Auslieferungszustand vollständig wieder her.
