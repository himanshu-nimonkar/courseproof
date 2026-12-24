// One status for every criterion. "No issue found" is never written as "passes".
import { CRITERIA, STANDARDS } from './wcag/criteria.js';

export const STATUS = {
  fail: 'Fails',
  review: 'Needs review',
  'no-issue': 'No issue found',
  'not-applicable': 'Not applicable',
  manual: 'Manual test',
  'not-tested': 'Not tested',
};

/** Same problem on several screens is one finding with a list of screens. */
export function dedupe(findings) {
  const map = new Map();
  for (const f of findings) {
    const key = `${f.criterion}|${f.rule}|${f.frame}|${f.selector}|${f.key ?? ''}`;
    const have = map.get(key);
    if (!have) { map.set(key, { ...f, screens: [f.screen], id: key }); continue; }
    if (!have.screens.includes(f.screen)) have.screens.push(f.screen);
    if (f.status === 'fail' && have.status !== 'fail') Object.assign(have, { ...f, screens: have.screens, id: key });
  }
  return [...map.values()];
}

export function evaluate({ findings, facts, judge, screens, checkErrors = [] }) {
  return CRITERIA.map((c) => {
    const own = findings.filter((f) => f.criterion === c.id);
    const judged = judge.judged > 0 && [...judge.passed.values()].some((list) => list.includes(c.id));
    let status;
    let note = '';
    if (own.some((f) => f.status === 'fail')) status = 'fail';
    else if (own.some((f) => f.status === 'review')) status = 'review';
    else if (c.needs && !facts[c.needs]) { status = 'not-applicable'; note = `No ${c.needs === 'auth' ? 'sign-in' : c.needs} found on the ${screens} screens visited`; }
    else if (c.method === 'human') status = 'manual';
    else if (c.method === 'judge') {
      status = judged && !judge.pending && !judge.errors.length ? 'no-issue' : 'not-tested';
      if (status === 'not-tested') note = judge.mode === 'off' ? 'Needs the AI judge (--judge) or a person' : 'The AI judge did not answer every screen';
    } else status = 'no-issue';
    if (status === 'no-issue' && checkErrors.length) note = 'Some checks errored; see the run notes';
    return { ...c, status, note, findings: own.length };
  });
}

export function summarize(criteria) {
  return STANDARDS.map((s) => {
    const rows = criteria.filter(s.has);
    const count = (status) => rows.filter((r) => r.status === status).length;
    return {
      key: s.key, label: s.label, total: rows.length,
      fail: count('fail'), review: count('review'), noIssue: count('no-issue'), notApplicable: count('not-applicable'), manual: count('manual'), notTested: count('not-tested'),
    };
  });
}
