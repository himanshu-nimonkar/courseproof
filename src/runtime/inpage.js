// Runs inside every course frame before the course's own scripts.
// 1. A stand-in LMS (SCORM 1.2 and 2004) that records what the course reports.
// 2. Probes: which elements listen for which events, long timers, media that starts by script.
// The function is serialized into the page, so it must not use anything from outside its body.
export function installRuntime() {
  if (window.__cp) return;
  const KEY = '__cp_lms';
  const load = () => {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || { data: {}, calls: [] }; } catch { return { data: {}, calls: [] }; }
  };
  const top = window.top === window;
  if (top) {
    const store = load();
    const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(store)); } catch { /* storage off */ } };
    const defaults = {
      'cmi.core.lesson_status': 'not attempted', 'cmi.core.entry': 'ab-initio', 'cmi.core.student_name': 'Learner, Test',
      'cmi.core.student_id': 'learner', 'cmi.core.lesson_mode': 'normal', 'cmi.core.credit': 'credit',
      'cmi.completion_status': 'unknown', 'cmi.success_status': 'unknown', 'cmi.entry': 'ab-initio',
      'cmi.learner_name': 'Learner, Test', 'cmi.learner_id': 'learner', 'cmi.mode': 'normal', 'cmi.credit': 'credit',
    };
    const get = (name) => String(store.data[name] ?? defaults[name] ?? (name.endsWith('._count') ? '0' : ''));
    const log = (fn, name, value) => { if (store.calls.length < 2000) store.calls.push([fn, name ?? '', value ?? '']); save(); };
    const ok = (fn) => () => { log(fn); return 'true'; };
    const set = (fn) => (name, value) => { store.data[name] = String(value); log(fn, name, String(value)); return 'true'; };
    const read = (fn) => (name) => { log(fn, name); return get(name); };
    const zero = () => '0';
    const blank = () => '';
    const api12 = {
      LMSInitialize: ok('LMSInitialize'), LMSFinish: ok('LMSFinish'), LMSCommit: ok('LMSCommit'),
      LMSGetValue: read('LMSGetValue'), LMSSetValue: set('LMSSetValue'),
      LMSGetLastError: zero, LMSGetErrorString: blank, LMSGetDiagnostic: blank,
    };
    const api2004 = {
      Initialize: ok('Initialize'), Terminate: ok('Terminate'), Commit: ok('Commit'),
      GetValue: read('GetValue'), SetValue: set('SetValue'),
      GetLastError: zero, GetErrorString: blank, GetDiagnostic: blank,
    };
    // As in a real LMS, the API is in a window above the course, never in the course's own window.
    // A course that declares `var API = null`, or only looks in parent windows, then works as it would live.
    const lmsWindow = { API: api12, API_1484_11: api2004, opener: null, closed: false, focus() {}, blur() {}, close() {}, postMessage() {} };
    lmsWindow.parent = lmsWindow;
    lmsWindow.top = lmsWindow;
    Object.defineProperty(window, 'parent', { configurable: true, get: () => lmsWindow });
    window.__cpLms = store;
  }

  const events = new WeakMap();
  const globalEvents = new Set();
  const cp = {
    timers: [],
    played: [],
    opened: [],
    events: (el) => [...(events.get(el) ?? [])],
    globalEvents: () => [...globalEvents],
  };
  window.__cp = cp;
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function patched(type, listener, options) {
    try {
      if (this instanceof Element) {
        if (!events.has(this)) events.set(this, new Set());
        events.get(this).add(type);
        if (this === document.body || this === document.documentElement) globalEvents.add(type);
      } else if (this === window || this === document) globalEvents.add(type);
    } catch { /* never break the course */ }
    return add.call(this, type, listener, options);
  };
  for (const name of ['setTimeout', 'setInterval']) {
    const original = window[name];
    window[name] = function patched(handler, delay, ...rest) {
      if (delay >= 5000 && cp.timers.length < 50) cp.timers.push({ kind: name, delay, code: String(handler).slice(0, 300) });
      if (name === 'setInterval' && delay === 1000 && cp.timers.length < 50) cp.timers.push({ kind: 'tick', delay, code: String(handler).slice(0, 300) });
      return original.call(window, handler, delay, ...rest);
    };
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function patched(...args) {
    if (!this.muted && !(navigator.userActivation && navigator.userActivation.isActive)) {
      cp.played.push({ src: this.currentSrc || this.src || '', tag: this.tagName.toLowerCase() });
    }
    return play.apply(this, args);
  };
  // Courses often open lessons in a popup. Keep them in this window so they are checked too.
  window.open = (url) => {
    if (url) {
      const target = new URL(url, location.href);
      cp.opened.push(target.href);
      if (target.origin === location.origin) location.assign(target.href);
    }
    return window;
  };
  window.close = () => {};
}
