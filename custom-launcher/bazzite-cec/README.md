# Sense CEC Bridge – Bazzite-PC per TV-Fernbedienung (HDMI-CEC)

Ein kleiner Dienst für den Bazzite-PC an **HDMI2** des Hisense 55E7NQ:

| Funktion | Ablauf |
|---|---|
| **Fernbedienung → PC** | Pfeile, OK, Zurück, Play/Pause, Ziffern und Farbtasten der TV-Fernbedienung werden zu Tastendrücken einer virtuellen Tastatur → Steam Big Picture lässt sich mit der TV-Fernbedienung bedienen. |
| **PC weckt den TV** | Nach Boot und Aufwachen sendet der PC *Image View On* + *Active Source*: TV geht an und schaltet auf HDMI2. |
| **TV aus → PC** | Auf *Standby* vom TV führt der PC die eingestellte Aktion aus: Ruhemodus (Standard), Suspend-then-hibernate, Ruhezustand oder Herunterfahren. |
| **Name am TV** | Der PC meldet sich als „Bazzite PC“ (OSD-Name). |

Die passenden TV-Schalter (CEC an, *Geräte automatisch einschalten*, *TV automatisch einschalten*,
*Geräte automatisch ausschalten*) setzt der Custom Launcher beim Start selbst (`config.js` → `cec.ensure`).

## Voraussetzung: CEC-Hardware am PC

Grafikkarten-HDMI-Ausgänge unterstützen CEC praktisch nie. Es braucht einen CEC-Adapter, z. B. den
**Pulse-Eight USB-CEC-Adapter** (HDMI-Durchschleifung zwischen PC und TV + USB zum PC).
Prüfen: `lsusb | grep -i pulse` bzw. `cec-client -l`.

> Stand am TV (28.11.2026): Der TV sieht auf HDMI2 aktuell **kein angemeldetes CEC-Gerät**. Das passt zu
> einem Adapter im *autonomen Modus* (weckt den PC, schickt ihm beim TV-Standby eine Schlaftaste),
> ohne dass libCEC läuft. Mit diesem Dienst meldet sich der PC richtig am Bus an.

## Installation

```bash
# auf dem Bazzite-PC, im Ordner custom-launcher/bazzite-cec
sudo ./install.sh
```

Das Skript prüft `cec-client` (libCEC; falls es fehlt: `rpm-ostree install libcec`, neu starten),
listet den Adapter, **deaktiviert auf Nachfrage andere CEC-Dienste** (der Adapter kann nur von einem
Programm gleichzeitig genutzt werden) und aktiviert:

- `sense-cec-bridge.service` – der eigentliche Dienst
- `sense-cec-resume.service` – nach dem Aufwachen TV wecken
- `sense-cec-sleep.service` – vor dem Schlafen optional TV ausschalten

Live-Protokoll: `journalctl -u sense-cec-bridge -f` (jede Taste wird protokolliert).

## Konfiguration (`/etc/sense-cec/sense-cec.conf`)

```ini
[bridge]
on_tv_standby = suspend        # suspend | suspend-then-hibernate | hibernate | poweroff | none
tv_standby_on_sleep = no       # PC schläft -> TV aus
wake_tv_on_start = yes         # Boot/Aufwachen -> TV an + HDMI2
[keys]
red = KEY_F1                   # Umbelegung je Taste, "none" = ignorieren
```

Danach `sudo systemctl restart sense-cec-bridge`.

### Herunterfahren statt Ruhemodus?

`on_tv_standby = poweroff` fährt den PC beim Ausschalten des TVs komplett herunter. **Aber:** Aus dem
ausgeschalteten Zustand kann der TV den PC per CEC meist **nicht** wieder starten (der USB-Adapter hat
dann keinen Strom). Empfohlene Varianten:

1. **`suspend-then-hibernate`** – erst Ruhemodus (TV weckt den PC wie bisher), nach
   `HibernateDelaySec` (z. B. 2 h, in `/etc/systemd/sleep.conf.d/`) Ruhezustand mit 0 W.
2. **`poweroff` + Wake-on-LAN** – Wake-on-LAN im BIOS aktivieren; der Custom Launcher kann beim Wählen
   von „Bazzite PC“ eine Weck-URL aufrufen (`config.js` → `bazzite.wakeUrl`, z. B. ein WoL-Dienst
   auf dem Server wie UpSnap oder ein Home-Assistant-Webhook).

## Tastenbelegung (Standard)

| TV-Fernbedienung | PC |
|---|---|
| Pfeile / OK | Pfeiltasten / Enter |
| Zurück | Esc (in Steam „Zurück“) |
| Play, Pause, Stop, ⏪ ⏩ | Medientasten |
| Ziffern 0–9 | 0–9 |
| Rot / Grün / Gelb / Blau | F1 / F2 / F3 / F4 |
| Menü-Tasten (falls der TV sie weitergibt) | Home / Menü |

Welche Tasten der TV überhaupt per CEC weitergibt, entscheidet die TV-Firmware (Lautstärke steuert
immer der TV selbst).

## Entfernen

```bash
sudo ./uninstall.sh   # aktiviert vorher deaktivierte CEC-Dienste wieder
```

Tests der Protokoll-Logik (ohne Adapter): `python3 -m unittest test_bridge.py`
