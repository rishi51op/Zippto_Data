-- Q11: How many raw rows have timestamps stamped in UTC?
-- On the RAW file, before any cleaning: a row is UTC-stamped iff created_at
-- ends in 'Z' (ISO-8601 with Zulu suffix). Empirically this is exactly the
-- legacy_pos rows and only the legacy_pos rows.
SELECT
    count(*) FILTER (WHERE is_utc_raw)                      AS raw_rows_utc,
    count(*)                                                AS raw_rows_total,
    round(100.0 * count(*) FILTER (WHERE is_utc_raw) / count(*), 2) AS pct_utc
FROM orders_ts;
