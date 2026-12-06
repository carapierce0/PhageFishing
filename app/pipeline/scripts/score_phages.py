#!/usr/bin/env python3
"""Common phage score: one 0-100 score for every phage in the library.

    python3 score_phages.py host_profile.json [-o phage_scores.csv]

The tier is chosen PER PHAGE-STRAIN PAIR, not per strain:

    measured in KlebPhaCol for this strain  -> tier 2a
    measured in Valencia for this strain    -> tier 2b
    no measurement for this pair            -> tier 3, the model

So a strain that sits in KlebPhaCol still gets every Beamud phage ranked, by
the model, instead of being limited to the 51 phages it happens to have been
tested against. For KLEB11 that is the difference between 52 and 166 phages.

A measured no-lysis correctly falls to 0 and loses to any decent prediction.

All three tiers start from the same place: tier 1's own verdict on the phage,
`preliminary_score` (_tier2_common.base_score), 80 for most of the library and
0 for the six phages tier 1 excluded. Tier 2 deducts from it for the measured
lysis outcome; tier 3 deducts `(p - 1) * 100` for the model's probability, which
spans the same range. So tier 1's screening reaches the predicted path too, and
an excluded phage cannot be recommended on a prediction: base 0 stays 0.

That restores measured over predicted on KLEB11, where tier 2a lysis sits at 80
and the best tier 3 phage now reaches 58.7 instead of 78.7.

The -20 handicap applies ONLY when the strain has some measured evidence to
outrank. For a strain in neither dataset there is nothing to rank against, so
it is dropped and tier 3 is base + (p - 1) * 100. Note the base shifts what the
formulator's threshold of 40 asks for: a typical base-80 phage needs p >= 0.60
on a novel strain where it used to need p >= 0.40.

Tier 3 needs a host vector. For a strain already in the model's feature set
the stored vector is reused, which needs no ESM-2. For a new isolate the
vector is computed from the K-locus proteins, which does.

Output has one row per phage, carrying everything cocktail.py needs.
"""
import argparse, csv, json, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "formulator"))
from _tier2_common import (load_phages, load_host_profile, measured_outcomes,
                           depolymerase_adjustment, antidefense_adjustment,
                           has_capsule, base_score, measured_strain_key,
                           tier3_common_score)
from cocktail import flags_from_row

T3   = os.path.join(HERE, "tier3_model")
DATA = os.path.join(T3, "data")
PHAGE_EMB = os.path.join(HERE, "..", "databases", "phages", "embeddings")
LYSIS_PENALTY = {"lysis": 0, "undetermined": -50, "no_lysis": -100}

FIELDS = ["phage_id", "tier", "evidence", "detail", "common_score",
          "safety_flags", "depolymerase_count", "depolymerase_confirmed",
          "anti_defence_genes", "lysed_k_types", "lysed_strains",
          "genus", "family", "rbp_group"]


def tier2_score(row, outcome, host_defenses, host_has_capsule=True, tier="2a"):
    lys = LYSIS_PENALTY.get(outcome, -100)
    dep = depolymerase_adjustment(row, host_has_capsule, tier)
    adf, _, _ = antidefense_adjustment(host_defenses, row.get("antidefense_systems"))
    return max(0.0, min(100.0, base_score(row) + lys + dep + adf))


def tier3_scores(host_profile, phage_rows, handicap=True):
    """{phage_id: (common_score, raw_probability)} for every scorable phage.

    phage_rows is {phage_id: row} from load_phages(); the row carries the
    tier 1 base that tier3_common_score deducts the probability from.

    handicap=False drops the -20, for strains with no measured evidence.
    """
    import pandas as pd
    pidx = pd.read_csv(os.path.join(PHAGE_EMB, "phage_esm2_index.csv"))
    PH   = np.load(os.path.join(PHAGE_EMB, "phage_esm2.npy"))
    mu   = np.load(os.path.join(T3, "feature_center.npy"))
    hidx = pd.read_csv(os.path.join(DATA, "tier3_host_index.csv"))

    # The isolate's own name first, then the database strain Host Profile v2
    # matched it to. The second is what makes a renamed upload of a known
    # strain cheap: the stored vector is reused, so the run needs no torch and
    # no ESM-2 pass. Without it an isolate uploaded under any other filename
    # paid the full embedding cost to rediscover a vector already on disk.
    candidates = [host_profile.get("strain_id")]
    if host_profile.get("database_match") and host_profile.get("best_database_host"):
        candidates.append(host_profile["best_database_host"])

    hit, sid = None, host_profile.get("strain_id")
    for name in candidates:
        if not name:
            continue
        h = hidx[hidx.strain_id == name]
        if len(h):
            hit, sid = h, name
            break

    if hit is not None:
        host_vec = np.load(os.path.join(DATA, "tier3_host_esm2.npy"))[hit.iloc[0].row]
        source = ("stored host vector" if sid == host_profile.get("strain_id")
                  else f"stored host vector of the matched strain {sid}")
    else:
        import importlib.util
        spec = importlib.util.spec_from_file_location("t3predict", os.path.join(T3, "predict.py"))
        p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)
        genome = host_profile.get("genome_path")
        if not genome:
            print("  tier 3: new strain and no genome_path in the profile, so no "
                  "K-locus proteins to embed. Predicted scores unavailable.", file=sys.stderr)
            return {}
        # Embedding a never-seen strain needs kaptive on PATH and torch plus
        # fair-esm importable. Every other missing tool in this pipeline
        # degrades to an empty field with a warning, so this one does too:
        # without it the whole run dies on a FileNotFoundError and the
        # measured tier 2 results that were already computed are lost with
        # it. The ANI gate in host_profile.py makes this path easier to reach
        # than it was -- an isolate that used to match a database strain by
        # filename alone now lands here whenever ANI says it is not that
        # strain.
        import tempfile
        try:
            with tempfile.TemporaryDirectory() as wd:
                _, _, prots = p.kaptive(genome, wd)
            host_vec = p.embed(prots)
        except (FileNotFoundError, ImportError, RuntimeError) as e:
            print(f"  tier 3: this isolate is not in the model's feature set, and "
                  f"embedding it failed ({type(e).__name__}: {e}). Predicted scores "
                  f"unavailable; measured phages are still scored.\n"
                  f"    needs kaptive on PATH and: pip install torch fair-esm",
                  file=sys.stderr)
            return {}
        source = f"embedded from the genome, {len(prots)} K-locus proteins"
        if len(prots) < 12:
            print(f"  WARNING: only {len(prots)} K-locus proteins extracted. Typical is "
                  f"20-25. A partial locus gives a host vector that sits outside its "
                  f"own K-locus cluster, and the scores below cannot be trusted.",
                  file=sys.stderr)
    print(f"  tier 3: {source}")

    import importlib.util as iu
    spec = iu.spec_from_file_location("t3p", os.path.join(T3, "predict.py"))
    mod = iu.module_from_spec(spec); spec.loader.exec_module(mod)
    X = (np.hstack([np.repeat(host_vec[None, :], len(PH), 0), PH]) - mu).astype(np.float32)
    s = mod.score_trees(X)
    return {pid: (tier3_common_score(phage_rows.get(pid, {}), float(v), handicap),
                  float(v))
            for pid, v in zip(pidx.phage_id, s)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("host_profile"); ap.add_argument("-o", "--out", default="phage_scores.csv")
    a = ap.parse_args()
    host = load_host_profile(a.host_profile)
    # The strain whose MEASUREMENTS apply, which since Host Profile v2 is the
    # genome-distance match rather than the filename. The strain_id is still
    # what tier 3 keys on for its stored host vector, so the two stay apart.
    sid = measured_strain_key(host)
    defenses = host.get("defense_systems") or []
    capsule  = has_capsule(host)
    phages = load_phages()

    kleb = measured_outcomes(sid, "klebphacol")
    val  = measured_outcomes(sid, "valencia")
    if sid != host.get("strain_id"):
        print(f"{host['strain_id']} matched database strain {sid} "
              f"(ANI {host.get('ani')}), so its measurements apply")
    print(f"{sid}: {len(kleb)} measured in KlebPhaCol, {len(val)} in Valencia")

    handicap = bool(kleb or val)
    if not handicap:
        print("  no measured evidence for this strain, so the -20 tier 3 "
              "handicap is dropped: nothing to outrank")
    t3 = tier3_scores(host, phages, handicap=handicap)

    def split(v): return ";".join(sorted({x for x in str(v or "").replace(",", ";").split(";")
                                          if x and x != "NaN"})) or ""
    def num(v):
        try: return int(float(v))
        except (TypeError, ValueError): return 0

    rows = []
    for pid, row in phages.items():
        if pid in kleb:
            tier, ev, detail = "2a", "measured", kleb[pid]
            score = tier2_score(row, kleb[pid], defenses, capsule, "2a")
        elif pid in val:
            tier, ev, detail = "2b", "measured", val[pid]
            score = tier2_score(row, val[pid], defenses, capsule, "2b")
        elif pid in t3:
            tier, ev = "3", "predicted"
            score, raw = t3[pid]
            detail = (f"p={raw:.3f}, tier1 base {base_score(row):.0f}"
                      + ("" if handicap else " (no handicap)"))
        else:
            tier, ev, detail, score = "none", "none", "not scorable", 0.0
        rows.append({
            "phage_id": pid, "tier": tier, "evidence": ev, "detail": detail,
            "common_score": round(score, 1),
            "safety_flags": ";".join(sorted(flags_from_row(row))),
            "depolymerase_count": num(row.get("putative_depolymerases")),
            "depolymerase_confirmed": str(row.get("confirmed_depolymerase", "")).lower() in ("yes", "true", "1"),
            "anti_defence_genes": split(row.get("antidefense_systems")),
            "lysed_k_types": split(row.get("k_types_lysed_derived")),
            "lysed_strains": split(row.get("all_hosts")),
            "genus": row.get("genus", "") if row.get("genus") != "NaN" else "",
            "family": row.get("family", "") if row.get("family") != "NaN" else "",
            "rbp_group": row.get("rbp_group", ""),
        })
    rows.sort(key=lambda r: -r["common_score"])
    with open(a.out, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS); w.writeheader(); w.writerows(rows)

    import collections
    by = collections.Counter(r["tier"] for r in rows)
    over = [r for r in rows if r["common_score"] >= 40]
    print(f"wrote {a.out}: {len(rows)} phages  {dict(by)}")
    print(f"  above 40: {len(over)}  {dict(collections.Counter(r['tier'] for r in over))}")
    for r in rows[:5]:
        print(f"   {r['phage_id']:<12} tier {r['tier']:<3} {r['evidence']:<10} "
              f"{r['detail']:<30} {r['common_score']:>5}")

if __name__ == "__main__":
    main()
