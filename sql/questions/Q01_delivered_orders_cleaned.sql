-- Q1: How many delivered orders are there after cleaning (all 16 weeks)?
-- orders_clean already = deduped, test-removed, city-normalised, IST-converted,
-- status = 'DELIVERED'. No since_launch filter: this question covers all 16 weeks.
SELECT count(*) AS delivered_orders_cleaned
FROM orders_clean;
