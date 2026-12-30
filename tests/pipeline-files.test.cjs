const test=require("node:test");
const {openHome,openCycling}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {testPage}=require("./helpers/browser.cjs");
const {parseRecipe,projectDocument}=require("../src/project.js");

const csv=(name,text)=>({name,mimeType:"text/csv",buffer:Buffer.from(text)});
const rides=[
  csv("rides-01.csv","ride_id,miles,route\n001,30,Road\n002,25,Trail\n003,13,Road\n"),
  csv("rides-02.csv","ride_id,miles,route\n003,13,Road\n004,10,Trail\n005,13,Road\n")
];

test("standalone renamed fields require version 12, with or without the workspace",()=>{
  const columns=[["id","VARCHAR"],["amount","VARCHAR"]];
  const source={name:"rides",format:"csv",renames:[["amount","gross"]]};
  const project={sources:[source],views:[]};
  const catalog=[{layer:"bronze",name:"rides",columns}];
  const draft={title:"Check",sql:"SELECT :x",original:"",parameters:[{name:"x",type:"number"}]};
  const w={panel:"editor",selected:"bronze.rides",drafts:[draft],active:0,others:[],pipeline:null,chart:null};
  for (const workspace of [w,undefined]) {
    const {spec,json}=projectDocument(project,catalog,workspace);
    assert.equal(spec.version,12);
    assert.deepEqual(parseRecipe(json).inputs[0].renames,source.renames);
    if (workspace) assert.deepEqual(parseRecipe(json).workspace.drafts[0].parameters,draft.parameters);
    assert.throws(()=>parseRecipe(JSON.stringify({...spec,version:workspace?11:1})),/version 12/);
    for (const changed of [{renames:undefined},{pattern:"*.csv",recordKey:null},{renames:[["amount","id"]]}])
      assert.throws(()=>parseRecipe(JSON.stringify({...spec,inputs:[{...spec.inputs[0],...changed}]})));
  }
});

async function open(t,files,{preview=false}={}) {
  const errors=[];
  const page=await testPage(t);
  t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push("Unexpected network request");});
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const ready=()=>page.locator("#next:visible:enabled").waitFor();
  const next=async()=>{await page.click("#next");await ready();};
  const run=async()=>{await page.click("#run");await ready();};
  await openCycling(page);
  await page.click("#newMenu");
  await page.click("#newData");
  await dialog.locator('input[type="file"]').setInputFiles(files);
  if (preview) return {page,dialog,command};
  await command("Import tables");
  await dialog.waitFor({state:"hidden"});
  await ready();
  return {page,dialog,command,ready,run,next,control:name=>page.locator("#settings").getByLabel(name)};
}

test("reconnect renamed headers without the original CSV, reject stale choices and restore the original safely",
  {timeout:90000},async t=>{
  const {page,dialog,command}=await open(t,rides);
  const save=async()=>{
    await page.click("#saveProject");
    const [file]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return fs.readFileSync(await file.path());
  };
  const review=async buffer=>{
    await page.click("#project");
    await command("Open project");
    await dialog.locator("input[type=file]").setInputFiles({name:"rides.json",mimeType:"application/json",buffer});
    await command("Review project");
    await dialog.getByRole("heading",{name:"Review project"}).waitFor();
  };
  const original=await save();
  const files=dialog.locator("input[type=file]");
  const changed=csv("new.csv","route,distance,ride_id\nTrail,40,007\n");
  const select=dialog.getByLabel(/File field for miles/);
  await review(original);
  await files.first().setInputFiles(changed);
  await files.last().setInputFiles(rides[1]);
  await command("Open and run");
  await select.waitFor();
  assert.equal(await select.inputValue(),"");
  assert.ok(await select.evaluate(s=>s===document.activeElement));
  await command("Open and run");
  await dialog.locator("#error",{hasText:"Choose a field for miles"}).waitFor();
  await select.selectOption("distance");
  await files.first().setInputFiles(csv("short.csv","ride_id,route\n999,Road\n"));
  assert.equal(await select.count(),0);
  await command("Open and run");
  await dialog.locator("#error",{hasText:"missing miles"}).waitFor();
  assert.equal(await select.count(),0);
  await files.first().setInputFiles(changed);
  await command("Open and run");
  await select.selectOption("distance");
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#results tbody td",{hasText:"007"}).first().waitFor();
  const updated=await save();
  assert.deepEqual(parseRecipe(updated.toString()).inputs[0].renames,[["miles","distance"]]);
  await review(updated);
  await files.first().setInputFiles(rides[0]);
  await files.last().setInputFiles(rides[1]);
  await command("Open without preview");
  await dialog.getByText(/Original headers restored/).waitFor();
  await command("Open without preview");
  await dialog.waitFor({state:"hidden"});
  assert.equal(parseRecipe((await save()).toString()).inputs[0].renames,undefined);
});

test("a wide CSV keeps its sample rows visible below the sticky header",async t=>{
  const headers=Array.from({length:24},(_,i)=>"order_transaction_column_"+i);
  headers[0]="description_".repeat(10);
  const data=headers.join(",")+"\n"+headers.map((_,i)=>"value_"+i).join(",")+"\n";
  const {page,dialog,command}=await open(t,[csv("orders.csv",data)],{preview:true});
  const grid=dialog.locator(".import-preview .grid");
  await grid.waitFor();
  for (const width of [1360,320]) {
    await page.setViewportSize({width,height:700});
    assert.equal(await grid.evaluate(el=>{
      const row=el.querySelector("tbody td").getBoundingClientRect();
      return row.top>=el.querySelector("th").getBoundingClientRect().bottom-1 &&
        row.bottom<=el.getBoundingClientRect().bottom && el.scrollWidth>el.clientWidth;
    }),true);
  }
  await command("Schema");
  assert.equal(await grid.locator("tbody td").first().textContent(),headers[0]);
  await command("Cancel");
});

test("two exports through Gold, safe cancellation, repeat refresh and a renamed field after reopening offline",
  {timeout:120000},async t=>{
  const {page,dialog,command,ready,run,next,control}=await open(t,rides);
  const inputs=page.locator("#pipelineInputs");
  assert.match(await inputs.innerText(),/1 of 2 tables selected/);
  assert.match(await inputs.innerText(),/rides-02\.csv/);
  await inputs.locator("summary").first().click();
  await inputs.getByText("VARCHAR",{exact:true}).first().waitFor();
  await control("Combine tables").selectOption("append");
  assert.ok(await page.isHidden("#notice"));
  assert.ok(await page.isDisabled("#next"));
  await control("Combine tables").selectOption("single");
  await page.locator("#appendAll").press("Enter");
  await ready();
  assert.equal(await inputs.locator(".included").count(),2);
  assert.equal(await page.locator("#results tbody tr").count(),6);
  await next();
  await control("Check repeats").check();
  await control("Record key").selectOption("ride_id");
  await control("Numeric measure").selectOption("miles");
  await run();
  assert.match(await page.innerText("#statuses"),/5 accepted.*1 repeat/s);
  await next();
  await next();
  const gold=async()=>{
    await dialog.waitFor({state:"hidden"});
    await ready();
    assert.match(await page.innerText("#answer"),/91 miles/);
    assert.deepEqual(await page.locator("#results tbody td").allTextContents(),["91.000000","5","0"]);
  };
  await gold();
  await page.click("#steps .bronze");
  await ready();
  assert.match(await page.inputValue("#sql"),/UNION ALL BY NAME/);
  await page.click("#steps .gold");
  await gold();
  const review=async file=>{
    await page.click("#refresh");
    await dialog.locator("input[type=file]").last().setInputFiles(file);
    await command("Review files");
    await dialog.getByRole("heading",{name:"Review file changes"}).waitFor();
  };
  const replacement=csv("PRIVATE_REPLACEMENT.csv","route,ride_id,distance\nRoad,003,13\nTrail,004,10\nRoad,005,13\n");
  await review(csv("bad.csv","ride_id,route\n004,Trail\n"));
  assert.ok(await dialog.getByRole("button",{name:"Apply refresh"}).isDisabled());
  await command("Back");
  await command("Cancel");
  await gold();
  await review(replacement);
  const select=dialog.getByLabel(/File field for miles/);
  assert.equal(await select.inputValue(),"");
  await command("Apply refresh");
  await dialog.locator("#error").waitFor();
  await select.selectOption("distance");
  await command("Apply refresh");
  await gold();
  await review(replacement);
  assert.equal(await select.inputValue(),"distance");
  await command("Apply refresh");
  await gold();
  await page.click("#saveProject");
  const [file]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await file.path());
  assert.doesNotMatch(buffer.toString(),/PRIVATE_REPLACEMENT|Trail|Road/);
  const spec=parseRecipe(buffer.toString());
  assert.deepEqual(spec.inputs[1].renames,[["miles","distance"]]);
  assert.equal(spec.workspace.pipeline.steps[0].mode,"append");
  await openHome(page);
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({name:"rides.json",mimeType:"application/json",buffer});
  await command("Review project");
  await dialog.getByRole("heading",{name:"Review project"}).waitFor();
  const pickers=dialog.locator("input[type=file]");
  await pickers.first().setInputFiles(rides[0]);
  await pickers.last().setInputFiles(replacement);
  await command("Open and run");
  await gold();
  await page.click("#newMenu");
  await page.click("#newQuery");
  await page.fill("#sql","SELECT :offset_miles");
  const value=page.getByLabel("Value for offset_miles");
  await value.fill("SESSION_ONLY");
  await review(rides[1]);
  await dialog.getByText(/Original headers restored/).waitFor();
  await command("Apply refresh");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await value.inputValue(),"SESSION_ONLY");
  await page.click("#saveProject");
  const [after]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const restored=fs.readFileSync(await after.path(),"utf8");
  assert.doesNotMatch(restored,/SESSION_ONLY|distance|renames/);
  assert.equal(parseRecipe(restored).version,11);
});

test("a join shows repeated sale amounts, changes on inner join and retires its warning for custom SQL",
  {timeout:90000},async t=>{
  const {page,control,run,next}=await open(t,[
    csv("sales.csv","sale_id,cost\n01,12\n02,6\n"),
    csv("refunds.csv","sale_id,refund\n01,3\n01,2\n")
  ]);
  const impact=page.locator("#joinImpact");
  await control("Combine tables").selectOption("inner");
  await control("Left column").selectOption("sale_id");
  await control("Right column").selectOption("sale_id");
  await run();
  assert.match(await impact.innerText(),/2 left rows → 2 output rows · 1 unmatched excluded/);
  await control("Combine tables").selectOption("left");
  assert.ok(await impact.isHidden());
  await run();
  assert.match(await impact.innerText(),/2 left rows → 3 output rows · 1 unmatched kept/);
  await next();
  await next();
  await control("Calculation").selectOption("sum");
  await control("Measure").selectOption("cost");
  await run();
  assert.match(await page.innerText("#answer"),/30 cost/);
  assert.match(await impact.innerText(),/1 left row matched more than once/);
  await page.fill("#sql","SELECT sum(cost::INTEGER) FROM bronze.sales");
  assert.ok(await impact.isHidden());
  await run();
  assert.equal(await page.locator("#results tbody td").innerText(),"18");
  assert.match(await page.innerText("#pipelineInputs"),/sales\.csv/);
  assert.doesNotMatch(await page.innerText("#pipelineInputs"),/refunds\.csv/);
  assert.ok(await impact.isHidden());
});

test("grouping the right side preserves the sales grain and survives a full project reopen",
  {timeout:90000},async t=>{
  const files=[csv("sales.csv","sale_id,cost\n01,12\n02,6\n"),
    csv("refunds.csv","sale_id,refund\n01,5\n01,4\n")];
  const {page,control,run,next,command,dialog,ready}=await open(t,files);
  await control("Combine tables").selectOption("left");
  await control("Left column").selectOption("sale_id");
  await control("Right column").selectOption("sale_id");
  await control("Sum before join").selectOption("refund");
  await run();
  const rows=()=>page.locator("#results tbody tr").evaluateAll(rs=>rs.map(r=>[...r.cells].map(c=>c.innerText)).sort());
  const expected=[["01","12","9.000000","2","0"],["02","6","NULL","0","0"]];
  assert.deepEqual(await rows(),expected);
  await next();
  await next();
  await control("Calculation").selectOption("sum");
  await control("Measure").selectOption("cost");
  await run();
  assert.match(await page.innerText("#answer"),/18 cost/);
  await next();
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await download.path());
  const project=parseRecipe(buffer.toString());
  assert.equal(project.version,12);
  assert.throws(()=>parseRecipe(JSON.stringify({...project,version:2})),/Version 12/);
  await openHome(page);
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({name:"joined.json",mimeType:"application/json",buffer});
  await command("Review project");
  await dialog.getByRole("heading",{name:"Review project"}).waitFor();
  for (const [i,file] of files.entries()) await dialog.locator("input[type=file]").nth(i).setInputFiles(file);
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await ready();
  assert.match(await page.innerText("#answer"),/18 cost/);
  await page.click("#steps .bronze");
  await ready();
  assert.equal(await control("Sum before join").inputValue(),"refund");
  assert.deepEqual(await rows(),expected);
  await control("Right column").selectOption("");
  assert.ok(await control("Sum before join").isHidden());
  await page.click("#saveProject");
  const [unfinished]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const partial=parseRecipe(fs.readFileSync(await unfinished.path(),"utf8"));
  assert.equal(partial.workspace.pipeline.steps[0].rightSum,undefined);
  assert.equal(partial.workspace.others[0].steps[0].rightSum,"refund");
});

test("two-key joins, compound filters and month-by-store totals remain editable after reopening",
  {timeout:90000},async t=>{
  const {samples}=require("../scripts/capture-branches.cjs");
  const files=Object.entries(samples).map(([name,data])=>csv(name,data));
  const {page,control,run,next,command,dialog,ready}=await open(t,files);
  const settings=page.locator("#settings");
  const pick=(name,value)=>settings.getByRole("combobox",{name,exact:true}).selectOption(value);
  const press=name=>settings.getByRole("button",{name,exact:true}).press("Enter");
  const impact=page.locator("#joinImpact");
  const rows=page.locator("#results tbody tr");
  await pick("Combine tables","left");
  await pick("Left column","order_id");
  await pick("Right column","order_id");
  await press("+ Add join key");
  assert.equal(await page.inputValue("#sql"),"");
  assert.ok(await page.isDisabled("#next"));
  assert.equal(await control("Left column 2").evaluate(el=>document.activeElement===el),true);
  await pick("Left column 2","store");
  await pick("Right column 2","store");
  assert.equal(await control("Sum before join").locator('option[value="store"]').count(),0);
  await run();
  assert.equal(await rows.count(),8);
  assert.match(await impact.innerText(),/6 left rows → 8 output rows · 2 unmatched kept/);
  assert.match(await impact.innerText(),/Many-to-many · 1 key pair repeated on both sides/);
  await pick("Sum before join","refund");
  await run();
  assert.match(await impact.innerText(),/Right-side amounts can repeat/);
  assert.equal(await rows.count(),6);
  await next();
  await control("Filter rows").check();
  await pick("Filter column","cost");
  await pick("Comparison","gte");
  await control("Filter value").fill("6");
  await press("+ Add condition");
  await pick("Filter column 2","store");
  await control("Filter value 2").fill("E");
  await run();
  assert.equal(await rows.count(),3);
  await pick("Match rows","or");
  await run();
  assert.equal(await rows.count(),5);
  await pick("Match rows","and");
  await pick("Filter column 2","day");
  await pick("Comparison 2","present");
  await run();
  assert.equal(await rows.count(),4);
  await next();
  await pick("Calculation","sum");
  await pick("Measure","cost");
  await pick("Group by","day");
  await pick("Group values by","month");
  await pick("Then by","store");
  await run();
  const sql=await page.inputValue("#sql");
  const totals=()=>rows.evaluateAll(rs=>rs.map(r=>[r.cells[0].innerText,r.cells[1].innerText,Number(r.cells[2].innerText)]));
  const expected=[["2026-01-01","E",18],["2026-02-01","E",10],["2026-02-01","W",20]];
  assert.deepEqual(await totals(),expected);
  await next();
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await download.path());
  const project=parseRecipe(buffer.toString());
  assert.equal(project.version,18);
  assert.throws(()=>parseRecipe(JSON.stringify({...project,version:12})));
  for(const [i,change] of [[0,{leftKey2:"order_id"}],[0,{rightKey2:"refund"}],[1,{logic:"bad"}],[2,{group2:"day"}]]) {
    const copy=JSON.parse(buffer);
    Object.assign(copy.workspace.pipeline.steps[i],change);
    assert.throws(()=>parseRecipe(JSON.stringify(copy)));
  }
  await openHome(page);
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({name:"shop.json",mimeType:"application/json",buffer});
  await command("Review project");
  await dialog.getByRole("heading",{name:"Review project"}).waitFor();
  for (const [i,file] of files.entries()) await dialog.locator("input[type=file]").nth(i).setInputFiles(file);
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await ready();
  assert.equal(await page.inputValue("#sql"),sql);
  assert.equal(await control("Then by").inputValue(),"store");
  assert.deepEqual(await totals(),expected);
  await page.click("#steps .silver");
  await ready();
  assert.equal(await control("Comparison 2").inputValue(),"present");
  assert.equal(await control("Match rows").inputValue(),"and");
  await page.click("#steps .bronze");
  await ready();
  assert.equal(await control("Right column 2").inputValue(),"store");
  await press("Remove second key");
  assert.equal(await control("Right column 2").count(),0);
  assert.equal(await control("Sum before join").inputValue(),"refund");
  assert.doesNotMatch(await page.inputValue("#sql"),/match_key_2/);
});

test("a calculated order total reopens against its original inputs and can be edited again",async t=>{
  const {captureFormulas,file}=require("../scripts/capture-formulas.cjs");
  const page=await testPage(t);
  page.setDefaultTimeout(15000);
  await captureFormulas({page,open:()=>openHome(page),shot:async()=>{}});
  const dialog=page.locator("#dialog"),settings=page.locator("#settings");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const ready=()=>page.locator("#next:enabled:visible").waitFor();
  const sql=await page.inputValue("#sql");
  await page.click("#next");
  await page.locator("#finish:visible").waitFor();
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=fs.readFileSync(await download.path());
  const saved=parseRecipe(buffer.toString());
  assert.equal(saved.version,34);
  assert.deepEqual(saved.workspace.pipeline.steps[1].formulas,
    [{as:"line_total",left:"quantity",op:"multiply",right:{column:"unit_price"}}]);
  assert.doesNotMatch(buffer.toString(),/order_lines\.csv|37\.5000/);
  await openHome(page);
  await page.click("#project");
  await command("Open project");
  const input=dialog.locator('input[type="file"]');
  await input.setInputFiles({name:"orders.json",mimeType:"application/json",buffer});
  await command("Review project");
  await dialog.getByRole("heading",{name:"Review project"}).waitFor();
  await input.setInputFiles(file);
  await command("Open and run");
  await dialog.waitFor({state:"hidden"});
  await ready();
  assert.equal(await page.inputValue("#sql"),sql);
  assert.deepEqual((await page.locator("#results tbody td").allTextContents()).map(Number),[50,4,2]);
  await page.click("#steps .silver");
  await ready();
  const alias=settings.getByLabel("New column name");
  const generated=await page.inputValue("#sql");
  await alias.fill("PRICE_EACH");
  assert.equal(await alias.getAttribute("aria-invalid"),"true");
  assert.ok(await page.isDisabled("#run"));
  assert.ok(await page.isDisabled("#next"));
  await alias.fill("line_total");
  assert.equal(await page.inputValue("#sql"),generated);
  await settings.getByLabel("Right side").selectOption("number");
  await settings.getByLabel("Number",{exact:true}).fill("0.25");
  await page.click("#run");
  await ready();
  assert.equal(Number(await page.locator("#results tbody tr:first-child td:last-child").innerText()),0.75);
});
