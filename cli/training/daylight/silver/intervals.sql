WITH schedule AS (
  SELECT
    meter_id,
    usage_day::DATE AS usage_day,
    step_minutes::BIGINT AS step_minutes,
    unnest(range(0, 1440, step_minutes::BIGINT)) AS offset_min
  FROM bronze.schedule
), slots AS (
  SELECT
    meter_id, usage_day,
    usage_day + offset_min * INTERVAL '1 minute' AS start_at,
    usage_day + (offset_min + step_minutes) * INTERVAL '1 minute' AS end_at
  FROM schedule
)
SELECT
  s.meter_id, s.usage_day, s.start_at, s.end_at,
  CASE
    WHEN a.total_wh IS NULL OR b.total_wh IS NULL THEN 'gap'
    WHEN b.total_wh < a.total_wh THEN 'reset'
    ELSE 'measured'
  END AS status,
  CASE WHEN b.total_wh >= a.total_wh THEN b.total_wh - a.total_wh END AS used_wh
FROM slots s
LEFT JOIN silver.readings a ON s.meter_id = a.meter_id AND s.start_at = a.read_at
LEFT JOIN silver.readings b ON s.meter_id = b.meter_id AND s.end_at = b.read_at
