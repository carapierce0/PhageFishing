#!/usr/bin/env python3
"""PhageFishing: bacterial isolate genome in, ranked phage cocktails out.

    python3 run_pipeline.py isolate.fasta [-o outdir] [--strain-id NAME]

Runs all five blocks in order and writes every intermediate, so any step can
be inspected or re-run on its own:

    1 host profiling   genome -> host_profile.json      (Kaptive, pyrodigal,
                                                         DefenseFinder, mash,
                                                         fastANI)
    2 common score     profile -> phage_scores.csv      (tier 2a / 2b / 3,
                                                         chosen per pair)
    3 formulation      scores  -> cocktails.json        (cocktail.py)
    4 report           everything -> report.txt

Tier 2a and 2b are applied inside step 2 rather than as separate scripts,
because the tier is a per-phage decision, not a per-run one. The standalone
tier2a.py and tier2b.py remain for inspecting one collection at a time.

Safety never filters and never scores. Flags travel to the report.
"""
import argparse, csv, json, os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "formulator"))


def step(n, title):
    print(f"\n[{n}] {title}", flush=True)


def run(cmd, label):
    t = time.time()
    p = subprocess.run(cmd, text=True)
    if p.returncode:
        sys.exit(f"{label} failed with exit code {p.returncode}")
    print(f"    ({time.time()-t:.0f}s)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("genome")
    ap.add_argument("-o", "--outdir", default="pipeline_out")
    ap.add_argument("--strain-id", default=None)
    ap.add_argument("--top", type=int, default=5, help="cocktails to report")
    ap.add_argument("--min-score", type=float, default=None,
                    help="override the formulator's MIN_PHAGE_SCORE")
    a = ap.parse_args()
    if not os.path.isfile(a.genome):
        sys.exit(f"no such genome file: {a.genome}\n"
                 f"  give a path to a FASTA, for example:\n"
                 f"  python3 run_pipeline.py databases/strains/genomes/KLEB11.fasta -o out/")
    os.makedirs(a.outdir, exist_ok=True)
    profile_path = os.path.join(a.outdir, "host_profile.json")
    scores_path  = os.path.join(a.outdir, "phage_scores.csv")

    step(1, "Host profiling")
    cmd = [sys.executable, os.path.join(HERE, "host_profile", "host_profile.py"),
           a.genome, "-o", profile_path]
    if a.strain_id: cmd += ["--strain-id", a.strain_id]
    run(cmd, "host profiling")

    # the genome path lets step 2 embed a strain the model has never seen
    prof = json.load(open(profile_path))
    prof["genome_path"] = os.path.abspath(a.genome)
    json.dump(prof, open(profile_path, "w"), indent=2)

    step(2, "Common phage score (tier 2a / 2b / 3)")
    run([sys.executable, os.path.join(HERE, "score_phages.py"),
         profile_path, "-o", scores_path], "scoring")

    step(3, "Cocktail formulation")
    from cocktail import (HostProfile, PhageCandidate, formulate, best_per_size,
                          Config, counters)
    if a.min_score is not None:
        Config.MIN_PHAGE_SCORE = a.min_score
    host = HostProfile(prof["strain_id"], k_locus=prof.get("k_locus", ""),
                       k_type=prof.get("k_type", ""), o_locus=prof.get("o_locus", ""),
                       defense_systems=set(prof.get("defense_systems") or []))
    def s(v): return {x for x in str(v or "").split(";") if x}
    rows = list(csv.DictReader(open(scores_path)))
    prov = {r["phage_id"]: r for r in rows}
    cands = [PhageCandidate(
        r["phage_id"], float(r["common_score"]), safety_flags=s(r["safety_flags"]),
        depolymerase_count=int(r["depolymerase_count"]),
        depolymerase_confirmed=r["depolymerase_confirmed"] == "True",
        anti_defence_genes=s(r["anti_defence_genes"]),
        lysed_k_types=s(r["lysed_k_types"]), lysed_strains=s(r["lysed_strains"]),
        genus=r["genus"], family=r["family"],
        # Phages in one RBP group bind the same receptor: cocktail.py treats
        # them as fully redundant, so a cocktail never stacks two of them.
        rbp_group=r.get("rbp_group", "")) for r in rows]
    cocktails, diag = formulate(host, cands, top_n=a.top)
    bysize = best_per_size(host, cands)
    print(f"    {diag['pool']} candidates in the pool, {diag['legal']} legal "
          f"combinations, {len(cocktails)} distinct returned")
    if bysize:
        print("    best at each size: " + ", ".join(
            f"{k} phage{'s' if k>1 else ''} {v.objective:.3f}" for k, v in sorted(bysize.items())))

    step(4, "Report")
    out = []
    w = out.append
    w("=" * 72)
    w(f"PhageFishing report: {host.strain_id}")
    w("=" * 72)
    w("")
    w(f"  K locus         {prof.get('k_locus','?')}  ({prof.get('k_type','?')}, "
      f"{prof.get('k_confidence','?')})")
    w(f"  O locus         {prof.get('o_locus','?')}")
    w(f"  capsule         {'yes' if host.has_capsule else 'no'}")
    d = prof.get("defense_systems") or []
    w(f"  defence systems {', '.join(d) if d else 'none detected'}")

    # Host Profile v2: which database strain this isolate is, and on what
    # evidence. It decides whether any measured result applies at all, so it
    # belongs above the scores rather than in a footnote.
    method = prof.get("host_match_method", "none")
    best   = prof.get("best_database_host") or ""
    if prof.get("database_match") and best:
        bits = [f"{best}"]
        if prof.get("ani") is not None:    bits.append(f"ANI {prof['ani']:.2f}%")
        if prof.get("mash_distance") is not None:
            bits.append(f"mash {prof['mash_distance']:.4f}")
        w(f"  database strain {', '.join(bits)}  (by {method})")
        w(f"  measured so far {prof.get('known_interactions', 0)} interactions: "
          f"{len(prof.get('known_susceptible_phages') or [])} susceptible, "
          f"{len(prof.get('known_resistant_phages') or [])} resistant")
    elif best:
        w(f"  database strain none. Nearest is {best}" +
          (f" at ANI {prof['ani']:.2f}%" if prof.get("ani") is not None else "") +
          ", which is not the same strain, so this isolate is novel and every")
        w(f"                  phage is ranked by the model.")
    else:
        w("  database strain not determined" +
          ("" if method != "none" else " (mash and fastANI not installed)") +
          ", so measured results are")
        w("                  matched by strain name alone.")
    w("")
    by = {}
    for r in rows: by[r["tier"]] = by.get(r["tier"], 0) + 1
    kl = prof.get("k_locus", "")
    import json as _j
    card = _j.load(open(os.path.join(HERE, "tier3_model", "model_card.json")))
    if kl in card.get("kl_with_positive", []):
        cov = "in distribution: this K-locus is in the training set with known positives"
    elif kl in card.get("kl_trained", []):
        cov = "K-locus seen in training but with no positive interaction"
    else:
        cov = ("OUT OF DISTRIBUTION: this K-locus was never in training. Held-out-KL "
               "AUC is 0.676, no better than ranking by how many strains each phage "
               "infects. Treat any tier 3 score below as untrusted.")
    w(f"  model coverage  {cov}")
    w("")
    w(f"  {len(rows)} phages scored: " +
      ", ".join(f"{v} by tier {k}" for k, v in sorted(by.items())))
    w(f"  {sum(1 for r in rows if float(r['common_score']) >= Config.MIN_PHAGE_SCORE)} "
      f"above the threshold of {Config.MIN_PHAGE_SCORE:.0f}")
    w("")
    if not cocktails:
        w("  NO COCKTAIL FOUND")
        w(f"  {diag.get('reason','')}")

    if bysize:
        w("BEST OPTION AT EACH SIZE")
        w("")
        w("  Two and three phage cocktails usually score within a percent of")
        w("  each other, because efficacy saturates after the second phage.")
        w("  The third buys target diversity, not measurable efficacy.")
        w("")
        for k in sorted(bysize):
            c = bysize[k]
            ids = " + ".join(m.phage_id for m in sorted(c.members, key=lambda m: -m.score))
            w(f"  {k} phage{'s' if k > 1 else ' ':<1}  objective {c.objective:.3f}   "
              f"efficacy {c.efficacy:.2f}  diversity {c.diversity:.2f}   {ids}")
        w("")
    for i, c in enumerate(cocktails, 1):
        w("-" * 72)
        w(f"COCKTAIL {i}   objective {c.objective:.3f}   "
          f"efficacy {c.efficacy:.2f}  defence {c.defence:.2f}  diversity {c.diversity:.2f}")
        for mem in sorted(c.members, key=lambda m: -m.score):
            p = prov[mem.phage_id]
            ev = f"{p['evidence']} ({p['detail']})" if p["evidence"] != "none" else "not scorable"
            w(f"   {mem.phage_id:<14} {mem.score:>5.1f}   tier {p['tier']:<3} {ev}")
            bits = []
            if mem.targets_capsule and host.has_capsule:
                bits.append("depolymerase" + (" confirmed" if mem.depolymerase_confirmed else ""))
            elif mem.targets_capsule:
                bits.append("depolymerase, unused here (no capsule)")
            else:
                bits.append("capsule-independent")
            # What it counters ON THIS STRAIN, not everything it carries: a
            # phage with acb1 is no help against a strain with no CBASS.
            hit = sorted({d for f in mem.anti_defence_families
                          for d in host.defense_systems if counters(f, d)})
            if hit:
                bits.append("counters " + ", ".join(hit[:3]))
            if bits: w(f"   {'':<14}         " + "; ".join(bits))
            if mem.safety_flags:
                w(f"   {'':<14}         FLAGGED: {', '.join(sorted(mem.safety_flags))}")
        w("")
        w("   safety (reported, never used to filter or rank):")
        for s_ in c.safety_report():
            w(f"     {s_['phage_id']:<14} score {s_['safety_score']:>5.1f}  "
              f"screened {str(s_['screened']):<5}  {', '.join(s_['flags']) or 'no flags'}")
    w("-" * 72)
    w("Every tier starts from the phage's tier 1 screening score, so a phage "
      "tier 1 excluded scores 0 whatever the evidence for it. Tier 3 then "
      "takes a -20 handicap, which keeps measured evidence above predicted; a "
      "measured phage can still fall below a prediction when its own result "
      "was no-lysis or its depolymerase band penalised it. Read the evidence "
      "column. Scores order phages for THIS isolate only.")
    text = "\n".join(out)
    open(os.path.join(a.outdir, "report.txt"), "w").write(text + "\n")
    json.dump([{"rank": i, "members": [m.phage_id for m in c.members],
                "objective": c.objective, "efficacy": c.efficacy,
                "defence": c.defence, "diversity": c.diversity,
                "flags": sorted(c.flags), "safety": c.safety_report(),
                "reasons": c.reasons}
               for i, c in enumerate(cocktails, 1)],
              open(os.path.join(a.outdir, "cocktails.json"), "w"), indent=1)
    print(text)
    print(f"\nwrote {a.outdir}/: host_profile.json, phage_scores.csv, "
          f"cocktails.json, report.txt")


if __name__ == "__main__":
    main()
