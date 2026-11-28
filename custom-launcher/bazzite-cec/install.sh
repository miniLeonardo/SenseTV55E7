#!/usr/bin/env bash
# Sense CEC Bridge auf Bazzite / Steam Machine installieren:  sudo ./install.sh
set -euo pipefail
cd "$(dirname "$0")"

[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo ausfuehren: sudo ./install.sh"; exit 1; }

# Diagnose-Werkzeug immer installieren (auch wenn keine CEC-Hardware vorhanden ist)
install -d -m 0755 /usr/local/bin
install -m 0755 cec-diagnose.sh /usr/local/bin/sense-cec-diagnose

echo "== 1/5 CEC-Hardware und Werkzeuge"
command -v python3 >/dev/null || { echo "python3 fehlt"; exit 1; }
backend=libcec
if ls /dev/cec[0-9]* >/dev/null 2>&1; then
  backend=kernel
  echo "Eingebautes CEC gefunden: $(ls /dev/cec[0-9]* | tr '\n' ' ') -> Backend: kernel"
  if ! command -v cec-ctl >/dev/null; then
    echo "cec-ctl (v4l-utils) fehlt. Installieren mit:  rpm-ostree install v4l-utils  (danach neu starten)"
    exit 1
  fi
  for dev in /dev/cec[0-9]*; do echo "--- $dev"; cec-ctl -d "$dev" 2>/dev/null | sed -n '1,30p' || true; done
  echo "--- CEC-Topologie (welche Geraete der Bus kennt)"
  cec-ctl -S 2>/dev/null | sed -n '1,30p' || true
  if command -v cecd >/dev/null; then
    echo
    echo "HINWEIS: Valves cecd ist vorhanden. Fuer eingebautes CEC ist Bazzites Native-Modus die bessere Wahl"
    echo "         (Fernbedienung per uinput inklusive). Als normaler Benutzer ausfuehren:  ujust cec-mode native"
    echo "         Diese Bridge wird dann nicht benoetigt und daher nicht aktiviert."
    systemctl disable --now sense-cec-bridge.service >/dev/null 2>&1 || true
    exit 0
  fi
else
  echo "Kein /dev/cec* -> Backend: libcec (USB-Adapter, z. B. Pulse-Eight)"
  if ! command -v cec-client >/dev/null; then
    echo "cec-client (libCEC) fehlt. Installieren mit:  rpm-ostree install libcec  (danach neu starten)"
    exit 1
  fi
  cec-client -l 2>/dev/null | sed -n '1,25p' || true
  if cec-client -l 2>/dev/null | grep -q -i "Found devices: *NONE"; then
    echo
    echo "ERGEBNIS: Dieser PC hat KEINE fuer Linux sichtbare CEC-Hardware (kein /dev/cec*, kein USB-Adapter)."
    echo "  Die HDMI-Ausgaenge von AMD/NVIDIA-Grafikkarten fuehren kein CEC. Ohne CEC-Hardware kann der PC"
    echo "  keine Fernbedienungstasten vom TV empfangen - das laesst sich nicht per Software nachruesten."
    echo "  Abhilfe: USB-CEC-Adapter (z. B. Pulse-Eight USB-CEC) zwischen PC und TV, danach install.sh erneut."
    echo "  Die Bridge wird nicht aktiviert (keine Neustart-Schleife)."
    systemctl disable --now sense-cec-bridge.service >/dev/null 2>&1 || true
    exit 0
  fi
fi
[ -e /dev/uinput ] || modprobe uinput || true
[ -e /dev/uinput ] || { echo "/dev/uinput nicht verfuegbar"; exit 1; }

echo "== 2/5 Vorhandene CEC-Dienste"
install -d -m 0755 /etc/sense-cec
mapfile -t others < <(systemctl list-unit-files --no-legend '*cec*' 2>/dev/null | awk '{print $1}' | grep -v '^sense-cec' || true)
for unit in "${others[@]}"; do
  [ -n "$unit" ] || continue
  state=$(systemctl is-enabled "$unit" 2>/dev/null || true)
  echo "  gefunden: $unit ($state)"
  if [ "$backend" = kernel ]; then
    echo "    -> bleibt aktiv (Kernel-CEC erlaubt mehrere Programme; Einschalten per CEC laeuft weiter)"
  elif [ "$state" = "enabled" ]; then
    read -r -p "    $unit deaktivieren? Der USB-Adapter kann nur von einem Programm genutzt werden. [J/n] " answer
    if [ -z "$answer" ] || [ "$answer" = "j" ] || [ "$answer" = "J" ]; then
      systemctl disable --now "$unit" || true
      echo "$unit" >> /etc/sense-cec/.disabled-units
    fi
  fi
done

echo "== 3/5 Dateien installieren"
install -d -m 0755 /usr/local/bin
install -m 0755 sense-cec-bridge.py /usr/local/bin/sense-cec-bridge.py
install -m 0755 cec-diagnose.sh /usr/local/bin/sense-cec-diagnose
[ -f /etc/sense-cec/sense-cec.conf ] || install -m 0644 sense-cec.conf /etc/sense-cec/sense-cec.conf
install -m 0644 sense-cec-bridge.service sense-cec-resume.service sense-cec-sleep.service /etc/systemd/system/

echo "== 4/5 Dienste aktivieren"
systemctl daemon-reload
systemctl enable sense-cec-resume.service sense-cec-sleep.service
systemctl enable sense-cec-bridge.service
systemctl restart sense-cec-bridge.service

echo "== 5/5 Kontrolle"
sleep 5
journalctl -u sense-cec-bridge -n 15 --no-pager || true
echo
echo "Jetzt am TV auf 'Bazzite PC' (HDMI2) schalten und Pfeiltasten druecken."
echo "Live-Protokoll:  journalctl -u sense-cec-bridge -f      Diagnose: sudo sense-cec-diagnose"
