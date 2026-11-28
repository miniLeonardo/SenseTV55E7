#!/usr/bin/env python3
"""Sense CEC Bridge fuer den Bazzite-PC / die Steam Machine an HDMI2 des Hisense 55E7NQ.

Warum: Der TV leitet Fernbedienungstasten nur an ein CEC-Geraet weiter, das am Bus als
Wiedergabegeraet angemeldet ist und sich als *aktive Quelle* gemeldet hat (TV-Log:
"m_deviceActive=0" -> keine Weitergabe). Das Einschalten aus dem Aus klappt auch ohne diese
Anmeldung, die Tastenweitergabe nicht.

Funktionen:
- meldet den PC als Wiedergabegeraet "Bazzite PC" an (oder nutzt eine bereits vorhandene
  Anmeldung, z. B. von Valves cecd) und als aktive Quelle, sobald der TV auf HDMI2 schaltet
- beantwortet die Anfragen des TVs (Request Active Source, Set Stream Path, Routing Change,
  Menu Request, Give Device Power Status)
- Fernbedienung -> PC: <User Control Pressed/Released> -> Tastendruecke (Kernel-RC oder uinput)
- PC weckt TV (Start, nach dem Aufwachen per SIGUSR1); TV-Standby -> konfigurierbare Aktion

Backends (automatisch):
- kernel : eingebautes CEC (/dev/cec*, z. B. Steam Machine) - Empfang per ioctl, Senden per cec-ctl
- libcec : USB-Adapter (Pulse-Eight) ueber cec-client

Konfiguration: /etc/sense-cec/sense-cec.conf
"""
import configparser
import glob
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
    import fcntl   # nur Linux; die Protokoll-Logik bleibt ohne fcntl testbar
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

# CEC User Control Codes (HDMI-CEC 1.4) -> Standardbelegung fuer Steam Big Picture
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

# CEC-Opcodes
OP_ACTIVE_SOURCE, OP_IMAGE_VIEW_ON, OP_STANDBY = 0x82, 0x04, 0x36
OP_PRESSED, OP_RELEASED = 0x44, 0x45
OP_ROUTING_CHANGE, OP_ROUTING_INFO, OP_REQUEST_ACTIVE, OP_SET_STREAM_PATH = 0x80, 0x81, 0x85, 0x86
OP_MENU_REQUEST, OP_GIVE_POWER = 0x8D, 0x8F

# cec-client -d 8 (TRAFFIC): "TRAFFIC: [  1234]\t>> 04:44:01"
TRAFFIC = re.compile(r">>\s+([0-9a-fA-F])([0-9a-fA-F])((?::[0-9a-fA-F]{2})*)")

DEFAULTS = {
    "backend": "auto",            # auto | kernel | libcec
    "device": "",                 # kernel: /dev/cecN (leer = erstes gefundenes)
    "osd_name": "Bazzite PC",
    "hdmi_port": "2",
    "adapter": "",                # libcec: z. B. /dev/ttyACM0
    "wake_tv_on_start": "yes",
    "on_tv_standby": "suspend",
    "tv_standby_on_sleep": "no",
    "inject_keys": "auto",        # auto: nur wenn der Kernel die Tasten nicht selbst liefert
    "release_timeout_ms": "550",
    "cec_client": "cec-client",
    "cec_ctl": "cec-ctl",
}


def log(msg):
    print("sense-cec: " + msg, flush=True)


def truthy(value):
    return str(value).strip().lower() in ("1", "yes", "true", "on")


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


def phys_addr(port):
    """HDMI-Port am TV -> physische CEC-Adresse (2 -> 0x2000 / "2.0.0.0")."""
    p = max(1, min(15, int(port or 1)))
    return p << 12, "%d.0.0.0" % p


def parse_traffic(line):
    """cec-client-Zeile -> (initiator, destination, [bytes]) fuer eingehende Nachrichten."""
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


# --------------------------------------------------------------------------------------------
# Kernel-CEC (linux/cec.h)
# --------------------------------------------------------------------------------------------
CEC_ADAP_G_CAPS = 0xC04C6100        # _IOWR('a', 0, struct cec_caps)       (76 Byte)
CEC_ADAP_G_PHYS_ADDR = 0x80026101   # _IOR ('a', 1, __u16)
CEC_ADAP_G_LOG_ADDRS = 0x805C6103   # _IOR ('a', 3, struct cec_log_addrs)  (92 Byte)
CEC_RECEIVE = 0xC0386106            # _IOWR('a', 6, struct cec_msg)        (56 Byte)
CEC_S_MODE = 0x40046109             # _IOW ('a', 9, __u32)
CEC_MODE_INITIATOR, CEC_MODE_FOLLOWER = 0x01, 0x10
CEC_CAP_PHYS_ADDR, CEC_CAP_RC = 1 << 0, 1 << 4
CEC_LOG_ADDRS_FL_ALLOW_RC_PASSTHRU = 1 << 1


def parse_cec_msg(buf):
    """struct cec_msg -> (initiator, destination, [bytes]) oder None."""
    length = struct.unpack_from("I", buf, 16)[0]
    if not 1 <= length <= 16:
        return None
    msg = list(buf[32:32 + length])
    return msg[0] >> 4, msg[0] & 0x0F, msg[1:]


class KernelBackend:
    name = "kernel"

    def __init__(self, cfg, runner=subprocess.run):
        self.cfg = cfg
        self.runner = runner
        self.device = cfg.get("device") or (sorted(glob.glob("/dev/cec[0-9]*")) or [""])[0]
        if not self.device:
            raise RuntimeError("kein Kernel-CEC-Geraet (/dev/cec*) gefunden")
        self.fd = None
        self.pa, self.pa_text = phys_addr(cfg.get("hdmi_port", 2))
        self.kernel_rc = False

    def ctl(self, *args):
        cmd = [self.cfg.get("cec_ctl", "cec-ctl"), "-d", self.device] + list(args)
        result = self.runner(cmd, check=False, capture_output=True, text=True)
        if getattr(result, "returncode", 0) not in (0, None):
            log("cec-ctl %s -> Code %s %s" % (" ".join(args), result.returncode, (result.stderr or "").strip()[:200]))
        return result

    def open(self):
        self.fd = os.open(self.device, os.O_RDWR | os.O_NONBLOCK)
        fcntl.ioctl(self.fd, CEC_S_MODE, struct.pack("I", CEC_MODE_INITIATOR | CEC_MODE_FOLLOWER))
        self.ensure_registered()

    def state(self):
        caps = bytearray(76)
        fcntl.ioctl(self.fd, CEC_ADAP_G_CAPS, caps)
        pa = bytearray(2)
        fcntl.ioctl(self.fd, CEC_ADAP_G_PHYS_ADDR, pa)
        las = bytearray(92)
        fcntl.ioctl(self.fd, CEC_ADAP_G_LOG_ADDRS, las)
        capabilities = struct.unpack_from("I", caps, 68)[0]
        return {
            "driver": bytes(caps[0:32]).split(b"\0")[0].decode(errors="replace"),
            "caps": capabilities,
            "pa": struct.unpack("H", bytes(pa))[0],
            "la_mask": struct.unpack_from("H", las, 4)[0],
            "flags": struct.unpack_from("I", las, 12)[0],
        }

    def ensure_registered(self):
        """Als Wiedergabegeraet anmelden, falls noch keine logische Adresse belegt ist."""
        st = self.state()
        if st["la_mask"] == 0:
            args = ["--playback", "--osd-name", self.cfg.get("osd_name", "Bazzite PC")[:14]]
            if st["pa"] == 0xFFFF and st["caps"] & CEC_CAP_PHYS_ADDR:
                args += ["--phys-addr", self.pa_text]
            log("melde PC als Wiedergabegeraet an (" + " ".join(args) + ")")
            self.ctl(*args)
            time.sleep(1.0)
            st = self.state()
        else:
            log("logische Adresse bereits belegt (Maske 0x%04x) - vorhandene Anmeldung wird genutzt" % st["la_mask"])
        if st["pa"] != 0xFFFF:
            self.pa = st["pa"]
            self.pa_text = "%d.%d.%d.%d" % (st["pa"] >> 12, (st["pa"] >> 8) & 15, (st["pa"] >> 4) & 15, st["pa"] & 15)
        self.kernel_rc = bool(st["caps"] & CEC_CAP_RC and st["flags"] & CEC_LOG_ADDRS_FL_ALLOW_RC_PASSTHRU)
        log("Adapter %s (%s), physische Adresse %s, Kernel-Tastenweitergabe: %s"
            % (self.device, st["driver"], self.pa_text, "ja" if self.kernel_rc else "nein"))

    def fileno(self):
        return self.fd

    def read(self):
        buf = bytearray(56)
        try:
            fcntl.ioctl(self.fd, CEC_RECEIVE, buf)
        except OSError:
            return []
        msg = parse_cec_msg(buf)
        return [msg] if msg else []

    # --- Senden ---
    def active_source(self):
        self.ctl("--to", "15", "--active-source", "phys-addr=" + self.pa_text)

    def image_view_on(self):
        self.ctl("--to", "0", "--image-view-on")

    def menu_status(self, dest):
        self.ctl("--to", str(dest), "--menu-status", "menu-state=activated")

    def power_status(self, dest):
        self.ctl("--to", str(dest), "--report-power-status", "pwr-state=on")

    def tv_standby(self):
        self.ctl("--to", "0", "--standby")

    def close(self):
        if self.fd is not None:
            os.close(self.fd)


class LibcecBackend:
    """USB-Adapter ueber cec-client; libCEC beantwortet Protokollanfragen selbst."""
    name = "libcec"
    kernel_rc = False

    def __init__(self, cfg):
        self.cfg = cfg
        self.proc = None
        self.pending = []
        self.ready = False
        self.started = 0.0
        self.pa, self.pa_text = phys_addr(cfg.get("hdmi_port", 2))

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

    def open(self):
        cmd = self.command_line()
        log("starte " + " ".join(shlex.quote(c) for c in cmd))
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, bufsize=1)
        self.started = time.monotonic()

    def fileno(self):
        return self.proc.stdout.fileno()

    def send(self, *commands):
        if not self.ready:
            self.pending += list(commands)
            return
        for c in commands:
            self.proc.stdin.write(c + "\n")
            self.proc.stdin.flush()

    def poll(self):
        if self.proc and self.proc.poll() is not None:
            raise RuntimeError("cec-client beendet (Code %s)" % self.proc.returncode)
        if not self.ready and time.monotonic() - self.started > 6:
            self._ready()

    def _ready(self):
        self.ready = True
        pending, self.pending = self.pending, []
        self.send(*pending)

    def read(self):
        line = self.proc.stdout.readline()
        if not line:
            return []
        if not self.ready and ("waiting for input" in line or "CEC client registered" in line):
            self._ready()
        msg = parse_traffic(line)
        return [msg] if msg else []

    def active_source(self):
        self.send("as")

    def image_view_on(self):
        self.send("on 0")

    def menu_status(self, dest):
        pass   # libCEC antwortet selbst

    def power_status(self, dest):
        pass

    def tv_standby(self):
        self.send("standby 0")

    def close(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()


# --------------------------------------------------------------------------------------------
# Protokoll-Logik (backend-unabhaengig, testbar)
# --------------------------------------------------------------------------------------------
class Bridge:
    def __init__(self, cfg, keyboard=None, runner=subprocess.run, backend=None):
        self.cfg = cfg
        self.keyboard = keyboard
        self.runner = runner
        self.backend = backend
        self.pressed = None
        self.pressed_at = 0.0
        self.active = False
        self.timeout = int(cfg.get("release_timeout_ms", 550)) / 1000.0

    @property
    def pa(self):
        return self.backend.pa if self.backend else phys_addr(self.cfg.get("hdmi_port", 2))[0]

    def inject(self):
        mode = self.cfg.get("inject_keys", "auto").strip().lower()
        if mode == "auto":
            return not (self.backend and self.backend.kernel_rc)
        return truthy(mode)

    # --- Tasten ---
    def _release(self):
        if self.pressed is not None and self.keyboard and self.inject():
            self.keyboard.emit(self.pressed, 0)
        self.pressed = None

    def key_pressed(self, cec_code, now=None):
        now = time.monotonic() if now is None else now
        name = self.cfg["keymap"].get(cec_code)
        if not name:
            return None
        code = KEY[name]
        if self.keyboard and self.inject():
            if self.pressed == code:
                self.keyboard.emit(code, 2)
            else:
                if self.pressed is not None:
                    self.keyboard.emit(self.pressed, 0)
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

    # --- Nachrichten ---
    def become_active(self):
        self.active = True
        if self.backend:
            self.backend.active_source()

    def handle_message(self, initiator, dest, data, now=None):
        if not data:
            return None
        op, args = data[0], data[1:]
        pa_arg = (args[0] << 8 | args[1]) if len(args) >= 2 else None
        if op == OP_PRESSED and args:
            if not self.active:
                self.active = True   # TV schickt Tasten -> wir sind offensichtlich die Quelle
            return ("key", self.key_pressed(args[0], now))
        if op == OP_RELEASED:
            self.key_released()
            return ("release", None)
        if op == OP_STANDBY and initiator == 0:
            self.key_released()
            self.active = False
            return ("standby", self.on_tv_standby())
        if op == OP_SET_STREAM_PATH and pa_arg == self.pa:
            self.become_active()
            return ("active", "set_stream_path")
        if op == OP_ROUTING_CHANGE and len(args) >= 4:
            new = args[2] << 8 | args[3]
            if new == self.pa:
                self.become_active()
                return ("active", "routing_change")
            self.active = False
            return ("inactive", "routing_change")
        if op == OP_ROUTING_INFO and pa_arg == self.pa:
            self.become_active()
            return ("active", "routing_info")
        if op == OP_REQUEST_ACTIVE and self.active:
            self.become_active()
            return ("active", "request_active_source")
        if op == OP_ACTIVE_SOURCE and pa_arg is not None and pa_arg != self.pa:
            self.active = False
            return ("inactive", "other_source")
        if op == OP_MENU_REQUEST and dest != 15:
            if self.backend:
                self.backend.menu_status(initiator)
            return ("menu_status", initiator)
        if op == OP_GIVE_POWER and dest != 15:
            if self.backend:
                self.backend.power_status(initiator)
            return ("power_status", initiator)
        return None

    def on_tv_standby(self):
        action = self.cfg.get("on_tv_standby", "suspend").strip()
        if action not in ("suspend", "poweroff", "suspend-then-hibernate", "hibernate"):
            log("TV-Standby empfangen, keine Aktion")
            return "none"
        log("TV-Standby empfangen -> systemctl " + action)
        self.runner(["systemctl", action], check=False)
        return action

    def wake_tv(self):
        log("wecke TV und melde PC als aktive Quelle")
        if self.backend:
            if isinstance(self.backend, KernelBackend):
                try:
                    self.backend.ensure_registered()   # nach dem Aufwachen ist die Anmeldung oft weg
                except OSError as exc:
                    log("Anmeldung fehlgeschlagen: %s" % exc)
            self.backend.image_view_on()
        self.become_active()

    def sleep_tv(self):
        if truthy(self.cfg.get("tv_standby_on_sleep", "no")) and self.backend:
            log("PC geht schlafen -> TV Standby")
            self.backend.tv_standby()

    # --- Hauptschleife ---
    def run(self):
        signal.signal(signal.SIGUSR1, lambda *_: self.wake_tv())
        signal.signal(signal.SIGUSR2, lambda *_: self.sleep_tv())
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
        self.backend.open()
        if truthy(self.cfg.get("wake_tv_on_start", "yes")):
            self.wake_tv()
        last_check = time.monotonic()
        try:
            while True:
                r, _, _ = select.select([self.backend.fileno()], [], [], 0.1)
                self.tick()
                if hasattr(self.backend, "poll"):
                    self.backend.poll()
                if isinstance(self.backend, KernelBackend) and time.monotonic() - last_check > 30:
                    last_check = time.monotonic()
                    if self.backend.state()["la_mask"] == 0:
                        log("Anmeldung verloren - neu anmelden")
                        self.backend.ensure_registered()
                if not r:
                    continue
                for initiator, dest, data in self.backend.read():
                    result = self.handle_message(initiator, dest, data)
                    if result and result[0] != "release":
                        log("%s %s" % result)
        finally:
            self._release()
            self.backend.close()


EXIT_NO_HARDWARE = 3   # sense-cec-bridge.service: RestartPreventExitStatus=3


class NoCecHardware(RuntimeError):
    pass


def libcec_adapters(cfg, runner=subprocess.run):
    """Anzahl der von libCEC gefundenen Adapter (cec-client -l)."""
    try:
        out = runner([cfg.get("cec_client", "cec-client"), "-l"], capture_output=True, text=True,
                     timeout=20, check=False).stdout or ""
    except (OSError, subprocess.SubprocessError):
        return 0
    if re.search(r"Found devices:\s*NONE", out, re.I):
        return 0
    m = re.search(r"Found devices:\s*(\d+)", out, re.I)
    return int(m.group(1)) if m else len(re.findall(r"^device:", out, re.I | re.M))


def make_backend(cfg, runner=subprocess.run):
    choice = cfg.get("backend", "auto").strip().lower()
    if choice == "kernel" or (choice == "auto" and glob.glob("/dev/cec[0-9]*")):
        return KernelBackend(cfg)
    if choice == "auto" and not str(cfg.get("adapter", "")).strip() and libcec_adapters(cfg, runner) == 0:
        raise NoCecHardware("keine CEC-Hardware: kein /dev/cec* und libCEC findet keinen Adapter")
    return LibcecBackend(cfg)


def main():
    cfg = load_config()
    try:
        backend = make_backend(cfg)
    except NoCecHardware as exc:
        log(str(exc))
        log("Die Grafikkarten-HDMI-Ausgaenge (AMD/NVIDIA) haben kein CEC. Abhilfe: USB-CEC-Adapter "
            "(z. B. Pulse-Eight) oder Geraet mit eingebautem CEC. Dienst beendet sich (kein Neustart).")
        sys.exit(EXIT_NO_HARDWARE)
    log("Backend: " + backend.name)
    keyboard = VirtualKeyboard(cfg.get("osd_name", "Bazzite PC") + " CEC", [KEY[k] for k in cfg["keymap"].values()])
    try:
        Bridge(cfg, keyboard, backend=backend).run()
    finally:
        keyboard.close()


if __name__ == "__main__":
    main()
