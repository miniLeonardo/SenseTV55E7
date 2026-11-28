# Phase 5 Design – SenseTV Custom Launcher (Hisense 55E7NQ, VIDAA U09.60)

Erstellt am 2026-11-28. Gerät: Hisense 55E7NQ (`55E70LEVS`, `MTK9603`, `V0000.09.60A.Q0707`, operationui-Channel `CHB`).
Sensible Daten (Keys, Seriennummern, Geräte-IDs) sind nicht enthalten.

Der Launcher ersetzt die `/Launcher`-Route der Stock-`operationui` durch eine angepasste Fassung des
Free-My-TV-Frontends (`free-my-tv-web-50u7dse`). Alle eigenen Dateien liegen unter `custom-launcher/`;
`alvidaa/` (Upstream-Klon), `backups/`, `.ssh/`, `.venv/` und `custom-launcher/build/` werden nie committet.

## 1. Funktionsumfang

| Bereich | Umsetzung |
|---|---|
| Apps | Native App-Liste (`app-service.getAppList`, VIDAA 09.60 liefert `{result:[…]}`), Start über `getAppInfo` + `apc.start` |
| Eingänge | `all-inputs.getAllInputsData`; HDMI über `live-tv.open("liveTV", {sourceId, from, changeChannelFrom:"7"})`, AirPlay/Bildschirm-/Inhalts-/Musikfreigabe über `all-inputs.invoke("changeSourceTo", id, "launcher")` |
| Ausgeblendete Eingänge | `hideInputs` blendet aus der Schnellleiste aus; im Drawer unter **„Weitere Eingänge ›“** weiterhin wählbar |
| Bazzite PC | Kachel + grüne Taste → HDMI2; Hinweis „Bazzite PC ist bereit“, sobald HDMI2 Signal bekommt; optionale Weck-URL (`bazzite.wakeUrl`) |
| Jellyfin | Vollbild-WebApp (`StoreType 99`) über `/APPS/websdk/Appinfo.json` + direkter `apc.start`-Fallback |
| Kacheln | 16:9-Kacheln in 2× Auflösung: 20 Vektor-Logos (Simple Icons / Wikimedia Commons, `logos.json`) + aufbereitete VIDAA-Icons für alle übrigen Apps (`build-icons.py`) |
| Hintergründe | 8 prozedural erzeugte Full-HD-Motive (`build-wallpapers.py`), Auswahl unter **Einstellungen → Hintergrund** |
| Bildschirmschoner | Hintergründe im Wechsel (30 s, Ken-Burns-Zoom), Uhr, Datum, „Solingen · Temperatur“; ersetzt den VIDAA-Bildschirmschoner |
| Wetter | Open-Meteo direkt aus dem Launcher (einziger erlaubter externer Abruf), Ort Solingen |
| Tasten | Hamburger/Menü (409) → Schnelleinstellungen; Rot = Eingänge, Grün = Bazzite, Gelb = Jellyfin, Blau = TV-Einstellungen, **Blau 2× bzw. halten = Bildmodus** (Standard → Kino Tag → Filmmaker → Dynamisch) |
| HDMI-CEC (TV) | Launcher stellt beim Start CEC an, „Geräte autom. ein/aus“ und „TV autom. einschalten“ sicher und protokolliert erkannte CEC-Geräte |
| HDMI-CEC (PC) | `custom-launcher/bazzite-cec/`: meldet den PC als Wiedergabegerät/aktive Quelle an (Voraussetzung für die Tastenweitergabe des TVs, TV-Log `m_deviceActive=0`), Fernbedienung → Steam Big Picture, PC weckt TV, TV-Standby-Aktion; Kernel-CEC (`/dev/cec*`, Steam Machine) oder libCEC (USB-Adapter) |
| Gaming-Kachel | Im Drawer rechts neben dem Wetter: Signal an HDMI2, Auflösung · Hz, VRR aktiv/inaktiv (48–60 Hz), Spielmodus, HDMI-Format, HDR, Zeitpunkt der letzten Messung (gemessen alle 15 s, solange HDMI2 aktiv ist) |
| VRR / Gaming | HDMI2 im erweiterten Signalformat (beim Wechsel auf Bazzite sichergestellt), Spielmodus „Auto“ (ALLM); VRR läuft auf dem 55E7NQ ohne eigenen Schalter. Diagnose im TV-Log (`video …`) und am PC (`sense-cec-diagnose`) |
| Werbung/Tracking | Eigener Launcher ohne Werbekacheln; AdGuard-Liste `custom-launcher/adguard/vidaa-blocklist.txt` für Startwerbung (`ads`-Modul), ACR (`acr.unruly.co`) und Telemetrie |

## 2. Anpassen (`custom-launcher/config.js`)

| Wunsch | Einstellung |
|---|---|
| App ausblenden | Titel (klein) in `hideApps` eintragen |
| Standard-Reihenfolge der Leiste | `shelfApps` (ID oder Titel-Teilstring). **Achtung:** eine Änderung setzt die am TV gespeicherte Reihenfolge einmalig zurück |
| Reihenfolge am TV ändern | Drawer → **Einstellungen → Leiste** (bleibt gespeichert) |
| Eingang ausblenden / umbenennen | `hideInputs` (Source-ID, z. B. `HDMI1`) / `renameInputs` |
| Farbtasten | `colorKeys.<farbe>`: `action` = `drawer` \| `launch` (+`target`) \| `tvSettings` \| `apps` \| `pictureMode` (+`modes`); optionale Zweitbelegung `long` |
| Bildmodi für Blau 2× | `colorKeys.blue.long.modes` (0 Dynamisch, 1 Standard, 2 Kino Nacht, 3 Kino Tag, 4 Spiel, 5 Sport, 9 Filmmaker, 10 PC) |
| Hintergrund | `defaultWallpaper`, Liste `wallpapers` (Dateien aus `build-wallpapers.py`) |
| Bildschirmschoner | `screensaver.minutes`, `screensaver.wallpapers` |
| Wetter-Ort | `weather.city/latitude/longitude` |
| Buttons oben rechts | `showTopButtons` (Standard `false`, da redundant zum Drawer) |
| Bazzite-Hinweis | `bazziteReadyHint` |
| CEC-Schalter des TVs | `cec.ensure` |
| Gaming/VRR | `video.ensure` (`gameResponse`: 0 Aus, 1 An, 2 Auto – wird nur gesetzt, wenn „Aus“), `video.bazziteHdmiFormat` (0 Standard, 1 Erweitert, 3 Erweitert 144/240 Hz, 2 Auto), `video.panel` (Gaming-Kachel), `video.vrrRange` |

Neue Vektor-Logos: Eintrag in `custom-launcher/logos.json` (`match`, `svg` = `si:<slug>` oder `commons:<Datei>`, `bg`, optional `color`/`scale`).

## 3. Bauen und Ausrollen

Voraussetzungen (Windows): Node.js (hier `C:\pinokio\bin\miniforge\node.exe`), `.venv` mit `fonttools pillow numpy`, Microsoft Edge (SVG-Rendering).

```powershell
# Assets (Schriften/Symbole, nur bei Änderungen an build-assets.py)
.venv\Scripts\python.exe custom-launcher\build-assets.py
# Kacheln (Quellen vorher vom TV nach custom-launcher\build\icon-src\ ziehen, siehe Docstring)
.venv\Scripts\python.exe custom-launcher\build-icons.py --preview
# Hintergründe
.venv\Scripts\python.exe custom-launcher\build-wallpapers.py --preview
# Launcher-Bundle + Tests
node custom-launcher\build.cjs
node --test custom-launcher\test\launcher.test.cjs
```

Ausrollen (TV, root-SSH Port 8008):

1. Assets nach `/APPS/hisenseUI_applications/UI/art/cache/free-my-tv/{assets/<assetId>,icons,wallpapers}/` (Owner `311:311`).
2. `custom-launcher/build/candidate-native-home.js` → `/var/local/alvidaa/candidate-native-home.js`.
3. MD5 mit **LF-Zeilenende** in `/var/local/alvidaa/candidate.md5` (`printf '%s\n' <md5>`).
4. Detached starten: `/bin/sh -c 'trap "" HUP; exec /bin/sh /var/local/alvidaa/switch-home.sh switch'`.
5. Kontrolle: `/var/local/alvidaa/switch.done` und `grep "Sense Launcher" /var/log/log.txt*`.

## 3b. Schnell testen

```powershell
# Zustand auf dem TV: laufender Build vs. lokaler Build, letzte Launcher-Meldungen, Fehler, CEC-Weitergabe
.\custom-launcher\tools\tv-check.ps1
.\custom-launcher\tools\tv-check.ps1 -Watch     # neue Meldungen live, waehrend man am TV testet
```

Checkliste am TV (je ca. 10 s): Home → Leiste ←/→ (Kacheln scharf) · ↓ öffnet Drawer: Eingänge,
„Weitere Eingänge ›“, Wetter + Gaming-Kachel · Rot = Eingänge · Grün = Bazzite (Hinweis bei Signal) ·
Gelb = Jellyfin · Blau = TV-Einstellungen, Blau 2× = Bildmodus-Hinweis · Hamburger = Schnelleinstellungen ·
Drawer → Einstellungen → Hintergrund ‹ › · Bildschirmschoner: `screensaver.minutes` testweise auf 1.

## 4. Diagnose

Der Launcher schreibt über den Stock-Logger nach `/var/log/log.txt` (Präfix `[Sense Launcher]`):
`refresh apps=… sources=…`, `apps=… tiles=… inputs=…`, `cec functionality=… devices=[…]`,
`changeSource …`, `pictureMode a -> b`, `launch … failed: …`.

## 5. Ressourcen (gemessen am TV)

| Kennzahl | Wert |
|---|---|
| Launcher-Dateien im artCache | 8,7 MB (vorher 49 MB: Schriften 38 → 2 MB, Symbole 1680 → 455 Dateien) |
| SystemUI-CPU im Leerlauf (Home) | 0,3 % |
| SystemUI-RSS | ca. 183 MB (Spitze 225 MB) |
| Hintergrund-HTTP-Polling | entfernt (vorher 1 Anfrage/s an `localhost:9009`) |
| UI-Grafikebene | 1920×1080 (Hintergründe und Kacheln sind darauf pixelgenau ausgelegt) |

## 6. Sicherheitsnetz (unverändert)

- Rollback jederzeit: `switch-home.sh rollback` auf dem TV oder `./rollback.ps1`.
- Stock-Backup `/var/local/alvidaa/backup/app.js.stock` (MD5 `45626039103fb60060618545dba6f0f5`), lokale Backups unter `backups/`.
- USB-Failsafe `re.installer v1.0.1` (`DISABLE_ALVIDAA`), SSH Port 8008.

## 7. Offene Punkte

- AdGuard-Liste in AdGuard Home (`192.168.8.62`) eintragen; der DNS-Server blockt bereits allgemeine Werbedomains, die VIDAA-Hosts aber noch nicht.
- Bazzite-CEC-Paket auf dem PC installieren (`sudo ./install.sh`). Einschalten per CEC funktioniert bereits;
  für die Fernbedienung muss sich der PC als aktive Quelle anmelden (TV-Log zeigt bisher `m_deviceActive=0`, `devices=[]`).
- Am PC in Steam VRR aktivieren und den 4K/144-Hz-FRL-Modus meiden (schaltet VRR ab).
- Optional: Jellyfin-Reihe „Weiterschauen“ (benötigt API-Schlüssel), Entscheidung über OTA-Sperre.
