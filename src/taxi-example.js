// NYC TLC via NYC Open Data. The two CSV projections come from the user.
// Keep the browser and CLI definitions together, including the reference checks.
const name="NYC after dark";

export function taxiProject(legacy=false) {
  const schemas=legacy?["bronze","silver","gold"]:["raw","curated","reports"];
  const [raw,curated,reports]=schemas;
  const input=(name,fields)=>({
    ...(legacy?{}:{layer:raw}),name,format:"csv",columns:fields.map(field=>[field,"VARCHAR"])
  });
  const selected=reports+".hourly";
  const sql=`SELECT * FROM ${selected} ORDER BY pickup_date, pickup_hour, borough;`;
  return {
    version:legacy?19:27,name,sample:false,...(legacy?{}:{schemas}),
    inputs:[
      input("trips",["lpep_pickup_datetime","lpep_dropoff_datetime","pulocationid","dolocationid",
        "trip_distance","total_amount","payment_type","cbd_congestion_fee"]),
      input("zones",["locationid","borough","zone"])
    ],
    views:views(raw,curated,reports),
    annotations:annotations(raw,curated,reports),
    jobs:{runs:[],checks:checks(raw,curated,reports)},
    workspace:{
      panel:"dashboard",selected,active:0,pipeline:null,others:[],chart:null,status:null,
      drafts:[{title:"Query "+selected,sql,original:sql,layer:reports,target:selected}],
      boards:{active:0,items:[dashboard(reports)]},
      notebook:notebook(raw,reports)
    }
  };
}

// The trip projection has no unique ride ID. Equal rows can be separate trips.
// Trimming first keeps the CSV reader from applying a strict cast before TRY_CAST.
function typedTrips(raw) {
  return `SELECT try_cast(trim(lpep_pickup_datetime) AS TIMESTAMP) AS picked_up,
       try_cast(trim(lpep_dropoff_datetime) AS TIMESTAMP) AS dropped_off,
       pulocationid AS pickup_id,
       dolocationid AS dropoff_id,
       try_cast(trim(trip_distance) AS DOUBLE) AS miles,
       try_cast(trim(total_amount) AS DECIMAL(12,2)) AS total_usd,
       payment_type AS payment_code,
       try_cast(trim(cbd_congestion_fee) AS DECIMAL(12,2)) AS congestion_fee_usd
FROM ${raw}.trips`;
}

function views(raw,curated,reports) {
  return [
    {layer:curated,name:"zones",sql:`-- Keep competing labels visible to the unique key check.
SELECT DISTINCT locationid, borough, zone
FROM ${raw}.zones`},
    {layer:curated,name:"trips",sql:typedTrips(raw)},
    {layer:curated,name:"pickups",sql:`-- Ambiguous keys fail validation. Avoid multiplying trips even during review.
WITH lookup AS (
  SELECT locationid, borough, zone
  FROM ${curated}.zones
  QUALIFY count(*) OVER (PARTITION BY locationid) = 1
)
SELECT t.*,
       z.locationid IS NULL AS unmapped,
       coalesce(z.borough, 'Unmapped') AS borough,
       coalesce(z.zone, 'Unmapped') AS pickup_area,
       CAST(t.picked_up AS DATE) AS pickup_date,
       hour(t.picked_up) AS pickup_hour,
       CASE WHEN hour(t.picked_up) IS NULL THEN NULL
            WHEN hour(t.picked_up) >= 20 OR hour(t.picked_up) < 6
            THEN 'Night' ELSE 'Day' END AS period,
       CASE WHEN t.dropped_off > t.picked_up AND isfinite(t.dropped_off)
                 AND t.miles > 0 AND isfinite(t.miles) AND t.total_usd > 0
            THEN t.total_usd END AS screened_usd
FROM ${curated}.trips t
LEFT JOIN lookup z ON t.pickup_id = z.locationid`},
    {layer:reports,name:"hourly",sql:`SELECT pickup_date, pickup_hour, period, borough,
       count(*) AS trips,
       count(screened_usd) AS screened_trips,
       coalesce(sum(screened_usd), 0) AS screened_usd
FROM ${curated}.pickups
GROUP BY pickup_date, pickup_hour, period, borough`},
    {layer:reports,name:"join_audit",sql:`SELECT
  (SELECT count(*) FROM ${raw}.trips) AS source_trips,
  (SELECT count(*) FROM ${raw}.trips t
   LEFT JOIN ${raw}.zones z ON t.pulocationid = z.locationid) AS naive_trips,
  count(*) AS fixed_trips,
  count_if(unmapped) AS unmapped,
  count(*) FILTER (WHERE miles <= 0) AS nonpositive_miles,
  count(*) FILTER (WHERE total_usd <= 0) AS nonpositive_amounts,
  count(*) FILTER (WHERE dropped_off <= picked_up) AS nonpositive_times,
  count(*) - count(screened_usd) AS omitted_from_amount
FROM ${curated}.pickups`},
    {layer:reports,name:"duplicate_labels",sql:`SELECT locationid AS pickup_id, borough, zone, count(*) AS copies
FROM ${raw}.zones
GROUP BY locationid, borough, zone
HAVING count(*) > 1`}
  ];
}

function checks(raw,curated,reports) {
  return [
    {name:"Verify January pickups and extract limits",sql:`-- Reaching either download cap can mean a partial extract.
WITH times AS (
  SELECT try_cast(trim(lpep_pickup_datetime) AS TIMESTAMP) AS pickup
  FROM ${raw}.trips
)
SELECT count(*) BETWEEN 1 AND 49999
   AND count(*) = count_if(pickup >= TIMESTAMP '2025-01-01' AND pickup < TIMESTAMP '2025-02-01')
   AND (SELECT count(*) FROM ${raw}.zones) BETWEEN 1 AND 999
FROM times`},
    {name:"Verify a unique label per pickup zone",sql:`-- Check the source independently of the saved lookup.
WITH labels AS (
  SELECT DISTINCT locationid, borough, zone FROM ${raw}.zones
)
SELECT count(*) = count(DISTINCT locationid)
   AND count(*) = count(nullif(trim(locationid), ''))
   AND count(*) = count(nullif(trim(borough), ''))
   AND count(*) = count(nullif(trim(zone), ''))
   AND count(*) = (SELECT count(*) FROM ${curated}.zones)
   AND NOT EXISTS (SELECT * FROM labels EXCEPT SELECT * FROM ${curated}.zones)
FROM labels`},
    {name:"Preserve every trip through the join",sql:`-- EXCEPT ALL checks every copy, even if one lost trip and one extra trip cancel out.
WITH typed AS (
  ${typedTrips(raw).replaceAll("\n","\n  ")}
), expected AS (
  SELECT t.*, z.locationid IS NULL AS unmapped,
         coalesce(z.borough, 'Unmapped') AS borough,
         coalesce(z.zone, 'Unmapped') AS pickup_area
  FROM typed t LEFT JOIN ${curated}.zones z ON t.pickup_id = z.locationid
), missing AS (
  SELECT * FROM expected
  EXCEPT ALL
  SELECT picked_up, dropped_off, pickup_id, dropoff_id, miles, total_usd,
         payment_code, congestion_fee_usd, unmapped, borough, pickup_area
  FROM ${curated}.pickups
)
SELECT NOT EXISTS (SELECT * FROM missing)
   AND source_trips = fixed_trips
   AND fixed_trips = (SELECT count(*) FROM ${curated}.pickups)
   AND unmapped = (SELECT count_if(unmapped) FROM expected)
FROM ${reports}.join_audit`},
    {name:"Preserve pickup and screened counts",sql:`-- Recompute the screen and reconcile each group, including zero-dollar groups.
WITH expected AS (
  SELECT CAST(picked_up AS DATE) AS pickup_date, hour(picked_up) AS pickup_hour,
         CASE WHEN hour(picked_up) IS NULL THEN NULL
              WHEN hour(picked_up) BETWEEN 6 AND 19 THEN 'Day' ELSE 'Night' END AS period,
         borough, count(*) AS trips,
         count(*) FILTER (WHERE eligible) AS screened_trips,
         CAST(sum(CASE WHEN eligible THEN total_usd ELSE 0 END) AS DECIMAL(24,6)) AS screened_usd
  FROM (
    SELECT *, miles > 0 AND isfinite(miles) AND total_usd > 0
           AND dropped_off > picked_up AND isfinite(dropped_off) AS eligible
    FROM ${curated}.pickups
  ) p
  GROUP BY 1, 2, 3, 4
)
SELECT fixed_trips = (SELECT sum(trips) FROM ${reports}.hourly)
   AND fixed_trips - omitted_from_amount = (SELECT sum(screened_trips) FROM ${reports}.hourly)
   AND (SELECT count(*) FROM expected) = (SELECT count(*) FROM ${reports}.hourly)
   AND NOT EXISTS (
     SELECT * FROM expected
     EXCEPT ALL
     SELECT pickup_date, pickup_hour, period, borough, trips, screened_trips,
            CAST(screened_usd AS DECIMAL(24,6))
     FROM ${reports}.hourly
   )
FROM ${reports}.join_audit`},
    {name:"Match the captured January sample",sql:`-- These historical answers can change when NYC revises the source files.
SELECT source_trips = 48288 AND naive_trips = 48319
   AND unmapped = 129 AND nonpositive_miles = 2669
   AND nonpositive_amounts = 185 AND nonpositive_times = 48
   AND omitted_from_amount = 2789
   AND (SELECT count(*) FROM ${raw}.zones) = 263
   AND (SELECT count(*) FROM ${curated}.zones) = 260
   AND (SELECT sum(screened_usd) FROM ${reports}.hourly) = 1028506.83
   AND (SELECT sum(trips) FROM ${reports}.hourly WHERE period = 'Night') = 8977
FROM ${reports}.join_audit`}
  ];
}

function annotations(raw,curated,reports) {
  return [
    {table:raw+".trips",description:"One reported green taxi pickup. The extract has no unique ride ID. Keep every row.",
      tags:["NYC TLC","January 2025"],expectations:[{type:"nonempty"}]},
    {table:raw+".zones",description:"One map record with geometry omitted. A location can appear several times.",tags:["NYC TLC"]},
    {table:curated+".zones",description:"One distinct location ID and label combination. Check for conflicting labels."},
    {table:curated+".zones",column:"locationid",description:"Text key for the pickup location.",
      expectations:[{type:"not_blank"},{type:"unique"}]},
    {table:curated+".trips",description:"One trip with typed mileage, charges and local timestamps."},
    {table:curated+".trips",column:"picked_up",description:"Pickup time in New York local time.",expectations:[{type:"not_null"}]},
    {table:curated+".trips",column:"total_usd",description:"Reported total in US dollars, including zero or negative amounts.",
      expectations:[{type:"not_null"}]},
    {table:curated+".pickups",description:"One trip after lookup. Missing or ambiguous locations appear as Unmapped."},
    {table:curated+".pickups",column:"pickup_id",description:"Location key. Many trips can start at the same place."},
    {table:curated+".pickups",column:"screened_usd",description:"Reported total for trips with positive duration, distance and charge. Otherwise null."},
    {table:reports+".hourly",description:"One observed borough, date and pickup hour. Night covers 8 PM through 5:59 AM.",
      tags:["dashboard"],expectations:[{type:"nonempty"}]},
    {table:reports+".hourly",column:"trips",description:"Pickups in this group. Sum across groups to count trips.",
      expectations:[{type:"range",min:"1"}]},
    {table:reports+".hourly",column:"pickup_hour",description:"Hour of pickup in New York local time.",
      expectations:[{type:"range",min:"0",max:"23"}]},
    {table:reports+".join_audit",description:"One row comparing the source count with both joins across the full extract."},
    {table:reports+".duplicate_labels",description:"One repeated location and label combination with its copy count."}
  ];
}

function dashboard(reports) {
  const source=reports+".hourly";
  const counter=(title,measure,color,options={})=>({
    title,source,kind:"counter",measure,group:null,op:"sum",sort:"label",limit:10,width:"third",color,...options
  });
  const audit=(title,measure,color)=>counter(title,measure,color,{source:reports+".join_audit",page:1});
  const chart=(title,kind,group,color,limit,sort="label")=>({
    title,source,kind,measure:"trips",group,op:"sum",sort,limit,width:"half",color
  });
  const note=(title,text,options={})=>({
    title,source,kind:"text",text,measure:null,group:null,op:"count",sort:"label",limit:10,width:"half",color:"blue",...options
  });
  return {
    name,source,pages:["Pickup patterns","Join audit"],page:0,
    filters:[
      {source,column:"period",initial:"Night"},
      {source,column:"borough",mode:"multi"},
      {source,column:"pickup_date",mode:"range"}
    ],
    widgets:[
      counter("Green taxi pickups","trips","blue"),
      counter("Trips with positive readings","screened_trips","teal"),
      counter("Screened trip totals","screened_usd","purple",{format:"usd"}),
      chart("Pickups by borough","bar","borough","teal",10,"value"),
      chart("Daily pickup volume","line","pickup_date","blue",31),
      chart("Local pickup hour","bar","pickup_hour","purple",24),
      note("January 2025 · New York City",
        "Night runs from 8 PM to 5:59 AM local time. Switch to Day or clear the filters to compare pickup counts. Screened totals include only trips with positive duration, distance and reported charges. Open Join audit to see how a lookup can add trips. NYC TLC via NYC Open Data."),
      audit("Source trips","source_trips","blue"),
      audit("Raw join rows","naive_trips","orange"),
      audit("Reconciled trips","fixed_trips","teal"),
      note("Why did the trip count change?",
        "Pickup patterns filters do not affect these totals. In the January reference files, location 56 adds 31 rows to the raw join. Location 103 repeats but has no pickups. Compare the counts above with the repeated labels below.",
        {page:1,width:"full"}),
      {title:"Repeated pickup labels",source:reports+".duplicate_labels",kind:"table",measure:null,group:"pickup_id",
        op:"count",sort:"label",limit:25,width:"full",color:"blue",page:1},
      audit("Unmapped pickup IDs · trips","unmapped","purple"),
      audit("Zero or negative miles","nonpositive_miles","orange"),
      audit("Excluded from charge total","omitted_from_amount","rose")
    ]
  };
}

function notebook(raw,reports) {
  const text=source=>({type:"text",source});
  const sql=source=>({type:"sql",source});
  return {name:"Find the extra pickups",active:1,cells:[
    text("# Where did the extra pickups come from?\n\nSelect just the first line in the next cell. Press Ctrl+Shift+Enter (⌘+Shift+Enter on Mac). On touch, place the cursor on line one and choose Cell actions → Run selected text. Run the whole cell next. Why did the count change?"),
    sql(`SELECT count(*) AS pickups FROM ${raw}.trips AS t
LEFT JOIN ${raw}.zones AS z ON t.pulocationid = z.locationid`),
    text("## Which labels repeat?\n\nA pickup can match more than one row in the map. Count the copies of each label, then work out how many pickups use each of those IDs."),
    sql(`SELECT locationid, borough, zone, count(*) AS copies
FROM ${raw}.zones
GROUP BY locationid, borough, zone
HAVING count(*) > 1
ORDER BY copies DESC`),
    text("## Explain every extra row\n\nA label with two copies adds one row per pickup. A label with three copies adds two, but only if a pickup matches."),
    sql(`SELECT d.pickup_id, d.zone, d.copies,
       count(t.pulocationid) AS matched_pickups,
       count(t.pulocationid) * (d.copies - 1) AS extra_rows
FROM ${reports}.duplicate_labels AS d
LEFT JOIN ${raw}.trips AS t ON d.pickup_id = t.pulocationid
GROUP BY d.pickup_id, d.zone, d.copies
ORDER BY extra_rows DESC`),
    text("## Preserve unmatched trips\n\nCompare the source with the corrected join. The lookup collapses identical labels and flags conflicts. The left join retains pickups that lack a match. How many trips would an inner join lose?"),
    sql(`SELECT source_trips, naive_trips, fixed_trips, unmapped,
       fixed_trips = source_trips AS reconciled
FROM ${reports}.join_audit`),
    text("## How busy are nights in Queens?\n\nSum the trips in each group. Night has 10 hours and Day has 14. Compare the hourly averages over all 31 days. Try another borough. In Pickup patterns, clear the filters, then choose that borough and one period. Compare pickups with Green taxi pickups."),
    sql(`SELECT period, sum(trips) AS pickups,
       round(sum(trips) / (31 * CASE WHEN period = 'Night' THEN 10 ELSE 14 END), 1)
         AS pickups_per_hour
FROM ${reports}.hourly
WHERE borough = 'Queens'
GROUP BY period
ORDER BY period`)
  ]};
}
