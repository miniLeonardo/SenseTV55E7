#!/usr/bin/env bash
# Sense CEC Bridge auf Bazzite installieren:  sudo ./install.sh
set -euo pipefail
cd "$(dirname "$0")"

[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo ausfuehren: sudo ./install.sh"; exit 1; }

echo "== 1/5 Voraussetzungen"
command -v python3 >/dev/null || { echo "python3 fehlt"; exit 1; }
if ! command -v cec-client >/dev/null; then
  echo "cec-client (libCEC) fehlt. Auf Bazzite installieren mit:"
  echo "  rpm-ostree install libcec   # danach neu starten und install.sh erneut ausfuehren"
  exit 1
fi
[ -e /dev/uinput ] || modprobe uinput || true
[ -e /dev/uinput ] || { echo "/dev/uinput nicht verfuegbar"; exit 1; }

echo "== 2/5 CEC-Adapter suchen"
cec-client -l 2>/dev/null | sed -n '1,25p' || true
if ! cec-client -l 2>/dev/null | grep -qi "com port\|device:"; then
  echo "WARNUNG: kein CEC-Adapter gefunden. Ohne Adapter (z. B. Pulse-Eight USB-CEC) funktioniert CEC am PC nicht."
  echo "         Hinweis: Grafikkarten-HDMI-Ausgaenge unterstuetzen CEC in der Regel nicht."
fi

echo "== 3/5 Konkurrierende CEC-Dienste (der Adapter kann nur von einem Programm genutzt werden)"
install -d -m 0755 /etc/sense-cec
mapfile -t others < <(systemctl list-unit-files --no-legend '*cec*' 2>/dev/null | awk '{print $1}' | grep -v '^sense-cec' || true)
for unit in "${others[@]}"; do
  [ -n "$unit" ] || continue
  state=$(systemctl is-enabled "$unit" 2>/dev/null || true)
  echo "  gefunden: $unit ($state)"
  if [ "$state" = "enabled" ]; then
    read -r -p "  $unit deaktivieren (empfohlen)? [J/n] " answer
    if [ -z "$answer" ] || [ "$answer" = "j" ] || [ "$answer" = "J" ]; then
      systemctl disable --now "$unit" || true
      echo "$unit" >> /etc/sense-cec/.disabled-units
    fi
  fi
done

echo "== 4/5 Dateien installieren"
install -d -m 0755 /etc/sense-cec /usr/local/bin
install -m 0755 sense-cec-bridge.py /usr/local/bin/sense-cec-bridge.py
[ -f /etc/sense-cec/sense-cec.conf ] || install -m 0644 sense-cec.conf /etc/sense-cec/sense-cec.conf
install -m 0644 sense-cec-bridge.service sense-cec-resume.service sense-cec-sleep.service /etc/systemd/system/

echo "== 5/5 Dienste aktivieren"
systemctl daemon-reload
systemctl enable --now sense-cec-bridge.service
systemctl enable sense-cec-resume.service sense-cec-sleep.service
sleep 4
systemctl --no-pager --lines=12 status sense-cec-bridge.service || true
echo
echo "Fertig. Live-Protokoll:  journalctl -u sense-cec-bridge -f"
echo "Konfiguration:           /etc/sense-cec/sense-cec.conf  (danach: systemctl restart sense-cec-bridge)"
