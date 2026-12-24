import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { CRITERIA, STANDARDS } from '../src/wcag/criteria.js';
import { loadPackage, unzipTo } from '../src/package/load.js';
import { serveCourse } from '../src/runtime/server.js';
import { aggregate, JUDGED } from '../src/judge/judge.js';
import { evaluate } from '../src/evaluate.js';
import { readableColor, contrast, patchHtml, compare } from '../src/fix/fix.js';
import { choosable } from '../src/explore/explorer.js';

const temp = () => mkdtemp(path.join(tmpdir(), 'cp-test-'));
async function zip(files) {
  const file = path.join(await temp(), 'pack.zip');
  await writeFile(file, zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
  return file;
}

test('all 86 WCAG 2.2 criteria are listed once, with the right count per standard', () => {
  assert.equal(CRITERIA.length, 86);
  assert.equal(new Set(CRITERIA.map((c) => c.id)).size, 86);
  const counts = Object.fromEntries(STANDARDS.map((s) => [s.key, CRITERIA.filter(s.has).length]));
  assert.deepEqual(counts, { wcag22aa: 55, ada: 49, 508: 37, wcag22aaa: 86 });
});

test('a zip entry that climbs out of the folder is refused', async () => {
  const file = await zip({ '../evil.txt': 'x' });
  await assert.rejects(unzipTo(file, await temp()), /Unsafe path/);
});

test('SCORM 1.2 and 2004 manifests give the launch page', async () => {
  const manifest = (schema) => `<manifest><metadata><schemaversion>${schema}</schemaversion></metadata>
    <organizations default="o"><organization identifier="o"><title>T</title><item identifierref="r"><title>Lesson</title></item></organization></organizations>
    <resources><resource identifier="r" href="sco/index.html"/></resources></manifest>`;
  for (const [schema, type] of [['1.2', 'scorm12'], ['2004 4th Edition', 'scorm2004']]) {
    const pack = await loadPackage(await zip({ 'imsmanifest.xml': manifest(schema), 'sco/index.html': '<p>x</p>' }));
    assert.equal(pack.type, type);
    assert.equal(pack.title, 'T');
    assert.equal(pack.launches[0].href, 'sco/index.html');
  }
});

test('AICC packages launch the file named in the .au table', async () => {
  const pack = await loadPackage(await zip({ 'course.au': '"system_id","file_name","web_launch"\n"A1","start.html","x=1"\n', 'start.html': '<p>x</p>' }));
  assert.equal(pack.type, 'aicc');
  assert.deepEqual(pack.launches[0], { title: 'A1', href: 'start.html', query: '?x=1' });
});

test('the course server does not serve files outside the package', async () => {
  const dir = await temp();
  await writeFile(path.join(dir, 'index.html'), 'ok');
  const server = await serveCourse(dir);
  assert.equal((await fetch(`${server.origin}/index.html`)).status, 200);
  assert.equal((await fetch(`${server.origin}/..%2f..%2fetc%2fpasswd`)).status, 404);
  await server.close();
});

const verdict = (criterion, v) => ({ criterion, verdict: v, selector: '#a', reason: 'r', suggestion: '' });

test('the judge fails a criterion only when every sample agrees', () => {
  const all = aggregate([[verdict('1.3.3', 'fail')], [verdict('1.3.3', 'fail')], [verdict('1.3.3', 'fail')]], 1);
  assert.equal(all.findings[0].status, 'fail');
  assert.equal(all.findings[0].agreement, '3/3');
  const split = aggregate([[verdict('1.3.3', 'fail')], [verdict('1.3.3', 'pass')], [verdict('1.3.3', 'pass')]], 1);
  assert.equal(split.findings[0].status, 'review');
  const passed = aggregate([[verdict('1.3.3', 'pass')], [verdict('1.3.3', 'pass')]], 1);
  assert.deepEqual(passed.passed, ['1.3.3']);
  assert.equal(passed.findings.length, 0);
});

test('nothing is called fine when it was not looked at', () => {
  const rows = evaluate({ findings: [], facts: {}, judge: { mode: 'off', judged: 0, pending: 0, errors: [], passed: new Map() }, screens: 3 });
  const status = (id) => rows.find((r) => r.id === id).status;
  for (const id of JUDGED.filter((i) => CRITERIA.find((c) => c.id === i).method === 'judge')) assert.equal(status(id), 'not-tested', id);
  assert.equal(status('1.2.2'), 'not-applicable');
  assert.equal(status('1.2.4'), 'not-applicable');
  assert.equal(status('2.5.6'), 'manual');
});

test('contrast fix reaches the ratio and stays close to the old color', () => {
  const color = readableColor('#b9b9b9', '#ffffff', 4.5);
  assert.ok(contrast(color, '#ffffff') >= 4.5);
  assert.ok(contrast(color, '#ffffff') < 5.2);
});

test('page fixes add a language and title and allow zoom again', () => {
  const html = '<html><head><meta name="viewport" content="width=device-width, user-scalable=no"></head><body>You are at the start of the lesson and this is it.</body></html>';
  const out = patchHtml(html, { title: 'Lesson', scriptHref: './f.js', cssHref: './f.css' });
  assert.match(out, /<html lang="en"/);
  assert.match(out, /<title>Lesson<\/title>/);
  assert.doesNotMatch(out, /user-scalable/);
  assert.match(out, /f\.js/);
});

test('a judge finding is not counted as fixed unless the judge looked again', () => {
  const tracking = { initialized: true, statuses: [], elementsWritten: [] };
  const finding = { criterion: '1.3.3', rule: 'judge', status: 'fail', selector: '#a', screens: [2], message: 'm' };
  const before = { findings: [finding], tracking };
  const unseen = compare(before, { findings: [], tracking, judge: { judgedScreens: [] } });
  assert.equal(unseen.fixed.length, 0);
  assert.equal(unseen.unverified.length, 1);
  assert.equal(compare(before, { findings: [], tracking, judge: { judgedScreens: [2] } }).fixed.length, 1);
});

test('a tracking check that heard nothing is not reported as unchanged', () => {
  const silent = { initialized: false, statuses: [], elementsWritten: [] };
  const heard = { initialized: true, statuses: ['completed'], elementsWritten: ['cmi.core.lesson_status'] };
  assert.equal(compare({ findings: [], tracking: silent }, { findings: [], tracking: silent }).tracking.same, null);
  assert.equal(compare({ findings: [], tracking: heard }, { findings: [], tracking: heard }).tracking.same, true);
  assert.equal(compare({ findings: [], tracking: heard }, { findings: [], tracking: silent }).tracking.same, false);
});

test('a rescan that stopped early still proves fixes on the screens it reached', () => {
  const tracking = { initialized: true, statuses: [], elementsWritten: [] };
  const finding = (n) => ({ criterion: '3.1.1', rule: 'r', status: 'fail', selector: `#s${n}`, screens: [n], message: 'm' });
  const before = { findings: [finding(1), finding(2)], tracking, screens: [{ index: 1, viewId: 'a' }, { index: 2, viewId: 'b' }] };
  const proof = compare(before, { findings: [], tracking, coverage: { truncated: true }, screens: [{ index: 1, viewId: 'a' }] });
  assert.deepEqual(proof.fixed.map((f) => f.selector), ['#s1']);
  assert.deepEqual(proof.unverified.map((f) => f.selector), ['#s2']);
});

test('quiz answers are not tried in every order, but several text fields are still filled', () => {
  const c = (selector, tag, type = '') => ({ selector, tag, type, label: '', frame: 0, group: 'g' });
  const controls = [c('#a', 'input', 'text'), c('#r', 'input', 'radio'), c('#b', 'input', 'number'), c('#send', 'button')];
  const after = (last) => choosable(controls, { last }).map((x) => x.selector).sort();
  assert.deepEqual(after(undefined), ['#a', '#b', '#r', '#send']);
  assert.deepEqual(after(controls[1]), ['#send']);
  assert.deepEqual(after(controls[0]), ['#b', '#send']);
  assert.deepEqual(after(controls[2]), ['#send']);
});

test('the API judge sends a request the API accepts and caches the agreed answer', async () => {
  const { createServer } = await import('node:http');
  const { judgeScreens } = await import('../src/judge/judge.js');
  const bodies = [];
  const mock = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    bodies.push(JSON.parse(body));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify({ verdicts: [verdict('1.3.3', 'fail')] }) }] }));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const saved = { key: process.env.ANTHROPIC_API_KEY, url: process.env.ANTHROPIC_BASE_URL };
  process.env.ANTHROPIC_API_KEY = 'test-key-for-local-mock';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${mock.address().port}`;
  const items = [{ screen: 1, viewId: 'v', png: Buffer.from('png'), facts: { title: 't', lang: 'en', text: 'Time 4:59. Press the green button.' } }];
  const workdir = await temp();
  try {
    const first = await judgeScreens(items, { mode: 'api', samples: 3, workdir });
    assert.deepEqual(first.errors, []);
    assert.equal(first.findings[0].status, 'fail');
    assert.equal(bodies.length, 3);
    for (const key of ['temperature', 'top_p', 'top_k', 'tool_choice']) assert.ok(!(key in bodies[0]), key);
    assert.equal(bodies[0].output_config.format.type, 'json_schema');
    items[0].facts.text = 'Time 4:58. Press the green button.';
    await judgeScreens(items, { mode: 'api', samples: 3, workdir });
    assert.equal(bodies.length, 3, 'a countdown must not cost three more calls');
  } finally {
    process.env.ANTHROPIC_API_KEY = saved.key ?? '';
    process.env.ANTHROPIC_BASE_URL = saved.url ?? '';
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY;
    if (saved.url === undefined) delete process.env.ANTHROPIC_BASE_URL;
    mock.close();
  }
});
