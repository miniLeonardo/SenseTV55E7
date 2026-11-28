#!/usr/bin/env python3
"""Sense CEC Bridge fuer den Bazzite-PC (HDMI2 am Hisense 55E7NQ).

- Fernbedienung -> PC: CEC <User Control Pressed/Released> werden zu Tastendruecken einer
  virtuellen Tastatur (Linux uinput, ohne Zusatzpakete) -> Steam Big Picture per TV-Fernbedienung.
- PC weckt TV: beim Start und nach dem Aufwachen (SIGUSR1) <Image View On> + <Active Source>,
  d. h. TV geht an und schaltet auf den PC-Eingang.
- TV aus -> PC: auf <Standby> vom TV wird die konfigurierte Aktion ausgefuehrt
  (suspend | poweroff | suspend-then-hibernate | hibernate | none).
- Optional: PC geht schlafen -> TV aus (SIGUSR2, tv_standby_on_sleep).

Benoetigt nur python3 und cec-client (libCEC, in Bazzite enthalten). Laeuft als root-Systemdienst
(sense-cec-bridge.service), weil /dev/uinput und der CEC-Adapter root-Rechte brauchen.
Konfiguration: /etc/sense-cec/sense-cec.conf
"""
import configparser
import os
import re
import select
import shlex
import signal
import struct
import subprocess
import sys
import time

try:
    import fcntl   # nur Linux (uinput); Logik bleibt ohne fcntl testbar
except ImportError:  # pragma: no cover
    fcntl = None

CONFIG_PATH = os.environ.get("SENSE_CEC_CONFIG", "/etc/sense-cec/sense-cec.conf")

# Linux input event codes (linux/input-event-codes.h)
KEY = {
    "KEY_ESC": 1, "KEY_1": 2, "KEY_2": 3, "KEY_3": 4, "KEY_4": 5, "KEY_5": 6, "KEY_6": 7, "KEY_7": 8,
    "KEY_8": 9, "KEY_9": 10, "KEY_0": 11, "KEY_BACKSPACE": 14, "KEY_TAB": 15, "KEY_ENTER": 28,
    "KEY_SPACE": 57, "KEY_F1": 59, "KEY_F2": 60, "KEY_F3": 61, "KEY_F4": 62, "KEY_F5": 63,
    "KEY_F6": 64, "KEY_F7": 65, "KEY_F8": 66, "KEY_F9": 67, "KEY_F10": 68, "KEY_F11": 87, "KEY_F12": 88,
    "KEY_HOME": 102, "KEY_UP": 103, "KEY_PAGEUP": 104, "KEY_LEFT": 105, "KEY_RIGHT": 106,
    "KEY_END": 107, "KEY_DOWN": 108, "KEY_PAGEDOWN": 109, "KEY_MUTE": 113, "KEY_VOLUMEDOWN": 114,
    "KEY_VOLUMEUP": 115, "KEY_PAUSE": 119, "KEY_LEFTMETA": 125, "KEY_COMPOSE": 127, "KEY_MENU": 139,
    "KEY_BACK": 158, "KEY_NEXTSONG": 163, "KEY_PLAYPAUSE": 164, "KEY_PREVIOUSSONG": 165,
    "KEY_STOPCD": 166, "KEY_REWIND": 168, "KEY_HOMEPAGE": 172, "KEY_PLAY": 207, "KEY_FASTFORWARD": 208,
    "KEY_INFO": 358, "KEY_EPG": 365, "KEY_RED": 398, "KEY_GREEN": 399, "KEY_YELLOW": 400, "KEY_BLUE": 401,
}

# CEC User Control Codes (HDMI-CEC 1.4, Tabelle 27) -> Standardbelegung fuer Steam Big Picture
CEC_KEYS = {
    0x00: ("select", "KEY_ENTER"), 0x01: ("up", "KEY_UP"), 0x02: ("down", "KEY_DOWN"),
    0x03: ("left", "KEY_LEFT"), 0x04: ("right", "KEY_RIGHT"), 0x09: ("root_menu", "KEY_HOMEPAGE"),
    0x0A: ("setup_menu", "KEY_MENU"), 0x0B: ("contents_menu", "KEY_MENU"), 0x0D: ("exit", "KEY_ESC"),
    0x10: ("top_menu", "KEY_HOMEPAGE"), 0x11: ("context_menu", "KEY_MENU"),
    0x20: ("0", "KEY_0"), 0x21: ("1", "KEY_1"), 0x22: ("2", "KEY_2"), 0x23: ("3", "KEY_3"),
    0x24: ("4", "KEY_4"), 0x25: ("5", "KEY_5"), 0x26: ("6", "KEY_6"), 0x27: ("7", "KEY_7"),
    0x28: ("8", "KEY_8"), 0x29: ("9", "KEY_9"), 0x2B: ("enter", "KEY_ENTER"),
    0x30: ("channel_up", "KEY_PAGEUP"), 0x31: ("channel_down", "KEY_PAGEDOWN"),
    0x35: ("info", "KEY_INFO"), 0x44: ("play", "KEY_PLAY"), 0x45: ("stop", "KEY_STOPCD"),
    0x46: ("pause", "KEY_PAUSE"), 0x48: ("rewind", "KEY_REWIND"), 0x49: ("fast_forward", "KEY_FASTFORWARD"),
    0x4B: ("forward", "KEY_NEXTSONG"), 0x4C: ("backward", "KEY_PREVIOUSSONG"), 0x53: ("epg", "KEY_EPG"),
    0x61: ("play_pause", "KEY_PLAYPAUSE"), 0x71: ("blue", "KEY_F4"), 0x72: ("red", "KEY_F1"),
    0x73: ("green", "KEY_F2"), 0x74: ("yellow", "KEY_F3"),
}
CEC_NAMES = {name: code for code, (name, _key) in CEC_KEYS.items()}

# cec-client -d 8 (TRAFFIC): "TRAFFIC: [  1234]\t>> 04:44:01"
TRAFFIC = re.compile(r">>\s+([0-9a-fA-F])([0-9a-fA-F])((?::[0-9a-fA-F]{2})*)")
OP_STANDBY, OP_PRESSED, OP_RELEASED = 0x36, 0x44, 0x45

DEFAULTS = {
    "osd_name": "Bazzite PC",
    "hdmi_port": "2",
    "adapter": "",
    "wake_tv_on_start": "yes",
    "on_tv_standby": "suspend",
    "tv_standby_on_sleep": "no",
    "release_timeout_ms": "550",
    "cec_client": "cec-client",
}


def log(msg):
    print("sense-cec: " + msg, flush=True)


def load_config(path=CONFIG_PATH):
    cp = configparser.ConfigParser()
    cp.read_dict({"bridge": DEFAULTS, "keys": {}})
    cp.read(path)
    cfg = dict(cp["bridge"])
    keymap = {code: key for code, (_name, key) in CEC_KEYS.items()}
    for name, key in cp["keys"].items():   # Ueberschreibungen: "red = KEY_F5" oder "red = none"
        code = CEC_NAMES.get(name.lower())
        if code is None:
            log("unbekannte CEC-Taste in [keys]: " + name)
            continue
        key = key.strip().upper()
        if key in ("", "NONE"):
            keymap.pop(code, None)
        elif key in KEY:
            keymap[code] = key
        else:
            log("unbekannter Linux-Keycode in [keys]: " + key)
    cfg["keymap"] = keymap
    return cfg


def parse_traffic(line):
    """Eingehende CEC-Nachricht -> (initiator, destination, [bytes]) oder None."""
    m = TRAFFIC.search(line)
    if not m:
        return None
    data = [int(b, 16) for b in m.group(3).split(":") if b]
    return int(m.group(1), 16), int(m.group(2), 16), data


class VirtualKeyboard:
    """Minimale uinput-Tastatur ohne python-evdev."""
    UI_SET_EVBIT, UI_SET_KEYBIT = 0x40045564, 0x40045565
    UI_DEV_SETUP, UI_DEV_CREATE, UI_DEV_DESTROY = 0x405C5503, 0x5501, 0x5502
    EV_SYN, EV_KEY = 0, 1

    def __init__(self, name="Sense CEC Remote", keys=()):
        self.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        fcntl.ioctl(self.fd, self.UI_SET_EVBIT, self.EV_KEY)
        for code in sorted(set(keys)):
            fcntl.ioctl(self.fd, self.UI_SET_KEYBIT, code)
        setup = struct.pack("HHHH80sI", 0x06, 0x2548, 0xCEC0, 1, name.encode()[:79], 0)
        fcntl.ioctl(self.fd, self.UI_DEV_SETUP, setup)
        fcntl.ioctl(self.fd, self.UI_DEV_CREATE)
        time.sleep(0.2)

    def _event(self, etype, code, value):
        now = time.time()
        os.write(self.fd, struct.pack("llHHi", int(now), int((now % 1) * 1e6), etype, code, value))

    def emit(self, code, value):
        self._event(self.EV_KEY, code, value)
        self._event(self.EV_SYN, 0, 0)

    def close(self):
        try:
            fcntl.ioctl(self.fd, self.UI_DEV_DESTROY)
        finally:
            os.close(self.fd)


class Bridge:
    def __init__(self, cfg, keyboard=None, runner=subprocess.run):
        self.cfg = cfg
        self.keyboard = keyboard
        self.runner = runner
        self.pressed = None        # aktuell gedrueckter Linux-Keycode
        self.pressed_at = 0.0
        self.proc = None
        self.pending = []          # Befehle an cec-client
        self.timeout = int(cfg.get("release_timeout_ms", 550)) / 1000.0

    # --- Tasten -----------------------------------------------------------
    def _release(self):
        if self.pressed is not None and self.keyboard:
            self.keyboard.emit(self.pressed, 0)
        self.pressed = None

    def key_pressed(self, cec_code, now=None):
        now = time.monotonic() if now is None else now
        name = self.cfg["keymap"].get(cec_code)
        if not name:
            return None
        code = KEY[name]
        if self.pressed == code:
            if self.keyboard:
                self.keyboard.emit(code, 2)   # Wiederholung waehrend die Taste gehalten wird
        else:
            self._release()
            if self.keyboard:
                self.keyboard.emit(code, 1)
            self.pressed = code
        self.pressed_at = now
        return name

    def key_released(self):
        self._release()

    def tick(self, now=None):
        now = time.monotonic() if now is None else now
        if self.pressed is not None and now - self.pressed_at > self.timeout:
            self._release()   # manche TVs senden kein <User Control Released>

    # --- Nachrichten vom TV -------------------------------------------------
    def handle_line(self, line, now=None):
        msg = parse_traffic(line)
        if not msg:
            return None
        initiator, dest, data = msg
        if not data:
            return None
        op = data[0]
        if op == OP_PRESSED and len(data) > 1:
            return ("key", self.key_pressed(data[1], now))
        if op == OP_RELEASED:
            self.key_released()
            return ("release", None)
        if op == OP_STANDBY and initiator == 0:   # Standby vom TV (logische Adresse 0)
            self.key_released()
            return ("standby", self.on_tv_standby())
        return None

    def on_tv_standby(self):
        action = self.cfg.get("on_tv_standby", "suspend").strip()
        if action not in ("suspend", "poweroff", "suspend-then-hibernate", "hibernate"):
            log("TV-Standby empfangen, keine Aktion")
            return "none"
        log("TV-Standby empfangen -> systemctl " + action)
        self.runner(["systemctl", action], check=False)
        return action

    # --- Befehle an den TV --------------------------------------------------
    def send(self, *commands):
        for c in commands:
            if self.proc and self.proc.stdin:
                self.proc.stdin.write(c + "\n")
                self.proc.stdin.flush()
            else:
                self.pending.append(c)

    def wake_tv(self):
        log("wecke TV und melde PC als aktive Quelle")
        self.send("on 0", "as")

    def tv_standby(self):
        if self.cfg.get("tv_standby_on_sleep", "no").lower() in ("1", "yes", "true", "on"):
            log("PC geht schlafen -> TV Standby")
            self.send("standby 0")

    # --- Hauptschleife ------------------------------------------------------
    def command_line(self):
        cmd = [self.cfg.get("cec_client", "cec-client"), "-t", "p", "-d", "8",
               "-o", self.cfg.get("osd_name", "Bazzite PC")[:14]]
        port = str(self.cfg.get("hdmi_port", "")).strip()
        if port:
            cmd += ["-p", port, "-b", "0"]
        adapter = str(self.cfg.get("adapter", "")).strip()
        if adapter:
            cmd.append(adapter)
        return cmd

    def run(self):
        signal.signal(signal.SIGUSR1, lambda *_: self.wake_tv())
        signal.signal(signal.SIGUSR2, lambda *_: self.tv_standby())
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
        if self.cfg.get("wake_tv_on_start", "yes").lower() in ("1", "yes", "true", "on"):
            self.pending += ["on 0", "as"]
        cmd = self.command_line()
        log("starte " + " ".join(shlex.quote(c) for c in cmd))
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, bufsize=1)
        ready, started = False, time.monotonic()
        try:
            while True:
                r, _, _ = select.select([self.proc.stdout], [], [], 0.1)
                self.tick()
                if not ready and time.monotonic() - started > 6:   # Rueckfall, falls keine Bereit-Meldung
                    ready = True
                    pending, self.pending = self.pending, []
                    self.send(*pending)
                if not r:
                    if self.proc.poll() is not None:
                        raise RuntimeError("cec-client beendet (Code %s)" % self.proc.returncode)
                    continue
                line = self.proc.stdout.readline()
                if not line:
                    continue
                if not ready and ("waiting for input" in line or "CEC client registered" in line):
                    ready = True
                    pending, self.pending = self.pending, []
                    self.send(*pending)
                result = self.handle_line(line)
                if result and result[0] == "key" and result[1]:
                    log("Taste " + result[1])
        finally:
            self._release()
            if self.proc and self.proc.poll() is None:
                self.proc.terminate()


def main():
    cfg = load_config()
    keyboard = VirtualKeyboard(cfg.get("osd_name", "Bazzite PC") + " CEC", [KEY[k] for k in cfg["keymap"].values()])
    try:
        Bridge(cfg, keyboard).run()
    finally:
        keyboard.close()


if __name__ == "__main__":
    main()
