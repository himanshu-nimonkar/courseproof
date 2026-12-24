// axe-core in every course frame, with each result filed under its WCAG criterion.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { byId } from '../wcag/criteria.js';

const require = createRequire(import.meta.url);
let source;
const axeSource = async () => (source ??= await readFile(require.resolve('axe-core/axe.min.js'), 'utf8'));

const TAGS = ['wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

export const criteriaFromTags = (tags) => tags
  .map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t))
  .filter(Boolean)
  .map((m) => `${m[1]}.${m[2]}.${m[3]}`)
  .filter((id) => byId.has(id));

export async function runAxe(frame, frameIndex) {
  await frame.evaluate(await axeSource());
  const results = await frame.evaluate(async (tags) => {
    const out = await window.axe.run(document, {
      runOnly: { type: 'tag', values: tags },
      iframes: false,
      resultTypes: ['violations', 'incomplete'],
    });
    const slim = (list) => list.map((r) => ({
      id: r.id,
      help: r.help,
      tags: r.tags,
      nodes: r.nodes.slice(0, 25).map((n) => ({
        selector: n.target.join(' '),
        html: n.html.slice(0, 200),
        data: n.any?.[0]?.data ?? null,
        why: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 240),
      })),
    }));
    return { violations: slim(out.violations), incomplete: slim(out.incomplete) };
  }, TAGS);

  const findings = [];
  for (const [status, list] of [['fail', results.violations], ['review', results.incomplete]]) {
    for (const rule of list) {
      for (const criterion of criteriaFromTags(rule.tags)) {
        for (const node of rule.nodes) {
          findings.push({
            criterion, rule: `axe:${rule.id}`, status, selector: node.selector, frame: frameIndex,
            message: rule.help, detail: node.why, html: node.html,
            data: rule.id.startsWith('color-contrast') && node.data
              ? { fg: node.data.fgColor, bg: node.data.bgColor, need: parseFloat(node.data.expectedContrastRatio), ratio: node.data.contrastRatio }
              : undefined,
          });
        }
      }
    }
  }
  return findings;
}
