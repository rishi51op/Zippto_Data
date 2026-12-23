-- Q6: What is the contribution margin per order for night and for day orders
--     since launch (net revenue after discounts, minus rider, packaging and
--     night store cost, including store-nights with no orders)?
-- Depends on order_economics (sql/01_dimensions_and_margin.sql), which builds
-- the night-store cost from a full store x calendar-night cross join (so a
-- store-night with zero orders still carries its INR 2,300 cost) rather than
-- from a join through the orders table.
SELECT
    CASE WHEN is_night THEN 'night' ELSE 'day' END AS segment,
    count(*)                              AS orders,
    round(avg(contribution_margin), 2)    AS avg_contribution_margin_per_order,
    round(sum(contribution_margin), 2)    AS total_contribution_margin,
    CASE WHEN avg(contribution_margin) > 0 THEN 'margin-positive' ELSE 'margin-negative' END AS verdict
FROM order_economics
GROUP BY 1
ORDER BY 1;
