const fs = require("node:fs");
const path = require("node:path");
const {examples} = require("../src/project.js");
const {silverSQL} = require("../src/transforms.js");
const {rideView} = require("../src/dashboard-presets.js");
const {projectName} = require("../src/workspace.js");
const {highStreet} = require("./high-street.cjs");

// Use the browser's own synthetic records and computation rules. Leave plain
// editable files behind so the exercise has no dependency on sample mode.
async function rides(project, write) {
  const {sources} = examples();
  const [first, second] = await Promise.all(sources.map(s => s.file.text()));
  write("data/rides.csv", first + second.slice(second.indexOf("\n") + 1));
  const columns = ["ride_id","weekday","miles"].map(field => [field, "VARCHAR"]);
  write("silver/rides.sql", silverSQL([{layer:"bronze", name:"rides", columns}],
    {key:"ride_id", measure:"miles"}) + "\n");
  write("gold/ride_log.sql", rideView.sql + "\n");
  write("checks/weekly.sql", "SELECT count(*) = 5 AND sum(miles) = 91 AS correct FROM gold.ride_log\n");
  project.inputs.push({name:"rides", file:"data/rides.csv"});
  project.views.push({name:"silver.rides", file:"silver/rides.sql"},
    {name:"gold.ride_log", file:"gold/ride_log.sql"});
  project.annotations.push(
    {table:"bronze.rides", description:"Original ride entries from two overlapping exports.", tags:["cycling"]},
    {table:"silver.rides", column:"dv_status", description:"Review this flag before counting a ride."},
    {table:"gold.ride_log", description:"One row per accepted ride, ordered by riding day.",
      tags:["cycling","weekly"], expectations:[{type:"nonempty"}]},
    {table:"gold.ride_log", column:"ride_id", description:"Original ride identifier with leading zeroes.",
      expectations:[{type:"not_blank"},{type:"unique"}]},
    {table:"gold.ride_log", column:"miles", description:"Distance covered on this ride.", tags:["miles"],
      expectations:[{type:"not_null"},{type:"range",min:"0"}]}
  );
  project.checks.push({name:"Five rides and 91 miles", file:"checks/weekly.sql"});
  project.dashboards.push({
    name:"Cycling overview", source:"gold.ride_log", filters:["ride_day","distance_band"],
    widgets:[
      {kind:"counter", title:"Total miles", op:"sum", measure:"miles"},
      {kind:"counter", title:"Rides", op:"count", color:"teal"},
      {kind:"counter", title:"Miles per ride", op:"avg", measure:"miles", color:"purple"},
      {kind:"line", title:"Miles by riding day", op:"sum", measure:"miles", group:"ride_day", sort:"label"},
      {kind:"bar", title:"Rides by distance", op:"count", group:"distance_band", color:"teal"},
      {kind:"table", title:"Ride details", group:"ride_day"}
    ]
  });
}

async function init(dir, example) {
  const native=["jobs","python-job","dbt-job"].includes(example);
  if (example !== undefined && !native && !["rides","high-street"].includes(example))
    throw Error("Available examples include rides, high-street, jobs, python-job and dbt-job.");
  const project = {version:1, name:projectName(path.basename(dir)), inputs:[], views:[], annotations:[], checks:[], dashboards:[]};
  if (fs.existsSync(dir)) throw Error("Choose a new directory for init.");
  fs.mkdirSync(path.dirname(dir), {recursive:true});
  fs.mkdirSync(dir);
  const write = (name, value) => fs.writeFileSync(path.join(dir, name), value, {flag:"wx"});
  for (const folder of ["data","silver","gold","checks"]) fs.mkdirSync(path.join(dir, folder));
  write(".gitignore", "data/\n*.datavibes.json\n*.parquet\n*.csv\ndatavibes.runs.json\nruns/\n.datavibes-job.lock\ntarget/\ndbt_packages/\nlogs/\n.user.yml\n");
  if (native) require("./jobs-example.cjs").jobsExample(dir,project,write,example);
  if (example === "high-street") {
    fs.mkdirSync(path.join(dir, "queries"));
    highStreet(write);
    return {manifest:path.join(dir, "datavibes.json"), evals:path.join(dir, "evals.json"), next:"eval"};
  }
  if (example === "rides") await rides(project, write);
  write("datavibes.json", JSON.stringify(project, null, 2) + "\n");
  return {manifest:path.join(dir, "datavibes.json"), next:example==="dbt-job" ? "Copy the order lab output to data/orders.parquet and review docs/LAUNCHER.md." : native ? "Review docs/JOBS-EXAMPLE.md and the local script." : example ? "build" : "Add inputs to datavibes.json."};
}

module.exports = {init};
