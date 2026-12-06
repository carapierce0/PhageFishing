"""Turn the pipeline's four output files into JSON the UI can render.

The pipeline is the source of truth; nothing here re-scores or re-ranks. The
only work done is typing (numbers as numbers, `a;b;c` as lists) and a few
counts the report already states in prose.
"""
from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

from . import config

LIST_FIELDS = ("safety_flags", "anti_defence_genes", "lysed_k_types", "lysed_strains")


def _split(value: str | None) -> list[str]:
    return [x for x in (value or "").split(";") if x]


def host_profile(path: Path) -> dict[str, Any]:
    prof = json.loads(path.read_text())
    # `capsule` is what the report prints; K types of "Capsule null" have none.
    k_type = str(prof.get("k_type") or "")
    prof["hasCapsule"] = bool(k_type) and "null" not in k_type.lower()
    # `ompComputed` is gone with the OMP step itself: Host Profile v2 dropped
    # it, because it needed an omp_reference.faa this project does not have
    # and nothing downstream read the empty result. Runs finished before v2
    # still carry omp_profile in their JSON; it is passed through untouched
    # and simply no longer surfaced.
    return prof


def phage_scores(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open() as fh:
        for r in csv.DictReader(fh):
            row: dict[str, Any] = dict(r)
            row["common_score"] = float(r["common_score"])
            row["depolymerase_count"] = int(r["depolymerase_count"] or 0)
            row["depolymerase_confirmed"] = r["depolymerase_confirmed"] == "True"
            for f in LIST_FIELDS:
                row[f] = _split(r.get(f))
            rows.append(row)
    rows.sort(key=lambda r: -r["common_score"])
    return rows


def cocktails(path: Path) -> list[dict[str, Any]]:
    return json.loads(path.read_text())


def score_summary(rows: list[dict[str, Any]], min_score: float) -> dict[str, Any]:
    by_tier: dict[str, int] = {}
    by_flag: dict[str, int] = {}
    for r in rows:
        by_tier[r["tier"]] = by_tier.get(r["tier"], 0) + 1
        for flag in r["safety_flags"]:
            by_flag[flag] = by_flag.get(flag, 0) + 1
    return {
        "scored": len(rows),
        "byTier": by_tier,
        "flagCensus": by_flag,
        "aboveThreshold": sum(1 for r in rows if r["common_score"] >= min_score),
        "minScore": min_score,
        "measured": sum(1 for r in rows if r["evidence"] == "measured"),
        "unflagged": sum(1 for r in rows if not r["safety_flags"]),
    }


def coverage(k_locus: str, model_card: Path) -> dict[str, Any] | None:
    """Was this isolate's K locus ever in tier 3's training data?

    predict.py computes this and prints a blunt warning, but the pipeline runs
    score_phages.py, which does not — so a run through the UI would show an
    out-of-distribution isolate's scores exactly like a well-supported one.
    The model card's own numbers say that is the difference between an AUC of
    0.838 and 0.676, the latter being no better than ranking phages by how
    many strains they infect. Recomputed here, from the same card.
    """
    if not k_locus or not model_card.is_file():
        return None
    try:
        card = json.loads(model_card.read_text())
    except (OSError, ValueError):
        return None
    if k_locus in (card.get("kl_with_positive") or []):
        level = "in_distribution"
    elif k_locus in (card.get("kl_trained") or []):
        level = "kl_seen_but_no_positive"
    else:
        level = "out_of_distribution"
    return {
        "level": level,
        "kLocus": k_locus,
        "heldOutStrainAuc": card.get("held_out_strain_auc"),
        "heldOutKlAuc": card.get("held_out_kl_auc"),
        "klTrained": len(card.get("kl_trained") or []),
    }


def collect(out_dir: Path, min_score: float = 40.0,
            model_card: Path | None = None) -> dict[str, Any]:
    """Everything the UI needs about a finished (or partly finished) run."""
    result: dict[str, Any] = {}
    p = out_dir / "host_profile.json"
    if p.is_file():
        prof = host_profile(p)
        result["hostProfile"] = prof
        card = model_card or (config.SCRIPTS_DIR / "tier3_model" / "model_card.json")
        cov = coverage(str(prof.get("k_locus") or ""), card)
        if cov:
            result["coverage"] = cov
    p = out_dir / "phage_scores.csv"
    if p.is_file():
        rows = phage_scores(p)
        result["phageScores"] = rows
        result["scoreSummary"] = score_summary(rows, min_score)
    p = out_dir / "cocktails.json"
    if p.is_file():
        result["cocktails"] = cocktails(p)
    p = out_dir / "report.txt"
    if p.is_file():
        result["report"] = p.read_text()
    return result
