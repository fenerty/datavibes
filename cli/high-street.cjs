const fs = require("node:fs");
const path = require("node:path");

// The fictional receipt IDs include leading zeros, exact copies, and
// conflicting versions. Keep the data row order stable for evals.json.
function highStreet(write) {
  write("data/sales.csv", `receipt,sold_on,store,amount
0001,2026-03-02,Quarry,119.95
0002,2026-03-02,Market,89.99
0003,2026-03-02,Station,59.50
0004,2026-03-09,Quarry,75.25
0004,2026-03-09,Quarry,75.25
0005,2026-03-09,Market,65.90
0006,2026-03-09,Station,44.00
0007,2026-03-16,Quarry,54.80
0008,2026-03-16,Market,74.11
0009,2026-03-16,Station,86.50
,2026-03-16,Market,27.50
0010,2026-04-06,Quarry,124.99
0011,2026-04-06,Market,81.75
0012,2026-04-06,Station,94.05
0013,2026-04-13,Quarry,89.50
0014,2026-04-13,Market,110.35
0015,2026-04-13,Station,70.99
0016,2026-04-20,Quarry,85.51
0017,2026-04-20,Market,87.90
0018,2026-04-20,Station,64.96
0019,2026-04-20,Quarry,14.995
0020,2026-04-20,Station,11.10
0020,2026-04-20,Station,11.11
`);
  write("data/refunds.csv", `refund_id,receipt,amount
R01,0001,29.95
R02,0001,20.05
R02,0001,20.05
R03,0005,10.00
R04,0006,44.00
R05,0010,55.49
R06,0014,10.00
R07,0012,5.25
R08,9999,9.99
R09,,10.01
R10,0015,50.00
R11,0015,30.00
`);

  const templates = [
    "README.md", "datavibes.json", "evals.json",
    "silver/events.sql", "silver/sales.sql", "silver/refunds.sql", "silver/accepted_refunds.sql",
    "gold/receipts.sql", "gold/exceptions.sql", "gold/store_totals.sql",
    "checks/coverage.sql", "checks/grain.sql", "checks/money.sql", "checks/market.sql",
    "queries/scoreboard.sql", "queries/review.sql"
  ];
  for (const file of templates)
    write(file, fs.readFileSync(path.join(__dirname, "examples/high-street", file)));
}

module.exports = {highStreet};
