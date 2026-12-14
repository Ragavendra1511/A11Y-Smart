(() => {
  "use strict";
  if (window.__a11ySmartInspect) return;

  const ROOT_ID = "a11y-smart-inspect-root";
  const SIM_STYLE_ID = "a11y-smart-inspect-sim-style";
  const FOCUS_STYLE_ID = "a11y-smart-inspect-focus-style";
  const HOVER_CURSOR_STYLE_ID = "a11y-smart-hover-cursor-style";

  let activeChecks = [];
  let shadowRoot = null;
  let rafId = null;
  let listenersBound = false;
  let focusTrackerEl = null;
  let focusSequenceRecorder = null;
  let autoWatch = false;
  let domObserver = null;
  let watchTimer = null;
  let longDescHint = "";
  let includeHidden = false;
  let apgWidgetType = "auto";
  let lastContrastOverlays = [];
  let hoverCanvas = null;
  let hoverCtx = null;
  let hoverScaleX = 1;
  let hoverScaleY = 1;
  let liveHoverCanvas = null;
  let liveHoverCtx = null;
  let liveHoverScaleX = 1;
  let liveHoverScaleY = 1;
  let liveHoverTarget = null;
  let liveHoverTimer = null;
  let hoverTooltipEl = null;
  let hoverRaf = null;
  let lastMouseEvent = null;
  let contrastFocusTarget = null;
  let contrastFocusActive = false;
  let contrastPointerActive = false;
  let snapshotRefreshTimer = null;
  let hoverListenersBound = false;
  let apgBound = false;
  let apgLog = [];
  let apgPending = null;
  let apgToastEl = null;
  let apgToastTimer = null;

  const COLORS = {
    headings: "#0284c7",
    landmarks: "#7c3aed",
    lists: "#059669",
    tables: "#0d9488",
    readingOrder: "#4f46e5",
    images: "#d97706",
    imageLongDesc: "#0f766e",
    iframes: "#6366f1",
    forms: "#2563eb",
    linksButtons: "#0891b2",
    tabOrder: "#9333ea",
    targetSize: "#dc2626",
    textSpacing: "#ea580c",
    langAttrs: "#16a34a",
    error: "#dc2626",
    warn: "#d97706",
    ok: "#059669"
  };

  function isOurNode(el) {
    if (!el) return false;
    if (el.id === ROOT_ID) return true;
    return !!(el.closest && el.closest("#" + ROOT_ID));
  }

  function hasLayoutBox(el) {
    if (!el || el.nodeType !== 1) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (r.right + window.scrollX <= 0) return false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute("hidden") || cur.hasAttribute("inert")) return false;
      if (cur.tagName === "DIALOG" && !cur.open) return false;
      const parent = cur.parentElement;
      if (parent && parent.tagName === "DETAILS" && !parent.open && cur.tagName !== "SUMMARY") return false;
      const st = getComputedStyle(cur);
      if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
      if (st.clipPath === "inset(50%)" || st.clip === "rect(0px, 0px, 0px, 0px)") return false;
      if ((st.overflowX === "hidden" || st.overflowX === "clip" || st.overflowY === "hidden" || st.overflowY === "clip") && st.display !== "inline") {
        const cr = cur.getBoundingClientRect();
        if ((st.overflowY === "hidden" || st.overflowY === "clip") && cr.height <= 1.5) return false;
        if ((st.overflowX === "hidden" || st.overflowX === "clip") && cr.width <= 1.5) return false;
      }
      if (cur === document.documentElement) break;
      cur = parent;
    }
    return true;
  }

  function isVisible(el) {
    return hasLayoutBox(el);
  }

  function shouldInspect(el) {
    return !isOurNode(el) && (includeHidden || hasLayoutBox(el));
  }

  function cssSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) {
      try {
        const escaped = "#" + CSS.escape(el.id);
        if (document.querySelectorAll(escaped).length === 1) return escaped;
      } catch (e) { /* ignore */ }
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        try {
          const escaped = "#" + CSS.escape(cur.id);
          if (document.querySelectorAll(escaped).length === 1) {
            parts.unshift(escaped);
            break;
          }
        } catch (e) { /* ignore */ }
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(" > ");
  }

  function textFromIds(attrVal) {
    if (!attrVal) return "";
    return attrVal.trim().split(/\s+/).map((id) => {
      const ref = document.getElementById(id);
      return ref ? (ref.textContent || "").trim() : "";
    }).filter(Boolean).join(" ").trim();
  }

  function getAccName(el) {
    if (!el) return "";
    const labelledBy = textFromIds(el.getAttribute("aria-labelledby"));
    if (labelledBy) return labelledBy;
    const ariaLabel = (el.getAttribute("aria-label") || "").trim();
    if (ariaLabel) return ariaLabel;

    const tag = el.tagName.toLowerCase();
    if (tag === "img" || tag === "area") {
      return (el.getAttribute("alt") || "").trim();
    }
    if (tag === "svg") {
      const t = el.querySelector("title");
      return t ? (t.textContent || "").trim() : "";
    }
    if (tag === "input" || tag === "select" || tag === "textarea") {
      if (tag === "input" && ["submit", "button", "reset"].includes((el.type || "").toLowerCase())) {
        return (el.value || (el.type === "submit" ? "Submit" : el.type === "reset" ? "Reset" : "")).trim();
      }
      if (tag === "input" && el.type === "image") {
        return (el.getAttribute("alt") || el.getAttribute("title") || "").trim();
      }
      if (el.id) {
        try {
          const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (lbl) return (lbl.innerText || lbl.textContent || "").trim();
        } catch (e) { /* ignore */ }
      }
      const wrapLabel = el.closest("label");
      if (wrapLabel) {
        const clone = wrapLabel.cloneNode(true);
        clone.querySelectorAll("input, select, textarea").forEach((c) => c.remove());
        const txt = (clone.textContent || "").trim();
        if (txt) return txt;
      }
      return (el.getAttribute("title") || "").trim();
    }
    // Links, buttons, headings, landmarks
    let text = "";
    el.childNodes.forEach((n) => {
      if (n.nodeType === 3) text += n.textContent;
      else if (n.nodeType === 1 && n.getAttribute("aria-hidden") !== "true") {
        const nt = n.tagName.toLowerCase();
        if (nt === "img") text += " " + (n.getAttribute("alt") || "");
        else text += " " + (n.innerText || n.textContent || "");
      }
    });
    text = text.replace(/\s+/g, " ").trim();
    if (text) return text;
    return (el.getAttribute("title") || "").trim();
  }

  function compactHtml(el) {
    return (el.outerHTML || "").replace(/\s+/g, " ").slice(0, 260);
  }

  function makeItem(el, opts) {
    return {
      selector: cssSelector(el),
      html: compactHtml(el),
      status: opts.status || "ok",
      label: opts.label || "",
      detail: opts.detail || "",
      sc: opts.sc || ""
    };
  }

  function ensureRoot() {
    let host = document.getElementById(ROOT_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = ROOT_ID;
      host.setAttribute("aria-hidden", "true");
      host.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;overflow:visible;z-index:2147483646;pointer-events:none;";
      shadowRoot = host.attachShadow({ mode: "open" });
      document.documentElement.appendChild(host);
    } else {
      shadowRoot = host.shadowRoot;
    }
    shadowRoot.innerHTML = "";
    hoverTooltipEl = null;
    const style = document.createElement("style");
    style.textContent = `
      .box {
        position: absolute;
        box-sizing: border-box;
        border: 2px solid #0284c7;
        background: rgba(2, 132, 199, 0.06);
        pointer-events: none;
      }
      .box.dashed { border-style: dashed; }
      .tag {
        position: absolute;
        top: -1px;
        left: -1px;
        transform: translateY(-100%);
        font: 700 11px/1.25 ui-monospace, Consolas, system-ui, sans-serif;
        color: #fff;
        background: #0284c7;
        padding: 1px 5px;
        border-radius: 3px 3px 3px 0;
        white-space: nowrap;
        max-width: 240px;
        overflow: hidden;
        text-overflow: ellipsis;
        box-shadow: 0 1px 3px rgba(0,0,0,0.35);
      }
      .tag.inside { transform: none; top: 0; left: 0; border-radius: 0 0 3px 0; }
      .focus-banner {
        position: fixed;
        right: 12px;
        bottom: 12px;
        max-width: 340px;
        font: 600 12px/1.4 system-ui, sans-serif;
        background: #111827;
        color: #f9fafb;
        border: 2px solid #f97316;
        border-radius: 6px;
        padding: 6px 10px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      }
      .contrast-tooltip {
        position: fixed;
        z-index: 2147483647;
        pointer-events: none;
        background: #0f172a;
        color: #f8fafc;
        border: 2px solid #38bdf8;
        border-radius: 6px;
        padding: 7px 10px;
        font: 12px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 6px 20px rgba(0,0,0,0.45);
        max-width: 310px;
        white-space: normal;
      }
      .ct-row { display: flex; align-items: center; gap: 6px; margin: 2px 0; flex-wrap: wrap; }
      .ct-pill { display: inline-block; font: 700 11px/1.2 system-ui, sans-serif; padding: 2px 6px; border-radius: 3px; color: #fff; }
      .ct-pass { background: #16a34a; }
      .ct-fail { background: #dc2626; }
      .ct-info { background: #d97706; }
      .ct-swatch { display: inline-block; width: 11px; height: 11px; border: 1px solid rgba(255,255,255,0.65); border-radius: 2px; vertical-align: -1px; }
      .ct-muted { color: #cbd5e1; font-size: 11px; }
      .apg-toast {
        position: fixed;
        left: 12px;
        bottom: 12px;
        max-width: 360px;
        z-index: 2147483646;
        font: 12px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        background: #0f172a;
        color: #f8fafc;
        border: 2px solid #0284c7;
        border-radius: 6px;
        padding: 7px 10px;
        box-shadow: 0 6px 20px rgba(0,0,0,0.45);
      }
      .apg-toast.err { border-color: #dc2626; }
      .apg-toast.warn { border-color: #d97706; }
      .apg-toast.ok { border-color: #16a34a; }
    `;
    shadowRoot.appendChild(style);
    hoverTooltipEl = null;
    apgToastEl = null;
    return shadowRoot;
  }

  function addOverlayRect(r, text, color, opts = {}) {
    if (!shadowRoot || !r) return;
    if (r.width < 1 && r.height < 1) return;
    const top = r.top + window.scrollY;
    const left = r.left + window.scrollX;

    const box = document.createElement("div");
    box.className = "box" + (opts.dashed ? " dashed" : "");
    box.style.top = top + "px";
    box.style.left = left + "px";
    box.style.width = Math.max(r.width, 4) + "px";
    box.style.height = Math.max(r.height, 4) + "px";
    box.style.borderColor = color;
    box.style.background = color + "14";

    if (text) {
      const tag = document.createElement("div");
      tag.className = "tag" + (top < 18 || opts.inside ? " inside" : "");
      tag.textContent = text;
      tag.style.background = color;
      box.appendChild(tag);
    }
    shadowRoot.appendChild(box);
  }

  function addOverlay(el, text, color, opts = {}) {
    if (!el) return;
    addOverlayRect(el.getBoundingClientRect(), text, color, opts);
  }

  /* ---------- individual checks ---------- */

  function checkHeadings() {
    const els = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).filter(shouldInspect);
    const items = [];
    let prevLevel = 0;
    let h1Count = 0;

    els.forEach((el) => {
      const tag = el.tagName.toLowerCase();
      const isNative = /^h[1-6]$/.test(tag);
      const level = isNative ? parseInt(tag[1], 10) : parseInt(el.getAttribute("aria-level") || "", 10) || 0;
      const effectiveLevel = level || 2;
      if (effectiveLevel === 1) h1Count++;

      const name = getAccName(el);
      const visible = hasLayoutBox(el);
      const issues = [];
      if (!isNative && !el.getAttribute("aria-level")) issues.push("role=\"heading\" missing aria-level");
      if (!name) issues.push("Empty heading text");
      if (prevLevel > 0 && effectiveLevel > prevLevel + 1) issues.push(`Skipped level (H${prevLevel} to H${effectiveLevel})`);
      prevLevel = effectiveLevel;

      const status = issues.length ? (issues.some((x) => x.includes("Empty")) ? "error" : "warn") : "ok";
      const badge = `H${effectiveLevel || "?"}` + (issues.length ? " !" : "");
      if (visible) {
        addOverlay(el, `${badge}${name ? ": " + name.slice(0, 28) : ""}`, status === "ok" ? COLORS.headings : COLORS[status]);
      }
      items.push(Object.assign(makeItem(el, {
        status,
        label: `H${effectiveLevel || "?"}${visible ? "" : " (hidden)"}: ${name || "(empty)"}`,
        detail: issues.join("; "),
        sc: issues.some((x) => x.includes("Empty")) ? "2.4.6" : "1.3.1"
      }), { level: effectiveLevel || 0, text: name, issues }));
    });

    // Collect visually prominent non-heading elements that might be missing heading semantics (1.3.1)
    const bodySize = document.body ? parseFloat(getComputedStyle(document.body).fontSize || "16") || 16 : 16;
    const visualCandidates = [];
    const seenText = new Set();
    Array.from(document.querySelectorAll("div, p, span, strong, b, label, legend")).forEach((el) => {
      if (visualCandidates.length >= 25) return;
      if (isOurNode(el) || !hasLayoutBox(el)) return;
      if (el.closest('h1, h2, h3, h4, h5, h6, [role="heading"], a, button, nav, [aria-hidden="true"]')) return;
      if (el.querySelector("p, div, ul, ol, table, h1, h2, h3, h4, h5, h6")) return;
      const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (txt.length < 2 || txt.length > 85 || seenText.has(txt)) return;
      const st = getComputedStyle(el);
      const fs = parseFloat(st.fontSize || "16") || 16;
      const fw = parseInt(st.fontWeight || "400", 10) || 400;
      const looksHeading = fs >= Math.max(18, bodySize * 1.25) || (fs >= 15 && fw >= 600);
      if (!looksHeading) return;
      seenText.add(txt);
      visualCandidates.push({
        text: txt,
        tag: el.tagName.toLowerCase(),
        fontSize: Math.round(fs),
        fontWeight: fw,
        selector: cssSelector(el),
        html: compactHtml(el)
      });
    });

    const summary = !els.length
      ? "No headings found on page."
      : `${els.length} heading(s), ${h1Count} H1${h1Count === 0 ? " (missing H1)" : h1Count > 1 ? " (multiple H1s)" : ""}.`;
    return { summary, items, visualCandidates };
  }

  function checkLandmarks() {
    const landmarkTags = new Set(["header", "nav", "main", "aside", "footer"]);
    const sectioning = "article, aside, main, nav, section";
    const candidates = Array.from(document.querySelectorAll('header, nav, main, aside, footer, section, form, [role]')).filter(shouldInspect);
    const found = [];
    const roleCounts = {};

    candidates.forEach((el) => {
      const tag = el.tagName.toLowerCase();
      let role = (el.getAttribute("role") || "").trim().toLowerCase();
      if (!role) {
        if (tag === "nav") role = "navigation";
        else if (tag === "main") role = "main";
        else if (tag === "aside") role = "complementary";
        else if (tag === "header" && !el.parentElement?.closest(sectioning)) role = "banner";
        else if (tag === "footer" && !el.parentElement?.closest(sectioning)) role = "contentinfo";
        else if ((tag === "section" || tag === "form") && (el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby"))) {
          role = tag === "section" ? "region" : "form";
        }
      }
      if (!["banner", "navigation", "main", "complementary", "contentinfo", "region", "search", "form"].includes(role)) return;
      if (role === "form" && !el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby") && !landmarkTags.has(tag)) return;
      roleCounts[role] = (roleCounts[role] || 0) + 1;
      found.push({ el, role, name: getAccName(el) });
    });

    const items = found.map(({ el, role, name }) => {
      const dupNoName = roleCounts[role] > 1 && !name;
      const status = dupNoName ? "warn" : "ok";
      if (hasLayoutBox(el)) {
        addOverlay(el, `${role}${name ? ": " + name.slice(0, 24) : ""}`, dupNoName ? COLORS.warn : COLORS.landmarks, { dashed: true, inside: true });
      }
      return makeItem(el, {
        status,
        label: `${role}${name ? ` "${name}"` : " (unnamed)"}`,
        detail: dupNoName ? `Multiple "${role}" landmarks without distinct labels` : "",
        sc: "1.3.1"
      });
    });

    const missingMain = !roleCounts.main;
    const summary = `${found.length} landmark(s)${missingMain ? " — missing <main> landmark" : ""}.`;
    return { summary, items };
  }

  function checkLists() {
    const containers = Array.from(document.querySelectorAll('ul, ol, dl, [role="list"]')).filter(shouldInspect);
    const items = [];

    containers.forEach((el) => {
      const tag = el.tagName.toLowerCase();
      const children = Array.from(el.children);
      let badChildren = [];
      let count = 0;

      if (tag === "ul" || tag === "ol") {
        count = children.filter((c) => c.tagName.toLowerCase() === "li").length;
        badChildren = children.filter((c) => !["li", "script", "template"].includes(c.tagName.toLowerCase()));
      } else if (tag === "dl") {
        count = children.filter((c) => ["dt", "dd"].includes(c.tagName.toLowerCase())).length;
        badChildren = children.filter((c) => !["dt", "dd", "div", "script", "template"].includes(c.tagName.toLowerCase()));
      } else {
        count = children.filter((c) => c.getAttribute("role") === "listitem").length;
      }

      const issues = [];
      if (badChildren.length) issues.push(`${badChildren.length} non-list-item direct child(ren)`);
      if (count === 0) issues.push("Empty list");
      const status = badChildren.length ? "error" : count === 0 ? "warn" : "ok";
      const labelText = `${el.getAttribute("role") === "list" ? 'role="list"' : tag.toUpperCase()} (${count})`;

      if (hasLayoutBox(el)) {
        addOverlay(el, labelText + (issues.length ? " !" : ""), status === "ok" ? COLORS.lists : COLORS[status], { dashed: true });
      }
      items.push(makeItem(el, {
        status,
        label: labelText,
        detail: issues.join("; "),
        sc: "1.3.1"
      }));
    });

    // Orphan list items
    Array.from(document.querySelectorAll("li")).filter((li) => shouldInspect(li) && !li.parentElement?.closest("ul, ol, menu")).forEach((li) => {
      if (hasLayoutBox(li)) addOverlay(li, "Orphan <li>!", COLORS.error);
      items.push(makeItem(li, { status: "error", label: "Orphan <li>", detail: "<li> is not inside a <ul> or <ol>", sc: "1.3.1" }));
    });

    return { summary: `${containers.length} list container(s) found.`, items };
  }

  function checkTables() {
    const tables = Array.from(document.querySelectorAll('table, [role="table"], [role="grid"]')).filter(shouldInspect);
    const items = [];

    tables.forEach((tbl) => {
      const role = (tbl.getAttribute("role") || "").toLowerCase();
      const isLayout = role === "presentation" || role === "none";
      const caption = tbl.querySelector("caption")?.textContent?.trim() || getAccName(tbl);
      const ths = Array.from(tbl.querySelectorAll('th, [role="columnheader"], [role="rowheader"]'));
      const issues = [];
      if (!isLayout && !ths.length) issues.push("No <th> header cells (data table missing headers or layout table missing role=\"presentation\")");
      const missingScope = ths.filter((th) => th.tagName.toLowerCase() === "th" && !th.hasAttribute("scope") && !th.id);
      if (!isLayout && ths.length > 0 && missingScope.length && tbl.querySelectorAll("tr").length > 1) {
        issues.push(`${missingScope.length} <th> missing scope`);
      }

      const status = !isLayout && !ths.length ? "error" : issues.length ? "warn" : "ok";
      const labelText = isLayout ? "Table (layout)" : `Table (${ths.length} th${caption ? `, "${caption.slice(0, 20)}"` : ""})`;
      if (hasLayoutBox(tbl)) {
        addOverlay(tbl, labelText, status === "ok" ? COLORS.tables : COLORS[status], { dashed: true });
        ths.forEach((th) => {
          if (hasLayoutBox(th)) addOverlay(th, `TH${th.getAttribute("scope") ? ":" + th.getAttribute("scope") : ""}`, COLORS.tables, { inside: true });
        });
      }
      items.push(makeItem(tbl, { status, label: labelText, detail: issues.join("; "), sc: "1.3.1" }));
    });

    return { summary: `${tables.length} table(s) found.`, items };
  }

  function checkReadingOrder() {
    if (!document.body) return { summary: "No document body.", items: [] };
    const ATOMIC_SEL = 'h1, h2, h3, h4, h5, h6, [role="heading"], a[href], button, [role="button"], [role="link"], input:not([type="hidden"]), select, textarea, [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="combobox"], [role="slider"], [role="spinbutton"], img, svg, [role="img"]';
    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD"]);
    const INLINE_DISPLAYS = new Set(["inline", "contents"]);

    function isHiddenForSR(el) {
      if (!el || el.nodeType !== 1) return true;
      if (isOurNode(el) || SKIP_TAGS.has(el.tagName)) return true;
      if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return true;
      const st = getComputedStyle(el);
      return st.display === "none" || st.visibility === "hidden";
    }

    function nearestBlock(el) {
      let cur = el;
      while (cur && cur !== document.body) {
        const st = getComputedStyle(cur);
        if (!INLINE_DISPLAYS.has(st.display)) return cur;
        cur = cur.parentElement;
      }
      return document.body;
    }

    function cssOrderNote(el) {
      let cur = el;
      while (cur && cur !== document.body) {
        const st = getComputedStyle(cur);
        if (st.order && st.order !== "0") return `CSS order=${st.order}`;
        if (st.float && st.float !== "none") return `CSS float=${st.float}`;
        const p = cur.parentElement;
        if (p) {
          const pst = getComputedStyle(p);
          if (pst.flexDirection && pst.flexDirection.endsWith("-reverse")) return `parent ${pst.flexDirection}`;
        }
        cur = cur.parentElement;
      }
      return "";
    }

    const units = [];
    let pending = null;

    function flushPending() {
      if (!pending) return;
      const rect = pending.range.getBoundingClientRect();
      units.push({
        el: pending.el,
        rect,
        labelText: pending.text.replace(/\s+/g, " ").trim(),
        tagLabel: `<${pending.el.tagName.toLowerCase()}>`
      });
      pending = null;
    }

    function walk(node) {
      if (!node) return;
      if (node.nodeType === 1) {
        if (isHiddenForSR(node)) return;
        if (node.tagName === "BR" || node.tagName === "HR") {
          flushPending();
          return;
        }
        if (node.matches(ATOMIC_SEL)) {
          flushPending();
          const tag = node.tagName.toLowerCase();
          const name = getAccName(node);
          // Screen readers skip decorative images without alt/name
          if ((tag === "img" || tag === "svg" || node.getAttribute("role") === "img") && !name) return;
          units.push({
            el: node,
            rect: node.getBoundingClientRect(),
            labelText: name || `(${tag})`,
            tagLabel: `<${tag}>`
          });
          return;
        }
        for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
        return;
      }
      if (node.nodeType === 3) {
        const txt = node.nodeValue || "";
        if (!txt.trim() || !node.parentElement) return;
        const block = nearestBlock(node.parentElement);
        if (pending && pending.block === block) {
          pending.range.setEndAfter(node);
          pending.text += " " + txt;
        } else {
          flushPending();
          const range = document.createRange();
          range.selectNodeContents(node);
          pending = { block, el: node.parentElement, range, text: txt };
        }
      }
    }

    walk(document.body);
    flushPending();

    const items = [];
    let n = 0;
    units.forEach((u) => {
      n++;
      const reorderNote = cssOrderNote(u.el);
      const isSrOnly = u.rect.width <= 1.5 && u.rect.height <= 1.5;
      const badge = `#${n}${reorderNote ? " (reordered)" : ""}`;
      if (!isSrOnly) {
        addOverlayRect(u.rect, badge, reorderNote ? COLORS.warn : COLORS.readingOrder, { inside: true });
      }
      if (reorderNote || n <= 120) {
        items.push(makeItem(u.el, {
          status: reorderNote ? "warn" : "ok",
          label: `#${n} ${u.tagLabel}${isSrOnly ? " (visually hidden)" : ""}: ${u.labelText.slice(0, 45)}`,
          detail: reorderNote ? `${reorderNote} may alter visual vs. DOM sequence` : "",
          sc: "1.3.2"
        }));
      }
    });

    return { summary: `${n} screen-reader reading unit(s) numbered in DOM order.`, items };
  }

  function imageContextInfo(el) {
    const interactive = el.closest('a[href], button, [role="button"], [role="link"]');
    const holder = interactive || el.closest("figure, li, td, th, section, article, div") || el.parentElement;
    const raw = holder ? (holder.innerText || holder.textContent || "").replace(/\s+/g, " ").trim() : "";
    return {
      inInteractive: !!interactive,
      interactiveTag: interactive ? interactive.tagName.toLowerCase() : "",
      context: raw.slice(0, 160)
    };
  }

  function checkImages() {
    const els = Array.from(document.querySelectorAll('img, svg, canvas, [role="img"]')).filter(shouldInspect);
    const items = [];
    let missing = 0;

    els.forEach((el) => {
      const tag = el.tagName.toLowerCase();
      const hidden = el.getAttribute("aria-hidden") === "true" || el.getAttribute("role") === "presentation" || el.getAttribute("role") === "none";
      let status = "ok";
      let badge = "";
      let detail = "";
      let altText = "";

      if (tag === "img") {
        if (!el.hasAttribute("alt")) {
          if (hidden) {
            status = "ok"; badge = "img (aria-hidden)"; altText = "(aria-hidden)";
          } else {
            status = "error"; badge = "MISSING ALT"; detail = "<img> has no alt attribute"; altText = "(Missing alt)"; missing++;
          }
        } else {
          const alt = el.getAttribute("alt");
          if (alt === "") {
            status = "warn"; badge = 'alt="" (decorative)'; detail = "Verify image is purely decorative"; altText = 'alt="" (Decorative)';
          } else {
            badge = `alt="${alt.slice(0, 24)}"`; altText = alt;
          }
        }
      } else {
        if (hidden) {
          badge = `${tag} (decorative)`; altText = `(Decorative / ${tag})`;
        } else {
          const name = getAccName(el);
          if (!name) {
            status = "error"; badge = `${tag}: NO NAME`; detail = `<${tag}> has no accessible name or aria-hidden="true"`; altText = "(Missing accessible name)"; missing++;
          } else {
            badge = `${tag}: "${name.slice(0, 24)}"`; altText = name;
          }
        }
      }

      if (hasLayoutBox(el)) {
        addOverlay(el, badge, status === "ok" ? COLORS.images : COLORS[status], { inside: true });
      }
      const src = tag === "img" ? (el.currentSrc || el.getAttribute("src") || "") : "";
      const safeSrc = /^(https?:|data:image\/|blob:|file:)/i.test(src) ? src : "";
      const ctx = imageContextInfo(el);
      items.push(Object.assign(makeItem(el, { status, label: badge, detail, sc: "1.1.1" }), {
        tag, src: safeSrc, altText, inInteractive: ctx.inInteractive, interactiveTag: ctx.interactiveTag, context: ctx.context
      }));
    });

    return { summary: `${els.length} image/graphic element(s), ${missing} missing alt/name.`, items };
  }

  function checkImageLongDesc() {
    const IMG_SEL = 'img, svg, canvas, [role="img"]';
    const els = Array.from(document.querySelectorAll(IMG_SEL)).filter(shouldInspect);
    const hints = longDescHint
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const isElemHidden = (node) => {
      if (!node || node.nodeType !== 1) return false;
      if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") return true;
      const st = getComputedStyle(node);
      if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return true;
      const r = node.getBoundingClientRect();
      return r.width <= 2 || r.height <= 2;
    };

    const matchesHint = (node, h) => {
      if (!node || node.nodeType !== 1 || isOurNode(node)) return false;
      try {
        if (/^[.#\[]/.test(h) || /[ >+~:\[]/.test(h)) {
          if (node.matches(h)) return true;
        }
      } catch (e) { /* invalid selector fallback */ }
      const token = h.replace(/^[.#]/, "").toLowerCase();
      if (!token) return false;
      const id = (node.id || "").toLowerCase();
      const cls = (typeof node.className === "string" ? node.className : "").toLowerCase();
      if (id.includes(token) || cls.includes(token)) return true;
      for (const attr of Array.from(node.attributes || [])) {
        if (attr.name.toLowerCase().includes(token) || String(attr.value || "").toLowerCase().includes(token)) {
          return true;
        }
      }
      return false;
    };

    const findDescByHint = (img) => {
      if (!hints.length) return null;
      const checkSubtree = (root) => {
        if (!root || isOurNode(root)) return null;
        for (const h of hints) {
          if (matchesHint(root, h) && !root.querySelector(IMG_SEL)) {
            const t = (root.textContent || "").replace(/\s+/g, " ").trim();
            if (t) return { text: t, node: root, hint: h };
          }
          const descendants = Array.from(root.querySelectorAll("*")).filter((d) => matchesHint(d, h));
          for (const d of descendants) {
            if (d === img || d.contains(img)) continue;
            const t = (d.textContent || "").replace(/\s+/g, " ").trim();
            if (t) return { text: t, node: d, hint: h };
          }
        }
        return null;
      };

      // 1. Immediate next sibling of image
      let hit = checkSubtree(img.nextElementSibling);
      if (hit) return hit;
      // 2. Siblings/descendants inside same parent (if parent holds only this image, check all; otherwise check nearby siblings)
      const parent = img.parentElement;
      if (parent && parent !== document.body) {
        const siblingImgs = parent.querySelectorAll(IMG_SEL).length;
        if (siblingImgs <= 1) {
          hit = checkSubtree(parent);
          if (hit) return hit;
        }
        // 3. Immediate next sibling of parent wrapper
        hit = checkSubtree(parent.nextElementSibling);
        if (hit) return hit;
      }
      // 4. Closest figure or container with single image
      const fig = img.closest("figure, .image-container, .img-wrap, .media");
      if (fig && fig.querySelectorAll(IMG_SEL).length <= 1) {
        hit = checkSubtree(fig);
        if (hit) return hit;
        hit = checkSubtree(fig.nextElementSibling);
        if (hit) return hit;
      }
      return null;
    };

    const findLongDesc = (img) => {
      // a. aria-describedby
      const describedBy = textFromIds(img.getAttribute("aria-describedby"));
      if (describedBy) return { text: describedBy, source: "aria-describedby" };

      // b. aria-details
      const detailsText = textFromIds(img.getAttribute("aria-details"));
      if (detailsText) return { text: detailsText, source: "aria-details" };

      // c. longdesc attribute
      const ldAttr = (img.getAttribute("longdesc") || "").trim();
      if (ldAttr) {
        if (ldAttr.startsWith("#")) {
          const ref = document.getElementById(ldAttr.slice(1));
          const t = ref ? (ref.textContent || "").replace(/\s+/g, " ").trim() : "";
          if (t) return { text: t, source: `longdesc (${ldAttr})` };
        }
        return { text: ldAttr, source: "longdesc attribute" };
      }

      // d. User-provided Class / ID / Selector hint
      const hintHit = findDescByHint(img);
      if (hintHit) {
        return {
          text: hintHit.text,
          source: `Matched "${hintHit.hint}"${isElemHidden(hintHit.node) ? " (hidden)" : ""}`
        };
      }

      // e. <figure> -> <figcaption>
      const fig = img.closest("figure");
      if (fig) {
        const cap = fig.querySelector("figcaption");
        const capText = cap ? (cap.textContent || "").replace(/\s+/g, " ").trim() : "";
        if (capText) return { text: capText, source: "<figcaption>" };
      }

      // f. Smart adjacent fallback (common class/id patterns or <details> right after image or its wrapper)
      const COMMON_RE = /long[-_]?desc|img[-_]?desc|image[-_]?desc|transcript|sr-only|visually-hidden/i;
      const checkFallback = (node) => {
        if (!node || isOurNode(node) || node.querySelector(IMG_SEL)) return null;
        if (node.tagName === "DETAILS") {
          const t = (node.textContent || "").replace(/\s+/g, " ").trim();
          if (t) return { text: t, source: "Adjacent <details>" };
        }
        const idCls = `${node.id || ""} ${typeof node.className === "string" ? node.className : ""}`;
        if (COMMON_RE.test(idCls)) {
          const t = (node.textContent || "").replace(/\s+/g, " ").trim();
          if (t) return { text: t, source: `Adjacent${isElemHidden(node) ? " hidden" : ""} description` };
        }
        return null;
      };
      const adj = checkFallback(img.nextElementSibling) || (img.parentElement ? checkFallback(img.parentElement.nextElementSibling) : null);
      if (adj) return adj;

      return { text: "", source: "" };
    };

    const rows = [];
    const items = [];
    let withLongDesc = 0;
    let missingAlt = 0;

    els.forEach((el, idx) => {
      const tag = el.tagName.toLowerCase();
      const hidden = el.getAttribute("aria-hidden") === "true" || el.getAttribute("role") === "presentation" || el.getAttribute("role") === "none";
      const r = el.getBoundingClientRect();
      let altStatus = "ok";
      let altText = "";

      if (tag === "img") {
        if (!el.hasAttribute("alt")) {
          if (hidden) {
            altText = "(aria-hidden)";
          } else {
            altStatus = "error"; altText = "(Missing alt)"; missingAlt++;
          }
        } else {
          const alt = el.getAttribute("alt");
          if (alt === "") {
            altStatus = "warn"; altText = 'alt="" (Decorative)';
          } else {
            altText = alt;
          }
        }
      } else if (hidden) {
        altText = `(Decorative / ${tag})`;
      } else {
        const name = getAccName(el);
        if (!name) {
          altStatus = "error"; altText = "(Missing accessible name)"; missingAlt++;
        } else {
          altText = name;
        }
      }

      const ld = findLongDesc(el);
      if (ld.text) withLongDesc++;

      if (hasLayoutBox(el)) {
        const badge = `#${idx + 1} ${altStatus === "error" ? "NO ALT" : altText.slice(0, 18)}${ld.text ? " +LD" : ""}`;
        addOverlay(el, badge, altStatus === "ok" ? COLORS.imageLongDesc : COLORS[altStatus], { inside: true });
      }

      const src = tag === "img" ? (el.currentSrc || el.getAttribute("src") || "") : "";
      const safeSrc = /^(https?:|data:image\/|blob:|file:)/i.test(src) ? src : "";
      const ctx = imageContextInfo(el);
      const selector = cssSelector(el);
      const html = compactHtml(el);
      rows.push({
        index: idx + 1,
        tag,
        src: safeSrc,
        dims: `${Math.round(r.width)}×${Math.round(r.height)}`,
        altText,
        altStatus,
        longDesc: ld.text,
        longDescSource: ld.source,
        inInteractive: ctx.inInteractive,
        interactiveTag: ctx.interactiveTag,
        context: ctx.context,
        selector,
        html,
        sc: "1.1.1"
      });
      items.push({
        selector,
        html,
        status: altStatus,
        label: `#${idx + 1} <${tag}>: ${altText}`,
        detail: ld.text ? `Long desc (${ld.source}): ${ld.text.slice(0, 120)}` : "",
        sc: "1.1.1"
      });
    });

    return {
      summary: `${els.length} image(s): ${withLongDesc} with long description, ${missingAlt} missing alt/name.`,
      items,
      rows
    };
  }

  function checkIframes() {
    const frames = Array.from(document.querySelectorAll("iframe")).filter(shouldInspect);
    const items = [];
    let missing = 0;

    frames.forEach((el) => {
      const hidden = el.getAttribute("aria-hidden") === "true" || !hasLayoutBox(el);
      const title = (el.getAttribute("title") || el.getAttribute("aria-label") || "").trim();
      const status = (!title && !hidden) ? "error" : "ok";
      if (status === "error") missing++;
      const labelText = title ? `iframe: "${title.slice(0, 28)}"` : hidden ? "iframe (hidden)" : "iframe: MISSING TITLE";
      if (hasLayoutBox(el)) addOverlay(el, labelText, status === "ok" ? COLORS.iframes : COLORS.error, { dashed: true, inside: true });
      items.push(makeItem(el, { status, label: labelText, detail: status === "error" ? "<iframe> needs a descriptive title attribute" : "", sc: "4.1.2" }));
    });

    return { summary: `${frames.length} iframe(s), ${missing} missing title.`, items };
  }

  function checkForms() {
    const sel = 'input:not([type="hidden"]), select, textarea, [role="textbox"], [role="combobox"], [role="listbox"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [role="spinbutton"]';
    const controls = Array.from(document.querySelectorAll(sel)).filter(shouldInspect);
    const items = [];
    let unlabeled = 0;

    controls.forEach((el) => {
      const name = getAccName(el);
      const placeholder = (el.getAttribute("placeholder") || "").trim();
      const ac = (el.getAttribute("autocomplete") || "").trim();
      const req = el.required || el.getAttribute("aria-required") === "true";

      let status = "ok";
      const notes = [];
      if (!name && placeholder) {
        status = "warn";
        notes.push(`Placeholder only ("${placeholder}") — needs a persistent label`);
        unlabeled++;
      } else if (!name) {
        status = "error";
        notes.push("Missing accessible label");
        unlabeled++;
      }
      if (req) notes.push("required");
      if (ac) notes.push(`autocomplete="${ac}"`);

      const badge = name ? `${el.tagName.toLowerCase()}: "${name.slice(0, 22)}"` : "UNLABELED";
      if (hasLayoutBox(el)) {
        addOverlay(el, badge, status === "ok" ? COLORS.forms : COLORS[status]);
      }
      items.push(makeItem(el, {
        status,
        label: badge,
        detail: notes.join(" · "),
        sc: status !== "ok" ? "3.3.2" : "1.3.1"
      }));
    });

    return { summary: `${controls.length} form control(s), ${unlabeled} missing proper label.`, items };
  }

  function checkLinksButtons() {
    const VAGUE = new Set(["click here", "here", "read more", "more", "learn more", "details", "link", "continue", "view"]);
    const els = Array.from(document.querySelectorAll('a, button, [role="button"], [role="link"], input[type="button"], input[type="submit"], input[type="reset"]')).filter(shouldInspect);
    const items = [];
    let flagged = 0;

    els.forEach((el) => {
      const tag = el.tagName.toLowerCase();
      const name = getAccName(el);
      const getVisText = (node) => {
        let t = "";
        node.childNodes.forEach((c) => {
          if (c.nodeType === 3) t += c.textContent;
          else if (c.nodeType === 1 && c.getAttribute("aria-hidden") !== "true") {
            const st = getComputedStyle(c);
            if (st.display !== "none" && st.visibility !== "hidden") t += " " + getVisText(c);
          }
        });
        return t.replace(/\s+/g, " ").trim();
      };
      const normTok = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
      const visibleText = getVisText(el);
      const issues = [];
      let sc = "2.4.4";

      if (!name) {
        issues.push("Empty accessible name");
        sc = "4.1.2";
      } else {
        const normName = normTok(name);
        const normVis = normTok(visibleText);
        if (normVis.length >= 2 && !normName.includes(normVis)) {
          issues.push(`Label in Name mismatch: visible "${visibleText.slice(0, 20)}" vs name "${name.slice(0, 20)}"`);
          sc = "2.5.3";
        }
        if (VAGUE.has(name.toLowerCase())) issues.push(`Vague text "${name}"`);
      }
      if (tag === "a" && !el.hasAttribute("href") && !el.getAttribute("role")) {
        issues.push("<a> without href");
        sc = "4.1.2";
      }
      if (tag === "a" && el.getAttribute("target") === "_blank" && !/new\s*(tab|window)/i.test(name)) {
        issues.push('target="_blank" without new-tab warning');
      }

      const status = !name ? "error" : issues.length ? "warn" : "ok";
      if (status !== "ok") flagged++;
      if (hasLayoutBox(el)) {
        const badge = `${tag === "a" ? "Link" : "Btn"}: ${(name || "(empty)").slice(0, 20)}${issues.length ? " !" : ""}`;
        addOverlay(el, badge, status === "ok" ? COLORS.linksButtons : COLORS[status]);
      }
      items.push(makeItem(el, { status, label: `${tag}: ${name || "(empty)"}`, detail: issues.join("; "), sc }));
    });

    return { summary: `${els.length} link/button(s), ${flagged} flagged.`, items };
  }

  function checkTabOrder() {
    const focusSel = 'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, summary, [contenteditable="true"], [tabindex]';
    const raw = Array.from(document.querySelectorAll(focusSel)).filter((el) => {
      if (isOurNode(el)) return false;
      const ti = el.getAttribute("tabindex");
      if (ti !== null && parseInt(ti, 10) < 0) return false;
      return isVisible(el);
    });

    // Sort by positive tabindex first, then DOM order
    const positive = raw.filter((e) => parseInt(e.getAttribute("tabindex") || "0", 10) > 0)
      .sort((a, b) => parseInt(a.getAttribute("tabindex"), 10) - parseInt(b.getAttribute("tabindex"), 10));
    const normal = raw.filter((e) => parseInt(e.getAttribute("tabindex") || "0", 10) <= 0);
    const ordered = positive.concat(normal);

    const items = [];
    let warnings = 0;

    ordered.forEach((el, idx) => {
      const ti = parseInt(el.getAttribute("tabindex") || "0", 10);
      const posWarn = ti > 0 ? `Positive tabindex="${ti}" disrupts natural tab order` : "";
      if (posWarn) warnings++;
      const status = posWarn ? "warn" : "ok";
      const badge = `${idx + 1}${posWarn ? ` (ti=${ti})` : ""}`;
      addOverlay(el, badge, status === "ok" ? COLORS.tabOrder : COLORS.warn, { inside: true });
      items.push(makeItem(el, {
        status,
        label: `#${idx + 1} <${el.tagName.toLowerCase()}> ${getAccName(el).slice(0, 30)}`,
        detail: posWarn,
        sc: "2.4.3"
      }));
    });

    // Detect clickable non-interactive elements
    Array.from(document.querySelectorAll("div[onclick], span[onclick], li[onclick], p[onclick], img[onclick]")).filter((el) => !isOurNode(el) && isVisible(el) && !el.hasAttribute("tabindex")).forEach((el) => {
      warnings++;
      addOverlay(el, "Non-focusable onclick!", COLORS.error);
      items.push(makeItem(el, { status: "error", label: `<${el.tagName.toLowerCase()} onclick>`, detail: "Clickable element is not keyboard focusable", sc: "2.1.1" }));
    });

    return { summary: `${ordered.length} tabbable element(s), ${warnings} focus-order/keyboard warning(s).`, items };
  }

  function checkTargetSize() {
    const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [tabindex]:not([tabindex="-1"])';
    const els = Array.from(document.querySelectorAll(sel)).filter((e) => !isOurNode(e) && isVisible(e));
    const rects = els.map((el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const inlineText = el.tagName.toLowerCase() === "a" && style.display === "inline" && !!el.closest("p, li, dd, blockquote, td");
      return { el, r, cx: r.left + r.width / 2, cy: r.top + r.height / 2, inlineText };
    });

    const items = [];
    let smallCount = 0;

    rects.forEach((item, idx) => {
      const { el, r, cx, cy, inlineText } = item;
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      if (w >= 24 && h >= 24) return;
      if (inlineText) return; // Exempt inline links in prose per WCAG 2.5.8

      // Check 24px spacing clearance from any other target
      const tooClose = rects.some((other, j) => {
        if (j === idx) return false;
        const dx = Math.max(0, Math.abs(cx - other.cx) - other.r.width / 2);
        const dy = Math.max(0, Math.abs(cy - other.cy) - other.r.height / 2);
        return Math.hypot(cx - other.cx, cy - other.cy) < 24 || (dx < 12 && dy < 12 && Math.hypot(cx - other.cx, cy - other.cy) < 24);
      });

      smallCount++;
      const status = tooClose ? "error" : "warn";
      const badge = `${w}×${h}px${tooClose ? " <24!" : " <24"}`;
      addOverlay(el, badge, COLORS[status]);
      items.push(makeItem(el, {
        status,
        label: `${w}×${h} px <${el.tagName.toLowerCase()}> ${getAccName(el).slice(0, 26)}`,
        detail: tooClose ? "Smaller than 24×24 CSS px without 24px spacing clearance" : "Smaller than 24×24 CSS px (verify spacing exception)",
        sc: "2.5.8"
      }));
    });

    return { summary: `${smallCount} undersized target(s) (< 24×24 px) out of ${els.length} controls.`, items };
  }

  function checkTextSpacing() {
    let style = document.getElementById(SIM_STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = SIM_STYLE_ID;
      document.head.appendChild(style);
    }
    const rules = [];
    if (activeChecks.includes("textSpacing")) {
      rules.push(`* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }`);
    }
    if (activeChecks.includes("grayscale")) {
      rules.push(`html { filter: grayscale(100%) !important; }`);
    }
    style.textContent = rules.join("\n");

    if (!activeChecks.includes("textSpacing")) return null;

    // Detect clipped containers
    const clipped = [];
    Array.from(document.querySelectorAll("p, span, a, button, div, h1, h2, h3, h4, label, li")).forEach((el) => {
      if (isOurNode(el) || !hasLayoutBox(el)) return;
      const st = getComputedStyle(el);
      if ((st.overflowX === "hidden" || st.overflowY === "hidden" || st.textOverflow === "ellipsis") &&
          (el.scrollWidth > el.clientWidth + 3 || el.scrollHeight > el.clientHeight + 3) &&
          (el.textContent || "").trim()) {
        clipped.push(el);
      }
    });

    const items = clipped.slice(0, 40).map((el) => {
      addOverlay(el, "Clipped text!", COLORS.textSpacing);
      return makeItem(el, {
        status: "warn",
        label: `Potential clipping in <${el.tagName.toLowerCase()}>`,
        detail: `scroll(${el.scrollWidth}×${el.scrollHeight}) > client(${el.clientWidth}×${el.clientHeight})`,
        sc: "1.4.12"
      });
    });
    return { summary: `Text spacing applied. ${clipped.length} element(s) show potential clipping.`, items };
  }

  function updateFocusBanner(target) {
    if (!shadowRoot) return;
    if (!focusTrackerEl) {
      focusTrackerEl = document.createElement("div");
      focusTrackerEl.className = "focus-banner";
      shadowRoot.appendChild(focusTrackerEl);
    }
    if (!target || target === document.body || target === document.documentElement) {
      focusTrackerEl.textContent = "Focus tracker active — press Tab on the page.";
      return;
    }
    const name = getAccName(target) || "(no accessible name)";
    const r = target.getBoundingClientRect();
    let obscured = false;
    if (r.width > 0 && r.height > 0) {
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (topEl && !target.contains(topEl) && !topEl.contains(target) && !isOurNode(topEl)) obscured = true;
    }
    focusTrackerEl.textContent = `Focused: <${target.tagName.toLowerCase()}> "${name.slice(0, 45)}"${obscured ? " ⚠ OBSCURED" : ""}`;
  }

  function onFocusIn(e) {
    if (activeChecks.includes("focusHighlight")) updateFocusBanner(e.target);
  }

  function checkFocusHighlight() {
    let style = document.getElementById(FOCUS_STYLE_ID);
    if (activeChecks.includes("focusHighlight")) {
      if (!style) {
        style = document.createElement("style");
        style.id = FOCUS_STYLE_ID;
        style.textContent = `:focus, :focus-visible { outline: 3px solid #f97316 !important; outline-offset: 2px !important; box-shadow: 0 0 0 6px rgba(255,255,255,0.92) !important; }`;
        document.head.appendChild(style);
      }
      updateFocusBanner(document.activeElement);
      return { summary: "High-visibility focus indicator and live focus tracker active (checks 2.4.7 & 2.4.11).", items: [] };
    } else if (style) {
      style.remove();
    }
    focusTrackerEl = null;
    return null;
  }

  function checkLangAttrs() {
    const htmlLang = (document.documentElement.getAttribute("lang") || "").trim();
    const xmlLang = (document.documentElement.getAttribute("xml:lang") || "").trim();
    const parts = Array.from(document.querySelectorAll("body [lang]")).filter((e) => !isOurNode(e));
    const items = [];

    if (!htmlLang && !xmlLang) {
      items.push(makeItem(document.documentElement, {
        status: "error",
        label: "<html> missing lang attribute",
        detail: "Page language is not declared (WCAG 3.1.1)",
        sc: "3.1.1"
      }));
    } else {
      items.push(makeItem(document.documentElement, {
        status: "ok",
        label: `Page lang="${htmlLang || xmlLang}"`,
        detail: "",
        sc: "3.1.1"
      }));
    }

    parts.forEach((el) => {
      const val = (el.getAttribute("lang") || "").trim();
      const status = val ? "ok" : "warn";
      if (hasLayoutBox(el)) addOverlay(el, `lang="${val || "(empty)"}"`, status === "ok" ? COLORS.langAttrs : COLORS.warn);
      items.push(makeItem(el, {
        status,
        label: `<${el.tagName.toLowerCase()} lang="${val}"> ${getAccName(el).slice(0, 30)}`,
        detail: val ? "" : "Empty lang attribute",
        sc: "3.1.2"
      }));
    });

    return { summary: `Page lang="${htmlLang || xmlLang || "(missing)"}"; ${parts.length} inline [lang] element(s).`, items };
  }

  function renderAll(collectResults) {
    if (!activeChecks.length) {
      cleanupAll();
      return {};
    }
    if (domObserver) domObserver.disconnect();
    ensureRoot();
    focusTrackerEl = null;
    const results = {};

    const runners = {
      headings: checkHeadings,
      landmarks: checkLandmarks,
      lists: checkLists,
      tables: checkTables,
      readingOrder: checkReadingOrder,
      images: checkImages,
      imageLongDesc: checkImageLongDesc,
      iframes: checkIframes,
      forms: checkForms,
      linksButtons: checkLinksButtons,
      tabOrder: checkTabOrder,
      targetSize: checkTargetSize,
      langAttrs: checkLangAttrs
    };

    // Run CSS simulations first so layout checks (e.g. textSpacing clipping) measure after CSS is applied
    const tsRes = checkTextSpacing();
    if (tsRes && collectResults) results.textSpacing = tsRes;
    if (activeChecks.includes("grayscale") && collectResults) {
      results.grayscale = { summary: "Grayscale filter active (use to verify 1.4.1 Use of Color).", items: [] };
    }
    const fhRes = checkFocusHighlight();
    if (fhRes && collectResults) results.focusHighlight = fhRes;

    activeChecks.forEach((key) => {
      if (runners[key]) {
        const res = runners[key]();
        if (collectResults) results[key] = res;
      }
    });

    if (activeChecks.includes("gradientContrast") && lastContrastOverlays.length) {
      lastContrastOverlays.forEach((ov) => {
        try {
          const el = document.querySelector(ov.selector);
          if (el && hasLayoutBox(el)) {
            addOverlay(el, ov.badge, ov.status === "ok" ? COLORS.ok : COLORS[ov.status], { inside: true });
          }
        } catch (e) { /* ignore */ }
      });
    }

    if (activeChecks.includes("gradientContrast")) {
      bindHoverContrast();
    } else {
      unbindHoverContrast();
    }
    if (activeChecks.includes("apgMonitor")) {
      bindApgMonitor();
      if (collectResults) {
        const errs = apgLog.filter((x) => x.status === "error").length;
        const warns = apgLog.filter((x) => x.status === "warn").length;
        results.apgMonitor = {
          summary: apgLog.length
            ? `Recorded ${apgLog.length} interaction(s): ${errs} issue(s), ${warns} warning(s).`
            : "Monitor active — click or press Enter/Space/Arrows/Esc on accordions, tabs, menus, modals, switches, or sliders.",
          items: apgLog.slice()
        };
      }
    } else {
      unbindApgMonitor();
    }

    bindListeners();
    syncObserver();
    return results;
  }

  function parseRgbaColor(str) {
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i.exec(str || "");
    if (!m) return { r: 0, g: 0, b: 0, a: 1 };
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] !== undefined ? Number(m[4]) : 1 };
  }

  function hexFromRgb(r, g, b) {
    return "#" + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  function relLum(r, g, b) {
    const f = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }

  function contrastRatioRgb(fg, bg) {
    const a = fg.a !== undefined ? fg.a : 1;
    const fr = a < 1 ? a * fg.r + (1 - a) * bg.r : fg.r;
    const fgG = a < 1 ? a * fg.g + (1 - a) * bg.g : fg.g;
    const fb = a < 1 ? a * fg.b + (1 - a) * bg.b : fg.b;
    const l1 = relLum(fr, fgG, fb);
    const l2 = relLum(bg.r, bg.g, bg.b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function findHoveredTextTarget(x, y) {
    const hit = document.elementFromPoint(x, y);
    if (!hit || isOurNode(hit)) return null;
    if (document.caretRangeFromPoint) {
      try {
        const range = document.caretRangeFromPoint(x, y);
        if (range && range.startContainer && range.startContainer.nodeType === 3 &&
            range.startContainer.nodeValue && range.startContainer.nodeValue.trim()) {
          const rng = document.createRange();
          rng.selectNodeContents(range.startContainer);
          const rect = rng.getBoundingClientRect();
          if (x >= rect.left - 14 && x <= rect.right + 14 && y >= rect.top - 14 && y <= rect.bottom + 14) {
            const p = range.startContainer.parentElement;
            if (p && !isOurNode(p)) return p;
          }
        }
      } catch (e) { /* ignore */ }
    }
    const tag = hit.tagName.toLowerCase();
    if (["input", "textarea", "select", "button", "a"].includes(tag)) return hit;
    const hasDirectText = Array.from(hit.childNodes).some((n) => n.nodeType === 3 && n.nodeValue && n.nodeValue.trim());
    return hasDirectText ? hit : null;
  }

  function hideHoverTooltip() {
    if (hoverTooltipEl) hoverTooltipEl.style.display = "none";
  }

  function positionHoverTooltip(x, y) {
    if (!hoverTooltipEl) return;
    hoverTooltipEl.style.display = "block";
    const r = hoverTooltipEl.getBoundingClientRect();
    let left = x + 16;
    let top = y + 16;
    if (left + r.width > window.innerWidth - 8) left = Math.max(8, x - r.width - 14);
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, y - r.height - 14);
    hoverTooltipEl.style.left = left + "px";
    hoverTooltipEl.style.top = top + "px";
  }

  function updateHoverTooltip() {
    if (!activeChecks.includes("gradientContrast") || !lastMouseEvent || !shadowRoot) return;
    const { clientX: x, clientY: y } = lastMouseEvent;
    const target = contrastFocusActive && contrastFocusTarget && document.activeElement === contrastFocusTarget
      ? contrastFocusTarget
      : findHoveredTextTarget(x, y);
    if (!target) {
      liveHoverTarget = null;
      liveHoverCanvas = null;
      liveHoverCtx = null;
      clearTimeout(liveHoverTimer);
      hideHoverTooltip();
      return;
    }

    const interEl = target.closest('a, button, [role="button"], [role="link"], [role="menuitem"], [role="tab"], summary, label, input, select, textarea');
    if (interEl !== liveHoverTarget) {
      liveHoverTarget = interEl || null;
      liveHoverCanvas = null;
      liveHoverCtx = null;
      clearTimeout(liveHoverTimer);
      if (interEl) {
        liveHoverTimer = setTimeout(() => {
          if (!activeChecks.includes("gradientContrast") || liveHoverTarget !== interEl) return;
          try {
            chrome.runtime.sendMessage({ type: "a11y-smart-need-contrast-snapshot", forHoverTarget: true }, () => { void chrome.runtime.lastError; });
          } catch (e) { /* ignore */ }
        }, 450);
      }
    }

    const useLive = !!(interEl && interEl === liveHoverTarget && liveHoverCtx && liveHoverCanvas);
    const activeC = useLive ? liveHoverCanvas : hoverCanvas;
    const activeCtx = useLive ? liveHoverCtx : hoverCtx;
    const activeSX = useLive ? liveHoverScaleX : hoverScaleX;
    const activeSY = useLive ? liveHoverScaleY : hoverScaleY;

    if (!hoverTooltipEl) {
      hoverTooltipEl = document.createElement("div");
      hoverTooltipEl.className = "contrast-tooltip";
      hoverTooltipEl.setAttribute("role", "status");
      hoverTooltipEl.setAttribute("aria-atomic", "true");
      shadowRoot.appendChild(hoverTooltipEl);
    }

    hoverTooltipEl.setAttribute("aria-live", contrastFocusActive ? "polite" : "off");
    const st = getComputedStyle(target);
    const fs = parseFloat(st.fontSize || "16") || 16;
    const fw = parseInt(st.fontWeight || "400", 10) || 400;
    const fsRound = Math.round(fs * 10) / 10;
    const isLarge = fs >= 24 || (fs >= 18.66 && fw >= 700);
    const threshold = isLarge ? 3.0 : 4.5;
    const isTextClip = st.backgroundClip === "text" || st.webkitBackgroundClip === "text";
    const fill = st.webkitTextFillColor ? parseRgbaColor(st.webkitTextFillColor) : null;
    const fg = (fill && fill.a > 0.05) ? fill : parseRgbaColor(st.color);

    if (!activeCtx || !activeC) {
      hoverTooltipEl.innerHTML = `<div class="ct-row"><span class="ct-pill ct-info">Sampling...</span></div><div class="ct-muted">${fsRound}px · weight ${fw}</div>`;
      positionHoverTooltip(x, y);
      return;
    }

    const rad = 7;
    const sx1 = Math.max(0, Math.floor((x - rad) * activeSX));
    const sy1 = Math.max(0, Math.floor((y - rad) * activeSY));
    const sx2 = Math.min(activeC.width, Math.ceil((x + rad) * activeSX));
    const sy2 = Math.min(activeC.height, Math.ceil((y + rad) * activeSY));
    const pixels = [];
    if (sx2 > sx1 && sy2 > sy1) {
      const data = activeCtx.getImageData(sx1, sy1, sx2 - sx1, sy2 - sy1).data;
      for (let i = 0; i < data.length; i += 4) {
        pixels.push({ r: data[i], g: data[i + 1], b: data[i + 2] });
      }
    }
    if (!pixels.length) { hideHoverTooltip(); return; }

    if (isTextClip || fg.a < 0.05) {
      const byLum = pixels.slice().sort((a, b) => relLum(a.r, a.g, a.b) - relLum(b.r, b.g, b.b));
      const dark = byLum[0];
      const light = byLum[byLum.length - 1];
      const ratio = Math.round(contrastRatioRgb(dark, light) * 100) / 100;
      const pass = ratio >= threshold;
      const aaaThreshold = isLarge ? 4.5 : 7.0;
      const aaaPass = ratio >= aaaThreshold;
      hoverTooltipEl.innerHTML =
        `<div class="ct-row"><span class="ct-pill ${pass ? "ct-pass" : "ct-info"}">AA ${pass ? "Pass" : "Review"}</span><span class="ct-pill ${aaaPass ? "ct-pass" : "ct-info"}">AAA ${aaaPass ? "Pass" : "Not met"}</span><strong>${ratio}:1 sample</strong></div>` +
        `<div class="ct-row"><span class="ct-swatch" style="background:${hexFromRgb(dark.r, dark.g, dark.b)}"></span><span>${hexFromRgb(dark.r, dark.g, dark.b)}</span>` +
        `<span class="ct-swatch" style="background:${hexFromRgb(light.r, light.g, light.b)}"></span><span>${hexFromRgb(light.r, light.g, light.b)}</span></div>` +
        `<div class="ct-muted">${fsRound}px · weight ${fw} · sampled gradient colours; verify rendered text and background manually.</div>`;
      positionHoverTooltip(x, y);
      return;
    }

    const fgClose = (bg) => Math.hypot(bg.r - fg.r, bg.g - fg.g, bg.b - fg.b) < 38;
    const nonFg = pixels.filter((p) => !fgClose(p));
    const bgPool = nonFg.length > pixels.length * 0.35 ? nonFg : pixels;
    const scored = bgPool.map((bg) => ({ bg, ratio: contrastRatioRgb(fg, bg) })).sort((a, b) => a.ratio - b.ratio);
    const lo = scored[Math.min(scored.length - 1, Math.floor(scored.length * 0.1))];
    const med = scored[Math.floor(scored.length * 0.5)];
    const hi = scored[Math.max(0, Math.floor(scored.length * 0.9) - 1)];

    const minR = Math.round(lo.ratio * 100) / 100;
    const medR = Math.round(med.ratio * 100) / 100;
    const maxR = Math.round(hi.ratio * 100) / 100;
    const pass = minR >= threshold;
    const aaaThreshold = isLarge ? 4.5 : 7.0;
    const aaaPass = minR >= aaaThreshold;
    const fgHex = hexFromRgb(fg.r, fg.g, fg.b);
    const bgHex = hexFromRgb(med.bg.r, med.bg.g, med.bg.b);
    const ratioText = Math.abs(maxR - minR) >= 0.4 ? `${medR}:1 (${minR}–${maxR})` : `${medR}:1`;
    const stateTag = useLive ? ` <span class="ct-muted">(:hover)</span>` : "";

    hoverTooltipEl.innerHTML =
      `<div class="ct-row"><span class="ct-pill ${pass ? "ct-pass" : "ct-fail"}">AA ${pass ? "Pass" : "Fail"}</span><span class="ct-pill ${aaaPass ? "ct-pass" : "ct-info"}">AAA ${aaaPass ? "Pass" : "Not met"}</span><strong>${ratioText}</strong>${stateTag}</div>` +
      `<div class="ct-row"><span class="ct-swatch" style="background:${fgHex}"></span><span>FG ${fgHex}</span>` +
      `<span class="ct-swatch" style="background:${bgHex}"></span><span>BG ${bgHex}</span></div>` +
      `<div class="ct-muted">${fsRound}px · weight ${fw} · ${isLarge ? "Large" : "Normal"} text · AA ${threshold}:1 · AAA ${aaaThreshold}:1 · text only</div>`;
    positionHoverTooltip(x, y);
  }

  function onHoverMouseMove(e) {
    contrastPointerActive = true;
    contrastFocusActive = false;
    contrastFocusTarget = null;
    lastMouseEvent = { clientX: e.clientX, clientY: e.clientY };
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = null;
      updateHoverTooltip();
    });
  }

  function onContrastFocusIn(e) {
    const target = e.target;
    if (!target || isOurNode(target) || !target.getBoundingClientRect) return;
    const tag = target.tagName && target.tagName.toLowerCase();
    const hasDirectText = Array.from(target.childNodes || []).some((n) => n.nodeType === 3 && n.nodeValue && n.nodeValue.trim());
    if (!["input", "textarea", "select", "button", "a"].includes(tag) && !hasDirectText) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    contrastPointerActive = false;
    contrastFocusActive = true;
    contrastFocusTarget = target;
    lastMouseEvent = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    if (hoverRaf) cancelAnimationFrame(hoverRaf);
    hoverRaf = requestAnimationFrame(() => { hoverRaf = null; updateHoverTooltip(); });
  }

  function onContrastFocusOut(e) {
    if (e.target !== contrastFocusTarget) return;
    contrastFocusTarget = null;
    contrastFocusActive = false;
    if (!contrastPointerActive) {
      lastMouseEvent = null;
      contrastPointerActive = false;
      hideHoverTooltip();
    }
  }

  function requestFreshSnapshot() {
    if (!activeChecks.includes("gradientContrast")) return;
    hideHoverTooltip();
    clearTimeout(snapshotRefreshTimer);
    snapshotRefreshTimer = setTimeout(() => {
      if (!activeChecks.includes("gradientContrast")) return;
      try {
        chrome.runtime.sendMessage({ type: "a11y-smart-need-contrast-snapshot" }, () => { void chrome.runtime.lastError; });
      } catch (e) { /* ignore */ }
    }, 450);
  }

  function bindHoverContrast() {
    if (!document.getElementById(HOVER_CURSOR_STYLE_ID)) {
      const s = document.createElement("style");
      s.id = HOVER_CURSOR_STYLE_ID;
      s.textContent = "*, *::before, *::after { cursor: crosshair !important; }";
      (document.head || document.documentElement).appendChild(s);
    }
    if (hoverListenersBound) return;
    hoverListenersBound = true;
    document.addEventListener("mousemove", onHoverMouseMove, true);
    document.addEventListener("focusin", onContrastFocusIn, true);
    document.addEventListener("focusout", onContrastFocusOut, true);
    document.addEventListener("mouseleave", hideHoverTooltip, true);
    window.addEventListener("scroll", requestFreshSnapshot, { passive: true, capture: true });
    window.addEventListener("resize", requestFreshSnapshot, { passive: true });
  }

  function unbindHoverContrast() {
    const curStyle = document.getElementById(HOVER_CURSOR_STYLE_ID);
    if (curStyle) curStyle.remove();
    if (!hoverListenersBound) return;
    hoverListenersBound = false;
    document.removeEventListener("mousemove", onHoverMouseMove, true);
    document.removeEventListener("focusin", onContrastFocusIn, true);
    document.removeEventListener("focusout", onContrastFocusOut, true);
    document.removeEventListener("mouseleave", hideHoverTooltip, true);
    window.removeEventListener("scroll", requestFreshSnapshot, true);
    window.removeEventListener("resize", requestFreshSnapshot);
    if (hoverRaf) { cancelAnimationFrame(hoverRaf); hoverRaf = null; }
    clearTimeout(snapshotRefreshTimer);
    clearTimeout(liveHoverTimer);
    hoverCanvas = null;
    hoverCtx = null;
    liveHoverCanvas = null;
    liveHoverCtx = null;
    liveHoverTarget = null;
    hoverTooltipEl = null;
    lastMouseEvent = null;
    contrastFocusTarget = null;
    contrastFocusActive = false;
    contrastPointerActive = false;
  }

  function syncObserver() {
    if (!autoWatch || !activeChecks.length || !document.body) {
      if (domObserver) { domObserver.disconnect(); domObserver = null; }
      clearTimeout(watchTimer);
      return;
    }
    if (!domObserver) {
      domObserver = new MutationObserver((mutations) => {
        const relevant = mutations.some((m) => {
          const t = m.target;
          if (!t || isOurNode(t)) return false;
          if (t.id === SIM_STYLE_ID || t.id === FOCUS_STYLE_ID || t.id === "a11y-smart-hl-style") return false;
          if (m.type === "attributes" && m.attributeName === "data-a11y-smart-hl") return false;
          return true;
        });
        if (!relevant) return;
        clearTimeout(watchTimer);
        watchTimer = setTimeout(() => {
          if (!activeChecks.length || !autoWatch) return;
          const results = renderAll(true);
          try {
            chrome.runtime.sendMessage({ type: "a11y-smart-inspect-dom-changed", results }, () => { void chrome.runtime.lastError; });
          } catch (e) { /* ignore */ }
        }, 350);
      });
    }
    domObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "hidden", "aria-hidden", "aria-expanded", "style", "class"]
    });
  }

  function scheduleReposition() {
    if (!activeChecks.length || rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      renderAll(false);
    });
  }

  function bindListeners() {
    if (listenersBound) return;
    listenersBound = true;
    window.addEventListener("resize", scheduleReposition, { passive: true });
    window.addEventListener("scroll", scheduleReposition, { passive: true, capture: true });
    document.addEventListener("focusin", onFocusIn, true);
  }

  function unbindListeners() {
    if (!listenersBound) return;
    listenersBound = false;
    window.removeEventListener("resize", scheduleReposition);
    window.removeEventListener("scroll", scheduleReposition, true);
    document.removeEventListener("focusin", onFocusIn, true);
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  }

  function findInteractiveTarget(raw) {
    if (!raw || raw.nodeType !== 1 || isOurNode(raw)) return null;
    const hit = raw.closest(
      'button, a, summary, input, select, textarea, ' +
      '[role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"], ' +
      '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], ' +
      '[role="combobox"], [role="slider"], [role="spinbutton"], [role="treeitem"], ' +
      '[aria-expanded], [aria-pressed], [aria-selected], [aria-checked], [aria-haspopup], [popovertarget], [onclick]'
    );
    return (hit && !isOurNode(hit)) ? hit : raw;
  }

  function snapshotOpenDialogs() {
    return new Set(
      Array.from(document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]'))
        .filter((d) => !isOurNode(d) && hasLayoutBox(d))
    );
  }

  function snapshotControlsState(el) {
    const ctrlAttr = (el.getAttribute("aria-controls") || "").trim();
    const controlled = ctrlAttr ? ctrlAttr.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean) : [];
    const details = el.tagName === "SUMMARY" ? el.closest("details") : null;
    return {
      tag: el.tagName.toLowerCase(),
      role: (el.getAttribute("role") || "").toLowerCase(),
      tabIndex: el.tabIndex,
      name: getAccName(el),
      expanded: el.getAttribute("aria-expanded"),
      selected: el.getAttribute("aria-selected"),
      checked: el.getAttribute("aria-checked"),
      pressed: el.getAttribute("aria-pressed"),
      valuenow: el.getAttribute("aria-valuenow"),
      haspopup: el.getAttribute("aria-haspopup"),
      controls: ctrlAttr,
      controlledVis: controlled.map((c) => hasLayoutBox(c)),
      detailsOpen: details ? details.open : null,
      activeBefore: document.activeElement,
      openDialogs: snapshotOpenDialogs(),
      openMenus: new Set(Array.from(document.querySelectorAll('[role="menu"], [role="listbox"]')).filter((m) => !isOurNode(m) && hasLayoutBox(m)))
    };
  }

  function showApgToast(entry) {
    if (!shadowRoot || !activeChecks.includes("apgMonitor")) return;
    if (!apgToastEl) {
      apgToastEl = document.createElement("div");
      shadowRoot.appendChild(apgToastEl);
    }
    const cls = entry.status === "error" ? "err" : entry.status === "warn" ? "warn" : "ok";
    const pillCls = entry.status === "error" ? "ct-fail" : entry.status === "warn" ? "ct-info" : "ct-pass";
    const pillTxt = entry.status === "error" ? "APG Fail" : entry.status === "warn" ? "APG Check" : "APG OK";
    apgToastEl.className = `apg-toast ${cls}`;
    apgToastEl.replaceChildren();
    const row = document.createElement("div");
    row.className = "ct-row";
    const pill = document.createElement("span");
    pill.className = `ct-pill ${pillCls}`;
    pill.textContent = pillTxt;
    const title = document.createElement("strong");
    title.textContent = entry.pattern;
    row.append(pill, title);
    const msg = document.createElement("div");
    msg.textContent = entry.detail || entry.label;
    apgToastEl.append(row, msg);
    apgToastEl.style.display = "block";
    clearTimeout(apgToastTimer);
    apgToastTimer = setTimeout(() => { if (apgToastEl) apgToastEl.style.display = "none"; }, 6000);
  }

  function evaluateApgInteraction(el, evKind, keyName, pre, muts) {
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute("role") || "").toLowerCase();
    const afterExp = el.getAttribute("aria-expanded");
    const afterSel = el.getAttribute("aria-selected");
    const afterChk = el.getAttribute("aria-checked");
    const afterPrs = el.getAttribute("aria-pressed");
    const afterVal = el.getAttribute("aria-valuenow");
    const name = getAccName(el);
    const details = tag === "summary" ? el.closest("details") : null;
    const afterDialogs = snapshotOpenDialogs();
    const afterMenus = new Set(Array.from(document.querySelectorAll('[role="menu"], [role="listbox"]')).filter((m) => !isOurNode(m) && hasLayoutBox(m)));

    const openedDialogs = Array.from(afterDialogs).filter((d) => !pre.openDialogs.has(d));
    const closedDialogs = Array.from(pre.openDialogs).filter((d) => !afterDialogs.has(d));
    const openedMenus = Array.from(afterMenus).filter((m) => !pre.openMenus.has(m));
    const closedMenus = Array.from(pre.openMenus).filter((m) => !afterMenus.has(m));

    const ctrlEls = pre.controls ? pre.controls.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean) : [];
    const missingControlIds = pre.controls ? pre.controls.split(/\s+/).filter((id) => !document.getElementById(id)) : [];
    const controlledChanged = ctrlEls.some((c, i) => hasLayoutBox(c) !== pre.controlledVis[i]);
    const attrVisChanged = Array.from(muts.attrChanges.entries()).some(([node, wasVis]) => {
      if (!node || !node.isConnected || node === el) return false;
      return hasLayoutBox(node) !== wasVis;
    });
    const contentRevealedOrHidden = attrVisChanged || muts.addedVisible.length > 0 || muts.removedCount > 0 || controlledChanged;
    const attrChanged = afterExp !== pre.expanded || afterSel !== pre.selected || afterChk !== pre.checked ||
      afterPrs !== pre.pressed || afterVal !== pre.valuenow || (details && details.open !== pre.detailsOpen);

    // Ignore plain clicks on inert document body/headings/text when in auto mode
    const isInteractiveTag = ["button", "a", "summary", "input", "select", "textarea"].includes(tag) ||
      ["button", "link", "tab", "checkbox", "switch", "radio", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "combobox", "slider", "spinbutton", "treeitem"].includes(role) ||
      pre.expanded !== null || pre.pressed !== null || pre.selected !== null || pre.checked !== null || el.hasAttribute("popovertarget");
    if (apgWidgetType === "auto" && !isInteractiveTag && !contentRevealedOrHidden && !attrChanged && !openedDialogs.length && !closedDialogs.length) {
      return;
    }

    const errors = [];
    const warns = [];
    const okNotes = [];
    let sc = "4.1.2";
    let pattern = "Interactive Control";

    if (!name && !["input", "select", "textarea"].includes(tag)) {
      errors.push("Missing accessible name (4.1.2)");
    }

    const SEMANTIC_INTERACTIVE = new Set(["button", "a", "summary", "input", "select", "textarea"]);
    const INTERACTIVE_ROLES = new Set(["button", "link", "tab", "checkbox", "switch", "radio", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "combobox", "slider", "spinbutton", "treeitem"]);
    if (!SEMANTIC_INTERACTIVE.has(tag) && !INTERACTIVE_ROLES.has(role) && (apgWidgetType !== "auto" || contentRevealedOrHidden || attrChanged || openedDialogs.length)) {
      errors.push(`<${tag}> acted as an interactive control without a native <button>/<a> or interactive ARIA role (4.1.2)`);
      if (el.tabIndex < 0) {
        errors.push(`<${tag}> is not keyboard focusable (missing tabindex="0") (2.1.1)`);
        sc = "2.1.1";
      }
    }

    const ROVING_ROLES = new Set(["tab", "radio", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "treeitem"]);
    if (INTERACTIVE_ROLES.has(role) && !SEMANTIC_INTERACTIVE.has(tag) && el.tabIndex < 0 && !ROVING_ROLES.has(role)) {
      warns.push(`role="${role}" is not keyboard focusable (missing tabindex="0") (2.1.1)`);
    }

    const mode = apgWidgetType;

    // Pattern 1: Tabs
    if (mode === "tabs" || (mode === "auto" && role === "tab")) {
      pattern = "Tabs (APG 1.2)";
      if (role !== "tab") errors.push(`Expected role="tab" (found ${role ? `role="${role}"` : `<${tag}>`}) (4.1.2)`);
      const tablist = el.closest('[role="tablist"]');
      if (!tablist) warns.push('Tab is not inside a [role="tablist"] (1.3.1)');
      if (afterSel === null) {
        errors.push('Tab is missing aria-selected="true"/"false" (4.1.2)');
      } else if (evKind === "click" && afterSel !== "true") {
        errors.push(`Activated tab has aria-selected="${afterSel}" instead of "true" (4.1.2)`);
      } else if (afterSel !== pre.selected) {
        okNotes.push(`aria-selected="${afterSel}"`);
      } else {
        okNotes.push(`aria-selected="${afterSel}"`);
      }
      if (tablist) {
        const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
        const badRoving = tabs.filter((t) => t !== el && t.getAttribute("aria-selected") !== "true" && t.tabIndex >= 0);
        if (badRoving.length && el.getAttribute("aria-selected") === "true") {
          warns.push(`APG Tabs recommend roving tabindex (-1 on ${badRoving.length} inactive tab(s)) (2.4.3)`);
        }
      }
      if (!pre.controls) warns.push('Tab missing aria-controls pointing to its [role="tabpanel"] (1.3.1)');
      else if (missingControlIds.length) errors.push(`aria-controls target #${missingControlIds.join(", #")} not found`);
      else if (ctrlEls.some((c) => c.getAttribute("role") !== "tabpanel")) warns.push('Controlled panel is missing role="tabpanel" (1.3.1)');
      else okNotes.push("aria-controls panel verified");
    }

    // Pattern 2: Checkbox / Switch
    else if (mode === "checkbox" || (mode === "auto" && (role === "checkbox" || role === "switch"))) {
      pattern = role === "switch" ? "Switch (APG 1.2)" : "Checkbox / Switch (APG 1.2)";
      if (tag === "input" && el.type === "checkbox") {
        okNotes.push(`Native <input type="checkbox"> checked=${el.checked}`);
      } else {
        if (role !== "checkbox" && role !== "switch") errors.push(`Expected role="checkbox" or role="switch" (4.1.2)`);
        if (afterChk === null) errors.push(`Control is missing aria-checked (4.1.2)`);
        else if (afterChk === pre.checked && (evKind === "click" || keyName === " ")) errors.push(`aria-checked stayed "${afterChk}" on activation (4.1.2)`);
        else if (afterChk !== pre.checked) okNotes.push(`aria-checked toggled "${pre.checked}" → "${afterChk}"`);
      }
    }

    // Pattern 3: Button / Toggle Button
    else if (mode === "button" || (mode === "auto" && (pre.pressed !== null || afterPrs !== null || (role === "button" && !contentRevealedOrHidden && pre.expanded === null && afterExp === null && !openedDialogs.length && !openedMenus.length)))) {
      pattern = (pre.pressed !== null || afterPrs !== null) ? "Toggle Button (APG 1.2)" : "Button (APG 1.2)";
      if (tag !== "button" && !(tag === "input" && ["button", "submit", "reset"].includes(el.type)) && role !== "button") {
        errors.push(`Expected <button> or role="button" (4.1.2)`);
      }
      if (role === "button" && !SEMANTIC_INTERACTIVE.has(tag) && evKind === "key" && (keyName === "Enter" || keyName === " ") && !contentRevealedOrHidden && !attrChanged && !openedDialogs.length) {
        errors.push(`Custom role="button" did not respond to ${keyName === " " ? "Space" : "Enter"} key (2.1.1)`);
        sc = "2.1.1";
      }
      if (pre.pressed !== null || afterPrs !== null) {
        if (afterPrs === pre.pressed) errors.push(`aria-pressed stayed "${afterPrs}" on activation (4.1.2)`);
        else okNotes.push(`aria-pressed toggled "${pre.pressed}" → "${afterPrs}"`);
      } else if (!errors.length) {
        okNotes.push("Button semantics verified");
      }
    }

    // Pattern 4: Radio Group
    else if (mode === "radiogroup" || (mode === "auto" && role === "radio")) {
      pattern = "Radio Group (APG 1.2)";
      if (tag === "input" && el.type === "radio") {
        okNotes.push(`Native radio checked=${el.checked}`);
      } else {
        if (role !== "radio") errors.push('Expected role="radio" (4.1.2)');
        const rg = el.closest('[role="radiogroup"]');
        if (!rg) warns.push('role="radio" is not inside [role="radiogroup"] (1.3.1)');
        else if (!getAccName(rg)) warns.push('[role="radiogroup"] is missing an accessible name (1.3.1 / 4.1.2)');
        if (afterChk === null) errors.push('role="radio" is missing aria-checked (4.1.2)');
        else if (afterChk !== "true" && evKind === "click") warns.push(`Clicked radio has aria-checked="${afterChk}"`);
        else okNotes.push(`aria-checked="${afterChk}"`);
      }
    }

    // Pattern 5: Slider / Spinbutton
    else if (mode === "slider" || (mode === "auto" && (role === "slider" || role === "spinbutton"))) {
      pattern = role === "spinbutton" ? "Spinbutton (APG 1.2)" : "Slider (APG 1.2)";
      if (role !== "slider" && role !== "spinbutton" && tag !== "input") errors.push('Expected role="slider" or role="spinbutton" (4.1.2)');
      if (tag !== "input" && afterVal === null) errors.push(`Control is missing aria-valuenow (4.1.2)`);
      if (tag !== "input" && (!el.hasAttribute("aria-valuemin") || !el.hasAttribute("aria-valuemax"))) warns.push(`Missing aria-valuemin or aria-valuemax (4.1.2)`);
      if (evKind === "key" && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(keyName) && afterVal === pre.valuenow) {
        errors.push(`aria-valuenow stayed "${afterVal}" after ${keyName} key (4.1.2 / 2.1.1)`);
      } else if (afterVal !== pre.valuenow) {
        okNotes.push(`aria-valuenow "${pre.valuenow}" → "${afterVal}"`);
      }
    }

    // Pattern 6: Tree View
    else if (mode === "tree" || (mode === "auto" && role === "treeitem")) {
      pattern = "Tree View (APG 1.2)";
      if (role !== "treeitem") errors.push('Expected role="treeitem" (4.1.2)');
      if (!el.closest('[role="tree"]')) warns.push('role="treeitem" is not inside [role="tree"] (1.3.1)');
      if (el.querySelector('[role="group"]') && afterExp === null) errors.push("Expandable treeitem missing aria-expanded (4.1.2)");
      if (afterExp !== pre.expanded) okNotes.push(`aria-expanded "${pre.expanded}" → "${afterExp}"`);
    }

    // Pattern 7: Combobox / Listbox
    else if (mode === "combobox" || (mode === "auto" && role === "combobox")) {
      pattern = "Combobox (APG 1.2)";
      if (role !== "combobox") errors.push('Expected role="combobox" (4.1.2)');
      if (afterExp === null) errors.push('Combobox is missing aria-expanded (4.1.2)');
      if (!pre.controls) warns.push('Combobox missing aria-controls pointing to popup listbox (4.1.2)');
      if (afterExp !== pre.expanded) okNotes.push(`aria-expanded "${pre.expanded}" → "${afterExp}"`);
    } else if (mode === "listbox" || (mode === "auto" && role === "option")) {
      pattern = "Listbox (APG 1.2)";
      const lb = el.closest('[role="listbox"]');
      if (!lb && role !== "listbox") warns.push('Option is not inside [role="listbox"] (1.3.1)');
      else if (lb && !getAccName(lb)) warns.push('[role="listbox"] missing accessible name (4.1.2)');
      if (role !== "option" && tag !== "option") errors.push('Expected role="option" or <option> (4.1.2)');
      if (tag !== "option" && afterSel === null) warns.push('role="option" missing aria-selected (4.1.2)');
      else if (afterSel !== null) okNotes.push(`aria-selected="${afterSel}"`);
    }

    // Pattern 8: Menuitemcheckbox / Menuitemradio / Menu Button
    else if (mode === "menu" || (mode === "auto" && (role === "menuitemcheckbox" || role === "menuitemradio" || openedMenus.length || closedMenus.length || pre.haspopup === "menu" || pre.haspopup === "true"))) {
      pattern = "Menu / Menu Button (APG 1.2)";
      if (role === "menuitemcheckbox" || role === "menuitemradio") {
        if (afterChk === null) errors.push(`role="${role}" missing aria-checked (4.1.2)`);
        else if (afterChk === pre.checked) warns.push(`aria-checked remained "${afterChk}"`);
        else okNotes.push(`aria-checked "${pre.checked}" → "${afterChk}"`);
      } else {
        if (!pre.haspopup) warns.push('Menu button should include aria-haspopup="menu" or "true" (4.1.2)');
        if (afterExp === null) errors.push("Menu trigger is missing aria-expanded (4.1.2)");
        else if (afterExp === pre.expanded && (openedMenus.length || closedMenus.length || contentRevealedOrHidden)) {
          errors.push(`aria-expanded remained "${afterExp}" after menu opened/closed (4.1.2)`);
        } else if (afterExp !== pre.expanded) {
          okNotes.push(`aria-expanded "${pre.expanded}" → "${afterExp}"`);
        }
        if (!openedMenus.length && contentRevealedOrHidden && !closedMenus.length) {
          warns.push('Opened menu container is missing role="menu" (4.1.2)');
        }
        if (openedMenus.length && !openedMenus.some((m) => m.contains(document.activeElement))) {
          warns.push("Menu opened, but keyboard focus did not move into the menu (2.4.3)");
        }
      }
    }

    // Pattern 9: Modal / Dialog (explicit mode or auto-detected)
    else if (mode === "dialog") {
      pattern = "Modal / Dialog (APG 1.2)";
      if (openedDialogs.length) {
        openedDialogs.forEach((d) => {
          if (!getAccName(d)) errors.push("Opened dialog is missing an accessible name (aria-label / aria-labelledby) (4.1.2)");
          if (d.getAttribute("aria-modal") !== "true" && !(d.tagName === "DIALOG" && d.matches(":modal"))) {
            warns.push('Dialog is missing aria-modal="true" (or dialog.showModal()) (4.1.2)');
          }
          if (!d.contains(document.activeElement)) errors.push("Dialog opened, but focus did not move inside the dialog (2.4.3)");
          else okNotes.push("Dialog opened with focus inside");
        });
      } else if (closedDialogs.length) {
        if (document.activeElement === document.body || document.activeElement === document.documentElement) {
          errors.push("Dialog closed and focus fell back to <body> instead of returning to trigger (2.4.3)");
        } else {
          okNotes.push("Dialog closed and focus preserved");
        }
      } else if (contentRevealedOrHidden) {
        errors.push('Modal content opened/changed, but is missing role="dialog" / role="alertdialog" or <dialog> (4.1.2)');
        if (document.activeElement === el || document.activeElement === document.body) {
          errors.push("Focus did not move into the opened modal (2.4.3)");
        }
      } else {
        warns.push("No dialog open/close state change detected after this interaction");
      }
    }

    // Pattern 10: Accordion / Disclosure / Native <details>
    else if (mode === "accordion" || mode === "disclosure" || (mode === "auto" && (details || pre.expanded !== null || afterExp !== null ||
             (contentRevealedOrHidden && !openedDialogs.length && !closedDialogs.length && !(tag === "a" && el.getAttribute("href") && !el.getAttribute("href").startsWith("#")))))) {
      if (details) {
        pattern = "Disclosure (<details>)";
        okNotes.push(`<details> open=${details.open}`);
      } else {
        pattern = mode === "accordion" ? "Accordion (APG 1.2)" : "Accordion / Disclosure (APG 1.2)";
        if (afterExp === null) {
          errors.push("Trigger is missing aria-expanded (4.1.2)");
        } else if (!["true", "false"].includes(afterExp)) {
          errors.push(`aria-expanded="${afterExp}" must be "true" or "false" (4.1.2)`);
        } else if (afterExp === pre.expanded && contentRevealedOrHidden) {
          errors.push(`aria-expanded remained "${afterExp}" even though content changed (4.1.2)`);
        } else if (afterExp !== pre.expanded) {
          okNotes.push(`aria-expanded toggled "${pre.expanded}" → "${afterExp}"`);
        } else if (mode !== "auto") {
          okNotes.push(`aria-expanded="${afterExp}"`);
        }
        if (missingControlIds.length) warns.push(`aria-controls target #${missingControlIds.join(", #")} not found`);
        if ((mode === "accordion" || pattern.startsWith("Accordion")) && !el.closest('h1, h2, h3, h4, h5, h6, [role="heading"]') && !el.querySelector('h1, h2, h3, h4, h5, h6')) {
          warns.push("APG Accordion recommends placing each accordion trigger button inside a heading (1.3.1)");
        }
      }
    }

    // Auto-mode Dialog / Modal checks (when opened or closed)
    if (mode !== "dialog") {
      if (openedDialogs.length) {
        pattern = "Modal / Dialog (APG 1.2)";
        openedDialogs.forEach((d) => {
          if (!getAccName(d)) errors.push("Opened dialog is missing an accessible name (aria-label / aria-labelledby) (4.1.2)");
          if (d.getAttribute("aria-modal") !== "true" && !(d.tagName === "DIALOG" && d.matches(":modal"))) {
            warns.push('Dialog is missing aria-modal="true" (or dialog.showModal()) (4.1.2)');
          }
          if (!d.contains(document.activeElement)) errors.push("Dialog opened, but focus did not move inside the dialog (2.4.3)");
          else okNotes.push("Dialog opened with focus inside");
        });
      }
      if (closedDialogs.length) {
        pattern = "Dialog Close (APG 1.2)";
        if (document.activeElement === document.body || document.activeElement === document.documentElement) {
          errors.push("Dialog closed and focus fell back to <body> instead of returning to trigger (2.4.3)");
        } else {
          okNotes.push("Dialog closed and focus preserved");
        }
      }
    }

    // Escape dismissal check
    if (evKind === "key" && keyName === "Escape" && (pre.openDialogs.size || pre.openMenus.size)) {
      if (afterDialogs.size >= pre.openDialogs.size && afterMenus.size >= pre.openMenus.size) {
        errors.push("Pressing Escape did not dismiss the open dialog/menu (2.1.1 / 2.1.2)");
      }
    }

    // Focus lost on removal/hide
    if ((document.activeElement === document.body || document.activeElement === document.documentElement) &&
        pre.activeBefore === el && !hasLayoutBox(el)) {
      errors.push("Interacted control disappeared and focus was lost to <body> (2.4.3)");
    }

    // Live Region / Status Message check (4.1.3)
    muts.addedVisible.forEach((node) => {
      if (!node || !node.isConnected) return;
      if (node.closest('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"]')) return;
      const txt = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (txt.length < 3 || txt.length > 180) return;
      if (/(error|invalid|required|saved|updated|success|added|removed|failed|warning|alert|sent|copied)/i.test(txt)) {
        const hasLive = node.matches('[role="status"], [role="alert"], [aria-live]') ||
          !!node.closest('[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])');
        if (!hasLive) {
          warns.push(`New status/error message ("${txt.slice(0, 35)}") lacks role="status", role="alert", or aria-live (4.1.3)`);
        }
      }
    });

    if (!errors.length && !warns.length && !okNotes.length) return;

    const status = errors.length ? "error" : warns.length ? "warn" : "ok";
    const allMsgs = errors.concat(warns, okNotes);
    const entry = {
      id: Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      pattern,
      status,
      sc: errors.some((m) => m.includes("2.1.1")) ? "2.1.1" : errors.some((m) => m.includes("2.4.3")) ? "2.4.3" : warns.some((m) => m.includes("4.1.3")) ? "4.1.3" : sc,
      selector: cssSelector(el),
      html: compactHtml(el),
      label: `${pattern}: <${tag}${role ? ` role="${role}"` : ""}> "${(name || "(no name)").slice(0, 32)}"`,
      detail: allMsgs.join(" · ")
    };

    apgLog.unshift(entry);
    if (apgLog.length > 30) apgLog.length = 30;
    showApgToast(entry);

    const errs = apgLog.filter((x) => x.status === "error").length;
    const warnCount = apgLog.filter((x) => x.status === "warn").length;
    const summary = `Recorded ${apgLog.length} interaction(s): ${errs} issue(s), ${warnCount} warning(s).`;
    try {
      chrome.runtime.sendMessage({ type: "a11y-smart-apg-event", result: { summary, items: apgLog.slice() } }, () => { void chrome.runtime.lastError; });
    } catch (e) { /* ignore */ }
  }

  function scheduleApgCheck(rawTarget, evKind, keyName) {
    const el = findInteractiveTarget(rawTarget);
    if (!el) return;
    // Deduplicate Enter/Space keydown + synthetic click on native buttons
    if (apgPending && evKind === "click" && apgPending.el === el && (Date.now() - apgPending.startedAt) < 120) {
      return;
    }
    if (apgPending) {
      clearTimeout(apgPending.timer);
      if (apgPending.observer) apgPending.observer.disconnect();
    }
    const pre = snapshotControlsState(el);
    const muts = { addedVisible: [], removedCount: 0, attrChanges: new Map() };
    const observer = new MutationObserver((list) => {
      list.forEach((m) => {
        if (!m.target || isOurNode(m.target)) return;
        if (m.type === "childList") {
          m.addedNodes.forEach((n) => {
            if (n.nodeType === 1 && !isOurNode(n) && hasLayoutBox(n)) muts.addedVisible.push(n);
          });
          m.removedNodes.forEach((n) => { if (n.nodeType === 1 && !isOurNode(n)) muts.removedCount++; });
        } else if (m.type === "attributes" && ["hidden", "open", "aria-hidden", "style", "class"].includes(m.attributeName)) {
          if (!muts.attrChanges.has(m.target)) {
            muts.attrChanges.set(m.target, hasLayoutBox(m.target));
          }
        }
      });
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open", "aria-hidden", "style", "class"] });
    }
    const pending = {
      el,
      startedAt: Date.now(),
      observer,
      timer: setTimeout(() => {
        observer.disconnect();
        if (apgPending === pending) apgPending = null;
        if (!activeChecks.includes("apgMonitor")) return;
        evaluateApgInteraction(el, evKind, keyName, pre, muts);
      }, 260)
    };
    apgPending = pending;
  }

  function onApgClick(e) {
    if (!activeChecks.includes("apgMonitor") || isOurNode(e.target)) return;
    scheduleApgCheck(e.target, "click", "");
  }

  function onApgKeyDown(e) {
    if (!activeChecks.includes("apgMonitor") || isOurNode(e.target)) return;
    const WATCH_KEYS = new Set(["Enter", " ", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);
    if (!WATCH_KEYS.has(e.key)) return;
    const t = e.target;
    if (t && ["INPUT", "TEXTAREA"].includes(t.tagName) && e.key === " ") return;
    scheduleApgCheck(t, "key", e.key);
  }

  function bindApgMonitor() {
    if (apgBound) return;
    apgBound = true;
    document.addEventListener("click", onApgClick, true);
    document.addEventListener("keydown", onApgKeyDown, true);
  }

  function unbindApgMonitor() {
    if (!apgBound) return;
    apgBound = false;
    document.removeEventListener("click", onApgClick, true);
    document.removeEventListener("keydown", onApgKeyDown, true);
    if (apgPending) {
      clearTimeout(apgPending.timer);
      if (apgPending.observer) apgPending.observer.disconnect();
      apgPending = null;
    }
    clearTimeout(apgToastTimer);
    apgToastEl = null;
  }

  function cleanupAll() {
    activeChecks = [];
    autoWatch = false;
    lastContrastOverlays = [];
    if (domObserver) { domObserver.disconnect(); domObserver = null; }
    clearTimeout(watchTimer);
    const root = document.getElementById(ROOT_ID);
    if (root) root.remove();
    const sim = document.getElementById(SIM_STYLE_ID);
    if (sim) sim.remove();
    const foc = document.getElementById(FOCUS_STYLE_ID);
    if (foc) foc.remove();
    shadowRoot = null;
    focusTrackerEl = null;
    unbindHoverContrast();
    unbindApgMonitor();
    unbindListeners();
  }

  function startFocusSequenceRecorder() {
    if (focusSequenceRecorder) stopFocusSequenceRecorder();
    const records = [];
    let sequenceNumber = 0;
    let lastTabDirection = "";
    const onKeyDown = (event) => {
      if (event.key === "Tab") lastTabDirection = event.shiftKey ? "Shift+Tab" : "Tab";
      else if (!event.metaKey && !event.ctrlKey && !event.altKey) lastTabDirection = "";
    };
    const onFocusIn = (event) => {
      const target = event.target;
      if (!target || target.nodeType !== 1 || isOurNode(target)) return;
      const tag = target.tagName.toLowerCase();
      const role = target.getAttribute("role") || "";
      const name = getAccName(target) || (target.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 100) || "(no accessible name)";
      records.push({
        step: ++sequenceNumber,
        timestamp: Date.now(),
        tag,
        role,
        name: name.slice(0, 120),
        selector: cssSelector(target),
        tabindex: target.getAttribute("tabindex"),
        navigation: lastTabDirection || "Other focus change"
      });
      if (records.length > 100) records.shift();
      lastTabDirection = "";
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    focusSequenceRecorder = { records, onKeyDown, onFocusIn };
    return { ok: true, recording: true };
  }

  function stopFocusSequenceRecorder() {
    if (!focusSequenceRecorder) return { ok: true, recording: false, records: [] };
    document.removeEventListener("keydown", focusSequenceRecorder.onKeyDown, true);
    document.removeEventListener("focusin", focusSequenceRecorder.onFocusIn, true);
    const records = focusSequenceRecorder.records.slice();
    focusSequenceRecorder = null;
    return { ok: true, recording: false, records };
  }

  window.__a11ySmartInspect = {
    startFocusSequence() { return startFocusSequenceRecorder(); },
    stopFocusSequence() { return stopFocusSequenceRecorder(); },
    apply(checks, opts) {
      activeChecks = Array.isArray(checks) ? checks.slice() : [];
      if (opts && typeof opts.watch === "boolean") autoWatch = opts.watch;
      if (opts && typeof opts.longDescHint === "string") longDescHint = opts.longDescHint.trim();
      if (opts && typeof opts.includeHidden === "boolean") includeHidden = opts.includeHidden;
      if (opts && typeof opts.apgWidgetType === "string") apgWidgetType = opts.apgWidgetType;
      if (!activeChecks.length) {
        cleanupAll();
        return { ok: true, results: {} };
      }
      const results = renderAll(true);
      return { ok: true, results };
    },
    clear() {
      apgLog = [];
      cleanupAll();
      return { ok: true };
    },
    clearApgLog() {
      apgLog = [];
      return { ok: true };
    },
    gather(testId, opts = {}) {
      if (typeof opts.longDescHint === "string") longDescHint = opts.longDescHint.trim();
      if (typeof opts.includeHidden === "boolean") includeHidden = opts.includeHidden;
      const prevShadow = shadowRoot;
      shadowRoot = null;
      try {
        if (testId === "keyboard") {
          const tab = checkTabOrder();
          const dialogs = Array.from(document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]'))
            .filter((e) => !isOurNode(e) && isVisible(e))
            .map((e) => makeItem(e, { status: "ok", label: `<${e.tagName.toLowerCase()}> ${getAccName(e) || "(dialog)"}`, sc: "2.1.2" }));
          return { ok: true, tab, dialogs };
        }
        if (testId === "images") {
          return Object.assign({ ok: true }, checkImageLongDesc());
        }
        if (testId === "headings") {
          const h = checkHeadings();
          const l = checkLandmarks();
          const skipLinks = Array.from(document.querySelectorAll('a[href^="#"]'))
            .filter((a) => !isOurNode(a) && /skip|main|content/i.test(getAccName(a)))
            .slice(0, 5)
            .map((a) => makeItem(a, { status: "ok", label: getAccName(a), detail: `href="${a.getAttribute("href")}"`, sc: "2.4.1" }));
          return { ok: true, headings: h, landmarks: l, skipLinks };
        }
        if (testId === "forms") {
          const forms = checkForms();
          const liveRegions = Array.from(document.querySelectorAll('[role="alert"], [aria-live], [aria-invalid="true"]'))
            .filter((e) => !isOurNode(e))
            .slice(0, 20)
            .map((e) => makeItem(e, { status: "ok", label: `<${e.tagName.toLowerCase()}> ${getAccName(e) || (e.textContent || "").trim().slice(0, 40)}`, sc: "3.3.1" }));
          return { ok: true, forms, liveRegions };
        }
        if (testId === "interactive") {
          const lb = checkLinksButtons();
          const widgets = Array.from(document.querySelectorAll('[role="tab"], [role="dialog"], [role="alertdialog"], [aria-expanded], details'))
            .filter((e) => !isOurNode(e) && hasLayoutBox(e))
            .slice(0, 40)
            .map((e) => makeItem(e, {
              status: "ok",
              label: `<${e.tagName.toLowerCase()}${e.getAttribute("role") ? ` role="${e.getAttribute("role")}"` : ""}> ${getAccName(e).slice(0, 40)}`,
              detail: e.hasAttribute("aria-expanded") ? `aria-expanded="${e.getAttribute("aria-expanded")}"` : "",
              sc: "4.1.2"
            }));
          return { ok: true, linksButtons: lb, widgets };
        }
        if (testId === "spacing") {
          if (opts.clearSpacing) {
            if (!activeChecks.includes("textSpacing") && !activeChecks.includes("grayscale")) {
              const s = document.getElementById(SIM_STYLE_ID);
              if (s) s.remove();
            }
            return { ok: true };
          }
          const prevActive = activeChecks.slice();
          if (opts.applySpacing && !activeChecks.includes("textSpacing")) {
            activeChecks.push("textSpacing");
          }
          const spacing = checkTextSpacing();
          activeChecks = prevActive;
          const scrollW = document.documentElement.scrollWidth;
          const innerW = window.innerWidth;
          return {
            ok: true,
            spacing,
            horizontalOverflow: scrollW > innerW + 2,
            scrollWidth: scrollW,
            innerWidth: innerW
          };
        }
        return { ok: false, error: "Unknown guided test" };
      } finally {
        shadowRoot = prevShadow;
      }
    },
    collectContrastTargets(selectorsOpt) {
      const parseRgba = (str) => {
        const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i.exec(str || "");
        if (!m) return { r: 0, g: 0, b: 0, a: 1 };
        return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] !== undefined ? Number(m[4]) : 1 };
      };
      const hasOpaqueBg = (el) => {
        const st = getComputedStyle(el);
        const c = parseRgba(st.backgroundColor);
        return c.a >= 0.97 && (!st.backgroundImage || st.backgroundImage === "none");
      };
      const getTextLineRects = (el) => {
        const rects = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
          acceptNode(n) {
            if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
            const p = n.parentElement;
            if (!p || p.closest('[aria-hidden="true"]')) return NodeFilter.FILTER_REJECT;
            const st = getComputedStyle(p);
            if (st.display === "none" || st.visibility === "hidden") return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        });
        let tn;
        while ((tn = walker.nextNode())) {
          const rng = document.createRange();
          rng.selectNodeContents(tn);
          Array.from(rng.getClientRects()).forEach((r) => {
            if (r.width >= 2 && r.height >= 2) {
              rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
            }
          });
        }
        return rects.slice(0, 12);
      };

      const mediaBoxes = Array.from(document.querySelectorAll("img, svg, canvas, video"))
        .filter((m) => !isOurNode(m) && hasLayoutBox(m))
        .map((m) => ({ el: m, r: m.getBoundingClientRect() }));

      const rectsOverlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

      const findBgSource = (el) => {
        const elRect = el.getBoundingClientRect();
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const st = getComputedStyle(cur);
          const isTextClip = st.backgroundClip === "text" || st.webkitBackgroundClip === "text";
          if (!isTextClip && st.backgroundImage && st.backgroundImage !== "none") {
            if (/gradient\(/i.test(st.backgroundImage)) return { bgType: "CSS gradient", rect: cur.getBoundingClientRect() };
            if (/url\(/i.test(st.backgroundImage)) return { bgType: "Background image", rect: cur.getBoundingClientRect() };
          }
          if (!isTextClip && hasOpaqueBg(cur)) return null;
          if (cur === document.documentElement) break;
          cur = cur.parentElement;
        }
        for (const mb of mediaBoxes) {
          if (mb.el === el || el.contains(mb.el) || mb.el.contains(el)) continue;
          if (rectsOverlap(elRect, mb.r)) {
            return { bgType: `Overlapping <${mb.el.tagName.toLowerCase()}>`, rect: mb.r };
          }
        }
        return null;
      };

      const buildInfo = (el, bgType, containerRect) => {
        const st = getComputedStyle(el);
        const fill = st.webkitTextFillColor ? parseRgba(st.webkitTextFillColor) : null;
        const fg = (fill && fill.a > 0.05) ? fill : parseRgba(st.color);
        if (fg.a < 0.05) return null;
        const fs = parseFloat(st.fontSize || "16") || 16;
        const fw = parseInt(st.fontWeight || "400", 10) || 400;
        const isLarge = fs >= 24 || (fs >= 18.66 && fw >= 700);
        const textRects = getTextLineRects(el);
        if (!textRects.length) return null;
        const cr = containerRect || el.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        return {
          selector: cssSelector(el),
          html: compactHtml(el),
          text: (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
          fg,
          fontSize: Math.round(fs * 10) / 10,
          fontWeight: fw,
          isLarge,
          threshold: isLarge ? 3.0 : 4.5,
          bgType: bgType || "Rendered pixels",
          absTop: er.top + window.scrollY,
          containerRect: { x: cr.left, y: cr.top, w: cr.width, h: cr.height },
          textRects
        };
      };

      const items = [];
      if (Array.isArray(selectorsOpt)) {
        selectorsOpt.forEach((sel) => {
          let el = null;
          try { el = document.querySelector(sel); } catch (e) { el = null; }
          if (!el || !hasLayoutBox(el)) return;
          const src = findBgSource(el);
          const info = buildInfo(el, src ? src.bgType : "Rendered pixels", src ? src.rect : null);
          if (info) items.push(info);
        });
      } else {
        const seen = new Set();
        Array.from(document.querySelectorAll("body *")).forEach((el) => {
          if (items.length >= 40) return;
          if (isOurNode(el) || ["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "IMG", "VIDEO", "CANVAS"].includes(el.tagName)) return;
          if (!hasLayoutBox(el)) return;
          const hasDirectText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.nodeValue && n.nodeValue.trim());
          if (!hasDirectText) return;
          const src = findBgSource(el);
          if (!src) return;
          const sel = cssSelector(el);
          if (seen.has(sel)) return;
          seen.add(sel);
          const info = buildInfo(el, src.bgType, src.rect);
          if (info) items.push(info);
        });
      }

      return { ok: true, vw: window.innerWidth, vh: window.innerHeight, scrollY: window.scrollY, items };
    },
    setContrastOverlays(overlays) {
      lastContrastOverlays = Array.isArray(overlays) ? overlays : [];
      if (activeChecks.length) renderAll(false);
      return { ok: true };
    },
    setHoverContrastSnapshot(data) {
      if (!data || !data.dataUrl) return { ok: false };
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const sx = data.vw ? img.width / data.vw : 1;
        const sy = data.vh ? img.height / data.vh : 1;
        if (data.forHoverTarget) {
          liveHoverCanvas = c;
          liveHoverCtx = ctx;
          liveHoverScaleX = sx;
          liveHoverScaleY = sy;
        } else {
          hoverCanvas = c;
          hoverCtx = ctx;
          hoverScaleX = sx;
          hoverScaleY = sy;
        }
        if (lastMouseEvent) updateHoverTooltip();
      };
      img.src = data.dataUrl;
      return { ok: true };
    }
  };
})();
