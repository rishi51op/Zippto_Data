"""
Zippto Night Owl — M5 dashboard.

Orders, GMV, AOV, margin/order, repeat rate and on-time %, filterable by
city, hour band, week and experiment group, with order-level drill-down.

Run locally:   streamlit run dashboard/app.py
Deploy:        push this repo to GitHub, then on share.streamlit.io point a
               new app at this file (see dashboard/README.md).
"""
import os
from pathlib import Path

import duckdb
import pandas as pd
import plotly.express as px
import streamlit as st

REPO_ROOT = Path(__file__).resolve().parent.parent

st.set_page_config(page_title="Zippto Night Owl", layout="wide", page_icon="🌙")


@st.cache_data(show_spinner="Loading and cleaning 340K raw order rows...")
def load_data() -> pd.DataFrame:
    os.chdir(REPO_ROOT)

    sql_dir = REPO_ROOT / "sql"
    sql_00 = sql_dir / "00_clean_and_build_views.sql"
    sql_01 = sql_dir / "01_dimensions_and_margin.sql"
    data_dir = REPO_ROOT / "data" / "raw"
    required_data_files = [
        "orders.csv", "customers.csv", "stores.csv", "riders.csv",
        "experiment_assignment.csv", "cost_rider_by_hour.csv", "cost_sheet.json",
    ]

    problems = []
    for p in (sql_00, sql_01, data_dir):
        if not p.exists():
            problems.append(f"missing: `{p.relative_to(REPO_ROOT)}`")
    if data_dir.exists():
        for fname in required_data_files:
            fpath = data_dir / fname
            if not fpath.exists():
                problems.append(f"missing: `data/raw/{fname}`")
            elif fpath.stat().st_size < 1024:
                # orders.csv should be ~36MB; a file under 1KB here almost
                # always means a web-UI upload was silently truncated/rejected
                # (GitHub's browser uploader caps at 25MB/file -- orders.csv
                # needs `git push` from the command line instead).
                problems.append(
                    f"suspiciously small: `data/raw/{fname}` is only "
                    f"{fpath.stat().st_size} bytes"
                )

    if problems:
        sizes = []
        if data_dir.exists():
            for fname in required_data_files:
                fpath = data_dir / fname
                if fpath.exists():
                    sizes.append(f"- data/raw/{fname}: {fpath.stat().st_size:,} bytes")
        st.error(
            "Dashboard can't load one or more required files:\n\n"
            + "\n".join(f"- {p}" for p in problems)
            + f"\n\n`REPO_ROOT` resolved to: `{REPO_ROOT}`\n\n"
            + ("Actual file sizes found:\n" + "\n".join(sizes) + "\n\n" if sizes else "")
            + "Most likely cause: `orders.csv` is ~36MB, and GitHub's web "
              "\"Upload files\" button caps uploads at 25MB/file. If this repo "
              "was pushed through the browser instead of `git push` from the "
              "command line, orders.csv may have failed to upload. Push it "
              "via git CLI instead:\n\n"
              "```\ngit add data/raw/orders.csv\n"
              "git commit -m \"Add orders.csv\"\ngit push\n```"
        )
        st.stop()

    con = duckdb.connect()
    con.execute(sql_00.read_text())
    con.execute(sql_01.read_text())
    df = con.execute("""
        SELECT oe.*, e.experiment_group
        FROM order_economics_all oe
        LEFT JOIN experiment_assignment e ON oe.customer_id = e.customer_id
    """).df()
    df["experiment_group"] = df["experiment_group"].fillna("n/a (pre-assignment or unassigned)")
    return df


df = load_data()

# ---------------------------------------------------------------------------
# Sidebar filters
# ---------------------------------------------------------------------------
st.sidebar.title("🌙 Night Owl filters")

cities = sorted(df["city"].unique())
sel_cities = st.sidebar.multiselect("City", cities, default=cities)

hour_bands = ["00-04 (night)", "04-08", "08-12", "12-16", "16-20", "20-24"]
sel_bands = st.sidebar.multiselect("Hour band", hour_bands, default=hour_bands)

min_week, max_week = int(df["week_num"].min()), int(df["week_num"].max())
sel_weeks = st.sidebar.slider("Week (since 3 Aug 2026, week 9 = launch)", min_week, max_week, (min_week, max_week))

groups = sorted(df["experiment_group"].unique())
sel_groups = st.sidebar.multiselect("Experiment group", groups, default=groups)

only_since_launch = st.sidebar.checkbox("Since launch only (28 Sep 2026)", value=False)

mask = (
    df["city"].isin(sel_cities)
    & df["hour_band"].isin(sel_bands)
    & df["week_num"].between(sel_weeks[0], sel_weeks[1])
    & df["experiment_group"].isin(sel_groups)
)
if only_since_launch:
    mask &= df["since_launch"]

fdf = df[mask]

st.title("Zippto Night Owl — unit-economics dashboard")
st.caption(
    f"{len(fdf):,} delivered orders in the current filter "
    f"(of {len(df):,} total, cleaned) · weeks {sel_weeks[0]}–{sel_weeks[1]}"
)

if fdf.empty:
    st.warning("No orders match the current filters.")
    st.stop()

# ---------------------------------------------------------------------------
# KPI row
# ---------------------------------------------------------------------------
orders_per_cust = fdf.groupby("customer_id").size()
repeat_rate = (orders_per_cust >= 2).mean() * 100

k1, k2, k3, k4, k5, k6 = st.columns(6)
k1.metric("Orders", f"{len(fdf):,}")
k2.metric("GMV", f"₹{fdf['gmv'].sum()/1e6:,.2f}M")
k3.metric("AOV", f"₹{fdf['gmv'].mean():,.2f}")
k4.metric("Avg margin / order", f"₹{fdf['contribution_margin'].mean():,.2f}")
k5.metric("Repeat rate", f"{repeat_rate:,.1f}%", help="% of distinct customers in this filter with 2+ orders")
k6.metric("On-time %", f"{fdf['on_time'].mean()*100:,.1f}%")

st.divider()

# ---------------------------------------------------------------------------
# Trend charts
# ---------------------------------------------------------------------------
c1, c2 = st.columns(2)

weekly = fdf.groupby("week_num").agg(orders=("order_id", "count"), gmv=("gmv", "sum")).reset_index()
fig_w = px.bar(weekly, x="week_num", y="orders", title="Orders by week")
fig_w.add_scatter(x=weekly["week_num"], y=weekly["gmv"] / weekly["gmv"].max() * weekly["orders"].max(),
                   mode="lines+markers", name="GMV (scaled)", yaxis="y")
c1.plotly_chart(fig_w, use_container_width=True)

margin_band = fdf.groupby("hour_band").agg(avg_margin=("contribution_margin", "mean"),
                                            orders=("order_id", "count")).reindex(hour_bands).reset_index()
fig_m = px.bar(margin_band, x="hour_band", y="avg_margin", title="Avg contribution margin / order, by hour band",
               color="avg_margin", color_continuous_scale="RdYlGn", color_continuous_midpoint=0)
c2.plotly_chart(fig_m, use_container_width=True)

st.divider()

# ---------------------------------------------------------------------------
# City breakdown
# ---------------------------------------------------------------------------
st.subheader("By city")
city_tbl = fdf.groupby("city").agg(
    orders=("order_id", "count"),
    gmv=("gmv", "sum"),
    aov=("gmv", "mean"),
    avg_margin=("contribution_margin", "mean"),
    on_time_pct=("on_time", "mean"),
).reset_index()
city_tbl["on_time_pct"] = (city_tbl["on_time_pct"] * 100).round(1)
city_tbl = city_tbl.round(2).sort_values("gmv", ascending=False)
st.dataframe(city_tbl, use_container_width=True, hide_index=True)

if "00-04 (night)" in sel_bands and len(sel_groups) > 1:
    st.subheader("Night orders per assigned user, by experiment group (since launch)")
    st.caption("Denominator is every assigned user in the group (42,000 total), not just those who ordered at night — matches Q12.")
    assigned = pd.read_csv(REPO_ROOT / "data/raw/experiment_assignment.csv")
    assigned = assigned[assigned["experiment_group"].isin(sel_groups)]
    night_since = df[df["since_launch"] & (df["hour_band"] == "00-04 (night)") & df["city"].isin(sel_cities)]
    night_counts = night_since.groupby("customer_id").size().rename("night_orders")
    assigned = assigned.join(night_counts, on="customer_id").fillna({"night_orders": 0})
    summary = assigned.groupby("experiment_group").agg(
        assigned_users=("customer_id", "count"), night_orders=("night_orders", "sum")
    ).reset_index()
    summary["night_orders_per_assigned_user"] = (summary["night_orders"] / summary["assigned_users"]).round(4)
    st.dataframe(summary, use_container_width=True, hide_index=True)

st.divider()

# ---------------------------------------------------------------------------
# Drill-down
# ---------------------------------------------------------------------------
st.subheader("Order-level drill-down")
show_cols = ["order_id", "customer_id", "city", "order_date_ist", "hour_ist", "hour_band",
             "is_night", "experiment_group", "gmv", "discount", "delivery_fee",
             "contribution_margin", "on_time"]
st.dataframe(fdf[show_cols].sort_values("order_date_ist", ascending=False).head(1000),
             use_container_width=True, hide_index=True, height=350)
st.download_button(
    "Download filtered orders (CSV)",
    fdf[show_cols].to_csv(index=False).encode("utf-8"),
    file_name="night_owl_filtered_orders.csv",
    mime="text/csv",
)
st.caption("Drill-down table shows the latest 1,000 matching orders; use the download button for the full filtered set.")
