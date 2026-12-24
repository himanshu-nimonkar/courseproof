// Builds two SCORM 1.2 packages of the same short forklift course into examples/out:
//   forklift-broken.zip  with planted accessibility defects (see PLANTED)
//   forklift-clean.zip   the same lesson done properly, to measure false alarms
// All text and pictures are original and written for this demo. Nothing is real training material.
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipDir } from '../src/package/load.js';

export const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');

// screen = the "Screen N of 7" the defect sits on (0 = the whole course).
export const PLANTED = [
  { id: 'no-alt', screen: 1, criteria: ['1.1.1'], match: '#diagram', what: 'Diagram with no image description' },
  { id: 'filename-alt', screen: 1, criteria: ['1.1.1'], match: '#photo', what: 'Description is a file name' },
  { id: 'low-contrast', screen: 1, criteria: ['1.4.3'], match: 'faint', what: 'Light grey text on white' },
  { id: 'fake-heading', screen: 1, criteria: ['1.3.1'], match: 'bigtitle', what: 'Heading that is only big text' },
  { id: 'div-button', screen: 1, criteria: ['2.1.1', '4.1.2'], match: 'next', what: 'Next button is a clickable div' },
  { id: 'video-captions', screen: 2, criteria: ['1.2.2'], match: 'clip', what: 'Video with no captions' },
  { id: 'autoplay-audio', screen: 2, criteria: ['1.4.2'], match: 'narration', what: 'Narration starts by itself with no control' },
  { id: 'audio-transcript', screen: 2, criteria: ['1.2.1'], match: 'narration', what: 'Narration with no transcript' },
  { id: 'focus-hidden', screen: 2, criteria: ['2.4.7'], match: 'go', what: 'Focus outline removed' },
  { id: 'reflow', screen: 3, criteria: ['1.4.10'], match: 'wide', what: 'Fixed 900 pixel block' },
  { id: 'text-spacing', screen: 3, criteria: ['1.4.12'], match: 'tight', what: 'Fixed height box cuts text' },
  { id: 'sensory', screen: 3, criteria: ['1.3.3'], match: 'howto', what: 'Instruction by color and position' },
  { id: 'vague-link', screen: 3, criteria: ['2.4.4', '2.4.9'], match: 'more', what: 'Link called "click here"' },
  { id: 'silent-feedback', screen: 4, criteria: ['4.1.3'], match: 'feedback', what: 'Quiz feedback not announced' },
  { id: 'timer', screen: 4, criteria: ['2.2.1'], match: 'clock', what: 'Countdown with no extension' },
  { id: 'color-only', screen: 5, criteria: ['1.4.1'], match: 'opt', what: 'Right and wrong shown by color only' },
  { id: 'drag-only', screen: 6, criteria: ['2.5.7', '2.1.1'], match: 'chip', what: 'Drag and drop with no other way' },
  { id: 'unlabelled', screen: 6, criteria: ['1.3.1', '4.1.2', '3.3.2'], match: 'who', what: 'Field with no label' },
  { id: 'trap', screen: 7, criteria: ['2.1.2'], match: 'notes', what: 'Keyboard trap in the notes box' },
  { id: 'no-lang', screen: 0, criteria: ['3.1.1'], match: 'html', what: 'No page language' },
  { id: 'no-title', screen: 0, criteria: ['2.4.2'], match: '', what: 'No page title' },
  { id: 'no-zoom', screen: 0, criteria: ['1.4.4'], match: 'viewport', what: 'Pinch zoom disabled' },
];

const svg = (body, w = 320, h = 160) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#eef2f7"/>${body}</svg>`;
const TRIANGLE = svg('<path d="M160 20 L290 140 L30 140 Z" fill="none" stroke="#1b4d89" stroke-width="6"/><circle cx="160" cy="105" r="9" fill="#c0392b"/><text x="160" y="155" font-size="13" text-anchor="middle">stability triangle</text>');
const TRUCK = svg('<rect x="70" y="60" width="110" height="60" fill="#f2b705"/><rect x="185" y="30" width="10" height="92" fill="#333"/><rect x="195" y="108" width="80" height="8" fill="#333"/><circle cx="95" cy="128" r="18" fill="#222"/><circle cx="165" cy="128" r="18" fill="#222"/>');
const SIGN = svg('<rect x="40" y="30" width="240" height="100" rx="8" fill="#14532d"/><text x="160" y="75" font-size="22" fill="#fff" text-anchor="middle">SPEED LIMIT 5 MPH</text><text x="160" y="108" font-size="16" fill="#fff" text-anchor="middle">SOUND HORN AT DOORS</text>');

function wav(seconds = 6, rate = 8000) {
  const samples = seconds * rate;
  const data = Buffer.alloc(44 + samples * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + samples * 2, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) data.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 2000), 44 + i * 2);
  return data;
}

const CSS_COMMON = `body{font-family:system-ui,sans-serif;margin:0;padding:24px;color:#1a1a1a;background:#fff;line-height:1.5}
main{max-width:760px}img,video{max-width:100%;height:auto}button,select,input,textarea{font:inherit;padding:8px 14px;margin:6px 0;min-height:44px}
button{border:2px solid #1b4d89;background:#1b4d89;color:#fff;border-radius:6px;cursor:pointer;min-width:44px}
input,select,textarea{border:2px solid #555}label{display:block}nav{margin-top:20px}.progress{color:#333}`;

function page(broken) {
  // Every Next in the broken course is the button whose focus outline was removed.
  const next = () => '<button id="go" data-next>Next</button>';
  const slides = broken ? [
    `<div id="bigtitle" style="font-size:30px;font-weight:700">Forklift Safety Basics</div>
     <p>A lift truck balances on three points. Keep the load inside that triangle.</p>
     <img id="diagram" src="triangle.svg">
     <img id="photo" src="truck.svg" alt="IMG_2041.png">
     <p id="faint" style="color:#b9b9b9">Operators must be trained and evaluated before driving.</p>
     <div id="next" style="display:inline-block;padding:10px 18px;background:#1b4d89;color:#fff;cursor:pointer">Next</div>`,
    `<h2>Watch the pre-drive walk around</h2>
     <video id="clip" controls width="320" src="walk.webm"></video>
     <audio id="narration" src="narration.wav" autoplay></audio>
     ${next()}`,
    `<h2>Daily inspection</h2>
     <div id="wide" style="width:900px;background:#eef2f7;padding:8px">Check the forks, mast chains, hydraulic hoses, tires, horn, lights, seat belt and brakes before every shift.</div>
     <div id="tight" style="height:48px;overflow:hidden;width:450px">Tag out a truck with a fault and report it to your supervisor. Do not drive it until it has been repaired.</div>
     <p id="howto">When you are ready, press the green button on the right to continue.</p>
     <img id="sign" src="sign.svg" alt="Warehouse sign">
     <p><a id="more" href="#rules">click here</a></p>
     <button id="go" style="background:#14532d;border-color:#14532d;float:right" data-next>Next</button>`,
    `<h2>Question 1</h2>
     <div id="timer">Time remaining: <span id="clock">5:00</span></div>
     <p>Where should the forks be while you travel?</p>
     <label><input type="radio" name="q1" value="high"> Raised high</label>
     <label><input type="radio" name="q1" value="low"> Low, just above the floor</label>
     <button id="check">Submit answer</button>
     <div id="feedback"></div>
     ${next()}`,
    `<h2>Question 2</h2>
     <p>What do you do at a blind corner?</p>
     <button class="opt" id="opt-a" data-right="0" style="background:#eee;color:#111;border-color:#555">Speed up</button>
     <button class="opt" id="opt-b" data-right="1" style="background:#eee;color:#111;border-color:#555">Slow down and sound the horn</button>
     <nav>${next()}</nav>`,
    `<h2>Match the part</h2>
     <p>Drag the word onto its meaning.</p>
     <div id="chip" draggable="true" style="display:inline-block;border:2px solid #333;padding:8px">Mast</div>
     <div id="drop" style="border:2px dashed #333;padding:18px;margin-top:8px">The upright that raises the forks</div>
     <p>Your name for the record</p>
     <input id="who" type="text">
     <nav>${next()}</nav>`,
    `<h2>Wrap up</h2>
     <p>Write one thing you will check tomorrow.</p>
     <textarea id="notes" rows="3" cols="30" aria-label="Notes"></textarea>
     <p><button id="finish">Finish course</button></p>
     <p id="done"></p>`,
  ] : [
    `<h1>Forklift Safety Basics</h1>
     <p>A lift truck balances on three points. Keep the load inside that triangle.</p>
     <img src="triangle.svg" alt="Stability triangle: the two front wheels and the middle of the rear axle, with the center of gravity inside">
     <img src="truck.svg" alt="Side view of a yellow forklift with its forks lowered">
     <p>Operators must be trained and evaluated before driving.</p>
     <button data-next>Next</button>`,
    `<h2>Watch the pre-drive walk around</h2>
     <video controls width="320" src="walk.webm"><track kind="captions" src="walk.vtt" srclang="en" label="English" default><track kind="descriptions" src="walk.vtt" srclang="en" label="Descriptions"></video>
     <p><audio controls src="narration.wav"></audio></p>
     <details><summary>Transcript of the video and narration</summary><p>Walk around the truck and look for leaks, damage and worn tires.</p></details>
     <button data-next>Next</button>`,
    `<h2>Daily inspection</h2>
     <p>Check the forks, mast chains, hydraulic hoses, tires, horn, lights, seat belt and brakes before every shift.</p>
     <p>Tag out a truck with a fault and report it to your supervisor. Do not drive it until it has been repaired.</p>
     <p>When you are ready, choose the Next button to continue.</p>
     <p><a href="#rules">Read the warehouse driving rules</a></p>
     <button data-next>Next</button>`,
    `<h2>Question 1</h2>
     <fieldset><legend>Where should the forks be while you travel?</legend>
     <label><input type="radio" name="q1" value="high"> Raised high</label>
     <label><input type="radio" name="q1" value="low"> Low, just above the floor</label></fieldset>
     <button id="check">Submit answer</button>
     <div id="feedback" role="status"></div>
     <button data-next>Next</button>`,
    `<h2>Question 2</h2>
     <p>What do you do at a blind corner?</p>
     <button class="opt" data-right="0">Speed up</button>
     <button class="opt" data-right="1">Slow down and sound the horn</button>
     <p id="said" role="status"></p>
     <nav><button data-next>Next</button></nav>`,
    `<h2>Match the part</h2>
     <label for="match">Which part raises the forks?</label>
     <select id="match"><option>Choose one</option><option>Mast</option><option>Counterweight</option></select>
     <label for="who">Your name for the record</label>
     <input id="who" type="text" autocomplete="name">
     <nav><button data-next>Next</button></nav>`,
    `<h2>Wrap up</h2>
     <label for="notes">Write one thing you will check tomorrow.</label>
     <textarea id="notes" rows="3" cols="30"></textarea>
     <p><button id="finish">Finish course</button></p>
     <p id="done" role="status"></p>`,
  ];

  const head = broken
    ? `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">
<style>${CSS_COMMON} #go:focus{outline:none}</style></head><body><main>`
    : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Forklift Safety Basics</title>
<style>${CSS_COMMON} :focus-visible{outline:3px solid #b45309;outline-offset:2px}</style></head><body><main>`;

  return `${head}
<p class="progress">Screen <span id="n">1</span> of 7</p>
<div id="stage"></div></main>
<script>
var slides = ${JSON.stringify(slides)};
var broken = ${broken};
var at = 0;
var api = null;
for (var w = window; w && !api; w = w.parent) { api = w.API || null; if (w === w.parent) break; }
if (api) { api.LMSInitialize(''); api.LMSSetValue('cmi.core.lesson_status', 'incomplete'); }
var tick = null;
function show(i) {
  at = i;
  clearInterval(tick);
  document.getElementById('n').textContent = i + 1;
  var stage = document.getElementById('stage');
  stage.innerHTML = slides[i];
  stage.querySelectorAll('[data-next]').forEach(function (b) { b.addEventListener('click', function () { show(at + 1); }); });
  var fake = document.getElementById('next');
  if (fake) fake.onclick = function () { show(at + 1); };
  var audio = document.getElementById('narration');
  if (audio) audio.play().catch(function () {});
  var clock = document.getElementById('clock');
  if (clock) {
    var left = 300;
    tick = setInterval(function () { left -= 1; clock.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'); }, 1000);
  }
  var check = document.getElementById('check');
  if (check) check.addEventListener('click', function () {
    var picked = document.querySelector('input[name=q1]:checked');
    document.getElementById('feedback').textContent = !picked ? 'Please select an answer.' : picked.value === 'low' ? 'Correct. Keep the load low.' : 'Not quite. Try again.';
  });
  stage.querySelectorAll('.opt').forEach(function (o) {
    o.addEventListener('click', function () {
      var right = o.dataset.right === '1';
      o.style.background = right ? '#15803d' : '#b91c1c';
      o.style.color = '#fff';
      if (!broken) document.getElementById('said').textContent = (right ? 'Correct: ' : 'Incorrect: ') + o.textContent;
    });
  });
  var chip = document.getElementById('chip');
  if (chip) {
    chip.addEventListener('dragstart', function (e) { e.dataTransfer.setData('text', 'mast'); });
    var drop = document.getElementById('drop');
    drop.addEventListener('dragover', function (e) { e.preventDefault(); });
    drop.addEventListener('drop', function () { drop.textContent = 'Matched: Mast'; });
  }
  var notes = document.getElementById('notes');
  if (notes && broken) notes.addEventListener('keydown', function (e) { if (e.key === 'Tab' || e.key === 'Escape') e.preventDefault(); });
  var finish = document.getElementById('finish');
  if (finish) finish.addEventListener('click', function () {
    if (api) { api.LMSSetValue('cmi.core.score.raw', '100'); api.LMSSetValue('cmi.core.lesson_status', 'completed'); api.LMSCommit(''); }
    document.getElementById('done').textContent = 'Course completed.';
  });
}
show(0);
</script></body></html>`;
}

const manifest = (title) => `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="courseproof.demo" version="1.0" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>
  <organizations default="org"><organization identifier="org"><title>${title}</title>
    <item identifier="item1" identifierref="res1"><title>${title}</title></item></organization></organizations>
  <resources><resource identifier="res1" type="webcontent" adlcp:scormtype="sco" href="index.html"><file href="index.html"/></resource></resources>
</manifest>
`;

export async function buildDemo(out = OUT) {
  const built = {};
  for (const [name, broken] of [['forklift-broken', true], ['forklift-clean', false]]) {
    const dir = path.join(out, name);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const files = {
      'imsmanifest.xml': manifest('Forklift Safety Basics'),
      'index.html': page(broken),
      'triangle.svg': TRIANGLE,
      'truck.svg': TRUCK,
      'sign.svg': SIGN,
      'narration.wav': wav(),
      ...(broken ? {} : { 'walk.vtt': 'WEBVTT\n\n00:00.000 --> 00:04.000\nWalk around the truck and look for leaks.\n' }),
    };
    for (const [file, content] of Object.entries(files)) await writeFile(path.join(dir, file), content);
    // The clip needs ffmpeg. Without it the video element is still there, so the caption checks still apply.
    spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x334155:s=320x180:d=4:r=10', '-c:v', 'libvpx', '-b:v', '100k', path.join(dir, 'walk.webm')]);
    const zip = path.join(out, `${name}.zip`);
    await zipDir(dir, zip);
    built[name] = zip;
  }
  return built;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await buildDemo());
