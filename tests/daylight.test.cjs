const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {daylight} = require("../cli/training/daylight.cjs");
const {readExercise} = require("../cli/exercise.cjs");
const {withSession} = require("../cli/runner.cjs");
const {lineageFor} = require("../src/catalog-model.js");

function example(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"dv-daylight-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  daylight(dir);
  return {dir,...readExercise(dir)};
}

test("Daylight scores measured zero, an offline meter, a reset and exact midnight boundaries",
  {timeout:90000}, async t=>{
    const {dir,title,outputs,rounds,reference} = example(t);
    const brief = fs.readFileSync(path.join(dir,"BRIEF.md"),"utf8");
    assert.ok(brief.includes(title));
    for (const {table} of outputs) assert.ok(brief.includes(table));
    assert.doesNotMatch(brief,/private\/|SELECT\s/i);
    assert.deepEqual(outputs.map(o=>o.points),[15,35,25,25]);
    assert.equal(rounds.length,3);
    await withSession({sources:rounds[0],views:reference},async ({catalog,request})=>{
      const lineage = lineageFor(catalog,"gold.daily_usage","used_wh");
      assert.equal(lineage.complete,true);
      assert.ok(lineage.upstream.some(x=>x.table==="bronze.readings" && x.column==="total_wh"));
      const query = async sql=>(await request({op:"run",sql})).rows;
      assert.deepEqual(await query("SELECT count(*) FROM silver.readings"),[[14]]);
      assert.deepEqual(await query("SELECT count(*) FROM silver.intervals"),[[96]]);
      assert.deepEqual(await query(`SELECT hour(start_at), status, used_wh
        FROM silver.intervals WHERE meter_id = '001' AND hour(start_at) IN (0,1,2,3,4,5,6,23)
        ORDER BY start_at`),[
        [0,"measured",250],[1,"gap",null],[2,"gap",null],[3,"reset",null],
        [4,"measured",100],[5,"measured",0],[6,"measured",350],[23,"measured",300]
      ]);
      assert.deepEqual(await query("SELECT * FROM gold.daily_usage ORDER BY meter_id"),[
        ["001","2026-06-30",300,1080,60,1000],
        ["002","2026-06-30",0,1440,0,null],
        ["1","2026-06-30",90,1350,0,0]
      ]);
      assert.deepEqual(await query("SELECT * FROM gold.outages ORDER BY meter_id, start_at"),[
        ["001","2026-06-30 01:00:00","2026-06-30 04:00:00",180],
        ["001","2026-06-30 07:00:00","2026-06-30 23:00:00",960],
        ["002","2026-06-30 00:00:00","2026-07-01 00:00:00",1440],
        ["1","2026-06-30 00:00:00","2026-06-30 22:30:00",1350]
      ]);
    });
  });

test("Daylight joins across changes of cadence, breaks at unscheduled days and covers late failures",
  {timeout:120000}, async t=>{
    const {rounds,reference} = example(t);
    const [,midnight,long] = rounds;
    await withSession({sources:midnight,views:reference},async ({request})=>{
      const query = async sql=>(await request({op:"run",sql})).rows;
      assert.deepEqual(await query(`SELECT usage_day, measured_minutes, gap_minutes, reset_minutes,
        used_wh > 0 FROM gold.daily_usage WHERE meter_id LIKE '0%' ORDER BY usage_day`),[
        ["2028-02-29",60,1380,0,true],["2028-03-01",60,1350,30,true]
      ]);
      // A calendar-day partition would incorrectly split the 120-minute outage.
      assert.deepEqual(await query(`SELECT start_at, end_at, lost_minutes
        FROM gold.outages WHERE meter_id LIKE '0%' ORDER BY start_at`),[
        ["2028-02-29 00:00:00","2028-02-29 22:00:00",1320],
        ["2028-02-29 23:00:00","2028-03-01 01:00:00",120],
        ["2028-03-01 02:00:00","2028-03-02 00:00:00",1320]
      ]);
      assert.deepEqual(await query(`SELECT start_at::DATE, lost_minutes
        FROM gold.outages WHERE meter_id NOT LIKE '0%' ORDER BY start_at`),[
        ["2028-02-28",1440],["2028-03-01",1440]
      ]);
    });
    await withSession({sources:long,views:reference},async ({request})=>{
      const query = async sql=>(await request({op:"run",sql})).rows;
      assert.deepEqual(await query("SELECT count(*) FROM silver.readings"),[[240]]);
      assert.deepEqual(await query("SELECT status, count(*) FROM silver.intervals GROUP BY status ORDER BY status"),
        [["gap",2],["measured",237],["reset",1]]);
      assert.deepEqual(await query("SELECT start_at, end_at, lost_minutes FROM gold.outages ORDER BY start_at"),[
        ["2028-01-02 05:30:00","2028-01-02 06:30:00",60],
        ["2028-01-02 12:30:00","2028-01-02 13:00:00",30]
      ]);
      assert.deepEqual(await query(`SELECT usage_day, measured_minutes, gap_minutes, reset_minutes
        FROM gold.daily_usage WHERE measured_minutes < 1440`),[["2028-01-02",1350,60,30]]);
    });
  });
