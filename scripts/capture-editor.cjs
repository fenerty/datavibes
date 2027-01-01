const assert=require("node:assert/strict");
const {readFile}=require("node:fs/promises");

// The SQL editor exercise keeps the ride list and the total together in a new query.
async function captureEditor({page,open,shot}) {
  await page.setViewportSize({width:1360,height:630});
  await open();
  const sql=page.locator("#sql");
  async function shortcut(key) {
    await sql.focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press(key);
  }
  const command=name=>page.locator("#dialog").getByRole("button",{name,exact:true}).click();
  const results=page.locator("#results tbody td");
  const tab=name=>page.locator("#openTabs").getByTitle(name,{exact:true}).click();
  const parameter=page.locator("#queryParameters");
  const value=parameter.getByLabel("Value for max_miles");
  const kind=parameter.getByLabel("Type for max_miles");
  const advance=seconds=>page.clock.setFixedTime(new Date(Date.UTC(2026,2,31,15,0,seconds)));
  const bad=`SELECT weekday, distance::INT AS miles
FROM silver.rides
WHERE dv_status = 'accepted'
ORDER BY ride_id;`;
  const sum=`SELECT sum(dv_value)::INT AS miles
FROM silver.rides
WHERE dv_status = 'accepted'
  AND dv_value < :max_miles;`;

  await page.click("#newMenu");
  await page.click("#newQuery");
  await sql.fill(bad);
  await page.click("#run");
  await page.locator("#notice",{hasText:/distance/}).waitFor();

  const start=bad.indexOf("distance");
  await sql.focus();
  await sql.evaluate((el,i)=>el.setSelectionRange(i,i+"distance".length),start);
  await page.keyboard.insertText("dv_");
  await sql.press("Control+Space");
  const option=page.getByRole("listbox",{name:"SQL suggestions"}).getByRole("option").filter({hasText:"dv_value"});
  await option.waitFor();
  const index=await option.evaluate(el=>[...el.parentElement.children].indexOf(el));
  for (let i=0;i<index;i++) await sql.press("ArrowDown");
  assert.equal(await option.getAttribute("aria-selected"),"true");
  await shot("editor-completion");
  await sql.press("Enter");
  const rows=await sql.inputValue();
  assert.equal(rows,bad.replace("distance",'"dv_value"'));
  await advance(12);
  await sql.press("Control+Enter");
  await results.first().waitFor();
  assert.deepEqual(await results.allTextContents(),["Mon","30","Tue","25","Thu","13","Sat","10","Sun","13"]);

  await page.setViewportSize({width:1360,height:881});
  const size=()=>sql.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  const help=page.locator("#dialog");
  const heading=help.getByRole("heading",{name:"SQL help",exact:true});
  assert.equal(await size(),14);
  await shortcut("h");
  await heading.waitFor();
  await help.getByText("Undo in this query",{exact:true}).waitFor();
  await help.getByText("Redo in this query",{exact:true}).waitFor();
  assert.ok(await help.evaluate(el=>el.scrollHeight<=el.clientHeight),"Show the full shortcuts list and Done button");
  await shot("editor-shortcuts",help);
  await command("SQL dialect");
  await shot("editor-dialect",help);
  await command("Shortcuts");
  await command("Increase font size");
  assert.ok(await size()>14);
  await command("Decrease font size");
  assert.equal(await size(),14);
  await command("Increase font size");
  await command("Reset font size");
  assert.equal(await size(),14);
  await page.keyboard.press("Escape");
  await page.setViewportSize({width:1360,height:850});
  await sql.press("Alt+=");
  assert.ok(await size()>14);
  await page.setViewportSize({width:390,height:824});
  for(let i=0;i<9;i++) await sql.press("Alt+=");
  assert.equal(await size(),24);
  await sql.press("Control+Home");
  await sql.press("Tab");
  await page.locator("#jumpResults:focus").waitFor();
  await sql.evaluate(el=>el.scrollIntoView({block:"start"}));
  await shot("editor-narrow");
  await page.keyboard.press("Enter");
  await results.first().and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Tab");
  await page.locator("#jumpSQL:focus").press("Enter");
  await page.setViewportSize({width:1360,height:850});
  await page.evaluate(()=>scrollTo(0,0));
  await sql.press("Alt+0");
  await sql.press("Alt+=");
  await sql.press("Alt+-");
  assert.equal(await size(),14);
  await sql.press("Alt+=");
  await sql.press("Alt+0");
  assert.equal(await size(),14);
  assert.equal(await sql.inputValue(),rows);
  assert.equal(await results.count(),10);
  assert.ok(await page.locator("#previousRun").isHidden());

  await sql.press("Control+Shift+f");
  assert.notEqual(await sql.inputValue(),rows);
  await page.locator("#previousRun:visible").waitFor();
  assert.equal(await results.count(),10);
  await shot("editor-previous");
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),rows);
  const both=rows+"\n\n"+sum;
  await sql.fill(both);
  await kind.selectOption("number");
  await value.fill("15");
  await page.click("#saveQuery");
  await page.locator("#dialog").getByLabel("Name",{exact:true}).fill("Ride distances");
  await command("Save");
  const selectTotal=()=>sql.evaluate((el,i)=>{el.focus();el.setSelectionRange(i,el.value.length);},both.indexOf(sum));
  const place=word=>sql.evaluate((el,word)=>{
    const at=el.value.indexOf(word);
    if (at<0) throw Error("Expected "+word+" in the active query.");
    el.focus();
    el.setSelectionRange(at,at);
  },word);
  const options=page.getByRole("button",{name:"Run options",exact:true});
  const label=()=>page.locator("#run").getAttribute("aria-label");
  const metrics=page.locator("#metrics");
  await place("sum(dv_value)");
  await options.click();
  const active=page.getByRole("button",{name:"Run active statement",exact:true});
  await active.waitFor();
  await shot("editor-scope");
  await active.click();
  assert.equal(await label(),"Run statement");
  assert.equal(await results.count(),10);
  assert.ok(await page.locator("#previousRun").isVisible());
  await advance(28);
  await page.getByRole("button",{name:"Run statement",exact:true}).click();
  await page.locator("#previousRun").waitFor({state:"hidden"});
  assert.deepEqual(await results.allTextContents(),["36"]);
  assert.match(await metrics.innerText(),/^Statement 2 of 2/);
  await sql.focus();
  await shot("editor-parameter");

  // The same alias appears in both statements. Narrow the scope before
  // replacing, undo once, then resume the parameter exercise.
  await selectTotal();
  await sql.press("Control+f");
  const find=page.locator("#sqlFind"),term=find.getByLabel("Find in query");
  const match=find.getByRole("status");
  const tool=name=>find.getByRole("button",{name,exact:true}).click();
  await term.fill("AS miles");
  assert.equal(await match.innerText(),"2 of 2");
  await term.press("Enter");
  assert.equal(await match.innerText(),"1 of 2");
  await term.press("Shift+Enter");
  assert.equal(await match.innerText(),"2 of 2");
  await tool("Find in selection");
  assert.equal(await match.innerText(),"1 of 1");
  assert.equal(await label(),"Run statement");
  await tool("Toggle replace");
  await find.getByLabel("Replace with").fill("AS short_miles");
  await shot("editor-find");
  await tool("Replace all");
  const renamed=rows+"\n\n"+sum.replace("AS miles","AS short_miles");
  assert.equal(await sql.inputValue(),renamed);
  assert.equal(await match.innerText(),"No matches");
  await page.locator("#previousRun:visible").waitFor();
  assert.deepEqual(await results.allTextContents(),["36"]);
  await page.keyboard.press("Escape");
  assert.ok(await sql.evaluate(el=>el===document.activeElement));
  await tab("Did I ride 100 miles?");
  const original=await sql.inputValue();
  await tab("Ride distances");
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),both);
  await tab("Did I ride 100 miles?");
  assert.equal(await sql.inputValue(),original);
  await tab("Ride distances");
  await sql.press("Control+Shift+z");
  assert.equal(await sql.inputValue(),renamed);
  await sql.press("Control+z");
  assert.equal(await sql.inputValue(),both);
  assert.equal(await value.inputValue(),"15");
  await selectTotal();
  await value.fill("31");
  assert.deepEqual(await results.allTextContents(),["36"]);
  assert.match(await page.innerText("#previousRun"),/Parameter changed/);
  await advance(42);
  await page.getByRole("button",{name:"Run selection",exact:true}).click();
  await page.locator("#previousRun").waitFor({state:"hidden"});
  assert.deepEqual(await results.allTextContents(),["91"]);
  assert.match(await metrics.innerText(),/^Selection/);

  await page.click("#historyNav");
  await page.setViewportSize({width:1360,height:680});
  const history=page.locator("#historyList");
  const detail=page.locator("#historyDetail");
  assert.deepEqual(await history.locator(".query-state").allTextContents(),["Finished","Finished","Finished","Failed"]);
  await page.selectOption("#historyOrigin","editor");
  await page.selectOption("#historyFilter","Finished");
  assert.equal(await history.locator("tbody tr").count(),3);
  await history.locator(".history-link").first().click();
  assert.equal(await detail.locator(".history-sql").textContent(),sum);
  assert.ok(await detail.getByRole("button",{name:"Show all 2 runs",exact:true}).isVisible());
  await shot("editor-history");
  await detail.getByRole("button",{name:"Show all 2 runs"}).click();
  assert.equal(await history.locator("tbody tr").count(),2);
  await page.click("#historySame");
  await page.selectOption("#historyDuration","1000");
  await page.selectOption("#historyDuration","atMost");
  await page.fill("#historyMillis","1000");
  await page.click("#resetHistoryFilters");
  assert.equal(await history.locator("tbody tr").count(),4);
  await history.locator(".history-link").first().click();
  await detail.getByRole("button",{name:"Measure plan"}).click();
  await page.locator("#dialog").getByLabel("Value for max_miles").fill("15");
  await shot("editor-plan");
  await command("Rerun and measure");
  await page.locator("#planSummary",{hasText:"Measured rerun"}).waitFor();
  await page.click("#closePlan");

  await detail.getByRole("button",{name:"Open in editor"}).click();
  assert.equal(await sql.inputValue(),sum);
  assert.equal(await kind.inputValue(),"number");
  assert.equal(await value.inputValue(),"");
  assert.equal(await results.count(),0);
  // Moving focus through the tab strip leaves the current query open.
  const focusedTab=()=>page.evaluate(()=>document.activeElement.title);
  await shortcut("t");
  const historyTab=await focusedTab();
  await page.keyboard.press("Home");
  assert.equal(await focusedTab(),"Did I ride 100 miles?");
  await page.keyboard.press("End");
  assert.equal(await focusedTab(),historyTab);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await focusedTab(),"Ride distances");
  assert.equal(await sql.inputValue(),sum);
  await page.keyboard.press("Escape");
  assert.ok(await sql.evaluate(el=>el===document.activeElement));
  await shortcut("t");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  assert.equal(await sql.inputValue(),both);
  assert.deepEqual(await results.allTextContents(),["91"]);
  await place("sum(dv_value)");
  await page.getByRole("button",{name:"Run statement",exact:true}).waitFor();
  await options.click();
  await page.getByRole("button",{name:"Run all statements",exact:true}).click();
  assert.equal(await label(),"Run");
  assert.deepEqual(await results.allTextContents(),["91"]);
  await page.click("#historyNav");
  await page.locator("#historyFilter").selectOption("Failed");
  await history.locator(".history-link").click();
  await detail.locator(".history-error",{hasText:"distance"}).waitFor();
  await detail.getByRole("button",{name:"Open in editor"}).click();
  assert.equal(await sql.inputValue(),bad);
  await page.setViewportSize({width:1360,height:850});
  await sql.fill(rows+"\nSELECT count(*) AS rides FROM silver.rides WHERE dv_status = 'accepted';");
  await place("count(*)");
  await sql.press("Control+Shift+Enter");
  await results.first().waitFor();
  assert.deepEqual(await results.allTextContents(),["5"]);
  assert.match(await metrics.innerText(),/^Statement 2 of 2/);
  assert.equal(await label(),"Run");
  await page.click("#run");
  await page.getByRole("button",{name:"Result 1",exact:true}).click();
  await page.locator("#results th button").last().click();
  assert.equal(await results.count(),10);
  const preview=page.locator("#results");
  await preview.getByRole("button",{name:"Filter",exact:true}).click();
  await preview.getByLabel("Condition column").selectOption({label:"miles"});
  await preview.getByLabel("Condition operator").selectOption("≥");
  await preview.getByLabel("Condition value").filter({visible:true}).fill("20");
  await preview.getByRole("button",{name:"Apply",exact:true}).click();
  await results.nth(1).click();
  await page.keyboard.press("Shift+ArrowDown");
  const batch=await page.locator("#openTabs .item-select[aria-pressed=true]").getAttribute("title");
  await tab("Ride distances");
  assert.deepEqual(await results.allTextContents(),["91"]);
  await tab(batch);
  assert.equal(await page.getByRole("button",{name:"Result 1",exact:true}).getAttribute("aria-pressed"),"true");
  assert.equal(await preview.locator('th[aria-sort="ascending"]').innerText(),"miles");
  assert.deepEqual(await results.allTextContents(),["Tue","25","Mon","30"]);
  assert.deepEqual(await preview.locator("td.picked").allTextContents(),["25","30"]);
  assert.match(await preview.innerText(),/2 selected · 2 numeric · Sum 55 · Avg 27.5/);
  await shot("editor-results");

  // Save a chart on a single query. The earlier statement tabs are temporary.
  await page.click("#newMenu");
  await page.click("#newQuery");
  const weekly=`SELECT weekday, dv_value::INT AS miles,
       sum(dv_value) OVER (ORDER BY ride_id)::INT AS miles_so_far
FROM silver.rides
WHERE dv_status = 'accepted'
ORDER BY ride_id`;
  await sql.fill(weekly);
  await page.click("#saveQuery");
  const dialog=page.locator("#dialog");
  await dialog.getByLabel("Name",{exact:true}).fill("Weekly progress");
  await command("Save");
  await page.click("#run");
  await results.first().waitFor();
  const pane=page.locator("#results");
  const choice=name=>pane.getByRole("button",{name,exact:true});
  const measure=pane.getByLabel("Chart measure");
  // Keep the open tabs and both endpoints of the line in the same frame.
  await page.setViewportSize({width:1500,height:1020});
  await choice("Line").click();
  await measure.selectOption({label:"miles_so_far"});
  await tab("Ride distances");
  assert.deepEqual(await results.allTextContents(),["91"]);
  await tab("Weekly progress");
  assert.equal(await choice("Line").getAttribute("aria-pressed"),"true");
  assert.equal(await measure.locator("option:checked").innerText(),"miles_so_far");
  assert.deepEqual(await pane.locator(".previewLine circle title").allTextContents(),
    ["Mon · 30","Tue · 55","Thu · 68","Sat · 78","Sun · 91"]);
  const chart=await pane.locator(".previewLine").boundingBox();
  assert.ok(chart.y+chart.height<=page.viewportSize().height);
  await shot("editor-return");
  await page.setViewportSize({width:1360,height:850});
  await choice("Table").click();
  await page.click("#saveProject");
  const [download]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
  const buffer=await readFile(await download.path());
  await open("home");
  await page.click("#project");
  await command("Open project");
  await dialog.locator('input[accept=".json"]').setInputFiles({name:download.suggestedFilename(),mimeType:"application/json",buffer});
  await command("Review project");
  await command("Open without preview");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await sql.inputValue(),weekly);
  await page.click("#run");
  await results.first().waitFor();
  assert.equal(await choice("Table").getAttribute("aria-pressed"),"true");
  assert.match(await choice("Line").getAttribute("aria-description"),/miles_so_far/);
  assert.deepEqual(await pane.locator("tbody td:last-child").allTextContents(),["30","55","68","78","91"]);
  await shot("editor-chart");
  await choice("Line").click();
  assert.equal(await measure.locator("option:checked").innerText(),"miles_so_far");
  await choice("Remove chart").click();
  assert.equal(await choice("Table").getAttribute("aria-pressed"),"true");
  assert.equal(await choice("Line").getAttribute("aria-description"),null);

  await open("home");
  await page.click("#homeQuery");
  await sql.fill("SELECT i AS order_id, i % 10 AS store\nFROM range(250) t(i) ORDER BY i");
  await options.click();
  await page.locator('#previewLimits button[value="50"]').click();
  await page.click("#run");
  await metrics.getByText(/First 50 rows/).waitFor();
  await pane.getByLabel("Filter column").selectOption({label:"store"});
  await pane.getByLabel("Search preview").fill("7");
  assert.deepEqual(await pane.locator("tbody td:first-child").allTextContents(),["7","17","27","37","47"]);
  await shot("editor-limit");

  await open("home");
  await page.click("#homeQuery");
  await sql.fill("SELECT * FROM (VALUES (12), (24), (18)) AS rides(miles)");
  await sql.evaluate(el=>{el.focus();el.setSelectionRange(7,8);});
  await page.click("#querySnippets");
  await command("Create snippet");
  await dialog.getByLabel("Replace",{exact:true}).fill("ride_total");
  await dialog.getByLabel("Description",{exact:true}).fill("Add up one numeric column");
  await dialog.getByLabel("Snippet",{exact:true}).fill("SUM(${1:miles}) AS ${2:total}");
  await command("Create");
  await shot("editor-snippets",dialog);
  await command("Insert");
  const stop=()=>sql.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd));
  assert.equal(await stop(),"miles");
  await sql.press("Tab");
  assert.equal(await stop(),"total");
  await sql.press("Control+Enter");
  await results.first().waitFor();
  assert.equal(await results.first().innerText(),"54");

  await captureDateRange({page,open,shot});
}

async function captureDateRange({page,open,shot}) {
  await open("home");
  await page.click("#homeQuery");
  const sql=page.locator("#sql"),dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const start=where=>where.getByLabel("Start date for period");
  const end=where=>where.getByLabel("End date for period");
  const bar=page.locator("#queryParameters");
  const before=`SELECT count(*) AS trips
FROM (VALUES
  (TIMESTAMP '2024-02-28 08:00:00'),
  (TIMESTAMP '2024-02-29 23:59:59'),
  (TIMESTAMP '2024-03-01 00:00:00')
) AS rides(pickup)
WHERE pickup::DATE BETWEEN`;
  await sql.fill(before);
  await sql.press("Control+End");
  await page.click("#insertParameter");
  await dialog.getByLabel("Name",{exact:true}).fill("period");
  await dialog.locator("select").selectOption("dateRange");
  await command("Add parameter");
  assert.equal(await sql.inputValue(),before+" :period.min AND :period.max");
  await start(bar).fill("2024-02-28");
  await end(bar).fill("2024-02-29");
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Trip count");
  await command("Save");
  const total=page.locator("#results tbody td").first();
  await page.click("#run");
  await total.waitFor();
  assert.equal(await total.innerText(),"2");
  await shot("editor-date-range");
  await start(bar).fill("2024-03-01");
  await page.click("#run");
  assert.equal(await end(bar).getAttribute("aria-invalid"),"true");
  assert.equal(await total.innerText(),"2");
  await start(bar).fill("2024-02-29");
  await page.click("#run");
  await page.locator("#run:not(.stop)").waitFor();
  assert.equal(await total.innerText(),"1");

  await page.click("#jobsNav");
  const host=page.locator("#jobsBody");
  await host.getByRole("button",{name:"+ Create job",exact:true}).click();
  const form=dialog.locator(".wfForm");
  await form.getByLabel("Job name").fill("Monthly trips");
  await form.getByLabel("Type",{exact:true}).selectOption("query");
  await form.getByLabel("Source",{exact:true}).selectOption({label:"Trip count"});
  await form.getByLabel("Task name").fill("Check trips");
  await command("Create job");
  await page.click("#runNow");
  assert.equal(await start(dialog).inputValue(),"");
  assert.equal(await end(dialog).inputValue(),"");
  const scope=dialog.locator(".wfInputScope");
  assert.equal(await scope.innerText(),"Used by Check trips");
  const scopeId=await scope.getAttribute("id");
  assert.ok(scopeId);
  for(const input of [start(dialog),end(dialog)])
    assert.equal(await input.getAttribute("aria-describedby"),scopeId);
  await start(dialog).fill("2024-02-01");
  await end(dialog).fill("2024-02-29");
  await shot("jobs-date-range",dialog);
  await command("Run job");
  await host.locator(".wfMatrix tbody button.succeeded").first().waitFor();
  await page.click("#runNow");
  assert.equal(await end(dialog).inputValue(),"");
  await command("Cancel");
}

module.exports={captureEditor};
