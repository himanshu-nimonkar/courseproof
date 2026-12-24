// What the learner sees right now: visible text, controls and media, across all course frames.
import { createHash } from 'node:crypto';
import { courseFrames } from '../runtime/browser.js';

export const hash = (value) => createHash('sha1').update(value).digest('hex').slice(0, 12);

/** Helpers shared by every in-page check. Installed once per document as window.__cph. */
export function installHelpers() {
  if (window.__cph) return;
  const esc = (s) => CSS.escape(s);
  const selector = (el) => {
    if (el.id && document.querySelectorAll(`#${esc(el.id)}`).length === 1) return `#${esc(el.id)}`;
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id && document.querySelectorAll(`#${esc(node.id)}`).length === 1) { parts.unshift(`#${esc(node.id)}`); break; }
      const tag = node.localName;
      const same = [...(node.parentElement?.children ?? [])].filter((c) => c.localName === tag);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
    }
    return parts.join(' > ');
  };
  const visible = (el) => {
    if (!el.isConnected) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < 100000;
  };
  const textOf = (el) => (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const name = (el) => {
    const ids = el.getAttribute('aria-labelledby');
    if (ids) {
      const t = ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
      if (t) return t;
    }
    const label = el.getAttribute('aria-label')?.trim();
    if (label) return label;
    if (el.labels?.length) return [...el.labels].map(textOf).join(' ').trim();
    if (el.matches('input[type=button],input[type=submit],input[type=reset]')) return el.value;
    if (el.matches('img,area,input[type=image]')) return el.getAttribute('alt')?.trim() ?? '';
    return textOf(el) || el.querySelector('img[alt]')?.getAttribute('alt')?.trim() || el.getAttribute('title')?.trim() || '';
  };
  const NATIVE = 'a[href],button,input,select,textarea,summary,area[href],audio[controls],video[controls]';
  const CLICK = ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend'];
  const listens = (el) => !!(el.onclick || el.onmousedown || (window.__cp?.events(el) ?? []).some((t) => CLICK.includes(t)));
  const clickable = () => {
    const found = new Set();
    for (const el of document.body?.querySelectorAll('*') ?? []) {
      if (el.matches(`${NATIVE},[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch]`)) found.add(el);
      else if (el === document.body) continue;
      else if (listens(el) || el.getAttribute('draggable') === 'true') {
        // A listener on a big wrapper is event delegation, not a control.
        const r = el.getBoundingClientRect();
        if (r.width * r.height < 0.5 * innerWidth * innerHeight) found.add(el);
      } else if (getComputedStyle(el).cursor === 'pointer' && getComputedStyle(el.parentElement).cursor !== 'pointer') {
        if (!el.closest(`${NATIVE},label`)) found.add(el);
      }
    }
    return [...found].filter(visible);
  };
  /** The picture an image element shows, as a path inside the package. Empty when it has no file. */
  const pictureOf = (el) => {
    const src = el.getAttribute('src');
    if (!src || src.startsWith('data:')) return '';
    try { return new URL(src, location.href).pathname; } catch { return ''; }
  };
  window.__cph = { selector, visible, textOf, name, clickable, listens, pictureOf, NATIVE };
}

export async function prepare(frame) {
  await frame.evaluate(installHelpers).catch(() => {});
}

export async function snapshot(page) {
  const parts = [];
  const controls = [];
  const frames = courseFrames(page);
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    await prepare(frame);
    const data = await frame.evaluate(() => {
      const h = window.__cph;
      if (!h || !document.body) return null;
      const describe = (el) => {
        const tag = el.localName;
        const type = (el.getAttribute('type') || '').toLowerCase();
        return {
          selector: h.selector(el),
          tag,
          type,
          role: el.getAttribute('role') || '',
          label: h.name(el).slice(0, 120),
          href: tag === 'a' ? el.getAttribute('href') || '' : '',
          group: type === 'radio' ? el.name : '',
          checked: !!el.checked || el.getAttribute('aria-checked') === 'true',
          disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
          expanded: el.getAttribute('aria-expanded') || '',
        };
      };
      const list = h.clickable();
      return {
        title: document.title,
        text: document.body.innerText.replace(/\s+/g, ' ').trim(),
        images: [...document.images].filter(h.visible).map((i) => i.getAttribute('src')?.slice(-80) ?? ''),
        state: list.map((e) => `${e.getAttribute('aria-expanded') || ''}${e.getAttribute('aria-selected') || ''}${e.disabled ? 'd' : ''}`).join(''),
        controls: list.map(describe),
      };
    }).catch(() => null);
    if (!data) continue;
    // Clocks and countdowns change every second; they must not make every look a new screen.
    const stable = data.text.replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '0:00').replace(/\b\d+\s*(seconds?|secs?|s)\b/gi, 'N s');
    parts.push({ frame: index, title: data.title, text: stable, images: data.images, state: data.state });
    for (const control of data.controls) controls.push({ ...control, frame: index, checkedKey: control.checked ? '1' : '0' });
  }
  const view = JSON.stringify(parts.map(({ text, images, state }) => [text, images, state]));
  return {
    viewId: hash(view),
    id: hash(view + controls.map((c) => c.checkedKey).join('')),
    url: page.url(),
    title: parts.find((p) => p.title)?.title ?? '',
    text: parts.map((p) => p.text).join(' '),
    controls,
  };
}
