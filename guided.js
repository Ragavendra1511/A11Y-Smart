"use strict";

const GUIDED_TESTS = [
  {
    id: "keyboard",
    title: "Keyboard & Focus",
    scs: ["2.1.1", "2.1.2", "2.4.3", "2.4.7", "2.4.11"],
    desc: "Verify keyboard reachability, focus visibility, focus not obscured, tab order, and no keyboard traps."
  },
  {
    id: "images",
    title: "Images & Long Descriptions",
    scs: ["1.1.1", "1.4.5"],
    desc: "Step through each image on the page to verify decorative vs. informative alt text and long descriptions."
  },
  {
    id: "headings",
    title: "Headings & Landmarks",
    scs: ["1.3.1", "2.4.1", "2.4.6"],
    desc: "Check semantic heading hierarchy, visual-only heading candidates, landmarks, and bypass blocks."
  },
  {
    id: "forms",
    title: "Forms, Labels & Validation",
    scs: ["1.3.1", "1.3.5", "3.3.1", "3.3.2", "3.3.3", "4.1.2"],
    desc: "Verify persistent labels, input autocomplete attributes, and clear error identification."
  },
  {
    id: "interactive",
    title: "Interactive Controls & Modals",
    scs: ["2.4.4", "2.5.3", "4.1.2"],
    desc: "Review link purpose, Label in Name, ARIA widget states, and modal focus behavior."
  },
  {
    id: "spacing",
    title: "Text Spacing & Reflow",
    scs: ["1.4.10", "1.4.12"],
    desc: "Apply WCAG 1.4.12 text spacing and check for clipped text or horizontal overflow."
  }
];

let activeGuidedId = null;
let guidedData = null;
let guidedPage = null;
let guidedCursor = 0;       // Current step index (or image index for 'images')
let guidedSubIdx = 0;       // Sub-item stepper index inside a step
let guidedBusy = false;
let guidedLastFailure = null; // { sc, title, detail, selector, html }

function ensureGuidedSession() {
  if (!session.guided) session.guided = {};
  return session.guided;
}

function getGuidedProgress(testId) {
  const g = ensureGuidedSession();
  return g[testId] || null;
}

function recordChecklistOutcome(scId, outcome, noteText) {
  if (!scId || typeof criterionFor !== "function" || !criterionFor(scId)) return;
  const r = ensureResult(scId);
  if (r.result !== "fail" || outcome === "fail") {
    r.result = outcome;
  }
  if (noteText) {
    const line = `[Guided Test] ${noteText}`;
    if (!r.notes || !r.notes.includes(noteText)) {
      r.notes = r.notes ? `${r.notes}\n${line}` : line;
    }
  }
  queueSave();
  renderChecklist();
  renderReport();
}

function saveGuidedAnswer(testId, key, sc, outcome, note, itemMeta) {
  const g = ensureGuidedSession();
  if (!g[testId]) {
    g[testId] = {
      url: (guidedPage && guidedPage.url) || "",
      answers: {},
      status: "in_progress",
      updatedAt: new Date().toISOString()
    };
  }
  g[testId].answers[key] = { sc, outcome, note: note || "", time: new Date().toISOString() };
  g[testId].updatedAt = new Date().toISOString();
  if (sc && ["pass", "fail", "na"].includes(outcome)) {
    recordChecklistOutcome(sc, outcome, note ? `${sc}: ${note}` : "");
  }
  if (outcome === "fail") {
    guidedLastFailure = {
      testId,
      sc: sc || "",
      title: note || `${GUIDED_TESTS.find((t) => t.id === testId).title} failure`,
      detail: (itemMeta && itemMeta.detail) || note || "",
      selector: (itemMeta && itemMeta.selector) || "",
      html: (itemMeta && itemMeta.html) || ""
    };
    if (window.A11ySmartSessionMigration) {
      window.A11ySmartSessionMigration.addGuidedFinding(guidedLastFailure, {
        testId,
        url: (guidedPage && guidedPage.url) || "",
        title: (guidedPage && guidedPage.title) || ""
      });
    }
  } else {
    guidedLastFailure = null;
  }
  queueSave();
}

function logGuidedIssue(failObj, openTab) {
  if (!failObj) return;
  const issue = newIssue({
    sc: (typeof criterionFor === "function" && criterionFor(failObj.sc)) ? failObj.sc : "",
    url: (guidedPage && guidedPage.url) || "",
    pageTitle: (guidedPage && guidedPage.title) || "",
    oneLiner: failObj.title,
    nodes: failObj.selector ? [{ target: [failObj.selector], html: failObj.html || "", summary: failObj.detail || failObj.title }] : []
  });
  if (issue.sc) {
    const r = ensureResult(issue.sc);
    if (r.result === "untested") { r.result = "fail"; renderChecklist(); }
  }
  openIssueIds.add(issue.id);
  renderIssues();
  if (openTab) {
    showTab("tab-issues");
    const one = $(`#one-${issue.id}`);
    if (one) one.focus();
  }
  announce("Issue added to the Issues tab.");
}

async function gatherForGuided(testId, opts = {}) {
  const tab = await getActiveTab();
  if (!tab || !isScannable(tab.url)) {
    announce("Open a regular web page in the active tab first.");
    return null;
  }
  const [{ result: hasInspector }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => typeof window.__a11ySmartInspect !== "undefined"
  });
  if (!hasInspector) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["page-inspector.js"] });
  }
  const hint = typeof getLongDescHint === "function" ? getLongDescHint() : "";
  const incHidden = typeof isIncludeHiddenEnabled === "function" ? isIncludeHiddenEnabled() : false;
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (id, options) => window.__a11ySmartInspect.gather(id, options),
    args: [testId, Object.assign({ longDescHint: hint, includeHidden: incHidden }, opts)]
  });
  guidedPage = { url: tab.url, title: tab.title };
  return result;
}

async function startGuidedTest(testId, restart) {
  if (guidedBusy) return;
  guidedBusy = true;
  announce("Preparing guided test…");
  try {
    const opts = testId === "spacing" ? { applySpacing: true } : {};
    const res = await gatherForGuided(testId, opts);
    if (!res || !res.ok) throw new Error((res && res.error) || "Could not inspect page.");
    activeGuidedId = testId;
    guidedData = res;
    guidedLastFailure = null;
    guidedSubIdx = 0;

    const g = ensureGuidedSession();
    if (restart || !g[testId]) {
      g[testId] = { url: guidedPage.url, answers: {}, status: "in_progress", updatedAt: new Date().toISOString() };
      guidedCursor = 0;
      queueSave();
    } else {
      const answeredCount = Object.keys(g[testId].answers || {}).length;
      guidedCursor = g[testId].status === "done" ? 0 : answeredCount;
    }
    renderGuided();
    announce(`Started ${GUIDED_TESTS.find((t) => t.id === testId).title} guided test.`);
  } catch (err) {
    announce("Could not start guided test: " + err.message);
  } finally {
    guidedBusy = false;
  }
}

async function exitGuidedTest() {
  if (activeGuidedId === "spacing") {
    try { await gatherForGuided("spacing", { clearSpacing: true }); } catch (e) { /* ignore */ }
  }
  activeGuidedId = null;
  guidedData = null;
  guidedLastFailure = null;
  renderGuided();
}

function buildStepsForGuided(testId, data) {
  if (!data) return [];

  if (testId === "keyboard") {
    const tabItems = (data.tab && data.tab.items) || [];
    const flagged = tabItems.filter((x) => x.status !== "ok");
    const dialogs = data.dialogs || [];
    return [
      {
        key: "kb-reach",
        sc: "2.1.1",
        title: "Keyboard Reachability & Operation (2.1.1)",
        question: "Press Tab through navigation, buttons, forms, and interactive widgets. Can every interactive control be reached and activated with Enter/Space/Arrows?",
        info: `${tabItems.length} tabbable element(s) detected${flagged.length ? `, including ${flagged.length} focus-order/clickable warning(s)` : ""}.`,
        items: flagged.length ? flagged : tabItems.slice(0, 40),
        failLabel: "No — some control is unreachable or inoperable"
      },
      {
        key: "kb-focus-vis",
        sc: "2.4.7",
        title: "Focus Visible (2.4.7)",
        question: "As you move focus with Tab, is a focus ring or indicator clearly visible on every control?",
        info: "Use the element stepper below to inspect controls one by one on the page.",
        items: tabItems.slice(0, 40),
        failLabel: "No — focus indicator is missing or invisible"
      },
      {
        key: "kb-obscured",
        sc: "2.4.11",
        title: "Focus Not Obscured (2.4.11)",
        question: "When elements receive keyboard focus, are they visible (not completely hidden behind a sticky header, footer, or banner)?",
        info: "Check controls near the top and bottom edges of the viewport while tabbing.",
        items: tabItems.slice(0, 40),
        failLabel: "No — focused element is hidden behind sticky content"
      },
      {
        key: "kb-order",
        sc: "2.4.3",
        title: "Logical Focus Order (2.4.3)",
        question: "Does Tab order follow a logical visual sequence (matching reading order and layout)?",
        info: flagged.filter((x) => x.sc === "2.4.3").length
          ? "Warning: positive tabindex values were detected on this page."
          : "No positive tabindex attributes detected.",
        items: flagged.filter((x) => x.sc === "2.4.3").length ? flagged.filter((x) => x.sc === "2.4.3") : tabItems.slice(0, 40),
        failLabel: "No — focus jumps illogically"
      },
      {
        key: "kb-trap",
        sc: "2.1.2",
        title: "No Keyboard Trap (2.1.2)",
        question: "If there are modals, drawers, datepickers, or embedded widgets, can focus leave or close them using Tab or Esc?",
        info: dialogs.length ? `${dialogs.length} open dialog(s) detected.` : "Open any modal or widget on the page to test.",
        items: dialogs,
        allowNa: true,
        failLabel: "No — focus gets trapped"
      }
    ];
  }

  if (testId === "images") {
    const rows = data.rows || [];
    if (!rows.length) {
      return [{
        key: "img-none",
        sc: "1.1.1",
        title: "No Images Detected",
        question: "No <img>, <svg>, <canvas>, or [role=\"img\"] elements were found. Confirm no CSS background images convey essential info.",
        info: "If informative CSS background images exist, mark Fail; otherwise mark N/A or Pass.",
        items: [],
        allowNa: true,
        failLabel: "Fail — informative CSS image lacks text alternative"
      }];
    }
    return rows.map((r) => ({
      key: `img-${r.index}`,
      sc: "1.1.1",
      title: `Image ${r.index} of ${rows.length} (<${r.tag}> ${r.dims})`,
      question: "Does this image's alt text (and long description, if complex) accurately convey its purpose, or is it properly hidden if decorative?",
      imageRow: r,
      items: [Object.assign({ label: r.altText, selector: r.selector, html: r.html, detail: r.longDesc ? `Long desc (${r.longDescSource}): ${r.longDesc}` : "" }, r)],
      allowNa: false,
      failLabel: "Fail (1.1.1) — missing, inaccurate, or unhelpful alt/description"
    }));
  }

  if (testId === "headings") {
    const h = data.headings || { items: [], visualCandidates: [] };
    const l = data.landmarks || { items: [] };
    const skipLinks = data.skipLinks || [];
    const candidates = (h.visualCandidates || []).map((c) => ({
      selector: c.selector,
      html: c.html,
      label: `<${c.tag} ${c.fontSize}px>: "${c.text}"`,
      detail: "Visually prominent text without <h1–h6> or role=\"heading\""
    }));
    return [
      {
        key: "hd-visual",
        sc: "1.3.1",
        title: "Missing Heading Markup (1.3.1)",
        question: candidates.length
          ? "Review these visually large/bold texts. Are any of them acting as section headings without semantic <h1–h6> markup?"
          : "Inspect the page visually: do all visible section headings use semantic <h1–h6> or role=\"heading\" markup?",
        info: candidates.length ? `${candidates.length} visual heading candidate(s) found.` : "No non-semantic large/bold heading candidates flagged.",
        items: candidates,
        headingsData: h,
        failLabel: "Fail (1.3.1) — visual heading lacks semantic markup"
      },
      {
        key: "hd-levels",
        sc: "2.4.6",
        title: "Heading Hierarchy & Clarity (1.3.1 / 2.4.6)",
        question: "Do heading levels reflect the page structure cleanly, and does every heading clearly describe the section it introduces?",
        info: h.summary || "",
        items: h.items || [],
        headingsData: h,
        failLabel: "Fail (2.4.6) — unclear or misused headings"
      },
      {
        key: "hd-bypass",
        sc: "2.4.1",
        title: "Bypass Blocks & Landmarks (2.4.1)",
        question: "Can keyboard/screen-reader users skip repeated header/nav blocks via a skip link, landmarks, or headings?",
        info: `${skipLinks.length} skip link(s) found; ${l.summary || ""}`,
        items: skipLinks.concat(l.items || []),
        allowNa: true,
        failLabel: "Fail (2.4.1) — no working mechanism to bypass repeated blocks"
      }
    ];
  }

  if (testId === "forms") {
    const controls = (data.forms && data.forms.items) || [];
    const unlabeled = controls.filter((x) => x.status !== "ok");
    const live = data.liveRegions || [];
    return [
      {
        key: "fm-labels",
        sc: "3.3.2",
        title: "Persistent Labels & Instructions (3.3.2 / 1.3.1)",
        question: "Does every form field have a visible persistent label (not placeholder-only), clear required indicators, and format hints?",
        info: `${controls.length} form control(s) found, ${unlabeled.length} flagged.`,
        items: unlabeled.length ? unlabeled : controls.slice(0, 40),
        allowNa: controls.length === 0,
        failLabel: "Fail (3.3.2) — missing label or unclear instructions"
      },
      {
        key: "fm-name",
        sc: "4.1.2",
        title: "Programmatic Name, Role, Value (4.1.2)",
        question: "Does each control expose an accurate accessible name, role, and state (checked/expanded/invalid) to assistive technology?",
        info: "Step through controls below to verify their computed accessible names.",
        items: controls.slice(0, 40),
        allowNa: controls.length === 0,
        failLabel: "Fail (4.1.2) — control missing accessible name, role, or state"
      },
      {
        key: "fm-autocomplete",
        sc: "1.3.5",
        title: "Identify Input Purpose (1.3.5)",
        question: "If this form collects personal details about the user (name, email, phone, address), do those inputs have matching autocomplete attributes?",
        info: "Check inputs below for autocomplete=\"...\". Mark N/A if no user-identity fields exist.",
        items: controls.slice(0, 40),
        allowNa: true,
        failLabel: "Fail (1.3.5) — missing or wrong autocomplete attribute"
      },
      {
        key: "fm-errors",
        sc: "3.3.1",
        title: "Error Identification & Suggestions (3.3.1 / 3.3.3)",
        question: "Submit invalid or empty required fields. Are errors clearly described in text (not color alone) with helpful correction suggestions?",
        info: live.length ? `${live.length} alert/live/aria-invalid element(s) detected.` : "Trigger form validation on the page to verify error text.",
        items: live,
        allowNa: true,
        failLabel: "Fail (3.3.1) — error not identified in text or missing suggestion"
      }
    ];
  }

  if (testId === "interactive") {
    const lb = (data.linksButtons && data.linksButtons.items) || [];
    const vague = lb.filter((x) => x.detail && /vague|without href|empty/i.test(x.detail));
    const mismatch = lb.filter((x) => x.detail && /label in name/i.test(x.detail));
    const widgets = data.widgets || [];
    return [
      {
        key: "int-links",
        sc: "2.4.4",
        title: "Link Purpose in Context (2.4.4)",
        question: "Is the purpose of every link clear from its link text alone or its surrounding sentence/list/heading context?",
        info: `${lb.length} link/button(s) scanned; ${vague.length} flagged for vague/missing text.`,
        items: vague.length ? vague : lb.slice(0, 40),
        allowNa: lb.length === 0,
        failLabel: "Fail (2.4.4) — ambiguous link text without context"
      },
      {
        key: "int-lin",
        sc: "2.5.3",
        title: "Label in Name (2.5.3)",
        question: "For buttons and links with visible text, does the accessible name contain the exact visible text?",
        info: mismatch.length ? `${mismatch.length} potential Label in Name mismatch(es) found.` : "No Label in Name mismatches flagged automatically.",
        items: mismatch.length ? mismatch : lb.slice(0, 40),
        allowNa: lb.length === 0,
        failLabel: "Fail (2.5.3) — accessible name does not match visible label"
      },
      {
        key: "int-widgets",
        sc: "4.1.2",
        title: "Custom Widgets, Accordions & Dialogs (4.1.2)",
        question: "Activate tabs, accordions, menus, or modals. Do ARIA roles/states (aria-expanded, aria-selected) update and does modal focus behave properly?",
        info: `${widgets.length} interactive widget/dialog element(s) detected.`,
        items: widgets,
        allowNa: true,
        failLabel: "Fail (4.1.2) — widget state or role not conveyed properly"
      }
    ];
  }

  if (testId === "spacing") {
    const clipped = (data.spacing && data.spacing.items) || [];
    return [
      {
        key: "sp-text",
        sc: "1.4.12",
        title: "Text Spacing (1.4.12)",
        question: "WCAG 1.4.12 text spacing is currently applied to the page. Is all text readable without overlap or clipping?",
        info: `${clipped.length} element(s) flagged with potential overflow clipping.`,
        items: clipped,
        allowNa: false,
        failLabel: "Fail (1.4.12) — text is clipped or overlaps under spacing override"
      },
      {
        key: "sp-reflow",
        sc: "1.4.10",
        title: "Reflow at 320px / 400% Zoom (1.4.10)",
        question: "Zoom the browser to 400% (or resize viewport to 320px wide). Does content reflow vertically without horizontal scrolling or lost controls?",
        info: `Current scrollWidth: ${data.scrollWidth}px vs viewport: ${data.innerWidth}px${data.horizontalOverflow ? " (horizontal overflow detected)" : ""}.`,
        items: [],
        allowNa: false,
        failLabel: "Fail (1.4.10) — horizontal scrolling or missing content on reflow"
      }
    ];
  }

  return [];
}

function renderGuidedLanding(host) {
  const cards = GUIDED_TESTS.map((t) => {
    const prog = getGuidedProgress(t.id);
    const ans = prog && prog.answers ? Object.values(prog.answers) : [];
    const passes = ans.filter((a) => a.outcome === "pass").length;
    const fails = ans.filter((a) => a.outcome === "fail").length;

    let statusBadge = el("span", { class: "badge r-untested", text: "Not started" });
    if (prog && prog.status === "done") {
      statusBadge = el("span", {
        class: `badge ${fails ? "r-fail" : "r-pass"}`,
        text: `Done (${passes} pass, ${fails} fail)`
      });
    } else if (ans.length) {
      statusBadge = el("span", { class: "badge impact-moderate", text: `In progress (${ans.length} answered)` });
    }

    return el("div", { class: "guided-card" },
      el("div", { class: "inspect-item-head" },
        el("strong", { text: t.title }), " ",
        statusBadge
      ),
      el("p", { class: "muted", text: t.desc }),
      el("p", { class: "inspect-item-head" },
        t.scs.map((sc) => el("span", { class: "badge neutral", text: `SC ${sc}` }))
      ),
      el("div", { class: "actions" },
        el("button", {
          type: "button",
          class: "primary",
          text: ans.length && prog.status !== "done" ? "Resume test" : prog && prog.status === "done" ? "Run again" : "Start test",
          onclick: () => startGuidedTest(t.id, !(ans.length && prog.status !== "done"))
        }),
        ans.length && prog.status !== "done"
          ? el("button", { type: "button", text: "Restart", onclick: () => startGuidedTest(t.id, true) })
          : null
      )
    );
  });

  host.append(
    el("p", { text: "Interactive step-by-step tests that highlight page elements, ask focused WCAG questions, and automatically update your Checklist and Issues." }),
    el("div", { class: "guided-grid" }, cards)
  );
}

function renderGuidedWizard(host) {
  const meta = GUIDED_TESTS.find((t) => t.id === activeGuidedId);
  const steps = buildStepsForGuided(activeGuidedId, guidedData);
  const g = ensureGuidedSession();
  const prog = g[activeGuidedId] || { answers: {}, status: "in_progress" };

  const header = el("div", { class: "actions" },
    el("button", { type: "button", text: "← All guided tests", onclick: exitGuidedTest }),
    el("button", { type: "button", text: "Refresh page data", onclick: () => startGuidedTest(activeGuidedId, false) })
  );
  host.append(el("h3", { text: meta.title }), header);

  if (guidedCursor >= steps.length) {
    prog.status = "done";
    prog.updatedAt = new Date().toISOString();
    queueSave();

    const vals = Object.values(prog.answers || {});
    const passes = vals.filter((v) => v.outcome === "pass").length;
    const fails = vals.filter((v) => v.outcome === "fail").length;
    const nas = vals.filter((v) => v.outcome === "na").length;

    host.append(
      el("div", { class: "guided-card" },
        el("h4", { text: "Guided test complete" }),
        el("p", { text: `Results: ${passes} passed, ${fails} failed, ${nas} N/A. Matching WCAG Checklist criteria have been updated.` }),
        el("div", { class: "actions" },
          el("button", { type: "button", class: "primary", text: "Done (back to Guided Tests)", onclick: exitGuidedTest }),
          el("button", { type: "button", text: "View Checklist", onclick: () => { exitGuidedTest(); showTab("tab-checklist"); } }),
          fails ? el("button", { type: "button", text: "View Issues", onclick: () => { exitGuidedTest(); showTab("tab-issues"); } }) : null
        )
      )
    );
    return;
  }

  const step = steps[guidedCursor];
  const items = step.items || [];
  if (guidedSubIdx >= items.length) guidedSubIdx = 0;
  const curItem = items[guidedSubIdx] || null;

  // Auto-highlight current item when stepping through items
  if (curItem && curItem.selector) {
    highlight([curItem.selector]);
  }

  const card = el("div", { class: "guided-card" },
    el("div", { class: "inspect-item-head" },
      el("span", { class: "badge neutral", text: `Step ${guidedCursor + 1} of ${steps.length}` }), " ",
      el("span", { class: "badge neutral", text: `SC ${step.sc}` })
    ),
    el("h4", { text: step.title }),
    el("p", { text: step.question }),
    step.info ? el("p", { class: "muted", text: step.info }) : null
  );

  // Image detail card for Images guided test
  if (step.imageRow) {
    const r = step.imageRow;
    const rev = r.selector ? aiImageReviews.get(r.selector) : null;
    const consentBox = el("div", { class: "consent", hidden: true });
    card.append(
      el("div", { class: "guided-item-box" },
        r.src ? el("img", { src: r.src, alt: "", class: "guided-img-preview" }) : null,
        el("p", {}, el("strong", { text: "Current alt: " }), r.altText),
        el("p", {}, el("strong", { text: "Long description: " }), r.longDesc ? `${r.longDesc} (${r.longDescSource})` : "None"),
        r.context ? el("p", { class: "muted", text: `Context: ${r.context}` }) : null,
        r.selector ? el("div", { class: "actions" },
          el("button", { type: "button", text: "Highlight on page", onclick: () => highlight([r.selector]) }),
          (r.src || r.tag === "svg" || r.tag === "canvas") && typeof runAiImagesReview === "function"
            ? el("button", {
                type: "button",
                text: "Ask AI (1.1.1)",
                onclick: async () => {
                  await runAiImagesReview([r], consentBox);
                  renderGuided();
                }
              })
            : null
        ) : null,
        consentBox,
        typeof renderAiReviewBox === "function" ? renderAiReviewBox(rev, r) : null
      )
    );
  } else if (curItem) {
    card.append(
      el("div", { class: "guided-item-box" },
        el("div", { class: "inspect-item-head" },
          el("strong", { text: items.length > 1 ? `Element ${guidedSubIdx + 1} of ${items.length}: ` : "" }),
          el("span", { text: curItem.label || "" })
        ),
        curItem.detail ? el("p", { class: "muted", text: curItem.detail }) : null,
        curItem.selector ? el("p", { class: "url muted" }, el("code", { text: curItem.selector })) : null,
        el("div", { class: "actions" },
          curItem.selector ? el("button", { type: "button", text: "Highlight", onclick: () => highlight([curItem.selector]) }) : null,
          items.length > 1 ? el("button", {
            type: "button",
            text: "◀ Prev element",
            onclick: () => { guidedSubIdx = (guidedSubIdx - 1 + items.length) % items.length; renderGuided(); }
          }) : null,
          items.length > 1 ? el("button", {
            type: "button",
            text: "Next element ▶",
            onclick: () => { guidedSubIdx = (guidedSubIdx + 1) % items.length; renderGuided(); }
          }) : null
        )
      )
    );
  }

  // Optional AI review button inside Headings guided test
  if (step.headingsData && typeof runAiHeadingsReview === "function") {
    const hConsent = el("div", { class: "consent", hidden: true });
    card.append(
      el("div", { class: "actions" },
        el("button", {
          type: "button",
          text: "Ask AI to review headings (1.3.1)",
          onclick: async () => {
            await runAiHeadingsReview(step.headingsData, hConsent);
            renderGuided();
          }
        })
      ),
      hConsent
    );
    if (typeof aiHeadingsReview !== "undefined" && aiHeadingsReview) {
      card.append(el("div", { class: "ai-review-box" },
        el("p", {}, el("strong", { text: `AI (${aiHeadingsReview.verdict}): ` }), aiHeadingsReview.summary)
      ));
    }
  }

  const noteInput = el("input", {
    type: "text",
    placeholder: "Optional note or defect summary (for Checklist / Issue)",
    id: "guided-step-note"
  });
  card.append(el("div", { class: "field" }, el("label", { for: "guided-step-note", text: "Notes (optional)" }), noteInput));

  const advance = (outcome) => {
    const note = noteInput.value.trim() || (outcome === "fail" ? step.failLabel : `${step.title}: ${outcome}`);
    saveGuidedAnswer(activeGuidedId, step.key, step.sc, outcome, note, curItem);
    if (outcome !== "fail") {
      guidedCursor++;
      guidedSubIdx = 0;
    }
    renderGuided();
  };

  card.append(el("div", { class: "actions" },
    el("button", { type: "button", class: "primary", text: "Pass / Yes", onclick: () => advance("pass") }),
    el("button", { type: "button", text: step.failLabel || "Fail / No", onclick: () => advance("fail") }),
    step.allowNa ? el("button", { type: "button", text: "Not applicable", onclick: () => advance("na") }) : null,
    guidedCursor > 0 ? el("button", { type: "button", text: "Back", onclick: () => { guidedCursor--; guidedSubIdx = 0; guidedLastFailure = null; renderGuided(); } }) : null,
    el("button", { type: "button", text: "Skip step", onclick: () => { guidedCursor++; guidedSubIdx = 0; guidedLastFailure = null; renderGuided(); } })
  ));

  if (guidedLastFailure) {
    card.append(
      el("div", { class: "consent" },
        el("p", { text: `Recorded Fail for SC ${guidedLastFailure.sc}. Would you like to log a bug report for it?` }),
        el("div", { class: "actions" },
          el("button", {
            type: "button",
            class: "primary",
            text: "Log issue & continue",
            onclick: () => {
              logGuidedIssue(guidedLastFailure, false);
              guidedLastFailure = null;
              guidedCursor++;
              guidedSubIdx = 0;
              renderGuided();
            }
          }),
          el("button", {
            type: "button",
            text: "Log & open Issues tab",
            onclick: () => {
              const f = guidedLastFailure;
              guidedLastFailure = null;
              logGuidedIssue(f, true);
            }
          }),
          el("button", {
            type: "button",
            text: "Continue without issue",
            onclick: () => {
              guidedLastFailure = null;
              guidedCursor++;
              guidedSubIdx = 0;
              renderGuided();
            }
          })
        )
      )
    );
  }

  host.append(card);
}

function renderGuided() {
  const host = $("#guided-host");
  if (!host) return;
  host.replaceChildren();
  if (activeGuidedId && guidedData) {
    renderGuidedWizard(host);
  } else {
    renderGuidedLanding(host);
  }
}

function initGuidedUI() {
  renderGuided();
}
