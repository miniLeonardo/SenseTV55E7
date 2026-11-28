"""Tests fuer die CEC-Protokoll-Logik (ohne Adapter/uinput):  python3 -m unittest test_bridge.py"""
import importlib.util
import os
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


class BridgeTest(unittest.TestCase):
    def make(self, conf=""):
        with tempfile.NamedTemporaryFile("w", suffix=".conf", delete=False) as f:
            f.write(conf)
        cfg = bridge.load_config(f.name)
        os.unlink(f.name)
        self.calls = []
        self.kb = FakeKeyboard()
        return bridge.Bridge(cfg, self.kb, runner=lambda cmd, check=False: self.calls.append(cmd))

    def test_parse_traffic(self):
        self.assertEqual(bridge.parse_traffic("TRAFFIC: [  4711]\t>> 04:44:01"), (0, 4, [0x44, 0x01]))
        self.assertEqual(bridge.parse_traffic("TRAFFIC: [  4711]\t>> 0f:36"), (0, 15, [0x36]))
        self.assertIsNone(bridge.parse_traffic("TRAFFIC: [  4711]\t<< 40:04"))   # ausgehend

    def test_key_press_repeat_release(self):
        b = self.make()
        up = bridge.KEY["KEY_UP"]
        self.assertEqual(b.handle_line(">> 04:44:01", now=0.0), ("key", "KEY_UP"))
        b.handle_line(">> 04:44:01", now=0.2)          # gehalten -> Wiederholung
        b.handle_line(">> 04:45", now=0.3)
        self.assertEqual(self.kb.events, [(up, 1), (up, 2), (up, 0)])

    def test_release_timeout_and_key_switch(self):
        b = self.make()
        b.handle_line(">> 04:44:00", now=0.0)          # OK
        b.handle_line(">> 04:44:0d", now=0.1)          # Zurueck -> OK loslassen
        b.tick(now=1.0)                                # kein Release vom TV -> Timeout
        enter, esc = bridge.KEY["KEY_ENTER"], bridge.KEY["KEY_ESC"]
        self.assertEqual(self.kb.events, [(enter, 1), (enter, 0), (esc, 1), (esc, 0)])

    def test_standby_from_tv_runs_configured_action(self):
        b = self.make("[bridge]\non_tv_standby = poweroff\n")
        self.assertEqual(b.handle_line(">> 0f:36"), ("standby", "poweroff"))
        self.assertEqual(self.calls, [["systemctl", "poweroff"]])
        b2 = self.make("[bridge]\non_tv_standby = none\n")
        self.assertEqual(b2.handle_line(">> 0f:36"), ("standby", "none"))
        self.assertEqual(self.calls, [])
        self.assertIsNone(b2.handle_line(">> 4f:36"))  # Standby von anderem Geraet ignorieren

    def test_key_overrides(self):
        b = self.make("[keys]\nred = KEY_F5\nblue = none\n")
        self.assertEqual(b.handle_line(">> 04:44:72"), ("key", "KEY_F5"))
        self.assertEqual(b.handle_line(">> 04:44:71"), ("key", None))

    def test_command_line_and_wake(self):
        b = self.make("[bridge]\nhdmi_port = 2\nadapter = /dev/ttyACM0\n")
        self.assertEqual(b.command_line(), ["cec-client", "-t", "p", "-d", "8", "-o", "Bazzite PC",
                                            "-p", "2", "-b", "0", "/dev/ttyACM0"])
        b.wake_tv()
        self.assertEqual(b.pending, ["on 0", "as"])


if __name__ == "__main__":
    unittest.main()
