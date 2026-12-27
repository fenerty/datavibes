import { node } from "./dom.js";
import { axis, category, displayValue, exactValue, svg, ticks } from "./dashboard-chart.js";
import { describeMetric, labelOf } from "./dashboard-presets.js";

function pivot(w,rows,clipped) {
  // Read aggregated pairs, never merge distinct query results with the
  // same display key. Keep a null aggregate separate from an absent pair.
  const matrix=new Map(),columns=new Set();
  for (const [key,col,value] of rows) {
    columns.add(col);
    if (!matrix.has(key)) matrix.set(key,new Map());
    const row=matrix.get(key);
    if (row.has(col)) return node("p","Duplicate display labels. Check the row and column fields in Data & SQL.","dashMessage");
    row.set(col,value);
  }
  const table=node("table"), head=node("thead"), line=node("tr"), body=node("tbody");
  const order=new Intl.Collator("en-US",{numeric:true});
  const shown=[...columns].sort((a,b)=>a===null?1:b===null?-1:order.compare(a,b)).slice(0,20);
  const label=labelOf(w.group)+" × "+labelOf(w.split);
  table.setAttribute("aria-label",label);
  for (const title of [label,...shown.map(category)]) {
    const th=node("th",title);
    th.scope="col";
    line.append(th);
  }
  head.append(line);
  for (const [key,values] of matrix) {
    const tr=node("tr"), row=node("th",category(key));
    row.scope="row";
    tr.append(row);
    for (const col of shown) {
      const cell=node("td",null,"numeric");
      if (values.has(col)) {
        const value=values.get(col);
        cell.textContent=displayValue(value,w.format);
        cell.title=exactValue(value,w.format);
      } else cell.title="No pair in the displayed results";
      tr.append(cell);
    }
    body.append(tr);
  }
  table.append(head,body);
  const box=node("div",null,"dashMatrix"),grid=node("div",null,"grid");
  grid.tabIndex=0;
  grid.append(table);
  const detail=[describeMetric(w)];
  if (clipped) detail.push("First "+rows.length+" pairs");
  if (shown.length<columns.size) detail.push("First "+shown.length+" of "+columns.size+" columns");
  else if (shown.length>1) detail.push(shown.length+" columns");
  if (body.querySelector("td:empty"))
    detail.push(clipped?"Blank cells have no entry in this preview":"Blank cells indicate missing combinations");
  if (rows.some(([,col,value])=>shown.includes(col) && value===null)) detail.push("Dashes indicate null values");
  box.append(grid,node("small",detail.join(" · "),"dashHint"));
  return box;
}

function scale(values) {
  const min=Math.min(...values),max=Math.max(...values);
  const marks=min===max?[min]:ticks(min,max);
  const range=marks.at(-1)-marks[0];
  if (!marks.length || !Number.isFinite(range) || (!range && min!==max)) return;
  return {marks,at:n=>range?(n-marks[0])/range:0.5};
}

function scatter(box,w,rows) {
  const xs=scale(rows.map(r=>Number(r[0]))),ys=scale(rows.map(r=>Number(r[1])));
  if (!xs || !ys) {
    box.replaceChildren(node("p","Values exceed the plot range. Inspect Data & SQL.","dashMessage"));
    return;
  }
  const width=Math.max(164,box.clientWidth), right=width-12, top=12,bottom=174;
  const left=Math.min(width/3,Math.max(...ys.marks.map(n=>axis(n,w.format).length))*7+11);
  const x=n=>left+xs.at(n)*(right-left), y=n=>bottom-ys.at(n)*(bottom-top);
  const chart=svg("svg",{width:"100%",height:212,viewBox:"0 0 "+width+" 212",role:"group","aria-label":w.title});
  for (const n of ys.marks) {
    chart.append(svg("line",{x1:left,y1:y(n),x2:right,y2:y(n),class:n===0?"plotZero":"plotGrid"}),
      svg("text",{x:left-9,y:y(n)+4,"text-anchor":"end"},axis(n,w.format)));
  }
  const every=Math.max(1,Math.ceil(55*(xs.marks.length-1)/(right-left)));
  xs.marks.forEach((n,i)=>{
    if (i%every) return;
    const anchor=!i && xs.marks.length>1?"start":i===xs.marks.length-1 && i?"end":"middle";
    chart.append(svg("text",{x:x(n),y:bottom+25,"text-anchor":anchor},axis(n)));
  });
  const tip=node("div",null,"dashTip");
  tip.hidden=true;
  rows.forEach(([a,b],i)=>{
    const label=w.group+" "+a+" · "+w.measure+" "+exactValue(b,w.format);
    const cx=x(Number(a)),cy=y(Number(b));
    const point=svg("circle",{cx,cy,r:5,tabindex:i===0?0:-1,role:"img","aria-label":label,class:"plotPoint plotDot"});
    point.onpointerenter=point.onfocus=()=>{
      tip.textContent=label;
      tip.hidden=false;
      tip.style.left=Math.max(0,Math.min(width-tip.offsetWidth,cx-tip.offsetWidth/2))+"px";
      tip.style.top=(cy<tip.offsetHeight+10?cy+10:cy-tip.offsetHeight-10)+"px";
    };
    point.onpointerleave=point.onblur=()=>{tip.hidden=true;};
    point.onkeydown=e=>{
      if (e.key==="Escape") tip.hidden=true;
      if (e.key==="ArrowLeft" || e.key==="ArrowRight") {
        e.preventDefault();
        chart.querySelectorAll(".plotPoint")[i+(e.key==="ArrowRight"?1:-1)]?.focus();
      }
    };
    chart.append(point);
  });
  box.replaceChildren(chart,tip);
}

export function renderExtra(w,rows,clipped,plots) {
  if (w.kind==="text") return node("p",w.text,"dashNarrative");
  if (w.kind==="pivot") return pivot(w,rows,clipped);
  const valid=rows.filter(row=>row.every(value=>value!==null && Number.isFinite(Number(value))));
  const group=node("div",null,"dashScatter"),desc=[];
  if (valid.length) group.append(plots.chart(w,valid,null,scatter));
  else group.append(node("p","No plottable values. Inspect Data & SQL.","dashMessage"));
  desc.push("X · "+labelOf(w.group),"Y · "+labelOf(w.measure));
  if (clipped) desc.push("First "+rows.length+" pairs");
  if (valid.length!==rows.length) desc.push((rows.length-valid.length)+" outside plot range");
  group.append(node("small",desc.join("   /   "),"dashHint"));
  return group;
}
