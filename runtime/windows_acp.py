"""ACP v1 stdio adapter for the pinned native Windows build of Freehand.

The local Agent Host starts one process per turn. Freehand owns the model, PowerShell
tools, cancellation, project trust and session history.
"""
import json
import os
import re
import sys
import threading
import uuid
from pathlib import Path

from freehand import control, modelmetadata, session
from freehand.runtime import auth, copilot


class Chat:
    def __init__(self, output=None):
        self.controller = None
        self.account = None
        self.output = output if output is not None else sys.stdout.buffer
        self.prompt_id = None
        self.output_lock = threading.Lock()
        self.tool_id = None
        self.outcome = None
        self.result_sources = {}

    def write(self, **fields):
        data = json.dumps({"jsonrpc": "2.0", **fields}, ensure_ascii=False)
        with self.output_lock:
            self.output.write(data.encode("utf-8") + b"\n")
            self.output.flush()

    def update(self, update_type, **fields):
        self.write(method="session/update", params={
            "sessionId": self.controller.dir.name, "update": {"sessionUpdate": update_type, **fields}
        })

    def completed_result(self, idle):
        # Freehand's state is cumulative. The trace slice contains only this prompt's model responses.
        result = {"session": str(self.controller.dir), "turnEnd": self.outcome, "idle": idle,
                  "sessionTotals": dict(self.controller.agent.meta), "modelResponses": []}
        result["modelCalls"] = []
        for key, (path, offset, kind) in self.result_sources.items():
            try:
                with path.open("rb") as stream:
                    stream.seek(offset)
                    for line in stream:
                        row = json.loads(line)
                        if row.get("kind") == kind:
                            result[key].append(row)
            except FileNotFoundError:
                pass
            except (ValueError, OSError) as exc:
                result.setdefault("readErrors", {})[key] = str(exc)
        return result

    def event(self, event):
        kind = event["type"]
        if self.prompt_id is None:
            return
        if kind in ("text", "reasoning"):
            update = "agent_message_chunk" if kind == "text" else "agent_thought_chunk"
            self.update(update, content={"type": "text", "text": event["delta"]})
        elif kind == "tool_start":
            self.tool_id = uuid.uuid4().hex
            args = event["args"]
            title = args.get("description") or args.get("command") or event["name"]
            self.update("tool_call", toolCallId=self.tool_id, title=title, kind="execute",
                        status="in_progress", rawInput=args)
        elif kind == "tool_end" and self.tool_id:
            self.update("tool_call_update", toolCallId=self.tool_id,
                        status="completed" if event["ok"] else "failed",
                        content=[{"type": "content", "content": {"type": "text", "text": event["output"]}}])
            self.tool_id = None
        elif kind == "turn_end":
            self.outcome = event
            if event.get("status") not in ("replied", "interrupted", "error") and event.get("summary"):
                self.update("agent_message_chunk", content={"type": "text", "text": event["summary"]})
        elif kind == "idle":
            request_id, self.prompt_id = self.prompt_id, None
            outcome = self.outcome or {}
            status = outcome.get("status")
            reasons = {"replied": "end_turn", "done": "end_turn", "interrupted": "cancelled",
                       "stopped_refusal": "refusal", "stopped_max_turns": "max_turn_requests",
                       "context_full": "max_tokens"}
            metadata = {"fhcode/result": self.completed_result(event)}
            if status in reasons:
                self.write(id=request_id, result={"stopReason": reasons[status], "_meta": metadata})
            else:
                self.write(id=request_id, error={"code": -32603, "data": metadata, "message":
                           outcome.get("summary") or event.get("problem") or f"Freehand stopped ({status})."})

    def attach(self, method, params):
        if self.controller:
            raise ValueError("An adapter process serves one chat.")
        cwd = Path(params["cwd"])
        if not cwd.is_absolute() or not cwd.is_dir():
            raise ValueError("Select an existing absolute Windows project folder.")
        if params.get("mcpServers") or params.get("additionalDirectories"):
            raise ValueError("This adapter supports one workspace folder and no client MCP servers.")
        cwd = cwd.resolve()
        account = params.get("_meta", {}).get("fhcode/account", "copilot")
        if account == "copilot":
            overrides = {"provider": "copilot"}
        elif account == "chatgpt":
            overrides = {"provider": "openai-responses", "api_base": auth.RESOURCE, "auth": "chatgpt",
                         "model": session.DEFAULT_MODEL}
        else:
            raise ValueError("Unknown FHCode account type.")
        selected_model = params.get("_meta", {}).get("fhcode/model")
        if selected_model is not None:
            if not isinstance(selected_model, str) or not selected_model.strip():
                raise ValueError("Invalid model ID.")
            overrides["model"] = (session.DEFAULT_MODELS[overrides["provider"]]
                                  if selected_model == "auto" else selected_model)
        if method == "session/new":
            directory = session.create(cwd, interactive=True, overrides=overrides)
        else:
            sid = params["sessionId"]
            if not re.fullmatch(r"[0-9]{8}-[0-9]{6}-[0-9a-f]{6}", sid):
                raise ValueError("Invalid Freehand session ID.")
            directory = session.sessions_dir() / sid
            info = session.info(directory)
            if not info or Path(info["cwd"]).resolve() != cwd:
                raise ValueError("Saved session does not belong to this workspace.")
            config = json.loads((directory / "config.json").read_text(encoding="utf-8"))
            if config["provider"] != overrides["provider"]:
                raise ValueError("Saved session uses another provider.")
            if account == "chatgpt" and (config.get("auth") != "chatgpt" or config.get("api_base") != auth.RESOURCE):
                raise ValueError("Saved session does not use the ChatGPT plan endpoint.")
            if selected_model is not None and config.get("model") != overrides["model"]:
                model = overrides["model"]
                config.update(session.model_changes(config, model), model=model)
                session._atomic_write_json(directory / "config.json", config)
        options = params.get("_meta", {}).get("fhcode/options")
        if options is not None:
            effort = options.get("reasoning_effort")
            progress = options.get("progress_updates")
            compact = options.get("compaction_enabled")
            if effort not in modelmetadata.LEVELS or type(progress) is not bool or type(compact) is not bool:
                raise ValueError("Invalid Freehand session options.")
            config_path = directory / "config.json"
            config = json.loads(config_path.read_text(encoding="utf-8"))
            config.update(reasoning_effort=session.fit_effort(effort, session.model_efforts(config)),
                          progress_updates=progress,
                          compaction={**(config.get("compaction") or {}), "enabled": compact})
            session._atomic_write_json(config_path, config)
        self.account = account
        self.controller = control.Controller(directory, cwd)
        self.controller.listeners.append(self.event)
        # The local provider stores and replays its own visible transcript. Loading the
        # controller restores the matching model context on the Freehand side.
        return {"sessionId": directory.name} if method == "session/new" else {}

    def dispatch(self, msg):
        method, args, rid = msg.get("method"), msg.get("params", {}), msg.get("id")
        if method == "initialize":
            result = {"protocolVersion": 1, "agentInfo": {"name": "freehand", "title": "FreeHands", "version": "1"},
                      "agentCapabilities": {"loadSession": True}, "authMethods": []}
        elif method == "fhcode/models":
            if args["account"] == "copilot":
                rows = copilot.invoke("models")["models"]
                result = [{**row, "efforts": session.model_efforts({"provider": "copilot"}, row["slug"])}
                          for row in rows]
            elif args["account"] == "chatgpt":
                store = auth.Store()
                rows = auth.list_models(store.access_token()) if store.has_login() else []
                config = {"provider": "openai-responses", "api_base": auth.RESOURCE}
                result = [{"slug": "auto", "name": "Auto", "efforts": session.model_efforts(config, session.DEFAULT_MODEL)}]
                result.extend({**row, "efforts": session.model_efforts(config, row["slug"])}
                              for row in rows if row["slug"] != "auto")
            else:
                raise ValueError("Unknown FHCode account type.")
        elif method in ("session/new", "session/load"):
            result = self.attach(method, args)
        elif method in ("session/prompt", "session/cancel"):
            if not self.controller or args.get("sessionId") != self.controller.dir.name:
                raise ValueError("Unknown session.")
            if method == "session/cancel":
                self.controller.interrupt()
                return
            if self.prompt_id is not None:
                raise ValueError("A prompt is already running.")
            if self.account == "chatgpt" and not auth.Store().has_login():
                raise ValueError("Open FHCode アカウント from Start (FHCode.exe --accounts), choose ChatGPT and grant plan access, then resend your message.")
            parts = []
            for block in args["prompt"]:
                if block["type"] == "text":
                    parts.append(block["text"])
                elif block["type"] == "resource_link":
                    parts.append(block["uri"])
                else:
                    raise ValueError("This Windows adapter accepts text and file references.")
            agent = self.controller.agent
            self.result_sources.clear()
            for key, path, kind in [("modelResponses", agent.trace.requests, "response"),
                                    ("modelCalls", agent.log_dir / "journal.jsonl", "model_call")]:
                try:
                    offset = path.stat().st_size
                except FileNotFoundError:
                    offset = 0
                except OSError:
                    continue
                self.result_sources[key] = (path, offset, kind)
            self.prompt_id, self.outcome = rid, None
            try:
                self.controller.send("\n".join(parts))
            except Exception:
                self.prompt_id = None
                raise
            return  # The idle event completes this request, allowing cancellation meanwhile.
        else:
            if rid is not None:
                self.write(id=rid, error={"code": -32601, "message": f"Unsupported method: {method}"})
            return
        if rid is not None:
            self.write(id=rid, result=result)

    def run(self, incoming):
        try:
            while raw := incoming.readline(16 * 1024 * 1024 + 1):
                if len(raw) > 16 * 1024 * 1024:
                    raise ValueError("ACP frame too large.")
                try:
                    msg = json.loads(raw)
                except (UnicodeError, ValueError):
                    self.write(id=None, error={"code": -32700, "message": "Invalid JSON."})
                    continue
                if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
                    self.write(id=None, error={"code": -32600, "message": "Invalid request."})
                    continue
                if "id" not in msg and msg.get("method") != "session/cancel":
                    continue
                try:
                    self.dispatch(msg)
                except Exception as exc:
                    if msg.get("id") is not None:
                        self.write(id=msg["id"], error={"code": -32603, "message": str(exc)})
        finally:
            if self.controller:
                self.controller.closed = True
                self.controller.interrupt()
                if self.controller.worker:
                    self.controller.worker.join(timeout=5)


def serve_stdio():
    # ACP owns these two pipes. Native child processes (including Git) must
    # neither read requests nor keep a copy of the protocol streams open.
    import ctypes
    import msvcrt
    from ctypes import wintypes

    set_std_handle = ctypes.WinDLL("kernel32", use_last_error=True).SetStdHandle
    set_std_handle.argtypes = (wintypes.DWORD, wintypes.HANDLE)
    set_std_handle.restype = wintypes.BOOL
    with os.fdopen(os.dup(0), "rb") as incoming, os.fdopen(os.dup(1), "wb") as outgoing:
        with open(os.devnull, "r+b") as devnull:
            for fd, standard_handle in ((0, -10), (1, -11)):
                os.dup2(devnull.fileno(), fd)
                if not set_std_handle(standard_handle, msvcrt.get_osfhandle(fd)):
                    raise ctypes.WinError(ctypes.get_last_error())
        Chat(outgoing).run(incoming)


if __name__ == "__main__":
    serve_stdio()
