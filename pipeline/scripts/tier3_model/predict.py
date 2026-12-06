#!/usr/bin/env python3
"""Rank the phage library against one bacterial isolate.

    python3 predict.py isolate.fasta [-o ranking.csv] [--top 20]

Steps: Kaptive types the isolate and writes its K-locus proteins, ESM-2 embeds
them, the mean is concatenated with each library phage's precomputed vector,
and the ranker scores all of them.

Requires in this folder: tier3_ranker.json, feature_center.npy,
kl_centroids.json, model_card.json, and
../../databases/phages/embeddings/phage_esm2{.npy,_index.csv}.
Requires installed: kaptive (plus `kaptive db install kpsc_k`), torch, fair-esm,
numpy, pandas. Deliberately does NOT need xgboost: the fitted trees are scored
in numpy from tier3_trees.json, so no libomp/Homebrew on macOS.

Scores are comparable WITHIN one ranking, not across isolates. Read the order,
not the number.

Each phage starts at tier 1's verdict on it (preliminary_score from the phage
library, 0 for the ones tier 1 excluded) and the prediction deducts from there,
exactly as tier 2 does. That matches score_phages.py whenever the library is
present AND the handicap setting matches: this script keeps the -20 by default,
while the pipeline drops it for a strain with no measured evidence, which is
every isolate this script is useful on. Pass --no-handicap to match it.
"""
import argparse, json, os, subprocess, sys, tempfile
import numpy as np, pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
PHAGE_EMB = os.path.join(HERE, "..", "..", "databases", "phages", "embeddings")
CHUNK, OVERLAP, LAYER = 1022, 200, 33
PHAGES_CSV = os.path.normpath(
    os.path.join(HERE, "..", "..", "databases", "phages", "phages.csv"))


def _tier1_base(phage_ids):
    """{phage_id: tier 1's preliminary_score}, defaulting to 100.0.

    The same base tier 2A/2B start from, read from the phage library, so this
    standalone entry point scores the way score_phages.py does. Unknown or
    blank ids default to 100.0, never 0: a blank must not read as "excluded".
    At 100.0 the mapping reduces to the pre-tier-1 `p * 100 - 20`.

    Every way tier 1 can end up switched off says so on stdout, because the
    difference is 80 points on an excluded phage and silence would read as a
    clean library: the file missing (a frozen model snapshot, where the library
    is not beside this one), the column missing, or ids that do not match.
    """
    import collections, csv
    base = collections.defaultdict(lambda: 100.0)
    ids = list(phage_ids)
    if not os.path.exists(PHAGES_CSV):
        print(f"  tier 1 screening not found at {PHAGES_CSV}: scoring without "
              "it, every phage at base 100")
        return base
    reader = csv.DictReader(open(PHAGES_CSV))
    if "preliminary_score" not in (reader.fieldnames or []):
        print(f"  tier 1 screening column absent from {PHAGES_CSV}: scoring "
              "without it, every phage at base 100")
        return base
    for row in reader:
        try:
            base[row["phage_id"]] = max(0.0, min(100.0, float(
                str(row.get("preliminary_score") or "").strip())))
        except ValueError:
            pass            # blank: leave it on the 100.0 default
    unknown = [i for i in ids if i not in base]
    if unknown:
        print(f"  tier 1 screening has no row for {len(unknown)} of {len(ids)} "
              "phages: base 100 for those")
    return base


def _common_score(base, p, handicap=True):
    """Tier 3 on the common 0-100 scale, the way tier 2 builds a score.

    Start at tier 1's verdict and deduct `(p - 1) * 100` for the prediction,
    the range a measured lysis call covers; the -20 handicap on top keeps
    measured evidence above predicted, and is dropped for a strain with no
    measured evidence to outrank.

    This repeats _tier2_common.tier3_common_score rather than importing it,
    because a frozen model snapshot has no _tier2_common beside it.
    test_tier2.py::test_predict_py_uses_the_same_mapping_as_the_pipeline pins
    the two together over a grid of bases and probabilities, so a change to
    one without the other fails the suite.
    """
    off = 20.0 if handicap else 0.0
    return max(0.0, min(100.0, base + (p - 1.0) * 100.0 - off))

def kaptive(fasta, workdir, db="kpsc_k"):
    prot = os.path.join(workdir, "prot"); os.makedirs(prot, exist_ok=True)
    tsv = os.path.join(workdir, "kaptive.tsv")
    r = subprocess.run(["kaptive", "type", db, fasta, "-o", tsv, "-p", prot],
                       capture_output=True, text=True)
    if r.returncode: sys.exit("kaptive failed:\n" + r.stderr[-2000:])
    row = pd.read_csv(tsv, sep="\t").iloc[0]
    faa = [os.path.join(prot, f) for f in os.listdir(prot) if f.endswith(".faa")]
    if not faa: sys.exit("kaptive produced no locus proteins")
    best, name, cur = {}, None, []
    def flush():
        if name is None: return
        s = "".join(cur).replace("*", "")
        if len(s) < 30: return
        g = name.split()[0]
        if g not in best or len(s) > len(best[g]): best[g] = s
    for line in open(faa[0]):
        if line.startswith(">"): flush(); name = line[1:].strip(); cur = []
        else: cur.append(line.strip())
    flush()
    return row["Best match locus"], row["Match confidence"], [best[k] for k in sorted(best)]

def embed(seqs):
    import torch, esm
    model, alphabet = esm.pretrained.esm2_t33_650M_UR50D()
    bc = alphabet.get_batch_converter(); model.eval()
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    model = model.to(dev)
    ok = set("LAGVSERTIDPKQNFYMHWCXBUZO")
    out = []
    for s in seqs:
        s = "".join(c if c in ok else "X" for c in s.upper())
        parts = [s] if len(s) <= CHUNK else [s[i:i+CHUNK] for i in range(0, len(s), CHUNK-OVERLAP)]
        acc, w = np.zeros(1280), 0
        for c in parts:
            _, _, toks = bc([("x", c)])
            with torch.no_grad():
                r = model(toks.to(dev), repr_layers=[LAYER])["representations"][LAYER]
            acc += r[0, 1:len(c)+1].mean(0).float().cpu().numpy() * len(c); w += len(c)
        out.append(acc / w)
    return np.vstack(out).mean(0).astype(np.float32)

def score_trees(X):
    """Evaluate the fitted gradient-boosted trees in numpy.

    Verified against xgboost.predict_proba to 1.7e-07, identical ordering.
    Keeping this dependency-free matters: xgboost needs libomp.dylib on macOS,
    which needs Homebrew, which the deployment machine may not have.
    """
    d = json.load(open(os.path.join(HERE, "tier3_trees.json")))
    base = d["base_score"]
    m = np.full(len(X), np.log(base / (1 - base)) if 0 < base < 1 else 0.0)
    for t in d["trees"]:
        t = {int(k): v for k, v in t.items()}
        cur = np.zeros(len(X), dtype=int); out = np.zeros(len(X))
        done = np.zeros(len(X), dtype=bool)
        while not done.all():
            for nid in np.unique(cur[~done]):
                sel = (~done) & (cur == nid); n = t[int(nid)]
                if n[0] == "L": out[sel] = n[1]; done |= sel
                else: cur[sel] = np.where(X[sel, n[1]] < n[2], n[3], n[4])
        m += out
    return 1 / (1 + np.exp(-m))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("fasta"); ap.add_argument("-o", default="ranking.csv")
    ap.add_argument("--top", type=int, default=20)
    ap.add_argument("--db", default="kpsc_k")
    ap.add_argument("--no-handicap", action="store_true",
                    help="drop the -20 that keeps measured evidence above "
                         "predicted. score_phages.py drops it automatically "
                         "for a strain with no measured evidence; this script "
                         "cannot tell, so it keeps the handicap unless asked.")
    a = ap.parse_args()

    card = json.load(open(os.path.join(HERE, "model_card.json")))
    with tempfile.TemporaryDirectory() as wd:
        kl, conf, prots = kaptive(a.fasta, wd, a.db)
    print(f"K-locus: {kl} ({conf}), {len(prots)} locus proteins")

    # coverage gate
    if kl in card["kl_with_positive"]:        cov = "in_distribution"
    elif kl in card["kl_trained"]:            cov = "kl_seen_but_no_positive"
    else:                                     cov = "OUT_OF_DISTRIBUTION"
    print(f"coverage: {cov}")
    if cov == "OUT_OF_DISTRIBUTION":
        print("  this K-locus was never in training. Held-out-KL AUC is "
              f"{card['held_out_kl_auc']}, no better than ranking by how many "
              "strains each phage infects. Treat the output as untrusted.")

    host = embed(prots)
    PH = np.load(os.path.join(PHAGE_EMB, "phage_esm2.npy"))
    pidx = pd.read_csv(os.path.join(PHAGE_EMB, "phage_esm2_index.csv"))
    mu = np.load(os.path.join(HERE, "feature_center.npy"))
    X = (np.hstack([np.repeat(host[None, :], len(PH), 0), PH]) - mu).astype(np.float32)
    s = score_trees(X)

    out = pidx.copy(); out["score"] = s
    # Tier 3 on the common 0-100 scale, built the way tier 2 is: start at
    # tier 1's verdict on the phage and deduct (p - 1) x 100 for the
    # prediction, the range a measured lysis call covers. The -20 on top is a
    # deliberate handicap, since measured evidence from tier 2a/2b must
    # outrank predicted. Clipped so the formulator's threshold behaves.
    base = _tier1_base(out["phage_id"])
    out["tier1_base"] = [base[p] for p in out["phage_id"]]
    out["common_score"] = [_common_score(b, v, handicap=not a.no_handicap)
                           for b, v in zip(out["tier1_base"], out["score"])]
    out = out.sort_values("score", ascending=False)
    out["rank"] = range(1, len(out) + 1)
    # one phage per clone group: identical RBPs cannot be distinguished
    out["clone_dup"] = out.duplicated("rbp_group") & out.rbp_group.notna()
    out["tier"] = "3"; out["evidence"] = "predicted"
    out.insert(0, "k_locus", kl); out.insert(1, "coverage", cov)
    out.to_csv(a.o, index=False)
    show = out[~out.clone_dup].head(a.top)
    print(f"\ntop {len(show)} (clone duplicates removed):")
    print(show[["rank", "phage_id", "score", "common_score", "rbp_group"]].to_string(index=False))
    print(f"\nfull ranking -> {a.o}")
    print("Scores order phages for THIS isolate; they are not probabilities to "
          "compare across isolates.")

if __name__ == "__main__":
    main()
