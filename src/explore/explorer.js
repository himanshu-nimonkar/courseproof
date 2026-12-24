// Plays the course like a learner: opens each launch page, then presses every control it finds,
// breadth first, until no new screen appears or a limit is reached.
// A screen is revisited by starting a fresh attempt and replaying the same presses.
import { settle, courseFrames } from '../runtime/browser.js';
import { snapshot, prepare, hash } from './snapshot.js';

const SKIP = /^(exit|close course|quit|log ?out|sign ?out|print|download|save and exit|finish and close)\b/i;
const BACKWARD = /^(back|previous|prev|‹|«|←)\b/i;

const isToggle = (c) => c.type === 'radio' || c.type === 'checkbox';
const isField = (c) => c.tag === 'textarea' || c.tag === 'select' || (c.tag === 'input' && ['', 'text', 'email', 'number', 'search'].includes(c.type));
const isInput = (c) => !!c && (isToggle(c) || isField(c));

/** What to press next on a screen. `last` is the control that led here. */
export function choosable(controls, { last } = {}) {
  const radios = new Map();
  let boxes = 0;
  const picked = [];
  for (const c of controls) {
    if (c.disabled || SKIP.test(c.label) || BACKWARD.test(c.label)) continue;
    if (/^(https?:|mailto:|tel:)/i.test(c.href ?? '')) continue; // leaves the course
    if (c.tag === 'video' || c.tag === 'audio') continue;
    if (c.tag === 'input' && ['file', 'hidden'].includes(c.type)) continue;
    // After one answer is given, move on: every combination of answers is not a new screen.
    // Text fields are still filled in page order, so a form that needs several of them can be sent.
    if (isInput(last) && isInput(c)) {
      const later = isField(last) && isField(c) && controls.indexOf(c) > controls.findIndex((o) => o.frame === last.frame && o.selector === last.selector);
      if (!later) continue;
    }
    if (c.type === 'radio') {
      const seen = radios.get(`${c.frame}:${c.group}`) ?? [];
      seen.push(c);
      radios.set(`${c.frame}:${c.group}`, seen);
      continue;
    }
    if (c.type === 'checkbox' && (boxes += 1) > 1) continue;
    picked.push(c);
  }
  for (const group of radios.values()) {
    picked.push(group[0]);
    if (group.length > 1) picked.push(group.at(-1));
  }
  // Reveal things on this screen (tabs, answers, submit) before leaving it with Next.
  const rank = (c) => (/^(next|continue|start|begin|›|»|→)/i.test(c.label) ? 2 : isToggle(c) ? 0 : 1);
  return picked.sort((a, b) => rank(a) - rank(b));
}

async function press(page, control) {
  const frame = courseFrames(page)[control.frame];
  if (!frame) return false;
  const target = frame.locator(control.selector).first();
  try {
    if (control.tag === 'select') {
      const value = await target.evaluate((el) => [...el.options].find((o, i) => i !== el.selectedIndex && !o.disabled)?.value);
      if (value === undefined) return false;
      await target.selectOption(value);
    } else if (isField(control)) {
      await target.fill(control.type === 'email' ? 'learner@example.com' : control.type === 'number' ? '1' : 'test answer');
    } else {
      await target.click({ timeout: 1500 }).catch(() => target.dispatchEvent('click', {}, { timeout: 1500 }));
    }
  } catch {
    return false;
  }
  await settle(page);
  return true;
}

/** Colors and words of answer-like elements, to see what a press changed. */
async function looks(page) {
  const out = [];
  const frames = courseFrames(page);
  for (let index = 0; index < frames.length; index += 1) {
    await prepare(frames[index]);
    const list = await frames[index].evaluate(() => {
      const h = window.__cph;
      const items = document.body?.querySelectorAll('label,li,button,input,select,textarea,[role=radio],[role=option],[class*=option],[class*=answer],[class*=choice]') ?? [];
      return [...items].filter(h.visible).slice(0, 200).map((el) => {
        const s = getComputedStyle(el);
        return {
          selector: h.selector(el),
          text: h.textOf(el),
          extra: [...el.querySelectorAll('img,svg')].length + (getComputedStyle(el, '::after').content ?? '') + (getComputedStyle(el, '::before').content ?? '')
            + (el.getAttribute('aria-label') ?? '') + (el.getAttribute('aria-invalid') ?? '')
            + (el.getAttribute('aria-pressed') ?? '') + (el.getAttribute('aria-selected') ?? '') + (el.getAttribute('aria-checked') ?? ''),
          color: `${s.color}|${s.backgroundColor}|${s.borderTopColor}`,
        };
      });
    }).catch(() => []);
    for (const item of list) out.push({ ...item, frame: index });
  }
  return out;
}

/** Start recording newly shown text and whether a screen reader would be told about it. */
async function watchMessages(page) {
  for (const frame of courseFrames(page)) {
    await frame.evaluate(() => {
      const h = window.__cph;
      const before = new Set([...(document.body?.querySelectorAll('*') ?? [])].filter(h.visible).map((e) => `${h.selector(e)}|${h.textOf(e)}`));
      const announced = (el) => !!el.closest('[aria-live]:not([aria-live=off]),[role=status],[role=alert],[role=log],output,[role=alertdialog],dialog[open],[role=dialog]');
      // Live regions must exist before the text arrives, so remember which did.
      const live = new Set(document.querySelectorAll('[aria-live],[role=status],[role=alert],[role=log],output'));
      window.__cpBefore = { before, announced, live, url: location.href };
    }).catch(() => {});
  }
}

async function newMessages(page) {
  const out = [];
  const frames = courseFrames(page);
  for (let index = 0; index < frames.length; index += 1) {
    const found = await frames[index].evaluate(() => {
      const h = window.__cph;
      const w = window.__cpBefore;
      if (!h || !w || location.href !== w.url) return [];
      const fresh = [...document.body.querySelectorAll('*')].filter((e) => h.visible(e) && h.textOf(e) && !w.before.has(`${h.selector(e)}|${h.textOf(e)}`));
      // Only the innermost changed element is the message.
      return fresh.filter((e) => !fresh.some((o) => o !== e && e.contains(o))).slice(0, 10).map((e) => {
        const region = e.closest('[aria-live],[role=status],[role=alert],[role=log],output');
        return {
          selector: h.selector(e),
          text: h.textOf(e).slice(0, 200),
          announced: w.announced(e) && (!region || w.live.has(region) || region.getAttribute('role') === 'alert'),
          focused: e.contains(document.activeElement) && document.activeElement !== document.body,
        };
      });
    }).catch(() => []);
    for (const item of found) out.push({ ...item, frame: index });
  }
  return out;
}

export async function explore({ browser, urlFor, launches, type, limits, onScreen, onTransition, log = () => {} }) {
  const screens = [];
  const known = new Set();
  const views = new Map();
  const actions = { count: 0, failed: 0 };
  const lms = [];
  let truncated = false;
  let page = null;
  let at = null;

  const readLms = async () => {
    const store = await page?.evaluate(() => window.__cpLms ?? null).catch(() => null);
    if (store) lms.push(store);
  };

  async function goTo(state) {
    if (page && at === state.id) return page;
    await readLms();
    await page?.context().close();
    page = await browser.newAttempt();
    await page.goto(urlFor(state.launch, type), { waitUntil: 'load', timeout: 20000 });
    await settle(page, 400, 4000);
    for (const step of state.path) await press(page, step);
    at = state.id;
    return page;
  }

  const addScreen = async (state, snap) => {
    state.id = snap.id;
    state.viewId = snap.viewId;
    state.title = snap.title;
    state.text = snap.text;
    state.controls = snap.controls;
    state.fresh = !views.has(snap.viewId);
    if (state.fresh) views.set(snap.viewId, views.size + 1);
    state.index = views.get(snap.viewId);
    screens.push(state);
    known.add(snap.id);
    if (state.fresh) {
      log(`screen ${state.index}: ${snap.text.slice(0, 70)}`);
      await onScreen({ page, screen: state, snap, goTo: async () => { at = null; return goTo(state); } });
      at = null; // checks resize, tab and hover, so the next press starts from a clean attempt
    }
  };

  for (const launch of launches) {
    const root = { launch, path: [], id: 'launch' };
    at = null;
    try { await goTo(root); } catch (error) { log(`could not open ${launch.href}: ${error.message}`); continue; }
    const first = await snapshot(page);
    if (known.has(first.id)) continue;
    at = first.id;
    const queue = [];
    await addScreen(root, first);
    queue.push(root);

    while (queue.length) {
      const state = queue.shift();
      for (const control of choosable(state.controls, { last: state.path.at(-1) })) {
        if (views.size >= limits.screens || actions.count >= limits.actions) { truncated = true; break; }
        actions.count += 1;
        await goTo(state);
        const before = await looks(page);
        await watchMessages(page);
        const pagesBefore = page.url();
        if (!(await press(page, control))) { actions.failed += 1; at = null; continue; }
        const after = await snapshot(page);
        await page.mouse.move(0, 0); // hover styles are not feedback
        await settle(page, 100, 600);
        const seen = await looks(page);
        await onTransition({
          from: state, control, snap: after, before, after: seen,
          messages: await newMessages(page), navigated: page.url() !== pagesBefore,
        });
        // Colors are not part of the screen id, so this page is no longer the clean starting screen.
        if (after.id === state.id) { if (JSON.stringify(seen) !== JSON.stringify(before)) at = null; continue; }
        at = after.id;
        if (!known.has(after.id)) {
          const next = { launch, path: [...state.path, control] };
          await addScreen(next, after);
          queue.push(next);
        }
      }
      if (truncated) break;
    }
    if (truncated) break;
  }
  await readLms();
  await page?.context().close();

  const calls = lms.flatMap((s) => s.calls);
  const data = Object.assign({}, ...lms.map((s) => s.data));
  return {
    screens,
    actions: actions.count,
    failedPresses: actions.failed,
    truncated,
    tracking: {
      initialized: calls.some(([fn]) => /initialize/i.test(fn)),
      elementsWritten: [...new Set(calls.filter(([fn]) => /setvalue/i.test(fn)).map(([, n]) => n))].sort(),
      statuses: [...new Set(calls.filter(([fn, n]) => /setvalue/i.test(fn) && /lesson_status|completion_status|success_status/.test(n)).map(([, , v]) => v))].sort(),
      finalData: Object.keys(data).sort(),
      callCount: calls.length,
    },
    signature: hash([...views.keys()].sort().join()),
  };
}
