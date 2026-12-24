const assert = require("node:assert/strict");

async function captureWorkspace({page, shot, open}) {
  const dashboard = page.locator("#dashboard");
  const dialog = page.locator("#dialog");
  const click = (container, name) => container.getByRole("button", {name, exact:true}).click();
  const next = () => page.locator("#next:enabled").click();
  async function counters(...expected) {
    await page.locator("#dashboard:not([aria-busy]) .plotPoint").first().waitFor();
    assert.deepEqual(await dashboard.locator(".dashNumber").allTextContents(), expected.map(String));
  }

  await open();
  assert.equal(await page.locator("#lesson strong").innerText(), "91 miles");
  await shot("workspace");

  await page.locator("#buildExample").click();
  await next();
  await click(page.locator("#statuses"), "1 repeat");
  await page.locator("#statuses [aria-pressed=true]").filter({hasText:"1 repeat"}).waitFor();
  assert.equal(await page.locator("#results tbody tr").count(), 1);
  await shot("prepare");

  // The status filter only narrows the preview. All six rows feed Silver.
  await next();
  await next();
  await page.locator("#finish:visible").waitFor();
  assert.equal(await page.locator("#answer strong").innerText(), "91 miles");
  await shot("gold");

  await page.locator("#dashboards").click();
  await counters(91, 5, 18.2);
  await dashboard.getByRole("button", {name:/^Under 15 mi/}).click();
  await counters(36, 3, 12);
  await shot("dashboard", dashboard);
  await click(dashboard, "Reset filters");
  await counters(91, 5, 18.2);
  await click(dashboard, "Edit");
  await click(dashboard, "Edit Rides by distance");
  await page.locator("#dashInspector").getByLabel("Group by").waitFor();
  await shot("edit", dashboard);
  await click(dashboard, "Done");

  // Keep both the overview and linked totals visible in a single review.
  await click(dashboard, "Export HTML");
  for (const title of ["Rides", "Miles per ride", "Miles by riding day"]) {
    await dialog.getByRole("checkbox", {name:"Include "+title, exact:true}).uncheck();
  }
  await dialog.getByLabel("Interactive filter").selectOption({label:"Rides by distance"});
  await dialog.getByRole("checkbox", {name:"Under 15 mi", exact:true}).check();
  await click(dialog, "Review export");
  await dialog.getByRole("button", {name:"Save settings", exact:true}).waitFor();
  const views = dialog.locator(".shareList");
  assert.deepEqual((await views.locator(".shareTotal strong").allTextContents()).map(Number), [91, 36]);
  // The filter chart stays fixed. Collapse its repeated breakdown once
  // checked so both view totals fit alongside the review actions.
  assert.deepEqual(await views.last().locator("td").allTextContents(), await views.first().locator("td").allTextContents());
  await views.last().locator("summary").click();
  await shot("export", dialog);

  await click(dialog, "Save settings");
  await click(dialog, "Save project");
  await dialog.getByText("Download project", {exact:true}).waitFor();
  await dialog.getByLabel("Project name").press("End");
  assert.match(await dialog.innerText(), /1 saved export/);
  await shot("project", dialog);
}

module.exports = {captureWorkspace};
