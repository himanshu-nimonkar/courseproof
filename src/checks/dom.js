// Checks that only need to read the screen: names, media, structure, wording, sizes.

function inPage() {
  const h = window.__cph;
  const out = [];
  const add = (criterion, status, rule, el, message, extra = {}) => {
    if (out.filter((f) => f.rule === rule && f.criterion === criterion).length >= 15) return;
    out.push({ criterion, status, rule, selector: el ? h.selector(el) : 'html', message, ...extra });
  };
  const all = [...(document.body?.querySelectorAll('*') ?? [])];
  const shown = all.filter(h.visible);
  const body = document.body?.innerText ?? '';
  const words = body.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
  const controls = h.clickable();
  const events = (el) => window.__cp?.events(el) ?? [];
  const hasControlNamed = (re) => controls.some((c) => re.test(h.name(c)));

  // 1.1.1 names that describe nothing
  for (const img of shown.filter((e) => e.localName === 'img' || e.getAttribute('role') === 'img')) {
    const alt = (img.getAttribute('alt') ?? img.getAttribute('aria-label') ?? '').trim();
    if (alt && /\.(png|jpe?g|gif|svg|webp)$|^(img|dsc|image|photo|picture|graphic|slide|screenshot)[ _-]?\d*$/i.test(alt)) {
      add('1.1.1', 'fail', 'alt-is-not-a-description', img, `Image description "${alt}" does not describe the image`, { fix: { kind: 'alt' } });
    } else if (/^([a-z]+ )?(image|picture|photo|graphic)$/i.test(alt)) {
      add('1.1.1', 'review', 'alt-is-generic', img, `Image description "${alt}" says little; check that it says what the picture shows`);
    }
  }
  for (const el of shown) {
    const r = el.getBoundingClientRect();
    if (el.localName === 'canvas' && !el.textContent.trim() && !el.getAttribute('aria-label')) {
      add('1.1.1', 'review', 'canvas-without-text', el, 'Drawing surface has no text alternative. Screen readers cannot read what is drawn on it.');
    }
    if (r.width * r.height > 40000 && getComputedStyle(el).backgroundImage.startsWith('url(') && !el.textContent.trim() && !el.getAttribute('aria-label')) {
      add('1.1.1', 'review', 'background-image', el, 'Large background image with no text. Check that it is decoration only.');
    }
  }

  // 1.3.x structure and wording
  for (const el of shown) {
    const text = ownText(el);
    if (!text) continue;
    const s = getComputedStyle(el);
    const size = parseFloat(s.fontSize);
    if (text.length < 80 && !/[.?!:]$/.test(text) && (size >= 22 || (size >= 18 && Number(s.fontWeight) >= 600))
      && !el.closest('h1,h2,h3,h4,h5,h6,[role=heading],button,a,label,th,[role=button],[role=timer]') && !/^\d/.test(text)) {
      add('1.3.1', 'review', 'looks-like-heading', el, `"${text}" looks like a heading but is not marked as one`);
    }
    if (/^\s*[•‣▪◦]\s+\S/.test(text) && !el.closest('li')) add('1.3.1', 'review', 'looks-like-list', el, 'Typed bullet characters instead of a real list');
    if (el.localName === 'p' || el.localName === 'li') {
      if (s.textAlign === 'justify') add('1.4.8', 'fail', 'justified-text', el, 'Text is justified');
      const chars = el.getBoundingClientRect().width / (size * 0.5);
      if (text.length > 160 && chars > 90) add('1.4.8', 'review', 'long-lines', el, 'Lines are longer than 80 characters');
    }
  }
  for (const table of shown.filter((e) => e.localName === 'table')) {
    if (table.getAttribute('role') !== 'presentation' && table.rows.length > 1 && !table.querySelector('th')) {
      add('1.3.1', 'fail', 'table-without-headers', table, 'Data table has no header cells');
    }
  }
  const sensory = /\b(click|select|press|tap|choose|see|use)\b[^.?!]{0,30}\b(red|green|blue|yellow|orange|round|square|circle|triangle)\b[^.?!]{0,20}\b(button|icon|box|arrow|link|shape|area)\b|\b(on|to) the (right|left)\b|\b(shown|listed) (below|above) in (red|green|blue)\b|\bwhen you hear\b/i;
  for (const el of shown) {
    const text = ownText(el);
    if (text && sensory.test(text)) add('1.3.3', 'review', 'relies-on-senses', el, `Instruction may rely on color, shape or position: "${text.slice(0, 120)}"`);
    const s = getComputedStyle(el);
    if ((s.flexDirection.endsWith('-reverse') && s.display.includes('flex')) || (s.order !== '0' && el.textContent.trim())) {
      add('1.3.2', 'review', 'visual-order-differs', el, 'CSS changes the visual order; check the reading order');
    }
  }
  for (const input of shown.filter((e) => e.localName === 'input')) {
    const hint = `${input.name} ${input.id} ${h.name(input)} ${input.type}`.toLowerCase();
    if (/(first|last|full|your)[ _-]?name|e-?mail/.test(hint) && !input.autocomplete) {
      add('1.3.5', 'fail', 'missing-autocomplete', input, 'Field collects the learner name or email without an autocomplete purpose');
    }
  }

  // 1.4.11 field and button borders
  const rgb = (c) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const background = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = rgb(getComputedStyle(n).backgroundColor);
      if (c.length === 3 || c[3] > 0.5) return c;
    }
    return [255, 255, 255];
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const field of shown.filter((e) => e.matches('input:not([type=radio]):not([type=checkbox]):not([type=button]):not([type=submit]),select,textarea'))) {
    const s = getComputedStyle(field);
    if (s.borderTopStyle === 'none' || s.borderTopStyle === 'solid') {
      const around = background(field.parentElement);
      const edge = s.borderTopStyle === 'none' ? background(field) : rgb(s.borderTopColor);
      if (ratio(edge, around) < 3 && ratio(background(field), around) < 3) {
        add('1.4.11', 'fail', 'faint-field-border', field, 'Field edge has less than 3:1 contrast with the background', { fix: { kind: 'border' } });
      }
    }
  }

  // Media
  for (const media of all.filter((e) => e.localName === 'video' || e.localName === 'audio')) {
    const video = media.localName === 'video';
    const kinds = [...media.querySelectorAll('track')].map((t) => (t.kind || 'subtitles'));
    const captions = kinds.some((k) => k === 'captions' || k === 'subtitles');
    const near = (media.closest('section,article,figure,main,body') ?? document.body);
    const transcript = /transcript/i.test(near.innerText) || !!near.querySelector('[class*=transcript],[id*=transcript],a[href*=transcript]');
    const silent = media.muted || media.hasAttribute('muted');
    if (media.autoplay && !silent && !media.controls) add('1.4.2', 'fail', 'sound-starts-alone', media, 'Sound starts by itself and there is no control to stop it', { fix: { kind: 'media-controls' } });
    else if (media.autoplay && !silent) add('1.4.2', 'review', 'sound-starts-alone', media, 'Sound starts by itself; check it lasts under 3 seconds or can be paused first');
    if (!video) {
      if (!transcript) {
        add('1.2.1', 'fail', 'audio-without-transcript', media, 'Audio has no transcript on the screen');
        add('1.2.8', 'fail', 'audio-without-transcript', media, 'No full text alternative for this audio');
      } else add('1.2.1', 'review', 'transcript-accuracy', media, 'A transcript is offered; compare it with the audio');
      continue;
    }
    if (silent && media.autoplay && media.loop && !media.controls) {
      add('2.2.2', 'fail', 'looping-video', media, 'Video loops by itself and cannot be paused', { fix: { kind: 'media-controls' } });
      add('1.2.1', 'review', 'silent-video', media, 'Silent looping video: check whether it carries information');
      continue;
    }
    if (!captions) add('1.2.2', 'fail', 'video-without-captions', media, 'Video has no caption track (burned-in captions must be confirmed by a person)');
    else add('1.2.2', 'review', 'caption-accuracy', media, 'Captions exist; check words and timing');
    if (!kinds.includes('descriptions') && !/audio[- ]descri/i.test(near.innerText)) {
      add('1.2.5', 'review', 'no-audio-description', media, 'No audio description offered; needed if anything is shown but never said');
      if (!transcript) add('1.2.3', 'review', 'no-media-alternative', media, 'Neither audio description nor a transcript is offered');
    }
    if (!transcript) add('1.2.8', 'fail', 'video-without-transcript', media, 'No full text alternative for this video');
  }
  for (const frame of all.filter((e) => e.localName === 'iframe' && /youtube|vimeo|wistia|brightcove|vidyard/i.test(e.src))) {
    add('1.2.2', 'review', 'embedded-player', frame, 'Video plays in an outside player that was not loaded; check captions by hand');
  }

  // Time and movement
  const countdown = /\b\d{1,2}:\d{2}\b[^.]{0,20}(left|remaining)|(time (left|remaining)|seconds? (left|remaining)|you have \d+ (seconds|minutes))/i.test(body)
    || shown.some((e) => e.getAttribute('role') === 'timer');
  if (countdown) {
    const el = shown.find((e) => /\d/.test(ownText(e)) && /time|timer|second|:\d\d/i.test(`${ownText(e)} ${e.id} ${e.className}`)) ?? null;
    if (!hasControlNamed(/more time|extend|pause|stop (the )?timer|turn off/i)) add('2.2.1', 'fail', 'countdown-without-control', el, 'Timed activity with no way to stop, extend or turn off the time limit');
    else add('2.2.1', 'review', 'countdown', el, 'Timed activity: check the limit can be extended tenfold or turned off');
    add('2.2.3', 'fail', 'countdown', el, 'The course times the learner');
  }
  const moving = [...document.getAnimations()].filter((a) => {
    const t = a.effect?.getComputedTiming();
    return a.playState === 'running' && t && a.effect.target && h.visible(a.effect.target) && (t.iterations === Infinity || t.activeDuration > 5000);
  }).map((a) => a.effect.target);
  moving.push(...shown.filter((e) => e.localName === 'marquee' || e.localName === 'blink'));
  if (moving.length && !hasControlNamed(/pause|stop|hide animation/i)) {
    add('2.2.2', 'fail', 'endless-movement', moving[0], 'Something keeps moving for more than 5 seconds with no pause control', { fix: { kind: 'stop-animation' } });
  }
  if (document.querySelector('meta[http-equiv=refresh i]')) add('3.2.5', 'fail', 'meta-refresh', null, 'Page reloads or moves on by itself');

  // Links, location, headings
  for (const link of controls.filter((c) => c.localName === 'a' || c.getAttribute('role') === 'link')) {
    if (/^(click here|here|more|read more|learn more|this|link|this link|details)\.?$/i.test(h.name(link))) {
      add('2.4.4', 'review', 'vague-link', link, `Link text "${h.name(link)}" says nothing on its own`);
      add('2.4.9', 'fail', 'vague-link', link, `Link text "${h.name(link)}" says nothing on its own`);
    }
  }
  if (!/\b(screen|slide|page|step|lesson|question|module) \d+ (of|\/) ?\d+/i.test(body) && !document.querySelector('progress,[role=progressbar],[aria-current]')) {
    add('2.4.8', 'review', 'no-location', null, 'No "screen 2 of 8" style location found');
  }
  if (body.length > 1500 && !document.querySelector('h1,h2,h3,h4,[role=heading]')) add('2.4.10', 'fail', 'no-section-headings', null, 'Long screen with no headings');

  // Pointer input
  const globals = window.__cp?.globalEvents() ?? [];
  if (globals.includes('devicemotion') || globals.includes('deviceorientation')) add('2.5.4', 'review', 'motion-input', null, 'The course reacts to shaking or tilting; check there is a button too');
  for (const el of all) {
    const ev = events(el);
    if (ev.some((t) => t === 'touchmove' || t === 'gesturestart') && h.visible(el)) add('2.5.1', 'review', 'gesture', el, 'Reacts to swiping or pinching; check there is a single tap way');
    if ((el.onmousedown || ev.some((t) => ['mousedown', 'pointerdown', 'touchstart'].includes(t))) && !el.onclick && !ev.includes('click')
      && el.getAttribute('draggable') !== 'true' && !ev.includes('dragstart') && h.visible(el) && el.getBoundingClientRect().width < innerWidth / 2) {
      add('2.5.2', 'review', 'acts-on-press', el, 'Acts when the pointer goes down, so a slip cannot be undone by moving away');
    }
  }
  const dragged = shown.filter((el) => el.getAttribute('draggable') === 'true' || events(el).includes('dragstart') || /\b(draggable|drag-item)\b/.test(el.className));
  if (dragged.length) {
    const alternative = shown.some((e) => e.localName === 'select') || dragged.every((el) => h.listens(el) || el.matches('button') || events(el).includes('keydown'));
    add('2.5.7', alternative ? 'review' : 'fail', 'drag-only', dragged[0],
      alternative ? 'Drag activity: check the non-drag way completes it' : 'Drag activity with no click or keyboard alternative');
    if (!alternative) add('2.1.1', 'fail', 'drag-only', dragged[0], 'Drag activity cannot be done with the keyboard');
  }
  for (const c of controls) {
    const label = c.getAttribute('aria-label');
    const seen = h.textOf(c).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
    if (label && seen.length > 1 && !label.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').includes(seen)) {
      add('2.5.3', 'fail', 'label-not-in-name', c, `Shows "${seen}" but is announced as "${label}"`, { fix: { kind: 'label-in-name' } });
    }
    const r = c.getBoundingClientRect();
    const inline = c.localName === 'a' && getComputedStyle(c).display === 'inline';
    const target = c.matches('input[type=radio],input[type=checkbox]') && c.labels?.[0] ? c.labels[0].getBoundingClientRect() : r;
    if (!inline && (target.width < 44 || target.height < 44)) add('2.5.5', 'fail', 'small-target', c, `Target is ${Math.round(target.width)}x${Math.round(target.height)} pixels (44x44 asked)`);
    // 4.1.2 custom controls with no role
    if (!c.matches(`${h.NATIVE},label,[role]`) && h.listens(c) && !c.querySelector(h.NATIVE)) {
      add('4.1.2', 'fail', 'control-without-role', c, 'Clickable element is not announced as a control', { fix: { kind: 'make-button' } });
    }
  }

  // Wording
  if (words.length > 60) {
    const sentences = Math.max(1, body.split(/[.!?]+(\s|$)/).filter((s) => s && s.trim().split(/\s+/).length > 2).length);
    const syllables = words.reduce((n, w) => n + Math.max(1, (w.toLowerCase().replace(/e$/, '').match(/[aeiouy]+/g) ?? []).length), 0);
    const grade = 0.39 * (words.length / sentences) + 11.8 * (syllables / words.length) - 15.59;
    if (grade > 9) add('3.1.5', 'review', 'reading-level', null, `Reading level is about grade ${grade.toFixed(1)}; offer a simpler version above grade 9`);
  }
  // Short forms everyone reads, and ordinary words written in capitals for stress.
  const common = new Set(['OK', 'ID', 'US', 'USA', 'AM', 'PM', 'FAQ', 'TV', 'PDF', 'II', 'III', 'DO', 'NOT', 'NO', 'ALL', 'AND', 'THE', 'YES', 'MUST', 'NEVER', 'ALWAYS', 'NEW', 'NOTE', 'TIP', 'TIPS', 'STOP', 'GO', 'START', 'NEXT', 'END']);
  const defined = new Set([...document.querySelectorAll('abbr[title]')].map((a) => a.textContent.trim()));
  const caps = new Set(body.match(/\b[A-Z]{2,6}\b/g) ?? []);
  const shouting = body.split('\n').filter((l) => l.length > 8 && l === l.toUpperCase()).join(' ');
  for (const abbr of caps) {
    if (!common.has(abbr) && !defined.has(abbr) && !body.includes(`(${abbr})`) && !shouting.includes(abbr)) add('3.1.4', 'review', 'abbreviation', null, `"${abbr}" is never written out`, { key: abbr });
  }
  if (shown.some((e) => e.matches('input[type=password]'))) add('3.3.8', 'review', 'sign-in', null, 'The course has a password field; check pasting and password managers work');

  return {
    findings: out,
    facts: {
      media: all.some((e) => e.matches('video,audio')) || all.some((e) => e.localName === 'iframe' && /youtube|vimeo|wistia|brightcove|vidyard/i.test(e.src)),
      video: all.some((e) => e.localName === 'video') || all.some((e) => e.localName === 'iframe' && /youtube|vimeo|wistia|brightcove|vidyard/i.test(e.src)),
      forms: shown.some((e) => e.matches('input,select,textarea,[draggable=true]')),
      auth: shown.some((e) => e.matches('input[type=password]')),
      moving: moving.length > 0 || all.some((e) => e.matches('video,canvas,marquee,blink,img[src$=".gif"]')) || (window.__cp?.timers ?? []).length > 0,
      animated: document.getAnimations().length > 0,
      played: window.__cp?.played ?? [],
      opened: window.__cp?.opened ?? [],
      timers: (window.__cp?.timers ?? []).filter((t) => t.kind !== 'tick').length,
    },
  };
}

export async function runDom(frame, frameIndex) {
  const { findings, facts } = await frame.evaluate(inPage);
  return { findings: findings.map((f) => ({ ...f, frame: frameIndex })), facts };
}

/** Captions that stop long before the video does are not captions for that video. */
export async function runCaptions(frame, frameIndex) {
  const short = await frame.evaluate(async () => {
    const out = [];
    for (const video of document.querySelectorAll('video')) {
      const track = [...video.querySelectorAll('track')].find((t) => !t.kind || t.kind === 'captions' || t.kind === 'subtitles');
      if (!track?.src) continue;
      const selector = window.__cph.selector(video);
      const file = await fetch(track.src).then((r) => (r.ok ? r.text() : null)).catch(() => null);
      const ends = [...(file ?? '').matchAll(/-->\s*(?:(\d+):)?(\d\d):(\d\d)[.,](\d+)/g)].map((m) => Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]));
      if (!ends.length) { out.push({ selector, message: 'The caption file is missing or has no captions in it' }); continue; }
      const duration = video.duration;
      if (Number.isFinite(duration) && duration > 10 && Math.max(...ends) < duration * 0.6) {
        out.push({ selector, message: `Captions end at ${Math.round(Math.max(...ends))}s but the video runs ${Math.round(duration)}s` });
      }
    }
    return out;
  });
  return short.map((s) => ({ criterion: '1.2.2', status: 'fail', rule: 'incomplete-captions', frame: frameIndex, ...s }));
}
