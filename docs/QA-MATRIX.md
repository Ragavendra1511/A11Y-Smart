# A11Y SMART 0.5 – Functional QA Matrix

**Purpose:** Establish a repeatable QA baseline for the existing extension before major enhancements.

**Status:** Planned test cases only. No case is considered passed until it has been executed and evidence recorded.

## 1. How to execute

For each test, record browser/version, OS, extension version, commit, test URL, date, tester, actual result and evidence.

Use these outcomes:
- **Not Run:** not executed.
- **Pass:** actual behaviour matches expected behaviour.
- **Fail:** actual behaviour differs from expected behaviour.
- **Blocked:** an environment or dependency prevents execution.
- **Not Applicable:** the tested condition does not exist.

Severity guidance:
- **Critical:** extension cannot load, core workflow is unusable, or data/security failure.
- **High:** major feature failure or materially misleading result.
- **Medium:** partial/inconsistent behaviour with a workaround.
- **Low:** minor usability or presentation issue.

## 2. Test environment record

| Field | Value |
|---|---|
| Extension version | |
| Git commit / branch | |
| Operating system | |
| Browser and exact version | |
| Test date and tester | |
| Test page URL(s) | |
| Fixture version | |
| Notes | |

Test at minimum in supported Chrome and Edge versions. Record exact versions.

## 3. Core functional test cases

### A. Installation and launch

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| SET-001 | Fresh installation in clean browser profile | Installs without manifest or permission errors. | High | Not Run |
| SET-002 | Open side panel on normal website | Side panel and primary controls render. | Critical | Not Run |
| SET-003 | Open on restricted browser URL | Limitation is communicated; UI does not crash. | Medium | Not Run |
| SET-004 | Reload extension and page | Extension recovers without stale overlays or broken state. | High | Not Run |
| SET-005 | Required API/permission unavailable | Error is isolated and understandable; UI remains usable. | Medium | Not Run |

### B. Automated Scan

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| SCN-001 | Run scan on page with known defects | Scan completes and reports expected candidate findings. | Critical | Not Run |
| SCN-002 | WCAG 2.0/2.1/2.2 A/AA tag selection | Selected tags are applied consistently. | High | Not Run |
| SCN-003 | Toggle best-practice checks | Option changes configuration; best practices are distinguished from WCAG failures. | Medium | Not Run |
| SCN-004 | Scan page with no applicable violations | Clear empty state; no fabricated findings. | Medium | Not Run |
| SCN-005 | Scan page with script/frame errors | Failure is isolated and reported; side panel remains usable. | High | Not Run |
| SCN-006 | Open finding details | Rule, impact, description, target and help details match selected finding. | High | Not Run |
| SCN-007 | Highlight finding | Correct element is highlighted; stale/missing target is handled safely. | High | Not Run |
| SCN-008 | Mark finding false positive / needs review | Classification is visible and does not silently alter scan data. | High | Not Run |
| SCN-009 | Bulk classify findings | Only selected findings change; counts remain consistent. | Medium | Not Run |
| SCN-010 | Capture screenshot evidence | Evidence is associated with the intended finding. | Medium | Not Run |
| SCN-011 | Modify page and re-scan | Results refresh; stale findings/highlights are not retained incorrectly. | High | Not Run |
| SCN-012 | Scan large DOM | Completes or gives useful failure message; UI remains responsive. | Medium | Not Run |
| SCN-013 | Clear highlights from an individual scan result | The Clear highlights action beside a finding removes A11Y SMART page highlights without refreshing the webpage. | High | Not Run |
| SCN-014 | Clear highlights across frames | Clear all highlights removes marks from the top document and accessible frames. | High | Not Run |

### C. Custom rules

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| CUS-001 | Exercise all 11 built-in custom checks with positive and negative examples | Rules identify intended candidates and provide useful guidance. | High | Not Run |
| CUS-002 | Review heuristic checks such as suspicious alt and vague links | Human-review checks are presented as potential issues, not definitive failures. | High | Not Run |
| CUS-003 | Create and run a valid user-defined project rule | Rule is saved and applied to intended elements. | Medium | Not Run |
| CUS-004 | Submit malformed or incomplete rule input | Input is safely rejected with a useful message. | Medium | Not Run |
| CUS-005 | Reload and verify custom rules | Persistence matches documented behaviour. | Medium | Not Run |

### D. Inspect tools

Use fixture pages with known positive and negative examples.

| ID | Inspection area | Expected result | Priority | Result |
|---|---|---|---|---|
| INS-001 | Heading structure | Lists heading levels and updates after DOM changes. | High | Not Run |
| INS-002 | Landmarks and regions | Identifies landmarks and available labels. | High | Not Run |
| INS-003 | List structure | Identifies semantic lists without overclaiming. | Medium | Not Run |
| INS-004 | Table structure | Exposes table headers and associations for manual review. | High | Not Run |
| INS-005 | Reading / DOM order | Shows DOM order; does not claim it is definitive screen-reader reading order. | High | Not Run |
| INS-006 | Images and icons | Lists image elements, alt attributes and relevant details. | High | Not Run |
| INS-007 | Long descriptions | Exposes supported long-description references accurately. | Medium | Not Run |
| INS-008 | Iframe titles | Identifies iframe title information. | High | Not Run |
| INS-009 | Forms and labels | Shows controls and associated label/name attributes. | High | Not Run |
| INS-010 | Links and buttons | Lists interactive elements and relevant names/attributes. | High | Not Run |
| INS-011 | Tab and focus order | Displays observed keyboard focus sequence. | High | Not Run |
| INS-012 | Target size | Reports measured dimensions and threshold context. | Medium | Not Run |
| INS-013 | Interactive state monitor | Displays supported state changes without disrupting page behaviour. | Medium | Not Run |
| INS-014 | Text spacing override | Applies and removes override correctly. | Medium | Not Run |
| INS-015 | Focus indicator / tracker | Tracks focus and displays focus information accurately. | High | Not Run |
| INS-016 | Grayscale simulation | Applies and restores page appearance without persistent changes. | Low | Not Run |
| INS-017 | Hover contrast tooltip | Samples valid colours and handles gradients/images/overlays cautiously. | High | Not Run |
| INS-018 | Language attributes | Identifies document and relevant element language attributes. | High | Not Run |
| INS-019 | Freeze menus / hover states | Freezes supported transient states and restores page. | Medium | Not Run |
| INS-020 | Auto-refresh overlays | Updates overlays after DOM changes without duplicates or stale markers. | Medium | Not Run |
| INS-021 | Hidden / collapsed elements | Includes only when enabled and identifies hidden state. | Medium | Not Run |
| INS-022 | Flagged-only view | Filters flagged items without changing underlying results. | Low | Not Run |
| INS-023 | Image inspection CSV | Export contains correct rows, headings and escaping. | Medium | Not Run |
| INS-024 | AI image review | AI output is clearly advisory and requires human verification. | Medium | Not Run |
| INS-025 | AI structure review | AI output is advisory and does not silently change inspection results. | Medium | Not Run |

### E. Guided testing

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| GUI-001 | Keyboard and Focus workflow | Steps and outcomes are recorded correctly. | High | Not Run |
| GUI-002 | Images and Long Descriptions workflow | Informative, decorative and complex image checks are covered. | High | Not Run |
| GUI-003 | Headings and Landmarks workflow | Guidance and outcomes are relevant and saved. | High | Not Run |
| GUI-004 | Forms, Labels and Validation workflow | Labels, instructions, errors and validation are covered. | High | Not Run |
| GUI-005 | Interactive Controls and Modals workflow | Keyboard operation and focus behaviour can be recorded. | High | Not Run |
| GUI-006 | Text Spacing and Reflow workflow | Observed failures and evidence are recorded correctly. | Medium | Not Run |
| GUI-007 | Create issue from guided result | Issue includes selected result and relevant WCAG metadata. | High | Not Run |
| GUI-008 | Guided workflow with target inside iframe | Frame coverage is verified or top-document limitation is clearly communicated. | High | Not Run |

### F. WCAG checklist

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| CHK-001 | Verify configured WCAG 2.2 A/AA criteria | Confirm the current 55 entries and metadata against the source checklist. | High | Not Run |
| CHK-002 | Set Pass, Fail, Not Applicable, Can't Tell and Untested | Each state is selectable and displayed consistently. | High | Not Run |
| CHK-003 | Add, edit and clear notes | Notes remain associated with the correct criterion. | Medium | Not Run |
| CHK-004 | Attach screenshot evidence | Evidence is associated with the intended criterion. | Medium | Not Run |
| CHK-005 | Open criterion guidance and Understanding link | Criterion, level, guidance and destination are accurate. | High | Not Run |
| CHK-006 | Set different results for the same criterion on two pages | Detect and document whether results are currently shared at session level. | High | Not Run |
| CHK-007 | Export checklist | Supported criterion, result, notes and evidence references are included. | Medium | Not Run |
| CHK-008 | Set different results for the same criterion on two registered pages | Each page retains its own result, notes and evidence without overwriting the other page. | Critical | Not Run |
| CHK-009 | Switch the active browser tab/page while the checklist is open | Checklist scope and displayed results follow the active page; edits are never written to the previously selected page. | Critical | Not Run |
| CHK-010 | Reload the extension and reopen each page | Page-specific results, notes and screenshot evidence persist for the correct page. | High | Not Run |
| CHK-011 | Load a session containing legacy session-level checklist results | Legacy data remains preserved and is not silently copied to registered pages. | High | Not Run |
| CHK-012 | Export JSON while viewing a registered page | Export identifies the checklist page scope and includes that page's criterion results. | Medium | Not Run |
| CHK-013 | Open a restricted or unsupported browser page | The UI explains that page-scoped checklist editing requires a supported page. | Medium | Not Run |

### G. Issues and evidence

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| ISS-001 | Create manual issue | Required fields validate and issue saves. | High | Not Run |
| ISS-002 | Create issue from Scan finding | Rule, target and available WCAG data carry over correctly. | High | Not Run |
| ISS-003 | Create issue from Inspect result | Selected inspection details carry over correctly. | High | Not Run |
| ISS-004 | Select built-in client templates | Correct fields and wording load. | Medium | Not Run |
| ISS-005 | Create and use custom template | Custom fields persist and populate correctly. | Medium | Not Run |
| ISS-006 | Add test environment context | Context appears in intended issue/report output. | Medium | Not Run |
| ISS-007 | Annotate screenshot with boxes, arrows and text | Annotation is visible and saved with the correct issue. | High | Not Run |
| ISS-008 | Mask sensitive screenshot areas | Mask is applied to exported evidence and hidden content is not exposed. | Critical | Not Run |
| ISS-009 | Edit and delete test issue | Correct record is updated or removed with suitable confirmation. | Medium | Not Run |
| ISS-010 | Reload and reopen issues | Saved issues and evidence persist as documented. | High | Not Run |
| ISS-011 | Add and edit a screenshot evidence description | Description saves with the correct screenshot, remains editable, and updates the image alternative text in the issue editor. | Medium | Not Run |
| ISS-012 | Create an issue from multiple valid color-contrast instances | The issue retains and displays each element's contrast failure summary, including foreground/background hex values and measured/expected contrast ratios. | High | Not Run |
| ISS-013 | Capture screenshots for individual instances in a grouped issue | A screenshot captured using an element's 'Scroll to it and capture' action appears under that same element instance, not under another instance or only in the general screenshots section. | High | Not Run |
| ISS-014 | Review auto-generated screenshot annotations | Automatically generated element boxes use a thin, clearly visible outline that does not obscure the element or surrounding content. | Medium | Not Run |
| ISS-015 | Transfer scan-captured element screenshots when creating an issue from valid elements | Screenshots already captured on scan result elements are copied into the new issue and displayed under the corresponding selected element instance; screenshots for unselected elements are not transferred. | High | Not Run |

### H. AI assistant and privacy

Use synthetic test data and test API keys only.

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| AI-001 | Configure each supported AI provider | Provider selection and validation match documentation. | Medium | Not Run |
| AI-002 | Submit with missing/invalid key | Clear error; no secret exposed in UI. | High | Not Run |
| AI-003 | Trigger AI assistance and review consent | User is told what data goes to which provider before sending. | High | Not Run |
| AI-004 | Inspect request payload | Only data needed for the requested AI task is sent. | High | Not Run |
| AI-005 | Review storage, logs and exports for API key leakage | Keys are excluded from reports, exports and ordinary diagnostic logs. | Critical | Not Run |
| AI-006 | Generate, edit and undo AI defect draft | Draft remains editable and is not presented as verified fact. | Medium | Not Run |
| AI-007 | Simulate network/provider/rate-limit error | Useful error shown; extension remains usable. | Medium | Not Run |

### I. Reporting and export

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| REP-001 | Export HTML report with evidence | Report opens and displays correct content and annotated screenshots. | High | Not Run |
| REP-002 | Export representative JSON data | JSON is valid and preserves supported fields. | High | Not Run |
| REP-003 | Export issue CSV with commas, quotes and line breaks | CSV values are correctly escaped. | Medium | Not Run |
| REP-004 | Export checklist CSV | Criterion and result data are correct. | Medium | Not Run |
| REP-005 | Export automated findings CSV | Rule, impact, target and available metadata are correct. | Medium | Not Run |
| REP-006 | Export built-in and custom report fields | Selected fields appear in expected order and format. | Medium | Not Run |
| REP-007 | Export with no findings/issues | Empty report is handled cleanly. | Low | Not Run |
| REP-008 | Review all exported files for sensitive data | No API keys or intentionally masked content is exposed. | Critical | Not Run |
| REP-009 | Export screenshots with evidence descriptions | Descriptions appear as escaped figure captions and meaningful image alternative text; screenshots without descriptions retain a safe fallback. | Medium | Not Run |
| REP-010 | Export consolidated project HTML with multiple registered pages | Report includes project metadata, page inventory, each page scans, page-scoped checklist results, canonical findings, issue drafts and screenshot evidence. | Critical | Not Run |
| REP-011 | Export consolidated project JSON | JSON includes registered pages and their page-scoped checklist results, scans, findings, issues and export timestamp. | High | Not Run |
| REP-012 | Export a project with legacy session-level checklist results | Legacy results remain separately labelled and are not assigned to registered pages. | Critical | Not Run |
| REP-013 | Export a project containing unassigned findings, issues or scans | Unassigned records remain visible in a dedicated section and are not silently attributed to a page. | High | Not Run |
| REP-014 | Review consolidated project report for conformance claims and accessibility | Report does not calculate a global WCAG compliance percentage; headings, tables, image alternatives and print layout are usable. | High | Not Run |

## 4. Iframe and Shadow DOM compatibility

### Iframe coverage

| ID | Scenario | Expected result / limitation to verify | Priority | Result |
|---|---|---|---|---|
| FRM-001 | Same-origin iframe | Scan and Inspect preserve frame metadata and identify frame findings. | High | Not Run |
| FRM-002 | Cross-origin iframe | Accessible frames are handled within browser permissions; inaccessible frames are safely skipped/reported. | High | Not Run |
| FRM-003 | Multiple iframes | Findings remain distinguishable and do not overwrite each other. | High | Not Run |
| FRM-004 | Nested iframe | Nested-frame coverage is verified and unsupported cases documented. | Medium | Not Run |
| FRM-005 | Dynamic iframe add/remove/navigation | Re-scan handles frame lifecycle changes. | Medium | Not Run |
| FRM-006 | Frame-specific highlight | Finding highlights the element in the correct frame. | High | Not Run |
| FRM-007 | Frame navigates after scan | Stale finding/target is handled safely. | Medium | Not Run |
| FRM-008 | Screenshot evidence for iframe finding | Evidence accurately represents frame content or limitation is documented. | Medium | Not Run |
| FRM-009 | Contrast sampling inside iframe | Verify frame behaviour and document unsupported paths. | High | Not Run |
| FRM-010 | Guided test target inside iframe | Verify current frame coverage and avoid implying unsupported coverage. | High | Not Run |

### Shadow DOM coverage

| ID | Scenario | Expected result / limitation to verify | Priority | Result |
|---|---|---|---|---|
| SHD-001 | Open shadow root | Test axe and custom Inspect coverage separately. | High | Not Run |
| SHD-002 | Nested open shadow roots | Verify traversal, target identification and highlighting. | Medium | Not Run |
| SHD-003 | Closed shadow root | Document browser/platform access limits; do not claim full support. | Medium | Not Run |
| SHD-004 | Dynamic shadow content | Add content after load and refresh inspection. | Medium | Not Run |

## 5. Regression, performance and resilience

| ID | Test | Expected result | Priority | Result |
|---|---|---|---|---|
| REG-001 | Switch between all modules | No state corruption or unexpected data loss. | High | Not Run |
| REG-002 | Repeat scans and inspections | No duplicate overlays, listeners or stale results. | High | Not Run |
| REG-003 | Navigate to another page and return | Results remain associated with the correct page/session. | High | Not Run |
| REG-004 | SPA route and dynamic DOM changes | Stale targets are handled; refreshed results are accurate. | Medium | Not Run |
| REG-005 | Long page and large DOM | UI remains responsive or gives a clear timeout/failure state. | Medium | Not Run |
| REG-006 | Storage quota/error conditions | Errors are handled without silent data loss. | High | Not Run |
| REG-007 | Review console during workflows | No unexplained extension errors or unhandled promise rejections. | High | Not Run |
| REG-008 | Repeat smoke tests in Chrome and Edge | Core behaviour is consistent or differences are documented. | High | Not Run |
| REG-009 | Operate side panel with keyboard only | Controls are reachable and focus remains visible. | High | Not Run |
| REG-010 | Narrow viewport, zoom and long content | Side panel remains usable without inaccessible clipping. | Medium | Not Run |

## 6. Recommended test fixtures

Maintain a small local fixture site with documented expected outcomes:

- Clean page with valid headings, landmarks, forms, links, images and tables.
- Page with known accessibility failures and corresponding passing examples.
- Informative/decorative images, empty alt, missing alt and complex images.
- Explicit/implicit labels, aria-label, aria-labelledby, missing labels and validation errors.
- Text links, vague links, buttons and icon-only controls.
- Keyboard traps, positive tabindex, hidden focusable elements, dialogs and menus.
- Contrast examples including solid colours, gradients, images and transparent overlays.
- Same-origin, cross-origin, multiple and nested iframes.
- Open, nested open and closed Shadow DOM examples.
- Dynamic content, SPA navigation, large DOM and long-page examples.

Document the expected outcome for each fixture independently. Do not use the extension's own result as the sole source of truth.

## 7. A11Y SMART 0.5 release exit criteria

- [ ] All Critical and High priority tests executed, or explicitly marked Blocked with a reason.
- [ ] No open Critical defects.
- [ ] High-severity defects fixed or have an explicit release decision.
- [ ] Scan, Inspect, Guided, Checklist, Issues and Reports smoke tests pass in supported browsers.
- [ ] Iframe behaviour and known limitations are documented accurately.
- [ ] No API key or sensitive evidence leakage is found in exports.
- [ ] Relevant regression tests pass after fixes.
- [ ] README and user guidance match the implementation.
- [ ] Browser versions, test results, evidence and known limitations are recorded.

## 8. Known limitations to validate, not assume fixed

1. Guided testing may remain top-document-only rather than frame-aware.
2. Iframe screenshot evidence and contrast sampling may not cover every frame.
3. Custom Inspect and highlight paths may not comprehensively traverse Shadow DOM.
4. Custom accessible-name logic is heuristic and is not a standards-complete accessible-name computation.
5. Legacy checklist results created before page-scoped storage remain session-level because their original page attribution is unknown; new checklist results are stored per registered page.
6. Consolidated project reporting is available in HTML and JSON. PDF reporting and regression comparison remain future capabilities.

## 9. Audit project and page registry (Phase 4.1)

| ID | Test | Expected result |
|---|---|---|
| PRJ-001 | Open a new session | An empty audit page registry is available without affecting existing scan/checklist workflows. |
| PRJ-002 | Add a valid HTTPS page URL | The page appears in the registry and remains after closing/reopening the extension. |
| PRJ-003 | Add an invalid or unsupported URL | The page is not added; a clear validation message is announced. |
| PRJ-004 | Add the current HTTP/HTTPS page | The active page URL and title are added to the registry. |
| PRJ-005 | Add the same URL with a different fragment | The existing page is selected; a duplicate page is not created. |
| PRJ-006 | Add a page with an optional title | The supplied page title is displayed; the URL remains available as secondary information. |
| PRJ-007 | Select a registered page | The active tab navigates to that URL; the page is marked selected. |
| PRJ-008 | Scan a page not yet registered | The page is automatically added and marked scanned after a successful scan. |
| PRJ-009 | Scan a registered page | Its last-scanned time and status update without creating a duplicate page. |
| PRJ-010 | Load a session created before this feature | Existing scans remain intact and their page URLs are represented in the registry. |
| PRJ-011 | Start a new session | The registry is cleared with the rest of the session; prior session data is not silently merged. |
| PRJ-012 | Use keyboard only with page controls | All inputs and actions are keyboard operable and status messages are announced. |
| PRJ-013 | Review page registry counts | Each page displays counts for its associated canonical findings and issue drafts. | High | Not Run |
| PRJ-014 | Create issues from scan and Inspect on different pages | Each issue is associated with the matching registered page, and the page counts update. | Critical | Not Run |
| PRJ-015 | Filter issues by registered page | Only issues associated with the selected page are displayed; All project pages restores the full list. | High | Not Run |
| PRJ-016 | Edit an issue URL to another registered page | The issue's page association and page-level counts update to the new page. | High | Not Run |
| PRJ-017 | Load an existing session with findings and issues | Existing records are associated with matching pages by URL without losing finding links or issue data. | High | Not Run |
| PRJ-018 | Create an issue for a URL not in the registry | The issue remains visible under All project pages and is clearly labelled Unassigned page. | Medium | Not Run |
| PRJ-019 | Project dashboard page coverage | Registered, scanned, not-started, in-progress and failed page counts match the page registry states. | High | Not Run |
| PRJ-020 | Project dashboard checklist progress | Reviewed/pass/fail/N/A/Can't Tell counts match page-specific checklist results; legacy session-level results are not attributed to pages. | High | Not Run |
| PRJ-021 | Project dashboard finding summary | Total occurrences and assessment-status counts match canonical findings without treating findings as WCAG compliance verdicts. | High | Not Run |
| PRJ-022 | Project dashboard issue association | Issue draft totals and unassigned counts match registered page associations; unassigned records remain visible. | Medium | Not Run |
| PRJ-023 | Project dashboard page-level table | Each page displays its own scan state, finding counts, checklist progress and issue draft count. | High | Not Run |
| PRJ-024 | Dashboard refresh after updates | Add/scan pages, update checklist results and create/edit issues; dashboard values refresh without requiring a new session. | High | Not Run |
| PRJ-025 | Dashboard rendering regression | Open the project page registry and verify the dashboard renders once without recursion or a stack overflow; verify it refreshes after page changes. | Critical | Not Run |

**Scope note:** Project pages, page-specific checklist outcomes, page-level finding and issue associations, progress dashboard, and consolidated project HTML/JSON exports are implemented. Guided progress remains session-wide and is not included as page-attributed data in the consolidated report.

## 10. Execution log

Add one row per test run. Keep the test inventory above as the master plan.

| Date | Browser / version | Extension / commit | Test IDs | Passed | Failed | Blocked | Tester / notes |
|---|---|---|---|---:|---:|---:|---|
| | | | | | | | |

**Important:** This document is a QA plan, not evidence that the extension has passed these tests. Record actual results only after execution.
