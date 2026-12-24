// Scans both demo courses and scores the result against the answer key.
//   node examples/score-demo.js [off|api|files]
import { buildDemo, PLANTED } from './build-demo.js';
import { scan } from '../src/scan.js';

export function score(report, planted = PLANTED) {
  const onScreen = (f, n) => n === 0 || f.screens.some((i) => report.screens.find((s) => s.index === i)?.text.includes(`Screen ${n} of`));
  return planted.map((p) => {
    const hits = report.findings.filter((f) => p.criteria.includes(f.criterion) && onScreen(f, p.screen)
      && (p.match === '' || f.selector.includes(p.match)));
    return { ...p, result: hits.some((f) => f.status === 'fail') ? 'failed' : hits.length ? 'flagged for review' : 'missed' };
  });
}

if (process.argv[1]?.endsWith('score-demo.js')) {
  const judge = process.argv[2] ?? 'off';
  const zips = await buildDemo();
  const broken = score(await scan(zips['forklift-broken'], { judge }));
  for (const p of broken) console.log(`${p.result.padEnd(19)} ${p.criteria[0].padEnd(7)} ${p.what}`);
  const n = (result) => broken.filter((p) => p.result === result).length;
  console.log(`\nPlanted: ${broken.length}. Reported as failures: ${n('failed')}. Flagged for review: ${n('flagged for review')}. Missed: ${n('missed')}.`);
  const clean = await scan(zips['forklift-clean'], { judge });
  const alarms = clean.findings.filter((f) => f.status === 'fail');
  const aa = alarms.filter((f) => clean.criteria.find((c) => c.id === f.criterion).level !== 'AAA');
  console.log(`Clean course: ${aa.length} A/AA failures (false alarms), ${alarms.length - aa.length} AAA failures.`);
  for (const f of alarms) console.log(`  ${f.criterion} ${f.message} ${f.selector}`);
}
