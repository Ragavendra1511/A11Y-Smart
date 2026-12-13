# A11y SMART for Web (0.4.0)

A Chrome/Edge extension for guided WCAG 2.2 AA evaluation and fast bug reporting. It runs as a DevTools panel
(recommended) or a side panel. Flow: scan, triage, build issues, export.

## Install (developer mode)

1. Unzip the folder.
2. Open `chrome://extensions` (or `edge://extensions`), turn on Developer mode, select Load unpacked, choose `a11y-smart`.
3. Use it either way:
   - **DevTools panel:** press F12, open the **A11y SMART** tab (may be under the >> menu). Dock DevTools at the bottom or undock it.
   - **Side panel:** select the toolbar icon.
4. After updating the folder, select Reload on the extension, then close and reopen DevTools.

Both views share one saved session. For local `file://` pages, turn on "Allow access to file URLs" for the extension.

## Tabs

- **Scan:** axe-core 4.14.1 against WCAG 2.0, 2.1 and 2.2 A/AA rules. For every element choose
  **Not reviewed / Valid issue / False positive** (with an optional reason). Bulk buttons apply to a whole rule.
  Triage is remembered when you scan again. False positives are left out of issues and the report.
  "Create issue from valid elements" starts a bug report from the valid ones.
  **Capture screenshot with element boxed** scrolls to the element and saves the full visible page with a red box
  around it (not a crop), in the same style as the Issues tab.
- **Checklist:** the 55 WCAG 2.2 A/AA criteria with test steps, results, notes, screenshots and defect text.
- **Issues:** the bug builder. Pick the report format, type a one-line description, add an annotated
  screenshot, then generate a draft with AI and edit every field. Copy the full report or only the summary, and copy
  or download the screenshot image. **Test context** (course, login, assistive technology, OS and browser) is entered once.
  Tested On and Assistive Technology are multi-line boxes: put one browser or assistive technology per line.
  If the page can't be captured, use **Upload a screenshot**, or copy an image and press Ctrl+V (Cmd+V on Mac)
  while focus is in the issue. Uploaded and pasted images open in the annotation editor like captures.
- **Report:** HTML report with summary, issues with annotated screenshots, and automated results with page and element
  screenshots. Also JSON export and **CSV export** of issues, checklist results, or automated scan findings.
  Credentials are never written to exports.
- **Settings:** AI provider, key, model, base URL, style examples per format, and **Custom report fields**.

## Report formats

Client 1 and Client 2 keep their fixed layouts. **Custom (choose your own fields)** lets you decide the report:
in Settings, under Custom report fields, tick the fields to include and use Move up / Move down to set their order.
The presets "Start from Client 1 / Client 2 fields" give you a starting point. Each field is written as
`Label: value`, longer values on the lines below the label. The selection is saved in this browser profile and
applies to every issue that uses the Custom format.

`data/templates.json` defines the formats. Each field is one of:
`ai` (drafted by AI, you edit), `auto` (filled from the tool: URL, criterion, level, example), `context` (set once in
Test context), `manual` (you type it). The `layout` string controls the final text. To change a label, reorder
sections or add a third client, edit that file and reload the extension.

## AI drafting

Providers: Claude, ChatGPT (OpenAI), Google Gemini, DeepSeek, AICredits.in, or any OpenAI-compatible endpoint.
Choose a provider in Settings, paste the key, use Load models, and pick a model. Mark whether the model can read images.

- Requests go directly from your browser to the provider. Nothing passes through another server.
- Sent: your one-line description, page URL and title, criterion, element HTML, up to two screenshots, assistive
  technology, OS and browser, and your style examples.
- Never sent: usernames, passwords, course names or IDs.
- The first request per provider asks you to confirm. Use the screenshot editor's "Hide area" tool to cover client data first.
- Keys are stored in this browser profile only and are not in exports. Use a key with a spending limit.
- Usernames and passwords are kept in memory only (browser session storage) and must be re-entered after a browser restart.
- Always review the draft. AI can write a wrong rationale or an invented step. "Undo AI draft" restores your previous text.

## Screenshots

Screenshots taken from a scan result are marked automatically with numbered red boxes at the failing elements.
For manual issues and uploads the annotation editor opens. Tools: **numbered box**, **box without number**, arrow,
**text** and hide area (mouse or touch). With the Text tool, click the image to place text, then type in the Text
box and use the Text size slider (50% to 300%). Click existing text to select it, drag to move it, or use
"Remove selected text". "Add text in the middle of the image" works without a pointer.
The original image is kept, so annotations stay editable.

## CSV export

Report tab, Export as CSV. UTF-8 with a byte-order mark so Excel shows accents correctly.
- **Issues:** one row per issue with title, format, URL, criterion, level, one column per field used, a
  screenshot count and the full report text. Username and password columns are never included.
- **Checklist results:** one row per criterion with result, notes and axe-core findings.
- **Automated scan findings:** one row per element. False positives are left out; the
  "include unreviewed" option on the Report tab applies.

Screenshots are not included in CSV files. Cells that start with `=`, `+`, `@` or `-` get a leading apostrophe so
a spreadsheet will not run text from a scanned page as a formula.

## Known limits

- Checklist results are per session (site-wide), not per page.
- Elements inside iframes or shadow DOM are reported but can't be highlighted, selected or auto-marked.
- Rules with more than 50 elements show the first 50 by default with a "Show all" button.
- Screenshots capture the visible part of the page only.
- The annotation editor needs a pointer to draw boxes, arrows and hide areas and to move text. Auto-marking from
  scan results works without one, and text can be added with a button.
- Element screenshots from the Scan tab are now full-view images, so stored sessions and HTML reports are larger.
- Uploaded images must be 25 MB or smaller (PNG, JPEG, GIF or WebP).

## Files

`manifest.json`, `background.js`, `devtools.html/js`, `sidepanel.html/css/js` (UI and scanning), `issues.js` (issues,
triage, annotation, settings), `ai.js` (providers and prompts), `data/checklist.json`, `data/templates.json`,
`lib/axe.min.js` (MPL 2.0, see `lib/axe-core-LICENSE.txt`).
