import { rm } from 'node:fs/promises';
import { loadPackage } from './package/load.js';
import { serveCourse } from './runtime/server.js';
import { openBrowser, settle, courseFrames } from './runtime/browser.js';
import { explore } from './explore/explorer.js';
import { prepare } from './explore/snapshot.js';
import { runAxe } from './checks/axe.js';
import { runDom, runCaptions } from './checks/dom.js';
import { runKeyboard } from './checks/keyboard.js';
import { runLayout, runHover, runFlash, runReducedMotion } from './checks/layout.js';
import { checkTransition, checkAcrossScreens } from './checks/behavior.js';
import { judgeScreens, screenFacts } from './judge/judge.js';
import { dedupe, evaluate, summarize } from './evaluate.js';

export async function scan(input, options = {}) {
  const { judge = 'off', samples = 3, workdir = '.courseproof', allowNetwork = false, log = () => {} } = options;
  const limits = { screens: options.maxScreens ?? 60, actions: options.maxActions ?? 400 };
  const started = Date.now();
  const remote = /^https?:\/\//i.test(input);
  const pack = remote ? { type: 'url', title: input, source: input, dir: null, launches: [{ title: '', href: input, query: '' }] } : await loadPackage(input);
  const server = await serveCourse(pack.dir ?? process.cwd() + '/.courseproof-none');
  const browser = await openBrowser({ origin: remote ? new URL(input).origin : server.origin, allowNetwork });

  const findings = [];
  const facts = { media: false, video: false, forms: false, auth: false };
  const judgeItems = [];
  const shots = new Map();
  const checkErrors = [];

  const guard = async (name, screen, fn) => {
    try { return await fn(); } catch (error) {
      checkErrors.push({ check: name, screen, error: error.message.split('\n')[0].slice(0, 200) });
      return null;
    }
  };
  const collect = (list, screen) => { for (const f of list ?? []) findings.push({ ...f, screen }); };

  async function onScreen({ page, screen, snap, goTo }) {
    const n = screen.index;
    const png = await page.screenshot({ animations: 'disabled' });
    shots.set(n, (await page.screenshot({ type: 'jpeg', quality: 55, animations: 'disabled' })).toString('base64'));
    let moving = false;
    let animated = false;
    const frames = courseFrames(page);
    for (let i = 0; i < frames.length; i += 1) {
      await prepare(frames[i]);
      const dom = await guard('dom', n, () => runDom(frames[i], i));
      if (dom) {
        collect(dom.findings, n);
        for (const key of Object.keys(facts)) facts[key] ||= dom.facts[key];
        moving ||= dom.facts.moving;
        animated ||= dom.facts.animated;
        for (const played of dom.facts.played) collect([{ criterion: '1.4.2', status: 'review', rule: 'script-audio', selector: 'html', frame: i, message: `Sound is started by script: ${played.src.split('/').pop() || played.tag}` }], n);
      }
      collect(await guard('captions', n, () => runCaptions(frames[i], i)), n);
      collect(await guard('axe', n, () => runAxe(frames[i], i)), n);
      // Courses reuse one id for a different picture on every page, so image findings are kept per picture.
      for (const f of findings.filter((x) => x.screen === n && x.frame === i && x.criterion === '1.1.1' && x.selector !== 'html')) {
        const picture = await frames[i].evaluate((selector) => {
          const el = document.querySelector(selector);
          return el ? window.__cph.pictureOf(el) : '';
        }, f.selector).catch(() => '');
        if (picture) f.key = picture;
      }
    }
    if (judge !== 'off') {
      const screenData = await guard('judge-facts', n, () => screenFacts(page.mainFrame()));
      if (screenData) {
        for (let i = 1; i < frames.length; i += 1) {
          const inner = await guard('judge-facts', n, () => screenFacts(frames[i]));
          if (inner) (screenData.frames ??= []).push(inner);
        }
        judgeItems.push({ screen: n, viewId: snap.viewId, facts: screenData, png });
      }
    }
    if (animated) collect(await guard('reduced-motion', n, () => runReducedMotion(page)), n);
    if (moving) collect(await guard('flash', n, () => runFlash(page, browser)), n);
    let fresh = await goTo();
    collect(await guard('layout', n, () => runLayout(fresh)), n);
    collect(await guard('hover', n, () => runHover(fresh)), n);
    fresh = await goTo();
    await settle(fresh);
    collect(await guard('keyboard', n, () => runKeyboard(fresh)), n);
  }

  let run;
  try {
    run = await explore({
      browser,
      urlFor: (launch, type) => server.urlFor(launch, type),
      launches: pack.launches,
      type: pack.type,
      limits,
      log,
      onScreen,
      onTransition: async (t) => { findings.push(...checkTransition({ ...t, fromText: t.from.text })); },
    });
  } finally {
    await browser.close();
    await server.close();
    if (pack.dir) await rm(pack.dir, { recursive: true, force: true });
  }
  if (!run.screens.length) throw new Error('The course did not open: no screen could be read');
  if (pack.type === 'aicc') {
    run.tracking.initialized = server.aicc.some((c) => c.command === 'getparam');
    run.tracking.statuses = [...new Set(server.aicc.map((c) => /lesson_status\s*=\s*([^\r\n]+)/i.exec(c.data)?.[1]).filter(Boolean))];
  }
  findings.push(...checkAcrossScreens(run.screens));

  const judged = await judgeScreens(judgeItems, { mode: judge, samples, workdir, log });
  for (const f of judged.findings.filter((x) => x.criterion === '1.1.1')) {
    const shownThere = judgeItems.filter((item) => item.screen === f.screen).flatMap((item) => [item.facts, ...(item.facts.frames ?? [])]);
    const image = shownThere.flatMap((facts) => facts.images).find((x) => x.selector === f.selector);
    if (image?.src) f.key = image.src;
  }
  // A unanimous "pass" from the judge settles a rule's open question on that screen. It never overrides a failure.
  const cleared = [];
  const open = findings.filter((f) => {
    const settled = f.status === 'review' && f.rule !== 'judge' && judged.passed.get(f.screen)?.includes(f.criterion) && ['1.3.1', '1.3.2', '1.3.3'].includes(f.criterion);
    if (settled) cleared.push(f);
    return !settled;
  });
  const merged = dedupe([...open, ...judged.findings]);
  const criteria = evaluate({ findings: merged, facts, judge: judged, screens: run.screens.filter((s) => s.fresh).length, checkErrors });

  return {
    tool: 'courseproof',
    scannedAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    package: { name: pack.source, type: pack.type, title: pack.title, launches: pack.launches.length },
    coverage: {
      screens: run.screens.filter((s) => s.fresh).length,
      presses: run.actions,
      failedPresses: run.failedPresses,
      truncated: run.truncated,
      externalBlocked: [...browser.blocked].slice(0, 30),
      dialogs: browser.dialogs.slice(0, 10),
      checkErrors,
      viewSignature: run.signature,
    },
    tracking: run.tracking,
    judge: { mode: judged.mode, model: judged.model, screensJudged: judged.judged, judgedScreens: judged.judgedScreens, pending: judged.pending, errors: judged.errors.slice(0, 5), samples: judged.mode === 'api' ? samples : undefined },
    summary: summarize(criteria),
    criteria,
    findings: merged,
    cleared: cleared.length,
    screens: run.screens.filter((s) => s.fresh).map((s) => ({ index: s.index, viewId: s.viewId, title: s.title, path: s.path.map((c) => c.label || c.selector), text: s.text.slice(0, 160), shot: shots.get(s.index) ?? null })),
  };
}
