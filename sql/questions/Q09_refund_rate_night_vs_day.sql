-- Q9: What is the refund rate (refunded GMV as % of GMV) for night and for
--     day orders since launch? Refund rows are attributed to the ORIGINAL
--     order's night/day bucket (refunds_clean carries the original order's
--     is_night flag), not the refund event's own clock time -- refunds are
--     processed a fixed 6h after the order, so using the refund's own
--     timestamp would misclassify some night-order refunds as day.
WITH gmv AS (
    SELECT is_night, sum(gmv) AS gross_gmv
    FROM orders_clean
    WHERE since_launch
    GROUP BY 1
),
rfd AS (
    SELECT is_night, sum(refund_gmv) AS refund_total
    FROM refunds_clean
    WHERE since_launch
    GROUP BY 1
)
SELECT
    CASE WHEN g.is_night THEN 'night' ELSE 'day' END AS segment,
    round(g.gross_gmv, 2)                             AS gross_gmv,
    round(ABS(COALESCE(r.refund_total, 0)), 2)        AS refunded_gmv,
    round(100.0 * ABS(COALESCE(r.refund_total, 0)) / g.gross_gmv, 2) AS refund_rate_pct
FROM gmv g
LEFT JOIN rfd r ON g.is_night = r.is_night
ORDER BY 1;
