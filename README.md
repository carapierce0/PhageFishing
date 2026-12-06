# PhageFishing

Bacterial isolate genome in, ranked phage cocktails out.

PhageFishing takes a *Klebsiella pneumoniae* isolate genome (FASTA), identifies
which strain it is and what anti-phage defences it carries, scores all 167
phages in the library against it, and proposes 1-3 phage cocktails ranked on
efficacy, defence coverage and diversity.

Each phage-strain pair is scored on the best evidence available for that pair:
measured lysis data where it exists (tier 2a for KlebPhaCol, tier 2b for
Valencia), and a machine learning model on ESM-2 protein embeddings where it
does not (tier 3). Measured and predicted are always labelled separately and
never blended. Safety flags are reported, never used to filter or rank.

It runs either from the command line or through a browser UI.

## Folder layout

```
app/                            the runnable tool
  pipeline/                       the model
    scripts/
      run_pipeline.py               entry point, runs the four steps in order
      score_phages.py               picks the tier per pair, one score per phage
      _tier2_common.py              shared loading of phages, strains, interactions
      _catalogs.py                  defence / anti-defence vocabulary
      host_profile/                 step 1: which strain is this, what defences
      2A_scoring/                   tier 2a, KlebPhaCol measured lysis
      2B_scoring/                   tier 2b, Valencia measured lysis
      tier3_model/                  tier 3 predictor, weights and embeddings
      formulator/                   cocktail.py, builds and ranks the cocktails
    databases/
      strains/                      272 strains, metadata, mash sketch, genomes
      phages/                       167 phages, metadata and ESM-2 embeddings
      interactions/                 10,150 measured phage-strain outcomes
      catalogs/                     defence and anti-defence gene catalogs
    out/                          a finished reference run, replayed by the UI
  ui/
    server/                     FastAPI wrapper that runs the pipeline (port 8000)
    web/                        React + TypeScript + Vite front end (port 5180)

exploration/                  earlier group work: notebooks, source tables,
                              reference datasets. Not used by the tool.
```

The repository is self-contained. The server finds `pipeline/` next to `ui/` inside `app/`,
so the checkout can live anywhere.

## Requirements

| | |
|---|---|
| Python | 3.10 or newer |
| Node | 20 or newer |
| conda | for the bioinformatics tools |
| disk | ~2 GB, mostly the 272 reference genomes |

External tools, installed in a conda environment:

| needed for | tools |
|---|---|
| host profiling (step 1) | `kaptive` (required), `pyrodigal`, `defense-finder` |
| matching the isolate to a database strain | `mash`, `fastANI` |
| tier 3 on a strain not already embedded | `torch`, `fair-esm` |

A strain already in `strains.csv` and in the tier 3 index reuses its stored
embedding, so it runs without torch. Anything else is embedded with ESM-2 on
the fly, which needs torch and fair-esm.

## Install

```bash
# 1. server
python3 -m pip install -r app/ui/server/requirements.txt

# 2. front end
cd app/ui/web && npm install && cd ../../..

# 3. pipeline and its external tools
conda create -n phagefishing python=3.10
conda activate phagefishing
conda install -c bioconda kaptive pyrodigal defense-finder mash fastani
kaptive db install kpsc_k
python3 -m pip install -r app/pipeline/requirements.txt

# optional, only for isolates not already in the database
pip install torch fair-esm
```

The server does not have to run on the conda Python. It locates the
environment by looking for a Python with `kaptive` beside it. To override:

```bash
PHAGEFISHING_PYTHON=/path/to/env/bin/python ./run.sh
PHAGEFISHING_PRODUCT=/path/to/pipeline        # a pipeline folder elsewhere
```

## Run

### Browser UI

Two terminals:

```bash
cd app/ui/server && ./run.sh                    # http://127.0.0.1:8000
```

```bash
cd app/ui/web && npm run dev -- --port 5180     # http://localhost:5180
```

Open http://localhost:5180. **Open the stored run** replays `app/pipeline/out/`
and needs only install steps 1 and 2, no external tools.
`GET /api/health` lists which tools were found.

### Command line

```bash
cd app/pipeline/scripts
python3 run_pipeline.py ../databases/strains/genomes/KLEB11.fasta -o out/
```

Every intermediate is written, so any step can be inspected or re-run:

| step | output |
|---|---|
| 1 host profiling | `host_profile.json` |
| 2 scoring, tier chosen per pair | `phage_scores.csv` |
| 3 cocktail formulation | `cocktails.json` |
| 4 report | `report.txt` |

Useful flags: `--strain-id NAME` to override the strain name, `--top N` for the
number of cocktails, `--min-score N` to change the inclusion threshold.

## Notes

- Scores are within-isolate rankings, not calibrated probabilities. They are
  not comparable across isolates.
- `strains.msh` is a mash sketch cache. The pipeline rebuilds it automatically
  when it no longer matches the genomes on disk, which needs `mash` installed.
