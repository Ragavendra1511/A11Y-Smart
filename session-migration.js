/* Session schema migration. Keeps legacy collections intact and derives canonical
   occurrence-level findings from the existing scan records. */
(() => {
  "use strict";

  if (window.A11ySmartSessionMigration) return;

  const SESSION_SCHEMA_VERSION = 2;
  const MODEL = () => window.A11ySmartFindingModel;

  function text(value) {
    return value === undefined || value === null ? "" : String(value);
  }

  function pageKey(url) {
    return text(url).split("#")[0];
  }

  function selectorText(target) {
    return (Array.isArray(target) ? target : [])
      .map((part) => Array.isArray(part) ? part.join(" ") : text(part))
      .join(" >> ");
  }

  function stableId(value) {
    let hash = 0x811c9dc5;
    const input = text(value);
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return "finding_legacy_" + (hash >>> 0).toString(16).padStart(8, "0");
  }

  function legacyTriageKey(scan, rule, node) {
    return pageKey(scan && scan.url) + "||" + text(rule && rule.id) + "||" + selectorText(node && node.target);
  }

  function frameTriageKey(scan, rule, node) {
    const frameId = Number.isInteger(node && node.frameId) ? String(node.frameId) : "";
    const frameUrl = encodeURIComponent(text(node && node.frameUrl));
    return legacyTriageKey(scan, rule, node) + "||frame:" + frameId + "||" + frameUrl;
  }

  function triageFor(session, scan, rule, node) {
    const framed = session.triage[frameTriageKey(scan, rule, node)];
    if (framed) return framed;
    // Old keys did not include frame identity. Only reuse one when the selector is
    // unique within this rule; otherwise its original frame cannot be determined.
    const selector = selectorText(node && node.target);
    const matchingNodes = (Array.isArray(rule && rule.nodes) ? rule.nodes : [])
      .filter((candidate) => selectorText(candidate && candidate.target) === selector);
    if (matchingNodes.length !== 1) return null;
    return session.triage[legacyTriageKey(scan, rule, node)] || null;
  }

  function statusFromLegacy(status, fallback) {
    if (status === "valid") return "confirmed";
    if (status === "fp") return "false-positive";
    if (status === "open") return "open";
    return fallback;
  }

  function findingsFromScans(session, previousById) {
    const model = MODEL();
    if (!model) return [];
    const output = [];

    (session.scans || []).forEach((scan) => {
      if (!scan || typeof scan !== "object") return;
      const sections = [
        { name: "violation", rules: Array.isArray(scan.violations) ? scan.violations : [], incomplete: false },
        { name: "incomplete", rules: Array.isArray(scan.incomplete) ? scan.incomplete : [], incomplete: true }
      ];

      sections.forEach((section) => {
        section.rules.forEach((rule) => {
          if (!rule || typeof rule !== "object") return;
          const sourceModule = rule.source === "custom" ? "custom-rule" : "axe";
          const converted = model.fromAxeRule(rule, {
            pageUrl: scan.url || "",
            pageTitle: scan.title || "",
            module: sourceModule,
            incomplete: section.incomplete
          });

          converted.forEach((finding, index) => {
            const node = (Array.isArray(rule.nodes) && rule.nodes[index]) || {};
            const identity = [
              scan.url || "",
              section.name,
              rule.id || "",
              Number.isInteger(node.frameId) ? node.frameId : "",
              node.frameUrl || "",
              selectorText(node.target),
              index
            ].join("|");
            finding.id = stableId(identity);

            const triage = triageFor(session, scan, rule, node);
            const prior = previousById.get(finding.id);
            const fallbackStatus = section.incomplete ? "needs-review" : "open";
            finding.assessment.status = statusFromLegacy(triage && triage.status, fallbackStatus);
            finding.assessment.rationale = triage ? text(triage.reason) : "";

            if (prior) {
              // The legacy triage collection remains authoritative when a matching
              // triage record exists; otherwise retain edits made directly to a finding.
              if (!triage && prior.assessment && ["open", "confirmed", "false-positive", "needs-review", "resolved"].includes(prior.assessment.status)) {
                finding.assessment = Object.assign({}, finding.assessment, prior.assessment);
              }
              if (prior.evidence && typeof prior.evidence === "object") {
                finding.evidence = {
                  screenshotIds: Array.isArray(prior.evidence.screenshotIds) ? prior.evidence.screenshotIds.slice() : [],
                  notes: Array.isArray(prior.evidence.notes) ? prior.evidence.notes.slice() : []
                };
              }
              if (prior.timestamps && typeof prior.timestamps === "object") {
                finding.timestamps = Object.assign({}, finding.timestamps, prior.timestamps);
              }
            }
            output.push(finding);
          });
        });
      });
    });

    return output;
  }

  function upsertFinding(finding, identity) {
    if (!finding) return null;
    const session = window.__A11Y_SMART_ACTIVE_SESSION__;
    if (!session || !Array.isArray(session.findings)) return null;

    finding.id = stableId(identity);
    const index = session.findings.findIndex((item) => item && item.id === finding.id);
    if (index >= 0) {
      const previous = session.findings[index];
      if (previous.assessment) finding.assessment = Object.assign({}, finding.assessment, previous.assessment);
      if (previous.evidence) finding.evidence = Object.assign({}, finding.evidence, previous.evidence);
      if (previous.timestamps) finding.timestamps = Object.assign({}, finding.timestamps, previous.timestamps);
      session.findings[index] = finding;
    } else {
      session.findings.push(finding);
    }
    return finding;
  }

  function addInspectFinding(item, page) {
    const model = MODEL();
    if (!model) return null;
    const value = item || {};
    const currentPage = page || {};
    const finding = model.fromInspect(value, currentPage);
    const identity = ["inspect", currentPage.url || "", value.ruleId || value.checkId || value.label || "",
      value.selector || ""].join("|");
    return upsertFinding(finding, identity);
  }

  function addGuidedFinding(failure, context) {
    const model = MODEL();
    if (!model) return null;
    const value = failure || {};
    const ctx = context || {};
    const finding = model.fromGuided(value, ctx);
    const identity = ["guided", ctx.url || "", ctx.testId || value.testId || "",
      value.sc || "", value.selector || ""].join("|");
    return upsertFinding(finding, identity);
  }

  function addManualIssueFindings(issue) {
    const model = MODEL();
    if (!model || !issue || !text(issue.oneLiner).trim()) return [];
    const nodes = Array.isArray(issue.nodes) && issue.nodes.length ? issue.nodes : [null];
    return nodes.map((node, index) => {
      const finding = model.fromManual({
        oneLiner: issue.oneLiner,
        url: issue.url || "",
        pageTitle: issue.pageTitle || "",
        sc: issue.sc || "",
        ruleId: "manual-issue",
        status: "confirmed",
        selector: node ? selectorText(node.target) : "",
        html: node && node.html || "",
        summary: node && node.summary || issue.oneLiner
      });
      const identity = ["manual", issue.id || "", index, node ? selectorText(node.target) : ""].join("|");
      return upsertFinding(finding, identity);
    }).filter(Boolean);
  }

  function normalizeSession(input) {
    const session = input && typeof input === "object" ? input : {};
    session.scans = Array.isArray(session.scans) ? session.scans : [];
    session.results = session.results && typeof session.results === "object" ? session.results : {};
    session.issues = Array.isArray(session.issues) ? session.issues : [];
    session.triage = session.triage && typeof session.triage === "object" ? session.triage : {};
    session.guided = session.guided && typeof session.guided === "object" ? session.guided : {};
    session.findings = Array.isArray(session.findings) ? session.findings : [];

    const previousById = new Map(session.findings
      .filter((finding) => finding && typeof finding.id === "string")
      .map((finding) => [finding.id, finding]));
    const nonScanFindings = session.findings.filter((finding) =>
      finding && finding.source && !["axe", "custom-rule"].includes(finding.source.module)
    );

    session.findings = nonScanFindings.concat(findingsFromScans(session, previousById));
    session.schemaVersion = SESSION_SCHEMA_VERSION;
    return session;
  }

  function findScanFindingIds(scan, rule, nodes) {
    const session = window.__A11Y_SMART_ACTIVE_SESSION__;
    if (!session || !Array.isArray(session.findings)) return [];
    const pageUrl = text(scan && scan.url);
    const ruleId = text(rule && rule.id);
    const moduleName = rule && rule.source === "custom" ? "custom-rule" : "axe";
    const used = new Set();
    const output = [];
    (Array.isArray(nodes) ? nodes : []).forEach((node) => {
      const target = Array.isArray(node && node.target) ? node.target : [];
      const selector = selectorText(target);
      const legacySelector = target.join(" ");
      const match = session.findings.find((finding) => {
        if (!finding || used.has(finding.id)) return false;
        if (!finding.source || finding.source.module !== moduleName || finding.source.ruleId !== ruleId) return false;
        if (!finding.page || finding.page.url !== pageUrl) return false;
        if (!finding.target || (finding.target.selector !== selector && finding.target.selector !== legacySelector)) return false;
        if (Number.isInteger(node && node.frameId) && finding.target.frameId !== node.frameId) return false;
        if (node && node.frameUrl && finding.target.frameUrl !== node.frameUrl) return false;
        return true;
      });
      if (match) { used.add(match.id); output.push(match.id); }
    });
    return output;
  }

  function linkIssueToFindings(issue, findings) {
    if (!issue) return [];
    const ids = (Array.isArray(findings) ? findings : [])
      .map((item) => typeof item === "string" ? item : item && item.id)
      .filter((id) => typeof id === "string" && id);
    issue.findingIds = Array.from(new Set([...(Array.isArray(issue.findingIds) ? issue.findingIds : []), ...ids]));
    return issue.findingIds;
  }

  function updateScanFindingAssessment(scan, rule, node, legacyStatus, rationale) {
    const session = window.__A11Y_SMART_ACTIVE_SESSION__;
    if (!session || !Array.isArray(session.findings)) return 0;

    const statusMap = { valid: "confirmed", confirmed: "confirmed", fp: "false-positive",
      "false-positive": "false-positive", open: "open" };
    const status = statusMap[legacyStatus];
    if (!status) return 0;

    const pageUrl = text(scan && scan.url);
    const ruleId = text(rule && rule.id);
    const moduleName = rule && rule.source === "custom" ? "custom-rule" : "axe";
    const selector = selectorText(node && node.target);
    const legacySelector = Array.isArray(node && node.target) ? node.target.join(" ") : selector;
    const hasFrameId = Number.isInteger(node && node.frameId);
    const frameUrl = text(node && node.frameUrl);
    let updated = 0;

    session.findings.forEach((finding) => {
      if (!finding || !finding.source || finding.source.module !== moduleName || finding.source.ruleId !== ruleId) return;
      if (!finding.page || finding.page.url !== pageUrl) return;
      if (!finding.target || (finding.target.selector !== selector && finding.target.selector !== legacySelector)) return;
      if (hasFrameId && finding.target.frameId !== node.frameId) return;
      if (frameUrl && text(finding.target.frameUrl) !== frameUrl) return;

      finding.assessment = finding.assessment || {};
      finding.assessment.status = status;
      if (rationale !== undefined) finding.assessment.rationale = text(rationale);
      if (!finding.timestamps) finding.timestamps = {};
      finding.timestamps.updatedAt = new Date().toISOString();
      updated++;
    });
    return updated;
  }

  function getFindingSummary(input) {
    const findings = input && Array.isArray(input.findings) ? input.findings : [];
    const bySource = Object.create(null);
    const byStatus = Object.create(null);
    findings.forEach((finding) => {
      const source = finding && finding.source && finding.source.module || "unknown";
      const status = finding && finding.assessment && finding.assessment.status || "unknown";
      bySource[source] = (bySource[source] || 0) + 1;
      byStatus[status] = (byStatus[status] || 0) + 1;
    });
    return { total: findings.length, bySource, byStatus };
  }

  window.A11ySmartSessionMigration = Object.freeze({
    schemaVersion: SESSION_SCHEMA_VERSION,
    normalizeSession,
    getFindingSummary,
    updateScanFindingAssessment,
    findScanFindingIds,
    linkIssueToFindings,
    findingsFromScans,
    addInspectFinding,
    addGuidedFinding,
    addManualIssueFindings,
    upsertFinding
  });
})();