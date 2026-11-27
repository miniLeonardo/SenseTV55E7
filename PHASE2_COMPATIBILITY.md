# Phase 2 Compatibility Report — Hisense 55E7NQ (`55E70LEVS`)

Erfasst am 2026-11-27 über die rein lesende Diagnoseseite `fingerprint-full.html` (via lokalem `vidaa_server.py` auf Port `8765`, geöffnet per MQTT `ui_service/launchapp`). Sensible Geräte-IDs, Seriennummern, MAC-Adressen und Tokens wurden bewusst weggelassen.

## 1. Gerät & Firmware

| Eigenschaft | Wert |
|---|---|
| **Marke / Modell** | Hisense `55E70LEVS_0002` (Serial Type: `55E7LE`) |
| **Chipset** | `MTK9603` |
| **OS-Version** | `VIDAA U09.60` (`VIDAA/9.0`) |
| **Firmware-Version** | `V0000.09.60A.Q0707` |
| **Region / Land** | `EU_A` / `DEU` |
| **Capability Code** | `2025123003` |
| **API-Version** | `3.0.1` |

## 2. Architektur, Display & Netzwerk

- **Plattform / Architektur:** `Linux armv7l` (32-bit ARM)
- **CPU-Kerne (`hardwareConcurrency`):** `4`
- **Panel-Auflösung:** `3840x2160` (UHD / 4K)
- **Browser-Viewport (`screen`):** `1920x1080`, `devicePixelRatio: 1`, `24-bit` Farbtiefe, `landscape-primary`
- **Netzwerkstatus:** `wired` (`net_status: true`, `wol_enable: null`, `wow_enable: null`)

## 3. Browser-Runtime

- **Engine:** `Chromium 111` (`Chrome/111.0.0.0`, `Odin/111.5563.5.1`)
- **User-Agent:**
  `Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Odin/111.5563.5.1 Safari/537.36 Model/VIDAA-MTK9603 VIDAA/9.0(Hisense;SmartTV;55E70LEVS;MTK9603/V0000.09.60A.Q0707;UHD;55E7LE;)`
- **Sprache / Zeitzone:** `de` (`de,en`), Offset `3600`
- **Secure Context (`isSecureContext`):** `false` (Auslieferung über HTTP)

## 4. Verfügbare Web-APIs & lokale Dienste

### `Hisense_*` JS-Bridge (aktiv, API `3.0.1`)
Auf `window` sind **95 `Hisense_*`-Funktionen** verfügbar, darunter:
- **Gerät & System:** `Hisense_GetDeviceInfo`, `Hisense_GetFirmWareVersion`, `Hisense_GetChipSetName`, `Hisense_GetOSVersion`, `Hisense_GetModelName`, `Hisense_GetSerialType`, `Hisense_GetRegion`, `Hisense_GetCountryCode`, `Hisense_GetPanelResolution`, `Hisense_GetResolution`, `Hisense_GetApiVersion`, `Hisense_GetChromiumVersion`, `Hisense_GetCurrentBrowser`
- **Netzwerk & Dial:** `Hisense_GetNetworkInfo`, `Hisense_GetNetStatus`, `Hisense_GetNetType`, `Hisense_GetIPAddress`, `Hisense_GetWolEnable`, `Hisense_GetWowEnable`, `Hisense_GetDialInfo`
- **Audio / Bild / Observer:** `Hisense_GetVolume`, `Hisense_SetVolume`, `Hisense_GetMute`, `Hisense_GetAudioMode`, `Hisense_GetAudioFormat`, `Hisense_GetPictureMode`, `Hisense_GetPictureInfo`, `Hisense_GetSoundInfo`, `Hisense_RegisterObserver`, `Hisense_UnregisterObserver`, `Hisense_RegisterVolumeObserver`
- **DRM / TTS / Eingabe:** `Hisense_GetDrmInfo`, `Hisense_GetTTSInfo`, `Hisense_GetSupportTTS`, `Hisense_enableVKB`, `Hisense_disableVKB`, `Hisense_SetRemoteKeyboard`, `Hisense_LoginWithVIDAA`

*(Hinweis: `Hisense_GetMacAddress`, `Hisense_GetWifiMacAddress`, `Hisense_GetIpAddress`, `Hisense_GetSN`, `Hisense_GetFirmWare`, `Hisense_GetTVType`, `Hisense_GetSystemLanguage` und `Hisense_GetCurrentTime` sind nicht vorhanden / `(absent)`; `Hisense_GetUuid` liefert `(no return)`.)*

### `WebSDK_*` JS-Bridge
- **Nicht vorhanden** (`websdk_fn_names: []`, alle abgefragten `WebSDK_*`-Getter liefern `(absent)`).

### Lokale Phoenix-Dienste & UPnP (passiver Probe)
- **Phoenix HTTP (`127.0.0.1:9009`):** Erreichbar (`HTTP 200`, `sdkVersion: "1.5.0"`, Antwort im passiven Probe: `code: 503`, `"service register failed"`).
- **Phoenix WebSocket (`127.0.0.1:9888`):** Erreichbar (`status: "open"`).
- **UPnP:** Keine Einträge im passiven Probe (`{}`).

## 5. Fazit für die weitere Integration

- Das lokale MQTT-Pairing (Port `36669`, TLS mit `VidaaAppAndroidV01`-Client-Zertifikat, Profil `modern`) sowie der App-/URL-Launch via `ui_service/launchapp` funktionieren zuverlässig.
- Der TV läuft auf **32-bit ARM (`armv7l`, `MTK9603`)** mit **VIDAA U09.60** (`V0000.09.60A.Q0707`) und **Chromium 111 (`Odin`)**.
- Für Web-Integrationen steht die klassische `Hisense_*`-API (`3.0.1`, 95 Funktionen) bereit; `WebSDK_*` existiert auf diesem Stand nicht.
