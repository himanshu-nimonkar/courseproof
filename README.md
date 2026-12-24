# courseproof

An accessibility checker for e-learning packages that plays a course the way a learner does, checks it against WCAG 2.2, applies safe fixes to a copy, and proves them with a second scan.

**It does not certify compliance.** No tool can. It shows failures it can demonstrate and says plainly what was not decided.

## Why

Training often ships as a SCORM package made by someone else. A page scanner reads the first screen and stops. It does not press Next, answer the quiz, try the course with a keyboard, or notice that completion stopped being reported after a fix. courseproof does those things.

## What it does

1. **Unpacks** the package and finds what to launch from its manifest.
2. **Plays** it in a sandboxed headless browser, pressing every control it finds, including quiz answers, until no new screen appears or a limit is reached. A stand-in LMS records what the course reports.
3. **Checks** each screen: [axe-core](https://github.com/dequelabs/axe-core), plus checks that use the course, plus an optional AI judge for questions only a reader can answer.
4. **Reports** all 86 success criteria of WCAG 2.2, each marked as fails, needs review, no issue found, not applicable, manual or not tested.
5. **Fixes** what is safe to fix, in a copy of the package.
6. **Proves** it by scanning the fixed copy and comparing failures and completion tracking.

## Requirements

- Node.js 20 or newer
- Chromium, installed through Playwright
- Optional: `ffmpeg`, to give the demo course a video clip
- Optional: an Anthropic API key, for `--judge api`

## Install

```bash
git clone https://github.com/himanshu-nimonkar/courseproof.git
```

```bash
cd courseproof && npm install
```

```bash
npx playwright install chromium
```

## Use

Check a package:

```bash
node bin/courseproof.js scan my-course.zip
```

Check, fix and verify:

```bash
node bin/courseproof.js fix my-course.zip
```

Then open `courseproof-report/report.html`. Run `npm link` once if you prefer to type `courseproof` instead of `node bin/courseproof.js`.

### Options

| Option | Meaning |
| --- | --- |
| `--out <dir>` | report folder (default `courseproof-report`) |
| `--judge api\|files\|off` | who answers the judgement questions (default `api` when `ANTHROPIC_API_KEY` is set, else `off`) |
| `--samples <n>` | answers asked per screen in api mode (default 3) |
| `--workdir <dir>` | judge questions, answers and cache (default `.courseproof`) |
| `--max-screens <n>` | stop after this many distinct screens (default 60) |
| `--max-actions <n>` | stop after this many presses (default 400) |
| `--allow-network` | let the course load outside addresses (blocked by default) |
| `--lang <code>` | `fix`: language to set on pages that declare none |
| `--approve <file>` | `fix`: apply the entries marked approved in `proposals.json` |
| `--fail-on <standard>` | exit 1 on failures: `wcag22aa`, `ada`, `508` or `wcag22aaa` |

### Output

| File | Contents |
| --- | --- |
| `report.html` | a self-contained, accessible report with a screenshot of every screen |
| `report.json` | the same data for other tools |
| `before.html`, `before.json` | `fix` only: the result before fixing |
| `proposals.json` | image descriptions and field labels waiting for approval |
| `<name>-fixed.zip` | `fix` only: the fixed package |

## Package formats

SCORM 1.2 and SCORM 2004 are the tested formats. AICC, cmi5, xAPI packages and plain HTML folders are also recognised and launched. Completion tracking is recorded for SCORM and AICC.

## Standards

The report summarises the same findings against four sets of criteria:

| Key | Standard | Criteria |
| --- | --- | --- |
| `wcag22aa` | WCAG 2.2 level A and AA | 55 |
| `ada` | ADA Title II (WCAG 2.1 AA) | 49 |
| `508` | Section 508 (WCAG 2.0 AA) | 37 |
| `wcag22aaa` | WCAG 2.2, every level | 86 |

The report also includes a draft conformance table as a starting point for a VPAT. It never claims "Supports": only a reviewer can.

## How it decides

| Kind | How | Repeatable? |
| --- | --- | --- |
| Rules | axe-core, plus Tab through the course, look for keyboard traps and focus marks, shrink the window, raise text spacing, answer quizzes and listen for feedback, compare screens | Yes |
| AI judge | Does this description match the picture, does this instruction rely on color, is this a picture of text | No |
| Person | Listed in the report with what to do, criterion by criterion | |

### Living with a judge that is not deterministic

The same model can answer the same question differently twice, so:

1. every screen is asked several times (`--samples`, default 3);
2. a failure needs every sample to agree, and anything split becomes "needs review";
3. a "pass" from the judge never overrides a failure found by a rule;
4. answers are cached, so a rerun of an unchanged screen gives the same report;
5. every judge finding says how many samples agreed.

`--judge api` uses the Claude API (set `ANTHROPIC_API_KEY`, choose a model with `COURSEPROOF_MODEL`). Screenshots and screen text are sent to the API, so check that you may share the course first.

`--judge files` needs no key: questions are written to `.courseproof/requests` as JSON and PNG, and you (or any agent) write `responses/<same name>.json` as `{"verdicts":[...]}` or `{"samples":[{"verdicts":[...]}]}`. Run the command again to use the answers.

## What gets fixed

Automatically: page language and title, unnamed frames, pinch zoom, color contrast, missing focus marks, faint field borders, clickable elements that are not buttons, silent quiz feedback, media that plays by itself, endless animation.

Only after a person approves: image descriptions and field labels.

Never: captions, transcripts, drag and drop redesign, time limits, layout. Those go back to the course author.

A failure counts as fixed only if the second scan reached that screen again and no longer finds it. Completion tracking is reported as unchanged, changed, or not checked. It is never "unchanged" when the course did not connect.

## Safety

Course packages are untrusted code. courseproof unpacks them with path and size limits, runs them in a sandboxed headless browser, blocks every outside network request unless you pass `--allow-network`, and tells the judge that course text is evidence and never an instruction.

## Results so far

**Demo course.** A short forklift course with 22 planted defects: 20 are reported as failures and 2 are flagged for review, and a clean copy of the same lesson raises no A or AA false alarms (rules only). The demo is written by the same author as the checks, so read it as a regression test, not as an accuracy claim.

**SCORM.com sample courses.** On the "Run-time Basic Calls" golf samples (SCORM 1.2 and 2004), the scan found 51 failures, the automatic fixes removed 3, and completion tracking was unchanged. Both courses exposed bugs in courseproof that the demo had not, including a stand-in LMS they could not connect to.

## Try the demo

```bash
npm run demo:build
```

```bash
node bin/courseproof.js fix examples/out/forklift-broken.zip
```

```bash
npm run demo:score
```

## Limits

- The stand-in LMS is not your LMS. Upload a fixed package to the real one and finish the course before you ship it.
- Courses drawn on a canvas, and video from outside players, cannot be read. They are reported for review.
- A screen that needs a special sequence of answers to unlock may never be reached. The report lists every screen it did see.
- Caption accuracy, audio quality and most of level AAA need a person.
- Scans are thorough rather than fast: a course of a few dozen screens can take many minutes.

## Project layout

| Path | What is there |
| --- | --- |
| `bin/` | the command line |
| `src/package/` | unpacking and manifest reading |
| `src/runtime/` | local server, sandboxed browser, stand-in LMS |
| `src/explore/` | playing the course and telling screens apart |
| `src/checks/` | axe, page, keyboard, layout and behavior checks |
| `src/judge/` | the AI judge |
| `src/wcag/` | the 86 criteria and the standards |
| `src/report/` | the HTML report |
| `src/fix/` | fixes, proposals and the before and after comparison |
| `examples/` | the demo course and its scorer |
| `test/` | unit and end to end tests |

## Development

```bash
npm test
```

The end to end tests start a real browser.

Built with [Claude Code](https://claude.com/claude-code).

## License

MIT
