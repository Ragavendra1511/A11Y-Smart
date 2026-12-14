"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "finding-model.js"), "utf8");

function loadModel() {
  const window = { crypto: { randomUUID: () => "test-uuid" } };
  vm.runInNewContext(source, { window });
  return window.A11ySmartFindingModel;
}

test("creates a normalized finding with safe defaults and stable identity", () => {
  const model = loadModel();
  const finding = model.createFinding({
    source: { module: "axe", ruleId: "button-name" },
    rule: { title: "Buttons must have discernible text", impact: "serious" },
    page: { url: "https://example.test", title: "Example" }
  });

  assert.equal(finding.id, "finding_test-uuid");
  assert.equal(finding.schemaVersion, 1);
  assert.equal(finding.source.module, "axe");
  assert.equal(finding.assessment.status, "open");
  assert.equal(finding.rule.impact, "serious");
  assert.deepEqual(Array.from(finding.wcag), []);
});

test("converts each axe node into an occurrence and retains frame context", () => {
  const model = loadModel();
  const findings = model.fromAxeRule({
    id: "button-name",
    help: "Buttons need names",
    impact: "serious",
    tags: ["wcag412", "wcag2a"],
    nodes: [
      { target: ["#save"], html: "<button id=\"save\"></button>", summary: "No accessible name", frameId: 0, frameUrl: "https://example.test/" },
      { target: ["#cancel"], html: "<button id=\"cancel\"></button>", frameId: 3, frameUrl: "https://example.test/embed" }
    ]
  }, { pageUrl: "https://example.test", pageTitle: "Example" });

  assert.equal(findings.length, 2);
  assert.equal(findings[0].source.module, "axe");
  assert.equal(findings[0].target.selector, "#save");
  assert.equal(findings[1].target.frameId, 3);
  assert.equal(findings[1].target.frameUrl, "https://example.test/embed");
  assert.deepEqual(Array.from(findings[0].wcag, (item) => item.id), ["4.1.2"]);
});

test("marks axe incomplete results as needing review", () => {
  const model = loadModel();
  const [finding] = model.fromAxeRule({
    id: "color-contrast",
    help: "Contrast needs review",
    nodes: [{ target: [".text"] }]
  }, { pageUrl: "https://example.test", incomplete: true });

  assert.equal(finding.assessment.status, "needs-review");
});

test("recognizes A11Y SMART custom rule source", () => {
  const model = loadModel();
  const [finding] = model.fromAxeRule({
    id: "smart-placeholder-only",
    source: "custom",
    help: "Persistent label required",
    impact: "serious",
    tags: ["wcag332"],
    nodes: [{ target: ["#email"] }]
  }, { pageUrl: "https://example.test" });

  assert.equal(finding.source.module, "custom-rule");
  assert.equal(finding.source.engine, "a11y-smart");
  assert.equal(finding.wcag[0].id, "3.3.2");
});

test("adapts Inspect and Guided findings to the same contract", () => {
  const model = loadModel();
  const inspect = model.fromInspect(
    { label: "Image needs review", detail: "Alt text may not describe the image", selector: "img.hero", sc: "1.1.1" },
    { url: "https://example.test", title: "Example" }
  );
  const guided = model.fromGuided(
    { title: "Keyboard trap", detail: "Focus cannot leave the dialog", selector: "#dialog", sc: "2.1.2" },
    { testId: "keyboard", url: "https://example.test", title: "Example" }
  );

  assert.equal(inspect.source.module, "inspect");
  assert.equal(inspect.target.selector, "img.hero");
  assert.equal(guided.source.module, "guided");
  assert.equal(guided.source.testId, "keyboard");
  assert.equal(guided.assessment.status, "confirmed");
  assert.equal(guided.wcag[0].id, "2.1.2");
});

test("adapts manual findings without inventing impact or a target", () => {
  const model = loadModel();
  const finding = model.fromManual({ oneLiner: "Reading order is incorrect", url: "https://example.test", sc: "1.3.2" });

  assert.equal(finding.source.module, "manual");
  assert.equal(finding.rule.impact, null);
  assert.equal(finding.target.selector, "");
  assert.equal(finding.assessment.status, "confirmed");
});

test("normalizes duplicate and malformed WCAG references", () => {
  const model = loadModel();
  const refs = model.normalizeWcag(["1.1.1", "1.1.1", "invalid", "4.1.2"]);

  assert.deepEqual(Array.from(refs, (item) => item.id), ["1.1.1", "4.1.2"]);
});

test("validates canonical findings and reports malformed input", () => {
  const model = loadModel();
  const valid = model.fromManual({ oneLiner: "Manual issue" });
  const invalid = { id: "", schemaVersion: 9, source: { module: "unknown" }, assessment: { status: "waiting" } };

  assert.equal(model.validateFinding(valid).valid, true);
  assert.equal(model.validateFinding(invalid).valid, false);
  assert.ok(model.validateFinding(invalid).errors.length >= 3);
});
