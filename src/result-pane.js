import {notebookCharts} from "./notebook-charts.js";
import {grid,chart,button,node,measures,select,download} from "./ui.js";
import {delimited,compareValues,summarize} from "./result-values.js";
import {previewFilters} from "./result-filters.js";

function lineChart(data,index) {
  const {rows,fields}=data;
  const graph=node("div",null,"previewLine");
  const values=rows.map(r=>r[index]===null?NaN:Number(r[index]));
  const points=values.filter(Number.isFinite);
  if (!points.length) return node("p","No numeric values in these rows.");
  const low=Math.min(...points),high=Math.max(...points);
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 600 156");
  svg.setAttribute("role","img");
  svg.setAttribute("aria-label",fields[index]+" by "+fields[0]+", "+low+" to "+high+" in table order");
  let path="",move=true;
  values.forEach((v,i)=>{
    if(!Number.isFinite(v)){move=true;return;}
    const x=8+584*i/Math.max(1,rows.length-1),y=high===low?78:148-140*(v-low)/(high-low);
    path+=(move?"M":"L")+x+" "+y;
    move=false;
    const dot=document.createElementNS(svg.namespaceURI,"circle");
    dot.setAttribute("cx",x);dot.setAttribute("cy",y);dot.setAttribute("r","3");
    const label=document.createElementNS(svg.namespaceURI,"title");
    label.textContent=(rows[i][0]??"NULL")+" · "+rows[i][index];
    dot.append(label);svg.append(dot);
  });
  const stroke=document.createElementNS(svg.namespaceURI,"path");
  stroke.setAttribute("d",path);
  svg.prepend(stroke);
  graph.append(node("small",fields[index]+" · "+low+" – "+high),svg,
    node("small",(rows[0][0]??"NULL")+" → "+(rows.at(-1)[0]??"NULL")+" · "+fields[0]+" in table order"));
  return graph;
}

export function resultPane(data,owner,changed,options={}) {
  const {fields,types,rows}=data;
  const box=node("div",null,"previewPane"), tools=node("div",null,"previewTools"), body=node("div");
  const metrics=node("span"),search=node("input");
  metrics.setAttribute("role","status");
  search.type="search";search.placeholder="Search rows";search.setAttribute("aria-label","Search preview");
  const columns=select([["","All columns"],...fields.map((name,i)=>[String(i),name])]);
  columns.setAttribute("aria-label","Filter column");
  const series=measures(data);
  const source=owner?.source,sql=owner?.sql;
  const editable=()=>!options.previous?.() && owner && owner.source===source && owner.sql===sql &&
    (owner.folder===undefined || owner.sql===owner.original && owner.querySchema===owner.originalQuerySchema);
  const unique=i=>fields.indexOf(fields[i])===fields.lastIndexOf(fields[i]);
  // A restored stale notebook preview may display its saved tabs. The
  // existing editable guard still prevents changing their definitions.
  const saved=options.saveChart || editable()?owner.viz:null;
  const tabs=options.saveChart?notebookCharts({fields,series,unique,saved,body,editable,commit:options.saveChart,render}):null;
  if (tabs) options.onDispose(tabs.dispose);
  const restored=series.find(i=>saved?.field===fields[i] && unique(i));
  let sort=-1,dir=1,shown=rows,anchor,end;
  let measure=restored??series[0];
  let mode=restored!==undefined && !saved.table?saved.kind:"Table";
  const modes=series.length?["Table","Bar","Line"]:["Table"];
  const choices=tabs?[]:modes.map(label=>button(label,()=>{
    if (mode===label) return;
    mode=label;save();render();
  }));
  function save(){
    if (options.previous?.()) return;
    if (!editable()){
      // Keep the working preview separate from the last saved query.
      if(owner && owner.sql===sql && options.addChart){
        if(mode==="Table"){
          if(data.workingChart) data.workingChart.table=true;
        }else data.workingChart=unique(measure)?{kind:mode,field:fields[measure]}:undefined;
      }
      return;
    }
    if (mode==="Table") {
      if (!owner.viz || owner.viz.table) return;
      owner.viz={...owner.viz,table:true};
    } else {
      if (!unique(measure)) return;
      owner.viz={kind:mode,field:fields[measure]};
    }
    changed?.(true);
  }
  const remove=button("Remove chart",()=>{
    if(!editable()) return;
    delete owner.viz;
    mode="Table";measure=series[0];
    changed?.(true);render();
    (choices[0].isConnected?choices[0]:search).focus();
  },"linkAction");
  const notice=node("div",null,"chartNotice");
  const resume=options.resume;
  if (resume) {
    search.value=resume.term;
    columns.value=resume.column;
    ({sort,dir,mode,measure}=resume);
  }
  const filters=previewFilters(data,render,resume?.rules);
  const footer=node("div",null,"selectionStatus"),stats=node("span"),message=node("span");
  footer.setAttribute("role","status");
  let extending=false;
  const extend=button("Extend selection",()=>{
    extending=!extending;
    extend.setAttribute("aria-pressed",String(extending));
    extend.textContent=extending?"Tap last cell":"Extend selection";
    message.textContent="";
  });
  footer.append(stats,extend,message);
  let revision=0;
  const copy=button("Copy",async()=>{
    const current=revision,selected=!!anchor;
    const line=anchor?[Math.min(anchor[0],end[0]),Math.max(anchor[0],end[0])]:[0,shown.length-1];
    const col=anchor?[Math.min(anchor[1],end[1]),Math.max(anchor[1],end[1])]:[0,fields.length-1];
    const text=delimited(shown.slice(line[0],line[1]+1).map(row=>row.slice(col[0],col[1]+1)),"\t");
    try {await navigator.clipboard.writeText(text); if(current===revision) message.textContent=selected?"Selection copied":"Rows copied";}
    catch {if(current===revision) message.textContent="Clipboard unavailable. Use CSV.";}
  });
  copy.title="Copy preview rows or select a cell, then Shift-click a second cell to copy a range";
  const csv=button("CSV",()=>download(new Blob([delimited([fields,...shown])],{type:"text/csv;charset=utf-8"}),"preview.csv"));
  csv.title="Download visible preview rows with headers";
  copy.classList.add("previewExport");csv.classList.add("previewExport");
  tools.append(...(choices.length>1 && !options.pipeline?choices:[]),search,columns,filters.toggle,copy);
  if (options.fullExport) {
    const downloads=node("div",null,"previewDownloads previewExport");
    downloads.setAttribute("role","group");
    downloads.setAttribute("aria-label","Download results");
    options.fullExport.textContent="Parquet · All rows";
    options.fullExport.title="Rerun the executed SQL with all rows and columns. Preview filters and sorting do not apply.";
    downloads.append(csv,options.fullExport);
    tools.append(downloads);
  } else tools.append(csv);
  tools.append(metrics);
  if (tabs) box.append(tabs.bar);
  box.append(tools,filters.bar,notice,body,footer);
  function resetStatus(){
    revision++;
    extend.hidden=!anchor;
    extending=false;
    extend.textContent="Extend selection";
    extend.setAttribute("aria-pressed","false");
    stats.textContent=message.textContent="";
    copy.textContent=anchor?"Copy selection":"Copy";
  }
  function choose(cell,extend,restore=false) {
    const pos=[cell.parentNode.sectionRowIndex,cell.cellIndex];
    if (!extend || !anchor) anchor=pos;
    end=pos;
    resetStatus();
    for (const row of cell.closest("tbody").rows) for (const td of row.cells) {
      const inside=[row.sectionRowIndex,td.cellIndex].every((n,i)=>n>=Math.min(anchor[i],end[i]) && n<=Math.max(anchor[i],end[i]));
      td.classList.toggle("picked",inside);
    }
    stats.textContent=summarize(shown,types,Math.min(anchor[0],end[0]),Math.max(anchor[0],end[0]),
      Math.min(anchor[1],end[1]),Math.max(anchor[1],end[1]));
    box.style.setProperty("--summary-height",footer.offsetHeight+"px");
    if(!restore && cell.getBoundingClientRect().bottom>footer.getBoundingClientRect().top)
      cell.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  function render(){
    anchor=end=null;resetStatus();
    const term=search.value.toLowerCase();
    shown=rows.filter(row=>filters.matches(row) && (!term || row.some((x,i)=>(!columns.value || Number(columns.value)===i) && String(x??"NULL").toLowerCase().includes(term))));
    if (sort>=0) shown.sort((a,b)=>dir*compareValues(a[sort],b[sort],types[sort]));
    const tab=tabs?.selected();
    if (tab) ({mode,measure}=tab);
    const chartDef=!tab && editable()?owner.viz:null;
    const available=chartDef && series.some(i=>fields[i]===chartDef.field && unique(i));
    choices.forEach(choice=>{
      choice.setAttribute("aria-pressed",String(choice.textContent===mode));
      if(mode==="Table" && available && choice.textContent===chartDef.kind){
        choice.title="Saved chart · "+chartDef.field;
        choice.setAttribute("aria-description",choice.title);
      }else{
        choice.removeAttribute("aria-description");
        choice.removeAttribute("title");
      }
    });
    notice.replaceChildren();
    if (tab?.missing)
      notice.append(node("span","Showing the table. This chart needs “"+tab.missing.dimension+"” first and a unique numeric “"+tab.missing.field+"” column with values."));
    else if(mode==="Table" && chartDef && !available)
      notice.append(node("span","Showing the table. The saved measure “"+chartDef.field+"” needs a unique numeric column with values."),remove);
    else if(editable() && mode!=="Table" && !unique(measure))
      notice.append(node("span","Temporary chart. Give the measure a unique column name to save it."));
    const width=data.columnCount || data.allColumns?.length;
    if (options.fullExport) {
      const filtered=term || filters.snapshot().length;
      const total=rows.length+(rows.length===1?" row":" rows");
      const scope=[];
      if (filtered) scope.push(shown.length+(shown.length===1?" match":" matches")+" in "+(data.more?"first ":"")+total);
      if (data.more) scope.push("More rows available");
      if (width>fields.length) scope.push(fields.length+" of "+width+" columns");
      metrics.textContent=scope.join(" · ");
      csv.textContent="CSV · "+shown.length+(shown.length===1?" row":" rows");
      csv.disabled=!shown.length;
    } else {
      metrics.textContent="Preview · "+shown.length+" / "+rows.length+" rows"+(data.more?" (first "+rows.length+")":"")+
        (width>fields.length?" · "+fields.length+" of "+width+" columns":"");
    }
    copy.disabled=!shown.length;
    if (!shown.length) return body.replaceChildren(node("p",rows.length?"No matching rows.":"No rows returned."));
    if (mode!=="Table") {
      const pick=select(series.map(i=>[i,fields[i]]),measure);
      pick.setAttribute("aria-label","Chart measure");
      pick.onchange=()=>{
        measure=Number(pick.value);save();render();
        body.querySelector("select")?.focus();
      };
      const label=node("label","Plot by "+fields[0]+" ","measure");
      label.append(pick);
      const controls=node("div",null,"chartControls");
      if (tab) controls.append(node("small",fields[measure]+" by "+fields[0]));
      else controls.append(label);
      if(options.addChart && !options.pipeline)
        controls.append(button("Add to dashboard",()=>options.addChart(mode,fields[measure])));
      if(chartDef && available) controls.append(remove);
      function draw(){
        const filtered={...data,rows:shown};
        if(mode==="Line") return body.replaceChildren(controls,lineChart(filtered,measure));
        if(!measures(filtered).includes(measure))
          return body.replaceChildren(controls,node("p","No numeric values in these rows."));
        const panel=chart(filtered);
        const inner=panel.querySelector("select");
        inner.value=measure;inner.onchange();
        body.replaceChildren(controls,panel.lastChild);
      }
      draw();return;
    }
    const view=grid(fields,shown,types);
    body.replaceChildren(view);
    for (const [i,th] of view.querySelectorAll("th").entries()){
      const trigger=button(fields[i],()=>{
        dir=sort===i?-dir:1; sort=i;render();
        body.querySelectorAll("th button")[i].focus();
      });
      trigger.title="Sort by "+fields[i];
      th.replaceChildren(trigger);
      if(sort===i) th.setAttribute("aria-sort",dir>0?"ascending":"descending");
    }
    const tbody=view.querySelector("tbody");
    for(const tr of tbody.rows) {
      if(options.statuses) tr.classList.add(shown[tr.sectionRowIndex][0]==="accepted"?"accepted":"flagged");
    }
    tbody.rows[0].cells[0].tabIndex=0;
    function focusCell(td,extend){
      tbody.querySelector('[tabindex="0"]').tabIndex=-1;
      td.tabIndex=0;td.focus();choose(td,extend);
    }
    tbody.onclick=e=>{if(e.target.tagName==="TD")focusCell(e.target,e.shiftKey || extending);};
    tbody.onkeydown=e=>{
      const td=e.target,r=td.parentNode.sectionRowIndex,c=td.cellIndex;
      if(e.key==="Escape"){render();body.querySelector("td").focus();return;}
      const next={ArrowLeft:[r,c-1],ArrowRight:[r,c+1],ArrowUp:[r-1,c],ArrowDown:[r+1,c]," ":[r,c]}[e.key];
      if (!next) return;
      e.preventDefault();
      const target=tbody.rows[next[0]]?.cells[next[1]];
      if(target){
        if(e.shiftKey && !anchor) anchor=[r,c];
        focusCell(target,e.shiftKey || extending);
      }
    };
  }
  search.oninput=columns.onchange=render;
  render();
  // Store values only. Reapply selection and scroll after layout without
  // stealing keyboard focus from the newly activated query.
  if (options.controls) {
    const viewport=()=>body.querySelector(".grid,.bars");
    options.controls.read=()=>{
      const el=viewport();
      return {sort,dir,mode,measure,anchor,end,term:search.value,column:columns.value,
        rules:filters.snapshot(),left:el?.scrollLeft,top:el?.scrollTop};
    };
    options.controls.restore=()=>{
      const el=viewport();
      if (!el || !resume) return;
      if (resume.end) {
        const [r,c]=resume.end,cell=el.querySelector("tbody")?.rows[r]?.cells[c];
        if (cell) {
          el.querySelector("td").tabIndex=-1;
          cell.tabIndex=0;
          anchor=resume.anchor;
          choose(cell,true,true);
        }
      }
      el.scrollLeft=resume.left;
      el.scrollTop=resume.top;
    };
  }
  return box;
}
