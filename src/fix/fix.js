// Safe fixes are applied to a copy of the package. Anything that needs judgement (what a picture
// means, what a field is for) becomes a proposal that a person approves first.
// Proof is a second scan of the new package, including what it reports to the LMS.
import { readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { loadPackage, walk, zipDir, safeJoin } from '../package/load.js';

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
export const contrast = (a, b) => {
  const [x, y] = [luminance(rgb(a)), luminance(rgb(b))].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

/** The closest color to `fg` (moving toward black or white) that reaches `need` against `bg`. */
export function readableColor(fg, bg, need) {
  const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const options = [[0, 0, 0], [255, 255, 255]].map((target) => {
    for (let step = 1; step <= 100; step += 1) {
      const color = hex(rgb(fg).map((v, i) => v + (target[i] - v) * (step / 100)));
      if (contrast(color, bg) >= need + 0.05) return { color, step };
    }
    return null;
  }).filter(Boolean);
  return options.sort((a, b) => a.step - b.step)[0]?.color ?? null;
}

export function proposalsFrom(report) {
  const out = [];
  const seen = new Set();
  for (const f of report.findings) {
    let kind = null;
    if (f.criterion === '1.1.1' && f.status === 'fail' && f.selector !== 'html') kind = 'alt';
    if (f.rule === 'axe:label' || f.rule === 'axe:select-name' || f.rule === 'axe:button-name') kind = 'label';
    const id = `${f.selector}|${f.key ?? ''}`;
    if (!kind || seen.has(id)) continue;
    seen.add(id);
    const judged = report.findings.find((j) => j.rule === 'judge' && j.selector === f.selector && (j.key ?? '') === (f.key ?? '') && j.suggestion);
    out.push({ kind, selector: f.selector, ...(f.key ? { src: f.key } : {}), screens: f.screens, problem: f.message, text: judged?.suggestion ?? f.suggestion ?? '', approved: false });
  }
  return out;
}

export function plan(report, approved = []) {
  const config = { buttons: [], live: [], media: [], labelInName: [], frames: [], alt: [], label: [] };
  const css = [];
  const applied = [];
  const push = (list, value) => { if (!list.includes(value)) list.push(value); };
  for (const f of report.findings) {
    if (f.status !== 'fail') continue;
    const s = f.selector;
    let done = true;
    if (f.data && f.rule.startsWith('axe:color-contrast')) {
      const color = /^#[0-9a-f]{6}$/i.test(f.data.fg) && /^#[0-9a-f]{6}$/i.test(f.data.bg) && readableColor(f.data.fg, f.data.bg, f.data.need);
      if (color) css.push(`${s}{color:${color}!important}`); else done = false;
    } else if (f.rule === 'axe:frame-title') push(config.frames, s);
    else if (f.fix?.kind === 'make-button') push(config.buttons, s);
    else if (f.fix?.kind === 'live-region') push(config.live, s);
    else if (f.fix?.kind === 'media-controls') push(config.media, s);
    else if (f.fix?.kind === 'label-in-name') push(config.labelInName, s);
    else if (f.fix?.kind === 'focus-style') css.push(`${s}:focus,${s}:focus-visible{outline:3px solid #b45309!important;outline-offset:2px!important}`);
    else if (f.fix?.kind === 'border') css.push(`${s}{border:2px solid #555!important}`);
    else if (f.fix?.kind === 'stop-animation') css.push(`${s}{animation:none!important}`);
    else done = false;
    if (done) applied.push({ criterion: f.criterion, selector: s, rule: f.rule });
  }
  for (const p of approved.filter((x) => x.approved && x.text?.trim())) {
    if (p.kind === 'alt') config.alt.push({ selector: p.selector, src: p.src || '', text: p.text.trim() });
    if (p.kind === 'label') config.label.push({ selector: p.selector, text: p.text.trim() });
    applied.push({ criterion: p.kind === 'alt' ? '1.1.1' : '4.1.2', selector: p.selector, rule: `approved-${p.kind}` });
  }
  if (css.length) css.push('');
  return { config, css: [...new Set(css)].join('\n'), applied };
}

// Runs inside the fixed course. It repeats after every change because courses redraw their screens.
function shim(config) {
  const each = (selector, fn) => { try { document.querySelectorAll(selector).forEach(fn); } catch (e) { /* selector no longer valid */ } };
  const set = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
  const apply = () => {
    config.buttons.forEach((s) => each(s, (el) => {
      if (el.matches('button,a[href],input')) return;
      if (!el.hasAttribute('role')) set(el, 'role', 'button');
      set(el, 'tabindex', '0');
      if (el.__cpKeys) return;
      el.__cpKeys = true;
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } });
    }));
    config.live.forEach((s) => each(s, (el) => set(el, 'role', 'status')));
    config.frames.forEach((s) => each(s, (el) => { if (!el.getAttribute('title')) set(el, 'title', 'Course content'); }));
    config.media.forEach((s) => each(s, (el) => {
      if (el.__cpMedia) return;
      el.__cpMedia = true;
      el.setAttribute('controls', '');
      el.removeAttribute('autoplay');
      if (el.pause) el.pause();
      el.play = ((play) => function () { return navigator.userActivation && !navigator.userActivation.isActive ? Promise.resolve() : play.call(el); })(el.play);
    }));
    const shows = (el, src) => { try { return !src || new URL(el.getAttribute('src') || '', location.href).pathname.endsWith(src); } catch (e) { return false; } };
    config.alt.map((x) => x.selector).forEach((s) => each(s, (el) => {
      const name = el.matches('img,area,input[type=image]') ? 'alt' : 'aria-label';
      const match = config.alt.find((x) => x.selector === s && shows(el, x.src));
      if (match) {
        if (el.__cpSet === undefined) el.__cpOwn = el.getAttribute(name);
        set(el, name, match.text);
        el.__cpSet = match.text;
      } else if (el.__cpSet !== undefined && el.getAttribute(name) === el.__cpSet) {
        // The element now shows another picture: give back the course's own description.
        if (el.__cpOwn === null) el.removeAttribute(name); else el.setAttribute(name, el.__cpOwn);
        el.__cpSet = undefined;
      }
    }));
    config.label.forEach((x) => each(x.selector, (el) => {
      set(el, 'aria-label', x.text);
      // A field now known to ask for the learner's name or email also needs its autocomplete purpose.
      const purpose = /e-?mail/i.test(x.text) ? 'email' : /\b(your|full) name\b/i.test(x.text) ? 'name' : '';
      if (purpose && el.matches('input') && !el.getAttribute('autocomplete')) el.setAttribute('autocomplete', purpose);
    }));
    config.labelInName.forEach((s) => each(s, (el) => {
      const seen = (el.innerText || '').trim();
      const label = el.getAttribute('aria-label') || '';
      if (seen && !label.toLowerCase().includes(seen.toLowerCase())) set(el, 'aria-label', `${seen}: ${label}`);
    }));
  };
  const start = () => { apply(); new MutationObserver(apply).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] }); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}

const ENGLISH = /\b(the|and|you|your|is|are|to|of|in|that|this|with|for)\b/gi;

export function patchHtml(html, { lang, title, scriptHref, cssHref }) {
  let out = html;
  const words = (html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').match(/[a-z]+/gi) ?? []).length;
  const english = (html.match(ENGLISH) ?? []).length > words * 0.08;
  const language = lang || (english ? 'en' : '');
  if (language && /<html\b/i.test(out) && !/<html\b[^>]*\slang\s*=/i.test(out)) out = out.replace(/<html\b/i, `<html lang="${language}"`);
  if (title && !/<title>[^<]*\S[^<]*<\/title>/i.test(out)) {
    const tag = `<title>${title.replace(/[<>&]/g, ' ')}</title>`;
    out = /<title>\s*<\/title>/i.test(out) ? out.replace(/<title>\s*<\/title>/i, tag) : out.replace(/<head\b[^>]*>/i, (head) => `${head}${tag}`);
  }
  out = out.replace(/(<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*content\s*=\s*["'])([^"']*)(["'])/i, (_, a, content, z) =>
    a + content.split(',').filter((p) => !/user-scalable|maximum-scale/i.test(p)).join(',') + z);
  const tags = `<link rel="stylesheet" href="${cssHref}"><script src="${scriptHref}"></script>`;
  return /<\/head>/i.test(out) ? out.replace(/<\/head>/i, () => `${tags}</head>`) : `${tags}${out}`;
}

/** Writes the fixed copy of the package to `outZip`. */
export async function applyFixes(input, outZip, report, { approved = [], lang = '' } = {}) {
  const { config, css, applied } = plan(report, approved);
  const pack = await loadPackage(input);
  try {
    const script = `(${shim.toString()})(${JSON.stringify(config)});\n`;
    await writeFile(path.join(pack.dir, 'courseproof-fix.js'), script);
    await writeFile(path.join(pack.dir, 'courseproof-fix.css'), css);
    const htmlFiles = (await walk(pack.dir)).filter((f) => /\.x?html?$/i.test(f));
    for (const file of htmlFiles) {
      const full = safeJoin(pack.dir, file);
      const up = path.posix.relative(path.posix.dirname(file), '.') || '.';
      const source = await readFile(full, 'utf8');
      if (!/<(html|head|body)\b/i.test(source)) continue; // a fragment loaded into another page
      await writeFile(full, patchHtml(source, {
        lang: lang || pack.lang, title: pack.title, scriptHref: `${up}/courseproof-fix.js`, cssHref: `${up}/courseproof-fix.css`,
      }));
    }
    // Keep the manifest complete for LMSs that import only listed files.
    const manifest = path.join(pack.dir, 'imsmanifest.xml');
    const xml = await readFile(manifest, 'utf8').catch(() => null);
    if (xml) await writeFile(manifest, xml.replace(/<resource\b[^>]*[^/]>/, (tag) => `${tag}<file href="courseproof-fix.js"/><file href="courseproof-fix.css"/>`));
    await zipDir(pack.dir, outZip);
  } finally {
    await rm(pack.dir, { recursive: true, force: true });
  }
  return applied;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function compare(before, after) {
  const key = (f) => `${f.criterion}|${f.rule.replace(/^axe:/, '')}|${f.selector}|${f.key ?? ''}`;
  const failing = (r) => r.findings.filter((f) => f.status === 'fail');
  const then = new Set(failing(before).map(key));
  // axe reports enhanced contrast (7:1) only once the minimum is met, so fixing the minimum reveals it. It was failing before.
  for (const f of failing(before).filter((x) => x.criterion === '1.4.3')) then.add(key({ ...f, criterion: '1.4.6', rule: 'axe:color-contrast-enhanced' }));
  const now = new Set(failing(after).map(key));
  const t = before.tracking;
  const u = after.tracking;
  // A judge finding only counts as fixed if the judge looked at that screen again and no longer reports it.
  const rechecked = (f) => f.rule !== 'judge' || f.screens.every((n) => after.judge?.judgedScreens?.includes(n));
  // A rule that errored on the rescan proves nothing either.
  const errored = new Set((after.coverage?.checkErrors ?? []).map((e) => e.screen));
  const gone = failing(before).filter((f) => !now.has(key(f)));
  // Proof needs the rescan to have reached every screen the failure was on.
  const viewOf = new Map((before.screens ?? []).map((s) => [s.index, s.viewId]));
  const seenAgain = new Set((after.screens ?? []).map((s) => s.viewId));
  const reached = (f) => (viewOf.size ? f.screens.every((n) => seenAgain.has(viewOf.get(n))) : !after.coverage?.truncated);
  const provable = (f) => rechecked(f) && !f.screens.some((n) => errored.has(n)) && reached(f);
  // Two scans that both heard nothing from the course prove nothing about tracking.
  const observed = t.initialized || u.initialized;
  return {
    before: failing(before).length,
    fixed: gone.filter(provable),
    unverified: gone.filter((f) => !provable(f)),
    remaining: failing(after).filter((f) => then.has(key(f))),
    introduced: failing(after).filter((f) => !then.has(key(f))),
    tracking: {
      before: t, after: u,
      same: observed ? t.initialized === u.initialized && same(t.statuses, u.statuses) && same(t.elementsWritten, u.elementsWritten) : null,
    },
  };
}
