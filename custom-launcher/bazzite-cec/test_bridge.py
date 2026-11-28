"""Tests fuer die CEC-Protokoll-Logik (ohne Adapter/uinput):  python3 -m unittest test_bridge.py"""
import importlib.util
import os
import struct
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("bridge", os.path.join(HERE, "sense-cec-bridge.py"))
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class FakeKeyboard:
    def __init__(self):
        self.events = []

    def emit(self, code, value):
        self.events.append((code, value))


class FakeBackend:
    def __init__(self, kernel_rc=False, port=2):
        self.kernel_rc = kernel_rc
        self.pa, self.pa_text = bridge.phys_addr(port)
        self.sent = []

    def active_source(self):
        self.sent.append("active_source")

    def image_view_on(self):
        self.sent.append("image_view_on")

    def menu_status(self, dest):
        self.sent.append(("menu_status", dest))

    def power_status(self, dest):
        self.sent.append(("power_status", dest))

    def tv_standby(self):
        self.sent.append("tv_standby")


class BridgeTest(unittest.TestCase):
    def make(self, conf="", kernel_rc=False):
        with tempfile.NamedTemporaryFile("w", suffix=".conf", delete=False) as f:
            f.write(conf)
        cfg = bridge.load_config(f.name)
        os.unlink(f.name)
        self.calls, self.kb, self.be = [], FakeKeyboard(), FakeBackend(kernel_rc)
        return bridge.Bridge(cfg, self.kb, runner=lambda cmd, check=False: self.calls.append(cmd), backend=self.be)

    def test_parse_traffic_and_kernel_msg(self):
        self.assertEqual(bridge.parse_traffic("TRAFFIC: [  4711]\t>> 04:44:01"), (0, 4, [0x44, 0x01]))
        self.assertIsNone(bridge.parse_traffic("TRAFFIC: [  4711]\t<< 40:04"))
        buf = bytearray(56)
        struct.pack_into("I", buf, 16, 3)
        buf[32:35] = bytes([0x04, 0x44, 0x01])
        self.assertEqual(bridge.parse_cec_msg(buf), (0, 4, [0x44, 0x01]))
        self.assertEqual(bridge.phys_addr(2), (0x2000, "2.0.0.0"))

    def test_routing_to_hdmi2_makes_pc_active_source(self):
        b = self.make()
        # TV schaltet auf HDMI2 (genau so im TV-Log: <Routing Change> 00:00 -> 20:00)
        self.assertEqual(b.handle_message(0, 15, [0x80, 0x00, 0x00, 0x20, 0x00]), ("active", "routing_change"))
        self.assertEqual(self.be.sent, ["active_source"])
        self.assertEqual(b.handle_message(0, 15, [0x86, 0x20, 0x00]), ("active", "set_stream_path"))
        self.assertEqual(b.handle_message(0, 15, [0x85]), ("active", "request_active_source"))
        # TV wechselt auf HDMI1 -> nicht mehr aktiv, Request Active Source wird ignoriert
        self.assertEqual(b.handle_message(0, 15, [0x80, 0x20, 0x00, 0x10, 0x00]), ("inactive", "routing_change"))
        self.assertIsNone(b.handle_message(0, 15, [0x85]))

    def test_menu_and_power_queries_are_answered(self):
        b = self.make()
        self.assertEqual(b.handle_message(0, 4, [0x8D, 0x02]), ("menu_status", 0))
        self.assertEqual(b.handle_message(0, 4, [0x8F]), ("power_status", 0))
        self.assertEqual(self.be.sent, [("menu_status", 0), ("power_status", 0)])

    def test_keys_injected_with_repeat_release_and_timeout(self):
        b = self.make()
        up, enter, esc = bridge.KEY["KEY_UP"], bridge.KEY["KEY_ENTER"], bridge.KEY["KEY_ESC"]
        self.assertEqual(b.handle_message(0, 4, [0x44, 0x01], now=0.0), ("key", "KEY_UP"))
        b.handle_message(0, 4, [0x44, 0x01], now=0.2)
        b.handle_message(0, 4, [0x45])
        b.handle_message(0, 4, [0x44, 0x00], now=1.0)
        b.handle_message(0, 4, [0x44, 0x0D], now=1.1)
        b.tick(now=2.0)
        self.assertEqual(self.kb.events, [(up, 1), (up, 2), (up, 0), (enter, 1), (enter, 0), (esc, 1), (esc, 0)])
        self.assertTrue(b.active)

    def test_no_double_keys_when_kernel_delivers_rc(self):
        b = self.make(kernel_rc=True)
        self.assertEqual(b.handle_message(0, 4, [0x44, 0x01], now=0.0), ("key", "KEY_UP"))
        b.tick(now=2.0)
        self.assertEqual(self.kb.events, [])
        b2 = self.make("[bridge]\ninject_keys = yes\n", kernel_rc=True)
        b2.handle_message(0, 4, [0x44, 0x01], now=0.0)
        self.assertEqual(self.kb.events, [(bridge.KEY["KEY_UP"], 1)])

    def test_standby_from_tv_runs_configured_action(self):
        b = self.make("[bridge]\non_tv_standby = poweroff\n")
        self.assertEqual(b.handle_message(0, 15, [0x36]), ("standby", "poweroff"))
        self.assertEqual(self.calls, [["systemctl", "poweroff"]])
        b2 = self.make("[bridge]\non_tv_standby = none\n")
        self.assertEqual(b2.handle_message(0, 15, [0x36]), ("standby", "none"))
        self.assertIsNone(b2.handle_message(4, 15, [0x36]))   # Standby von anderem Geraet

    def test_key_overrides_and_wake(self):
        b = self.make("[keys]\nred = KEY_F5\nblue = none\n")
        self.assertEqual(b.handle_message(0, 4, [0x44, 0x72]), ("key", "KEY_F5"))
        self.assertEqual(b.handle_message(0, 4, [0x44, 0x71]), ("key", None))
        b.wake_tv()
        self.assertEqual(self.be.sent[-2:], ["image_view_on", "active_source"])

    def test_no_cec_hardware_is_detected_instead_of_crash_loop(self):
        cfg = bridge.load_config(os.devnull)

        class Out:
            def __init__(self, text):
                self.stdout = text

        # exakt die Ausgabe von cec-client -l auf dem Bazzite-PC
        none = "libCEC version: 7.1.1, ... features: P8_USB, DRM, P8_detect, randr, Linux_kernel_API\nFound devices: NONE\n"
        self.assertEqual(bridge.libcec_adapters(cfg, runner=lambda *a, **k: Out(none)), 0)
        one = "Found devices: 1\n\ndevice:              1\ncom port:            /dev/ttyACM0\n"
        self.assertEqual(bridge.libcec_adapters(cfg, runner=lambda *a, **k: Out(one)), 1)
        orig = bridge.glob.glob
        bridge.glob.glob = lambda pattern: []
        try:
            with self.assertRaises(bridge.NoCecHardware):
                bridge.make_backend(cfg, runner=lambda *a, **k: Out(none))
            self.assertEqual(bridge.make_backend(cfg, runner=lambda *a, **k: Out(one)).name, "libcec")
        finally:
            bridge.glob.glob = orig
        self.assertEqual(bridge.EXIT_NO_HARDWARE, 3)

    def test_libcec_command_line(self):
        cfg = bridge.load_config(os.devnull)
        cfg["adapter"] = "/dev/ttyACM0"
        self.assertEqual(bridge.LibcecBackend(cfg).command_line(),
                         ["cec-client", "-t", "p", "-d", "8", "-o", "Bazzite PC", "-p", "2", "-b", "0", "/dev/ttyACM0"])


if __name__ == "__main__":
    unittest.main()
