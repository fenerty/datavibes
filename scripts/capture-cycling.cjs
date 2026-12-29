const assert = require("node:assert/strict");

async function captureCycling({page,open,shot}) {
  await page.setViewportSize({width:1100,height:660});
  await open();
  const counters = ()=>page.locator(".dashNumber").allTextContents();
  await page.getByRole("button",{name:/^Under 15 mi/}).click();
  assert.deepEqual(await counters(),["36","3","12"]);
  await shot("cycling-snapshot");
  await page.locator("#viewChoice").selectOption("2");
  assert.deepEqual(await counters(),["55","2","27.5"]);
  await page.locator("#resetView").click();
  assert.deepEqual(await counters(),["91","5","18.2"]);
}

module.exports = {captureCycling};
