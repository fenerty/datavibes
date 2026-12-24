const assert = require("node:assert/strict");

// A separate agent received only the in-app cycling request. Replay its
// design with the fresh request ID so regeneration never needs a model.
const createDashboard = {
  title:"My rides and mileage", source:"G1",
  widgets:[
    {kind:"counter", op:"count", title:"Total rides", width:"half", color:"blue"},
    {kind:"counter", op:"sum", measure:"F2", title:"Total miles", width:"half", color:"teal"},
    {kind:"bar", op:"sum", measure:"F2", group:"F1", title:"Miles ridden by day of the week", width:"full", color:"teal"}
  ]
};

async function captureAgent({page,shot,open}) {
  await open();
  const dialog = page.locator("#dialog");
  const command = name=>dialog.getByRole("button",{name,exact:true}).click();
  await page.click("#dashboards");
  await page.locator(".plotPoint").first().waitFor();
  await page.getByRole("button",{name:"New dashboard",exact:true}).click();
  await command("Design with agent");
  await command("Use cycling example");
  await shot("agent-fields",dialog);

  await command("Review request");
  const request = await page.inputValue("#agentRequest");
  assert.doesNotMatch(request,/ride_id|ride_day|gold\.|ride_log|rides_[ab]|distance_band|Under 15 mi/);
  const packet = JSON.parse(request);
  assert.deepEqual(packet.fields.map(f=>[f.id, f.type]),[["F1","category"],["F2","number"]]);
  await page.fill("#agentResponse",JSON.stringify({version:1,request:packet.request,createDashboard},null,2));
  await page.locator("#agentResponse").press("Control+Home");
  await shot("agent-request",dialog);
  await command("Preview dashboard");
  await dialog.locator(".agentGrid .plotPoint").first().waitFor();
  assert.deepEqual(await dialog.locator(".dashNumber").allTextContents(),["5","91"]);
  await shot("agent-preview", dialog);
  await command("Add dashboard");
  await page.locator("#dashGrid .plotPoint").first().waitFor();
  assert.deepEqual(await page.locator("#dashGrid .dashNumber").allTextContents(),["5","91"]);
  await shot("agent-dashboard");
  await page.click("#dashEdit");
  await page.locator(".tileEdit").first().click();
  assert.ok(await page.locator("#dashInspector").getByLabel("Widget title").isEditable());
}

module.exports = {captureAgent};
