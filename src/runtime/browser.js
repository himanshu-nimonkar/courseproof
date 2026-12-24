// One sandboxed browser for the whole scan. Each attempt at the course gets a fresh context.
import { chromium } from 'playwright';
import { installRuntime } from './inpage.js';
import { installHelpers } from '../explore/snapshot.js';

export const VIEWPORT = { width: 1280, height: 720 };

export async function openBrowser({ origin, allowNetwork = false }) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  const blocked = new Set();
  const dialogs = [];

  async function newAttempt() {
    const context = await browser.newContext({
      viewport: VIEWPORT, serviceWorkers: 'block', acceptDownloads: false, reducedMotion: 'no-preference',
    });
    if (!allowNetwork) {
      // Third-party course code never reaches the network unless the caller opts in.
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (url.startsWith(origin) || /^(data|blob|about):/.test(url)) return route.continue();
        blocked.add(url.slice(0, 200));
        return route.abort();
      });
      await context.routeWebSocket('**/*', (ws) => { blocked.add(ws.url().slice(0, 200)); ws.close(); });
    }
    await context.addInitScript(installRuntime);
    await context.addInitScript(installHelpers);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('dialog', (dialog) => { dialogs.push({ type: dialog.type(), message: dialog.message().slice(0, 200) }); dialog.dismiss().catch(() => {}); });
    context.on('page', (popup) => { if (popup !== page) popup.close().catch(() => {}); });
    return page;
  }

  return { browser, blocked, dialogs, newAttempt, close: () => browser.close() };
}

/** Wait until the page stops changing: no DOM mutations for `quiet` ms, at most `max` ms. */
export async function settle(page, quiet = 250, max = 2000) {
  await page.waitForLoadState('load', { timeout: max }).catch(() => {});
  await page.evaluate(({ quiet: q, max: m }) => new Promise((resolve) => {
    let timer;
    const done = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(limit); resolve(); };
    const limit = setTimeout(done, m);
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, q); });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    timer = setTimeout(done, q);
  }), { quiet, max }).catch(() => {});
}

/** Frames that belong to the course and can be inspected. */
export function courseFrames(page) {
  return page.frames().filter((f) => !f.isDetached() && (f === page.mainFrame() || f.url() !== 'about:blank'));
}
