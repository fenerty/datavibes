const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {run} = require("../cli/datavibes.cjs");
const {readExercise} = require("../cli/exercise.cjs");
const {withSession} = require("../cli/runner.cjs");

async function parcelRun(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dv-parcel-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir = path.join(root,"instructor");
  await run(["exercise",dir,"--example","parcel-run"]);
  const spec = readExercise(dir);
  const brief = fs.readFileSync(path.join(dir,"BRIEF.md"),"utf8");
  assert.ok(brief.includes(spec.title));
  for (const {table} of spec.outputs) assert.ok(brief.includes(table));
  assert.deepEqual(spec.outputs.map(o=>o.points),[25,20,35,20]);
  assert.doesNotMatch(brief,/private\/|SELECT\s/i);
  assert.equal(spec.rounds.length,3);
  return spec;
}

// A common mistake is treating the source revision as text. Confirm that
// a learner can get the sample right yet return a different private version.
const lexicalErrors = `WITH by_text AS (
  SELECT scan_id, revision AS rev
  FROM bronze.scans CROSS JOIN bronze.shift
  WHERE received_at <= cutoff_at
  QUALIFY row_number() OVER (PARTITION BY scan_id ORDER BY revision DESC) = 1
)
SELECT count(*) FROM by_text JOIN silver.scan_versions USING (scan_id)
WHERE rev::BIGINT <> revision`;

test("Parcel Run rebuilds the shift without future knowledge or lost shipments", {timeout:90000}, async t=>{
  const {reference,rounds} = await parcelRun(t);
  await withSession({sources:rounds[0],views:reference},async ({request})=>{
    const query = async sql=>(await request({op:"run",sql})).rows;
    assert.deepEqual(await query(lexicalErrors),[[0]]);
    assert.deepEqual(await query(`SELECT scan_id, revision, action, shipment_id FROM silver.scan_versions
      WHERE scan_id IN ('A02','B02','E01','F03') ORDER BY scan_id`),[
      ["A02",2,"UPSERT","0042"],["B02",2,"DELETE",null],["E01",2,"UPSERT","0045"]
    ]);
    assert.deepEqual((await query("SELECT scan_id FROM silver.active_scans ORDER BY scan_id")).flat(),
      ["A01","A02","B01","D01","D02","F01","F02","G00","G01"]);
    assert.deepEqual(await query(`SELECT shipment_id, last_scan_id, status, outcome
      FROM gold.dispatch ORDER BY shipment_id`),[
      ["0042","A02","delivered","on_time"],
      ["0043",null,"unscanned","pending"],
      ["0044","D02","delivered","late"],
      ["0045",null,"unscanned","pending"],
      ["0046","F02","out_for_delivery","overdue"],
      ["0047","G01","delivered","on_time"],
      ["42","B01","loaded","overdue"]
    ]);
    assert.deepEqual(await query("SELECT * FROM gold.depot_board ORDER BY depot"),[
      ["Hill",1,1,0,0,0,0],["Oak",3,1,0,1,1,1],["Pier",3,0,1,1,1,1]
    ]);
  });
});

test("Parcel Run private shifts cover corrections, restorations, silent depots and the full queue", {timeout:120000}, async t=>{
  const {reference,rounds} = await parcelRun(t);
  for (const [i,sources] of rounds.slice(1).entries()) {
    await withSession({sources,views:reference},async ({request})=>{
      const query = async sql=>(await request({op:"run",sql})).rows;
      assert.deepEqual(await query(lexicalErrors),[[1]]);
      assert.deepEqual(await query(`SELECT revision, action, shipment_id LIKE '0%'
        FROM silver.scan_versions WHERE scan_id LIKE '%-A'`),[[10,"UPSERT",true]]);
      assert.deepEqual(await query(`SELECT status, outcome, last_scan_at = cutoff_at::TIMESTAMP
        FROM gold.dispatch CROSS JOIN bronze.shift WHERE last_scan_id LIKE '%-B'`),[["delivered","late",true]]);
      assert.deepEqual(await query(`SELECT status, outcome FROM gold.dispatch
        WHERE last_scan_id LIKE '%-9'`),[["out_for_delivery","overdue"]]);
      assert.deepEqual(await query(`SELECT count(*) FROM gold.dispatch WHERE status = 'unscanned'
        AND (last_scan_id IS NOT NULL OR last_scan_at IS NOT NULL)`),[[0]]);
      const board = [["Grove",1,0,0,0,1,0],["Park",2,0,0,1,1,2],["Quay",3,1,1,1,0,1]];
      if (i===1) board.unshift(["Central",216,54,54,54,54,0]);
      assert.deepEqual(await query("SELECT * FROM gold.depot_board ORDER BY depot"),board);
      assert.deepEqual(await query("SELECT count(*) FROM silver.active_scans"),[[i===0 ? 4 : 220]]);
    });
  }
});
