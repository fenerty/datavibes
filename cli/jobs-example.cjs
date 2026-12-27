const fs = require("node:fs");
const path = require("node:path");

// Source files only. The CLI task or a confirmed launcher run prepares Bronze.
function jobsExample(dir, project, write, example="jobs") {
  project.name = "Order totals";
  const python=[{file:"prepare.py",table:"bronze.orders",format:"parquet"}];
  const source=example==="dbt-job"?"data/orders.parquet":"data/python/orders.parquet";
  if(example==="dbt-job") project.inputs.push({name:"orders",file:source});
  else write("prepare.py", `"""Write one line per item sold. The first argument is the staged output."""
import sys
import duckdb

with duckdb.connect() as db:
    orders = db.sql("""
        select * from (values
            ('001', 'Notebook', 2, 7.50),
            ('001', 'Pencil',   3, 1.00),
            ('002', 'Pen',      2, 2.75),
            ('003', 'Bag',      1, 22.50),
            ('003', 'Notebook', 1, 7.50),
            ('004', 'Mug',      2, 12.25)
        ) as lines(order_id, item, quantity, unit_price)
    """)
    orders.write_parquet(sys.argv[1])
`);
  if(example==="python-job"){
    write("datavibes.job.json",JSON.stringify({version:2,name:"Prepare orders",python},null,2)+"\n");
    return;
  }
  for (const folder of ["models","tests"]) fs.mkdirSync(path.join(dir, folder));
  write("dbt_project.yml", `name: order_lab
version: '1.0'
config-version: 2
profile: order_lab
flags:
  send_anonymous_usage_stats: false
`);
  write("profiles.yml", `order_lab:
  target: local
  outputs:
    local:
      type: duckdb
      path: ':memory:'
      threads: 1
`);
  write("models/order_totals.sql", `select order_id,
       sum(quantity)::integer as units,
       sum(quantity * unit_price)::decimal(12, 2) as order_total
from read_parquet('${source}')
group by order_id
`);
  write("models/schema.yml", `version: 2
models:
  - name: order_totals
    description: One row per order across all item lines.
    config:
      tags: [retail]
    columns:
      - name: order_id
        description: Receipt identifier, including leading zeros.
      - name: units
        description: Number of individual units sold in the order.
      - name: order_total
        description: Total line revenue in US dollars before tax.
        config:
          tags: [currency]
`);
  write("tests/order_totals_match.sql", `-- The register has four receipts. A matching grand total can hide discrepancies.
with receipts as (
    select '001' as order_id, 5 as units, 18.00 as total
    union all select '002', 2, 5.50
    union all select '003', 2, 30.00
    union all select '004', 2, 24.50
), actual as (
    select order_id, count(*) as copies, sum(units) as units, sum(order_total) as total
    from {{ ref('order_totals') }}
    group by order_id
)
select coalesce(r.order_id, a.order_id) as order_id, a.copies,
       r.units as expected_units, a.units as actual_units,
       r.total as expected_total, a.total as actual_total
from receipts as r full outer join actual as a on r.order_id = a.order_id
where a.copies is distinct from 1 or r.order_id is null
   or a.units is distinct from r.units or a.total is distinct from r.total
`);
  write("datavibes.job.json", JSON.stringify({
    ...(example==="dbt-job"?{version:2,name:"Build order totals"}:{version:1,name:"Order refresh",python}),
    dbt:{profile:"order_lab",files:["dbt_project.yml","models/order_totals.sql","models/schema.yml",
      "tests/order_totals_match.sql","dbt.json"]}
  },null,2)+"\n");
  write("dbt.json", JSON.stringify({
    parquet:{[source]:"bronze.orders"},
    models:{"model.order_lab.order_totals":"gold.order_totals"}
  },null,2)+"\n");
}

module.exports = {jobsExample};
