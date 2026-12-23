-- Q2: What is the net GMV (GMV minus refunds) by city since launch? Rank the cities.
-- refund_gmv is already stored negative, so gross_gmv + refund_total = net GMV.
WITH gmv AS (
    SELECT city_clean AS city, sum(gmv) AS gross_gmv, count(*) AS orders
    FROM orders_clean
    WHERE since_launch
    GROUP BY 1
),
rfd AS (
    SELECT city_clean AS city, sum(refund_gmv) AS refund_total
    FROM refunds_clean
    WHERE since_launch
    GROUP BY 1
)
SELECT
    g.city,
    g.orders,
    round(g.gross_gmv, 2)                       AS gross_gmv,
    round(COALESCE(r.refund_total, 0), 2)       AS refund_total,
    round(g.gross_gmv + COALESCE(r.refund_total, 0), 2) AS net_gmv,
    RANK() OVER (ORDER BY g.gross_gmv + COALESCE(r.refund_total, 0) DESC) AS rank_by_net_gmv
FROM gmv g
LEFT JOIN rfd r ON g.city = r.city
ORDER BY net_gmv DESC;
