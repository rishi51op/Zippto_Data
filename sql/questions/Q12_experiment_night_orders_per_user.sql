-- Q12: Experiment -- how many night orders per assigned user did the
--      free-delivery group and the control group place since launch, and
--      what is the % lift?
-- Denominator is ALL assigned users in the group (42,000 total), not just
-- those who placed a night order, per "per assigned user".
WITH night_orders AS (
    SELECT e.experiment_group, count(*) AS night_orders
    FROM orders_clean o
    JOIN experiment_assignment e ON o.customer_id = e.customer_id
    WHERE o.is_night AND o.since_launch
    GROUP BY 1
),
base AS (
    SELECT experiment_group, count(*) AS assigned_users
    FROM experiment_assignment
    GROUP BY 1
)
SELECT
    b.experiment_group,
    b.assigned_users,
    COALESCE(n.night_orders, 0)                         AS night_orders,
    round(COALESCE(n.night_orders, 0) * 1.0 / b.assigned_users, 4) AS night_orders_per_assigned_user,
    round(
        100.0 * (
            (COALESCE(n.night_orders,0)*1.0 / b.assigned_users)
            / (SELECT COALESCE(n2.night_orders,0)*1.0 / b2.assigned_users
               FROM base b2 LEFT JOIN night_orders n2 ON b2.experiment_group = n2.experiment_group
               WHERE b2.experiment_group = 'control')
            - 1
        ), 2
    ) AS pct_lift_vs_control
FROM base b
LEFT JOIN night_orders n ON b.experiment_group = n.experiment_group
ORDER BY b.experiment_group;
