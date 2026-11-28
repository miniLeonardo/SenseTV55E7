#!/usr/bin/env bash
# CEC- und VRR-Diagnose fuer Bazzite / Steam Machine:  sudo sense-cec-diagnose
echo "===== CEC-Geraete"
ls -l /dev/cec* 2>/dev/null || echo "kein /dev/cec* (dann USB-Adapter/libCEC)"
for dev in /dev/cec[0-9]*; do
  [ -e "$dev" ] || continue
  echo "----- $dev"; cec-ctl -d "$dev" 2>/dev/null | grep -E "Driver|Adapter|Capabilities|Remote Control|Physical Address|Logical Address|OSD Name|Primary Device|RC passthrough"
done
echo "===== CEC-Topologie"
cec-ctl -S 2>/dev/null | sed -n '1,40p'
echo "===== Dienste"
systemctl --no-pager --lines=0 status sense-cec-bridge 2>/dev/null | sed -n '1,4p'
systemctl list-units --no-legend '*cec*' 2>/dev/null
echo "===== Eingabegeraete (CEC-Tasten kommen von einem dieser Geraete)"
grep -E "^N: Name=" /proc/bus/input/devices | grep -i -E "cec|sense" || echo "(kein CEC-Eingabegeraet)"
echo "===== Letzte Tasten/Ereignisse"
journalctl -u sense-cec-bridge -n 20 --no-pager 2>/dev/null
echo "===== VRR (AMD): vom TV gemeldeter Bereich je HDMI-Anschluss"
for f in /sys/kernel/debug/dri/*/HDMI-A-*/vrr_range; do [ -e "$f" ] && echo "$f: $(tr '\n' ' ' < "$f")"; done
for c in /sys/class/drm/card*-HDMI-A-*; do [ -e "$c/status" ] && echo "$(basename "$c"): $(cat "$c/status")"; done
echo "Hinweis: 'Min: 0 Max: 0' = TV meldet kein VRR -> am TV HDMI2 auf 'Erweitert' und FreeSync einschalten."
