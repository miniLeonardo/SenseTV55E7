# Sense CEC Bridge – Bazzite-PC / Steam Machine per TV-Fernbedienung (HDMI-CEC)

## Schnellstart (Terminal auf dem Bazzite-PC)

**Vorher: Bazzite aktuell?** Der VRR-Schalter `ujust configure-amd-hdmi21` gibt es erst ab Bazzite 44.
Fehlt er („Justfile does not contain recipe configure-amd-hdmi21“), zuerst aktualisieren:

```bash
rpm-ostree status -b | sed -n '1,8p'   # gebootetes Image (Tag nach dem letzten ":") und Version
brh                                    # Bazzite Rollback Helper: aktiver und ausstehender Stand
ujust update                           # offizielles Update (System, Flatpaks, Container)
systemctl reboot
# Danach noch Fedora 42 (uname -r endet auf .fc42)? Dann auf den Stable-Kanal wechseln und neu starten:
#   brh rebase stable && systemctl reboot
```

Die vorherige Version bleibt im Bootmenü wählbar (Rückweg: `rpm-ostree rollback`).

```bash
# 1) Paket holen bzw. aktualisieren
git clone --depth 1 https://github.com/miniLeonardo/SenseTV55E7.git ~/SenseTV55E7 2>/dev/null \
  || git -C ~/SenseTV55E7 pull --ff-only
cd ~/SenseTV55E7/custom-launcher/bazzite-cec

# 2) CEC einrichten (ohne CEC-Hardware nur Diagnose und Hinweis, keine Neustart-Schleife)
sudo ./install.sh

# 3) VRR: experimentellen AMD-HDMI-2.1-Pfad von Bazzite aktivieren (setzt amdgpu.dcfeaturemask=0x402)
ujust configure-amd-hdmi21 enable

# 4) Neustart, damit das Kernel-Argument greift
systemctl reboot
```

Nach dem Neustart pruefen:

```bash
ujust configure-amd-hdmi21 status        # erwartet: enable
sudo sense-cec-diagnose                  # Abschnitt VRR, erwartet: HDMI-A-1: Min: 48 Max: 60
```

Zuruecknehmen: `ujust configure-amd-hdmi21 disable` und Neustart (Bazzite warnt: kann auf manchen
Displays Flackern oder Instabilitaet verursachen).

VRR einschalten: im **Spielmodus** unter *Steam → Einstellungen → Anzeige → Variable Bildwiederholrate*;
im **KDE-Desktop** per Terminal (Ausgangsname mit `kscreen-doctor -o` ablesen, z. B. `HDMI-A-1`):

```bash
kscreen-doctor -o
kscreen-doctor output.HDMI-A-1.vrrpolicy.automatic
```

## Wenn `install.sh` „keine CEC-Hardware“ meldet

Dann sieht Linux weder ein eingebautes CEC-Gerät (`/dev/cec*`) noch einen USB-CEC-Adapter
(`cec-client -l` → `Found devices: NONE`). Die HDMI-Ausgänge von AMD/NVIDIA-Grafikkarten führen kein
CEC – ohne CEC-Hardware kann der PC keine Fernbedienungstasten empfangen, auch Bazzites eigene
CEC-Dienste (`ujust cec-mode`) haben dann nichts zum Ansprechen. Möglichkeiten:

- **USB-CEC-Adapter** (z. B. Pulse-Eight USB-CEC) zwischen PC und TV, danach `sudo ./install.sh` erneut.
- **Gerät mit eingebautem CEC** (z. B. Valves Steam Machine): dann `ujust cec-mode native` (Valves cecd
  inkl. Fernbedienung); diese Bridge wird nicht benötigt.

Die Bridge beendet sich in diesem Fall mit Exit-Code 3 und wird nicht neu gestartet.

## Warum die Fernbedienung bisher nicht ging

Im TV-Log (Hisense 55E7NQ) erscheint auf HDMI2 bei jedem Tastendruck:

```
cec: app-internal-cec.cpp:1069:onKeyEvent(): m_deviceActive=0 ...
```

Der TV gibt Tasten nur an ein CEC-Gerät weiter, das sich am Bus als **Wiedergabegerät angemeldet**
und als **aktive Quelle** (physische Adresse `2.0.0.0`) gemeldet hat. Das Einschalten aus dem
Aus funktioniert auch ohne diese Anmeldung (die CEC-Hardware des PCs reagiert auf die
Einschalt-Nachricht des TVs) – die Tastenweitergabe nicht. Genau diese Anmeldung übernimmt dieser Dienst.

## Funktionen

| Funktion | Ablauf |
|---|---|
| Anmeldung | PC meldet sich als Wiedergabegerät „Bazzite PC“; eine bereits vorhandene Anmeldung (z. B. Valves `cecd`) wird weiterverwendet |
| Aktive Quelle | Sobald der TV auf HDMI2 schaltet (*Routing Change*, *Set Stream Path*, *Request Active Source*), meldet sich der PC als aktive Quelle → TV leitet die Tasten weiter |
| TV-Anfragen | *Menu Request* → „Menü aktiv“, *Give Device Power Status* → „an“ |
| Fernbedienung → PC | Pfeile, OK, Zurück, Medientasten, Ziffern, Farbtasten → Tastendrücke (Steam Big Picture). Liefert der Kernel die Tasten selbst (CEC-RC), erzeugt der Dienst keine doppelten |
| PC weckt TV | Nach Boot/Aufwachen *Image View On* + *Active Source* |
| TV aus → PC | konfigurierbar (`on_tv_standby`); `none`, wenn das schon ein anderer Dienst erledigt |

Backends (automatisch gewählt):

- **kernel** – eingebautes CEC (`/dev/cec*`, z. B. Steam Machine). Empfang per Kernel-Schnittstelle,
  Senden per `cec-ctl` (Paket `v4l-utils`). Mehrere Programme dürfen das Gerät gleichzeitig nutzen,
  vorhandene CEC-Dienste bleiben aktiv.
- **libcec** – USB-Adapter (Pulse-Eight) über `cec-client`. Der Adapter kann nur von einem Programm
  genutzt werden; der Installer bietet an, andere CEC-Dienste zu deaktivieren.

## Installation (auf dem PC)

```bash
cd custom-launcher/bazzite-cec
sudo ./install.sh
```

Danach am TV auf „Bazzite PC“ schalten und die Pfeiltasten drücken. Kontrolle:

```bash
journalctl -u sense-cec-bridge -f     # zeigt "active routing_change" und jede Taste
sudo sense-cec-diagnose               # Adapter, Anmeldung, Topologie, Eingabegeräte, VRR
```

Im TV-Log muss danach statt `m_deviceActive=0` ein aktives Gerät stehen; der Custom Launcher
protokolliert beim Start zusätzlich die CEC-Geräteliste (`[Sense Launcher]: cec … devices=[…]`).

## Konfiguration (`/etc/sense-cec/sense-cec.conf`)

```ini
[bridge]
backend = auto                 # auto | kernel | libcec
on_tv_standby = suspend        # suspend | suspend-then-hibernate | hibernate | poweroff | none
inject_keys = auto             # auto | yes | no
[keys]
red = KEY_F1                   # Umbelegung je Taste, "none" = ignorieren
```

Danach `sudo systemctl restart sense-cec-bridge`.

## Tastenbelegung (Standard)

| TV-Fernbedienung | PC |
|---|---|
| Pfeile / OK | Pfeiltasten / Enter |
| Zurück | Esc (in Steam „Zurück“) |
| Play, Pause, Stop, ⏪ ⏩ | Medientasten |
| Ziffern 0–9 | 0–9 |
| Rot / Grün / Gelb / Blau | F1 / F2 / F3 / F4 |

Lautstärke steuert immer der TV selbst; welche weiteren Tasten der TV per CEC weitergibt, bestimmt die TV-Firmware.

## VRR mit der Steam Machine / Bazzite

Was der TV an HDMI2 meldet (EDID aus `/vendor/tvconfig/EDID_BIN/Hisense_EDID2_4k2k_*.bin`, mit
`edid-decode` geprüft):

| | Standardformat | Erweitertes Format |
|---|---|---|
| Höchste Modi | 4K@60, 1080p@120 | 4K@60, 1080p@120 |
| VRR (HDMI Forum) | – | **48–60 Hz** (inkl. CinemaVRR) |
| FreeSync (AMD) | – | – |
| 4K@120/144, HDMI-FRL | – | – (60-Hz-Panel; 144 Hz hat nur der 55E7NQ **PRO**) |

Am **TV** stellt der Custom Launcher sicher (`config.js` → `video`): HDMI2 im **erweiterten
Signalformat** (ohne dieses kein VRR) und Spielmodus mindestens **Auto** (ALLM). Ergebnis im TV-Log
(`[Sense Launcher]: video …`, `hdmiFormat HDMI2: …`, `video@45s … "vrr":…`).

Am **PC**:

1. Steam (Spielmodus) → *Einstellungen → Anzeige* → **Variable Bildwiederholrate (VRR) aktivieren**,
   Auflösung 3840×2160 bei **60 Hz**. Im KDE-Desktop: *Systemeinstellungen → Anzeige → Adaptive Sync: Automatisch*.
2. Kein 4K/144-Hz-(FRL-)Modus – der TV kann ihn nicht, und unter SteamOS schaltet er VRR ab.
3. Der TV bietet nur **HDMI-Forum-VRR** (kein FreeSync). Mit dem Standard-Treiber erkennt amdgpu das
   nicht (`Min: 0 Max: 0`). Bazzite hat dafür einen experimentellen AMD-HDMI-2.1-Pfad:
   `ujust configure-amd-hdmi21 enable` (Kernel-Argument `amdgpu.dcfeaturemask=0x402`), Neustart, dann
   `sudo sense-cec-diagnose` → erwartet `Min: 48 Max: 60`.
4. VRR-Fenster 48–60 Hz: unter 48 fps greift kein VRR (keine Bildverdopplung), also auf 48–60 fps
   zielen. Für schnelle Spiele alternativ **1080p@120 Hz** (dann ohne VRR).

## Entfernen

```bash
sudo ./uninstall.sh   # aktiviert ggf. deaktivierte CEC-Dienste wieder
```

Tests der Protokoll-Logik (ohne Hardware): `python3 -m unittest test_bridge.py`
