"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const modelSource = fs.readFileSync(path.join(__dirname, "..", "finding-model.js"), "utf8");
const migrationSource = fs.readFileSync(path.join(__dirname, "..", "session-migration.js"), "utf8");

function loadMigration() {
  const window = { crypto: { randomUUID: () => "test-uuid" } };
  vm.runInNewContext(modelSource, { window });
  vm.runInNewContext(migrationSource, { window });
  return { api: window.A11ySmartSessionMigration, window };
}

function legacySession() {
  return {
    id: "session-1",
    scans: [{
      url: "https://example.test/page#section",
      title: "Example",
      violations: [{
        id: "button-name",
        help: "Buttons need accessible names",
        impact: "serious",
        tags: ["wcag412"],
        nodes: [
          { target: ["#save"], html: '<button id="save"></button>', summary: "No name", frameId: 0, frameUrl: "https://example.test/page#section" },
          { target: ["#cancel"], html: '<button id="cancel"></button>', summary: "No name", frameId: 2, frameUrl: "https://example.test/frame" }
        ],
        nodeCount: 2
      }],
      incomplete: [{
        id: "color-contrast",
        help: "Contrast needs review",
        tags: ["wcag143"],
        nodes: [{ target: [".text"], summary: "Needs manual review", frameId: 0, frameUrl: "https://example.test/page#section" }],
        nodeCount: 1
      }]
    }],
    results: { "1.1.1": { result: "pass", notes: "kept" } },
    issues: [{ id: "issue-1", oneLiner: "Existing issue" }],
    triage: { "https://example.test/page||button-name||#save": { status: "valid", reason: "Confirmed manually" } },
    guided: { keyboard: { status: "in_progress", answers: { step1: { outcome: "pass" } } } }
  };
}

test("adds schema version and findings while preserving all legacy session collections", () => {
  const { api } = loadMigration();
  const normalized = api.normalizeSession(legacySession());
  assert.equal(normalized.schemaVersion, 2);
  assert.equal(normalized.findings.length, 3);
  assert.equal(normalized.results["1.1.1"].notes, "kept");
  assert.equal(normalized.issues[0].id, "issue-1");
  assert.equal(normalized.triage["https://example.test/page||button-name||#save"].status, "valid");
  assert.equal(normalized.guided.keyboard.status, "in_progress");
});

test("maps legacy triage and incomplete results into canonical assessment states", () => {
  const { api } = loadMigration();
  const normalized = api.normalizeSession(legacySession());
  const confirmed = normalized.findings.find((f) => f.target.selector === "#save");
  const open = normalized.findings.find((f) => f.target.selector === "#cancel");
  const needsReview = normalized.findings.find((f) => f.target.selector === ".text");
  assert.equal(confirmed.assessment.status, "confirmed");
  assert.equal(confirmed.assessment.rationale, "Confirmed manually");
  assert.equal(open.assessment.status, "open");
  assert.equal(open.target.frameId, 2);
  assert.equal(needsReview.assessment.status, "needs-review");
});

test("keeps finding IDs stable and does not duplicate findings across repeated normalization", () => {
  const { api } = loadMigration();
  const session = api.normalizeSession(legacySession());
  const firstIds = session.findings.map((f) => f.id);
  const second = api.normalizeSession(session);
  assert.deepEqual(second.findings.map((f) => f.id), firstIds);
  assert.equal(new Set(second.findings.map((f) => f.id)).size, 3);
});

test("preserves finding assessment and evidence while refreshing scan-derived records", () => {
  const { api } = loadMigration();
  const session = api.normalizeSession(legacySession());
  const finding = session.findings.find((f) => f.target.selector === "#cancel");
  finding.assessment.status = "resolved";
  finding.assessment.rationale = "Fixed in current release";
  finding.evidence.notes.push("Retest screenshot attached");
  const normalized = api.normalizeSession(session);
  const refreshed = normalized.findings.find((f) => f.id === finding.id);
  assert.equal(refreshed.assessment.status, "resolved");
  assert.equal(refreshed.assessment.rationale, "Fixed in current release");
  assert.deepEqual(Array.from(refreshed.evidence.notes), ["Retest screenshot attached"]);
});

test("uses updated legacy triage as the source of truth over a stale migrated assessment", () => {
  const { api } = loadMigration();
  const session = api.normalizeSession(legacySession());
  const finding = session.findings.find((f) => f.target.selector === "#save");
  finding.assessment.status = "resolved";
  session.triage["https://example.test/page||button-name||#save"] = { status: "fp", reason: "Not a user-facing control" };
  const normalized = api.normalizeSession(session);
  const refreshed = normalized.findings.find((f) => f.id === finding.id);
  assert.equal(refreshed.assessment.status, "false-positive");
  assert.equal(refreshed.assessment.rationale, "Not a user-facing control");
});

test("retains non-scan findings already stored in the session", () => {
  const { api } = loadMigration();
  const session = legacySession();
  session.findings = [{ id: "manual-1", source: { module: "manual" }, assessment: { status: "confirmed" } }];
  const normalized = api.normalizeSession(session);
  assert.ok(normalized.findings.some((f) => f.id === "manual-1"));
  assert.equal(normalized.findings.length, 4);
});

test("links scan-derived issue nodes to their canonical finding occurrences", () => {
  const { api, window } = loadMigration();
  const legacy = legacySession();
  const session = api.normalizeSession(legacy);
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  const scan = legacy.scans[0];
  const rule = scan.violations[0];
  const ids = api.findScanFindingIds(scan, rule, rule.nodes);
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.every((id) => session.findings.some((finding) => finding.id === id)));
  const issue = { findingIds: [ids[0]] };
  const linked = api.linkIssueToFindings(issue, [ids[1], ids[1]]);
  assert.deepEqual(Array.from(linked), ids);
  assert.deepEqual(Array.from(api.linkIssueToFindings(issue, [])), ids);
});

test("matches custom-rule occurrences and preserves iframe context when linking", () => {
  const { api, window } = loadMigration();
  const scan = {
    url: "https://example.test/page",
    title: "Example",
    violations: [{
      id: "custom-check",
      source: "custom",
      help: "Custom check",
      nodes: [{ target: ["#inside"], frameId: 2, frameUrl: "https://example.test/frame" }]
    }]
  };
  const session = api.normalizeSession({ scans: [scan], findings: [] });
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  const ids = api.findScanFindingIds(scan, scan.violations[0], scan.violations[0].nodes);
  assert.equal(ids.length, 1);
  const finding = session.findings.find((item) => item.id === ids[0]);
  assert.equal(finding.source.module, "custom-rule");
  assert.equal(finding.target.frameId, 2);
  assert.equal(finding.target.frameUrl, "https://example.test/frame");
});

test("summarizes canonical findings by source and assessment status", () => {
  const { api } = loadMigration();
  const session = api.normalizeSession(legacySession());
  session.findings.push(
    { source: { module: "inspect" }, assessment: { status: "confirmed" } },
    { source: { module: "guided" }, assessment: { status: "confirmed" } },
    { source: { module: "manual" }, assessment: { status: "resolved" } }
  );
  const summary = api.getFindingSummary(session);
  assert.equal(summary.total, 6);
  assert.equal(summary.bySource.axe, 3);
  assert.equal(summary.bySource.inspect, 1);
  assert.equal(summary.bySource.guided, 1);
  assert.equal(summary.bySource.manual, 1);
  assert.equal(summary.byStatus.confirmed, 3);
  assert.equal(summary.byStatus.open, 1);
  assert.equal(summary.byStatus["needs-review"], 1);
  assert.equal(summary.byStatus.resolved, 1);
});

test("normalization safely handles a missing or malformed session", () => {
  const { api } = loadMigration();
  const normalized = api.normalizeSession({ scans: null, issues: {}, triage: null });
  assert.equal(normalized.schemaVersion, 2);
  assert.deepEqual(Array.from(normalized.scans), []);
  assert.deepEqual(Array.from(normalized.findings), []);
  assert.deepEqual(Object.keys(normalized.issues), []);
});

test("adds Inspect and Guided findings idempotently to the active session", () => {
  const { api, window } = loadMigration();
  const session = api.normalizeSession({ scans: [], findings: [] });
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  const page = { url: "https://example.test", title: "Example" };
  const inspect = { label: "Image needs review", detail: "Alternative text is insufficient", selector: "img.hero", sc: "1.1.1" };
  const firstInspect = api.addInspectFinding(inspect, page);
  const secondInspect = api.addInspectFinding(inspect, page);
  assert.equal(firstInspect.id, secondInspect.id);
  assert.equal(session.findings.length, 1);
  assert.equal(session.findings[0].source.module, "inspect");

  const failure = { testId: "keyboard", title: "Keyboard trap", detail: "Focus cannot leave dialog", selector: "#dialog", sc: "2.1.2" };
  const firstGuided = api.addGuidedFinding(failure, { testId: "keyboard", url: page.url, title: page.title });
  const secondGuided = api.addGuidedFinding(failure, { testId: "keyboard", url: page.url, title: page.title });
  assert.equal(firstGuided.id, secondGuided.id);
  assert.equal(session.findings.length, 2);
  assert.equal(session.findings[1].source.module, "guided");
});

test("creates one manual finding per issue element and updates them by stable issue identity", () => {
  const { api, window } = loadMigration();
  const session = api.normalizeSession({ scans: [], findings: [] });
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  const issue = {
    id: "issue-77",
    oneLiner: "Form control has no accessible name",
    url: "https://example.test/form",
    pageTitle: "Form",
    sc: "4.1.2",
    nodes: [
      { target: ["#email"], html: '<input id="email">', summary: "No accessible name" },
      { target: ["#phone"], html: '<input id="phone">', summary: "No accessible name" }
    ]
  };
  const first = api.addManualIssueFindings(issue);
  const second = api.addManualIssueFindings(issue);
  assert.equal(first.length, 2);
  assert.equal(second.length, 2);
  assert.deepEqual(first.map((f) => f.id), second.map((f) => f.id));
  assert.equal(session.findings.length, 2);
  assert.ok(session.findings.every((f) => f.source.module === "manual"));

  issue.oneLiner = "Updated manual issue description";
  const updated = api.addManualIssueFindings(issue);
  assert.deepEqual(updated.map((f) => f.id), first.map((f) => f.id));
  assert.ok(session.findings.every((f) => f.rule.title === "Updated manual issue description"));
  assert.equal(session.findings.length, 2);
});

test("synchronizes legacy triage decisions to matching canonical findings", () => {
  const { api, window } = loadMigration();
  const legacy = legacySession();
  const session = api.normalizeSession(legacy);
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  const scan = legacy.scans[0];
  const rule = scan.violations[0];
  const saveNode = rule.nodes[0];
  const cancelNode = rule.nodes[1];
  assert.equal(api.updateScanFindingAssessment(scan, rule, saveNode, "valid", "Verified by keyboard test"), 1);
  const saveFinding = session.findings.find((f) => f.target.selector === "#save");
  assert.equal(saveFinding.assessment.status, "confirmed");
  assert.equal(saveFinding.assessment.rationale, "Verified by keyboard test");
  assert.equal(api.updateScanFindingAssessment(scan, rule, cancelNode, "fp", "Not applicable"), 1);
  const cancelFinding = session.findings.find((f) => f.target.selector === "#cancel");
  assert.equal(cancelFinding.assessment.status, "false-positive");
  assert.equal(cancelFinding.assessment.rationale, "Not applicable");
  assert.equal(api.updateScanFindingAssessment(scan, rule, cancelNode, "open"), 1);
  assert.equal(cancelFinding.assessment.status, "open");
  assert.equal(cancelFinding.assessment.rationale, "Not applicable");
});

test("matches iframe context and leaves other canonical occurrences untouched", () => {
  const { api, window } = loadMigration();
  const legacy = legacySession();
  const session = api.normalizeSession(legacy);
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  const scan = legacy.scans[0];
  const rule = scan.violations[0];
  assert.equal(api.updateScanFindingAssessment(scan, rule, rule.nodes[1], "fp", "Frame review"), 1);
  const frameFinding = session.findings.find((f) => f.target.selector === "#cancel");
  const topFinding = session.findings.find((f) => f.target.selector === "#save");
  assert.equal(frameFinding.assessment.status, "false-positive");
  assert.equal(frameFinding.assessment.rationale, "Frame review");
  assert.equal(topFinding.assessment.status, "confirmed");
  assert.equal(api.updateScanFindingAssessment(scan, rule, { target: ["#cancel"], frameId: 0 }, "valid"), 0);
});

test("synchronizes custom-rule findings and supports explicit reset to open", () => {
  const { api, window } = loadMigration();
  const scan = { url: "https://example.test/custom", violations: [{ id: "custom-check", source: "custom", nodes: [{ target: ["#item"], frameId: 0 }] }] };
  const session = api.normalizeSession({ scans: [scan], findings: [] });
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  const rule = scan.violations[0];
  const node = rule.nodes[0];
  assert.equal(api.updateScanFindingAssessment(scan, rule, node, "valid", "Confirmed"), 1);
  const finding = session.findings[0];
  assert.equal(finding.source.module, "custom-rule");
  assert.equal(finding.assessment.status, "confirmed");
  assert.equal(api.updateScanFindingAssessment(scan, rule, node, "open", ""), 1);
  assert.equal(finding.assessment.status, "open");
  assert.equal(finding.assessment.rationale, "");
});

test("ignores unsupported legacy triage statuses", () => {
  const { api, window } = loadMigration();
  const legacy = legacySession();
  const session = api.normalizeSession(legacy);
  window.__A11Y_SMART_ACTIVE_SESSION__ = session;
  assert.equal(api.updateScanFindingAssessment(legacy.scans[0], legacy.scans[0].violations[0], legacy.scans[0].violations[0].nodes[0], "unknown"), 0);
});
test("uses frame-aware triage keys for repeated selectors in different frames", () => {
  const { api } = loadMigration();
  const scan = {
    url: "https://example.test/frames",
    violations: [{ id: "button-name", nodes: [
      { target: ["#submit"], frameId: 0, frameUrl: "https://example.test/frame-a" },
      { target: ["#submit"], frameId: 2, frameUrl: "https://example.test/frame-b" }
    ] }]
  };
  const rule = scan.violations[0];
  const legacyKey = "https://example.test/frames||button-name||#submit";
  const session = api.normalizeSession({ scans: [scan], triage: { [legacyKey]: { status: "fp", reason: "Ambiguous old frame" } } });
  const [first, second] = session.findings;
  assert.equal(first.assessment.status, "open");
  assert.equal(second.assessment.status, "open");
  const frameKey = (node) => legacyKey + "||frame:" + node.frameId + "||" + encodeURIComponent(node.frameUrl);
  session.triage[frameKey(rule.nodes[0])] = { status: "valid", reason: "Frame A confirmed" };
  session.triage[frameKey(rule.nodes[1])] = { status: "fp", reason: "Frame B false positive" };
  const refreshed = api.normalizeSession(session);
  assert.equal(refreshed.findings[0].assessment.status, "confirmed");
  assert.equal(refreshed.findings[0].assessment.rationale, "Frame A confirmed");
  assert.equal(refreshed.findings[1].assessment.status, "false-positive");
  assert.equal(refreshed.findings[1].assessment.rationale, "Frame B false positive");
});

test("continues to apply legacy triage when the selector is unique", () => {
  const { api } = loadMigration();
  const session = legacySession();
  const normalized = api.normalizeSession(session);
  const save = normalized.findings.find((finding) => finding.target.selector === "#save");
  assert.equal(save.assessment.status, "confirmed");
  assert.equal(save.assessment.rationale, "Confirmed manually");
});