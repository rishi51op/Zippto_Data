# Night Owl dashboard (M5)

Streamlit app over the same clean views used everywhere else in this repo
(`sql/00_clean_and_build_views.sql` + `sql/01_dimensions_and_margin.sql`), so
the dashboard can never drift from the answer table or the CFO memo.

**Covers:** orders, GMV, AOV, margin per order, repeat rate, on-time %.
**Filters:** city, hour band, week, experiment group.
**Drill-down:** order-level table with CSV export of the current filter.

## Run it locally

From the **repo root** (not this folder):

```bash
pip install -r dashboard/requirements.txt
streamlit run dashboard/app.py
```

Opens at `http://localhost:8501`. First load takes a few seconds while DuckDB
reads and cleans the ~340K raw rows; it's cached after that.

## Deploy it as a public link (Streamlit Community Cloud, free)

This needs your own GitHub + Streamlit account — it can't be done on your
behalf from here. Once this repo is pushed to GitHub (see the top-level
`README.md` for the exact `git` commands):

1. Go to **share.streamlit.io** and sign in with GitHub.
2. Click **New app**, pick this repo and branch.
3. Set **Main file path** to `dashboard/app.py`.
4. Deploy. Streamlit Cloud installs `dashboard/requirements.txt`
   automatically — no extra config needed, since the app locates the repo
   root (and `data/raw/*.csv`) relative to its own file path, not the
   working directory.
5. Copy the public `*.streamlit.app` URL it gives you — that's your M5
   dashboard link for submission.

Any other listed option (Looker Studio, Metabase, Tableau Public) would need
the cleaned data re-exported into that tool's own format; Streamlit was
chosen here because it can run directly off this repo's SQL with no
intermediate export step, so the dashboard and the answer table can never
disagree.
