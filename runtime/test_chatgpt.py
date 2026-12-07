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

    def test_result_preserves_complete_events_raw_usage_and_totals(self):
        for account, status in [("copilot", "replied"), ("chatgpt", "error"), ("copilot", "interrupted")]:
            with self.subTest(account=account, status=status):
                output = io.BytesIO()
                chat = Chat(output)
                sid = chat.attach("session/new", {"cwd": str(self.project), "_meta": {"fhcode/account": account}})["sessionId"]
                trace = chat.controller.agent.trace.requests
                trace.parent.mkdir(parents=True, exist_ok=True)
                trace.write_text('{"kind":"response","usage":{"old":true}}\n', encoding="utf-8")
                with patch.object(chat.controller, "send"), patch.object(auth.Store, "has_login", return_value=True):
                    chat.dispatch({"id": 9, "method": "session/prompt", "params": {"sessionId": sid, "prompt": []}})
                usage = {"input_tokens": 0, "output_tokens": 4, "extra": {"new": None}}
                with trace.open("a", encoding="utf-8") as stream:
                    stream.write(json.dumps({"n": 2, "kind": "response", "ok": True, "usage": usage}) + "\n")
                call = {"kind":"model_call","request":2,"model":"actual-model","cost_usd":None}
                with (chat.controller.agent.log_dir / "journal.jsonl").open("a", encoding="utf-8") as journal:
                    journal.write(json.dumps(call) + "\n")
                end = {"type":"turn_end","status":status,"summary":"finish","new_field":False}
                idle = {"type":"idle","state":{"model":"m","more":[0, None]},"seq":11}
                chat.event(end)
                chat.event(idle)
                frame = json.loads(output.getvalue().splitlines()[-1])
                payload = (frame["error"]["data"] if status == "error" else frame["result"]["_meta"])["fhcode/result"]
                self.assertEqual((payload["turnEnd"], payload["idle"]), (end, idle))
                self.assertIn(call, payload["modelCalls"])
                self.assertEqual([r["usage"] for r in payload["modelResponses"]], [usage])
                self.assertEqual(payload["sessionTotals"]["input_tokens"], chat.controller.agent.meta["input_tokens"])

    def test_chatgpt_is_plan_only_on_create_and_resume(self):
        chat = Chat(io.BytesIO())
        sid = chat.attach("session/new", self.params)["sessionId"]
        saved = json.loads((session.sessions_dir() / sid / "config.json").read_text(encoding="utf-8"))
        self.assertEqual((saved["provider"], saved["auth"], saved["api_base"]),
                         ("openai-responses", "chatgpt", auth.RESOURCE))
        self.assertTrue(plan_signs(saved))
        loaded = Chat(io.BytesIO())
        loaded.attach("session/load", {**self.params, "sessionId": sid})
        with self.assertRaisesRegex(ValueError, "FHCode[.]exe"):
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

    def test_model_switch_is_local_to_the_chat_and_survives_reload(self):
        for account, automatic in [("copilot", "auto"), ("chatgpt", session.DEFAULT_MODEL)]:
            with self.subTest(account=account):
                meta = {"fhcode/account": account, "fhcode/model": "model-a"}
                params = {"cwd": str(self.project), "_meta": meta}
                first = Chat()
                params["sessionId"] = first.attach("session/new", params)["sessionId"]
                self.assertEqual(first.controller.agent.cfg["model"], "model-a")
                for choice, expected in [("model-b", "model-b"), ("auto", automatic)]:
                    meta["fhcode/model"] = choice
                    loaded = Chat()
                    loaded.attach("session/load", params)
                    self.assertEqual(loaded.controller.agent.cfg["model"], expected)

    def test_model_catalog_uses_only_the_selected_subscription(self):
        from freehand.runtime import copilot
        rows = [{"slug": "model-a", "name": "Model A"}]
        for account in ["copilot", "chatgpt"]:
            with self.subTest(account=account), patch.object(copilot, "invoke", return_value={"models": rows}) as sdk, \
                    patch.object(auth, "Store") as store, patch.object(auth, "list_models", return_value=rows) as listing:
                output = io.BytesIO()
                store.return_value.has_login.return_value = True
                Chat(output).dispatch({"method": "fhcode/models", "id": 1, "params": {"account": account}})
                named = [row for row in json.loads(output.getvalue())["result"] if row["slug"] != "auto"]
                self.assertEqual([(row["slug"], row["name"]) for row in named], [("model-a", "Model A")])
                self.assertEqual(sdk.called, account == "copilot")
                self.assertEqual(listing.called, account == "chatgpt")

    def test_chatgpt_catalog_exposes_freehand_efforts_for_each_model(self):
        with patch.object(auth, "Store"), patch.object(auth, "list_models", return_value=[{"slug":"model-a", "name":"A"}]), \
                patch.object(session, "model_efforts", return_value=["low", "xhigh"]):
            output = io.BytesIO()
            Chat(output).dispatch({"method":"fhcode/models", "id":1, "params":{"account":"chatgpt"}})
            rows = json.loads(output.getvalue())["result"]
            self.assertEqual(next(row for row in rows if row["slug"] == "model-a").get("efforts"), ["low","xhigh"])

    def test_picker_can_apply_xhigh_when_freehand_supports_it(self):
        self.params["_meta"]["fhcode/options"] = {"reasoning_effort":"xhigh","progress_updates":True,"compaction_enabled":False}
        with patch.object(session, "model_efforts", return_value=["high","xhigh"]):
            chat = Chat()
            chat.attach("session/new", self.params)
            self.assertEqual(chat.controller.agent.cfg["reasoning_effort"], "xhigh")

    def test_agent_window_options_are_applied_on_each_turn(self):
        settings = {"reasoning_effort":"low", "progress_updates": False, "compaction_enabled": True}
        self.params["_meta"]["fhcode/options"] = settings
        chat = Chat()
        self.params["sessionId"] = chat.attach("session/new", self.params)["sessionId"]
        self.assertEqual(chat.controller.agent.cfg["reasoning_effort"], "low")
        self.assertFalse(chat.controller.agent.cfg["progress_updates"])
        self.assertTrue(chat.controller.agent.cfg["compaction"]["enabled"])
        settings.update(progress_updates=True, compaction_enabled=False)
        loaded = Chat()
        loaded.attach("session/load", self.params)
        self.assertTrue(loaded.controller.agent.cfg["progress_updates"])
        self.assertFalse(loaded.controller.agent.cfg["compaction"]["enabled"])

    @unittest.skipUnless(os.name == "nt", "FHCode uses the Windows shell")
    def test_runtime_can_execute_native_powershell(self):
        from freehand import inputs
        status, output = inputs.run_shell("Write-Output FHCODE_SHELL_OK", self.project)
        self.assertEqual(status, 0, output)
        self.assertEqual(output.strip(), "FHCODE_SHELL_OK")

    def test_login_requires_plan_grant(self):
        with patch.object(auth, "login", return_value=({"plan_usage": False}, True)):
            with self.assertRaisesRegex(auth.AuthError, "not granted"):
                chatgpt_login.main()


if __name__ == "__main__":
    unittest.main()
