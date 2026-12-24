const test = require("node:test");
const assert = require("node:assert/strict");
const {remapExport, exportChangeNote} = require("../src/export-bindings.js");

const counter = {source:"gold.rides",kind:"counter",title:"Total"};
const chart = {source:"gold.rides",kind:"bar",title:"By day"};
const other = {...counter,source:"gold.expenses"};
const privateTwin = {...counter};
const filters = [
  {source:"gold.rides",column:"bike",value:"01"},
  {source:"gold.expenses",column:"type",value:null}
];
const saved = {
  title:"Cycling", widgets:[{index:0,title:"Miles"},{index:2,title:"Day"},{index:3,title:"Cost"}],
  filters, driver:2, groups:["Sat",null,""]
};
const board = {widgets:[counter,privateTwin,chart,other],exportSettings:saved};

test("reorder keeps public titles and a linked chart with the same widget objects", () => {
  const next = remapExport(board,[chart,other,privateTwin,counter,{...chart}]);
  assert.deepEqual(next,{...saved,driver:0,
    widgets:[{index:0,title:"Day"},{index:1,title:"Cost"},{index:3,title:"Miles"}]});
  next.widgets[0].title = "Edited";
  next.groups.reverse();
  next.filters[0].value = "02";
  assert.equal(saved.widgets[1].title,"Day");
  assert.equal(saved.groups[0],"Sat");
  assert.equal(saved.filters[0].value,"01");
  assert.equal(exportChangeNote(board,1),"");
});

test("removing a source drops its restrictions but keeps links on other sources", () => {
  const next = remapExport(board,[counter,privateTwin,chart]);
  assert.deepEqual(next,{...saved,filters:[filters[0]],widgets:saved.widgets.slice(0,2)});
  assert.match(exportChangeNote(board,3),/Cost/);
  assert.doesNotMatch(exportChangeNote(board,3),/linked views/);
});

test("replacing the driver or its only target removes linked views without opting in a replacement", () => {
  for (const index of [0,2]) {
    const changed = board.widgets.slice();
    changed[index] = {...changed[index]};
    const next = remapExport(board,changed);
    assert.deepEqual(next,{...saved,widgets:saved.widgets.filter(item=>item.index!==index),
      driver:null,groups:[]});
    assert.match(exportChangeNote(board,index),/all linked views/);
  }
});

test("a surviving linked target keeps the driver even when another target is removed", () => {
  const all = {...board,exportSettings:{...saved,widgets:[...saved.widgets,{index:1,title:"More miles"}]}};
  const next = remapExport(all,[other,chart,privateTwin]);
  assert.deepEqual(next,{...saved,driver:1,
    widgets:[{index:0,title:"Cost"},{index:1,title:"Day"},{index:2,title:"More miles"}]});
  assert.doesNotMatch(exportChangeNote(all,0),/linked views/);
});

test("removing the final public widget clears the saved setup, leaving private widgets alone", () => {
  const single = {...board,exportSettings:{...saved,widgets:[saved.widgets[0]],driver:null,groups:[],filters:[filters[0]]}};
  assert.match(exportChangeNote(single,0),/clears the saved export settings/);
  assert.equal(remapExport(single,[privateTwin,chart,other]),undefined);
  const plain = {widgets:board.widgets};
  assert.equal(remapExport(plain,plain.widgets),undefined);
  assert.equal(exportChangeNote(plain,0),"");
});
