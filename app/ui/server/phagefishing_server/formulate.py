"""Rebuild a finished run's cocktails from a subset of the phage library.

The clinician ticks safety flags on the cocktails tab; this drops the phages
carrying them and runs the formulator again over what is left.

It imports the pipeline's own `cocktail.py` rather than reimplementing any of
it. That module is pure standard library, so the server's interpreter can
load it directly: no conda env, no subprocess, no kaptive and no ESM-2. The
whole call costs about a second, because everything upstream of formulation
is already on disk in the run's `phage_scores.csv`.

Nothing here writes to disk. `cocktails.json` and `report.txt` stay as the
pipeline produced them: they are the record of the run, not of whatever the
viewer is currently filtering by.
"""
from __future__ import annotations

import csv
import json
import sys
from pathlib import Path
from typing import Any

from . import config

# The formulator lives in the pipeline, not in this package. Both directories
# go on the path because cocktail.py reaches up to scripts/ for _catalogs.py,
# which holds the project's one anti-defence vocabulary.
for _p in (config.SCRIPTS_DIR, config.SCRIPTS_DIR / "formulator"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from cocktail import (  # noqa: E402
    Config,
    HostProfile,
    PhageCandidate,
    formulate as _formulate,
)

# The canonical vocabulary, derived from the formulator's own table so the two
# cannot drift. Retyping it here would let a flag added to cocktail.py go
# quietly unofferable in the UI.
SAFETY_FLAGS: tuple[str, ...] = tuple(sorted(Config.SAFETY_DEDUCTIONS))


def _split(value: str | None) -> set[str]:
    """A ';'-joined cell from phage_scores.csv as a set."""
    return {x for x in str(value or "").split(";") if x}


def _candidates(rows: list[dict[str, str]]) -> list[PhageCandidate]:
    """One PhageCandidate per scored phage.

    Mirrors run_pipeline.py step 3 field for field. `rbp_group` matters most:
    cocktail.py treats two phages in one group as fully redundant, so dropping
    it would let a cocktail stack two phages that bind the same receptor.
    """
    return [
        PhageCandidate(
            r["phage_id"],
            float(r["common_score"]),
            safety_flags=_split(r["safety_flags"]),
            depolymerase_count=int(r["depolymerase_count"]),
            depolymerase_confirmed=r["depolymerase_confirmed"] == "True",
            anti_defence_genes=_split(r["anti_defence_genes"]),
            lysed_k_types=_split(r["lysed_k_types"]),
            lysed_strains=_split(r["lysed_strains"]),
            genus=r["genus"],
            family=r["family"],
            rbp_group=r.get("rbp_group", ""),
        )
        for r in rows
    ]


def reformulate(out_dir: Path, exclude: set[str], min_score: float = 40.0,
                top: int = 5) -> dict[str, Any]:
    """Cocktails built from the phages that carry none of `exclude`.

    Returns the cocktails in the shape `cocktails.json` already uses, plus a
    pool summary so the caller can say how much of the library was set aside.
    An empty surviving pool is an ordinary answer, not an error: the clinician
    asked a question whose answer is "nothing qualifies".

    Raises ValueError for a flag outside SAFETY_FLAGS, so a typo in the
    request surfaces instead of silently filtering nothing.
    """
    unknown = sorted(set(exclude) - set(SAFETY_FLAGS))
    if unknown:
        raise ValueError(
            f"unknown safety flag(s): {', '.join(unknown)}. "
            f"Known flags: {', '.join(SAFETY_FLAGS)}"
        )

    out_dir = Path(out_dir)
    with (out_dir / "phage_scores.csv").open() as fh:
        rows = list(csv.DictReader(fh))
    profile = json.loads((out_dir / "host_profile.json").read_text())

    host = HostProfile(
        profile["strain_id"],
        k_locus=profile.get("k_locus", ""),
        k_type=profile.get("k_type", ""),
        o_locus=profile.get("o_locus", ""),
        defense_systems=set(profile.get("defense_systems") or []),
    )

    everything = _candidates(rows)
    kept = [c for c in everything if not (c.safety_flags & exclude)]
    # Survivors that could actually reach a cocktail. `remaining` alone cannot
    # tell the caller why an empty list is empty: 56 of the 167 phages carry no
    # flag at all, so even excluding every flag leaves them in the pool, and
    # they all score 0 on KLEB11. The UI needs to distinguish "you excluded
    # everything that qualified" from "the formulator found no legal
    # combination", and this is the number that does it.
    qualifying = [c for c in kept if c.score >= min_score]

    # Never mutate Config. It is module state on an imported module, and this
    # endpoint is a sync def, which FastAPI runs in a threadpool: setting the
    # global and restoring it in a finally is not a restore under
    # interleaving. Two runs viewed at once had their members gated against
    # each other's thresholds mid-computation, and the global was left at
    # whichever request finished last. The failure was silent -- a normal
    # looking cocktail list ranked against the wrong number.
    #
    # formulate() already threads cfg through violations, Cocktail, efficacy
    # and safety_margin, so a per-call subclass is all it takes.
    cfg = type("RunConfig", (Config,), {"MIN_PHAGE_SCORE": min_score})
    cocktails, _diag = _formulate(host, kept, cfg=cfg, top_n=top)

    return {
        "cocktails": [
            {
                "rank": i,
                "members": [m.phage_id for m in c.members],
                "objective": c.objective,
                "efficacy": c.efficacy,
                "defence": c.defence,
                "diversity": c.diversity,
                "flags": sorted(c.flags),
                "safety": c.safety_report(),
                "reasons": c.reasons,
            }
            for i, c in enumerate(cocktails, 1)
        ],
        "pool": {
            "total": len(everything),
            "excluded": len(everything) - len(kept),
            "remaining": len(kept),
            "candidates": len(qualifying),
        },
    }
