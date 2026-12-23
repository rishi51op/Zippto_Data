-- Q7: Which city has the most negative contribution margin per night order?
SELECT
    city,
    count(*)                           AS night_orders,
    round(avg(contribution_margin), 2) AS avg_contribution_margin_per_order
FROM order_economics
WHERE is_night
GROUP BY 1
ORDER BY avg_contribution_margin_per_order ASC;
