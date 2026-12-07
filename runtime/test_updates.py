"""Exercise update selection without touching the installed runtime or signing in."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import update_runtime as updater


class RuntimeUpdates(unittest.TestCase):
    def test_update_activation_failure_and_offline(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp)
            pointer = runtime / "active-runtime.txt"
            with patch.object(updater, "latest_release", return_value=("0.2.0", {})), \
                    patch.object(updater, "stage") as install:
                updater.check(runtime, "0.1.3")
                chosen = pointer.read_text()
                self.assertTrue((runtime / chosen).is_dir())
                install.assert_called_once()
                updater.check(runtime, "0.1.3", force=True)
                install.assert_called_once()
            with patch.object(updater, "latest_release", return_value=("0.3.0", {})), \
                    patch.object(updater, "stage", side_effect=RuntimeError("incompatible")):
                with self.assertRaises(RuntimeError):
                    updater.check(runtime, "0.1.3", force=True)
            self.assertEqual(pointer.read_text(), chosen)
            self.assertEqual(list((runtime / "versions").iterdir()), [runtime / chosen])
            with patch.object(updater, "latest_release", side_effect=OSError("offline")) as fetch:
                updater.check(runtime, "0.1.3")
                fetch.assert_not_called()
                with self.assertRaises(OSError):
                    updater.check(runtime, "0.1.3", force=True)
            self.assertEqual(pointer.read_text(), chosen)
