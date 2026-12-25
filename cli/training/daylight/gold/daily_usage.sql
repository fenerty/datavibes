WITH coverage AS (
  SELECT *, date_diff('minute', start_at, end_at) AS minutes
  FROM silver.intervals
)
SELECT
  meter_id, usage_day,
  sum(CASE WHEN status = 'measured' THEN minutes ELSE 0 END)::BIGINT AS measured_minutes,
  sum(CASE WHEN status = 'gap' THEN minutes ELSE 0 END)::BIGINT AS gap_minutes,
  sum(CASE WHEN status = 'reset' THEN minutes ELSE 0 END)::BIGINT AS reset_minutes,
  sum(used_wh)::BIGINT AS used_wh
FROM coverage
GROUP BY meter_id, usage_day
