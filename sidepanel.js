"use strict";

const TOOL_NAME = "A11y SMART for Web";
const TOOL_VERSION = "0.4.0";
const RESULT_LABELS = { untested: "Untested", pass: "Pass", fail: "Fail", na: "Not applicable", cantTell: "Can't tell" };
const RESULT_ORDER = ["untested", "pass", "fail", "na", "cantTell"];
const IMPACT_ORDER = ["critical", "serious", "moderate", "minor"];
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

let checklist = { meta: {}, criteria: [] };
let session = null;
let saveTimer = null;
let statusTimer = null;
let scanning = false;
let currentUrl = null;
let resetArmed = false;
let lastRev = null;
let selectTabFn = null;
const openRules = new Set();
const expandedRules = new Set();
const openIds = new Set();

const $ = (sel, root = document) => root.querySelector(sel);

/* ---------- small helpers ---------- */

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(props)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "class") node.className = val;
    else if (key === "text") node.textContent = val;
    else if (key.startsWith("on") && typeof val === "function") node.addEventListener(key.slice(2), val);
    else if (val === true) node.setAttribute(key, "");
    else node.setAttribute(key, val);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function announce(message) {
  const box = $("#status");
  box.textContent = "";
  setTimeout(() => { box.textContent = message; }, 50);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { box.textContent = ""; }, 8000);
}

function fmtTime(iso) {
  try { return new Date(iso).toLocaleString(); } catch (e) { return iso; }
}

function slug(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "session";
}

function escapeHtml(value) {
  return String(value === undefined || value === null ? "" : value).replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function download(filename, mime, text) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ---------- session state ---------- */

function createLocalId(prefix) {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  return prefix + "_" + random;
}

function auditPageKey(value) {
  try {
    const url = new URL(String(value || ""));
    url.hash = "";
    return url.href;
  } catch (err) {
    return String(value || "").trim();
  }
}

function ensureProjectState(target) {
  const value = target && typeof target === "object" ? target : {};
  const now = new Date().toISOString();
  if (!value.project || typeof value.project !== "object") {
    value.project = {
      id: createLocalId("project"),
      name: value.siteName || "",
      websiteUrl: "",
      createdAt: value.createdAt || now,
      updatedAt: now,
      pages: [],
      selectedPageId: null
    };
  }
  const project = value.project;
  project.id = String(project.id || createLocalId("project"));
  project.name = String(value.siteName || project.name || "");
  project.websiteUrl = String(project.websiteUrl || "");
  project.pages = Array.isArray(project.pages) ? project.pages.filter((page) => page && typeof page.url === "string" && page.url) : [];
  const seen = new Set();
  project.pages = project.pages.map((page) => Object.assign({
    id: createLocalId("page"),
    title: "",
    status: "not-started",
    createdAt: now,
    lastScannedAt: null
  }, page)).filter((page) => {
    const key = auditPageKey(page.url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Preserve older scan history while making its pages visible in the registry.
  (Array.isArray(value.scans) ? value.scans : []).forEach((scan) => {
    if (!scan || !scan.url || seen.has(auditPageKey(scan.url))) return;
    seen.add(auditPageKey(scan.url));
    project.pages.push({
      id: createLocalId("page"),
      url: scan.url,
      title: scan.title || "",
      status: "scanned",
      createdAt: scan.time || now,
      lastScannedAt: scan.time || null
    });
  });
  if (!project.pages.some((page) => page.id === project.selectedPageId)) {
    project.selectedPageId = project.pages.length ? project.pages[0].id : null;
  }
  const pageIdForUrl = (url) => {
    const key = auditPageKey(url);
    const page = key ? project.pages.find((item) => auditPageKey(item.url) === key) : null;
    return page ? page.id : null;
  };
  (Array.isArray(value.findings) ? value.findings : []).forEach((finding) => {
    if (!finding || !finding.page) return;
    const pageId = pageIdForUrl(finding.page.url);
    if (pageId) finding.page.pageId = pageId;
  });
  (Array.isArray(value.issues) ? value.issues : []).forEach((issue) => {
    if (issue) issue.pageId = pageIdForUrl(issue.url);
  });
  return value;
}

function newSession() {
  const created = {
    schemaVersion: 2,
    id: String(Date.now()),
    siteName: "",
    createdAt: new Date().toISOString(),
    project: null,
    scans: [],
    findings: [],
    results: {},
    issues: [],
    triage: {},
    guided: {}
  };
  ensureProjectState(created);
  window.__A11Y_SMART_ACTIVE_SESSION__ = created;
  return created;
}

function normalizeSession(sess) {
  const normalized = ensureProjectState(window.A11ySmartSessionMigration.normalizeSession(sess));
  window.__A11Y_SMART_ACTIVE_SESSION__ = normalized;
  return normalized;
}

function upsertProjectPage(url, title) {
  const rawUrl = String(url || "").trim();
  let parsed;
  try { parsed = new URL(rawUrl); } catch (err) { return null; }
  if (!["http:", "https:", "file:"].includes(parsed.protocol)) return null;
  const key = auditPageKey(parsed.href);
  let page = session.project.pages.find((item) => auditPageKey(item.url) === key);
  if (!page) {
    page = {
      id: createLocalId("page"),
      url: parsed.href,
      title: String(title || ""),
      status: "not-started",
      createdAt: new Date().toISOString(),
      lastScannedAt: null
    };
    session.project.pages.push(page);
  } else if (title && !page.title) {
    page.title = String(title);
  }
  session.project.selectedPageId = page.id;
  session.project.updatedAt = new Date().toISOString();
  if (!session.project.websiteUrl && parsed.origin && parsed.origin !== "null") {
    session.project.websiteUrl = parsed.origin;
  }
  (session.issues || []).forEach((issue) => {
    if (issue && auditPageKey(issue.url) === key) issue.pageId = page.id;
  });
  (session.findings || []).forEach((finding) => {
    if (finding && finding.page && auditPageKey(finding.page.url) === key) finding.page.pageId = page.id;
  });
  return page;
}

function projectPageDashboardData(page) {
  const pageKey = auditPageKey(page.url);
  const findings = (session.findings || []).filter((finding) =>
    finding && finding.page && (
      finding.page.pageId === page.id || auditPageKey(finding.page.url) === pageKey
    ));
  const issues = (session.issues || []).filter((issue) =>
    issue && (issue.pageId === page.id || auditPageKey(issue.url) === pageKey)
  );
  const results = page.checklistResults && typeof page.checklistResults === "object"
    ? page.checklistResults : {};
  const checklistCounts = { untested: 0, pass: 0, fail: 0, na: 0, cantTell: 0 };
  checklist.criteria.forEach((criterion) => {
    const result = results[criterion.id] && results[criterion.id].result || "untested";
    if (Object.prototype.hasOwnProperty.call(checklistCounts, result)) checklistCounts[result]++;
    else checklistCounts.untested++;
  });
  const findingCounts = Object.create(null);
  findings.forEach((finding) => {
    const status = finding.assessment && finding.assessment.status || "unknown";
    findingCounts[status] = (findingCounts[status] || 0) + 1;
  });
  const reviewed = checklistCounts.pass + checklistCounts.fail + checklistCounts.na + checklistCounts.cantTell;
  return { findings, issues, checklistCounts, findingCounts, reviewed };
}

function renderProjectDashboard() {
  const box = $("#project-dashboard");
  if (!box || !session || !session.project) return;
  box.replaceChildren();
  const pages = session.project.pages || [];
  const pageData = pages.map((page) => ({ page, data: projectPageDashboardData(page) }));
  const scanned = pages.filter((page) => page.lastScannedAt || page.status === "scanned").length;
  const inProgress = pages.filter((page) => page.status === "in-progress").length;
  const failed = pages.filter((page) => page.status === "scan-failed").length;
  const notStarted = pages.length - scanned - inProgress - failed;
  const allFindings = session.findings || [];
  const allIssues = session.issues || [];
  const findingStatus = Object.create(null);
  allFindings.forEach((finding) => {
    const status = finding && finding.assessment && finding.assessment.status || "unknown";
    findingStatus[status] = (findingStatus[status] || 0) + 1;
  });
  const assignedFindingIds = new Set(pageData.flatMap(({ data }) => data.findings.map((finding) => finding.id)));
  const assignedIssueIds = new Set(pageData.flatMap(({ data }) => data.issues.map((issue) => issue.id)));
  const unassignedFindings = allFindings.filter((finding) => !assignedFindingIds.has(finding.id)).length;
  const unassignedIssues = allIssues.filter((issue) => !assignedIssueIds.has(issue.id)).length;
  const checklistTotal = pages.length * checklist.criteria.length;
  const checklistReviewed = pageData.reduce((sum, item) => sum + item.data.reviewed, 0);
  const checklistTotals = { pass: 0, fail: 0, na: 0, cantTell: 0 };
  pageData.forEach(({ data }) => {
    ["pass", "fail", "na", "cantTell"].forEach((key) => { checklistTotals[key] += data.checklistCounts[key]; });
  });

  box.append(el("div", { class: "project-dashboard-summary" },
    el("p", {}, el("strong", { text: "Page coverage: " }),
      `${scanned} of ${pages.length} registered pages scanned; ${notStarted} not started, ${inProgress} in progress, ${failed} failed.`),
    el("p", {}, el("strong", { text: "Checklist activity: " }),
      `${checklistReviewed} of ${checklistTotal} page-criterion entries reviewed. Pass ${checklistTotals.pass}, fail ${checklistTotals.fail}, not applicable ${checklistTotals.na}, can't tell ${checklistTotals.cantTell}.`),
    el("p", {}, el("strong", { text: "Findings: " }),
      `${allFindings.length} recorded occurrences. Open ${findingStatus.open || 0}, confirmed ${findingStatus.confirmed || 0}, false positive ${findingStatus["false-positive"] || 0}, needs review ${findingStatus["needs-review"] || 0}, resolved ${findingStatus.resolved || 0}.`),
    el("p", {}, el("strong", { text: "Issue drafts: " }),
      `${allIssues.length} total; ${unassignedIssues} not associated with a registered page. ${unassignedFindings} findings are not associated with a registered page.`)
  ));

  if (!pages.length) {
    box.append(el("p", { class: "empty", text: "Add audit pages to see project progress." }));
    return;
  }
  const table = el("table", { class: "project-dashboard-table" },
    el("caption", { text: "Progress by audit page" }),
    el("thead", {}, el("tr", {},
      ["Page", "Scan", "Findings", "Checklist", "Issue drafts"].map((label) => el("th", { scope: "col", text: label }))
    )),
    el("tbody", {}, pageData.map(({ page, data }) => {
      const scanLabel = page.lastScannedAt || page.status === "scanned" ? "Scanned"
        : page.status === "in-progress" ? "In progress"
        : page.status === "scan-failed" ? "Failed" : "Not started";
      const counts = data.findingCounts;
      return el("tr", {},
        el("th", { scope: "row" }, el("span", { text: page.title || page.url }), el("span", { class: "muted project-dashboard-url", text: page.url })),
        el("td", { text: scanLabel }),
        el("td", { text: `${data.findings.length} total (open ${counts.open || 0}, review ${counts["needs-review"] || 0})` }),
        el("td", { text: `${data.reviewed}/${checklist.criteria.length} reviewed (pass ${data.checklistCounts.pass}, fail ${data.checklistCounts.fail})` }),
        el("td", { text: String(data.issues.length) })
      );
    }))
  );
  box.append(table);
}

function renderProjectPages() {
  const box = $("#project-pages");
  if (!box || !session || !session.project) return;
  box.replaceChildren();
  renderProjectDashboard();
  const pages = session.project.pages || [];
  if (!pages.length) {
    box.append(el("p", { class: "empty", text: "No pages added yet. Add a URL, add the current page, or run your first scan." }));
    return;
  }
  pages.forEach((page) => {
    const selected = page.id === session.project.selectedPageId;
    const label = page.title || page.url;
    const pageKey = auditPageKey(page.url);
    const findingCount = (session.findings || []).filter((finding) => finding && finding.page && auditPageKey(finding.page.url) === pageKey).length;
    const issueCount = (session.issues || []).filter((issue) => issue && auditPageKey(issue.url) === pageKey).length;
    const state = page.lastScannedAt ? "Last scanned " + fmtTime(page.lastScannedAt)
      : page.status === "in-progress" ? "Scan in progress"
      : page.status === "scan-failed" ? "Last scan failed" : "Not scanned";
    const item = el("div", { class: "project-page", role: "listitem" },
      el("div", { class: "project-page-info" },
        el("strong", { text: label }),
        el("span", { class: "muted project-page-url", text: page.url }),
        el("span", { class: "muted", text: state }),
        el("span", { class: "muted", text: `Findings: ${findingCount} · Issues: ${issueCount}` })
      ),
      el("button", {
        type: "button",
        text: selected ? "Selected" : "Open & select",
        "aria-current": selected ? "page" : null,
        disabled: selected && auditPageKey(page.url) === auditPageKey(currentUrl),
        onclick: () => openProjectPage(page.id)
      })
    );
    box.append(item);
  });
}

async function addProjectPageFromInput() {
  const input = $("#project-page-url");
  const raw = input.value.trim();
  if (!raw) { announce("Enter a page URL first."); input.focus(); return; }
  let parsed;
  try { parsed = new URL(raw); } catch (err) { announce("Enter a complete URL, including https://."); input.focus(); return; }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    announce("Only HTTP and HTTPS URLs can be added manually.");
    input.focus();
    return;
  }
  const page = upsertProjectPage(parsed.href, $("#project-page-title").value.trim());
  if (!page) { announce("Could not add this page URL."); return; }
  input.value = "";
  $("#project-page-title").value = "";
  queueSave();
  renderProjectPages();
  announce("Page added to the audit project.");
}

async function addCurrentProjectPage() {
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) { announce("Open a regular web page before adding the current page."); return; }
  const page = upsertProjectPage(tab.url, tab.title || "");
  if (!page) { announce("Could not add the current page."); return; }
  queueSave();
  renderProjectPages();
  announce("Current page added to the audit project.");
}

async function openProjectPage(pageId) {
  const page = session.project.pages.find((item) => item.id === pageId);
  if (!page) return;
  session.project.selectedPageId = page.id;
  session.project.updatedAt = new Date().toISOString();
  queueSave();
  renderProjectPages();
  const tab = await getActiveTab();
  if (!tab) { announce("Could not find the active browser tab."); return; }
  if (auditPageKey(tab.url) === auditPageKey(page.url)) {
    currentUrl = tab.url;
    renderScanResults();
    announce("This audit page is selected.");
    return;
  }
  try {
    await chrome.tabs.update(tab.id, { url: page.url });
    announce("Opening the selected audit page. Wait for it to load, then scan it.");
  } catch (err) {
    announce("Could not open this page: " + (err.message || String(err)));
  }
}

function showTab(tabId) {
  const tab = document.getElementById(tabId);
  if (tab && selectTabFn) selectTabFn(tab, false);
}

function getChecklistPage() {
  if (!session || !session.project || !currentUrl || !isScannable(currentUrl)) return null;
  const key = auditPageKey(currentUrl);
  let page = session.project.pages.find((item) => auditPageKey(item.url) === key);
  if (!page) {
    page = upsertProjectPage(currentUrl, $("#page-title") && $("#page-title").textContent || "");
    if (page) {
      queueSave();
      renderProjectPages();
    }
  }
  if (page && session.project.selectedPageId !== page.id) {
    session.project.selectedPageId = page.id;
    session.project.updatedAt = new Date().toISOString();
    queueSave();
    renderProjectPages();
  }
  return page || null;
}

function getResult(id) {
  const page = getChecklistPage();
  const results = page ? page.checklistResults : session.results;
  return (results && results[id]) || { result: "untested", notes: "", evidence: [] };
}

function ensureResult(id) {
  const page = getChecklistPage();
  const results = page
    ? (page.checklistResults || (page.checklistResults = {}))
    : session.results;
  if (!results[id]) results[id] = { result: "untested", notes: "", evidence: [] };
  return results[id];
}

function queueSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

async function saveNow() {
  try {
    session.rev = Date.now() + "-" + Math.random().toString(36).slice(2);
    lastRev = session.rev;
    await chrome.storage.local.set({ session });
  } catch (err) {
    announce("Could not save your work: " + err.message);
  }
}

/* ---------- active tab ---------- */

const IN_DEVTOOLS = !!(chrome.devtools && chrome.devtools.inspectedWindow);

async function getActiveTab() {
  if (IN_DEVTOOLS) {
    try { return await chrome.tabs.get(chrome.devtools.inspectedWindow.tabId); } catch (e) { return null; }
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isScannable(url) {
  return /^(https?|file):/i.test(url || "");
}

async function refreshPageInfo() {
  const tab = await getActiveTab();
  $("#page-title").textContent = (tab && tab.title) || "No page";
  $("#page-url").textContent = (tab && tab.url) || "";
  const url = (tab && tab.url) || null;
  if (url !== currentUrl) {
    currentUrl = url;
    renderProjectPages();
    renderChecklist();
    renderScanResults();
    renderReport();
    if (typeof getActiveInspectChecks === "function" && getActiveInspectChecks().length) {
      applyInspectChecks(true);
    }
    if (typeof syncFreezeFromTab === "function") syncFreezeFromTab(tab);
  }
}

chrome.tabs.onActivated.addListener(() => { if (!IN_DEVTOOLS) refreshPageInfo(); });
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  const relevant = IN_DEVTOOLS ? tabId === chrome.devtools.inspectedWindow.tabId : tab.active;
  if (relevant && (change.status === "complete" || change.url || change.title)) {
    refreshPageInfo();
    if (change.status === "complete") {
      if (typeof getActiveInspectChecks === "function" && getActiveInspectChecks().length) {
        applyInspectChecks(true);
      }
      if (typeof syncFreezeFromTab === "function") syncFreezeFromTab(tab);
    }
  }
});

/* ---------- functions injected into the page (must be self-contained) ---------- */

async function pageRunAxe(tags) {
  try {
    const raw = await axe.run(document, {
      runOnly: { type: "tag", values: tags },
      resultTypes: ["violations", "incomplete"]
    });
    const compact = (list) => list.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      description: v.description,
      helpUrl: v.helpUrl,
      tags: v.tags,
      nodeCount: v.nodes.length,
      nodes: v.nodes.map((n) => ({
        target: n.target,
        html: (n.html || "").slice(0, 300),
        summary: n.failureSummary || ""
      }))
    }));
    return {
      ok: true,
      version: axe.version,
      url: location.href,
      title: document.title,
      violations: compact(raw.violations),
      incomplete: compact(raw.incomplete)
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function pageHighlight(selector, tryTrigger) {
  const ATTR = "data-a11y-smart-hl";
  const STYLE_ID = "a11y-smart-hl-style";
  document.querySelectorAll("[" + ATTR + "]").forEach((n) => n.removeAttribute(ATTR));
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = "[" + ATTR + "]{outline:4px solid #e11d48 !important;outline-offset:3px !important;box-shadow:0 0 0 8px rgba(255,255,255,.85) !important;}";
    document.head.appendChild(style);
  }
  let target = null;
  try { target = document.querySelector(selector); } catch (e) { target = null; }
  if (!target) return { ok: false };

  let openedDetails = false;
  let cur = target.parentElement;
  while (cur) {
    if (cur.tagName === "DETAILS" && !cur.open) {
      cur.open = true;
      openedDetails = true;
    }
    cur = cur.parentElement;
  }

  const isVisibleNow = (el) => {
    let p = el;
    while (p && p.nodeType === 1) {
      if (p.hasAttribute("hidden")) return false;
      if (p.tagName === "DIALOG" && !p.open) return false;
      const st = getComputedStyle(p);
      if (st.display === "none" || st.visibility === "hidden") return false;
      p = p.parentElement;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };

  let triggerClicked = false;
  if (!isVisibleNow(target) && tryTrigger) {
    let anc = target;
    while (anc && anc.nodeType === 1) {
      if (anc.id) {
        try {
          const trigger = document.querySelector(
            `button[aria-controls="${CSS.escape(anc.id)}"][aria-expanded="false"]:not([type="submit"]), ` +
            `[role="button"][aria-controls="${CSS.escape(anc.id)}"][aria-expanded="false"]`
          );
          if (trigger && isVisibleNow(trigger)) {
            trigger.click();
            triggerClicked = true;
            break;
          }
        } catch (e) { /* ignore */ }
      }
      anc = anc.parentElement;
    }
  }

  const visible = isVisibleNow(target);
  target.setAttribute(ATTR, "1");
  if (visible) target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  return { ok: true, hidden: !visible, openedDetails, triggerClicked };
}

function pageClearHighlight() {
  document.querySelectorAll("[data-a11y-smart-hl]").forEach((n) => n.removeAttribute("data-a11y-smart-hl"));
  const style = document.getElementById("a11y-smart-hl-style");
  if (style) style.remove();
  return true;
}

/* ---------- scanning ---------- */

function scFromTags(tags) {
  return (tags || [])
    .map((t) => { const m = /^wcag(\d)(\d)(\d+)$/.exec(t); return m ? m[1] + "." + m[2] + "." + m[3] : null; })
    .filter(Boolean);
}

async function runScan() {
  if (scanning) return;
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) {
    announce("This page can't be scanned. Open a regular web page and try again.");
    return;
  }
  const auditPage = upsertProjectPage(tab.url, tab.title || "");
  if (auditPage) {
    auditPage.status = "in-progress";
    renderProjectPages();
    queueSave();
  }
  scanning = true;
  const btn = $("#btn-scan");
  btn.setAttribute("aria-disabled", "true");
  btn.textContent = "Scanning…";
  announce("Scanning the page and its accessible frames. This can take a few seconds.");
  const pausedInspect = typeof getActiveInspectChecks === "function" ? getActiveInspectChecks() : [];
  try {
    if (pausedInspect.length) await syncInspectChecksOnPage([], tab);

    const tags = WCAG_TAGS.slice();
    const bestPractice = $("#opt-best").checked;
    const customChecks = $("#opt-custom-rules") && $("#opt-custom-rules").checked;
    if (bestPractice) tags.push("best-practice");
    const userRules = (typeof settings !== "undefined" && settings && Array.isArray(settings.customRules))
      ? settings.customRules.filter((r) => r.enabled !== false)
      : [];

    // Enumerate frames explicitly so each finding retains the frameId needed for
    // subsequent highlight/selection operations. Failed frame injections are isolated.
    const frameInfos = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    const frames = (frameInfos && frameInfos.length ? frameInfos : [{ frameId: 0, url: tab.url, parentFrameId: -1 }])
      .slice().sort((a, b) => a.frameId === 0 ? -1 : b.frameId === 0 ? 1 : a.frameId - b.frameId);

    const violationMap = new Map();
    const incompleteMap = new Map();
    const frameErrors = [];
    let topResult = null;
    let axeVersion = null;
    let framesScanned = 0;

    const mergeRules = (map, rules, frameId, frameUrl) => {
      (rules || []).forEach((rule) => {
        const nodes = (rule.nodes || []).map((node) => Object.assign({}, node, {
          frameId,
          frameUrl
        }));
        const existing = map.get(rule.id);
        if (existing) {
          existing.nodes.push(...nodes);
          existing.nodeCount = (existing.nodeCount || 0) + (rule.nodeCount || nodes.length);
        } else {
          map.set(rule.id, Object.assign({}, rule, { nodes, nodeCount: rule.nodeCount || nodes.length }));
        }
      });
    };

    for (const frame of frames) {
      const frameTarget = { tabId: tab.id, frameIds: [frame.frameId] };
      try {
        const [{ result: hasAxe }] = await chrome.scripting.executeScript({
          target: frameTarget,
          func: () => typeof window.axe !== "undefined"
        });
        if (!hasAxe) {
          await chrome.scripting.executeScript({
            target: frameTarget,
            files: ["lib/axe.min.js"]
          });
        }

        const [{ result }] = await chrome.scripting.executeScript({
          target: frameTarget,
          func: pageRunAxe,
          args: [tags]
        });
        if (!result || !result.ok) throw new Error((result && result.error) || "axe-core returned no result.");
        if (frame.frameId === 0) {
          topResult = result;
          axeVersion = result.version;
        }
        framesScanned++;

        mergeRules(violationMap, result.violations, frame.frameId, result.url || frame.url);
        mergeRules(incompleteMap, result.incomplete, frame.frameId, result.url || frame.url);

        if (customChecks) {
          const [{ result: hasCustom }] = await chrome.scripting.executeScript({
            target: frameTarget,
            func: () => typeof window.__a11ySmartCustomRules !== "undefined"
          });
          if (!hasCustom) {
            await chrome.scripting.executeScript({ target: frameTarget, files: ["custom-rules.js"] });
          }
          const [{ result: customRes }] = await chrome.scripting.executeScript({
            target: frameTarget,
            func: (opts) => window.__a11ySmartCustomRules.run(opts),
            args: [{
              axeViolations: result.violations,
              axeIncomplete: result.incomplete,
              bestPractice,
              userRules
            }]
          });
          if (customRes) {
            mergeRules(violationMap, customRes.violations, frame.frameId, result.url || frame.url);
            mergeRules(incompleteMap, customRes.incomplete, frame.frameId, result.url || frame.url);
          }
        }
      } catch (frameErr) {
        frameErrors.push({ frameId: frame.frameId, url: frame.url || "", error: String(frameErr && frameErr.message || frameErr) });
      }
    }

    if (!topResult) {
      const topError = frameErrors.find((item) => item.frameId === 0);
      throw new Error(topError ? "The main document could not be scanned: " + topError.error : "The main document did not return a scan result.");
    }

    const violations = Array.from(violationMap.values());
    const incomplete = Array.from(incompleteMap.values());
    let screenshot = null;
    if ($("#opt-shot").checked) {
      try {
        const raw = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 80 });
        screenshot = await downscale(raw, 1000, 0.7);
      } catch (shotErr) {
        screenshot = null;
      }
    }

    const scan = {
      url: topResult.url,
      title: topResult.title,
      time: new Date().toISOString(),
      axeVersion,
      bestPractice,
      customChecks: !!customChecks,
      screenshot,
      framesScanned,
      framesSkipped: frameErrors.length,
      frameErrors,
      violations,
      incomplete
    };
    session.scans = session.scans.filter((s) => s.url !== scan.url);
    session.scans.push(scan);
    if (auditPage) {
      auditPage.title = scan.title || auditPage.title;
      auditPage.status = "scanned";
      auditPage.lastScannedAt = scan.time;
      session.project.updatedAt = scan.time;
      renderProjectPages();
    }
    queueSave();
    currentUrl = tab.url;
    renderScanResults();
    renderChecklist();
    const elements = scan.violations.reduce((n, v) => n + v.nodeCount, 0);
    const skippedNote = frameErrors.length ? `, ${frameErrors.length} frame(s) could not be inspected` : "";
    announce(`Scan complete: ${scan.violations.length} failing rules on ${elements} elements across ${framesScanned} frame(s)${skippedNote}; ${scan.incomplete.length} rules need review.`);
    $("#scan-results h3").focus();
  } catch (err) {
    if (auditPage) {
      auditPage.status = "scan-failed";
      session.project.updatedAt = new Date().toISOString();
      renderProjectPages();
      queueSave();
    }
    let msg = err && err.message ? err.message : String(err);
    if (/file/i.test(tab.url) && /cannot access|permission/i.test(msg)) {
      msg += " For local files, turn on Allow access to file URLs for this extension.";
    }
    announce("Scan failed: " + msg);
  } finally {
    if (pausedInspect.length) {
      try { await syncInspectChecksOnPage(pausedInspect, tab); } catch (e) { /* ignore */ }
    }
    scanning = false;
    btn.removeAttribute("aria-disabled");
    btn.textContent = "Scan this page";
  }
}

async function highlight(nodeOrTarget) {
  const tab = await getActiveTab();
  if (!tab) return;
  const node = Array.isArray(nodeOrTarget) ? { target: nodeOrTarget, frameId: 0 } : (nodeOrTarget || {});
  const target = node.target;
  const frameId = Number.isInteger(node.frameId) ? node.frameId : 0;
  if (!Array.isArray(target) || target.length !== 1 || typeof target[0] !== "string") {
    announce("This element uses a complex axe selector (for example, a shadow-DOM path) and cannot be highlighted by the current selector highlighter.");
    return;
  }
  const frameTarget = { tabId: tab.id, frameIds: [frameId] };
  try {
    let [{ result }] = await chrome.scripting.executeScript({
      target: frameTarget, func: pageHighlight, args: [target[0], true]
    });
    if (result && result.ok && result.triggerClicked && result.hidden) {
      await sleep(180);
      ([{ result }] = await chrome.scripting.executeScript({
        target: frameTarget, func: pageHighlight, args: [target[0], false]
      }));
    }
    if (!result || !result.ok) {
      announce("Element not found in the selected frame. The page may have changed since the scan.");
    } else if (result.hidden) {
      announce("Element is currently hidden. Open its menu or dialog, then try highlighting again.");
    } else {
      announce(`Element highlighted in frame ${frameId}.`);
    }
  } catch (err) {
    announce("Could not highlight the element in this frame: " + err.message);
  }
}

async function clearHighlight() {
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: pageClearHighlight });
    announce("Highlight cleared.");
  } catch (err) {
    announce("Could not clear the highlight.");
  }
}

function renderNodeShot(box, n, v) {
  box.replaceChildren();
  if (!n.screenshot) return;
  box.append(
    el("img", { src: n.screenshot, alt: `Screenshot of the page with the element ${selectorText(n.target)} marked (${v.help})` }),
    el("button", {
      type: "button", text: "Remove element screenshot",
      onclick: () => { delete n.screenshot; queueSave(); renderNodeShot(box, n, v); announce("Element screenshot removed."); }
    })
  );
}

async function captureElementShot(n, v, box) {
  if (n && Number.isInteger(n.frameId) && n.frameId !== 0) {
    announce("Iframe element screenshots are not yet supported. Highlight the element in its frame and capture the visible tab manually for now.");
    return;
  }
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) { announce("Open the scanned page in the tab first."); return; }
  if (!Array.isArray(n.target) || n.target.length !== 1 || typeof n.target[0] !== "string") {
    announce("This element is inside an iframe or shadow DOM, so its screenshot can't be captured yet.");
    return;
  }
  const selector = n.target[0];
  let highlighted = false;
  try {
    announce("Capturing screenshot.");
    // Scroll the element into view. The page outline is removed again before the capture so the
    // only mark on the image is the box drawn below, the same style the Issues tab uses.
    const [{ result: hl }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageHighlight, args: [selector] });
    if (!hl || !hl.ok) { announce("Element not found. The page may have changed since the scan."); return; }
    highlighted = true;
    await sleep(350);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageClearHighlight });
    highlighted = false;
    await sleep(150);
    const [{ result: rects }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageGetRects, args: [[selector]] });
    const r = rects && rects.items && rects.items[0];
    if (!r) throw new Error("Element not found.");
    const raw = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const base = await shrink(raw, 1400, 0.8);
    const scale = rects.vw ? base.width / rects.vw : 1;
    const x1 = Math.max(0, r.x), y1 = Math.max(0, r.y);
    const x2 = Math.min(rects.vw, r.x + r.w), y2 = Math.min(rects.vh, r.y + r.h);
    const visible = x2 - x1 >= 2 && y2 - y1 >= 2;
    const annotations = visible
      ? [{ type: "box", x: x1 * scale, y: y1 * scale, w: (x2 - x1) * scale, h: (y2 - y1) * scale }]
      : [];
    const shot = { src: base.src, width: base.width, height: base.height, annotations };
    n.screenshot = await renderAnnotated(shot);
    queueSave();
    renderNodeShot(box, n, v);
    announce(visible
      ? "Screenshot saved with the element boxed in the full view. It will appear in the exported report."
      : "Screenshot saved, but the element has no visible area in the view, so no box was drawn.");
  } catch (err) {
    announce("Could not capture the screenshot: " + err.message);
  } finally {
    if (highlighted) {
      try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageClearHighlight }); } catch (e) { /* ignore */ }
    }
  }
}

function inspectInElements(nodeOrTarget) {
  if (!IN_DEVTOOLS) return;
  const node = Array.isArray(nodeOrTarget) ? { target: nodeOrTarget, frameId: 0 } : (nodeOrTarget || {});
  const target = node.target;
  if (!Array.isArray(target) || target.length !== 1 || typeof target[0] !== "string") {
    announce("This element uses a complex selector and cannot be selected in the Elements panel.");
    return;
  }
  const options = node.frameId && node.frameUrl ? { frameURL: node.frameUrl } : {};
  chrome.devtools.inspectedWindow.eval(
    `inspect(document.querySelector(${JSON.stringify(target[0])}))`,
    options,
    (res, err) => {
      announce(err && err.isException ? "Could not select the element in the Elements panel." : "Element selected in the Elements panel.");
    }
  );
}

function selectorText(target) {
  return (target || []).map((t) => (Array.isArray(t) ? t.join(" ") : t)).join(" >> ");
}

function ruleItem(v, scan, kind) {
  const key = `${scan.url}||${kind}||${v.id}`;
  const scs = scFromTags(v.tags);
  const details = el("details", { "data-rule": key });
  if (openRules.has(key)) details.open = true;
  details.addEventListener("toggle", () => { if (details.open) openRules.add(key); else openRules.delete(key); });
  const countSpan = el("span", { class: "muted" });
  const updateCounts = () => {
    const c = triageCounts(scan, v);
    countSpan.textContent = `${c.valid} valid, ${c.fp} false positive, ${c.open} not reviewed`;
  };
  updateCounts();
  details.append(el("summary", {},
    el("span", { class: "badge impact-" + (v.impact || "minor"), text: v.impact || "review" }),
    v.source === "custom" ? el("span", { class: "badge neutral", text: "Custom" }) : null,
    el("span", { text: v.help }),
    el("span", { class: "muted", text: `${v.nodeCount} ${v.nodeCount === 1 ? "element" : "elements"}.` }),
    countSpan
  ));
  const body = el("div", { class: "detail-body" });
  body.append(el("p", { text: v.description }));
  body.append(el("p", {}, "Rule ID: ", el("code", { text: v.id }), ". ",
    el("a", { href: v.helpUrl, target: "_blank", rel: "noopener noreferrer", text: "Rule details (opens in a new tab)" })));
  if (scs.length) body.append(el("p", { text: "WCAG success criteria: " + scs.join(", ") }));

  const bulk = (status) => {
    v.nodes.forEach((n) => { if (nodeStatus(scan, v, n) === "open") setNodeStatus(scan, v, n, status, ""); });
    renderChecklist();
    renderScanResults(key);
    announce(status === "valid" ? "Unreviewed elements marked as valid." : "Unreviewed elements marked as false positive.");
  };
  const isContrastReview = kind === "i" && v.id === "color-contrast" && typeof measurePixelContrast === "function";
  body.append(el("div", { class: "actions" },
    el("button", { type: "button", text: "Mark unreviewed as valid", "aria-label": `Mark unreviewed elements as valid for ${v.help}`, onclick: () => bulk("valid") }),
    el("button", { type: "button", text: "Mark unreviewed as false positive", "aria-label": `Mark unreviewed elements as false positive for ${v.help}`, onclick: () => bulk("fp") }),
    isContrastReview ? el("button", {
      type: "button",
      text: "Check all pixel contrast",
      onclick: async () => {
        const tab = await getActiveTab();
        if (!tab || !isScannable(tab.url)) { announce("Open the scanned page in the tab first."); return; }
        const sels = v.nodes.filter((n) => Array.isArray(n.target) && n.target.length === 1).map((n) => n.target[0]).slice(0, 40);
        if (!sels.length) { announce("No single-selector elements to sample."); return; }
        announce("Sampling rendered pixels behind text…");
        try {
          const res = await measurePixelContrast(tab, sels);
          const bySel = new Map((res.results || []).map((r) => [r.selector, r]));
          let count = 0;
          v.nodes.forEach((n) => {
            if (Array.isArray(n.target) && bySel.has(n.target[0])) {
              n.pixelContrast = bySel.get(n.target[0]);
              count++;
            }
          });
          queueSave();
          renderScanResults(key);
          announce(`Sampled pixel contrast for ${count} element(s).`);
        } catch (err) {
          announce("Could not sample pixel contrast: " + err.message);
        }
      }
    }) : null,
    el("button", { type: "button", class: "primary", text: "Create issue from valid elements", "aria-label": `Create an issue from the valid elements for ${v.help}`, onclick: () => createIssueFromRule(scan, v) })
  ));

  const hide = $("#opt-hide-fp") && $("#opt-hide-fp").checked;
  const list = el("ul", { class: "nodes" });
  const showAll = expandedRules.has(key);
  const shownNodes = showAll ? v.nodes : v.nodes.slice(0, 50);
  shownNodes.forEach((n, i) => {
    const status = nodeStatus(scan, v, n);
    if (hide && status === "fp") return;
    const shotBox = el("div", { class: "node-shot" });
    renderNodeShot(shotBox, n, v);
    const label = `element ${i + 1} of ${v.nodeCount} for ${v.help}`;
    const tid = "tri-" + (++triSeq);
    const select = el("select", { id: tid },
      el("option", { value: "open", text: "Not reviewed" }),
      el("option", { value: "valid", text: "Valid issue" }),
      el("option", { value: "fp", text: "False positive" }));
    select.value = status;
    const reason = el("input", { type: "text", id: tid + "-r", placeholder: "Reason (optional)", "aria-label": `Reason this is a false positive, ${label}`, autocomplete: "off" });
    reason.value = nodeReason(scan, v, n);
    reason.hidden = status !== "fp";
    select.addEventListener("change", () => {
      setNodeStatus(scan, v, n, select.value, reason.value);
      reason.hidden = select.value !== "fp";
      updateCounts();
      renderChecklist();
      announce(`Element ${i + 1} marked ${select.selectedOptions[0].text}.`);
    });
    reason.addEventListener("input", () => setNodeStatus(scan, v, n, select.value, reason.value));
    const contrastBox = n.pixelContrast
      ? el("div", { class: "ai-review-box" },
          el("div", { class: "inspect-item-head" },
            el("span", { class: `badge ${n.pixelContrast.status === "ok" ? "r-pass" : "r-fail"}`, text: n.pixelContrast.status === "ok" ? "Pixel Contrast: Pass" : "Pixel Contrast: Fail" }), " ",
            el("strong", { text: `${n.pixelContrast.minRatio}:1${n.pixelContrast.maxRatio !== n.pixelContrast.minRatio ? `–${n.pixelContrast.maxRatio}:1` : ""} (needs ${n.pixelContrast.threshold}:1)` })
          ),
          el("p", { class: "muted", text: `${n.pixelContrast.bgType} · FG ${n.pixelContrast.fgHex} vs worst BG ${n.pixelContrast.worstBgHex}` })
        )
      : null;

    list.append(el("li", { class: "node" },
      el("div", { class: "triage" }, el("label", { for: tid, text: `Triage element ${i + 1}` }), select, reason),
      el("p", {}, el("code", { text: selectorText(n.target) }), n.frameId ? el("span", { class: "muted", text: ` · iframe frame ${n.frameId}: ${n.frameUrl || "URL unavailable"}` }) : null),
      el("pre", { text: n.html }),
      n.summary ? el("pre", { text: n.summary }) : null,
      contrastBox,
      el("div", { class: "actions" },
        el("button", { type: "button", text: "Highlight on page", "aria-label": `Highlight ${label}`, onclick: () => highlight(n) }),
        el("button", { type: "button", text: "Clear highlights", "aria-label": `Clear page highlights after reviewing ${label}`, onclick: clearHighlight }),
        isContrastReview && Array.isArray(n.target) && n.target.length === 1 ? el("button", {
          type: "button",
          text: "Check pixel contrast",
          onclick: async () => {
            const tab = await getActiveTab();
            if (!tab || !isScannable(tab.url)) { announce("Open the scanned page in the tab first."); return; }
            announce("Sampling rendered pixels behind text…");
            try {
              const res = await measurePixelContrast(tab, [n.target[0]]);
              const hit = res.results && res.results[0];
              if (!hit) { announce("Could not sample pixels for this element (it may be hidden)."); return; }
              n.pixelContrast = hit;
              queueSave();
              renderScanResults(key);
              announce(`Measured ${hit.minRatio}:1 (needs ${hit.threshold}:1) — ${hit.status === "ok" ? "Pass" : "Fail"}.`);
            } catch (err) {
              announce("Could not sample pixel contrast: " + err.message);
            }
          }
        }) : null,
        el("button", { type: "button", text: "Capture screenshot with element boxed", "aria-label": `Capture a full-view screenshot with ${label} boxed`, onclick: () => captureElementShot(n, v, shotBox) }),
        IN_DEVTOOLS ? el("button", { type: "button", text: "Show in Elements panel", "aria-label": `Show ${label} in the Elements panel`, onclick: () => inspectInElements(n) }) : null
      ),
      shotBox
    ));
  });
  body.append(list);
  if (v.nodes.length > shownNodes.length) {
    body.append(
      el("p", { class: "muted", text: `Showing the first ${shownNodes.length} of ${v.nodes.length} elements.` }),
      el("div", { class: "actions" },
        el("button", {
          type: "button",
          text: `Show all ${v.nodes.length} elements`,
          onclick: () => { expandedRules.add(key); renderScanResults(key); }
        })
      )
    );
  } else if (v.nodeCount > v.nodes.length) {
    body.append(el("p", { class: "muted", text: `Showing the first ${v.nodes.length} of ${v.nodeCount} elements.` }));
  }
  details.append(body);
  return details;
}

function sortRules(rules) {
  return rules.slice().sort((a, b) => {
    const ia = IMPACT_ORDER.indexOf(a.impact), ib = IMPACT_ORDER.indexOf(b.impact);
    const ra = ia < 0 ? 99 : ia, rb = ib < 0 ? 99 : ib;
    return ra - rb || b.nodeCount - a.nodeCount;
  });
}

function renderScanResults(focusKey) {
  const box = $("#scan-results");
  box.replaceChildren();
  const scan = session.scans.find((s) => s.url === currentUrl);
  if (!scan) {
    box.append(el("p", { class: "empty", text: "No scan yet for this page. Select Scan this page to run axe-core." }));
    return;
  }
  const elements = scan.violations.reduce((n, v) => n + v.nodeCount, 0);
  box.append(el("h3", { tabindex: "-1", text: "Scan results" }));
  box.append(el("p", {},
    `Scanned ${fmtTime(scan.time)} with axe-core ${scan.axeVersion}${scan.customChecks ? " + A11y SMART custom checks" : ""}. `,
    `${scan.violations.length} failing rules on ${elements} elements across ${scan.framesScanned || 1} frame(s). ${scan.framesSkipped || 0} frame(s) could not be inspected. ${scan.incomplete.length} rules need manual review.`));

  if (scan.screenshot) {
    const shot = el("details", {}, el("summary", { text: "Page screenshot taken at scan time" }),
      el("div", { class: "detail-body" }, el("img", { src: scan.screenshot, alt: `Screenshot of ${scan.title || scan.url} taken at scan time` })));
    box.append(shot);
  }

  box.append(el("h3", { text: "Violations" }));
  if (!scan.violations.length) box.append(el("p", { class: "empty", text: "axe-core found no violations. Complete the manual checklist to confirm conformance." }));
  sortRules(scan.violations).forEach((v) => box.append(ruleItem(v, scan, "v")));

  box.append(el("h3", { text: "Needs review" }));
  if (!scan.incomplete.length) box.append(el("p", { class: "empty", text: "No rules need review." }));
  sortRules(scan.incomplete).forEach((v) => box.append(ruleItem(v, scan, "i")));
  if (focusKey) {
    const target = Array.from(box.querySelectorAll("details[data-rule]")).find((d) => d.dataset.rule === focusKey);
    if (target) target.querySelector("summary").focus();
  }
}

/* ---------- checklist ---------- */

function axeFindingsFor(id) {
  const out = [];
  for (const s of session.scans) {
    for (const v of s.violations) {
      if (!scFromTags(v.tags).includes(id)) continue;
      const kept = v.nodes.filter((n) => nodeStatus(s, v, n) !== "fp").length + Math.max(0, v.nodeCount - v.nodes.length);
      if (kept) out.push({ rule: v.id, count: kept, url: s.url });
    }
  }
  return out;
}

function filteredCriteria() {
  const level = $("#f-level").value;
  const status = $("#f-status").value;
  const query = $("#f-search").value.trim().toLowerCase();
  return checklist.criteria.filter((c) =>
    (level === "all" || c.level === level) &&
    (status === "all" || getResult(c.id).result === status) &&
    (!query || (c.id + " " + c.title + " " + c.guideline).toLowerCase().includes(query)));
}

function renderChecklist() {
  const list = $("#checklist-list");
  list.replaceChildren();
  const page = getChecklistPage();
  const scope = $("#checklist-scope");
  const legacyNote = $("#checklist-legacy-note");
  if (scope) {
    scope.textContent = page
      ? "Page checklist: " + (page.title || page.url) + " (" + page.url + ")"
      : "No scannable active page. Checklist results cannot be assigned to a page until you open a supported web page.";
  }
  if (legacyNote) {
    const legacyCount = Object.keys(session.results || {}).length;
    legacyNote.hidden = !legacyCount;
    legacyNote.textContent = legacyCount
      ? legacyCount + " legacy session-level checklist result(s) are preserved but have no reliable page attribution. They have not been copied to any page."
      : "";
  }
  const items = filteredCriteria();
  if (!items.length) {
    list.append(el("p", { class: "empty", text: "No criteria match these filters." }));
  } else {
    let lastPrinciple = null;
    for (const c of items) {
      if (c.principle !== lastPrinciple) {
        list.append(el("h3", { text: c.principle }));
        lastPrinciple = c.principle;
      }
      list.append(criterionEl(c));
    }
  }
  updateProgress();
}

function updateProgress() {
  const n = { untested: 0, pass: 0, fail: 0, na: 0, cantTell: 0 };
  checklist.criteria.forEach((c) => { n[getResult(c.id).result]++; });
  const total = checklist.criteria.length;
  $("#progress").textContent =
    `${total - n.untested} of ${total} reviewed. Pass ${n.pass}, fail ${n.fail}, not applicable ${n.na}, can't tell ${n.cantTell}.`;
}

function setResult(c, value, detailsEl) {
  ensureResult(c.id).result = value;
  queueSave();
  const badge = $("[data-result-badge]", detailsEl);
  badge.className = "badge r-" + value;
  badge.textContent = RESULT_LABELS[value];
  updateProgress();
  renderProjectDashboard();
  announce(`${c.id} marked ${RESULT_LABELS[value]}.`);
}

function criterionEl(c) {
  const r = getResult(c.id);
  const pageScopeAvailable = !!getChecklistPage();
  const details = el("details", { "data-sc": c.id });
  if (openIds.has(c.id)) details.open = true;
  details.addEventListener("toggle", () => {
    if (details.open) openIds.add(c.id); else openIds.delete(c.id);
  });

  const findings = axeFindingsFor(c.id);
  const issues = findings.reduce((n, f) => n + f.count, 0);
  details.append(el("summary", {},
    el("span", { class: "sc-id", text: c.id }),
    el("span", { text: c.title }),
    el("span", { class: "badge neutral", text: "Level " + c.level }),
    c.newIn22 ? el("span", { class: "badge neutral", text: "New in 2.2" }) : null,
    issues ? el("span", { class: "badge axe", text: `axe: ${issues} ${issues === 1 ? "issue" : "issues"}` }) : null,
    el("span", { class: "badge r-" + r.result, "data-result-badge": "", text: RESULT_LABELS[r.result] })
  ));

  const body = el("div", { class: "detail-body" });
  body.append(el("p", {}, el("strong", { text: "Applies when: " }), c.appliesWhen));
  body.append(el("p", {}, el("strong", { text: "Tools: " }), c.tools.join(", ")));
  body.append(el("h4", { text: "How to test" }), el("ol", {}, c.howToTest.map((s) => el("li", { text: s }))));
  body.append(el("p", {}, el("strong", { text: "Fails if: " }), c.failsIf));
  if (findings.length) {
    body.append(el("h4", { text: "Found by axe-core" }),
      el("ul", {}, findings.map((f) => el("li", {}, el("code", { text: f.rule }), ` (${f.count} on ${f.url})`))));
  }
  body.append(el("p", {}, el("a", {
    href: c.understandingUrl, target: "_blank", rel: "noopener noreferrer",
    text: `Understanding ${c.id} (opens in a new tab)`
  })));

  const fieldset = el("fieldset", {}, el("legend", { text: `Result for ${c.id} ${c.title}` }));
  const radios = el("div", { class: "radios" });
  for (const value of RESULT_ORDER) {
    const id = `r-${c.id}-${value}`;
    const input = el("input", { type: "radio", name: "res-" + c.id, id, value, disabled: !pageScopeAvailable });
    input.checked = r.result === value;
    input.addEventListener("change", () => setResult(c, value, details));
    radios.append(el("label", { for: id }, input, RESULT_LABELS[value]));
  }
  fieldset.append(radios);
  body.append(fieldset);

  const noteId = "n-" + c.id;
  const notes = el("textarea", { id: noteId, rows: "3", disabled: !pageScopeAvailable });
  notes.value = r.notes || "";
  notes.addEventListener("input", () => { ensureResult(c.id).notes = notes.value; queueSave(); });
  body.append(el("div", { class: "field" }, el("label", { for: noteId, text: `Notes for ${c.id}` }), notes));

  const evidenceBox = el("div");
  renderEvidence(c, evidenceBox);
  body.append(el("h4", { text: "Evidence" }), evidenceBox);
  body.append(el("div", { class: "actions" },
    el("button", { type: "button", text: "Capture screenshot", disabled: !pageScopeAvailable, "aria-label": `Capture screenshot of the current page for ${c.id}`, onclick: () => captureEvidence(c, evidenceBox) }),
    el("button", { type: "button", text: "Copy defect text", "aria-label": `Copy defect text for ${c.id}`, onclick: () => copyDefect(c) })
  ));

  details.append(body);
  return details;
}

function renderEvidence(c, box) {
  box.replaceChildren();
  const items = getResult(c.id).evidence || [];
  if (!items.length) {
    box.append(el("p", { class: "muted", text: "No screenshots yet." }));
    return;
  }
  const list = el("ul", { class: "evidence-list" });
  items.forEach((item, index) => {
    list.append(el("li", {},
      el("img", { src: item.dataUrl, alt: `Screenshot of ${item.title || item.url}, captured ${fmtTime(item.time)}` }),
      el("p", { class: "url muted", text: `${item.url} (${fmtTime(item.time)})` }),
      el("button", {
        type: "button",
        text: "Remove screenshot",
        "aria-label": `Remove screenshot ${index + 1} for ${c.id}`,
        onclick: () => {
          ensureResult(c.id).evidence.splice(index, 1);
          queueSave();
          renderEvidence(c, box);
          announce("Screenshot removed.");
        }
      })
    ));
  });
  box.append(list);
}

function downscale(dataUrl, maxWidth, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => reject(new Error("The screenshot could not be processed."));
    img.src = dataUrl;
  });
}

async function captureEvidence(c, box) {
  try {
    const tab = await getActiveTab();
    if (!tab) throw new Error("No active tab.");
    const raw = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 80 });
    const dataUrl = await downscale(raw, 1000, 0.7);
    ensureResult(c.id).evidence.push({ time: new Date().toISOString(), url: tab.url, title: tab.title, dataUrl });
    queueSave();
    renderEvidence(c, box);
    announce(`Screenshot added to ${c.id}.`);
  } catch (err) {
    announce("Could not capture a screenshot: " + err.message);
  }
}

async function copyDefect(c) {
  const tab = await getActiveTab();
  const r = getResult(c.id);
  const findings = axeFindingsFor(c.id);
  const lines = [
    `[WCAG ${c.id}] ${c.title} (Level ${c.level}) not met${session.siteName ? " - " + session.siteName : ""}`,
    "",
    `Page: ${(tab && tab.url) || "(unknown)"}`,
    `Criterion: WCAG 2.2 SC ${c.id} ${c.title}, Level ${c.level}`,
    `Reference: ${c.understandingUrl}`,
    "",
    "How tested:",
    ...c.howToTest.map((s, i) => `${i + 1}. ${s}`),
    "",
    "Actual result:",
    r.notes || "(add details)"
  ];
  if (findings.length) lines.push("", "axe-core findings: " + findings.map((f) => `${f.rule} (${f.count})`).join(", "));
  lines.push("", "Expected result:", "The page meets this success criterion.");
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    announce("Defect text copied to the clipboard.");
  } catch (err) {
    announce("Could not copy to the clipboard.");
  }
}

/* ---------- report ---------- */

function countsFor(level) {
  const out = { untested: 0, pass: 0, fail: 0, na: 0, cantTell: 0 };
  checklist.criteria.forEach((c) => { if (!level || c.level === level) out[getResult(c.id).result]++; });
  return out;
}

function renderReport() {
  const box = $("#report-summary");
  box.replaceChildren();
  const table = el("table", { class: "summary-table" },
    el("caption", { text: "Results by level" }),
    el("thead", {}, el("tr", {}, ["Level", "Untested", "Pass", "Fail", "N/A", "Can't tell"].map((h) => el("th", { scope: "col", text: h })))),
    el("tbody", {}, [["A", "A"], ["AA", "AA"], ["All", null]].map(([label, level]) => {
      const n = countsFor(level);
      return el("tr", {}, el("th", { scope: "row", text: label }), [n.untested, n.pass, n.fail, n.na, n.cantTell].map((v) => el("td", { text: String(v) })));
    }))
  );
  box.append(table);
  box.append(el("p", { text: `Pages scanned with axe-core: ${session.scans.length}.` }));
  const tri = Object.values(session.triage);
  box.append(el("p", { text: `Scan triage: ${tri.filter((t) => t.status === "valid").length} valid, ${tri.filter((t) => t.status === "fp").length} false positive. Issues written: ${session.issues.length}.` }));
  const findingSummary = window.A11ySmartSessionMigration.getFindingSummary(session);
  const sourceSummary = Object.entries(findingSummary.bySource).map(([source, count]) => `${source}: ${count}`).join(", ") || "None recorded";
  const statusSummary = Object.entries(findingSummary.byStatus).map(([status, count]) => `${status}: ${count}`).join(", ") || "None recorded";
  box.append(el("h3", { text: "Unified finding overview" }));
  box.append(el("p", { text: `Recorded occurrences: ${findingSummary.total}. These include scan, Inspect, Guided and manual findings.` }));
  box.append(el("p", { text: `By source: ${sourceSummary}.` }));
  box.append(el("p", { text: `By assessment: ${statusSummary}.` }));

  const failed = checklist.criteria.filter((c) => getResult(c.id).result === "fail");
  box.append(el("h3", { text: "Failed criteria" }));
  if (!failed.length) box.append(el("p", { class: "muted", text: "No failed criteria recorded yet." }));
  else box.append(el("ul", {}, failed.map((c) => el("li", { text: `${c.id} ${c.title}` }))));
}

function sessionPayload() {
  const page = getChecklistPage();
  return {
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    standard: checklist.meta.standard,
    exportedAt: new Date().toISOString(),
    checklistScope: page ? { pageId: page.id, pageUrl: page.url, pageTitle: page.title || "" } : null,
    session,
    criteria: checklist.criteria.map((c) => ({
      id: c.id, title: c.title, level: c.level, principle: c.principle,
      pageUrl: page ? page.url : "",
      ...getResult(c.id)
    }))
  };
}

function exportJson() {
  const name = `a11y-smart-${slug(session.siteName)}-${new Date().toISOString().slice(0, 10)}.json`;
  download(name, "application/json", JSON.stringify(sessionPayload(), null, 2));
  announce("JSON exported.");
}

function exportCsv() {
  const kind = $("#csv-kind").value;
  let rows;
  if (kind === "issues") {
    if (!session.issues.length) { announce("There are no issues to export yet."); return; }
    rows = issuesCsvRows();
  } else if (kind === "checklist") {
    rows = checklistCsvRows();
  } else if (kind === "findings") {
    rows = findingCsvRows();
    if (rows.length < 2) { announce("There are no unified findings to export yet."); return; }
  } else {
    rows = scanCsvRows();
    if (rows.length < 2) { announce("There are no scan findings to export. Scan a page first, or tick the option to include unreviewed results."); return; }
  }
  const name = `a11y-smart-${kind}-${slug(session.siteName)}-${new Date().toISOString().slice(0, 10)}.csv`;
  download(name, "text/csv;charset=utf-8", csvText(rows));
  announce(`CSV exported with ${rows.length - 1} ${rows.length === 2 ? "row" : "rows"}.`);
}

function findingCsvRows() {
  const rows = [["Finding ID", "Source", "Rule or test ID", "Title", "Description", "Page URL", "Page title",
    "Element selector", "Element HTML", "Element summary", "Impact", "WCAG criteria", "Assessment status",
    "Assessment rationale", "Frame URL", "Frame ID", "Evidence notes", "Created", "Updated"]];
  (session.findings || []).forEach((finding) => {
    const source = finding.source || {};
    const rule = finding.rule || {};
    const page = finding.page || {};
    const target = finding.target || {};
    const assessment = finding.assessment || {};
    const evidence = finding.evidence || {};
    rows.push([
      finding.id || "", source.module || "", source.ruleId || source.testId || "", rule.title || "", rule.description || "",
      page.url || "", page.title || "", target.selector || "", target.html || "", target.summary || "", rule.impact || "",
      (finding.wcag || []).map((item) => item.id).filter(Boolean).join("; "),
      assessment.status || "", assessment.rationale || "", target.frameUrl || "", target.frameId === null || target.frameId === undefined ? "" : target.frameId,
      (evidence.notes || []).join("; "), finding.timestamps && finding.timestamps.createdAt || "",
      finding.timestamps && finding.timestamps.updatedAt || ""
    ]);
  });
  return rows;
}

function includeUnreviewed() {
  const box = $("#opt-include-open");
  return !box || box.checked;
}

function filteredRules(scan, list) {
  const keepOpen = includeUnreviewed();
  const rules = [];
  let excluded = 0;
  for (const v of list) {
    const nodes = [];
    v.nodes.forEach((n) => {
      const st = nodeStatus(scan, v, n);
      if (st === "fp") { excluded++; return; }
      if (st === "open" && !keepOpen) return;
      nodes.push(Object.assign({}, n, { _status: st }));
    });
    const extra = keepOpen ? Math.max(0, v.nodeCount - v.nodes.length) : 0;
    const count = nodes.length + extra;
    if (!count) continue;
    rules.push(Object.assign({}, v, { nodes, nodeCount: count, _stored: v.nodes.length }));
  }
  return { rules, excluded };
}

function scanReportHtml() {
  if (!session.scans.length) return "";
  const ruleHtml = (v) => {
    const scs = scFromTags(v.tags);
    const nodes = v.nodes.map((n) =>
      `<li><p><code>${escapeHtml(selectorText(n.target))}</code>${n._status === "valid" ? ' <span class="tag">valid</span>' : ""}</p><pre>${escapeHtml(n.html)}</pre>` +
      (n.summary ? `<pre>${escapeHtml(n.summary)}</pre>` : "") +
      (n.screenshot ? `<figure><img src="${n.screenshot}" alt="${escapeHtml(`Screenshot of the page with the element ${selectorText(n.target)} marked (${v.help})`)}"></figure>` : "") +
      `</li>`).join("");
    const more = v.nodes.length && v.nodeCount > v.nodes.length ? `<p>Showing ${v.nodes.length} of ${v.nodeCount} elements.</p>` : "";
    return `<section class="rule"><h5>${escapeHtml(v.help)} <span class="tag">${escapeHtml(v.impact || "review")}</span></h5>` +
      `<p>${escapeHtml(v.description)}</p>` +
      `<p>Rule <code>${escapeHtml(v.id)}</code>${scs.length ? `. WCAG: ${escapeHtml(scs.join(", "))}` : ""}. <a href="${escapeHtml(v.helpUrl)}">Rule details</a>. ${v.nodeCount} ${v.nodeCount === 1 ? "element" : "elements"}.</p>` +
      `<ul class="nodes">${nodes}</ul>${more}</section>`;
  };
  const pages = session.scans.map((s) => {
    const fv = filteredRules(s, s.violations);
    const fi = filteredRules(s, s.incomplete);
    const shot = s.screenshot
      ? `<figure><img src="${s.screenshot}" alt="${escapeHtml(`Screenshot of ${s.title || s.url} taken at scan time`)}"><figcaption>Page at scan time</figcaption></figure>`
      : "";
    const violations = fv.rules.length ? sortRules(fv.rules).map(ruleHtml).join("") : "<p>No violations to report.</p>";
    const review = fi.rules.length ? sortRules(fi.rules).map(ruleHtml).join("") : "<p>No rules need review.</p>";
    const excluded = fv.excluded + fi.excluded;
    return `<section class="scan"><h3>${escapeHtml(s.title || s.url)}</h3><p class="u">${escapeHtml(s.url)}</p>` +
      `<p>Scanned ${escapeHtml(fmtTime(s.time))} with axe-core ${escapeHtml(s.axeVersion)}.` +
      `${excluded ? ` ${excluded} ${excluded === 1 ? "element" : "elements"} reviewed as false positive and left out.` : ""}</p>${shot}` +
      `<h4>Violations (${fv.rules.length})</h4>${violations}<h4>Needs review (${fi.rules.length})</h4>${review}</section>`;
  }).join("");
  return `<h2>Automated scan results</h2>${pages}`;
}

function issuesReportHtml() {
  if (!session.issues.length) return "";
  const items = session.issues.map((issue, i) => {
    const text = composeIssue(issue, { redact: true }).full;
    const shots = issue.shots.map((s, k) => {
      const description = String(s.description || "").trim();
      const alt = description || `Screenshot ${k + 1} for issue ${i + 1}`;
      const caption = description ? `<figcaption>${escapeHtml(description)}</figcaption>` : "";
      return `<figure><img src="${s.annotated || s.src}" alt="${escapeHtml(alt)}">${caption}</figure>`;
    }).join("");
    return `<section class="sc"><h3>Issue ${i + 1}: ${escapeHtml(issueTitle(issue))}</h3><pre>${escapeHtml(text)}</pre>${shots}</section>`;
  }).join("");
  return `<h2>Issues</h2>${items}`;
}

function buildHtmlReport() {
  const site = session.siteName || "Untitled site";
  const date = new Date().toLocaleDateString();
  const order = ["fail", "cantTell", "pass", "na", "untested"];
  const groupTitles = { fail: "Failed", cantTell: "Can't tell", pass: "Passed", na: "Not applicable", untested: "Untested" };

  const summaryRows = [["A", "A"], ["AA", "AA"], ["All", null]].map(([label, level]) => {
    const n = countsFor(level);
    return `<tr><th scope="row">${label}</th><td>${n.untested}</td><td>${n.pass}</td><td>${n.fail}</td><td>${n.na}</td><td>${n.cantTell}</td></tr>`;
  }).join("");

  const pageRows = session.scans.map((s) => {
    const fv = filteredRules(s, s.violations);
    const nodes = fv.rules.reduce((n, v) => n + v.nodeCount, 0);
    const fi = filteredRules(s, s.incomplete);
    return `<tr><td>${escapeHtml(s.title)}<br><span class="u">${escapeHtml(s.url)}</span></td><td>${escapeHtml(fmtTime(s.time))}</td><td>${fv.rules.length}</td><td>${nodes}</td><td>${fi.rules.length}</td></tr>`;
  }).join("") || `<tr><td colspan="5">No pages scanned.</td></tr>`;

  const sections = order.map((key) => {
    const items = checklist.criteria.filter((c) => getResult(c.id).result === key);
    if (!items.length) return "";
    const body = items.map((c) => {
      const r = getResult(c.id);
      const findings = axeFindingsFor(c.id);
      const evidence = (r.evidence || []).map((ev) =>
        `<figure><img src="${ev.dataUrl}" alt="${escapeHtml(`Screenshot of ${ev.title || ev.url}, captured ${fmtTime(ev.time)}`)}"><figcaption>${escapeHtml(ev.url)}</figcaption></figure>`).join("");
      return `<section class="sc"><h3>${escapeHtml(c.id)} ${escapeHtml(c.title)} (Level ${escapeHtml(c.level)})</h3>` +
        (r.notes ? `<p>${escapeHtml(r.notes).replace(/\n/g, "<br>")}</p>` : "") +
        (findings.length ? `<p>axe-core: ${findings.map((f) => `<code>${escapeHtml(f.rule)}</code> (${f.count})`).join(", ")}</p>` : "") +
        evidence +
        `<p><a href="${escapeHtml(c.understandingUrl)}">Understanding ${escapeHtml(c.id)}</a></p></section>`;
    }).join("");
    return `<h2>${groupTitles[key]} (${items.length})</h2>${body}`;
  }).join("");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accessibility evaluation: ${escapeHtml(site)}</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:60rem;margin:0 auto;padding:1rem}
table{border-collapse:collapse;width:100%;margin:1rem 0}
th,td{border:1px solid #888;padding:.35rem .5rem;text-align:left;vertical-align:top}
.u{overflow-wrap:anywhere;font-size:.85rem}
.sc,.rule{border-top:1px solid #888;padding-top:.25rem}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:rgba(128,128,128,.15);padding:.5rem}
.nodes{list-style:none;padding-left:0}
.nodes li{border-top:1px solid rgba(128,128,128,.5);padding:.4rem 0}
.tag{border:1px solid;padding:0 .3rem;font-size:.8rem;font-weight:400}
img{max-width:100%;border:1px solid #888}
code{font-family:ui-monospace,Consolas,monospace}
</style></head><body><main>
<h1>Accessibility evaluation: ${escapeHtml(site)}</h1>
<p>Standard: ${escapeHtml(checklist.meta.standard || "WCAG 2.2")}, Level AA. Report date: ${escapeHtml(date)}. Created with ${TOOL_NAME} ${TOOL_VERSION}.</p>
<h2>Summary</h2>
<table><caption>Results by level</caption><thead><tr><th scope="col">Level</th><th scope="col">Untested</th><th scope="col">Pass</th><th scope="col">Fail</th><th scope="col">N/A</th><th scope="col">Can't tell</th></tr></thead><tbody>${summaryRows}</tbody></table>
<h2>Pages scanned</h2>
<table><caption>Automated scans with axe-core</caption><thead><tr><th scope="col">Page</th><th scope="col">Scanned</th><th scope="col">Failing rules</th><th scope="col">Elements</th><th scope="col">Need review</th></tr></thead><tbody>${pageRows}</tbody></table>
${issuesReportHtml()}
${scanReportHtml()}
${sections}
</main></body></html>`;
}

function exportHtml() {
  const name = `a11y-smart-report-${slug(session.siteName)}-${new Date().toISOString().slice(0, 10)}.html`;
  download(name, "text/html", buildHtmlReport());
  announce("HTML report exported.");
}

async function resetSession() {
  const btn = $("#btn-reset");
  if (!resetArmed) {
    resetArmed = true;
    btn.textContent = "Select again to confirm";
    announce("Select the button again to clear everything in this session.");
    setTimeout(() => { resetArmed = false; btn.textContent = "Start a new session"; }, 6000);
    return;
  }
  resetArmed = false;
  btn.textContent = "Start a new session";
  session = newSession();
  openIds.clear();
  await saveNow();
  $("#site-name").value = "";
  renderProjectPages();
  renderChecklist();
  renderScanResults();
  renderIssues();
  renderReport();
  if (typeof renderGuided === "function") renderGuided();
  announce("New session started.");
}

/* ---------- tabs ---------- */

function setupTabs() {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const select = (tab, focus) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    if (tab.id === "tab-report") renderReport();
    if (focus) tab.focus();
  };
  selectTabFn = select;
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      else if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === "Home") next = tabs[0];
      else if (e.key === "End") next = tabs[tabs.length - 1];
      if (next) { e.preventDefault(); select(next, true); }
    });
  });
}

/* ---------- init ---------- */

function renderAll() {
  $("#site-name").value = session.siteName || "";
  renderProjectPages();
  renderChecklist();
  renderScanResults();
  renderIssues();
  renderReport();
  if (typeof renderGuided === "function") renderGuided();
}

async function init() {
  if (IN_DEVTOOLS) {
    document.documentElement.dataset.theme = chrome.devtools.panels.themeName === "dark" ? "dark" : "light";
    document.body.classList.add("in-devtools");
  }
  try {
    const res = await fetch(chrome.runtime.getURL("data/checklist.json"));
    checklist = await res.json();
  } catch (err) {
    announce("Could not load the checklist: " + err.message);
    return;
  }
  const stored = await chrome.storage.local.get("session");
  session = normalizeSession(stored.session || newSession());
  $("#site-name").value = session.siteName || "";
  try {
    await loadTemplatesAndSettings();
  } catch (err) {
    announce("Could not load templates or settings: " + err.message);
    return;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.session || !changes.session.newValue) return;
    const incoming = changes.session.newValue;
    if (incoming.rev && incoming.rev === lastRev) return;
    session = normalizeSession(incoming);
    renderAll();
  });

  setupTabs();
  $("#btn-scan").addEventListener("click", runScan);
  $("#btn-clear-hl").addEventListener("click", clearHighlight);
  $("#btn-export-json").addEventListener("click", exportJson);
  $("#btn-export-csv").addEventListener("click", exportCsv);
  $("#btn-export-html").addEventListener("click", exportHtml);
  $("#btn-export-project-html").addEventListener("click", exportProjectHtml);
  $("#btn-export-project-json").addEventListener("click", exportProjectJson);
  $("#btn-reset").addEventListener("click", resetSession);
  $("#site-name").addEventListener("input", (e) => {
    session.siteName = e.target.value;
    session.project.name = e.target.value;
    session.project.updatedAt = new Date().toISOString();
    queueSave();
  });
  $("#btn-add-project-page").addEventListener("click", addProjectPageFromInput);
  $("#project-page-url").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addProjectPageFromInput(); }
  });
  $("#btn-add-current-page").addEventListener("click", addCurrentProjectPage);
  ["#f-level", "#f-status"].forEach((s) => $(s).addEventListener("change", renderChecklist));
  $("#f-search").addEventListener("input", renderChecklist);
  $("#opt-hide-fp").addEventListener("change", () => renderScanResults());
  initIssuesUI();
  initInspectUI();
  initGuidedUI();

  renderProjectPages();
  renderChecklist();
  renderReport();
  await refreshPageInfo();
  renderScanResults();
}

init();
