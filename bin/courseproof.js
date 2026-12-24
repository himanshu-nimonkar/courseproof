#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { scan } from '../src/scan.js';
import { renderHtml } from '../src/report/html.js';
import { applyFixes, compare, proposalsFrom } from '../src/fix/fix.js';

const HELP = `courseproof: accessibility checks for e-learning packages

  courseproof scan <package.zip | folder | url>   play the course and write a report
  courseproof fix  <package.zip | folder>         scan, apply safe fixes, rescan, prove it

Options
  --out <dir>          report folder (default: courseproof-report)
  --judge <mode>       api | files | off (default: api when ANTHROPIC_API_KEY is set, else off)
  --samples <n>        answers asked per screen in api mode (default: 3)
  --workdir <dir>      judge questions, answers and cache (default: .courseproof)
  --max-screens <n>    default 60
  --max-actions <n>    default 400
  --allow-network      let the course load outside addresses (off by default)
  --lang <code>        fix: language to set on pages that declare none
  --approve <file>     fix: apply the entries marked approved in this proposals.json
  --fail-on <std>      exit code 1 on failures: wcag22aa | ada | 508 | wcag22aaa`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'courseproof-report' }, judge: { type: 'string' }, samples: { type: 'string', default: '3' },
    workdir: { type: 'string', default: '.courseproof' }, 'max-screens': { type: 'string', default: '60' }, 'max-actions': { type: 'string', default: '400' },
    'allow-network': { type: 'boolean', default: false }, lang: { type: 'string' }, approve: { type: 'string' }, 'fail-on': { type: 'string' }, help: { type: 'boolean' },
  },
});

const [command, input] = positionals;
if (values.help || !['scan', 'fix'].includes(command) || !input) {
  console.log(HELP);
  process.exit(values.help ? 0 : 2);
}
const judge = values.judge ?? (process.env.ANTHROPIC_API_KEY ? 'api' : 'off');
if (!['api', 'files', 'off'].includes(judge)) { console.error(`Unknown --judge ${judge}`); process.exit(2); }
const count = (name) => {
  const n = Number(values[name]);
  if (!Number.isInteger(n) || n < 1) { console.error(`--${name} needs a positive whole number`); process.exit(2); }
  return n;
};
const options = {
  judge, samples: count('samples'), workdir: values.workdir, allowNetwork: values['allow-network'],
  maxScreens: count('max-screens'), maxActions: count('max-actions'), log: (m) => console.log(`  ${m}`),
};

const save = async (name, report, extra) => {
  await writeFile(path.join(values.out, `${name}.html`), renderHtml(report, extra));
  const slim = { ...report, screens: report.screens.map(({ shot, ...s }) => s), ...extra };
  await writeFile(path.join(values.out, `${name}.json`), JSON.stringify(slim, null, 1));
};

try {
  await mkdir(values.out, { recursive: true });
  console.log(`Scanning ${input}`);
  const before = await scan(input, options);
  const proposals = proposalsFrom(before);
  let final = before;

  if (command === 'scan') await save('report', before, { proposals });
  else {
    const approved = values.approve ? JSON.parse(await readFile(values.approve, 'utf8')) : [];
    const outZip = path.join(values.out, `${path.basename(input).replace(/\.zip$/i, '')}-fixed.zip`);
    const applied = await applyFixes(input, outZip, before, { approved, lang: values.lang });
    console.log(`Applied ${applied.length} fixes. Rescanning ${outZip}`);
    final = await scan(outZip, options);
    const comparison = compare(before, final);
    await save('before', before);
    await save('report', final, { comparison, proposals: proposalsFrom(final) });
    console.log(`\n${comparison.fixed.length} of ${comparison.before} failures fixed, ${comparison.remaining.length} remain, ${comparison.unverified.length} not rechecked, ${comparison.introduced.length} new.`);
    const { same } = comparison.tracking;
    console.log(same === null ? 'Completion tracking NOT CHECKED: the course never connected. Test the fixed package in your LMS before shipping it.'
      : `Completion tracking ${same ? 'unchanged' : 'CHANGED: do not ship the fixed package'}.`);
    if (same === false) process.exitCode = 1;
  }
  const open = command === 'scan' ? proposals : proposalsFrom(final);
  if (open.length) await writeFile(path.join(values.out, 'proposals.json'), JSON.stringify(open, null, 1));

  console.log('');
  for (const s of final.summary) console.log(`${s.label.padEnd(30)} ${s.fail} fail, ${s.review} review, ${s.manual + s.notTested} not decided (of ${s.total})`);
  if (final.judge.pending) console.log(`\nScreens waiting for the judge: ${final.judge.pending}. Answer the files in ${values.workdir}/requests (save as responses/<same name>.json), then run again.`);
  console.log(`\nReport: ${path.join(values.out, 'report.html')}`);
  if (values['fail-on']) {
    const standard = final.summary.find((s) => s.key === values['fail-on']);
    if (!standard) { console.error(`Unknown --fail-on ${values['fail-on']}`); process.exitCode = 2; }
    else if (standard.fail) process.exitCode = 1;
  }
} catch (error) {
  console.error(`Failed: ${error.message}`);
  process.exitCode = 2;
}
