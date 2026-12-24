// Narrow window, bigger text spacing, 200% zoom, rotation, hover and flashing.
import { VIEWPORT, settle, courseFrames } from '../runtime/browser.js';

function measure() {
  const h = window.__cph;
  const clipped = [...(document.body?.querySelectorAll('*') ?? [])].filter((el) => {
    if (!el.textContent.trim() || !h.visible(el)) return false;
    const s = getComputedStyle(el);
    const hides = (v) => v === 'hidden' || v === 'clip';
    return (hides(s.overflowY) && el.scrollHeight > el.clientHeight + 4) || (hides(s.overflowX) && el.scrollWidth > el.clientWidth + 4 && s.textOverflow !== 'ellipsis');
  }).map(h.selector);
  const wide = [...(document.body?.querySelectorAll('*') ?? [])].filter((e) => h.visible(e) && e.getBoundingClientRect().right > innerWidth + 4);
  const root = document.scrollingElement;
  const pageHidesOverflow = ['hidden', 'clip'].includes(getComputedStyle(document.body).overflowX);
  return {
    clipped,
    scrolls: root.scrollWidth > innerWidth + 4,
    cut: pageHidesOverflow && wide.length > 0,
    offender: wide[0] ? h.selector(wide[0]) : 'html',
    dataOnly: wide.length > 0 && wide.every((e) => e.closest('table,pre,svg,canvas,video,iframe')),
  };
}

export async function runLayout(page) {
  const findings = [];
  const add = (criterion, status, rule, selector, frame, message) => findings.push({ criterion, status, rule, selector, frame, message });
  // Courses often live in a frame, so every frame is measured.
  const read = async () => {
    const out = [];
    for (const frame of courseFrames(page)) out.push(await frame.evaluate(measure));
    return out;
  };
  const resize = async (width, height) => { await page.setViewportSize({ width, height }); await settle(page, 200, 1200); };
  const base = await read();
  const newly = (after) => after.flatMap((m, frame) => m.clipped.filter((s) => !base[frame]?.clipped.includes(s)).slice(0, 5).map((selector) => ({ selector, frame })));

  await resize(320, 256);
  const narrow = await read();
  narrow.forEach((m, frame) => {
    if (m.scrolls || m.cut) add('1.4.10', m.dataOnly ? 'review' : 'fail', 'no-reflow', m.offender, frame, m.cut ? 'At 320 pixels wide, content is cut off' : 'At 320 pixels wide, the screen scrolls sideways');
  });
  for (const c of newly(narrow)) add('1.4.10', 'fail', 'clipped-when-narrow', c.selector, c.frame, 'Text is cut off in a 320 pixel wide window');

  // 200% zoom is the same as half the CSS viewport.
  await resize(VIEWPORT.width / 2, VIEWPORT.height / 2);
  for (const c of newly(await read())) add('1.4.4', 'fail', 'clipped-when-zoomed', c.selector, c.frame, 'Text is cut off at 200% zoom');

  await resize(720, 1280);
  for (const [index, frame] of courseFrames(page).entries()) {
    const rotate = await frame.evaluate(() => /(rotate|turn) your (device|screen|tablet|phone)|landscape (mode|orientation) (is )?(required|only)/i.test(document.body?.innerText ?? ''));
    if (rotate) add('1.3.4', 'fail', 'orientation-locked', 'html', index, 'The course refuses to work in portrait orientation');
  }
  await resize(VIEWPORT.width, VIEWPORT.height);

  const styles = [];
  for (const frame of courseFrames(page)) {
    styles.push(await frame.addStyleTag({ content: '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}' }).catch(() => null));
  }
  await settle(page, 200, 1000);
  for (const c of newly(await read())) add('1.4.12', 'fail', 'clipped-with-spacing', c.selector, c.frame, 'Text is cut off when the learner increases text spacing');
  for (const style of styles) await style?.evaluate((node) => node.remove()).catch(() => {});
  return findings;
}

/** 1.4.13: content that appears on hover must be dismissible with Escape. */
export async function runHover(page) {
  const findings = [];
  const frame = page.mainFrame();
  const triggers = await frame.evaluate(() => [...document.querySelectorAll('[aria-describedby],[data-tooltip],[data-tip],[class*=tooltip],[class*=hint]')]
    .filter((e) => window.__cph.visible(e)).slice(0, 6).map((e) => window.__cph.selector(e))).catch(() => []);
  const shown = () => frame.evaluate(() => [...document.body.querySelectorAll('*')].filter(window.__cph.visible).length).catch(() => 0);
  for (const selector of triggers) {
    const before = await shown();
    await frame.locator(selector).first().hover({ timeout: 1000 }).catch(() => {});
    await settle(page, 150, 800);
    const during = await shown();
    if (during > before) {
      await page.keyboard.press('Escape');
      await settle(page, 150, 800);
      if (await shown() >= during) findings.push({ criterion: '1.4.13', status: 'fail', rule: 'hover-stays', selector, frame: 0, message: 'Content shown on hover cannot be dismissed with Escape' });
    }
    await page.mouse.move(0, 0);
  }
  return findings;
}

/** 2.3.x: sample two seconds of the screen and count large light to dark reversals. */
export async function runFlash(page, browser) {
  const frames = [];
  const started = Date.now();
  while (Date.now() - started < 2000 && frames.length < 40) {
    frames.push({ at: Date.now() - started, data: (await page.screenshot({ type: 'jpeg', quality: 30, animations: 'allow' })).toString('base64') });
  }
  const context = await browser.browser.newContext();
  const lab = await context.newPage();
  const rate = await lab.evaluate(async (shots) => {
    const canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 12;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const grids = [];
    for (const shot of shots) {
      const img = new Image();
      img.src = `data:image/jpeg;base64,${shot.data}`;
      await img.decode();
      g.drawImage(img, 0, 0, 16, 12);
      const px = g.getImageData(0, 0, 16, 12).data;
      const grid = [];
      for (let i = 0; i < px.length; i += 4) {
        const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
        grid.push(0.2126 * lin(px[i]) + 0.7152 * lin(px[i + 1]) + 0.0722 * lin(px[i + 2]));
      }
      grids.push(grid);
    }
    let busy = 0;
    for (let cell = 0; cell < 192; cell += 1) {
      let last = grids[0]?.[cell] ?? 0;
      let direction = 0;
      let reversals = 0;
      for (const grid of grids) {
        const change = grid[cell] - last;
        if (Math.abs(change) < 0.1) continue;
        const now = Math.sign(change);
        if (direction && now !== direction) reversals += 1;
        direction = now;
        last = grid[cell];
      }
      const seconds = Math.max(1, (shots.at(-1).at - shots[0].at) / 1000);
      if (reversals / 2 / seconds > 3) busy += 1;
    }
    return busy / 192;
  }, frames).catch(() => 0);
  await context.close();
  if (rate < 0.02) return [];
  const message = 'Part of the screen flashes more than three times a second';
  return [
    ...(rate >= 0.1 ? [{ criterion: '2.3.1', status: 'fail', rule: 'flashing', selector: 'html', frame: 0, message }] : [{ criterion: '2.3.1', status: 'review', rule: 'flashing', selector: 'html', frame: 0, message }]),
    { criterion: '2.3.2', status: 'fail', rule: 'flashing', selector: 'html', frame: 0, message },
  ];
}

/** 2.3.3: with reduced motion asked for, movement should stop. */
export async function runReducedMotion(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settle(page, 200, 1000);
  let running = 0;
  for (const frame of courseFrames(page)) {
    running += await frame.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming().activeDuration ?? 0) > 200).length).catch(() => 0);
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  return running ? [{ criterion: '2.3.3', status: 'fail', rule: 'ignores-reduced-motion', selector: 'html', frame: 0, message: 'Animations keep running when the learner asks for reduced motion' }] : [];
}
