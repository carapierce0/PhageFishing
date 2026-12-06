"""Where things live, and which Python runs the pipeline.

The pipeline shells out to `kaptive`, `defense-finder`, `mash` and `fastANI`
through shutil.which, so the interpreter's own bin directory has to be on PATH
of the subprocess: picking the conda env's python is not enough on its own.
"""
from __future__ import annotations

import glob
import os
import shutil
import sys
from functools import lru_cache
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent.parent      # <ui>/server
UI_DIR = SERVER_DIR.parent                               # <ui>
REPO_ROOT = UI_DIR.parent


def find_product(server_dir: Path | None = None, env: str | None = None) -> Path:
    """The pipeline folder: scripts/, databases/, out/.

    Two layouts are supported, because the same server runs in both: the
    project checkout (`UI/` beside `data_now/product/`) and the self-contained
    bundle (`ui/` beside `pipeline/`). PHAGEFISHING_PRODUCT overrides either.
    """
    root = (server_dir or SERVER_DIR).parent.parent
    override = env if env is not None else os.environ.get("PHAGEFISHING_PRODUCT")
    candidates = [Path(override)] if override else []
    candidates += [
        root / "pipeline",                    # bundle: PhageFishing/{pipeline,ui}
        root / "data_now" / "product",        # checkout: KMBN02/{data_now/product,UI}
    ]
    for c in candidates:
        if (c / "scripts" / "run_pipeline.py").is_file():
            return c
    # Nothing found: keep the checkout path, so the error names a real place.
    return candidates[-1]


PRODUCT_DIR = find_product()
SCRIPTS_DIR = PRODUCT_DIR / "scripts"
PIPELINE = SCRIPTS_DIR / "run_pipeline.py"
DEMO_OUT = PRODUCT_DIR / "out"                           # a finished KLEB11 run
STRAIN_GENOMES = PRODUCT_DIR / "databases" / "strains" / "genomes"

# Artifacts a finished run is made of, in the order the pipeline writes them.
ARTIFACTS = ("host_profile.json", "phage_scores.csv", "cocktails.json", "report.txt")


def runs_dir() -> Path:
    d = Path(os.environ.get("PHAGEFISHING_RUNS") or SERVER_DIR / "runs")
    d.mkdir(parents=True, exist_ok=True)
    return d


def _conda_candidates() -> list[str]:
    pats = ["/opt/anaconda3/envs/*/bin/python", "/opt/miniconda3/envs/*/bin/python",
            str(Path.home() / "anaconda3/envs/*/bin/python"),
            str(Path.home() / "miniconda3/envs/*/bin/python")]
    return [p for pat in pats for p in sorted(glob.glob(pat))]


def python_executable() -> str:
    """The interpreter that can run the pipeline.

    PHAGEFISHING_PYTHON wins. Otherwise prefer an environment that actually has
    kaptive beside it, since that is the one hard requirement of step 1.
    """
    env = os.environ.get("PHAGEFISHING_PYTHON")
    if env:
        return env
    for p in _conda_candidates():
        if (Path(p).parent / "kaptive").exists():
            return p
    return sys.executable


def subprocess_env(python: str) -> dict[str, str]:
    """Environment for the pipeline: the interpreter's bin dir first on PATH."""
    env = dict(os.environ)
    bin_dir = str(Path(python).resolve().parent)
    env["PATH"] = bin_dir + os.pathsep + env.get("PATH", "")
    return env


@lru_cache(maxsize=1)
def tool_report() -> dict[str, object]:
    """What is installed, so the UI can warn before a run instead of after it.

    Cached: it spawns one interpreter per module checked, and an install does
    not appear halfway through a serving session.
    """
    python = python_executable()
    env = subprocess_env(python)
    path = env["PATH"]
    tools = {name: shutil.which(name, path=path) is not None
             # blastp went with the OMP step in Host Profile v2; mash and
             # fastANI arrived with it, and decide whether an uploaded
             # isolate is recognised as a database strain.
             for name in ("kaptive", "defense-finder", "minimap2",
                          "mash", "fastANI")}
    mods = {}
    for mod in ("numpy", "pandas", "pyrodigal", "torch", "esm"):
        mods[mod] = _has_module(python, mod)
    return {
        "python": python,
        "tools": tools,
        "modules": mods,
        "pipelineFound": PIPELINE.is_file(),
        "demoAvailable": all((DEMO_OUT / a).is_file() for a in ARTIFACTS),
    }


STRAIN_TABLE = PRODUCT_DIR / "databases" / "strains" / "strains.csv"
TIER3_HOST_INDEX = SCRIPTS_DIR / "tier3_model" / "data" / "tier3_host_index.csv"


@lru_cache(maxsize=1)
def known_strains() -> dict[str, object]:
    """{strain_id: collection} plus the ids the tier 3 model has embedded."""
    import csv

    by_id: dict[str, str] = {}
    if STRAIN_TABLE.is_file():
        with STRAIN_TABLE.open() as fh:
            for row in csv.DictReader(fh):
                sid = (row.get("strain_id") or "").strip()
                if sid:
                    by_id[sid] = (row.get("collection") or "").strip()
    embedded: list[str] = []
    if TIER3_HOST_INDEX.is_file():
        with TIER3_HOST_INDEX.open() as fh:
            for row in csv.DictReader(fh):
                sid = (row.get("strain_id") or "").strip()
                if sid:
                    embedded.append(sid)
    return {"strains": by_id, "embedded": sorted(set(embedded))}


def _has_module(python: str, mod: str) -> bool:
    import subprocess
    try:
        p = subprocess.run([python, "-c", f"import {mod}"], capture_output=True, timeout=60)
        return p.returncode == 0
    except Exception:
        return False
