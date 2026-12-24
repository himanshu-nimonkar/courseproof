// One self-contained HTML file. It has to pass the checks this tool applies to others.
import { STATUS } from '../evaluate.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PRINCIPLES = { 1: 'Perceivable', 2: 'Operable', 3: 'Understandable', 4: 'Robust' };

const CSS = `:root{color-scheme:light}body{font:16px/1.55 system-ui,sans-serif;margin:0;color:#1a1a1a;background:#fff}
main{max-width:64rem;margin:0 auto;padding:1.5rem}h1{margin:.2rem 0}h2{margin-top:2.2rem;border-bottom:2px solid #ccc}
table{border-collapse:collapse;width:100%;margin:.8rem 0}th,td{border:1px solid #bbb;padding:.4rem .6rem;text-align:left;vertical-align:top}th{background:#eef1f5}
.s{display:inline-block;padding:0 .45rem;border-radius:4px;border:1px solid;white-space:nowrap;font-weight:600}
.fail{color:#8b1111;background:#fdecec}.review{color:#6b4300;background:#fff4d6}.no-issue{color:#14532d;background:#e6f4ea}
.not-applicable,.manual,.not-tested{color:#333;background:#f0f0f0}
details{border:1px solid #bbb;border-radius:6px;padding:.5rem .8rem;margin:.5rem 0}summary{cursor:pointer;font-weight:600;min-height:28px}
code{font-size:.85em;background:#f2f2f2;padding:0 .2rem;overflow-wrap:anywhere}img{max-width:100%;height:auto;border:1px solid #999}
.note{border-left:5px solid #1b4d89;padding:.4rem .8rem;background:#eef4fb}.scroll{overflow-x:auto}:focus-visible{outline:3px solid #b45309}`;

const badge = (status) => `<span class="s ${status}">${STATUS[status]}</span>`;

function summaryTable(report) {
  return `<div class="scroll"><table><caption>Criteria by standard</caption><thead><tr><th scope="col">Standard</th><th scope="col">Criteria</th><th scope="col">Fail</th><th scope="col">Review</th><th scope="col">No issue found</th><th scope="col">Not applicable</th><th scope="col">Manual</th><th scope="col">Not tested</th></tr></thead><tbody>
${report.summary.map((s) => `<tr><th scope="row">${esc(s.label)}</th><td>${s.total}</td><td>${s.fail}</td><td>${s.review}</td><td>${s.noIssue}</td><td>${s.notApplicable}</td><td>${s.manual}</td><td>${s.notTested}</td></tr>`).join('')}
</tbody></table></div>`;
}

function proof(comparison) {
  if (!comparison) return '';
  const rows = (list) => list.map((f) => `<li>${esc(f.criterion)}: ${esc(f.message)} <code>${esc(f.selector)}</code></li>`).join('') || '<li>None</li>';
  const t = comparison.tracking;
  return `<h2 id="proof">Fixes and proof</h2>
<p class="note">${comparison.fixed.length} of ${comparison.before} failures are gone after the automatic fixes, ${comparison.remaining.length} remain, ${comparison.unverified.length} could not be rechecked and ${comparison.introduced.length} are new. Completion tracking ${t.same === null ? '<strong>was not checked: the course never connected, so test the fixed package in your LMS before shipping it</strong>' : t.same ? 'behaves the same as before' : '<strong>changed: do not ship this package</strong>'}.</p>
<h3>Fixed (no longer found on rescan)</h3><ul>${rows(comparison.fixed)}</ul>
<h3>Not rechecked (do not count these as fixed)</h3><ul>${rows(comparison.unverified)}</ul>
<h3>New since the fixes</h3><ul>${rows(comparison.introduced)}</ul>
<h3>Still failing</h3><ul>${rows(comparison.remaining)}</ul>
<h3>Completion tracking</h3><div class="scroll"><table><thead><tr><th scope="col"></th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>
<tr><th scope="row">Connected to the LMS</th><td>${t.before.initialized ? 'Yes' : 'No'}</td><td>${t.after.initialized ? 'Yes' : 'No'}</td></tr>
<tr><th scope="row">Statuses reported</th><td>${esc(t.before.statuses.join(', ') || 'none')}</td><td>${esc(t.after.statuses.join(', ') || 'none')}</td></tr>
<tr><th scope="row">Fields written</th><td>${esc(t.before.elementsWritten.join(', ') || 'none')}</td><td>${esc(t.after.elementsWritten.join(', ') || 'none')}</td></tr></tbody></table></div>`;
}

export function renderHtml(report, { comparison, proposals } = {}) {
  const screens = new Map(report.screens.map((s) => [s.index, s]));
  const where = (f) => f.screens.filter((n) => screens.has(n)).map((n) => `<a href="#screen-${n}">screen ${n}</a>`).join(', ') || 'whole course';
  const finding = (f) => `<li>${badge(f.status)} ${esc(f.message)}<br><code>${esc(f.selector)}</code> on ${where(f)}
<br><small>Found by ${f.rule === 'judge' ? `AI judge (${esc(f.agreement)} samples said fail)` : `rule <code>${esc(f.rule)}</code>`}${f.detail ? `. ${esc(f.detail)}` : ''}</small>${f.suggestion ? `<br><small>Suggested text: ${esc(f.suggestion)}</small>` : ''}</li>`;

  const matrix = Object.entries(PRINCIPLES).map(([n, label]) => `<h3>${label}</h3>${report.criteria.filter((c) => c.id.startsWith(n)).map((c) => {
    const own = report.findings.filter((f) => f.criterion === c.id);
    return `<details${c.status === 'fail' ? ' open' : ''} id="sc-${c.id}"><summary>${c.id} ${esc(c.name)} (${c.level}) ${badge(c.status)}</summary>
${c.note ? `<p>${esc(c.note)}</p>` : ''}${own.length ? `<ul>${own.map(finding).join('')}</ul>` : ''}<p><strong>Human check:</strong> ${esc(c.manual)}</p></details>`;
  }).join('')}`).join('');

  const acr = report.criteria.filter((c) => c.level !== 'AAA').map((c) => {
    const failing = report.findings.filter((f) => f.criterion === c.id && f.status === 'fail');
    const onScreens = new Set(failing.flatMap((f) => f.screens)).size;
    const claim = c.status === 'fail' ? (onScreens >= report.screens.length ? 'Does Not Support' : 'Partially Supports')
      : c.status === 'not-applicable' ? 'Not Applicable' : 'Not Evaluated (needs a reviewer)';
    return `<tr><th scope="row">${c.id} ${esc(c.name)}</th><td>${c.level}</td><td>${claim}</td><td>${esc(failing[0]?.message ?? (c.status === 'no-issue' ? 'No issue found by automated checks. A reviewer must confirm.' : c.note || c.manual))}</td></tr>`;
  }).join('');

  const cov = report.coverage;
  const warnings = [
    cov.truncated && 'The scan stopped at its screen or press limit, so parts of the course were not seen.',
    cov.externalBlocked.length && `${cov.externalBlocked.length} outside addresses were blocked. Content hosted there was not checked (rerun with --allow-network if you trust the course).`,
    cov.failedPresses && `${cov.failedPresses} controls could not be pressed.`,
    cov.checkErrors.length && `${cov.checkErrors.length} checks errored: ${[...new Set(cov.checkErrors.map((e) => `${e.check}: ${e.error}`))].slice(0, 3).join('; ')}`,
    report.judge.pending && `Screens still waiting for the judge: ${report.judge.pending}.`,
    report.judge.errors?.length && `The judge returned errors: ${report.judge.errors[0]}`,
    !report.tracking.initialized && 'The course never connected to the stand-in LMS.',
  ].filter(Boolean);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accessibility report: ${esc(report.package.title || report.package.name)}</title><style>${CSS}</style></head><body><main>
<p>courseproof accessibility report</p><h1>${esc(report.package.title || report.package.name)}</h1>
<p>${esc(report.package.name)} (${esc(report.package.type)}), scanned ${esc(report.scannedAt.slice(0, 10))}: ${cov.screens} screens, ${cov.presses} presses, ${report.seconds} seconds. AI judge: ${report.judge.mode === 'off' ? 'off' : `${esc(report.judge.model ?? 'file bridge')}, ${report.judge.screensJudged} screens`}.</p>
<p class="note">This is not a certificate of compliance. Automated checks and an AI judge cannot confirm that a course conforms; they show failures and say what still needs a person.</p>
${warnings.length ? `<h2>Read before trusting this report</h2><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
<h2>Summary</h2>${summaryTable(report)}
${proof(comparison)}
${proposals?.length ? `<h2>Changes waiting for a person</h2><p>Edit <code>proposals.json</code>, set <code>approved</code> to true, and run the fix again with <code>--approve</code>.</p><ul>${proposals.map((p) => `<li>${esc(p.kind)} for <code>${esc(p.selector)}</code>: ${esc(p.text || '(write the text yourself)')}</li>`).join('')}</ul>` : ''}
<h2>Every criterion</h2>${matrix}
<h2>Screens visited</h2>${report.screens.map((s) => `<details id="screen-${s.index}"><summary>Screen ${s.index}: ${esc(s.text.slice(0, 80))}</summary>
<p>How to get there: ${s.path.length ? s.path.map((p) => `press <strong>${esc(p)}</strong>`).join(', then ') : 'open the course'}.</p>
${s.shot ? `<img src="data:image/jpeg;base64,${s.shot}" alt="Screenshot of screen ${s.index}: ${esc(s.text.slice(0, 120))}">` : ''}</details>`).join('')}
<h2>Draft conformance table</h2><p>A starting point for an Accessibility Conformance Report (VPAT). It never claims "Supports": only a reviewer can.</p>
<div class="scroll"><table><thead><tr><th scope="col">Criterion</th><th scope="col">Level</th><th scope="col">Draft result</th><th scope="col">Remarks</th></tr></thead><tbody>${acr}</tbody></table></div>
</main><script>document.querySelectorAll('a[href^="#screen-"]').forEach(function(a){a.addEventListener('click',function(){var d=document.querySelector(a.getAttribute('href'));if(d)d.open=true;});});</script></body></html>`;
}
