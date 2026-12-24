// Uses the screen with the keyboard: what can be reached, what traps, what can be seen.
import { settle, courseFrames } from '../runtime/browser.js';
import { prepare } from '../explore/snapshot.js';

const viewText = (page) => page.evaluate(() => `${location.href}|${(document.body?.innerText ?? '').replace(/\d+/g, '0')}`).catch(() => '');

async function focused(page) {
  const frames = courseFrames(page);
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const info = await frames[index].evaluate(() => {
      const h = window.__cph;
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      if (!h || !el || el === document.body || el === document.documentElement || el.localName === 'iframe') return null;
      const r = el.getBoundingClientRect();
      const points = [[0.5, 0.5], [0.15, 0.2], [0.85, 0.2], [0.15, 0.8], [0.85, 0.8]]
        .map(([x, y]) => [r.left + r.width * x, r.top + r.height * y])
        .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
      const covered = points.filter(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return hit && !(el === hit || el.contains(hit) || hit.contains(el) || [...(el.labels ?? [])].some((l) => l.contains(hit)));
      }).length;
      return { selector: h.selector(el), rect: { x: r.x, y: r.y, width: r.width, height: r.height }, covered, points: points.length, label: h.name(el).slice(0, 60) };
    }).catch(() => null);
    if (info) return { ...info, frame: index, key: `${index}:${info.selector}` };
  }
  return null;
}

// A screenshot of the element with and without focus. Identical pixels mean no focus mark at all.
async function hasFocusMark(page, item) {
  const frame = courseFrames(page)[item.frame];
  // Inside a frame the element's position is relative to the frame, so add where the frame sits.
  const offset = item.frame === 0 ? { x: 0, y: 0 } : await (await frame.frameElement()).boundingBox();
  if (!offset) return true;
  const view = page.viewportSize();
  const x = Math.max(0, offset.x + item.rect.x - 8);
  const y = Math.max(0, offset.y + item.rect.y - 8);
  const clip = { x, y, width: Math.min(view.width - x, item.rect.width + 16), height: Math.min(view.height - y, item.rect.height + 16) };
  if (clip.width < 2 || clip.height < 2) return true;
  const shot = () => page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  const on = await shot();
  await frame.evaluate((s) => document.querySelector(s)?.blur(), item.selector).catch(() => {});
  const off = await shot();
  await frame.evaluate((s) => document.querySelector(s)?.focus({ preventScroll: true }), item.selector).catch(() => {});
  return !on.equals(off);
}

export async function runKeyboard(page) {
  const findings = [];
  const add = (criterion, status, rule, item, message, extra = {}) => findings.push({
    criterion, status, rule, selector: item?.selector ?? 'html', frame: item?.frame ?? 0, message, ...extra,
  });

  let total = 0;
  for (const frame of courseFrames(page)) {
    await prepare(frame);
    total += await frame.evaluate(() => {
      const stops = [...document.querySelectorAll('*')].filter((e) => e.tabIndex >= 0 && !e.disabled && e.localName !== 'iframe' && window.__cph.visible(e));
      // A radio group is one Tab stop.
      return new Set(stops.map((e) => (e.type === 'radio' && e.name ? `radio:${e.name}` : e))).size;
    }).catch(() => 0);
  }

  const visited = new Map();
  const startView = await viewText(page);
  // Put the starting point of Tab at the top of the page, wherever the last press left it.
  await page.evaluate(() => {
    window.focus();
    const had = document.body.getAttribute('tabindex');
    document.body.tabIndex = -1;
    document.body.focus();
    if (had === null) document.body.removeAttribute('tabindex'); else document.body.setAttribute('tabindex', had);
    window.scrollTo(0, 0);
  });
  let previous = null;
  let upward = 0;
  let trapped = false;
  let shots = 0;
  const limit = Math.min(160, total * 2 + 30);
  let wrapped = false;
  let same = 0;
  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press('Tab');
    const item = await focused(page);
    if (await viewText(page) !== startView && item) {
      add('3.2.1', 'fail', 'focus-changes-screen', item, `Moving focus to "${item.label}" changes the screen`);
      break;
    }
    if (!item) { if (visited.size >= total) break; wrapped = true; previous = null; continue; }
    // Video, audio and date fields have several stops inside one element.
    if (item.key === previous?.key && (same += 1) < 15) continue;
    if (visited.has(item.key)) {
      // Back to a known element without ever leaving the page: a closed loop.
      if (previous && !wrapped && visited.size < total) {
        await page.keyboard.press('Escape');
        let free = false;
        for (let i = 0; i < visited.size + 2 && !free; i += 1) {
          await page.keyboard.press(i % 2 ? 'Tab' : 'Shift+Tab');
          const now = await focused(page);
          free = !now || !visited.has(now.key);
        }
        if (!free) { add('2.1.2', 'fail', 'keyboard-trap', item, 'Keyboard focus cannot leave this part of the screen with Tab, Shift+Tab or Escape'); trapped = true; }
      }
      break;
    }
    same = 0;
    visited.set(item.key, item);
    if (previous && item.frame === previous.frame && item.rect.y < previous.rect.y - 150) upward += 1;
    previous = item;
    if (item.points && item.covered === item.points) add('2.4.11', 'fail', 'focus-hidden', item, 'The focused control is completely covered by other content');
    else if (item.covered) add('2.4.12', 'fail', 'focus-partly-hidden', item, 'Part of the focused control is covered');
    if (shots < 30) {
      shots += 1;
      if (!(await hasFocusMark(page, item))) add('2.4.7', 'fail', 'no-focus-mark', item, `"${item.label || item.selector}" looks the same with and without keyboard focus`, { fix: { kind: 'focus-style' } });
    }
  }
  if (upward > 1) add('2.4.3', 'review', 'focus-jumps', null, 'Focus jumps back up the screen more than once');

  // Controls a mouse can use but Tab never reached.
  if (!trapped) {
    const frames = courseFrames(page);
    for (let index = 0; index < frames.length; index += 1) {
      const reached = [...visited.values()].filter((v) => v.frame === index).map((v) => v.selector);
      const missed = await frames[index].evaluate((selectors) => {
        const h = window.__cph;
        const seen = selectors.map((s) => document.querySelector(s)).filter(Boolean);
        return h.clickable().filter((c) => {
          if (c.disabled || c.getAttribute('draggable') === 'true' || c.localName === 'iframe' || c.localName === 'label') return false;
          if (seen.some((e) => e === c || c.contains(e) || e.contains(c))) return false;
          if (c.type === 'radio' && seen.some((e) => e.type === 'radio' && e.name === c.name)) return false;
          const group = c.closest('[role=tablist],[role=radiogroup],[role=listbox],[role=menu],[role=toolbar],[role=grid]');
          if (group && seen.some((e) => group.contains(e))) return false;
          if (c.closest('[inert],[aria-hidden=true]')) return false;
          return true;
        }).slice(0, 10).map((c) => ({ selector: h.selector(c), label: h.name(c).slice(0, 60), custom: !c.matches(h.NATIVE) }));
      }, reached).catch(() => []);
      for (const m of missed) {
        const item = { ...m, frame: index };
        const extra = m.custom ? { fix: { kind: 'make-button' } } : {};
        add('2.1.1', 'fail', 'unreachable', item, `"${m.label || m.selector}" works with a mouse but Tab never reaches it`, extra);
        add('2.1.3', 'fail', 'unreachable', item, `"${m.label || m.selector}" cannot be reached with the keyboard`, extra);
      }
    }
  }
  for (const frame of courseFrames(page)) {
    const positive = await frame.evaluate(() => [...document.querySelectorAll('[tabindex]')].filter((e) => e.tabIndex > 0).slice(0, 5).map((e) => window.__cph.selector(e))).catch(() => []);
    for (const selector of positive) add('2.4.3', 'fail', 'positive-tabindex', { selector, frame: 0 }, 'A positive tabindex overrides the natural focus order');
  }

  // 2.1.4: letters alone should not act.
  const global = await page.evaluate(() => (window.__cp?.globalEvents() ?? []).some((t) => t.startsWith('key'))).catch(() => false);
  if (global) {
    await page.evaluate(() => document.activeElement?.blur()).catch(() => {});
    const before = await viewText(page);
    for (const key of ['n', 'p', 's', 'm', 'h']) {
      await page.keyboard.press(key);
      await settle(page, 150, 800);
      if (await viewText(page) !== before) {
        add('2.1.4', 'fail', 'letter-shortcut', null, `Pressing "${key}" alone changes the screen; check the shortcut can be turned off or remapped`);
        break;
      }
    }
  }
  return findings;
}
