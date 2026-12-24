import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestMacTools(unittest.TestCase):
    def test_js_tools(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node is not installed")
        res = subprocess.run(
            [node, str(ROOT / "tests" / "test_mac_tools.js")],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        self.assertEqual(res.returncode, 0, msg=f"STDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}")


if __name__ == "__main__":
    unittest.main()
