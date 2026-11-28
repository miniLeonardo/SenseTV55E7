#!/usr/bin/env bash
# Sense CEC Bridge entfernen und vorher deaktivierte CEC-Dienste wieder aktivieren:  sudo ./uninstall.sh
set -uo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo ausfuehren"; exit 1; }
systemctl disable --now sense-cec-bridge.service sense-cec-resume.service sense-cec-sleep.service 2>/dev/null
rm -f /etc/systemd/system/sense-cec-bridge.service /etc/systemd/system/sense-cec-resume.service \
      /etc/systemd/system/sense-cec-sleep.service /usr/local/bin/sense-cec-bridge.py /usr/local/bin/sense-cec-diagnose
systemctl daemon-reload
if [ -f /etc/sense-cec/.disabled-units ]; then
  while read -r unit; do [ -n "$unit" ] && systemctl enable --now "$unit" && echo "wieder aktiviert: $unit"; done < /etc/sense-cec/.disabled-units
fi
echo "Entfernt. Die Konfiguration bleibt in /etc/sense-cec/ (bei Bedarf manuell loeschen)."
