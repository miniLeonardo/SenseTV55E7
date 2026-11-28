#!/usr/bin/env bash
# CEC- und VRR-Diagnose fuer Bazzite / Steam Machine:  sudo sense-cec-diagnose
echo "===== System"
echo "Geraet : $(cat /sys/class/dmi/id/sys_vendor 2>/dev/null) $(cat /sys/class/dmi/id/product_name 2>/dev/null)"
echo "Kernel : $(uname -r)"
echo "System : $(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-?}")"
grep -h '^CEC_MODE=' /etc/default/cec-control 2>/dev/null | sed 's/^/Bazzite /' || true
echo "cecd   : $(command -v cecd || echo 'nicht vorhanden')"
echo "cec-ctl: $(command -v cec-ctl || echo 'nicht vorhanden')   cec-client: $(command -v cec-client || echo 'nicht vorhanden')"
if grep -q 'amdgpu.dcfeaturemask=0x402' /proc/cmdline; then
  echo "AMD HDMI 2.1/VRR (amdgpu.dcfeaturemask=0x402): AKTIV"
elif grep -rqs 'configure-amd-hdmi21' /usr/share/ublue-os/just/; then
  echo "AMD HDMI 2.1/VRR (amdgpu.dcfeaturemask=0x402): aus  -> aktivieren: ujust configure-amd-hdmi21 enable, dann Neustart"
else
  echo "AMD HDMI 2.1/VRR: in dieser Bazzite-Version NICHT verfuegbar (erst ab Bazzite 44)"
  echo "                  -> zuerst aktualisieren: ujust update (bzw. brh rebase stable), Neustart"
fi

echo "===== CEC-Hardware"
if ls /dev/cec[0-9]* >/dev/null 2>&1; then
  for dev in /dev/cec[0-9]*; do
    echo "----- $dev"
    cec-ctl -d "$dev" 2>/dev/null | grep -E "Driver|Adapter|Capabilities|Remote Control|Physical Address|Logical Address|OSD Name|Primary Device"
  done
  echo "----- Topologie"; cec-ctl -S 2>/dev/null | sed -n '1,40p'
else
  echo "kein /dev/cec* (kein eingebautes Kernel-CEC)"
fi
if command -v cec-client >/dev/null; then
  echo "libCEC-Adapter: $(cec-client -l 2>/dev/null | grep -i 'Found devices' || echo '?')"
fi
lsusb 2>/dev/null | grep -i -E "pulse|2548:|cec" || echo "kein USB-CEC-Adapter (lsusb)"
dmesg 2>/dev/null | grep -i -w cec | grep -v "Modules linked in" | tail -n 5

echo "===== Dienste"
systemctl list-units --all --no-legend '*cec*' 2>/dev/null | sed 's/^/  /'
systemctl is-active sense-cec-bridge >/dev/null 2>&1 && journalctl -u sense-cec-bridge -n 12 --no-pager 2>/dev/null

echo "===== Eingabegeraete mit CEC"
grep -E "^N: Name=" /proc/bus/input/devices | grep -i -E "cec|sense" || echo "(keins)"

echo "===== Angeschlossene Anzeigen"
for c in /sys/class/drm/card*-*; do
  [ "$(cat "$c/status" 2>/dev/null)" = connected ] || continue
  echo "$(basename "$c"): $(head -n 4 "$c/modes" 2>/dev/null | sort -u | tr '\n' ' ')"
done

echo "===== VRR (amdgpu): vom TV gemeldeter Bereich (nur verbundene Anschluesse)"
mountpoint -q /sys/kernel/debug || mount -t debugfs none /sys/kernel/debug 2>/dev/null
declare -A seen
for f in /sys/kernel/debug/dri/*/*/vrr_range; do
  [ -e "$f" ] || continue
  name=$(basename "$(dirname "$f")")
  [ -n "${seen[$name]:-}" ] && continue
  range=$(tr '\n' ' ' < "$f" 2>/dev/null) || continue
  [ -n "$range" ] || continue
  seen[$name]=1
  echo "$name: $range"
done
[ ${#seen[@]} -gt 0 ] || echo "(kein vrr_range lesbar)"
echo "Erwartet am Hisense 55E7NQ (HDMI2, erweitertes Format): Min: 48 Max: 60"
echo "'Min: 0 Max: 0': Der TV bietet nur HDMI-Forum-VRR (kein FreeSync). Unter Bazzite (ab Version 44) den"
echo "experimentellen AMD-HDMI-2.1-Pfad aktivieren (ujust configure-amd-hdmi21 enable, Neustart) und erneut pruefen."
