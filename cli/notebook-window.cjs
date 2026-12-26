const {validateTable}=require("../src/notebook-table.js");
const {randomUUID}=require("node:crypto");
const path=require("node:path");
const {interpreter}=require("./python-process.cjs");
const {isolatedWindow}=require("./isolated-window.cjs");

// The browser supplies source once for review. Only a trusted confirmation
// can release this stored plan, in order, once, for the same live notebook.
const id=s=>typeof s==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
function validate({book,cells,snapshot}){
  if(!id(book) || !Array.isArray(cells) || !cells.length || cells.length>100) return false;
  const ids=new Set([book]);
  for(const cell of cells){
    if(!id(cell?.id) || ids.has(cell.id) || typeof cell.source!=="string" ||
       !cell.source.trim() || cell.source.length>16000 || !cell.source.isWellFormed() ||
       /[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/.test(cell.source)) return false;
    ids.add(cell.id);
  }
  if(snapshot){
    try {validateTable(snapshot);}catch {return false;}
  }
  return true;
}

function notebookSession(kernel,now=Date.now){
  const deadline=()=>now()+120000;
  let pending,approved,owner,busy,stopping;
  async function reset(){
    pending=approved=owner=null;
    stopping??=kernel.stop().finally(()=>{stopping=null;});
    await stopping;
  }
  async function invoke(message){
    if(!message || typeof message!=="object") return null;
    const {op,book,ticket}=message;
    if(op==="reset"){await reset();return true;}
    if(busy || stopping) return null;
    if(op==="prepare"){
      pending=approved=null;
      if(!validate(message) || (owner && owner!==book)) return null;
      pending={book,cells:message.cells.map(({id,source})=>({id,source})),
        snapshot:message.snapshot && structuredClone(validateTable(message.snapshot)),ticket:randomUUID(),expires:deadline()};
      return pending.ticket;
    }
    if(op==="cancel"){
      if(pending?.ticket===ticket) pending=null;
      if(approved?.ticket===ticket) approved=null;
      return true;
    }
    if(op==="confirm"){
      const plan=pending;
      pending=null;
      if(!plan || ticket!==plan.ticket || now()>=plan.expires) return null;
      plan.expires=deadline();
      approved=plan;
      return true;
    }
    const plan=approved;
    if(op!=="run" || !plan || plan.ticket!==ticket || plan.book!==book ||
      plan.cells[0]?.id!==message.id || now()>=plan.expires) return null;
    busy=true;
    owner=book;
    try{
      const cell=plan.cells.shift();
      const result=await kernel.run(cell.source,plan.snapshot);
      plan.snapshot=null;
      if(approved!==plan) return null;
      if(!plan.cells.length || result.error) approved=null;
      else plan.expires=deadline();
      return result;
    }catch {
      if(approved!==plan) return null;
      await reset();
      return {lost:true,error:"Python stopped or the time limit was reached. Run the setup cells again."};
    }finally{busy=false;}
  }
  return {invoke,reset};
}

// Installed before the application, never serialized into a project or the
// ordinary web build. The unexposed token belongs to one top-level page.
function install({url,token,info}){
  if(window!==top || location.href!==url) return;
  const send=window.requestNotebook;
  const call=payload=>send(token,payload);
  const review=async(plan,btn,sources,signal)=>{
    plan=structuredClone(plan);
    const ticket=await call({...plan,op:"prepare"});
    if(!ticket) throw Error("Python review failed. Check the source for hidden control characters and restart the session.");
    const cancel=()=>call({op:"cancel",ticket}).catch(()=>{});
    if(signal.aborted){cancel();return;}
    return new Promise((resolve,reject)=>{
      const closed=()=>{cancel();resolve();};
      signal.addEventListener("abort",closed,{once:true});
      btn.disabled=false;
      btn.addEventListener("click",function approve(event){
        if(!event.isTrusted || !navigator.userActivation.isActive || this!==document.getElementById("confirmPython") ||
           !this.closest("dialog[open]") || signal.aborted) return;
        this.disabled=true;
        if(sources.length!==plan.cells.length || sources.some((pre,i)=>pre.tagName!=="PRE" || pre.closest("dialog[open]")!==this.closest("dialog[open]") || pre.textContent!==plan.cells[i].source)){
          cancel();
          reject(Error("The source changed. Review again."));
          return;
        }
        call({op:"confirm",ticket}).then(ok=>{
          if(!ok || signal.aborted) return reject(Error("Review expired. Run the cell again."));
          signal.removeEventListener("abort",closed);
          resolve({run:id=>call({op:"run",ticket,book:plan.book,id}),finish:cancel});
        },reject);
      });
    });
  };
  Object.defineProperty(window,"localNotebook",{value:Object.freeze({
    interpreter:info,review,reset:()=>call({op:"reset"})
  })});
}

async function openNotebook({trust,python},options){
  if(!trust || !python) throw Error("Choose an absolute --python path and confirm --trust to launch a Python notebook.");
  const executable=interpreter(path.resolve(__dirname,".."),python);
  const {createKernel}=require("./notebook-kernel.cjs");
  const session=notebookSession(createKernel(executable));
  return isolatedWindow({binding:"requestNotebook",install,info:executable,ready:"#notebookPanel:not([hidden])",
    invoke:session.invoke,dispose:session.reset},options);
}
async function launchNotebook(opts){
  const {done}=await openNotebook(opts);
  await done;
  return {closed:true};
}
module.exports={install,openNotebook,launchNotebook,notebookSession};
