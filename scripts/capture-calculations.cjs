const assert=require("node:assert/strict");
const {openExample}=require("./dashboard-example.cjs");

async function captureCalculations({page,open,shot}){
  await open("home");
  await openExample(page);
  const dialog=page.locator("#dialog"),panel=page.locator("#dashInspector"),board=page.locator("#dashboard");
  const click=(root,name)=>root.getByRole("button",{name,exact:true}).click();
  const command=name=>click(dialog,name);
  const ready=()=>page.locator("#dashboard:not([aria-busy]) #dashEdit").waitFor();
  await click(board,"Edit");
  await click(board,"Data");
  await click(board,"Calculations");
  await dialog.getByLabel("Calculation name").fill("tip_rate");
  await dialog.getByLabel("Data source").selectOption("gold.trips");
  await dialog.getByLabel("Operation").selectOption("ratio");
  await dialog.getByLabel("Left operand").selectOption("column:tips");
  await dialog.getByLabel("Right operand").selectOption("column:fare");
  await shot("calculation-rate",dialog);
  await command("Add");
  await board.getByText(/tip_rate added/).waitFor();
  await click(board,"Calculations");
  await command("Add calculation");
  await dialog.getByLabel("Calculation name").fill("demand");
  await dialog.getByRole("combobox",{name:"Type",exact:true}).selectOption("dimension");
  await dialog.getByRole("combobox",{name:"Column",exact:true}).selectOption("trips");
  await dialog.getByLabel("Threshold").fill("200");
  await dialog.getByLabel("Below",{exact:true}).fill("Regular");
  await dialog.getByLabel("At or above").fill("Busy");
  await command("Add");
  await board.getByText(/demand added/).waitFor();
  await click(board,"Canvas");
  await ready();
  for(const kind of ["counter","bar"]){
    await click(board,"Add visualization");
    await dialog.getByLabel("Dataset").selectOption("gold.trips");
    await dialog.getByLabel("Visualization").selectOption(kind);
    await command("Add visualization");
    await ready();
    for(const [name,value] of [["Calculation","calculated"],["Number format","percent"],
        ...(kind==="bar"?[["Group by","demand"]]:[])]){
      await panel.getByRole("combobox",{name,exact:true}).selectOption(value);
      await ready();
    }
  }
  const total=await board.locator(".dashNumber").innerText();
  assert.match(total,/15\.15%/);
  await board.locator('.plotPoint[aria-label^="Busy"]').waitFor();
  const groups=await board.locator(".plotPoint").evaluateAll(items=>items.map(m=>m.getAttribute("aria-label")));
  assert.equal(groups.length,2);
  assert.match(groups.join(" "),/Regular.*16\.33%/);
  assert.match(groups.join(" "),/Busy.*14\.13%/);
  await shot("calculation-chart");
  await click(board,"Done");
  for(const rate of ["14.13%","15.15%"]){
    await board.locator('.plotPoint[aria-label^="Busy"]').click();
    await ready();
    assert.equal(await board.locator(".dashNumber").innerText(),rate);
  }
}
module.exports={captureCalculations};
