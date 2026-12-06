"""HTTP API for the PhageFishing UI.

    uvicorn phagefishing_server.app:app --port 8000 --reload

Routes (the front end's api/client.ts speaks exactly these):

    GET  /api/health            which tools and modules are installed
    POST /api/runs              multipart genome + isolate_id -> {runId}
    POST /api/runs/demo         replay the stored KLEB11 run, no tools needed
    GET  /api/runs              every run this server knows about
    GET  /api/runs/{id}         status + per-stage state + warnings
    GET  /api/runs/{id}/events  server-sent events: stage, log, warning, status
    GET  /api/runs/{id}/result  parsed host profile, scores, cocktails, report
    POST /api/runs/{id}/cocktails  rebuild them with safety flags excluded
    GET  /api/runs/{id}/files/{name}  a raw artifact, for download
"""
from __future__ import annotations

import json
from typing import Any, Iterator

from fastapi import FastAPI, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from . import config, formulate
from .runs import STAGES, RunStore

app = FastAPI(title="PhageFishing", version="1.0")

# The Vite dev server is a different origin; this only ever listens on
# localhost, so allowing it is not a hole.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)

store = RunStore()


@app.get("/api/health")
def health() -> dict[str, Any]:
    report = dict(config.tool_report())   # cached and shared: do not mutate it
    tools, mods = report["tools"], report["modules"]
    report["canRun"] = bool(tools["kaptive"] and mods["numpy"] and mods["pandas"])
    # torch/esm are only needed for an isolate the model has never embedded.
    report["canRunNovelIsolate"] = bool(report["canRun"] and mods["torch"] and mods["esm"])
    report["stages"] = STAGES
    return report


@app.get("/api/strains")
def strains() -> dict[str, Any]:
    """Strain ids the databases already know.

    This matters more than it looks: score_phages.py matches measured evidence
    by strain id, and tier 3 reuses a stored host vector for a strain it has
    embedded before. An isolate named something new is scored entirely by the
    model and has to be embedded, which needs torch and fair-esm. The UI says
    so while the name is being typed, instead of failing a minute into a run.
    """
    return config.known_strains()


@app.post("/api/runs")
async def create_run(
    genome: UploadFile,
    isolate_id: str = Form("isolate"),
    species: str = Form("kpsc"),
    threads: int = Form(4),
    min_score: float = Form(40.0),
    top: int = Form(5),
) -> dict[str, str]:
    data = await genome.read()
    if not data.strip():
        raise HTTPException(400, "the uploaded genome is empty")
    if not data.lstrip().startswith(b">"):
        raise HTTPException(400, "that does not look like a FASTA: no '>' header")
    run = store.submit(data, genome.filename or "genome.fasta", isolate_id,
                       min_score=min_score, top=top)
    return {"runId": run.id}


@app.post("/api/runs/demo")
def create_demo_run(isolate_id: str = Form("KLEB11")) -> dict[str, str]:
    run = store.submit_demo(isolate_id)
    return {"runId": run.id}


@app.get("/api/runs")
def list_runs() -> list[dict[str, Any]]:
    return store.list()


def _run_or_404(run_id: str):
    run = store.get(run_id)
    if run is None:
        raise HTTPException(404, f"no run {run_id}")
    return run


@app.get("/api/runs/{run_id}")
def get_run(run_id: str) -> dict[str, Any]:
    return _run_or_404(run_id).public()


@app.get("/api/runs/{run_id}/result")
def get_result(run_id: str) -> dict[str, Any]:
    run = _run_or_404(run_id)
    return {"run": run.public(with_log=False), **store.result(run)}


class ExclusionRequest(BaseModel):
    """Safety flags the clinician does not want in the cocktail."""
    exclude: list[str] = []


@app.post("/api/runs/{run_id}/cocktails")
def rebuild_cocktails(run_id: str, body: ExclusionRequest) -> dict[str, Any]:
    """Re-rank this run's cocktails from the phages that carry none of `exclude`.

    Reads the run's own scores off disk and re-runs only the formulator, so it
    costs about a second and needs none of the pipeline's external tools. The
    run's stored artifacts are left exactly as they were: this answers a
    question about the run, it does not revise it.
    """
    run = _run_or_404(run_id)
    out_dir = store.dir(run_id)
    for name in ("phage_scores.csv", "host_profile.json"):
        if not (out_dir / name).is_file():
            raise HTTPException(
                409, f"run {run_id} is not finished: {name} has not been written yet")
    try:
        return formulate.reformulate(out_dir, set(body.exclude),
                                     min_score=run.min_score, top=run.top)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.get("/api/runs/{run_id}/files/{name}")
def get_file(run_id: str, name: str) -> FileResponse:
    _run_or_404(run_id)
    if name not in config.ARTIFACTS:
        raise HTTPException(404, f"{name} is not one of {', '.join(config.ARTIFACTS)}")
    path = store.dir(run_id) / name
    if not path.is_file():
        raise HTTPException(404, f"{name} has not been written yet")
    return FileResponse(path, filename=f"{run_id}_{name}")


@app.get("/api/runs/{run_id}/events")
def events(run_id: str) -> StreamingResponse:
    run = _run_or_404(run_id)

    def gen() -> Iterator[str]:
        # Replay the current state first, so a late subscriber is not behind.
        yield _sse({"type": "snapshot", "run": run.public()})
        for event in store.stream(run_id):
            yield _sse(event)
        yield _sse({"type": "snapshot", "run": run.public()})

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache",
                                      "X-Accel-Buffering": "no"})


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload)}\n\n"
