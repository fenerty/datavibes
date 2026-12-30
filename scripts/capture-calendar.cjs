const assert=require("node:assert/strict");
const {openExample}=require("./dashboard-example.cjs");
const {calendar}=require("./calendar-example.cjs");

async function captureCalendar({page,open,shot}){
  await page.setViewportSize({width:1360,height:900});
  await open("home");
  await openExample(page,calendar);
  const board=page.locator("#dashboard"), points=board.locator(".plotPoint");
  const level=board.getByRole("combobox",{name:/View time by/});
  const borough=board.getByRole("combobox",{name:"Borough",exact:true});
  async function check(total,labels){
    const ready=page.locator("#dashboard:not([aria-busy])");
    assert.equal(await ready.locator(".dashNumber").getAttribute("title"),String(total));
    await points.first().waitFor();
    const names=await points.evaluateAll(nodes=>nodes.map(p=>p.getAttribute("aria-label").split(". ")[0]));
    assert.deepEqual(names,labels);
  }
  // Editing hides the drill controls, but the narrower plot still needs
  // unambiguous timestamp labels across the year boundary.
  await board.getByRole("button",{name:"Edit",exact:true}).click();
  assert.ok(await level.isHidden());
  const ticks=points.locator("text:not(.barValue)");
  await ticks.first().waitFor();
  assert.match(await ticks.first().evaluate(el=>el.firstChild.textContent),/^2023-12-30 12:00:00$/);
  await board.getByRole("button",{name:"Done",exact:true}).click();
  await borough.selectOption({label:"Brooklyn"});
  await level.selectOption("year");
  await check(280,["2023 · 80","2024 · 200"]);
  await shot("calendar-years");
  await points.last().press("Enter");
  await check(200,["2024-01 · 60","2024-02 · 100","2024-03 · 40"]);
  assert.ok(await board.locator("#dashExport").isDisabled());
  await points.first().focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await check(100,["2024-02-01 · 18","2024-02-10 · 32","2024-02-19 · 27","2024-02-29 · 23"]);
  await shot("calendar-days");
  const up=board.getByRole("button",{name:/^Drill up from/});
  await up.press("Enter");
  await check(200,["2024-01 · 60","2024-02 · 100","2024-03 · 40"]);
  assert.equal(await points.nth(1).evaluate(p=>p===document.activeElement),true);
  await up.click();
  await check(280,["2023 · 80","2024 · 200"]);
  await board.getByRole("button",{name:"Reset date views"}).click();
  await page.locator("#dashboard:not([aria-busy]) #dashExport:enabled").waitFor();
  assert.equal(await level.inputValue(),"");
  assert.equal(await borough.locator("option:checked").innerText(),"Brooklyn");
}
module.exports={captureCalendar};
