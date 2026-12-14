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

  function triageFor(session, scan, rule, node) {
    const key = pageKey(scan.url) + "||" + rule.id + "||" + selectorText(node.target);
    return session.triage[key] || null;
  }

  function statusFromLegacy(status, fallback) {
    if (status === "valid") return "confirmed";
    if (status === "fp") return "false-positive";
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

  window.A11ySmartSessionMigration = Object.freeze({
    schemaVersion: SESSION_SCHEMA_VERSION,
    normalizeSession,
    findingsFromScans
  });
})();