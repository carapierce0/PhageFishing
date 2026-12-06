#!/usr/bin/env python3
"""The project's one anti-defence vocabulary, read from databases/catalogs/.

Two tables, both from the collaborators' spreadsheets:

    defense_catalog.csv           host defence system -> antidefense_category
    antidefense_gene_catalog.csv  phage gene          -> antidefense_category

They meet in the middle: a phage helps against a host system when the category
the system needs is a category the phage's genes provide. Before these files
existed the mapping was a hand-written table inside cocktail.py, and
_tier2_common borrowed it so the two could not disagree. The tables replace
that table; everything still goes through `counters()` and
`categories_from_genes()`, so there is still exactly one vocabulary.

"unknown" is a real value in both files and means "nobody established what
this counters". It is dropped on both sides rather than matched, so an unknown
host system is not counterable and an unknown phage gene earns no credit. That
is the notebooks' rule (`if str(x).lower() != "unknown"`) and it fixes a
documented problem with the old code: a strain carrying 17 defence systems
always took the -5 anti-defence penalty, because nothing in the library
touches PDC-S07 or Shango and "covers them all" could never be satisfied.

THE CATALOG IS NOT COMPLETE, AND THE FALLBACK IS NOT OPTIONAL.
Measured 2026-12-06. defense_catalog.csv lists 72 systems. Against what
DefenseFinder produces now, which is what a live run compares, it covers 28 of
the 36 distinct names in the 24 stored runs. Against the `defense_systems`
column of strains.csv it covers only 43 of 153, but that column uses an older
DefenseFinder naming and nothing in the pipeline reads it, so it is the stale
side of the comparison, not the catalog.

What the catalog still leaves out includes common systems:

    PDC-S07   68 strains        RM_Type_IV   57 strains
    PDC-S12   68 strains        RM_Type_II   37 strains
    VSPR      67 strains        SoFic        36 strains

Its host_count column sums to 185 against 1286 system occurrences in
strains.csv, so it was built from a different and smaller defence call than
that table. So `counters()` asks the catalog first and falls back to matching
the system's name against the catalog's own defense_category vocabulary, which
is what the code did before these files arrived. The fallback is what still
classifies R-M: it carries 204 strains.csv occurrences the catalog does not
list. Catalog where it speaks, name where it does not.
"""
import csv
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
CATALOGS = os.path.abspath(os.path.join(HERE, "..", "databases", "catalogs"))

UNKNOWN = "unknown"


def _rows(name):
    path = os.path.join(CATALOGS, name)
    if not os.path.exists(path):
        return []
    with open(path, newline="") as fh:
        return list(csv.DictReader(fh))


def _clean(v):
    v = str(v or "").strip()
    return "" if v.lower() in ("", "nan", "none", "na", "-") else v


# ----------------------------------------------------------- the two tables

# host defence system -> the anti-defence category that counters it
SYSTEM_CATEGORY = {}
# host defence system -> its broad family, e.g. Restriction / CRISPR / BREX
SYSTEM_FAMILY = {}
for _r in _rows("defense_catalog.csv"):
    _sys = _clean(_r.get("host_defense_system"))
    if not _sys:
        continue
    SYSTEM_CATEGORY[_sys] = _clean(_r.get("antidefense_category")) or UNKNOWN
    SYSTEM_FAMILY[_sys] = _clean(_r.get("defense_category")) or UNKNOWN

# phage anti-defence gene -> the category it provides
GENE_CATEGORY = {}
# and how sure the collaborators are, kept so the report can say so
GENE_CONFIDENCE = {}
for _r in _rows("antidefense_gene_catalog.csv"):
    _g = _clean(_r.get("phage_gene"))
    if not _g:
        continue
    GENE_CATEGORY[_g.lower()] = _clean(_r.get("antidefense_category")) or UNKNOWN
    GENE_CONFIDENCE[_g.lower()] = _clean(_r.get("confidence")) or "unstated"

# Every category some phage gene in the library can actually provide. Derived,
# never hand-maintained, and "unknown" is not one of them. Recomputed further
# down, once the overrides and the fallbacks below have had their say.
KNOWN_CATEGORIES = {c for c in GENE_CATEGORY.values() if c != UNKNOWN}


# --------------------------------------------- disputed catalog assignments
#
# Three genes where antidefense_gene_catalog.xlsx disagrees with the
# assignment this project used before it arrived, and where the published
# anti-defence literature is on the side of the old assignment:
#
#   acb1, acb2   catalog: anti-BREX.   Acb1 and Acb2 are the two characterised
#                anti-CBASS proteins; "acb" is the abbreviation of anti-CBASS.
#                Taking the catalog literally credits them against BREX_I (1
#                strain) and withdraws credit against CBASS_I and CBASS_II (18
#                strain occurrences) - the opposite of the truth both ways.
#
#   tad1, tad2   catalog: anti-Retron.  Tad1 and Tad2 are anti-Thoeris
#                ("thoeris anti-defence"), confirmed on the DefenseFinder
#                wiki's anti-defence page.
#
#   lar          catalog: anti-Gabija.  Lar is an anti-restriction protein
#                (restriction alleviation).
#
# The .xlsx files are left exactly as sent, and these corrections sit here in
# the open instead of being edited into the collaborators' data. Empty this
# dict to run the catalog verbatim; both behaviours are one line apart. Ask
# the collaborators to confirm, then delete whichever side loses.
DISPUTED_GENE_CATEGORY = {
    "acb1": "anti-CBASS",
    "acb2": "anti-CBASS",
    "tad1": "anti-Thoeris",
    "tad2": "anti-Thoeris",
    "lar":  "anti-restriction",
}

# One library entry fuses Tad2 with AcrIIA7. Credited for Thoeris only: the
# anti-CRISPR half is type II-A and these strains carry type I-E.
DISPUTED_GENE_CATEGORY["tad2_acriia7"] = "anti-Thoeris"


# -------------------------------------- categories nothing can actually reach
#
# A category the gene catalog names but no phage in THIS library can supply.
# It has to come out of the vocabulary, because the vocabulary is the
# denominator: `antidefense_adjustment` only requires a category something
# could counter, and a requirement no phage can ever meet is a flat -5 on
# every phage of the library, which tells them apart no better than dropping
# the term. That is the exact failure the catalogs were adopted to fix, and it
# is how anti-BREX and anti-Retron already behave - they are named by the
# catalog and reach no gene, because DISPUTED_GENE_CATEGORY reassigns
# acb1/acb2 and tad1/tad2 above.
#
#   anti-CRISPR   The catalog lists `acriia7` as anti-CRISPR with confidence
#                 `strong`, so the category entered the vocabulary. But the
#                 library's only carrier is the fused `tad2_acriia7`, on P4a,
#                 P4b, S10a, S11a, S13c and MG972768, and that entry is
#                 deliberately credited for Thoeris only (type II-A against
#                 strains carrying type I-E, just above). So 25 of the 72
#                 strains with defence data required a category no phage could
#                 provide. Measured 2026-12-06: the term was a constant offset
#                 on 35 of those 72 strains, and is now constant on 20.
#
# If a phage carrying a real type I-E inhibitor is ever added, or the
# collaborators split the fused entry, delete the category from here: nothing
# else needs changing.
UNREACHABLE_CATEGORIES = {"anti-CRISPR"}


# ------------------------------------------- genes the catalog does not list
#
# A gene the catalog is silent about is not a gene the catalog calls unknown.
# antidefense_gene_catalog.xlsx has 15 rows; the phage library uses names it
# does not mention at all, and dropping those would withdraw anti-restriction
# credit from 28 phages on the strength of a file that never mentions them.
# So: the catalog wins wherever it speaks, including when it says "unknown",
# and these fill the silence. Same shape as the host side, same reason.
#
# These three are what is left of the pre-catalog table once the catalog's own
# rows are taken out. Standard assignments from the anti-defence literature;
# Ocr and IPI* both inhibit restriction, IPI* the type IV GmrSD specifically.
#
#   alt      IS in the catalog, as unknown, and the catalog is honoured: it
#            used to count as anti-restriction and no longer does. That is
#            the collaborators' call, and it is the one gene where adopting
#            the catalog removes credit on purpose (19 phages carry it).
#
# Two names look like they were meant to be library names and were typed
# slightly differently, which is worth asking about rather than guessing:
#   catalog "asmase" vs the library's "samase"  (10 phages)
#   catalog "gnar1"  vs the library's "gnarl1"  (3 phages)
# Both are "unknown" in the catalog and both earn nothing either way, so the
# ambiguity changes no score today. It would if a later catalog classified
# them.
FALLBACK_GENE_CATEGORY = {
    "dam":    "anti-restriction",
    "samase": "anti-restriction",
    "ipii":   "anti-restriction",
}

for _g, _c in FALLBACK_GENE_CATEGORY.items():
    GENE_CATEGORY.setdefault(_g, _c)
GENE_CATEGORY.update(DISPUTED_GENE_CATEGORY)
KNOWN_CATEGORIES = ({c for c in GENE_CATEGORY.values() if c != UNKNOWN}
                    - UNREACHABLE_CATEGORIES)

# Which category a defence family needs, for the systems the catalog does not
# list. Read off the catalog's own two columns, so it stays in step with it.
FAMILY_CATEGORY = {f.lower(): SYSTEM_CATEGORY[s]
                   for s, f in SYSTEM_FAMILY.items()
                   if f != UNKNOWN and SYSTEM_CATEGORY.get(s, UNKNOWN) != UNKNOWN}

# How a DefenseFinder system name spells its family. The catalog writes
# "Restriction" and "CRISPR"; DefenseFinder writes RM_Type_IV and
# cas_type-I-E, so the two need introducing. Everything here is a word the
# catalog's own defense_category column already uses.
NAME_FAMILY = {
    "RM":       "restriction",
    "CAS":      "crispr",
    "CRISPR":   "crispr",
    "CBASS":    "cbass",
    "GABIJA":   "gabija",
    "THOERIS":  "thoeris",
    "BREX":     "brex",
    "RETRON":   "retron",
}
# anti-CBASS and anti-Thoeris reach the vocabulary only through the disputed
# list above, so give their families a category too. Without this a phage with
# acb1 could not be credited against CBASS_I, which the catalog does not list.
FAMILY_CATEGORY.setdefault("cbass", "anti-CBASS")
FAMILY_CATEGORY.setdefault("thoeris", "anti-Thoeris")


def required_category(system: str) -> str:
    """The anti-defence category a host defence system needs, or "unknown".

    The catalog is asked first. A system it does not list is read from its
    name, which is how the ~110 systems missing from the catalog still get
    classified. See the module docstring for why that matters.
    """
    s = _clean(system)
    if not s:
        return UNKNOWN
    hit = SYSTEM_CATEGORY.get(s)
    if hit and hit != UNKNOWN:
        return hit
    if hit == UNKNOWN:
        # The catalog lists it and says nobody knows. That is an answer, but
        # the name may still carry a family the catalog classifies elsewhere
        # (CBASS_I_TM is listed as unknown while Restriction systems are not),
        # so fall through rather than stopping here.
        pass
    for word in re.split(r"[^A-Za-z0-9]+", s.upper()):
        fam = NAME_FAMILY.get(word)
        if fam and fam in FAMILY_CATEGORY:
            return FAMILY_CATEGORY[fam]
    return UNKNOWN


def counterable(system: str) -> bool:
    """Could any phage gene in the library counter this system at all?"""
    return required_category(system) in KNOWN_CATEGORIES


def counters(category: str, system: str) -> bool:
    """Does an anti-defence `category` counter the host defence `system`?

    Kept under the name and signature cocktail.py has always used, so the
    formulator, the report and tier 2 all ask the same question. "unknown"
    never matches, on either side.
    """
    want = _clean(category)
    if not want or want.lower() == UNKNOWN:
        return False
    need = required_category(system)
    return need != UNKNOWN and need.lower() == want.lower()


def categories_from_genes(genes) -> set[str]:
    """The anti-defence categories a set of phage gene names provides.

    Three name forms, because the project carries three sources:

        gp_118_anti_CBASS/acb2_2   KlebPhaCol long form, category in the name
        acb2                       the profile library's bare name, looked up
        Tad2_AcrIIA7               a fusion, looked up under one key
    """
    out = set()
    for g in genes or ():
        g = _clean(g)
        if not g or g.lower() == UNKNOWN:
            continue
        key = re.sub(r"_\d+$", "", g.split("/")[-1].lower())
        cat = GENE_CATEGORY.get(key)
        if cat is None:
            # anti_CBASS inside the long form: trust the name, which is more
            # specific than anything the catalog would add.
            m = re.search(r"anti[_-]([A-Za-z0-9]+)", g)
            if m:
                cat = f"anti-{m.group(1)}"
        if cat and cat != UNKNOWN:
            out.add(cat)
    return out


# Compatibility: cocktail.py exported these two names and the tests import
# them. They now derive from the catalog instead of a literal table.
ANTI_DEFENCE_GENE_CATEGORY = GENE_CATEGORY
KNOWN_ANTI_DEFENCE_CATEGORIES = KNOWN_CATEGORIES
