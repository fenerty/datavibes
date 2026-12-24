import { silverSQL } from "./transforms.js";

// Persist only the transformation plan. File names are not read into it,
// although the user's chosen aliases can still reveal personal information.
export const keyOf = t => t.layer + "." + t.name;
export const quoted = name => '"' + name.replaceAll('"', '""') + '"';
export const queryOf = t => "SELECT " + (t.columns.length > 150
  ? t.columns.slice(0, 10).map(([c]) => quoted(c)).join(",\n       ")
  : "*") + "\nFROM " + t.layer + "." + quoted(t.name) + ";";

const alias = /^[a-z_][a-z0-9_]{0,62}$/;
export function suggest(filename, used) {
  let base = filename.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 55);
  if (!base || /^\d/.test(base)) base = "data_" + base;
  let name = base;
  for (let i = 2; used.has(name); i++) name = base + "_" + i;
  used.add(name);
  return name;
}

export function validateName(name) {
  if (typeof name !== "string" || !alias.test(name))
    throw Error("Choose a name starting with a lowercase letter or underscore. Use up to 63 lowercase letters, numbers, and underscores.");
}

export function recipe(project, catalog) {
  const inputs = project.sources.map(({name, format}) => ({
    name, format, columns:catalog.find(t => t.layer === "bronze" && t.name === name).columns
  }));
  return {version:1, sample:!!project.demo, inputs, views:project.views.map(({layer,name,sql}) => ({layer,name,sql}))};
}

export function parseRecipe(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw Error("Choose a datavibes project JSON file."); }
  if (data?.version !== 1 || !Array.isArray(data.inputs) || !Array.isArray(data.views))
    throw Error("Unsupported project. Choose a version 1 datavibes project.");
  const seen = new Set();
  function unique(layer,name) {
    validateName(name);
    const key = layer + "." + name;
    if (seen.has(key)) throw Error("Duplicate table in project.");
    seen.add(key);
  }
  const inputs = data.inputs.map(({name, format, columns}) => {
    unique("bronze", name);
    if (!["csv","parquet"].includes(format) || !Array.isArray(columns) || !columns.length ||
        columns.length > 1024 || columns.some(c => !Array.isArray(c) || c.length !== 2 || c.some(s => typeof s !== "string")))
      throw Error("Invalid input specification.");
    return {name, format, columns};
  });
  const views = data.views.map(({layer, name, sql}) => {
    if (!["silver","gold"].includes(layer) || typeof sql !== "string" || !sql.trim() || sql.length > 16000)
      throw Error("Invalid view specification.");
    unique(layer,name);
    return {layer,name,sql};
  });
  return {version:1,sample:data.sample===true,inputs,views};
}

export function examples() {
  function file(name, records) {
    const file = new File(["ride_id,weekday,miles\n"+records],name+".csv",{type:"text/csv"});
    return {name,file,format:"csv"};
  }
  const sources = [
    file("rides_a","001,Mon,30\n002,Tue,25\n003,Thu,13\n"),
    file("rides_b","003,Thu,13\n004,Sat,10\n005,Sun,13\n")
  ];
  const tables = sources.map(({name}) => ({layer:"bronze",name,
    columns:["ride_id","weekday","miles"].map(col=>[col,"VARCHAR"])}));
  const views = [
    {layer:"silver", name:"rides", sql:silverSQL(tables,{key:"ride_id",measure:"miles"})},
    {layer:"gold", name:"weekly_miles", sql:`SELECT sum(dv_value)::INTEGER AS all_rows,
       sum(dv_value) FILTER (WHERE dv_status = 'accepted')::INTEGER AS by_ride_id,
       sum(DISTINCT dv_value)::INTEGER AS by_distance
FROM silver.rides`}
  ];
  return {sources,views,demo:true};
}

export const demoQueries = [
  {title:"Did I really ride 100 miles this week?", target:"gold.weekly_miles",layer:"gold",
   note:"Two exports overlap. Compare the rules, then inspect the repeated ride in the next query.",
   sql:`SELECT 'Every row' AS counting_rule, all_rows AS miles
FROM gold.weekly_miles
UNION ALL
SELECT 'Each ride ID once', by_ride_id FROM gold.weekly_miles
UNION ALL
SELECT 'Each distance once', by_distance FROM gold.weekly_miles
ORDER BY miles DESC;`},
  {title:"Which ride appeared twice?", target:"silver.rides",
   note:"Thursday’s ride appears in both files. Sunday’s ride has the same distance but a different ID.",
   sql:`SELECT ride_id, weekday, miles, dv_source, dv_status
FROM silver.rides
WHERE dv_value = 13
ORDER BY ride_id, dv_source;`},
  {title:"How far did I ride each day?",target:"silver.rides",
   note:"One record per ride. Choose Chart to compare the five days.",
   sql:`SELECT weekday, sum(dv_value)::INTEGER AS miles
FROM silver.rides
WHERE dv_status = 'accepted'
GROUP BY weekday
ORDER BY miles DESC;`}
];
