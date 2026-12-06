#!/usr/bin/env python3
"""
PhageFishing - cocktail formulation + ranking engine.

Input : a host profile (one strain) + scored phage candidates
Output: ranked cocktails of 1-3 phages, each with a reason trace

This module does NOT score individual phages. It consumes the common
0-100 phage score produced upstream by tier 2a / 2b / 3 and turns a
list of scored phages into ranked cocktails.

Safety neither gates nor scores. Every phage is eligible whatever its flags,
and flags carry zero weight in the ranking. They are collected and reported at
the end of the run by Cocktail.safety_report(), so the decision stays with the
clinician rather than being made silently by a threshold or nudged by a
weight. A phage with no screening decision is flagged UNSCREENED rather than
treated as clean.
"""

from __future__ import annotations
from dataclasses import dataclass, field
from itertools import combinations
import os
import sys

# scripts/_catalogs.py holds the project's one anti-defence vocabulary, read
# from databases/catalogs/. It imports nothing from this package, so there is
# no cycle: _tier2_common reaches into formulator/ for this module, and this
# module reaches up to scripts/ for the catalogs.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import _catalogs  # noqa: E402

# ----------------------------------------------------------------- config

class Config:
    # hard constraints
    MIN_PHAGE_SCORE   = 40.0   # drop candidates below this (0-100)
    MAX_SIZE          = 3
    MAX_SIMILARITY    = 0.80   # two members may not be this alike
    MAX_OVERLAP       = 0.50   # two *returned* cocktails may not share this much

    # Safety is NOT a gate and NOT a weight: W_SAFETY is 0.00, so these
    # deductions reach the reader through safety_report() and change no
    # ranking. Tier 1's penalty enters the score upstream instead, through
    # preliminary_score, which every tier now starts from.
    SAFETY_DEDUCTIONS = {
        "TOXIN_GENE":     50,   # virulence factor / toxin hit
        "AMR_GENE":       40,   # resistance gene that could be mobilised
        "INTEGRASE":      30,   # lysogeny machinery
        "TEMPERATE":      30,   # lifestyle call, transduction risk
        "SCREEN_EXCLUDE": 50,   # reported only: an excluded phage now scores 0
                                #   on every tier (base 0), so it sits below
                                #   MIN_PHAGE_SCORE and never reaches a cocktail
        "SCREEN_REVIEW":  15,   # tier 1 wants a human to look
        "SCREEN_CAUTION": 10,   # tier 1 noted something minor
        "UNSCREENED":     20,   # no screening decision at all: unknown
    }

    # objective weights (sum of w_* = 1.0)
    W_EFFICACY        = 0.56   # will the cocktail clear the strain
    W_DEFENCE         = 0.22   # does it counter the strain's defence systems
    W_DIVERSITY       = 0.22   # are the members structurally orthogonal

    # Safety does NOT influence ranking. It is computed, carried and reported
    # at the end of the run, and nothing else. Set this above 0 to let it
    # affect the objective again; the other three weights were scaled up
    # proportionally from 0.50/0.20/0.20 when it was removed.
    W_SAFETY          = 0.00

    # cost of each phage beyond the first: manufacturing, QC, regulatory.
    # This is the tiebreak between 1 excellent phage and 3 mediocre ones.
    SIZE_PENALTY      = 0.04

    # how much a redundant phage is discounted inside the noisy-OR
    REDUNDANCY_WEIGHT = 1.0


# ----------------------------------------------------------------- inputs

@dataclass
class HostProfile:
    strain_id: str
    k_locus: str = ""                      # Kaptive locus call, e.g. "KL68"
    k_type: str = ""                       # Kaptive type call, e.g. "Capsule null"
    o_locus: str = ""
    defense_systems: set[str] = field(default_factory=set)

    @property
    def has_capsule(self) -> bool:
        """Carrying a K locus is not the same as expressing a capsule.

        Kaptive reports the locus and the type separately: KLEB11 is
        k_locus KL68 with k_type "Capsule null", meaning the locus is there
        but no capsule is produced. Reading only k_locus would force every
        cocktail for such a strain to include a depolymerase-carrying phage,
        when there is no capsule to degrade. Non-capsulated Klebsiella is
        precisely the case Beamud et al. report as broadly phage-susceptible.
        """
        t = (self.k_type or "").strip().lower()
        if "null" in t or "no capsule" in t:
            return False
        k = (self.k_locus or "").strip().lower()
        return bool(k) and "null" not in k and k not in ("na", "none", "-", "nan")


@dataclass
class PhageCandidate:
    phage_id: str
    score: float                            # common 0-100 score from upstream
    safety_flags: set[str] = field(default_factory=set)
    safety_score: float | None = None       # override; otherwise from flags

    depolymerase_count: int = 0
    depolymerase_confirmed: bool = False
    anti_defence_genes: set[str] = field(default_factory=set)

    lysed_k_types: set[str] = field(default_factory=set)   # empirical K spectrum
    lysed_strains: set[str] = field(default_factory=set)   # empirical host set
    genus: str = ""
    family: str = ""
    rbp_group: str = ""     # phages sharing one have identical RBPs; see similarity()

    @property
    def p(self) -> float:
        """The common score on 0-1, for the noisy-OR in efficacy().

        NOT a lysis probability, and further from one since tier 1's screening
        base reached every tier: it carries that base, tier 3's -20 handicap,
        and tier 2's depolymerase and anti-defence bands. A tier 3 phage the
        model puts at p=0.987 arrives here at 0.587 on a base-80 phage. Read
        `detail` for the model's own number.
        """
        return max(0.0, min(1.0, self.score / 100.0))

    def safety_value(self, cfg=None) -> float:
        """0-100. Derived from flags unless an explicit score was supplied.

        Nothing is excluded or re-ranked on this number. It is reported, and
        that is all, so a flagged phage competes purely on efficacy and the
        reader decides what the flags mean.
        """
        if self.safety_score is not None:
            return self.safety_score
        cfg = cfg or Config
        d = sum(cfg.SAFETY_DEDUCTIONS.get(f, 10) for f in self.safety_flags)
        return max(0.0, 100.0 - d)

    @property
    def safety_pass(self) -> bool:
        """Kept so older callers still work. True = nothing flagged at all."""
        return not self.safety_flags

    @property
    def targets_capsule(self) -> bool:
        """A phage with a depolymerase degrades capsule to reach its receptor."""
        return self.depolymerase_confirmed or self.depolymerase_count > 0

    @property
    def anti_defence_families(self) -> set[str]:
        """Which defence families this phage's anti-defence genes counter."""
        return families_from_genes(self.anti_defence_genes)


# ----------------------------------------------------------------- flags

def flags_from_row(row: dict) -> set[str]:
    """Safety flags for one row of databases/phages/phages.csv.

    Reads the merged profile library, where `screening_decision` is filled for
    all 167 phages, so nothing is UNSCREENED any more. UNSCREENED is still
    emitted if the column is ever missing, because a blank must never read as
    clean.

    `lifestyle` has six spellings in the database (Virulent, Virulent
    (BACPHLIP), Temperate, Temperate (Townsend et al. 2021), Lytic (Townsend
    et al. 2021), blank), so it is matched on substring, not equality.
    """
    def truthy(c):
        return str(row.get(c, "")).strip().lower() in ("true", "yes", "1")
    def blank(c):
        return str(row.get(c, "")).strip() in ("", "NaN", "nan", "None", "[]")

    f = set()
    if truthy("amr_gene_hit"):                      f.add("AMR_GENE")
    if truthy("vfdb_toxin_hit") or truthy("confirmed_toxin_hit"):
        f.add("TOXIN_GENE")
    if truthy("integrase_hit"):                     f.add("INTEGRASE")
    if "temperate" in str(row.get("lifestyle", "")).lower():
        f.add("TEMPERATE")

    d = str(row.get("screening_decision", "")).strip().upper()
    if d == "EXCLUDE":   f.add("SCREEN_EXCLUDE")
    elif d == "REVIEW":  f.add("SCREEN_REVIEW")
    elif d == "CAUTION": f.add("SCREEN_CAUTION")
    if blank("screening_decision"):
        f.add("UNSCREENED")
    return f


# ------------------------------------------------------------- similarity

def jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


# Taxonomy placeholders. phages.csv uses several spellings for "we do not know"
# ("unclassified", "Unclassified*", blank). Compared raw these collide: two
# phages both labelled unclassified scored 0.75 as though congeneric, which
# cut diversity() and applied a 75% redundancy discount in efficacy() to pairs
# that are not even in the same family. Treated as missing instead.
_UNKNOWN_TAXON = {"", "unclassified", "unknown", "na", "none", "nan", "-", "n/a"}


def _taxon(value: str) -> str:
    """A taxon name, or "" when the field is a placeholder for unknown."""
    v = (value or "").strip().rstrip("*").strip().lower()
    return "" if v in _UNKNOWN_TAXON else v


def similarity(x: PhageCandidate, y: PhageCandidate) -> float:
    """
    How interchangeable are two phages? 1.0 = redundant, 0.0 = orthogonal.

    Preference order, most empirical first:
      0. identical RBPs: same receptor, so they fail together
      1. overlap in the strains they actually lyse
      2. overlap in the K-types they lyse (depolymerase specificity proxy)
      3. taxonomy, when no interaction data exists for either

    Rule 0 outranks the measured host sets on purpose. Two phages in one
    rbp_group bind through the same receptor-binding protein, so one is no
    insurance against resistance to the other, however different the strain
    lists they were tested against happen to look. Without it, Roth26, Roth88
    and Roth90 (all RBPGRP_105) shared only 3 of 5 recorded hosts, scored 0.60
    and travelled into the same returned cocktail. A blank group means no RBP
    was detected, which is unknown rather than identical, so it falls through.
    """
    if x.rbp_group and x.rbp_group == y.rbp_group:
        return 1.0

    if x.lysed_strains and y.lysed_strains:
        host = jaccard(x.lysed_strains, y.lysed_strains)
        ktype = jaccard(x.lysed_k_types, y.lysed_k_types)
        return max(host, 0.7 * ktype)

    if x.lysed_k_types and y.lysed_k_types:
        return jaccard(x.lysed_k_types, y.lysed_k_types)

    gx, gy = _taxon(x.genus), _taxon(y.genus)
    if gx and gx == gy:
        return 0.75
    fx, fy = _taxon(x.family), _taxon(y.family)
    if fx and fx == fy:
        return 0.50
    return 0.25          # unknown: assume mildly correlated, never independent


# ------------------------------------------------------------- components

def efficacy(members: list[PhageCandidate], cfg=Config) -> float:
    """
    How well the cocktail is expected to clear the strain, on 0-1.

    Not a calibrated probability: it combines the common scores, which carry
    tier 1 screening and the tier bands as well as lysis evidence. See
    PhageCandidate.p.

    Independent phages combine as noisy-OR: P(fail) = prod(1 - p_i).
    But phages sharing a receptor fail together, so each phage is
    discounted by how similar it is to a stronger phage already counted.
    A duplicate therefore contributes almost nothing.
    """
    if not members:
        return 0.0
    ranked = sorted(members, key=lambda m: m.p, reverse=True)
    p_fail = 1.0
    for i, m in enumerate(ranked):
        redundancy = max((similarity(m, o) for o in ranked[:i]), default=0.0)
        p_eff = m.p * (1.0 - cfg.REDUNDANCY_WEIGHT * redundancy)
        p_fail *= (1.0 - max(0.0, p_eff))
    return 1.0 - p_fail


def defence_coverage(members: list[PhageCandidate], host: HostProfile) -> float:
    """
    Fraction of the strain's *counterable* defence systems that the
    cocktail counters.

    Scored against counterable systems, not all of them: strains carry a
    median of 17 defence systems while known anti-defence genes target only
    a few families, so scoring against all 17 would floor every cocktail
    at zero and stop discriminating.
    """
    if not host.defense_systems:
        return 1.0                      # nothing to evade

    covered_by_any = {d for m in members
                      for fam in m.anti_defence_families
                      for d in host.defense_systems if counters(fam, d)}

    # which of the host's systems could any anti-defence family touch at all
    counterable = {d for fam in KNOWN_ANTI_DEFENCE_FAMILIES
                   for d in host.defense_systems if counters(fam, d)}

    if not counterable:
        return 1.0                      # no phage could counter any of them
    return len(covered_by_any) / len(counterable)


# The anti-defence vocabulary lives in databases/catalogs/ and is loaded by
# scripts/_catalogs.py, which both tier 2 and this module read, so a phage
# cannot count as countering a system in one place and not the other.
#
# It used to be a literal dict here, because the two catalog spreadsheets the
# notebooks referred to were not part of the project. They are now, so the
# table is gone and the categories come from the data. The names below are
# kept pointing at the catalog so every caller and every test keeps working.
#
# One thing did change in the move: the vocabulary. The old table named
# defence FAMILIES ("CBASS", "RM"); the catalogs name ANTI-DEFENCE CATEGORIES
# ("anti-CBASS", "anti-restriction"). Both sides of every comparison moved
# together, so `counters()` answers the same question as before.
ANTI_DEFENCE_GENE_FAMILY      = _catalogs.GENE_CATEGORY
KNOWN_ANTI_DEFENCE_FAMILIES   = _catalogs.KNOWN_CATEGORIES
counters                      = _catalogs.counters
families_from_genes           = _catalogs.categories_from_genes


def diversity(members: list[PhageCandidate]) -> float:
    """1 - mean pairwise similarity. A single phage scores 0 (no diversity)."""
    if len(members) < 2:
        return 0.0
    sims = [similarity(a, b) for a, b in combinations(members, 2)]
    return 1.0 - (sum(sims) / len(sims))


def safety_margin(members: list[PhageCandidate], cfg=Config) -> float:
    """The cocktail is only as safe as its least safe member."""
    if not members:
        return 0.0
    return min(m.safety_value(cfg) for m in members) / 100.0


# ---------------------------------------------------------------- cocktail

@dataclass
class Cocktail:
    members: list[PhageCandidate]
    host: HostProfile
    cfg: type = Config

    efficacy: float = 0.0
    defence: float = 0.0
    diversity: float = 0.0
    safety: float = 0.0
    objective: float = 0.0
    reasons: list[str] = field(default_factory=list)

    def evaluate(self) -> "Cocktail":
        c = self.cfg
        self.efficacy  = efficacy(self.members, c)
        self.defence   = defence_coverage(self.members, self.host)
        self.diversity = diversity(self.members)
        self.safety    = safety_margin(self.members, c)

        self.objective = (
            c.W_EFFICACY  * self.efficacy  +
            c.W_DEFENCE   * self.defence   +
            c.W_DIVERSITY * self.diversity +
            c.W_SAFETY    * self.safety
        ) - c.SIZE_PENALTY * (len(self.members) - 1)

        self.reasons = self._explain()
        return self

    def _explain(self) -> list[str]:
        out = []
        ranked = sorted(self.members, key=lambda m: m.p, reverse=True)
        for i, m in enumerate(ranked):
            bits = [f"score {m.score:.0f}"]
            if m.targets_capsule and self.host.has_capsule:
                bits.append("depolymerase" +
                            (" (confirmed)" if m.depolymerase_confirmed else ""))
            elif m.targets_capsule:
                bits.append("depolymerase, unused here (no capsule)")
            elif not self.host.has_capsule:
                bits.append("capsule-independent")
            hit = {d for f in m.anti_defence_families
                   for d in self.host.defense_systems if counters(f, d)}
            if hit:
                bits.append("counters " + ", ".join(sorted(hit)[:3]))
            if i > 0:
                red = max(similarity(m, o) for o in ranked[:i])
                bits.append(f"{(1-red)*100:.0f}% orthogonal to the above")
            if m.safety_flags:
                bits.append("FLAGGED: " + ", ".join(sorted(m.safety_flags)))
            out.append(f"{m.phage_id}: " + "; ".join(bits))
        return out

    @property
    def size(self) -> int:
        return len(self.members)

    @property
    def flags(self) -> set[str]:
        """Every safety flag carried by any member."""
        return {f for m in self.members for f in m.safety_flags}

    def safety_report(self) -> list[dict]:
        """Per-member safety detail, for the end of the pipeline.

        Nothing here was used to exclude anything. It exists so the final
        report can show what is known, what is flagged, and what was never
        screened, for every phage in the recommendation.
        """
        return [{
            "phage_id":     m.phage_id,
            "safety_score": m.safety_value(self.cfg),
            "flags":        sorted(m.safety_flags),
            "screened":     "UNSCREENED" not in m.safety_flags,
        } for m in sorted(self.members, key=lambda x: x.safety_value(self.cfg))]

    def __repr__(self):
        ids = " + ".join(m.phage_id for m in self.members)
        fl = f" flags={len(self.flags)}" if self.flags else ""
        return (f"<Cocktail [{ids}] obj={self.objective:.3f} "
                f"eff={self.efficacy:.2f} def={self.defence:.2f} "
                f"div={self.diversity:.2f} saf={self.safety:.2f}{fl}>")


# --------------------------------------------------------- hard constraints

def violations(members: list[PhageCandidate], host: HostProfile,
               cfg=Config) -> list[str]:
    """Return the reasons this combination is not allowed. Empty = allowed."""
    v = []

    if not 1 <= len(members) <= cfg.MAX_SIZE:
        v.append(f"size {len(members)} outside 1-{cfg.MAX_SIZE}")

    for m in members:
        # Safety is deliberately NOT a hard constraint. A flagged phage stays
        # eligible and is reported with its flags; the decision is clinical,
        # not automatic.
        if m.score < cfg.MIN_PHAGE_SCORE:
            v.append(f"{m.phage_id} below score threshold "
                     f"({m.score:.0f} < {cfg.MIN_PHAGE_SCORE:.0f})")

    # rule 1: a capsulated strain needs at least one capsule-degrading phage
    if host.has_capsule and not any(m.targets_capsule for m in members):
        v.append(f"strain has a capsule ({host.k_locus}) but no member "
                 f"carries a depolymerase")

    # rules 2 and 3: no two members may be near-duplicates
    for a, b in combinations(members, 2):
        s = similarity(a, b)
        if s > cfg.MAX_SIMILARITY:
            v.append(f"{a.phage_id} and {b.phage_id} are {s*100:.0f}% alike "
                     f"(max {cfg.MAX_SIMILARITY*100:.0f}%)")
    return v


# ------------------------------------------------------------- the engine

def best_per_size(host: HostProfile,
                  candidates: list[PhageCandidate],
                  cfg=Config) -> dict[int, "Cocktail"]:
    """The strongest legal cocktail at each size, 1 to MAX_SIZE.

    Two- and three-phage cocktails score within half a percent of each other,
    because efficacy saturates after the second phage. That means SIZE_PENALTY,
    a constant, decides the size rather than the evidence. Reporting the best
    option at each size makes the near-tie visible and leaves the trade
    (one more phage to manufacture, against more target diversity) to a person.

    One phage does lose on merit, and clearly: 0.75 against 0.94 on our test
    strain. That distinction is real and the ranking still shows it.
    """
    best: dict[int, Cocktail] = {}
    pool = sorted([c for c in candidates if c.score >= cfg.MIN_PHAGE_SCORE],
                  key=lambda c: c.score, reverse=True)
    for size in range(1, cfg.MAX_SIZE + 1):
        for combo in combinations(pool, size):
            if violations(list(combo), host, cfg):
                continue
            c = Cocktail(list(combo), host, cfg).evaluate()
            if size not in best or c.objective > best[size].objective:
                best[size] = c
    return best


def formulate(host: HostProfile,
              candidates: list[PhageCandidate],
              cfg=Config,
              top_n: int = 10) -> tuple[list[Cocktail], dict]:
    """
    Enumerate every legal cocktail of 1..MAX_SIZE phages and rank them.

    Returns (ranked cocktails, diagnostics).
    """
    pool = [c for c in candidates if c.score >= cfg.MIN_PHAGE_SCORE]

    flag_census: dict[str, int] = {}
    for c in candidates:
        for f in c.safety_flags:
            flag_census[f] = flag_census.get(f, 0) + 1

    diag = {
        "candidates_in":      len(candidates),
        "flagged":            sum(1 for c in candidates if c.safety_flags),
        "flag_census":        flag_census,
        "below_threshold":    sum(1 for c in candidates
                                  if c.score < cfg.MIN_PHAGE_SCORE),
        "pool":               len(pool),
        "host_has_capsule":   host.has_capsule,
        "capsule_phages":     sum(1 for c in pool if c.targets_capsule),
        "enumerated":         0,
        "legal":              0,
        "no_candidates":      False,
        "reason":             "",
    }

    legal: list[Cocktail] = []
    for size in range(1, cfg.MAX_SIZE + 1):
        for combo in combinations(pool, size):
            diag["enumerated"] += 1
            if violations(list(combo), host, cfg):
                continue
            legal.append(Cocktail(list(combo), host, cfg).evaluate())

    diag["legal"] = len(legal)

    if not legal:
        diag["no_candidates"] = True
        if not pool:
            diag["reason"] = "no phage reached the score threshold"
        elif host.has_capsule and diag["capsule_phages"] == 0:
            diag["reason"] = (f"strain is capsulated ({host.k_locus}) and no "
                              f"surviving phage carries a depolymerase")
        else:
            diag["reason"] = "every combination violated a hard constraint"
        return [], diag

    legal.sort(key=lambda c: c.objective, reverse=True)

    # Thousands of legal cocktails differ by one swapped member and are the
    # same clinical recommendation. Return genuinely distinct options only.
    distinct: list[Cocktail] = []
    for c in legal:
        ids = {m.phage_id for m in c.members}
        clash = False
        for d in distinct:
            other = {m.phage_id for m in d.members}
            # fraction of the SMALLER cocktail that is shared
            if len(ids & other) / min(len(ids), len(other)) >= cfg.MAX_OVERLAP:
                clash = True
                break
        if clash:
            continue
        distinct.append(c)
        if len(distinct) >= top_n:
            break

    diag["distinct"] = len(distinct)
    return distinct, diag
