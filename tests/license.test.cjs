const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = name => fs.readFileSync(path.resolve(__dirname, "..", name), "utf8").replaceAll("\r\n", "\n");

test("the standalone app includes the datavibes MIT license and third-party notices", () => {
  assert.equal(require("../package.json").license, "MIT");
  const html = read("dist/datavibes.html");
  const payload = html.match(/<script id="notices"[^>]*>([^<]+)<\/script>/);
  assert.ok(payload, "Missing offline notices");
  const notices = Buffer.from(payload[1], "base64").toString("utf8");
  assert.ok(notices.startsWith("datavibes\n\n" + read("LICENSE")), "Missing datavibes license");
  for (const file of ["duckdb-license.txt", "dm-mono-license.md", "dm-sans-license.md"]) {
    assert.ok(notices.includes(read("assets/" + file)), "Missing " + file);
  }
  assert.ok(notices.includes("Apache Arrow") && notices.includes("Apache License"), "Missing Arrow notices");
});
