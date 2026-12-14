
"use strict";

function projectReportPayload() {
  const pages = (session.project.pages || []).map((page) => ({
    page: Object.assign({}, page),
    scans: (session.scans || []).filter((scan) => auditPageKey(scan.url) === auditPageKey(page.url)),
    checklist: checklist.criteria.map((criterion) => {
      const result = page.checklistResults && page.checklistResults[criterion.id] || {};
      return { id: criterion.id, title: criterion.title, level: criterion.level, principle: criterion.principle,
        result: result.result || "untested", notes: result.notes || "", evidence: result.evidence || [] };
    }),
    findings: (session.findings || []).filter((finding) => finding && finding.page &&
      (finding.page.pageId === page.id || auditPageKey(finding.page.url) === auditPageKey(page.url))),
    issues: (session.issues || []).filter((issue) => issue &&
      (issue.pageId === page.id || auditPageKey(issue.url) === auditPageKey(page.url)))
  }));
  const findingIds = new Set(pages.flatMap((item) => item.findings.map((item) => item.id)));
  const issueIds = new Set(pages.flatMap((item) => item.issues.map((item) => item.id)));
  const scanRefs = new Set(pages.flatMap((item) => item.scans));
  return {
    tool: { name: TOOL_NAME, version: TOOL_VERSION }, standard: checklist.meta.standard || "WCAG 2.2",
    exportedAt: new Date().toISOString(), project: session.project,
    summary: { registeredPages: pages.length, scannedPages: pages.filter((p) => p.scans.length || p.page.lastScannedAt).length,
      findings: (session.findings || []).length, issues: (session.issues || []).length },
    pages,
    unassigned: {
      findings: (session.findings || []).filter((item) => !findingIds.has(item.id)),
      issues: (session.issues || []).filter((item) => !issueIds.has(item.id)),
      scans: (session.scans || []).filter((item) => !scanRefs.has(item)),
      legacyChecklistResults: session.results || {}
    }
  };
}

function projectReportFinding(f) {
  const src=f.source||{}, rule=f.rule||{}, target=f.target||{}, assess=f.assessment||{}, evidence=f.evidence||{};
  const wcag=(f.wcag||[]).map((x)=>x.id).filter(Boolean).join(", ");
  return '<article><h4>'+escapeHtml(rule.title||src.ruleId||src.testId||"Finding")+'</h4><p>Source: '+escapeHtml(src.module||"Unknown")+
    ' · Status: '+escapeHtml(assess.status||"Unknown")+' · Impact: '+escapeHtml(rule.impact||"Not specified")+'</p>'+
    (wcag?'<p>WCAG: '+escapeHtml(wcag)+'</p>':'')+(rule.description?'<p>'+escapeHtml(rule.description)+'</p>':'')+
    (target.selector?'<p>Target: <code>'+escapeHtml(target.selector)+'</code></p>':'')+
    (target.frameUrl?'<p>Frame: '+escapeHtml(target.frameUrl)+'</p>':'')+
    (target.html?'<pre>'+escapeHtml(target.html)+'</pre>':'')+(target.summary?'<p>'+escapeHtml(target.summary)+'</p>':'')+
    (assess.rationale?'<p>Assessment rationale: '+escapeHtml(assess.rationale)+'</p>':'')+
    ((evidence.notes||[]).length?'<p>Evidence notes: '+escapeHtml(evidence.notes.join("; "))+'</p>':'')+
    '<p>Finding ID: '+escapeHtml(f.id||"Not available")+'</p></article>';
}

function projectReportIssue(issue, index) {
  const shots=(issue.shots||[]).map((shot,n)=>{
    const desc=String(shot.description||"").trim(), src=shot.annotated||shot.src||"";
    return src?'<figure><img src="'+escapeHtml(src)+'" alt="'+escapeHtml(desc||("Screenshot "+(n+1)+" for issue "+(index+1)))+'">'+
      (desc?'<figcaption>'+escapeHtml(desc)+'</figcaption>':'')+'</figure>':'';
  }).join("");
  return '<article><h4>'+escapeHtml(issueTitle(issue))+'</h4><pre>'+escapeHtml(composeIssue(issue,{redact:true}).full)+'</pre>'+shots+
    '<p>Issue ID: '+escapeHtml(issue.id||"Not available")+'</p></article>';
}

function projectReportScan(scan) {
  const group=(rules,title)=>{
    const list=filteredRules(scan,rules||[]).rules;
    return '<h5>'+title+' ('+list.length+' rules)</h5>'+(list.length?sortRules(list).map((rule)=>{
      const nodes=(rule.nodes||[]).map((node)=>'<li><p><code>'+escapeHtml(selectorText(node.target))+'</code></p>'+
        (node.html?'<pre>'+escapeHtml(node.html)+'</pre>':'')+(node.summary?'<p>'+escapeHtml(node.summary)+'</p>':'')+
        (node.screenshot?'<figure><img src="'+escapeHtml(node.screenshot)+'" alt="'+escapeHtml("Screenshot of "+selectorText(node.target))+'"></figure>':'')+'</li>').join("");
      return '<section><h6>'+escapeHtml(rule.help||rule.id)+' ('+escapeHtml(rule.impact||"Review")+')</h6><p>'+escapeHtml(rule.description||"")+
        '</p><p>Rule <code>'+escapeHtml(rule.id)+'</code>; '+Number(rule.nodeCount||rule.nodes.length)+' element(s).</p><ul>'+nodes+'</ul></section>';
    }).join(""):'<p>None recorded.</p>');
  };
  return '<section><h4>'+escapeHtml(scan.title||scan.url)+'</h4><p>'+escapeHtml(scan.url)+'</p><p>Scanned '+escapeHtml(fmtTime(scan.time))+
    '; axe-core '+escapeHtml(scan.axeVersion||"not recorded")+'; frames scanned '+Number(scan.framesScanned||0)+', skipped '+Number(scan.framesSkipped||0)+'.</p>'+
    (scan.screenshot?'<figure><img src="'+escapeHtml(scan.screenshot)+'" alt="'+escapeHtml("Page screenshot for "+(scan.title||scan.url))+'"><figcaption>Page screenshot at scan time</figcaption></figure>':'')+
    group(scan.violations,"Violations")+group(scan.incomplete,"Needs review")+'</section>';
}

function buildProjectHtmlReport() {
  const data=projectReportPayload(), project=data.project||{}, name=project.name||session.siteName||"Untitled project";
  const resultLabel=(value)=>RESULT_LABELS[value]||"Untested";
  const pages=data.pages.map((item,index)=>{
    const p=item.page, counts={untested:0,pass:0,fail:0,na:0,cantTell:0};
    item.checklist.forEach((row)=>{const key=Object.prototype.hasOwnProperty.call(counts,row.result)?row.result:"untested";counts[key]++;});
    const criteria=item.checklist.map((row)=>{
      const evidence=(row.evidence||[]).map((ev,n)=>ev.dataUrl?'<figure><img src="'+escapeHtml(ev.dataUrl)+'" alt="'+escapeHtml("Checklist evidence "+(n+1)+" for "+row.id)+'"><figcaption>'+
        escapeHtml(ev.description||ev.url||"Checklist screenshot evidence")+'</figcaption></figure>':'').join("");
      return '<tr><th scope="row">'+escapeHtml(row.id+" "+row.title)+'</th><td>'+escapeHtml(row.level)+'</td><td>'+escapeHtml(resultLabel(row.result))+'</td><td>'+
        escapeHtml(row.notes)+evidence+'</td></tr>';
    }).join("");
    const scanHtml=item.scans.length?item.scans.map(projectReportScan).join(""):'<p>No automated scan is recorded.</p>';
    const findingHtml=item.findings.length?item.findings.map(projectReportFinding).join(""):'<p>No canonical findings associated with this page.</p>';
    const issueHtml=item.issues.length?item.issues.map(projectReportIssue).join(""):'<p>No issue drafts associated with this page.</p>';
    const state=p.lastScannedAt||p.status==="scanned"?"Scanned":p.status==="in-progress"?"In progress":p.status==="scan-failed"?"Scan failed":"Not started";
    return '<section class="page"><h2>'+(index+1)+'. '+escapeHtml(p.title||p.url)+'</h2><p>'+escapeHtml(p.url)+'</p><p>Scan state: '+state+
      '; last scan: '+escapeHtml(p.lastScannedAt?fmtTime(p.lastScannedAt):"Not recorded")+'</p><p>Checklist: '+counts.pass+' Pass, '+counts.fail+
      ' Fail, '+counts.na+' N/A, '+counts.cantTell+" Can't tell, "+counts.untested+' Untested.</p><h3>WCAG checklist results</h3>'+
      '<table><caption>Criterion results for this page</caption><thead><tr><th scope="col">Criterion</th><th scope="col">Level</th><th scope="col">Result</th><th scope="col">Notes and evidence</th></tr></thead><tbody>'+
      criteria+'</tbody></table><h3>Automated scan results</h3>'+scanHtml+'<h3>Canonical findings ('+item.findings.length+')</h3>'+findingHtml+
      '<h3>Issue drafts ('+item.issues.length+')</h3>'+issueHtml+'</section>';
  }).join("");
  const un=data.unassigned, legacy=Object.entries(un.legacyChecklistResults||{});
  const legacyHtml=legacy.length?'<p>'+legacy.length+' legacy session-level checklist result(s) are preserved separately because their original page attribution is unknown.</p><ul>'+
    legacy.map(([id,r])=>'<li>'+escapeHtml(id)+': '+escapeHtml(resultLabel(r&&r.result||"untested"))+(r&&r.notes?' — '+escapeHtml(r.notes):'')+'</li>').join("")+'</ul>':'<p>No legacy session-level checklist results.</p>';
  const inventory=data.pages.map((item)=>'<tr><th scope="row">'+escapeHtml(item.page.title||item.page.url)+'</th><td>'+escapeHtml(item.page.url)+'</td><td>'+
    (item.scans.length?"Scanned":escapeHtml(item.page.status||"Not started"))+'</td><td>'+item.findings.length+'</td><td>'+item.issues.length+'</td></tr>').join("")||
    '<tr><td colspan="5">No pages registered.</td></tr>';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Project accessibility report: '+escapeHtml(name)+'</title><style>'+
    'body{font:16px/1.5 system-ui,sans-serif;max-width:72rem;margin:auto;padding:1rem;color:#171717;background:#fff}table{border-collapse:collapse;width:100%;margin:1rem 0}th,td{border:1px solid #777;padding:.4rem;text-align:left;vertical-align:top}caption{text-align:left;font-weight:bold}img{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eee;padding:.5rem}.page{border-top:2px solid #777;margin-top:2rem;padding-top:.7rem}article,section section{border-top:1px solid #aaa;margin-top:1rem;padding-top:.5rem}p{overflow-wrap:anywhere}@media print{body{max-width:none;padding:0}.page{break-before:page}article{break-inside:avoid}}</style></head><body><main>'+
    '<h1>Project accessibility report: '+escapeHtml(name)+'</h1><p>Standard: '+escapeHtml(data.standard)+'. Exported: '+escapeHtml(fmtTime(data.exportedAt))+
    '. Created with '+escapeHtml(TOOL_NAME)+' '+escapeHtml(TOOL_VERSION)+'.</p><p>This report consolidates recorded evidence; it is not a declaration of WCAG conformance. No global compliance percentage is calculated.</p>'+
    '<h2>Project summary</h2><p>Registered pages: '+data.summary.registeredPages+'. Pages with scans: '+data.summary.scannedPages+
    '. Canonical finding occurrences: '+data.summary.findings+'. Issue drafts: '+data.summary.issues+'.</p><h2>Page inventory</h2><table><caption>Registered pages</caption><thead><tr><th scope="col">Page</th><th scope="col">URL</th><th scope="col">Scan state</th><th scope="col">Findings</th><th scope="col">Issues</th></tr></thead><tbody>'+
    inventory+'</tbody></table>'+(pages||'<p>No registered pages.</p>')+'<section class="page"><h2>Unassigned and legacy records</h2><p>These records are not attributed to a page because a reliable association is unavailable.</p>'+
    '<h3>Unassigned findings ('+un.findings.length+')</h3>'+(un.findings.map(projectReportFinding).join("")||'<p>None.</p>')+
    '<h3>Unassigned issues ('+un.issues.length+')</h3>'+(un.issues.map(projectReportIssue).join("")||'<p>None.</p>')+
    '<h3>Scans without registered pages ('+un.scans.length+')</h3>'+(un.scans.map(projectReportScan).join("")||'<p>None.</p>')+
    '<h3>Legacy session checklist results</h3>'+legacyHtml+'</section><section class="page"><h2>Coverage and limitations</h2><ul><li>Only registered pages are treated as project pages.</li><li>Legacy checklist results are separate because their original page attribution is unknown.</li><li>Automated results cover recorded scans and accessible frames only; skipped frames are noted where available.</li><li>Canonical findings are occurrence-level records, not conformance decisions.</li><li>Issue drafts are tester-authored records, not proof of remediation.</li><li>Untested criteria remain labelled; no recorded finding does not establish conformance.</li></ul></section></main></body></html>';
}

function exportProjectHtml() {
  download('a11y-smart-project-report-'+slug(session.project&&session.project.name||session.siteName)+'-'+new Date().toISOString().slice(0,10)+'.html',"text/html",buildProjectHtmlReport());
  announce("Consolidated project HTML report exported.");
}
function exportProjectJson() {
  download('a11y-smart-project-'+slug(session.project&&session.project.name||session.siteName)+'-'+new Date().toISOString().slice(0,10)+'.json',"application/json",JSON.stringify(projectReportPayload(),null,2));
  announce("Consolidated project JSON exported.");
}
