const test=require("node:test");
const assert=require("node:assert/strict");
const {activeFilters,clonePage,onPage,remapControls}=require("../src/dashboard-layout.js");
const {remapExport}=require("../src/export-bindings.js");
const {readBoards}=require("../src/dashboard-model.js");
const {rideBoard}=require("../src/dashboard-presets.js");

function fixture(){
  const board=rideBoard({layer:"gold",name:"ride_log",columns:[["miles","INTEGER"]]});
  board.pages=["Overview","Details"];
  board.page=0;
  board.widgets[1].page=board.widgets[5].page=1;
  board.filters[1].targets=[0,1];
  const value={source:board.source,column:"distance_band",value:"Under 15 mi"};
  board.exportSettings={title:"Share",widgets:[0,1,4].map(index=>({index,title:board.widgets[index].title})),
    driver:4,driverTargets:[0,1],groups:["Under 15 mi"],filters:[{...value,targets:[0,1]}]};
  return {board,value};
}

test("a page clone joins the original controls without joining a saved export",()=>{
  const {board,value}=fixture();
  const before=structuredClone(board.exportSettings);
  clonePage(board);
  assert.deepEqual(board.pages,["Overview","Details","Overview copy"]);
  assert.deepEqual(onPage(board),[6,7,8,9]);
  board.widgets[6].title="New copy";
  assert.equal(board.widgets[0].title,"Total miles");
  assert.deepEqual(activeFilters(board,[value])[0].targets,[0,1,6]);
  assert.deepEqual(board.exportSettings,before);
  readBoards({items:[board],active:0});
});

test("reordering or deleting across pages never broadens scoped controls or saved restrictions",()=>{
  const {board,value}=fixture();
  let values=[value];
  function replace(positions) {
    const widgets=positions.map(i=>board.widgets[i]);
    values=remapControls(board,widgets,values);
    board.exportSettings=remapExport(board,widgets);
    board.widgets=widgets;
    readBoards({items:[board],active:0});
  }
  replace([4,2,3,0,1,5]);
  assert.deepEqual(activeFilters(board,values)[0].targets,[3,4]);
  assert.deepEqual(board.exportSettings.driverTargets,[3,4]);
  replace([0,1,2,4,5]);
  assert.deepEqual(activeFilters(board,values)[0].targets,[3]);
  assert.deepEqual(board.exportSettings.filters[0].targets,[3]);
  replace([0,1,2,4]);
  assert.deepEqual(values,[]);
  assert.equal(board.filters.length,1);
  assert.equal(board.exportSettings.driver,null);
  assert.deepEqual(board.exportSettings.filters,[]);
});
