const fs = require("node:fs");
const path = require("node:path");
const {randomInt} = require("node:crypto");

const sample = {
  sales: `receipt,sold_on,store,amount
0401,2026-03-28,Market,48.00
0402,2026-03-28,Market,48.00
0403,2026-03-30,Quarry,30.00
0404,2026-03-31,Station,76.25
0405,2026-04-01,Market,18.95
0406,2026-04-02,Quarry,33.50
0407,2026-04-03,Station,10.00
0408,2026-04-06,Quarry,42.10
0401,2026-03-28,Market,48.00
`,
  refunds: `refund_id,receipt,refunded_on,amount
R01,0401,2026-03-29,12.00
R02,0401,2026-04-04,12.00
R02,0401,2026-04-04,12.00
R03,0403,2026-03-30,30.00
R04,0404,2026-03-31,55.00
R05,0404,2026-04-01,21.26
R06,0405,2026-03-31,1
R07,0406,2026-04-07,17.005
R08,0407,2026-05-01,8.5
R09,9999,2026-04-08,2.00
R10,,2026-04-09,3.00
R11,0405,2026-04-10,0.00
R12,0408,2026-04-10,
R13,0408,2026-04-10,42.10
R14,0408,2026-04-05,1.25
R15,0406,2026-04-12,6
R16,0403,2026-04-12,-5
`
};

// Randomize once, when the instructor creates the project. Every submission
// for this project will be graded against the same files on disk.
function privateExports(clearance) {
  const base = randomInt(1000000, 9000000);
  const id = "R" + randomInt(1000000, 9000000) + "-";
  const half = randomInt(1000, 5000);
  const usd = cents => (cents / 100).toFixed(2);
  const [early, day, late] = clearance
    ? ["2028-02-28", "2028-02-29", "2028-03-01"]
    : ["2025-12-30", "2025-12-31", "2026-01-01"];
  const store = clearance ? "Central" : "South Bank";
  const sales = [
    "receipt,sold_on,store,amount",
    `0${base},${day},${store},${usd(2 * half)}`,
    `${base},${day},${store},${usd(2 * half)}`,
    `${base + 1},${day},Pier,${usd(2 * half)}`,
    `${base + 2},${day},Pier,${usd(half)}`,
    `${base + 3},${early},Hill,${usd(half)}`
  ];
  // The zero-prefixed ID hits its cap exactly. The second receipt at
  // the same price exceeds it by a cent, split across two months.
  const refunds = [
    "refund_id,receipt,refunded_on,amount",
    `${id}1,0${base},${late},${usd(half)}`,
    `${id}2,${base},${late},${usd(half + 1)}`,
    `${id}3,${base + 1},${early},1.00`,
    `${id}4,${base + 1},${late},${usd(2 * half)}`,
    `${id}5,0${base},${late},${usd(half)}`,
    `${id}6,${base},${day},${usd(half)}`,
    `${id}7,${base},${early},-1`,
    `${id}8,${base + 2},${day},1.000`,
    `${id}9,${base + 2},${day},+1.00`,
    `${id}10,${base + 2},${day},0.01`,
    `${id}11,,${late},`,
    `${id}12,${base + 4},${late},invalid`
  ];
  if (clearance) {
    // A busier file tests aggregation beyond the preview and across stores.
    for (let i = 0; i < 213; i++) {
      const cents = randomInt(100, 50000);
      const shop = ["Central", "Hill", "Pier", "North End"][i % 4];
      sales.push(`S${base + i},${i % 3 ? day : late},${shop},${usd(cents)}`);
      if (i % 3 === 0) refunds.push(`${id}${100 + i},S${base + i},${late},${usd(cents - 1)}`);
    }
  }
  sales.push(sales[2], sales[2]);
  refunds.push(refunds[1], refunds[7]);
  return {sales:sales.join("\n") + "\n", refunds:refunds.join("\n") + "\n"};
}

function highStreet(dir) {
  for (const folder of ["data", "private", "silver", "gold"])
    fs.mkdirSync(path.join(dir, folder));
  for (const file of ["BRIEF.md", "datavibes.json", "exercise.json",
    "silver/sales.sql", "silver/refund_decisions.sql", "silver/accepted_refunds.sql",
    "gold/review.sql", "gold/monthly_close.sql"]) {
    fs.copyFileSync(path.join(__dirname, "high-street", file), path.join(dir, file), fs.constants.COPYFILE_EXCL);
  }
  for (const [prefix, files] of [["data/", sample], ["private/winter-", privateExports(false)],
    ["private/clearance-", privateExports(true)]]) {
    for (const [name, csv] of Object.entries(files))
      fs.writeFileSync(path.join(dir, prefix + name + ".csv"), csv, {flag:"wx"});
  }
}

module.exports = {highStreet};
