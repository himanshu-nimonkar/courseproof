// A two screen course, end to end: scan, fix, rescan, and check the report with the same tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { scan } from '../src/scan.js';
import { applyFixes, compare, proposalsFrom } from '../src/fix/fix.js';
import { loadPackage } from '../src/package/load.js';
import { renderHtml } from '../src/report/html.js';
import { serveCourse } from '../src/runtime/server.js';
import { openBrowser, settle } from '../src/runtime/browser.js';

const MANIFEST = `<manifest><organizations default="o"><organization identifier="o"><title>Tiny</title><item identifierref="r"/></organization></organizations>
<resources><resource identifier="r" href="index.html"><file href="index.html"/></resource></resources></manifest>`;
const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<p style="color:#bbb">You are at the start of this short lesson.</p>
<div id="go" style="cursor:pointer">Next</div>
<script>
  var API = window.parent.API;
  API.LMSInitialize('');
  document.getElementById('go').onclick = function () {
    document.body.innerHTML = '<p>The end of the lesson.</p>';
    API.LMSSetValue('cmi.core.lesson_status', 'completed');
  };
</script></body></html>`;

test('scan, fix and rescan a small course, and the report passes its own checks', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cp-e2e-'));
  const input = path.join(dir, 'tiny.zip');
  await writeFile(input, zipSync({ 'imsmanifest.xml': strToU8(MANIFEST), 'index.html': strToU8(PAGE) }));

  const before = await scan(input);
  assert.equal(before.coverage.screens, 2);
  assert.deepEqual(before.coverage.checkErrors, []);
  assert.deepEqual(before.tracking.statuses, ['completed']);
  const failing = (report) => new Set(report.findings.filter((f) => f.status === 'fail').map((f) => f.criterion));
  for (const id of ['1.4.3', '2.1.1', '2.4.2', '3.1.1', '4.1.2']) assert.ok(failing(before).has(id), `expected ${id}`);

  const fixedZip = path.join(dir, 'fixed.zip');
  await applyFixes(input, fixedZip, before);
  const after = await scan(fixedZip);
  const proof = compare(before, after);
  assert.deepEqual([...failing(after)].filter((id) => !['1.4.6', '2.5.5'].includes(id)), []); // fixes aim at AA, not AAA
  assert.equal(proof.introduced.filter((f) => f.criterion !== '2.5.5').length, 0);
  assert.ok(proof.tracking.same);

  const page = path.join(dir, 'report-course');
  await (await import('node:fs/promises')).mkdir(page);
  await writeFile(path.join(page, 'index.html'), renderHtml(after, { comparison: proof }));
  const ofReport = await scan(page, { maxActions: 1 });
  const problems = ofReport.findings.filter((f) => f.status === 'fail' && ofReport.criteria.find((c) => c.id === f.criterion).level !== 'AAA');
  assert.deepEqual(problems.map((f) => `${f.criterion} ${f.rule} ${f.selector}`), []);
});

test('a SCORM 2004 course that runs inside a frame is checked inside the frame', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cp-frame-'));
  const input = path.join(dir, 'framed.zip');
  const manifest = MANIFEST.replace('<organizations', '<metadata><schemaversion>2004 4th Edition</schemaversion></metadata><organizations');
  await writeFile(input, zipSync({
    'imsmanifest.xml': strToU8(manifest),
    'index.html': strToU8('<!doctype html><html lang="en"><head><title>Frame</title></head><body><iframe title="Lesson" src="lesson.html" style="width:100%;height:600px;border:0"></iframe></body></html>'),
    'lesson.html': strToU8(`<!doctype html><html lang="en"><head><title>Lesson</title><style>button:focus{outline:none}</style></head><body>
      <div style="width:900px">A block that is wider than a phone screen, inside the lesson frame.</div>
      <button id="done">Finish</button>
      <script>var w = window; while (!w.API_1484_11) w = w.parent; var api = w.API_1484_11; api.Initialize('');
      document.getElementById('done').onclick = function () { api.SetValue('cmi.completion_status', 'completed'); };</script></body></html>`),
  }));
  const report = await scan(input);
  assert.equal(report.package.type, 'scorm2004');
  assert.deepEqual(report.coverage.checkErrors, []);
  assert.deepEqual(report.tracking.statuses, ['completed']);
  const inFrame = report.findings.filter((f) => f.status === 'fail' && f.frame === 1).map((f) => f.criterion);
  for (const id of ['1.4.10', '2.4.7']) assert.ok(inFrame.includes(id), `expected ${id} inside the frame, got ${inFrame}`);
});

// The two ways published sample courses look for the LMS. Both failed against a stand-in kept only in the course window.
test('a course finds the LMS when it overwrites API or only looks outside its own window', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cp-lms-'));
  await writeFile(path.join(dir, 'scorm12.html'), `<!doctype html><script>var API = null;
    function find(w) { while (w.API == null && w.parent != null && w.parent != w) w = w.parent; return w.API; }
    API = find(window); if (API == null && window.opener != null) API = find(window.opener);
    API.LMSInitialize('');</script>`);
  await writeFile(path.join(dir, 'scorm2004.html'), `<!doctype html><script>var API = null;
    function scan(w) { while (w.API_1484_11 == null && w.parent != null && w.parent != w) w = w.parent; return w.API_1484_11; }
    if (window.parent != null && window.parent != window) API = scan(window.parent);
    if (API == null && window.opener != null) API = scan(window.opener);
    API.Initialize('');</script>`);
  const server = await serveCourse(dir);
  const browser = await openBrowser({ origin: server.origin });
  try {
    for (const [file, call] of [['scorm12.html', 'LMSInitialize'], ['scorm2004.html', 'Initialize']]) {
      const page = await browser.newAttempt();
      await page.goto(server.urlFor({ href: file, query: '' }, 'html'));
      await settle(page);
      assert.deepEqual(await page.evaluate(() => window.__cpLms.calls.map((c) => c[0])), [call], file);
      await page.context().close();
    }
    assert.deepEqual(browser.dialogs, []);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('an approved description stays with its picture when pages reuse one element', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cp-pics-'));
  const input = path.join(dir, 'pictures.zip');
  const gif = Buffer.from('R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=', 'base64');
  await writeFile(input, zipSync({
    'imsmanifest.xml': strToU8(MANIFEST), 'one.gif': gif, 'two.gif': gif,
    'index.html': strToU8(`<!doctype html><html lang="en"><head><title>Pictures</title></head><body><p>Look.</p>
      <img id="pic" src="one.gif" alt="IMG_1" width="50" height="50"><button id="next">Next</button>
      <script>document.getElementById('next').onclick = function () { var p = document.getElementById('pic'); p.src = 'two.gif'; p.alt = 'IMG_2'; };</script></body></html>`),
  }));
  const before = await scan(input);
  const proposals = proposalsFrom(before).filter((p) => p.kind === 'alt');
  assert.deepEqual(proposals.map((p) => p.src).sort(), ['/one.gif', '/two.gif']);
  const fixedZip = path.join(dir, 'fixed.zip');
  const approved = proposals.filter((p) => p.src === '/one.gif').map((p) => ({ ...p, approved: true, text: 'A golf tee' }));
  await applyFixes(input, fixedZip, before, { approved });

  const pack = await loadPackage(fixedZip);
  const server = await serveCourse(pack.dir);
  const browser = await openBrowser({ origin: server.origin });
  try {
    const page = await browser.newAttempt();
    await page.goto(server.urlFor(pack.launches[0], pack.type));
    await settle(page);
    assert.equal(await page.getAttribute('#pic', 'alt'), 'A golf tee');
    await page.click('#next');
    await settle(page);
    assert.equal(await page.getAttribute('#pic', 'alt'), 'IMG_2');
  } finally {
    await browser.close();
    await server.close();
  }
  const proof = compare(before, await scan(fixedZip));
  assert.deepEqual(proof.fixed.filter((f) => f.criterion === '1.1.1').map((f) => f.key), ['/one.gif']);
  assert.deepEqual(proof.remaining.filter((f) => f.criterion === '1.1.1').map((f) => f.key), ['/two.gif']);
});
