// Assemble a single offline document. No runtime dependency on a package
// cache, a CDN, or an external asset.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {gzipSync} = require("node:zlib");
const esbuild = require("esbuild");
const {runtime} = require("./fetch.cjs");

const root = path.resolve(__dirname, "..");
const text = name => fs.readFileSync(path.resolve(root, name), "utf8").replaceAll("\r\n", "\n");
const asset = name => fs.readFileSync(path.join(root, "assets", name)).toString("base64");
const sha256 = (input, encoding) => createHash("sha256").update(input).digest(encoding);

function bundle(entry, globalName) {
  return esbuild.buildSync({
    absWorkingDir: root, entryPoints: [entry], bundle: true, write: false,
    platform: "browser", format: "iife", globalName, target: "es2022",
    minify: true, metafile: true, legalComments: "inline"
  });
}

// The npm DuckDB package omits its license and ships a few dependencies
// already inlined. Their notices are supplied together in assets/. Collect
// additional licenses from the package files used by either browser bundle.
function notices(...builds) {
  const parts = [
    "datavibes", text("LICENSE"),
    "Third-party software and fonts", text("assets/duckdb-license.txt")
  ];
  const dirs = new Set();
  for (const build of builds) {
    for (const input of Object.keys(build.metafile.inputs)) {
      const dir = input.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
      if (dir) dirs.add(dir);
    }
  }
  for (const dir of [...dirs].sort()) {
    const {name, version} = JSON.parse(text(dir + "/package.json"));
    if (name === "@duckdb/duckdb-wasm") continue;
    const files = fs.readdirSync(path.resolve(root, dir))
      .filter(file => /^(license|notice|copyrightnotice)(\.(txt|md))?$/i.test(file)).sort();
    if (!files.length) throw Error("Missing license for " + name);
    parts.push(name + " " + version, ...files.map(file => text(dir + "/" + file)));
  }
  parts.push(text("assets/dm-mono-license.md"), text("assets/dm-sans-license.md"));
  return Buffer.from(parts.join("\n\n")).toString("base64");
}

async function build() {
  const engine = await runtime();
  const bindings = bundle(engine.bindings, "duckdb");
  const worker = bindings.outputFiles[0].text + "\n" + text("src/worker.js");
  const app = bundle("src/app.js");
  const core = gzipSync(engine.core, {level: 9});
  // Use the RFC 1952 default OS field so Windows and Linux builds agree.
  core[9] = 255;
  const assets = {
    MARK: Buffer.from(text("assets/datavibes.svg")).toString("base64"),
    SANS: asset("dm-sans-latin.woff2"),
    MONO: asset("dm-mono-latin.woff2"),
    WORKER: Buffer.from(worker).toString("base64"),
    ENGINE: core.toString("base64"),
    PARQUET: engine.parquet.toString("base64"),
    JSON: engine.json.toString("base64"),
    LICENSES: notices(bindings, app)
  };

  // Hash the final inline body, including whitespace supplied by the template.
  // Replacement callbacks preserve dollar signs in bundled source.
  const template = text("src/index.html");
  if (!template.includes("@@APP@@") || !template.includes("@@CSS@@")) throw Error("Missing app or stylesheet slot");
  const page = template.replace("@@CSS@@", () => text("src/styles.css"))
    .replace("@@APP@@", () => app.outputFiles[0].text)
    .replace(/@@([A-Z_]+)@@/g, (token, key) => {
      if (key === "SCRIPT_HASH") return token;
      if (!Object.hasOwn(assets, key)) throw Error("Unknown template token " + key);
      return assets[key];
    });
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  if (scripts.length !== 1 || !page.includes("@@SCRIPT_HASH@@")) throw Error("Expected one hashed app script");
  const html = page.replace("@@SCRIPT_HASH@@", sha256(scripts[0][1], "base64"));
  const dist = path.join(root, "dist");
  const pages = path.join(dist, "pages");
  fs.mkdirSync(path.join(pages, "app"), {recursive: true});
  fs.writeFileSync(path.join(dist, "datavibes.html"), html);
  fs.writeFileSync(path.join(dist, "datavibes.html.sha256"), sha256(html, "hex") + "  datavibes.html\n");

  // Stage only public, reviewed assets. Never ship the checkout or a local data folder.
  fs.copyFileSync(path.join(dist, "datavibes.html"), path.join(pages, "app/index.html"));
  for (const file of [
    "site/index.html", "site/site.css", "assets/datavibes.svg",
    "assets/dm-sans-latin.woff2", "assets/dm-mono-latin.woff2"
  ]) fs.copyFileSync(path.join(root, file), path.join(pages, path.basename(file)));
  fs.writeFileSync(path.join(pages, "licenses.txt"), [
    text("LICENSE"), text("assets/dm-mono-license.md"), text("assets/dm-sans-license.md")
  ].join("\n\n"));
  console.log("Built dist/datavibes.html with DuckDB " + engine.version + " (" + Buffer.byteLength(html) + " bytes)");
  console.log("SHA-256 " + sha256(html, "hex"));
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
