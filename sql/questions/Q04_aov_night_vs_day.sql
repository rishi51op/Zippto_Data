-- Q4: What is the average order value (GMV) of night orders and of day orders since launch?
SELECT
    CASE WHEN is_night THEN 'night' ELSE 'day' END AS segment,
    count(*)             AS orders,
    round(avg(gmv), 2)   AS aov
FROM orders_clean
WHERE since_launch
GROUP BY 1
ORDER BY 1;
