import { $, action, button, dismiss, field, modal, node, select, textbox } from "./ui.js";
import { calculatedMeasures, maxCalculations, readCalculations } from "./dashboard-calculations.js";
import { bindings } from "./dashboard-data.js";
import { dashboardLabel } from "./dashboard-source.js";
import { numeric } from "./dashboard-sql.js";
import { keyOf } from "./project.js";
import { quote } from "./transforms.js";

const numbers=table=>(table.baseColumns || table.columns).filter(([,type])=>numeric(type)).map(([name])=>name);
const term=part=>part.measure?"["+part.measure+"]":part.column?"SUM("+quote(part.column)+")":"…";
function formula(item){
  if(item.kind==="measure") return term(item.left)+(item.op==="ratio"?" ÷ ":" − ")+term(item.right);
  return "If "+quote(item.column)+" < "+(item.threshold || "…")+", “"+(item.below || "…")+"”, otherwise “"+(item.otherwise || "…")+"”";
}

function usage(board,{source,name}){
  const uses=[];
  for(const w of board.widgets) if(w.source===source && w.kind!=="text" &&
    [w.measure,w.secondMeasure,w.group,w.split,w.fixedFilter?.column].includes(name)) uses.push("“"+w.title+"”");
  for(const c of board.calculations) if(c.source===source &&
    (c.left?.measure===name || c.right?.measure===name)) uses.push("“"+c.name+"”");
  const matches=f=>f.source===source && f.column===name;
  if(board.filters.some(f=>bindings(f).some(matches))) uses.push("a dashboard filter");
  if(board.exportSettings?.filters.some(matches)) uses.push("a saved export filter");
  return uses;
}

function exportReview(){
  const message=node("p",null,"warning"),label=node("label",null,"calcConsent"),input=node("input");
  message.id="calcWarning";
  input.type="checkbox";
  input.setAttribute("aria-describedby",message.id);
  label.append(input,"Clear saved export settings");
  return {message,label,input,ready(text,reset=false){
    if(reset || message.textContent!==(text || "")) input.checked=false;
    message.textContent=text || "";
    message.hidden=label.hidden=!text;
    return !text || input.checked;
  }};
}

// Edit a copy until the caller has validated the entire dashboard, including
// saved filters and any visualizations on other pages.
export function editCalculations(board,tables,apply,warning,preferred){
  const items=board.calculations || [];
  const initial=tables.find(t=>keyOf(t)===preferred && numbers(t).length) ||
    tables.find(t=>keyOf(t)===board.source && numbers(t).length) || tables.find(t=>numbers(t).length);
  if(!initial){
    modal("Calculations",node("p","Choose a table or view with a numeric column, or add one in a dashboard dataset."));
    action("Close",dismiss).focus();
    return;
  }
  function list(focus){
    const box=node("div",null,"dashForm calcList");
    const rows=items.map((item,index)=>{
      const row=button("",()=>edit(item));
      const source=dashboardLabel(item.source);
      const description=node("span",(item.kind==="measure"?"Measure":"Dimension")+" · "+source);
      description.id="calcDescription"+index;
      row.setAttribute("aria-label","Edit "+item.name);
      row.setAttribute("aria-describedby",description.id);
      row.append(node("strong",item.name),description,node("code",formula(item)),node("span","Edit","calcLink"));
      return row;
    });
    box.append(node("small",items.length+" of "+maxCalculations+" calculations in this dashboard"),...rows);
    modal("Calculations",box);
    action("Close",dismiss);
    const add=action("Add calculation",()=>edit(),"accent");
    add.disabled=items.length===maxCalculations;
    (rows[items.indexOf(focus)] || (add.disabled?rows[0]:add)).focus();
  }
  function edit(old){
    const uses=old?usage(board,old):[];
    const notice=item=>typeof warning==="function"?warning(old,item):warning;
    const box=node("div",null,"dashForm calcEdit");
    const controls=node("div",null,"calcFields");
    const name=textbox(old?.name || "");
    name.removeAttribute("maxlength");
    const source=select(tables.map(t=>[keyOf(t),dashboardLabel(keyOf(t))]),old?.source || keyOf(initial));
    const kind=select([["measure","Measure"],["dimension","Dimension"]],old?.kind);
    name.readOnly=source.disabled=kind.disabled=!!uses.length;
    const op=select([["ratio","Ratio"],["difference","Difference"]],old?.op);
    const left=select([]),right=select([]),column=select([]);
    const threshold=textbox(old?.threshold || ""),below=textbox(old?.below ?? "Low"),otherwise=textbox(old?.otherwise ?? "High");
    threshold.placeholder="e.g. 100";
    below.maxLength=otherwise.maxLength=120;
    function add(title,control,id,wide=false){
      control.id="calc"+id;
      const label=field(title,control);
      if(wide) label.classList.add("calcWide");
      controls.append(label);
      return label;
    }
    add("Calculation name",name,"Name");
    add("Data source",source,"Source");
    add("Type",kind,"Kind");
    const measureFields=[add("Operation",op,"Op"),add("Left operand",left,"Left"),add("Right operand",right,"Right")];
    const dimensionFields=[add("Column",column,"Column"),add("Threshold",threshold,"Threshold",true),
      add("Below",below,"Below"),add("At or above",otherwise,"Otherwise")];
    const hint=node("small");
    const preview=node("code");
    preview.id="calcPreview";
    preview.setAttribute("role","status");
    const panel=node("div",null,"calcFormula");
    panel.append(node("strong","Formula"),preview,hint);
    box.append(controls,panel);
    if(uses.length) box.append(node("small","Used by "+uses[0]+(uses.length>1?" and "+(uses.length-1)+" more":"")+
      ". Update those references before renaming, moving or removing this calculation."));
    const review=exportReview();
    box.append(review.message);

    const table=()=>tables.find(t=>keyOf(t)===source.value);
    const operand=s=>s.value.startsWith("measure:")?{measure:s.value.slice(8)}:{column:s.value.slice(7)};
    function draft(){
      const base={name:name.value.trim().toLowerCase(),source:source.value,kind:kind.value};
      return kind.value==="measure"?{...base,op:op.value,left:operand(left),right:operand(right)}:
        {...base,column:column.value,threshold:threshold.value.trim(),below:below.value.trim(),otherwise:otherwise.value.trim()};
    }
    let save;
    function update(reset=false){
      $("error").hidden=true;
      controls.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
      const measure=kind.value==="measure";
      for(const label of measureFields) label.hidden=!measure;
      for(const label of dimensionFields) label.hidden=measure;
      name.placeholder=measure?"e.g. profit_margin":"e.g. order_size";
      const text=column.value?formula(draft()):"Choose a source with a numeric column.";
      if(preview.textContent!==text) preview.textContent=text;
      hint.textContent=!column.value?"":measure?
        "Each group uses rows with all inputs present. Missing totals or division by zero return NULL.":
        "Missing values stay NULL. Use this field to group or filter visualizations.";
      save.disabled=!review.ready(notice(draft()),reset) || !column.value;
      for(const s of [source,left,right,column]) s.title=s.selectedOptions[0]?.text || "";
    }
    function options(){
      const current=table(),fields=numbers(current);
      const measures=calculatedMeasures(current).filter(c=>c.name!==old?.name || c.source!==old?.source);
      const choices=[...fields.map(n=>["column:"+n,"Sum of "+n]),...measures.map(m=>["measure:"+m.name,"Measure · "+m.name])];
      column.replaceChildren(...fields.map(n=>new Option(n,n)));
      if(old?.source===source.value && old.column) column.value=old.column;
      for(const s of [left,right]){
        s.replaceChildren(...choices.map(([key,title])=>new Option(title,key)));
        const part=old?.source===source.value && (s===left?old.left:old.right);
        if(part) s.value=part.measure?"measure:"+part.measure:"column:"+part.column;
        else if(s===right && choices.length>1) s.selectedIndex=1;
      }
      update(true);
    }
    source.onchange=options;
    kind.onchange=()=>update(true);
    controls.oninput=review.input.onchange=()=>update();
    controls.onkeydown=e=>{
      if(e.key==="Enter" && !e.isComposing && e.target.tagName==="INPUT"){
        e.preventDefault();
        save.click();
      }
    };
    const cancel=()=>items.length?list(old):dismiss();
    function remove(){
      const confirmation=exportReview();
      modal("Remove calculation?",node("p","Remove “"+old.name+"” from "+dashboardLabel(old.source)+" in this dashboard?"),
        confirmation.message);
      $("actions").append(confirmation.label);
      action("Cancel",show).focus();
      const commit=action("Remove",()=>apply(items.length===1?undefined:items.filter(c=>c!==old),old),"remove");
      confirmation.input.onchange=()=>{commit.disabled=!confirmation.ready(notice());};
      confirmation.input.onchange();
    }
    function show(){
      modal(old?"Edit calculation":"Add calculation",box);
      $("actions").prepend($("error"),review.label);
      if(old) action("Remove",remove,"remove").disabled=!!uses.length;
      action("Cancel",cancel);
      save=action(old?"Save":"Add",async()=>{
        const item=draft();
        if(!review.ready(notice(item))) return;
        const edits=old?items.map(c=>c===old?item:c):[...items,item];
        const duplicate=(table().baseColumns || table().columns).some(([field])=>field.toLowerCase()===item.name);
        let next;
        try{
          if(duplicate) throw Error("Choose a name that differs from the source columns.");
          next=readCalculations(edits);
        }catch(e){
          let target;
          if(!/^[a-z_][a-z0-9_]{0,62}$/.test(item.name) || duplicate ||
              items.some(c=>c!==old && c.source===item.source && c.name===item.name)) target=name;
          else if(item.kind==="dimension"){
            if(!item.below) target=below;
            else if(!item.otherwise || item.below===item.otherwise) target=otherwise;
            else target=threshold;
          }
          if(target){
            target.setAttribute("aria-invalid","true");
            target.focus();
          }
          throw e;
        }
        const changed=next[edits.indexOf(item)];
        if(old && JSON.stringify(next)===JSON.stringify(readCalculations(items))) return cancel();
        await apply(next,old,changed);
      },"accent");
      update(true);
      (uses.length?kind.value==="dimension"?column:op:name).focus();
    }
    show();
    options();
  }
  if(items.length) list(); else edit();
}
