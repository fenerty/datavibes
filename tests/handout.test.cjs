const test = require("node:test");
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {handout} = require("../cli/handout.cjs");

const read = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8").replaceAll("\r\n", "\n");
const assignment = {
  title:"Shop & market",
  inputs:[{name:"orders", file:"data/orders.csv"}],
  outputs:[{table:"gold.daily", points:100, columns:[["order_date", "DATE"], ["total", "DECIMAL(18,2)"]]}]
};

test("Learner page includes the public contract and brief with offline fonts and styles", () => {
  const brief = [
    "# Shop & market", "", "## Compare stores", "One row for each **day**.", "",
    "| View | Grain |", "| --- | --- |", "| `gold.daily` | A day |", "",
    "1. Check `order_date`.", "2. Check totals.", "", "- Save views.", "- Save project."
  ].join("\r\n");
  const html = handout(assignment, brief);
  assert.match(html, /<h1>Shop &amp; market<\/h1>/);
  assert.doesNotMatch(html, /<h2>Shop &amp; market/);
  assert.match(html, /<h2>Compare stores<\/h2>/);
  assert.match(html, /<strong>day<\/strong>/);
  assert.match(html, /<td><code>gold.daily<\/code><\/td>/);
  assert.match(html, /<ol><li>Check <code>order_date<\/code>/);
  assert.match(html, /<ul><li>Save views\.<\/li>/);
  assert.match(html, /<dt>bronze.orders<\/dt><dd>data\/orders.csv<\/dd>/);
  assert.match(html, /<summary><code>gold.daily<\/code><span>100 pts<\/span><\/summary>/);
  assert.match(html, /<dt>total<\/dt><dd>DECIMAL\(18,2\)<\/dd>/);
  assert.ok(html.includes("Saved views and schemas only"));
  const css = html.match(/<style>([\s\S]+?)<\/style>/)[1];
  const hash = createHash("sha256").update(css).digest("base64");
  assert.ok(html.includes("default-src 'none'; style-src 'sha256-" + hash + "'; font-src data:"));
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
  assert.equal(css.match(/url\("data:font\/woff2;base64,/g).length, 2);
  for (const file of ["LICENSE", "assets/dm-sans-license.md", "assets/dm-mono-license.md"])
    assert.ok(html.includes(read(file)));
});

test("Brief and rubric text cannot inject markup, styles, or destinations", () => {
  const payload = '"><img src="x"><script></script><base href="x"><style></style>';
  const brief = [
    "# " + payload, "## " + payload, "`" + payload + "`", "- " + payload,
    "| Field |", "| --- |", "| " + payload + " |",
    "[click](https://example.invalid)", "![image](data:image/png,abc)",
    "~~~", payload, "~~~"
  ].join("\n");
  const html = handout({
    title:"</title>" + payload,
    inputs:[{name:payload, file:payload}],
    outputs:[{table:payload, points:payload, columns:[[payload, payload]]}]
  }, brief);
  assert.match(html, /&lt;\/title&gt;&quot;&gt;&lt;img/);
  assert.match(html, /<pre><code>&quot;&gt;&lt;img/);
  assert.doesNotMatch(html, /<(?:script|img|base|iframe|link|object|form)\b/i);
  assert.equal(html.match(/<style>/g).length, 1);
  const links = [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(new Set(links), new Set(["datavibes.html","Starter.datavibes.json","BRIEF.md","START-HERE.md"]));
});
