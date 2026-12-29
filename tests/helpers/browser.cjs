const {after}=require("node:test");
const {launch}=require("../../cli/runner.cjs");

// Node isolates each test file in its own process. Share only the sandboxed
// browser in that file. Keep page state, downloads and routes per test.
let pending;
async function testPage(t,options={}){
  pending??=launch().then(browser=>{
    browser.once("disconnected",()=>{pending=undefined;});
    return browser;
  },error=>{
    pending=undefined;
    throw error;
  });
  const browser=await pending;
  const context=await browser.newContext({...options,offline:true,serviceWorkers:"block"});
  t.after(()=>context.close());
  return context.newPage();
}
after(async()=>{
  const browser=await pending;
  await browser?.close();
});

module.exports={testPage};
