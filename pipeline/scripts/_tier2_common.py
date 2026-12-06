#!/usr/bin/env python3
"""Shared pieces for tier 2a and 2b.

Both tiers answer the same question from measured data: this strain was tested
against these phages, so what happened? They differ only in which collection
the measurement came from and how the result is penalised.

Everything is read from product/databases. Nothing here touches the network or
the original source files.
"""
import csv, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DB   = os.path.abspath(os.path.join(HERE, "..", "databases"))

# One anti-defence vocabulary for the whole project, in databases/catalogs/
# and loaded by _catalogs.py. The formulator reads the same module, so a phage
# cannot count as countering a system here and not there.
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "formulator"))
from _catalogs import (counters, required_category,  # noqa: E402,F401
                       categories_from_genes as families_from_genes,
                       KNOWN_CATEGORIES)
PHAGES       = os.path.join(DB, "phages", "phages.csv")
# One interaction table, one row per phage x strain pair, both collections.
# strain_id is always a genome name matching strains.csv, so no namespace
# translation is needed. The two collections used different assays, so each
# has its own column block and `tested_by` says which applies:
#   klebphacol  kpc_lb_outcome / kpc_tsb_outcome, three-level, one per medium
#   valencia    val_spot_label, binary, 1 = infects
# The build script is gone; the rules it applied are recorded in
# databases/interactions/README.md.
INTERACTIONS = os.path.join(DB, "interactions", "interactions.csv")
LABEL_TO_OUTCOME = {"0": "no_lysis", "1": "lysis"}
# How informative an outcome is. A definite result beats an unclear one, and
# lysis beats no_lysis, so the best result a pair achieved is the one kept.
OUTCOME_RANK = {"no_lysis": 0, "undetermined": 1, "lysis": 2}


def _row_outcome(row):
    """The outcome one interactions.csv row records, or "" if it records none.

    KlebPhaCol ran the same assay in LB and TSB and the two disagree on 559
    pairs, so the better of the two is taken, which is what reading the raw
    table row by row used to do. Valencia is a binary spot test.
    """
    if row.get("tested_by") == "valencia":
        lab = str(row.get("val_spot_label") or "").strip()
        if lab.endswith(".0"):
            lab = lab[:-2]
        return LABEL_TO_OUTCOME.get(lab, "")
    outs = [str(row.get(c) or "").strip()
            for c in ("kpc_lb_outcome", "kpc_tsb_outcome")]
    outs = [o for o in outs if o]
    return max(outs, key=lambda o: OUTCOME_RANK.get(o, -1)) if outs else ""

BASE_SCORE = 100.0          # fallback when tier 1 left no score


def base_score(row):
    """Where a tier 2 score starts: tier 1's own verdict on the phage.

    The notebooks initialise tier2a_score and tier2b_score from
    preliminary_score, so tier 1's screening travels into tier 2 instead of
    being discarded. It is not a constant: across the library it is 80 for
    most phages, 100 or 95 for a few, and 0 for the ones tier 1 excluded.
    Starting every phage at 100 instead gave Roth88 a score of 95 on KLEB11
    with measured lysis, although tier 1 had marked it EXCLUDE for Mu-like
    generalised transduction.

    2 phages carry no tier 1 score at all, both of them REVIEW. A blank is not
    a zero, so those fall back to BASE_SCORE and keep their previous behaviour.
    """
    try:
        return max(0.0, min(100.0, float(str(row.get("preliminary_score") or "").strip())))
    except ValueError:
        return BASE_SCORE


def tier3_common_score(row, p, handicap=True):
    """Tier 3 on the common 0-100 scale, built the way tier 2 is.

    Tier 2 starts at tier 1's verdict and deducts for the measured outcome.
    Tier 3 does the same, with the model's probability standing in for the
    lysis call: `(p - 1) * 100` deducts nothing at p = 1.0 and the full 100 at
    p = 0.0, exactly the range LYSIS_PENALTY covers for a measured pair. Tier 1
    screening therefore reaches the predicted path too, and a phage tier 1
    excluded (base 0) cannot be recommended whatever the model says.

    The -20 handicap is kept on top: measured evidence outranks predicted, and
    the deduction alone would let a confident prediction tie a measured lysis.
    It is dropped, as before, when the strain has no measured evidence to
    outrank.

    With a blank preliminary_score the base is BASE_SCORE = 100 and this
    reduces to `p * 100 - 20`, the mapping used before tier 1 was wired in.
    """
    off = 20.0 if handicap else 0.0
    return max(0.0, min(100.0, base_score(row) + (p - 1.0) * 100.0 - off))


def load_phages():
    return {r["phage_id"]: r for r in csv.DictReader(open(PHAGES))}


def load_host_profile(path):
    p = json.load(open(path))
    if "strain_id" not in p and "isolate_id" in p:      # old notebook output
        p["strain_id"] = p.pop("isolate_id")
    return p


def measured_strain_key(host_profile):
    """Which strain's measurements apply to this isolate.

    Host Profile v2 runs Mash and FastANI over databases/strains/genomes and
    records the nearest database strain in `best_database_host`. When that
    match is close enough to be the same strain (`database_match`, ANI >= 99.5)
    its measured interactions are this isolate's measured interactions, and
    tier 2A and 2B key on it. That is the point of the v2 step: an isolate
    uploaded as `my_sample.fasta` used to match nothing and fall entirely to
    tier 3 even when the same strain sat in KlebPhaCol under its own name.

    When the match is not close enough, or Mash and FastANI are not installed,
    this falls back to `strain_id`, which is the filename stem and is what the
    pipeline keyed on before v2. A novel isolate therefore matches nothing and
    goes to tier 3, which is correct: the measurements belong to a different
    strain.

    The gate is why `database_match` is consulted here and not just
    `best_database_host`. See the host_profile.py docstring: Mash always
    returns a nearest neighbour, and two K. pneumoniae genomes from different
    clones sit around 97-99% ANI.
    """
    if host_profile.get("database_match") and host_profile.get("best_database_host"):
        return str(host_profile["best_database_host"])
    return str(host_profile.get("strain_id", ""))


def norm(x):
    return re.sub(r"[^a-z0-9]", "", str(x).lower())


def measured_outcomes(strain_id, source):
    """{phage_id: outcome} for one strain in one collection.

    Keyed on strain identity, which is the whole point: an earlier version
    matched the host's K-locus against columns holding strain names, so it
    never matched anything and scored every phage as a failure.
    """
    want, out = norm(strain_id), {}
    for r in csv.DictReader(open(INTERACTIONS)):
        if r.get("tested_by") != source or norm(r["strain_id"]) != want:
            continue
        o = _row_outcome(r)
        if o:
            out[r["phage_id"]] = o
    return out


def strain_in(strain_id, source):
    return bool(measured_outcomes(strain_id, source))


def antidefense_families(value):
    """The anti-defence categories one antidefense_systems cell provides.

    'gp_118_anti_CBASS/acb2_2' and a bare 'acb2' both give anti-CBASS, because
    _catalogs.categories_from_genes reads the long form and the library's bare
    gene names alike.
    """
    return families_from_genes(re.split(r"[;,]", str(value or "")))


def antidefense_adjustment(host_defenses, phage_antidefense_value):
    """0 if the host needs nothing the phage lacks, -5 otherwise.

    The notebooks compare two sets of anti-defence CATEGORIES: what the host's
    defence systems require, via defense_catalog, and what the phage's genes
    provide, via antidefense_gene_catalog. Both files now exist in
    databases/catalogs/, so that is what happens here. Before they arrived
    this compared the host's raw system names against gene-derived families.

    "unknown" is dropped on both sides, which is the notebooks' own rule
    (`if str(x).lower() != "unknown"`) and the point of the change. The
    comparison used to demand coverage of every system the strain carries,
    counterable or not, so a strain with 17 systems took the -5 no matter what
    the phage carried: nothing in the library touches PDC-S07 or Shango, and
    "counters them all" could never be satisfied. Requirements now come only
    from systems something could actually counter, so the term discriminates
    between phages instead of penalising all of them equally.

    Returns (adjustment, required_categories, observed_categories). The two
    sets go into the tier 2 CSVs, so the reader can see which requirement went
    unmet rather than only the -5.
    """
    required = {cat for cat in (required_category(d) for d in (host_defenses or []))
                if cat in KNOWN_CATEGORIES}
    observed = antidefense_families(phage_antidefense_value)
    if not required:
        return 0, required, observed
    return (0 if required <= observed else -5), required, observed


def has_capsule(host_profile):
    """A K locus is not a capsule. Kaptive reports the two separately, and a
    strain can carry KL68 with k_type 'Capsule null'."""
    t = str(host_profile.get("k_type") or "").strip().lower()
    if "null" in t or "no capsule" in t:
        return False
    k = str(host_profile.get("k_locus") or "").strip().lower()
    return bool(k) and "null" not in k and k not in ("na", "none", "-", "nan")


def depolymerase_adjustment(row, host_has_capsule=True, tier="2a"):
    """Confirmed beats predicted; no depolymerase at all is heavily penalised.

    The two tiers band this differently, and the notebooks are the authority:

      2a  a confirmation settles it on its own, and the putative count only
          decides the size of the penalty when there is no confirmation.
      2b  confirmation counts as one depolymerase and then bands together with
          the putative ones, so confirmed plus at least one putative reaches
          two and earns +5 where 2a would stop at 0.

    Neither applies on a capsule-null strain. A depolymerase degrades capsule
    to reach the receptor underneath, so on a strain with no capsule it buys
    nothing and its absence is not a deficiency. Penalising it there buries
    exactly the capsule-independent phages that work on such strains: on
    KLEB11 (KL68, Capsule null) five phages with measured lysis scored 40
    instead of 95 purely for lacking a depolymerase the strain has no use for.
    """
    if not host_has_capsule:
        return 0
    confirmed = str(row.get("confirmed_depolymerase", "")).strip().lower() in ("yes", "true", "1")
    try:
        n = int(float(row.get("putative_depolymerases") or 0))
    except (TypeError, ValueError):
        n = 0
    if tier == "2b":
        total = n + int(confirmed)
        s = 0 if confirmed else -5
        if total == 0:   return s - 50
        if total == 1:   return s
        return s + 5
    if confirmed: return 0
    if n == 0:  return -55          # -5 unconfirmed, -50 none found
    if n == 1:  return -5
    return 0                        # -5 unconfirmed, +5 for two or more


def write_results(path, rows, fields):
    with open(path, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    print(f"wrote {path} ({len(rows)} phages)")
