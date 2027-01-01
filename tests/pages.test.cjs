const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {chromium} = require("playwright");

const dist = path.resolve(__dirname, "../dist");
const pages = path.join(dist, "pages");
const landing = ["index.html","site.css","theme.css","datavibes.svg","dm-sans-latin.woff2","dm-mono-latin.woff2"];
const sample = "cycling.html";
const images = Object.values(require("../scripts/guide-images.cjs")).flat().map(name=>"images/"+name+".png");
const guide = ["index.html","guide.css",...images].map(file=>"guide/"+file);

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
  assert.deepEqual(files.sort(),[...landing,...guide,sample,"app/index.html","licenses.txt"].sort());
  const digest = createHash("sha256").update(fs.readFileSync(path.join(dist,"datavibes.html"))).digest("hex");
  assert.equal(fs.readFileSync(path.join(dist,"datavibes.html.sha256"),"utf8"),digest+"  datavibes.html\n");
});

test("the project page has working local assets, keyboard demo, and distribution links", async t=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
  t.after(()=>browser.close());
  const context = await browser.newContext({serviceWorkers:"block"});
  const unexpected = [];
  // Browser-managed downloads can bypass Playwright routing. Serve just
  // the public sample on loopback so the download itself is exercised.
  let downloads = 0;
  const server = require("node:http").createServer((req,res)=>{
    if (req.url!=="/"+sample || req.method!=="GET") {
      unexpected.push(req.url);
      return res.writeHead(404).end();
    }
    downloads++;
    res.writeHead(200,{"Content-Type":"text/html"});
    res.end(fs.readFileSync(path.join(pages,sample)));
  });
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const root = "http://127.0.0.1:"+server.address().port+"/";
  await context.route("**/*", route=>{
    const url = route.request().url();
    const file = url.slice(root.length)+(url.endsWith("/")?"index.html":"");
    if (url===root+sample) return route.continue();
    if (url.startsWith(root) && [...landing,...guide].includes(file)) return route.fulfill({path:path.join(pages,file)});
    unexpected.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror",e=>unexpected.push(e.message));
  async function checkTheme(){
    const background=()=>page.locator("html").evaluate(el=>getComputedStyle(el).backgroundColor);
    for(const scheme of ["dark","light"]){
      const dark=scheme==="dark";
      await page.emulateMedia({colorScheme:scheme});
      const toggle=page.getByRole("switch",{name:dark?"Use light mode":"Use dark mode"});
      const lightPaper="rgb(255, 255, 255)",darkPaper="rgb(17, 23, 28)";
      assert.equal(await background(),dark?darkPaper:lightPaper);
      await toggle.press("Space");
      assert.equal(await background(),dark?lightPaper:darkPaper);
      assert.ok(await page.locator(dark?".theme .moon":".theme .sun").isVisible());
      await toggle.click();
      assert.equal(await background(),dark?darkPaper:lightPaper);
    }
  }
  await page.goto(root);
  await page.evaluate(()=>document.fonts.ready);
  assert.ok(await page.evaluate(()=>document.images[0].naturalWidth>0 && [...document.fonts].every(f=>f.status==="loaded")));
  const link = name=>page.getByRole("link",{name,exact:true}).evaluate(a=>a.href);
  assert.equal(await link("Launch datavibes"),root+"app/");
  assert.equal(await link("Guide"),root+"guide/");
  assert.equal(await link("one HTML file"),root+"#offline");
  assert.equal(await link("interactive HTML report"),root+"guide/#share");
  assert.equal(await link("View source on GitHub"),"https://github.com/fenerty/datavibes");
  assert.equal(await link("Download for offline use"),"https://github.com/fenerty/datavibes/releases/latest/download/datavibes.html");
  assert.equal(await link("Release notes and checksum"),"https://github.com/fenerty/datavibes/releases/latest");

  // Measure the published file independently of the builder, without loading it in the page.
  const html = fs.readFileSync(path.join(pages,"app/index.html"),"utf8");
  const bytes = Buffer.byteLength(html);
  const engine = ["core","parquet","json"].reduce((n,id)=>
    n + html.match(new RegExp('<script id="'+id+'"[^>]*>([^<]+)</script>'))[1].length,0);
  const mb = n=>(n/1e6).toFixed(1)+" MB";
  const percent = Math.round(100*engine/bytes);
  const figure = page.locator(".size");
  assert.equal(await figure.locator("strong").textContent(),mb(bytes));
  assert.deepEqual(await figure.locator("dd").allTextContents(),[mb(engine),percent+"%",mb(bytes-engine),(100-percent)+"%"]);
  const ratio = await figure.locator("rect").evaluate(bar=>bar.getBoundingClientRect().width/bar.ownerSVGElement.getBoundingClientRect().width);
  assert.ok(Math.abs(100*ratio-percent)<0.1);
  assert.doesNotMatch(await page.content(),/@@[A-Z_]+@@/);

  const questions = page.locator("summary");
  assert.equal(await questions.count(),3);
  for (const question of await questions.all()) {
    await question.press("Enter");
    assert.ok(await question.evaluate(el=>el.parentElement.open));
  }
  assert.equal(await link("command line"),root+"guide/#cli");
  assert.equal(await link("Privacy and limits"),"https://github.com/fenerty/datavibes/blob/main/SECURITY.md");
  await checkTheme();
  for (const width of [320,390,768,921,1101,1440]) {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({colorScheme:width%2 ? "dark" : "light"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"overflow at "+width);
  }
  for (const question of await questions.all()) await question.press("Space");
  assert.equal(await page.locator("details[open]").count(),0);
  const distance = page.getByRole("radiogroup",{name:"Filter by ride distance"});
  const radio = name=>distance.getByRole("radio",{name,exact:true});
  const view = async (name, miles, average, days)=>{
    assert.ok(await radio(name).isChecked());
    const summary = page.locator(".summary .result:visible");
    assert.deepEqual(await summary.locator("strong,b").allTextContents(),[miles+" mi",String(days.length),String(average)]);
    const points = page.locator(".plot .result:visible .point");
    assert.deepEqual(await points.evaluateAll(items=>items.map(point=>Array.from(point.querySelectorAll("text"),el=>el.textContent))),days);
    const chart = page.getByRole("img",{name:/^Miles by riding day/});
    assert.equal(await chart.getAttribute("aria-label"),"Miles by riding day. "+days.map(([n,d])=>d+" "+n).join(", ")+".");
  };
  const short = [["13","Thu"],["10","Sat"],["13","Sun"]];
  const long = [["30","Mon"],["25","Tue"]];
  await view("All rides",91,18.2,[...long,...short]);
  await radio("All rides").focus();
  await page.keyboard.press("ArrowRight");
  await view("Under 15 mi",36,12,short);
  await page.keyboard.press("ArrowRight");
  await view("25+ mi",55,27.5,long);
  await page.setViewportSize({width:320,height:740});
  await radio("All rides").click();
  await view("All rides",91,18.2,[...long,...short]);
  await radio("Under 15 mi").click();
  await view("Under 15 mi",36,12,short);
  assert.equal(downloads,0);
  const kb = Math.round(fs.statSync(path.join(pages,sample)).size/1000);
  const report = page.getByRole("link",{name:"Download full report "+kb+" KB"});
  assert.equal(await report.getAttribute("href"),sample);
  const [copy] = await Promise.all([page.waitForEvent("download"),report.click()]);
  assert.equal(copy.suggestedFilename(),sample);
  assert.ok(fs.readFileSync(await copy.path()).equals(fs.readFileSync(path.join(pages,sample))));
  assert.equal(downloads,1);
  await page.setViewportSize({width:1440,height:850});

  // Check the published guide in the existing Pages test. Real screenshot
  // capture is an opt-in local command, never a pixel comparison in CI.
  await page.getByRole("link",{name:"Guide",exact:true}).click();
  await checkTheme();
  assert.equal(await link("landing page sample"),root+"#cycling");
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"),"https://datavibes.apf.fyi/guide/");
  const chapters = await page.locator(".chapters section").evaluateAll(sections=>sections.map(s=>s.id));
  assert.deepEqual(chapters,[
    "build","share","pipeline","transform","objects","resume","editor","notebook",
    "catalog","dashboards","refresh","jobs","nyc-taxi","cli","native","evals","training"
  ]);
  assert.equal(await page.locator("nav a").count(),chapters.length);
  const ids=await page.locator("[id]").evaluateAll(nodes=>nodes.map(n=>n.id));
  assert.equal(new Set(ids).size,ids.length,"Guide links need unique targets");
  // Bookmarks from earlier editions and links in shared projects must survive a reorder.
  for(const [anchor,chapter] of Object.entries({
    explore:"build",protect:"resume","ride-files":"pipeline","dashboard-pages":"dashboards",
    "reader-files":"refresh","job-designer":"jobs","native-python":"native","local-job":"native"
  })) assert.equal(await page.locator("#"+anchor).evaluate(n=>n.closest("section").id),chapter);
  for (const [i,chapter] of chapters.entries()) {
    const nav = page.locator("nav a").nth(i);
    const number = String(i+1).padStart(2,"0");
    assert.equal(await nav.locator("span").textContent(),number);
    await nav.click();
    assert.equal(page.url(),root+"guide/#"+chapter);
    assert.equal(await page.locator("#"+chapter+" h2 span").textContent(),number);
    assert.equal(await page.locator("#"+chapter+" h2").textContent(),await nav.textContent());
  }
  assert.equal(await link("Open workspace"),root+"app/");
  const sources=await page.locator("#nyc-taxi .samples a").evaluateAll(links=>links.map(a=>{
    const url=new URL(a.href);
    return [url.origin,url.pathname,url.searchParams.get("$limit"),url.searchParams.get("$select").split(",").length];
  }));
  assert.deepEqual(sources,[
    ["https://data.cityofnewyork.us","/resource/nkud-f3se.csv","50000",8],
    ["https://data.cityofnewyork.us","/resource/8meu-9t5y.csv","1000",3]
  ]);
  const shots=await page.locator("figure img").evaluateAll(async elements=>Promise.all(elements.map(async image=>{
    image.loading="eager";
    await image.decode();
    if (!image.alt || image.closest("a").href!==image.src) throw Error("Check the guide image description and link");
    if (image.naturalWidth!==Number(image.getAttribute("width")) || image.naturalHeight!==Number(image.getAttribute("height")))
      throw Error("Update the dimensions of "+image.src);
    return image.getAttribute("src");
  })));
  assert.deepEqual(shots.sort(),images.slice().sort());
  const files=selector=>page.locator(selector).evaluateAll(links=>
    Object.fromEntries(links.map(a=>[a.download,decodeURIComponent(a.href.split(",")[1])])));
  const {january,february}=require("../scripts/capture-parsing.cjs");
  assert.deepEqual(await files("#branch-files a[download]"),require("../scripts/capture-branches.cjs").samples);
  assert.deepEqual(await files("#reader-files a[download]"),{"rides-01.csv":january,"rides-02.csv":february});
  assert.deepEqual(await files("a[download]:not(#branch-files a,#reader-files a)"),{
    ...require("../scripts/capture-jsonl.cjs").samples,
    ...require("../scripts/capture-importing.cjs").stock,
    ...require("../scripts/capture-gate.cjs").samples,
    "order_lines.csv":require("../scripts/capture-formulas.cjs").orders,
    "calendar-trips.datavibes.json":require("../scripts/calendar-example.cjs").calendar.toString(),
    "borough-trips.datavibes.json":require("../scripts/dashboard-example.cjs").example.toString(),
    ...require("../scripts/capture-reports.cjs").samples,
    ...require("../scripts/capture-folder.cjs").practiceFiles,
    ...require("../scripts/capture-pipeline.cjs").samples
  });
  assert.ok(await page.locator('a[href^="#"]').evaluateAll(links=>links.every(a=>document.getElementById(a.hash.slice(1)))));
  for (const width of [320,768,1440]) {
    await page.setViewportSize({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"guide overflow at "+width);
    assert.ok(await page.locator("header").evaluate(el=>el.offsetHeight<=80),"header wrapped at "+width);
  }
  assert.deepEqual(unexpected,[]);
});
