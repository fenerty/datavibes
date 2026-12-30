const {captureCalculations}=require("../scripts/capture-calculations.cjs");
const test=require("node:test");
const {captureCalendar}=require("../scripts/capture-calendar.cjs");
const {openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const {readBoards,validateBoards,shareable}=require("../src/dashboard-model.js");
const {widget,kindsFor}=require("../src/dashboard-presets.js");
const {displayValue}=require("../src/dashboard-chart.js");

test("chart settings bind both axes, preserve exact labels and keep private notes out of exports",()=>{
  const table={layer:"gold",name:"daily",columns:[["day","VARCHAR"],["zone","VARCHAR"],
    ["price","DECIMAL(10,2)"],["fare","DOUBLE"]]};
  const board=w=>({active:0,items:[{source:"gold.daily",name:"Travel",filters:[],widgets:[w]}]});
  const charts=[
    widget(table,"pivot",{op:"sum",measure:"fare",format:"usd"}),
    widget(table,"line",{measure:"price",op:"avg",secondMeasure:"fare"}),
    widget(table,"scatter"),
    widget(table,"text",{text:"<b>PRIVATE_NOTE</b>\nSecond line"}),
    widget(table,"counter",{format:"percent"})
  ];
  for (const w of charts) {
    validateBoards(board(w),[table]);
    assert.deepEqual(readBoards(board({...w,results:["PRIVATE_ROW"]})),board(w));
    assert.equal(shareable(w),false);
  }
  assert.equal(displayValue("9007199254740993.25","usd"),"$9,007,199,254,740,993.25");
  assert.equal(displayValue(".125","percent"),"12.5%");
  assert.equal(displayValue(null,"eur"),"—");
  const [pivot,line,scatter,note]=charts;
  assert.equal(note.text,"<b>PRIVATE_NOTE</b>\nSecond line");
  for (const source of ["gold.previous","dataset.previous"]) {
    const saved=readBoards(board({...note,source}));
    assert.deepEqual(saved,board(note));
    validateBoards(saved,[table]);
  }
  for (const w of [{...pivot,split:pivot.group},{...pivot,split:"removed"},{...line,secondMeasure:"price"},
    {...line,secondMeasure:"zone"},{...line,op:"count"},{...scatter,group:"zone"},{...scatter,measure:scatter.group},
    {...scatter,format:"html"},{...note,text:"a".repeat(2001)},{...note,text:{html:"unsafe"}}])
    assert.throws(()=>validateBoards(board(w),[table]));
  assert(!kindsFor({columns:[["n","DOUBLE"]]}).some(([id])=>["pivot","scatter"].includes(id)));
});

test("chart editor keeps the shared scale, pair grain and literal text after saving and reopening",
  {timeout:90000},async t=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block",viewport:{width:1360,height:850}});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("External request");});
  page.setDefaultTimeout(12000);
  await openCycling(page);
  const dialog=page.locator("#dialog"),board=page.locator("#dashboard"),inspector=page.locator("#dashInspector");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const ready=()=>page.locator("#dashboard:not([aria-busy]) .dashCard").first().waitFor();
  const edit=()=>page.click("#dashEdit");
  const save=async()=>{
    await page.keyboard.press("Control+s");
    const [file]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return JSON.parse(fs.readFileSync(await file.path(),"utf8"));
  };
  const open=async spec=>{
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles({
      name:"cycling.datavibes.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(spec))
    });
    await command("Review project");
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    await ready();
  };
  const choose=async(name,value)=>{
    await inspector.getByRole("combobox",{name,exact:true}).selectOption(value);
    await ready();
  };
  const add=async kind=>{
    await board.getByRole("button",{name:/Add visualization$/}).click();
    await dialog.getByLabel("Dataset").selectOption("gold.ride_log");
    await dialog.getByLabel("Visualization").selectOption(kind);
    assert.equal(await dialog.getByLabel("Dataset").isDisabled(),kind==="text");
    await command("Add visualization");
    await ready();
  };
  await page.click("#dashboards");
  await ready();
  const demo=await save();
  const view=demo.views.find(v=>v.name==="ride_log");
  view.sql="SELECT r.*, miles * 2 AS cost FROM (\n"+view.sql+"\n) r";
  await open(demo);
  await edit();
  await add("bar");
  await choose("Calculation","sum");
  await choose("Field","miles");
  await choose("Group by","ride_day");
  await choose("Second measure","cost");
  await choose("Number format","usd");
  const compare=board.locator(".dashCard:has(.plotLegend)");
  await compare.locator(".plotSecondary.plotBar").first().waitFor();
  assert.equal(await compare.locator(".plotBar").count(),10);
  assert.match(await compare.locator(".plotPoint").first().getAttribute("aria-label"),/miles \$30\.00.*cost \$60\.00/);
  await choose("Visualization","line");
  await compare.locator(".plotLine.plotSecondary").waitFor();
  await add("pivot");
  await choose("Rows","ride_day");
  await choose("Columns","distance_band");
  await choose("Calculation","sum");
  await choose("Field","cost");
  await choose("Number format","usd");
  const grid=board.locator(".dashMatrix");
  assert.equal(await grid.locator("tbody tr").count(),5);
  assert.equal(await grid.locator("td:empty").count(),5);
  assert.match(await grid.innerText(),/2 columns · Blank cells indicate missing combinations/);
  assert.match(await grid.innerText(),/\$60\.00/);
  await add("scatter");
  await choose("X axis","cost");
  assert.equal(await inspector.getByLabel("Y axis").inputValue(),"miles");
  const points=board.locator(".dashScatter circle");
  await points.first().waitFor();
  assert.equal(await points.count(),5);
  await points.first().focus();
  await page.keyboard.press("ArrowRight");
  assert(await points.nth(1).evaluate(n=>n===document.activeElement));
  await add("text");
  const literal="<img src='private'>\nNumbers are estimates based on test rides over the past week.";
  await inspector.locator("textarea").fill(literal);
  assert(await inspector.locator("textarea").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(await board.locator(".dashNarrative").textContent(),literal);
  assert.equal(await board.locator(".dashNarrative img").count(),0);
  await inspector.getByRole("combobox",{name:"Visualization",exact:true}).selectOption("counter");
  await command("Cancel");
  assert.equal(await inspector.locator("textarea").inputValue(),literal);
  await edit();
  const saved=await save();
  assert.equal(saved.version,19);
  const {items,active}=saved.workspace.boards;
  const initial=await compare.locator(".plotPoint").evaluateAll(points=>
    points.slice(0,2).map(p=>p.getAttribute("aria-label").split(" · ")[0]));
  Object.assign(items[active].filters.find(f=>f.column==="ride_day"),{mode:"multi",initial});
  await open(saved);
  await compare.locator(".plotLine.plotSecondary").waitFor();
  const selected=compare.locator('.plotPoint[aria-pressed="true"]');
  assert.equal(await selected.count(),2);
  assert.deepEqual(await selected.evaluateAll(points=>
    points.map(p=>p.getAttribute("aria-label").split(" · ")[0])),initial);
  assert.equal(await board.locator(".dashNarrative").textContent(),literal);
  assert.match(await grid.innerText(),/\$60\.00/);
  await page.setViewportSize({width:375,height:740});
  await points.first().waitFor();
  assert.equal(await board.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await captureCalendar({page,open:async()=>{},shot:async()=>{}});
  await page.setViewportSize({width:1360,height:850});
  await captureCalculations({page,open:async()=>{},shot:async()=>{}});
  assert.deepEqual(errors,[]);
});
