/* Shared accessibility finding model and source adapters.
   This module is intentionally dependency-free and does not mutate session state. */
(() => {
  "use strict";

  if (window.A11ySmartFindingModel) return;

  const MODULES = new Set(["axe", "custom-rule", "inspect", "guided", "manual"]);
  const STATUSES = new Set(["open", "confirmed", "false-positive", "needs-review", "resolved"]);
  const IMPACTS = new Set(["critical", "serious", "moderate", "minor"]);

  function nowIso() {
    return new Date().toISOString();
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return "finding_" + window.crypto.randomUUID();
    }
    return "finding_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12);
  }

  function stableHash(value) {
    // FNV-1a: a compact grouping aid, not a security or unique-ID mechanism.
    let hash = 0x811c9dc5;
    const input = String(value || "");
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function cleanString(value) {
    return value === undefined || value === null ? "" : String(value);
  }

  function normalizeWcag(values) {
    const seen = new Set();
    const output = [];
    (Array.isArray(values) ? values : []).forEach((value) => {
      const raw = typeof value === "string" ? value : value && value.id;
      const id = cleanString(raw).trim();
      if (!/^\d+\.\d+\.\d+$/.test(id) || seen.has(id)) return;
      seen.add(id);
      const suppliedLevel = value && typeof value === "object" ? value.level : null;
      output.push({ id, level: ["A", "AA", "AAA"].includes(suppliedLevel) ? suppliedLevel : null });
    });
    return output;
  }

  function wcagFromAxeTags(tags) {
    const ids = [];
    (Array.isArray(tags) ? tags : []).forEach((tag) => {
      // axe uses tags such as wcag111, wcag412, and wcag21aa.
      const match = /^wcag(\d)(\d)(\d)$/.exec(String(tag || ""));
      if (match) ids.push(match[1] + "." + match[2] + "." + match[3]);
    });
    return normalizeWcag(ids);
  }

  function makeGroupKey(pageUrl, moduleName, ruleId, frameUrl) {
    const source = [cleanString(pageUrl), moduleName, cleanString(ruleId), cleanString(frameUrl)].join("|");
    return "group_" + stableHash(source);
  }

  function createFinding(input) {
    const data = input || {};
    const source = data.source || {};
    const rule = data.rule || {};
    const page = data.page || {};
    const target = data.target || {};
    const assessment = data.assessment || {};
    const timestamps = data.timestamps || {};
    const moduleName = MODULES.has(source.module) ? source.module : "manual";
    const createdAt = cleanString(timestamps.createdAt) || nowIso();
    const status = STATUSES.has(assessment.status) ? assessment.status : "open";
    const impact = IMPACTS.has(rule.impact) ? rule.impact : null;
    const pageUrl = cleanString(page.url);
    const ruleId = cleanString(source.ruleId);
    const frameUrl = cleanString(target.frameUrl);

    return {
      schemaVersion: 1,
      id: cleanString(data.id) || makeId(),
      groupKey: cleanString(data.groupKey) || makeGroupKey(pageUrl, moduleName, ruleId, frameUrl),
      source: {
        module: moduleName,
        engine: cleanString(source.engine) || null,
        ruleId: ruleId || null,
        testId: cleanString(source.testId) || null
      },
      rule: {
        title: cleanString(rule.title),
        description: cleanString(rule.description),
        impact,
        helpUrl: cleanString(rule.helpUrl) || null
      },
      page: {
        url: pageUrl,
        title: cleanString(page.title)
      },
      target: {
        selector: cleanString(target.selector),
        html: cleanString(target.html),
        summary: cleanString(target.summary),
        frameId: Number.isInteger(target.frameId) ? target.frameId : null,
        frameUrl: frameUrl || null
      },
      wcag: normalizeWcag(data.wcag),
      assessment: {
        status,
        rationale: cleanString(assessment.rationale)
      },
      evidence: {
        screenshotIds: Array.isArray(data.evidence && data.evidence.screenshotIds)
          ? data.evidence.screenshotIds.filter((id) => typeof id === "string") : [],
        notes: Array.isArray(data.evidence && data.evidence.notes)
          ? data.evidence.notes.filter((note) => typeof note === "string") : []
      },
      timestamps: {
        createdAt,
        updatedAt: cleanString(timestamps.updatedAt) || createdAt
      }
    };
  }

  function fromAxeRule(rule, context) {
    const item = rule || {};
    const ctx = context || {};
    const sourceModule = ctx.module || (item.source === "custom" ? "custom-rule" : "axe");
    const isIncomplete = ctx.incomplete === true;
    const nodes = Array.isArray(item.nodes) && item.nodes.length ? item.nodes : [{}];

    return nodes.map((node) => {
      const targetSelectors = Array.isArray(node.target) ? node.target : [];
      const selector = targetSelectors.join(" ");
      const frameId = Number.isInteger(node.frameId) ? node.frameId : (Number.isInteger(ctx.frameId) ? ctx.frameId : null);
      const frameUrl = node.frameUrl || ctx.frameUrl || "";
      return createFinding({
        source: {
          module: sourceModule,
          engine: sourceModule === "axe" ? "axe-core" : "a11y-smart",
          ruleId: item.id
        },
        rule: {
          title: item.help || item.id || "Accessibility finding",
          description: item.description || "",
          impact: item.impact,
          helpUrl: item.helpUrl
        },
        page: { url: ctx.pageUrl || frameUrl, title: ctx.pageTitle || "" },
        target: { selector, html: node.html || "", summary: node.summary || node.failureSummary || "", frameId, frameUrl },
        wcag: ctx.wcag || wcagFromAxeTags(item.tags),
        assessment: {
          status: ctx.status || (isIncomplete ? "needs-review" : "open"),
          rationale: ""
        }
      });
    });
  }

  function fromInspect(item, page) {
    const value = item || {};
    const currentPage = page || {};
    return createFinding({
      source: { module: "inspect", engine: "a11y-smart", ruleId: value.ruleId || value.checkId || null },
      rule: {
        title: value.label || "Inspection finding",
        description: value.detail || "",
        impact: value.impact || null,
        helpUrl: value.helpUrl || null
      },
      page: { url: currentPage.url || "", title: currentPage.title || "" },
      target: {
        selector: value.selector || "",
        html: value.html || "",
        summary: value.detail || value.label || "",
        frameId: value.frameId,
        frameUrl: value.frameUrl || ""
      },
      wcag: value.sc ? [value.sc] : (value.wcag || []),
      assessment: { status: value.status === "needs-review" ? "needs-review" : "open" }
    });
  }

  function fromGuided(failure, context) {
    const value = failure || {};
    const ctx = context || {};
    return createFinding({
      source: { module: "guided", engine: "a11y-smart", testId: ctx.testId || value.testId || null, ruleId: value.ruleId || null },
      rule: {
        title: value.title || "Guided test finding",
        description: value.detail || value.title || "",
        impact: value.impact || null
      },
      page: { url: ctx.url || "", title: ctx.title || "" },
      target: {
        selector: value.selector || "",
        html: value.html || "",
        summary: value.detail || value.title || "",
        frameId: value.frameId,
        frameUrl: value.frameUrl || ""
      },
      wcag: value.sc ? [value.sc] : (value.wcag || []),
      assessment: { status: "confirmed", rationale: cleanString(value.note || "") }
    });
  }

  function fromManual(input) {
    const value = input || {};
    return createFinding({
      source: { module: "manual", engine: "tester", ruleId: value.ruleId || null },
      rule: {
        title: value.title || value.oneLiner || "Manual accessibility finding",
        description: value.description || value.detail || "",
        impact: value.impact || null,
        helpUrl: value.helpUrl || null
      },
      page: { url: value.url || "", title: value.pageTitle || "" },
      target: value.target || {
        selector: value.selector || "",
        html: value.html || "",
        summary: value.summary || ""
      },
      wcag: value.wcag || (value.sc ? [value.sc] : []),
      assessment: { status: value.status || "confirmed", rationale: value.rationale || "" },
      evidence: value.evidence || {}
    });
  }

  function validateFinding(finding) {
    const errors = [];
    if (!finding || typeof finding !== "object") return { valid: false, errors: ["Finding must be an object."] };
    if (finding.schemaVersion !== 1) errors.push("Unsupported schemaVersion.");
    if (!finding.id) errors.push("Finding id is required.");
    if (!finding.source || !MODULES.has(finding.source.module)) errors.push("A valid source.module is required.");
    if (!finding.assessment || !STATUSES.has(finding.assessment.status)) errors.push("A valid assessment.status is required.");
    if (!finding.page || typeof finding.page.url !== "string") errors.push("page.url must be a string.");
    if (!Array.isArray(finding.wcag)) errors.push("wcag must be an array.");
    return { valid: errors.length === 0, errors };
  }

  window.A11ySmartFindingModel = Object.freeze({
    schemaVersion: 1,
    createFinding,
    fromAxeRule,
    fromInspect,
    fromGuided,
    fromManual,
    normalizeWcag,
    wcagFromAxeTags,
    validateFinding
  });
})();
