"use strict";
/* AI provider helpers: two request formats cover every provider.
   - "openai": OpenAI-compatible chat completions (OpenAI, Gemini compatibility endpoint, DeepSeek, AICredits.in, custom)
   - "anthropic": Claude Messages API */

const AI_PROVIDERS = {
  anthropic: { name: "Claude (Anthropic)", kind: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-5-5", vision: true },
  openai: { name: "ChatGPT (OpenAI)", kind: "openai", baseUrl: "https://api.openai.com/v1", model: "", vision: true },
  gemini: { name: "Google Gemini", kind: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "", vision: true },
  deepseek: { name: "DeepSeek", kind: "openai", baseUrl: "https://api.deepseek.com", model: "", vision: false },
  aicredits: { name: "AICredits.in", kind: "openai", baseUrl: "https://api.aicredits.in/v1", model: "", vision: true },
  custom: { name: "Custom (OpenAI-compatible)", kind: "openai", baseUrl: "", model: "", vision: false }
};

function dataUrlParts(url) {
  const m = /^data:([^;]+);base64,(.*)$/.exec(url || "");
  return m ? { mime: m[1], data: m[2] } : null;
}

function errorMessageFrom(data, raw) {
  let msg = data && (data.error && (data.error.message || data.error) || data.message);
  if (!msg) msg = String(raw || "").slice(0, 200);
  return typeof msg === "string" ? msg : JSON.stringify(msg);
}

async function aiRequest(cfg, system, userText, images) {
  images = images || [];
  if (!cfg.apiKey) throw new Error("Add an API key in Settings.");
  if (!cfg.model) throw new Error("Choose a model in Settings.");
  if (!cfg.baseUrl) throw new Error("Add the provider's base URL in Settings.");
  const base = cfg.baseUrl.replace(/\/+$/, "");
  let url, headers, body;
  if (cfg.kind === "anthropic") {
    url = base + "/v1/messages";
    headers = {
      "content-type": "application/json",
      "x-api-key": cfg.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    };
    const content = [];
    images.forEach((img) => {
      const p = dataUrlParts(img);
      if (p) content.push({ type: "image", source: { type: "base64", media_type: p.mime, data: p.data } });
    });
    content.push({ type: "text", text: userText });
    body = { model: cfg.model, max_tokens: 4096, system, messages: [{ role: "user", content }] };
  } else {
    url = base + "/chat/completions";
    headers = { "content-type": "application/json", authorization: "Bearer " + cfg.apiKey };
    let userContent = userText;
    if (images.length) {
      userContent = [{ type: "text", text: userText }];
      images.forEach((img) => userContent.push({ type: "image_url", image_url: { url: img } }));
    }
    body = { model: cfg.model, messages: [{ role: "system", content: system }, { role: "user", content: userContent }] };
  }
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { data = null; }
  if (!res.ok) throw new Error(`${res.status}: ${errorMessageFrom(data, raw)}`.slice(0, 300));
  if (!data) throw new Error("The provider returned a reply that is not JSON.");
  if (cfg.kind === "anthropic") return (data.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  if (!msg) throw new Error("The provider returned no message.");
  return typeof msg.content === "string" ? msg.content : (msg.content || []).map((p) => p.text || "").join("");
}

async function aiListModels(cfg) {
  if (!cfg.apiKey) throw new Error("Add an API key first.");
  const base = (cfg.baseUrl || "").replace(/\/+$/, "");
  let url, headers;
  if (cfg.kind === "anthropic") {
    url = base + "/v1/models?limit=100";
    headers = { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" };
  } else {
    url = base + "/models";
    headers = { authorization: "Bearer " + cfg.apiKey };
  }
  const res = await fetch(url, { headers });
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { data = null; }
  if (!res.ok) throw new Error(`${res.status}: ${errorMessageFrom(data, raw)}`.slice(0, 300));
  const list = (data && (data.data || data.models)) || [];
  return list.map((m) => String(m.id || m.name || "").replace(/^models\//, "")).filter(Boolean).sort();
}

function parseAiJson(text) {
  let t = String(text || "").trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch (e) { /* try to find the object */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* fall through */ }
  }
  throw new Error("The AI reply was not valid JSON. Try again.");
}

function buildAiPrompt(o) {
  const system = [
    "You are a senior accessibility test engineer writing defect reports for WCAG 2.2 audits.",
    "Write clear, specific, professional defect text that a developer can act on.",
    "Use only the evidence provided: the tester's description, the screenshot if present, the page details and any element information.",
    "Do not invent URLs, product names, credentials or steps that the evidence does not support. If a detail is unknown, keep the wording general.",
    "When an assistive technology is given, mention it in the steps and in what the user experiences.",
    "Return ONLY a JSON object with exactly the requested keys. Use a string for single values and an array of short strings for list fields. No markdown fences and no commentary."
  ].join(" ");

  const specs = o.fields.map((f) =>
    `- "${f.key}" (${f.label}): ${f.hint || "Write this field."} ${f.list ? "Return an array of short strings, one per item, without numbering." : "Return a string."}`
  ).concat(o.criterion ? [] : [
    `- "sc" (WCAG 2.2 Success Criterion): The most relevant WCAG 2.2 A/AA success criterion ID (for example "1.1.1", "2.4.7", "4.1.2"). Return just the number ID as a string.`
  ]).join("\n");

  const parts = [];
  parts.push(`Report format: ${o.templateName}`);
  parts.push(`Fields to write:\n${specs}`);
  if (o.criterion) {
    parts.push(`WCAG 2.2 success criterion: ${o.criterion.id} ${o.criterion.title} (Level ${o.criterion.level}).` +
      (o.criterion.failsIf ? ` A failure looks like: ${o.criterion.failsIf}` : ""));
  }
  parts.push(`Page: ${(o.page && o.page.title) || "(unknown title)"} - ${(o.page && o.page.url) || "(unknown URL)"}`);
  const ctx = Object.entries(o.context || {}).filter(([, v]) => v);
  if (ctx.length) parts.push("Test context:\n" + ctx.map(([k, v]) => `- ${k}: ${v}`).join("\n"));
  parts.push(`Tester's description of the issue: ${o.oneLiner}`);
  if (o.rule) parts.push(`Automated finding: axe-core rule "${o.rule.ruleId}" (${o.rule.help || ""}), impact ${o.rule.impact || "unknown"}.`);
  if (o.nodes && o.nodes.length) {
    parts.push("Affected elements:\n" + o.nodes.map((n, i) =>
      `${i + 1}. selector: ${n.selector}\n   html: ${String(n.html || "").slice(0, 300)}\n   axe note: ${String(n.summary || "").replace(/\s+/g, " ").slice(0, 300)}`
    ).join("\n"));
  }
  parts.push(o.imageCount ? `${o.imageCount} screenshot(s) are attached. Red boxes with numbers mark the affected elements.` : "No screenshot is attached.");
  if (o.examples && o.examples.trim()) {
    parts.push("Examples of this client's accepted bug reports. Match their tone, level of detail and structure:\n" + o.examples.trim());
  }
  parts.push("Return the JSON object now.");
  return { system, user: parts.join("\n\n") };
}

function buildAiImageReviewPrompt(o) {
  const system = [
    "You are a senior WCAG 2.2 accessibility auditor evaluating WCAG 1.1.1 (Non-text Content).",
    "For each attached image and its metadata, determine:",
    "1) role: 'informative', 'functional' (inside a link/button), 'decorative', or 'complex' (charts, diagrams, infographics needing a long description).",
    "2) altRequired: boolean (true unless purely decorative or redundant with adjacent link/button text).",
    "3) verdict: 'sufficient' (passes 1.1.1), 'needs_improvement' (vague, filename-like, redundant, or missing helpful detail), or 'fail' (missing alt when required, or alt='' on an informative/functional image, or inaccurate alt).",
    "4) reason: brief, concrete 1-sentence explanation grounded in what is visible in the image.",
    "5) suggestedAlt: concise replacement alt text (or '' if decorative).",
    "Return ONLY valid JSON: { \"results\": [ { \"index\": 1, \"role\": \"...\", \"altRequired\": true, \"verdict\": \"...\", \"reason\": \"...\", \"suggestedAlt\": \"...\" } ] }. No markdown fences."
  ].join(" ");

  const lines = o.items.map((it, idx) => {
    const parts = [
      `Image ${idx + 1}: <${it.tag || "img"}>`,
      `Current alt/name: ${it.altText || "(none)"}`,
      it.longDesc ? `Long description (${it.longDescSource || "detected"}): ${it.longDesc.slice(0, 300)}` : "Long description: none",
      it.inInteractive ? `Inside interactive control: <${it.interactiveTag || "a/button"}>` : "Inside interactive control: no",
      it.context ? `Nearby context: ${it.context.slice(0, 160)}` : ""
    ].filter(Boolean);
    return parts.join(" | ");
  });

  const user = [
    `Page: ${(o.page && o.page.title) || "(unknown)"} - ${(o.page && o.page.url) || "(unknown)"}`,
    `Evaluate these ${o.items.length} image(s) against WCAG 1.1.1 (the attached images correspond in exact order 1..${o.items.length}):`,
    lines.join("\n"),
    "Return the JSON object now."
  ].join("\n\n");

  return { system, user };
}

function buildAiHeadingsReviewPrompt(o) {
  const system = [
    "You are a senior WCAG 2.2 accessibility auditor evaluating WCAG 1.3.1 (Info and Relationships) and WCAG 2.4.6 (Headings and Labels).",
    "Review the page's semantic heading outline and any visually prominent non-heading text candidates.",
    "Identify: skipped or illogical heading levels, missing H1 or misuse of H1, empty/vague headings, and visually prominent text that likely acts as a section heading without semantic heading markup (1.3.1).",
    "Return ONLY valid JSON: { \"verdict\": \"pass\"|\"needs_review\"|\"fail\", \"summary\": \"1-2 sentence overall assessment\", \"findings\": [ { \"kind\": \"heading\"|\"visual_candidate\", \"index\": 1, \"verdict\": \"fail\"|\"warn\", \"sc\": \"1.3.1\"|\"2.4.6\", \"title\": \"short title\", \"reason\": \"why\", \"suggestion\": \"what to fix\" } ] }. No markdown fences."
  ].join(" ");

  const headingsList = (o.headings || []).length
    ? o.headings.map((h, i) => `${i + 1}. H${h.level || "?"}: "${h.text || "(empty)"}"${h.issues && h.issues.length ? ` [flags: ${h.issues.join(", ")}]` : ""}`).join("\n")
    : "(No semantic headings found on page)";

  const candidatesList = (o.visualCandidates || []).length
    ? o.visualCandidates.map((c, i) => `${i + 1}. <${c.tag} ${c.fontSize}px weight=${c.fontWeight}>: "${c.text}"`).join("\n")
    : "(None detected)";

  const user = [
    `Page: ${(o.page && o.page.title) || "(unknown)"} - ${(o.page && o.page.url) || "(unknown)"}`,
    `Semantic headings:\n${headingsList}`,
    `Visually prominent non-heading elements (candidates for missing heading markup):\n${candidatesList}`,
    "Return the JSON object now."
  ].join("\n\n");

  return { system, user };
}
