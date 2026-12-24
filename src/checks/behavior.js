// Judges what happened after a press (messages, color-only feedback, surprise changes)
// and compares screens with each other (consistent navigation and naming).

const STATUS = /\b(correct|incorrect|wrong|right answer|not quite|well done|good job|try again|score|saved|required|please (select|choose|enter|answer)|select an answer|error|invalid|passed|failed|added|submitted|copied)\b/i;
const SUBMIT = /submit|check|answer|done|confirm|save|grade|finish/i;

function textOverlap(before, after) {
  const words = new Set(after.split(/\s+/));
  const old = before.split(/\s+/).filter((w) => w.length > 3);
  if (!old.length) return 1;
  return old.filter((w) => words.has(w)).length / old.length;
}

export function checkTransition({ from, fromText, control, snap, before, after, messages, navigated }) {
  const findings = [];
  const add = (criterion, status, rule, selector, frame, message, extra = {}) => findings.push({ criterion, status, rule, selector, frame, message, screen: from.index, after: control.label, ...extra });
  const sameScreen = !navigated && textOverlap(fromText, snap.text) > 0.6;
  const toggle = control.type === 'radio' || control.type === 'checkbox' || control.tag === 'select';

  if (toggle && !sameScreen) add('3.2.2', 'fail', 'input-moves-on', control.selector, control.frame, `Choosing "${control.label}" moves the learner on without asking`);
  if (!sameScreen) return findings;

  for (const m of messages) {
    if (!STATUS.test(m.text) || m.announced || m.focused) continue;
    add('4.1.3', 'fail', 'silent-status', m.selector, m.frame, `"${m.text.slice(0, 100)}" appears but a screen reader is not told`, { fix: { kind: 'live-region' } });
  }

  if (toggle) return findings; // highlighting the chosen answer is normal; judge what Submit or an answer button does
  const submit = SUBMIT.test(control.label);
  const key = (i) => `${i.frame}:${i.selector}`;
  const old = new Map(before.map((i) => [key(i), i]));
  const mine = (i) => i.frame === control.frame && (i.selector === control.selector || i.selector.startsWith(control.selector) || control.selector.startsWith(i.selector));
  const colorOnly = after.filter((i) => {
    const was = old.get(key(i));
    if (!was || was.color === i.color || was.text !== i.text || was.extra !== i.extra) return false;
    // After a submit any recolored item counts. After another button, only red or green does (right or wrong).
    return submit ? !mine(i) : isRedOrGreen(i.color) && !isRedOrGreen(was.color);
  });
  if (colorOnly.length) {
    const item = colorOnly[0];
    const words = messages.length > 0;
    add('1.4.1', words ? 'review' : 'fail', 'color-only-feedback', item.selector, item.frame,
      words ? 'Items change color after answering; check the same is said in words' : 'The only sign of right or wrong is a change of color');
  }
  return findings;
}

function isRedOrGreen(colors) {
  return colors.split('|').slice(0, 2).some((c) => {
    const [r, g, b, a = 1] = (c.match(/[\d.]+/g) ?? []).map(Number);
    return a > 0.3 && ((r > 120 && r > g * 1.7 && r > b * 1.7) || (g > 90 && g > r * 1.5 && g > b * 1.2));
  });
}

export function checkAcrossScreens(screens) {
  const findings = [];
  const add = (criterion, status, rule, screen, selector, message) => findings.push({ criterion, status, rule, selector, frame: 0, screen, message });
  const NAV = /^(next|back|previous|prev|continue|menu|home|help|glossary|resources|exit|contact|support|transcript)$/i;
  const HELP = /help|contact|support|faq|glossary/i;
  const views = screens.filter((s) => s.fresh);
  const order = (screen, re) => screen.controls.filter((c) => re.test(c.label.trim())).map((c) => c.label.trim().toLowerCase());
  for (const [criterion, re, rule] of [['3.2.3', NAV, 'navigation-order'], ['3.2.6', HELP, 'help-order']]) {
    const first = new Map();
    for (const screen of views) {
      const labels = order(screen, re);
      for (let i = 0; i < labels.length; i += 1) {
        for (let j = i + 1; j < labels.length; j += 1) {
          if (labels[i] === labels[j]) continue;
          if (first.has(`${labels[j]}>${labels[i]}`)) add(criterion, 'fail', rule, screen.index, 'html', `"${labels[i]}" and "${labels[j]}" swap places compared with screen ${first.get(`${labels[j]}>${labels[i]}`)}`);
          else first.set(`${labels[i]}>${labels[j]}`, screen.index);
        }
      }
    }
  }
  const names = new Map();
  for (const screen of views) {
    for (const c of screen.controls) {
      // Only an element's own id says it is the same control; a path under a shared id does not.
      if (!/^#[^\s>]+$/.test(c.selector) || !c.label || c.type === 'radio' || c.type === 'checkbox') continue;
      const key = `${c.tag}${c.selector}`;
      const seen = names.get(key);
      // "Next" becoming "Finish" is normal; report it for a person to decide.
      if (seen && seen.label.toLowerCase() !== c.label.toLowerCase()) add('3.2.4', 'review', 'same-control-new-name', screen.index, c.selector, `Named "${seen.label}" on screen ${seen.screen} and "${c.label}" here`);
      else if (!seen) names.set(key, { label: c.label, screen: screen.index });
    }
  }
  return findings;
}
