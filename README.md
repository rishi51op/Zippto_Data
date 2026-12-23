# Zippto Night Owl — data analyst build

India AI Open, Round 2. 16-week readout on Zippto's midnight-delivery pilot:
is "Night Owl" margin-positive, and did the free-delivery experiment help?

**Start here:**
- [`report/CFO_memo.md`](report/CFO_memo.md) — the 1-page decision memo
- [`report/full_report.md`](report/full_report.md) — M1–M7 in full, with charts
- [`report/answer_table.md`](report/answer_table.md) — all 12 questions, each with its exact SQL query and result
- `dashboard/` — the M5 Streamlit dashboard (see `dashboard/README.md` to run or deploy it)

**Headline finding:** night orders run a **negative contribution margin
(-₹21.52/order)** against +₹97.17/order in the day, worst in Hyderabad and
Gurugram (lower order density can't cover the fixed night-store cost). The
free-delivery experiment increases ordering *frequency* (+14.85%, highly
significant) but not conversion or basket size, makes per-order night margin
significantly worse (giving up a ₹25 surcharge), and that frequency lift is
decaying toward zero over the 8 weeks since launch (a novelty effect, not a
durable one). Full reasoning and risks in the CFO memo.

## Repo layout

```
data/raw/            the untouched input CSVs/JSON (from zippto_night_owl_v1.1)
sql/
  00_clean_and_build_views.sql    cleaning pipeline (dedup, test orders, city
                                   spelling, UTC->IST) -- read this first
  01_dimensions_and_margin.sql    dimension joins + the contribution-margin model
  questions/Q01..Q12_*.sql        one query per business question
scripts/
  01_data_quality_summary.py      M1 table (rows affected, fix, before/after)
  run_questions.py                runs all 12 question queries -> answers/
  04_experiment_analysis.py       M4: randomisation checks, effect sizes,
                                   significance, CIs, novelty-over-weeks test
  05_make_charts.py               the 3 charts used in the report
  06_build_answer_table.py        assembles report/answer_table.md
answers/              every question's result as CSV, plus experiment/*.csv
report/               the CFO memo, the full report, the answer table, charts
dashboard/            the Streamlit app (M5) + its own README
```

## Reproduce everything

```bash
pip install -r requirements.txt
python3 scripts/01_data_quality_summary.py   # M1
python3 scripts/run_questions.py              # M3 -- all 12 answers
python3 scripts/04_experiment_analysis.py     # M4
python3 scripts/05_make_charts.py             # charts for the report
python3 scripts/06_build_answer_table.py      # report/answer_table.md
```

Everything also runs directly as SQL against the CSVs with the DuckDB CLI,
e.g.:

```bash
duckdb -c ".read sql/00_clean_and_build_views.sql" -c ".read sql/01_dimensions_and_margin.sql" -c ".read sql/questions/Q06_contribution_margin_night_vs_day.sql"
```

## Publishing this submission

Two things below need your own accounts — they can't be done on your behalf
here (no GitHub credentials, no Streamlit account). Everything else in this
repo is ready to push as-is.

### 1. Make the GitHub repo public

```bash
cd /path/to/this/folder
git init
git add .
git commit -m "Zippto Night Owl: data quality, unit economics, experiment readout, dashboard"
# create a new empty repo on github.com first (no README/license), then:
git remote add origin https://github.com/<your-username>/zippto-night-owl.git
git branch -M main
git push -u origin main
```

Make sure the repo's visibility is **Public** (GitHub repo Settings ->
General -> Danger Zone -> Change visibility, if it was created private).

### 2. Deploy the dashboard (Streamlit Community Cloud, free)

See `dashboard/README.md` — three clicks on share.streamlit.io once the repo
above is pushed, pointing at `dashboard/app.py`.

### 3. Report doc

`report/full_report.md` and `report/CFO_memo.md` already render natively on
GitHub (so the repo link itself satisfies "a public Google Doc or similar"),
or export either to PDF with your editor of choice / pandoc
(`pandoc report/full_report.md -o full_report.pdf`) and commit the PDF
alongside them if a standalone file is preferred.

### What to submit

- This repo's GitHub URL (public)
- The Streamlit app URL from step 2
- (Optional) a PDF of `report/full_report.md`, if a standalone report file is wanted
