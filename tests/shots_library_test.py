"""Run with python -B tests/shots_library_test.py (Python 3.11+)."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT / "tools" / "shots"
PNG = ROOT / "src" / "frontend" / "assets" / "logo.png"


class LibraryTest(unittest.TestCase):
    def test_refresh_shows_both_kinds_of_images_and_flags_changed_files(self):
        with TemporaryDirectory() as temp:
            home = Path(temp)
            env = dict(os.environ, HOME=temp, USERPROFILE=temp)
            repo = home / "Example"
            repo.mkdir()
            library = home / "Projects" / "Screenshots"
            shutil.copytree(SHOTS / "library", library)
            folder = library / "Reviews" / "Other" / "Wide" / "Round 2"
            folder.mkdir(parents=True)
            ordinary = folder / "A&B.png"
            shutil.copyfile(PNG, ordinary)

            def refresh():
                subprocess.run([sys.executable, "-B", library / "refresh.py"],
                               cwd=home, env=env, check=True, capture_output=True)
                return (library / "index.html").read_text(encoding="utf8")

            def shots(*args):
                subprocess.run(["node", SHOTS / "cli.mjs", *args, "--repo", repo],
                               cwd=home, env=env, check=True, capture_output=True)

            shots("capture", "--subject", "hero", "--label", "A < B", "--file", PNG)
            shots("gallery", "hero")
            page = refresh()
            self.assertIn("1 ordinary images · 1 galleries · 1 managed PNGs", page)
            self.assertIn("A&amp;B.png</a></td><td>Other</td><td>Wide / Round 2", page)
            self.assertIn("A &lt; B</a></td><td>Example</td><td>hero", page)
            self.assertIn(ordinary.as_uri(), page)

            managed = next((library / "Reviews").rglob("*--shot-*.png"))
            managed.write_bytes(b"edited")
            page = refresh()
            self.assertIn("missing or changed file", page)
            self.assertNotIn(managed.as_uri(), page)
            self.assertEqual(ordinary.read_bytes(), PNG.read_bytes())
            self.assertEqual(managed.read_bytes(), b"edited")
            self.assertFalse((home / ".canopytag").exists())


if __name__ == "__main__":
    unittest.main()
