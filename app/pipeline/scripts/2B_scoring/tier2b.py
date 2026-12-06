#!/usr/bin/env python3
"""Tier 2B: Valencia score. Use when the strain is in the Beamud et al. 2023 collection.

    python3 tier2b.py host_profile.json [-o tier2b_results.csv]

Starts at 100 and deducts:
    measured spot test   positive 0 / negative -100 / untested -100
    depolymerase         confirmed 0 / 1 putative -5 / none -55 / two or more 0
    anti-defence match   covered 0 / not covered -5

Reads only product/databases. The original notebook needed four Excel files
from the paper (mmc2, mmc3, mmc4, defense_catalog), three of which are not in
this project; the same measurements are already in interactions.csv.

Valencia is a binary spot test, so there is no "undetermined" level here.
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from _tier2_common import (load_phages, load_host_profile, measured_outcomes,
                           antidefense_adjustment, depolymerase_adjustment,
                           write_results, base_score, has_capsule,
                           measured_strain_key)

SOURCE = "valencia"
LYSIS_PENALTY = {"lysis": 0, "no_lysis": -100}      # spot test is binary

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("host_profile"); ap.add_argument("-o", "--out", default="tier2b_results.csv")
    a = ap.parse_args()
    host = load_host_profile(a.host_profile)
    sid  = measured_strain_key(host)
    phages = load_phages()
    outcomes = measured_outcomes(sid, SOURCE)
    if not outcomes:
        print(f"{sid} is not in the Valencia interaction data. Tier 2B does not apply.")
        write_results(a.out, [], ["phage_id"]); return
    print(f"{sid}: {len(outcomes)} phages measured in Valencia")

    rows = []
    for pid, row in phages.items():
        outcome = outcomes.get(pid)
        if outcome is None:
            continue                      # tier 2B speaks only about measured pairs
        lys = LYSIS_PENALTY.get(outcome, -100)
        dep = depolymerase_adjustment(row, has_capsule(host), "2b")
        adf, required, observed = antidefense_adjustment(host.get("defense_systems"),
                                                         row.get("antidefense_systems"))
        rows.append({
            "phage_id": pid, "phage_name": row.get("phage_name", ""),
            "strain_id": sid, "tier": "2b", "evidence": "measured",
            "lysis_result": outcome,
            "lysis_adjustment": lys, "depoly_adjustment": dep, "antidefense_adjustment": adf,
            "host_defenses": ";".join(sorted(required)) or "NaN",
            "phage_antidefense": ";".join(sorted(observed)) or "NaN",
            "common_score": max(0.0, min(100.0, base_score(row) + lys + dep + adf)),
        })
    rows.sort(key=lambda r: -r["common_score"])
    write_results(a.out, rows, list(rows[0]) if rows else ["phage_id"])
    if rows:
        top = rows[:5]
        print("top:", ", ".join(f"{r['phage_id']} {r['common_score']:.0f} ({r['lysis_result']})" for r in top))

if __name__ == "__main__":
    main()
