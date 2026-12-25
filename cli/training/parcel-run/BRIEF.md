# Parcel Run · Rebuild the dispatch board

A driver delivered a parcel before the deadline, but the scanner synced after the shift ended. Should dispatch have marked the parcel delivered at shift close? Reconstruct the board using only information available at the cutoff. The next shift will run your views again with different files.

## Read three exports

| Input | What it contains |
| --- | --- |
| `bronze.shipments` | One row per promised shipment with its `shipment_id`, `depot`, and deadline `promised_at`. |
| `bronze.scans` | Messages about a scan. Each has a `scan_id`, `revision`, `received_at`, `action`, `shipment_id`, `scanned_at`, and `status`. |
| `bronze.shift` | Exactly one row with the reporting instant `cutoff_at`. |

CSV fields arrive as text. Preserve IDs exactly, including leading zeros. Empty fields represent nulls. All times are UTC in the same calendar and use second precision. File order has no meaning.

## Reconstruct the scan history

1. **What did dispatch know?** A message is visible when `received_at` is at or before the cutoff. For each scan ID with visible messages, keep the highest visible **numeric** revision. Revisions are positive integers that can skip numbers and arrive out of order. Copies of the same revision for that scan are identical.
2. **Which scans counted?** The winning message replaces the entire earlier record. An `UPSERT` gives the current shipment, scan time, and status. A `DELETE` withdraws the scan and has nulls in all three fields. A later revision can restore it. Keep only winning upserts whose `scanned_at` is at or before the cutoff. Never fall back to an older revision of a withdrawn or future scan.
3. **What was each shipment's last status?** Consider all remaining scans for that shipment. Choose the latest `scanned_at`. Break ties by greatest `scan_id` in text order. Status is `loaded`, `out_for_delivery`, or `delivered`. Keep every manifest shipment, even if it has no active scan. In that case use `unscanned` with both last scan fields null.

## Classify each shipment

A parcel whose last status is `delivered` is `on_time` if the last scan occurred by the deadline, including an exact match. Otherwise that delivery is `late`. All remaining parcels are `overdue` if the deadline is strictly before the cutoff and `pending` otherwise.

## Deliver four views

Use `TIMESTAMP` for all times, `BIGINT` for revisions and counts, and text for everything else. Use these exact names.

| View | Columns | One row per |
| --- | --- | --- |
| `silver.scan_versions` | scan_id, revision, received_at, action, shipment_id, scanned_at, status | Winning visible message, including withdrawals and future scan times |
| `silver.active_scans` | scan_id, shipment_id, scanned_at, status | Scan that counted at the cutoff |
| `gold.dispatch` | shipment_id, depot, promised_at, last_scan_id, last_scan_at, status, outcome | Manifest shipment |
| `gold.depot_board` | depot, shipments, on_time, late, pending, overdue, unscanned | Depot in the manifest |

For each depot count every shipment once. The four outcome counts must add up to `shipments`. Count `unscanned` separately across outcomes. Show zero for empty counts.

Save the views and any helpers in dependency order. Check the handout's `START-HERE.md` for submission instructions.
