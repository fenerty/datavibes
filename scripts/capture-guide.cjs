// Local only. Use fresh offline browser contexts and synthetic examples.
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const groups = require("./guide-images.cjs");
const {openCycling,openHome}=require("./capture-start.cjs");
const dest = path.resolve(__dirname, "../site/guide/images");

async function capture(browser, group) {
  const input = group==="cycling" ? "../dist/pages/cycling.html" : "../dist/datavibes.html";
  const url = pathToFileURL(path.resolve(__dirname, input)).href;
  const context = await browser.newContext({
    offline:true, serviceWorkers:"block", viewport:{width:1360,height:850}, deviceScaleFactor:1,
    colorScheme:"light", reducedMotion:"reduce", timezoneId:"UTC", locale:"en-US"
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  // Keep real elapsed durations for task timelines.
  if (!["jobs","workflows","conditions"].includes(group)) await page.clock.setFixedTime(new Date("2026-03-31T15:00:00Z"));
  const issues = [];
  page.on("pageerror",e=>issues.push(e.message));
  context.on("request",req=>{
    if (req.url()!==url && !/^(blob:|edge:\/\/(downloads-hub|fileicon|resources)\/)/.test(req.url()))
      issues.push("Unexpected request during capture");
  });
  async function open(entry) {
    if (group==="cycling") {
      await page.goto(url);
      await page.locator("#viewChoice").waitFor();
    } else if (group==="home" || entry==="home") await openHome(page,url);
    else await openCycling(page,url);
  }
  const pending = new Set(groups[group]);
  const photos = [];
  async function shot(name, target=page,owner=page) {
    if (!pending.delete(name)) throw Error("Unexpected capture "+name);
    await owner.mouse.move(0,0);
    await owner.evaluate(()=>document.fonts.ready);
    await owner.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    if (await owner.locator("#error:visible,#notice:visible").count()) throw Error("Resolve errors before capturing "+name);
    const bytes = await target.screenshot({type:"png",animations:"disabled",caret:"hide"});
    photos.push({name,bytes});
  }
  const fn = "capture"+group[0].toUpperCase()+group.slice(1);
  await require("./capture-"+group+".cjs")[fn]({page,shot,open});
  await context.close();
  if (issues.length || pending.size) throw Error([...issues,...pending].join(", "));
  fs.mkdirSync(dest,{recursive:true});
  for (const {name,bytes} of photos) {
    fs.writeFileSync(path.join(dest,name+".png"),bytes);
    console.log(name+".png",bytes.length,"bytes");
  }
}

(async()=>{
  const selected=process.argv.slice(2);
  // Native Python/dbt example requires an explicit command and interpreter paths.
  if (!selected.length) selected.push(...Object.keys(groups).filter(name=>!["jobs","python"].includes(name)));
  if (selected.some(group=>!Object.hasOwn(groups,group))) throw Error("Choose a capture group from "+Object.keys(groups).join(", "));
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  try {
    for (const group of selected) await capture(browser,group);
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
