# Daylight · Measure electricity use

Did a home use no electricity, or did its meter go quiet? Build a daily report that keeps those answers separate. Give the support team a single list of periods when it cannot verify usage.

## Read the two exports

| Input | Columns | One record represents |
| --- | --- | --- |
| `bronze.schedule` | meter_id, usage_day, step_minutes | One requested day for a meter, with readings expected every 30 or 60 minutes |
| `bronze.readings` | meter_id, read_at, total_wh | One snapshot of a cumulative electricity counter in whole watt-hours |

Both CSVs open as text. Keep IDs exact, including leading zeros. Dates and timestamps are valid and use UTC. Each day lasts 1,440 minutes. Counters are nonnegative integers. File order has no meaning.

## Build the Silver views

**`silver.readings`** — Keep every distinct snapshot, including readings outside the schedule. The same meter and timestamp always give the same counter. Remove repeat copies. Return `meter_id`, `read_at`, and `total_wh`.

**`silver.intervals`** — Produce every expected interval for each scheduled meter and day, even if no readings arrived. Start at midnight and use that day's step until the next midnight. An interval belongs to the day it starts. A snapshot at midnight can close one day and open the next.

Return `meter_id`, `usage_day`, `start_at`, `end_at`, `status`, and `used_wh`. Use only the same meter's readings at the two exact endpoints. Ignore any extra readings between them.

- **`gap`** — Either endpoint is missing. Leave usage null. Never spread a longer change across missing intervals.
- **`reset`** — Both readings exist and the counter fell. Leave usage null. The new reading can start the next interval.
- **`measured`** — Otherwise subtract the starting value from the ending value. An unchanged counter gives zero.

## Deliver the Gold reports

**`gold.daily_usage`** — One row per scheduled meter and day. Return `meter_id`, `usage_day`, `measured_minutes`, `gap_minutes`, `reset_minutes`, and `used_wh`. Add up the minutes in each status, using zero for absent statuses. Sum measured usage only. Leave usage null when no interval was measured.

**`gold.outages`** — One row per uninterrupted span of unverified usage for a meter. Combine touching gaps and resets, even across midnight or a change of step. A measured interval or unscheduled time breaks the span. Return `meter_id`, `start_at`, `end_at`, and `lost_minutes` from the first start to the last end. This report describes missing evidence. A home may still have had power.

Use `VARCHAR` for IDs and status, `DATE` for days, `TIMESTAMP` for times, and `BIGINT` for minutes and watt-hours. Save views in dependency order. See `START-HERE.md` for submission steps.

## Before submitting

- Does each requested day account for all 1,440 minutes?
- For each meter, do the minutes in the outage report equal the combined gap and reset minutes in the daily report?
