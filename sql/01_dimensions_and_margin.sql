-- ============================================================================
-- Dimensions, cost joins, and the per-order contribution-margin model.
-- Depends on 00_clean_and_build_views.sql having been run first.
-- ============================================================================

CREATE OR REPLACE VIEW stores AS
    SELECT * FROM read_csv('data/raw/stores.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW customers AS
    SELECT * FROM read_csv('data/raw/customers.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW riders AS
    SELECT * FROM read_csv('data/raw/riders.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW experiment_assignment AS
    SELECT * FROM read_csv('data/raw/experiment_assignment.csv', header=true, AUTO_DETECT=true);

CREATE OR REPLACE VIEW rider_cost_by_hour AS
    SELECT * FROM read_csv('data/raw/cost_rider_by_hour.csv', header=true, AUTO_DETECT=true);

-- cost_sheet.json constants, materialised as a 1-row table so SQL can join to it
CREATE OR REPLACE VIEW cost_sheet AS
    SELECT * FROM read_json('data/raw/cost_sheet.json');

-- ---------------------------------------------------------------------------
-- Night-store cost base: every (night-enabled store) x (calendar night since
-- launch) combination, built from a full date cross join -- NOT from the
-- orders table -- so that a store-night with zero orders still carries its
-- INR 2,300 cost. (Checked: in this dataset every one of the 16 night-enabled
-- stores x 56 nights = 896 store-nights has >=1 order, so the two approaches
-- happen to total the same here -- but the cross-join is the only version
-- that is correct in general, and is what we use.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW night_store_nights AS
WITH night_enabled_stores AS (
    SELECT store_id, city FROM stores WHERE night_enabled
),
nights AS (
    SELECT generate_series::DATE AS night_date
    FROM generate_series(DATE '2026-09-28', DATE '2026-11-22', INTERVAL 1 DAY)
)
SELECT s.store_id, s.city, n.night_date,
       (SELECT night_store_cost_per_store_per_night_inr FROM cost_sheet) AS cost_inr
FROM night_enabled_stores s CROSS JOIN nights n;

-- Total night-store cost by city (used to allocate across that city's night orders)
CREATE OR REPLACE VIEW night_store_cost_by_city AS
SELECT city, count(*) AS store_nights, sum(cost_inr) AS total_cost_inr
FROM night_store_nights
GROUP BY city;

-- Night orders actually placed, per city, since launch (the denominator for
-- spreading the city's night-store cost across orders)
CREATE OR REPLACE VIEW night_orders_by_city AS
SELECT city_clean AS city, count(*) AS night_orders
FROM orders_clean
WHERE is_night AND since_launch
GROUP BY city_clean;

CREATE OR REPLACE VIEW night_store_cost_per_order_by_city AS
SELECT c.city, c.total_cost_inr, o.night_orders,
       c.total_cost_inr / o.night_orders AS night_store_cost_per_order
FROM night_store_cost_by_city c
JOIN night_orders_by_city o USING (city);

-- ---------------------------------------------------------------------------
-- Per-order economics (since launch, delivered orders only).
-- net_revenue  = 22% x (GMV - discount) + delivery_fee          [cost_sheet]
-- rider_cost   = looked up by the order's IST hour               [cost_rider_by_hour.csv]
-- packaging    = flat INR 7 / order                              [cost_sheet]
-- night_store_cost = that city's night-store cost / that city's night-order
--                     count, applied ONLY to night orders (0 for day orders)
-- contribution_margin = net_revenue - rider_cost - packaging - night_store_cost
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW order_economics AS
SELECT
    o.order_id, o.city_clean AS city, o.hour_ist, o.hour_band, o.is_night,
    o.since_launch, o.week_num, o.gmv, o.discount, o.delivery_fee,
    rc.rider_cost_per_order AS rider_cost,
    (SELECT packaging_cost_per_order FROM cost_sheet) AS packaging_cost,
    COALESCE(ns.night_store_cost_per_order, 0) AS night_store_cost,
    (SELECT gross_margin_on_goods FROM cost_sheet) * (o.gmv - o.discount) + o.delivery_fee
        AS net_revenue,
    (SELECT gross_margin_on_goods FROM cost_sheet) * (o.gmv - o.discount) + o.delivery_fee
        - rc.rider_cost_per_order
        - (SELECT packaging_cost_per_order FROM cost_sheet)
        - COALESCE(ns.night_store_cost_per_order, 0)
        AS contribution_margin
FROM orders_clean o
JOIN rider_cost_by_hour rc ON rc.hour = o.hour_ist
LEFT JOIN night_store_cost_per_order_by_city ns
       ON ns.city = o.city_clean AND o.is_night
WHERE o.since_launch;

-- ---------------------------------------------------------------------------
-- Same per-order economics, but over ALL 16 weeks (not since-launch only).
-- Used by the dashboard (M5), which needs to filter across the full period;
-- Q6/Q7/M4 and order_economics above stay since-launch-only, matching the
-- questions as worded. Pre-launch there are 0 night orders in the data
-- (night service hadn't gone live), so night_store_cost is 0 for every
-- pre-launch row regardless.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW order_economics_all AS
SELECT
    o.order_id, o.customer_id, o.city_clean AS city, o.hour_ist, o.hour_band,
    o.is_night, o.since_launch, o.week_num, o.order_date_ist,
    o.gmv, o.discount, o.delivery_fee, o.promised_minutes, o.delivered_minutes,
    (o.delivered_minutes <= o.promised_minutes) AS on_time,
    rc.rider_cost_per_order AS rider_cost,
    (SELECT packaging_cost_per_order FROM cost_sheet) AS packaging_cost,
    COALESCE(ns.night_store_cost_per_order, 0) AS night_store_cost,
    (SELECT gross_margin_on_goods FROM cost_sheet) * (o.gmv - o.discount) + o.delivery_fee
        AS net_revenue,
    (SELECT gross_margin_on_goods FROM cost_sheet) * (o.gmv - o.discount) + o.delivery_fee
        - rc.rider_cost_per_order
        - (SELECT packaging_cost_per_order FROM cost_sheet)
        - COALESCE(ns.night_store_cost_per_order, 0)
        AS contribution_margin
FROM orders_clean o
JOIN rider_cost_by_hour rc ON rc.hour = o.hour_ist
LEFT JOIN night_store_cost_per_order_by_city ns
       ON ns.city = o.city_clean AND o.is_night;
