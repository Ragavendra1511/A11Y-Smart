"use strict";
/* Issues, client templates, triage, annotated screenshots, AI drafting and settings.
   Loaded before sidepanel.js and uses its globals (session, checklist, el, $, announce ...) at call time. */

let templates = [];
let settings = null;
let secrets = {};
let ENV_TEXT = "";
let settingsTimer = null;
const openIssueIds = new Set();
const modelCache = {};
const AI_CONTEXT_KEYS = ["assistiveTechnology", "testedOn", "prerequisites"];
let triSeq = 0;

/* ---------- settings, templates, environment ---------- */

function defaultSettings() {
  return { ai: { active: "anthropic", providers: {}, consent: {} }, context: {}, examples: {}, lastTemplate: "client1", customFields: null, customRules: [] };
}

async function detectEnvironment() {
  try {
    const ud = navigator.userAgentData;
    if (ud && ud.getHighEntropyValues) {
      const he = await ud.getHighEntropyValues(["platformVersion", "fullVersionList"]);
      let os = ud.platform || "Unknown OS";
      const pv = String(he.platformVersion || "");
      if (os === "Windows") os = parseInt(pv.split(".")[0], 10) >= 13 ? "Windows 11" : "Windows 10";
      else if (os === "macOS" && pv) os = "macOS " + pv.split(".").slice(0, 2).join(".");
      const list = he.fullVersionList || ud.brands || [];
      const pick = list.find((b) => /Microsoft Edge/.test(b.brand)) || list.find((b) => /Google Chrome/.test(b.brand)) ||
        list.find((b) => !/not.?a.?brand|chromium/i.test(b.brand));
      if (pick) return `${os}, ${pick.brand.replace("Google ", "").replace("Microsoft ", "")} ${String(pick.version).split(".")[0]}`;
      return os;
    }
  } catch (e) { /* fall through */ }
  return navigator.platform || "Unknown OS";
}

async function loadTemplatesAndSettings() {
  const res = await fetch(chrome.runtime.getURL("data/templates.json"));
  templates = (await res.json()).templates;
  const customTpl = templates.find((t) => t.custom);
  if (customTpl) customTpl.fields = buildCustomLibrary();
  const stored = await chrome.storage.local.get("settings");
  settings = Object.assign(defaultSettings(), stored.settings || {});
  settings.ai = Object.assign({ active: "anthropic", providers: {}, consent: {} }, settings.ai);
  settings.context = settings.context || {};
  settings.examples = settings.examples || {};
  settings.customRules = Array.isArray(settings.customRules) ? settings.customRules : [];
  if (Array.isArray(settings.customFields) && customTpl) {
    const known = new Set(customTpl.fields.map((f) => f.key));
    settings.customFields = settings.customFields.filter((k, i, a) => known.has(k) && a.indexOf(k) === i);
  } else {
    settings.customFields = null;
  }
  try {
    const s = await chrome.storage.session.get("secrets");
    secrets = s.secrets || {};
  } catch (e) { secrets = {}; }
  ENV_TEXT = await detectEnvironment();
  if (!templates.find((t) => t.id === settings.lastTemplate)) settings.lastTemplate = templates[0].id;
}

function saveSettingsSoon() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(async () => {
    try { await chrome.storage.local.set({ settings }); } catch (e) { announce("Could not save settings: " + e.message); }
  }, 400);
}

function saveSecretsSoon() {
  try { if (chrome.storage.session) chrome.storage.session.set({ secrets }); } catch (e) { /* ignore */ }
}

function getTemplate(id) { return templates.find((t) => t.id === id) || templates[0]; }

/* The Custom format draws from every field the built-in formats define. Fields with the same key or the
   same label are listed once, so the picker never shows two "Steps to Reproduce" entries. */
function buildCustomLibrary() {
  const keys = new Set();
  const labels = new Set();
  const lib = [];
  templates.filter((t) => !t.custom).forEach((t) => t.fields.forEach((f) => {
    const label = f.label.toLowerCase();
    if (keys.has(f.key) || labels.has(label)) return;
    keys.add(f.key);
    labels.add(label);
    lib.push(f);
  }));
  return lib;
}

/* The fields an issue really uses: all of them for the Client formats, the user's picks for Custom. */
function activeFields(tpl) {
  if (!tpl.custom) return tpl.fields;
  const keys = Array.isArray(settings.customFields) ? settings.customFields : (tpl.defaultFields || []);
  return keys.map((k) => tpl.fields.find((f) => f.key === k)).filter(Boolean);
}
function newId() { return "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

function providerCfg(id) {
  const preset = AI_PROVIDERS[id] || AI_PROVIDERS.custom;
  const saved = settings.ai.providers[id] || {};
  return {
    id, name: preset.name, kind: preset.kind,
    baseUrl: saved.baseUrl !== undefined ? saved.baseUrl : preset.baseUrl,
    model: saved.model !== undefined ? saved.model : preset.model,
    vision: saved.vision !== undefined ? saved.vision : preset.vision,
    apiKey: saved.apiKey || ""
  };
}

function patchProvider(id, patch) {
  settings.ai.providers[id] = Object.assign({}, settings.ai.providers[id], patch);
  saveSettingsSoon();
}

/* ---------- triage ---------- */

function pageKey(url) { return String(url || "").split("#")[0]; }
function legacyFpKey(scan, v, n) { return `${pageKey(scan.url)}||${v.id}||${selectorText(n.target)}`; }
function fpKey(scan, v, n) {
  const frameId = Number.isInteger(n && n.frameId) ? String(n.frameId) : "";
  const frameUrl = encodeURIComponent(String(n && n.frameUrl || ""));
  return `${legacyFpKey(scan, v, n)}||frame:${frameId}||${frameUrl}`;
}
function nodeTriage(scan, v, n) {
  const framed = session.triage[fpKey(scan, v, n)];
  if (framed) return framed;
  const selector = selectorText(n && n.target);
  const matchingNodes = (Array.isArray(v && v.nodes) ? v.nodes : [])
    .filter((candidate) => selectorText(candidate && candidate.target) === selector);
  return matchingNodes.length === 1 ? session.triage[legacyFpKey(scan, v, n)] || null : null;
}
function nodeStatus(scan, v, n) { const t = nodeTriage(scan, v, n); return t ? t.status : "open"; }
function nodeReason(scan, v, n) { const t = nodeTriage(scan, v, n); return t ? t.reason || "" : ""; }

function setNodeStatus(scan, v, n, status, reason) {
  const key = fpKey(scan, v, n);
  // Keep an explicit open record so normalization cannot restore a stale assessment.
  session.triage[key] = { status, reason: reason || "" };
  if (window.A11ySmartSessionMigration) {
    window.A11ySmartSessionMigration.updateScanFindingAssessment(scan, v, n, status, reason || "");
  }
  queueSave();
}

function triageCounts(scan, v) {
  let valid = 0, fp = 0, open = 0;
  v.nodes.forEach((n) => {
    const s = nodeStatus(scan, v, n);
    if (s === "valid") valid++; else if (s === "fp") fp++; else open++;
  });
  open += Math.max(0, v.nodeCount - v.nodes.length);
  return { valid, fp, open };
}

/* ---------- compose report text ---------- */

function criterionFor(id) { return checklist.criteria.find((c) => c.id === id) || null; }

function autoValue(key, issue) {
  const c = criterionFor(issue.sc);
  switch (key) {
    case "url": return issue.url || "";
    case "sc": return c ? `${c.id} ${c.title}` : "";
    case "level": return c ? c.level : "";
    case "example": return issue.shots.length ? "Please refer to the screenshot" : "";
    default: return "";
  }
}

function contextValue(f) {
  if (f.sensitive) return secrets[f.key] || "";
  const v = settings.context[f.key];
  if (v !== undefined) return v;
  return f.default === "__env__" ? ENV_TEXT : (f.default || "");
}

function fieldValue(issue, f, opts) {
  if (f.type === "context") {
    if (f.sensitive && opts && opts.redact) return secrets[f.key] ? "(not included in exports)" : "";
    return contextValue(f);
  }
  if (f.type === "auto") return autoValue(f.key, issue);
  const v = issue.fields[f.key];
  if (v === undefined) return f.default || "";
  return v;
}

function formatValue(f, value) {
  if (!value) return "";
  const lines = String(value).split("\n").map((s) => s.trim()).filter(Boolean);
  if (f.list === "numbered") return lines.map((l, i) => `${i + 1}. ${l.replace(/^\d+[.)]\s*/, "")}`).join("\n");
  if (f.list === "bullets") return lines.map((l) => `- ${l.replace(/^[-*\u2022]\s*/, "")}`).join("\n");
  return String(value).trim();
}

/* Custom format: one "Label: value" entry per chosen field, in the chosen order.
   Short values stay on the label's line, longer ones go on the lines below it. */
function composeCustom(issue, tpl, opts) {
  const parts = activeFields(tpl).map((f) => {
    const val = formatValue(f, fieldValue(issue, f, opts));
    const block = !!f.list || !!f.multiline || (f.type === "ai" && !f.single) || val.includes("\n");
    return { block, text: block ? `**${f.label}:**\n${val}` : `**${f.label}:** ${val}` };
  });
  let out = "";
  parts.forEach((p, i) => {
    if (i) out += parts[i - 1].block || p.block ? "\n\n" : "\n";
    out += p.text;
  });
  return out;
}

function composeIssue(issue, opts) {
  const tpl = getTemplate(issue.templateId);
  const raw = tpl.custom ? composeCustom(issue, tpl, opts) : tpl.layout.replace(/\{\{(\w+)\}\}/g, (m, key) => {
    const f = tpl.fields.find((x) => x.key === key);
    return f ? formatValue(f, fieldValue(issue, f, opts)) : "";
  });
  const full = raw.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const sf = tpl.fields.find((f) => f.key === "summary");
  return { summary: sf ? String(fieldValue(issue, sf, opts) || "").trim() : "", full };
}

function issueTitle(issue) {
  return composeIssue(issue).summary || issue.oneLiner || "Untitled issue";
}

function refreshPreviews() {
  document.querySelectorAll("[data-preview]").forEach((pre) => {
    const issue = session.issues.find((i) => i.id === pre.dataset.preview);
    if (issue) pre.textContent = composeIssue(issue).full;
  });
}

/* ---------- issue model ---------- */

function projectPageIdForUrl(url) {
  let key = "";
  try { const parsed = new URL(String(url || "")); parsed.hash = ""; key = parsed.href; } catch (err) { return null; }
  const pages = session && session.project && Array.isArray(session.project.pages) ? session.project.pages : [];
  const page = pages.find((item) => {
    try { const parsed = new URL(item.url); parsed.hash = ""; return parsed.href === key; } catch (err) { return false; }
  });
  return page ? page.id : null;
}

function newIssue(opts) {
  const issue = Object.assign({
    id: newId(), createdAt: new Date().toISOString(), templateId: settings.lastTemplate,
    oneLiner: "", sc: "", url: "", pageTitle: "", pageId: null, source: null, nodes: [], findingIds: [], shots: [], fields: {}, prevFields: null
  }, opts || {});
  issue.pageId = projectPageIdForUrl(issue.url);
  session.issues.push(issue);
  if (typeof renderProjectPages === "function") renderProjectPages();
  queueSave();
  return issue;
}

async function createIssueFromRule(scan, v) {
  const nodes = v.nodes.filter((n) => nodeStatus(scan, v, n) === "valid");
  if (!nodes.length) { announce("Mark at least one element as valid first."); return; }
  const scs = scFromTags(v.tags).filter((id) => criterionFor(id));

  // Transfer screenshots captured in the Scan panel into the matching issue element.
  // The scan screenshot is already annotated, so retain it as-is rather than drawing
  // a second box. Resolve intrinsic dimensions so the annotation editor can reopen it.
  const importedShots = [];
  for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
    const node = nodes[nodeIndex];
    if (!node.screenshot) continue;
    try {
      const img = await loadImage(node.screenshot);
      importedShots.push({
        id: newId(),
        time: new Date().toISOString(),
        url: scan.url || "",
        title: scan.title || "",
        src: node.screenshot,
        annotated: node.screenshot,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        annotations: [],
        origin: "scan",
        nodeIndex
      });
    } catch (err) {
      announce(`A screenshot for element ${nodeIndex + 1} could not be transferred: ${err.message}`);
    }
  }

  const issue = newIssue({
    sc: scs[0] || "", url: scan.url, pageTitle: scan.title, oneLiner: v.help,
    source: { module: v.source === "custom" ? "custom-rule" : "axe", ruleId: v.id, help: v.help, impact: v.impact },
    nodes: nodes.map((n) => ({ target: n.target, html: n.html, summary: n.summary, frameId: n.frameId, frameUrl: n.frameUrl })),
    shots: importedShots
  });
  if (window.A11ySmartSessionMigration) {
    issue.findingIds = window.A11ySmartSessionMigration.findScanFindingIds(scan, v, nodes);
    if (issue.findingIds.length) queueSave();
  }
  if (issue.sc) {
    const r = ensureResult(issue.sc);
    if (r.result === "untested") { r.result = "fail"; renderChecklist(); }
  }
  showTab("tab-issues");
  openIssueIds.add(issue.id);
  renderIssues();
  const one = $(`#one-${issue.id}`);
  if (one) one.focus();
  const evidenceMessage = importedShots.length
    ? ` ${importedShots.length} existing element screenshot${importedShots.length === 1 ? " was" : "s were"} transferred.`
    : "";
  announce(`Issue created from ${nodes.length} valid ${nodes.length === 1 ? "element" : "elements"}.${evidenceMessage} Replace the description with your own one-line summary, then capture more evidence or generate the draft.`);
}

function createIssueFromInspect(item, page) {
  const inspectFinding = window.A11ySmartSessionMigration
    ? window.A11ySmartSessionMigration.addInspectFinding(item, page || {})
    : null;
  const issue = newIssue({
    sc: criterionFor(item.sc) ? item.sc : "",
    url: (page && page.url) || "",
    pageTitle: (page && page.title) || "",
    oneLiner: item.detail ? `${item.label} — ${item.detail}` : item.label,
    nodes: item.selector ? [{ target: [item.selector], html: item.html || "", summary: item.detail || item.label }] : []
  });
  if (inspectFinding && window.A11ySmartSessionMigration) {
    window.A11ySmartSessionMigration.linkIssueToFindings(issue, [inspectFinding]);
    queueSave();
  }
  if (issue.sc) {
    const r = ensureResult(issue.sc);
    if (r.result === "untested") { r.result = "fail"; renderChecklist(); }
  }
  showTab("tab-issues");
  openIssueIds.add(issue.id);
  renderIssues();
  const one = $(`#one-${issue.id}`);
  if (one) one.focus();
  announce("Issue created from visual inspection finding. Replace the description with your summary, then capture a screenshot or generate the draft.");
}

function syncManualIssueFinding(issue) {
  if (!issue || !String(issue.oneLiner || "").trim() || !window.A11ySmartSessionMigration) return;
  const findings = window.A11ySmartSessionMigration.addManualIssueFindings(issue);
  window.A11ySmartSessionMigration.linkIssueToFindings(issue, findings);
  if (typeof renderProjectPages === "function") renderProjectPages();
  queueSave();
}

async function createManualIssue() {
  const tab = await getActiveTab();
  const issue = newIssue({
    url: (tab && tab.url) || "",
    pageTitle: (tab && tab.title) || "",
    findingSource: "manual"
  });
  openIssueIds.add(issue.id);
  renderIssues();
  const one = $(`#one-${issue.id}`);
  if (one) one.focus();
  announce("New issue added.");
}

/* ---------- images and annotation ---------- */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The image could not be loaded."));
    img.src = src;
  });
}

async function shrink(dataUrl, maxWidth, quality) {
  const img = await loadImage(dataUrl);
  const k = Math.min(1, maxWidth / img.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * k));
  canvas.height = Math.max(1, Math.round(img.height * k));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { src: canvas.toDataURL("image/jpeg", quality), width: canvas.width, height: canvas.height };
}

/* Text marks: size is a percentage of a base size that grows with the image width. */
function textPx(a, width) { return Math.round(Math.max(14, width / 45) * ((a.scale || 100) / 100)); }

function textBox(ctx, a, width) {
  const px = textPx(a, width);
  ctx.font = `bold ${px}px sans-serif`;
  const lines = String(a.text || "").split("\n");
  const w = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
  return { x: a.x, y: a.y, w, h: lines.length * px * 1.25, px, lines };
}

function drawAnnotations(ctx, anns, width) {
  // Keep auto-generated element boxes subtle at the screenshot's rendered size.
  const line = Math.max(1.5, width / 900);
  const radius = Math.max(10, width / 110);
  anns.forEach((a) => {
    if (a.type === "redact") {
      ctx.fillStyle = "#000";
      ctx.fillRect(a.x, a.y, a.w, a.h);
    } else if (a.type === "box") {
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = line + 1.5;
      ctx.strokeRect(a.x, a.y, a.w, a.h);
      ctx.strokeStyle = "#e11d48";
      ctx.lineWidth = line;
      ctx.strokeRect(a.x, a.y, a.w, a.h);
      if (a.n) {
        const cx = Math.max(radius, a.x), cy = Math.max(radius, a.y);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fillStyle = "#e11d48";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = `bold ${Math.round(radius * 1.2)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(a.n), cx, cy + 1);
      }
    } else if (a.type === "text") {
      const t = textBox(ctx, a, width);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.lineJoin = "round";
      t.lines.forEach((line, i) => {
        const y = t.y + i * t.px * 1.25;
        ctx.lineWidth = Math.max(3, t.px / 4);
        ctx.strokeStyle = "#ffffff";
        ctx.strokeText(line, t.x, y);
        ctx.fillStyle = "#e11d48";
        ctx.fillText(line, t.x, y);
      });
    } else if (a.type === "arrow") {
      const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
      const head = Math.max(14, width / 60);
      [["#ffffff", line + 3], ["#e11d48", line]].forEach(([color, w]) => {
        ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = w; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(a.x1, a.y1); ctx.lineTo(a.x2, a.y2); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(a.x2, a.y2);
        ctx.lineTo(a.x2 - head * Math.cos(ang - Math.PI / 6), a.y2 - head * Math.sin(ang - Math.PI / 6));
        ctx.lineTo(a.x2 - head * Math.cos(ang + Math.PI / 6), a.y2 - head * Math.sin(ang + Math.PI / 6));
        ctx.closePath(); ctx.fill();
      });
    }
  });
}

async function renderAnnotated(shot) {
  const img = await loadImage(shot.src);
  const canvas = document.createElement("canvas");
  canvas.width = shot.width;
  canvas.height = shot.height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  drawAnnotations(ctx, shot.annotations || [], shot.width);
  return canvas.toDataURL("image/jpeg", 0.85);
}

function singleSelector(target) {
  return Array.isArray(target) && target.length === 1 && typeof target[0] === "string" ? target[0] : null;
}

function pageGetRects(selectors) {
  const items = selectors.map((sel) => {
    if (!sel) return null;
    let t = null;
    try { t = document.querySelector(sel); } catch (e) { t = null; }
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  return { vw: window.innerWidth, vh: window.innerHeight, items };
}

async function captureForIssue(issue, nodeIndex) {
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) { announce("Open a regular web page in the tab first."); return; }
  const selectors = (issue.nodes || []).map((n) => singleSelector(n.target));
  try {
    const hasNodeIndex = nodeIndex !== null && nodeIndex !== undefined;
    if (hasNodeIndex) {
      if (!selectors[nodeIndex]) {
        announce("This element is inside an iframe or shadow DOM. Scroll to it yourself, then use Capture current view and draw a box.");
        return;
      }
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageHighlight, args: [selectors[nodeIndex]] });
      await sleep(250);
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageClearHighlight });
      await sleep(150);
    }
    const targetSelectors = hasNodeIndex ? [selectors[nodeIndex]] : selectors;
    let rects = { vw: 1, vh: 1, items: [] };
    if (targetSelectors.some(Boolean)) {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageGetRects, args: [targetSelectors] });
      if (result) rects = result;
    }
    const raw = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const base = await shrink(raw, 1400, 0.8);
    const scale = rects.vw ? base.width / rects.vw : 1;
    const annotations = [];
    rects.items.forEach((r, i) => {
      if (!r) return;
      const x1 = Math.max(0, r.x), y1 = Math.max(0, r.y);
      const x2 = Math.min(rects.vw, r.x + r.w), y2 = Math.min(rects.vh, r.y + r.h);
      if (x2 - x1 < 2 || y2 - y1 < 2) return;
      const boxNum = hasNodeIndex ? nodeIndex + 1 : i + 1;
      annotations.push({ type: "box", n: boxNum, x: x1 * scale, y: y1 * scale, w: (x2 - x1) * scale, h: (y2 - y1) * scale });
    });
    const shot = {
      id: newId(), time: new Date().toISOString(), url: tab.url, title: tab.title,
      src: base.src, width: base.width, height: base.height, annotations,
      // Keep instance captures attached to the exact grouped element occurrence.
      nodeIndex: hasNodeIndex ? nodeIndex : null
    };
    shot.annotated = await renderAnnotated(shot);
    issue.shots.push(shot);
    queueSave();
    rerenderIssue(issue, null);
    announce(annotations.length
      ? `Screenshot added with ${annotations.length} marked ${annotations.length === 1 ? "element" : "elements"}.`
      : "Screenshot added. Draw a box around the problem.");
    if (!annotations.length) openAnnotator(issue, shot);
  } catch (err) {
    announce("Could not capture the screenshot: " + err.message);
  }
}

/* ---------- upload or paste a screenshot (backup when capture is not possible) ---------- */

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("the file could not be read"));
    reader.readAsDataURL(file);
  });
}

async function addUploadedShots(issue, files, origin) {
  const list = Array.from(files || []).filter(Boolean);
  if (!list.length) return;
  announce(list.length === 1 ? "Adding the screenshot." : `Adding ${list.length} screenshots.`);
  const added = [];
  const skipped = [];
  for (const file of list) {
    const name = file.name || "pasted image";
    try {
      if (!/^image\//i.test(file.type)) throw new Error("not an image file");
      if (file.size > MAX_UPLOAD_BYTES) throw new Error("larger than 25 MB");
      const raw = await readFileAsDataUrl(file);
      const base = await shrink(raw, 1400, 0.85);
      const shot = {
        id: newId(), time: new Date().toISOString(), url: issue.url || "", title: issue.pageTitle || "",
        src: base.src, width: base.width, height: base.height, annotations: [],
        origin: origin || "upload", fileName: file.name || ""
      };
      shot.annotated = await renderAnnotated(shot);
      issue.shots.push(shot);
      added.push(shot);
    } catch (err) {
      skipped.push(`${name} (${err.message})`);
    }
  }
  if (added.length) {
    queueSave();
    rerenderIssue(issue, `#up-${issue.id}`);
  }
  const skippedText = skipped.length ? ` Skipped: ${skipped.join("; ")}. Use PNG, JPEG, GIF or WebP images.` : "";
  if (!added.length) { announce("No screenshot was added." + skippedText); return; }
  if (added.length === 1) {
    announce("Screenshot added. Draw boxes, arrows or text on it, or save it as it is." + skippedText);
    openAnnotator(issue, added[0]);
  } else {
    announce(`${added.length} screenshots added. Use Edit annotations on each one to mark it up.` + skippedText);
  }
}

/* annotation dialog */
let annot = null;

function currentTool() {
  const checked = document.querySelector('input[name="annot-tool"]:checked');
  return checked ? checked.value : "box";
}

function redrawAnnot() {
  if (!annot) return;
  const canvas = $("#annot-canvas");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(annot.img, 0, 0);
  const list = annot.anns.slice();
  if (annot.draft) list.push(annot.draft);
  drawAnnotations(ctx, list, canvas.width);
  if (annot.sel && annot.anns.includes(annot.sel)) {
    // Dashed outline around the selected text. It only shows in the editor, never in the saved image.
    const b = textBox(ctx, annot.sel, canvas.width);
    const pad = 6;
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#ffffff";
    ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    ctx.setLineDash([9, 6]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#0a5a78";
    ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    ctx.restore();
  }
}

function annotPoint(e) {
  const canvas = $("#annot-canvas");
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * canvas.width / (r.width || 1), y: (e.clientY - r.top) * canvas.height / (r.height || 1) };
}

function draftFrom(tool, a, b) {
  if (tool === "arrow") return { type: "arrow", x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  const nextN = annot.anns.filter((x) => x.type === "box").reduce((m, x) => Math.max(m, x.n || 0), 0) + 1;
  const d = { type: tool === "plainbox" ? "box" : tool, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  if (tool === "box") d.n = nextN;
  return d;
}

async function openAnnotator(issue, shot) {
  try {
    const img = await loadImage(shot.src);
    const canvas = $("#annot-canvas");
    canvas.width = shot.width;
    canvas.height = shot.height;
    annot = { issue, shot, img, anns: JSON.parse(JSON.stringify(shot.annotations || [])), draft: null, start: null, sel: null, drag: null, textScale: 100 };
    $("#annot-size").value = "100";
    $("#annot-size-out").textContent = "100%";
    syncToolUI();
    redrawAnnot();
    const dlg = $("#annot-dialog");
    if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  } catch (err) {
    announce("Could not open the editor: " + err.message);
  }
}

function closeAnnotator() {
  const dlg = $("#annot-dialog");
  if (dlg.close) dlg.close(); else dlg.removeAttribute("open");
  annot = null;
}

/* ----- text tool helpers ----- */

function syncToolUI() {
  const isText = currentTool() === "text";
  $("#annot-text-opts").hidden = !isText;
  if (!isText && annot) annot.sel = null;
  updateTextControls();
}

function updateTextControls() {
  const has = !!(annot && annot.sel);
  $("#annot-del-text").setAttribute("aria-disabled", has ? "false" : "true");
}

function selectText(ann, focusInput) {
  annot.sel = ann;
  annot.textScale = ann.scale || 100;
  const input = $("#annot-text");
  input.value = ann.text;
  $("#annot-size").value = String(annot.textScale);
  $("#annot-size-out").textContent = annot.textScale + "%";
  updateTextControls();
  if (focusInput) { input.focus(); input.select(); }
}

function placeText(x, y, centered) {
  const canvas = $("#annot-canvas");
  const typed = $("#annot-text").value;
  const ann = { type: "text", x, y, text: typed.trim() ? typed : "Text", scale: annot.textScale };
  if (centered) {
    const b = textBox(canvas.getContext("2d"), ann, canvas.width);
    ann.x = Math.max(0, (canvas.width - b.w) / 2);
    ann.y = Math.max(0, (canvas.height - b.h) / 2);
  }
  annot.anns.push(ann);
  selectText(ann, true);
  redrawAnnot();
  announce("Text added. Type to change it, use Text size to resize it, or drag it on the image to move it.");
}

function hitText(p) {
  const ctx = $("#annot-canvas").getContext("2d");
  const width = $("#annot-canvas").width;
  for (let i = annot.anns.length - 1; i >= 0; i--) {
    const a = annot.anns[i];
    if (a.type !== "text") continue;
    const b = textBox(ctx, a, width);
    const pad = Math.max(8, b.px * 0.3);
    if (p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad) return a;
  }
  return null;
}

function bindAnnotator() {
  const canvas = $("#annot-canvas");
  document.querySelectorAll('input[name="annot-tool"]').forEach((r) => r.addEventListener("change", () => { syncToolUI(); redrawAnnot(); }));

  canvas.addEventListener("pointerdown", (e) => {
    if (!annot) return;
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } }
    const p = annotPoint(e);
    const tool = currentTool();
    if (tool === "text") {
      const hit = hitText(p);
      if (hit) {
        selectText(hit, false);
        annot.drag = { ann: hit, dx: p.x - hit.x, dy: p.y - hit.y };
        redrawAnnot();
      } else {
        placeText(p.x, p.y, false);
      }
      return;
    }
    annot.start = p;
    annot.draft = draftFrom(tool, p, p);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!annot) return;
    if (annot.drag) {
      const p = annotPoint(e);
      annot.drag.ann.x = p.x - annot.drag.dx;
      annot.drag.ann.y = p.y - annot.drag.dy;
      redrawAnnot();
      return;
    }
    if (!annot.start) return;
    annot.draft = draftFrom(currentTool(), annot.start, annotPoint(e));
    redrawAnnot();
  });
  const finish = (e) => {
    if (!annot) return;
    if (annot.drag) { annot.drag = null; return; }
    if (!annot.start) return;
    const d = draftFrom(currentTool(), annot.start, annotPoint(e));
    const big = d.type === "arrow" ? Math.hypot(d.x2 - d.x1, d.y2 - d.y1) > 12 : d.w > 6 && d.h > 6;
    if (big) annot.anns.push(d);
    annot.start = null;
    annot.draft = null;
    redrawAnnot();
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", () => { if (annot) { annot.start = null; annot.draft = null; annot.drag = null; redrawAnnot(); } });

  // text controls: they edit the selected text live, and set the size for the next one
  $("#annot-text").addEventListener("input", (e) => {
    if (annot && annot.sel) { annot.sel.text = e.target.value; redrawAnnot(); }
  });
  $("#annot-size").addEventListener("input", (e) => {
    const v = Number(e.target.value) || 100;
    $("#annot-size-out").textContent = v + "%";
    if (!annot) return;
    annot.textScale = v;
    if (annot.sel) { annot.sel.scale = v; redrawAnnot(); }
  });
  $("#annot-add-text").addEventListener("click", () => { if (annot) placeText(0, 0, true); });
  $("#annot-del-text").addEventListener("click", () => {
    if (!annot || !annot.sel) { announce("Select a text mark first. With the Text tool, click the text on the image."); return; }
    annot.anns = annot.anns.filter((a) => a !== annot.sel);
    annot.sel = null;
    updateTextControls();
    redrawAnnot();
    announce("Text removed.");
  });

  $("#annot-undo").addEventListener("click", () => {
    if (!annot) return;
    const gone = annot.anns.pop();
    if (gone && gone === annot.sel) annot.sel = null;
    updateTextControls();
    redrawAnnot();
    announce("Last mark removed.");
  });
  $("#annot-clear").addEventListener("click", () => { if (annot) { annot.anns = []; annot.sel = null; updateTextControls(); redrawAnnot(); announce("All marks removed."); } });
  $("#annot-cancel").addEventListener("click", closeAnnotator);
  $("#annot-save").addEventListener("click", async () => {
    if (!annot) return;
    const { issue, shot } = annot;
    shot.annotations = annot.anns.filter((a) => a.type !== "text" || String(a.text || "").trim());
    try { shot.annotated = await renderAnnotated(shot); } catch (err) { announce("Could not save the annotations: " + err.message); return; }
    queueSave();
    closeAnnotator();
    rerenderIssue(issue, null);
    announce("Annotations saved.");
  });
}

async function imageToPngBlob(dataUrl) {
  const img = await loadImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d").drawImage(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not convert the image."))), "image/png"));
}

async function copyImage(dataUrl) {
  try {
    const blob = await imageToPngBlob(dataUrl);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    announce("Image copied. Paste it into the bug tracker.");
  } catch (err) {
    announce("Could not copy the image: " + err.message);
  }
}

function downloadImage(name, dataUrl) {
  if (typeof chrome !== "undefined" && chrome.downloads && chrome.downloads.download) {
    chrome.downloads.download({ url: dataUrl, filename: `a11y-smart/${name}`, saveAs: false }, () => {
      if (chrome.runtime.lastError) {
        announce("Download failed: " + chrome.runtime.lastError.message);
      } else {
        announce(`Saved to Downloads/a11y-smart/${name}`);
      }
    });
    return;
  }
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

/* ---------- AI drafting ---------- */

function buildPromptFor(issue, imageCount) {
  const tpl = getTemplate(issue.templateId);
  const c = criterionFor(issue.sc);
  const context = {};
  tpl.fields.concat(contextFields()).forEach((f) => {
    if (f.type === "context" && AI_CONTEXT_KEYS.includes(f.key)) {
      const v = contextValue(f);
      if (v) context[f.label] = String(v).split("\n").map((x) => x.trim()).filter(Boolean).join("; ");
    }
  });
  return buildAiPrompt({
    templateName: tpl.name,
    fields: activeFields(tpl).filter((f) => f.type === "ai"),
    oneLiner: issue.oneLiner,
    criterion: c ? { id: c.id, title: c.title, level: c.level, failsIf: c.failsIf } : null,
    page: { url: issue.url, title: issue.pageTitle },
    context,
    rule: issue.source,
    nodes: (issue.nodes || []).slice(0, 5).map((n) => ({ selector: selectorText(n.target), html: n.html, summary: n.summary })),
    imageCount,
    examples: settings.examples[tpl.id] || ""
  });
}

async function generateWithAi(issue, ui) {
  if (ui.busy) return;
  const tpl = getTemplate(issue.templateId);
  const cfg = providerCfg(settings.ai.active);
  const aiFields = activeFields(tpl).filter((f) => f.type === "ai");
  if (!aiFields.length) { announce("This report format has no AI-drafted fields. Add some under Custom report fields in Settings."); return; }
  if (!issue.oneLiner.trim()) { announce("Add a one-line description first."); $(`#one-${issue.id}`).focus(); return; }
  if (!cfg.apiKey || !cfg.model) { announce("Add an API key and a model for the AI provider in Settings first."); return; }
  if (!settings.ai.consent[cfg.id]) { ui.consent.hidden = false; ui.consentCheck.focus(); announce("Confirm what will be sent before the first request."); return; }
  const images = ui.includeShots.checked && cfg.vision ? issue.shots.slice(0, 2).map((s) => s.annotated || s.src) : [];
  const prompt = buildPromptFor(issue, images.length);
  ui.busy = true;
  ui.generate.setAttribute("aria-disabled", "true");
  ui.generate.textContent = "Generating…";
  announce(`Asking ${cfg.name}. This can take up to a minute.`);
  try {
    const text = await aiRequest(cfg, prompt.system, prompt.user, images);
    const data = parseAiJson(text);
    const lower = {};
    Object.keys(data).forEach((k) => { lower[k.toLowerCase()] = data[k]; });
    const previous = Object.assign({}, issue.fields);
    let count = 0;
    aiFields.forEach((f) => {
      let v = lower[f.key.toLowerCase()];
      if (v === undefined || v === null) return;
      if (Array.isArray(v)) v = v.join("\n");
      issue.fields[f.key] = String(v).trim();
      count++;
    });
    if (!count) throw new Error("The reply had none of the expected fields.");
    if (!issue.sc && lower.sc) {
      const m = String(lower.sc).match(/\d+\.\d+\.\d+/);
      const c = m ? criterionFor(m[0]) : null;
      if (c) issue.sc = c.id;
    }
    issue.prevFields = previous;
    issue.aiMeta = { provider: cfg.id, model: cfg.model, time: new Date().toISOString() };
    queueSave();
    rerenderIssue(issue, `#gen-${issue.id}`);
    announce(`Draft added to ${count} fields. Review every field before you use it.`);
  } catch (err) {
    announce("The AI request failed: " + err.message);
  } finally {
    ui.busy = false;
    ui.generate.removeAttribute("aria-disabled");
    ui.generate.textContent = "Generate draft with AI";
  }
}

/* ---------- issues tab ---------- */

function contextFields() {
  const seen = new Map();
  templates.forEach((t) => t.fields.forEach((f) => { if (f.type === "context" && !seen.has(f.key)) seen.set(f.key, f); }));
  return Array.from(seen.values());
}

function renderContextBox() {
  const box = $("#context-fields");
  box.replaceChildren();
  contextFields().forEach((f) => {
    const id = "ctx-" + f.key;
    const input = f.multiline
      ? el("textarea", { id, rows: String(f.rows || 3) })
      : el("input", { type: f.key === "password" ? "password" : "text", id, autocomplete: "off" });
    input.value = contextValue(f);
    input.addEventListener("input", () => {
      if (f.sensitive) { secrets[f.key] = input.value; saveSecretsSoon(); }
      else { settings.context[f.key] = input.value; saveSettingsSoon(); }
      refreshPreviews();
    });
    box.append(el("div", { class: "field" },
      el("label", { for: id, text: f.label }), input,
      f.multiline ? el("span", { class: "muted", text: "Press Enter for a new line, for example one assistive technology or browser per line." }) : null,
      f.sensitive ? el("span", { class: "muted", text: "Kept in memory only. Not saved to disk, not in exports, never sent to AI." }) : null));
  });
}

function fieldRow(labelText, control, note) {
  return el("div", { class: "field" }, el("label", { for: control.id, text: labelText }), control, note ? el("span", { class: "muted", text: note }) : null);
}

function renderIssueShot(issue, s, i) {
  const descriptionId = `shot-description-${issue.id}-${i}`;
  const fallbackAlt = `Screenshot ${i + 1} of ${s.title || s.url || s.fileName || "the page"}`;
  const shotImage = el("img", { src: s.annotated || s.src, alt: String(s.description || "").trim() || fallbackAlt });
  const description = el("textarea", {
    id: descriptionId,
    rows: "2",
    "aria-label": `Evidence description for screenshot ${i + 1}`,
    placeholder: "Describe what this screenshot demonstrates (optional)"
  });
  description.value = s.description || "";
  description.addEventListener("input", () => {
    s.description = description.value;
    shotImage.alt = description.value.trim() || fallbackAlt;
    queueSave();
  });
  return el("li", { "data-shot": s.id },
    shotImage,
    el("div", { class: "field" },
      el("label", { for: descriptionId, text: "Evidence description" }),
      description,
      el("span", { class: "muted", text: "This description is included as a caption in the exported HTML report." })),
    el("div", { class: "actions" },
      el("button", { type: "button", text: "Edit annotations", "aria-label": `Edit annotations on screenshot ${i + 1}`, onclick: () => openAnnotator(issue, s) }),
      el("button", { type: "button", text: "Copy image", "aria-label": `Copy screenshot ${i + 1} to the clipboard`, onclick: () => copyImage(s.annotated || s.src) }),
      el("button", { type: "button", text: "Download", "aria-label": `Download screenshot ${i + 1}`, onclick: () => {
        const issueNum = Math.max(1, state.issues.indexOf(issue) + 1);
        const name = issue.shots.length > 1 ? `issue-${issueNum}-${i + 1}.jpg` : `issue-${issueNum}.jpg`;
        downloadImage(name, s.annotated || s.src);
      } }),
      el("button", { type: "button", text: "Remove", "aria-label": `Remove screenshot ${i + 1}`, onclick: () => { issue.shots.splice(i, 1); queueSave(); rerenderIssue(issue, null); announce("Screenshot removed."); } })));
}

function buildIssueBody(issue) {
  const id = issue.id;
  const tpl = getTemplate(issue.templateId);
  const out = [];

  const tplSel = el("select", { id: `tpl-${id}` });
  templates.forEach((t) => { const o = el("option", { value: t.id, text: t.name }); if (t.id === issue.templateId) o.selected = true; tplSel.append(o); });
  tplSel.addEventListener("change", () => {
    issue.templateId = tplSel.value; settings.lastTemplate = tplSel.value; saveSettingsSoon(); queueSave();
    rerenderIssue(issue, `#tpl-${id}`);
  });
  const scSel = el("select", { id: `sc-${id}` });
  scSel.append(el("option", { value: "", text: "Select a criterion" }));
  checklist.criteria.forEach((c) => {
    const o = el("option", { value: c.id, text: `${c.id} ${c.title} (${c.level})` });
    if (c.id === issue.sc) o.selected = true;
    scSel.append(o);
  });
  scSel.addEventListener("change", () => {
    issue.sc = scSel.value;
    if (issue.findingSource === "manual") syncManualIssueFinding(issue);
    queueSave();
    refreshPreviews();
  });
  const urlIn = el("input", { type: "text", id: `url-${id}`, autocomplete: "off" });
  urlIn.value = issue.url || "";
  urlIn.addEventListener("input", () => {
    issue.url = urlIn.value;
    issue.pageId = projectPageIdForUrl(issue.url);
    if (issue.findingSource === "manual") syncManualIssueFinding(issue);
    queueSave();
    renderIssuesPageFilter();
    if (typeof renderProjectPages === "function") renderProjectPages();
    refreshPreviews();
  });
  const one = el("textarea", { id: `one-${id}`, rows: "2" });
  one.value = issue.oneLiner || "";
  one.addEventListener("input", () => {
    issue.oneLiner = one.value;
    if (issue.findingSource === "manual") syncManualIssueFinding(issue);
    queueSave();
  });
  out.push(fieldRow("Report format", tplSel), fieldRow("WCAG 2.2 success criterion", scSel),
    fieldRow("Page URL", urlIn), fieldRow("Describe the issue in one line", one));

  if (issue.nodes && issue.nodes.length) {
    out.push(el("h4", { text: "Elements in this issue" }),
      el("ul", { class: "nodes" }, issue.nodes.map((n, i) => {
        const nodeShots = issue.shots.map((s, index) => ({ shot: s, index }))
          .filter(({ shot }) => shot.nodeIndex === i);
        return el("li", { class: "node" },
          el("p", {}, `Element ${i + 1}: `, el("code", { text: selectorText(n.target) })),
          n.summary ? el("pre", { class: "finding-summary", text: n.summary }) : null,
          el("button", { type: "button", text: "Scroll to it and capture", "aria-label": `Scroll to element ${i + 1} and capture a screenshot`, onclick: () => captureForIssue(issue, i) }),
          nodeShots.length ? el("div", { class: "node-evidence" },
            el("h5", { text: `Screenshots for element ${i + 1}` }),
            el("ul", { class: "evidence-list" }, nodeShots.map(({ shot, index }) => renderIssueShot(issue, shot, index)))
          ) : null
        );
      })));
  }

  const unassignedShots = issue.shots.map((s, index) => ({ shot: s, index }))
    .filter(({ shot }) => !Number.isInteger(shot.nodeIndex));
  out.push(el("h4", { text: "Screenshots" }));
  if (!unassignedShots.length) out.push(el("p", { class: "muted", text: "No general screenshots yet." }));
  else out.push(el("ul", { class: "evidence-list" },
    unassignedShots.map(({ shot, index }) => renderIssueShot(issue, shot, index))
  ));
  const fileIn = el("input", { type: "file", id: `file-${id}`, accept: "image/*", multiple: true, hidden: true });
  fileIn.addEventListener("change", async () => {
    const picked = Array.from(fileIn.files || []);
    fileIn.value = "";
    await addUploadedShots(issue, picked, "upload");
  });
  out.push(el("div", { class: "actions" },
    el("button", {
      type: "button", id: `cap-${id}`,
      text: issue.nodes && issue.nodes.length ? "Capture current view (marks the issue elements)" : "Capture screenshot",
      onclick: () => captureForIssue(issue, null)
    }),
    el("button", { type: "button", id: `up-${id}`, text: "Upload a screenshot", onclick: () => fileIn.click() }),
    fileIn));
  out.push(el("p", { class: "muted", text: "Can't capture the page? Upload an image file, or copy an image and press Ctrl+V (Cmd+V on Mac) while focus is anywhere in this issue." }));

  /* AI block */
  const cfg = providerCfg(settings.ai.active);
  const ui = { busy: false };
  out.push(el("h4", { text: "AI draft" }));
  out.push(el("p", { class: "muted", text: cfg.apiKey && cfg.model ? `Using ${cfg.name}, model ${cfg.model}.` : "No AI provider is set up yet. Add an API key and model in Settings." }));
  ui.includeShots = el("input", { type: "checkbox", id: `inc-${id}` });
  ui.includeShots.checked = cfg.vision;
  if (!cfg.vision) ui.includeShots.disabled = true;
  out.push(el("div", { class: "field check" }, ui.includeShots,
    el("label", { for: `inc-${id}`, text: cfg.vision ? "Send the screenshots to the AI (up to 2)" : "Screenshots are not sent (this provider is set as text-only)" })));
  ui.consentCheck = el("input", { type: "checkbox", id: `cc-${id}` });
  const consentBtn = el("button", { type: "button", text: "Allow and generate" });
  ui.consent = el("div", { class: "consent", hidden: true },
    el("p", { text: `This sends your one-line description, the page URL and title, element HTML, and the screenshots to ${cfg.name}. Usernames and passwords are never sent. Hide any client or personal data in the screenshot first.` }),
    el("div", { class: "field check" }, ui.consentCheck, el("label", { for: `cc-${id}`, text: "My client allows this, and I have hidden sensitive data" })),
    consentBtn);
  consentBtn.addEventListener("click", () => {
    if (!ui.consentCheck.checked) { announce("Tick the box to confirm first."); ui.consentCheck.focus(); return; }
    settings.ai.consent[cfg.id] = true; saveSettingsSoon(); ui.consent.hidden = true; generateWithAi(issue, ui);
  });
  out.push(ui.consent);
  ui.generate = el("button", { type: "button", class: "primary", id: `gen-${id}`, text: "Generate draft with AI", onclick: () => generateWithAi(issue, ui) });
  const actions = el("div", { class: "actions" }, ui.generate);
  if (issue.prevFields) {
    actions.append(el("button", { type: "button", text: "Undo AI draft", onclick: () => { issue.fields = issue.prevFields; issue.prevFields = null; queueSave(); rerenderIssue(issue, null); announce("Previous text restored."); } }));
  }
  out.push(actions);
  const previewDetails = el("details", {}, el("summary", { text: "Show what will be sent" }));
  const previewPre = el("pre");
  previewDetails.append(previewPre);
  previewDetails.addEventListener("toggle", () => {
    if (!previewDetails.open) return;
    const p = buildPromptFor(issue, ui.includeShots.checked && cfg.vision ? Math.min(2, issue.shots.length) : 0);
    previewPre.textContent = `${p.system}\n\n${p.user}`;
  });
  out.push(previewDetails);

  /* fields */
  out.push(el("h4", { text: "Report fields" }));
  const shown = activeFields(tpl);
  if (tpl.custom) {
    out.push(el("p", {}, `This issue uses your custom field selection (${shown.length} ${shown.length === 1 ? "field" : "fields"}). `,
      el("button", { type: "button", text: "Choose fields", onclick: () => { showTab("tab-settings"); const h = $("#custom-fields-heading"); if (h) h.focus(); } })));
  }
  shown.filter((f) => f.type === "ai" || f.type === "manual").forEach((f) => {
    const fid = `f-${id}-${f.key}`;
    const control = f.single ? el("input", { type: "text", id: fid, autocomplete: "off" }) : el("textarea", { id: fid, rows: String(f.rows || 3) });
    control.value = fieldValue(issue, f);
    control.addEventListener("input", () => { issue.fields[f.key] = control.value; queueSave(); refreshPreviews(); });
    out.push(fieldRow(f.label + (f.type === "ai" ? " (AI draft)" : ""), control, f.list ? "One item per line. Numbers or bullets are added in the report text." : null));
  });
  const autos = shown.filter((f) => f.type === "auto").map((f) => f.label);
  out.push(el("p", { class: "muted", text: `${autos.length ? `Filled automatically: ${autos.join(", ")}. ` : ""}Context fields such as course, login and assistive technology come from Test context above.` }));

  /* preview and output */
  const pre = el("pre", { class: "preview", "data-preview": id });
  pre.textContent = composeIssue(issue).full;
  out.push(el("h4", { text: "Report text" }), pre);
  const copyText = async (text, label) => {
    try { await navigator.clipboard.writeText(text); announce(label + " copied."); } catch (e) { announce("Could not copy to the clipboard."); }
  };
  let armed = false;
  const delBtn = el("button", { type: "button", text: "Delete issue" });
  delBtn.addEventListener("click", () => {
    if (!armed) { armed = true; delBtn.textContent = "Select again to confirm"; announce("Select the button again to delete this issue."); setTimeout(() => { armed = false; delBtn.textContent = "Delete issue"; }, 6000); return; }
    session.issues = session.issues.filter((x) => x.id !== issue.id);
    if (typeof renderProjectPages === "function") renderProjectPages();
    queueSave(); renderIssues(); announce("Issue deleted.");
  });
  out.push(el("div", { class: "actions" },
    el("button", { type: "button", class: "primary", text: "Copy full report", onclick: () => copyText(composeIssue(issue).full, "Report text") }),
    el("button", { type: "button", text: "Copy summary only", onclick: () => copyText(composeIssue(issue).summary, "Summary") }),
    delBtn));
  return out;
}

function linkedFindingSummary(issue) {
  const ids = Array.isArray(issue.findingIds) ? issue.findingIds : [];
  if (!ids.length) return "";
  const linkedCount = (session.findings || []).filter((finding) => finding && ids.includes(finding.id)).length;
  return linkedCount
    ? `Linked canonical findings: ${linkedCount}.`
    : `Linked canonical findings: ${ids.length} (details unavailable in this session).`;
}

function issueEl(issue) {
  const details = el("details", { "data-issue": issue.id });
  if (openIssueIds.has(issue.id)) details.open = true;
  details.addEventListener("toggle", () => { if (details.open) openIssueIds.add(issue.id); else openIssueIds.delete(issue.id); });
  details.addEventListener("paste", (e) => {
    const images = Array.from((e.clipboardData && e.clipboardData.files) || []).filter((f) => /^image\//i.test(f.type));
    if (!images.length) return; // plain text pastes behave as usual
    e.preventDefault();
    addUploadedShots(issue, images, "pasted");
  });
  const page = session.project && session.project.pages
    ? session.project.pages.find((item) => item.id === issue.pageId) : null;
  details.append(el("summary", {},
    el("span", { class: "sc-id", text: issueTitle(issue) }),
    el("span", { class: "badge neutral", text: issue.sc ? `SC ${issue.sc}` : "No criterion" }),
    el("span", { class: "badge neutral", text: getTemplate(issue.templateId).name }),
    el("span", { class: "badge neutral", text: page ? (page.title || page.url) : "Unassigned page" })));
  const body = el("div", { class: "detail-body" });
  const linkedSummary = linkedFindingSummary(issue);
  if (linkedSummary) body.append(el("p", { class: "muted", text: linkedSummary }));
  buildIssueBody(issue).forEach((node) => body.append(node));
  details.append(body);
  return details;
}

function rerenderIssue(issue, focusSelector) {
  openIssueIds.add(issue.id);
  const old = document.querySelector(`details[data-issue="${issue.id}"]`);
  const fresh = issueEl(issue);
  if (old) old.replaceWith(fresh); else $("#issues-list").append(fresh);
  if (focusSelector) { const t = fresh.querySelector(focusSelector); if (t) t.focus(); }
}

function renderIssuesPageFilter() {
  const select = $("#issues-page-filter");
  if (!select) return;
  const previous = select.value || "all";
  select.replaceChildren(el("option", { value: "all", text: "All project pages" }));
  (session.project && session.project.pages || []).forEach((page) => {
    select.append(el("option", { value: page.id, text: page.title || page.url }));
  });
  select.value = previous === "all" || (session.project.pages || []).some((page) => page.id === previous) ? previous : "all";
}

function renderIssues() {
  const list = $("#issues-list");
  if (!list) return;
  renderIssuesPageFilter();
  list.replaceChildren();
  const filter = $("#issues-page-filter") ? $("#issues-page-filter").value : "all";
  const issues = (session.issues || []).filter((issue) => filter === "all" || issue.pageId === filter);
  const summary = $("#issues-page-summary");
  if (summary) summary.textContent = filter === "all"
    ? `Showing ${issues.length} issue(s) across all project pages.`
    : `Showing ${issues.length} issue(s) for the selected page.`;
  if (!issues.length) list.append(el("p", { class: "empty", text: session.issues.length
    ? "No issues are associated with this page. Choose another page or show all project pages."
    : "No issues yet. Create one from a scan result, or select New issue." }));
  issues.forEach((issue) => list.append(issueEl(issue)));
}

/* ---------- settings tab ---------- */

function renderSettings() {
  const box = $("#ai-settings");
  box.replaceChildren();
  const active = settings.ai.active;
  const cfg = providerCfg(active);

  const sel = el("select", { id: "ai-provider" });
  Object.entries(AI_PROVIDERS).forEach(([pid, p]) => { const o = el("option", { value: pid, text: p.name }); if (pid === active) o.selected = true; sel.append(o); });
  sel.addEventListener("change", () => { settings.ai.active = sel.value; saveSettingsSoon(); renderSettings(); $("#ai-provider").focus(); });
  box.append(fieldRow("AI provider", sel));

  const key = el("input", { type: "password", id: "ai-key", autocomplete: "off" });
  key.value = cfg.apiKey;
  key.addEventListener("input", () => patchProvider(active, { apiKey: key.value.trim() }));
  box.append(fieldRow("API key", key, "Saved in this browser profile only and never exported. Use a key with a spending limit."));

  const model = el("input", { type: "text", id: "ai-model", list: "ai-models", autocomplete: "off" });
  model.value = cfg.model;
  model.addEventListener("input", () => patchProvider(active, { model: model.value.trim() }));
  const dl = el("datalist", { id: "ai-models" });
  (modelCache[active] || []).forEach((m) => dl.append(el("option", { value: m })));
  box.append(fieldRow("Model", model, "Type a model ID or use Load models."), dl);

  const base = el("input", { type: "text", id: "ai-base", autocomplete: "off" });
  base.value = cfg.baseUrl;
  base.addEventListener("input", () => patchProvider(active, { baseUrl: base.value.trim() }));
  box.append(fieldRow("Base URL", base, cfg.kind === "anthropic" ? "Claude Messages API." : "OpenAI-compatible endpoint. Requests go to this URL plus /chat/completions."));

  const vis = el("input", { type: "checkbox", id: "ai-vision" });
  vis.checked = cfg.vision;
  vis.addEventListener("change", () => patchProvider(active, { vision: vis.checked }));
  box.append(el("div", { class: "field check" }, vis, el("label", { for: "ai-vision", text: "This model can read images" })));

  box.append(el("div", { class: "actions" },
    el("button", { type: "button", text: "Load models", onclick: async () => {
      try {
        announce("Loading models.");
        modelCache[active] = await aiListModels(providerCfg(active));
        renderSettings();
        $("#ai-model").focus();
        announce(`${modelCache[active].length} models loaded. Choose one in the Model field.`);
      } catch (err) { announce("Could not load models: " + err.message); }
    } }),
    el("button", { type: "button", text: "Test connection", onclick: async () => {
      try {
        announce("Testing the connection.");
        const reply = await aiRequest(providerCfg(active), "Reply with the single word OK.", "Say OK.", []);
        announce("Connection works. The model replied: " + reply.trim().slice(0, 40));
      } catch (err) { announce("Test failed: " + err.message); }
    } })));

  const style = $("#style-settings");
  style.replaceChildren();
  const tsel = el("select", { id: "style-template" });
  templates.forEach((t) => tsel.append(el("option", { value: t.id, text: t.name })));
  const ta = el("textarea", { id: "style-examples", rows: "8" });
  const load = () => { ta.value = settings.examples[tsel.value] || ""; };
  tsel.addEventListener("change", load);
  ta.addEventListener("input", () => { settings.examples[tsel.value] = ta.value; saveSettingsSoon(); });
  load();
  style.append(fieldRow("Report format", tsel),
    fieldRow("Examples of accepted bug reports", ta, "Paste one to three. The AI follows their tone and structure. Remove client names, credentials and personal data first."));
  renderCustomFieldsSettings();
  renderCustomRulesSettings();
}

function renderCustomRulesSettings() {
  const box = $("#custom-rules-settings");
  if (!box) return;
  box.replaceChildren();
  const rules = settings.customRules || [];

  const nameIn = el("input", { type: "text", id: "cr-name", placeholder: "e.g. Icon button missing aria-label" });
  const selIn = el("input", { type: "text", id: "cr-sel", placeholder: "e.g. button.icon-only, .deprecated-modal" });
  const condSel = el("select", { id: "cr-cond" },
    el("option", { value: "present", text: "Flag whenever matching element exists" }),
    el("option", { value: "missing_attr", text: "Flag when required attribute is missing" }),
    el("option", { value: "missing_name", text: "Flag when accessible name is empty" })
  );
  const attrIn = el("input", { type: "text", id: "cr-attr", placeholder: "e.g. aria-label or alt" });
  const attrWrap = fieldRow("Required attribute", attrIn);
  attrWrap.hidden = true;
  condSel.addEventListener("change", () => { attrWrap.hidden = condSel.value !== "missing_attr"; });

  const impSel = el("select", { id: "cr-impact" },
    el("option", { value: "serious", text: "serious" }),
    el("option", { value: "moderate", text: "moderate", selected: true }),
    el("option", { value: "minor", text: "minor" }),
    el("option", { value: "critical", text: "critical" })
  );
  const scIn = el("input", { type: "text", id: "cr-sc", placeholder: "e.g. 4.1.2 (optional)" });

  const addBtn = el("button", {
    type: "button",
    class: "primary",
    text: "Add custom rule",
    onclick: () => {
      const name = nameIn.value.trim();
      const selector = selIn.value.trim();
      const condition = condSel.value;
      const attr = attrIn.value.trim();
      if (!name || !selector) { announce("Enter both a rule title and a CSS selector."); return; }
      if (condition === "missing_attr" && !attr) { announce("Enter the required attribute name."); return; }
      settings.customRules.push({
        id: newId(),
        enabled: true,
        name,
        selector,
        condition,
        attr,
        impact: impSel.value,
        sc: scIn.value.trim()
      });
      saveSettingsSoon();
      renderCustomRulesSettings();
      announce(`Added custom scan rule "${name}".`);
    }
  });

  if (rules.length) {
    box.append(el("ul", { class: "field-picker" }, rules.map((r, i) => {
      const cb = el("input", {
        type: "checkbox",
        id: `cr-en-${i}`,
        checked: r.enabled !== false,
        onchange: () => { r.enabled = cb.checked; saveSettingsSoon(); }
      });
      return el("li", {},
        el("div", { class: "field check" }, cb,
          el("label", { for: `cr-en-${i}` },
            r.name, " ",
            el("code", { text: r.selector }),
            r.sc ? [" ", el("span", { class: "badge neutral", text: `SC ${r.sc}` })] : null
          )
        ),
        el("span", { class: "badge impact-" + (r.impact || "moderate"), text: r.impact || "moderate" }),
        el("button", {
          type: "button",
          text: "Remove",
          onclick: () => {
            settings.customRules.splice(i, 1);
            saveSettingsSoon();
            renderCustomRulesSettings();
            announce("Custom rule removed.");
          }
        })
      );
    })));
  } else {
    box.append(el("p", { class: "muted", text: "No custom project rules yet." }));
  }

  box.append(el("details", {},
    el("summary", { text: "Add a custom selector rule" }),
    el("div", { class: "detail-body" },
      fieldRow("Rule title", nameIn),
      fieldRow("CSS selector", selIn),
      fieldRow("Condition", condSel),
      attrWrap,
      fieldRow("Impact", impSel),
      fieldRow("WCAG SC (optional)", scIn),
      el("div", { class: "actions" }, addBtn)
    )
  ));
}

/* ---------- custom report fields picker ---------- */

const FIELD_KIND_LABELS = { ai: "AI draft", manual: "You type it", auto: "Filled automatically", context: "From Test context" };

function setCustomFields(keys, focusId, message) {
  settings.customFields = keys;
  saveSettingsSoon();
  renderCustomFieldsSettings();
  renderIssues();
  refreshPreviews();
  if (focusId) { const t = document.getElementById(focusId); if (t) t.focus(); }
  if (message) announce(message);
}

function renderCustomFieldsSettings() {
  const box = $("#custom-fields-settings");
  if (!box) return;
  box.replaceChildren();
  const tpl = templates.find((t) => t.custom);
  if (!tpl) return;
  const byKey = (k) => tpl.fields.find((f) => f.key === k);
  const chosen = activeFields(tpl).map((f) => f.key);
  const rest = tpl.fields.map((f) => f.key).filter((k) => !chosen.includes(k));

  /* presets */
  const aliases = { stepsToReproduce: "steps" };
  const presetFrom = (t) => t.fields.map((f) => aliases[f.key] || f.key).filter((k, i, a) => byKey(k) && a.indexOf(k) === i);
  const presets = el("div", { class: "actions" });
  templates.filter((t) => !t.custom).forEach((t) => {
    const short = t.name.split(" (")[0];
    presets.append(el("button", { type: "button", text: `Start from ${short} fields`,
      onclick: () => setCustomFields(presetFrom(t), null, `Fields set to match ${short}. ${presetFrom(t).length} fields included.`) }));
  });
  presets.append(
    el("button", { type: "button", text: "Include all fields", onclick: () => setCustomFields(tpl.fields.map((f) => f.key), null, `All ${tpl.fields.length} fields included.`) }),
    el("button", { type: "button", text: "Remove all fields", onclick: () => setCustomFields([], null, "All fields removed.") }),
    el("button", { type: "button", text: "Reset to the default selection", onclick: () => setCustomFields(null, null, "Default field selection restored.") }));
  box.append(presets);

  const row = (k, included, index) => {
    const f = byKey(k);
    const cbId = `cf-${k}`;
    const cb = el("input", { type: "checkbox", id: cbId, checked: included });
    cb.addEventListener("change", () => {
      if (included) {
        const keys = chosen.filter((x) => x !== k);
        setCustomFields(keys, cbId, `${f.label} removed. ${keys.length} ${keys.length === 1 ? "field" : "fields"} included.`);
      } else {
        const keys = chosen.concat(k);
        setCustomFields(keys, cbId, `${f.label} added at position ${keys.length}.`);
      }
    });
    const li = el("li", {},
      el("div", { class: "field check" }, cb, el("label", { for: cbId, text: f.label })),
      el("span", { class: "badge neutral", text: FIELD_KIND_LABELS[f.type] || f.type }));
    if (included) {
      const move = (delta) => {
        const to = index + delta;
        if (to < 0 || to >= chosen.length) return;
        const keys = chosen.slice();
        keys.splice(to, 0, keys.splice(index, 1)[0]);
        const dir = delta < 0 ? "up" : "down";
        const atEnd = delta < 0 ? to === 0 : to === chosen.length - 1;
        setCustomFields(keys, `cf-${atEnd ? (delta < 0 ? "down" : "up") : dir}-${k}`, `${f.label} moved to position ${to + 1} of ${keys.length}.`);
      };
      li.append(
        el("button", { type: "button", id: `cf-up-${k}`, text: "Move up", "aria-label": `Move ${f.label} up`, "aria-disabled": index === 0 ? "true" : null, onclick: () => move(-1) }),
        el("button", { type: "button", id: `cf-down-${k}`, text: "Move down", "aria-label": `Move ${f.label} down`, "aria-disabled": index === chosen.length - 1 ? "true" : null, onclick: () => move(1) }));
    }
    return li;
  };

  box.append(el("h4", { text: `Included in the report, in this order (${chosen.length})` }));
  if (!chosen.length) box.append(el("p", { class: "empty", text: "No fields are included. Tick a field below to add it." }));
  else box.append(el("ul", { class: "field-picker" }, chosen.map((k, i) => row(k, true, i))));
  box.append(el("h4", { text: `Not included (${rest.length})` }));
  if (!rest.length) box.append(el("p", { class: "muted", text: "Every field is included." }));
  else box.append(el("ul", { class: "field-picker" }, rest.map((k) => row(k, false, -1))));
}

/* ---------- CSV export ---------- */

const CSV_FIXED_KEYS = new Set(["summary", "url", "sc", "level"]);

function csvCell(value) {
  let t = value === undefined || value === null ? "" : String(value);
  // Spreadsheet programs run cells that start with these characters as formulas. Text from
  // scanned pages could be hostile, so such cells get a leading apostrophe. A bullet like "- item" is left alone.
  if (/^[=+@\t\r]/.test(t) || /^-(?!\s)/.test(t)) t = "'" + t;
  return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

function csvText(rows) {
  // BOM so Excel opens accents and non-Latin text correctly; CRLF line ends per RFC 4180.
  return "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function issuesCsvRows() {
  const cols = [];
  session.issues.forEach((issue) => activeFields(getTemplate(issue.templateId)).forEach((f) => {
    if (f.sensitive || CSV_FIXED_KEYS.has(f.key) || cols.some((c) => c.key === f.key)) return;
    cols.push({ key: f.key, label: f.label });
  }));
  const rows = [["#", "Issue title", "Report format", "Page URL", "WCAG success criterion", "Level"]
    .concat(cols.map((c) => c.label), ["Screenshots (count)", "Full report text", "Created"])];
  session.issues.forEach((issue, i) => {
    const tpl = getTemplate(issue.templateId);
    const fields = activeFields(tpl);
    const c = criterionFor(issue.sc);
    const vals = cols.map((col) => {
      const f = fields.find((x) => x.key === col.key);
      return f ? formatValue(f, fieldValue(issue, f, { redact: true })) : "";
    });
    rows.push([i + 1, issueTitle(issue), tpl.name, issue.url || "", c ? `${c.id} ${c.title}` : "", c ? c.level : ""]
      .concat(vals, [issue.shots.length, composeIssue(issue, { redact: true }).full, issue.createdAt || ""]));
  });
  return rows;
}

function checklistCsvRows() {
  const rows = [["Criterion", "Title", "Level", "Principle", "Result", "Notes", "axe-core findings", "Evidence screenshots (count)"]];
  checklist.criteria.forEach((c) => {
    const r = getResult(c.id);
    const found = axeFindingsFor(c.id).map((f) => `${f.rule} (${f.count})`).join("; ");
    rows.push([c.id, c.title, c.level, c.principle, RESULT_LABELS[r.result], r.notes || "", found, (r.evidence || []).length]);
  });
  return rows;
}

function scanCsvRows() {
  const rows = [["Page URL", "Page title", "Scanned", "Section", "Rule ID", "Impact", "Rule description", "WCAG success criteria",
    "Element selector", "Element HTML", "axe-core note", "Triage", "Rule details URL"]];
  session.scans.forEach((s) => {
    [["Violation", s.violations], ["Needs review", s.incomplete]].forEach(([section, list]) => {
      filteredRules(s, list).rules.forEach((v) => v.nodes.forEach((n) => {
        rows.push([s.url, s.title, s.time, section, v.id, v.impact || "", v.help, scFromTags(v.tags).join(", "),
          selectorText(n.target), n.html, n.summary || "", n._status === "valid" ? "Valid issue" : "Not reviewed", v.helpUrl]);
      }));
    });
  });
  return rows;
}

/* ---------- init ---------- */

function initIssuesUI() {
  $("#btn-new-issue").addEventListener("click", createManualIssue);
  $("#issues-page-filter").addEventListener("change", renderIssues);
  bindAnnotator();
  renderContextBox();
  renderIssues();
  renderSettings();
}
