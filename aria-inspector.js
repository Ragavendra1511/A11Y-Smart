"use strict";

(() => {
  const button = document.getElementById("btn-aria-inspect");
  const status = document.getElementById("aria-inspector-status");
  const output = document.getElementById("aria-inspector-results");
  if (!button || !status || !output) return;

  const scanFrame = () => {
    const knownRoles = new Set(("alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img insertion link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong switch subscript suggestion superscript tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem").split(" "));
    const idRefs = ["aria-labelledby","aria-describedby","aria-controls","aria-owns","aria-flowto","aria-errormessage"];
    const values = {
      "aria-hidden": ["true","false"],
      "aria-expanded": ["true","false"],
      "aria-checked": ["true","false","mixed"],
      "aria-pressed": ["true","false","mixed"],
      "aria-selected": ["true","false"],
      "aria-disabled": ["true","false"],
      "aria-required": ["true","false"],
      "aria-invalid": ["true","false","grammar","spelling"],
      "aria-live": ["off","polite","assertive"],
      "aria-current": ["page","step","location","date","time","true","false"],
      "aria-haspopup": ["false","true","menu","listbox","tree","grid","dialog"]
    };
    const findings = [];
    const add = (el, severity, title, detail) => findings.push({
      severity, title, detail, selector: selector(el),
      tag: el.tagName.toLowerCase(), role: el.getAttribute("role") || "",
      html: (el.outerHTML || "").replace(/\s+/g," ").slice(0,220)
    });
    const selector = (el) => {
      if (el.id) return "#" + el.id;
      const parts=[]; let cur=el;
      while(cur && cur.nodeType===1 && cur!==document.documentElement) {
        let part=cur.tagName.toLowerCase();
        if(cur.parentElement) {
          const siblings=Array.from(cur.parentElement.children).filter(x=>x.tagName===cur.tagName);
          if(siblings.length>1) part += ":nth-of-type("+(siblings.indexOf(cur)+1)+")";
        }
        parts.unshift(part); cur=cur.parentElement;
      }
      return parts.join(" > ");
    };
    document.querySelectorAll("body *").forEach(el => {
      if (el.closest("#a11y-smart-inspect-root")) return;
      const roleRaw=(el.getAttribute("role")||"").trim();
      if(roleRaw) {
        const tokens=roleRaw.toLowerCase().split(/\s+/).filter(Boolean);
        const recognized=tokens.filter(t=>knownRoles.has(t));
        if(!recognized.length) add(el,"warning","Role token not recognised by inspector","No configured role token was recognised in: "+roleRaw+". Verify against the current WAI-ARIA role definition.");
        else if(tokens[0]!==recognized[0]) add(el,"warning","Role fallback token used","The first recognised role is "+recognized[0]+". Verify fallback intent and support.");
        if(tokens.includes("none") || tokens.includes("presentation")) {
          if(el.matches("button,a[href],input,select,textarea,h1,h2,h3,h4,h5,h6,table,ul,ol")) add(el,"warning","Presentational role on native semantics","The role may suppress native semantics. Verify that this is intentional and does not remove required interaction semantics.");
        }
      }
      idRefs.forEach(attr => {
        const raw=(el.getAttribute(attr)||"").trim();
        if(!raw) return;
        const missing=raw.split(/\s+/).filter(id=>id && !document.getElementById(id));
        if(missing.length) add(el,"error","Unresolved "+attr+" reference","Missing ID"+(missing.length>1?"s":"")+": "+missing.join(", "));
      });
      Object.entries(values).forEach(([attr,allowed]) => {
        if(!el.hasAttribute(attr)) return;
        const val=(el.getAttribute(attr)||"").trim().toLowerCase();
        if(!allowed.includes(val)) add(el,"error","Invalid "+attr+" value",'Received "'+val+'". Expected: '+allowed.filter(Boolean).join(", "));
      });
      if(el.hasAttribute("aria-valuenow") && (!el.getAttribute("aria-valuenow").trim() || !Number.isFinite(Number(el.getAttribute("aria-valuenow")))))
        add(el,"error","Non-numeric aria-valuenow","aria-valuenow must contain a numeric value.");
      ["aria-valuemin","aria-valuemax"].forEach(attr=>{
        if(el.hasAttribute(attr) && (!el.getAttribute(attr).trim() || !Number.isFinite(Number(el.getAttribute(attr)))))
          add(el,"error","Non-numeric "+attr,attr+" must contain a numeric value.");
      });
      if(roleRaw) {
        const role=roleRaw.toLowerCase().split(/\s+/)[0];
        const required={
          checkbox:["aria-checked"],radio:["aria-checked"],switch:["aria-checked"],
          slider:["aria-valuenow"],spinbutton:["aria-valuenow"],
          combobox:["aria-expanded"],tab:["aria-selected"]
        }[role]||[];
        required.forEach(attr=>{if(!el.hasAttribute(attr)) add(el,"warning",'Potentially missing '+attr,'The explicit role "'+role+'" commonly requires this state. Verify the widget pattern and current state.');});
      }
    });
    return {url:location.href,title:document.title,count:findings.length,findings:findings.slice(0,250)};
  };

  function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
  button.addEventListener("click", async () => {
    button.disabled=true; status.textContent="Inspecting the active page and accessible frames…"; output.replaceChildren();
    try {
      const tab=await new Promise(resolve=>chrome.tabs.query({active:true,currentWindow:true},tabs=>resolve(tabs&&tabs[0])));
      if(!tab || !tab.id || !/^https?:/.test(tab.url||"")) throw new Error("Open a regular web page before running this inspection.");
      let frames=[{frameId:0,url:tab.url}];
      try { const all=await chrome.webNavigation.getAllFrames({tabId:tab.id}); if(all&&all.length) frames=all; } catch(e) {}
      const combined=[];
      for(const frame of frames) {
        try {
          const [res]=await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[frame.frameId]},func:scanFrame});
          const data=res&&res.result;
          (data?.findings||[]).forEach(f=>combined.push({...f,frameId:frame.frameId,frameUrl:frame.url||data.url}));
        } catch(e) { /* inaccessible frames are skipped */ }
      }
      const errors=combined.filter(x=>x.severity==="error").length;
      const warnings=combined.filter(x=>x.severity==="warning").length;
      status.textContent=combined.length+" inspection hint(s): "+errors+" error-level value/reference checks and "+warnings+" review warning(s). Inaccessible frames may be omitted.";
      if(!combined.length){output.textContent="No configured checks were triggered. This does not prove ARIA conformance.";return;}
      const frag=document.createDocumentFragment();
      combined.forEach(item=>{
        const div=document.createElement("div"); div.className="aria-result";
        div.innerHTML='<strong class="'+(item.severity==="error"?"aria-error":"aria-warning")+'">'+esc(item.title)+'</strong>'+
          '<div>'+esc(item.detail)+'</div><div class="aria-meta">'+esc(item.tag+(item.role?' [role='+item.role+']':''))+' · '+esc(item.selector)+' · Frame '+esc(item.frameId)+'</div>'+
          '<div class="aria-meta">'+esc(item.frameUrl)+'</div><details><summary>Element HTML</summary><code>'+esc(item.html)+'</code></details>';
        frag.appendChild(div);
      });
      output.appendChild(frag);
    } catch(e) { status.textContent="Inspection could not run: "+e.message; }
    finally {button.disabled=false;}
  });
})();
