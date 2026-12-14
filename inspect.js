"use strict";

const INSPECT_GROUPS = [
  {
    title: "Structure & Semantics",
    checks: [
      { id: "headings", label: "Headings", sc: "1.3.1, 2.4.6", desc: "H1–H6 and role=\"heading\", skipped levels, empty headings" },
      { id: "landmarks", label: "Landmarks & Regions", sc: "1.3.1, 2.4.1", desc: "header, nav, main, aside, footer, region & duplicate unnamed landmarks" },
      { id: "lists", label: "Lists", sc: "1.3.1", desc: "ul, ol, dl, role=\"list\" containers and invalid child elements" },
      { id: "tables", label: "Tables", sc: "1.3.1", desc: "table, caption, th, scope, layout vs. data tables" },
      { id: "readingOrder", label: "Reading / DOM Order", sc: "1.3.2", desc: "Numbered content blocks and CSS order/float shifts" }
    ]
  },
  {
    title: "Media & Embedded",
    checks: [
      { id: "images", label: "Images & Icons", sc: "1.1.1, 1.4.5", desc: "img, svg, canvas, role=\"img\" alt text and missing names" },
      { id: "imageLongDesc", label: "Images & Long Descriptions (Table)", sc: "1.1.1", desc: "Lists all images, alt text, and hidden or adjacent long descriptions in a table" },
      { id: "iframes", label: "Iframes", sc: "2.4.1, 4.1.2", desc: "iframe title attributes and missing frame titles" }
    ]
  },
  {
    title: "Forms, Controls & Keyboard",
    checks: [
      { id: "forms", label: "Forms & Labels", sc: "1.3.1, 1.3.5, 3.3.2", desc: "Accessible labels, placeholder-only inputs, required, autocomplete" },
      { id: "linksButtons", label: "Links & Buttons", sc: "2.4.4, 2.5.3, 4.1.2", desc: "Name vs. visible text, vague link text, missing names, target=\"_blank\"" },
      { id: "tabOrder", label: "Tab / Focus Order", sc: "2.4.3, 2.1.1", desc: "Tabbable order (1, 2, 3...), positive tabindex, clickable non-buttons" },
      { id: "targetSize", label: "Target Size (< 24×24 px)", sc: "2.5.8", desc: "Undersized interactive controls without 24 px spacing clearance" },
      { id: "apgMonitor", label: "Interactive State Monitor (APG 1.2)", sc: "4.1.2, 2.1.1, 4.1.3", desc: "Checks accordions, tabs, menus, modals, switches, sliders & live regions as you interact" }
    ]
  },
  {
    title: "Simulations & Attributes",
    checks: [
      { id: "textSpacing", label: "Text Spacing override", sc: "1.4.12", desc: "Applies WCAG 1.4.12 spacing and detects clipped containers" },
      { id: "focusHighlight", label: "Force Focus Indicator + Tracker", sc: "2.4.7, 2.4.11", desc: "High-contrast :focus outline and live obscured-focus banner" },
      { id: "grayscale", label: "Grayscale (No Color)", sc: "1.4.1", desc: "Removes color to check color-only links, errors, and status" },
      { id: "gradientContrast", label: "Hover Color Contrast Tooltip", sc: "1.4.3", desc: "Hover over or keyboard-focus text to inspect sampled foreground/background colors, contrast ratio, and AA/AAA thresholds" },
      { id: "langAttrs", label: "Language Attributes", sc: "3.1.1, 3.1.2", desc: "Page <html lang> and inline [lang] parts" }
    ]
  }
];

const INSPECT_MAP = {};
INSPECT_GROUPS.forEach((g) => g.checks.forEach((c) => { INSPECT_MAP[c.id] = c; }));

const activeInspectChecks = new Set();
let inspectResults = {};
let inspectPage = null;
let inspectFrozen = false;
let longDescHintValue = "";
let apgWidgetTypeValue = "auto";
const openInspectCards = new Set();
let focusSequenceActive = false;

const APG_WIDGET_OPTIONS = [
  { value: "auto", label: "Auto-detect widget" },
  { value: "accordion", label: "Accordion" },
  { value: "disclosure", label: "Disclosure (Show / Hide)" },
  { value: "button", label: "Button / Toggle Button" },
  { value: "tabs", label: "Tabs (Tablist / Tabpanel)" },
  { value: "menu", label: "Menu / Menu Button" },
  { value: "dialog", label: "Modal / Dialog" },
  { value: "combobox", label: "Combobox / Autocomplete" },
  { value: "listbox", label: "Listbox" },
  { value: "checkbox", label: "Checkbox / Switch" },
  { value: "radiogroup", label: "Radio Group" },
  { value: "slider", label: "Slider / Spinbutton" },
  { value: "tree", label: "Tree View" }
];
const aiImageReviews = new Map();
let aiHeadingsReview = null;
let aiInspectBusy = false;

function pageSetFreeze(enable) {
  const KEY = "__a11ySmartFreezeState";
  const HOVER_ATTR = "data-a11y-smart-hover";
  const STYLE_ID = "a11y-smart-freeze-style";
  const EVENTS = ["mouseleave", "mouseout", "pointerleave", "pointerout", "blur", "focusout"];

  if (!enable) {
    const st = window[KEY];
    if (st) {
      EVENTS.forEach((ev) => {
        window.removeEventListener(ev, st.block, true);
        document.removeEventListener(ev, st.block, true);
      });
      document.removeEventListener("mouseover", st.onHover, true);
      document.removeEventListener("click", st.onHover, true);
      delete window[KEY];
    }
    document.querySelectorAll("[" + HOVER_ATTR + "]").forEach((el) => el.removeAttribute(HOVER_ATTR));
    const style = document.getElementById(STYLE_ID);
    if (style) style.remove();
    return { ok: true, frozen: false };
  }

  if (window[KEY]) return { ok: true, frozen: true };

  let hoverCss = "";
  const walkRules = (rules) => {
    for (const r of rules) {
      try {
        if (r.type === 1 && r.selectorText && r.selectorText.includes(":hover")) {
          const sel = r.selectorText
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.includes(":hover"))
            .map((s) => s.replace(/:hover\b/g, `[${HOVER_ATTR}="1"]`))
            .join(", ");
          if (sel && r.style && r.style.cssText) hoverCss += `${sel} { ${r.style.cssText} }\n`;
        } else if (r.cssRules) {
          walkRules(r.cssRules);
        }
      } catch (e) { /* ignore cross-origin or invalid rules */ }
    }
  };
  for (const sheet of Array.from(document.styleSheets || [])) {
    try {
      if (sheet.cssRules) walkRules(sheet.cssRules);
    } catch (e) { /* cross-origin stylesheet */ }
  }
  if (hoverCss) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = hoverCss;
    (document.head || document.documentElement).appendChild(style);
  }

  const block = (e) => {
    e.stopImmediatePropagation();
  };

  const onHover = (e) => {
    let cur = e.target;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur.nodeType === 1) {
        if (
          cur.matches('nav *, [role="menu"], [role="menubar"], [role="menuitem"], [aria-haspopup], [aria-expanded], li, .dropdown, .menu, .submenu, .popover, .tooltip') ||
          cur.querySelector('ul, [role="menu"], [role="listbox"], .dropdown-menu, .submenu')
        ) {
          cur.setAttribute(HOVER_ATTR, "1");
        }
      }
      cur = cur.parentElement;
    }
  };

  EVENTS.forEach((ev) => {
    window.addEventListener(ev, block, true);
    document.addEventListener(ev, block, true);
  });
  document.addEventListener("mouseover", onHover, true);
  document.addEventListener("click", onHover, true);
  window[KEY] = { block, onHover };
  return { ok: true, frozen: true };
}

function updateFreezeUI(frozen) {
  inspectFrozen = !!frozen;
  const btn = $("#btn-inspect-freeze");
  const note = $("#inspect-freeze-note");
  if (btn) {
    btn.setAttribute("aria-pressed", String(inspectFrozen));
    btn.textContent = inspectFrozen ? "Unfreeze menus & hover" : "Freeze menus & hover";
  }
  if (note) note.hidden = !inspectFrozen;
}

async function syncFreezeFromTab(tabOverride) {
  const tab = tabOverride || await getActiveTab();
  if (!tab || !isScannable(tab.url)) {
    updateFreezeUI(false);
    return;
  }
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: () => !!window.__a11ySmartFreezeState
    });
    updateFreezeUI(!!result);
  } catch (e) {
    updateFreezeUI(false);
  }
}

async function toggleFreeze() {
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) {
    announce("Open a regular web page in the active tab first.");
    return;
  }
  const next = !inspectFrozen;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: pageSetFreeze,
      args: [next]
    });
    updateFreezeUI(!!(result && result.frozen));
    announce(inspectFrozen
      ? "Page menus and hover frozen. Open a menu, check contrast with CCA, then click Unfreeze."
      : "Page unfrozen. Menus and hover behavior restored.");
  } catch (err) {
    announce("Could not change freeze state: " + err.message);
  }
}

function getActiveInspectChecks() {
  return Array.from(activeInspectChecks);
}

function isWatchEnabled() {
  const cb = $("#opt-inspect-watch");
  return !!(cb && cb.checked);
}

function isIncludeHiddenEnabled() {
  const cb = $("#opt-inspect-hidden");
  return !!(cb && cb.checked);
}

function getLongDescHint() {
  const inp = $("#insp-longdesc-hint");
  return inp ? inp.value.trim() : longDescHintValue;
}

function getApgWidgetType() {
  const sel = $("#insp-apg-type");
  return sel ? sel.value : apgWidgetTypeValue;
}

async function syncInspectChecksOnPage(checks, tabOverride) {
  const tab = tabOverride || await getActiveTab();
  if (!tab || !isScannable(tab.url)) return null;

  const watch = isWatchEnabled();
  const longDescHint = getLongDescHint();
  const includeHidden = isIncludeHiddenEnabled();
  const apgWidgetType = getApgWidgetType();
  const opts = { watch, longDescHint, includeHidden, apgWidgetType };

  // Inspect each frame in its own execution context. The top-frame-only
  // implementation misses all DOM content hosted by iframe documents.
  let frames = [{ frameId: 0, url: tab.url }];
  try {
    const discovered = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    if (Array.isArray(discovered) && discovered.length) {
      frames = discovered.slice().sort((a, b) =>
        a.frameId === 0 ? -1 : b.frameId === 0 ? 1 : a.frameId - b.frameId
      );
    }
  } catch (err) {
    // Continue with the top document; the frame error is reported below.
  }

  const combined = {};
  const frameErrors = [];
  let framesScanned = 0;

  for (const frame of frames) {
    const target = { tabId: tab.id, frameIds: [frame.frameId] };
    try {
      const [{ result: hasInspector }] = await chrome.scripting.executeScript({
        target,
        func: () => typeof window.__a11ySmartInspect !== "undefined"
      });
      if (!hasInspector) {
        if (!checks.length) continue;
        await chrome.scripting.executeScript({
          target,
          files: ["page-inspector.js"]
        });
      }

      const [{ result }] = await chrome.scripting.executeScript({
        target,
        func: (list, options) => window.__a11ySmartInspect.apply(list, options),
        args: [checks, opts]
      });
      if (!result || result.ok === false) {
        throw new Error((result && result.error) || "Inspect returned no result.");
      }
      framesScanned++;

      const frameLabel = frame.frameId === 0 ? "Main document" : `Frame ${frame.frameId}`;
      const frameUrl = frame.url || "";
      Object.entries(result.results || {}).forEach(([key, data]) => {
        if (!combined[key]) combined[key] = { items: [] };
        const destination = combined[key];

        // Merge element-level findings and retain their originating frame so
        // Highlight can target the correct document.
        if (Array.isArray(data.items)) {
          destination.items.push(...data.items.map((item) => ({
            ...item,
            frameId: frame.frameId,
            frameUrl
          })));
        }

        // Preserve additional array data returned by checks (for example,
        // heading candidates, landmarks, or keyboard-order details).
        Object.entries(data).forEach(([field, value]) => {
          if (field === "items" || field === "summary") return;
          if (Array.isArray(value)) {
            if (!Array.isArray(destination[field])) destination[field] = [];
            destination[field].push(...value.map((item) =>
              item && typeof item === "object"
                ? { ...item, frameId: frame.frameId, frameUrl }
                : item
            ));
          } else if (destination[field] === undefined) {
            destination[field] = value;
          }
        });

        if (data.summary) {
          if (!destination._frameSummaries) destination._frameSummaries = [];
          destination._frameSummaries.push(`${frameLabel}: ${data.summary}`);
          destination.summary = destination._frameSummaries.join(" | ");
        }
      });
    } catch (err) {
      frameErrors.push({
        frameId: frame.frameId,
        url: frame.url || "",
        error: String(err && err.message || err)
      });
    }
  }

  if (!framesScanned && checks.length) {
    const firstError = frameErrors[0];
    throw new Error(firstError
      ? `Could not run Inspect checks in any frame: ${firstError.error}`
      : "Could not run Inspect checks in the active page.");
  }

  Object.values(combined).forEach((data) => {
    delete data._frameSummaries;
  });
  return {
    result: {
      ok: true,
      results: combined,
      framesScanned,
      framesSkipped: frameErrors.length,
      frameErrors
    },
    tab
  };
}

function relLuminance(r, g, b) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function wcagContrast(fg, bg) {
  const a = fg.a !== undefined ? fg.a : 1;
  const fr = a < 1 ? a * fg.r + (1 - a) * bg.r : fg.r;
  const fgG = a < 1 ? a * fg.g + (1 - a) * bg.g : fg.g;
  const fb = a < 1 ? a * fg.b + (1 - a) * bg.b : fg.b;
  const l1 = relLuminance(fr, fgG, fb);
  const l2 = relLuminance(bg.r, bg.g, bg.b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("");
}

function sampleContrastFromCanvas(ctx, scaleX, scaleY, cw, ch, vw, vh, item) {
  const cRect = item.containerRect || { x: 0, y: 0, w: vw, h: vh };
  const cx1 = Math.max(0, cRect.x), cy1 = Math.max(0, cRect.y);
  const cx2 = Math.min(vw, cRect.x + cRect.w), cy2 = Math.min(vh, cRect.y + cRect.h);
  const samples = [];

  const sampleStrip = (vx1, vy1, vx2, vy2) => {
    const x1 = Math.max(0, Math.floor(Math.max(vx1, cx1) * scaleX));
    const y1 = Math.max(0, Math.floor(Math.max(vy1, cy1) * scaleY));
    const x2 = Math.min(cw, Math.ceil(Math.min(vx2, cx2) * scaleX));
    const y2 = Math.min(ch, Math.ceil(Math.min(vy2, cy2) * scaleY));
    if (x2 - x1 < 1 || y2 - y1 < 1) return;
    const data = ctx.getImageData(x1, y1, x2 - x1, y2 - y1).data;
    const step = Math.max(1, Math.floor((data.length / 4) / 80));
    for (let p = 0; p < data.length; p += 4 * step) {
      const bg = { r: data[p], g: data[p + 1], b: data[p + 2] };
      samples.push({ bg, ratio: wcagContrast(item.fg, bg) });
    }
  };

  const rects = item.textRects || [];
  rects.forEach((tr, idx) => {
    // Sample 4px-9px outside text line boxes so font overshoot and anti-aliasing don't taint samples
    if (idx === 0) sampleStrip(tr.x, tr.y - 9, tr.x + tr.w, tr.y - 4);
    if (idx === rects.length - 1) sampleStrip(tr.x, tr.y + tr.h + 4, tr.x + tr.w, tr.y + tr.h + 9);
    sampleStrip(tr.x - 9, tr.y, tr.x - 4, tr.y + tr.h);
    sampleStrip(tr.x + tr.w + 4, tr.y, tr.x + tr.w + 9, tr.y + tr.h);
  });

  // Fallback to 1px-3px strips if tight container left zero outer samples
  if (!samples.length) {
    rects.forEach((tr) => {
      sampleStrip(tr.x, tr.y - 3, tr.x + tr.w, tr.y - 1);
      sampleStrip(tr.x, tr.y + tr.h + 1, tr.x + tr.w, tr.y + tr.h + 3);
      sampleStrip(tr.x - 3, tr.y, tr.x - 1, tr.y + tr.h);
      sampleStrip(tr.x + tr.w + 1, tr.y, tr.x + tr.w + 3, tr.y + tr.h);
    });
  }

  if (!samples.length) return null;

  // Exclude stray neighboring-glyph / anti-aliased pixels unless >= 60% of samples match fg (true 1:1 invisible text)
  const fgClose = (s) => Math.hypot(s.bg.r - item.fg.r, s.bg.g - item.fg.g, s.bg.b - item.fg.b) < 38;
  const nonFg = samples.filter((s) => !fgClose(s));
  const clean = nonFg.length > samples.length * 0.4 ? nonFg : samples;

  clean.sort((a, b) => a.ratio - b.ratio);
  const loIdx = Math.min(clean.length - 1, Math.floor(clean.length * 0.1));
  const hiIdx = Math.max(0, Math.floor(clean.length * 0.9) - 1);
  const midIdx = Math.floor(clean.length * 0.5);
  const minRatio = Math.round(clean[loIdx].ratio * 100) / 100;
  const maxRatio = Math.round(clean[hiIdx].ratio * 100) / 100;
  const worstBg = clean[loIdx].bg;
  const medBg = clean[midIdx].bg;
  const pass = minRatio >= item.threshold;
  const partialPass = !pass && maxRatio >= item.threshold;

  return {
    selector: item.selector,
    html: item.html,
    text: item.text,
    bgType: item.bgType,
    threshold: item.threshold,
    isLarge: item.isLarge,
    fontSize: item.fontSize,
    fontWeight: item.fontWeight,
    minRatio,
    maxRatio,
    fgHex: rgbToHex(item.fg.r, item.fg.g, item.fg.b),
    worstBgHex: rgbToHex(worstBg.r, worstBg.g, worstBg.b),
    medBgHex: rgbToHex(medBg.r, medBg.g, medBg.b),
    status: pass ? "ok" : "error",
    partialPass
  };
}

async function measurePixelContrast(tab, selectorsOpt) {
  if (!tab || !isScannable(tab.url)) return { summary: "Open a regular web page first.", items: [], results: [] };
  const [{ result: hasInspector }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => typeof window.__a11ySmartInspect !== "undefined"
  });
  if (!hasInspector) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["page-inspector.js"] });
  }

  // Hide our overlays & highlights so captured pixels are completely clean
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const r = document.getElementById("a11y-smart-inspect-root");
      if (r) r.style.display = "none";
      document.querySelectorAll("[data-a11y-smart-hl]").forEach((n) => n.removeAttribute("data-a11y-smart-hl"));
    }
  });

  const measured = [];
  let origScrollY = 0;
  try {
    const [{ result: init }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (sels) => window.__a11ySmartInspect.collectContrastTargets(sels),
      args: [selectorsOpt || null]
    });
    if (!init || !init.ok || !init.items.length) {
      return { summary: "No text on CSS gradients, background images, or overlapping media detected.", items: [], results: [] };
    }
    origScrollY = init.scrollY || 0;
    const vh = init.vh || 800;

    // Group items into viewport bands so we scroll minimally and restore scroll at the end
    const bands = new Map();
    init.items.forEach((it) => {
      const inCurrentView = it.textRects.some((tr) => tr.y >= 4 && tr.y + tr.h <= vh - 4);
      const bandKey = inCurrentView ? -1 : Math.max(0, Math.floor(Math.max(0, it.absTop - 100) / Math.max(250, vh * 0.75)));
      if (!bands.has(bandKey)) bands.set(bandKey, []);
      bands.get(bandKey).push(it.selector);
    });

    const bandKeys = Array.from(bands.keys()).slice(0, 5);
    for (const bk of bandKeys) {
      const sels = bands.get(bk);
      let bandData = init;
      if (bk !== -1) {
        const firstSel = sels[0];
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (sel) => {
            const el = document.querySelector(sel);
            if (el) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
          },
          args: [firstSel]
        });
        await sleep(160);
        const [{ result: refreshed }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (s) => window.__a11ySmartInspect.collectContrastTargets(s),
          args: [sels]
        });
        if (!refreshed || !refreshed.ok) continue;
        bandData = refreshed;
      }

      const raw = await captureTabPng(tab.windowId);
      const img = await loadImage(raw);
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const scaleX = bandData.vw ? img.width / bandData.vw : 1;
      const scaleY = bandData.vh ? img.height / bandData.vh : 1;

      const targetItems = bk === -1
        ? init.items.filter((it) => sels.includes(it.selector))
        : bandData.items;

      targetItems.forEach((it) => {
        const res = sampleContrastFromCanvas(ctx, scaleX, scaleY, canvas.width, canvas.height, bandData.vw, bandData.vh, it);
        if (res) measured.push(res);
      });
    }
  } finally {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (sy) => {
        if (Math.abs(window.scrollY - sy) > 2) window.scrollTo(0, sy);
        const r = document.getElementById("a11y-smart-inspect-root");
        if (r) r.style.display = "";
      },
      args: [origScrollY]
    });
  }

  const fails = measured.filter((m) => m.status === "error").length;
  const items = measured.map((m) => ({
    selector: m.selector,
    html: m.html,
    status: m.status,
    sc: "1.4.3",
    label: `${m.minRatio}:1${m.maxRatio !== m.minRatio ? `–${m.maxRatio}:1` : ""} (needs ${m.threshold}:1) · "${m.text.slice(0, 32)}"`,
    detail: `${m.bgType} · FG ${m.fgHex} vs worst BG ${m.worstBgHex} (${m.isLarge ? "large" : "normal"} text ${m.fontSize}px w${m.fontWeight})${m.partialPass ? " · Varies across gradient/image" : ""}`
  }));

  return {
    summary: `Sampled ${measured.length} text element(s) on gradients/images: ${fails} below ${"4.5:1 / 3:1"} threshold.`,
    items,
    results: measured
  };
}

let captureChain = Promise.resolve();
const captureTimestamps = [];
let hoverCaptureBusy = false;
let pendingHoverCapture = null;

function captureTabPng(windowId) {
  const run = async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const now = Date.now();
      while (captureTimestamps.length && now - captureTimestamps[0] > 1100) {
        captureTimestamps.shift();
      }
      if (captureTimestamps.length >= 2) {
        const wait = 1150 - (now - captureTimestamps[0]);
        if (wait > 0) await sleep(wait);
      }
      try {
        captureTimestamps.push(Date.now());
        if (captureTimestamps.length > 2) captureTimestamps.shift();
        return await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
      } catch (err) {
        if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/i.test(err && err.message) && attempt < 2) {
          await sleep(1150);
          continue;
        }
        throw err;
      }
    }
  };
  captureChain = captureChain.then(run, run);
  return captureChain;
}

async function captureHoverContrastSnapshot(tab, forHoverTarget) {
  if (!tab || !isScannable(tab.url)) return false;
  if (hoverCaptureBusy) {
    pendingHoverCapture = { tab, forHoverTarget: !!forHoverTarget };
    return false;
  }
  hoverCaptureBusy = true;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const r = document.getElementById("a11y-smart-inspect-root");
        if (r) r.style.display = "none";
        document.querySelectorAll("[data-a11y-smart-hl]").forEach((n) => n.removeAttribute("data-a11y-smart-hl"));
      }
    });
    try {
      const [{ result: dims }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => ({ vw: window.innerWidth, vh: window.innerHeight })
      });
      const dataUrl = await captureTabPng(tab.windowId);
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (payload) => {
          if (window.__a11ySmartInspect) window.__a11ySmartInspect.setHoverContrastSnapshot(payload);
        },
        args: [{ dataUrl, vw: dims.vw, vh: dims.vh, forHoverTarget: !!forHoverTarget }]
      });
      return true;
    } finally {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const r = document.getElementById("a11y-smart-inspect-root");
          if (r) r.style.display = "";
        }
      }).catch(() => {});
    }
  } catch (e) {
    return false;
  } finally {
    hoverCaptureBusy = false;
    if (pendingHoverCapture && activeInspectChecks.has("gradientContrast")) {
      const next = pendingHoverCapture;
      pendingHoverCapture = null;
      captureHoverContrastSnapshot(next.tab, next.forHoverTarget);
    } else {
      pendingHoverCapture = null;
    }
  }
}

async function applyInspectChecks(silent) {
  const checks = getActiveInspectChecks();
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) {
    if (!silent) announce("Open a regular web page in the active tab first.");
    inspectResults = {};
    renderInspectResults();
    return;
  }
  try {
    const prevUrl = inspectPage && inspectPage.url;
    const res = await syncInspectChecksOnPage(checks, tab);
    inspectResults = (res && res.result && res.result.results) || {};
    inspectPage = { url: tab.url, title: tab.title };
    if (prevUrl && prevUrl !== tab.url) {
      aiImageReviews.clear();
      aiHeadingsReview = null;
    }
    if (checks.includes("gradientContrast")) {
      await captureHoverContrastSnapshot(tab);
      inspectResults.gradientContrast = {
        summary: "Hover over any text on the page to inspect its foreground/background colors, WCAG contrast ratio, and font size. Scroll automatically refreshes the snapshot.",
        items: []
      };
    }
    renderInspectResults();
    if (!silent) {
      announce(checks.length
        ? `Updated ${checks.length} visual ${checks.length === 1 ? "check" : "checks"} on the page.`
        : "Cleared all visual inspection overlays.");
    }
  } catch (err) {
    if (!silent) announce("Could not update page overlays: " + err.message);
  }
}

async function clearAllInspectChecks() {
  activeInspectChecks.clear();
  inspectResults = {};
  document.querySelectorAll("#inspect-toggles input[type='checkbox']").forEach((cb) => { cb.checked = false; });
  renderInspectResults();
  const tab = await getActiveTab();
  if (tab && isScannable(tab.url)) {
    try {
      await syncInspectChecksOnPage([], tab);
    } catch (e) { /* ignore */ }
    if (inspectFrozen) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: pageSetFreeze, args: [false] });
      } catch (e) { /* ignore */ }
    }
  }
  updateFreezeUI(false);
  aiImageReviews.clear();
  aiHeadingsReview = null;
  announce("Cleared all visual inspection checks.");
}

function renderInspectToggles() {
  const host = $("#inspect-toggles");
  if (!host) return;
  host.replaceChildren();
  INSPECT_GROUPS.forEach((group) => {
    const fs = el("fieldset", { class: "inspect-group" },
      el("legend", { text: group.title }),
      group.checks.map((c) => {
        const cb = el("input", {
          type: "checkbox",
          id: `insp-${c.id}`,
          checked: activeInspectChecks.has(c.id),
          onchange: () => {
            if (cb.checked) {
              activeInspectChecks.add(c.id);
              openInspectCards.add(c.id);
            } else {
              activeInspectChecks.delete(c.id);
              openInspectCards.delete(c.id);
            }
            applyInspectChecks(false);
          }
        });
        let extras = null;
        if (c.id === "imageLongDesc") {
          extras = el("div", { class: "inspect-sub" },
            el("label", { for: "insp-longdesc-hint", text: "Long description class, ID, or selector (optional)" }),
            el("input", {
              id: "insp-longdesc-hint",
              type: "text",
              value: longDescHintValue,
              placeholder: "e.g. .long-desc, #desc, longdesc, sr-only",
              oninput: (e) => {
                longDescHintValue = e.target.value;
                try { chrome.storage.local.set({ longDescHint: longDescHintValue }); } catch (err) { /* ignore */ }
              },
              onkeydown: (e) => {
                if (e.key === "Enter" && activeInspectChecks.has("imageLongDesc")) {
                  e.preventDefault();
                  applyInspectChecks(false);
                }
              }
            })
          );
        } else if (c.id === "apgMonitor") {
          const sel = el("select", {
            id: "insp-apg-type",
            onchange: (e) => {
              apgWidgetTypeValue = e.target.value;
              if (activeInspectChecks.has("apgMonitor")) applyInspectChecks(true);
              announce(`Interactive monitor set to: ${e.target.selectedOptions[0].text}`);
            }
          }, APG_WIDGET_OPTIONS.map((o) => el("option", { value: o.value, text: o.label, selected: o.value === apgWidgetTypeValue })));
          extras = el("div", { class: "inspect-sub" },
            el("label", { for: "insp-apg-type", text: "What widget are you checking?" }),
            sel
          );
        }
        return el("div", { class: "inspect-opt" },
          el("div", { class: "field check" },
            cb,
            el("label", { for: `insp-${c.id}` },
              c.label, " ",
              el("span", { class: "badge neutral", text: c.sc })
            )
          ),
          el("p", { class: "muted inspect-desc", text: c.desc }),
          extras
        );
      })
    );
    host.appendChild(fs);
  });
}

function inspectStatusBadge(status) {
  if (status === "error") return el("span", { class: "badge r-fail", text: "Issue" });
  if (status === "warn") return el("span", { class: "badge impact-moderate", text: "Check" });
  return el("span", { class: "badge r-pass", text: "OK" });
}

function aiVerdictBadge(verdict) {
  if (verdict === "fail") return el("span", { class: "badge r-fail", text: "AI: Fails" });
  if (verdict === "needs_improvement" || verdict === "needs_review" || verdict === "warn") {
    return el("span", { class: "badge impact-moderate", text: "AI: Needs review" });
  }
  return el("span", { class: "badge r-pass", text: "AI: Sufficient" });
}

function blobOrUrlToCanvasDataUrl(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w0 = img.naturalWidth || img.width || 100;
        const h0 = img.naturalHeight || img.height || 100;
        const maxSide = 512;
        const scale = Math.min(1, maxSide / Math.max(w0, h0));
        const w = Math.max(1, Math.round(w0 * scale));
        const h = Math.max(1, Math.round(h0 * scale));
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", 0.82));
      } catch (e) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function fetchInspectImageDataUrl(item, tabId) {
  if (item.src && !item.src.startsWith("blob:")) {
    if (item.src.startsWith("data:image/")) {
      const converted = await blobOrUrlToCanvasDataUrl(item.src);
      if (converted) return converted;
    } else if (/^https?:/i.test(item.src)) {
      try {
        const res = await fetch(item.src);
        if (res.ok) {
          const blob = await res.blob();
          const objUrl = URL.createObjectURL(blob);
          const converted = await blobOrUrlToCanvasDataUrl(objUrl);
          URL.revokeObjectURL(objUrl);
          if (converted) return converted;
        }
      } catch (e) { /* fallback to page capture */ }
    }
  }
  if (!tabId || !item.selector) return null;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (sel) => new Promise((resolve) => {
        const node = document.querySelector(sel);
        if (!node) { resolve(null); return; }
        const tag = node.tagName.toLowerCase();
        const drawToJpg = (source, w0, h0) => {
          try {
            const scale = Math.min(1, 512 / Math.max(w0 || 100, h0 || 100));
            const w = Math.max(1, Math.round((w0 || 100) * scale));
            const h = Math.max(1, Math.round((h0 || 100) * scale));
            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(source, 0, 0, w, h);
            resolve(c.toDataURL("image/jpeg", 0.82));
          } catch (e) { resolve(null); }
        };
        if (tag === "canvas") { drawToJpg(node, node.width, node.height); return; }
        if (tag === "img") { drawToJpg(node, node.naturalWidth || node.width, node.naturalHeight || node.height); return; }
        if (tag === "svg") {
          try {
            const xml = new XMLSerializer().serializeToString(node);
            const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
            const img = new Image();
            const r = node.getBoundingClientRect();
            img.onload = () => drawToJpg(img, img.naturalWidth || r.width || 120, img.naturalHeight || r.height || 120);
            img.onerror = () => resolve(null);
            img.src = url;
          } catch (e) { resolve(null); }
          return;
        }
        resolve(null);
      }),
      args: [item.selector]
    });
    return result || null;
  } catch (e) {
    return null;
  }
}

function showInspectConsent(consentBox, cfg, onConfirm) {
  consentBox.replaceChildren();
  const chk = el("input", { type: "checkbox", id: "insp-ai-consent-chk" });
  const btn = el("button", {
    type: "button",
    class: "primary",
    text: "Allow and run AI review",
    onclick: () => {
      if (!chk.checked) { announce("Tick the confirmation box first."); chk.focus(); return; }
      settings.ai.consent[cfg.id] = true;
      saveSettingsSoon();
      consentBox.hidden = true;
      onConfirm();
    }
  });
  consentBox.append(
    el("p", { text: `This sends page structure or image data from the active tab to ${cfg.name} (${cfg.model}) to review WCAG compliance. Do not send pages with confidential or personal data.` }),
    el("div", { class: "field check" }, chk, el("label", { for: "insp-ai-consent-chk", text: "My client allows this, and no sensitive data is exposed" })),
    btn
  );
  consentBox.hidden = false;
  chk.focus();
  announce("Confirm AI consent before sending page content.");
}

async function runAiImagesReview(itemsList, consentBox) {
  if (aiInspectBusy) return;
  const cfg = providerCfg(settings.ai.active);
  if (!cfg.apiKey || !cfg.model) {
    announce("Add an API key and a model for the AI provider in Settings first.");
    return;
  }
  if (!cfg.vision) {
    announce(`${cfg.name} is set as text-only. Enable vision in Settings (or choose a vision model) to review images.`);
    return;
  }
  if (!settings.ai.consent[cfg.id]) {
    showInspectConsent(consentBox, cfg, () => runAiImagesReview(itemsList, consentBox));
    return;
  }
  const targets = itemsList.filter((it) => it.selector && (it.src || it.tag === "svg" || it.tag === "canvas")).slice(0, 12);
  if (!targets.length) {
    announce("No reviewable images found.");
    return;
  }
  const tab = await getActiveTab();
  if (!tab) return;

  aiInspectBusy = true;
  announce(`Asking ${cfg.name} to review ${targets.length} image(s) for WCAG 1.1.1…`);
  let reviewed = 0;
  let skipped = 0;
  try {
    for (let i = 0; i < targets.length; i += 3) {
      const slice = targets.slice(i, i + 3);
      const batchItems = [];
      const batchImages = [];
      for (const it of slice) {
        const dataUrl = await fetchInspectImageDataUrl(it, tab.id);
        if (dataUrl) {
          batchItems.push(it);
          batchImages.push(dataUrl);
        } else {
          skipped++;
        }
      }
      if (!batchItems.length) continue;
      const prompt = buildAiImageReviewPrompt({ page: inspectPage, items: batchItems });
      const raw = await aiRequest(cfg, prompt.system, prompt.user, batchImages);
      const parsed = parseAiJson(raw);
      const results = Array.isArray(parsed.results) ? parsed.results : [];
      results.forEach((r, idx) => {
        const item = batchItems[(Number(r.index) || (idx + 1)) - 1] || batchItems[idx];
        if (!item) return;
        aiImageReviews.set(item.selector, {
          role: String(r.role || "informative"),
          altRequired: r.altRequired !== false,
          verdict: String(r.verdict || "needs_improvement"),
          reason: String(r.reason || "").trim(),
          suggestedAlt: String(r.suggestedAlt || "").trim()
        });
        reviewed++;
      });
      renderInspectResults();
    }
    announce(reviewed
      ? `AI reviewed ${reviewed} image(s) for WCAG 1.1.1.${skipped ? ` (${skipped} could not be captured.)` : ""}`
      : "Could not capture image pixels for AI review.");
  } catch (err) {
    announce("AI image review failed: " + err.message);
  } finally {
    aiInspectBusy = false;
  }
}

async function runAiHeadingsReview(data, consentBox) {
  if (aiInspectBusy) return;
  const cfg = providerCfg(settings.ai.active);
  if (!cfg.apiKey || !cfg.model) {
    announce("Add an API key and a model for the AI provider in Settings first.");
    return;
  }
  if (!settings.ai.consent[cfg.id]) {
    showInspectConsent(consentBox, cfg, () => runAiHeadingsReview(data, consentBox));
    return;
  }
  aiInspectBusy = true;
  announce(`Asking ${cfg.name} to review headings and structure for WCAG 1.3.1…`);
  try {
    const headings = data.items || [];
    const visualCandidates = data.visualCandidates || [];
    const prompt = buildAiHeadingsReviewPrompt({ page: inspectPage, headings, visualCandidates });
    const raw = await aiRequest(cfg, prompt.system, prompt.user, []);
    const parsed = parseAiJson(raw);
    const findings = (Array.isArray(parsed.findings) ? parsed.findings : []).map((f) => {
      const idx = (Number(f.index) || 1) - 1;
      const srcItem = f.kind === "visual_candidate" ? visualCandidates[idx] : headings[idx];
      return {
        kind: f.kind || "heading",
        verdict: f.verdict || "warn",
        sc: f.sc || "1.3.1",
        title: String(f.title || "Heading structure issue"),
        reason: String(f.reason || ""),
        suggestion: String(f.suggestion || ""),
        selector: srcItem ? srcItem.selector : "",
        html: srcItem ? srcItem.html : ""
      };
    });
    aiHeadingsReview = {
      url: inspectPage && inspectPage.url,
      verdict: String(parsed.verdict || "needs_review"),
      summary: String(parsed.summary || ""),
      findings
    };
    renderInspectResults();
    announce(`AI heading review complete (${findings.length} finding${findings.length === 1 ? "" : "s"}).`);
  } catch (err) {
    announce("AI headings review failed: " + err.message);
  } finally {
    aiInspectBusy = false;
  }
}

function renderAiReviewBox(rev, itemForIssue) {
  if (!rev) return null;
  const issueObj = {
    selector: itemForIssue.selector,
    html: itemForIssue.html || "",
    sc: "1.1.1",
    label: `Alt text (${rev.role}): ${itemForIssue.altText || "(none)"}`,
    detail: `${rev.reason}${rev.suggestedAlt ? ` Suggested alt: "${rev.suggestedAlt}"` : ""}`
  };
  return el("div", { class: "ai-review-box" },
    el("div", { class: "inspect-item-head" },
      aiVerdictBadge(rev.verdict), " ",
      el("span", { class: "badge neutral", text: `${rev.role}${rev.altRequired ? " · alt required" : " · alt optional"}` })
    ),
    rev.reason ? el("p", { text: rev.reason }) : null,
    rev.suggestedAlt ? el("p", { class: "muted" }, "Suggested alt: ", el("code", { text: rev.suggestedAlt })) : null,
    rev.verdict !== "sufficient" && itemForIssue.selector
      ? el("div", { class: "actions" },
          el("button", { type: "button", text: "Create issue from AI finding", onclick: () => createIssueFromInspect(issueObj, inspectPage) })
        )
      : null
  );
}

function safeCsvCell(val) {
  let s = String(val === undefined || val === null ? "" : val);
  if (/^[=+@-]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function renderImageLongDescTable(body, rows, flaggedOnly) {
  const shown = flaggedOnly ? rows.filter((r) => r.altStatus === "error" || r.altStatus === "warn") : rows;
  if (!rows.length) {
    body.appendChild(el("p", { class: "muted", text: "No images found on the page." }));
    return;
  }
  const copyTsv = async () => {
    const header = ["#", "Element", "Dimensions", "Alt Text", "Long Description", "Long Desc Source", "Selector"].join("\t");
    const lines = shown.map((r) =>
      [r.index, `<${r.tag}>`, r.dims, r.altText, r.longDesc || "", r.longDescSource || "", r.selector]
        .map((v) => String(v || "").replace(/[\t\r\n]+/g, " "))
        .join("\t")
    );
    try {
      await navigator.clipboard.writeText([header].concat(lines).join("\n"));
      announce(`Copied ${shown.length} image row(s) to clipboard.`);
    } catch (err) {
      announce("Could not copy table: " + err.message);
    }
  };
  const exportCsv = () => {
    const header = ["#", "Element", "Dimensions", "Image URL", "Alt Text", "Alt Status", "Long Description", "Long Desc Source", "Selector"].map(safeCsvCell).join(",");
    const lines = shown.map((r) =>
      [r.index, `<${r.tag}>`, r.dims, r.src || "", r.altText, r.altStatus, r.longDesc || "", r.longDescSource || "", r.selector]
        .map(safeCsvCell)
        .join(",")
    );
    const name = `a11y-smart-images-${slug(inspectPage && inspectPage.title ? inspectPage.title : "page")}-${new Date().toISOString().slice(0, 10)}.csv`;
    download(name, "text/csv;charset=utf-8", "\uFEFF" + [header].concat(lines).join("\r\n"));
    announce(`Exported ${shown.length} image row(s) as CSV.`);
  };

  const consentBox = el("div", { class: "consent", hidden: true });
  body.appendChild(el("div", { class: "actions" },
    el("button", { type: "button", class: "primary", text: "AI review all (1.1.1)", onclick: () => runAiImagesReview(shown, consentBox) }),
    el("button", { type: "button", text: "Copy table (TSV)", onclick: copyTsv }),
    el("button", { type: "button", text: "Export CSV", onclick: exportCsv })
  ), consentBox);

  if (!shown.length) {
    body.appendChild(el("p", { class: "muted", text: "No flagged images. Uncheck \"Show flagged items only\" to see all images." }));
    return;
  }

  const tbody = el("tbody", {}, shown.map((r) => {
    const item = {
      selector: r.selector,
      html: r.html,
      status: r.altStatus,
      label: `#${r.index} <${r.tag}>: ${r.altText}`,
      detail: r.longDesc ? `Long description (${r.longDescSource}): ${r.longDesc}` : (r.altStatus === "error" ? "Missing alt / accessible name" : ""),
      sc: "1.1.1"
    };
    const rev = r.selector ? aiImageReviews.get(r.selector) : null;
    return el("tr", {},
      el("td", { text: String(r.index) }),
      el("td", {},
        r.src ? el("img", { src: r.src, alt: "", class: "inspect-thumb" }) : null,
        el("div", { class: "muted", text: `<${r.tag}> ${r.dims}` })
      ),
      el("td", {},
        inspectStatusBadge(r.altStatus), " ",
        el("span", { text: r.altText }),
        renderAiReviewBox(rev, r)
      ),
      el("td", {},
        r.longDesc
          ? [el("div", { text: r.longDesc }), el("div", { class: "muted", text: `Source: ${r.longDescSource}` })]
          : el("span", { class: "muted", text: "—" })
      ),
      el("td", {},
        r.selector ? el("div", { class: "actions" },
          el("button", { type: "button", text: "Highlight", onclick: () => highlightInspectItem(r) }),
          (r.src || r.tag === "svg" || r.tag === "canvas")
            ? el("button", { type: "button", text: "AI check", onclick: () => runAiImagesReview([r], body.querySelector(".consent") || body) })
            : null,
          el("button", { type: "button", text: "Create issue", onclick: () => createIssueFromInspect(item, inspectPage) })
        ) : null
      )
    );
  }));

  body.appendChild(el("div", { class: "inspect-table-wrap" },
    el("table", { class: "summary-table inspect-img-table" },
      el("thead", {}, el("tr", {},
        el("th", { scope: "col", text: "#" }),
        el("th", { scope: "col", text: "Image" }),
        el("th", { scope: "col", text: "Alt Text" }),
        el("th", { scope: "col", text: "Long Description" }),
        el("th", { scope: "col", text: "Actions" })
      )),
      tbody
    )
  ));
}

function highlightInspectItem(item) {
  if (!item || !item.selector) return;
  highlight({
    target: [item.selector],
    frameId: Number.isInteger(item.frameId) ? item.frameId : 0
  });
}

function renderInspectResults() {
  const box = $("#inspect-results");
  if (!box) return;
  box.replaceChildren();

  const keys = getActiveInspectChecks();
  if (!keys.length) {
    box.appendChild(el("p", { class: "empty muted", text: "Toggle one or more checks above to overlay structure, labels, and simulations on the active page." }));
    return;
  }

  const flaggedOnly = !!($("#opt-inspect-flagged") && $("#opt-inspect-flagged").checked);

  keys.forEach((key) => {
    const meta = INSPECT_MAP[key];
    const data = inspectResults[key];
    if (!meta || !data) return;

    const allItems = data.items || [];
    const errors = allItems.filter((x) => x.status === "error").length;
    const warns = allItems.filter((x) => x.status === "warn").length;

    const visibleItems = flaggedOnly
      ? allItems.filter((x) => x.status === "error" || x.status === "warn")
      : allItems.slice().sort((a, b) => {
          const rank = { error: 0, warn: 1, ok: 2 };
          return (rank[a.status] ?? 2) - (rank[b.status] ?? 2);
        });

    const summaryBadges = [
      el("span", { class: "sc-id", text: meta.label }),
      errors ? el("span", { class: "badge r-fail", text: `${errors} issue${errors === 1 ? "" : "s"}` }) : null,
      warns ? el("span", { class: "badge impact-moderate", text: `${warns} check${warns === 1 ? "" : "s"}` }) : null,
      (!errors && !warns && allItems.length) ? el("span", { class: "badge r-pass", text: "No flags" }) : null
    ];

    const body = el("div", { class: "detail-body" },
      el("p", { text: data.summary })
    );

    if (key === "headings") {
      const hConsent = el("div", { class: "consent", hidden: true });
      body.append(
        el("div", { class: "actions" },
          el("button", { type: "button", class: "primary", text: "AI review (1.3.1)", onclick: () => runAiHeadingsReview(data, hConsent) })
        ),
        hConsent
      );
      if (aiHeadingsReview) {
        const revBox = el("div", { class: "ai-review-box" },
          el("div", { class: "inspect-item-head" },
            aiVerdictBadge(aiHeadingsReview.verdict), " ",
            el("strong", { text: "AI Headings & Structure Review (1.3.1 / 2.4.6)" })
          ),
          aiHeadingsReview.summary ? el("p", { text: aiHeadingsReview.summary }) : null
        );
        if (aiHeadingsReview.findings.length) {
          revBox.append(el("ul", { class: "nodes" }, aiHeadingsReview.findings.map((f) =>
            el("li", { class: "node" },
              el("div", { class: "inspect-item-head" },
                aiVerdictBadge(f.verdict), " ",
                el("strong", { text: f.title }), " ",
                el("span", { class: "badge neutral", text: `SC ${f.sc}` })
              ),
              f.reason ? el("p", { class: "muted", text: f.reason }) : null,
              f.suggestion ? el("p", { text: `Fix: ${f.suggestion}` }) : null,
              el("div", { class: "actions" },
                f.selector ? el("button", { type: "button", text: "Highlight", onclick: () => highlightInspectItem(f) }) : null,
                el("button", {
                  type: "button",
                  text: "Create issue",
                  onclick: () => createIssueFromInspect({
                    selector: f.selector,
                    html: f.html,
                    sc: f.sc,
                    label: f.title,
                    detail: `${f.reason}${f.suggestion ? ` Recommendation: ${f.suggestion}` : ""}`
                  }, inspectPage)
                })
              )
            )
          )));
        }
        body.append(revBox);
      }
    }

    if (key === "images") {
      const iConsent = el("div", { class: "consent", hidden: true });
      body.append(
        el("div", { class: "actions" },
          el("button", { type: "button", class: "primary", text: "AI review images (1.1.1)", onclick: () => runAiImagesReview(visibleItems, iConsent) })
        ),
        iConsent
      );
    }

    if (key === "gradientContrast") {
      body.append(
        el("p", { class: "muted", text: "Keyboard use: Tab to a link, button, or other text control to show its contrast details. This helper checks text contrast only; icons, control boundaries, and focus indicators need a separate WCAG 1.4.11 assessment." }),
        el("p", { class: "muted", text: "WCAG text thresholds: AA requires 4.5:1 for normal text and 3:1 for large text. AAA requires 7:1 for normal text and 4.5:1 for large text. Treat sampled results as investigation evidence and verify complex backgrounds manually." }),
        el("div", { class: "actions" },
        el("button", {
          type: "button",
          text: "Refresh contrast snapshot",
          onclick: async () => {
            const tab = await getActiveTab();
            if (tab && isScannable(tab.url)) {
              await captureHoverContrastSnapshot(tab);
              announce("Contrast snapshot refreshed.");
            }
          }
        })
      ));
    }

    if (key === "apgMonitor") {
      body.append(el("div", { class: "actions" },
        el("button", {
          type: "button",
          text: "Clear interaction log",
          onclick: async () => {
            const tab = await getActiveTab();
            if (tab && isScannable(tab.url)) {
              try {
                await chrome.scripting.executeScript({
                  target: { tabId: tab.id },
                  func: () => { if (window.__a11ySmartInspect) window.__a11ySmartInspect.clearApgLog(); }
                });
              } catch (e) { /* ignore */ }
            }
            inspectResults.apgMonitor = {
              summary: "Monitor active — click or press Enter/Space/Arrows/Esc on accordions, tabs, menus, modals, switches, or sliders.",
              items: []
            };
            renderInspectResults();
            announce("Cleared interaction log.");
          }
        })
      ));
    }

    if (key === "imageLongDesc" && Array.isArray(data.rows)) {
      renderImageLongDescTable(body, data.rows, flaggedOnly);
    } else if (visibleItems.length) {
      const cap = 120;
      const shown = visibleItems.slice(0, cap);
      const list = el("ul", { class: "nodes" }, shown.map((item) => {
        const imgRev = key === "images" && item.selector ? aiImageReviews.get(item.selector) : null;
        return el("li", { class: "node" },
          el("div", { class: "inspect-item-head" },
            inspectStatusBadge(item.status),
            " ",
            el("strong", { text: item.label }),
            item.sc ? [" ", el("span", { class: "badge neutral", text: `SC ${item.sc}` })] : null
          ),
          item.frameId > 0 ? el("p", { class: "muted", text: "Found in iframe (frame " + item.frameId + ")" + (item.frameUrl ? ": " + item.frameUrl : "") }) : null,
          item.detail ? el("p", { class: "muted", text: item.detail }) : null,
          imgRev ? renderAiReviewBox(imgRev, item) : null,
          item.selector ? el("p", { class: "url muted" }, el("code", { text: item.selector })) : null,
          item.selector ? el("div", { class: "actions" },
            el("button", { type: "button", text: "Highlight", onclick: () => highlightInspectItem(item) }),
            (key === "images" && (item.src || item.tag === "svg" || item.tag === "canvas"))
              ? el("button", { type: "button", text: "AI check", onclick: () => runAiImagesReview([item], body.querySelector(".consent") || body) })
              : null,
            el("button", { type: "button", text: "Create issue", onclick: () => createIssueFromInspect(item, inspectPage) })
          ) : null
        );
      }));
      body.appendChild(list);
      if (visibleItems.length > cap) {
        body.appendChild(el("p", { class: "muted", text: `Showing first ${cap} of ${visibleItems.length} items.` }));
      }
    } else if (allItems.length && flaggedOnly) {
      body.appendChild(el("p", { class: "muted", text: "No flagged items in this check. Uncheck \"Show flagged items only\" to view all elements." }));
    }

    const det = el("details", { open: openInspectCards.has(key) },
      el("summary", {}, ...summaryBadges),
      body
    );
    det.addEventListener("toggle", () => {
      if (det.open) openInspectCards.add(key);
      else openInspectCards.delete(key);
    });
    box.appendChild(det);
  });
}


/* ---------- Accessible Name Inspector ---------- */

function nameInspectorBridge(action) {
  const KEY = "__a11ySmartNameInspectorPicker";
  const describeElement = (el) => {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const textOf = (node) => clean(node && (node.innerText || node.textContent));
    const refsFor = (attribute) => {
      const raw = el.getAttribute(attribute) || "";
      return raw.trim().split(/\s+/).filter(Boolean).map((id) => {
        const node = document.getElementById(id);
        return { id, exists: !!node, text: node ? textOf(node) : "" };
      });
    };
    const labelledByPresent = el.hasAttribute("aria-labelledby");
    const labelledBy = refsFor("aria-labelledby");
    const describedBy = refsFor("aria-describedby");
    const ariaLabelPresent = el.hasAttribute("aria-label");
    const ariaLabel = clean(el.getAttribute("aria-label"));
    const tag = el.tagName.toLowerCase();
    const explicitRole = clean(el.getAttribute("role"));
    const implicitRoles = {
      a: el.hasAttribute("href") ? "link" : "",
      area: el.hasAttribute("href") ? "link" : "",
      button: "button",
      textarea: "textbox",
      select: el.multiple ? "listbox" : "combobox",
      img: "img",
      nav: "navigation",
      main: "main",
      aside: "complementary",
      form: "form",
      table: "table",
      th: el.getAttribute("scope") === "row" ? "rowheader" : "columnheader",
      td: "cell",
      h1: "heading", h2: "heading", h3: "heading",
      h4: "heading", h5: "heading", h6: "heading"
    };
    const role = explicitRole || implicitRoles[tag] || "";
    const refsText = labelledBy.filter((r) => r.exists && r.text).map((r) => r.text).join(" ").trim();
    const labels = [];
    if (el.id) {
      Array.from(document.querySelectorAll("label")).forEach((label) => {
        if (label.htmlFor === el.id) labels.push(textOf(label));
      });
    }
    const wrappingLabel = el.closest("label");
    if (wrappingLabel && !labels.includes(textOf(wrappingLabel))) labels.push(textOf(wrappingLabel));

    let name = "";
    let nameSource = "No common name source detected";
    let nameNote = "";
    if (labelledByPresent && labelledBy.length && refsText) {
      name = refsText;
      nameSource = "aria-labelledby";
    } else if (ariaLabelPresent && ariaLabel) {
      name = ariaLabel;
      nameSource = "aria-label";
    } else if (labels.filter(Boolean).length) {
      name = labels.filter(Boolean).join(" ");
      nameSource = "Associated HTML label";
    } else if (tag === "img" || tag === "area" || (tag === "input" && String(el.type).toLowerCase() === "image")) {
      if (el.hasAttribute("alt")) {
        name = clean(el.getAttribute("alt"));
        nameSource = "Native alt attribute";
      }
    } else if (tag === "svg") {
      const title = el.querySelector("title");
      if (title && textOf(title)) {
        name = textOf(title);
        nameSource = "SVG title element";
      }
    } else if (tag === "input" && ["button", "submit", "reset"].includes(String(el.type).toLowerCase())) {
      name = clean(el.value || (el.type === "submit" ? "Submit" : el.type === "reset" ? "Reset" : ""));
      if (name) nameSource = "Input value";
    }

    const nameFromContentRoles = new Set([
      "button", "link", "checkbox", "radio", "switch", "tab", "menuitem",
      "menuitemcheckbox", "menuitemradio", "option", "treeitem", "heading",
      "rowheader", "columnheader", "cell", "term", "listitem"
    ]);
    if (!name && (["button", "a", "summary", "label", "h1", "h2", "h3", "h4", "h5", "h6"].includes(tag) || nameFromContentRoles.has(role))) {
      name = textOf(el);
      if (name) nameSource = "Element text content (estimate)";
    }
    if (!name && el.hasAttribute("title") && clean(el.getAttribute("title"))) {
      name = clean(el.getAttribute("title"));
      nameSource = "title attribute (fallback candidate)";
    }
    if (labelledByPresent && !refsText) {
      nameNote = labelledBy.length
        ? "aria-labelledby is present, but its referenced elements are missing or contain no text. Verify the ID references and resulting name."
        : "aria-labelledby is present but contains no ID references.";
    } else if (ariaLabelPresent && !ariaLabel && !name) {
      nameNote = "aria-label is present but empty.";
    } else if (!name) {
      nameNote = "No name was estimated from the common sources checked. Verify the role and applicable accessible-name computation manually.";
    }

    let description = "";
    let descriptionSource = "";
    if (describedBy.length) {
      description = describedBy.filter((r) => r.exists && r.text).map((r) => r.text).join(" ").trim();
      descriptionSource = "aria-describedby";
    }
    if (!description && el.hasAttribute("aria-description")) {
      description = clean(el.getAttribute("aria-description"));
      descriptionSource = "aria-description";
    }
    if (!description && el.hasAttribute("title") && nameSource !== "title attribute (fallback candidate)") {
      description = clean(el.getAttribute("title"));
      if (description) descriptionSource = "title attribute (possible description)";
    }

    const attributes = {};
    ["aria-label", "aria-labelledby", "aria-describedby", "aria-description", "role", "alt", "title", "for", "type", "name", "id", "hidden", "aria-hidden"].forEach((attr) => {
      if (el.hasAttribute(attr)) attributes[attr] = el.getAttribute(attr);
    });

    const selector = (() => {
      if (el.id) {
        const idSel = "#" + CSS.escape(el.id);
        try { if (document.querySelectorAll(idSel).length === 1) return idSel; } catch (e) {}
      }
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
        let part = cur.tagName.toLowerCase();
        if (cur.id) {
          const idSel = "#" + CSS.escape(cur.id);
          try {
            if (document.querySelectorAll(idSel).length === 1) {
              parts.unshift(idSel);
              break;
            }
          } catch (e) {}
        }
        const parent = cur.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter((item) => item.tagName === cur.tagName);
          if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(cur) + 1) + ")";
        }
        parts.unshift(part);
        cur = cur.parentElement;
      }
      return parts.join(" > ");
    })();

    return {
      tag, role: role || "(no role inferred)", explicitRole: explicitRole || "(none)",
      name, nameSource, nameNote,
      description, descriptionSource: descriptionSource || "(none detected)",
      labelledBy, describedBy, labels: labels.filter(Boolean),
      selector, html: (el.outerHTML || "").replace(/\s+/g, " ").slice(0, 1200),
      textContent: textOf(el).slice(0, 500),
      attributes
    };
  };

  if (action === "stop") {
    const state = window[KEY];
    if (state && state.listener) document.removeEventListener("click", state.listener, true);
    delete window[KEY];
    return { ok: true };
  }
  if (action === "get") {
    const state = window[KEY];
    return state && state.selected ? { ok: true, selected: state.selected } : { ok: true, selected: null };
  }
  if (action === "start") {
    const old = window[KEY];
    if (old && old.listener) document.removeEventListener("click", old.listener, true);
    const state = { listener: null, selected: null };
    state.listener = (event) => {
      const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
      const target = path.find((node) => node && node.nodeType === 1 && !node.closest?.("#a11y-smart-inspect-root"));
      if (!target || target === document.documentElement || target === document.body) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      state.selected = describeElement(target);
      document.removeEventListener("click", state.listener, true);
      state.listener = null;
    };
    window[KEY] = state;
    document.addEventListener("click", state.listener, true);
    return { ok: true };
  }
  return { ok: false, error: "Unknown Accessible Name Inspector action." };
}

let nameInspectorFrameCount = 0;
let nameInspectorSelection = null;

function renderNameInspectorResult(data) {
  const host = $("#name-inspector-results");
  if (!host) return;
  host.replaceChildren();
  if (!data) {
    host.appendChild(el("p", { class: "empty muted", text: "No element has been analyzed yet." }));
    return;
  }
  const refsList = (refs, label) => {
    const section = el("section", {},
      el("h4", { text: label })
    );
    if (!refs.length) section.appendChild(el("p", { class: "muted", text: "None." }));
    else section.appendChild(el("ul", {}, refs.map((ref) =>
      el("li", {},
        el("code", { text: "#" + ref.id }), " ",
        ref.exists
          ? el("span", { text: ref.text || "(referenced element has no text)" })
          : el("span", { class: "name-warning", text: "Referenced ID not found" })
      )
    )));
    return section;
  };
  const grid = (entries) => el("dl", { class: "name-grid" }, entries.flatMap(([key, value]) => [
    el("dt", { text: key }),
    el("dd", { text: value || "—" })
  ]));
  host.appendChild(
    el("div", { class: "name-value" },
      el("strong", { text: "Estimated accessible name" }),
      el("p", { text: data.name || "(No name estimated)" }),
      el("p", { class: "muted", text: "Source: " + data.nameSource })
    ),
    data.nameNote ? el("p", { class: "name-warning", text: data.nameNote }) : null,
    grid([
      ["Element", "<" + data.tag + ">"],
      ["Role", data.role],
      ["Explicit role", data.explicitRole],
      ["Estimated description", data.description],
      ["Description source", data.descriptionSource],
      ["Frame", data.frameId === 0 ? "Main document" : "Frame " + data.frameId],
      ["Selector", data.selector]
    ]),
    refsList(data.labelledBy || [], "aria-labelledby references"),
    refsList(data.describedBy || [], "aria-describedby references"),
    el("details", {},
      el("summary", { text: "Relevant attributes" }),
      el("pre", { text: JSON.stringify(data.attributes || {}, null, 2) })
    ),
    el("details", {},
      el("summary", { text: "Element HTML" }),
      el("pre", { text: data.html || "" })
    ),
    el("div", { class: "actions" },
      el("button", {
        type: "button",
        text: "Copy inspection details",
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
            announce("Accessible Name Inspector details copied.");
          } catch (err) {
            announce("Could not copy details: " + err.message);
          }
        }
      })
    )
  );
}

async function startNameInspectorPicker() {
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) {
    announce("Open a regular web page in the active tab first.");
    return;
  }
  let frames = [{ frameId: 0, url: tab.url }];
  try {
    const discovered = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    if (Array.isArray(discovered) && discovered.length) frames = discovered;
  } catch (e) {}
  let started = 0;
  for (const frame of frames) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [frame.frameId] },
        func: nameInspectorBridge,
        args: ["start"]
      });
      started++;
    } catch (e) {}
  }
  if (!started) {
    announce("Could not start the element picker in this page.");
    return;
  }
  nameInspectorFrameCount = started;
  nameInspectorSelection = null;
  $("#btn-name-read").disabled = false;
  $("#btn-name-cancel").disabled = false;
  $("#name-inspector-status").textContent = "Picker active. Click an element in the page, then return here and select Analyze selected element.";
  announce("Accessible Name Inspector picker started.");
}

async function stopNameInspectorPicker(tabOverride) {
  const tab = tabOverride || await getActiveTab();
  if (!tab) return;
  let frames = [{ frameId: 0 }];
  try {
    const discovered = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    if (Array.isArray(discovered) && discovered.length) frames = discovered;
  } catch (e) {}
  await Promise.all(frames.map((frame) => chrome.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [frame.frameId] },
    func: nameInspectorBridge,
    args: ["stop"]
  }).catch(() => {})));
}

async function readNameInspectorSelection() {
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) return;
  let frames = [{ frameId: 0, url: tab.url }];
  try {
    const discovered = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    if (Array.isArray(discovered) && discovered.length) frames = discovered;
  } catch (e) {}
  let found = null;
  for (const frame of frames) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [frame.frameId] },
        func: nameInspectorBridge,
        args: ["get"]
      });
      if (result && result.selected) {
        found = { ...result.selected, frameId: frame.frameId, frameUrl: frame.url || "" };
        break;
      }
    } catch (e) {}
  }
  await stopNameInspectorPicker(tab);
  nameInspectorFrameCount = 0;
  $("#btn-name-read").disabled = true;
  $("#btn-name-cancel").disabled = true;
  if (!found) {
    $("#name-inspector-status").textContent = "No element selected. Select Pick element on page and click an element first.";
    announce("No element was selected.");
    return;
  }
  nameInspectorSelection = found;
  $("#name-inspector-status").textContent = "Element selected. Review the estimated name and its sources below.";
  renderNameInspectorResult(found);
  announce("Accessible name details are ready.");
}

async function cancelNameInspectorPicker() {
  await stopNameInspectorPicker();
  nameInspectorFrameCount = 0;
  $("#btn-name-read").disabled = true;
  $("#btn-name-cancel").disabled = true;
  $("#name-inspector-status").textContent = "Picker cancelled.";
  announce("Element picker cancelled.");
}


async function runFocusSequenceRecorder() {
  const button = $("#btn-focus-sequence");
  const status = $("#focus-sequence-status");
  const output = $("#focus-sequence-results");
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) {
    if (status) status.textContent = "Open a regular web page before recording focus.";
    return;
  }
  let frames = [{ frameId: 0, url: tab.url }];
  try {
    const found = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    if (Array.isArray(found) && found.length) frames = found;
  } catch (err) { /* top frame fallback */ }

  if (!focusSequenceActive) {
    let started = 0;
    for (const frame of frames) {
      const target = { tabId: tab.id, frameIds: [frame.frameId] };
      try {
        const [{ result: exists }] = await chrome.scripting.executeScript({
          target, func: () => !!window.__a11ySmartInspect
        });
        if (!exists) await chrome.scripting.executeScript({ target, files: ["page-inspector.js"] });
        await chrome.scripting.executeScript({
          target, func: () => window.__a11ySmartInspect.startFocusSequence()
        });
        started++;
      } catch (err) { /* inaccessible frame */ }
    }
    if (!started) {
      if (status) status.textContent = "Could not start recording in this page.";
      return;
    }
    focusSequenceActive = true;
    if (button) button.textContent = "Stop and show sequence";
    if (status) status.textContent = "Recording. Return to the web page and use Tab and Shift+Tab. Activate Stop and show sequence when finished.";
    if (output) output.replaceChildren();
    return;
  }

  const allRecords = [];
  let stopped = 0;
  for (const frame of frames) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [frame.frameId] },
        func: () => window.__a11ySmartInspect
          ? window.__a11ySmartInspect.stopFocusSequence()
          : { ok: false, records: [] }
      });
      if (result && result.ok) {
        stopped++;
        (result.records || []).forEach((record) => allRecords.push({
          ...record,
          frameId: frame.frameId,
          frameUrl: frame.url || ""
        }));
      }
    } catch (err) { /* frame may have navigated */ }
  }
  allRecords.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  focusSequenceActive = false;
  if (button) button.textContent = "Start focus sequence recording";
  if (status) status.textContent = `Captured ${allRecords.length} focus change(s) across ${stopped} accessible frame(s). This is observed interaction evidence, not a conformance verdict.`;
  if (output) {
    output.replaceChildren();
    if (!allRecords.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No focus changes were captured. Start again, then use Tab or Shift+Tab on the page.";
      output.appendChild(empty);
    } else {
      const list = document.createElement("ol");
      allRecords.forEach((record, index) => {
        const item = document.createElement("li");
        const strong = document.createElement("strong");
        strong.textContent = `${index + 1}. ${record.name || "(no accessible name)"}`;
        const detail = document.createElement("div");
        detail.className = "muted";
        detail.textContent = `<${record.tag}>${record.role ? " role=" + record.role : ""} · ${record.navigation} · Frame ${record.frameId} · ${record.selector}`;
        item.append(strong, detail);
        list.appendChild(item);
      });
      output.appendChild(list);
    }
  }
}

function initInspectUI() {
  renderInspectToggles();
  renderInspectResults();
  if (chrome.storage && chrome.storage.local) {
    chrome.storage.local.get("longDescHint", (res) => {
      if (res && typeof res.longDescHint === "string") {
        longDescHintValue = res.longDescHint;
        const inp = $("#insp-longdesc-hint");
        if (inp) inp.value = longDescHintValue;
      }
    });
  }
  const btnRefresh = $("#btn-inspect-refresh");
  const btnFreeze = $("#btn-inspect-freeze");
  const btnClear = $("#btn-inspect-clear");
  const optFlagged = $("#opt-inspect-flagged");
  const optWatch = $("#opt-inspect-watch");
  const optHidden = $("#opt-inspect-hidden");
  const namePick = $("#btn-name-pick");
  const nameRead = $("#btn-name-read");
  const nameCancel = $("#btn-name-cancel");
  if (namePick) namePick.addEventListener("click", startNameInspectorPicker);
  if (nameRead) nameRead.addEventListener("click", readNameInspectorSelection);
  if (nameCancel) nameCancel.addEventListener("click", cancelNameInspectorPicker);
  if (btnRefresh) btnRefresh.addEventListener("click", () => applyInspectChecks(false));
  if (btnFreeze) btnFreeze.addEventListener("click", toggleFreeze);
  if (btnClear) btnClear.addEventListener("click", clearAllInspectChecks);
  if (optFlagged) optFlagged.addEventListener("change", renderInspectResults);
  if (optWatch) optWatch.addEventListener("change", () => {
    if (getActiveInspectChecks().length) applyInspectChecks(false);
  });
  if (optHidden) optHidden.addEventListener("change", () => {
    if (getActiveInspectChecks().length) applyInspectChecks(false);
  });
  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (!msg || !sender || !sender.tab) return;
      if (msg.type === "a11y-smart-apg-event" && activeInspectChecks.has("apgMonitor")) {
        getActiveTab().then((tab) => {
          if (!tab || sender.tab.id !== tab.id) return;
          inspectResults.apgMonitor = msg.result || { summary: "", items: [] };
          inspectPage = { url: tab.url, title: tab.title };
          openInspectCards.add("apgMonitor");
          renderInspectResults();
        });
        return;
      }
      if (msg.type === "a11y-smart-need-contrast-snapshot" && activeInspectChecks.has("gradientContrast")) {
        getActiveTab().then((tab) => {
          if (tab && sender.tab.id === tab.id) {
            captureHoverContrastSnapshot(tab, !!msg.forHoverTarget).catch(() => {});
          }
        }).catch(() => {});
        return;
      }
      if (msg.type === "a11y-smart-inspect-dom-changed" && isWatchEnabled() && getActiveInspectChecks().length) {
        getActiveTab().then((tab) => {
          if (!tab || sender.tab.id !== tab.id) return;
          inspectResults = msg.results || {};
          inspectPage = { url: tab.url, title: tab.title };
          renderInspectResults();
        });
      }
    });
  }
}
