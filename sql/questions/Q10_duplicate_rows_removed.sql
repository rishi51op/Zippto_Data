-- Q10: How many duplicate order rows did you remove?
-- Counted on real (non-test) orders only, after the test-order filter:
-- 3,702 raw order_id values appear exactly twice in the full raw file; 17 of
-- those pairs are entirely test orders (both copies removed by the is_test
-- filter already, not "duplicates" in this count). Of the remaining 3,685
-- pairs among real orders, every pair matches exactly on status/gmv/
-- customer_id/store_id (true duplicate ingestion), so one row per pair is
-- removed here.
SELECT
    (SELECT count(*) FROM orders_no_test) AS rows_before_dedup,
    (SELECT count(*) FROM orders_dedup)   AS rows_after_dedup,
    (SELECT count(*) FROM orders_no_test) - (SELECT count(*) FROM orders_dedup)
        AS duplicate_rows_removed;
