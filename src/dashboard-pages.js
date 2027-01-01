import {$,button,node,action,dismiss,modal,textbox} from "./ui.js";
import {onPage,pageNames,pageOf,reorderPage,uniqueTitle} from "./dashboard-layout.js";

export function pageStrip(host,board,editing,{select,redraw,clone,remove,changed},startRename) {
  const names=pageNames(board),active=pageOf(board);
  host.replaceChildren();
  host.hidden=!editing && !board.pages;
  if (host.hidden) return;
  const tabs=node("div",null,"dashPageTabs");
  tabs.setAttribute("role","tablist");
  tabs.setAttribute("aria-label","Dashboard pages");
  const buttons=[];
  const focusTab=()=>host.querySelector("[aria-selected=true]")?.focus({preventScroll:true});
  function rename(tab,i) {
    const names=pageNames(board);
    const input=textbox(names[i]);
    input.maxLength=60;
    input.setAttribute("aria-label","Page name");
    input.className="dashPageName";
    tab.replaceWith(input);
    input.select();
    function finish(save) {
      if (!input.isConnected) return;
      const title=input.value.trim().replace(/[\x00-\x1f\x7f]/g," ");
      if (save && title && title!==names[i]) {
        const pages=[...names];
        pages[i]=uniqueTitle(names.filter((_,j)=>j!==i),title);
        board.pages=pages;
        board.page=active;
        tab.textContent=tab.title=pages[i];
        const option=$("dashInspector").querySelector('[data-setting="page"]')?.options[i];
        if (option) option.textContent=pages[i];
        changed();
      }
      input.onblur=null;
      input.replaceWith(tab);
    }
    input.onblur=()=>finish(true);
    input.onkeydown=e=>{
      if (e.key!=="Enter" && e.key!=="Escape") return;
      e.preventDefault();
      finish(e.key==="Enter");
      tab.focus();
    };
  }
  const choose=i=>{
    if (i!==active) select(i);
    focusTab();
  };
  names.forEach((name,i)=>{
    const tab=button(name,()=>choose(i),"dashPageTab");
    tab.id="dashPage"+i;
    tab.title=name;
    tab.setAttribute("role","tab");
    tab.setAttribute("aria-selected",String(i===active));
    tab.setAttribute("aria-controls","dashGrid");
    tab.tabIndex=i===active?0:-1;
    if (editing && i===active) tab.ondblclick=()=>rename(tab,i);
    tab.onkeydown=e=>{
      if (editing && e.key==="F2") {e.preventDefault();return rename(tab,i);}
      const index={ArrowLeft:(i+names.length-1)%names.length,ArrowRight:(i+1)%names.length,Home:0,End:names.length-1}[e.key];
      if (Number.isInteger(index)) {e.preventDefault();choose(index);}
    };
    buttons.push(tab);
    tabs.append(tab);
  });
  host.append(tabs);
  const current=buttons[active];
  if (editing) {
    const add=button("+",()=>{
      board.pages=[...pageNames(board),uniqueTitle(pageNames(board),"Page "+(names.length+1))];
      select(names.length,true);
    },"dashPageAdd");
    add.title=names.length>=8?"Up to 8 pages":"Add page";
    add.setAttribute("aria-label","Add page");
    add.disabled=names.length>=8;
    const options=button("•••",()=>menu.hidden?openMenu():closeMenu(),"dashPageOptions");
    options.title="Page options";
    options.setAttribute("aria-label",options.title);
    const menu=node("div",null,"dashPageMenu");
    menu.hidden=true;
    function closeMenu() {
      menu.hidden=true;
      options.setAttribute("aria-expanded","false");
    }
    function openMenu() {
      menu.hidden=false;
      options.setAttribute("aria-expanded","true");
      menu.style.left=Math.max(0,Math.min(host.clientWidth-menu.offsetWidth,options.offsetLeft))+"px";
      menu.firstElementChild.focus({preventScroll:true});
    }
    function command(title,handler,disabled=false) {
      const item=button(title,()=>{closeMenu();options.focus({preventScroll:true});handler();});
      item.disabled=disabled;
      menu.append(item);
      return item;
    }
    const count=onPage(board).length;
    command("Rename page",()=>rename(current,active));
    const copy=command("Clone page",clone,names.length>=8 || count+board.widgets.length>16);
    if (copy.disabled) copy.title="Up to 8 pages and 16 visualizations per dashboard";
    for (const step of [-1,1]) {
      const to=active+step;
      command(step<0?"Move left":"Move right",()=>{
        reorderPage(board,to);
        redraw();
        focusTab();
      },to<0 || to>=names.length);
    }
    command("Delete page",()=>{
      const shared=board.exportSettings?.widgets.some(({index})=>pageOf(board.widgets[index])===active);
      const scoped=board.filters.filter(f=>f.page===active).length;
      modal("Delete page?",node("p","Remove “"+board.pages[active]+"” and "+count+
        (count===1?" visualization":" visualizations")+" from this dashboard? Source data stays unchanged."),
        ...(scoped?[node("p","This also removes "+scoped+(scoped===1?" page filter.":" page filters."))]:[]),
        ...(shared?[node("p","This removes the page’s visualizations from the saved export. If the selection or linked views are no longer usable, those settings will be cleared.")]:[]));
      action("Cancel",dismiss);
      action("Delete page",()=>{dismiss();remove(active);},"remove");
    },names.length===1).classList.add("remove");
    menu.onkeydown=e=>{
      if (e.key==="Escape") {closeMenu();options.focus();}
      if (!["ArrowUp","ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      const choices=Array.from(menu.querySelectorAll("button:enabled"));
      choices[(choices.indexOf(document.activeElement)+(e.key==="ArrowDown"?1:-1)+choices.length)%choices.length].focus();
    };
    menu.onfocusout=e=>{if (!menu.contains(e.relatedTarget) && e.relatedTarget!==options) closeMenu();};
    options.onblur=e=>{if (!menu.contains(e.relatedTarget)) closeMenu();};
    closeMenu();
    host.append(options,add,menu);
    // Blurring on pointerdown would shrink the tab before the click
    // lands. Commit the name just before the chosen command runs.
    for (const control of [...buttons,options,add]) {
      control.onpointerdown=e=>{
        if (tabs.querySelector(".dashPageName")) e.preventDefault();
      };
      control.addEventListener("click",()=>tabs.querySelector(".dashPageName")?.blur(),true);
    }
    if (startRename) rename(current,active);
  }
  // Switching into Edit changes the canvas width after the tabs have
  // mounted. Keep the active tab in view through that and window resizes.
  function reveal() {
    const target=tabs.querySelector(".dashPageName") || current;
    const left=target.offsetLeft-tabs.offsetLeft;
    if (left<tabs.scrollLeft || left+target.offsetWidth>tabs.scrollLeft+tabs.clientWidth)
      tabs.scrollLeft=left-(tabs.clientWidth-target.offsetWidth)/2;
  }
  const observer=new ResizeObserver(()=>{
    if (!tabs.isConnected) return observer.disconnect();
    reveal();
  });
  observer.observe(tabs);
  reveal();
}
