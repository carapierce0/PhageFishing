"""Run lifecycle: start the pipeline, follow its progress, keep the results.

One run = one directory under runs/, holding the uploaded genome, the four
pipeline artifacts, the full log and a state.json. Nothing is kept only in
memory, so a finished run survives a server restart.

Progress comes from parsing the pipeline's own stdout. run_pipeline.py prints
`[1] Host profiling`, `[2] ...` as it enters each block and `  [skip] ...` on
stderr when an optional tool is missing, which is enough to drive the rail
without touching the pipeline itself.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterator

from . import artifacts, config

# The pipeline's blocks, in run order. `step` is the number it prints.
STAGES: list[dict[str, str | int]] = [
    {"id": "host-profile", "step": 1, "label": "Host profile",
     "blurb": "K and O locus, CDS calling, defence systems, database strain match"},
    {"id": "scoring", "step": 2, "label": "Phage scoring",
     "blurb": "Tier 2a / 2b measured, tier 3 predicted, per pair"},
    {"id": "cocktails", "step": 3, "label": "Cocktails",
     "blurb": "Ranked 1-3 phage combinations"},
    {"id": "report", "step": 4, "label": "Report",
     "blurb": "Evidence and flags behind every pick"},
]

STEP_RE = re.compile(r"^\[(\d+)\]\s+(.*)$")
SKIP_RE = re.compile(r"^\s*\[skip\]\s+(.*)$")
# "ModuleNotFoundError: No module named 'torch'" and friends.
EXC_RE = re.compile(r"^[A-Za-z_][\w.]*(Error|Exception|Exit)\b.*:")


@dataclass
class Run:
    id: str
    isolate_id: str
    status: str = "queued"          # queued | running | done | failed
    stages: list[dict[str, Any]] = field(default_factory=list)
    log: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    error: str | None = None
    exit_code: int | None = None
    min_score: float = 40.0
    top: int = 5
    demo: bool = False
    started_at: float = field(default_factory=time.time)
    finished_at: float | None = None

    def public(self, *, with_log: bool = True) -> dict[str, Any]:
        d = {
            "runId": self.id,
            "isolateId": self.isolate_id,
            "status": self.status,
            "stages": self.stages,
            "warnings": self.warnings,
            "error": self.error,
            "exitCode": self.exit_code,
            "minScore": self.min_score,
            "top": self.top,
            "demo": self.demo,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
        }
        if with_log:
            d["log"] = self.log
        return d


def _fresh_stages() -> list[dict[str, Any]]:
    return [{**s, "state": "pending", "startedAt": None, "finishedAt": None,
             "detail": None} for s in STAGES]


class RunStore:
    """Holds every run of this server process, and runs them one at a time.

    Serialised on purpose: the pipeline is CPU-bound and a school laptop does
    not get faster by running two isolates at once.
    """

    def __init__(self, root: Path | None = None, python: str | None = None):
        self.root = root or config.runs_dir()
        self.python = python or config.python_executable()
        self._runs: dict[str, Run] = {}
        self._events: dict[str, list[dict[str, Any]]] = {}
        self._cv = threading.Condition()
        self._lock = threading.Lock()   # one pipeline at a time
        self._recover()

    def _recover(self) -> None:
        """A run marked running on disk belongs to a process that is gone.

        Nothing survives a server restart mid-run: the thread reading the
        pipeline's stdout went with the old process. Say so, rather than
        leaving a run that spins forever.
        """
        for state in sorted(self.root.glob("*/state.json")):
            try:
                d = json.loads(state.read_text())
            except (OSError, ValueError):
                continue
            if d.get("status") not in ("queued", "running"):
                continue
            run = self._load(state.parent.name)
            if run:
                self._fail(run, "the server restarted while this run was going; start it again")

    # -- paths ------------------------------------------------------------
    def dir(self, run_id: str) -> Path:
        return self.root / run_id

    def get(self, run_id: str) -> Run | None:
        run = self._runs.get(run_id)
        if run is None:
            run = self._load(run_id)
        return run

    def _load(self, run_id: str) -> Run | None:
        state = self.dir(run_id) / "state.json"
        if not state.is_file():
            return None
        d = json.loads(state.read_text())
        run = Run(id=d["runId"], isolate_id=d["isolateId"], status=d["status"],
                  stages=d["stages"], log=d.get("log", []),
                  warnings=d.get("warnings", []), error=d.get("error"),
                  exit_code=d.get("exitCode"), min_score=d.get("minScore", 40.0),
                  top=d.get("top", 5), demo=d.get("demo", False),
                  started_at=d.get("startedAt", 0.0), finished_at=d.get("finishedAt"))
        self._runs[run_id] = run
        return run

    def list(self) -> list[dict[str, Any]]:
        seen: dict[str, Run] = dict(self._runs)
        for d in sorted(self.root.glob("*/state.json")):
            rid = d.parent.name
            if rid not in seen:
                r = self._load(rid)
                if r:
                    seen[rid] = r
        runs = sorted(seen.values(), key=lambda r: -r.started_at)
        return [r.public(with_log=False) for r in runs]

    # -- events -----------------------------------------------------------
    def _emit(self, run: Run, kind: str, **payload: Any) -> None:
        with self._cv:
            self._events.setdefault(run.id, []).append({"type": kind, **payload})
            self._save(run)
            self._cv.notify_all()

    def stream(self, run_id: str, timeout: float = 600.0) -> Iterator[dict[str, Any]]:
        """Yield events for a run, oldest first, until it finishes."""
        i = 0
        deadline = time.time() + timeout
        while True:
            with self._cv:
                events = self._events.setdefault(run_id, [])
                while i >= len(events) and time.time() < deadline:
                    run = self._runs.get(run_id)
                    if run and run.status in ("done", "failed"):
                        break
                    self._cv.wait(timeout=1.0)
                events = self._events.get(run_id, [])
                batch, i = events[i:], len(events)
            for e in batch:
                yield e
            run = self._runs.get(run_id)
            if (run and run.status in ("done", "failed") and not batch) or time.time() >= deadline:
                return

    def _save(self, run: Run) -> None:
        d = self.dir(run.id)
        d.mkdir(parents=True, exist_ok=True)
        (d / "state.json").write_text(json.dumps(run.public(), indent=1))

    # -- starting ---------------------------------------------------------
    def submit(self, genome_bytes: bytes, filename: str, isolate_id: str, *,
               min_score: float = 40.0, top: int = 5) -> Run:
        run = Run(id=uuid.uuid4().hex[:12], isolate_id=isolate_id,
                  stages=_fresh_stages(), min_score=min_score, top=top)
        d = self.dir(run.id)
        d.mkdir(parents=True, exist_ok=True)
        suffix = Path(filename).suffix or ".fasta"
        genome = d / f"genome{suffix}"
        genome.write_bytes(genome_bytes)
        self._runs[run.id] = run
        self._emit(run, "status", status="queued")
        threading.Thread(target=self._execute, args=(run, genome), daemon=True).start()
        return run

    def submit_demo(self, isolate_id: str = "KLEB11") -> Run:
        """Replay the finished KLEB11 run that ships with the pipeline.

        Lets the UI be shown on a machine without kaptive, torch or an hour to
        spare. Marked `demo: true` all the way to the front end, which says so.
        """
        run = Run(id=uuid.uuid4().hex[:12], isolate_id=isolate_id,
                  stages=_fresh_stages(), demo=True)
        d = self.dir(run.id)
        d.mkdir(parents=True, exist_ok=True)
        self._runs[run.id] = run
        missing = [a for a in config.ARTIFACTS if not (config.DEMO_OUT / a).is_file()]
        if missing:
            run.status = "failed"
            run.error = f"demo artifacts missing: {', '.join(missing)}"
            self._emit(run, "status", status="failed")
            return run
        for a in config.ARTIFACTS:
            shutil.copy(config.DEMO_OUT / a, d / a)
        now = time.time()
        for s in run.stages:
            s.update(state="done", startedAt=now, finishedAt=now,
                     detail="replayed from a stored run")
        run.status = "done"
        run.finished_at = now
        run.log = ["demo run: artifacts replayed from data_now/product/out"]
        self._emit(run, "status", status="done")
        return run

    # -- the pipeline -----------------------------------------------------
    def _command(self, run: Run, genome: Path) -> list[str]:
        return [self.python, str(config.PIPELINE), str(genome),
                "-o", str(self.dir(run.id)),
                "--strain-id", run.isolate_id,
                "--top", str(run.top),
                "--min-score", str(run.min_score)]

    def _execute(self, run: Run, genome: Path) -> None:
        with self._lock:
            run.status = "running"
            self._emit(run, "status", status="running")
            if not config.PIPELINE.is_file():
                return self._fail(run, f"pipeline not found at {config.PIPELINE}")
            try:
                self._pump(run, genome)
            except Exception as exc:                     # noqa: BLE001
                self._fail(run, f"{type(exc).__name__}: {exc}")

    def _pump(self, run: Run, genome: Path) -> None:
        proc = subprocess.Popen(
            self._command(run, genome), cwd=str(config.SCRIPTS_DIR),
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            bufsize=1, env=config.subprocess_env(self.python))
        current = -1
        assert proc.stdout is not None
        for raw in proc.stdout:
            line = raw.rstrip("\n")
            run.log.append(line)
            m = STEP_RE.match(line)
            if m:
                step = int(m.group(1))
                if current >= 0:
                    self._finish_stage(run, current, "done")
                current = next((i for i, s in enumerate(run.stages)
                                if s["step"] == step), current)
                if current >= 0:
                    run.stages[current].update(state="running", startedAt=time.time())
                    self._emit(run, "stage", stage=run.stages[current]["id"], state="running")
                continue
            m = SKIP_RE.match(line)
            if m:
                run.warnings.append(m.group(1))
                self._emit(run, "warning", message=m.group(1))
                continue
            if line.strip():
                self._emit(run, "log", line=line)
        code = proc.wait()
        run.exit_code = code
        if code == 0:
            if current >= 0:
                self._finish_stage(run, current, "done")
            run.status = "done"
            run.finished_at = time.time()
            self._emit(run, "status", status="done")
        else:
            if current >= 0:
                self._finish_stage(run, current, "failed")
            self._fail(run, self._explain(run, code))

    def _finish_stage(self, run: Run, i: int, state: str) -> None:
        run.stages[i].update(state=state, finishedAt=time.time())
        self._emit(run, "stage", stage=run.stages[i]["id"], state=state)

    def _explain(self, run: Run, code: int) -> str:
        """What actually went wrong, not just the wrapper's exit line.

        run_pipeline.py ends with "<step> failed with exit code 1", which says
        nothing. When a traceback is in the log the exception line above it is
        the real answer, so prefer that.
        """
        exc = None
        for line in reversed(run.log):
            if EXC_RE.match(line.strip()):
                exc = line.strip()
                break
        tail = next((l.strip() for l in reversed(run.log)
                     if l.strip() and not STEP_RE.match(l.strip())
                     and not l.strip().startswith("(")), "")
        if exc and exc != tail:
            return f"{tail} — {exc}" if tail else exc
        return exc or tail or f"pipeline exited with code {code}"

    def _fail(self, run: Run, message: str) -> None:
        run.status = "failed"
        run.error = message
        run.finished_at = time.time()
        for s in run.stages:
            if s["state"] in ("pending", "running"):
                s["state"] = "failed" if s["state"] == "running" else "skipped"
        self._emit(run, "status", status="failed", error=message)

    # -- results ----------------------------------------------------------
    def result(self, run: Run) -> dict[str, Any]:
        return artifacts.collect(self.dir(run.id), run.min_score)
