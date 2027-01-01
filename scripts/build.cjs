// Assemble a single offline document. No runtime dependency on a package
// cache, a CDN, or an external asset.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {gzipSync} = require("node:zlib");
const esbuild = require("esbuild");
const {runtime} = require("./fetch.cjs");
const {cyclingReport,cyclingPreview} = require("./cycling-report.cjs");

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

function stylesheet(name) {
  return text("src/"+name+".css")
    .replace("@@BASE@@", () => text("src/base.css"))
    .replace("@@CATALOG@@", () => [text("src/catalog.css"),text("src/catalog-profile.css")].join("\n"))
    .replace("@@JOBS@@", () => ["jobs","job-graph","job-actions","workflow"].map(name=>text("src/"+name+".css")).join("\n"))
    .replace("@@NOTEBOOK@@", () => text("src/notebook.css"))
    .replace("@@OBJECTS@@", () => text("src/objects.css")+"\n"+text("src/versions.css"))
    .replace("@@RECENT@@", () => text("src/recent.css"))
    .replace("@@IMPORTFILES@@", () => text("src/import-files.css"))
    .replace("@@PIPELINEFLOW@@", () => text("src/pipeline-flow.css")+"\n"+text("src/pipeline-branches.css"))
    .replace("@@EDITOR@@", () => text("src/editor.css"))
    .replace("@@COMPLETION@@", () => text("src/completion.css"))
    .replace("@@DASHBOARD@@", () => ["dashboard-pages","dashboard-advanced","dashboard-data","dashboard-calculation-editor"].map(name=>text("src/"+name+".css")).join("\n"))
    .replace("@@SAVING@@", () => text("src/saving.css"))
    .replace("@@CARDS@@", () => text("src/cards.css"));
}

// Local CLI only. Share Session and the worker bytes without booting the
// workspace, staging user files, or exposing a network service.
function runner(assets) {
  const script = bundle("src/engine.js", "datavibes").outputFiles[0].text;
  if (/<\/script/i.test(script)) throw Error("Unsafe runner script");
  const policy = "default-src 'none'; script-src 'sha256-" + sha256(script, "base64") +
    "' 'wasm-unsafe-eval'; worker-src blob:; connect-src blob:; form-action 'none'; base-uri 'none'";
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy + '"><title>datavibes CLI</title><input type="file" multiple hidden>\n' +
    Object.entries({worker:assets.WORKER, core:assets.ENGINE, parquet:assets.PARQUET, json:assets.JSON})
      .map(([id,data]) => '<script type="application/octet-stream" id="' + id + '">' + data + '</script>\n')
      .join("") + "<script>" + script + "</script>\n";
}

// Compile an independent viewer. Only the inert JSON slot changes at export.
function viewer({SANS,MARK}) {
  const build = bundle("src/share-viewer.js");
  const allowed = ["share-viewer","share-display","dom","dashboard-chart"].map(name => "src/"+name+".js");
  for (const file of Object.keys(build.metafile.inputs)) {
    if (!allowed.includes(file)) throw Error("Unexpected viewer dependency " + file);
  }
  const script = build.outputFiles[0].text;
  const css = stylesheet("share-viewer").replace("@@SANS@@", SANS);
  const license = "datavibes viewer software\n\n"+text("LICENSE")+"\n\nDM Sans\n\n"+text("assets/dm-sans-license.md");
  if (/<\/script/i.test(script) || /<\/style/i.test(css) || license.includes("-->"))
    throw Error("Unsafe viewer template");
  const html = text("src/share-viewer.html")
    .replaceAll("@@MARK@@", MARK)
    .replace("@@CSS_HASH@@", sha256(css,"base64"))
    .replace("@@SCRIPT_HASH@@", sha256(script,"base64"))
    .replace("@@CSS@@", () => css)
    .replace("@@VIEWER_JS@@", () => script)
    .replace("@@VIEWER_NOTICES@@", () => license);
  if (html.split("__DV_SNAPSHOT__").length !== 2 || /@@[A-Z_]+@@/.test(html))
    throw Error("Check the viewer template slots");
  return html;
}

function landingPage(html, assets, report) {
  const total = Buffer.byteLength(html);
  const engine = assets.ENGINE.length + assets.PARQUET.length + assets.JSON.length;
  const mb = bytes => (bytes / 1e6).toFixed(1);
  const share = Math.round(100 * engine / total);
  const slots = {
    ...cyclingPreview(),
    TOTAL_MB: mb(total), ENGINE_MB: mb(engine), APP_MB: mb(total - engine),
    ENGINE_PERCENT: share, APP_PERCENT: 100 - share,
    REPORT_KB: Math.round(Buffer.byteLength(report) / 1000)
  };
  return text("site/index.html").replace(/@@([A-Z_]+)@@/g, (_, key) => {
    if (!Object.hasOwn(slots, key)) throw Error("Unknown landing page token " + key);
    return slots[key];
  });
}

async function build() {
  const engine = await runtime();
  const bindings = bundle(engine.bindings, "duckdb");
  const worker = bindings.outputFiles[0].text + "\n" + bundle("src/worker.js").outputFiles[0].text;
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
  const viewerTemplate = viewer(assets);
  assets.VIEWER = Buffer.from(viewerTemplate).toString("base64");

  // Hash the final inline body, including whitespace supplied by the template.
  // Replacement callbacks preserve dollar signs in bundled source.
  const template = text("src/index.html");
  if (!template.includes("@@APP@@") || !template.includes("@@CSS@@")) throw Error("Missing app or stylesheet slot");
  const page = template.replace("@@CSS@@", () => stylesheet("styles"))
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
  fs.writeFileSync(path.join(dist, "runner.html"), runner(assets));

  // Stage only public, reviewed assets. Never ship the checkout or a local data folder.
  fs.copyFileSync(path.join(dist, "datavibes.html"), path.join(pages, "app/index.html"));
  const report = cyclingReport(viewerTemplate);
  fs.writeFileSync(path.join(pages, "cycling.html"), report);
  fs.writeFileSync(path.join(pages, "index.html"), landingPage(html, assets, report));
  for (const file of [
    "site/site.css", "site/theme.css", "assets/datavibes.svg",
    "assets/dm-sans-latin.woff2", "assets/dm-mono-latin.woff2"
  ]) fs.copyFileSync(path.join(root, file), path.join(pages, path.basename(file)));
  const captures = Object.values(require("./guide-images.cjs")).flat();
  fs.mkdirSync(path.join(pages, "guide/images"), {recursive: true});
  for (const file of ["index.html", "guide.css", ...captures.map(name=>"images/"+name+".png")]) {
    fs.copyFileSync(path.join(root, "site/guide", file), path.join(pages, "guide", file));
  }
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
