import {$,node,modal,action,dialogSignal,dismiss,select,field,problem,download,button} from "./ui.js";

const help=()=>node("p","In a trusted local checkout with Node and the browser dependencies installed, build the app and launch a dedicated notebook window. Choose an absolute path to your own Python interpreter.");
const warning=()=>node("p","Python runs with your file and network permissions. Review all code before running it. Stop cannot undo side effects.","warning");
const note=text=>node("p",text,"versionNote");
const code=text=>node("pre",text,"readout pythonSource");
export const rowCount=t=>t.rows.length.toLocaleString()+(t.rows.length===1?" row":" rows");
const summary=t=>rowCount(t)+" · "+t.fields.length+(t.fields.length===1?" column":" columns");
function setup(){
  modal("Run Python locally",note("You can edit and save Python here. To run it, save your entire workspace and reopen it in a local Python window."),help(),
    code('node cli/datavibes.cjs notebook --trust --python "PATH_TO_PYTHON"'),
    warning(),note("The local window opens with the Cycling example. Use Project → Open project to continue your work."));
  action("Close",dismiss);
}

export function notebookPython({runBatch,clear,stale,getBook,view,forgetTable}){
  const native=window.localNotebook;
  const control=$("nbPython");
  const ids=new WeakMap();
  function id(o){
    if(!ids.has(o)) ids.set(o,crypto.randomUUID());
    return ids.get(o);
  }
  let session=native && crypto.randomUUID(),started=false,order=0,transfer,source,table,resetting,bound;
  let language=native?"python":"sql";
  const active=()=>native || getBook()?.cells.some(c=>c.type==="python");
  function update(running=false){
    control.hidden=!active();
    $("nbEngine").hidden=!control.hidden;
    control.disabled=running;
    control.textContent=native?(started?"Python · Ready":"Python · Start on run"):"Python · Setup";
    control.classList.toggle("connected",started);
    control.title=native?"Python session · "+native.interpreter:"Run Python in a local window";
  }
  function reset(){
    session=native && crypto.randomUUID();
    started=false;
    bound=transfer=table=source=null;
    order=0;
    if(native) resetting=native.reset().catch(()=>false);
    update();
  }
  const snapshot=()=>bound?.dirty?"The SQL input changed. Choose ⋯ → Run for Python again or restart Python.":
    bound?"Last sent to sql_rows · "+bound.summary+". Running SQL normally does not update these rows.":"No SQL rows sent yet.";
  function published(){
    const block=node("div");
    block.append(note("Call publish(rows) with a list of dictionaries, then query python.result in this notebook."));
    if(table){
      const save=button("Download Parquet",async()=>{
        const signal=dialogSignal(),value=table;
        save.disabled=true;
        try{
          const {bytes}=await runBatch((_request,_closed,engine)=>
            engine.request({op:"notebookParquet",table:value}),"Preparing Parquet…");
          if(!signal.aborted && value===table) download(bytes,"python-result.parquet");
        }catch(error){if(!signal.aborted) problem(error);}
        finally{save.disabled=false;}
      });
      block.append(node("p","python.result · "+summary(table)),save,
        note("Download the whole table. Save the workspace before importing the file as a table."));
    }
    return block;
  }
  control.onclick=()=>{
    if(!native) return setup();
    const choice=select([["sql","SQL"],["python","Python"]],language);
    choice.onchange=()=>{language=choice.value;};
    modal("Notebook session",node("h3",started?"Python is running":"Python starts on your first confirmed run"),
      code(native.interpreter),field("Default language for new code cells",choice),
      note("SQL runs in DuckDB-Wasm. In a SQL cell, choose ⋯ → Run for Python to prepare sql_rows for the next Python run. Each row is a dictionary."),
      note(transfer?"Waiting for Python · "+summary(transfer):snapshot()),
      published(),
      note("Restart, Stop, switching notebooks and data refresh clear Python variables and shared tables. Clear outputs keeps variables."),
      warning());
    action("Clear outputs",()=>{clear();dismiss();});
    action("Restart Python",()=>{reset();stale();dismiss();});
    action("Done",dismiss,"accent");
  };
  async function authorize(cells){
    if(!native){setup();return;}
    if(!transfer && bound?.dirty){
      modal("Refresh the SQL input",node("p",snapshot()),note("Run all leaves sql_rows unchanged. Restarting clears all Python variables and the published table."));
      action("Restart Python",()=>{reset();stale();dismiss();});
      action("Back to notebook",dismiss,"accent");
      return;
    }
    const book=getBook(),key=session;
    const plan={book:key,cells:cells.map(c=>({id:id(c),source:c.source})),snapshot:transfer};
    const sources=plan.cells.map(c=>code(c.source));
    const output=node("div",null,"pythonReview");
    cells.forEach((cell,i)=>output.append(node("strong","Cell "+(book.cells.indexOf(cell)+1)+" · Python"),sources[i]));
    const detail=transfer?note("Send to sql_rows · "+summary(transfer)+" · "+transfer.fields.join(", ")+(table?". This clears the previous python.result.":"")):
      note(bound?snapshot()+" Use ⋯ → Run for Python to replace them.":started?"The existing Python variables remain available.":"This starts a new Python session.");
    modal("Review Python",node("h3",book.name),note(native.interpreter),warning(),detail,output);
    const signal=dialogSignal();
    const cancel=action("Cancel",dismiss);
    const confirm=action(cells.length===1?"Run Python":"Run "+cells.length+" Python cells",()=>{},"accent");
    confirm.id="confirmPython";
    confirm.disabled=true;
    cancel.focus({preventScroll:true});
    try {
      await resetting;
      if(signal.aborted || key!==session) return;
      const grant=await native.review(plan,confirm,sources,signal);
      if(!grant) return;
      if(signal.aborted || key!==session || book!==getBook() ||
        cells.some((cell,i)=>cell.type!=="python" || !book.cells.includes(cell) ||
          plan.cells[i].source!==cell.source || view(cell).input.value!==cell.source)){
        grant.finish();
        throw Error("The notebook changed. Review it again.");
      }
      dismiss();
      return {...grant,key};
    }catch(error){
      if(!signal.aborted) problem(error);
    }
  }
  async function execute(cell,grant,engine){
    if(grant.key!==session) throw Error("Stopped.");
    const result=await grant.run(id(cell));
    if(grant.key!==session) throw Error("Stopped.");
    if(!result || result.lost){
      reset();
      stale();
      throw Error(result?.error || "Python review expired. Review your cells again.");
    }
    started=true;
    order++;
    if(transfer){
      // A new input is a new calculation, even if this first cell only
      // prints or fails. Never pair it with a prior publication.
      if(table) forgetTable();
      table=null;
      bound={id:id(source),summary:summary(transfer)};
    }
    transfer=source=null;
    if(result.error){
      const error=Error([result.text,result.error].filter(Boolean).join("\n"));
      const line=result.line;
      if(Number.isInteger(line) && line>=1){
        const lines=cell.source.split("\n");
        const start=lines.slice(0,line-1).join("\n").length+(line>1?1:0);
        if(line<=lines.length) error.location={line,start,end:start+lines[line-1].length};
      }
      throw error;
    }
    if(result.table){
      await engine.request({op:"validateNotebookTable",table:result.table});
      if(grant.key!==session) throw Error("Stopped.");
      table=result.table;
    }
    return {...result,order};
  }
  async function sql(engine,cell,parameters,capture){
    const key=session;
    if(!capture && !table) return engine.request({op:"run",sql:cell.source,parameters,interactive:true});
    if(capture) transfer=null;
    const data=await engine.request({op:"notebook",sql:cell.source,parameters,table:table??undefined,capture});
    if(key!==session) throw Error("Stopped.");
    if(capture){
      source=cell;
      transfer=data.snapshot;
      delete data.snapshot;
    }
    return data;
  }
  function edited(cell){
    if(cell===source) transfer=source=null;
    if(bound && ids.get(cell)===bound.id && !bound.dirty){
      bound.dirty=true;
      // The old result may have depended on this input. Keep its preview
      // labelled stale but don't offer it to new SQL reads or downloads.
      table=null;
      stale();
    }
  }
  return {update,reset,authorize,execute,sql,edited,get hasTable(){return !!table;},get language(){return language;},get transfer(){return transfer;}};
}
