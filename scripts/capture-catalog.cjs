const assert = require("node:assert/strict");

// Hover reveals the Catalog action in SQL. Other panels use the name itself.
async function openCatalogRelation(page,key) {
  const row=page.locator('[data-relation="'+key+'"] > .relationRow');
  await row.hover();
  await row.locator(".catalogOpen").click();
}

// The initial cycling workspace needs no project file or source permissions.
async function captureCatalog({page,shot,open}) {
  await open();
  const panel = page.locator("#inspect"), dialog = page.locator("#dialog");
  const click = name => panel.getByRole("button",{name,exact:true}).click();
  const command = name => dialog.getByRole("button",{name,exact:true}).click();
  const field = name => dialog.getByLabel(name,{exact:true});
  const tab = name => panel.getByRole("tab",{name,exact:true}).click();
  async function describe(target, description, ...tags) {
    await click(target);
    await field("Description").fill(description);
    for (const tag of tags) {
      await field("Tag").fill(tag);
      await command("Add");
    }
    await command("Save changes");
  }
  await openCatalogRelation(page,"silver.rides");
  await describe("Edit details","One row per exported entry, including repeats. Use accepted rides for weekly totals.",
    "cycling","training");
  await describe("Edit ride_id","Original identifier with leading zeros.","identifier");
  await describe("Edit miles","Distance as recorded in the export.");
  await describe("Edit dv_value","Distance converted to a number.","miles");
  await describe("Edit dv_status","Reason a row was accepted or flagged.","quality");
  await shot("catalog-overview");

  // Free text also finds columns called miles. The tag is on dv_value.
  await click("Search for tag miles");
  const search=dialog.getByRole("searchbox"), results=dialog.locator("#matches button");
  assert.equal(await field("Tag").inputValue(),"miles");
  await field("Schema").selectOption("silver");
  assert.equal(await results.count(),1);
  assert.match(await results.innerText(),/silver\.rides[\s\S]*dv_value/);
  await shot("catalog-tags");
  await command("Clear filters");
  await search.fill("miles");
  assert.ok(await results.count()>1);
  await field("Tag").selectOption("miles");
  assert.equal(await results.count(),1);
  assert.match(await results.innerText(),/miles · Tag on dv_value/);
  await search.fill("");
  await search.press("Enter");
  assert.equal(await panel.locator("button:focus").textContent(),"dv_value");
  await click("Profile ride_id");
  await click("Run profile");
  await panel.locator(".profileStats").waitFor();
  assert.deepEqual(await panel.locator(".profileStats dd").allTextContents(),["6","0 (0%)","5","001","005"]);
  assert.equal(await panel.locator(".profileDistribution code").first().textContent(),"003");
  await shot("catalog-profile");
  await tab("Overview");
  await click("dv_value");
  await panel.getByText("bronze.rides_b",{exact:true}).waitFor();
  assert.equal(await panel.locator(".flow").getByText("miles",{exact:true}).count(),2);
  await shot("catalog-lineage");
  await panel.getByText("by_ride_id",{exact:true}).click();
  await page.click("#catalogReturn");
  assert.equal(await page.inputValue("#catalogTrace"),"dv_value");
  await tab("Quality");
  for (const [column,type] of [["ride_id","not_blank"],["ride_id","unique"],["dv_value","range"]]) {
    await click("Add expectation");
    await field("Column").selectOption(column);
    await field("Expectation").selectOption(type);
    if (type === "range") await field("Minimum").fill("0");
    await command("Add expectation");
  }
  await click("Run checks");
  await panel.getByText("Failed",{exact:true}).waitFor();
  assert.equal(await panel.getByText("Passed",{exact:true}).count(),2);
  await shot("catalog-quality");
  await click("View failed rows");
  await page.locator("#results tbody tr").nth(1).waitFor();
  const ids = await page.locator("#results tbody tr td:first-child").allTextContents();
  assert.deepEqual(ids,["003","003"]);
  await page.click("#catalogReturn");
  assert.match(await panel.locator(".catalogSelected").innerText(),/Unique/);

  // Gold has one row per ride. Deliberately break that guarantee, then
  // fix the view and verify the same rule without editing the source.
  await page.click("#dashboards");
  const miles=page.locator(".dashNumber").first();
  await miles.waitFor();
  assert.equal(await miles.textContent(),"91");
  await page.click("#searchAll");
  await dialog.getByRole("searchbox").fill("gold.ride_log.miles");
  await dialog.locator("#matches button").click();
  await tab("Sample data");
  await panel.locator("#sample td.catalogSelected").first().waitFor();
  await tab("Quality");
  await click("Add expectation");
  await field("Column").selectOption("ride_id");
  await field("Expectation").selectOption("unique");
  await command("Add expectation");
  await click("Add expectation");
  await field("Column").selectOption("miles");
  await field("Expectation").selectOption("not_null");
  await command("Add expectation");
  await click("Run checks");
  await panel.locator(".catalogStatus.pass").nth(1).waitFor();
  await tab("Lineage");
  await page.selectOption("#catalogTrace","miles");
  await panel.locator(".impactLink",{hasText:"Total miles"}).waitFor();
  await page.setViewportSize({width:1360,height:1000});
  await panel.getByText("2 indirect",{exact:true}).click();
  await shot("catalog-impact");
  await page.setViewportSize({width:1360,height:850});
  await panel.locator(".impactLink",{hasText:"Total miles"}).click();
  await page.locator("#dashGrid article:focus").waitFor();
  assert.equal(await miles.textContent(),"91");
  await page.click("#catalogReturn");
  const predicate="WHERE dv_status = 'accepted'";
  for (const broken of [true,false]) {
    await click("Edit definition");
    const sql=await page.inputValue("#sql");
    assert.equal(sql.includes(predicate),broken);
    await page.fill("#sql",broken?sql.replace(predicate,""):sql.replace("ORDER BY",predicate+"\nORDER BY"));
    await page.click("#run");
    await page.locator("#results tbody tr").nth(broken?5:4).waitFor();
    await page.click("#saveView");
    await command("Replace view");
    await dialog.waitFor({state:"hidden"});
    await page.click('[data-panel="columns"]:enabled');
    await tab("Quality");
    await click("Run checks");
    if (broken) await panel.locator(".catalogStatus.fail").waitFor();
    else await panel.locator(".catalogStatus.pass").nth(1).waitFor();
    assert.equal(await panel.locator(".catalogQuality td").nth(2).textContent(),broken?"2":"0");
    if (broken) {
      await page.click("#dashboards");
      await page.locator("#dashboard:not([aria-busy]) .dashQuality.failed").waitFor();
      assert.equal(await miles.textContent(),"104");
      await shot("catalog-warning");
      await page.locator(".dashQuality.failed").click();
      await click("View failed rows");
      await page.locator("#results tbody tr").nth(1).waitFor();
      assert.deepEqual(await page.locator("#results tbody tr td:first-child").allTextContents(),["003","003"]);
      await page.click("#catalogReturn");
    }
  }
  await shot("catalog-repaired");
  await page.click("#dashboards");
  await page.locator(".dashNumber").first().waitFor();
  assert.equal(await miles.textContent(),"91");
  assert.equal(await page.locator(".dashQuality").innerText(),"silver.rides · Checks not run · View quality");
}

module.exports = {captureCatalog,openCatalogRelation};
