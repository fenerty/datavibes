SELECT DISTINCT
  meter_id,
  read_at::TIMESTAMP AS read_at,
  total_wh::BIGINT AS total_wh
FROM bronze.readings
