# Phase 2: Unified Finding Model and Architecture

## Status

**Design proposal only.** This document records the current architecture, the proposed shared finding contract, and a safe migration plan. It does not change runtime behaviour or claim that the proposal has been implemented.

## 1. Goal

Provide one consistent representation for accessibility findings created by Automated Scan, Custom Rules, Inspect, Guided Testing, and manual tester entry.

The shared model should make it possible to:
- review findings consistently regardless of the module that discovered them;
- retain source, page, frame, element, WCAG, severity, and evidence context;
- group related occurrences without losing element-level detail;
- convert confirmed findings into editable client bug reports;
- support future multi-page audits, regression comparison, and reporting.

## 2. Current implementation observed on `main`

The current implementation already has useful foundations, so Phase 2 should adapt them rather than replace them wholesale.

| Area | Current representation | Architectural concern |
|---|---|---|
| Session | `scans`, `results`, `issues`, `triage`, and `guided` collections | Findings and review state are split across separate structures. |
| Axe scan | Rule-level records with `id`, `impact`, `help`, `description`, `helpUrl`, `tags`, `nodeCount`, and `nodes` | One rule contains multiple element occurrences; there is no shared finding identity. |
| Frame context | `frameId` and `frameUrl` are added to scan nodes | Useful context, but it is not consistently represented by other modules. |
| Custom rules | Rule records include `source: "custom"` and axe-like fields | Similar shape to axe results, but not a common typed contract. |
| Inspect | Items contain `selector`, `html`, `status`, `label`, `detail`, and `sc` | Different property names and no persistent finding record until an issue is created. |
| Guided testing | Answers are stored by test and step; a failure is temporarily represented by `guidedLastFailure` | A failed guided answer is not itself a durable, shared finding. |
| Issue drafts | Editable records contain `oneLiner`, `sc`, `url`, `source`, `nodes`, `shots`, and template `fields` | Report composition and the underlying finding are combined in one object. |
| Scan triage | Status is stored separately in `session.triage`, keyed by page, rule, and selector | Review status is not part of the finding and identity depends on selector text. |
| WCAG checklist | Criterion outcomes are stored in `session.results` | A criterion-level outcome is not the same thing as an individual finding. |

### Key risks to address

1. A finding created by one module does not have the same structure as a finding created by another.
2. A guided failure can update a checklist outcome, but its durable issue record is created only if the tester chooses to log it.
3. Inspect findings do not consistently retain a source/module identifier.
4. Automated findings are grouped by rule while triage is applied to individual nodes.
5. WCAG criteria are inferred from axe tags for scan-to-issue conversion. Selecting the first matching criterion can be ambiguous when a rule maps to multiple criteria.
6. Issue report content and finding evidence are coupled, making it harder to reuse one finding in different report formats.
7. Re-scanning a URL replaces its previous scan record. This is current behaviour and should not be changed as part of the first model-only step.

## 3. Proposed architecture

Keep three concepts separate:

### A. Finding

A durable, module-independent record describing one accessibility issue or one item that needs human review. A finding should normally represent one affected element/occurrence. Multiple occurrences can be grouped in the UI using a shared `groupKey`.

### B. Scan/run

A record describing a testing execution: page, timestamp, engine/version, enabled checks, frames attempted, and run outcome. A run references the findings it produced. This preserves the distinction between a test execution and the issues discovered by it.

### C. Issue draft

An editable, client-facing report assembled from one or more findings. It retains the existing template-driven fields and screenshots. It references finding IDs rather than owning the only copy of the underlying technical evidence.

The WCAG checklist remains a separate criterion-level assessment. A finding may be linked to one or more criteria, but a checklist result must not be automatically treated as a complete conformance decision.

## 4. Proposed canonical finding contract

The following is a logical contract, not code to paste directly. Optional fields may be omitted when a source cannot provide them.

```js
{
  schemaVersion: 1,
  id: "finding_<stable-id>",
  groupKey: "page-and-rule-group",

  source: {
    module: "axe | custom-rule | inspect | guided | manual",
    engine: "axe-core | a11y-smart | tester",
    ruleId: "optional-rule-or-check-id",
    testId: "optional-guided-test-id"
  },

  rule: {
    title: "Short finding title",
    description: "Technical explanation",
    impact: "critical | serious | moderate | minor | null",
    helpUrl: "optional URL"
  },

  page: {
    url: "page URL",
    title: "document title"
  },

  target: {
    selector: "optional selector",
    html: "optional compact HTML snippet",
    summary: "optional element-specific observation",
    frameId: null,
    frameUrl: null
  },

  wcag: [
    { id: "4.1.2", level: "A" }
  ],

  assessment: {
    status: "open | confirmed | false-positive | needs-review | resolved",
    rationale: ""
  },

  evidence: {
    screenshotIds: [],
    notes: []
  },

  timestamps: {
    createdAt: "ISO timestamp",
    updatedAt: "ISO timestamp"
  }
}
```

### Contract rules

- `id` is the identity of a finding occurrence. It must remain stable when the finding is edited or its review status changes.
- `groupKey` groups related occurrences (for example, the same rule on the same page) but is not the finding identity.
- `source.module` is required. Other source fields are optional when unavailable.
- `rule.impact` is the engine's impact classification, not a guaranteed WCAG conformance severity. Do not invent impact for manual findings.
- `wcag` is an array because a rule can map to multiple criteria. Do not silently choose the first criterion. Where mapping is uncertain, preserve an empty array and request tester confirmation.
- `target.frameId` and `target.frameUrl` are optional. Preserve them for iframe findings so highlighting and navigation can target the correct frame.
- A missing selector is valid for page-level findings or manual observations.
- `assessment.status` belongs to the finding. The old triage store should be migrated without losing existing status or rationale.
- An axe `incomplete` result should use `needs-review`, not be represented as a confirmed failure.
- A tester-confirmed failure and an automated detection are distinct facts. Preserve the automated source even after a tester confirms it.
- Evidence is referenced by ID. Avoid duplicating large screenshot data in every finding.

## 5. Source adapters

Each module should translate its native output into the canonical contract at its boundary.

| Source | Adapter input | Canonical mapping |
|---|---|---|
| Axe violations | Rule metadata + each node | One finding per node; group by page and axe rule ID; retain impact, help URL, tags-derived WCAG candidates, selector, HTML, summary, frame. |
| Axe incomplete | Incomplete rule + each node | Same mapping, with initial status `needs-review`. |
| Custom rules | Custom rule metadata + each node | Source module `custom-rule`; retain custom rule ID and impact; map WCAG only when explicitly defined. |
| Inspect | Inspect item | Source module `inspect`; map label/detail/selector/HTML/SC; do not invent an impact level. |
| Guided testing | Failed answer + step metadata | Source module `guided`; retain guided test ID, criterion, step description, and optional element target. Persist the finding when a failure is recorded, even if the tester chooses not to create a client report. |
| Manual entry | Tester-entered observation | Source module `manual`; allow incomplete metadata and no target; require the tester to supply or confirm details before report generation. |

## 6. Issue draft relationship

Keep the current report templates and user-editable fields. Add a `findingIds` reference to an issue draft.

- Creating a report from a finding should link the draft to the selected finding(s).
- Creating a report from several related occurrences should retain all linked IDs.
- Editing report wording must not mutate the underlying finding's technical metadata.
- Deleting a report draft must not delete its findings.
- A manually created report with no linked finding remains supported.
- Existing `source`, `nodes`, and template fields should remain readable during migration so older saved sessions are not broken.

## 7. Identity, grouping, and duplicate handling

- Do not use CSS selector text as the sole permanent identity. Selectors can change when page markup changes.
- Use a generated persistent finding ID for storage and editing.
- Use a separate deterministic grouping/fingerprint key for matching repeated occurrences within a page and rule.
- Include normalized page URL, source/rule identity, frame URL, and target identity in the fingerprint where available.
- Keep URL fragment handling consistent with existing triage behaviour, but do not strip query parameters without a deliberate product decision.
- Do not automatically merge findings from different modules just because they point to the same selector. They may describe different failures.
- Initial implementation should preserve current scan display/grouping and avoid automatic cross-run regression decisions.

## 8. Backward-compatible migration plan

Use a staged migration. Do not delete or rename the current session properties in the first implementation.

1. Introduce a small finding-model module with constructors, validation/normalization, ID generation, and source adapters.
2. Add `session.findings` and `session.schemaVersion`; update `normalizeSession` to initialize them safely.
3. Convert existing scan violations/incomplete nodes into findings when a scan is loaded or completed. Preserve existing `session.scans` for the current UI.
4. Convert legacy `session.triage` entries into each matching finding's assessment status/rationale. Keep the old triage object until all consumers are migrated.
5. Update Inspect and Guided Testing to create durable findings through the same API.
6. Add `findingIds` to issue drafts while retaining legacy `nodes` and `source` fields for existing report composition.
7. Update reports and UI to read canonical findings only after parity tests pass.
8. Remove legacy fields only in a later, explicitly versioned migration after confirming no old session data depends on them.

Migration must be idempotent: loading the same old session more than once must not create duplicate findings.

## 9. Suggested implementation sequence

### Step 2.1 — Model and adapters
- Add the canonical model module.
- Add validation and safe defaults.
- Add adapters for axe violations/incomplete and custom rules.
- Add unit-testable pure functions where possible.

### Step 2.2 — Session migration
- Add schema version and findings collection.
- Migrate scan nodes and triage state idempotently.
- Preserve all existing scan and issue UI behaviour.

### Step 2.3 — Module integration
- Integrate Inspect and Guided Testing.
- Ensure guided failures persist as findings independently of report creation.
- Add finding references to issue drafts.

### Step 2.4 — Consumer migration
- Update triage, issue creation, and report generation to use the shared model.
- Preserve current exports and template formats.
- Add regression checks for legacy sessions.

## 10. Acceptance criteria

- Every finding has a stable ID and source module.
- Axe, custom, Inspect, Guided, and Manual findings normalize to the same contract.
- Axe incomplete findings are distinguishable from confirmed violations.
- Multiple WCAG mappings are preserved without arbitrary first-match selection.
- Frame context is retained where available.
- Triage status and rationale survive migration.
- A guided failure is persisted even when no report is created.
- Issue drafts can reference one or more findings without losing existing editable fields.
- Re-running migration does not duplicate findings.
- Existing sessions, scan display, issue templates, and exports continue to work.
- No existing data is deleted during the migration.

## 11. Out of scope for the first implementation

- Replacing the current UI.
- Changing the current scan-per-URL replacement behaviour.
- Automatic cross-page or cross-run regression detection.
- Server-side storage, accounts, or mandatory cloud sync.
- AI-generated severity or automatic WCAG decisions.
- Removing legacy session properties before compatibility is demonstrated.

## 12. Files reviewed

- `sidepanel.js` — session state, axe execution, frame aggregation, scan storage, checklist and report consumers.
- `custom-rules.js` — custom rule result shape and custom rule metadata.
- `page-inspector.js` — Inspect item structure and guided data collection.
- `guided.js` — guided answers, checklist updates, and issue creation.
- `issues.js` — issue draft creation, scan-to-issue and Inspect-to-issue adapters, report templates.
- `data/templates.json` — client report template fields.
- `manifest.json` — extension metadata and current version.

This review is based on static source inspection of the repository's `main` branch. It is not a browser-level test and does not establish runtime behaviour beyond what the code shows.
