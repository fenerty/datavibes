import {grid,chart,button,node,measures,select,download} from "./ui.js";
import {delimited,compareValues} from "./result-values.js";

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
  const source=owner?.source;
  let sort=-1,dir=1,shown=rows,anchor,end;
  let measure=series.find(i=>fields[i]===owner?.viz?.field)??series[0];
  let mode=measure!==undefined && owner?.viz?.field===fields[measure]?owner.viz.kind:"Table";
  const modes=series.length?["Table","Bar","Line"]:["Table"];
  const choices=modes.map(label=>button(label,()=>{
    mode=label;save();render();
  }));
  function save(){
    if (!owner || owner.source!==source || (owner.folder!==undefined && owner.sql!==owner.original)) return;
    if (mode==="Table") delete owner.viz;
    else owner.viz={kind:mode,field:fields[measure]};
    changed?.();
  }
  const copy=button("Copy",async()=>{
    const line=anchor?[Math.min(anchor[0],end[0]),Math.max(anchor[0],end[0])]:[0,shown.length-1];
    const col=anchor?[Math.min(anchor[1],end[1]),Math.max(anchor[1],end[1])]:[0,fields.length-1];
    const text=delimited(shown.slice(line[0],line[1]+1).map(row=>row.slice(col[0],col[1]+1)),"\t");
    try {await navigator.clipboard.writeText(text); metrics.textContent=anchor?"Selection copied":"Rows copied";}
    catch {metrics.textContent="Clipboard unavailable. Use CSV.";}
  });
  copy.title="Copy rows or select a cell, then Shift-click a second cell to copy a range";
  const csv=button("CSV",()=>download(new Blob([delimited([fields,...shown])],{type:"text/csv;charset=utf-8"}),"preview.csv"));
  csv.title="Download visible preview rows with headers";
  tools.append(...(choices.length>1 && !options.pipeline?choices:[]),search,columns,copy,csv,metrics);
  box.append(tools,body);
  function choose(cell,extend) {
    const pos=[cell.parentNode.sectionRowIndex,cell.cellIndex];
    if (!extend || !anchor) anchor=pos;
    end=pos;
    let count=0;
    for (const row of cell.closest("tbody").rows) for (const td of row.cells) {
      const inside=[row.sectionRowIndex,td.cellIndex].every((n,i)=>n>=Math.min(anchor[i],end[i]) && n<=Math.max(anchor[i],end[i]));
      td.classList.toggle("picked",inside);
      if (inside) count++;
    }
    metrics.textContent=count+" selected";
    copy.textContent="Copy selection";
  }
  function render(){
    anchor=end=null;copy.textContent="Copy";
    const term=search.value.toLowerCase();
    shown=rows.filter(row=>!term || row.some((x,i)=>(!columns.value || Number(columns.value)===i) && String(x??"NULL").toLowerCase().includes(term)));
    if (sort>=0) shown.sort((a,b)=>dir*compareValues(a[sort],b[sort],types[sort]));
    choices.forEach(choice=>choice.setAttribute("aria-pressed",String(choice.textContent===mode)));
    metrics.textContent=(data.more || data.columnCount?"Preview only · ":"")+shown.length+" / "+rows.length+" rows"+
      (data.columnCount?" · "+fields.length+" of "+data.columnCount+" columns":"");
    if (!term && !data.more && !data.columnCount) metrics.textContent="";
    copy.disabled=!shown.length;
    if (!shown.length) return body.replaceChildren(node("p",rows.length?"No matching rows.":"No rows returned."));
    if (mode!=="Table") {
      const pick=select(series.map(i=>[i,fields[i]]),measure);
      pick.setAttribute("aria-label","Chart measure");
      pick.onchange=()=>{measure=Number(pick.value);save();draw();};
      const label=node("label","Plot by "+fields[0]+" ","measure");
      label.append(pick);
      function draw(){
        const filtered={...data,rows:shown};
        if(mode==="Line") return body.replaceChildren(label,lineChart(filtered,measure));
        const panel=chart(filtered);
        const inner=panel.querySelector("select");
        inner.value=measure;inner.onchange();
        body.replaceChildren(label,panel.lastChild);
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
    tbody.onclick=e=>{if(e.target.tagName==="TD")focusCell(e.target,e.shiftKey);};
    tbody.onkeydown=e=>{
      const td=e.target,r=td.parentNode.sectionRowIndex,c=td.cellIndex;
      if(e.key==="Escape"){render();body.querySelector("td").focus();return;}
      const next={ArrowLeft:[r,c-1],ArrowRight:[r,c+1],ArrowUp:[r-1,c],ArrowDown:[r+1,c]," ":[r,c]}[e.key];
      if (!next) return;
      e.preventDefault();
      const target=tbody.rows[next[0]]?.cells[next[1]];
      if(target)focusCell(target,e.shiftKey);
    };
  }
  search.oninput=columns.onchange=render;
  render();
  return box;
}
