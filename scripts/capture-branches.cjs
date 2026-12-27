const assert=require("node:assert/strict");

const samples={
  "sales.csv":"order_id,store,day,cost\n01,E,2026-01-01,12\n01,E,2026-01-03,6\n01,W,2026-01-05,3\n02,E,2026-02-05,10\n02,W,2026-02-06,20\n03,E,2026-02-07,4\n",
  "refunds.csv":"order_id,store,refund\n01,E,2\n01,E,3\n01,W,1\n02,W,2\n"
};

async function captureBranches({page,shot,open,firstOnly=false}) {
  const dialog=page.locator("#dialog");
  const settings=page.locator("#settings");
  const field=name=>settings.getByLabel(name);
  const pick=(name,value)=>field(name).selectOption(value);
  const action=name=>settings.getByRole("button",{name,exact:true}).click();
  const rows=page.locator("#results tbody tr");
  const impact=page.locator("#joinImpact");
  const ready=()=>page.locator("#next:enabled").waitFor();
  async function run(){
    await page.click("#run");
    await ready();
  }
  async function advance(){
    await page.click("#next");
    await ready();
  }
  await open();
  await page.setViewportSize({width:1440,height:990});
  await page.click("#newMenu");
  await page.click("#newData");
  await dialog.locator("input[type=file]").setInputFiles(Object.entries(samples).map(([name,data])=>
    ({name,mimeType:"text/csv",buffer:Buffer.from(data)})));
  await dialog.getByRole("button",{name:"Import to Bronze"}).click();
  await dialog.waitFor({state:"hidden"});
  await ready();
  await pick("Combine tables","left");
  await pick("Left column","order_id");
  await pick("Right column","order_id");
  await action("+ Add join key");
  await pick("Left column 2","store");
  await pick("Right column 2","store");
  await run();
  assert.match(await impact.innerText(),/6 left rows → 8 output rows · 2 unmatched kept/);
  assert.match(await impact.innerText(),/Many-to-many/);
  assert.equal(await rows.count(),8);
  await shot("pipeline-pairs");
  await pick("Sum before join","refund");
  await run();
  assert.equal(await rows.count(),6);
  await advance();
  await page.getByLabel("Silver view name").fill("sales_lines");
  await field("Filter rows").check();
  await pick("Filter column","cost");
  await pick("Comparison","gte");
  await field("Filter value").fill("6");
  await action("+ Add condition");
  await pick("Filter column 2","day");
  await pick("Comparison 2","present");
  await run();
  assert.equal(await rows.count(),4);
  await shot("pipeline-conditions");
  await advance();
  await page.getByLabel("Gold view name").fill("sales_by_store");
  await pick("Calculation","sum");
  await pick("Measure","cost");
  await pick("Group by","day");
  await pick("Group values by","month");
  await pick("Then by","store");
  await run();
  const data=await rows.evaluateAll(rs=>rs.map(r=>[...r.cells].map(c=>c.innerText)));
  assert.deepEqual(data.map(r=>[r[0],r[1],Number(r[2])]),[
    ["2026-01-01","E",18],["2026-02-01","E",10],["2026-02-01","W",20]
  ]);
  await page.click("#next");
  await page.locator("#finish").waitFor();
  await shot("pipeline-dimensions");
  if(firstOnly) return;

  const flow=page.locator("#flowActions");
  const choose=name=>page.locator("#flowGraph").getByRole("button",{name,exact:true}).click();
  const bar=page.locator("#flowPreview");
  await flow.getByRole("button",{name:"+ Branch"}).click();
  await ready();
  await page.getByLabel("Gold view name").fill("lines_by_store");
  await pick("Group by","store");
  await run();
  await advance();
  await flow.getByLabel("Reuse result in memory").check();
  await bar.getByText("Built in memory").waitFor();
  await run();
  await bar.getByText("Reused in memory").waitFor();
  assert.deepEqual(await rows.evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>c.innerText))),[["E","3"],["W","1"]]);
  await shot("pipeline-branches");
  await choose("Left join");
  await ready();
  await bar.getByRole("button",{name:"Right input",exact:true}).click();
  await page.locator("#flowInput tbody tr").nth(3).waitFor();
  await shot("pipeline-compare");
  await choose("lines_by_store");
  await ready();
  await page.click("#project");
  await dialog.getByRole("button",{name:"Remove path"}).click();
  await dialog.getByLabel("Other pipeline").selectOption("0");
  await dialog.locator(".projectName").filter({hasText:"sales_by_store"}).waitFor();
  await shot("pipeline-path",dialog);
  await dialog.getByRole("button",{name:"Cancel"}).click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
}

module.exports={captureBranches,samples};
