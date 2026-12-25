WITH breaks AS (
  SELECT
    meter_id, start_at, end_at,
    CASE WHEN lag(end_at) OVER (PARTITION BY meter_id ORDER BY start_at) = start_at
      THEN 0 ELSE 1 END AS new_span
  FROM silver.intervals
  WHERE status IN ('gap', 'reset')
), spans AS (
  SELECT *, sum(new_span) OVER (PARTITION BY meter_id ORDER BY start_at) AS span_id
  FROM breaks
)
SELECT
  meter_id,
  min(start_at) AS start_at,
  max(end_at) AS end_at,
  date_diff('minute', min(start_at), max(end_at)) AS lost_minutes
FROM spans
GROUP BY meter_id, span_id
