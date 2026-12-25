SELECT
  depot,
  count(*) AS shipments,
  count(*) FILTER (WHERE outcome = 'on_time') AS on_time,
  count(*) FILTER (WHERE outcome = 'late') AS late,
  count(*) FILTER (WHERE outcome = 'pending') AS pending,
  count(*) FILTER (WHERE outcome = 'overdue') AS overdue,
  count(*) FILTER (WHERE status = 'unscanned') AS unscanned
FROM gold.dispatch
GROUP BY depot
