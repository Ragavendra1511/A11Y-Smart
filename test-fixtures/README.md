# A11Y SMART 0.5 — Test Fixtures

These pages are deterministic, local test inputs for manual and automated accessibility testing. Serve this directory from a local HTTP server when testing iframe behavior; opening files directly may cause browser-origin restrictions.

## How to use
1. Check out this branch or download the repository.
2. Serve the repository root with a local static server (for example, `python -m http.server 8000`).
3. Open `http://localhost:8000/test-fixtures/` and then open each fixture.
4. Run A11Y SMART Scan and relevant Inspect/Guided tools.
5. Compare findings with the expected observations below. Record actual results in `docs/QA-MATRIX.md`; do not treat this README as proof that a rule is detected.

## Fixture index and expected observations

| File | Deliberate examples | Expected observations |
|---|---|---|
| `basic-accessibility.html` | Heading levels skipped, missing main landmark, empty link, unnamed button | Heading hierarchy and accessible-name issues should be manually observable; landmark and link/button checks may report issues depending on rule coverage. |
| `images.html` | Missing alt, filename alt, informative alt, decorative empty alt | Missing/poor text alternatives are issues; informative alt and decorative `alt=""` are intentional passes. |
| `forms.html` | Placeholder-only field, unlabeled field, correctly associated label, required/error hints | Identify controls without programmatic labels; placeholder text alone is not a reliable label. |
| `tables.html` | Data table with caption and scoped headers; layout-like table without headers | Correct table semantics should be retained; the second table is intentionally ambiguous and should be manually inspected. |
| `keyboard-focus.html` | Native controls, positive tabindex, focusable generic element, hidden focusable element | Check keyboard reachability, focus visibility/order, and inappropriate focusability. Use the Focus Sequence Recorder while navigating with Tab and Shift+Tab; compare the observed sequence with the static tab-order overlay. |
| `color-contrast.html` | Known text contrast pairs, large text, AAA sample, keyboard-focusable text, and non-text control boundary | `#777777` on white is approximately 4.48:1 and fails AA for normal text but passes AA for large text; use Tab to test focus-triggered contrast details. The non-text sample requires separate manual assessment. |
| `iframes.html` + `iframe-child.html` | Same-origin child page, two frames, titled and untitled frame | Check frame titles and whether scanning/inspection includes same-origin frame content. Cross-origin behavior is not tested by this local fixture. |
| `dynamic-content.html` | Content inserted, removed, and status text updated after activation | Activate controls and inspect updated DOM, status announcements, and whether a fresh scan sees inserted content. |
| `accessible-name-inspector.html` | aria-labelledby (multiple and broken IDs), aria-label, empty aria-label, native labels, alt text, text content, title fallback, aria-describedby | Use the Accessible Name Inspector picker and compare the estimated source, referenced IDs, missing references, and description. Treat results as explanatory estimates, not browser accessibility-tree output. |

## Important notes
- The failures are intentionally authored. Do not interpret them as production defects.
- Some checks require human judgement and assistive-technology testing; automated tools cannot determine every WCAG failure.
- The iframe fixture uses same-origin local files only. Cross-origin iframe testing requires a separately hosted origin and must be recorded separately.
- The color samples are fixed CSS values. Browser rendering, font size/weight, opacity, overlays, and antialiasing can affect practical assessment.
- These fixtures do not provide expected axe-core rule IDs for every example. Record the actual rule IDs and tool behavior during QA.
- No external scripts, fonts, APIs, or image downloads are required.

## Suggested execution order
1. Open each page and note initial page-level findings.
2. Run the automated scan and save the result.
3. Use Inspect for headings, landmarks, images, forms, tables, links, buttons, focus, and contrast.
4. Activate dynamic controls and scan again.
5. Open `iframes.html` through the local server and compare parent and child findings.
6. Record Pass/Fail/Blocked/N/A and evidence in `docs/QA-MATRIX.md`.

## Test integrity
These are test inputs, not a conformance certification suite. A finding is only considered validated after checking the rendered page, expected user impact, and applicable WCAG requirement.