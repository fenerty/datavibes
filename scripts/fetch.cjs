// Only the build uses the network. DuckDB's base browser bundle still uses
// the wasm_eh extension ABI. Change these pins together with the npm package.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");

const version = "v2.0.1";
const cache = path.resolve(__dirname, "../.work", version, "wasm_eh");
const pins = {
  core: "a09f306e600ed5ef708b9c41983735d914fbaec26e9d38959239b99678cbdca5",
  parquet: "fa88a43aa7366f3ac3b6d0ea6b3a0292c8da45b06070aabcd56da1233078ebcf",
  json: "01a1b18983a3515e606863c8cf284ec9ee988e7a7f578dbd1ef9c83c5b096389"
};

function checked(name, bytes) {
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (pins[name] !== digest) throw Error("DuckDB checksum mismatch for " + name);
  return bytes;
}

async function extension(name) {
  const filename = name + ".duckdb_extension.wasm";
  const file = path.join(cache, filename);
  if (fs.existsSync(file)) return checked(name, fs.readFileSync(file));
  const url = "https://extensions.duckdb.org/" + version + "/wasm_eh/" + filename;
  console.log("Fetching " + url);
  const res = await fetch(url, {
    headers: {"User-Agent": "datavibes-build/0.1"},
    redirect: "error", signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) throw Error("Could not fetch " + url + " (HTTP " + res.status + ")");
  const bytes = checked(name, Buffer.from(await res.arrayBuffer()));
  fs.mkdirSync(cache, {recursive: true});
  fs.writeFileSync(file, bytes, {flag: "wx"});
  return bytes;
}

async function runtime() {
  const wasm = require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  const core = checked("core", fs.readFileSync(wasm));
  const [parquet, json] = await Promise.all([extension("parquet"), extension("json")]);
  return {core, parquet, json, version, bindings: path.join(path.dirname(wasm), "duckdb-browser-blocking.mjs")};
}

module.exports = {runtime};
