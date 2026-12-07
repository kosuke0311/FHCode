"""Offline checks for the two subscription routes in the Windows adapter."""
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from freehand import session
from freehand.runtime import auth
from freehand.runtime.agent import plan_signs

import chatgpt_login
from windows_acp import Chat


class SubscriptionRoutes(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.project = root / "project"
        self.project.mkdir()
        self.enterContext(patch.dict(os.environ, {
            "FREEHAND_HOME": str(root / "home"),
            "OPENAI_API_KEY": "unused-test-value",
        }))
        self.params = {"cwd": str(self.project), "_meta": {"fhcode/account": "chatgpt"}}

    def test_chatgpt_is_plan_only_on_create_and_resume(self):
        chat = Chat(io.BytesIO())
        sid = chat.attach("session/new", self.params)["sessionId"]
        saved = json.loads((session.sessions_dir() / sid / "config.json").read_text(encoding="utf-8"))
        self.assertEqual((saved["provider"], saved["auth"], saved["api_base"]),
                         ("openai-responses", "chatgpt", auth.RESOURCE))
        self.assertTrue(plan_signs(saved))
        loaded = Chat(io.BytesIO())
        loaded.attach("session/load", {**self.params, "sessionId": sid})
        with self.assertRaisesRegex(ValueError, "FHCode-ChatGPT.cmd"):
            loaded.dispatch({"id": 1, "method": "session/prompt",
                             "params": {"sessionId": sid, "prompt": [{"type": "text", "text": "test"}]}})
        with self.assertRaisesRegex(ValueError, "another provider"):
            Chat().attach("session/load", {"cwd": str(self.project), "sessionId": sid})

    def test_old_copilot_sessions_keep_their_provider(self):
        legacy = {"cwd": str(self.project)}
        sid = Chat().attach("session/new", legacy)["sessionId"]
        Chat().attach("session/load", {**legacy, "sessionId": sid})
        with self.assertRaisesRegex(ValueError, "another provider"):
            Chat().attach("session/load", {**self.params, "sessionId": sid})

    def test_login_requires_plan_grant(self):
        with patch.object(auth, "login", return_value=({"plan_usage": False}, True)):
            with self.assertRaisesRegex(auth.AuthError, "not granted"):
                chatgpt_login.main()


if __name__ == "__main__":
    unittest.main()
