-- Q5: What is the on-time % (delivered within the promised minutes) for night
--     and for day orders since launch? "Within" = delivered_minutes <= promised_minutes.
SELECT
    CASE WHEN is_night THEN 'night' ELSE 'day' END AS segment,
    count(*) AS orders,
    round(100.0 * count(*) FILTER (WHERE delivered_minutes <= promised_minutes) / count(*), 2)
        AS on_time_pct
FROM orders_clean
WHERE since_launch
GROUP BY 1
ORDER BY 1;
