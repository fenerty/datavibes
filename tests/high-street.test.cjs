const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {init} = require("../cli/init.cjs");
const manifest = require("../cli/manifest.cjs");
const files = require("../cli/files.cjs");
const {readSuite} = require("../src/eval-spec.js");

test("High Street creates a standalone exercise and preserves an existing folder", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dv-starter-"));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const dir = path.join(root, "My shops");
  const result = await init(dir, "high-street");
  const read = file => fs.readFileSync(path.join(dir, file), "utf8");
  assert.equal(result.next, "eval");
  const {sources, views, boards, annotations, checks} = manifest.read(dir);
  assert.deepEqual(sources.map(s => s.name), ["sales", "refunds"]);
  assert.equal(views.length, 7);
  assert.equal(boards.items.length, 2);
  assert.equal(annotations.flatMap(a => a.expectations ?? []).length, 28);
  assert.equal(checks.length, 3);
  for (const file of ["queries/scoreboard.sql", "queries/review.sql"])
    assert.ok(files.sql(dir, file));

  // Each case points at a data row by position, excluding the CSV header.
  const cases = readSuite(JSON.parse(read("evals.json")));
  assert.equal(cases.length, 6);
  assert.equal(read("data/sales.csv").split("\n")[2], "0002,2026-03-02,Market,89.99");
  assert.equal(read("data/refunds.csv").split("\n")[1], "R01,0001,29.95");
  for (const {file} of cases.flatMap(c => c.expect)) {
    if (!file) continue;
    const sql = files.sql(dir, file);
    assert.ok(!checks.some(check => check.sql === sql), "A variant assertion must stay out of the baseline");
  }

  fs.writeFileSync(result.evals, "my changes");
  await assert.rejects(init(dir, "high-street"), /new directory/);
  assert.equal(read("evals.json"), "my changes");
});
