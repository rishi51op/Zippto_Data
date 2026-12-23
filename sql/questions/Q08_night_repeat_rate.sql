-- Q8: Of customers with at least one night order since launch, what % placed 2 or more?
WITH night_orders_per_cust AS (
    SELECT customer_id, count(*) AS n
    FROM orders_clean
    WHERE is_night AND since_launch
    GROUP BY 1
)
SELECT
    count(*)                                    AS customers_with_night_order,
    count(*) FILTER (WHERE n >= 2)              AS customers_with_2plus_night_orders,
    round(100.0 * count(*) FILTER (WHERE n >= 2) / count(*), 2) AS night_repeat_rate_pct
FROM night_orders_per_cust;
