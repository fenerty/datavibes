const assert = require("node:assert/strict");
const {readFile} = require("node:fs/promises");
const {practiceFiles} = require("./capture-folder.cjs");

const changed = "rides-02-updated.csv";
const samples = {
  [changed]:practiceFiles["rides-02.csv"].replace("miles","distance"),
  "sales.csv":"sale_id,sale_amount\n01,12\n02,6\n",
  "refunds.csv":"sale_id,refund_amount\n01,5\n01,4\n"
};
const file = name => ({name,mimeType:"text/csv",buffer:Buffer.from(samples[name] ?? practiceFiles[name])});

async function capturePipeline({page,shot,open}) {
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const setting=name=>page.locator("#settings").getByLabel(name);
  const ready=()=>page.locator("#next:enabled").waitFor();
  const rows=page.locator("#results tbody tr");
  async function choose(names,folder) {
    await open();
    if (folder) {
      await page.click("#workspaceNav");
      await page.click("#createObject");
      await page.locator("#objectBrowser").getByRole("button",{name:"Folder",exact:true}).click();
      await dialog.getByLabel("Name",{exact:true}).fill(folder);
      await command("Create");
    }
    await page.click("#newMenu");
    await page.click("#newData");
    await dialog.locator('input[type=file]').setInputFiles(names.map(file));
    await dialog.locator(".import-preview .grid").waitFor();
  }
  async function advance() {
    await page.click("#next");
    await ready();
  }

  await choose(["rides-01.csv","rides-02.csv"],"Field rides");
  assert.ok(await dialog.getByLabel("Keep workspace folders (1)").isChecked());
  await dialog.getByRole("button",{name:"rides-02.csv",exact:true}).click();
  await command("Schema");
  const schema=dialog.locator(".import-preview tbody");
  await schema.waitFor();
  assert.deepEqual(await schema.locator("td").allTextContents(),
    ["ride_id","VARCHAR","miles","VARCHAR","route","VARCHAR"]);
  await shot("pipeline-schema",dialog);
  await page.setViewportSize({width:1360,height:940});
  await command("Import to Bronze");
  await ready();
  assert.equal(await rows.count(),3);
  await page.click("#appendAll");
  await ready();
  assert.equal(await rows.count(),6);
  assert.equal(await page.locator(".input-details .included").count(),2);
  await page.locator(".input-details summary").first().click();
  await page.locator(".input-details dl").waitFor();
  await shot("pipeline-source");

  await advance();
  await setting("Check repeats").check();
  await setting("Record key").selectOption("ride_id");
  await setting("Numeric measure").selectOption("miles");
  await page.click("#run");
  await ready();
  const status=page.locator("#statuses");
  await status.getByText("5 accepted",{exact:true}).waitFor();
  await status.getByText("1 repeat",{exact:true}).waitFor();
  await advance();
  assert.equal(await setting("Calculation").inputValue(),"sum");
  assert.equal(await setting("Measure").inputValue(),"dv_value");
  await page.click("#next");
  await page.locator("#finish").waitFor();
  const total=page.locator("#answer",{hasText:"91 miles"});
  await total.waitFor();
  await shot("pipeline-total");

  // Reopen with a renamed field even when the earlier export is gone.
  await page.setViewportSize({width:1360,height:1320});
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({
    name:"rides.json",mimeType:"application/json",buffer:await readFile(await download.path())
  });
  await command("Review project");
  await dialog.getByLabel(/bronze\.rides_01/).setInputFiles(file("rides-01.csv"));
  await dialog.getByLabel(/bronze\.rides_02/).setInputFiles(file(changed));
  await command("Open and run");
  const match=dialog.getByLabel(/File field for miles/);
  await match.selectOption("distance");
  await shot("pipeline-reconnect",dialog);
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await page.setViewportSize({width:1360,height:940});
  await total.waitFor();

  // Refresh the same standalone file twice. Only the first pass needs
  // a manual choice. Neither pass should append rows to the existing file.
  for (let pass=0; pass<2; pass++) {
    await page.click("#refresh");
    await dialog.getByLabel(/bronze\.rides_02/).setInputFiles(file(changed));
    await command("Review files");
    const field=dialog.getByLabel(/File field for miles/);
    assert.equal(await field.inputValue(),pass?"distance":"");
    if (!pass) {
      await field.selectOption("distance");
      await shot("pipeline-mapping",dialog);
    }
    await command("Apply refresh");
    await dialog.waitFor({state:"hidden"});
    await total.waitFor();
  }

  await choose(["sales.csv","refunds.csv"]);
  await command("Import to Bronze");
  await ready();
  await setting("Source table").selectOption("bronze.sales");
  await setting("Combine tables").selectOption("left");
  await setting("Right table").selectOption("bronze.refunds");
  await setting("Left column").selectOption("sale_id");
  await setting("Right column").selectOption("sale_id");
  await page.click("#run");
  await ready();
  assert.equal(await rows.count(),3);
  const impact=await page.locator("#joinImpact").innerText();
  assert.match(impact,/2 left rows → 3 output rows/);
  assert.match(impact,/1 left row matched more than once/);
  const amounts=await rows.locator("td:nth-child(2)").allTextContents();
  assert.deepEqual(amounts.sort(),["12","12","6"]);
  await shot("pipeline-join");

  await setting("Sum before join").selectOption("refund_amount");
  await page.click("#run");
  await ready();
  assert.match(await page.locator("#joinImpact").innerText(),/2 left rows → 2 output rows · 1 unmatched kept/);
  assert.deepEqual(await page.locator("#results th").allTextContents(),
    ["sale_id","sale_amount","refund_amount_total","right_matches","invalid_amounts"]);
  const sales=await rows.evaluateAll(items=>items.map(row=>Array.from(row.cells,cell=>cell.textContent)));
  sales.sort((a,b)=>a[0].localeCompare(b[0]));
  assert.deepEqual(sales,[["01","12","9.000000","2","0"],["02","6","NULL","0","0"]]);
  assert.equal(sales.reduce((sum,row)=>sum+Number(row[1]),0),18);
  assert.equal(Number(sales[0][2]),9);
  await shot("pipeline-grouped");

  await advance();
  await advance();
  await setting("Calculation").selectOption("sum");
  await setting("Measure").selectOption("sale_amount");
  await page.click("#run");
  await ready();
  assert.equal(await page.locator("#answer strong").innerText(),"18 sale_amount");
  const add=page.getByRole("button",{name:"+ Add aggregation"});
  const metric=i=>page.locator("#settings .aggregateRow").nth(i-1);
  await add.click();
  await metric(1).getByLabel("Output name").fill("sales");
  await metric(2).getByLabel("Function").selectOption("distinct");
  await metric(2).getByLabel("Column").selectOption("sale_id");
  await metric(2).getByLabel("Output name").fill("orders");
  await add.click();
  await metric(3).getByLabel("Function").selectOption("avg");
  await metric(3).getByLabel("Column").selectOption("sale_amount");
  await metric(3).getByLabel("Output name").fill("average_sale");
  await page.click("#run");
  await ready();
  assert.deepEqual((await rows.locator("td").allTextContents()).map(Number),[18,2,9,0,0]);
  await page.setViewportSize({width:1440,height:1060});
  await page.locator("#builder").evaluate(el=>el.scrollTop=0);
  await shot("pipeline-measures");
  await page.click("#next");
  await page.locator("#finish").waitFor();
}

module.exports={capturePipeline,samples};
