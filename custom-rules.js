(() => {
  "use strict";
  if (window.__a11ySmartCustomRules) return;

  const UNDERSTANDING = {
    "1.1.1": "https://www.w3.org/WAI/WCAG22/Understanding/non-text-content",
    "1.3.1": "https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships",
    "1.4.2": "https://www.w3.org/WAI/WCAG22/Understanding/audio-control",
    "2.1.1": "https://www.w3.org/WAI/WCAG22/Understanding/keyboard",
    "2.2.2": "https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide",
    "2.4.4": "https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context",
    "2.4.11": "https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum",
    "2.5.3": "https://www.w3.org/WAI/WCAG22/Understanding/label-in-name",
    "2.5.8": "https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum",
    "3.3.2": "https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions"
  };

  function isOurNode(el) {
    if (!el) return false;
    return !!(el.id === "a11y-smart-inspect-root" || (el.closest && el.closest("#a11y-smart-inspect-root")));
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1 || isOurNode(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute("hidden") || cur.hasAttribute("inert")) return false;
      if (cur.tagName === "DIALOG" && !cur.open) return false;
      const p = cur.parentElement;
      if (p && p.tagName === "DETAILS" && !p.open && cur.tagName !== "SUMMARY") return false;
      const st = getComputedStyle(cur);
      if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
      if ((st.overflowX === "hidden" || st.overflowX === "clip" || st.overflowY === "hidden" || st.overflowY === "clip") && st.display !== "inline") {
        const cr = cur.getBoundingClientRect();
        if ((st.overflowY === "hidden" || st.overflowY === "clip") && cr.height <= 1.5) return false;
        if ((st.overflowX === "hidden" || st.overflowX === "clip") && cr.width <= 1.5) return false;
      }
      if (cur === document.documentElement) break;
      cur = p;
    }
    return true;
  }

  function cssSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) {
      try {
        const esc = "#" + CSS.escape(el.id);
        if (document.querySelectorAll(esc).length === 1) return esc;
      } catch (e) { /* ignore */ }
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        try {
          const esc = "#" + CSS.escape(cur.id);
          if (document.querySelectorAll(esc).length === 1) {
            parts.unshift(esc);
            break;
          }
        } catch (e) { /* ignore */ }
      }
      const parent = cur.parentElement;
      if (parent) {
        const sibs = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (sibs.length > 1) part += `:nth-of-type(${sibs.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(" > ");
  }

  function textFromIds(attrVal) {
    if (!attrVal) return "";
    return attrVal.trim().split(/\s+/).map((id) => {
      const ref = document.getElementById(id);
      return ref ? (ref.textContent || "").trim() : "";
    }).filter(Boolean).join(" ").trim();
  }

  function getAccName(el) {
    if (!el) return "";
    const lby = textFromIds(el.getAttribute("aria-labelledby"));
    if (lby) return lby;
    const al = (el.getAttribute("aria-label") || "").trim();
    if (al) return al;
    const tag = el.tagName.toLowerCase();
    if (tag === "img" || tag === "area") return (el.getAttribute("alt") || "").trim();
    if (tag === "input" || tag === "select" || tag === "textarea") {
      if (tag === "input" && ["submit", "button", "reset"].includes((el.type || "").toLowerCase())) {
        return (el.value || el.type).trim();
      }
      if (el.id) {
        try {
          const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (lbl) return (lbl.innerText || lbl.textContent || "").trim();
        } catch (e) { /* ignore */ }
      }
      const wrap = el.closest("label");
      if (wrap) {
        const clone = wrap.cloneNode(true);
        clone.querySelectorAll("input, select, textarea").forEach((c) => c.remove());
        const txt = (clone.textContent || "").trim();
        if (txt) return txt;
      }
      return (el.getAttribute("title") || "").trim();
    }
    let text = "";
    el.childNodes.forEach((n) => {
      if (n.nodeType === 3) text += n.textContent;
      else if (n.nodeType === 1 && n.getAttribute("aria-hidden") !== "true") {
        if (n.tagName.toLowerCase() === "img") text += " " + (n.getAttribute("alt") || "");
        else text += " " + (n.innerText || n.textContent || "");
      }
    });
    text = text.replace(/\s+/g, " ").trim();
    return text || (el.getAttribute("title") || "").trim();
  }

  function getVisibleLabelText(el) {
    let text = "";
    el.childNodes.forEach((n) => {
      if (n.nodeType === 3) text += n.textContent;
      else if (n.nodeType === 1 && n.getAttribute("aria-hidden") !== "true") {
        const st = getComputedStyle(n);
        if (st.display !== "none" && st.visibility !== "hidden") {
          text += " " + getVisibleLabelText(n);
        }
      }
    });
    return text.replace(/\s+/g, " ").trim();
  }

  function normLabelTokens(s) {
    return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  }

  function makeNode(el, summary) {
    return {
      target: [cssSelector(el)],
      html: (el.outerHTML || "").replace(/\s+/g, " ").slice(0, 300),
      summary: summary || ""
    };
  }

  function makeRule(id, impact, help, description, sc, nodes) {
    const scTag = sc ? "wcag" + sc.replace(/\./g, "") : "";
    return {
      id,
      source: "custom",
      impact,
      help,
      description,
      helpUrl: UNDERSTANDING[sc] || "https://www.w3.org/WAI/WCAG22/quickref/",
      tags: ["wcag22aa", scTag].filter(Boolean),
      nodeCount: nodes.length,
      nodes: nodes
    };
  }

  function axeSelectorsFor(list, ruleId) {
    const out = new Set();
    (list || []).forEach((r) => {
      if (r.id === ruleId) {
        (r.nodes || []).forEach((n) => {
          if (Array.isArray(n.target) && n.target.length === 1) out.add(n.target[0]);
        });
      }
    });
    return out;
  }

  function hasAxeRule(violations, incomplete, ruleId) {
    return (violations || []).some((r) => r.id === ruleId) || (incomplete || []).some((r) => r.id === ruleId);
  }

  window.__a11ySmartCustomRules = {
    run(opts = {}) {
      const violations = [];
      const incomplete = [];
      const axeV = opts.axeViolations || [];
      const axeI = opts.axeIncomplete || [];

      const axeLabelBad = axeSelectorsFor(axeV, "label");
      const axeLinBad = axeSelectorsFor(axeV, "label-content-name-mismatch");
      const axeTargetBad = axeSelectorsFor(axeV, "target-size");

      // 1. Suspicious / filename alt text (1.1.1)
      const BAD_ALT_RE = /(\.(png|jpe?g|gif|svg|webp|bmp|ico|avif)$|^(img|dsc|image|photo|picture|graphic|spacer|icon|logo|banner|placeholder|alt\s*text)[_\s\d-]*$|^\d+\s*[x×]\s*\d+$)/i;
      const altNodes = [];
      document.querySelectorAll("img[alt]").forEach((img) => {
        if (!isVisible(img) || img.getAttribute("aria-hidden") === "true") return;
        const alt = (img.getAttribute("alt") || "").trim();
        if (alt && BAD_ALT_RE.test(alt)) {
          altNodes.push(makeNode(img, `alt="${alt}" looks like a filename, dimension, or generic placeholder.`));
        }
      });
      if (altNodes.length) {
        incomplete.push(makeRule(
          "smart-suspicious-alt", "moderate",
          "Image alt text may be a filename or placeholder",
          "Review images whose alt attribute looks like a file path, image dimension, or non-descriptive placeholder.",
          "1.1.1", altNodes
        ));
      }

      // 2. Placeholder-only form fields (3.3.2)
      const phNodes = [];
      document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea').forEach((el) => {
        if (!isVisible(el)) return;
        const ph = (el.getAttribute("placeholder") || "").trim();
        if (!ph) return;
        const name = getAccName(el);
        const sel = cssSelector(el);
        if (!name && !axeLabelBad.has(sel)) {
          phNodes.push(makeNode(el, `Uses placeholder="${ph}" without a persistent <label>, aria-label, or aria-labelledby.`));
        }
      });
      if (phNodes.length) {
        violations.push(makeRule(
          "smart-placeholder-only", "serious",
          "Form control relies on placeholder instead of a visible label",
          "Placeholders disappear when typing and are not a substitute for persistent labels.",
          "3.3.2", phNodes
        ));
      }

      // 3. Skipped heading levels & missing H1 (1.3.1) - only if axe didn't already run best-practice rules
      const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).filter(isVisible);
      if (!hasAxeRule(axeV, axeI, "heading-order")) {
        const skipNodes = [];
        let prev = 0;
        headings.forEach((el) => {
          const tag = el.tagName.toLowerCase();
          const lvl = /^h[1-6]$/.test(tag) ? parseInt(tag[1], 10) : (parseInt(el.getAttribute("aria-level") || "", 10) || 2);
          if (prev > 0 && lvl > prev + 1) {
            skipNodes.push(makeNode(el, `Heading level skipped from H${prev} to H${lvl}.`));
          }
          prev = lvl;
        });
        if (skipNodes.length) {
          incomplete.push(makeRule(
            "smart-heading-order", "moderate",
            "Heading levels skip a rank",
            "Skipping heading ranks (e.g. H2 to H4) can confuse screen reader navigation.",
            "1.3.1", skipNodes
          ));
        }
      }
      if (!hasAxeRule(axeV, axeI, "page-has-heading-one") && headings.length > 0) {
        const hasH1 = headings.some((el) => {
          const tag = el.tagName.toLowerCase();
          const lvl = /^h[1-6]$/.test(tag) ? parseInt(tag[1], 10) : (parseInt(el.getAttribute("aria-level") || "", 10) || 0);
          return lvl === 1;
        });
        if (!hasH1 && document.body) {
          incomplete.push(makeRule(
            "smart-missing-h1", "moderate",
            "Page has headings but no visible H1",
            "Confirm whether the main page title should be marked up as an <h1>.",
            "1.3.1", [makeNode(headings[0], "First visible heading is not H1, and no H1 was found.")]
          ));
        }
      }

      // 4. Ambiguous / generic link text (2.4.4)
      const VAGUE = new Set(["click here", "here", "read more", "learn more", "more", "details", "link", "continue", "view", "see more"]);
      const vagueNodes = [];
      document.querySelectorAll('a[href], [role="link"]').forEach((el) => {
        if (!isVisible(el)) return;
        const name = getAccName(el).toLowerCase();
        if (VAGUE.has(name)) {
          vagueNodes.push(makeNode(el, `Link accessible name "${name}" may be ambiguous out of context.`));
        }
      });
      if (vagueNodes.length) {
        incomplete.push(makeRule(
          "smart-vague-link", "moderate",
          "Link text is generic or ambiguous",
          "Generic link labels like \"Click here\" or \"Read more\" should clearly describe their destination or context.",
          "2.4.4", vagueNodes
        ));
      }

      // 5. Label in Name mismatch (2.5.3)
      const linNodes = [];
      document.querySelectorAll('a[href], button, [role="button"], [role="link"]').forEach((el) => {
        if (!isVisible(el)) return;
        const rawVis = getVisibleLabelText(el);
        const rawName = getAccName(el);
        const vis = normLabelTokens(rawVis);
        const name = normLabelTokens(rawName);
        const sel = cssSelector(el);
        if (vis.length >= 2 && name && !name.includes(vis) && !axeLinBad.has(sel)) {
          linNodes.push(makeNode(el, `Visible text "${rawVis.slice(0, 40)}" is not contained in accessible name "${rawName.slice(0, 40)}".`));
        }
      });
      if (linNodes.length) {
        violations.push(makeRule(
          "smart-label-in-name", "serious",
          "Visible text does not match accessible name",
          "Voice-control users expect the accessible name of a control to contain its visible text label.",
          "2.5.3", linNodes
        ));
      }

      // 6. Target Size < 24x24 px without 24px spacing clearance (2.5.8)
      const targetSel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"]';
      const targetEls = Array.from(document.querySelectorAll(targetSel)).filter(isVisible);
      const targetRects = targetEls.map((el) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        const inlineProse = el.tagName.toLowerCase() === "a" && st.display === "inline" && !!el.closest("p, li, dd, blockquote, td");
        return { el, r, cx: r.left + r.width / 2, cy: r.top + r.height / 2, inlineProse };
      });
      const smallNodes = [];
      targetRects.forEach((item, idx) => {
        if (item.inlineProse) return;
        const w = Math.round(item.r.width), h = Math.round(item.r.height);
        if (w >= 24 && h >= 24) return;
        const sel = cssSelector(item.el);
        if (axeTargetBad.has(sel)) return;
        const tooClose = targetRects.some((other, j) => j !== idx && Math.hypot(item.cx - other.cx, item.cy - other.cy) < 24);
        if (tooClose) {
          smallNodes.push(makeNode(item.el, `Target size is ${w}×${h} CSS px (< 24×24 px) and within 24 px of an adjacent control.`));
        }
      });
      if (smallNodes.length) {
        violations.push(makeRule(
          "smart-target-size", "serious",
          "Interactive target is smaller than 24×24 CSS px",
          "Interactive controls must be at least 24×24 CSS px or have sufficient 24 px spacing clearance.",
          "2.5.8", smallNodes
        ));
      }

      // 7. Clickable non-interactive elements (2.1.1)
      const clickNodes = [];
      document.querySelectorAll("div[onclick], span[onclick], li[onclick], p[onclick], img[onclick]").forEach((el) => {
        if (!isVisible(el)) return;
        if (!el.hasAttribute("tabindex") && !el.getAttribute("role")) {
          clickNodes.push(makeNode(el, `<${el.tagName.toLowerCase()}> has an onclick handler without a button/link role or tabindex.`));
        }
      });
      if (clickNodes.length) {
        violations.push(makeRule(
          "smart-clickable-non-interactive", "serious",
          "Clickable element is not keyboard accessible",
          "Non-interactive elements with click handlers must use native <button>/<a> or provide role and keyboard focus.",
          "2.1.1", clickNodes
        ));
      }

      // 8. Auto-playing unmuted media (1.4.2 / 2.2.2)
      const mediaNodes = [];
      document.querySelectorAll("video[autoplay], audio[autoplay]").forEach((el) => {
        if (!isVisible(el) && el.tagName.toLowerCase() === "video") return;
        if (!el.muted && !el.hasAttribute("muted")) {
          mediaNodes.push(makeNode(el, "Media element autoplays without muted attribute."));
        }
      });
      if (mediaNodes.length) {
        violations.push(makeRule(
          "smart-autoplay-media", "serious",
          "Audio or video autoplays unmuted",
          "Auto-playing audio longer than 3 seconds must be paused, stopped, or muted by default.",
          "1.4.2", mediaNodes
        ));
      }

      // 9. Duplicate unnamed landmarks (1.3.1)
      const lmGroups = { navigation: [], complementary: [], region: [] };
      document.querySelectorAll('nav, aside, [role="navigation"], [role="complementary"], [role="region"]').forEach((el) => {
        if (!isVisible(el)) return;
        const role = (el.getAttribute("role") || (el.tagName === "NAV" ? "navigation" : "complementary")).toLowerCase();
        if (lmGroups[role]) lmGroups[role].push(el);
      });
      const dupLmNodes = [];
      Object.entries(lmGroups).forEach(([role, list]) => {
        if (list.length > 1) {
          list.forEach((el) => {
            if (!getAccName(el)) dupLmNodes.push(makeNode(el, `Multiple "${role}" landmarks exist without distinguishing labels.`));
          });
        }
      });
      if (dupLmNodes.length) {
        incomplete.push(makeRule(
          "smart-duplicate-landmarks", "moderate",
          "Multiple landmarks share the same role without labels",
          "When multiple landmarks of the same type exist (e.g., two <nav> elements), add unique aria-label or aria-labelledby.",
          "1.3.1", dupLmNodes
        ));
      }

      // 10. Fixed/sticky bars potentially obscuring focused controls (2.4.11)
      const fixedBars = Array.from(document.querySelectorAll("*")).filter((el) => {
        if (!isVisible(el)) return false;
        const st = getComputedStyle(el);
        if (st.position !== "fixed" && st.position !== "sticky") return false;
        const r = el.getBoundingClientRect();
        return r.height >= 24 && r.width >= window.innerWidth * 0.4;
      });
      if (fixedBars.length) {
        const obscuredNodes = [];
        targetEls.forEach((el) => {
          if (fixedBars.some((b) => b === el || b.contains(el))) return;
          const r = el.getBoundingClientRect();
          if (r.top < 0 || r.bottom > window.innerHeight) return;
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const topEl = document.elementFromPoint(cx, cy);
          if (topEl && topEl !== el && !el.contains(topEl) && !topEl.contains(el) && !isOurNode(topEl)) {
            if (fixedBars.some((b) => b === topEl || b.contains(topEl))) {
              obscuredNodes.push(makeNode(el, "Control is currently covered by a fixed/sticky bar."));
            }
          }
        });
        if (obscuredNodes.length) {
          incomplete.push(makeRule(
            "smart-focus-obscured", "moderate",
            "Interactive control may be obscured by sticky/fixed content",
            "Check with Tab key whether sticky headers/footers hide focus indicators (WCAG 2.4.11).",
            "2.4.11", obscuredNodes
          ));
        }
      }

      // 11. User-defined project rules from Settings
      (opts.userRules || []).forEach((ur, idx) => {
        if (!ur || !ur.selector) return;
        let matches = [];
        try { matches = Array.from(document.querySelectorAll(ur.selector)).filter(isVisible); } catch (e) { return; }
        const hitNodes = [];
        matches.forEach((el) => {
          if (ur.condition === "missing_attr") {
            const attr = (ur.attr || "").trim();
            if (attr && !el.getAttribute(attr)) {
              hitNodes.push(makeNode(el, `Matches "${ur.selector}" and is missing attribute "${attr}".`));
            }
          } else if (ur.condition === "missing_name") {
            if (!getAccName(el)) {
              hitNodes.push(makeNode(el, `Matches "${ur.selector}" and has no accessible name.`));
            }
          } else {
            hitNodes.push(makeNode(el, `Matches custom rule selector "${ur.selector}".`));
          }
        });
        if (hitNodes.length) {
          violations.push(makeRule(
            `smart-user-${ur.id || idx + 1}`,
            ur.impact || "moderate",
            ur.name || `Custom rule: ${ur.selector}`,
            `Project custom rule (${ur.condition || "present"} on "${ur.selector}").`,
            ur.sc || "",
            hitNodes
          ));
        }
      });

      return { violations, incomplete };
    }
  };
})();
