const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {chromium} = require("playwright");

const dist = path.resolve(__dirname, "../dist");
const pages = path.join(dist, "pages");
const landing = ["index.html","site.css","datavibes.svg","dm-sans-latin.woff2","dm-mono-latin.woff2"];

test("embedded gzip header omits the build OS and preserves the pinned engine", () => {
  const html = fs.readFileSync(path.join(dist,"datavibes.html"),"utf8");
  const payload = html.match(/<script id="core"[^>]*>([^<]+)<\/script>/);
  const core = Buffer.from(payload[1],"base64");
  assert.equal(core[9],255);
  const wasm = require.resolve("@duckdb/duckdb-wasm/dist/duckdb-base.wasm");
  assert.ok(require("node:zlib").gunzipSync(core).equals(fs.readFileSync(wasm)));
});

test("only reviewed assets ship on Pages and the release checksum matches the download", () => {
  const files = fs.readdirSync(pages, {recursive:true, withFileTypes:true})
    .filter(entry=>!entry.isDirectory())
    .map(entry=>path.relative(pages,path.join(entry.parentPath,entry.name)).replaceAll("\\","/"));
  assert.deepEqual(files.sort(),[...landing,"app/index.html","licenses.txt"].sort());
  const digest = createHash("sha256").update(fs.readFileSync(path.join(dist,"datavibes.html"))).digest("hex");
  assert.equal(fs.readFileSync(path.join(dist,"datavibes.html.sha256"),"utf8"),digest+"  datavibes.html\n");
});

test("the project page has working local assets, keyboard demo, and distribution links", async t=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const context = await browser.newContext({serviceWorkers:"block"});
  const root = "https://host.test/datavibes/";
  const unexpected = [];
  await context.route("**/*", route=>{
    const url = route.request().url();
    const file = url === root ? "index.html" : url.slice(root.length);
    if (url.startsWith(root) && landing.includes(file)) return route.fulfill({path:path.join(pages,file)});
    unexpected.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror",e=>unexpected.push(e.message));
  await page.goto(root);
  await page.evaluate(()=>document.fonts.ready);
  assert.ok(await page.evaluate(()=>document.images[0].naturalWidth>0 && [...document.fonts].every(f=>f.status==="loaded")));
  const link = name=>page.getByRole("link",{name,exact:true}).evaluate(a=>a.href);
  assert.equal(await link("Launch datavibes"),root+"app/");
  assert.equal(await link("View source on GitHub"),"https://github.com/fenerty/datavibes");
  assert.equal(await link("Download for offline use"),"https://github.com/fenerty/datavibes/releases/latest/download/datavibes.html");
  for (const width of [320,390,768,921,1101,1440]) {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({colorScheme:width%2 ? "dark" : "light"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
  }
  const check = page.getByRole("checkbox");
  await check.focus();
  const value = ()=>page.locator(".summary").innerText();
  assert.match(await value(),/^91 mi\s+5 rides$/);
  await page.keyboard.press("Space");
  assert.match(await value(),/^104 mi\s+6 entries$/);
  await page.keyboard.press("Space");
  assert.match(await value(),/^91 mi\s+5 rides$/);
  assert.deepEqual(unexpected,[]);
});
