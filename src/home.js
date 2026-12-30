import { $, button, node } from "./dom.js";

// Home covers the work surface without changing its panel, saved tab layout,
// query selection or running a preview when the user returns.
export function homePage({objects,form,query,settings,example}) {
  const panel=$("homePanel"), workbench=panel.parentElement;
  const icon=type=>$(({Query:"newQuery",Notebook:"notebook",Dashboard:"dashboards",Job:"jobsNav",Pipeline:"pipeline",Folder:"workspaceNav"})[type])
    .querySelector("svg").cloneNode(true);
  let scope="Recents", back, previous, scroll;
  workbench.addEventListener("focusin",event=>{
    if (!event.target.closest("nav,#homePanel")) back=event.target;
  });
  const visible=()=>!panel.hidden;

  function leave() {
    if (!visible()) return;
    panel.hidden=true;
    $("import").classList.remove("home-command","accent");
    $("about").before($("import"));
    workbench.classList.remove("at-home");
    // Enter new work at the top, even after scrolling to a phone's examples.
    // Back to workspace restores the prior scroll and focus in resume().
    window.scrollTo(0,0);
    $("homeNav").setAttribute("aria-pressed","false");
    previous?.setAttribute("aria-pressed","true");
    $("homeItems").replaceChildren();
    $("recentList").replaceChildren();
  }
  function resume() {
    leave();
    const target=back?.getClientRects().length ? back : previous || $("workspaceNav");
    window.scrollTo(0,scroll);
    target.focus({preventScroll:true});
  }

  function render() {
    if (!visible()) return;
    const rows=objects.homeItems(scope);
    const list=$("homeItems");
    list.replaceChildren();
    for(const row of rows) {
      const line=node("div",null,"home-row");
      const go=button("",()=>{leave();row.open();},"home-item");
      const text=node("span");
      text.append(node("strong",row.name),node("small",row.type+" · "+row.path+(row.type==="Job"?" · This session":"")));
      go.append(icon(row.type),text);
      if(row.edited || row.draft) go.append(node("small",row.draft?"Draft":"Edited","home-status"));
      line.append(go);
      if(row.star) line.append(row.star);
      list.append(line);
    }
    if(!rows.length) {
      const empty=node("div",null,"home-empty");
      const starred=scope==="Favorites";
      empty.append(node("strong",starred?"No favorites yet":"No recent items"),
        node("p",starred?"Use the star beside an item to find it here.":"Queries, notebooks, dashboards and jobs you open in this workspace will appear here."));
      list.append(empty);
    }
  }
  function select(next) {
    scope=next;
    $("homeRecent").setAttribute("aria-pressed",String(scope==="Recents"));
    $("homeFavorites").setAttribute("aria-pressed",String(scope==="Favorites"));
    render();
  }
  function show(starting,remembered) {
    if (!visible()) {
      scroll=window.scrollY;
      previous=workbench.querySelector(".workspaceViews button[aria-pressed=true]");
      previous?.setAttribute("aria-pressed","false");
    }
    $("homeOpen").after($("import"));
    $("import").classList.add("home-command","accent");
    panel.hidden=false;
    workbench.classList.add("at-home");
    $("homeNav").setAttribute("aria-pressed","true");
    $("homeError").hidden=true;
    $("homeBack").hidden=starting;
    $("homeSettings").hidden=starting;
    $("homeSettings").textContent=remembered?"Workspace preferences":"Remember workspace";
    select("Recents");
    $("homeTitle").focus({preventScroll:true});
    window.scrollTo(0,0);
  }

  // Use the same controls for creation from the rail, the shortcuts and Workspace.
  for(const type of ["Dashboard","Folder","Job","Pipeline"]) {
    if (window.localJobs && type==="Job") continue;
    const create=button(type,()=>objects.create(type));
    create.id="new"+type;
    if(type==="Job" || type==="Pipeline") create.title="Create in this project";
    create.prepend(icon(type));
    $("newData").before(create);
  }
  if (!(window.localJobs || window.localNotebook)) {
    $("homeNav").hidden=false;
    const rail=document.querySelector(".workspaceViews");
    rail.append($("workspaceNav"),rail.querySelector('[data-panel="columns"]'),$("project"),
      node("h2","Analytics"),$("dashboards"),$("notebook"),rail.querySelector('[data-panel="editor"]'),$("historyNav"),
      node("h2","Data Engineering"),$("jobsNav"),$("pipeline"));
    for (const type of ["Query","Notebook","Dashboard","Job","Pipeline"]) {
      const shortcut=$("home"+type);
      shortcut.prepend(icon(type));
      shortcut.onclick=type==="Query"?query:()=>objects.create(type);
    }
    $("homeOpen").onclick=form.openProject;
    $("homeOpen").prepend(icon("Folder"));
    $("homeBrowse").onclick=()=>{
      $("workspaceNav").click();
      $("objectFind").focus();
    };
    $("homeSettings").onclick=settings;
    $("homeBack").onclick=resume;
    $("tryCycling").onclick=example;
    $("tryTaxi").onclick=form.openTaxi;
    $("homeRecent").onclick=()=>select("Recents");
    $("homeFavorites").onclick=()=>select("Favorites");
    document.addEventListener("keydown",e=>{
      if(e.key==="Escape" && !e.defaultPrevented && visible() && !$("homeBack").hidden &&
          !panel.inert && !document.querySelector("dialog[open]")) resume();
    });
  }
  return {leave,visible,show,render,resume};
}
