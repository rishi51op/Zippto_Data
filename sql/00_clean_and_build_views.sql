-- ============================================================================
-- Zippto Night Owl — cleaning pipeline
-- Builds clean, analysis-ready views on top of the raw CSVs.
-- Run with: duckdb -init /dev/null -c ".read sql/00_clean_and_build_views.sql"
-- (or via scripts/run_all.py, which loads this into an in-memory DuckDB
--  connection and keeps it open for the question scripts).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Raw load
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW orders_raw AS
    SELECT * FROM read_csv('data/raw/orders.csv', header=true, AUTO_DETECT=true,
                            types={'created_at':'VARCHAR','gmv':'DOUBLE','discount':'DOUBLE',
                                   'delivery_fee':'DOUBLE','promised_minutes':'DOUBLE',
                                   'delivered_minutes':'DOUBLE'});

CREATE OR REPLACE VIEW customers_raw AS
    SELECT * FROM read_csv('data/raw/customers.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW stores_raw AS
    SELECT * FROM read_csv('data/raw/stores.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW riders_raw AS
    SELECT * FROM read_csv('data/raw/riders.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW experiment_raw AS
    SELECT * FROM read_csv('data/raw/experiment_assignment.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW rider_cost_raw AS
    SELECT * FROM read_csv('data/raw/cost_rider_by_hour.csv', header=true, AUTO_DETECT=true);

-- ---------------------------------------------------------------------------
-- 1. Timestamp normalisation to IST (naive, no tz attached, always IST)
--    - legacy_pos rows are ISO-8601 with a trailing 'Z'  -> UTC -> +5:30
--    - app rows are 'YYYY-MM-DD HH:MM:SS' with no suffix -> already IST
--    Verified empirically: converting legacy_pos this way makes its hourly
--    order-volume shape line up with the app system's shape (both show the
--    same dinner peak ~18-21h); left unconverted, legacy_pos is shifted by
--    exactly 5.5 hours. Also verified duplicate order_id pairs that were
--    logged by both systems agree to the second once converted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW orders_ts AS
SELECT
    *,
    CASE
        WHEN created_at LIKE '%Z'
            THEN strptime(left(created_at, length(created_at)-1), '%Y-%m-%dT%H:%M:%S')
                 + INTERVAL '5 hours 30 minutes'
        ELSE strptime(created_at, '%Y-%m-%d %H:%M:%S')
    END AS created_at_ist,
    (created_at LIKE '%Z') AS is_utc_raw
FROM orders_raw;

-- ---------------------------------------------------------------------------
-- 2. City standardisation
--    13 raw spellings collapse onto 4 canonical cities. Verified against
--    stores.city (joined on store_id) with zero mismatches after mapping,
--    so store_id is used as a cross-check, not as the source of truth
--    (city is still a column on the order row and is cleaned in place).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW orders_city_clean AS
SELECT
    *,
    CASE lower(trim(city))
        WHEN 'bengaluru'  THEN 'Bengaluru'
        WHEN 'bangalore'  THEN 'Bengaluru'
        WHEN 'blr'        THEN 'Bengaluru'
        WHEN 'mumbai'     THEN 'Mumbai'
        WHEN 'bombay'     THEN 'Mumbai'
        WHEN 'gurugram'   THEN 'Gurugram'
        WHEN 'gurgaon'    THEN 'Gurugram'
        WHEN 'hyderabad'  THEN 'Hyderabad'
        WHEN 'hyd'        THEN 'Hyderabad'
        ELSE NULL
    END AS city_clean
FROM orders_ts;

-- ---------------------------------------------------------------------------
-- 3. Remove test orders (customer_id = 'C_TEST_QA', is_test = True, gmv = 1.0)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW orders_no_test AS
SELECT * FROM orders_city_clean WHERE is_test = false;

-- ---------------------------------------------------------------------------
-- 4. De-duplicate.
--    3,702 raw order_id values appear exactly twice. All 3,702 pairs agree
--    exactly on status, gmv, customer_id and store_id (only city spelling or
--    source_system sometimes differs) -> true duplicate ingestion, not a
--    collision. 17 of those pairs are entirely test rows and are already
--    gone after step 3, leaving 3,685 pairs among real orders. Keep one row
--    per order_id (preferring the 'app' record, which is already in IST and
--    needs no timestamp math, when both exist).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW orders_dedup AS
SELECT * EXCLUDE (rn) FROM (
    SELECT *,
           ROW_NUMBER() OVER (
               PARTITION BY order_id
               ORDER BY CASE WHEN source_system = 'app' THEN 0 ELSE 1 END, created_at_ist
           ) AS rn
    FROM orders_no_test
)
WHERE rn = 1;

-- ---------------------------------------------------------------------------
-- 5. Derived time fields used everywhere downstream.
--    Night = created_at_ist hour in [0,4). Since-launch = created_at_ist >=
--    2026-09-28 00:00 IST (night delivery went live in week 9).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW orders_all_clean AS
SELECT
    *,
    hour(created_at_ist)                                   AS hour_ist,
    CAST(created_at_ist AS DATE)                            AS order_date_ist,
    (hour(created_at_ist) < 4)                               AS is_night,
    (created_at_ist >= TIMESTAMP '2026-09-28 00:00:00')      AS since_launch,
    (floor(date_diff('day', TIMESTAMP '2026-08-03 00:00:00', created_at_ist) / 7) + 1)::INT AS week_num,
    CASE
        WHEN hour(created_at_ist) BETWEEN 0 AND 3  THEN '00-04 (night)'
        WHEN hour(created_at_ist) BETWEEN 4 AND 7  THEN '04-08'
        WHEN hour(created_at_ist) BETWEEN 8 AND 11 THEN '08-12'
        WHEN hour(created_at_ist) BETWEEN 12 AND 15 THEN '12-16'
        WHEN hour(created_at_ist) BETWEEN 16 AND 19 THEN '16-20'
        ELSE '20-24'
    END AS hour_band
FROM orders_dedup;

-- Convenience: the "delivered orders, cleaned" table used for Q1 and most
-- downstream questions.
CREATE OR REPLACE VIEW orders_clean AS
SELECT * FROM orders_all_clean WHERE status = 'DELIVERED';

-- Refund rows, cleaned, joined back to the hour/city/night flags of the
-- ORIGINAL order (not the refund event's own timestamp: refunds are
-- processed a fixed 6h after the order and classifying by the refund's own
-- clock time would misclassify some night orders' refunds as "day").
CREATE OR REPLACE VIEW refunds_clean AS
SELECT
    r.order_id                       AS refund_order_id,
    replace(r.order_id, '-R', '')    AS order_id,
    r.gmv                            AS refund_gmv,      -- already negative
    o.city_clean                     AS city_clean,
    o.hour_ist                       AS hour_ist,
    o.hour_band                      AS hour_band,
    o.is_night                       AS is_night,
    o.since_launch                   AS since_launch,
    o.week_num                       AS week_num,
    o.created_at_ist                 AS original_order_ist,
    r.created_at_ist                 AS refund_ist
FROM orders_all_clean r
JOIN orders_clean o ON replace(r.order_id, '-R', '') = o.order_id
WHERE r.status = 'REFUNDED';

CREATE OR REPLACE VIEW cancelled_clean AS
SELECT * FROM orders_all_clean WHERE status = 'CANCELLED';
