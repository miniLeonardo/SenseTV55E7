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
echo "===== Angeschlossene Anzeigen (HDMI kann bei der Steam Machine auch als DP-x erscheinen)"
for c in /sys/class/drm/card*-*; do
  [ "$(cat "$c/status" 2>/dev/null)" = connected ] || continue
  echo "$(basename "$c"): $(head -n 3 "$c/modes" 2>/dev/null | tr '\n' ' ')"
done
echo "===== VRR (AMD): vom TV gemeldeter Bereich je Anschluss"
mountpoint -q /sys/kernel/debug || mount -t debugfs none /sys/kernel/debug 2>/dev/null
found=0
for f in /sys/kernel/debug/dri/*/*/vrr_range; do
  [ -e "$f" ] || continue
  found=1
  echo "$(basename "$(dirname "$f")"): $(tr '\n' ' ' < "$f")"
done
[ "$found" = 1 ] || echo "(kein vrr_range in debugfs - kein amdgpu oder debugfs gesperrt)"
echo "Erwartet am Hisense 55E7NQ (HDMI2, erweitertes Format): Min: 48 Max: 60"
echo "'Min: 0 Max: 0' = VRR kommt nicht an (TV-HDMI-Format pruefen bzw. Kernel ohne HDMI-Forum-VRR)."
