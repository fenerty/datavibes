SELECT
  scan_id,
  revision::BIGINT AS revision,
  received_at::TIMESTAMP AS received_at,
  action,
  shipment_id,
  scanned_at::TIMESTAMP AS scanned_at,
  status
FROM bronze.scans
CROSS JOIN bronze.shift
WHERE received_at::TIMESTAMP <= cutoff_at::TIMESTAMP
QUALIFY row_number() OVER (
  PARTITION BY scan_id ORDER BY revision::BIGINT DESC
) = 1
