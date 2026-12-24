const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {highStreet} = require("../cli/training/high-street.cjs");
const {readExercise} = require("../cli/exercise.cjs");
const {withSession} = require("../cli/runner.cjs");

function example(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dv-close-"));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  highStreet(dir);
  return {dir, ...readExercise(dir)};
}

test("High Street describes every deliverable and keeps grading inputs stable", t => {
  const {dir, title, outputs, rounds} = example(t);
  const brief = fs.readFileSync(path.join(dir, "BRIEF.md"), "utf8");
  assert.ok(brief.includes(title));
  for (const {table} of outputs) assert.ok(brief.includes(table));
  assert.deepEqual(outputs.map(o => o.points), [15, 25, 25, 35]);
  assert.doesNotMatch(brief, /refund_decisions|private\/|SELECT\s/i);
  assert.equal(rounds.length, 3);
  for (const round of rounds)
    assert.deepEqual(round.map(s => s.name), ["sales", "refunds"]);
  const contents = sets => sets.map(set => set.map(s => fs.readFileSync(s.path, "utf8")));
  const before = contents(rounds);
  assert.throws(() => highStreet(dir), {code:"EEXIST"});
  assert.deepEqual(contents(readExercise(dir).rounds), before);
});

test("High Street posts by cash date and reviews whole over-limit groups", {timeout:90000}, async t => {
  const {rounds, reference} = example(t);
  await withSession({sources:rounds[0], views:reference}, async ({request}) => {
    const query = async sql => (await request({op:"run", sql})).rows;
    assert.deepEqual(await query("SELECT * FROM gold.review ORDER BY refund_id"), [
      ["R04", "0404", "over_refund"],
      ["R05", "0404", "over_refund"],
      ["R06", "0405", "before_sale"],
      ["R07", "0406", "bad_amount"],
      ["R09", "9999", "missing_sale"],
      ["R10", null, "missing_sale"],
      ["R11", "0405", "bad_amount"],
      ["R12", "0408", "bad_amount"],
      ["R14", "0408", "before_sale"],
      ["R16", "0403", "bad_amount"]
    ]);
    assert.deepEqual(await query("SELECT * FROM gold.monthly_close ORDER BY month_start, store"), [
      ["2026-03-01", "Market", 2, 1, "96.00", "12.00", "84.00"],
      ["2026-03-01", "Quarry", 1, 1, "30.00", "30.00", "0.00"],
      ["2026-03-01", "Station", 1, 0, "76.25", "0.00", "76.25"],
      ["2026-04-01", "Market", 1, 1, "18.95", "12.00", "6.95"],
      ["2026-04-01", "Quarry", 2, 2, "75.60", "48.10", "27.50"],
      ["2026-04-01", "Station", 1, 0, "10.00", "0.00", "10.00"],
      ["2026-05-01", "Station", 0, 1, "0.00", "8.50", "-8.50"]
    ]);
  });
});

test("Private exercises cover tied amounts, reason precedence and a full file beyond preview", {timeout:120000}, async t => {
  const {rounds, reference} = example(t);
  for (const [i, sources] of rounds.slice(1).entries()) {
    await withSession({sources, views:reference}, async ({request}) => {
      const query = async sql => (await request({op:"run", sql})).rows;
      assert.deepEqual(await query("SELECT reason, count(*) FROM gold.review GROUP BY reason ORDER BY reason"),
        [["bad_amount", 3], ["before_sale", 1], ["missing_sale", 2], ["over_refund", 2]]);
      assert.deepEqual(await query("SELECT sum(sale_count), sum(refund_count) FROM gold.monthly_close"),
        i === 0 ? [[5, 4]] : [[218, 75]]);
      // Two distinct requests at the same price together refund the
      // zero-prefixed receipt in full, even with an extra copy of one.
      assert.deepEqual(await query(`SELECT count(*), sum(refunded_usd) = min(gross_usd)
        FROM silver.accepted_refunds JOIN silver.sales USING (receipt)
        WHERE receipt LIKE '0%'`), [[2, true]]);
      if (i === 0) {
        assert.deepEqual(await query(`SELECT month_start, sale_count, refund_count, net_usd < 0
          FROM gold.monthly_close WHERE store = 'South Bank' ORDER BY month_start`), [
          ["2025-12-01", 2, 0, false], ["2026-01-01", 0, 2, true]
        ]);
      }
    });
  }
});
