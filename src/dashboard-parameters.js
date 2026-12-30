import {$,action,button,dismiss,modal,node} from "./ui.js";
import {parameterBar} from "./parameter-bar.js";
import {datasetBindings} from "./dashboard-data.js";

// An editor draft can carry incomplete defaults, never a reference to the
// saved definition. Only the checked preview can advance to Apply changes.
export function datasetInputs(current,editor,edited){
  const box=node("div",null,"dvDefaults"),fields=node("div",null,"dashRow");
  fields.id="datasetParameters";
  const toggle=node("input");
  toggle.type="checkbox";
  toggle.checked=current.bind ?? true;
  const label=node("label");
  label.append(toggle,node("span","Bind named parameters"));
  const note=node("small","Applying this dataset saves these defaults in plain text in the project. Use the canvas to try temporary values.");
  box.append(label,fields,note);
  const bar=parameterBar(fields,edited,{initial:current.defaults});
  const insert=button("+ Parameter",()=>bar.insert(editor,{savedDefault:true}),"linkAction");
  toggle.onchange=edited;
  function sync(){
    bar.show(current);
    box.hidden=!current.parameters;
    insert.disabled=!toggle.checked && !box.hidden;
    if(box.hidden) toggle.checked=true;
    fields.hidden=note.hidden=!toggle.checked || box.hidden;
    current.bind=toggle.checked;
    current.defaults=bar.inputs();
  }
  sync();
  return {box,insert,sync,bind:()=>!fields.hidden?bar.bind(current.sql):undefined};
}

const definition=({name,type,value:initial})=>({name,type,initial});
export const savedParameters=items=>items.map(definition);

// Session input belongs to this definition only. Replacing a dataset cannot
// transfer a previous value to a different definition with the same name.
export function dashboardParameters(){
  const overrides=new WeakMap();
  const effective=d=>overrides.get(d) || d;
  const active=board=>board.datasets?.some(d=>overrides.has(d));
  function control(d,qualify,refresh){
    const source=effective(d);
    const bindings=datasetBindings(source);
    const {name,type,value}=bindings[0];
    const first=type==="dateRange"?value.min+" – "+value.max:value;
    const title=bindings.length===1?":"+name:bindings.length+" parameters";
    const label=bindings.length===1?first:"View values";
    const wrap=node("div",null,"dashChoice dvParameter");
    const description=d.name+" · "+title;
    const caption=node("span",qualify?description:title);
    const pick=button(label,()=>{
      const fields=node("div",null,"dashRow");
      fields.id="canvasParameters";
      const bar=parameterBar(fields,()=>{$("error").hidden=true;},{initial:bindings,fixedTypes:true});
      bar.show({sql:d.sql,parameters:bindings});
      const note=node("p","Temporary values update every visualization using this dataset. Project files and jobs keep the saved defaults. Reset before exporting.");
      modal("Parameters · "+d.name,fields,note);
      if(overrides.has(d)) action("Reset to defaults",()=>{
        overrides.delete(d);
        dismiss();refresh();
      });
      action("Cancel",dismiss);
      action("Apply",()=>{
        const parameters=savedParameters(bar.bind(d.sql));
        if(JSON.stringify(parameters)===JSON.stringify(d.parameters)) overrides.delete(d);
        else overrides.set(d,{...d,parameters});
        dismiss();refresh();
      },"accent");
      fields.querySelector("input").focus();
    },"dvPickerButton");
    pick.setAttribute("aria-label","Parameters for "+d.name);
    pick.setAttribute("aria-haspopup","dialog");
    pick.title=description+" · "+label;
    pick.setAttribute("aria-description",pick.title+(overrides.has(d)?" · Temporary":" · Saved defaults"));
    caption.title=description;
    wrap.append(caption,pick);
    if(overrides.has(d)){
      wrap.classList.add("dvChanged");
      caption.append(node("small","Temporary"));
    }
    return wrap;
  }
  function reset(board){
    for(const d of board.datasets || []) overrides.delete(d);
  }
  return {effective,active,control,reset};
}
