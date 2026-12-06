#!/usr/bin/env python3
"""Block 1: host profiling.  Bacterial isolate genome -> host_profile.json

    python3 host_profile.py isolate.fasta [-o host_profile.json] [--strain-id NAME]

Steps, in the order the "Host Profile v2" outline draws them:
    Kaptive        K-locus and O-locus
    Pyrodigal      CDS calling
    DefenseFinder  defence systems
    Mash           nearest genome in databases/strains/genomes
    FastANI        confirm that match

Every step after Kaptive degrades gracefully: if a tool or reference file is
missing the field comes back empty with a warning on stderr, and the profile
is still written. Only Kaptive is required, because K-locus is what every
downstream block keys on.

What v2 changed
---------------
The host-matching pair (Mash then FastANI) is new, and it answers a question
the pipeline previously had to take on trust: is this isolate one of the 269
strains we already have measurements for? It used to be answered by the
filename. An isolate uploaded as `my_sample.fasta` got strain_id `my_sample`,
matched nothing in either interaction table, and every phage fell to tier 3
even when the very same strain sat in KlebPhaCol under its own name.

The OMP/BLAST step is gone. It needed an `omp_reference.faa` this project
does not have, so `omp_profile` was always `[]`, and nothing downstream read
it. v2 drops it rather than keep reporting an empty field.

ANI gates the match, which is a deviation from the notebook
------------------------------------------------------------
The notebook writes `best_database_host` from Mash's top hit and hands it to
tier 2A and 2B unconditionally, while separately recording
`database_match = ani >= 99.5`. Mash always returns a nearest neighbour, so on
a genuinely novel isolate that hands tier 2 another strain's measured lysis
results as if they were this isolate's own. Two *K. pneumoniae* genomes from
different clones sit around 97-99% ANI and would sail through.

So `best_database_host` is written either way, for the report, and
`database_match` is what the scoring blocks key on: below the threshold the
isolate is treated as novel and goes to tier 3, which is the honest answer.
`measured_strain_key()` in _tier2_common applies that rule in one place.

Setup:
    pip install kaptive pyrodigal mdmparis-defense-finder
    kaptive db install kpsc_k && kaptive db install kpsc_o
    conda install -c bioconda mash fastani     (or: brew install mash fastani)
    (minimap2 is bundled with kaptive 3; DefenseFinder needs hmmer)
"""
import argparse, csv, json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB = HERE.parent.parent / "databases"
STRAIN_GENOMES = DB / "strains" / "genomes"
# Mash sketches the 269 reference genomes once and caches it here. Sketching
# costs about a minute; reusing it costs nothing, and a stale sketch is
# detected by comparing it against the genome count.
SKETCH = DB / "strains" / "strains.msh"
INTERACTIONS = DB / "interactions" / "interactions.csv"

# Below this ANI the isolate is not the same strain, so its measurements do
# not transfer. The notebook's number, kept after checking it against this
# project's own genomes rather than on trust:
#
#   KLEB11 vs itself                        100.00
#   KLEB11 vs 164413U_2  (nearest other)     99.22
#   KLEB11 vs ERS659577 / ERS659578          99.05
#   KLEB11 vs ERS686711                      92.48
#
# so the threshold sits in a real gap, with about 0.3 points of margin over
# the closest false positive in the strain set.
#
# It is still a judgement call at the top end. Of the six genomes in
# test_isolates/, none of which is in strains.csv, four come out novel at
# 98.6-99.0 and two land above the line:
#
#   GCF_000240185.1 -> Kpcas054     99.71   inherits 46 Valencia results
#   GCF_053128315.1 -> Moliner_02   99.74
#
# Those two therefore take on another strain's measured susceptibility, which
# is the whole benefit of the step and also its whole risk. Raising this to
# 99.9 sends all six to tier 3 instead. Kept at 99.5 deliberately.
ANI_SAME_STRAIN = 99.5


def warn(msg): print(f"  [skip] {msg}", file=sys.stderr)


def run_kaptive(assembly, threads=4):
    """K and O loci. Required: everything downstream keys on k_locus."""
    if shutil.which("kaptive") is None:
        sys.exit("kaptive not found. pip install kaptive")
    out = {}
    with tempfile.TemporaryDirectory() as tmp:
        for locus, db in (("K", "kpsc_k"), ("O", "kpsc_o")):
            tsv = Path(tmp) / f"{locus}.tsv"
            p = subprocess.run(["kaptive", "assembly", db, str(assembly),
                                "-o", str(tsv), "-t", str(threads)],
                               capture_output=True, text=True)
            if p.returncode:
                if locus == "K": sys.exit(f"kaptive failed on the K locus:\n{p.stderr[-1500:]}")
                warn(f"kaptive failed on the O locus: {p.stderr.strip().splitlines()[-1:]}")
                continue
            row = next(csv.DictReader(open(tsv), delimiter="\t"))
            out[f"{locus.lower()}_locus"]     = row.get("Best match locus", "")
            out[f"{locus.lower()}_type"]      = row.get("Best match type", "")
            out[f"{locus.lower()}_confidence"] = row.get("Match confidence", "")
    return out


def predict_proteins(genome, out_faa):
    """CDS calling with the pyrodigal library, so no CLI is needed."""
    try:
        import pyrodigal
    except ImportError:
        warn("pyrodigal not installed: no CDS, so no defence systems")
        return None
    seqs, cur = {}, None
    for line in open(genome):
        if line.startswith(">"): cur = line[1:].split()[0]; seqs[cur] = []
        else: seqs[cur].append(line.strip())
    finder = pyrodigal.GeneFinder(meta=True)
    n = 0
    with open(out_faa, "w") as fh:
        for cid, parts in seqs.items():
            for i, g in enumerate(finder.find_genes("".join(parts)), 1):
                n += 1
                fh.write(f">{cid}_{i}\n{g.translate()}\n")
    print(f"  pyrodigal: {n} proteins")
    return out_faa


def run_defense_finder(faa, workdir, workers=2):
    if faa is None: return [], {}
    if shutil.which("defense-finder") is None:
        warn("defense-finder not installed: defense_systems will be empty")
        return [], {}
    out = Path(workdir) / "defensefinder"; out.mkdir(parents=True, exist_ok=True)
    p = subprocess.run(["defense-finder", "run", str(faa), "-o", str(out), "-w", str(workers)],
                       capture_output=True, text=True)
    if p.returncode:
        warn(f"defense-finder failed: {p.stderr.strip().splitlines()[-1:]}")
        return [], {}
    hits = list(out.glob("*_defense_finder_systems.tsv"))
    if not hits: return [], {}
    rows = list(csv.DictReader(open(hits[0]), delimiter="\t"))
    subtypes = [r["subtype"] for r in rows if r.get("subtype")]
    counts = {}
    for s in subtypes: counts[s] = counts.get(s, 0) + 1
    return sorted(set(subtypes)), counts


# ------------------------------------------------------------ host matching

def _reference_genomes():
    return sorted(p for p in STRAIN_GENOMES.glob("*.fasta"))


def _ensure_sketch():
    """Build the Mash sketch of the reference strains if it is missing or stale.

    Staleness is judged by how many genomes the sketch holds against how many
    are on disk, which is enough: genomes are added, never edited in place.
    """
    refs = _reference_genomes()
    if not refs:
        warn(f"no reference genomes in {STRAIN_GENOMES}")
        return None
    if SKETCH.exists():
        p = subprocess.run(["mash", "info", "-t", str(SKETCH)],
                           capture_output=True, text=True)
        if p.returncode == 0 and len(p.stdout.strip().splitlines()) - 1 == len(refs):
            return SKETCH
        print(f"  mash: sketch is stale, rebuilding over {len(refs)} genomes")
    else:
        print(f"  mash: sketching {len(refs)} reference genomes (once)")
    p = subprocess.run(["mash", "sketch", "-o", str(SKETCH.with_suffix(""))]
                       + [str(r) for r in refs], capture_output=True, text=True)
    if p.returncode:
        warn(f"mash sketch failed: {p.stderr.strip()[-300:]}")
        return None
    return SKETCH


def run_mash_search(query, top=5):
    """[(strain_id, distance)] for the nearest reference genomes, nearest first."""
    if shutil.which("mash") is None:
        warn("mash not installed: no genome-distance host match "
             "(conda install -c bioconda mash)")
        return []
    sketch = _ensure_sketch()
    if sketch is None:
        return []
    p = subprocess.run(["mash", "dist", str(sketch), str(query)],
                       capture_output=True, text=True)
    if p.returncode:
        warn(f"mash dist failed: {p.stderr.strip()[-300:]}")
        return []
    hits = []
    for line in p.stdout.splitlines():
        f = line.split("\t")
        if len(f) < 3:
            continue
        # `mash dist sketch query` puts the reference first, the query second.
        try:
            hits.append((Path(f[0]).stem, float(f[2])))
        except ValueError:
            continue
    hits.sort(key=lambda h: h[1])
    return hits[:top]


def run_fastani(query, reference):
    """ANI percentage, or None if fastANI is absent or declines to report."""
    exe = shutil.which("fastANI") or shutil.which("fastani")
    if exe is None:
        warn("fastANI not installed: the mash match cannot be confirmed "
             "(conda install -c bioconda fastani)")
        return None
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "ani.txt"
        p = subprocess.run([exe, "-q", str(query), "-r", str(reference),
                            "-o", str(out)], capture_output=True, text=True)
        if p.returncode or not out.exists():
            warn(f"fastANI failed: {p.stderr.strip()[-300:]}")
            return None
        for line in open(out):
            f = line.split("\t")
            if len(f) >= 3:
                try:
                    return float(f[2])
                except ValueError:
                    pass
    # fastANI prints nothing when the two genomes are too far apart to align.
    return None


def match_database_host(genome, strain_id):
    """Which database strain this isolate is, if any.

    Returns the fields the profile carries. Three outcomes:

      mash and fastANI both ran   the real answer, ANI-gated
      only mash ran               nearest neighbour reported, match undecided,
                                  so it falls back to the name
      neither ran                 the name is all there is, which is what the
                                  pipeline did before v2
    """
    out = {"best_database_host": "", "mash_distance": None, "ani": None,
           "database_match": False, "host_match_method": "none"}

    known = {p.stem for p in _reference_genomes()}

    hits = run_mash_search(genome)
    if not hits:
        # No mash. The filename is the only evidence, and it is evidence: the
        # UI and the CLI are both usually pointed at a database genome.
        if strain_id in known:
            out.update(best_database_host=strain_id, database_match=True,
                       host_match_method="strain name")
            print(f"  host match: {strain_id} by name (mash unavailable)")
        else:
            print(f"  host match: none. {strain_id} is not a database strain name "
                  f"and mash is unavailable, so the isolate is treated as novel")
        return out

    best, dist = hits[0]
    out.update(best_database_host=best, mash_distance=dist,
               host_match_method="mash")
    print(f"  mash: nearest is {best} at distance {dist:.4f}" +
          (f", then " + ", ".join(f"{s} {d:.4f}" for s, d in hits[1:3]) if len(hits) > 1 else ""))

    ani = run_fastani(genome, STRAIN_GENOMES / f"{best}.fasta")
    if ani is None:
        # Mash alone is not enough to claim identity, but refusing to match
        # would throw away a correct name match. Fall back to the name.
        if strain_id in known and strain_id == best:
            out.update(database_match=True, host_match_method="mash + strain name")
            print(f"  host match: {best}, confirmed by name (fastANI unavailable)")
        else:
            print(f"  host match: undecided. {best} is nearest but fastANI is "
                  f"unavailable to confirm it, so the isolate is treated as novel")
        return out

    out.update(ani=ani, database_match=ani >= ANI_SAME_STRAIN,
               host_match_method="mash + fastANI")
    if out["database_match"]:
        print(f"  host match: {best}, ANI {ani:.2f}% -> the same strain")
    else:
        print(f"  host match: nearest is {best} at ANI {ani:.2f}%, below "
              f"{ANI_SAME_STRAIN}% -> treated as a novel isolate")
    return out


def known_interactions(strain_id):
    """What has already been measured against this strain, if anything.

    Straight out of the v2 notebook's interaction-lookup cell. Nothing
    downstream scores from these: score_phages re-reads the interaction tables
    itself. They go in the profile so the report can say, before any scoring,
    how much measured evidence this isolate has.
    """
    out = {"known_interactions": 0,
           "known_susceptible_phages": [], "known_resistant_phages": []}
    if not strain_id or not INTERACTIONS.exists():
        return out
    sus, res, n = set(), set(), 0
    for r in csv.DictReader(open(INTERACTIONS)):
        if str(r.get("strain_id")) != str(strain_id):
            continue
        # One row per pair, so the two collections are read the same way.
        # KlebPhaCol ran LB and TSB; lysis in either medium counts as lysis.
        if r.get("tested_by") == "valencia":
            lab = str(r.get("val_spot_label") or "").strip()
            outcome = {"1": "lysis", "1.0": "lysis",
                       "0": "no_lysis", "0.0": "no_lysis"}.get(lab, "")
        else:
            outs = {str(r.get(c) or "").strip()
                    for c in ("kpc_lb_outcome", "kpc_tsb_outcome")}
            outcome = ("lysis" if "lysis" in outs else
                       "no_lysis" if "no_lysis" in outs else "")
        # `undetermined` in every medium is an attempt, not evidence, so it is
        # not counted. interactions.csv keeps those rows, so they are skipped
        # here rather than in the table.
        if not outcome:
            continue
        n += 1
        (sus if outcome == "lysis" else res).add(r["phage_id"])
    out.update(known_interactions=n, known_susceptible_phages=sorted(sus),
               known_resistant_phages=sorted(res))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("genome")
    ap.add_argument("-o", "--out", default="host_profile.json")
    ap.add_argument("--strain-id", default=None,
                    help="defaults to the genome filename stem")
    ap.add_argument("-t", "--threads", type=int, default=4)
    ap.add_argument("--no-host-match", action="store_true",
                    help="skip mash/fastANI and key on the strain name alone")
    a = ap.parse_args()

    strain_id = a.strain_id or Path(a.genome).stem
    print(f"profiling {strain_id}")
    profile = {"strain_id": strain_id}
    profile.update(run_kaptive(a.genome, a.threads))
    print(f"  kaptive: {profile.get('k_locus','?')} / {profile.get('o_locus','?')}")

    with tempfile.TemporaryDirectory() as tmp:
        faa = predict_proteins(a.genome, os.path.join(tmp, "proteins.faa"))
        systems, counts = run_defense_finder(faa, tmp)
        profile["defense_systems"] = systems
        profile["defense_counts"]  = counts
        profile["defense_system_count"] = len(systems)
        print(f"  defence systems: {len(systems)}")

    if a.no_host_match:
        known = {p.stem for p in _reference_genomes()}
        profile.update(best_database_host=strain_id if strain_id in known else "",
                       mash_distance=None, ani=None,
                       database_match=strain_id in known,
                       host_match_method="strain name (--no-host-match)")
    else:
        profile.update(match_database_host(a.genome, strain_id))

    # Measured evidence is looked up for whichever strain the match settled on.
    profile.update(known_interactions(
        profile["best_database_host"] if profile["database_match"] else strain_id))
    print(f"  known interactions: {profile['known_interactions']} "
          f"({len(profile['known_susceptible_phages'])} susceptible, "
          f"{len(profile['known_resistant_phages'])} resistant)")

    json.dump(profile, open(a.out, "w"), indent=2)
    print(f"wrote {a.out}")


if __name__ == "__main__":
    main()
