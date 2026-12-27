const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawn}=require("node:child_process");
const {interpreter}=require("./python-process.cjs");
const {validateTable,maxTableBytes}=require("../src/notebook-table.js");

const lost="Python stopped. Run the setup cells again.";
const maxMessage=maxTableBytes+512*1024;

// The selected interpreter can be a Windows virtual environment redirector.
// Terminate the tree rooted at our own child, never a PID from the wire.
async function terminate(child){
  const alive=()=>child.pid && child.exitCode===null && child.signalCode===null;
  if(process.platform==="win32" && alive()){
    const tool=path.join(process.env.SystemRoot,"System32","taskkill.exe");
    await new Promise(resolve=>{
      const kill=spawn(tool,["/PID",String(child.pid),"/T","/F"],{
        windowsHide:true,shell:false,stdio:"ignore",timeout:3000,env:{SystemRoot:process.env.SystemRoot}
      });
      kill.once("error",resolve);
      kill.once("exit",resolve);
    });
  }
  if(alive()) child.kill("SIGKILL");
}

// The session's control pipes and namespace stay private to this launcher.
// Isolated mode and a narrow environment are hygiene, never a Python sandbox.
function createKernel(python,timeout=60000){
  if(typeof python!=="string" || !path.isAbsolute(python)) throw Error("Choose an absolute Python path.");
  const executable=interpreter(__dirname,python);
  const env={};
  for(const key of ["SystemRoot","TEMP","TMP","TMPDIR","LANG","LC_ALL","HOME","USERPROFILE"])
    if(process.env[key]) env[key]=process.env[key];
  let session,sequence=0;

  function start(){
    const cwd=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"dv-notebook-"));
    const child=spawn(executable,["-I","-B","-u","-X","utf8",path.join(__dirname,"notebook-kernel.py")],{
      cwd,env,shell:false,windowsHide:true,stdio:["pipe","pipe","ignore"]
    });
    const state={child,closed:Promise.withResolvers()};
    function finish(){
      if(state.dead) return;
      state.dead=true;
      child.stdin.destroy();
      child.stdout.destroy();
      state.pending?.reject(Error(lost));
      // Leave anything deliberately written by a cell alone.
      try {fs.rmdirSync(cwd);} catch {}
      state.closed.resolve();
    }
    child.once("error",finish);
    child.once("exit",finish);
    child.stdin.on("error",()=>abort(state,lost));
    child.stdout.on("error",()=>abort(state,lost));
    child.stdout.on("data",chunk=>{
      const pending=state.pending;
      if(!pending || (pending.bytes+=chunk.length)>maxMessage) return abort(state,lost);
      pending.chunks.push(chunk);
      const end=chunk.indexOf(10);
      if(end<0) return;
      try{
        if(end!==chunk.length-1) throw Error();
        const result=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(pending.chunks)));
        const {id,text,error,line,table}=result;
        if(id!==pending.id || typeof text!=="string" || Buffer.byteLength(text)>65536) throw Error();
        if(error!==undefined){
          if(typeof error!=="string" || !error || Buffer.byteLength(error)>2048) throw Error();
          const location=Number.isInteger(line) && line>0 && line<=16001?{line}:{};
          pending.resolve({text,error,...location});
        }else pending.resolve(table===undefined?{text}:{text,table:validateTable(table)});
      }catch{abort(state,lost);}
    });
    return state;
  }

  function abort(state,reason){
    state.pending?.reject(Error(reason));
    if(!state.dead && !state.stopping) state.stopping=terminate(state.child);
  }

  async function run(source,snapshot=null){
    if(session?.dead || session?.stopping) throw Error(lost);
    if(session?.pending) throw Error("Wait for the active Python cell.");
    if(typeof source!=="string" || !source.trim() || source.length>16000 ||
       !source.isWellFormed() || source.includes("\0")) throw Error("Check the Python cell source.");
    const id=++sequence;
    const input=JSON.stringify({id,source,snapshot:snapshot===null?null:validateTable(snapshot)})+"\n";
    if(Buffer.byteLength(input)>maxMessage) throw Error("Python input is too large.");
    const state=session??=start();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>abort(state,"Python exceeded the cell time limit."),timeout);
      function complete(done,value){
        clearTimeout(timer);
        state.pending=null;
        done(value);
      }
      state.pending={id,bytes:0,chunks:[],resolve:value=>complete(resolve,value),reject:e=>complete(reject,e)};
      state.child.stdin.write(input);
    });
  }

  async function stop(){
    const state=session;
    if(!state) return;
    abort(state,lost);
    await state.stopping;
    await state.closed.promise;
    if(session===state) session=null;
  }
  return {run,stop,get active(){return !!session && !session.dead && !session.stopping;}};
}

module.exports={createKernel};
