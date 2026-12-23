-- Q3: What share of orders since launch are night orders (%)?
SELECT
    count(*) FILTER (WHERE is_night) AS night_orders,
    count(*)                         AS total_orders,
    round(100.0 * count(*) FILTER (WHERE is_night) / count(*), 2) AS night_share_pct
FROM orders_clean
WHERE since_launch;
