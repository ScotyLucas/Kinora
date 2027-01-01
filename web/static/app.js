/* Kinora web client – vanilla JS, hash routing, no build step. */
'use strict';

// ===================================================================== strings
// Every user-visible text lives in a language file: the built-in ones are i18n/<code>.js, the ones an admin
// imported or edited (Admin → Settings → Languages) come from /i18n/custom.js and override a built-in language key by key.
// Language files are pure data: "{0}", "{1}"… are arguments, "{0:00}" pads a number to two digits, and an
// object with "one"/"other"/"=0"… keys picks a plural form by the first argument. Hungarian is the base
// language; any other falls back to English, then to Hungarian.
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const PLURAL_KEY = /^(=\d+|zero|one|two|few|many|other)$/;
const isPluralVal = v => isObj(v) && 'other' in v && Object.keys(v).every(k => PLURAL_KEY.test(k));
const isTemplateVal = v => typeof v === 'string' ? /\{\d(:0+)?\}/.test(v) : isPluralVal(v);
function mergeStrings(a, b) {
  const o = Object.assign({}, a);
  for (const [k, v] of Object.entries(b || {})) {
    if (k === 'srvRe' && Array.isArray(v) && Array.isArray(o[k])) {
      // patterns merge by pattern: the more specific language's come first
      const mine = new Set(v.map(p => Array.isArray(p) && p[0]));
      o[k] = [...v, ...o[k].filter(p => !(Array.isArray(p) && mine.has(p[0])))];
    } else o[k] = isObj(v) && isObj(o[k]) && !isPluralVal(v) ? mergeStrings(o[k], v) : v;
  }
  return o;
}
const I18N = (() => {
  const all = {};
  for (const l of Object.values(window.KINORA_I18N || {})) if (l && l.code && isObj(l.strings)) all[l.code] = Object.assign({ builtin: true }, l);
  for (const l of window.KINORA_I18N_CUSTOM || []) {
    if (!l || !l.code || !isObj(l.strings)) continue;
    const b = all[l.code];
    all[l.code] = b ? Object.assign({}, b, { name: l.name || b.name, strings: mergeStrings(b.strings, l.strings), custom: l, original: b })
      : Object.assign({}, l, { custom: l });
  }
  return all;
})();
const LANGS = Object.values(I18N).sort((a, b) => (b.builtin ? 1 : 0) - (a.builtin ? 1 : 0) || (a.builtin && b.builtin ? 0 : a.name.localeCompare(b.name))).map(l => [l.code, l.name]);
const LANG = (() => {
  const ok = l => !!l && !!I18N[l];
  const saved = localStorage.getItem('kinora-lang');
  if (ok(saved)) return saved;
  for (const l of navigator.languages || [navigator.language || '']) { const c = String(l).toLowerCase(); if (ok(c)) return c; if (ok(c.slice(0, 2))) return c.slice(0, 2); }
  return I18N.en ? 'en' : 'hu';
})();
const okLocale = l => { try { return Intl.NumberFormat.supportedLocalesOf([l]).length > 0; } catch { return false; } };
// Raw (uncompiled) strings of a language with its fallbacks, as the language editor and the export see them.
const langChain = code => [...new Set(['hu', code === 'hu' ? null : 'en', code])].filter(c => c && I18N[c]).map(c => I18N[c].strings);
function compileTemplate(s) {
  return (...a) => String(s).replace(/\{(\d)(?::(0+))?\}/g, (_, i, pad) => {
    let v = a[i];
    if (Array.isArray(v)) v = v.join(', ');
    v = v == null ? '' : String(v);
    return pad ? v.padStart(pad.length, '0') : v;
  });
}
function compileStrings(chain) {
  const base = chain[0] || {};
  const raw = chain.reduce(mergeStrings, {});
  const locale = typeof raw.locale === 'string' && okLocale(raw.locale) ? raw.locale : (okLocale(base.locale) ? base.locale : 'hu-HU');
  const pr = new Intl.PluralRules(locale);
  const fn = v => {
    if (!isPluralVal(v)) return compileTemplate(typeof v === 'string' ? v : '');
    const f = {};
    for (const k in v) f[k] = compileTemplate(v[k]);
    return (...a) => (f['=' + a[0]] || f[pr.select(Number(a[0]))] || f.other)(...a);
  };
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    // a key is a function when it is one in the base language, whatever the translation looks like
    const want = k in base ? isTemplateVal(base[k]) : isTemplateVal(v);
    out[k] = want ? fn(typeof v === 'string' || isPluralVal(v) ? v : base[k]) : v;
  }
  out.locale = locale;
  // the most specific language's patterns win; its fallbacks' patterns still apply after them
  out.srvRe = [];
  for (const s of chain.slice().reverse()) for (const p of Array.isArray(s.srvRe) ? s.srvRe : []) {
    try { if (Array.isArray(p) && typeof p[0] === 'string') out.srvRe.push([new RegExp(p[0], 's'), compileTemplate(p[1] == null ? '' : p[1])]); } catch { /* skip an invalid pattern */ }
  }
  return out;
}
const T = compileStrings(langChain(LANG));
document.documentElement.lang = LANG;
function setLang(l) { if (l === LANG) return; localStorage.setItem('kinora-lang', l); location.reload(); }
function langSwitch(titled = true) { // titled: false under a heading that already says "Language"
  return h('label.lang-switch.lang-select', { onclick: e => e.stopPropagation() }, titled && h('span.small.muted', null, T.language),
    h('select', { 'aria-label': T.language, onchange: e => setLang(e.target.value) }, LANGS.map(([c, name]) => h('option', { value: c, lang: c, selected: c === LANG }, name))));
}
// Server texts (errors, home rows, playback reasons) are Hungarian; translate the known ones:
// exact match, then the language's patterns, then "known prefix: detail".
function srv(msg) {
  if (typeof msg !== 'string' || !msg || LANG === 'hu') return msg;
  const d = T.srv || {};
  if (d[msg]) return d[msg];
  for (const [re, f] of T.srvRe || []) { const m = msg.match(re); if (m) return f(...m.slice(1)); }
  const i = msg.indexOf(': ');
  if (i > 0 && d[msg.slice(0, i)]) return d[msg.slice(0, i)] + ': ' + srv(msg.slice(i + 2));
  return msg;
}
function ago(s) {
  const m = Math.round(s / 60);
  if (m < 1) return T.agoNow;
  if (m < 60) return T.agoMin(m);
  const hr = Math.round(m / 60);
  return hr < 48 ? T.agoHour(hr) : T.agoDay(Math.round(hr / 24));
}
const lbl = (map, key, fallback) => (map && map[key]) || fallback;
const num = (v, digits) => Number(v).toLocaleString(T.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });

// ===================================================================== helpers
// The packaged apps (Samsung, LG, Titan OS, Android) open this page in app mode: see appshell.js. null in a browser.
const APP = window.KinoraApp || null;
const TV = !!(APP && APP.tv);
const $ = (s, r = document) => r.querySelector(s);
const app = () => document.getElementById('app');

/** h('div.class', {attr|onEvent}, ...children) – tiny DOM builder (text is always escaped). */
const tok = n => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)) || 0;
function h(tag, props, ...kids) {
  const [t, ...cls] = tag.split('.');
  const e = document.createElement(t || 'div');
  if (cls.length) e.className = cls.join(' ');
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = (e.className ? e.className + ' ' : '') + v;
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else if (['value', 'checked', 'disabled', 'selected', 'textContent', 'htmlFor'].includes(k)) e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
  }
  add(e, kids);
  return e;
}
/** put(el, ...kids) – replaceChildren that drops false/null/undefined/'' (no raw "false" on screen). */
function put(el, ...kids) { el.textContent = ""; return add(el, kids); }
function add(e, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false || k === '') continue;
    e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return e;
}
const ICONS = {
  play: 'M8 5v14l11-7z', pause: 'M7 5h4v14H7zM13 5h4v14h-4z', back: 'M19 12H5M11 6l-6 6 6 6', more: 'M12 7a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 6.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 6.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3z',
  check: 'M5 12.5l4.5 4.5L19 7.5', heart: 'M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z', star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
  rw: 'M4.5 12a7.5 7.5 0 102.2-5.3L4.5 9M4.5 4.5V9H9', ff: 'M19.5 12a7.5 7.5 0 11-2.2-5.3L19.5 9M19.5 4.5V9H15',
  vol: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM15.5 9.5a3.5 3.5 0 010 5M18.5 6.8a7.5 7.5 0 010 10.4', mute: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 10l4 4M20 10l-4 4',
  fs: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', cc: 'M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2zM10.5 10a2.4 2.4 0 100 4M17 10a2.4 2.4 0 100 4',
  gear: 'M4 7h9M17 7h3M15 5v4M4 12h3M11 12h9M9 10v4M4 17h11M19 17h1M17 15v4',
  info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5v.5', next: 'M6 6l8 6-8 6zM17 6v12', chat: 'M4 5h16v11H9l-5 4z', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
  eyeOff: 'M3 3l18 18M10.6 6.1A10 10 0 0112 6c6 0 10 6 10 6a17 17 0 01-3 3.5M6.6 7.6C3.8 9.3 2 12 2 12s4 7 10 7a9.5 9.5 0 004.4-1.1', plus: 'M12 5v14M5 12h14', dl: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  lock: 'M7 11V8a5 5 0 0110 0v3M5 11h14v10H5z', people: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20c0-4 3-6 7-6s7 2 7 6M16 4.5a3.5 3.5 0 010 6.5M18 14c2.5.6 4 2.6 4 6', tag: 'M3 12V4h8l10 10-8 8z M7.5 8.5h.01',
  pip: 'M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2zM12.5 12.5h5.5v3.5h-5.5z', list: 'M4 6h16M4 12h16M4 18h10', pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  cast: 'M3 18a3 3 0 013 3M3 14a7 7 0 017 7M3 10a11 11 0 0111 11M3 7V5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2h-4', share: 'M12 4v11M8 8l4-4 4 4M5 13v6a1 1 0 001 1h12a1 1 0 001-1v-6',
  x: 'M6 6l12 12M18 6L6 18', chevDown: 'M6 9l6 6 6-6', chevUp: 'M6 15l6-6 6 6', filter: 'M4 5h16l-6 8v6l-4-2v-4z',
  film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4', tv: 'M3 6h18v12H3zM8 21h8M12 18v3M9 3l3 3 3-3',
  search: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM20 20l-4.8-4.8', sortAsc: 'M4 7h5M4 12h8M4 17h11M18 19V5M15 8l3-3 3 3', sortDesc: 'M4 7h11M4 12h8M4 17h5M18 5v14M15 16l3 3 3-3',
};
function icon(name, fill) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name] || '');
  const solid = fill ?? ['play', 'pause', 'next', 'star'].includes(name);
  p.setAttribute('fill', solid ? 'currentColor' : 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', solid ? '0' : '2');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(p);
  return svg;
}
// The one search field: lens, the input, a "/" hint while empty, and a clear button once there's text.
function searchField(input, cls) {
  const clear = h('button.sf-clear', { type: 'button', 'aria-label': T.clearSearch, onclick: () => {
    input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); input.focus();
  } }, icon('x'));
  return h('div.search-field' + (cls ? '.' + cls : ''), null, icon('search'), input, h('kbd', { 'aria-hidden': 'true' }, '/'), clear);
}
// "/" jumps to the page's own search (the library filter first, then the header).
document.addEventListener('keydown', e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  const f = document.querySelector('.toolbar .search-field input, .disc-bar .search-field input') || document.querySelector('.search-box input');
  if (f && f.offsetParent) { e.preventDefault(); f.focus(); }
});
function toast(msg, err) {
  const box = document.getElementById('toasts');
  for (const old of [...box.children]) if (old.textContent === msg) old.remove();
  while (box.children.length >= 3) box.firstChild.remove();
  const t = h('div.toast' + (err ? '.err' : ''), { role: err ? 'alert' : 'status' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), err ? 6000 : 3200);
}
const fmtTime = s => {
  s = Math.max(0, Math.floor(s || 0));
  const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
  return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
};
const fmtRuntime = sec => { if (sec < 60) return T.sec(Math.round(sec)); const m = Math.round(sec / 60); return T.hm(Math.floor(m / 60), m % 60); };
const fmtBytes = b => { if (!b) return '0 B'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; const i = Math.min(4, Math.floor(Math.log(b) / Math.log(1024))); return num(b / 1024 ** i, i ? 1 : 0) + ' ' + u[i]; };
const resLabel = (w, hgt) => (hgt >= 1600 || w >= 3200) ? '4K' : (hgt >= 900 || w >= 1800) ? '1080p' : (hgt >= 650 || w >= 1200) ? '720p' : hgt ? 'SD' : '';
const imgURL = (it, kind) => `/api/images/${it.id}/${kind}?v=${it.updated_at || 0}`;
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
const qrImg = text => {
  try { const q = qrcode(0, 'M'); q.addData(text); q.make(); return h('div.qr', null, h('img', { src: q.createDataURL(5, 2), alt: 'QR: ' + text })); }
  catch { return h('div'); }
};
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast(T.copied); }
  catch { prompt(T.copy, t); }
}

// ===================================================================== API
class HTTPError extends Error { constructor(status, msg, body) { super(msg); this.status = status; this.body = body; } }
async function api(method, path, body, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      method, credentials: 'same-origin', keepalive: !!opts.keepalive,
      headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-Kinora-Lang': LANG } : { 'X-Kinora-Lang': LANG },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (!opts.quiet) toast(T.netErr, true);
    throw e;
  }
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('json')) data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = srv(data && data.error) || `HTTP ${res.status}`;
    if (res.status === 401 && !opts.noRedirect) { state.me = null; go('#/login'); }
    else if (res.status === 428 && !opts.noRedirect) { go('#/profiles'); }
    else if (!opts.quiet && !(opts.page && res.status === 404)) toast(msg, true); // page: the not-found page says it already
    throw new HTTPError(res.status, msg, data);
  }
  return data;
}
const GET = (p, o) => api('GET', p, undefined, o);
const POST = (p, b = {}, o) => api('POST', p, b, o);

// ===================================================================== state & router
const state = { status: null, me: null, facets: null, libs: null, cleanup: [], gen: 0 };
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
function onCleanup(f) { state.cleanup.push(f); }
function parseHash() {
  const raw = location.hash.slice(1) || '/';
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), q: new URLSearchParams(qs || '') };
}

// a deep link (e.g. #/quickconnect?code=…) survives the login and profile screens
function rememberAfter(hash) { try { sessionStorage.setItem('kinora.after', hash); } catch { /* storage blocked */ } }
function takeAfter() {
  let v = null;
  try { v = sessionStorage.getItem('kinora.after'); sessionStorage.removeItem('kinora.after'); } catch { /* storage blocked */ }
  return v;
}

async function loadMe() {
  try { state.me = await GET('/api/me', { noRedirect: true, quiet: true }); }
  catch { state.me = null; }
  return state.me;
}

// Snowfall: small white flakes drift down over the screens outside the player. A profile setting (off by default);
// the canvas lets every click through, stops while a player is open and is left out under "reduce motion".
const snow = (() => {
  let cv = null, raf = 0, flakes = [], last = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const size = () => {
    const r = Math.min(devicePixelRatio || 1, 2);
    cv.width = innerWidth * r; cv.height = innerHeight * r;
    cv.getContext('2d').setTransform(r, 0, 0, r, 0, 0);
    const n = Math.round(Math.min(90, innerWidth * innerHeight / 16000));
    while (flakes.length < n) flakes.push(flake(true));
    flakes.length = n;
  };
  const flake = anywhere => ({ x: Math.random() * innerWidth, y: anywhere ? Math.random() * innerHeight : -6, r: 1 + Math.random() * 2.2,
    v: 25 + Math.random() * 45, sway: Math.random() * 6.3, a: .45 + Math.random() * .5 });
  const frame = t => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((t - (last || t)) / 1000, .1); last = t;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, innerWidth, innerHeight);
    if (document.querySelector('.player')) return; // films and episodes play without snow
    c.fillStyle = '#fff';
    for (const f of flakes) {
      f.y += f.v * dt; f.sway += dt * .8; f.x += Math.sin(f.sway) * 12 * dt;
      if (f.y > innerHeight + 6) Object.assign(f, flake(false));
      c.globalAlpha = f.a; c.beginPath(); c.arc(f.x, f.y, f.r, 0, 6.2832); c.fill();
    }
  };
  const update = () => {
    const on = !!state.me?.profile && state.me.profile.snow === true && !still.matches;
    if (on && !cv) {
      cv = h('canvas.snow', { 'aria-hidden': 'true' });
      document.body.append(cv); size(); addEventListener('resize', size); last = 0; raf = requestAnimationFrame(frame);
    } else if (!on && cv) {
      cancelAnimationFrame(raf); removeEventListener('resize', size); cv.remove(); cv = null; flakes = [];
    }
  };
  still.addEventListener?.('change', update);
  return update;
})();

// Back and Forward return to where a page was left: how far it was scrolled, how much of a growing list was loaded
// and, for a remote or keyboard, which card was lit. Kept per history entry; a link always opens a page at its top.
try { history.scrollRestoration = 'manual'; } catch { /* the browser's own way is only less exact */ }
const places = new Map(); // key of a history entry → { y, loaded, item }
let placeKey = '', placeSeq = Date.now();
function changePlace() {
  const known = history.state && history.state.k;
  if (known && known === placeKey) return null; // the same page painted again
  if (placeKey) {
    const lit = document.activeElement?.closest('.card'), byKey = TV || lit?.matches(':focus-visible');
    places.set(placeKey, { y: window.scrollY, loaded: state.loaded ? state.loaded() : 0, item: byKey && lit?._item ? lit._item.id : 0 });
  }
  placeKey = known || String(++placeSeq);
  if (!known) history.replaceState({ ...history.state, k: placeKey }, '');
  return places.get(placeKey) || null;
}
// parts of a page may still be loading, so the scroll is tried again for a moment, until the viewer moves
function returnToPlace(at, gen) {
  const until = Date.now() + 2000, moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  let moved = false;
  const stop = () => { moved = true; moves.forEach(m => removeEventListener(m, stop, true)); };
  moves.forEach(m => addEventListener(m, stop, { capture: true, passive: true }));
  if (at.item) [...document.querySelectorAll('main .card')].find(c => c._item && c._item.id === at.item)?.focus({ preventScroll: true });
  const step = () => {
    if (moved || gen !== state.gen) return stop();
    window.scrollTo(0, at.y);
    if (Math.abs(window.scrollY - at.y) > 2 && Date.now() < until) setTimeout(step, 60); else stop();
  };
  step();
}

async function route() {
  if (APP && APP.leaving) return; // walking back to the app's launcher (appshell.js)
  const gen = ++state.gen;
  const at = state.back = changePlace();
  state.loaded = null;
  for (const f of state.cleanup.splice(0)) { try { f(); } catch { /* ignore */ } }
  document.querySelectorAll('.modal-back').forEach(m => m.remove());
  const { parts, q } = parseHash();
  const [p0, p1, p2] = parts;
  document.title = T.appName; // a view with a title of its own (wizard, title page, player, a page heading) sets it again
  if (!state.status) {
    [state.status, state.branding] = await Promise.all([GET('/api/status', { quiet: true }).catch(() => ({})), GET('/api/branding', { quiet: true }).catch(() => null)]);
    applyBranding();
  }
  if (state.status.setup_needed) { if (p0 !== 'setup') return go('#/setup'); return viewSetup(); }
  if (p0 === 'setup' && !p1) return go('#/login');
  if (p0 === 'join' && p1) return viewJoin(p1);
  if (p0 === 'setpw' && p1) return viewSetPassword(p1);
  if (!state.me) await loadMe();
  snow();
  if (!state.me) {
    if (p0 !== 'login') { if (p0 === 'quickconnect' || p0 === 'party') rememberAfter(location.hash); return go('#/login'); } // a shared party link survives the login
    const code = state.status.quickconnect_enabled && (p1 === 'code' || (TV && p1 !== 'password'));
    return code ? viewLoginCode() : viewLogin();
  }
  if (p0 === 'login') return go('#/profiles');
  // the first-run wizard comes right after the admin account, before any profile is picked
  if (p0 === 'setup') return state.me.user.is_admin ? viewWizard(p1) : go('#/home');
  if (p0 === 'quickconnect' && state.me.profile) return viewQuickConnect(q.get('code') || '');
  if ((p0 === 'quickconnect' || p0 === 'party') && !state.me.profile) rememberAfter(location.hash);
  if (p0 === 'profiles' || !state.me.profile) return viewProfiles(p1 === 'edit');
  if (DEV) deviceSync(); else dlWatch(false);
  try {
    await routeView(p0, p1, p2, q);
    if (gen === state.gen) { titleFromHeading(); if (at) returnToPlace(at, gen); }
  } catch (e) {
    if (!(e instanceof HTTPError)) console.error(e);
    else if (e.status === 404 && gen === state.gen) notFoundView(); // a removed title, or one this profile may not see
  }
}
async function routeView(p0, p1, p2, q) {
  switch (p0) {
    case undefined: case 'home': return await viewHome();
    case 'library': return await viewLibrary(+p1, q);
    case 'item': return await viewItem(+p1);
    case 'play': return await viewPlayer(+p1, q);
    case 'search': return await viewSearch(q.get('q') || '');
    case 'collections': return p1 === 'new' ? await viewCollectionEdit(null, q) : p2 === 'edit' ? await viewCollectionEdit(+p1) : p1 ? await viewCollection(+p1) : await viewCollections();
    case 'downloads': return await viewDownloads();
    case 'discover': return p1 === 'person' ? await viewDiscPerson(+p2) : p1 === 'collection' ? await viewDiscCollection(+p2) : await viewDiscover(q);
    case 'requests': return await viewRequests();
    case 'party': return await viewPartyJoin(p1);
    case 'admin': return await viewAdmin(p1 || 'dash', p2);
    case 'account': return await viewAccount();
    case 'journal': return await viewJournal(q);
    case 'person': return await viewPerson(+p1);
    case 'resume': return await resumeLast();
    default: return go('#/home');
  }
}
// the app's "Resume" shortcut: the first title of Continue watching, or home when there is none
async function resumeLast() {
  const r = await GET('/api/home', { quiet: true }).catch(() => null);
  const row = r && (r.rows || []).find(x => x.id === 'continue');
  const it = row && (row.items || [])[0];
  location.replace(it ? `#/play/${it.id}` : '#/home');
}
// haptic feedback in the Android app (a no-op elsewhere): light | medium | heavy | tick | success | error
const buzz = kind => APP?.haptic?.(kind);
// a page with a heading of its own names the browser tab and its history entry ("Filmek – Kinora")
function titleFromHeading() {
  if (document.title !== T.appName) return;
  const h1 = document.querySelector('main .page-head h1, main .a-head h1');
  const t = h1 && h1.textContent.trim();
  if (t) document.title = t + ' – ' + T.appName;
}
function notFoundView() {
  const main = shell('');
  main.append(h('div.page-head', null, h('h1', null, T.notFoundTitle)), h('p.empty', null, T.notFoundLede),
    h('p', null, h('a.btn.primary', { href: '#/home' }, T.backHome)));
}
// D-pad / arrow-key navigation: move focus to the nearest focusable element in that direction.
function spatialNav(e) {
  const dir = { ArrowLeft: 'l', ArrowRight: 'r', ArrowUp: 'u', ArrowDown: 'd' }[e.key];
  if (!dir || e.altKey || e.ctrlKey || e.metaKey) return;
  const a = document.activeElement;
  if (a && a.matches('input, textarea, select, [contenteditable], .timeline, video') && !(TV && tvLeavesField(a, dir))) return;
  const player = document.querySelector('.player');
  // the player owns its keys; on a TV the arrows move between its controls while they are on screen
  if (player && !document.querySelector('.modal-back') && !(TV && !player.classList.contains('idle') && a && a !== document.body && a !== player.querySelector('video') && player.contains(a))) return;
  const scope = document.querySelector('.modal-back .modal') || document.querySelector('.menu-pop.floating') ||
    (TV && (document.querySelector('.menu-pop:not(.hidden)') || (player && (player.querySelector('.p-pop:not(.hidden)') || player)))) || document;
  const focusables = [...scope.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')]
    .filter(el => el !== a && !el.disabled && el.offsetParent !== null && !el.closest('.hidden, [inert]'));
  if (!a || a === document.body || !scope.contains(a)) {
    const first = scope.querySelector('.card, .who-item') || focusables[0];
    if (first) { e.preventDefault(); first.focus(); }
    return;
  }
  const r = a.getBoundingClientRect();
  const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
  let best = null, bs = Infinity;
  for (const el of focusables) {
    const b = el.getBoundingClientRect();
    if (!b.width && !b.height) continue;
    const dx = (b.left + b.right) / 2 - cx, dy = (b.top + b.bottom) / 2 - cy;
    let main, cross;
    if (dir === 'l') { if (b.right > r.left + 1) continue; main = -dx; cross = Math.abs(dy); }
    else if (dir === 'r') { if (b.left < r.right - 1) continue; main = dx; cross = Math.abs(dy); }
    else if (dir === 'u') { if (b.bottom > r.top + 1) continue; main = -dy; cross = Math.abs(dx); }
    else { if (b.top < r.bottom - 1) continue; main = dy; cross = Math.abs(dx); }
    const score = main + cross * 2.5;
    if (score < bs) { bs = score; best = el; }
  }
  if (best) { e.preventDefault(); best.focus(); best.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
// TV: a remote has no Tab key, so the arrows also leave a field: up/down always, left/right at the ends of the text.
function tvLeavesField(a, dir) {
  if (a.matches('.timeline, input[type=range]')) return dir === 'u' || dir === 'd';
  if (a.matches('select, video, input[type=checkbox], input[type=radio]')) return true;
  if (dir === 'u' || dir === 'd') return true;
  let at = null, len = 0;
  try { at = a.selectionStart; len = (a.value || '').length; } catch { /* no caret on this input type */ }
  if (at == null) return true;
  return dir === 'l' ? at === 0 : at === len;
}
document.addEventListener('keydown', spatialNav);
window.addEventListener('hashchange', route);
window.addEventListener('DOMContentLoaded', route);

// ===================================================================== layout
function shell(active, ...content) {
  const me = state.me, p = me.profile;
  const root = app();
  put(root);
  const libsNav = h('span');
  const searchInput = h('input', { type: 'search', placeholder: T.searchPh, 'aria-label': T.searchPh, value: active === 'search' ? (parseHash().q.get('q') || '') : '' });
  // the first search adds one history entry; refining it replaces that entry, so Back leaves the search
  const goSearch = v => {
    const hash = '#/search?q=' + encodeURIComponent(v);
    if (location.hash === hash) return;
    if (active === 'search') { history.replaceState(history.state, '', hash); route(); } else location.hash = hash;
  };
  searchInput.addEventListener('input', debounce(() => {
    const v = searchInput.value.trim();
    if (v.length >= 2) goSearch(v);
  }, 300));
  searchInput.addEventListener('keydown', e => { if (e.key === 'Enter' && searchInput.value.trim()) goSearch(searchInput.value.trim()); });
  // the menu in groups: the profile's own lists, joining from elsewhere, the profile and the account, leaving.
  // In a browser Downloads lives here (files fetched now and then); in the phone app it is offline viewing and stays in the top menu.
  const mItem = (href, label, on) => h('a' + (on ? '.on' : ''), { role: 'menuitem', href, 'aria-current': on ? 'page' : null }, label);
  const menuPop = h('div.menu-pop.hidden', { role: 'menu' },
    mItem('#/journal', T.journal, active === 'journal'),
    me.can_request && mItem('#/requests', T.myRequests, active === 'requests'),
    !DEV && h('a.menu-dl' + (active === 'downloads' ? '.on' : ''), { role: 'menuitem', href: '#/downloads', 'aria-current': active === 'downloads' ? 'page' : null }, T.downloads),
    h('hr'),
    h('a', { role: 'menuitem', href: '#/party' }, T.joinParty),
    !p.is_kids && !me.profile_locked && h('a', { role: 'menuitem', href: '#/quickconnect' }, T.connectDevice),
    h('hr'),
    h('button', { role: 'menuitem', onclick: () => POST('/api/profiles/leave').then(() => { state.me.profile = null; go('#/profiles'); }) }, T.switchProfile),
    mItem('#/account', T.account, active === 'account'),
    langSwitch(),
    h('hr'),
    APP && APP.canSwitchServer && h('button', { role: 'menuitem', onclick: () => APP.switchServer(T.leavingApp) }, T.switchServer),
    h('button', { role: 'menuitem', onclick: () => POST('/api/logout').then(() => { state.me = null; go('#/login'); }) }, T.logout));
  const avatarBtn = h('button.avatar', { style: { background: p.color }, 'aria-label': p.name, 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: e => {
    e.stopPropagation();
    const open = menuPop.classList.toggle('hidden') === false;
    avatarBtn.setAttribute('aria-expanded', String(open));
  } }, p.name.slice(0, 1).toUpperCase());
  const closeMenu = () => { menuPop.classList.add('hidden'); avatarBtn.setAttribute('aria-expanded', 'false'); };
  // Escape closes the open menu and hands focus back to the button that opened it
  const escMenu = e => { if (e.key === 'Escape' && !menuPop.classList.contains('hidden')) { closeMenu(); avatarBtn.focus(); } };
  document.addEventListener('click', closeMenu);
  document.addEventListener('keydown', escMenu);
  onCleanup(() => { document.removeEventListener('click', closeMenu); document.removeEventListener('keydown', escMenu); });
  const top = h('header.top' + (active === 'home' ? '' : '.solid') + (active === 'admin' ? '.top-admin' : ''), null,
    brandMark('a'),
    active === 'admin' ? adminTopNav() : h('nav.nav', { 'aria-label': T.mainMenu },
      h('a' + (active === 'home' ? '.on' : ''), { href: '#/home' }, T.home),
      libsNav,
      h('a' + (active === 'collections' ? '.on' : ''), { href: '#/collections' }, T.collections),
      me.can_request && h('a' + (active === 'discover' ? '.on' : ''), { href: '#/discover' }, T.discover),
      DEV && h('a' + (active === 'downloads' ? '.on' : ''), { href: '#/downloads' }, T.downloads),
      me.user.is_admin && h('a', { href: '#/admin' }, T.admin)),
    active === 'admin' ? h('a.a-exit', { href: '#/home' }, icon('back'), h('span', null, T.adBack)) : searchField(searchInput, 'search-box'),
    h('div.menu', null, avatarBtn, menuPop));
  if (active === 'home') { // over the hero the bar is see-through; once scrolled it gets a fill so rows don't show through it
    const onScroll = () => top.classList.toggle('solid', window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    onCleanup(() => window.removeEventListener('scroll', onScroll));
  }
  // a phone: the two-row bar slides away while the page is read downwards and comes back on the first move up
  // (or when focus reaches it), so it does not hold a fifth of the screen the whole time
  const narrow = matchMedia('(max-width: 760px)');
  let lastY = window.scrollY;
  const onTuck = () => {
    const y = window.scrollY, dy = y - lastY;
    lastY = y;
    const keep = !narrow.matches || document.documentElement.classList.contains('tv') ||
      top.contains(document.activeElement) || !menuPop.classList.contains('hidden') || y < top.offsetHeight;
    if (keep || dy < -4) top.classList.remove('tucked');
    else if (dy > 4) top.classList.add('tucked');
  };
  const untuck = () => top.classList.remove('tucked');
  window.addEventListener('scroll', onTuck, { passive: true });
  top.addEventListener('focusin', untuck);
  onCleanup(() => window.removeEventListener('scroll', onTuck));
  const main = h('main', null, content);
  root.append(top, main);
  dlBadge();
  const fit = () => fitTopNav(top);
  let fitRaf = 0;
  const onResize = () => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(fit); };
  addEventListener('resize', onResize);
  onCleanup(() => { removeEventListener('resize', onResize); cancelAnimationFrame(fitRaf); });
  document.fonts?.ready.then(fit);
  (state.libs ? Promise.resolve(state.libs) : GET('/api/libraries').then(l => (state.libs = l))).then(libs => {
    // up to three libraries sit in the menu by name; past that one "Libraries" entry opens a list of them,
    // so the menu stays one line (the entry shows the open library's name while one is open)
    if (libs.length <= 3) libsNav.replaceWith(...libs.map(l => h('a' + (active === 'lib' + l.id ? '.on' : ''), { href: '#/library/' + l.id }, l.name)));
    else {
      const cur = libs.find(l => active === 'lib' + l.id);
      const btn = h('button.nav-drop' + (cur ? '.on' : ''), { 'aria-haspopup': 'menu', onclick: e => {
        e.stopPropagation();
        popMenu(btn, libs.map(l => [l.name, () => go('#/library/' + l.id)]));
      } }, cur ? cur.name : T.libraries, icon('chevDown'));
      libsNav.replaceWith(btn);
    }
    fit();
  }).catch(() => {});
  window.scrollTo(0, 0);
  return main;
}

// When the menu's links no longer fit on one line beside the logo and the search (a narrow window, many libraries),
// the menu moves to a row of its own and scrolls sideways, as on a phone, instead of wrapping its last links under the first.
function fitTopNav(top) {
  const nav = top.querySelector('.nav');
  if (!nav || !top.isConnected) return;
  top.classList.remove('stack');
  const links = nav.children;
  top.classList.toggle('stack', links.length > 1 && links[links.length - 1].offsetTop > links[0].offsetTop + 1);
  document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px');
  revealActiveNav(top);
}
// on a phone the menu scrolls sideways; keep the current page's link in view instead of cut off at the edge
function revealActiveNav(top) {
  const nav = top.querySelector('.nav'), a = nav && nav.querySelector('.on');
  if (!a || nav.scrollWidth <= nav.clientWidth) return;
  const r = a.getBoundingClientRect(), nr = nav.getBoundingClientRect();
  if (r.left < nr.left || r.right > nr.right) nav.scrollLeft += r.left - nr.left - (nr.width - r.width) / 2;
}

// focus goes to the element marked data-focus, else to the first control
function modal(title, body, actions, onClose) {
  const back = h('div.modal-back', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  let closed = false;
  const close = () => { if (closed) return; closed = true; back.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  onCleanup(close); // leaving the page closes it too
  const esc = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  const box = h('div.modal', null, h('h2', null, title), body, actions && h('div.foot', null, actions(close)));
  back.append(box);
  document.body.append(back);
  setTimeout(() => (box.querySelector('[data-focus]') || box.querySelector('input,select,button') || box).focus(), 30);
  return { close, box };
}
function confirmBox(text, yesLabel = T.delete, body = null) {
  return new Promise(res => {
    modal(text, body, close => [h('button.btn', { onclick: () => { res(false); close(); } }, T.cancel), h('button.btn.primary', { onclick: () => { res(true); close(); } }, yesLabel)], () => res(false));
  });
}

// ===================================================================== auth views
function brandMark(tag) {
  const b = state.branding;
  const name = (b && b.server_name) || T.appName;
  if (b && b.logo_dark) return h(tag + '.logo.has-img', tag === 'a' ? { href: '#/home', 'aria-label': name } : { 'aria-label': name }, h('img', { src: b.logo_dark, alt: name }));
  return h(tag + '.logo', tag === 'a' ? { href: '#/home' } : null, T.appName);
}

// favicon, apple-touch icon and accent colour from the server branding
function applyBranding() {
  const b = state.branding;
  if (!b) return;
  if (b.favicon) document.querySelector('link[rel="icon"]')?.setAttribute('href', b.favicon);
  if (b.icon_192) document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', b.icon_192);
  setAccent(b.accent);
}

// The admin's accent (Admin → Settings → Appearance) with the colours derived from it: the ink on top of it
// (dark on a light accent, near-white on a dark one) and the dimmed variant.
function setAccent(accent) {
  const st = document.documentElement.style;
  if (!accent || !/^#[0-9a-f]{6}$/i.test(accent)) { for (const v of ['--amber', '--amber-ink', '--amber-dim']) st.removeProperty(v); return; }
  const n = parseInt(accent.slice(1), 16), ch = [n >> 16 & 255, n >> 8 & 255, n & 255];
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = 0.2126 * lin(ch[0]) + 0.7152 * lin(ch[1]) + 0.0722 * lin(ch[2]);
  st.setProperty('--amber', accent);
  st.setProperty('--amber-ink', lum > 0.18 ? '#2b1c00' : '#fff8ee');
  st.setProperty('--amber-dim', '#' + ch.map(c => Math.round(c * 0.69).toString(16).padStart(2, '0')).join(''));
}

// An app (Android, TV) stays open for days: pick up an accent the admin changed meanwhile.
let brandingCheckedAt = Date.now();
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || Date.now() - brandingCheckedAt < 60000) return;
  brandingCheckedAt = Date.now();
  const b = await GET('/api/branding', { quiet: true }).catch(() => null);
  if (b && (b.accent || '') !== ((state.branding && state.branding.accent) || '')) { state.branding = b; applyBranding(); }
});

// Sign-in and setup pages: the brand and the language picker share the top line, so a visitor
// who doesn't read the default language finds the switch before the form, not under it.
function authHead() { return h('div.auth-head', null, brandMark('span'), langSwitch(false)); }

function authPage(title, lede, form) {
  put(app(), h('div.center', null, h('div.auth', null, authHead(), h('h1', null, title), h('p.lede', null, lede), form,
    APP && APP.canSwitchServer && h('button.btn.ghost.wide.app-switch', { type: 'button', onclick: () => APP.switchServer(T.leavingApp) }, T.switchServer))));
  setTimeout(() => form.querySelector('input')?.focus(), 30);
}
function field(label, input, hint) { return h('label.field', null, h('span', null, label), input, hint && h('div.hint', { class: 'mt1' }, hint)); }

function viewSetup() {
  // opened from outside the local network: the server refuses the setup (KINORA_ALLOW_REMOTE_SETUP=1 allows it)
  const blocked = !!(state.status && state.status.setup_blocked);
  const name = h('input', { type: 'text', value: 'Kinora', autocomplete: 'off' });
  const user = h('input', { type: 'text', autocomplete: 'username' });
  const pw = h('input', { type: 'password', autocomplete: 'new-password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const logo = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml' });
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    if (pw.value !== pw2.value) return toast(T.pwMismatch, true);
    await POST('/api/setup', { server_name: name.value, username: user.value, password: pw.value });
    if (logo.files[0]) {
      for (const v of ['dark', 'light']) await uploadLogo(v, logo.files[0]).catch(err => toast(err.message, true));
    }
    state.status = null; await loadMe(); go('#/setup/' + WIZ[0]);
  } }, blocked && h('p.bad', { role: 'alert' }, T.setupBlocked),
  field(T.serverName, name), field(T.username, user), field(T.password, pw), field(T.password2, pw2), field(T.setupLogo, logo, T.logoHint),
  h('button.btn.primary.big', { type: 'submit', class: 'wide', disabled: blocked }, T.createAdmin));
  authPage(T.setupTitle, T.setupLede, form);
}

// ===================================================================== first-run wizard
// After the admin account (viewSetup): media folders → metadata → encoder test → downloads → remote access →
// summary. Every step can be skipped; each one saves through the regular admin endpoints, so whatever is left out
// can be done later on the matching Admin page (the summary links there, the dashboard offers to continue).
const WIZ = ['media', 'metadata', 'hardware', 'downloads', 'remote', 'summary'];

async function viewWizard(step) {
  const i = WIZ.indexOf(step);
  if (i < 0) return go('#/setup/' + WIZ[0]);
  document.title = T.wizDocTitle;
  const body = h('div.wiz-body', { 'aria-busy': 'true', 'data-loading': T.loading });
  const foot = h('div.wiz-foot');
  const names = [T.wizStepAdmin, ...WIZ.map(k => T['wizStep_' + k])];
  put(app(), h('div.center', null, h('div.wiz', null, authHead(),
    h('ol.wiz-steps', { 'aria-label': T.wizProgress(i + 2, names.length) }, names.map((n, j) => h('li' + (j === i + 1 ? '.on' : j <= i ? '.done' : ''),
      { 'aria-current': j === i + 1 ? 'step' : null }, h('span.wiz-dot', { 'aria-hidden': 'true' }, j <= i ? icon('check') : String(j + 1)), h('span.wiz-name', null, n)))),
    h('h1', null, T['wizTitle_' + step]), h('p.lede', null, T['wizLede_' + step]), body, foot)));
  let onNext = null;
  try { onNext = await WIZ_STEPS[step](body); }
  catch (e) { put(body, h('p.bad', { role: 'alert' }, e.message || String(e))); }
  finally { body.removeAttribute('aria-busy'); }
  const nextStep = () => go('#/setup/' + WIZ[i + 1]);
  const last = step === 'summary';
  put(foot,
    i > 0 && h('button.btn.ghost', { onclick: () => go('#/setup/' + WIZ[i - 1]) }, T.wizBack),
    h('span.wiz-gap'),
    !last && h('button.btn.ghost', { onclick: nextStep, title: T.wizSkipHint }, T.wizSkip),
    h('button.btn.primary', { onclick: async e => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        if (onNext && (await onNext()) === false) return; // the step kept the user here (a rejected value)
        if (!last) return nextStep();
        await POST('/api/admin/setup/finish', {});
        go('#/profiles');
      } catch (err) { toast(err.message, true); }
      finally { b.disabled = false; }
    } }, last ? T.wizFinish : T.wizNext));
  body.querySelector('input, select')?.focus();
}

const WIZ_STEPS = {
  // media folders: the libraries so far and an "add" form with the folder picker
  async media(body) {
    if (!state.installMode) state.installMode = (await GET('/api/admin/browse?path=/').catch(() => ({}))).mode || '';
    const list = h('ul.wiz-list', { 'aria-live': 'polite' });
    const render = async () => {
      const libs = await GET('/api/libraries');
      state.libs = null;
      put(list, libs.length ? libs.map(l => h('li', null, icon('check'), ' ', h('b', null, l.name), h('span.muted', null, ' · ' + T.kinds[l.kind]), h('div.small.muted.mono', null, l.path)))
        : h('li.muted.small', null, T.wizNoLibs));
    };
    const name = h('input', { type: 'text' });
    const path = h('input', { type: 'text', placeholder: state.installMode === 'docker' ? '/media/movies' : '' });
    const kind = h('select', null, Object.entries(T.kinds).map(([k, v]) => h('option', { value: k }, v)));
    const lastPart = p => p.split(/[\\/]/).filter(Boolean).pop() || '';
    const addNow = async () => {
      try {
        await POST('/api/libraries', { name: name.value.trim() || lastPart(path.value) || path.value.trim(), path: path.value.trim(), kind: kind.value }, { quiet: true });
      } catch (e) {
        if (e.body && e.body.perm) permDialog(e.body.perm); else toast(e.message, true);
        return false;
      }
      toast(T.wizLibAdded); name.value = ''; path.value = ''; await render();
      return true;
    };
    const add = h('button.btn', { type: 'button', onclick: async () => {
      if (!path.value.trim()) return toast(T.wizPickFolder, true);
      add.disabled = true;
      try { await addNow(); } finally { add.disabled = false; }
    } }, icon('plus'), T.addLibrary);
    await render();
    put(body, list, h('div.a-form.wiz-form', null,
      h('label.field', null, h('span', null, T.libPath), h('div.row-gap', { class: 'nowrap' }, path,
        h('button.btn', { type: 'button', onclick: () => folderPicker(path.value, p => { path.value = p; if (!name.value) name.value = lastPart(p); }) }, T.choose))),
      h('div.hint', { class: 'mt0' }, state.installMode === 'docker' ? T.mediaHintDocker : T.mediaHintNative),
      h('div.grid2', null, field(T.libName, name), field(T.libKind, kind)), h('div.a-form-foot', null, add)));
    // a folder chosen but not added yet goes in with "Next"; a refused one keeps the user on this step
    return async () => { if (path.value.trim()) return addNow(); };
  },

  // metadata: what TMDB adds, how to get a free key, the language; without a key Kinora uses file and folder
  // names and local NFO files
  async metadata(body) {
    const s = await GET('/api/admin/settings');
    const locked = s.env.tmdb_key;
    const key = h('input', { type: 'password', value: s.values.tmdb_key || '', autocomplete: 'off', disabled: !!locked, placeholder: T.wizOptional });
    const lang = h('select', { disabled: !!s.env.metadata_lang }, [['hu-HU', T.langNames.hun], ['en-US', T.langNames.eng], ['de-DE', T.langNames.ger]]
      .map(([v, l]) => h('option', { value: v, selected: (s.values.metadata_lang || 'hu-HU') === v }, l)));
    const status = h('div.key-status', { role: 'status' });
    const test = h('button.btn.small', { type: 'button', onclick: async () => {
      test.disabled = true; status.className = 'key-status'; status.textContent = T.keyTesting;
      try {
        const r = await POST('/api/admin/keytest', { service: 'tmdb', key: key.value });
        status.className = 'key-status ' + (r.ok ? 'ok' : r.state === 'limit' || r.state === 'network' ? 'warn' : 'bad');
        status.textContent = (T[KEY_STATE[r.state]] || T.keyStateError) + (r.detail && !r.ok ? ' (' + srv(r.detail) + ')' : '');
      } catch (e) { status.className = 'key-status bad'; status.textContent = e.message; }
      finally { test.disabled = false; }
    } }, T.keyTest);
    put(body, h('div.wiz-text', null, h('p', null, T.wizMetaWhat), h('p', null, T.wizMetaWithout)),
      h('div.a-form.wiz-form', null,
        h('label.field', null, h('span', null, T.tmdbKey), h('div.key-row', null, key, test), status,
          h('div.hint', null, T.wizMetaGetKey, ' ', h('a', { href: 'https://www.themoviedb.org/settings/api', target: '_blank', rel: 'noopener noreferrer' }, 'themoviedb.org/settings/api')),
          locked && h('div.env-lock', null, T.envLocked(locked))),
        field(T.metaLang, lang, T.metaLangHint)));
    return async () => {
      const patch = {};
      if (!locked && key.value.trim() && key.value !== s.values.tmdb_key) patch.tmdb_key = key.value.trim();
      if (!s.env.metadata_lang && lang.value !== (s.values.metadata_lang || 'hu-HU')) patch.metadata_lang = lang.value;
      if (Object.keys(patch).length) await api('PATCH', '/api/admin/settings', patch);
    };
  },

  // the encoder test: which hardware encoders work in this install, and what to do when none does
  async hardware(body) {
    if (!state.installMode) state.installMode = (await GET('/api/admin/browse?path=/').catch(() => ({}))).mode || '';
    const out = h('div', { 'aria-live': 'polite' });
    const missing = x => x.error === 'az ffmpeg nem tartalmazza ezt az encodert';
    const show = r => {
      const hw = r.results.filter(x => x.ok && x.hardware);
      put(out,
        h('p', { class: hw.length ? 'ok' : '' }, hw.length ? T.wizHwFound(srv(r.selected.label)) : T.wizHwSoftware),
        !hw.length && h('p.muted.small', null, state.installMode === 'docker' ? T.wizHwDocker : T.wizHwNative),
        h('ul.wiz-list.small', null, r.results.filter(x => !missing(x)).map(x => h('li', null,
          h('span', { class: x.ok ? 'ok' : 'bad' }, x.ok ? T.works : T.encFailed), ' · ', srv(x.label),
          x.name === r.selected.name && [' ', h('span.badge.amber', null, T.inUse)]))));
    };
    const run = h('button.btn', { type: 'button', onclick: async () => {
      run.disabled = true; run.textContent = T.hwTesting;
      try { show(await POST('/api/admin/hwtest')); } catch (e) { put(out, h('p.bad', null, e.message)); }
      finally { run.disabled = false; run.textContent = T.hwTest; }
    } }, T.hwTest);
    put(body, h('div.wiz-text', null, h('p', null, T.wizHwWhat)), h('div.a-form-foot', null, run), out);
    run.click(); // it takes a few seconds: start it right away
    return null;
  },

  // built-in requests and downloads: one download client and one Torznab/Newznab indexer (Jackett, Prowlarr…);
  // the rest (built-in tracker definitions, quality profiles, FlareSolverr, folders) is on Admin → Acquisition
  async downloads(body) {
    const s = await GET('/api/admin/acquire/settings');
    const enabled = h('input.switch', { type: 'checkbox', role: 'switch', checked: !!s.enabled });
    const have = h('ul.wiz-list.small', { 'aria-live': 'polite' });
    const listHave = (cls, ixs) => put(have, [...cls.map(c => h('li', null, icon('check'), ' ', T.wizDlClientIs(c.name || c.kind))),
      ...ixs.map(x => h('li', null, icon('check'), ' ', T.wizDlIndexerIs(x.name)))]);
    listHave(s.clients || [], s.indexers || []);
    const refresh = async () => { const n = await GET('/api/admin/acquire/settings'); listHave(n.clients || [], n.indexers || []); };

    const kind = h('select', null, ACQ_CLIENT_KINDS.map(([v, l]) => h('option', { value: v }, l)));
    const cName = h('input', { type: 'text' }), cUrl = h('input', { type: 'url' });
    const cUser = h('input', { type: 'text', autocomplete: 'off' }), cPass = h('input', { type: 'password', autocomplete: 'new-password' });
    const userField = field(T.username, cUser), passLabel = h('span', null, T.password);
    const sync = () => {
      const k = kind.value;
      cUrl.placeholder = ACQ_CLIENT_KINDS.find(x => x[0] === k)[2];
      passLabel.textContent = k === 'sabnzbd' ? T.acqApiKey : T.password;
      userField.classList.toggle('hidden', k === 'deluge' || k === 'sabnzbd');
    };
    kind.addEventListener('change', sync); sync();
    const client = () => ({ id: 0, kind: kind.value, name: cName.value.trim() || ACQ_CLIENT_KINDS.find(x => x[0] === kind.value)[1], url: cUrl.value.trim(),
      username: cUser.value.trim(), password: cPass.value, category: 'kinora-movies', category_tv: 'kinora-tv', enabled: true });
    const cOut = h('p.small', { role: 'status' });
    const cSave = h('button.btn.primary', { type: 'button', onclick: async () => {
      if (!cUrl.value.trim()) return toast(T.wizUrlNeeded, true);
      await POST('/api/admin/acquire/clients', client()); toast(T.saved);
      cUrl.value = cUser.value = cPass.value = cName.value = ''; put(cOut); refresh();
    } }, T.save);

    const iKind = h('select', null, [['torznab', T.acqKindTorznab], ['newznab', T.acqKindNewznab]].map(([v, l]) => h('option', { value: v }, l)));
    const iName = h('input', { type: 'text' });
    const iUrl = h('input', { type: 'url', placeholder: 'http://192.168.1.10:9117/api/v2.0/indexers/all/results/torznab' });
    const iKey = h('input', { type: 'password', autocomplete: 'off' });
    const indexer = () => ({ id: 0, kind: iKind.value, name: iName.value.trim() || iKind.options[iKind.selectedIndex].text, url: iUrl.value.trim(),
      api_key: iKey.value, categories: '', priority: 25, enabled: true });
    const iOut = h('p.small', { role: 'status' });
    const iSave = h('button.btn.primary', { type: 'button', onclick: async () => {
      if (!iUrl.value.trim()) return toast(T.wizUrlNeeded, true);
      await POST('/api/admin/acquire/indexers', indexer()); toast(T.saved);
      iUrl.value = iKey.value = iName.value = ''; put(iOut); refresh();
    } }, T.save);

    put(body, h('div.wiz-text', null, h('p', null, T.wizDlWhat), h('p.muted.small', null, T.wizDlOptional)), have,
      h('details.a-opt', null, h('summary', null, T.acqAddClient), h('div.a-opt-b.a-form', null,
        h('div.grid2', null, field(T.acqClientKind, kind), field(T.acqName, cName)), field(T.acqClientUrl, cUrl),
        h('div.grid2', null, userField, h('label.field', null, passLabel, cPass)), cOut,
        h('div.a-form-foot', null, acqTestButton('/api/admin/acquire/clients/test', client, cOut), cSave))),
      h('details.a-opt', null, h('summary', null, T.acqAddIndexer), h('div.a-opt-b.a-form', null,
        h('div.grid2', null, field(T.acqName, iName), field(T.acqKind, iKind)), field(T.acqUrl, iUrl, T.acqUrlHint), field(T.acqApiKey, iKey), iOut,
        h('div.a-form-foot', null, acqTestButton('/api/admin/acquire/indexers/test', indexer, iOut), iSave))),
      h('div.form-row', null, h('label.switch-row', null, h('span', null, T.acqEnable), enabled), h('div.hint', null, T.wizDlEnableHint)),
      h('p.small', null, h('a', { href: '#/admin/acquire/sources' }, T.wizDlMore)));
    return async () => { if (enabled.checked !== !!s.enabled) await api('PUT', '/api/admin/acquire/settings', { enabled: enabled.checked }); };
  },

  // remote access: the addresses on this network, the Tailscale / Cloudflare / proxy guides, the public URL
  async remote(body) {
    const [c, s] = await Promise.all([GET('/api/admin/connect'), GET('/api/admin/settings')]);
    const kindLabel = { lan: T.lan, tailscale: 'Tailscale', other: T.otherNet };
    const pub = h('input', { type: 'url', value: s.values.public_url || '', placeholder: 'https://kinora.example.org', disabled: !!s.env.public_url });
    put(body, h('div.wiz-text', null, h('p', null, T.wizRemoteWhat)),
      c.addresses.length > 0 && h('ul.wiz-list.small', null, c.addresses.map(a => h('li', null, h('b', null, kindLabel[a.kind]), ' · ', h('code.mono', null, a.url),
        ' ', h('button.btn.small.ghost', { type: 'button', onclick: () => copyText(a.url) }, T.copy)))),
      remoteGuides(),
      h('div.a-form.wiz-form', null, field(T.publicUrl, pub, T.wizPublicHint), s.env.public_url && h('div.env-lock', null, T.envLocked(s.env.public_url))));
    return async () => {
      const v = pub.value.trim();
      if (s.env.public_url || v === (s.values.public_url || '')) return;
      try { await api('PATCH', '/api/admin/settings', { public_url: v }, { quiet: true }); }
      catch (e) { toast(e.message, true); pub.focus(); return false; }
    };
  },

  // what is set up, and a link to the Admin page of each part that is not
  async summary(body) {
    const st = await GET('/api/admin/setup/status');
    const row = (ok, text, href) => h('li', null, h('span', { class: ok ? 'ok' : 'muted' }, ok ? icon('check') : '–'), ' ', text,
      !ok && href && [' ', h('a.small', { href }, T.wizSetLater)]);
    const dl = st.downloads;
    put(body, h('ul.wiz-list.wiz-sum', null,
      row(st.libraries > 0, st.libraries > 0 ? T.wizSumLibs(st.libraries, st.movies, st.series, st.episodes) : T.wizSumNoLibs, '#/admin/library'),
      row(st.metadata.tmdb, st.metadata.tmdb ? T.wizSumTmdb : T.wizSumNoTmdb, '#/admin/library/data'),
      row(true, st.encoder.hardware ? T.wizSumHw(srv(st.encoder.label)) : T.wizSumSw(srv(st.encoder.label))),
      row(dl.clients > 0 && dl.indexers > 0 && dl.enabled, dl.clients || dl.indexers ? T.wizSumDl(dl.clients, dl.indexers) + (dl.enabled ? '' : ' · ' + T.wizSumDlOff) : T.wizSumNoDl, '#/admin/acquire/sources'),
      row(!!st.remote.public_url || st.remote.tailscale, st.remote.public_url ? T.wizSumPublic(st.remote.public_url) : st.remote.tailscale ? T.wizSumTailscale : T.wizSumLocal, '#/admin/connect')),
      h('p.muted.small', null, T.wizSumLater));
    return null;
  },
};

function viewLogin() {
  const user = h('input', { type: 'text', autocomplete: 'username' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password' });
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    await POST('/api/login', Object.assign({ username: user.value, password: pw.value }, APP && APP.device()), { noRedirect: true });
    await loadMe(); go('#/profiles');
  } }, field(T.username, user), field(T.password, pw), h('button.btn.primary.big', { type: 'submit', class: 'wide' }, T.login),
  state.status.quickconnect_enabled && h('div.auth-or', null, h('span', null, T.or)),
  state.status.quickconnect_enabled && h('a.btn.big.wide', { href: '#/login/code' }, T.qcLoginBtn));
  authPage(T.loginTitle, (state.status.server_name || T.appName) + ' – ' + T.loginLede, form);
}

// Sign in with a code: this browser shows a 6-digit code, a signed-in device approves it
// (profile menu → Connect a device); the approved poll sets the session cookie.
function viewLoginCode() {
  let alive = true, timer = 0, tick = 0;
  const stop = () => { clearTimeout(timer); clearInterval(tick); };
  onCleanup(() => { alive = false; stop(); });
  const code = h('div.qc-code', { 'aria-live': 'polite' });
  const left = h('p.qc-left');
  const msg = h('p.qc-msg', { role: 'status' });
  const again = h('button.btn.primary.big.wide', { type: 'button', hidden: true, onclick: () => start() }, T.qcNewCode);
  const end = (text, bad) => {
    stop(); code.classList.add('off'); put(left); put(msg, text); msg.classList.toggle('bad', !!bad);
    again.hidden = false; again.focus();
  };
  async function start() {
    stop(); again.hidden = true; code.classList.remove('off'); code.textContent = '––– –––'; put(msg); put(left);
    let ini;
    try { ini = await POST('/api/quickconnect/initiate', APP ? APP.device() : { platform: 'web' }, { noRedirect: true, quiet: true }); }
    catch (e) { if (alive) end(e.message || T.netErr, true); return; }
    if (!alive) return;
    code.textContent = ini.code.slice(0, 3) + ' ' + ini.code.slice(3);
    code.setAttribute('aria-label', ini.code.split('').join(' '));
    const until = Date.now() + ini.expires_in * 1000;
    const count = () => {
      const s = Math.max(0, Math.round((until - Date.now()) / 1000));
      if (!s) return end(T.qcExpired);
      put(left, T.qcExpiresIn(Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')));
    };
    count(); tick = setInterval(count, 1000);
    const every = (ini.poll_interval || 2) * 1000;
    const poll = async () => {
      let r = null;
      try { r = await GET('/api/quickconnect/status?secret=' + encodeURIComponent(ini.secret), { noRedirect: true, quiet: true }); }
      catch (e) { if (e.status === 410) { if (alive) end(T.qcExpired); return; } } // a network hiccup: poll again
      if (!alive) return;
      if (r && r.status === 'approved') { stop(); put(msg, T.qcSignedIn); await loadMe(); return go(takeAfter() || '#/home'); }
      if (r && r.status === 'denied') return end(T.qcLoginDenied, true);
      timer = setTimeout(poll, every);
    };
    timer = setTimeout(poll, every);
  }
  const box = h('div.qc-box', null, code, left, msg, again,
    h('ol.qc-steps', null, h('li', null, T.qcStep1), h('li', null, T.qcStep2(T.connectDevice)), h('li', null, T.qcStep3)),
    h('a.btn.ghost.wide', { href: '#/login/password' }, T.qcUsePassword));
  authPage(T.qcLoginTitle, T.qcLoginLede, box);
  start();
}

async function viewJoin(code) {
  let info;
  try { info = await GET('/api/invites/' + encodeURIComponent(code), { quiet: true, noRedirect: true }); }
  catch { return authPage(T.joinTitle, T.inviteInvalid, h('a.btn', { href: '#/login' }, T.loginTitle)); }
  const user = h('input', { type: 'text', autocomplete: 'username' });
  const pw = h('input', { type: 'password', autocomplete: 'new-password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    if (pw.value !== pw2.value) return toast(T.pwMismatch, true);
    await POST('/api/join', { code, username: user.value, password: pw.value }, { noRedirect: true });
    await loadMe(); go('#/profiles');
  } }, field(T.username, user), field(T.password, pw), field(T.password2, pw2), h('button.btn.primary.big', { type: 'submit', class: 'wide' }, T.join));
  authPage(T.joinTitle, T.joinLede(info.server_name), form);
}

// a one-time link (Jellyfin import, or one an admin made) that sets an account's password and signs it in
async function viewSetPassword(code) {
  let info;
  try { info = await GET('/api/password-links/' + encodeURIComponent(code), { quiet: true, noRedirect: true }); }
  catch { return authPage(T.setPwTitle, T.setPwInvalid, h('a.btn', { href: '#/login' }, T.loginTitle)); }
  const pw = h('input', { type: 'password', autocomplete: 'new-password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const user = h('input', { type: 'text', autocomplete: 'username', value: info.username, readonly: true });
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    if (pw.value !== pw2.value) return toast(T.pwMismatch, true);
    await POST('/api/password-links/' + encodeURIComponent(code), { password: pw.value }, { noRedirect: true });
    state.me = null; await loadMe(); go('#/profiles');
  } }, field(T.username, user), field(T.password, pw), field(T.password2, pw2), h('button.btn.primary.big', { type: 'submit', class: 'wide' }, T.setPwSave));
  authPage(T.setPwTitle, T.setPwLede(info.username, info.server_name), form);
}

// the address of a password link, as the user will open it
async function passwordLinkURL(code) {
  const base = (await GET('/api/admin/settings')).values.public_url || location.origin;
  return base + '/#/setpw/' + code;
}
function passwordLinkBox(url, expires) {
  return h('div', null, h('p.muted.small', null, T.pwLinkHint, ' ', T.expires + ': ' + new Date(expires * 1000).toLocaleString(T.locale)),
    qrImg(url), h('div.url-row', null, h('code.mono', null, url), h('button.btn', { onclick: () => copyText(url) }, T.copy)));
}

// ===================================================================== profiles
const COLORS = ['#c97c5d', '#b5a27a', '#8fa37a', '#7fa6a0', '#c2b4a3', '#a3826b', '#b07a7a', '#8a9a8f'];

async function viewProfiles(editMode) {
  await loadMe();
  const me = state.me;
  const grid = h('div.who-grid');
  for (const p of me.profiles) {
    grid.append(h('button.who-item', { onclick: () => editMode ? profileEditor(p) : selectProfile(p), 'aria-label': p.name },
      h('div.face', { style: { background: p.color } }, p.name.slice(0, 1).toUpperCase(), p.has_pin && h('span.lock', null, icon('lock')), editMode && h('span.edit-mark', null, icon('pencil'))),
      h('span', null, p.name), p.is_kids && h('small', null, T.kids)));
  }
  const kidsNow = me.profile && me.profile.is_kids;
  if (me.profiles.length < 8 && !kidsNow) grid.append(h('button.who-item', { onclick: () => profileEditor(null) }, h('div.face.add', null, icon('plus')), h('span', null, T.addProfile)));
  put(app(), h('div.center', null, h('div.who', null,
    h('h1', null, editMode ? T.editProfiles : T.whoWatches), grid,
    h('div', { class: 'mt6' }, !kidsNow && h('a.btn.ghost', { href: editMode ? '#/profiles' : '#/profiles/edit' }, editMode ? T.done : T.editProfiles),
      // profiles belong to one account; another family member signs in with their own
      !editMode && !me.profile_locked && h('button.btn.ghost', { onclick: () => POST('/api/logout').then(() => { state.me = null; go('#/login'); }) }, T.switchUser)))));
  grid.querySelector('button')?.focus();
}

async function selectProfile(p) {
  const done = async () => { await loadMe(); state.facets = null; go(takeAfter() || '#/home'); };
  if (!p.has_pin) { await POST(`/api/profiles/${p.id}/select`, {}); return done(); }
  const pin = h('input.pin-input', { type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'off', 'aria-label': T.pinLabel });
  const m = modal(T.pinTitle(p.name), h('form', { onsubmit: async e => {
    e.preventDefault();
    try { await POST(`/api/profiles/${p.id}/select`, { pin: pin.value }); m.close(); done(); }
    catch { pin.value = ''; pin.focus(); }
  } }, pin, h('div.foot', null, h('button.btn', { type: 'button', onclick: () => m.close() }, T.cancel), h('button.btn.primary', { type: 'submit' }, T.enter))));
}

// The languages of a profile in order of preference: a row each, with buttons to move and remove it, and a list to add from.
const PICK_LANGS = ['hun', 'eng', 'ger', 'fre', 'spa', 'ita', 'por', 'pob', 'rus', 'ukr', 'pol', 'cze', 'slo', 'rum', 'hrv', 'srp', 'slv', 'bul', 'gre', 'tur',
  'dut', 'swe', 'nor', 'dan', 'fin', 'est', 'lav', 'lit', 'jpn', 'kor', 'chi', 'hin', 'ara', 'heb', 'per', 'tha', 'vie'];
function langPicker(label, value) {
  let langs = [...new Set((value || '').split(',').map(l => l.trim()).filter(Boolean))];
  const list = h('ol.lang-list'), addSel = h('select', { 'aria-label': label + ': ' + T.langAdd });
  const paint = focus => {
    put(list, langs.map((l, i) => {
      const move = d => { [langs[i], langs[i + d]] = [langs[i + d], langs[i]]; paint([i + d, d < 0 ? 0 : 1]); };
      const act = (ic, text, off, fn) => h('button.btn.icon', { type: 'button', disabled: off, title: text, 'aria-label': langName(l) + ': ' + text, onclick: fn }, icon(ic));
      return h('li', null, h('span', null, langName(l)),
        act('chevUp', T.moveUp, i === 0, () => move(-1)), act('chevDown', T.moveDown, i === langs.length - 1, () => move(1)),
        act('x', T.langRemove, false, () => { langs.splice(i, 1); paint([Math.min(i, langs.length - 1), 2]); }));
    }));
    put(addSel, h('option', { value: '' }, T.langAdd), PICK_LANGS.filter(l => !langs.includes(l)).map(l => [langName(l), l])
      .sort((a, b) => PICK_LANGS.indexOf(a[1]) < 3 || PICK_LANGS.indexOf(b[1]) < 3 ? PICK_LANGS.indexOf(a[1]) - PICK_LANGS.indexOf(b[1]) : a[0].localeCompare(b[0], T.locale))
      .map(([n, l]) => h('option', { value: l }, n)));
    if (focus) { // the button just used, or its neighbour when it is off at the end of the list
      const bs = list.children[focus[0]] ? [...list.children[focus[0]].querySelectorAll('button')] : [];
      (bs[focus[1]] && !bs[focus[1]].disabled ? bs[focus[1]] : bs.find(b => !b.disabled) || addSel).focus();
    }
  };
  addSel.addEventListener('change', () => { if (addSel.value) { langs.push(addSel.value); paint(); addSel.focus(); } });
  paint();
  return { el: h('div.field', { role: 'group', 'aria-label': label }, h('span', null, label), list, addSel), value: () => langs.join(',') };
}
const subSizes = () => ['small', 'normal', 'large', 'xlarge'].map(k => [k, T.subSizes[k]]);
const subBacks = () => ['box', 'shadow'].map(k => [k, T.subBacks[k]]);

function profileEditor(p) {
  const isNew = !p;
  p = p || { name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)], is_kids: false, max_rating_level: null, sub_langs: T.defaultLangs, audio_langs: T.defaultLangs, sub_mode: 'auto', autoplay_next: true, max_bitrate: 0, snow: false };
  let color = p.color;
  const name = h('input', { type: 'text', value: p.name, maxlength: 30 });
  const sw = h('div.swatches', null, COLORS.map(c => h('button' + (c === color ? '.on' : ''), { type: 'button', style: { background: c }, 'aria-label': c, onclick: e => { color = c; sw.querySelectorAll('button').forEach(b => b.classList.remove('on')); e.currentTarget.classList.add('on'); } })));
  const pin = h('input', { type: 'password', inputmode: 'numeric', maxlength: 8, placeholder: p.has_pin ? T.pinKeep : '' });
  const removePin = h('input', { type: 'checkbox' });
  const kids = h('input', { type: 'checkbox', checked: p.is_kids });
  const lvl = h('select', null, h('option', { value: '-1' }, T.noLimit), T.ratingLevels.map((l, i) => h('option', { value: i, selected: p.max_rating_level === i }, l)));
  const subs = langPicker(T.subLangs, p.sub_langs), auds = langPicker(T.audioLangs, p.audio_langs);
  const pick = (list, cur) => h('select', null, list.map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
  const subSize = pick(subSizes(), p.sub_size || 'normal'), subBack = pick(subBacks(), p.sub_back || 'box');
  const mode = h('select', null, Object.entries(T.subModes).map(([k, v]) => h('option', { value: k, selected: p.sub_mode === k }, v)));
  const auto = h('input', { type: 'checkbox', checked: p.autoplay_next });
  const snowOn = h('input', { type: 'checkbox', checked: p.snow === true });
  const skipSel = h('select', null, Object.entries(T.skipModes).map(([k, v]) => h('option', { value: k, selected: (p.skip_intro || 'manual') === k }, v)));
  const br = h('select', null, T.bitrateOpts.map(([v, l]) => h('option', { value: v, selected: p.max_bitrate === v }, l)));
  const body = h('div', null, field(T.profileName, name), h('label.field', null, h('span', null, T.color), sw), field(T.pin, pin),
    p.has_pin && h('label.check', null, removePin, T.removePin),
    h('label.check', null, kids, T.isKids), field(T.maxRating, lvl),
    h('div.grid2.lang-cols', null, subs.el, auds.el), h('p.hint.lang-hint', null, T.langHint),
    h('div.grid2', null, field(T.subMode, mode), field(T.maxBitrate, br)),
    h('div.grid2', null, field(T.subSize, subSize), field(T.subBack, subBack)), field(T.skipMode, skipSel),
    h('label.check', null, auto, h('span', null, T.autoplayNext, h('span.hint.stay-hint', null, T.stillHint))), h('label.check', null, snowOn, T.snow));
  modal(isNew ? T.addProfile : p.name, body, close => [
    !isNew && state.me.profiles.length > 1 && h('button.btn.danger', { class: 'push', onclick: async () => {
      if (!(await confirmBox(T.confirmDelete(p.name)))) return;
      await api('DELETE', '/api/profiles/' + p.id); close(); viewProfiles(true);
    } }, T.delete),
    h('button.btn', { onclick: close }, T.cancel),
    h('button.btn.primary', { onclick: async () => {
      const body = { name: name.value, color, is_kids: kids.checked, max_rating_level: +lvl.value, sub_langs: subs.value(), audio_langs: auds.value(), sub_size: subSize.value, sub_back: subBack.value, sub_mode: mode.value, autoplay_next: auto.checked, max_bitrate: +br.value, skip_intro: skipSel.value, snow: snowOn.checked };
      if (pin.value) body.pin = pin.value; else if (removePin.checked) body.pin = '';
      if (isNew) await POST('/api/profiles', body); else await api('PATCH', '/api/profiles/' + p.id, body);
      close(); toast(T.saved); viewProfiles(!isNew);
    } }, T.save)]);
}

// ===================================================================== cards & shelves
function itemSub(it) {
  if (it.kind === 'episode') return [it.series_title, it.season_num != null && it.episode_num != null ? T.ep(it.season_num, it.episode_num) : ''].filter(Boolean).join('  ');
  if (it.kind === 'series') return [it.year, it.episode_count ? T.epCount(it.episode_count) : ''].filter(Boolean).join('  ');
  return it.year || '';
}
function artImg(it, kind, alt) {
  const wrap = h('div.art');
  const ph = h('div.ph', null, it.kind === 'episode' && it.series_title ? it.series_title : it.title, it.year && it.kind !== 'episode' ? h('small', null, it.year) : null);
  // a movie or series poster has no fallback on the server, so a known-missing one would only 404
  if (kind === 'poster' && it.has_poster === false && (it.kind === 'movie' || it.kind === 'series')) { wrap.classList.add('noart'); wrap.append(ph); return wrap; }
  const img = h('img', { src: imgURL(it, kind), alt: alt || '', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => { img.replaceWith(ph); wrap.classList.add('noart'); });
  wrap.append(img);
  return wrap;
}
function card(it, style = 'poster', opts = {}) {
  const art = artImg(it, style === 'poster' ? 'poster' : (it.kind === 'episode' ? 'thumb' : 'backdrop'), it.title);
  const ud = it.user_data || {};
  if (style === 'landscape' && ud.position > 0 && it.runtime_sec) art.append(h('div.prog', null, h('i', { style: { width: Math.min(100, ud.position / it.runtime_sec * 100) + '%' } })));
  if (ud.played && it.kind !== 'season') art.append(h('span.tick', { title: T.watched }, icon('check')));
  else if (it.kind === 'series' && it.unplayed_count) art.append(h('span.count', { title: T.unwatchedTitle }, it.unplayed_count));
  if (it.version_count > 1 && (style === 'poster' || it.kind === 'episode')) art.append(h('span.vcount', { title: T.versionsN(it.version_count) }, T.versionsShort(it.version_count)));
  // a started title on the continue shelf: how much is left
  const left = style === 'landscape' && ud.position > 0 && it.runtime_sec > ud.position ? ' · ' + T.timeLeft(fmtRuntime(it.runtime_sec - ud.position)) : '';
  const href = '#/item/' + it.id;
  const el = h('div.card.' + style, { tabindex: 0, role: 'link', 'aria-label': it.title, onclick: e => { if (!e.target.closest('.more')) location.hash = opts.playOnClick ? '#/play/' + it.id : href; }, onkeydown: e => { if (e.key === 'Enter') location.hash = opts.playOnClick ? '#/play/' + it.id : href; } },
    art, h('div.cap', null, h('b', null, it.title), h('span', null, itemSub(it), left),  opts.reason && h('span.why', null, opts.reason)));
  el._item = it; el._reason = opts.reason || '';
  if (opts.menu) {
    const btn = h('button.more', { 'aria-label': T.moreActions, onclick: e => { e.stopPropagation(); opts.menu(it, btn); } }, icon('more', true));
    el.append(btn);
  }
  return el;
}
function popMenu(anchor, entries) {
  document.querySelectorAll('.menu-pop.floating').forEach(m => m.remove());
  const r = anchor.getBoundingClientRect();
  const close = () => { pop.remove(); document.removeEventListener('mousedown', off); };
  const pop = h('div.menu-pop.floating', { role: 'menu', style: { position: 'fixed', top: (r.bottom + tok('--s2')) + 'px', left: Math.min(r.left, innerWidth - tok('--col-side')) + 'px', right: 'auto' } },
    entries.filter(Boolean).map(([label, fn]) => h('button', { role: 'menuitem', onclick: () => { close(); fn(); } }, label)));
  document.body.append(pop);
  // no room below the button: open above it
  if (pop.getBoundingClientRect().bottom > innerHeight) pop.style.top = Math.max(tok('--s2'), r.top - pop.offsetHeight - tok('--s2')) + 'px';
  pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus(); } });
  const off = e => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', off), 0);
  pop.querySelector('button')?.focus();
  onCleanup(close);
}
function shelf(title, items, style, opts = {}) {
  const track = h('div.shelf-track.' + style, { role: 'list' }, items.map(it => card(it, style, { menu: opts.menu, reason: opts.reasons && srv(opts.reasons[it.id]), playOnClick: opts.playOnClick })));
  return h('section.shelf', { 'aria-label': title }, h('div.shelf-head', null, h('h2', null, title), opts.more && h('a', { href: opts.more }, T.more)), track);
}

// ===================================================================== home
async function viewHome() {
  const main = shell('home');
  announceArrivals();
  const data = await GET('/api/home');
  const hideMenu = hideAs => (it, btn) => popMenu(btn, [
    [hideAs === 'series' ? T.hideSeries : T.hide, async () => {
      const id = hideAs === 'series' && it.series_id ? it.series_id : it.id;
      await POST(`/api/items/${id}/hide`, { hidden: true }); toast(T.hiddenToast); viewHome();
    }],
    [T.markPlayed, async () => { await POST(`/api/items/${it.id}/played`, { played: true }); viewHome(); }],
    [T.details, () => go('#/item/' + it.id)],
  ]);
  if (!data.rows.length) {
    const admin = state.me.user.is_admin;
    main.append(h('div.empty', { class: 'pt9' }, h('h1', null, T.homeEmptyTitle), h('p', null, admin ? T.homeEmptyAdmin : T.homeEmptyUser),
      admin && h('a.btn.primary', { href: '#/admin/library' }, T.addLibrary)));
    return;
  }
  let hero = null;
  if (data.hero) { hero = heroBlock(data.hero, data.rows); main.append(hero); }
  main.append(monthRecapCard() || '');
  for (const row of data.rows) {
    const landscape = row.style === 'landscape';
    main.append(shelf(srv(row.title), row.items, row.style, { more: row.more, reasons: row.reasons, playOnClick: landscape, menu: hideMenu(row.hide_as) }));
  }
  // the beam follows focus: a poster case lit by the remote becomes tonight's feature on the facade
  if (hero) {
    let t;
    main.addEventListener('focusin', e => {
      const c = e.target.closest('.card');
      if (!c || !c._item || !main.contains(c)) return;
      clearTimeout(t);
      t = setTimeout(() => fillHero(hero, c._item, c._reason), tok('--t-out'));
    });
    onCleanup(() => clearTimeout(t));
  }
}
// the first week of a month: last month from the Napló in one line, once per profile and month until dismissed;
// the server keeps the closed month, so the card goes on every device at once (the local key covers an older server)
function monthRecapCard() {
  const now = new Date(), p = state.me.profile;
  if (now.getDate() > 7 || !p) return null;
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1), to = new Date(now.getFullYear(), now.getMonth(), 1);
  const key = `kinora.monthRecap.${p.id}.${from.getFullYear()}-${from.getMonth() + 1}`;
  const ym = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}`;
  if ((p.journal_recap_seen || '') >= ym) return null;
  try { if (localStorage.getItem(key)) return null; } catch { /* private mode: show it */ }
  const box = h('section.month-recap', { hidden: true, 'aria-label': T.journal });
  GET(`/api/journal?from=${Math.floor(from / 1000)}&to=${Math.floor(to / 1000)}`, { quiet: true }).then(r => {
    const evs = r.events || [];
    if (!evs.length || !box.isConnected) return;
    const films = evs.filter(e => e.kind === 'movie').length, eps = evs.length - films;
    const g = new Map();
    for (const e of evs) for (const x of e.genres || []) g.set(x, (g.get(x) || 0) + 1);
    const top = [...g].sort((a, b) => b[1] - a[1])[0];
    const month = from.toLocaleDateString(T.locale, { month: 'long' });
    const per = from.getFullYear() === now.getFullYear() ? 'year' : 'last';
    const hide = () => {
      try { localStorage.setItem(key, '1'); } catch { /* ignore */ }
      p.journal_recap_seen = ym;
      api('POST', '/api/journal/recap-seen', { month: ym }, { quiet: true }).catch(() => { /* the local key still hides it here */ });
      box.remove();
    };
    put(box,
      h('div.mr-body', null,
        h('p.mr-kick', null, T.mrTitle(month.charAt(0).toUpperCase() + month.slice(1))),
        h('p.mr-line', null, h('em', null, T.jrFilms(films)), ' ' + T.jrEps(eps), top ? ' ' + T.mrMostly(top[0].toLowerCase()) : '')),
      h('a.btn.primary', { href: `#/journal?p=${per}&b=${from.getMonth()}&recap=month`, onclick: hide }, T.mrOpen),
      h('button.mr-x', { type: 'button', 'aria-label': T.close, title: T.close, onclick: hide }, '✕'));
    box.hidden = false;
  }).catch(() => { /* no Napló today: the home page goes on without it */ });
  return box;
}

function heroBlock(it, rows) {
  let reason = '';
  for (const r of rows) if (r.reasons && r.reasons[it.id]) { reason = srv(r.reasons[it.id]); break; }
  const sec = h('section.hero', null, h('div.hero-img'), h('div.hero-body'));
  sec._shown = 0;
  fillHero(sec, it, reason);
  return sec;
}
/** fillHero paints one title onto the facade (the initial hero, and whichever case the remote lights up). */
function fillHero(sec, it, reason) {
  if (sec._shown === it.id) return;
  sec._shown = it.id;
  const bg = sec.querySelector('.hero-img');
  const img = new Image();
  bg.classList.add('swap');
  img.onload = () => { if (sec._shown !== it.id) return; bg.style.backgroundImage = 'url("' + img.src + '")'; bg.classList.remove('swap'); };
  img.onerror = () => { if (sec._shown !== it.id) return; bg.style.backgroundImage = 'none'; bg.classList.remove('swap'); };
  img.src = imgURL(it, it.kind === 'episode' ? 'thumb' : 'backdrop');
  const ud = it.user_data || {};
  const title = it.kind === 'episode' && it.series_title ? it.series_title : it.title;
  const sub = it.kind === 'episode' ? T.ep(it.season_num, it.episode_num) + ' · ' + it.title : '';
  reason = reason || '';
  put(sec.querySelector('.hero-body'),
    reason && h('div.reason', null, reason[0].toUpperCase() + reason.slice(1)),
    h('h1', null, title),
    h('div.meta', null, sub && h('span', null, sub), it.year && h('span', null, it.year), it.content_rating && h('span.badge', null, it.content_rating), it.runtime_sec > 0 && it.kind !== 'series' && h('span', null, fmtRuntime(it.runtime_sec)), it.genres && it.genres.length && h('span.muted', null, it.genres.slice(0, 3).join(', '))),
    it.overview && h('p', null, it.overview),
    h('div.actions', null,
      // a series plays its next episode (as on its title page); the title page only when there is none
      h('button.btn.primary.big', { onclick: async () => {
        if (it.kind !== 'series') return go('#/play/' + it.id);
        const d = await GET('/api/items/' + it.id, { quiet: true }).catch(() => null);
        go(d && d.play_next ? '#/play/' + d.play_next.id : '#/item/' + it.id);
      } }, icon('play'), ud.position > 0 ? T.resume(fmtTime(ud.position)) : T.play),
      h('a.btn.big', { href: '#/item/' + it.id }, icon('info'), T.details)));
}

// ===================================================================== search
async function viewSearch(q) {
  const main = shell('search');
  main.append(h('div.page-head', null, h('h1', null, T.searchTitle(q))));
  const s = $('.search-box input'); // focus before the fetch, so keys typed meanwhile land in the field
  if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  const items = await GET('/api/search?group=1&q=' + encodeURIComponent(q)); // one card per series
  // films and series: the card's menu plays the trailer without opening the title
  const menu = (it, btn) => popMenu(btn, [
    it.kind === 'movie' && [T.play, () => go('#/play/' + it.id)],
    (it.kind === 'movie' || it.kind === 'series') && [T.discTrailer, () => playTrailerOf(it)],
    [T.details, () => go('#/item/' + it.id)]]);
  // nothing (or not the right thing) in the library: one click to the same query in Discover, for those who may request
  const disc = state.me.can_request && q.trim().length >= 2 && '#/discover?q=' + encodeURIComponent(q.trim());
  main.append(items.length ? h('div.grid', null, items.map(it => card(it, 'poster', { menu })))
    : disc ? emptyNote(T.searchNotInLib, null, h('a.btn.primary', { href: disc }, icon('search'), T.searchInDiscover(q.trim())))
      : h('p.empty', null, T.searchEmpty));
  if (items.length && disc) main.append(h('p.search-more', null, T.searchNotIt, ' ', h('a', { href: disc }, T.searchInDiscoverShort)));
}

// ===================================================================== library browser
async function facets(lib) { return GET('/api/facets' + (lib ? '?library=' + lib : '')); }

// The library has the same bar as Discover: search on top, one switch and the sort under it, then the filters as
// pills. Everything applies at once and is kept in the address.
const LIB_SORT_DIR = { title: 'asc' }; // the way a sort is usually wanted: names from A, all else newest / best / longest first
const libSortDir = sort => LIB_SORT_DIR[sort] || 'desc';
async function viewLibrary(libId, q) {
  const main = shell('lib' + libId);
  const libs = state.libs || (state.libs = await GET('/api/libraries'));
  const lib = libs.find(l => l.id === libId);
  const f = await facets(libId);
  state.facets = f;
  const KEYS = ['year_from', 'year_to', 'runtime_min', 'runtime_max', 'min_rating', 'played', 'q'];
  const sel = { genre: new Set(q.getAll('genre')), tag: new Set(q.getAll('tag')), p: new Set((q.get('p') || '').split(',').filter(x => /^\d+$/.test(x))), favorite: q.get('favorite') === 'true', sort: q.get('sort') || 'title' };
  sel.order = q.get('order') || libSortDir(sel.sort);
  for (const k of KEYS) sel[k] = q.get(k) || '';
  // what the pills hold; the switch and the search are in view by themselves
  const nFilters = () => sel.p.size + sel.genre.size + sel.tag.size + (sel.year_from || sel.year_to ? 1 : 0) + (sel.runtime_min || sel.runtime_max ? 1 : 0) + (sel.min_rating ? 1 : 0) + (sel.favorite ? 1 : 0);
  const filtered = () => nFilters() > 0 || !!sel.played || !!sel.q;

  // ---- the address, and the same choice as rules (the query, and "save as smart collection")
  const url = () => {
    const p = new URLSearchParams();
    sel.genre.forEach(g => p.append('genre', g)); sel.tag.forEach(t => p.append('tag', t));
    if (sel.p.size) p.set('p', [...sel.p].join(','));
    for (const k of KEYS) if (sel[k]) p.set(k, sel[k]);
    if (sel.favorite) p.set('favorite', 'true');
    if (sel.sort !== 'title' || sel.order !== 'asc') { p.set('sort', sel.sort); p.set('order', sel.order); }
    const s = String(p);
    return '#/library/' + libId + (s ? '?' + s : '');
  };
  const ruleSet = () => {
    const rules = [{ field: 'library', op: 'is', value: String(libId) }];
    const add = (field, op, value) => rules.push({ field, op, value });
    sel.genre.forEach(g => add('genre', 'is', g));
    sel.tag.forEach(t => add('tag', 'is', t));
    if (sel.p.size) add('streaming', 'is', [...sel.p].join(',')); // on any of them, as in Discover
    if (sel.year_from) add('year', 'gte', sel.year_from);
    if (sel.year_to) add('year', 'lte', sel.year_to);
    if (sel.runtime_min || sel.runtime_max) add('runtime', 'gte', sel.runtime_min || '1'); // a film of unknown length is not a short one
    if (sel.runtime_max) add('runtime', 'lte', sel.runtime_max);
    if (sel.min_rating) add('community_rating', 'gte', sel.min_rating);
    if (sel.played) add('played', 'is', sel.played === 'true');
    if (sel.favorite) add('favorite', 'is', true);
    if (sel.q) add('title', 'contains', sel.q);
    return { match: 'all', rules, sort: sel.sort, order: sel.order };
  };

  // ---- the bar
  const input = h('input', { type: 'search', placeholder: T.filterTitle, 'aria-label': T.filterTitle, value: sel.q });
  const seenTabs = h('div.seg', { role: 'group', 'aria-label': T.watched });
  const sortSel = h('select', { 'aria-label': T.sort }, f.sorts.map(s => h('option', { value: s.value, selected: s.value === sel.sort }, lbl(T.sortLabels, s.value, s.label))));
  const orderBtn = h('button.btn.ghost.icon', { type: 'button', onclick: () => { sel.order = sel.order === 'asc' ? 'desc' : 'asc'; changed(); } });
  const pills = h('div.disc-filters');
  const filtersBtn = h('button.btn.filters-toggle', { type: 'button', 'aria-expanded': 'false', onclick: () => filtersBtn.setAttribute('aria-expanded', String(pills.classList.toggle('open'))) });
  // the same services as in Discover, those that carry something from here; one picked earlier stays
  const provs = (f.streaming || []).filter(p => sel.p.has(String(p.id)) || BIG_PROVIDERS.some(b => isBigProvider(b, p)))
    .map(p => ({ value: String(p.id), label: provName(p), logo: p.logo, count: p.count }));
  const streams = facetPill(T.discServices, provs, sel.p, () => changed(),
    h('p.disc-region', null, T.discRegion(isoName(f.region || 'US', 'region')), h('br'), T.discJustWatch));
  const genres = facetPill(T.genres, f.genres, sel.genre, () => changed());
  const tags = facetPill(T.tags, f.tags, sel.tag, () => changed());
  // a from–to pair behind one pill; a range that came in a link and is not on the list gets an entry of its own
  const rangeSel = (label, list, lo, hi, name) => {
    const val = (a, b) => (a || '') + '-' + (b || '');
    const el = h('select', { 'aria-label': label, onchange: () => { [sel[lo], sel[hi]] = el.value.split('-'); changed(); } }, list.map(([v, l]) => h('option', { value: v }, l)));
    el._paint = () => {
      const v = val(sel[lo], sel[hi]);
      if (![...el.options].some(o => o.value === v)) el.append(h('option', { value: v }, name(sel[lo], sel[hi])));
      el.value = v; el.classList.toggle('on', v !== '-');
    };
    return el;
  };
  const yearSel = rangeSel(T.year, DISC_YEARS().map(([, l, a, b]) => [(a || '') + '-' + (b || ''), l]), 'year_from', 'year_to', (a, b) => a + '–' + b);
  // the length of a series is its episodes', which the library does not sum up
  const rtSel = lib && lib.kind === 'shows' ? null
    : rangeSel(T.discRuntime, [['-', T.discAnyRuntime], ...DISC_RUNTIMES('movie').map(r => [(r[1] || '') + '-' + (r[2] || ''), runtimeLabel(r)])], 'runtime_min', 'runtime_max', (a, b) => runtimeLabel(['', +a, +b]));
  const rateSel = h('select', { 'aria-label': T.minRating, onchange: () => { sel.min_rating = rateSel.value; changed(); } },
    h('option', { value: '' }, T.discAnyRating), [...new Set(['6', '7', '8', sel.min_rating])].filter(Boolean).map(v => h('option', { value: v }, '★ ' + v + '+')));
  const fav = h('button.fchip', { type: 'button', onclick: () => { sel.favorite = !sel.favorite; changed(); } });
  const clearAll = () => {
    sel.p.clear(); sel.genre.clear(); sel.tag.clear(); sel.favorite = false;
    for (const k of KEYS) sel[k] = '';
    input.value = '';
    changed();
  };
  const clearBtn = h('button.disc-clear', { type: 'button', onclick: clearAll }, icon('x'), T.clear);
  const activeRow = h('div.disc-active', { 'aria-label': T.discActiveTags });
  const paintBar = () => {
    put(seenTabs, [['', T.any], ['false', T.unwatched], ['true', T.watched]].map(([v, l]) =>
      h('button' + (sel.played === v ? '.on' : ''), { type: 'button', 'aria-pressed': String(sel.played === v), onclick: () => {
        if (sel.played === v) return;
        sel.played = v; changed();
        seenTabs.querySelector('.on').focus();
      } }, l)));
    const l = T.order + ': ' + (sel.order === 'asc' ? T.asc : T.desc);
    orderBtn.setAttribute('aria-label', l); orderBtn.title = l;
    orderBtn.hidden = sel.sort === 'random';
    put(orderBtn, icon(sel.order === 'asc' ? 'sortAsc' : 'sortDesc'));
    [streams, genres, tags].forEach(x => x.paint());
    yearSel._paint(); rtSel && rtSel._paint();
    rateSel.value = sel.min_rating; rateSel.classList.toggle('on', !!sel.min_rating);
    fav.setAttribute('aria-pressed', String(sel.favorite)); fav.classList.toggle('on', sel.favorite);
    put(fav, sel.favorite ? icon('check') : null, T.onlyFav);
    clearBtn.style.display = filtered() ? '' : 'none';
    const n = nFilters();
    put(filtersBtn, icon('filter'), T.filters, n ? h('span.n', null, '· ' + n) : null);
    // the chosen services, genres and tags by name, also with the filters folded on a phone; a tap removes one
    const chip = (set, x) => h('button.fchip.on.disc-tchip' + (set.size === 1 ? '.solo' : ''), { type: 'button', 'aria-label': T.discRemoveTag(x.name(x.v)), onclick: () => { set.delete(x.v); changed(); } }, h('span', null, x.name(x.v)), icon('x'));
    put(activeRow, [...sel.p].map(v => chip(sel.p, { v, name: streams.name })), [...sel.genre].map(v => chip(sel.genre, { v, name: genres.name })), [...sel.tag].map(v => chip(sel.tag, { v, name: tags.name })));
    activeRow.hidden = !activeRow.children.length;
    activeRow.classList.toggle('solo', !activeRow.querySelector('.disc-tchip:not(.solo)')); // one alone is named by its pill, where that is in view
    saveBtn.hidden = !filtered() || !!state.me.profile.is_kids;
  };
  sortSel.addEventListener('change', () => { sel.sort = sortSel.value; sel.order = libSortDir(sel.sort); changed(); });
  input.addEventListener('input', debounce(() => { if (sel.q === input.value.trim()) return; sel.q = input.value.trim(); changed(); }, 350));

  // ---- results
  const countEl = h('span.muted', { 'aria-live': 'polite' });
  const saveBtn = h('button.btn.small.ghost', { type: 'button', onclick: () => {
    sessionStorage.setItem('kinora-draft-rules', JSON.stringify(ruleSet()));
    go('#/collections/new?smart=1');
  } }, icon('plus'), T.saveSmart);
  const grid = h('div.grid'), body = h('div', null, grid);
  const sentinel = h('div', { class: 'sentinel' });
  let offset = 0, total = 0, loading = false, gen = 0;
  let first = Math.min(500, Math.max(60, state.back?.loaded || 0)); // coming back: as many as were loaded, in one go
  state.loaded = () => offset;
  const load = async reset => {
    if (!reset && (loading || offset >= total)) return;
    const my = reset ? ++gen : gen;
    loading = true;
    const p = new URLSearchParams({ rules: JSON.stringify(ruleSet()), offset: reset ? 0 : offset, limit: first }); first = 60;
    try {
      const r = await GET('/api/items?' + p);
      if (my !== gen) return;
      total = r.total; offset = (reset ? 0 : offset) + r.items.length;
      countEl.textContent = T.titlesN(total);
      if (reset) put(grid); // the old list stays until the new one is here
      grid.append(...r.items.map(it => card(it, 'poster')));
      put(body, total ? grid : lib && lib.count === 0 ? h('p.empty', null, T.libEmpty)
        : emptyNote(T.noResults, null, h('button.btn', { type: 'button', onclick: clearAll }, T.clear)));
    } finally { if (my === gen) loading = false; }
  };
  function changed() {
    history.replaceState(history.state, '', url());
    paintBar();
    load(true);
  }

  main.append(h('div.page-head', null, h('h1', null, lib ? lib.name : '')),
    h('div.disc-bar', null,
      searchField(input, 'disc-search'),
      h('div.disc-view', null, seenTabs, h('div.disc-view-r', null, filtersBtn, h('label.disc-sort', null, h('span', null, T.discSortBy), sortSel), orderBtn)),
      add(pills, [(provs.length > 0 || sel.p.size > 0) && streams.el, f.genres.length > 0 && genres.el, f.tags.length > 0 && tags.el, yearSel, rtSel, rateSel, fav, clearBtn]),
      activeRow),
    h('div.lib-count', null, countEl, saveBtn),
    body, sentinel);
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) load(false); }, { rootMargin: '600px' });
  io.observe(sentinel);
  onCleanup(() => io.disconnect());
  paintBar();
  await load(true);
}

// A filter pill that opens a list of checkboxes (the box is filled by the caller). The list is closed by a click
// outside, Escape, or Back on a remote, which hides any open .menu-pop.
function dropPill(btn, box) {
  const root = h('div.menu.disc-stream', null, btn, box);
  const away = e => { if (!root.contains(e.target)) setOpen(false); };
  const setOpen = open => {
    box.classList.toggle('hidden', !open); btn.setAttribute('aria-expanded', String(open));
    document[open ? 'addEventListener' : 'removeEventListener']('mousedown', away);
    box.style.left = '';
    if (open) { // near the right edge: shifted left to stay on the screen
      const over = box.getBoundingClientRect().right + tok('--s4') - document.documentElement.clientWidth;
      if (over > 0) box.style.left = -over + 'px';
    }
  };
  box.classList.add('hidden');
  btn.addEventListener('click', () => setOpen(box.classList.contains('hidden')));
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.classList.contains('hidden')) { setOpen(false); btn.focus(); } });
  root.addEventListener('focusout', e => { if (e.relatedTarget && !root.contains(e.relatedTarget)) setOpen(false); });
  onCleanup(() => document.removeEventListener('mousedown', away));
  return root;
}
// Streaming services, genres or tags of a library with their counts, any number of them at once; a long list can be searched.
function facetPill(label, list, set, changed, note) {
  const names = new Map(list.map(x => [x.value, x.label || x.value]));
  const name = v => names.get(v) || v;
  const btn = h('button.fchip.disc-sbtn', { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
  const rows = list.map(x => {
    const box = h('input', { type: 'checkbox', onchange: () => { box.checked ? set.add(x.value) : set.delete(x.value); changed(); } });
    return { x, box, el: h('label.disc-sitem', null, box, x.logo && h('img', { src: x.logo, alt: '', loading: 'lazy' }), h('span', null, name(x.value)), h('span.n', null, num(x.count, 0))) };
  });
  const find = list.length > 15 && h('input.facet-find', { type: 'search', placeholder: T.facetFind, 'aria-label': T.facetFind, autocomplete: 'off', oninput: () => {
    const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (const r of rows) r.el.hidden = !plain(name(r.x.value)).includes(plain(find.value.trim()));
  } });
  const el = dropPill(btn, h('div.menu-pop.disc-spop.facet-pop', { role: 'group', 'aria-label': label }, find, h('div.facet-list', null, rows.map(r => r.el)), note));
  const paint = () => {
    for (const r of rows) r.box.checked = set.has(r.x.value);
    btn.classList.toggle('on', set.size > 0);
    const one = set.size === 1 && list.find(x => set.has(x.value));
    put(btn, one && one.logo ? h('img', { src: one.logo, alt: '' }) : null, set.size === 1 ? name([...set][0]) : set.size ? label + ' · ' + set.size : label, icon('chevDown'));
  };
  return { el, name, paint };
}

// ===================================================================== item detail
// the version of a film (or copy of an episode) the profile picked or played last; the detail page opens on it
const versionPick = {};
const versionKey = it => it.kind === 'episode' ? `ep:${it.series_id}:${it.season_num}:${it.episode_num}` : it.imdb_id;
// the clock time a film ends if started (or resumed) now: "21:45"
const endClock = it => {
  const ud = it.user_data || {};
  const left = it.runtime_sec - (ud.position > 0 && !ud.played ? ud.position : 0);
  return new Date(Date.now() + Math.max(0, left) * 1000).toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' });
};
const chLabel = c => c === 1 ? '1.0' : c === 2 ? '2.0' : c === 6 ? '5.1' : c === 8 ? '7.1' : c > 0 ? c + 'ch' : '';
const editionLabel = e => (T.editions && T.editions[e]) || e;
function versionPicker(it, versions) {
  const group = h('div.versions', { role: 'radiogroup', 'aria-label': T.versionsHead });
  for (const v of versions) {
    const cur = v.id === it.id;
    const label = v.edition ? editionLabel(v.edition) : [v.resolution, v.hdr].filter(Boolean).join(' ') || T.versionPlain;
    const top = v.edition ? [v.resolution, v.hdr].filter(Boolean).join(' ') : '';
    const sub = [v.video_codec && v.video_codec.toUpperCase(), v.audio_codec && [v.audio_codec.toUpperCase(), chLabel(v.channels)].filter(Boolean).join(' '), v.size && fmtBytes(v.size), v.library].filter(Boolean).join(' · ');
    group.append(h('button.version' + (cur ? '.on' : ''), { role: 'radio', 'aria-checked': cur ? 'true' : 'false', onclick: () => {
      if (cur) return;
      versionPick[versionKey(it)] = v.id;
      history.replaceState(history.state, '', '#/item/' + v.id);
      viewItem(v.id);
    } }, h('b', null, label, top && h('span.vres', null, top)), sub && h('span', null, sub),
      v.position > 0 && v.runtime_sec ? h('i.vprog', null, h('i', { style: { width: Math.min(100, v.position / v.runtime_sec * 100) + '%' } })) : null));
  }
  return group;
}
// the audio and subtitle language this profile starts the film / series with; an episode stands for its series
async function titleLangsDialog(it) {
  const l = await GET(`/api/items/${it.id}/langs`);
  const series = it.kind !== 'movie';
  const opts = (list, cur) => list.map(c => h('option', { value: c, selected: c === cur }, langName(c)));
  const audio = h('select', null, h('option', { value: '' }, T.tlProfile), opts(l.audio.includes(l.audio_lang) || !l.audio_lang ? l.audio : [l.audio_lang, ...l.audio], l.audio_lang));
  const sub = h('select', null, h('option', { value: '' }, T.tlProfile), h('option', { value: 'off', selected: l.sub_lang === 'off' }, T.subOff),
    opts(l.subs.includes(l.sub_lang) || !l.sub_lang || l.sub_lang === 'off' ? l.subs : [l.sub_lang, ...l.subs], l.sub_lang));
  modal(T.tlTitle, h('div.a-form', null,
    h('p.small.muted', null, series ? T.tlSeriesHint : T.tlMovieHint),
    field(T.audioTrack, audio, l.audio.length ? null : T.tlNoAudio), field(T.subtitle, sub, l.subs.length ? null : T.tlNoSubs)),
  close => [h('button.btn', { onclick: close }, T.cancel), h('button.btn.primary', { onclick: async () => {
    await api('PUT', `/api/items/${it.id}/langs`, { audio_lang: audio.value, sub_lang: sub.value }); close(); toast(T.saved);
  } }, T.save)]);
}

// ---- ratings from other sites and the box office (GET …/scores, filled in after the page renders)
const SCORE_SITES = { imdb: 'IMDb', rt: 'Rotten Tomatoes', metacritic: 'Metacritic', tmdb: 'TMDB' };
const compactNum = v => new Intl.NumberFormat(T.locale, { notation: 'compact', maximumFractionDigits: 1 }).format(v);
const usd = (v, compact) => new Intl.NumberFormat(T.locale, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol',
  notation: compact ? 'compact' : 'standard', maximumFractionDigits: compact ? 1 : 0 }).format(v);

/** A row of site scores: the figure on the site's own scale, a hairline meter, the site and what it counts. */
function scoreStrip(ratings) {
  if (!ratings || !ratings.length) return null;
  return h('ul.scores', { 'aria-label': T.scoresLabel }, ratings.map(r => {
    const site = SCORE_SITES[r.source] || r.source;
    const pct = r.max === 100;
    const fig = h('span.score-fig', null, pct ? num(r.value, 0) : num(r.value, 1), h('small', null, pct ? (r.source === 'rt' ? '%' : '/100') : '/10'));
    const sub = r.votes ? T.scoreVotes(compactNum(r.votes)) : (r.source === 'rt' || r.source === 'metacritic') ? T.scoreCritics : '';
    const kids = [fig, h('span.score-meter', { style: '--v:' + Math.max(0, Math.min(1, r.value / r.max)).toFixed(3), 'aria-hidden': 'true' }),
      h('span.score-site', null, site), sub && h('span.score-sub', null, sub)];
    return h('li', null, r.url
      ? h('a.score', { href: r.url, target: '_blank', rel: 'noopener noreferrer', title: T.scoreOpen(site) }, kids)
      : h('div.score', null, kids));
  }));
}

/** Budget against worldwide gross: two ledger figures and two bars on one scale. */
function boxOfficeBlock(s, compact) {
  if (!s || !(s.budget > 0 || s.revenue > 0)) return null;
  const top = Math.max(s.budget || 0, s.revenue || 0);
  const row = (label, v, cls) => v > 0 && h('div.box-row' + cls, null,
    h('span.box-label', null, label),
    h('span.box-bar', { 'aria-hidden': 'true' }, h('i', { style: '--v:' + (v / top).toFixed(3) })),
    h('b.box-fig', { title: usd(v, false) }, usd(v, true)));
  const ratio = s.budget > 0 && s.revenue > 0 ? s.revenue / s.budget : 0;
  return h('div.box' + (compact ? '.compact' : ''), null,
    row(T.budget, s.budget, '.budget'),
    row(T.revenue + (compact ? '' : ' · ' + T.revenueHint), s.revenue, '.revenue'),
    ratio > 0 && h('p.box-ratio', null, ratio >= 1 ? T.boxRatio(num(ratio, ratio >= 10 ? 0 : 1)) : T.boxShort(num(ratio * 100, 0))),
    !compact && h('p.muted.small', null, T.boxNote));
}

/** Loads the scores into the given slots; slots stay empty (and hidden) when nothing is known. */
async function fillScores(url, ratingsSlot, boxSlot, compact, onRatings) {
  let s;
  try { s = await GET(url); } catch { return; }
  const strip = scoreStrip(s.ratings);
  if (ratingsSlot) {
    const hint = !s.omdb && state.me.user.is_admin && !compact && !APP && h('p.muted.small.score-hint', null, h('a', { href: '#/admin/library/data' }, T.scoresOmdbHint));
    put(ratingsSlot, strip, hint);
    ratingsSlot.hidden = !strip && !hint;
  }
  if (strip && onRatings) onRatings();
  if (boxSlot) {
    const box = boxOfficeBlock(s, compact);
    if (box) { put(boxSlot, compact ? box : [h('h2', null, T.boxOffice), box]); boxSlot.hidden = false; }
  }
}

async function viewItem(id) {
  const main = shell('item');
  const d = await GET('/api/items/' + id, { page: true });
  const it = d.item, ud = it.user_data || {};
  if (d.versions && versionKey(it)) {
    // open on the picked / last played version unless the URL already points at it
    const vk = versionKey(it), want = versionPick[vk] ?? d.preferred_version;
    if (want && want !== it.id && d.versions.some(v => v.id === want)) {
      versionPick[vk] = want;
      history.replaceState(history.state, '', '#/item/' + want);
      return viewItem(want);
    }
    versionPick[vk] = it.id;
  }
  document.title = it.title + ' – ' + T.appName;
  const kidsP = state.me.profile.is_kids;
  const bg = h('div.hero-img');
  const bimg = new Image();
  bimg.onload = () => { bg.style.backgroundImage = `url("${bimg.src}")`; };
  bimg.src = imgURL(it, 'backdrop');
  const playTarget = it.kind === 'movie' || it.kind === 'episode' ? it : d.play_next;
  let playLabel = T.play;
  if (playTarget) {
    const pud = playTarget.user_data || {};
    if (playTarget.kind === 'episode' && playTarget !== it) playLabel = pud.position > 0 ? T.resumeEp(playTarget.season_num, playTarget.episode_num) : T.playEp(playTarget.season_num, playTarget.episode_num);
    else if (pud.position > 0) playLabel = T.resume(fmtTime(pud.position));
  }
  const video = (it.streams || []).find(s => s.type === 'video');
  const audios = (it.streams || []).filter(s => s.type === 'audio');
  const subs = (it.streams || []).filter(s => s.type === 'subtitle');
  const facts = h('div.facts', null,
    it.year && h('span.badge', null, it.year), it.content_rating && h('span.badge', null, it.content_rating),
    it.runtime_sec > 0 && it.kind !== 'series' && h('span.badge', null, fmtRuntime(it.runtime_sec)),
    it.height > 0 && h('span.badge', null, resLabel(it.width, it.height)), it.hdr && h('span.badge.hot', null, it.hdr),
    it.video_codec && h('span.badge', null, it.video_codec.toUpperCase()), it.community_rating && h('span.badge.own-rating', null, icon('star'), num(it.community_rating, 1)));
  // films and series get the sites' scores under the facts (the lone star goes once they arrive) and the money below
  const hasScores = it.kind === 'movie' || it.kind === 'series';
  const scoresSlot = hasScores && h('div.scores-slot', { hidden: true });
  const boxSlot = hasScores && it.kind === 'movie' && h('section.box-sec', { hidden: true });
  if (hasScores) fillScores(`/api/items/${it.id}/scores`, scoresSlot, boxSlot, false, () => { const b = facts.querySelector('.own-rating'); b && b.remove(); });

  const playedBtn = h('button.btn.icon' + (ud.played ? '.on' : ''), { 'aria-pressed': ud.played ? 'true' : 'false', title: ud.played ? T.markUnplayed : T.markPlayed, 'aria-label': ud.played ? T.markUnplayed : T.markPlayed, onclick: async () => {
    await POST(`/api/items/${it.id}/played`, { played: !ud.played }); viewItem(id);
  } }, icon('check'));
  const favBtn = h('button.btn.icon' + (ud.favorite ? '.on' : ''), { 'aria-pressed': ud.favorite ? 'true' : 'false', title: T.favorite, 'aria-label': T.favorite, onclick: async () => {
    const v = !ud.favorite; await POST(`/api/items/${it.id}/favorite`, { favorite: v }); ud.favorite = v;
    favBtn.classList.toggle('on', ud.favorite); favBtn.setAttribute('aria-pressed', ud.favorite);
  } }, icon('heart', ud.favorite));
  const stars = h('div.stars', { role: 'radiogroup', 'aria-label': T.myRating });
  const paintStars = v => stars.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', v != null && i < v));
  for (let i = 1; i <= 5; i++) stars.append(h('button', { 'aria-label': T.starsN(i), onclick: async () => {
    const v = ud.stars === i ? null : i; await POST(`/api/items/${it.id}/stars`, { stars: v }); ud.stars = v; paintStars(v);
  } }, icon('star')));
  paintStars(ud.stars);
  const hideBtn = h('button.btn.icon', { title: ud.hidden ? T.unhide : T.hide, 'aria-label': ud.hidden ? T.unhide : T.hide, onclick: async () => {
    await POST(`/api/items/${it.id}/hide`, { hidden: !ud.hidden }); toast(ud.hidden ? T.saved : T.hiddenToast); viewItem(id);
  } }, icon(ud.hidden ? 'eye' : 'eyeOff'));
  const canParty = it.kind === 'movie' || it.kind === 'episode' || !!playTarget;
  const canDl = it.kind === 'movie' || it.kind === 'episode';
  const moreBtn = h('button.btn.more-btn', { 'aria-haspopup': 'menu', onclick: e => popMenu(e.currentTarget, [
    !kidsP && [T.addToCollection, () => addToCollectionMenu(it, moreBtn)],
    canParty && [T.startParty, async () => { const r = await POST('/api/party', { item_id: (playTarget || it).id, everyone: false }); go(`#/play/${(playTarget || it).id}?party=${r.code}`); }],
    canDl && [T.subSearch + '…', () => subSearchDialog(it)],
    canDl && [T.download + '…', () => modal(T.download, h('div', null, h('p.muted', null, T.dlKept), downloadWidget(it)), close => [h('button.btn', { onclick: close }, T.close)])],
    state.me.user.is_admin && (it.kind === 'movie' || it.kind === 'series') && [T.fixMatch, () => fixMatchDialog(it)],
    state.me.user.is_admin && (it.kind === 'series' || it.kind === 'season') && [T.segAnalyze, async () => { const r = await POST('/api/admin/segments/analyze', { item_id: it.id }); toast(T.segQueued(r.seasons)); }],
  ]) }, icon('more', true), h('span.lbl', null, T.moreBtn));
  moreBtn.setAttribute('aria-label', T.moreBtn);
  const langBtn = (it.kind === 'movie' || it.kind === 'series' || it.kind === 'episode') &&
    h('button.btn', { title: T.tlTitle, 'aria-label': T.tlTitle, onclick: () => titleLangsDialog(it) }, icon('cc'), h('span.lbl', null, T.tlBtn));
  const tagBox = !kidsP && tagEditor(it);
  const sideInfo = h('dl.side-info', null,
    it.genres && [h('dt', null, T.genres), h('dd', null, it.genres.join(', '))],
    it.runtime_sec > 0 && (it.kind === 'movie' || it.kind === 'episode') && [h('dt', null, T.runtimeLabel), h('dd', null, `${fmtRuntime(it.runtime_sec)} · ${T.endsAt(endClock(it))}`)],
    video && [h('dt', null, T.video), h('dd', null, `${video.codec.toUpperCase()} ${it.width}×${it.height}${it.hdr ? ' ' + it.hdr : ''}${it.bitrate ? ', ' + num(it.bitrate / 1e6, 1) + ' Mbps' : ''}`)],
    audios.length > 0 && [h('dt', null, T.audio), h('dd', null, audios.map(a => `${langName(a.lang)} · ${a.codec.toUpperCase()}${a.channels ? ' ' + chLabel(a.channels) : ''}`).join(', '))],
    subs.length > 0 && [h('dt', null, T.subtitles), h('dd', null, subs.map(s => langName(s.lang) + (s.forced ? ` (${T.forced})` : '') + (s.text_based ? '' : ` [${T.imageSub}]`)).join(', '))],
    it.container && [h('dt', null, T.file), h('dd', null, `${it.container.toUpperCase()}, ${fmtBytes(it.size)}`)],
    d.collections && d.collections.length > 0 && [h('dt', null, T.inCollections), h('dd', null, d.collections.map((c, i) => [i ? ', ' : '', h('a', { href: '#/collections/' + c.id }, c.name)]))]);

  // on a phone a long overview would push Play off the screen: it shows four lines and opens on a tap
  const overview = it.overview && h('p.overview', null, it.overview);
  const overviewMore = overview && h('button.overview-more', { type: 'button', hidden: true, 'aria-expanded': 'false', onclick: () => {
    const open = overview.classList.toggle('open');
    overviewMore.textContent = open ? T.readLess : T.readMore;
    overviewMore.setAttribute('aria-expanded', open ? 'true' : 'false');
  } }, T.readMore);

  const titleBlock = it.kind === 'episode'
    ? [h('div.sub', null, h('a', { href: '#/item/' + it.series_id }, it.series_title), '  ', T.ep(it.season_num, it.episode_num)), h('h1', null, it.title)]
    : it.kind === 'season' ? [h('div.sub', null, h('a', { href: '#/item/' + it.series_id }, it.series_title)), h('h1', null, it.title)] : [h('h1', null, it.title)];

  main.append(h('section.detail-hero', null, bg, h('div.detail', null,
    h('div.poster', null, artImg(it, it.kind === 'episode' ? 'thumb' : 'poster', it.title)),
    h('div', null, titleBlock, facts, scoresSlot, overview, overviewMore,
      d.versions && h('div.versions-wrap', null, h('div.vhead', null, T.versionsN(d.versions.length)), versionPicker(it, d.versions)),
      h('div.actions', null,
        playTarget && h('button.btn.primary.big', { onclick: () => go('#/play/' + playTarget.id) }, icon('play'), playLabel),
        itemTrailerBtn(it), langBtn, moreBtn,
        h('div.marks', null, playedBtn, favBtn, hideBtn, stars))))));
  // a series is opened for its episodes: they come right after the title, the details below them
  if (it.kind === 'series' && d.seasons) {
    const tabs = h('div.tabs', { role: 'tablist' });
    const list = h('div.episodes');
    const seasonBtn = h('button.btn.season-mark', { type: 'button', hidden: true });
    const seasonDl = h('span.row-gap');
    let seasonGen = 0;
    const showSeason = async (s, btn) => {
      const my = ++seasonGen;
      tabs.querySelectorAll('.chip').forEach(c => { c.classList.remove('on'); c.setAttribute('aria-selected', 'false'); });
      btn.classList.add('on'); btn.setAttribute('aria-selected', 'true');
      const eps = await GET(`/api/items/${s.id}/children`);
      if (my !== seasonGen) return;
      const paint = () => {
        s.unplayed_count = eps.filter(e => !(e.user_data || {}).played).length;
        put(btn, T.season(s.season_num), s.unplayed_count ? h('span.n', null, s.unplayed_count) : null);
        const all = !s.unplayed_count;
        put(seasonBtn, icon('check'), all ? T.seasonSeen : T.seasonMark);
        seasonBtn.classList.toggle('on', all); seasonBtn.setAttribute('aria-pressed', String(all));
        seasonBtn.hidden = !eps.length;
      };
      seasonBtn.onclick = async () => {
        const seen = !s.unplayed_count;
        if (seen && !(await confirmBox(T.seasonUnmarkAsk(T.season(s.season_num)), T.markUnplayed))) return;
        seasonBtn.disabled = true;
        try { await POST(`/api/items/${s.id}/played`, { played: !seen }); if (my === seasonGen) await showSeason(s, btn); }
        finally { seasonBtn.disabled = false; }
      };
      put(list, ...eps.map(e => episodeRow(e, paint)));
      put(seasonDl, deviceSeasonBtn(`${it.title} · ${T.season(s.season_num)}`, eps));
      paint();
    };
    let first = null;
    d.seasons.forEach(s => {
      const b = h('button.chip', { role: 'tab', onclick: () => showSeason(s, b) }, T.season(s.season_num), s.unplayed_count ? h('span.n', null, s.unplayed_count) : null);
      tabs.append(b);
      if (!first || (d.play_next && d.play_next.parent_id === s.id)) first = [s, b];
    });
    main.append(h('h2', { class: 'mt7' }, T.seasons), h('div.season-bar', null, tabs, h('div.row-gap', null, seasonDl, seasonBtn)), list);
    if (first) showSeason(...first);
  }
  if (it.kind === 'season' && d.episodes) main.append(h('h2', { class: 'mt7 mb3' }, T.episodes), deviceSeasonBtn([it.series_title, it.title].filter(Boolean).join(' · '), d.episodes) || '', h('div.episodes', null, d.episodes.map(e => episodeRow(e))));
  if (it.kind === 'movie' && it.tmdb_id) main.append(itemCollectionShelf(it));
  if (hasScores && it.tmdb_id) main.append(itemPeople(it));
  main.append(h('div.below', null,
    sideInfo.childElementCount > 0 && h('section', null, h('h2', null, T.data), sideInfo), // a series without metadata has nothing to list
    boxSlot,
    tagBox && h('section', null, h('h2', null, T.tags), tagBox)));

  if (overviewMore) requestAnimationFrame(() => { overviewMore.hidden = overview.scrollHeight <= overview.clientHeight + 1; });

  if (it.kind === 'episode' && d.next) main.append(shelf(T.nextEp, [d.next], 'landscape', { playOnClick: true }));
  if (d.similar && d.similar.length) main.append(shelf(T.similar, d.similar, 'poster'));
}

// Subtitle search (OpenSubtitles). onPicked gets the new subtitle stream after a download.
// It lives in an element of its own so the player can show it in its popover (a modal would
// stay hidden behind a fullscreen player).
function subSearchPanel(item, onPicked) {
  const profileLangs = (state.me.profile.sub_langs || '').split(',').filter(Boolean);
  const pool = [...new Set([...profileLangs, 'hun', 'eng', 'ger'])];
  let langs = profileLangs.length ? profileLangs.slice() : ['hun', 'eng'];
  const chips = h('div.chips.sub-langs', { role: 'group', 'aria-label': T.subSearchLangs });
  const list = h('div.sub-results', { 'aria-live': 'polite' });
  const root = h('div.sub-search', null, chips, list);
  let gen = 0;
  const paintChips = () => put(chips, ...pool.map(l => h('button.chip' + (langs.includes(l) ? '.on' : ''), { 'aria-pressed': langs.includes(l) ? 'true' : 'false', onclick: () => {
    langs = langs.includes(l) ? langs.filter(x => x !== l) : [...langs, l];
    if (!langs.length) langs = [l];
    paintChips(); load();
  } }, langName(l))));
  const row = r => {
    const flags = [
      r.hash_match && h('span.badge.hot', { title: T.subHashHint }, T.subHash),
      r.trusted && h('span.badge', null, T.subTrusted),
      r.hearing_impaired && h('span.badge', { title: T.subHIHint }, 'HI'),
      r.forced && h('span.badge', null, T.forced),
      r.machine_made && h('span.badge.warn', null, T.subMachine),
    ];
    const btn = h('button.btn' + (r.have ? '' : '.primary'), { disabled: !!r.have, onclick: async () => {
      btn.disabled = true; put(btn, T.subDownloading);
      try {
        const res = await POST(`/api/items/${item.id}/subtitles/download`, { file_id: r.file_id, lang: r.lang, release: r.release || r.file_name || '', hearing_impaired: !!r.hearing_impaired, forced: !!r.forced });
        r.have = true; put(btn, icon('check'), T.subHave); btn.classList.remove('primary');
        toast(res.remaining >= 0 ? T.subDownloadedLeft(res.remaining) : T.subDownloaded);
        onPicked && onPicked(res.stream);
      } catch { btn.disabled = false; put(btn, T.download); }
    } }, r.have ? [icon('check'), T.subHave] : T.download);
    return h('div.sub-row', null,
      h('span.sub-lang', null, (r.lang || '?').toUpperCase()),
      h('div.sub-main', null, h('b', { title: r.file_name || r.release }, r.release || r.file_name || T.unknownLang),
        h('div.sub-meta', null, ...flags.filter(Boolean), h('span.muted.small', null, [T.subDownloads(r.downloads), r.uploader].filter(Boolean).join(' · ')))),
      btn);
  };
  async function load() {
    const my = ++gen;
    put(list, h('p.muted', null, T.subSearching));
    let res;
    try { res = await GET(`/api/items/${item.id}/subtitles/search?langs=${encodeURIComponent(langs.join(','))}`, { quiet: true }); }
    catch (e) { if (my === gen) put(list, h('p.bad', null, e.message || T.netErr)); return; }
    if (my !== gen) return;
    if (!res.enabled) { chips.remove(); put(list, h('p.note-off', null, state.me.user.is_admin ? T.subNotConfiguredAdmin : T.subNotConfigured)); return; }
    if (!res.results.length) { put(list, h('p.muted', null, T.subNone)); return; }
    put(list, ...res.results.map(row), h('p.muted.small.sub-credit', null, T.subCredit));
  }
  paintChips(); load();
  return root;
}
function subSearchDialog(item) {
  modal(T.subSearch, subSearchPanel(item, null), close => [h('button.btn', { onclick: close }, T.close)]).box.classList.add('wide');
}

function episodeRow(e, onSeen) {
  const ud = e.user_data || {};
  const art = artImg(e, 'thumb', e.title);
  if (ud.position > 0 && e.runtime_sec) art.append(h('div.prog', null, h('i', { style: { width: Math.min(100, ud.position / e.runtime_sec * 100) + '%' } })));
  return h('div.ep.card' + (ud.played ? '.watched' : ''), { tabindex: 0, role: 'link', onclick: ev => { if (!ev.target.closest('button')) go('#/play/' + e.id); }, onkeydown: ev => { if (ev.key === 'Enter' && ev.target === ev.currentTarget) go('#/play/' + e.id); } },
    art,
    h('div', null, h('h3', null, e.episode_num != null ? `${e.episode_num}. ` : '', e.title), h('p', null, e.overview || ''), h('span.muted.small', null, e.runtime_sec ? fmtRuntime(e.runtime_sec) : '',
      e.version_count > 1 && [e.runtime_sec ? ' · ' : '', h('a.vlink', { href: '#/item/' + e.id, title: T.versionsN(e.version_count), onclick: ev => ev.stopPropagation() }, T.versionsShort(e.version_count))])),
    h('div.row-gap', null,
      h('button.btn.icon' + (ud.played ? '.on' : ''), { title: ud.played ? T.markUnplayed : T.markPlayed, 'aria-label': ud.played ? T.markUnplayed : T.markPlayed, onclick: async ev => {
        const btn = ev.currentTarget;
        await POST(`/api/items/${e.id}/played`, { played: !ud.played }); ud.played = !ud.played;
        btn.classList.toggle('on', ud.played); btn.closest('.ep').classList.toggle('watched', ud.played);
        e.user_data = ud; if (typeof onSeen === 'function') onSeen();
      } }, icon('check'))));
}

async function addToCollectionMenu(it, anchor) {
  const cols = (await GET('/api/collections')).filter(c => c.kind === 'manual');
  const target = it.kind === 'season' || it.kind === 'episode' ? it.series_id || it.id : it.id;
  popMenu(anchor, [
    ...cols.map(c => [c.name, async () => { await POST(`/api/collections/${c.id}/items/${target}`); toast(T.addedTo(c.name)); }]),
    [T.newCollection, () => {
      const name = h('input', { type: 'text', maxlength: 80 });
      const shared = h('input', { type: 'checkbox' });
      modal(T.newManual, h('div', null, field(T.collName, name), h('label.check', null, shared, T.shared)), close => [h('button.btn', { onclick: close }, T.cancel),
        h('button.btn.primary', { onclick: async () => {
          const c = await POST('/api/collections', { name: name.value, kind: 'manual', shared: shared.checked });
          await POST(`/api/collections/${c.id}/items/${target}`); close(); toast(T.addedTo(c.name));
        } }, T.create)]);
    }],
  ]);
}

function tagEditor(it) {
  let tags = [...(it.tags || [])];
  const box = h('div.tags', { 'aria-label': T.tags });
  const listId = 'tagopts' + it.id;
  const dl = h('datalist', { id: listId });
  GET('/api/facets').then(f => put(dl, ...f.tags.map(t => h('option', { value: t.value })))).catch(() => {});
  const save = async () => { const r = await api('PUT', `/api/items/${it.id}/tags`, { tags }); tags = r.tags; render(); };
  const input = h('input', { type: 'text', placeholder: T.addTag, list: listId, 'aria-label': T.addTag, onkeydown: e => {
    if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); tags.push(input.value.trim()); input.value = ''; save(); }
  } });
  const render = () => put(box, icon('tag'), ...tags.map(t => h('span.chip', null, t, h('button', { class: 'chip-x', 'aria-label': T.removeTag(t), onclick: () => { tags = tags.filter(x => x !== t); save(); } }, icon('x')))), input, dl);
  render();
  return h('div', { class: 'mb3' }, box);
}

function downloadWidget(it) {
  const q = h('select', { 'aria-label': T.downloadQ, style: { width: 'auto' } },
    h('option', { value: 'original' }, T.original), ['1080p', '720p', '480p', '360p'].map(v => h('option', { value: v }, v)));
  if (DEV) q.value = '720p'; // to a phone: a smaller file is the usual choice
  const btn = h('button.btn', { onclick: async () => {
    btn.disabled = true;
    try {
      const r = await POST(`/api/items/${it.id}/download`, { quality: q.value });
      if (DEV) { await deviceWant(it, r, q.value); return; }
      if (r.url) { location.href = r.url; return; }
      toast(T.dlStarted);
      dlWatch(true);
    } finally { btn.disabled = false; }
  } }, icon('dl'), DEV ? T.dlToDevice : T.download);
  return h('span.row-gap', null, q, btn);
}

// ===================================================================== downloads to the device (Android app)
// window.KinoraOffline (apps/android, KinoraOffline.java): the server prepares the MP4, then the phone's
// DownloadManager fetches it, and the app's launcher plays it without the server. A download belongs to the
// profile that asked for it (offline only the last profile's downloads show, so a kids profile never sees
// another's); what was watched offline comes back here and is sent to the server.
const DEV = (() => { try { return window.KinoraOffline && window.KinoraOffline.available() ? window.KinoraOffline : null; } catch { return null; } })();
function devCall(fn) { try { const r = JSON.parse(fn()); return r && r.error ? null : r; } catch { return null; } }

// asked on the title page: remember it on the device; the hand-over waits until the server has the file
async function deviceWant(it, job, quality) {
  const r = deviceAsk(it, job.key || '', quality);
  if (!r) return toast(T.dlDeviceFailed, true);
  if (r.state === 'done') return toast(T.dlOnDevice);
  if (job.url) await deviceStart(it.id, job.url); // the original file: nothing to prepare
  toast(T.dlDeviceStarted);
  deviceHandOff();
}
// puts it on the device's list; without a key the server is still to be asked (deviceHandOff, or the app itself)
function deviceAsk(it, key, quality) {
  const p = state.me.profile;
  const meta = { series: it.series_title || '', position: (it.user_data && it.user_data.position) || 0,
    episode: it.kind === 'episode' && it.season_num != null ? `S${String(it.season_num).padStart(2, '0')}E${String(it.episode_num || 0).padStart(2, '0')}` : '' };
  return devCall(() => DEV.want(JSON.stringify({ id: it.id, key, title: it.title, meta, quality, profile: p.id })));
}

// the subtitles go along as text (fetched with this session), the file through a stream-token URL
async function deviceStart(id, url) {
  let subs = [];
  try {
    const d = await GET('/api/items/' + id, { quiet: true });
    const text = (d.item.streams || []).filter(st => st.type === 'subtitle' && st.text_based).slice(0, 10);
    for (const st of text) {
      const r = await fetch(`/api/items/${id}/subtitles/${st.type_index}`, { credentials: 'same-origin' });
      if (r.ok) subs.push({ lang: st.lang, label: st.title || (T.langNames[st.lang] || st.lang), text: await r.text() });
    }
  } catch { subs = []; } // without subtitles rather than not at all
  return devCall(() => DEV.start(id, url, JSON.stringify(subs)));
}

// A whole season to the phone: what the profile does not have yet (or failed) is put on the device's list, and
// deviceHandOff asks the server for it a few at a time. Hidden where there is nothing left to fetch.
function deviceSeasonBtn(title, eps) {
  if (!DEV || !eps.length) return null;
  const pid = state.me.profile.id;
  const missing = () => {
    const have = new Set((devCall(() => DEV.list()) || []).filter(x => x.state !== 'failed' && (x.profiles || []).includes(pid)).map(x => x.id));
    return eps.filter(e => !have.has(e.id));
  };
  const btn = h('button.btn', { type: 'button', onclick: () => {
    const todo = missing();
    if (!todo.length) return paint();
    const q = h('select', { 'aria-label': T.downloadQ }, h('option', { value: 'original' }, T.original), ['1080p', '720p', '480p', '360p'].map(v => h('option', { value: v }, v)));
    q.value = '720p';
    modal(T.seasonDl, h('div', { class: 'stack' }, h('p', null, title), h('p.muted', null, (DEV.space ? T.seasonDlInfo : T.seasonDlInfoOpen)(todo.length)), field(T.downloadQ, q)), close => [
      h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: () => {
        const room = devCall(() => DEV.space()); // apps before 1.2.6 can't tell
        const need = seasonBytes(todo, q.value) + DEV_KEEP_FREE;
        if (room && room.free >= 0 && room.free < need) return toast(T.seasonDlNoRoom(num(need / 1e9, 1), num(room.free / 1e9, 1)), true);
        const ok = todo.filter(e => deviceAsk(e, '', q.value)).length;
        close();
        toast(ok ? T.seasonDlStarted(ok) : T.dlDeviceFailed, !ok);
        paint();
        deviceHandOff();
      } }, icon('dl'), T.download)]);
  } });
  const paint = () => { const n = missing().length; btn.hidden = !n; put(btn, icon('dl'), `${T.seasonDl} (${n})`); };
  paint();
  return btn;
}
// what the files will take up at most: the prepared ones never have a higher bit rate than the setting
const DEV_KEEP_FREE = 1.5e9, DEV_BITRATES = { '1080p': 6e6, '720p': 3e6, '480p': 1.2e6, '360p': 6e5 };
function seasonBytes(eps, quality) {
  return eps.reduce((sum, e) => sum + (quality === 'original' ? e.size || (e.bitrate || 0) * (e.runtime_sec || 0) / 8
    : (DEV_BITRATES[quality] + 2e5) * (e.runtime_sec || 0) / 8), 0);
}

// Hands every title the server has finished to the phone, and asks for the ones that are still to be prepared
// (a season is longer than what one user may have in preparation). Every 5 s while the web client is open;
// after that the app goes on by itself with the same rules (HandOffJob.java, HandOffRules.java; since 1.2.6).
// A few files at a time: their links are valid for hours only.
const DEV_MAX_RUNNING = 3;
let handOffTimer = 0, handingOff = false;
async function deviceHandOff() {
  clearTimeout(handOffTimer);
  if (!DEV || !state.me || !state.me.profile || handingOff) return;
  const pid = state.me.profile.id;
  const all = devCall(() => DEV.list()) || [];
  const waiting = all.filter(x => x.state === 'preparing');
  if (!waiting.length) return;
  handingOff = true;
  try {
    let running = all.filter(x => x.state === 'downloading').length, full = false;
    const { jobs } = await GET('/api/downloads', { quiet: true });
    for (const x of waiting) {
      if (!state.me || !state.me.profile || state.me.profile.id !== pid) return;
      const room = running < DEV_MAX_RUNNING, j = x.key && jobs.find(j => j.key === x.key);
      if (j) {
        if (j.status === 'done' && j.file_url && room) { await deviceStart(x.id, j.file_url); running++; }
        else if (j.status === 'error' && DEV.fail) devCall(() => DEV.fail(x.id));
      } else if (!full && (x.profiles || []).includes(pid) && (room || x.quality !== 'original')) {
        try {
          const r = await POST(`/api/items/${x.id}/download`, { quality: x.quality || '720p' }, { quiet: true });
          if (r.url) { await deviceStart(x.id, r.url); running++; }
          else if ((devCall(() => DEV.list()) || []).some(y => y.id === x.id && y.state === 'preparing')) { // not deleted meanwhile
            devCall(() => DEV.want(JSON.stringify({ id: x.id, key: r.key, title: x.title, meta: x.meta, quality: x.quality, profile: pid })));
          }
        } catch (e) {
          if ([400, 404, 410].includes(e.status)) { if (DEV.fail) devCall(() => DEV.fail(x.id)); } else full = true;
        }
      }
    }
  } catch { /* offline for a moment */ } finally {
    handingOff = false;
    clearTimeout(handOffTimer);
    handOffTimer = setTimeout(deviceHandOff, 5000);
  }
}

// on every start with a profile: tell the phone who is watching, send what was watched offline
let deviceSyncedFor = 0;
async function deviceSync() {
  if (!DEV || !state.me || !state.me.profile) return;
  const p = state.me.profile;
  if (deviceSyncedFor === p.id) return;
  deviceSyncedFor = p.id;
  devCall(() => DEV.setProfile(JSON.stringify({ id: p.id, name: p.name, kids: !!p.is_kids })));
  for (const q of devCall(() => DEV.takeProgress(p.id)) || []) {
    await POST(`/api/items/${q.id}/progress`, { position: q.position, ended: !!q.ended }, { quiet: true }).catch(() => {});
  }
  deviceHandOff();
}

// how far a file on its way to the phone is: what to say, and the part done (null: nothing to measure);
// jobs: the server's list, for a file it is still preparing
function deviceProgress(x, jobs) {
  if (x.state === 'done') return [T.dlOnDevice, null];
  if (x.state === 'downloading') return [T.dlTransferring(Math.round((x.progress || 0) * 100)), x.progress || 0];
  if (x.state !== 'preparing') return [T.dlDeviceFailed, null];
  const job = jobs.find(j => j.key === x.key && j.status === 'running');
  return [T.dlPreparing, job ? job.progress : null];
}
// the Downloads page: what this profile has on the phone (list: its entries)
function deviceSection(list, jobs, onChange) {
  if (!DEV) return null;
  const pid = state.me.profile.id;
  return h('section.dl-sec', null, h('h2', null, T.dlDeviceTitle),
    list.length ? h('ul.dl-list', null, list.map(x => {
      const [text, part] = deviceProgress(x, jobs);
      return dlRow({ key: 'dev' + x.id, id: x.id, title: x.title, over: [x.meta && x.meta.series, x.meta && x.meta.episode], facts: [x.quality === 'original' ? T.original : x.quality],
        state: text, bad: x.state === 'failed', part, acts: [
          x.state === 'failed' && h('button.btn', { onclick: async () => {
            const it = (await GET('/api/items/' + x.id)).item;
            const job = await POST(`/api/items/${x.id}/download`, { quality: x.quality || '720p' });
            await deviceWant(it, job, x.quality || '720p'); onChange();
          } }, T.retry),
          h('button.btn.ghost', { onclick: () => { devCall(() => DEV.remove(x.id, pid)); onChange(); } }, T.delete)] });
    })) : h('p.muted', null, T.dlDeviceEmpty),
    h('p.muted.small.dl-hint', null, T.dlDeviceHint));
}

// one download: poster, what it is, how far it is, what can be done with it
function dlRow({ key, id, item, title, over = [], facts = [], state, bad, part, acts = [] }) {
  const href = '#/item/' + id;
  const pct = part == null ? null : Math.round(part * 100);
  const el = h('li.dl-row', null,
    h('a.dl-art', { href, tabindex: -1, 'aria-hidden': 'true' }, artImg(item || { id, title }, 'poster', '')),
    h('div.dl-what', null,
      over.some(Boolean) && h('span.muted.small', null, over.filter(Boolean).join(' · ')),
      h('a.dl-title', { href }, title),
      h('span.muted.small.dl-facts', null, facts.filter(Boolean).join(' · '))),
    h('div.dl-state' + (bad ? '.bad' : ''), null, h('span.dl-say', null, state),
      pct != null && h('div.bar', { role: 'progressbar', 'aria-label': title, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct }, h('i', { style: { width: pct + '%' } }))),
    h('div.dl-acts', null, acts));
  el._key = key;
  return el;
}

async function fixMatchDialog(it) {
  const qi = h('input', { type: 'text', value: it.title });
  const yi = h('input', { type: 'number', value: it.year || '' });
  const idi = h('input', { type: 'number', placeholder: T.egTmdbId });
  const results = h('div', { class: 'stack mt3' });
  const kind = it.kind === 'series' ? 'series' : 'movie';
  let m;
  const apply = async tmdbId => { await POST(`/api/items/${it.id}/metadata/match`, { tmdb_id: +tmdbId }); m.close(); toast(T.saved); viewItem(it.id); };
  const search = async () => {
    const r = await GET(`/api/admin/metadata/search?kind=${kind}&q=${encodeURIComponent(qi.value)}&year=${yi.value || 0}`);
    put(results, ...r.slice(0, 10).map(x => h('div.entry', null,
      x.poster ? h('img', { src: x.poster, alt: '', class: 'match-thumb' }) : null,
      h('div', { class: 'grow-min' }, h('b', null, x.title), ' ', h('span.muted', null, x.year || ''), h('div.small.muted', null, (x.overview || '').slice(0, 140))),
      h('button.btn', { onclick: () => apply(x.id) }, T.matchApply))));
    if (!r.length) results.append(h('p.muted', null, T.searchEmpty));
  };
  m = modal(T.fixMatch, h('div', null, h('div.grid2', null, field(T.title, qi), field(T.year, yi)), h('button.btn', { onclick: search }, T.matchSearch),
    results, h('div', { class: 'mt4' }, field(T.tmdbId, idi))), close => [h('button.btn', { onclick: close }, T.cancel), h('button.btn.primary', { onclick: () => idi.value && apply(idi.value) }, T.matchApply)]);
}

// ===================================================================== collections
async function viewCollections() {
  const main = shell('collections');
  const cols = await GET('/api/collections');
  const kids = state.me.profile.is_kids;
  main.append(h('div.page-head', null, h('h1', null, T.collections), !kids && h('div.row-gap', null,
    h('button.btn', { onclick: newManual }, icon('plus'), T.newManual), h('a.btn.primary', { href: '#/collections/new?smart=1' }, icon('plus'), T.newSmart))));
  if (!cols.length) { main.append(emptyNote(T.collNone, T.collEmpty)); return; }
  const shelves = await Promise.all(cols.map(c => GET(`/api/collections/${c.id}?limit=20`, { quiet: true }).catch(() => null)));
  for (const [i, c] of cols.entries()) {
    const r = shelves[i];
    if (!r) continue;
    const head = [c.name, c.kind === 'smart' ? ' · smart' : '', c.shared ? ' · ' + T.sharedShort : ''].join('');
    main.append(shelf(head, r.items, 'poster', { more: '#/collections/' + c.id }));
  }
  function newManual() {
    const name = h('input', { type: 'text', maxlength: 80 });
    const shared = h('input', { type: 'checkbox' });
    const pin = h('input', { type: 'checkbox' });
    modal(T.newManual, h('div', null, field(T.collName, name), h('label.check', null, shared, T.shared), h('label.check', null, pin, T.pinned)), close => [h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => { const c = await POST('/api/collections', { name: name.value, kind: 'manual', shared: shared.checked, pinned: pin.checked }); close(); go('#/collections/' + c.id); } }, T.create)]);
  }
}

async function viewCollection(id) {
  const main = shell('collections');
  const r = await GET(`/api/collections/${id}?limit=500`, { page: true });
  const c = r.collection, kids = state.me.profile.is_kids;
  const pinBtn = !kids && h('button.btn' + (c.pinned ? '.on' : ''), { onclick: async () => { await api('PATCH', '/api/collections/' + id, { pinned: !c.pinned }); viewCollection(id); } }, c.pinned ? T.pinnedOn : T.pinned);
  main.append(h('div.page-head', null, h('div', null, h('h1', null, c.name), h('span.muted', null, `${T.titlesN(r.total)} · ${c.kind === 'smart' ? T.smart : T.manual}${c.shared ? ' · ' + T.sharedShort : ''}`)),
    !kids && h('div.row-gap', null, pinBtn,
      c.kind === 'smart' && h('a.btn', { href: `#/collections/${id}/edit` }, T.edit),
      c.kind === 'manual' && h('button.btn', { onclick: () => renameColl(c) }, T.edit),
      h('button.btn.danger', { onclick: async () => { if (await confirmBox(T.confirmDelete(c.name))) { await api('DELETE', '/api/collections/' + id); go('#/collections'); } } }, T.delete))));
  const grid = h('div.grid');
  const items = r.items;
  const render = () => put(grid, ...items.map((it, i) => card(it, 'poster', { menu: kids || c.kind !== 'manual' ? null : (x, btn) => popMenu(btn, [
    i > 0 && [T.moveUp, () => move(i, -1)], i < items.length - 1 && [T.moveDown, () => move(i, 1)],
    [T.removeFromColl, async () => { await api('DELETE', `/api/collections/${id}/items/${x.id}`); items.splice(i, 1); render(); toast(T.removedFrom(c.name)); }]]) })));
  const move = async (i, d) => { [items[i], items[i + d]] = [items[i + d], items[i]]; render(); await api('PUT', `/api/collections/${id}/order`, { items: items.map(x => x.id) }); };
  render();
  main.append(items.length ? grid : h('p.empty', null, T.noResults));
  function renameColl(c) {
    const name = h('input', { type: 'text', value: c.name });
    const shared = h('input', { type: 'checkbox', checked: c.shared });
    modal(T.edit, h('div', null, field(T.collName, name), h('label.check', null, shared, T.shared)), close => [h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => { await api('PATCH', '/api/collections/' + c.id, { name: name.value, shared: shared.checked }); close(); viewCollection(c.id); } }, T.save)]);
  }
}

async function viewCollectionEdit(id, q) {
  const main = shell('collections');
  const f = state.facets || (state.facets = await facets());
  const libs = state.libs || (state.libs = await GET('/api/libraries'));
  const allCols = await GET('/api/collections');
  let c = { name: '', kind: 'smart', shared: false, pinned: false, rules: { match: 'all', rules: [], sort: 'title', order: 'asc', limit: 0 } };
  if (id) c = (await GET(`/api/collections/${id}?limit=1`)).collection;
  else { const draft = sessionStorage.getItem('kinora-draft-rules'); if (draft) { c.rules = JSON.parse(draft); sessionStorage.removeItem('kinora-draft-rules'); } }
  const rs = c.rules || { match: 'all', rules: [] };
  const name = h('input', { type: 'text', value: c.name, maxlength: 80 });
  const shared = h('input', { type: 'checkbox', checked: c.shared });
  const pinned = h('input', { type: 'checkbox', checked: c.pinned });
  const match = h('select', null, h('option', { value: 'all', selected: rs.match !== 'any' }, T.matchAll), h('option', { value: 'any', selected: rs.match === 'any' }, T.matchAny));
  const sort = h('select', null, f.sorts.map(s => h('option', { value: s.value, selected: s.value === (rs.sort || 'title') }, lbl(T.sortLabels, s.value, s.label))));
  const order = h('select', { 'aria-label': T.order }, h('option', { value: 'asc', selected: rs.order !== 'desc' }, T.asc), h('option', { value: 'desc', selected: rs.order === 'desc' }, T.desc));
  const limit = h('input', { type: 'number', min: 0, value: rs.limit || '' });
  const rows = h('div', { class: 'stack' });
  const previewHead = h('h2', null, T.preview(0));
  const previewGrid = h('div.grid');
  const fieldDesc = name => f.fields.find(x => x.field === name);

  const valueInput = (fd, v) => {
    const opt = (val, label) => h('option', { value: val, selected: String(v) === String(val) }, label);
    switch (fd.type) {
      case 'enum': return h('select', null, fd.enum.map(o => opt(o.value, lbl(T.kindOpts, o.value, o.label))));
      case 'library': return h('select', null, libs.map(l => opt(l.id, l.name)));
      case 'genre': return h('select', null, f.genres.map(g => opt(g.value, g.label || g.value)));
      case 'tag': return h('select', null, f.tags.map(t => opt(t.value, t.value)));
      case 'streaming': { // the library's filter can save several services as one rule
        const list = (f.streaming || []).map(p => [String(p.id), provName(p)]), cur = String(v ?? '');
        if (cur && !list.some(([id]) => id === cur)) list.push([cur, cur.split(',').map(id => (list.find(([x]) => x === id) || [0, id])[1]).join(', ')]);
        return h('select', null, list.map(([id, n]) => opt(id, n)));
      }
      case 'collection': return h('select', null, allCols.filter(x => x.id !== id).map(x => opt(x.id, x.name)));
      case 'bool': return h('select', null, opt('true', T.yes), opt('false', T.no));
      case 'number': case 'days': return h('input', { type: 'number', value: v ?? '' });
      default: return h('input', { type: 'text', value: v ?? '' });
    }
  };
  const ruleRow = r => {
    const fsel = h('select', { 'aria-label': T.ruleField }, f.fields.map(x => h('option', { value: x.field, selected: x.field === r.field }, lbl(T.ruleFields, x.field, x.label))));
    const osel = h('select', { 'aria-label': T.ruleOp });
    let vin;
    const row = h('div.row-gap.rule-row');
    const rebuild = (keepV) => {
      const fd = fieldDesc(fsel.value);
      put(osel, ...fd.ops.map(o => h('option', { value: o, selected: o === r.op }, T.ops[o] || o)));
      const nv = valueInput(fd, keepV ? r.value : undefined);
      nv.setAttribute('aria-label', T.ruleValue);
      if (vin) vin.replaceWith(nv); vin = nv;
      for (const el of [osel, vin]) { el.onchange = preview; el.oninput = preview; }
    };
    fsel.onchange = () => { r.op = null; rebuild(false); preview(); };
    rebuild(true);
    row.append(fsel, osel, vin, h('button.btn.icon', { 'aria-label': T.delete, onclick: () => { row.remove(); preview(); } }, icon('x')));
    row._get = () => ({ field: fsel.value, op: osel.value, value: row.children[2].value });
    return row;
  };
  const collect = () => ({ match: match.value, rules: [...rows.children].map(r => r._get()), sort: sort.value, order: order.value, limit: +limit.value || 0 });
  const preview = debounce(async () => {
    try {
      const r = await POST('/api/collections/preview', collect(), { quiet: true });
      previewHead.textContent = T.preview(r.total);
      put(previewGrid, ...r.items.map(it => card(it, 'poster')));
    } catch (e) { previewHead.textContent = e.message; put(previewGrid); }
  }, 300);
  for (const r of rs.rules || []) rows.append(ruleRow(r)); // after preview is defined: every row calls it
  for (const el of [match, sort, order, limit]) { el.onchange = preview; el.oninput = preview; }
  main.append(h('div.page-head', null, h('h1', null, id ? c.name : T.newSmart)),
    h('div.panel', null,
      h('div.grid2', null, field(T.collName, name), h('div.check-col', null, h('label.check', null, shared, T.shared), h('label.check', null, pinned, T.pinned))),
      h('h2', { class: 'mt6' }, T.rules), field('', match), rows,
      h('button.btn', { class: 'mt3', onclick: () => { rows.append(ruleRow({ field: 'genre', op: 'is' })); preview(); } }, icon('plus'), T.addRule),
      h('div.grid2', { class: 'mt4' }, field(T.sort, h('div.row-gap', { class: 'nowrap' }, sort, order)), field(T.limit, limit)),
      h('div.row-gap', { class: 'end' }, h('a.btn', { href: id ? '#/collections/' + id : '#/collections' }, T.cancel),
        h('button.btn.primary', { onclick: async () => {
          const body = { name: name.value, kind: 'smart', rules: collect(), shared: shared.checked, pinned: pinned.checked };
          const r = id ? await api('PATCH', '/api/collections/' + id, body) : await POST('/api/collections', body);
          toast(T.saved); go('#/collections/' + (id || r.id));
        } }, T.save))),
    previewHead, h('div', { class: 'mt3' }, previewGrid));
  preview();
}

// ===================================================================== downloads
// In a browser Downloads sits in the profile menu, so a file finished in the background is announced: a toast when it
// finishes while Kinora is open, and a dot on the avatar and the menu entry until the Downloads page has been opened.
// What has been seen is kept per profile in this browser. The phone app (DEV) has its own Downloads tab instead.
let dlJobs = null, dlTimer = 0, dlFor = 0;
const dlSeenKey = () => 'kinora.dlSeen.' + state.me.profile.id;
function dlSeen() { try { return new Set(JSON.parse(localStorage.getItem(dlSeenKey()) || '[]')); } catch { return new Set(); } }
function dlBadge() {
  if (DEV || !dlJobs || !state.me || !state.me.profile) return;
  const seen = dlSeen(), fresh = dlJobs.some(j => j.status === 'done' && !seen.has(j.key));
  document.querySelectorAll('.top .avatar, .top .menu-dl').forEach(el => el.classList.toggle('dot', fresh));
}
// jobs: the latest list; seen: the Downloads page is open, so every finished one counts as seen
function dlUpdate(jobs, seen) {
  if (dlJobs) for (const j of jobs) {
    const was = dlJobs.find(x => x.key === j.key);
    if (was && was.status !== 'done' && j.status === 'done' && !seen) toast(T.dlReady(j.file_name || j.title));
  }
  dlJobs = jobs;
  if (seen) try { localStorage.setItem(dlSeenKey(), JSON.stringify(jobs.filter(j => j.status === 'done').map(j => j.key))); } catch { /* private mode */ }
  dlBadge();
}
// force: a download was just started. Otherwise it asks once per profile and keeps asking only while something is being made.
async function dlWatch(force) {
  if (DEV || !state.me || !state.me.profile) return;
  if (!force && dlFor === state.me.profile.id) return;
  if (dlFor !== state.me.profile.id) dlJobs = null;
  dlFor = state.me.profile.id;
  clearTimeout(dlTimer);
  let jobs;
  try { jobs = (await GET('/api/downloads', { quiet: true })).jobs || []; } catch { return; }
  if (dlFor !== (state.me && state.me.profile && state.me.profile.id)) return; // the profile changed meanwhile
  dlUpdate(jobs, location.hash.startsWith('#/downloads'));
  if (jobs.some(j => j.status === 'queued' || j.status === 'running')) dlTimer = setTimeout(() => dlWatch(true), 5000);
}

// Two lists: what the server is still making (and what failed), and the files that are ready. In the phone app
// the device's own list comes first, and a file on its way there is not listed twice.
const DL_KEEP_DAYS = 7; // media.DownloadRetention
async function viewDownloads() {
  const main = shell('downloads');
  main.append(h('div.page-head', null, h('div', null, h('h1', null, T.downloads), h('span.muted', null, T.dlKept))));
  const box = h('div.dl');
  main.append(box);
  let timer, dead = false, drawn = null;
  const say = j => j.status === 'running' ? `${T.dlStatus.running} · ${Math.round(j.progress * 100)}%`
    : j.status === 'error' ? T.dlStatus.error + (j.error ? ': ' + srv(j.error) : '') : T.dlStatus[j.status];
  const row = j => {
    const it = j.item, ep = it && it.kind === 'episode';
    const left = j.status === 'done' && j.done_at ? Math.max(0, Math.ceil(DL_KEEP_DAYS - (Date.now() / 1000 - j.done_at) / 86400)) : null;
    return dlRow({ key: j.key, id: j.item_id, item: it, title: it ? it.title : j.title || j.file_name,
      over: ep ? [it.series_title, it.season_num != null && it.episode_num != null ? T.ep(it.season_num, it.episode_num) : ''] : [],
      facts: [!ep && it && it.year, j.quality, j.size > 0 && fmtBytes(j.size)],
      state: left == null ? say(j) : T.dlDaysLeft(left), bad: j.status === 'error', part: j.status === 'running' ? j.progress : null,
      acts: [
        j.status === 'done' && !DEV && h('a.btn', { href: `/api/downloads/${j.key}/file`, download: j.file_name }, icon('dl'), T.saveFile),
        j.status === 'error' && !DEV && h('button.btn', { onclick: async e => {
          const b = e.currentTarget; b.disabled = true;
          try { await POST(`/api/items/${j.item_id}/download`, { quality: j.quality, audio_idx: j.audio_idx >= 0 ? j.audio_idx : undefined }); dlWatch(true); again(); }
          catch { b.disabled = false; /* POST has shown the error */ }
        } }, T.retry)] });
  };
  const list = (title, jobs) => jobs.length > 0 && h('section.dl-sec', null, h('h2', null, title), h('ul.dl-list', null, jobs.map(row)));
  const again = () => { clearTimeout(timer); return render(); };
  const render = async () => {
    const r = await GET('/api/downloads');
    if (dead) return; // left while the request was out: start no new timer
    clearTimeout(timer);
    if (!DEV) dlUpdate(r.jobs, true);
    const onDev = DEV ? (devCall(() => DEV.list()) || []).filter(x => (x.profiles || []).includes(state.me.profile.id)) : [];
    const jobs = r.jobs.filter(j => !onDev.some(x => x.key === j.key));
    // only a percentage moved: write it into the rows, so posters don't blink and the focus stays
    const now = new Map([...onDev.map(x => ['dev' + x.id, x.state, ...deviceProgress(x, r.jobs)]),
      ...jobs.map(j => [j.key, j.status, say(j), j.status === 'running' ? j.progress : null])].map(x => [x[0], x]));
    const shape = JSON.stringify([...now.values()].map(([key, st, , part]) => [key, st, part != null]));
    if (shape === drawn) {
      for (const el of box.querySelectorAll('.dl-row')) {
        const [, , text, part] = now.get(el._key), bar = el.querySelector('.bar');
        if (!bar) continue;
        const pct = Math.round(part * 100);
        bar.setAttribute('aria-valuenow', pct); bar.firstChild.style.width = pct + '%';
        el.querySelector('.dl-say').textContent = text;
      }
    } else {
      drawn = shape;
      put(box, deviceSection(onDev, r.jobs, again),
        list(T.dlMaking, jobs.filter(j => j.status !== 'done')), list(T.dlReadyHead, jobs.filter(j => j.status === 'done')),
        !jobs.length && !DEV && emptyNote(T.dlNone, T.dlEmpty, h('a.btn', { href: '#/home' }, T.home)));
    }
    if (r.jobs.some(j => j.status === 'running' || j.status === 'queued') || onDev.some(x => x.state === 'preparing' || x.state === 'downloading')) timer = setTimeout(render, 2000);
  };
  onCleanup(() => { dead = true; clearTimeout(timer); });
  await render();
}

// ===================================================================== journal (Napló)
// Every finished viewing of the profile, grouped here in the viewer's own time zone.
// Four parts (overview, viewings, statistics, goals) over one load of the period; which part, statistic and row
// is open lives in the address, so Back from a title returns to it. Every figure opens the titles behind it.
async function viewJournal(q) {
  const main = shell('journal');
  const now = new Date(), Y = now.getFullYear(), M = now.getMonth();
  const periods = {
    month: () => [new Date(Y, M, 1), new Date(Y, M + 1, 1), 'day'],
    year: () => [new Date(Y, 0, 1), new Date(Y + 1, 0, 1), 'month'],
    last: () => [new Date(Y - 1, 0, 1), new Date(Y, 0, 1), 'month'],
    all: () => [new Date(0), new Date(Y + 1, 0, 1), 'year'],
  };
  const per = periods[q.get('p')] ? q.get('p') : 'year';
  const [from, to, unit] = periods[per]();
  const canEdit = jCanEdit();

  // s: part, f: statistic, k: its open row, v: which viewings, t: text searched among them
  const PARTS = { overview: [], log: ['v', 't'], stats: ['f', 'k'], goals: [] };
  const at = { s: PARTS[q.get('s')] ? q.get('s') : 'overview', f: q.get('f') || '', k: q.get('k') || '', v: q.get('v') || '', t: q.get('t') || '' };
  const hash = (x, p = per) => {
    const u = new URLSearchParams({ p });
    if (x.s !== 'overview') u.set('s', x.s);
    for (const n of PARTS[x.s]) if (x[n]) u.set(n, x[n]);
    return '#/journal?' + u;
  };
  let backDays = state.back?.loaded || 0;
  const view = h('div.j-view');
  const partLinks = new Map(), perLinks = new Map();
  const save = () => {
    history.replaceState(history.state, '', hash(at));
    for (const [k, a] of perLinks) a.setAttribute('href', hash({ ...at, k: '' }, k));
  };
  const open = x => {
    Object.assign(at, { f: '', k: '', v: '', t: '' }, x);
    save(); paint();
    partLinks.get(at.s)?.focus({ preventScroll: true });
    if (bar.getBoundingClientRect().top < 0) main.scrollIntoView({ block: 'start' });
  };
  // a link to another part of the journal: opened in place, a new tab still works
  const inner = (tag, x, props, ...kids) => h('a' + tag, { ...props, href: hash({ f: '', k: '', v: '', t: '', ...x }), onclick: e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault(); open(x);
  } }, ...kids);

  const headActs = h('div.j-acts', null, canEdit && h('button.btn.primary', { type: 'button', onclick: () => jAddViewing() }, icon('plus'), T.jAdd));
  const partNav = h('nav.j-parts', { 'aria-label': T.jPartsLabel });
  const bar = h('div.j-bar-top', null, partNav, h('nav.j-period', { 'aria-label': T.jPeriod }, Object.keys(periods).map(k => {
    const a = h('a' + (k === per ? '.on' : ''), { href: hash({ ...at, k: '' }, k), 'aria-current': k === per ? 'page' : null }, T.jPeriods[k]);
    perLinks.set(k, a);
    return a;
  })));
  main.append(h('div.page-head.j-head', null, h('h1', null, T.journal), headActs), bar, view);

  // the same stretch of the period before (month and year so far, last year against the one before it)
  const prevFrom = { month: new Date(Y, M - 1, 1), year: new Date(Y - 1, 0, 1), last: new Date(Y - 2, 0, 1) }[per];
  const prevTo = prevFrom && (per === 'last' ? new Date(Y - 1, 0, 1) : new Date(Math.min(prevFrom.getTime() + (now - from), from.getTime())));
  const span = (a, b) => `/api/journal?from=${Math.floor(a / 1000)}&to=${Math.floor(b / 1000)}`;
  const quiet = p => GET(p, { quiet: true }).catch(() => null);
  const [r, prev, goals, challenges, abandoned] = await Promise.all([GET(span(from, to)), prevFrom ? quiet(span(prevFrom, prevTo)) : null,
    quiet('/api/journal/goals'), quiet('/api/journal/challenges'), quiet('/api/journal/abandoned')]);
  let evs = r.events;
  if (unit === 'year' && evs.length) evs = evs.filter(e => e.at > 0);
  // a profile that may not edit and has no goal or challenge gets no empty part for them
  const hasGoals = canEdit || goals?.length > 0 || challenges?.length > 0 || state.me.profile?.journal_goal > 0;
  if (at.s === 'goals' && !hasGoals) at.s = 'overview';
  for (const s of Object.keys(PARTS)) {
    if (s === 'goals' && !hasGoals) continue;
    const a = inner('', { s }, null, T.jParts[s]);
    partLinks.set(s, a); partNav.append(a);
  }

  // ------------------------------------------------ what the period holds
  const day = e => new Date(e.at * 1000);
  const films = evs.filter(e => e.kind === 'movie'), eps = evs.filter(e => e.kind === 'episode');
  const sum = list => list.reduce((a, e) => a + (e.runtime_sec || 0), 0);
  const secs = sum(evs);
  const shows = new Set(eps.map(jTitleKey)).size;
  const tally = gs => {
    const f = gs.filter(g => g.kind === 'movie').length, s = gs.length - f;
    return [f && T.jNFilms(f), s && T.jNSeries(s)].filter(Boolean).join(' · ');
  };
  // a series counts once per viewing day in the genres, so a binge does not drown out the films
  const genreBase = [...films, ...[...new Map(eps.map(e => [jTitleKey(e) + '|' + day(e).toDateString(), e])).values()]];
  // one row per value (a director, a country…) with every viewing behind it; most titles first, then most time
  const rowsOf = (keyOf, label = String) => {
    const m = new Map();
    for (const e of evs) for (const k of new Set([].concat(keyOf(e) ?? []))) {
      if (k === '') continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(e);
    }
    return [...m].map(([k, list]) => { const gs = jTitles(list); return { key: String(k), label: label(k), n: gs.length, value: tally(gs), evs: list, secs: sum(list) }; })
      .sort((a, b) => b.n - a.n || b.secs - a.secs);
  };
  const regions = (() => { try { return new Intl.DisplayNames([T.locale], { type: 'region' }); } catch { return null; } })();
  const country = c => { let n = c; try { n = regions?.of(c) || c; } catch { /* an old code */ } return [jFlag(c), n].filter(Boolean).join(' '); };
  const weekday = (i, form = 'long') => new Date(2024, 0, 1 + i).toLocaleDateString(T.locale, { weekday: form }); // 2024-01-01 was a Monday
  const wd = e => (day(e).getDay() + 6) % 7;
  const hourly = Array(24).fill(0), daily = Array(7).fill(0);
  for (const e of evs) { hourly[day(e).getHours()]++; daily[wd(e)]++; }
  const peak = hourly.indexOf(Math.max(...hourly)), busiest = daily.indexOf(Math.max(...daily));
  const late = evs.filter(e => day(e).getHours() < 5);
  const rated = films.filter(e => e.rating > 0);
  const viewRow = (key, label, list, value = T.jViewings(list.length), sub = '') => ({ key, label, n: list.length, value, sub, evs: list });

  const once = f => { let v; return () => v ??= f(); };
  const FACETS = [
    { id: 'directors', group: 'who', rows: once(() => rowsOf(e => e.directors)) },
    { id: 'cast', group: 'who', rows: once(() => rowsOf(e => e.cast)) },
    { id: 'genres', group: 'what', rows: once(() => {
      const share = new Map();
      for (const e of genreBase) for (const g of new Set(e.genres || [])) share.set(g, (share.get(g) || 0) + 1);
      return rowsOf(e => e.genres).map(x => { const n = share.get(x.key) || 0; return { ...x, n, sub: x.value, value: Math.round(n / genreBase.length * 100) + '%' }; }).sort((a, b) => b.n - a.n);
    }) },
    { id: 'series', group: 'what', rows: once(() => jTitles(eps).map(g => ({ key: g.key, label: g.name, n: g.evs.length, value: T.jrEpCount(g.evs.length), evs: g.evs })).sort((a, b) => b.n - a.n)) },
    { id: 'countries', group: 'what', rows: once(() => rowsOf(e => e.countries, country)) },
    { id: 'decades', group: 'what', rows: once(() => rowsOf(e => e.year ? Math.floor(e.year / 10) * 10 : [], k => `${k}–${String(k + 9).slice(2)}`)) },
    { id: 'when', group: 'how', rows: once(() => evs.length ? [
      viewRow('peak', T.jPeak(peak, (peak + 1) % 24), evs.filter(e => day(e).getHours() === peak)),
      viewRow('day', T.jBusiest(weekday(busiest)), evs.filter(e => wd(e) === busiest)),
      late.length > 0 && viewRow('late', T.jAfterMidnight, late)].filter(Boolean) : []) },
    { id: 'time', group: 'how', rows: once(() => jTitles(evs).filter(g => g.secs > 0).sort((a, b) => b.secs - a.secs).map(g => ({ key: g.key, label: g.name, n: g.secs, value: fmtRuntime(g.secs), evs: g.evs }))) },
    { id: 'stars', group: 'how', rows: () => { // not kept: the stars may change on this page
      const rows = [5, 4, 3, 2, 1].map(n => { const list = evs.filter(e => e.rating === n), gs = jTitles(list); return { key: String(n), label: '★'.repeat(n), say: T.jStars(n), star: true, n: gs.length, value: tally(gs), evs: list }; });
      const none = films.filter(e => !e.rating);
      if (canEdit && none.length) rows.push({ key: 'none', label: T.jUnrated, n: 0, value: tally(jTitles(none)), evs: none });
      return rows.filter(x => x.evs.length);
    } },
    { id: 'again', group: 'how', rows: once(() => jTitles(films).filter(g => g.evs.length > 1).sort((a, b) => b.evs.length - a.evs.length).map(g => ({ key: g.key, label: g.name, n: g.evs.length, value: T.jrTimes(g.evs.length), evs: g.evs }))) },
    { id: 'records', group: 'how', rows: once(() => evs.length ? jRecords(evs) : []) },
  ];
  const facet = id => FACETS.find(f => f.id === id);
  const topGenre = facet('genres').rows()[0];

  // ------------------------------------------------ stars, and the titles behind a figure
  // stars belong to the title, so every viewing of it that is on the page follows
  const rateKey = e => e.kind === 'movie' ? jTitleKey(e) : 'e' + (e.item_id || [e.series_title, e.season, e.episode, e.title].join('|'));
  const stars = e => {
    const el = starPicker(e.rating || 0, async v => {
      try { await api('PUT', `/api/journal/events/${e.id}/rating`, { rating: v }); } catch { return false; }
      for (const x of evs) if (rateKey(x) === rateKey(e)) x.rating = v;
      for (const o of document.querySelectorAll('.j-stars')) if (o !== el && o._e && rateKey(o._e) === rateKey(e)) o.replaceWith(stars(o._e));
      return true;
    }, T.jRateOf(e.series_title ? e.series_title + ' · ' + e.title : e.title));
    el._e = e;
    return el;
  };
  const del = e => e.source === 'manual' && canEdit && h('button.btn.ghost.small.j-del', { type: 'button', 'aria-label': T.delete + ': ' + e.title, onclick: async () => {
    if (!await confirmBox(T.jDelManual(e.title))) return;
    try { await api('DELETE', '/api/journal/events/' + e.id); toast(T.deleted); route(); } catch { /* shown */ }
  } }, T.delete);
  const shortDay = t => new Date(t * 1000).toLocaleDateString(T.locale, { ...(per === 'all' && { year: 'numeric' }), month: 'short', day: 'numeric' });
  // the first few, and a button for the rest
  const chunk = (box, items, draw, size, word = T.jShowMore) => {
    let n = 0;
    const more = h('button.btn.j-more', { type: 'button', onclick: () => { const first = n; next(); box.children[first]?.querySelector('a, button')?.focus(); } });
    const next = (upTo = n + size) => {
      box.append(...items.slice(n, upTo).map(draw));
      n = Math.min(items.length, Math.max(n, upTo));
      more.textContent = word(num(items.length - n)); more.hidden = n >= items.length;
    };
    next();
    return { nodes: [box, more], next, shown: () => n };
  };
  // one viewing as a line: what, when, stars
  const row = (e, date = true) => {
    const name = e.series_title || e.title;
    const sub = e.kind === 'episode' ? [e.season != null && e.episode != null && T.ep(e.season, e.episode), e.title] : [e.year, (e.directors || []).join(', ')];
    const body = [jArt(e), h('span.j-row-txt', null, h('b', null, name), h('span', null, sub.filter(Boolean).join(' · ')), e.source === 'manual' && h('span', null, T.jManual))];
    return h('li.j-row', null, e.item_id ? h('a.j-row-main', { href: '#/item/' + e.item_id }, body) : h('span.j-row-main', null, body),
      date && h('span.j-row-date', null, shortDay(e.at)), stars(e), del(e));
  };
  const rowsBox = list => chunk(h('ul.j-rows'), [...list].reverse(), e => row(e), 40).nodes;
  const listDialog = (title, list) => {
    const opener = document.activeElement;
    modal(title, h('div', null, rowsBox(list)), close => [h('button.btn', { type: 'button', 'data-focus': '', onclick: close }, T.close)],
      () => { if (opener?.isConnected) opener.focus(); });
  };
  // one title as a poster; several viewings of it open as a list
  const poster = g => {
    const e = g.e, many = g.evs.length > 1, art = jArt(e), id = g.kind === 'episode' ? e.image_id : e.item_id;
    if (g.kind === 'movie' && many) art.append(h('span.j-badge', { 'aria-hidden': 'true' }, num(g.evs.length) + '×'));
    const last = shortDay(g.last);
    const single = g.kind === 'episode' && e.season != null && e.episode != null ? T.ep(e.season, e.episode) : e.year;
    const body = [art, h('b', null, g.name)];
    return h('div.j-poster', null, id ? h('a.j-poster-link', { href: '#/item/' + id }, body) : h('div.j-poster-link', null, body),
      many ? h('button.j-count', { type: 'button', 'aria-label': `${g.name}: ${g.kind === 'episode' ? T.jrEpCount(g.evs.length) : T.jViewings(g.evs.length)}`, onclick: () => listDialog(g.name, g.evs) },
        g.kind === 'episode' ? T.jrEpCount(g.evs.length) : T.jViewings(g.evs.length), icon('chevDown'))
        : h('span.j-sub', null, [single, last].filter(Boolean).join(' · ')),
      (g.kind === 'movie' || !many) && stars(e), !many && del(e));
  };
  // a set of viewings: posters grouped by title, or line by line when they are all of one title
  const titles = list => {
    const gs = jTitles(list);
    if (gs.length === 1 && list.length > 1) return rowsBox(list);
    return chunk(h('div.j-set'), gs, poster, 24).nodes;
  };

  // ------------------------------------------------ overview
  const d0 = from.getTime() || !evs.length ? from : new Date(day(evs[0]).getFullYear(), 0, 1);
  const keyOf = t => { const d = new Date(t * 1000); return unit === 'day' ? d.getDate() : unit === 'month' ? d.getMonth() : d.getFullYear(); };
  const keys = unit === 'day' ? [...Array(new Date(Y, M + 1, 0).getDate())].map((_, i) => i + 1)
    : unit === 'month' ? [...Array(12).keys()]
    : [...Array(Y - d0.getFullYear() + 1)].map((_, i) => d0.getFullYear() + i);
  const buckets = new Map(evs.length ? keys.map(k => [k, []]) : []);
  for (const e of evs) buckets.get(keyOf(e.at))?.push(e);
  // ?b= picks the bucket to open with (the home page's monthly recap opens its month)
  let asked = q.get('b') != null && buckets.has(+q.get('b')) ? +q.get('b') : null;
  let sel = asked ?? [...buckets].reverse().find(([, b]) => b.length)?.[0];

  function timeline() {
    // on a phone twelve months share one row: three letters each ("márc." and "szept." would run together)
    const narrow = matchMedia('(max-width: 760px)').matches;
    const label = k => {
      if (unit !== 'month') return String(k);
      const s = new Date(2000, k, 1).toLocaleDateString(T.locale, { month: 'short' });
      return narrow ? s.replace(/\.$/, '').slice(0, 3) : s;
    };
    const longLabel = k => unit === 'day' ? new Date(Y, M, k).toLocaleDateString(T.locale, { month: 'long', day: 'numeric' })
      : unit === 'month' ? new Date(d0.getFullYear(), k, 1).toLocaleDateString(T.locale, { year: 'numeric', month: 'long' }) : String(k);
    // days and months still ahead: shown faint, not as empty bars to press
    const ahead = k => (per === 'month' && k > now.getDate()) || (per === 'year' && k > M);
    const max = Math.max(1, ...[...buckets.values()].map(b => b.length));
    const detail = h('div.j-tl-set', { 'aria-live': 'polite' });
    const bars = h('div.j-bars' + (unit === 'day' ? '.days' : ''), { style: { gridTemplateColumns: `repeat(${keys.length}, minmax(0, 1fr))` } });
    const show = k => {
      sel = k;
      for (const b of bars.children) b.setAttribute('aria-pressed', String(b._k === k));
      const list = buckets.get(k), gs = jTitles(list);
      put(detail, h('div.j-set-head', null, h('h3', null, longLabel(k)), h('p', null, [tally(gs), list.length > 0 && fmtRuntime(sum(list))].filter(Boolean).join(' · ') || T.jNone)),
        unit === 'month' && list.length > 0 && h('button.btn.j-story', { type: 'button', onclick: () => story(k) }, icon('play'), T.jRecapMonth),
        list.length > 0 && titles(list));
    };
    for (const k of keys) {
      const n = buckets.get(k).length;
      const b = h('button.j-bar', { type: 'button', disabled: ahead(k), title: longLabel(k), 'aria-label': longLabel(k) + ': ' + T.jViewings(n), onclick: () => show(k) },
        h('b', { 'aria-hidden': 'true' }, n && unit !== 'day' ? num(n) : ''), h('i', { style: { height: `calc((100% - var(--bar-labels)) * ${n ? Math.max(.03, n / max) : 0})` } }),
        h('span', { 'aria-hidden': 'true' }, unit === 'day' && k % 5 !== 1 ? '' : label(k)));
      b._k = k;
      bars.append(b);
    }
    const track = h('div.scroll-x.j-track', null, bars);
    show(sel);
    // where the bars scroll sideways (days on a phone), start with the chosen one in view
    requestAnimationFrame(() => {
      const b = [...bars.children].find(x => x._k === sel);
      if (b && track.scrollWidth > track.clientWidth) track.scrollLeft = Math.max(0, b.offsetLeft - bars.offsetLeft + b.offsetWidth / 2 - track.clientWidth / 2);
      if (asked != null) { detail.scrollIntoView({ block: 'center' }); asked = null; }
    });
    return h('section.j-sec', { 'aria-labelledby': 'j-tl' }, h('h2', { id: 'j-tl' }, T.jTimeline), track, detail);
  }

  function overview() {
    if (!evs.length) return empty();
    // the change against the period before, shown only when that period has viewings to compare with
    const pe = prev?.events?.length ? prev.events : null;
    const delta = (d, fmt = num) => pe && h('span.j-delta' + (d > 0 ? '.up' : ''), null,
      h('span', { 'aria-hidden': 'true' }, d > 0 ? '▲ ' : d < 0 ? '▼ ' : ''), (d > 0 ? '+' : d < 0 ? '−' : '±') + fmt(Math.abs(d)));
    // under an hour of difference shows in minutes, so a small change does not read as "±0 hours"
    const timeDelta = d => Math.abs(d) < 3600 ? Math.round(d / 60) * 60 : Math.round(d / 3600) * 3600;
    const prevOf = kind => (pe || []).filter(e => e.kind === kind).length;
    const fig = (x, label, value, sub, d) => inner('.j-fig', x, null, h('span.j-fig-l', null, label), h('b', null, value), h('span.j-fig-s', null, d, sub && h('span', null, sub)));
    const fave = (id, title) => {
      const best = facet(id).rows()[0];
      if (!best || (id === 'stars' && +best.key < 4) || best.key === 'none') return null;
      const gs = jTitles(best.evs);
      return h('div.j-fave', null, h('div.j-fave-txt', null, h('span.j-fig-l', null, title),
          inner('.j-fave-name' + (best.star ? '.star' : ''), { s: 'stats', f: id, k: best.key }, best.say ? { 'aria-label': best.say } : null, best.label), h('span.muted', null, best.value),
          inner('.j-all', { s: 'stats', f: id }, null, T.jSeeAll[id])),
        h('div.j-strip', null, gs.slice(0, 12).map(poster)));
    };
    const faves = [fave('directors', T.jFavDirector), fave('cast', T.jFavActor), fave('stars', T.jFavRated)].filter(Boolean);
    return [
      h('div.j-figs', null,
        fig({ s: 'log', v: 'movie' }, T.jFilms, num(films.length), '', delta(films.length - prevOf('movie'))),
        fig({ s: 'log', v: 'episode' }, T.jEpisodes, num(eps.length), shows ? T.jShows(shows) : '', delta(eps.length - prevOf('episode'))),
        fig({ s: 'stats', f: 'time' }, T.jTime, secs < 3600 ? T.jMinutes(Math.round(secs / 60)) : T.jHours(num(Math.round(secs / 3600))), secs >= 86400 ? T.jDays(num(secs / 86400, 1)) : '',
          delta(timeDelta(secs - (pe ? sum(pe) : 0)), n => n < 3600 ? T.jMinutes(num(Math.round(n / 60))) : T.jHours(num(Math.round(n / 3600))))),
        topGenre && fig({ s: 'stats', f: 'genres', k: topGenre.key }, T.jTopGenre, topGenre.label, T.jShare(Math.round(topGenre.n / genreBase.length * 100)))),
      pe ? h('p.j-vs', null, T.jVs[per]) : prevFrom && prev === null ? h('p.j-vs', null, T.jVsFail) : null,
      per === 'year' && goalBlock(films.length),
      timeline(),
      faves.length > 0 && h('section.j-sec', { 'aria-labelledby': 'j-fv' }, h('h2', { id: 'j-fv' }, T.jFaves), faves)];
  }
  const empty = () => [emptyNote(T.jEmpty, T.jEmptyHint, h('a.btn', { href: '#/home' }, T.home))];

  // ------------------------------------------------ viewings: a diary, newest day first
  function log() {
    const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const kinds = [['', T.all, evs.length], ['movie', T.jFilms, films.length], ['episode', T.jEpisodes, eps.length], ['left', T.jAbandoned, abandoned?.length || 0]].filter(([k, , n]) => !k || n);
    if (!kinds.some(([k]) => k === at.v)) at.v = '';
    const body = h('div');
    const input = h('input', { type: 'search', value: at.t, placeholder: T.jFind, 'aria-label': T.jFind });
    const find = searchField(input, 'j-find');
    const chips = h('div.chips', { role: 'group', 'aria-label': T.jParts.log }, kinds.map(([k, name, n]) => h('button.chip' + (k === at.v ? '.on' : ''), { type: 'button', 'aria-pressed': String(k === at.v), onclick: ev => {
      at.v = k; save(); draw();
      for (const c of chips.children) { const on = c === ev.currentTarget; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); }
    } }, name, h('span.n', null, num(n)))));
    // three or more episodes of a series in one day fold into one line
    const dayRows = list => {
      const bySeries = new Map();
      for (const e of list) if (e.kind === 'episode') { const k = jTitleKey(e); bySeries.set(k, [...(bySeries.get(k) || []), e]); }
      const done = new Set();
      return [...list].reverse().map(e => {
        const set = e.kind === 'episode' && bySeries.get(jTitleKey(e));
        if (!set || set.length < 3) return row(e, false);
        if (done.has(set)) return null;
        done.add(set);
        const code = x => x.season != null && x.episode != null ? T.ep(x.season, x.episode) : '';
        const range = [...new Set([code(set[0]), code(set[set.length - 1])].filter(Boolean))].join(' – ');
        const inside = h('ul.j-rows', { hidden: true });
        const btn = h('button.j-row-main', { type: 'button', 'aria-expanded': 'false', onclick: () => {
          if (!inside.childElementCount) inside.append(...[...set].reverse().map(x => row(x, false)));
          inside.hidden = !inside.hidden; btn.setAttribute('aria-expanded', String(!inside.hidden));
        } }, jArt(e), h('span.j-row-txt', null, h('b', null, e.series_title || e.title), h('span', null, [T.jrEpCount(set.length), range].filter(Boolean).join(' · '))), icon('chevDown'));
        return h('li.j-row.fold', null, btn, inside);
      }).filter(Boolean);
    };
    const draw = () => {
      find.hidden = at.v === 'left' || !evs.length;
      state.loaded = null;
      if (at.v === 'left') return put(body, jAbandoned(abandoned));
      if (!evs.length) return put(body, empty());
      const words = plain(at.t).split(/\s+/).filter(Boolean);
      const list = evs.filter(e => (!at.v || e.kind === at.v) && (!words.length || (s => words.every(w => s.includes(w)))(plain([e.title, e.series_title, e.year, ...(e.directors || []), ...(e.cast || []), ...(e.genres || [])].join(' ')))));
      if (!list.length) return put(body, h('p.empty', null, T.jNoMatch));
      const days = new Map();
      for (const e of list) { const k = day(e).toDateString(); if (!days.has(k)) days.set(k, []); days.get(k).push(e); }
      let month = '';
      const c = chunk(h('div.j-diary'), [...days.values()].reverse(), l => {
        const d = day(l[0]), m = d.toLocaleDateString(T.locale, { year: 'numeric', month: 'long' }), head = m !== month && h('h2', null, m);
        month = m;
        return h('section.j-day', null, head, h('h3', null, h('b', null, d.getDate()), h('span', null, d.toLocaleDateString(T.locale, { weekday: 'long' }))), h('ul.j-rows', null, dayRows(l)));
      }, 30, T.jShowDays);
      if (backDays > 30) { c.next(backDays); backDays = 0; } // coming back: as many days as were open
      state.loaded = c.shown;
      put(body, c.nodes);
    };
    input.addEventListener('input', debounce(() => { if (at.s !== 'log' || !input.isConnected) return; at.t = input.value.trim(); save(); draw(); }, 200));
    draw();
    return [h('div.toolbar.j-tools', null, chips, find), body];
  }

  // ------------------------------------------------ statistics: a list on the left, the chosen row's titles beside it (under it on a phone)
  const thin = matchMedia('(max-width: 860px)');
  let dock = null;
  const redock = () => dock?.();
  thin.addEventListener?.('change', redock);
  onCleanup(() => thin.removeEventListener?.('change', redock));
  function stats() {
    if (!evs.length) return empty();
    const some = FACETS.filter(f => f.rows().length);
    if (!some.length) return empty();
    if (!some.some(f => f.id === at.f)) { at.f = some[0].id; at.k = ''; }
    const list = h('div.j-list-col'), side = h('div.j-side'), detail = h('section.j-detail', { 'aria-live': 'polite' });
    let openLi = null, buttons = [];
    const setRow = (x, li) => {
      openLi = li;
      for (const b of buttons) b.setAttribute(b._cell ? 'aria-pressed' : 'aria-expanded', String(b._key === x?.key));
      if (!x) { detail.remove(); return; }
      put(detail, h('div.j-set-head', null, h('h3' + (x.star ? '.star' : ''), x.say ? { 'aria-label': x.say } : null, x.label),
        h('p', null, [...new Set([x.sub, tally(jTitles(x.evs)), fmtRuntime(sum(x.evs))])].filter(Boolean).join(' · '))), titles(x.evs));
      dock();
    };
    dock = () => { if (!detail.childElementCount) return; if (thin.matches && openLi) openLi.append(detail); else side.append(detail); };
    const press = (x, li, btn) => {
      const was = btn.getBoundingClientRect().top;
      const shut = thin.matches && btn.getAttribute('aria-expanded') === 'true';
      at.k = shut ? '' : x.key; save();
      setRow(shut ? null : x, li);
      window.scrollBy(0, btn.getBoundingClientRect().top - was); // a list closing above must not move the pressed row
    };
    const draw = () => {
      const f = facet(at.f), rows = f.rows(), top = Math.max(1, ...rows.map(x => x.n));
      buttons = [];
      const li = x => {
        const el = h('li'), b = h('button.j-line' + (x.star ? '.star' : ''), { type: 'button', onclick: () => press(x, el, b) },
          h('span.j-line-l', x.say ? { 'aria-label': x.say } : null, x.label), h('span.j-line-v', null, x.value), x.sub && h('span.j-line-s', null, x.sub),
          f.id !== 'records' && f.id !== 'when' && h('i', { 'aria-hidden': 'true', style: { width: x.n / top * 100 + '%' } }));
        b._key = x.key; buttons.push(b); el.append(b); el._x = x;
        return el;
      };
      const c = chunk(h('ul.j-lines'), rows, li, 15);
      const deep = rows.findIndex(x => x.key === at.k);
      if (deep >= 15) c.next(deep + 1);
      const extra = f.id === 'when' ? weekGrid(buttons, press) : null;
      const n = f.id === 'stars' && rated.length ? T.jAverage(num(rated.reduce((a, e) => a + (e.rating || 0), 0) / rated.length, 1)) : '';
      put(list, h('h2', null, T.jFacets[f.id]), n && h('p.muted', null, n), c.nodes, extra?.el);
      const lis = [...c.nodes[0].children], hit = lis.find(el => el._x.key === at.k);
      if (!hit && extra?.find(at.k)) setRow(extra.find(at.k), null); else setRow((hit || lis[0])._x, hit || lis[0]);
    };
    const nav = h('nav.j-facets', { 'aria-label': T.jParts.stats }, ['who', 'what', 'how'].map(g => {
      const mine = some.filter(f => f.group === g);
      return mine.length > 0 && h('div', null, h('p', null, T.jFacetGroups[g]), mine.map(f => h('button', { type: 'button', 'aria-current': f.id === at.f ? 'true' : null, onclick: ev => {
        at.f = f.id; at.k = ''; save(); draw();
        for (const b of nav.querySelectorAll('button')) if (b === ev.currentTarget) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      } }, T.jFacets[f.id])));
    }));
    draw();
    // the chips scroll sideways on a phone: the chosen one starts in view
    requestAnimationFrame(() => { const b = nav.querySelector('[aria-current]'); if (b && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = b.offsetLeft - nav.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2; });
    return [h('div.j-stats', null, nav, list, side)];
  }
  // the week in three-hour bands; a cell, a day or a band opens its viewings
  function weekGrid(buttons, press) {
    const cells = new Map();
    const put1 = (k, e) => { if (!cells.has(k)) cells.set(k, []); cells.get(k).push(e); };
    for (const e of evs) { const d = wd(e), b = Math.floor(day(e).getHours() / 3); put1(`d${d}`, e); put1(`h${b}`, e); put1(`d${d}h${b}`, e); }
    const band = b => `${b * 3}–${b * 3 + 3}`;
    const name = k => { const m = /^(?:d(\d))?(?:h(\d))?$/.exec(k); return [m[1] && weekday(+m[1]), m[2] && T.jBand(band(+m[2]))].filter(Boolean).join(', '); };
    const find = k => cells.has(k) ? viewRow(k, name(k), cells.get(k)) : null;
    const max = Math.max(1, ...[...cells].filter(([k]) => k.length === 4).map(([, l]) => l.length));
    const btn = (k, cls, ...kids) => {
      const n = cells.get(k)?.length || 0;
      const b = h('button' + cls, { type: 'button', disabled: !n, 'aria-pressed': 'false', 'aria-label': name(k) + ': ' + T.jViewings(n), onclick: () => press(find(k), null, b) }, ...kids);
      b._key = k; b._cell = true; buttons.push(b);
      return b;
    };
    return { find, el: h('div.j-week', { role: 'group', 'aria-label': T.jHeatmap }, h('span'), [...Array(7).keys()].map(d => btn(`d${d}`, '.j-axis', weekday(d, 'short'))),
      [...Array(8).keys()].map(b => [btn(`h${b}`, '.j-axis', band(b)), [...Array(7).keys()].map(d => {
        const n = cells.get(`d${d}h${b}`)?.length || 0;
        return btn(`d${d}h${b}`, '.j-cell', h('i', { style: { opacity: n ? 0.2 + 0.8 * n / max : 0 } }), h('span', null, n || ''));
      })])) };
  }

  // ------------------------------------------------ goals and challenges
  const goalsPart = () => [per === 'year' && goalBlock(films.length),
    per === 'year' || per === 'month' ? jGoals(goals || [], evs, per, canEdit) : h('p.muted.j-note', null, T.jGoalsNow),
    jChallenges(challenges || [], canEdit)];

  const draws = { overview, log, stats, goals: goalsPart };
  function paint() {
    dock = null; state.loaded = null;
    for (const [s, a] of partLinks) if (s === at.s) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    put(view, draws[at.s]());
  }
  paint();

  // the period as a story sits with the page's own actions; last year's only in January 1–15, and any month's from its own bar
  const story = k => k == null ? jOpenRecap(evs, { from, month: per === 'month', now: per !== 'last', goal: per === 'year' && state.me.profile?.journal_goal || 0 })
    : jOpenRecap(buckets.get(k), { from: new Date(from.getFullYear(), k, 1), month: true });
  const canRecap = evs.length > 0 && (per === 'month' || per === 'year' || (per === 'last' && M === 0 && now.getDate() <= 15));
  if (canRecap) headActs.prepend(h('button.btn', { type: 'button', onclick: () => story() }, icon('play'), per === 'month' ? T.jRecapMonth : T.jRecap));
  // the recap notifications and the home page's card open the story itself: the year's, or that of the month in ?b=
  if (canRecap && q.get('recap') === '1') setTimeout(() => story());
  if (unit === 'month' && q.get('recap') === 'month' && buckets.get(+q.get('b'))?.length) setTimeout(() => story(+q.get('b')));
}

// A year or a month (evs, starting at from) as a story, told with its posters: one statement per page; click (or →, ←)
// to step, Esc to leave. now: it is still running; goal: the year's film goal.
function jOpenRecap(evs, { from, month = false, now = false, goal = 0 }) {
  const day = e => new Date(e.at * 1000), sum = list => list.reduce((a, e) => a + (e.runtime_sec || 0), 0);
  const year = String(from.getFullYear());
  const long = (d, form = { month: 'long', day: 'numeric' }) => d.toLocaleDateString(T.locale, form);
  const cssVar = (el, name, v) => { el.style.setProperty(name, v); return el; };
  const span = month ? long(from, { year: 'numeric', month: 'long' }) : year;
  const big = (...t) => h('p.jr-big', null, t);
  const kick = t => h('p.jr-kick', null, t);
  const huge = t => h('p.jr-huge', null, t);
  const small = t => h('p.jr-small', null, t);
  // a number that counts up when its page opens
  const figure = (n, label) => { const b = h('b', null, num(n)); b._n = n; return h('div', null, b, h('span', null, label)); };

  const titles = jTitles(evs), pictured = titles.filter(g => g.e.image_id || g.e.poster);
  const facesOf = (list, n) => { const gs = jTitles(list); return [...gs.filter(g => g.e.image_id || g.e.poster), ...gs.filter(g => !g.e.image_id && !g.e.poster)].slice(0, n); };
  const poster = (g, cap, sub) => h('figure', null, jArt(g.e), cap && h('figcaption', null, h('b', null, cap), sub && h('span', null, sub)));
  const posters = (gs, cls = '', cap = () => []) => cssVar(h('div.jr-posters' + cls, null, gs.map(g => poster(g, ...cap(g)))), '--n', gs.length);
  // the words on one side, the posters on the other (under each other on a phone)
  const split = (words, art) => [h('div.jr-split', null, h('div.jr-words', null, words), art)];
  const bars = (rows, on) => { // rows: [label, value, text]
    const mx = Math.max(1, ...rows.map(r => r[1]));
    return h('ol.jr-rows', null, rows.map(([label, v, text]) => h('li' + (label === on ? '.on' : ''), null, h('span', null, label), h('b', null, text), h('i', { 'aria-hidden': 'true', style: { width: Math.max(1, v / mx * 100) + '%' } }))));
  };
  // the wall behind the first and the last page, when there are enough pictures for one
  const wall = () => {
    if (pictured.length < 8) return null;
    const some = pictured.slice(0, 40);
    return h('div.jr-wall', { 'aria-hidden': 'true' }, h('div', null, Array.from({ length: 40 }, (_, i) => jArt(some[(i + Math.floor(i / some.length) * 3) % some.length].e))));
  };

  const films = evs.filter(e => e.kind === 'movie'), eps = evs.filter(e => e.kind === 'episode'), secs = sum(evs);
  // one row per value with the viewings behind it: most titles first, then most time
  const rank = (list, keyOf) => {
    const m = new Map();
    for (const e of list) for (const k of new Set([].concat(keyOf(e) ?? []))) if (k !== '') m.set(k, [...(m.get(k) || []), e]);
    return [...m].map(([key, l]) => ({ key, label: String(key), evs: l, n: jTitles(l).length })).sort((a, b) => b.n - a.n || sum(b.evs) - sum(a.evs));
  };
  // a series counts once per viewing day in the genres, so a binge does not drown out the films
  const genreBase = [...films, ...new Map(eps.map(e => [jTitleKey(e) + '|' + day(e).toDateString(), e])).values()];
  const genres = rank(genreBase, e => e.genres).sort((a, b) => b.evs.length - a.evs.length), topGenre = genres[0], share = x => Math.round(x.evs.length / genreBase.length * 100);
  const hourly = Array(24).fill(0), daily = Array(7).fill(0), monthly = Array(12).fill(0);
  for (const e of evs) { const d = day(e); hourly[d.getHours()]++; daily[(d.getDay() + 6) % 7]++; monthly[d.getMonth()]++; }
  const most = a => a.indexOf(Math.max(...a)), peak = most(hourly), busiest = most(daily), bk = most(monthly);
  const late = evs.filter(e => day(e).getHours() < 5);
  const top = [...titles].sort((a, b) => b.evs.length - a.evs.length || b.last - a.last).slice(0, 5);
  const seen = g => g.kind === 'episode' ? T.jrEpCount(g.evs.length) : T.jrTimes(g.evs.length);
  const days = new Map(); // 'month-day' → its viewings
  for (const e of evs) { const d = day(e), k = d.getMonth() + '-' + d.getDate(); days.set(k, [...(days.get(k) || []), e]); }
  const marathon = [...days.values()].reduce((a, b) => b.length > a.length || (b.length === a.length && b[0].at < a[0].at) ? b : a);
  const inOrder = [...evs].sort((a, b) => a.at - b.at), first = inOrder[0], latest = inOrder[inOrder.length - 1];
  const owl = late.length * 100 >= evs.length * 15;
  const [time, timeUnit] = secs < 3600 ? [Math.round(secs / 60), T.jrMinuteWord] : [Math.round(secs / 3600), T.jrHourWord];
  const decades = rank(evs, e => e.year ? Math.floor(e.year / 10) * 10 : []).map(x => ({ ...x, label: `${x.key}–${String(x.key + 9).slice(2)}`, n: x.evs.length }));
  const topDecade = decades.length && decades.reduce((a, b) => b.n > a.n ? b : a);
  const oldest = titles.filter(g => g.kind === 'movie' && g.e.year).sort((a, b) => a.e.year - b.e.year)[0];
  const people = [['directors', T.jrDirector], ['cast', T.jrActor]].map(([id, label]) => [rank(evs, e => e[id])[0], label]).filter(([p]) => p?.n >= 2);
  const best = jTitles(films.filter(e => e.rating >= 4)).sort((a, b) => b.e.rating - a.e.rating || b.last - a.last).slice(0, 5);

  const calendar = () => h('div.jr-cal', { 'aria-hidden': 'true' }, Array.from({ length: 12 }, (_, m) => h('div' + (m === bk ? '.on' : ''), null,
    h('span', null, long(new Date(from.getFullYear(), m, 1), { month: 'short' })),
    Array.from({ length: new Date(from.getFullYear(), m + 1, 0).getDate() }, (_, d) => { const n = days.get(m + '-' + (d + 1))?.length || 0; return h('i' + (n ? n > 2 ? '.many' : '.some' : '')); }))));
  // a month is small enough for a wall calendar: the day's poster on its square
  const monthCalendar = () => h('div.jr-month', { 'aria-hidden': 'true' },
    Array.from({ length: 7 }, (_, i) => h('span', null, long(new Date(2024, 0, 1 + i), { weekday: 'narrow' }))),
    Array.from({ length: (from.getDay() + 6) % 7 }, () => h('div.off')),
    Array.from({ length: new Date(from.getFullYear(), from.getMonth() + 1, 0).getDate() }, (_, d) => {
      const l = days.get(from.getMonth() + '-' + (d + 1));
      return h('div' + (l === marathon ? '.on' : l ? '.some' : ''), null, l && jArt(facesOf(l, 1)[0].e), h('b', null, d + 1));
    }));
  const clock = () => { const mx = Math.max(1, ...hourly); return h('div.jr-clock', { 'aria-hidden': 'true' }, hourly.map((n, i) => h('div' + (i === peak ? '.on' : ''), null,
    h('i', { style: { height: (n ? Math.max(4, n / mx * 100) : 1) + '%' } }), h('span', null, i % 6 ? '' : i)))); };
  const summary = () => h('dl.jr-sum', null, [
    [T.jrTotal, [films.length && T.jNFilms(films.length), eps.length && T.jrEpCount(eps.length)].filter(Boolean).join(' · ')],
    time > 0 && [T.jrTime, num(time) + ' ' + timeUnit(time)],
    topGenre && [T.jTopGenre, topGenre.label],
    top[0].evs.length > 1 && [T.jrTitles, top[0].name],
    people[0] && [people[0][1], people[0][0].label],
  ].filter(Boolean).map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));

  const pages = [
    () => [wall(), month ? h('p.jr-year.month', null, long(from, { month: 'long' })) : h('p.jr-year', null, year), big(month ? T.jrIntroMonth : T.jrIntro), small(matchMedia('(pointer: coarse)').matches ? T.jrTapTouch : T.jrTap)],
    () => [kick(T.jrTotal),
      h('div.jr-figures', null, films.length > 0 && figure(films.length, T.jrFilmWord(films.length)), eps.length > 0 && figure(eps.length, T.jrEpWord(eps.length)), time > 0 && figure(time, timeUnit(time))),
      secs >= 86400 && small(T.jDays(num(secs / 86400, 1))), goal > 0 && small(T.jGoal + ': ' + T.jGoalOf(num(films.length), num(goal))),
      pictured.length >= 4 && posters(pictured.slice(0, 8).reverse(), '.strip')],
    !month && titles.length > 1 && jTitleKey(first) !== jTitleKey(latest) && (() => [kick(T.jrBookends), h('div.jr-ends', null, [[first, T.jrFirst], [latest, now ? T.jrLatest : T.jrLast]].map(([e, label]) =>
      h('div', null, jArt(e), h('div', null, h('p.jr-small', null, label), h('p.jr-name', null, e.series_title || e.title), h('p.jr-small', null, long(day(e)))))))]),
    topGenre && (() => split([kick(T.jTopGenre), huge(topGenre.label), big(T.jShare(share(topGenre))),
      genres.length > 1 && bars(genres.slice(0, 4).map(x => [x.label, x.evs.length, share(x) + '%']), topGenre.label)], posters(facesOf(topGenre.evs, 3), '.fan'))),
    month ? () => split([kick(T.jrDays), big(T.jrDaysOn(days.size))], monthCalendar())
      : () => [kick(T.jrMonth), huge(long(new Date(from.getFullYear(), bk, 1), { month: 'long' })), big(T.jViewings(monthly[bk])), calendar(), small(T.jrDaysOn(days.size))],
    marathon.length >= 2 && (() => split([kick(T.jrMarathon), huge(long(day(marathon[0]))), big(T.jrOneDay(marathon.length)), sum(marathon) >= 3600 && small(fmtRuntime(sum(marathon)))],
      posters(facesOf(marathon, 3), '.fan'))),
    top[0].evs.length > 1 && (() => [kick(T.jrTitles), h('div.jr-first', null, jArt(top[0].e), h('div', null, h('p.jr-huge', null, top[0].name), big(seen(top[0])))),
      top.length > 1 && posters(top.slice(1), '.rest', g => [g.name, seen(g)])]),
    people.length > 0 && (() => people.map(([p, label]) => h('div.jr-person', null, h('div', null, kick(label), h('p.jr-name', null, p.label), small(T.jrTitlesN(p.n))), posters(facesOf(p.evs, 3))))),
    () => [kick(owl ? T.jrOwl : T.jWhen), huge(T.jrAround(peak)), big(T.jrFavDay(long(new Date(2024, 0, 1 + busiest), { weekday: 'long' }))), clock(), late.length > 0 && small(T.jLate(late.length))],
    !month && topDecade && (() => split([kick(T.jrDecade), huge(topDecade.label),
      decades.length > 1 ? bars([...decades].sort((a, b) => b.n - a.n).slice(0, 5).sort((a, b) => a.key - b.key).map(x => [x.label, x.n, num(x.n)]), topDecade.label) : big(T.jViewings(topDecade.n)),
      oldest && small(T.jrOldest(oldest.name, oldest.e.year))], posters(facesOf(topDecade.evs, 3), '.fan'))),
    best.length > 0 && (() => [kick(T.jrBest), posters(best, '.rest', g => [g.name, '★'.repeat(g.e.rating)])]),
    () => [wall(), big(month ? T.jrEndMonth : T.jrEnd), summary(), h('p.jr-actions', null, h('button.btn.primary', { onclick: () => show(0) }, T.jrAgain), h('button.btn', { onclick: () => close() }, T.close))],
  ].filter(Boolean);

  let at = 0, ticking = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const countUp = () => {
    const all = [...page.querySelectorAll('.jr-figures b')], t0 = performance.now();
    if (still || !all.length) return;
    page.setAttribute('aria-busy', 'true');
    const step = t => {
      const x = Math.min(1, Math.max(0, (t - t0) / 700));
      for (const b of all) b.textContent = num(Math.round(b._n * (1 - (1 - x) ** 3)));
      if (x < 1) ticking = requestAnimationFrame(step); else page.removeAttribute('aria-busy');
    };
    step(t0);
  };
  const progress = h('div.jr-progress', { 'aria-hidden': 'true' }, pages.map(() => h('i')));
  const page = h('div.jr-page', { 'aria-live': 'polite' });
  const box = h('div.jr', { role: 'dialog', 'aria-modal': 'true', 'aria-label': (month ? T.jRecapMonth : T.jRecap) + ' ' + span },
    progress, h('div.jr-head', null, h('span', null, 'Kinora · ' + span), h('button.jr-x', { 'aria-label': T.close, onclick: () => close() }, '✕')),
    page, h('div.jr-nav', null, h('button.jr-prev', { 'aria-label': T.jrPrev, onclick: () => show(at - 1) }), h('button.jr-next', { 'aria-label': T.jrNext, onclick: () => show(at + 1) })));
  const show = i => {
    if (i < 0 || i >= pages.length) return;
    at = i;
    cancelAnimationFrame(ticking); page.removeAttribute('aria-busy');
    put(page, pages[i]());
    [...page.children].forEach((el, j) => cssVar(el, '--i', j)); // they come in one after the other
    page.scrollTop = 0;
    countUp();
    [...progress.children].forEach((b, j) => b.classList.toggle('on', j <= i));
    box.classList.toggle('last', i === pages.length - 1);
  };
  // keys while the story is open: Tab stays inside it, Space steps on unless it presses a button of the page itself
  const key = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') {
      const f = [...box.querySelectorAll('button, a[href]')].filter(el => el.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
      return;
    }
    const own = e.target instanceof Element && e.target.closest('.jr-page a, .jr-page button');
    if (e.key === 'ArrowRight' || (e.key === ' ' && !own)) { e.preventDefault(); show(at + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); show(at - 1); }
  };
  const opener = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return; closed = true; cancelAnimationFrame(ticking); box.remove(); document.documentElement.style.overflow = ""; document.removeEventListener('keydown', key);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };
  onCleanup(close);
  document.addEventListener('keydown', key);
  document.body.append(box); document.documentElement.style.overflow = "hidden";
  show(0);
  box.querySelector('.jr-x').focus();
}

// ---------------------------------------------------------------- the Napló's pieces: titles, stars, viewings by hand, goals, records, challenges
const jCanEdit = () => { const p = state.me.profile; return !!p && !p.is_kids && !state.me.profile_locked; };

// one title for grouping: a film, or a whole series
const jTitleKey = e => e.kind === 'episode' ? 's' + (e.image_id || e.tmdb_id || e.series_title || e.title) : e.tmdb_id ? 't' + e.tmdb_id : e.title + '|' + (e.year || '');

// viewings gathered by title, the latest first; e is the one that stands for it
function jTitles(list) {
  const m = new Map();
  for (const e of list) {
    const k = jTitleKey(e);
    const g = m.get(k) || { key: k, kind: e.kind, name: e.kind === 'episode' ? e.series_title || e.title : e.title, evs: [], secs: 0, last: 0, e };
    g.evs.push(e); g.secs += e.runtime_sec || 0;
    if (e.at >= g.last) { g.last = e.at; if (e.image_id || !g.e.image_id) g.e = e; }
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.last - a.last);
}

// a viewing's poster: the library's artwork, the TMDB poster of one added by hand, or the title
function jArt(e) {
  if (e.image_id) return artImg({ id: e.image_id, kind: e.kind === 'episode' ? 'series' : 'movie', title: e.series_title || e.title, year: e.year, updated_at: e.updated_at }, 'poster', '');
  if (e.poster) return h('div.art', null, h('img', { src: e.poster, alt: '', loading: 'lazy' }));
  return h('div.art.noart', null, h('div.ph', null, e.series_title || e.title));
}

// a country's flag from its ISO 3166-1 code
const jFlag = c => /^[A-Z]{2}$/.test(c) ? String.fromCodePoint(...[...c].map(ch => 0x1F1A5 + ch.charCodeAt(0))) : '';

// five stars; pressing the lit last one clears them. onSet resolves false when saving failed.
function starPicker(value, onSet, label) {
  const box = h('div.j-stars', { role: 'radiogroup', 'aria-label': label || T.jRate });
  const draw = () => [...box.children].forEach((b, i) => { b.classList.toggle('on', i < value); b.setAttribute('aria-checked', String(i + 1 === value)); });
  for (let i = 1; i <= 5; i++) box.append(h('button', { type: 'button', role: 'radio', 'aria-label': T.jStars(i), title: T.jStars(i),
    onclick: async ev => { ev.preventDefault(); ev.stopPropagation(); const v = value === i ? 0 : i; if (await onSet(v) !== false) { value = v; draw(); } } }, '★'));
  draw();
  return box;
}

// a TMDB search field with a result list; pick(result) is called with the chosen one
function jSearch(type, placeholder, row, pick) {
  const input = h('input', { type: 'search', placeholder, 'aria-label': placeholder, autocomplete: 'off' });
  const list = h('ul.j-results', { role: 'listbox' });
  let timer = 0, seq = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim(), my = ++seq;
      if (q.length < 2) { list.replaceChildren(); return; }
      let res = [];
      try { res = await GET(`/api/journal/search?type=${type}&q=${encodeURIComponent(q)}`); } catch { return; }
      if (my !== seq) return;
      put(list, res.length ? res.slice(0, 12).map(x => h('li', null, h('button.j-result', { type: 'button', onclick: () => pick(x) }, row(x))))
        : h('li.muted', null, T.jNoMatch));
    }, 300);
  });
  return { input, list, el: h('div.j-search', null, input, list) };
}

const jResultRow = (img, title, sub) => [img ? h('img', { src: img, alt: '', loading: 'lazy' }) : h('span.j-noimg'), h('span', null, h('b', null, title), sub && h('span.muted', null, sub))];

// a film seen outside Kinora: from TMDB, with the day and the stars
function jAddViewing() {
  let chosen = null, stars = 0;
  const today = new Date(), iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const date = h('input', { type: 'date', value: iso(today), max: iso(today), 'aria-label': T.jAddWhen });
  const picked = h('div.j-picked');
  const search = jSearch('movie', T.jAddSearch, x => jResultRow(x.poster, x.title, x.year || ''), x => {
    chosen = x;
    put(picked, h('div.j-result.on', null, ...jResultRow(x.poster, x.title, x.year || '')));
    search.list.replaceChildren();
  });
  const body = h('div.j-add', null, search.el, picked, field(T.jAddWhen, date), h('div.field', null, h('label', null, T.jRate), starPicker(0, v => { stars = v; }, T.jRate)),
    h('p.muted.small', null, T.jAddHint));
  modal(T.jAdd, body, close => [h('button.btn', { onclick: close }, T.cancel), h('button.btn.primary', { onclick: async () => {
    if (!chosen) { toast(T.jAddPick, true); search.input.focus(); return; }
    const [y, m, d] = date.value.split('-').map(Number);
    const day = new Date(y, m - 1, d), isToday = iso(day) === iso(new Date());
    const at = Math.floor((isToday ? Date.now() : new Date(y, m - 1, d, 20).getTime()) / 1000);
    try { await api('POST', '/api/journal/events', { tmdb_id: chosen.id, at, rating: stars }); close(); toast(T.saved); route(); } catch { /* shown */ }
  } }, T.save)]);
}

// more goals: films, hours, episodes or films of a genre, by month or year, with the pace they need
function jGoals(goals, evs, per, canEdit) {
  const box = h('section.j-sec', { 'aria-labelledby': 'j-gl' });
  const list = h('div.j-goals');
  const now = new Date();
  const span = p => p === 'month' ? [new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 1)]
    : [new Date(now.getFullYear(), 0, 1), new Date(now.getFullYear() + 1, 0, 1)];
  const shown = goals.filter(g => per === 'year' || g.period === 'month');
  const value = g => {
    const [a, b] = span(g.period), list = evs.filter(e => e.at * 1000 >= a && e.at * 1000 < b);
    if (g.metric === 'hours') return Math.floor(list.reduce((x, e) => x + (e.runtime_sec || 0), 0) / 3600);
    if (g.metric === 'episodes') return list.filter(e => e.kind === 'episode').length;
    const films = list.filter(e => e.kind === 'movie');
    return g.metric === 'genre' ? films.filter(e => (e.genres || []).some(x => x.toLowerCase() === g.genre.toLowerCase())).length : films.length;
  };
  const rows = shown.map(g => {
    const v = value(g), [a, b] = span(g.period), due = Math.floor(g.target * (now - a) / (b - a)), ahead = v - due;
    const name = (g.period === 'month' ? T.jGoalNameMonth : T.jGoalNameYear)(g.metric === 'genre' ? T.jGoalGenreOf(g.genre) : T.jGoalMetric[g.metric]);
    const pace = v >= g.target ? T.jGoalDone : ahead >= 0 ? T.jGoalPaceAhead(ahead) : T.jGoalPaceBehind(-ahead);
    return h('div.j-goal', null, h('div.j-goal-head', null, h('span', null, h('b', null, name), ' · ', h('span.muted', null, pace)),
        canEdit && h('button.btn.ghost.small', { type: 'button', 'aria-label': T.delete + ': ' + name, onclick: async () => {
          if (!await confirmBox(T.jGoalDel(name))) return;
          try { await api('DELETE', '/api/journal/goals/' + g.id); route(); } catch { /* shown */ }
        } }, T.delete)),
      h('div.j-goal-bar', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': g.target, 'aria-valuenow': Math.min(v, g.target), 'aria-label': name },
        h('i', { style: { width: Math.min(100, v / g.target * 100) + '%' } }), h('u', { style: { left: Math.min(100, due / g.target * 100) + '%' } })),
      h('p.small', null, `${num(v)} / ${num(g.target)} ${g.metric === 'hours' ? T.jUnitHours : g.metric === 'episodes' ? T.jUnitEps : T.jUnitFilms}`));
  });
  const add = canEdit && h('button.btn.small', { type: 'button', onclick: () => jGoalForm(evs) }, icon('plus'), T.jGoalAdd);
  if (!rows.length && !add) return h('span');
  list.append(...(rows.length ? rows : [h('p.muted', null, T.jGoalsEmpty)]));
  box.append(h('div.j-sec-head', null, h('h2', { id: 'j-gl' }, T.jGoals), add), list);
  return box;
}

function jGoalForm(evs) {
  const period = h('select', null, h('option', { value: 'month' }, T.jGoalPeriods.month), h('option', { value: 'year' }, T.jGoalPeriods.year));
  const metric = h('select', null, Object.keys(T.jGoalMetric).map(k => h('option', { value: k }, T.jGoalMetric[k])), h('option', { value: 'genre' }, T.jGoalGenre));
  const genres = [...new Set(evs.flatMap(e => e.genres || []))].sort((a, b) => a.localeCompare(b, T.locale));
  const genre = h('input', { type: 'text', list: 'j-genres', maxlength: 80 });
  const target = h('input', { type: 'number', min: 1, max: 10000, step: 1, value: 4 });
  const gField = field(T.jGoalGenre, genre); gField.hidden = true;
  metric.onchange = () => { gField.hidden = metric.value !== 'genre'; };
  const body = h('div', null, field(T.jGoalPeriod, period), field(T.jGoalWhat, metric), gField, h('datalist', { id: 'j-genres' }, genres.map(g => h('option', { value: g }))), field(T.jGoalTarget, target));
  modal(T.jGoalAdd, body, close => [h('button.btn', { onclick: close }, T.cancel), h('button.btn.primary', { onclick: async () => {
    const t = Math.round(+target.value);
    if (!(t >= 1 && t <= 10000)) { target.reportValidity(); return; }
    if (metric.value === 'genre' && !genre.value.trim()) { genre.focus(); return; }
    try {
      // the yearly film goal is the profile's own (every device and the widgets show it), not a second one
      if (period.value === 'year' && metric.value === 'films') {
        if (t > 1000) { target.max = 1000; target.reportValidity(); return; }
        const p = state.me.profile;
        await api('PATCH', '/api/profiles/' + p.id, { journal_goal: t }); p.journal_goal = t;
      } else await api('POST', '/api/journal/goals', { period: period.value, metric: metric.value, genre: genre.value.trim(), target: t });
      close(); toast(T.saved); route();
    } catch { /* shown */ }
  } }, T.save)]);
}

// records of the period in the viewer's own days, each with the viewings behind it
function jRecords(evs) {
  const dayOf = e => { const d = new Date(e.at * 1000); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const gather = keyOf => { const m = new Map(); for (const e of evs) { const k = keyOf(e); if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(e); } return m; };
  const most = m => [...m].reduce((b, x) => x[1].length > b[1].length ? x : b);
  const days = gather(e => dayOf(e).getTime());
  // the longest run of days with at least one viewing
  let best = [], run = [];
  for (const t of [...days.keys()].sort((a, b) => a - b)) {
    run = run.length && Math.round((t - run[run.length - 1]) / 86400000) === 1 ? [...run, t] : [t];
    if (run.length > best.length) best = run;
  }
  const [topDay, topEvs] = most(days);
  const [week, weekEvs] = most(gather(e => { const d = dayOf(e); return d.setDate(d.getDate() - (d.getDay() + 6) % 7); })); // Monday to Sunday
  // binge weekends: 4 or more episodes of one series over a Saturday and Sunday
  const binges = [...gather(e => {
    const d = dayOf(e), wd = d.getDay();
    if (e.kind !== 'episode' || (wd !== 0 && wd !== 6)) return null;
    return d.setDate(d.getDate() - (wd === 0 ? 1 : 0)) + '|' + jTitleKey(e);
  })].filter(([, l]) => l.length >= 4).sort((a, b) => b[1].length - a[1].length);
  const fmt = t => new Date(t).toLocaleDateString(T.locale, { year: 'numeric', month: 'short', day: 'numeric' });
  const rec = (key, label, value, sub, list) => ({ key, label, value, sub, n: list.length, evs: list });
  return [
    rec('streak', T.jStreak, T.jDaysN(best.length), best.length > 1 ? `${fmt(best[0])} – ${fmt(best[best.length - 1])}` : fmt(best[0]), best.flatMap(t => days.get(t))),
    rec('day', T.jBigDay, T.jViewings(topEvs.length), fmt(topDay), topEvs),
    rec('week', T.jBigWeek, T.jViewings(weekEvs.length), T.jWeekOf(fmt(week)), weekEvs),
    ...binges.map(([k, l]) => rec('b' + k, T.jBinge(l[0].series_title || l[0].title), T.jrEpCount(l.length), T.jWeekendOf(fmt(+k.split('|')[0])), l)),
  ];
}

// challenges: lists of titles to tick off, built from a director, an actor, a film series or by hand
function jChallenges(list, canEdit) {
  const box = h('section.j-sec', { 'aria-labelledby': 'j-ch' }, h('div.j-sec-head', null, h('h2', { id: 'j-ch' }, T.jChallenges),
    canEdit && h('button.btn.small', { type: 'button', onclick: () => jChallengeForm() }, icon('plus'), T.jChNew)));
  if (!list.length) { box.append(h('p.muted', null, T.jChEmpty)); return canEdit ? box : h('span'); }
  for (const c of list) {
    const pct = c.total ? Math.round(c.done / c.total * 100) : 0;
    const posters = h('div.j-ch-grid', null, c.items.map(it => {
      const art = it.poster ? h('div.art', null, h('img', { src: it.poster, alt: '', loading: 'lazy' })) : h('div.art.noart', null, h('div.ph', null, it.title));
      if (it.watched) art.append(h('span.tick', { title: T.watched }, icon('check')));
      const body = [art, h('div.cap', null, h('b', null, it.title), h('span', null, it.year || ''))];
      return h('div.j-poster' + (it.watched ? '.seen' : ''), { 'aria-label': `${it.title}${it.year ? ' (' + it.year + ')' : ''}: ${it.watched ? T.watched : T.jChTodo}` },
        it.item_id ? h('a.j-poster-link', { href: '#/item/' + it.item_id }, body) : h('div.j-poster-link', null, body),
        canEdit && h('button.btn.ghost.small.j-del', { type: 'button', 'aria-label': T.jChRemove + ': ' + it.title, onclick: async () => {
          try { await api('DELETE', `/api/journal/challenges/${c.id}/items/${it.kind}/${it.tmdb_id}`); route(); } catch { /* shown */ }
        } }, '✕'));
    }));
    const tools = canEdit && h('div.j-ch-tools', null,
      h('button.btn.ghost.small', { type: 'button', onclick: () => jChallengeAddTitles(c) }, '＋ ' + T.jChAddTitles),
      h('button.btn.ghost.small', { type: 'button', onclick: () => {
        const name = h('input', { type: 'text', maxlength: 120, value: c.title, required: true });
        modal(T.edit, h('div.j-add', null, field(T.jChName, name)), close => [h('button.btn', { onclick: close }, T.cancel), h('button.btn.primary', { onclick: async () => {
          const t = name.value.trim();
          if (!t) { name.reportValidity(); return; }
          try { await api('PATCH', '/api/journal/challenges/' + c.id, { title: t }); close(); route(); } catch { /* shown */ }
        } }, T.save)]);
        name.focus();
      } }, T.edit),
      h('button.btn.ghost.small', { type: 'button', onclick: async () => {
        if (!await confirmBox(T.jChDel(c.title))) return;
        try { await api('DELETE', '/api/journal/challenges/' + c.id); route(); } catch { /* shown */ }
      } }, T.delete));
    box.append(h('details.j-ch', { open: (c.total === 0 || c.done < c.total) && list.length <= 3 },
      h('summary', null, h('b', null, c.title), h('span.muted', null, ` · ${T.jChProgress(c.done, c.total)}`), c.total > 0 && c.done >= c.total && h('span.j-ch-done', null, ' ✓'),
        h('span.j-goal-bar', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': c.total, 'aria-valuenow': c.done, 'aria-label': c.title }, h('i', { style: { width: pct + '%' } }))),
      c.items.length ? posters : h('p.muted', null, T.jChNoTitles), tools));
  }
  return box;
}

function jChallengeForm() {
  const name = h('input', { type: 'text', maxlength: 120, placeholder: T.jChNameHint });
  let src = 'directing', pickedSrc = null;
  const kinds = { directing: T.jChFromDirector, acting: T.jChFromActor, collection: T.jChFromCollection, own: T.jChFromOwn };
  const slot = h('div');
  const picked = h('div.j-picked');
  const draw = () => {
    pickedSrc = null; picked.replaceChildren();
    if (src === 'own') { put(slot, h('p.muted.small', null, T.jChOwnHint)); return; }
    const type = src === 'collection' ? 'collection' : 'person';
    const s = jSearch(type, src === 'collection' ? T.jChSearchCollection : T.jChSearchPerson,
      x => type === 'person' ? jResultRow(x.photo, x.name, x.known_for || '') : jResultRow(x.poster, x.name, ''),
      x => { pickedSrc = x; put(picked, h('div.j-result.on', null, ...(type === 'person' ? jResultRow(x.photo, x.name, x.known_for || '') : jResultRow(x.poster, x.name, '')))); s.list.replaceChildren(); if (!name.value.trim()) name.placeholder = x.name; });
    put(slot, s.el);
  };
  const tabs = h('nav.chips', { 'aria-label': T.jChFrom }, Object.entries(kinds).map(([k, l]) => h('button.chip' + (k === src ? '.on' : ''), { type: 'button', onclick: e => {
    src = k; for (const b of tabs.children) b.classList.toggle('on', b === e.currentTarget); draw();
  } }, l)));
  draw();
  modal(T.jChNew, h('div.j-add', null, h('p.small', null, T.jChFrom), tabs, slot, picked, field(T.jChName, name)), close => [h('button.btn', { onclick: close }, T.cancel), h('button.btn.primary', { onclick: async () => {
    const body = { title: name.value.trim() };
    if (src !== 'own') {
      if (!pickedSrc) { toast(T.jChPick, true); return; }
      if (src === 'collection') body.collection_id = pickedSrc.id; else { body.person_id = pickedSrc.id; body.role = src; }
    } else if (!body.title) { name.focus(); return; }
    try { await api('POST', '/api/journal/challenges', body); close(); toast(T.saved); route(); } catch { /* shown */ }
  } }, T.save)]);
}

function jChallengeAddTitles(c) {
  let kind = 'movie';
  const slot = h('div');
  const added = h('p.muted.small');
  let n = 0;
  const draw = () => {
    const s = jSearch(kind, T.jChSearchTitle, x => jResultRow(x.poster, x.title, x.year || ''), async x => {
      try {
        await api('POST', `/api/journal/challenges/${c.id}/items`, { items: [{ kind, tmdb_id: x.id, title: x.title, year: x.year || 0, poster: x.poster || '' }] });
        n++; added.textContent = T.jChAdded(n, x.title);
      } catch { /* shown */ }
    });
    put(slot, s.el);
  };
  const tabs = h('nav.chips', null, [['movie', T.jMovies], ['series', T.jSeries]].map(([k, l]) => h('button.chip' + (k === kind ? '.on' : ''), { type: 'button', onclick: e => {
    kind = k; for (const b of tabs.children) b.classList.toggle('on', b === e.currentTarget); draw();
  } }, l)));
  draw();
  modal(T.jChAddTitles + ': ' + c.title, h('div.j-add', null, tabs, slot, added), close => [h('button.btn.primary', { onclick: close }, T.done)], () => { if (n) route(); });
}

// started and left before a fifth of the runtime, untouched for two weeks
function jAbandoned(items) {
  if (!items.length) return h('span');
  return h('section.j-sec', { 'aria-labelledby': 'j-ab' }, h('div.j-sec-head.j-ab-head', null, h('h2', { id: 'j-ab' }, T.jAbandoned), h('p.muted.small', null, T.jAbandonedHint)),
    h('div.j-set', null, items.map(it => {
      const wrap = h('div.j-ab', null, card(it, 'poster'), h('button.btn.ghost.small', { type: 'button', onclick: async () => {
        try { await api('POST', `/api/journal/abandoned/${it.id}/hide`); wrap.remove(); } catch { /* shown */ }
      } }, T.jAbandonedHide));
      return wrap;
    })));
}

// ===================================================================== account
// Who is signed in at the top, then two columns: what can be set here, and the devices. Everything saves at once;
// only the password has a form, in a dialog.
async function viewAccount() {
  const main = shell('account');
  const me = state.me, p = me.profile, free = !p.is_kids && !me.profile_locked;
  main.append(
    h('header.acc-head', null,
      h('div.acc-face', { style: { background: p.color }, 'aria-hidden': 'true' }, p.name.slice(0, 1).toUpperCase()),
      h('div.acc-who', null, h('h1', null, p.name), h('p.muted', null, `${T.account}: ${me.user.username} · ${me.server_name}`)),
      free && h('a.btn', { href: '#/profiles/edit' }, icon('pencil'), T.editProfiles)),
    h('div.acc-cols', null,
      h('div', null,
        h('section.acc-sec', null, h('h2', null, T.accSettings),
          accRow(T.language, T.accLangHint, langSwitch(false)),
          snowRow(),
          accRow(T.password, null, h('button.btn', { type: 'button', onclick: passwordDialog }, T.changePw))),
        pushPanel()),
      devicesPanel()),
    h('p.muted.small.acc-ver', null, `${T.version} ${me.version}`));
}

// a setting: its name and what it does on the left, the control on the right
function accRow(title, hint, control, tag = 'div') {
  return h(tag + '.acc-row', null, h('div', null, h('b', null, title), hint && h('p.muted.small', null, hint)), control);
}

function passwordDialog() {
  const cur = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const nw = h('input', { type: 'password', autocomplete: 'new-password', required: true });
  const nw2 = h('input', { type: 'password', autocomplete: 'new-password', required: true });
  // a form: Enter saves, password managers offer to update the saved password, the button can't be pressed twice
  const save = h('button.btn.primary', { type: 'submit' }, T.save);
  const m = modal(T.changePw, h('form', { onsubmit: async e => {
    e.preventDefault();
    if (nw.value !== nw2.value) { toast(T.pwMismatch, true); return nw2.focus(); }
    save.disabled = true;
    try { await POST('/api/me/password', { current: cur.value, new: nw.value }); m.close(); toast(T.saved); }
    catch { /* POST has shown the error */ } finally { save.disabled = false; }
  } }, field(T.currentPw, cur), field(T.newPw, nw), field(T.password2, nw2),
    h('div.foot', null, h('button.btn', { type: 'button', onclick: () => m.close() }, T.cancel), save)));
}

// the Napló's yearly goal: films watched this year against the profile's goal, with the pace it needs;
// saved on the profile, so every device shows the same goal
function goalBlock(films) {
  const p = state.me.profile, goal = p?.journal_goal || 0;
  if (!goal) return h('span'); // a new one is set from the goals' own "New goal" button
  const canEdit = p && !p.is_kids && !state.me.profile_locked;
  const box = h('section.j-goal.j-band', { 'aria-labelledby': 'j-yg' });
  const edit = () => {
    const input = h('input', { type: 'number', min: 1, max: 1000, step: 1, value: goal || 52, 'aria-label': T.jGoalFilms, style: { width: '7em' } });
    const save = async v => {
      try { await api('PATCH', '/api/profiles/' + p.id, { journal_goal: v }); p.journal_goal = v; toast(T.saved); route(); }
      catch { /* api() has shown the error */ }
    };
    put(box, h('form.j-goal-form', { onsubmit: e => { e.preventDefault(); const v = Math.round(+input.value); if (v >= 1 && v <= 1000) save(v); else input.reportValidity(); } },
      h('label', null, T.jGoalFilms, ' ', input),
      h('button.btn.primary', { type: 'submit' }, T.save),
      goal > 0 && h('button.btn.ghost', { type: 'button', onclick: () => save(0) }, T.jGoalRemove),
      h('button.btn.ghost', { type: 'button', onclick: () => put(box, ...show()) }, T.cancel)));
    input.focus();
  };
  const show = () => {
    const now = new Date(), y0 = new Date(now.getFullYear(), 0, 1), y1 = new Date(now.getFullYear() + 1, 0, 1);
    const due = Math.floor(goal * (now - y0) / (y1 - y0)), ahead = films - due;
    const pace = films >= goal ? T.jGoalDone : ahead >= 0 ? T.jGoalAhead(ahead) : T.jGoalBehind(-ahead);
    return [h('div.j-band-txt', null,
        h('div.j-goal-head', null, h('h2', { id: 'j-yg' }, T.jGoal), canEdit && h('button.btn.ghost.small', { type: 'button', onclick: edit }, T.edit)),
        h('p.j-band-of', null, h('b', null, T.jGoalOf(num(films), num(goal))), ' ', h('span.j-pace' + (films >= goal || ahead >= 0 ? '.up' : ''), null, pace))),
      h('div.j-band-bar', null,
        h('div.j-goal-bar', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': goal, 'aria-valuenow': Math.min(films, goal), 'aria-label': T.jGoal },
          h('i', { style: { width: Math.min(100, films / goal * 100) + '%' } }), h('u', { style: { left: Math.min(100, due / goal * 100) + '%' }, title: T.jGoalDue(due) })),
        h('p.muted.small', null, T.jGoalDue(due)))];
  };
  put(box, ...show());
  return box;
}

// the Android app's notifications on this device: the server keeps them, the app fetches them in the
// background (no Google push service); which kinds come is chosen here, as in the iOS app
function pushPanel() {
  if (!APP?.pushAvailable) return h('span');
  const box = h('section.acc-sec');
  const load = async () => {
    const r = await GET('/api/push/android', { quiet: true }).catch(() => null);
    if (!r || !r.enabled) { box.remove(); return; }
    const muted = new Set(r.muted || []);
    const on = h('input', { type: 'checkbox', checked: r.paired, onchange: async e => {
      const want = e.target.checked;
      try {
        if (want) await POST('/api/push/android', {}); else await api('DELETE', '/api/push/android');
        APP.push(want); buzz('success'); toast(T.saved); load();
      } catch { e.target.checked = !want; }
    } });
    const cats = (r.categories || []).filter(c => c !== 'admin_requests' || state.me.user.is_admin);
    put(box, h('h2', null, T.notifications), h('label.check', null, on, T.pushThisDevice), h('p.hint', null, T.pushAndroidHint),
      r.paired && h('div', { class: 'mt3' }, cats.map(c => h('label.check', null, h('input', { type: 'checkbox', checked: !muted.has(c), onchange: async e => {
        const was = !e.target.checked;
        if (e.target.checked) muted.delete(c); else muted.add(c);
        try { await api('PATCH', '/api/push/android', { muted: [...muted] }); toast(T.saved); }
        catch { e.target.checked = was; if (was) muted.delete(c); else muted.add(c); }
      } }), T.pushCats[c] || c))));
  };
  load();
  return box;
}

// the current profile's snowfall switch; saved on the server, so it follows the profile to every device
function snowRow() {
  const p = state.me.profile;
  return accRow(T.snow, T.snowHint, h('input.switch', { type: 'checkbox', checked: p.snow === true, disabled: p.is_kids || state.me.profile_locked, onchange: async e => {
    const on = e.target.checked;
    try { await api('PATCH', '/api/profiles/' + p.id, { snow: on }); p.snow = on; snow(); toast(T.saved); }
    catch { e.target.checked = !on; }
  } }), 'label');
}

function deviceRow(d, onChange, showUser) {
  return h('div.entry.device', null, h('div', null,
    h('div', null, h('strong', null, d.name || T.platforms[d.platform] || d.platform), d.current && ['\u00a0', h('span.badge.amber', null, T.thisDevice)]),
    h('p.muted.small', null, [showUser && d.username, T.platforms[d.platform] || d.platform, d.app_version && 'v' + d.app_version, d.ip,
      T.lastActive + ': ' + ago(Date.now() / 1000 - d.last_seen)].filter(Boolean).join(' · '))),
    !d.current && h('button.btn.danger', { onclick: async () => { await api('DELETE', '/api/devices/' + d.id); toast(T.signedOutN(1)); onChange(); } }, T.signOutDevice));
}

function devicesPanel() {
  const box = h('section.acc-sec');
  const canAdd = !state.me.profile.is_kids && !state.me.profile_locked;
  const load = async () => {
    const r = await GET('/api/devices');
    const list = [...r.devices].sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0)); // this one first, the rest as they came
    put(box, h('div.acc-sec-h', null, h('h2', null, T.myDevices), canAdd && h('a.btn', { href: '#/quickconnect' }, icon('plus'), T.connectDevice)),
      list.map(d => deviceRow(d, load)),
      list.length > 1 && h('button.btn.danger.acc-out', { onclick: async () => {
        if (!await confirmBox(T.signOutOthersQ(list.length - 1), T.signOutDevice)) return;
        const x = await api('DELETE', '/api/devices'); toast(T.signedOutN(x.removed)); load();
      } }, T.signOutOthers));
  };
  load();
  return box;
}

// ===================================================================== quick connect (approve a TV / phone)
async function viewQuickConnect(code) {
  const main = shell('account');
  const me = state.me;
  if (me.profile.is_kids || me.profile_locked) { main.append(h('div.center', { class: 'tall' }, h('p.lede', null, T.qcKids))); return; }
  const box = h('div.auth');
  main.append(h('div.center', { class: 'tall' }, box));
  const inp = h('input.pin-input', { type: 'text', inputmode: 'numeric', maxlength: 7, autocomplete: 'off', 'aria-label': T.qcCode, value: code });
  const ask = () => { put(box, h('form', { onsubmit: async e => { e.preventDefault(); await lookup(inp.value); } },
    h('h1', null, T.connectDevice), h('p.lede', null, T.qcLede), inp, h('button.btn.primary.big', { type: 'submit', class: 'wide mt3' }, T.next))); inp.focus(); };
  async function lookup(c) {
    let info;
    try { info = await POST('/api/quickconnect/lookup', { code: c }); } catch { return ask(); }
    const jf = info.platform === 'jellyfin';
    const pin = h('input.pin-input', { type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'off', 'aria-label': T.qcPinLabel });
    const pinRow = h('label.field', { hidden: true }, h('span', null, T.qcPinLabel), pin);
    const choices = jf ? me.profiles.map(p => [p.id, p.name, p]) : [[0, T.qcAnyProfile, null], ...me.profiles.map(p => [p.id, p.name, p])];
    const radios = choices.map(([id, label, p]) =>
      h('label.check', null, h('input', { type: 'radio', name: 'qcp', value: id, checked: p ? p.id === me.profile.id : false,
        onchange: () => { pinRow.hidden = !(jf && p && p.has_pin); if (!pinRow.hidden) pin.focus(); } }), ' ', label,
        p && p.is_kids ? ' (' + T.kids + ')' : '', p && p.has_pin ? ' – PIN' : ''));
    pinRow.hidden = !(jf && me.profile.has_pin);
    put(box, h('h1', null, T.connectDevice), h('p.lede', null, T.qcWants(info.device_name || T.unknownDevice, T.platforms[info.platform] || info.platform)),
      h('div.code', null, info.code),
      h('fieldset', { class: 'mt3' }, h('legend', null, T.qcProfile), radios),
      jf && pinRow,
      h('p.muted.small', null, jf ? T.qcJellyfinNote : [T.qcPinNote, ' ', T.qcKidsNote]),
      h('div.row-gap', { class: 'mt3' },
        h('button.btn.primary.big', { onclick: async () => {
          const pid = +(box.querySelector('input[name=qcp]:checked')?.value || 0);
          await POST('/api/quickconnect/approve', jf ? { code: info.code, profile_id: pid, pin: pin.value } : { code: info.code, profile_id: pid });
          put(box, h('h1', null, T.connectDevice), h('p.lede', null, T.qcApproved), h('a.btn', { href: '#/home' }, T.home));
        } }, T.approve),
        h('button.btn', { onclick: async () => { await POST('/api/quickconnect/approve', { code: info.code, action: 'deny' }); toast(T.qcDenied); ask(); } }, T.deny)));
    box.querySelector('button.primary')?.focus();
  }
  if (code && code.replace(/[^0-9]/g, '').length === 6) await lookup(code); else ask();
}

// ===================================================================== party join
async function viewPartyJoin(code) {
  if (code) {
    try { const info = await GET('/api/party/' + encodeURIComponent(code), { quiet: true }); location.replace(`#/play/${info.item_id}?party=${info.code}`); return; }
    catch (e) { if (e.status !== 401 && e.status !== 428) toast(e.message || T.partyNotFound, true); }
  }
  const main = shell('party');
  const inp = h('input.pin-input', { type: 'text', maxlength: 6, autocomplete: 'off', 'aria-label': T.partyCodeLabel, class: 'upper' });
  main.append(h('div.center', { class: 'tall' }, h('form.auth', { onsubmit: e => { e.preventDefault(); go('#/party/' + inp.value.trim().toUpperCase()); } },
    h('h1', null, T.partyJoinTitle), h('p.lede', null, T.partyCodeLabel), inp, h('button.btn.primary.big', { type: 'submit', class: 'wide mt3' }, T.enter))));
  inp.focus();
}

// ===================================================================== player
function detectCaps() {
  const v = document.createElement('video');
  const ms = window.MediaSource || window.ManagedMediaSource;
  const can = t => (ms && ms.isTypeSupported && ms.isTypeSupported(t)) || v.canPlayType(t) === 'probably';
  const caps = { video: [], audio: [], containers: [], hdr: false };
  if (can('video/mp4; codecs="avc1.640028"')) caps.video.push('h264');
  if (can('video/mp4; codecs="hvc1.1.6.L120.90"') || can('video/mp4; codecs="hev1.1.6.L120.90"')) caps.video.push('hevc');
  if (can('video/webm; codecs="vp9"') || can('video/mp4; codecs="vp09.00.10.08"')) caps.video.push('vp9');
  if (can('video/mp4; codecs="av01.0.05M.08"')) caps.video.push('av1');
  if (can('audio/mp4; codecs="mp4a.40.2"')) caps.audio.push('aac');
  if (can('audio/mpeg')) caps.audio.push('mp3');
  if (can('audio/webm; codecs="opus"') || can('audio/mp4; codecs="opus"')) caps.audio.push('opus');
  if (can('audio/flac') || can('audio/mp4; codecs="flac"')) caps.audio.push('flac');
  if (can('audio/mp4; codecs="ac-3"')) caps.audio.push('ac3');
  if (can('audio/mp4; codecs="ec-3"')) caps.audio.push('eac3');
  if (v.canPlayType('video/mp4')) caps.containers.push('mp4');
  if (v.canPlayType('video/webm')) caps.containers.push('webm');
  if (v.canPlayType('video/quicktime')) caps.containers.push('mov');
  if (v.canPlayType('video/x-matroska') === 'probably') caps.containers.push('mkv');
  caps.hdr = !!(window.matchMedia && matchMedia('(dynamic-range: high)').matches && caps.video.includes('hevc'));
  return APP ? APP.extraCaps(caps) : caps;
}
// a track's language: the pack's own name, else the browser's ("eng" → "Angol"), else the code itself
const langName = l => {
  if (!l || l === 'und') return T.unknownLang;
  if (T.langNames[l]) return T.langNames[l];
  try {
    const n = new Intl.DisplayNames([T.locale], { type: 'language' }).of(l);
    if (n && n !== l) return n.charAt(0).toLocaleUpperCase(T.locale) + n.slice(1);
  } catch { /* not a language code */ }
  return l;
};

// Episodes that started by themselves since anyone last touched the player: after STILL_AFTER of them the next one waits
// for a yes, so a series does not run on through the night over a sleeping viewer.
const STILL_AFTER = 3;
const autoRun = { n: 0, next: 0 };

async function viewPlayer(id, q) {
  const profile = state.me.profile;
  const root = app();
  put(root);
  const video = h('video', { playsinline: true, preload: 'auto', 'aria-label': T.video });
  const spinner = h('div.spin', { role: 'progressbar', 'aria-label': T.loading });
  const mid = h('div.p-mid', null, spinner);
  const titleEl = h('h2'), subEl = h('div.s');
  const timeEl = h('span.p-time', null, '0:00'), remEl = h('button.p-time.rem', { type: 'button', title: T.timeEndToggle, 'aria-label': T.timeEndToggle }, '');
  // the right end of the time line shows the time left, or, after a click, the clock time the film ends (at the current speed)
  let showEnd = localStorage.getItem('kinora-endtime') === '1';
  remEl.onclick = e => { e.stopPropagation(); showEnd = !showEnd; try { localStorage.setItem('kinora-endtime', showEnd ? '1' : ''); } catch { /* private mode */ } paintTimeline(); };
  const rail = h('div.rail'), ready = h('div.ready'), done = h('div.done'), knob = h('div.knob'), hoverT = h('div.hover-t.hidden');
  const tpPic = h('div.tp-pic', { 'aria-hidden': 'true' }), tpWrap = h('div.tp.hidden', null, tpPic); // trickplay preview above the time
  const timeline = h('div.timeline', { role: 'slider', tabindex: 0, 'aria-label': T.timeline, 'aria-valuemin': 0 }, rail, ready, done, knob, tpWrap, hoverT);
  const playBtn = h('button.p-btn.p-main', { 'aria-label': T.play }, icon('play'));
  const bigPlay = h('button.p-big', { 'aria-label': T.play, onclick: () => togglePlay() }, icon('play')); // paused: a large target in the middle of the picture
  const volBtn = h('button.p-btn', { 'aria-label': T.mute }, icon('vol'));
  // volume: 0 on the slider means muted, never a stored level – the mute button (and M) bring back the last audible
  // level, and the next video never starts silent (older versions could store 0 after an overshooting drag)
  let lastVol = +localStorage.getItem('kinora-vol') > 0 ? +localStorage.getItem('kinora-vol') : 1;
  const vol = h('input.vol', { type: 'range', min: 0, max: 1, step: 0.05, value: lastVol, 'aria-label': T.volume });
  const nextBtn = h('button.p-btn.hidden', { 'aria-label': T.nextEp, title: T.nextEp + ' (N)' }, icon('next'));
  const ccBtn = h('button.p-btn', { 'aria-label': T.subtitle + ' / ' + T.audioTrack, title: T.subtitle + ' (C)' }, icon('cc'));
  const gearBtn = h('button.p-btn', { 'aria-label': T.quality }, icon('gear'));
  const whyBtn = h('button.p-btn', { 'aria-label': T.why, title: T.why }, icon('info'));
  const favBtn = h('button.p-btn', { 'aria-label': T.favorite, title: T.favorite }, icon('heart'));
  const moreBtn = h('button.p-btn', { 'aria-label': T.moreActions, title: T.moreActions }, icon('more', true));
  const fsBtn = h('button.p-btn' + (TV ? '.hidden' : ''), { 'aria-label': T.fullscreen, title: T.fullscreen + ' (F)' }, icon('fs'));
  const chapBtn = h('button.p-btn.hidden', { 'aria-label': T.chapters, title: T.chapters }, icon('list'));
  const appPip = !TV && !!APP?.canPip?.(); // the Android app's own picture-in-picture (its WebView has none)
  const pipBtn = (document.pictureInPictureEnabled || appPip) && !TV ? h('button.p-btn', { 'aria-label': T.pip, title: T.pip + ' (P)' }, icon('pip')) : null;
  // Chromecast from the Android app; not in a watch party (everyone plays on their own screen there)
  const castApi = !TV && !q.get('party') ? APP?.cast || null : null;
  const castBtn = castApi ? h('button.p-btn', { 'aria-label': T.cast, title: T.cast }, icon('cast')) : null;
  const castNote = h('div.cast-note');
  const pop = h('div.p-pop.hidden');
  const upnext = h('div.upnext.hidden');
  const skipBtn = h('button.btn.primary.big.skip-seg.hidden', { onclick: () => doSkip() });
  const ui = h('div.ui', null,
    h('div.p-top', null, h('button.p-btn', { 'aria-label': T.back, title: T.back, onclick: () => exit() }, icon('back')), h('div.p-acts', null, favBtn, moreBtn, whyBtn)),
    mid, bigPlay,
    // bottom: title, the time line with elapsed and remaining at its ends, then three groups: sound | transport | the rest
    h('div.p-bottom', null,
      h('div.p-head', null, titleEl, subEl),
      h('div.p-line', null, timeEl, timeline, remEl),
      h('div.p-bar', null,
        h('div.p-l', null, !TV && h('div.p-vol', null, volBtn, vol)), // a TV's volume is the remote's
        h('div.p-c', null,
          h('button.p-btn', { 'aria-label': T.rewind, title: T.rewind, onclick: () => seekBy(-10) }, icon('rw')),
          playBtn,
          h('button.p-btn', { 'aria-label': T.forward, title: T.forward, onclick: () => seekBy(10) }, icon('ff')),
          nextBtn),
        h('div.p-r', null, chapBtn, ccBtn, gearBtn, castBtn, pipBtn, fsBtn))));
  const stage = h('div.stage', null, video, ui, pop, upnext, skipBtn);
  const player = h('div.player.paused', null, stage);
  const paintSubLook = () => { player.dataset.sub = profile.sub_size || 'normal'; player.classList.toggle('sub-shadow', profile.sub_back === 'shadow'); };
  paintSubLook();
  root.append(player);

  // ---------------------------------------------------------------- state
  let info = null, item = null, hls = null, offset = 0, mode = 'direct', session = null;
  let startGen = 0; // bumped by every start(): a response to an older one is stale
  let audioIdx = null, burnIdx = null, maxBitrate = 0, force = '', subIdx = -1, showAllLangs = false;
  let duration = 0, credits = null, nextItem = null, nextShown = false, nextTimer = null, lastReport = 0, exiting = false;
  let dragging = false, dead = false;
  if (autoRun.next !== id) autoRun.n = 0; // opened by hand
  autoRun.next = 0;
  const awake = () => { autoRun.n = 0; };
  for (const ev of ['pointerdown', 'keydown', 'wheel']) { addEventListener(ev, awake, { capture: true, passive: true }); onCleanup(() => removeEventListener(ev, awake, true)); }
  let asking = false; // the "Still watching?" card is up
  let segments = [], shownSeg = null, markStart = null;
  let subDelay = 0, subCache = null; // seconds added to every cue (+ = later); parsed cues of the current track
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const skipped = new Set();
  const caps = detectCaps();
  const partyCode = q.get('party');
  let party = null;
  video.volume = +vol.value;

  // casting: the Chromecast plays the stream, the page follows its state (castSt, polled every second)
  let casting = false, castSt = {}, castPoll = null, castEnded = false;
  const CAST_CAPS = { video: ['h264'], audio: ['aac'], containers: ['mp4'] }; // what the Default Media Receiver plays everywhere
  const pos = () => offset + ((casting ? castSt.position : video.currentTime) || 0);
  const isPaused = () => casting ? !castSt.playing : video.paused;
  const isHLS = () => mode !== 'direct';
  const transcodedEnd = () => {
    if (!isHLS()) return duration;
    if (casting) return offset + (castSt.duration || 0);
    let end = 0;
    if (hls && hls.levels && hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : 0]?.details) end = hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : 0].details.totalduration;
    else if (video.seekable && video.seekable.length) end = video.seekable.end(video.seekable.length - 1);
    return offset + end;
  };

  async function start(startAt, opts = {}) {
    if (dead) return;
    clearUpNext();
    put(mid, spinner);
    const gen = ++startGen;
    const body = { caps: casting ? CAST_CAPS : caps, start: startAt, max_bitrate: maxBitrate, force: casting && force === 'remux' ? '' : force, prev_session: session || '' };
    // The server stops prev_session now; forget it so a seek while this request is still
    // waiting does not name it again (and leave this request's new session running).
    session = null;
    if (audioIdx != null) body.audio_idx = audioIdx;
    if (burnIdx != null) body.burn_sub_idx = burnIdx;
    let r;
    try { r = await POST(`/api/items/${id}/playback`, body, { quiet: true }); }
    catch (e) { if (gen === startGen && !dead) showError(e.message, e.body && e.body.reasons); return; }
    // closed, or a later seek asked for another session meanwhile: this one is not needed
    if (dead || gen !== startGen) { if (r.session) fetch('/api/hls/' + r.session, { method: 'DELETE', credentials: 'same-origin' }); return; }
    // the server sends chapters with Go field names (Start, Title)
    r.chapters = (r.chapters || []).map(c => ({ start: c.start ?? c.Start ?? 0, title: c.title ?? c.Title ?? '' }));
    info = r; mode = r.mode; session = r.session || null; offset = r.start_offset || 0;
    // a copied stream starts at the keyframe before the asked second: begin playing at that second
    const from = mode === 'direct' ? startAt : Math.max(0, startAt - offset);
    if (!tp && !tpTimer) loadTrickplay();
    duration = r.duration || 0; credits = r.credits_start ?? null;
    segments = r.segments || [];
    const cr = segments.find(g => g.type === 'credits');
    if (cr) credits = cr.start;
    if (audioIdx == null) audioIdx = r.audio_idx;
    if (hls) { hls.destroy(); hls = null; }
    video.removeAttribute('src');
    playedOnce = false; // the next stream loads first: that is not a stall
    const autoplay = opts.paused ? false : true;
    if (casting) {
      castEnded = false;
      castSt = { connected: true, position: from, playing: false };
      const art = item && imgURL(item, item.kind === 'episode' ? 'thumb' : 'backdrop');
      castApi.load({
        url: new URL(r.url, location.href).href, mime: mode === 'direct' ? 'video/mp4' : 'application/x-mpegURL',
        title: item ? (item.kind === 'episode' ? item.series_title : item.title) : '',
        subtitle: item && item.kind === 'episode' ? `${T.ep(item.season_num, item.episode_num)} · ${item.title}` : '',
        image: art ? new URL(art, location.href).href : '', start: from,
      });
      put(mid, castNote);
      paintTimeline();
      return;
    }
    if (mode === 'direct') {
      video.src = r.url;
      video.addEventListener('loadedmetadata', () => { if (startAt > 0) video.currentTime = startAt; }, { once: true });
    } else if (window.Hls && Hls.isSupported() && (window.MediaSource || !video.canPlayType('application/vnd.apple.mpegurl'))) {
      // Safari's ManagedMediaSource lets the browser pause loading ("endstreaming") and it does not always resume it,
      // so playback stopped at the end of the first ~80 s; classic MediaSource keeps hls.js in charge. Where only
      // ManagedMediaSource exists (iPhone) the native HLS player below is used instead.
      hls = new Hls({ maxBufferLength: 30, backBufferLength: 60, startPosition: from, manifestLoadingMaxRetry: 6, levelLoadingMaxRetry: 6, fragLoadingMaxRetry: 6, preferManagedMediaSource: !window.MediaSource });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); return; }
        showError(T.playErr + ': ' + (data.details || data.type));
      });
      hls.on(Hls.Events.LEVEL_UPDATED, paintTimeline);
      hls.loadSource(r.url);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = r.url;
      video.addEventListener('loadedmetadata', () => { if (from > 0) video.currentTime = from; }, { once: true });
    } else {
      return showError(T.noHls);
    }
    if (autoplay) video.play().catch(() => { playBtn.focus(); });
    applySubtitle();
    paintTimeline();
  }

  async function seekTo(t) {
    t = Math.max(0, Math.min(duration ? duration - 1 : t, t));
    if (casting) {
      if (!isHLS()) { castApi.cmd('seek', t); castSt.position = t; paintTimeline(); return; }
      if (t >= offset && t <= transcodedEnd() - 1) { castApi.cmd('seek', t - offset); castSt.position = t - offset; paintTimeline(); return; }
      await start(t);
      return;
    }
    if (!isHLS()) { video.currentTime = t; return; }
    if (t >= offset && t <= transcodedEnd() - 1) { video.currentTime = t - offset; return; }
    await start(t, { paused: video.paused && !party });
  }
  function seekBy(d) { buzz('light'); userSeek(pos() + d); }
  function userSeek(t) { if (party) party.send({ t: 'seek', pos: t }); seekTo(t); }
  function togglePlay() {
    buzz('light');
    if (casting) { castApi.cmd(castSt.playing ? 'pause' : 'play'); castSt.playing = !castSt.playing; paintCastState(); return; }
    if (video.paused) { if (party) party.send({ t: 'play' }); video.play().catch(() => {}); }
    else { if (party) party.send({ t: 'pause', pos: pos() }); video.pause(); }
  }

  function showError(msg, reasons) {
    put(mid, h('div.p-error', { role: 'alert' }, h('h2', null, T.playErr), h('p', null, msg),
      reasons && reasons.length && h('ul.why-list.muted', null, reasons.map(r => h('li', null, srv(r)))),
      h('div.row-gap', null, h('button.btn.primary', { onclick: () => start(pos()) }, T.retry),
        force !== 'transcode' && h('button.btn', { onclick: () => { force = 'transcode'; start(pos()); } }, T.forceTranscode),
        h('button.btn', { onclick: () => exit() }, T.back))));
  }

  // ---------------------------------------------------------------- subtitles (fetched VTT, shifted by the HLS start offset)
  let subTrack = null, subGen = 0, cueLine = -3, cueProbe = null;
  // cues are only readable while the track is not 'disabled', so empty it first
  const clearCues = () => { if (subTrack) { subTrack.mode = 'hidden'; for (const c of [...(subTrack.cues || [])]) subTrack.removeCue(c); subTrack.mode = 'disabled'; } };
  async function applySubtitle() {
    const my = ++subGen; // a newer call wins; stale fetches are dropped
    clearCues();
    if (subIdx < 0 || !info) return;
    const st = info.streams.find(s => s.type === 'subtitle' && s.type_index === subIdx);
    if (!st || !st.text_based) return;
    try {
      let cues = subCache && subCache.idx === subIdx ? subCache.cues : null;
      if (!cues) {
        const res = await fetch(`/api/items/${id}/subtitles/${subIdx}`, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(srv((await res.json().catch(() => ({}))).error) || res.status);
        cues = parseVTT(await res.text());
        if (my !== subGen) return;
        subCache = { idx: subIdx, cues };
      }
      clearCues();
      if (!subTrack) subTrack = video.addTextTrack('subtitles', 'Kinora', st.lang || 'und');
      for (const c of cues) {
        const s = c.start + subDelay - offset, e = c.end + subDelay - offset;
        if (e <= 0) continue;
        try { const cue = new VTTCue(Math.max(0, s), e, c.text); cue.line = cueLine; subTrack.addCue(cue); } catch { /* ignore */ }
      }
      subTrack.mode = 'showing';
      placeCues();
    } catch (e) { toast(T.subtitle + ': ' + e.message, true); }
  }
  // A cue sits three lines above the picture's bottom edge. While the controls show, it moves up above them:
  // on a phone held upright the picture fills the screen and three lines are not enough to clear the bar.
  function placeCues() {
    if (!subTrack || !subTrack.cues) return;
    let n = -3;
    if (!player.classList.contains('idle')) {
      if (!cueProbe) cueProbe = player.appendChild(h('span', { 'aria-hidden': 'true', style: { position: 'absolute', visibility: 'hidden', fontSize: 'var(--cue)', lineHeight: 'var(--lh-cue)' } }, 'X'));
      // the bar's own top padding is only its fade; the title above the timeline is the first thing a cue must clear
      const step = cueProbe.getBoundingClientRect().height, bar = ui.querySelector('.p-bottom > .p-head') || ui.querySelector('.p-bottom');
      const covered = bar ? video.getBoundingClientRect().bottom - bar.getBoundingClientRect().top : 0;
      if (step > 0 && covered > 0) n = -Math.max(3, Math.ceil(covered / step) + 1);
    }
    if (n === cueLine) return;
    cueLine = n;
    for (const c of [...subTrack.cues]) c.line = n;
    redrawCues();
  }
  // a cue on screen keeps its old place and look until it is drawn again
  function redrawCues() { if (subTrack && subTrack.mode === 'showing') { subTrack.mode = 'hidden'; subTrack.mode = 'showing'; } }
  const cueWatch = new MutationObserver(placeCues);
  cueWatch.observe(player, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', placeCues);
  onCleanup(() => { cueWatch.disconnect(); removeEventListener('resize', placeCues); });
  function parseVTT(text) {
    const out = [];
    const ts = s => { const p = s.trim().split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
    for (const block of text.replace(/\r/g, '').split(/\n\n+/)) {
      const lines = block.split('\n');
      const i = lines.findIndex(l => l.includes('-->'));
      if (i < 0) continue;
      const [a, b] = lines[i].split('-->');
      out.push({ start: ts(a), end: ts(b.trim().split(' ')[0]), text: lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '') });
    }
    return out;
  }
  function chooseInitialSubtitle() {
    if (typeof info.sub_idx === 'number') { // the server picked it (the title's choice, then the profile's)
      subIdx = info.streams.some(s => s.type === 'subtitle' && s.text_based && s.type_index === info.sub_idx) ? info.sub_idx : -1;
      return;
    }
    const langs = (profile.sub_langs || '').split(',').filter(Boolean);
    const subs = info.streams.filter(s => s.type === 'subtitle' && s.text_based);
    if (profile.sub_mode === 'off' || !subs.length) return;
    const audio = info.streams.find(s => s.type === 'audio' && s.type_index === audioIdx);
    const forced = subs.find(s => s.forced && langs.includes(s.lang));
    const audioForeign = !audio || !langs.length || audio.lang !== langs[0];
    if (profile.sub_mode === 'always' || audioForeign) {
      for (const l of langs) { const s = subs.find(x => x.lang === l && !x.forced); if (s) { subIdx = s.type_index; return; } }
    }
    if (forced) subIdx = forced.type_index;
  }

  // ---------------------------------------------------------------- popovers
  function openPop(build) {
    if (!pop.classList.contains('hidden') && pop._b === build) { pop.classList.add('hidden'); return; }
    pop._b = build; put(pop, build()); pop.classList.remove('hidden');
    pop.classList.toggle('at-top', build === buildWhy || build === buildMore); // opened from the top bar
    pop.querySelector('button')?.focus();
  }
  const opt = (label, on, fn) => h('button.opt' + (on ? '.on' : ''), { 'aria-pressed': on ? 'true' : 'false', onclick: () => { pop.classList.add('hidden'); fn(); } }, on ? icon('check') : h('span', { class: 'opt-gap' }), label);
  // a language picked in the player is kept for the film / series: the next episode starts with it too
  function keepLangs(v) {
    if (v.audio_lang === '' || v.sub_lang === '') return; // a track without a language says nothing to keep
    api('PUT', `/api/items/${id}/langs`, v, { quiet: true }).catch(() => {});
  }
  function buildTracks() {
    const langs = (profile.sub_langs || '').split(',').filter(Boolean), alangs = (profile.audio_langs || '').split(',').filter(Boolean);
    const audios = info.streams.filter(s => s.type === 'audio');
    const subs = info.streams.filter(s => s.type === 'subtitle');
    const visA = showAllLangs || !alangs.length ? audios : audios.filter(a => alangs.includes(a.lang) || a.type_index === audioIdx);
    const visS = showAllLangs || !langs.length ? subs : subs.filter(s => langs.includes(s.lang) || s.type_index === subIdx || s.type_index === burnIdx);
    const hiddenCount = (audios.length - visA.length) + (subs.length - visS.length);
    return [
      visA.length > 0 && h('h3', null, T.audioTrack), // a silent film has none
      ...visA.map(a => opt(`${langName(a.lang)} – ${a.codec}${a.channels ? ' ' + a.channels + 'ch' : ''}${a.title ? ' (' + a.title + ')' : ''}`, a.type_index === audioIdx, () => { audioIdx = a.type_index; keepLangs({ audio_lang: a.lang }); start(pos()); })),
      h('h3', null, T.subtitle),
      opt(T.subOff, subIdx < 0 && burnIdx == null, () => { subIdx = -1; keepLangs({ sub_lang: 'off' }); if (burnIdx != null) { burnIdx = null; start(pos()); } else applySubtitle(); }),
      ...visS.map(s => s.text_based
        ? opt(`${langName(s.lang)}${s.forced ? ` (${T.forced})` : ''}${s.external ? ' · ' + T.external : ''}`, s.type_index === subIdx, () => { subIdx = s.type_index; keepLangs({ sub_lang: s.lang }); if (burnIdx != null) { burnIdx = null; start(pos()); } else applySubtitle(); })
        : opt(`${langName(s.lang)} · ${T.burnIn} (${s.codec})`, s.type_index === burnIdx, () => { subIdx = -1; burnIdx = s.type_index; keepLangs({ sub_lang: s.lang }); applySubtitle(); start(pos()); })),
      h('button.opt', { onclick: () => { pop._b = null; put(pop, h('h3', null, T.subSearch), subSearchPanel(item, st => {
        info.streams.push(st); subIdx = st.type_index; subCache = null; applySubtitle(); pop.classList.add('hidden');
      })); pop.classList.remove('hidden'); } }, h('span', { class: 'opt-gap' }), T.subSearch + '…'),
      (hiddenCount > 0 || showAllLangs) && h('label.check', { class: 'mt3' }, h('input', { type: 'checkbox', checked: showAllLangs, onchange: e => { showAllLangs = e.target.checked; pop._b = null; openPop(buildTracks); } }), T.showAll),
      subIdx >= 0 && delayControl(),
      subIdx >= 0 && subLookControl(),
    ];
  }
  const fmtDelay = () => (subDelay > 0 ? '+' : subDelay < 0 ? '−' : '') + num(Math.abs(subDelay), 1) + ' s';
  function shiftSub(d) {
    subDelay = d === 0 ? 0 : Math.round((subDelay + d) * 10) / 10;
    applySubtitle();
    pop.querySelector('.sub-delay')?.replaceChildren(fmtDelay());
  }
  function delayControl() {
    return h('div', null, h('h3', null, T.subDelay + ' (G / H)'),
      h('div.row-gap', null, h('button.btn', { onclick: () => shiftSub(-0.5) }, '−' + num(0.5, 1)), h('b.sub-delay', { 'aria-live': 'polite' }, fmtDelay()),
        h('button.btn', { onclick: () => shiftSub(0.5) }, '+' + num(0.5, 1)), h('button.btn.ghost', { onclick: () => shiftSub(0) }, '0')));
  }
  // how text subtitles look; saved on the profile, so every screen follows (a kids or locked profile keeps it until the player closes)
  function subLookControl() {
    const row = (label, key, list) => {
      const group = h('div.seg.sub-look', { role: 'group', 'aria-label': label }, list.map(([v, l]) => h('button' + ((profile[key] || list[key === 'sub_size' ? 1 : 0][0]) === v ? '.on' : ''), {
        type: 'button', 'aria-pressed': String((profile[key] || list[key === 'sub_size' ? 1 : 0][0]) === v), onclick: e => {
          profile[key] = v;
          for (const b of group.children) { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
          paintSubLook(); placeCues(); redrawCues();
          if (!profile.is_kids && !state.me.profile_locked) api('PATCH', '/api/profiles/' + profile.id, { [key]: v }, { quiet: true }).catch(e2 => toast(e2.message || T.netErr, true));
        } }, l)));
      return [h('h3', null, label), group];
    };
    return h('div', null, row(T.subSize, 'sub_size', subSizes()), row(T.subBack, 'sub_back', subBacks()));
  }
  function buildQuality() {
    const q = [[0, T.qAuto], [8000, '8 Mbps'], [4000, '4 Mbps'], [2000, '2 Mbps'], [1000, '1 Mbps']];
    return [h('h3', null, T.quality), ...q.map(([v, l]) => opt(l, maxBitrate === v, () => { maxBitrate = v; force = v ? 'transcode' : ''; start(pos()); })),
      ...(party ? [] : [h('h3', null, T.speed + ' (< / >)'), ...SPEEDS.map(r => opt(num(r, r % 0.5 ? 2 : 1).replace(/[.,]0+$/, '') + '×', video.playbackRate === r, () => setSpeed(r)))])];
  }
  // the party keeps everyone at 1× (its sync nudges the rate), so speed is a solo feature
  function setSpeed(r) {
    if (party) return;
    video.defaultPlaybackRate = video.playbackRate = r; // the default survives a restarted stream
    toast(T.speed + ': ' + num(r, 2).replace(/[.,]?0+$/, '') + '×');
  }
  function stepSpeed(d) { const i = SPEEDS.indexOf(video.playbackRate); setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? 2 : i) + d))]); }
  function buildChapters() {
    const p = pos(), chs = info.chapters || [];
    const cur = chs.filter(c => c.start <= p).pop();
    return [h('h3', null, T.chapters), ...chs.map((c, i) => opt(`${fmtTime(c.start)}  ${c.title || T.chapters + ' ' + (i + 1)}`, c === cur, () => userSeek(c.start)))];
  }
  function togglePiP() {
    if (!pipBtn || casting) return;
    if (appPip) { if (!video.paused || video.currentTime > 0) APP.pip(); return; }
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    else video.requestPictureInPicture().catch(() => {});
  }
  function buildWhy() {
    const src = info.source || {};
    return [h('h3', null, T.whyTitle[mode] || mode),
      h('ul.why-list', null, (info.reasons || []).map(r => h('li', null, srv(r)))),
      info.encoder && h('p', { class: 'mt3' }, h('span.muted', null, T.encoder + ': '), srv(info.encoder_label) || info.encoder),
      info.bitrate && h('p.muted.small', null, T.target(num(info.bitrate / 1e6, 1), info.width)),
      h('p.muted.small', null, `${T.source}: ${(src.container || '').toUpperCase()} · ${src.video_codec || '?'} ${src.width}×${src.height} · ${src.audio_codec || '–'}${src.hdr ? ' · ' + src.hdr : ''}`),
      h('p.muted.small', null, `${T.browser}: ${caps.video.join(', ')} | ${caps.audio.join(', ')}`)];
  }
  function buildMore() {
    return [h('h3', null, item ? item.title : ''),
      opt(T.addToCollection, false, () => addToCollectionMenu(item, moreBtn)),
      opt(T.tags + '…', false, () => modal(T.tags, tagEditor(item), close => [h('button.btn', { onclick: close }, T.close)])),
      !partyCode && opt(T.startParty, false, async () => { const r = await POST('/api/party', { item_id: id }); exiting = true; await report(); go(`#/play/${id}?party=${r.code}&t=${Math.floor(pos())}`); }),
      state.me.user.is_admin && opt(T.markIntroStart + ` (${fmtTime(pos())})`, false, () => { markStart = pos(); toast(T.markIntroStart + ': ' + fmtTime(markStart)); }),
      state.me.user.is_admin && opt(T.markIntroEnd + ` (${fmtTime(pos())})`, false, () => {
        if (markStart == null || pos() <= markStart) return toast(T.markStartFirst, true);
        saveMark('intro', markStart, pos()); markStart = null;
      }),
      state.me.user.is_admin && opt(T.markCredits + ` (${fmtTime(pos())})`, false, () => saveMark('credits', pos(), duration || pos() + 60)),
      state.me.user.is_admin && segments.some(g => g.source === 'manual') && opt(T.clearIntro, false, async () => {
        await api('DELETE', `/api/items/${id}/segments/intro`); const f = await GET(`/api/items/${id}/segments`); segments = f.segments; toast(T.deleted);
      }),
    ];
  }
  ccBtn.onclick = () => info && openPop(buildTracks);
  gearBtn.onclick = () => info && openPop(buildQuality);
  whyBtn.onclick = () => info && openPop(buildWhy);
  moreBtn.onclick = () => item && openPop(buildMore);
  chapBtn.onclick = () => info && openPop(buildChapters);
  if (pipBtn) pipBtn.onclick = togglePiP;

  // ---------------------------------------------------------------- Chromecast
  // Connecting moves playback there from where it is (a fresh stream the receiver plays: H.264/AAC);
  // disconnecting brings it back here, paused, at the receiver's position.
  function paintCastState() {
    const paused = !castSt.playing;
    player.classList.toggle('paused', paused);
    put(playBtn, icon(paused ? 'play' : 'pause')); playBtn.setAttribute('aria-label', paused ? T.play : T.pause);
  }
  function castTick() {
    if (!casting || dead) return;
    const s = castApi.state();
    if (!s.connected) { castOff(); return; }
    castSt = s;
    put(castNote, icon('cast'), h('span', null, T.castingTo(s.device || 'Chromecast')));
    if (mid.firstChild !== castNote) put(mid, castNote);
    paintCastState();
    if (!dragging) paintTimeline();
    const now = Date.now();
    if (now - lastReport > 10000 && s.playing) { lastReport = now; report(); }
    checkUpNext();
    checkSkip();
    if (s.failed && !castEnded) { castEnded = true; toast(T.castFailed, true); }
    if (s.ended && !castEnded) {
      castEnded = true;
      report(true);
      if (nextItem && profile.autoplay_next) autoNext(); else if (!nextItem) exit();
    }
  }
  function castOn() {
    if (casting || dead || !castApi.connected()) return;
    const at = info ? pos() : resumeAt0;
    casting = true;
    castBtn.classList.add('on');
    video.pause(); APP?.keepAwake(false);
    if (ms) ms.playbackState = 'none'; // the Cast SDK shows its own notification meanwhile
    clearInterval(castPoll); castPoll = setInterval(castTick, 1000);
    if (info) start(at);
  }
  function castOff() {
    if (!casting) return;
    const at = pos();
    casting = false;
    clearInterval(castPoll); castPoll = null;
    castBtn.classList.remove('on');
    if (mid.firstChild === castNote) put(mid);
    if (dead) return;
    setupMediaSession(); if (ms) ms.playbackState = 'paused';
    start(at, { paused: true });
  }
  let resumeAt0 = 0;
  const onCast = e => { const ev = e.detail || {}; if (ev.event === 'connected') castOn(); else if (ev.event === 'disconnected') castOff(); };
  if (castBtn) {
    castBtn.onclick = () => castApi.pick();
    addEventListener('kinora-cast', onCast);
  }
  favBtn.onclick = async () => {
    if (!item) return;
    buzz('medium');
    const v = !item.user_data.favorite;
    await POST(`/api/items/${id}/favorite`, { favorite: v }); // on failure nothing changes
    item.user_data.favorite = v; favBtn.classList.toggle('on', v); put(favBtn, icon('heart', v));
  };

  // ---------------------------------------------------------------- timeline & controls
  function paintTimeline() {
    const d = duration || 1, p = pos();
    done.style.width = (p / d * 100) + '%';
    knob.style.left = (p / d * 100) + '%';
    const te = transcodedEnd();
    ready.style.left = (isHLS() ? offset / d * 100 : 0) + '%';
    ready.style.width = (Math.max(0, Math.min(d, te) - (isHLS() ? offset : 0)) / d * 100) + '%';
    timeEl.textContent = fmtTime(p);
    const left = Math.max(0, duration - p);
    remEl.textContent = !duration ? '' : showEnd
      ? new Date(Date.now() + left / (video.playbackRate || 1) * 1000).toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' })
      : '−' + fmtTime(left);
    timeline.setAttribute('aria-valuemax', Math.round(duration));
    timeline.setAttribute('aria-valuenow', Math.round(p));
    timeline.setAttribute('aria-valuetext', fmtTime(p));
  }
  function chapterMarks() {
    timeline.querySelectorAll('.chap').forEach(c => c.remove());
    if (!duration) return;
    for (const c of info.chapters || []) if (c.start > 1) timeline.append(h('div.chap', { title: c.title, style: { left: (c.start / duration * 100) + '%' } }));
  }
  // trickplay: the server makes a picture every few seconds, laid out on sheets; while they are being
  // made (a new item jumps the queue when it is opened) the manifest is asked for again a few times
  let tp = null, tpTries = 0, tpTimer = 0, tpHide = 0;
  async function loadTrickplay() {
    if (dead || tp || tpTries++ > 8) return;
    const r = await GET(`/api/items/${id}/trickplay`, { quiet: true, noRedirect: true }).catch(() => null);
    if (dead) return;
    if (r && r.ready && r.manifest && r.manifest.count > 0) {
      tp = r.manifest;
      tpPic.style.width = tp.width + 'px'; tpPic.style.height = tp.height + 'px';
      tpWrap.style.setProperty('--tp-w', tp.width); tpWrap.style.setProperty('--tp-h', tp.height);
      for (let n = 0; n < tp.sheets; n++) new Image().src = tpSheet(n); // warm the cache: dragging shows pictures at once
    } else if (r) tpTimer = setTimeout(loadTrickplay, 15000);
  }
  const tpSheet = n => `/api/items/${id}/trickplay/${n}.jpg?v=${encodeURIComponent(tp.sig || '')}`;
  function showPreview(t) {
    if (!tp || casting) return;
    const per = tp.cols * tp.rows, i = Math.max(0, Math.min(tp.count - 1, Math.round(t / tp.interval))), k = i % per;
    tpPic.style.backgroundImage = `url("${tpSheet(Math.floor(i / per))}")`;
    tpPic.style.backgroundPosition = `${-(k % tp.cols) * tp.width}px ${-Math.floor(k / tp.cols) * tp.height}px`;
    tpWrap.classList.remove('hidden'); hoverT.classList.add('with-tp');
    // kept inside the timeline at both ends, the time label rides on its lower edge
    const w = timeline.clientWidth, half = tpWrap.offsetWidth / 2, x = Math.max(half, Math.min(w - half, t / (duration || 1) * w));
    tpWrap.style.left = hoverT.style.left = x + 'px';
  }
  function hidePreview() { tpWrap.classList.add('hidden'); hoverT.classList.remove('with-tp'); }
  // a remote's or keyboard's ±10 s on the focused timeline shows the picture there for a moment
  function flashPreview(t) {
    if (!tp) return;
    hoverT.classList.remove('hidden'); hoverT.textContent = fmtTime(t); showPreview(t);
    clearTimeout(tpHide); tpHide = setTimeout(() => { hidePreview(); hoverT.classList.add('hidden'); }, 1500);
  }
  onCleanup(() => { clearTimeout(tpTimer); clearTimeout(tpHide); });
  const tAt = e => { const r = timeline.getBoundingClientRect(); return Math.max(0, Math.min(1, ((e.clientX ?? e.touches?.[0]?.clientX) - r.left) / r.width)) * duration; };
  timeline.addEventListener('pointerdown', e => { dragging = true; timeline.setPointerCapture(e.pointerId); if (e.pointerType !== 'mouse') { hoverT.classList.remove('hidden'); showPreview(tAt(e)); } });
  timeline.addEventListener('pointermove', e => {
    const t = tAt(e);
    if (e.pointerType !== 'mouse' && !dragging) return; // a finger only previews while it drags
    hoverT.classList.remove('hidden'); hoverT.style.left = (t / (duration || 1) * 100) + '%';
    const ch = (info?.chapters || []).filter(c => c.start <= t).pop();
    hoverT.textContent = fmtTime(t) + (ch && ch.title ? ' · ' + ch.title : '');
    showPreview(t);
    if (dragging) { done.style.width = knob.style.left = (t / (duration || 1) * 100) + '%'; }
  });
  timeline.addEventListener('pointerleave', () => { if (!dragging) { hoverT.classList.add('hidden'); hidePreview(); } });
  timeline.addEventListener('pointerup', e => { if (dragging) { dragging = false; userSeek(tAt(e)); } if (e.pointerType !== 'mouse') { hoverT.classList.add('hidden'); hidePreview(); } });
  timeline.addEventListener('pointercancel', () => { dragging = false; hoverT.classList.add('hidden'); hidePreview(); });
  timeline.addEventListener('keydown', e => {
    const d = e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0;
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const to = Math.max(0, Math.min(duration || 0, pos() + d));
    seekBy(d); flashPreview(to);
  });
  playBtn.onclick = togglePlay;
  // touch: a tap shows or hides the controls (play/pause is the big button); a mouse click toggles playback
  video.addEventListener('click', e => {
    if (e.pointerType !== 'touch') return togglePlay();
    if (!idleAtDown && !video.paused && pop.classList.contains('hidden')) { clearTimeout(idleT); player.classList.add('idle'); }
  });
  video.addEventListener('dblclick', toggleFS);
  const setVol = v => { // slider, keys and wheel: an audible level unmutes and is remembered, 0 mutes and keeps the level
    v = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
    if (v > 0) { lastVol = v; video.volume = v; video.muted = false; try { localStorage.setItem('kinora-vol', v); } catch { /* private mode */ } }
    else video.muted = true;
    paintVol();
  };
  const toggleMute = () => {
    if (video.muted || video.volume === 0) { video.volume = lastVol; video.muted = false; } else video.muted = true;
    paintVol();
  };
  const curVol = () => video.muted ? 0 : video.volume;
  const paintVol = () => {
    const muted = video.muted || video.volume === 0;
    put(volBtn, icon(muted ? 'mute' : 'vol')); volBtn.setAttribute('aria-label', muted ? T.unmute : T.mute);
    if (+vol.value !== curVol()) vol.value = curVol();
    vol.style.setProperty('--v', curVol() * 100 + '%'); // the filled part of the slider track
  };
  vol.oninput = () => setVol(+vol.value);
  volBtn.onclick = toggleMute;
  // the slider opens on hover; it stays open while it is dragged, even when the pointer leaves the control
  // a drag that ends at 0 mutes; unmuting then returns to the level the drag started from, not the last step before 0
  vol.addEventListener('pointerdown', () => {
    vol.parentElement.classList.add('drag');
    const from = curVol() || lastVol;
    const end = () => {
      vol.parentElement?.classList.remove('drag'); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      if (video.muted && from > 0) { lastVol = video.volume = from; try { localStorage.setItem('kinora-vol', from); } catch { /* private mode */ } }
    };
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  let peekT; // keys open the slider for a moment, so the new level is visible
  const peekVol = () => { const w = vol.parentElement; if (!w) return; w.classList.add('peek'); clearTimeout(peekT); peekT = setTimeout(() => w.classList.remove('peek'), 1200); };
  // the wheel over the volume control: a mouse notch is 5 %, a trackpad's many small deltas add up to the same pace
  let wheelAcc = 0;
  vol.parentElement?.addEventListener('wheel', e => {
    e.preventDefault();
    wheelAcc -= e.deltaY * (e.deltaMode === 1 ? 33 : 1);
    const n = Math.trunc(wheelAcc / 50);
    if (n) { wheelAcc -= n * 50; setVol(curVol() + n * 0.025); }
  }, { passive: false });
  fsBtn.onclick = toggleFS;
  function toggleFS() { if (document.fullscreenElement) document.exitFullscreen(); else player.requestFullscreen?.().catch(() => {}); }
  video.addEventListener('play', () => { APP?.keepAwake(true); player.classList.remove('paused'); put(playBtn, icon('pause')); playBtn.setAttribute('aria-label', T.pause); if (ms && !casting) ms.playbackState = 'playing'; });
  video.addEventListener('pause', () => { APP?.keepAwake(false); player.classList.add('paused'); wake(); /* paused: show the controls again */ put(playBtn, icon('play')); playBtn.setAttribute('aria-label', T.play); if (ms && !casting) ms.playbackState = 'paused'; report(); });
  const ms = navigator.mediaSession;
  const msAction = (a, f) => { try { ms.setActionHandler(a, f); } catch { /* action not supported here */ } };
  let lastPosState = 0;
  function setupMediaSession() {
    if (!ms || !window.MediaMetadata) return;
    const art = imgURL(item, item.kind === 'episode' ? 'thumb' : item.has_poster === false ? 'backdrop' : 'poster');
    ms.metadata = new MediaMetadata({ title: item.title, album: (state.status && state.status.server_name) || T.appName,
      artist: item.kind === 'episode' ? `${item.series_title} · ${T.ep(item.season_num, item.episode_num)}` : String(item.year || ''),
      artwork: [{ src: new URL(art, location.href).href, type: 'image/jpeg' }] });
    msAction('play', () => { if (video.paused) togglePlay(); });
    msAction('pause', () => { if (!video.paused) togglePlay(); });
    msAction('seekbackward', d => seekBy(-((d && d.seekOffset) || 10)));
    msAction('seekforward', d => seekBy((d && d.seekOffset) || 10));
    msAction('seekto', d => { if (d && d.seekTime != null) userSeek(d.seekTime); });
    msAction('nexttrack', nextItem ? () => playNext() : null);
  }
  function paintPositionState() {
    if (!ms || !ms.setPositionState || !duration || Date.now() - lastPosState < 1000) return;
    lastPosState = Date.now();
    try { ms.setPositionState({ duration, position: Math.min(duration, Math.max(0, pos())), playbackRate: video.playbackRate || 1 }); } catch { /* ignore */ }
  }
  // a stall that lasts while the playlist still has more to load: kick hls.js (buffering resumed, loading restarted here)
  let stallT = null;
  const unstall = () => { clearTimeout(stallT); stallT = null; };
  // out of data in the middle of playing: a seek or the first loading is not a stall
  let stalls = 0, stallMark = null, playedOnce = false, seekedAt = 0;
  video.addEventListener('seeking', () => { seekedAt = Date.now(); clearTimeout(stallMark); });
  video.addEventListener('waiting', () => {
    clearTimeout(stallMark);
    if (playedOnce && !video.seeking && Date.now() - seekedAt > 3000) stallMark = setTimeout(() => { if (!video.paused && !dead) stalls++; }, 700);
    put(mid, spinner); party?.buffering(true);
    unstall();
    if (!hls) return;
    const h0 = hls;
    stallT = setTimeout(() => {
      if (h0 !== hls || video.paused || video.readyState >= 3 || dead) return;
      console.warn('kinora: playback stalled, restarting loading at', video.currentTime);
      if (hls.resumeBuffering) hls.resumeBuffering();
      hls.startLoad(video.currentTime);
    }, 4000);
  });
  video.addEventListener('playing', () => { playedOnce = true; clearTimeout(stallMark); unstall(); if (mid.firstChild === spinner) put(mid); party?.buffering(false); });
  video.addEventListener('canplay', () => { if (mid.firstChild === spinner && !video.paused) put(mid); party?.buffering(false); });
  video.addEventListener('loadeddata', () => { if (video.paused && mid.firstChild === spinner) put(mid); });
  video.addEventListener('timeupdate', () => {
    if (!dragging) paintTimeline();
    paintPositionState();
    const now = Date.now();
    if (now - lastReport > 10000 && !video.paused) { lastReport = now; report(); }
    checkUpNext();
    checkSkip();
  });
  video.addEventListener('ended', () => {
    if (dead) return;
    if (isHLS() && transcodedEnd() < duration - 2) return; // HLS still producing
    report(true);
    if (nextItem && profile.autoplay_next && !party) autoNext(); else if (!nextItem && !party) exit();
  });
  video.addEventListener('error', () => { if (!dead && mode === 'direct' && video.error && video.getAttribute('src')) { force = 'remux'; start(pos()); } });

  // idle hide
  let idleT, idleAtDown = false;
  // the controls stay while the mouse rests on them or a slider is being dragged; they go 3 s after the last move elsewhere
  const canHover = matchMedia('(hover: hover)').matches; // a finger leaves :hover behind on the last tapped control
  const busy = () => video.paused || !pop.classList.contains('hidden') || dragging || ui.querySelector('.p-vol.drag') || (canHover && ui.querySelector('.p-top .p-btn:hover, .p-line:hover, .p-bar button:hover, .p-vol:hover'));
  const wake = () => { player.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(function hide() { if (busy()) { if (!video.paused && pop.classList.contains('hidden')) idleT = setTimeout(hide, 1000); return; } player.classList.add('idle'); }, 3000); };
  stage.addEventListener('mousemove', wake); stage.addEventListener('touchstart', wake, { passive: true });
  // a click with no move first would open a menu over hidden controls; remember whether they were hidden for the tap above
  stage.addEventListener('pointerdown', () => { idleAtDown = player.classList.contains('idle'); wake(); }, true);
  wake();

  // keyboard
  const keys = e => {
    if (e.target.matches('input, textarea, select')) return;
    if (document.querySelector('.modal-back')) return;
    const wasIdle = player.classList.contains('idle');
    wake();
    if (TV && tvKeys(e, wasIdle)) return;
    switch (e.key) {
      case ' ': case 'k': if (asking && e.key === ' ' && upnext.contains(e.target)) break; e.preventDefault(); togglePlay(); break;
      case 'ArrowLeft': if (e.target !== timeline) { e.preventDefault(); seekBy(-10); } break;
      case 'ArrowRight': if (e.target !== timeline) { e.preventDefault(); seekBy(10); } break;
      case 'ArrowUp': e.preventDefault(); setVol(curVol() + 0.05); peekVol(); break;
      case 'ArrowDown': e.preventDefault(); setVol(curVol() - 0.05); peekVol(); break;
      case 'p': case 'P': togglePiP(); break;
      case 'g': case 'G': if (subIdx >= 0) { shiftSub(-0.1); toast(T.subDelay + ': ' + fmtDelay()); } break;
      case 'h': case 'H': if (subIdx >= 0) { shiftSub(0.1); toast(T.subDelay + ': ' + fmtDelay()); } break;
      case '<': stepSpeed(-1); break;
      case '>': stepSpeed(1); break;
      case 'f': case 'F': toggleFS(); break;
      case 'm': case 'M': toggleMute(); break;
      case 'c': case 'C': if (info) openPop(buildTracks); break;
      case 'n': case 'N': if (nextItem) playNext(); break;
      case 'Escape': if (!pop.classList.contains('hidden')) pop.classList.add('hidden'); else if (!document.fullscreenElement) exit(); break;
    }
  };
  document.addEventListener('keydown', keys);
  // TV remote: with the controls hidden left/right seek, OK plays/pauses and up/down bring the controls up;
  // once they are on screen the arrows move between them (spatialNav) and OK presses the lit one.
  function tvKeys(e, wasIdle) {
    if (e.defaultPrevented) return true; // spatialNav already moved the focus
    const a = document.activeElement;
    if (asking && upnext.contains(a) && e.key === 'Enter') return true; // the question's own buttons, also over hidden controls
    const onCtl = !wasIdle && a && a !== video && a !== timeline && a !== document.body && player.contains(a) && a.offsetParent !== null;
    switch (e.key) {
      case 'ArrowUp': case 'ArrowDown':
        e.preventDefault();
        if (!onCtl && !(a === timeline && !wasIdle)) (pop.classList.contains('hidden') ? playBtn : pop.querySelector('button') || playBtn).focus();
        return true;
      case 'ArrowLeft': case 'ArrowRight':
        return onCtl;
      case 'Enter':
        if (onCtl) return true;
        e.preventDefault(); togglePlay();
        return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- progress & next episode
  // the admin's playback page shows the last four: did it stall, how much is loaded ahead
  const bufferedAhead = () => {
    const b = video.buffered, at = video.currentTime;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= at + .5 && b.end(i) >= at) return Math.max(0, b.end(i) - at);
    return 0;
  };
  async function report(ended, closed) {
    if (!item || (!ended && pos() < 1)) return;
    const body = { position: pos(), ended: !!ended, closed: !!closed, paused: isPaused() };
    if (!casting) { body.stalls = stalls; body.buffered = Math.round(bufferedAhead()); }
    let r = null;
    try { r = await POST(`/api/items/${id}/progress`, body, { keepalive: true, quiet: true }); } catch { /* offline */ }
    if (r && r.stopped && !exiting && !dead) { toast(T.playStopped, true); exit(); }
  }
  // ---------------------------------------------------------------- skip intro / recap / credits
  function currentSeg() {
    const p = pos();
    return segments.find(g => g.type !== 'preview' && p >= g.start && p < g.end - 1) || null;
  }
  function checkSkip() {
    const mode = profile.skip_intro || 'manual';
    let g = mode === 'off' ? null : currentSeg();
    if (g && g.type === 'credits' && nextItem) g = null; // the next-episode card takes over
    if (g && mode === 'auto' && !skipped.has(g.type + g.start) && !party) {
      skipped.add(g.type + g.start);
      toast(T.skippedIntro);
      userSeek(g.end);
      return;
    }
    if (g === shownSeg) return;
    shownSeg = g;
    skipBtn.classList.toggle('hidden', !g);
    if (g) skipBtn.textContent = g.type === 'credits' ? T.skipCredits : g.type === 'recap' ? T.skipRecap : T.skipIntro;
  }
  function doSkip() {
    const g = currentSeg();
    if (!g) return;
    buzz('heavy');
    skipped.add(g.type + g.start);
    skipBtn.classList.add('hidden'); shownSeg = null;
    if (party) party.send({ t: 'skip', pos: g.end, kind: g.type }); // everyone in the party jumps
    seekTo(g.end);
  }
  async function saveMark(type, start, end) {
    const r = await api('PUT', `/api/items/${id}/segments/${type}`, { start, end });
    toast(T.markSaved);
    const fresh = await GET(`/api/items/${id}/segments`).catch(() => null);
    if (fresh) segments = fresh.segments;
    if (r.can_propagate && await confirmBox(T.propagateAsk, T.apply)) {
      const p = await POST(`/api/items/${id}/segments/${type}/propagate`, {});
      toast(T.propagated(p.updated));
    }
  }

  function checkUpNext() {
    if (!nextItem || nextShown || !duration) return;
    // as in the apps: 30 s before the end, but never earlier than 85 % in (a short episode would show it at once)
    const at = credits ?? Math.max(duration - 30, duration * 0.85);
    if (pos() >= at) showUpNext();
  }
  // the next episode by itself, unless it is time to ask first
  function autoNext() {
    if (autoRun.n >= STILL_AFTER) return askStill();
    if (!nextItem) return;
    autoRun.n++; autoRun.next = nextItem.id;
    playNext();
  }
  function askStill() {
    if (asking) return;
    asking = nextShown = true;
    clearInterval(nextTimer);
    const yes = h('button.btn.primary', { onclick: () => { awake(); playNext(); } }, icon('play'), T.stillYes);
    put(upnext, artImg(nextItem, 'thumb', nextItem.title), h('div.b', { role: 'group', 'aria-label': T.stillAsk },
      h('div.muted.small', null, T.nextEp + ' · ' + T.ep(nextItem.season_num, nextItem.episode_num)), h('b', null, T.stillAsk),
      h('div', { class: 'mt2 mb3' }, nextItem.title),
      h('div.row-gap', null, yes, h('button.btn', { onclick: () => exit() }, T.stillNo))));
    upnext.classList.remove('hidden');
    yes.focus(); // OK on a remote answers it
  }
  function showUpNext() {
    if (profile.autoplay_next && !party && autoRun.n >= STILL_AFTER) return askStill();
    nextShown = true;
    let n = 10;
    const count = h('span.count', null, T.nextIn(n));
    put(upnext, artImg(nextItem, 'thumb', nextItem.title), h('div.b', null,
      h('div.muted.small', null, T.nextEp + ' · ' + T.ep(nextItem.season_num, nextItem.episode_num)), h('b', null, nextItem.title),
      h('div', { class: 'mt2 mb3' }, profile.autoplay_next && !party ? count : null),
      h('div.row-gap', null, h('button.btn.primary', { onclick: playNext }, icon('play'), T.playNow), h('button.btn', { onclick: clearUpNext }, T.dismiss))));
    upnext.classList.remove('hidden');
    // paused at the credits, the countdown waits too: a pause is not a yes to the next episode
    if (profile.autoplay_next && !party) nextTimer = setInterval(() => { if (isPaused()) return; n--; count.textContent = T.nextIn(n); if (n <= 0) autoNext(); }, 1000);
  }
  function clearUpNext() { clearInterval(nextTimer); asking = false; upnext.classList.add('hidden'); }
  async function playNext() {
    clearUpNext();
    if (!nextItem) return;
    buzz('heavy');
    await report(true);
    if (party) party.send({ t: 'item', item_id: nextItem.id, pos: 0 });
    exiting = true;
    go(`#/play/${nextItem.id}` + (partyCode ? `?party=${partyCode}` : ''));
  }

  async function exit() {
    if (exiting) return;
    exiting = true;
    await report(false, true);
    if (partyCode) { location.replace('#/home'); return; } // leaving a party lands on home, and back does not rejoin
    if (history.length > 1) history.back(); else go('#/item/' + id);
  }

  onCleanup(() => {
    dead = true;
    APP?.keepAwake(false);
    document.removeEventListener('keydown', keys);
    clearUpNext(); clearTimeout(idleT);
    clearTimeout(stallMark);
    if (!exiting) report(false, true);
    if (castBtn) removeEventListener('kinora-cast', onCast);
    if (casting) { castApi.cmd('stop'); clearInterval(castPoll); casting = false; }
    APP?.refresh?.(); // the app's widgets and Android TV's Play next row show where this was left
    if (hls) hls.destroy();
    video.pause(); video.removeAttribute('src'); video.load();
    if (session) fetch('/api/hls/' + session, { method: 'DELETE', credentials: 'same-origin', keepalive: true }).catch(() => {});
    if (party) party.close();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
    if (ms) { ms.metadata = null; ms.playbackState = 'none'; for (const a of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'nexttrack']) msAction(a, null); }
  });

  // ---------------------------------------------------------------- go
  let detail;
  try { detail = await GET('/api/items/' + id, { quiet: true }); }
  catch (e) {
    if (!dead) put(mid, h('div.p-error', { role: 'alert' }, h('h2', null, e.status === 404 ? T.notFoundTitle : T.playErr), h('p', null, e.status === 404 ? T.notFoundLede : e.message),
      h('div.row-gap', null, h('button.btn.primary', { onclick: () => go('#/home') }, T.backHome))));
    return;
  }
  item = detail.item;
  if (versionKey(item)) versionPick[versionKey(item)] = item.id; // back on the detail page, show the version just played
  nextItem = detail.next || null;
  nextBtn.classList.toggle('hidden', !nextItem);
  nextBtn.onclick = playNext;
  put(favBtn, icon('heart', item.user_data.favorite)); favBtn.classList.toggle('on', item.user_data.favorite);
  titleEl.textContent = item.kind === 'episode' ? item.series_title : item.title;
  subEl.textContent = item.kind === 'episode' ? `${T.ep(item.season_num, item.episode_num)} · ${item.title}` : [item.year, item.content_rating].filter(Boolean).join(' · ');
  document.title = item.title + ' – ' + T.appName;
  const resumeAt = q.has('t') ? +q.get('t') : (item.user_data.position || 0);
  if (partyCode) party = partyClient(partyCode, player, stage, { video, pos, seekTo, getItemId: () => id, leave: () => exit(),
    onItem: nid => { exiting = true; location.replace(`#/play/${nid}?party=${partyCode}`); } });
  setupMediaSession();
  resumeAt0 = partyCode ? 0 : resumeAt;
  if (castApi && castApi.connected()) castOn(); // already casting: the next title goes there too
  await start(partyCode ? 0 : resumeAt, { paused: !!partyCode });
  if (info) {
    chooseInitialSubtitle(); applySubtitle(); chapterMarks();
    chapBtn.classList.toggle('hidden', (info.chapters || []).length < 2);
    if (mode === 'transcode') toast(`${T.whyTitle[mode]}: ${srv((info.reasons || [])[0]) || ''} – ${T.whyDetails}`);
  }
}

// ===================================================================== watch party client
function partyClient(code, player, stage, p) {
  const panel = h('aside.party', { 'aria-label': T.party });
  const membersEl = h('div.members');
  const chat = h('div.chat', { 'aria-live': 'polite' });
  const status = h('div.status');
  const everyone = h('input', { type: 'checkbox' });
  const msg = h('input', { type: 'text', maxlength: 500, placeholder: T.partyChatPh, 'aria-label': T.partyChatPh });
  const link = location.origin + '/party/' + code; // a path, so chat apps can show a preview (the server sends the browser on to #/party/)
  const reacts = h('div.reacts');
  panel.append(
    h('button.btn.danger.party-leave', { onclick: () => p.leave() }, icon('back'), T.partyLeave),
    h('header', null, h('div.row-gap', { class: 'spread' }, h('div', null, h('div.code', { 'aria-label': T.party + ' ' + code }, code)),
      h('button.btn', { onclick: () => modal(T.partyLink, h('div', null, qrImg(link), h('p.mono', { class: 'mt3 break-all' }, link)), close => [APP?.share && h('button.btn', { onclick: () => APP.share(T.partyLink, link) }, icon('share'), T.share), h('button.btn', { onclick: () => copyText(link) }, T.copy), h('button.btn.primary', { onclick: close }, T.close)]) }, T.partyLink)),
      h('label.check.hidden', { class: 'mt3 mb0' }, everyone, T.partyEveryone), status),
    membersEl, chat, reacts,
    h('form', { onsubmit: e => { e.preventDefault(); if (msg.value.trim()) { send({ t: 'chat', text: msg.value }); msg.value = ''; } } }, msg, h('button.btn', { type: 'submit' }, T.partySend)));
  player.append(panel);

  let ws, myId = 0, offset = 0, bestRtt = Infinity, last = null, closed = false, retry = 0, pingT, syncT, applying = 0, bufState = false, lastSeq = 0;
  const serverNow = () => Date.now() + offset;
  const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  everyone.onchange = () => send({ t: 'everyone', v: everyone.checked });

  function line(el) { chat.append(el); chat.scrollTop = chat.scrollHeight; }
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/api/party/${code}/ws`);
    ws.onopen = () => { retry = 0; status.textContent = ''; ping(); };
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      switch (m.t) {
        case 'hello': myId = m.id; put(reacts, ...m.reactions.map(e => h('button', { 'aria-label': e, onclick: () => send({ t: 'react', emoji: e }) }, e))); break;
        case 'pong': {
          const now = Date.now(), rtt = now - m.c;
          if (rtt <= bestRtt * 1.5 || rtt < 60) { bestRtt = Math.min(bestRtt, rtt); offset = m.s - (m.c + rtt / 2); }
          break;
        }
        case 'state': onState(m); break;
        case 'chat': line(h('div', null, h('b', { style: { color: m.color } }, m.name + ': '), m.text)); break;
        case 'sys': line(h('div.sys', null, srv(m.text))); break;
        case 'react': {
          const f = h('div.float-react', { style: { left: (10 + Math.random() * 70) + '%' } }, m.emoji);
          stage.append(f); setTimeout(() => f.remove(), 2700); break;
        }
      }
    };
    ws.onclose = ev => {
      if (closed) return;
      if (ev.code === 1006 && retry > 4) { status.textContent = T.partyNotFound; return; }
      status.textContent = T.partyLost;
      setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
    };
  }
  function ping() { send({ t: 'ping', c: Date.now() }); }
  pingT = setInterval(ping, 5000);

  function onState(st) {
    last = st; lastSeq = st.seq;
    if (st.item_id !== p.getItemId()) { p.onItem(st.item_id); return; }
    const me = st.members.find(x => x.id === myId);
    everyone.closest('label').classList.toggle('hidden', !(me && me.host));
    everyone.checked = st.everyone;
    put(membersEl, h('div.muted.small', null, T.partyMembers), ...st.members.map(x => h('div.member', null, h('span.dot', { style: { background: x.color } }), x.name, x.host && h('span.muted.small', null, '· ' + T.host), x.buffering && h('span.small', { style: { color: 'var(--amber)' } }, '· ' + T.buffering))));
    status.textContent = st.waiting.length && st.intended ? T.partyWaiting(st.waiting) : '';
    sync(true);
  }
  // drift > 1.5 s → hard seek; 0.15–1.5 s → nudge playbackRate; otherwise 1.0
  function sync(fromState) {
    if (!last) return;
    const v = p.video;
    const target = last.pos + (last.playing ? (serverNow() - last.at) / 1000 : 0);
    if (last.playing && v.paused) { applying++; v.play().catch(() => {}).finally(() => setTimeout(() => applying--, 50)); }
    if (!last.playing && !v.paused) { applying++; v.pause(); setTimeout(() => applying--, 50); }
    const drift = target - p.pos();
    if (Math.abs(drift) > 1.5 && (fromState || last.playing)) { applying++; p.seekTo(target).finally(() => setTimeout(() => applying--, 50)); v.playbackRate = 1; }
    else if (last.playing && Math.abs(drift) > 0.15) v.playbackRate = drift > 0 ? 1.05 : 0.95;
    else v.playbackRate = 1;
  }
  syncT = setInterval(() => sync(false), 1000);
  connect();
  return {
    send: m => { if (applying) return; send(m); },
    buffering: v => { if (v !== bufState) { bufState = v; send({ t: 'buffering', v }); } },
    close: () => { closed = true; clearInterval(pingT); clearInterval(syncT); try { ws.close(); } catch { /* ignore */ } panel.remove(); },
  };
}

// ===================================================================== admin
// Six pages: what goes on now, the library, the people, the acquisition, the playbacks, the settings.
// Rarer lists and forms open under them ("#/admin/people/devices"). Every change saves at once and the
// message bar at the bottom offers to undo it; what cannot be undone asks first.
const ADMIN_PAGES = () => [['dash', T.aDash], ['library', T.aGroupLibrary], ['people', T.adPeople], ['acquire', T.aGroupAcquire], ['playback', T.adPlayback], ['settings', T.aSettings]];
// the addresses of the earlier fifteen pages: bookmarks, the wizard, hints elsewhere and the apps still use them
const ADMIN_OLD = { libraries: 'library', metadata: 'library/data', transcode: 'playback/encoder', users: 'people', invites: 'people/invites', devices: 'people/devices',
  reports: 'people/reports', requests: 'acquire/requests', acqrequests: 'acquire/requests', acqqueue: 'acquire/queue', acqsettings: 'acquire/sources',
  connect: 'settings/connect', languages: 'settings/languages', import: 'settings/import' };
let aLevel = 'h1'; // the heading of aHead: h2 where an older page is shown inside the settings page

async function viewAdmin(tab, sub) {
  if (!state.me.user.is_admin) return go('#/home');
  if (ADMIN_OLD[tab]) {
    history.replaceState(history.state, '', '#/admin/' + ADMIN_OLD[tab]);
    [tab, sub] = ADMIN_OLD[tab].split('/');
  }
  const pages = ADMIN_PAGES(), label = Object.fromEntries(pages);
  const fn = { dash: adminDash, library: adminLibs, people: adminPeople, acquire: adminAcquire, playback: adminPlayback, settings: adminSettings }[tab];
  if (!fn) return go('#/admin/dash');
  const inner = { people: { invites: adminInvites, devices: adminDevices, reports: adminReports }, acquire: { requests: adminAcqRequests, queue: adminAcqQueue, sources: adminAcqSettings } }[tab];
  const page = inner && inner[sub];
  state.adminPage = tab;
  document.title = label[tab] + ' – ' + T.appName;
  aArts.clear();
  const main = shell('admin');
  const body = h('div.a-body', { 'aria-busy': 'true' }, aSkeleton());
  aLevel = 'h1';
  main.append(h('div.admin', null,
    page && h('a.a-back', { href: '#/admin/' + tab }, icon('back'), label[tab]), body,
    h('div.a-msg', { role: 'status' })));
  try {
    if (page) await page(body); else await fn(body, sub);
  } catch (e) {
    if (e.status === 401 || e.status === 428) return;
    put(body, aHead(label[tab]), h('div.a-error', { role: 'alert' }, h('p', null, T.aLoadFailed), e.message && h('p.muted.small', null, e.message), h('button.btn', { onclick: () => route() }, T.retry)));
  } finally { body.removeAttribute('aria-busy'); }
}

// The top line of the admin: its pages in place of the libraries, and the way back in place of the search.
const adminTopNav = () => h('nav.nav', { 'aria-label': T.admin }, ADMIN_PAGES().map(([k, l]) => h('a' + (k === state.adminPage ? '.on' : ''), { href: '#/admin/' + k, 'aria-current': k === state.adminPage && 'page' }, l)));

// The message bar: what has just been saved, with a way back when there is one.
let aMsgT = null;
function aSaid(text, undo) {
  const box = $('.a-msg');
  clearTimeout(aMsgT);
  if (!box) return toast(text); // the page was left meanwhile
  const clear = () => { clearTimeout(aMsgT); put(box); };
  put(box, h('div.a-msg-in', null, h('span', null, text),
    undo ? h('button.btn', { type: 'button', onclick: async e => { e.currentTarget.disabled = true; clear(); try { await undo(); aSaid(T.adUndone); } catch { /* api() showed why */ } } }, T.adUndo)
      : h('button.btn.ghost', { type: 'button', onclick: clear }, T.adOk)));
  aMsgT = setTimeout(clear, undo ? 20000 : 6000);
}

// Saves settings at once. after(values) runs with the stored values, also after an undo.
async function aSave(patch, text, after, opts) {
  const r = await api('PATCH', '/api/admin/settings', patch, opts);
  if (after) after(r.values);
  if (r.undo) aSaid(text, async () => { const b = await POST('/api/admin/settings/undo/' + r.undo); if (after) after(b.values); });
  return r;
}

// A part of a page that follows live data: repainted only when its data changed, and the keyboard
// (or the remote) stays on the button it was on.
function aPart(tag, render) {
  const el = h(tag);
  let last;
  return { el, show(data) {
    const now = JSON.stringify(data);
    if (now === last) return;
    last = now;
    const f = document.activeElement, key = f && el.contains(f) ? f.getAttribute('data-k') : null;
    put(el, render(data));
    if (key) { const again = [...el.querySelectorAll('[data-k]')].find(x => x.getAttribute('data-k') === key); if (again) again.focus({ preventScroll: true }); }
  }, again() { last = undefined; } };
}

// Polls while the page is open; a blip (restart, Wi-Fi) only delays the next answer.
async function aPoll(every, load, paint) {
  let t = null, dead = false, turn = 0;
  onCleanup(() => { dead = true; clearTimeout(t); });
  const run = async first => {
    clearTimeout(t);
    const my = ++turn;
    let d;
    try { d = await load(first); } catch (e) { if (first) throw e; }
    if (dead || my !== turn) return;
    if (d) paint(d);
    t = setTimeout(run, every);
  };
  await run(true);
  return () => run(false);
}

// ------------------------------------------------------------------ pieces of the admin pages
const aH2 = (title, side) => h('div.a-h2', null, h('h2', null, title), side);
// a picture of a title; without one its name stands in the frame
// (slot: a live list paints it again and again, so the loaded picture is kept and only moved)
const aArts = new Map();
function aArt(it, wide = true, slot = '') {
  const key = slot && slot + it.id;
  if (key && aArts.has(key)) return aArts.get(key);
  const box = h('div.a-art' + (wide ? '.wide' : ''));
  const plate = h('div.a-plate', null, it.series_title || it.title);
  const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', src: imgURL(it, !wide ? 'poster' : it.kind === 'episode' ? 'thumb' : 'backdrop') });
  img.addEventListener('error', () => {
    if (it.kind === 'episode' && it.series_id && !img.dataset.again) { img.dataset.again = '1'; img.src = `/api/images/${it.series_id}/backdrop`; }
    else img.replaceWith(plate);
  });
  box.append(img);
  if (key) aArts.set(key, box);
  return box;
}
const aTitle = it => it.kind === 'episode' && it.series_title ? it.series_title + (it.season_num != null && it.episode_num != null ? ', ' + T.ep(it.season_num, it.episode_num) : '') : it.title;
// name, value, bar, a line of detail; hot = close to its limit
function aMeter(name, val, pct, sub, hot) {
  const p = Math.max(0, Math.min(100, pct || 0));
  return h('div.a-meter' + (hot ? '.hot' : ''), null, h('div.a-meter-h', null, h('span', null, name), h('b', null, val)),
    h('div.bar', { role: 'progressbar', 'aria-label': name, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(p) }, h('i', { style: { width: p + '%' } })),
    sub && h('span.a-sub', null, sub));
}
const aHealth = (kind, text) => h('span.a-health.' + kind, null, text);
const aWhen = ts => {
  const d = new Date(ts * 1000), time = d.toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts * 1000).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? T.adToday(time) : days === 1 ? T.adYesterday(time) : d.toLocaleDateString(T.locale, { month: 'short', day: 'numeric' }) + ' ' + time;
};
const aMbit = bytesPerSec => { const m = bytesPerSec * 8 / 1e6; return T.adMbit(num(m, m > 0 && m < 10 ? 1 : 0)); };
const aBits = bps => T.adMbit(num(bps / 1e6, bps < 1e7 ? 1 : 0));

// one switch row; flip(on) saves. It goes back by itself when the save fails.
function aSwitch(label, sub, on, flip, locked) {
  const el = h('input.switch', { type: 'checkbox', role: 'switch', checked: on, disabled: !!locked, onchange: async () => {
    el.disabled = true;
    try { await flip(el.checked); } catch { el.checked = !el.checked; } finally { el.disabled = !!locked; }
  } });
  return h('label.a-switch', null, h('span', null, h('b', null, label), sub && h('span.a-sub', null, sub), locked && h('span.a-sub', null, T.envLocked(locked))), el);
}
function aToggle(s, key, label, sub, after) {
  const row = aSwitch(label, sub, s.values[key] !== '0',
    async on => { await aSave({ [key]: on ? '1' : '0' }, T.adSaved(label), v => { s.values = v; row.querySelector('input').checked = v[key] !== '0'; if (after) after(); }); }, s.env[key]);
  return row;
}

// settings whose value is an API key the server can test (service name for /api/admin/keytest)
const KEY_TEST = { tmdb_key: 'tmdb', omdb_key: 'omdb', opensubtitles_key: 'opensubtitles' };
const KEY_STATE = { ok: 'keyStateOk', invalid: 'keyStateInvalid', login: 'keyStateLogin', limit: 'keyStateLimit', network: 'keyStateNetwork', missing: 'keyStateMissing', error: 'keyStateError' };

// a text setting: saved when the field is left (or Enter); a refused value stays there with the reason under it
function aText(s, key, label, { type = 'text', hint, oninput, attrs } = {}) {
  const locked = s.env[key], svc = KEY_TEST[key];
  const note = h('span.a-sub', { 'aria-live': 'polite' });
  const say = (cls, text) => { note.className = 'a-sub' + (cls ? ' ' + cls : ''); note.textContent = text || ''; };
  const calm = () => say('', locked ? T.envLocked(locked) : hint);
  const el = h('input', { type, value: s.values[key] ?? '', disabled: !!locked, autocomplete: 'off', placeholder: svc ? T.adNotSet : null, ...attrs });
  const test = async () => {
    if (!el.value.trim()) return calm();
    say('', T.keyTesting);
    try {
      const r = await POST('/api/admin/keytest', { service: svc, key: el.value }, { quiet: true });
      say(r.ok ? 'ok' : r.state === 'limit' || r.state === 'network' ? '' : 'bad', (T[KEY_STATE[r.state]] || T.keyStateError) + (r.detail && !r.ok ? ' (' + srv(r.detail) + ')' : ''));
    } catch (e) { say('bad', e.message); }
  };
  const take = v => { s.values = v; el.value = v[key] ?? ''; if (oninput) oninput(el.value); if (svc) test(); };
  el.addEventListener('input', () => {
    const m = svc && /[?&](?:apikey|api_key)=([^&#\s]+)/i.exec(el.value); // a whole example URL pasted: keep only the key
    if (m) el.value = decodeURIComponent(m[1]);
    calm();
    if (oninput) oninput(el.value);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); el.focus(); } });
  el.addEventListener('change', async () => {
    if (el.value === (s.values[key] ?? '')) return;
    try { await aSave({ [key]: el.value }, T.adSaved(label), take, { quiet: true }); if (!svc) calm(); }
    catch (e) { say('bad', e.message); }
  });
  calm();
  return h('label.field.a-field', null, h('span', null, label), svc ? h('div.key-row', null, el, h('button.btn', { type: 'button', onclick: test }, T.keyTest)) : el, note);
}
function aSelect(s, key, label, opts, hint, after) {
  const locked = s.env[key];
  const el = h('select', { disabled: !!locked, onchange: async () => {
    try { await aSave({ [key]: el.value }, T.adSaved(label), v => { s.values = v; el.value = v[key] || opts[0][0]; if (after) after(); }); }
    catch { el.value = s.values[key] || opts[0][0]; }
  } }, opts.map(([v, l]) => h('option', { value: v }, l)));
  el.value = s.values[key] || opts[0][0];
  return h('label.field.a-field', null, h('span', null, label), el, h('span.a-sub', null, locked ? T.envLocked(locked) : hint));
}

// shared admin building blocks: page head, sections, tables, states
const aHead = (title, lede, ...acts) => h('header.a-head', null, h('div.a-head-t', null, h(aLevel, null, title), lede && h('p.a-lede', null, lede)),
  acts.filter(Boolean).length > 0 && h('div.a-acts', null, acts));
// a stacked section: heading (with an optional hint and actions) above its content
const aSec = (title, hint, acts, ...kids) => h('section.a-sec', null,
  h('div.a-sec-h', null, h('div', null, h(aLevel === 'h1' ? 'h2' : 'h3', null, title), hint && h('p.a-hint', null, hint)), acts && h('div.a-acts', null, acts)), ...kids);
// a settings section: title and explanation on the left, the controls on the right
const aSplit = (title, hint, ...kids) => h('section.a-split', null, h('div.a-split-h', null, h(aLevel === 'h1' ? 'h2' : 'h3', null, title), hint && h('p.a-hint', null, hint)), h('div.a-split-b', null, ...kids));
// a table with a header row; ".a-stack" turns rows into labelled blocks on phones
const aTable = (cols, rows, cls = '') => h('div.scroll-x', null, h('table.tbl.a-tbl' + cls, null,
  h('thead', null, h('tr', null, cols.map(c => h('th', null, c)))), h('tbody', null, rows)));
const tdl = (cls, label, ...kids) => h('td' + cls, { 'data-label': label || null }, label ? h('div', null, ...kids) : kids);
const aBar = (done, total) => h('div.bar', null, h('i', { style: { width: (total ? done / total * 100 : 5) + '%' } }));
const aSkeleton = () => h('div.a-skel', { role: 'status', 'aria-label': T.loading }, h('i.w30'), h('i.w60'), h('i'), h('i'), h('i.w80'));
const emptyNote = (title, hint, action) => h('div.empty-note', null, h('p', null, title), hint && h('p.muted.small', null, hint), action);

// ------------------------------------------------------------------ who is watching (/api/admin/live)
const aWho = v => v.profile || v.user || '–';
const aDevice = v => v.device || T.platforms[v.platform] || v.platform || '';
const aNet = v => ({ lan: T.adNetLan, tailscale: 'Tailscale', remote: T.adNetRemote })[v.network] || '';
const aMode = v => v.mode === 'direct' ? T.adModeDirect : v.mode === 'transcode' ? T.adModeTranscode
  : (v.output && v.output.audio_copy) ? T.adModeRepack : T.adModeAudio;
const aHeight = w => w >= 3000 ? '4K' : w >= 1800 ? '1080p' : w >= 1200 ? '720p' : w >= 1 ? '480p' : '';
const aCodec = c => ({ h264: 'H.264', hevc: 'HEVC', h265: 'HEVC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg2video: 'MPEG-2', aac: 'AAC', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'TrueHD', flac: 'FLAC', opus: 'Opus', mp3: 'MP3' })[c] || (c || '').toUpperCase();
const aOutCodec = enc => /hevc|265/.test(enc || '') ? 'HEVC' : /av1/.test(enc || '') ? 'AV1' : 'H.264';
const aSource = v => [v.item.year, [aHeight(v.source.width), v.source.hdr].filter(Boolean).join(' ')].filter(Boolean).join(', ');
const aSpeed = o => o && o.running && o.speed > 0 ? T.adSpeed(num(o.speed, 1)) : '';
function aOut(v) {
  const rate = v.source.bitrate > 0 ? aBits(v.source.bitrate) : '';
  if (v.mode === 'direct') return [T.adOutOriginal, rate].filter(Boolean).join(', ');
  if (v.output.video_copy) return [T.adOutPicture, rate].filter(Boolean).join(', ');
  return [[aHeight(v.output.width), aOutCodec(v.output.encoder)].filter(Boolean).join(' '), v.output.bitrate > 0 && aBits(v.output.bitrate), aSpeed(v.output)].filter(Boolean).join(', ');
}
function aState(v) {
  if (v.paused) return aHealth('off', T.adPaused);
  if (v.position == null) return aHealth('off', T.adStarting); // nothing heard from the player yet
  if (v.stalls_recent > 0) return aHealth('bad', T.adStallsNow(v.stalls_recent));
  if (v.output && !v.output.video_copy && v.output.running && v.output.speed > 0 && v.output.speed < 1) return aHealth('bad', T.adTooSlow);
  if (v.stalls == null) return aHealth('off', T.adNoStallData);
  return aHealth('ok', T.adSmooth);
}
const aPos = v => v.position == null ? '' : fmtTime(v.position) + (v.duration ? ' / ' + fmtTime(v.duration) : '');
const aLast = log => log && log.length ? T.adLastPlay(log[0].profile || log[0].user, aLogTitle(log[0]), aWhen(log[0].at)) : '';
const aLogTitle = e => aTitle({ kind: e.kind, title: e.title, series_title: e.series, season_num: e.season, episode_num: e.episode });

// the machine: five figures, only the ones the system tells
const tempDisk = host => (host.disks || []).find(d => (d.roles || []).includes('temp'));
function aLoad(host, plays) {
  const out = [];
  if (host.cpu) out.push(['cpu', T.adCpu, Math.round(host.cpu.percent) + '%', host.cpu.percent, [T.adCores(host.cpu.cores), host.cpu.temp_c && Math.round(host.cpu.temp_c) + ' °C'].filter(Boolean).join(', ')]);
  if (host.gpu) out.push(['gpu', T.adGpu, Math.round(host.gpu.percent) + '%', host.gpu.percent, host.gpu.temp_c ? Math.round(host.gpu.temp_c) + ' °C' : '']);
  if (host.memory) out.push(['mem', T.adMemory, fmtBytes(host.memory.used), host.memory.used / host.memory.total * 100, T.adOf(fmtBytes(host.memory.total))]);
  if (host.net) {
    const far = plays.filter(v => v.network === 'remote' || v.network === 'tailscale').reduce((n, v) => n + v.send_rate, 0);
    // there is no "full" for the network, so its bar only shows whether anything goes out (100 Mb/s = full width)
    out.push(['net', T.adNetOut, aMbit(host.net.out), Math.min(100, host.net.out * 8 / 1e6), far > 0 ? T.adNetFar(aMbit(far)) : T.adNetIn(aMbit(host.net.in))]);
  }
  return out;
}
function aDiskMeter(d) {
  const name = [d.roles.includes('temp') && T.adDiskTemp, (d.names || []).join(', '), d.roles.includes('data') && T.adDiskData].filter(Boolean).join(' + ');
  const used = (1 - d.free / d.total) * 100, busy = d.busy != null;
  const hot = busy ? d.busy >= 90 : used >= 95;
  return aMeter(name, busy ? T.adBusy(Math.round(d.busy)) : T.adFull(Math.round(used)), busy ? d.busy : used,
    [busy && hot && T.adDiskHot, d.path, T.adFree(fmtBytes(d.free))].filter(Boolean).join(', '), hot);
}

async function adminDash(body) {
  // a new install whose first-run wizard was not finished: offer to continue it (or to put it away)
  let wiz = await GET('/api/admin/setup/status', { quiet: true }).catch(() => null);
  const gone = new Set(); // cards dealt with: they must not come back until the next answer
  const hero = aPart('section.a-now', ({ v, more, last }) => v ? [
    h('div.a-now-art', { 'aria-hidden': 'true' }, aArt(v.item, true, 'now')),
    h('div.a-now-b', null, h('span.a-now-k', null, T.adNowPlaying), h('h1', null, v.item.series_title || v.item.title),
      h('p.a-now-meta', null, [v.item.kind === 'episode' && v.item.season_num != null ? T.ep(v.item.season_num, v.item.episode_num) + ' ' + v.item.title : '', aSource(v), v.position != null && T.adAt(fmtTime(v.position))].filter(Boolean).join('  ·  ')),
      h('p', null, h('b', null, T.adWatches(aWho(v))), [aDevice(v), aNet(v)].filter(Boolean).map(x => ', ' + x).join('')),
      h('p', null, aMode(v) + ': ' + aOut(v)), h('p', null, aState(v)),
      h('div.actions', null, h('a.btn.primary', { href: '#/admin/playback', 'data-k': 'plays' }, more > 0 ? T.adAllPlays(more + 1) : T.adPlayDetails)))]
    : h('div.a-idle', null, h('h1', null, T.adNobody), last && h('p', null, last), h('a.btn', { href: '#/admin/playback', 'data-k': 'plays' }, T.adRecent)));
  const others = aPart('section.a-others', list => list.map(v => h('a.a-other', { href: '#/admin/playback', 'data-k': v.id }, aArt(v.item, true, 'other'),
    h('span', null, h('b', null, aTitle(v.item)), h('span', null, [aWho(v), aDevice(v)].filter(Boolean).join(', ')), h('span.a-sub', null, [aMode(v), aNet(v)].filter(Boolean).join(', '))))));
  const load = aPart('div.a-fig', rows => rows.map(([, name, val, pct, sub, hot]) => aMeter(name, val, pct, sub, hot || pct >= 90 && name !== T.adNetOut)));
  const loadSec = h('section.a-block', null, aH2(T.adServerNow, h('a', { href: '#/admin/playback' }, T.adLoadMore)), load.el);
  const todo = aPart('section.a-block', cards => [aH2(cards.length ? T.adTodo(cards.length) : T.adTodoNone),
    cards.length ? h('div.a-cards', null, cards.map(c => cardOf[c.type](c))) : h('p.a-quiet', null, T.adTodoNoneSub)]);
  const libBox = aPart('div', l => [aH2(T.adInLibrary, h('a', { href: '#/admin/library' }, T.aGroupLibrary)), h('div.a-nums', null,
    [[num(l.movies, 0), T.statMovies], [num(l.series, 0), T.statSeries], [num(l.episodes, 0), T.statEpisodes], [fmtBytes(l.bytes), T.adOnDisk]].map(([n, x]) => h('div', null, h('b', null, n), h('span', null, x))))]);
  const bg = aPart('div', ({ jobs, line }) => [aH2(T.adBackground), jobs.length ? jobs.map(j => aMeter(j.name, j.val, j.pct, j.sub)) : h('p.a-quiet', null, T.adNoJobs), h('p.a-sub.a-verline', null, line)]);
  put(body, hero.el, others.el, loadSec, todo.el, h('section.a-block.a-two', null, libBox.el, bg.el));

  const act = (label, cls, fn, k) => h('button.btn' + cls, { type: 'button', 'data-k': k, onclick: async e => {
    const b = e.currentTarget; b.disabled = true;
    try { await fn(); } catch { /* api() showed why */ } finally { b.disabled = false; }
  } }, label);
  const drop = (c, text) => { gone.add(c.key); aSaid(text); again(); };
  const cardOf = {
    request: ({ key, r }) => h('article.a-card', null, h('div.a-art.poster', null, r.poster ? h('img', { src: r.poster, alt: '', loading: 'lazy' }) : h('div.a-plate', null, r.title)),
      h('h3', null, r.title), h('p.a-sub', null, T.adAsked(r.user_name || '–', ago(Date.now() / 1000 - r.created_at))),
      h('div.a-card-acts', null, act(T.reqApprove, '.primary', async () => { await POST(`/api/admin/acquire/requests/${r.id}/approve`, {}); drop({ key }, T.reqApprovedToast(r.title)); }, key + 'y'),
        act(T.reqDeny, '.ghost', () => denyRequest(r, () => drop({ key }, T.adDenied(r.title))), key + 'n'))),
    grab: ({ key, g }) => h('article.a-card', null, h('div.a-plate', null, T.adStuck), h('h3', null, g.title), h('p.a-sub', null, srv(g.error) || g.release_title),
      h('div.a-card-acts', null, act(T.retry, '', async () => { await POST(`/api/admin/acquire/grabs/${g.id}/retry`); drop({ key }, T.adRetried(g.title)); }, key + 'y'),
        h('a.btn.ghost', { href: '#/admin/acquire' }, T.adLook))),
    report: ({ key, p }) => h('article.a-card', null, h('div.a-plate.quote', null, T.adQuote(p.text)), h('h3', null, T.adReported), h('p.a-sub', null, T.adReportedBy(p.sender_name, p.reporter_name)),
      h('div.a-card-acts', null, act(T.aReportClose, '', async () => { await api('DELETE', '/api/admin/party-reports/' + p.id); drop({ key }, T.aReportClosed); }, key + 'y'),
        h('a.btn.ghost', { href: '#/admin/people/reports' }, T.adLook))),
    folder: ({ key, o }) => h('article.a-card', null, h('div.a-plate', null, T.adFolderGone, h('small.mono', null, o.path)), h('h3', null, o.name), h('p.a-sub', null, o.empty ? T.adFolderEmpty : T.adFolderHint),
      h('div.a-card-acts', null, act(T.retry, '', async () => { await POST(`/api/libraries/${o.id}/scan`); aSaid(T.adLookingAgain(o.path)); again(); }, key + 'y'))),
    update: ({ u }) => h('article.a-card', null, h('div.a-plate', null, 'Kinora ' + u), h('h3', null, T.adUpdate), h('p.a-sub', null, T.adUpdateSub),
      h('div.a-card-acts', null, h('a.btn', { href: '#/admin/settings/system' }, T.adLook))),
    wizard: () => h('article.a-card', null, h('div.a-plate', null, T.wizReopenTitle), h('h3', null, T.wizDashTitle), h('p.a-sub', null, T.wizDashHint),
      h('div.a-card-acts', null, h('a.btn.primary', { href: '#/setup/' + WIZ[0] }, T.wizDashContinue),
        act(T.wizDashDismiss, '.ghost', async () => { await POST('/api/admin/setup/finish', {}); wiz = null; again(); }, 'wizn'))),
  };
  let slow = null, slowAt = 0;
  const again = () => { slowAt = 0; refresh(); };
  const refresh = await aPoll(5000, async first => {
    if (!slow || Date.now() - slowAt > 15000) {
      const q = { quiet: true };
      const [reqs, queue, rep, tp] = await Promise.all([GET('/api/admin/acquire/requests', q).catch(() => []), GET('/api/admin/acquire/queue', q).catch(() => []),
        GET('/api/admin/party-reports', q).catch(() => ({ reports: [] })), GET('/api/admin/trickplay', q).catch(() => null)]);
      slow = { reqs, queue, rep: rep.reports || [], tp }; slowAt = Date.now();
    }
    if (!state.libs) state.libs = await GET('/api/libraries', { quiet: true }).catch(() => null);
    const [d, live] = await Promise.all([GET('/api/admin/dashboard', { quiet: !first }), GET('/api/admin/live?log=1', { quiet: !first })]);
    return { d, live };
  }, ({ d, live }) => {
    updateAnswered(d);
    const plays = live.plays, libName = id => ((state.libs || []).find(l => l.id === id) || {}).name || '#' + id;
    hero.show({ v: plays[0], more: plays.length - 1, last: aLast(live.log) });
    hero.el.classList.toggle('idle', !plays.length);
    others.show(plays.slice(1, 7));
    others.el.hidden = plays.length < 2;
    const rows = aLoad(live.host, plays), td = tempDisk(live.host);
    if (td) rows.push(['disk', T.adDiskTempShort, td.busy != null ? Math.round(td.busy) + '%' : fmtBytes(td.free), td.busy != null ? td.busy : (1 - td.free / td.total) * 100, td.busy != null && td.busy >= 90 ? T.adDiskHot : T.adFree(fmtBytes(td.free))]);
    load.show(rows);
    loadSec.hidden = !rows.length;
    const all = [
      ...(wiz && wiz.pending ? [{ type: 'wizard', key: 'wiz' }] : []),
      ...(d.scans || []).flatMap(s => (s.running ? [] : s.offline || []).map(o => ({ type: 'folder', key: 'f' + o.path, o: { ...o, id: s.library_id, name: libName(s.library_id) } }))),
      ...slow.reqs.filter(r => r.status === 'pending').map(r => ({ type: 'request', key: 'r' + r.id, r })),
      ...slow.queue.filter(g => g.status === 'failed').map(g => ({ type: 'grab', key: 'g' + g.id, g })),
      ...slow.rep.map(p => ({ type: 'report', key: 'p' + p.id, p })),
      ...(d.update && d.update.available ? [{ type: 'update', key: 'u', u: d.update.latest }] : []),
    ];
    for (const k of [...gone]) if (!all.some(c => c.key === k)) gone.delete(k); // really gone: should it come back, show it
    todo.show(all.filter(c => !gone.has(c.key)));
    libBox.show(d.library);
    bg.show({ jobs: aJobs(d, live, slow), line: [T.adVersion(d.version), T.adUp(aUptime(d.uptime_sec)), d.parties.rooms > 0 && T.adParties(d.parties.rooms)].filter(Boolean).join(' ') });
  });
}
const aUptime = up => up < 60 ? T.uptimeUnder1 : up < 3600 ? T.min(Math.floor(up / 60)) : up > 86400 ? T.uptimeDH(Math.floor(up / 86400), Math.floor(up / 3600) % 24) : T.uptimeHM(Math.floor(up / 3600), Math.floor(up / 60) % 60);
// what else keeps the server busy: downloads, scans, downloads for devices, timeline pictures
function aJobs(d, live, { queue, tp, seg }) {
  const libName = id => ((state.libs || []).find(l => l.id === id) || {}).name || '#' + id;
  const watching = live.plays.some(v => v.output && !v.paused);
  return [
    ...queue.filter(g => g.status === 'downloading' || g.status === 'importing').slice(0, 6).map(g => ({ name: T.adJobGrab(g.title), pct: g.progress * 100, val: num(g.progress * 100, 0) + '%' + (g.speed > 0 ? ', ' + fmtSpeed(g.speed) : ''), sub: g.eta > 0 ? T.adLeft(fmtRuntime(g.eta)) : acqStateLabel(g.status) })),
    ...(d.scans || []).filter(s => s.running).map(s => ({ name: T.adJobScan(libName(s.library_id)), pct: s.total ? s.done / s.total * 100 : 0, val: `${s.done} / ${s.total}`, sub: T.phase[s.phase] })),
    ...live.downloads.map(j => ({ name: T.adJobDevice(j.title), pct: j.progress * 100, val: j.status === 'queued' ? T.adQueued : num(j.progress * 100, 0) + '%', sub: [j.user, j.quality].filter(Boolean).join(', ') })),
    ...(tp && tp.queue > 0 ? [{ name: T.aTrickplay, pct: tp.ready / (tp.ready + tp.queue) * 100, val: watching ? T.adWaits : `${tp.ready} / ${tp.ready + tp.queue}`, sub: T.adTpLeft(tp.queue) }] : []),
    ...(seg && seg.queue > 0 ? [{ name: T.aSegments, pct: seg.stats && seg.stats.episodes ? seg.stats.analysed / seg.stats.episodes * 100 : 0, val: watching ? T.adWaits : seg.stats ? `${seg.stats.analysed} / ${seg.stats.episodes}` : '', sub: seg.running || T.adTpLeft(seg.queue) }] : []),
  ];
}
// the reason dialog of a refused request, shared by the overview, the pipeline and the request list
function denyRequest(r, done) {
  const note = h('input', { type: 'text', placeholder: T.reqDenyNotePh });
  modal(T.reqDenyAsk(r.title), field(T.reqDenyNote, note), close => [h('button.btn', { onclick: close }, T.cancel),
    h('button.btn.danger', { onclick: async () => { await POST(`/api/admin/acquire/requests/${r.id}/deny`, { note: note.value }); close(); done(); } }, T.reqDeny)]);
}

// ------------------------------------------------------------------ playback page
async function adminPlayback(body, sub) {
  let sel = '', sure = '', extra = null, extraAt = 0, last = null;
  const settings = await GET('/api/admin/settings');
  const head = aPart('header.a-head', ({ n, kinds }) => h('div.a-head-t', null, h('h1', null, n ? T.adPlaysN(n) : T.adNobody), h('p.a-lede', null, (n ? kinds + ' ' : T.adIdleLede + ' ') + T.adRefresh)));
  const set = (id, on) => { sel = on || sel; sure = id; paint(last); };
  const list = aPart('section.a-block', ({ plays, sel, sure, lastLine }) => [aH2(T.adWhoNow), plays.length ? plays.map(v => h('article.a-view' + (v.id === sel && plays.length > 1 ? '.on' : ''), null,
    aArt(v.item, true, 'row'),
    h('div', null, h('h3', null, aTitle(v.item)), h('span.a-sub', null, [aSource(v), aCodec(v.source.video_codec)].filter(Boolean).join(', ')),
      v.duration > 0 && v.position != null && h('div.bar', { role: 'progressbar', 'aria-label': aTitle(v.item), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(v.position / v.duration * 100) }, h('i', { style: { width: v.position / v.duration * 100 + '%' } })),
      h('span.a-sub', null, aPos(v))),
    h('div', null, h('b', null, aWho(v)), h('span', null, aDevice(v)), h('span.a-sub', null, [v.app_version && 'Kinora ' + v.app_version, aNet(v)].filter(Boolean).join(', '))),
    h('div', null, h('b', null, aMode(v)), h('span.a-sub', null, aOut(v)), aState(v)),
    h('div.a-view-acts', null, sure === v.id
      ? [h('button.btn.danger', { type: 'button', 'data-k': v.id + 'a', onclick: () => stop(v) }, T.adStopSure), h('button.btn.ghost', { type: 'button', 'data-k': v.id + 'b', onclick: () => set('') }, T.cancel)]
      : [plays.length > 1 && h('button.btn', { type: 'button', 'data-k': v.id + 'p', 'aria-pressed': String(v.id === sel), onclick: () => set('', v.id) }, T.adPath),
        h('button.btn.ghost', { type: 'button', 'data-k': v.id + 'a', onclick: () => set(v.id) }, T.adStop)]))) : h('p.a-idle-note', null, T.adIdleNote, lastLine && ' ' + lastLine)]);
  const stop = async v => {
    sure = '';
    try { await api('DELETE', '/api/admin/live/' + encodeURIComponent(v.id)); aSaid(T.adStopped(aWho(v))); } catch { /* api() showed why */ }
    again();
  };
  // from the file to the screen: one step for each thing the server does to it
  const path = aPart('section.a-block', v => {
    if (!v) return null;
    const o = v.output, step = (pic, name, sub) => h('li', null, pic, h('b', null, name), h('span.a-sub', null, sub));
    const word = (big, foot) => h('div.a-plate', null, big, foot && h('small', null, foot));
    const steps = [step(aArt(v.item, true, 'file'), T.adStepFile, [aCodec(v.source.video_codec), aHeight(v.source.width), v.source.hdr, aCodec(v.source.audio_codec), (v.source.container || '').toUpperCase()].filter(Boolean).join(', '))];
    if (o && !o.video_copy) {
      if (o.tonemap) steps.push(step(word(v.source.hdr || 'HDR', '→ SDR'), T.adStepTone, T.adStepToneSub));
      if (o.burn_subtitle) steps.push(step(word(T.adStepSubWord), T.adStepSub, T.adStepSubSub));
      steps.push(step(word(srv(o.encoder_label || o.encoder || ''), aSpeed(o)), T.adStepEncode, [aOutCodec(o.encoder), aHeight(o.width), o.bitrate > 0 && aBits(o.bitrate)].filter(Boolean).join(', ')));
    } else if (o && o.audio_copy === false && v.source.audio_codec) steps.push(step(word(aCodec(v.source.audio_codec), '→ AAC'), T.adModeAudio, T.adStepAudioSub));
    else if (o) steps.push(step(word((v.source.container || '').toUpperCase(), '→ HLS'), T.adModeRepack, T.adStepRepackSub));
    steps.push(step(aArt(v.item, true, 'screen'), T.adStepPlayer, v.buffered != null ? T.adAhead(Math.round(v.buffered)) : aDevice(v)));
    const why = (v.reasons || []).map(srv).join('; ');
    return [aH2(T.adPathOf(aTitle(v.item))), why && h('p.a-why', null, why[0].toUpperCase() + why.slice(1) + '.'), h('ol.a-path', null, steps)];
  });
  const machine = aPart('div', rows => [aH2(T.adMachine), rows.length ? rows.map(([, name, val, pct, sub]) => aMeter(name, val, pct, sub, pct >= 90 && name !== T.adNetOut)) : h('p.a-quiet', null, T.adNoLoad)]);
  const disks = aPart('div', l => [aH2(T.adDisks), l.map(aDiskMeter)]);
  const hour = aPart('div', pts => {
    const have = pts.filter(p => p.busy != null), t = p => new Date(p.at * 1000).toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' });
    const max = have.reduce((a, b) => b.busy > a.busy ? b : a), now = have[have.length - 1];
    return [aH2(T.adHour), h('div.a-hour', { role: 'img', 'aria-label': T.adHourLabel(Math.round(now.busy), Math.round(max.busy), t(max)) },
      pts.map(p => h('span' + (p.busy >= 90 ? '.hot' : ''), { title: t(p) + (p.busy != null ? ', ' + Math.round(p.busy) + '%' : '') }, h('i', { style: { height: (p.busy || 0) + '%' } })))),
    h('div.a-hour-x', { 'aria-hidden': 'true' }, h('span', null, t(pts[0])), h('span', null, t(pts[Math.floor(pts.length / 2)])), h('span', null, T.adNow)), h('p.a-sub', null, T.adHourHint)];
  });
  const log = aPart('div', rows => [aH2(T.adRecent), rows.length ? aTable([T.adColWhen, T.adColWho, T.adColWhat, T.adColHow, T.adColStall], rows.map(e => h('tr', null,
    tdl('.nowrap', T.adColWhen, aWhen(e.at)), tdl('', T.adColWho, [e.profile || e.user, e.device || T.platforms[e.platform]].filter(Boolean).join(', ')), tdl('', T.adColWhat, h('b', null, aLogTitle(e))),
    tdl('', T.adColHow, aMode({ mode: e.mode, output: e })), tdl('', T.adColStall, e.stopped && [h('span', null, T.adLogStopped), h('br')],
      e.stalls == null ? h('span.muted', null, T.adNoData) : e.stalls ? h('span.bad', null, T.adStallsN(e.stalls) + (e.temp_busy >= 80 ? ', ' + T.adStallDisk(Math.round(e.temp_busy)) : '')) : T.adNoStall))), '.a-stack') : h('p.a-quiet', null, T.adLogEmpty)]);
  const jobs = aPart('section.a-block', l => [aH2(T.adAlso, h('a', { href: '#/admin/acquire' }, T.adDownloads)), l.length ? h('div.a-fig', null, l.map(j => aMeter(j.name, j.val, j.pct, j.sub))) : h('p.a-quiet', null, T.adNoJobs)]);
  const enc = h('section.a-block.a-two.wide-first', { id: 'a-encoder' });
  const hourLog = h('section.a-block.a-two', null, hour.el, log.el);
  put(body, head.el, list.el, path.el, h('section.a-block.a-two', null, machine.el, disks.el), hourLog, jobs.el, enc);

  const paint = d => {
    if (!d) return;
    last = d;
    const { live, dash } = d, plays = live.plays;
    if (!plays.some(v => v.id === sel)) sel = plays.length ? plays[0].id : '';
    if (!plays.some(v => v.id === sure)) sure = '';
    const count = {};
    for (const v of plays) count[aMode(v)] = (count[aMode(v)] || 0) + 1;
    head.show({ n: plays.length, kinds: Object.entries(count).map(([k, n]) => n + ' × ' + k).join(', ') + '.' });
    list.show({ plays, sel, sure, lastLine: aLast(live.log) });
    path.show(plays.find(v => v.id === sel) || null);
    path.el.hidden = !plays.length;
    machine.show(aLoad(live.host, plays));
    disks.show(live.host.disks);
    const pts = live.host.temp_history || [];
    hour.el.hidden = !pts.some(p => p.busy != null);
    hourLog.classList.toggle('one', hour.el.hidden);
    if (!hour.el.hidden) hour.show(pts);
    log.show(live.log);
    jobs.show(aJobs(dash, live, extra));
  };
  const again = await aPoll(5000, async first => {
    if (!extra || Date.now() - extraAt > 15000) {
      const q = { quiet: true };
      const [queue, tp, seg] = await Promise.all([GET('/api/admin/acquire/queue', q).catch(() => []), GET('/api/admin/trickplay', q).catch(() => null), GET('/api/admin/segments', q).catch(() => null)]);
      extra = { queue, tp, seg }; extraAt = Date.now();
    }
    if (!state.libs) state.libs = await GET('/api/libraries', { quiet: true }).catch(() => null);
    const [dash, live] = await Promise.all([GET('/api/admin/dashboard', { quiet: !first }), GET('/api/admin/live', { quiet: !first })]);
    return { dash, live };
  }, paint);

  // which encoder: the self-test's times side by side, the shorter bar is the faster one
  const paintEnc = d => {
    const res = d.encoders || [], ok = res.filter(e => e.ok && (e.codec || 'h264') === 'h264').sort((a, b) => a.ms - b.ms), bad = res.filter(e => !e.ok), other = res.filter(e => e.ok && (e.codec || 'h264') !== 'h264');
    const max = Math.max(1, ...ok.map(e => e.ms)), used = d.encoder_selected.name, locked = settings.env.encoder;
    const again = async () => paintEnc(await GET('/api/admin/dashboard'));
    const pick = async e => { try { await aSave({ encoder: e.name }, T.adEncSaved(srv(e.label)), v => { settings.values = v; again(); }); } catch { /* api() showed why */ } };
    const test = h('button.btn', { type: 'button', onclick: async () => {
      test.disabled = true; test.textContent = T.hwTesting;
      try { const r = await POST('/api/admin/hwtest'); aSaid(T.adTested(r.results.filter(x => x.ok).length, r.results.filter(x => !x.ok).length)); await again(); } catch { test.disabled = false; test.textContent = T.hwTest; }
    } }, T.hwTest);
    put(enc, h('div', null, aH2(T.adFastest, test), h('p', null, T.adFastestHint),
      ok.map(e => h('button.a-enc' + (e.name === used ? '.on' : ''), { type: 'button', disabled: !!locked, 'aria-pressed': String(e.name === used), onclick: () => pick(e) },
        h('span.a-meter-h', null, h('span', null, srv(e.label)), h('b', null, e.ms + ' ms' + (e.name === used ? ', ' + T.adInUse : ''))), h('span.bar', null, h('i', { style: { width: e.ms / max * 100 + '%' } })))),
      other.length > 0 && h('p.a-sub', null, T.adAlsoCodecs(other.map(e => srv(e.label)).join(', '))),
      bad.length > 0 && h('details.a-opt', null, h('summary', null, T.adEncBad(bad.length)), h('div.a-opt-b', null, bad.map(e => h('p', null, h('b', null, srv(e.label)), ': ', srv(e.error) || T.encFailed))))),
    h('div', null, aH2(T.adUse),
      aSelect(settings, 'encoder', T.encSetting, [['auto', T.encAuto], ...ok.map(e => [e.name, srv(e.label)])], '', again),
      aSelect(settings, 'video_codec', T.codecSetting, [['auto', T.codecAuto], ['h264', T.codecH264]], T.codecSettingHint),
      h('p.a-sub', null, T.tonemap + ': ' + (d.tonemap ? T.yes : T.no)), h('p', null, T.adDirectNote)));
  };
  paintEnc(last.dash);
  if (sub === 'encoder') enc.scrollIntoView();
}

// the update the settings page started ({ target, since }); kept across admin page changes
let updWait = null;
// the new version answering ends the wait
function updateAnswered(d) {
  if (!updWait) return;
  const a = parseVer(d.version), b = parseVer(updWait.target);
  if (a && b && a.every((x, i) => x === b[i])) { updWait = null; toast(T.updDone(d.version)); setTimeout(() => location.reload(), 1500); }
  else if (Date.now() - updWait.since > 10 * 60e3) { updWait = null; toast(T.updSlow, true); } // a Docker image pull can be slow
}
// The version line: the running version, and next to it whether GitHub has a newer release.
const parseVer = v => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(v || ''); return m && m.slice(1).map(Number); };
function verLine(version, u, onCheck, onApply, onChannel) {
  const day = s => new Date(s * 1000).toLocaleDateString(T.locale);
  const line = h('p.a-ver', null, T.version + ' ', h('span', null, version));
  if (!u || u.disabled) return line;
  // update channel: stable releases or beta builds of the main branch (KINORA_UPDATE_CHANNEL locks it)
  line.append(' · ', h('select.a-upd-ch', { 'aria-label': T.updChannel, title: u.channel_locked ? T.updChannelLocked : T.updChannelHint,
    disabled: !!u.channel_locked || !onChannel, onchange: e => onChannel(e.currentTarget, e.currentTarget.value) },
  h('option', { value: 'stable', selected: u.channel !== 'beta' }, T.updStable),
  h('option', { value: 'beta', selected: u.channel === 'beta' }, T.updBeta)));
  const checked = u.checked_at ? T.updChecked(new Date(u.checked_at * 1000).toLocaleString(T.locale)) : '';
  const again = h('button.a-upd-again', { type: 'button', title: checked ? checked + ' · ' + T.updCheckNow : T.updCheckNow, 'aria-label': T.updCheckNow,
    onclick: e => onCheck && onCheck(e.currentTarget) }, '↻');
  if (u.available) {
    const how = u.can_apply ? (u.mode === 'windows' ? T.updHowWindows : T.updHowHere)
      : { docker: T.updHowDocker, systemd: T.updHowSystemd }[u.mode] || T.updHowManual;
    const running = updWait || u.applying;
    const failed = !running && u.last_run && !u.last_run.ok;
    line.append(' ', again);
    return h('div.a-upd', null,
      line,
      h('a.a-upd-link', { href: u.url, target: '_blank', rel: 'noopener noreferrer' },
        h('b', null, T.updAvailable(u.latest)), u.published_at ? h('span', null, day(u.published_at)) : null, ' →'),
      running ? h('p.a-upd-run', { role: 'status' }, T.updRunning(u.latest)) : h('p.a-upd-how', null, how),
      failed && h('p.a-upd-fail', null, T.updLastFailed(u.last_run.at, u.last_run.line)),
      u.can_apply && !running && onApply && h('button.btn.primary.small.a-upd-now', { type: 'button', onclick: e => onApply(e.currentTarget) }, T.updNow));
  }
  if (u.checked_at) line.append(h('span.a-upd-ok', { title: checked }, ' · ' + T.updLatest));
  else if (u.error) line.append(h('span.a-upd-ok', null, ' · ' + T.updFailed));
  line.append(' ', again);
  return line;
}

async function adminLibs(body, sub) {
  let dead = false;
  if (!state.installMode) state.installMode = (await GET('/api/admin/browse?path=/').catch(() => ({}))).mode || '';
  onCleanup(() => { dead = true; });
  const settings = await GET('/api/admin/settings');
  const newest = {}; // library → its latest titles, asked for once and again after a scan
  const head = aPart('header.a-head', ({ l, any }) => [h('div.a-head-t', null, h('h1', null, any ? T.adLibHead(num(l.movies, 0), num(l.series, 0)) : T.aLibs), !any && h('p.a-lede', null, T.aLedeLibs)),
    h('div.a-acts', null, any && h('button.btn', { type: 'button', 'data-k': 'all', onclick: async () => { for (const x of state.libs) await POST(`/api/libraries/${x.id}/scan`); aSaid(T.adScanAll); again(); } }, T.adScanAllBtn),
      h('button.btn' + (any ? '' : '.primary'), { type: 'button', 'data-k': 'add', onclick: addLib }, icon('plus'), T.addLibrary))]);
  const rows = aPart('div', libs => libs.map(({ l, s, bytes, items }) => {
    const off = s && !s.running ? s.offline || [] : [], busy = !!(s && s.running);
    const scan = async () => { await POST(`/api/libraries/${l.id}/scan`); again(); };
    return h('section.a-lib', null, h('div.a-lib-i', null, h('h2', null, l.name),
      h('span', null, [T.titlesN(l.count), T.kinds[l.kind], bytes > 0 && fmtBytes(bytes)].filter(Boolean).join(', ')),
      (l.paths || [l.path]).map(p => h('span.a-sub.mono', null, p)),
      off.map(o => aHealth('bad', (o.empty ? T.folderEmpty : T.folderOffline)(o.path))),
      busy ? aMeter(T.phase[s.phase] || T.scan, `${s.done} / ${s.total}`, s.total ? s.done / s.total * 100 : 0)
        : h('span.a-sub', null, s && s.error ? srv(s.error) : l.last_scan_at ? T.lastScan + ': ' + ago(Date.now() / 1000 - l.last_scan_at) : T.never),
      s && s.errors > 0 && h('span.a-sub.bad', { title: srv(s.last_error) }, `${T.badFiles(s.errors)}: ${srv(s.last_error)}`),
      h('div.row-gap', null, h('button.btn', { type: 'button', 'data-k': 's' + l.id, disabled: busy, onclick: scan }, off.length ? T.retry : T.scan),
        h('button.btn.ghost', { type: 'button', 'data-k': 'e' + l.id, onclick: () => editLib(l) }, T.edit),
        h('button.btn.ghost.icon-only', { type: 'button', 'data-k': 'm' + l.id, 'aria-label': T.moreActions, title: T.moreActions, 'aria-haspopup': 'menu', onclick: e => popMenu(e.currentTarget, [
          [T.permCheck, async () => permDialog(await GET('/api/admin/permcheck?library=' + l.id))],
          [T.delete, async () => { if (await confirmBox(T.confirmDelete(l.name), T.delete, h('p.muted', null, T.adLibDelete))) { await api('DELETE', '/api/libraries/' + l.id); state.libs = null; again(); } }]]) }, icon('more', true)))),
    items && items.length ? h('div.a-strip', { tabindex: 0, role: 'group', 'aria-label': T.adNewest(l.name) }, items.map(it => h('a', { href: '#/item/' + it.id, tabindex: -1 }, artImg(it, 'poster'), h('b', null, it.title), h('span.a-sub', null, ago(Date.now() / 1000 - it.added_at)))),
      l.count > items.length && h('a.a-strip-more', { href: '#/library/' + l.id }, T.adMoreN(num(l.count - items.length, 0)))) : h('p.a-quiet', null, T.adLibNothing));
  }));
  const meta = aPart('div.a-metarow', m => {
    const st = m.status;
    return [h('span', null, !m.enabled ? T.metaNeedsKey : st.running ? [T.metaRunning(st.done, st.total), st.relang > 0 && T.metaRelang(st.relang), st.translate > 0 && T.metaTranslate(st.translate)].filter(Boolean).join(' · ') : st.finished_at ? T.metaDone(st.matched, st.no_match) : T.refreshMetaHint, st.last_error && h('span.a-sub.bad', null, srv(st.last_error))),
      st.running && aBar(st.done, st.total),
      h('div.row-gap', null, h('button.btn', { type: 'button', 'data-k': 'ref', disabled: !m.enabled || st.running, onclick: () => refresh(false) }, T.refreshMeta),
        st.no_match > 0 && h('button.btn.ghost', { type: 'button', 'data-k': 'nom', disabled: !m.enabled || st.running, onclick: () => refresh(true) }, T.adRetryNoMatch))];
  });
  const refresh = async all => { try { await POST('/api/admin/metadata/refresh', { retry_no_match: all }); again(); } catch { /* api() showed why */ } };
  const prep = aPart('div', ({ seg, tp }) => [aH2(T.adPrepare),
    aToggle(settings, 'intro_detection', T.segDetection, [seg && seg.stats && T.segStats(seg.stats.episodes, seg.stats.analysed, seg.stats.with_intro, seg.stats.with_credits, seg.stats.manual), seg && !seg.available && srv(seg.backend), seg && seg.last_error && srv(seg.last_error)].filter(Boolean).join(' · ') || T.segHint),
    aText(settings, 'intro_window_min', T.segWindow, { type: 'number', attrs: { min: 2, max: 30 } }),
    aToggle(settings, 'trickplay', T.tpEnabled, [tp && T.tpStats(tp.ready || 0, tp.queue || 0), tp && !tp.available && T.tpNoFfmpeg, tp && tp.last_error && srv(tp.last_error)].filter(Boolean).join(' · ')),
    h('p.a-sub', null, T.tpHint)]);
  const data = h('section.a-block.a-two', { id: 'a-data' }, h('div', null, aH2(T.adTexts),
    aText(settings, 'tmdb_key', T.tmdbKey, { hint: T.metaHint }), aText(settings, 'omdb_key', T.omdbKey, { hint: T.omdbKeyHint }),
    aSelect(settings, 'metadata_lang', T.metaLang, [['hu-HU', T.langNames.hun], ['en-US', T.langNames.eng], ['de-DE', T.langNames.ger]], T.metaLangHint),
    aText(settings, 'watch_region', T.watchRegion, { hint: T.watchRegionHint, attrs: { maxlength: 2 } }),
    meta.el, aText(settings, 'opensubtitles_key', T.osKey, { hint: T.osHint }), h('div.grid2.a-form', null, aText(settings, 'opensubtitles_user', T.osUser, { hint: T.osUserHint }), aText(settings, 'opensubtitles_pass', T.osPass, { type: 'password', attrs: { autocomplete: 'new-password' } }))),
  prep.el);
  put(body, head.el, rows.el, data);

  let extra = null, extraAt = 0, running = new Set();
  const poll = await aPoll(4000, async first => {
    const q = { quiet: !first };
    if (!extra || Date.now() - extraAt > 12000) {
      const [seg, tp, d] = await Promise.all([GET('/api/admin/segments', { quiet: true }).catch(() => null), GET('/api/admin/trickplay', { quiet: true }).catch(() => null), GET('/api/admin/dashboard', q)]);
      extra = { seg, tp, d }; extraAt = Date.now();
    }
    const [libs, scans, m] = await Promise.all([GET('/api/libraries', q), GET('/api/admin/scan', q), GET('/api/admin/metadata', q)]);
    const now = new Set(scans.filter(s => s.running).map(s => s.library_id));
    await Promise.all(libs.map(async l => {
      if (newest[l.id] && !(running.has(l.id) && !now.has(l.id))) return; // known, and no scan has just ended
      newest[l.id] = (await GET(`/api/items?library=${l.id}&kind=${l.kind === 'shows' ? 'series' : 'movie'}&sort=added&order=desc&limit=14`, { quiet: true }).catch(() => ({}))).items || [];
    }));
    running = now;
    return { libs, scans, m };
  }, ({ libs, scans, m }) => {
    state.libs = libs;
    const f = document.activeElement;
    head.show({ l: extra.d.library, any: libs.length > 0 });
    rows.show(libs.map(l => ({ l, s: scans.find(s => s.library_id === l.id), bytes: (extra.d.library_bytes || {})[l.id], items: newest[l.id] })));
    meta.show(m);
    if (!(f && f.matches('input:not(.switch)') && prep.el.contains(f))) prep.show({ seg: extra.seg, tp: extra.tp });
  });
  function again() { if (!dead) { extraAt = 0; poll(); } }
  if (sub === 'data') data.scrollIntoView();

  // the folders of a library: one row per folder (browse, remove) and "add folder"
  function folderRows(initial, onPick) {
    const rows = h('div');
    const add = (v = '') => {
      const input = h('input', { type: 'text', value: v, 'aria-label': T.libPath, placeholder: rows.children.length ? '' : '/media/movies' });
      const row = h('div.row-gap', { class: 'nowrap mt1' }, input,
        h('button.btn', { type: 'button', onclick: () => folderPicker(input.value, p => { input.value = p; if (onPick) onPick(p); }) }, T.choose),
        h('button.btn.ghost.icon-only', { type: 'button', 'aria-label': T.removeFolder, title: T.removeFolder, onclick: () => { if (rows.children.length > 1) row.remove(); else input.value = ''; } }, icon('x')));
      rows.append(row);
      return input;
    };
    (initial.length ? initial : ['']).forEach(v => add(v));
    const el = h('div.field', null, h('span', null, T.libPath), rows,
      h('button.btn.ghost', { type: 'button', class: 'mt1', onclick: () => add().focus() }, icon('plus'), T.addFolder),
      h('div.hint', null, T.libFoldersHint));
    return { el, values: () => [...rows.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean) };
  }

  // rename, or point at other folders; items and watch state stay (moved files are matched by size)
  function editLib(l) {
    const name = h('input', { type: 'text', value: l.name });
    const folders = folderRows(l.paths || [l.path]);
    modal(T.editLibrary, h('div', null, field(T.libName, name), folders.el,
      h('div.hint', { class: 'mt0' }, T.libEditHint)), close => [h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => {
        try { await api('PATCH', '/api/libraries/' + l.id, { name: name.value, paths: folders.values() }, { quiet: true }); }
        catch (e) { if (e.body && e.body.perm) permDialog(e.body.perm); else toast(e.message, true); return; }
        close(); state.libs = null; aSaid(T.adSaved(name.value)); again();
      } }, T.save)]);
  }

  function addLib() {
    const name = h('input', { type: 'text' });
    const folders = folderRows([], p => { if (!name.value) name.value = p.split(/[\\/]/).filter(Boolean).pop() || ''; });
    const kind = h('select', null, Object.entries(T.kinds).map(([k, v]) => h('option', { value: k }, v)));
    modal(T.addLibrary, h('div', null, field(T.libName, name), folders.el,
      h('div.hint', { class: 'mt0' }, state.installMode === 'docker' ? T.mediaHintDocker : T.mediaHintNative), field(T.libKind, kind)), close => [h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => {
        try { await POST('/api/libraries', { name: name.value, paths: folders.values(), kind: kind.value }, { quiet: true }); }
        catch (e) { if (e.body && e.body.perm) permDialog(e.body.perm); else toast(e.message, true); return; }
        close(); state.libs = null; again();
      } }, T.addLibrary)]);
  }
}

function permDialog(rep) {
  const copyBlock = lines => h('div', null, h('pre.code', null, lines.join('\n')), h('button.btn', { onclick: () => copyText(lines.join('\n')) }, T.copy));
  modal(T.permCheck, h('div', null,
    h('p', { class: rep.ok ? 'ok' : 'bad' }, rep.ok ? T.permOk : srv(rep.message)),
    !rep.ok && rep.problems.length > 0 && h('ul.small', null, rep.problems.map(pr => h('li.mono', null, `${pr.path}: ${pr.need === 'x' ? T.permEnter : T.permRead}`))),
    !rep.ok && rep.commands.length > 0 && [h('p', { class: 'mt3' }, T.permFix), copyBlock(rep.commands)],
    !rep.ok && rep.group_commands && [h('p', { class: 'mt3' }, T.permGroup), copyBlock(rep.group_commands)],
    rep.hint && h('p.muted.small', { class: 'mt3' }, srv(rep.hint))), close => [
    !rep.ok && rep.can_fix && h('button.btn.primary', { onclick: async e => {
      e.currentTarget.disabled = true;
      try { const fixed = await api('POST', '/api/admin/permfix?path=' + encodeURIComponent(rep.path)); close(); permDialog(fixed); }
      catch (err) { toast(err.message, true); close(); }
    } }, T.permAutoFix),
    h('button.btn' + (!rep.ok && rep.can_fix ? '' : '.primary'), { onclick: close }, T.close)]);
}

async function folderPicker(start, onPick) {
  const list = h('div', { class: 'scroll-list' });
  const cur = h('div.mono');
  const shortcuts = h('div.chips', { 'aria-label': T.shortcuts });
  let current = '';
  const load = async p => {
    const r = await GET('/api/admin/browse' + (p ? '?path=' + encodeURIComponent(p) : ''));
    current = r.path; cur.textContent = r.path + (r.host_path && r.host_path !== r.path ? '  ·  ' + T.hostPath(r.host_path) : '');
    put(shortcuts, (r.shortcuts || []).map(sc => h('button.chip' + (sc === r.path ? '.on' : ''), { onclick: () => load(sc) }, sc)));
    const locked = new Set(r.locked || []);
    put(list, r.parent && h('button.opt', { onclick: () => load(r.parent) }, '↑ ' + T.up), ...r.dirs.map(d => h('button.opt', { onclick: () => load(r.path.replace(/[\\/]$/, '') + r.sep + d) },
      locked.has(d) && [icon('lock'), ' '], d, locked.has(d) && h('span.muted.small', null, ' · ' + T.locked))));
    if (!r.dirs.length) list.append(h('p.muted.small', null, T.noSubdirs));
  };
  modal(T.pickFolder, h('div', null, shortcuts, cur, list), close => [h('button.btn', { onclick: close }, T.cancel),
    h('button.btn', { onclick: async () => permDialog(await GET('/api/admin/permcheck?path=' + encodeURIComponent(current))) }, T.permCheck),
    h('button.btn.primary', { onclick: () => { onPick(current); close(); } }, T.useFolder)]);
  await load(start || '').catch(() => load(''));
}

// ------------------------------------------------------------------ people: accounts, what they may see, invites, devices, reports
async function adminPeople(body) {
  let [users, libs, devs, invs, rep, live] = await Promise.all([GET('/api/admin/users'), GET('/api/libraries'), GET('/api/admin/devices'), GET('/api/admin/invites'), GET('/api/admin/party-reports'), GET('/api/admin/live?log=1', { quiet: true }).catch(() => ({ plays: [] }))]);
  devs = devs.devices; rep = rep.reports;
  state.libs = libs;
  const me = state.me.user.id;
  let sel = users.some(u => u.id === state.adminUser) ? state.adminUser : users[0].id, deleting = false;
  const covers = {};
  for (const l of libs) GET(`/api/items?library=${l.id}&sort=added&order=desc&limit=1`, { quiet: true }).then(r => { covers[l.id] = r.items && r.items[0]; paint(); }).catch(() => {});
  const seen = u => Math.max(0, ...devs.filter(d => d.user_id === u.id).map(d => d.last_seen));
  const now = u => live.plays.filter(v => v.user_id === u.id);
  const activity = u => { const p = now(u); return p.length ? T.adWatching(aTitle(p[0].item)) : seen(u) ? T.lastActive + ': ' + ago(Date.now() / 1000 - seen(u)) : T.adNeverIn; };
  const reload = async () => { users = await GET('/api/admin/users'); if (!users.some(u => u.id === sel)) sel = users[0].id; paint(); };
  const patch = async (u, change, back, text) => {
    await api('PATCH', '/api/admin/users/' + u.id, change);
    aSaid(text, async () => { await api('PATCH', '/api/admin/users/' + u.id, back); await reload(); });
    await reload();
  };
  const box = h('div');
  const paint = () => {
    const f = document.activeElement, key = f && box.contains(f) ? f.getAttribute('data-k') : null;
    const u = users.find(x => x.id === sel), all = u.is_admin || !u.libraries, sees = l => all || u.libraries.includes(l.id), mine = devs.filter(d => d.user_id === u.id);
    const flip = async l => {
      const next = libs.filter(x => x.id === l.id ? !sees(l) : sees(x)).map(x => x.id);
      await patch(u, { libraries: next.length === libs.length ? null : next }, { libraries: u.libraries || null }, (sees(l) ? T.adLibHidden : T.adLibShown)(u.username, l.name));
    };
    put(box, h('section.a-faces', { 'aria-label': T.aUsers }, users.map(x => h('button.a-face' + (x.id === sel ? '.on' : ''), { type: 'button', 'data-k': 'u' + x.id, 'aria-pressed': String(x.id === sel), onclick: () => { sel = state.adminUser = x.id; deleting = false; paint(); } },
      h('span.u-ini', { 'aria-hidden': 'true' }, (x.username[0] || '?').toUpperCase()), h('span', null, h('b', null, x.username, x.id === me && h('span.muted', null, ' ' + T.you)),
        h('span.a-sub', null, x.needs_password ? T.needsPassword : activity(x)))))),
    h('section.a-block.a-two.wide-first', null,
      h('div', null, aH2(T.adSees(u.username)), h('div.a-tiles', null, libs.map(l => h('button.a-tile' + (sees(l) ? '.on' : ''), { type: 'button', 'data-k': 'l' + l.id, disabled: u.is_admin, 'aria-pressed': String(sees(l)), onclick: () => flip(l).catch(() => {}) },
        h('span.a-tile-art', null, covers[l.id] ? aArt(covers[l.id], true, 'cover') : h('span.a-art.wide', null, h('span.a-plate', null, l.name)), sees(l) && h('span.tick', null, icon('check'))),
        h('b', null, l.name), h('span.a-sub', null, sees(l) ? T.adSeesIt : T.adHidden)))),
      h('p.a-sub', null, u.is_admin ? T.adAdminSees : u.libraries ? T.adNewLibHidden : T.adNewLibShown),
      !u.is_admin && u.libraries && h('button.btn', { type: 'button', 'data-k': 'all', onclick: () => patch(u, { libraries: null }, { libraries: u.libraries }, T.adLibAll(u.username)).catch(() => {}) }, T.adShowAll)),
      h('div', null, aH2(u.username), h('p', null, u.needs_password ? T.needsPasswordHint : activity(u)), h('p.a-sub', null, T.profilesN(u.profiles) + ((u.profile_names || []).length ? ': ' + u.profile_names.join(', ') : '')),
        h('p.a-sub', null, mine.length ? T.aDevices + ': ' + mine.slice(0, 4).map(d => d.name || T.platforms[d.platform]).join(', ') + (mine.length > 4 ? ' +' + (mine.length - 4) : '') : T.aNoDevices),
        u.id !== me && aSwitch(T.isAdmin, T.adAdminSub, u.is_admin, on => patch(u, { is_admin: on }, { is_admin: !on }, on ? T.adMadeAdmin(u.username) : T.adNoAdmin(u.username))),
        !deleting ? [h('div.row-gap.a-user-acts', null, u.id !== me && h('button.btn', { type: 'button', 'data-k': 'link', onclick: () => pwLink(u) }, T.pwLink), h('button.btn', { type: 'button', 'data-k': 'pw', onclick: () => resetPw(u) }, T.resetPw),
          u.id !== me && h('button.btn.danger', { type: 'button', 'data-k': 'del', onclick: () => { deleting = true; paint(); $('.a-del input').focus(); } }, T.adDelUser)), u.id === me && h('p.a-sub', null, T.adDelSelf)] : delBox(u))));
    if (key) { const again = [...box.querySelectorAll('[data-k]')].find(x => x.getAttribute('data-k') === key); if (again) again.focus({ preventScroll: true }); }
  };
  // deleting takes the history of a whole household with it: the name has to be typed
  const delBox = u => {
    const go = h('button.btn.danger', { type: 'submit', disabled: true }, T.adDelFor);
    const typed = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const same = () => typed.value.trim().toLowerCase() === u.username.toLowerCase();
    typed.addEventListener('input', () => { go.disabled = !same(); });
    return h('form.a-del', { onsubmit: async e => {
      e.preventDefault();
      if (!same()) return;
      go.disabled = true;
      try { await api('DELETE', '/api/admin/users/' + u.id); } catch { go.disabled = false; return; }
      deleting = false; aSaid(T.adDeleted(u.username)); devs = devs.filter(d => d.user_id !== u.id); await reload(); head();
    } }, h('h3', null, T.adDelAsk(u.username)), h('p.a-sub', null, T.adDelLoses), h('p.a-sub', null, T.adDelNoWay), field(T.adDelType(u.username), typed),
    h('div.row-gap', null, go, h('button.btn.ghost', { type: 'button', onclick: () => { deleting = false; paint(); } }, T.cancel)));
  };
  const top = h('div'), low = h('section.a-block.a-three');
  const head = () => {
    put(top, aHead(T.adAccounts(users.length), null, h('button.btn.primary', { type: 'button', onclick: () => inviteDialog(async () => { invs = await GET('/api/admin/invites'); head(); aSaid(T.adInvited); }) }, T.adInvite), h('button.btn', { type: 'button', onclick: newUser }, icon('plus'), T.newUser)));
    const open = invs.filter(i => i.uses_left > 0);
    put(low, h('div', null, aH2(T.adInvitesN(open.length)), open.slice(0, 3).map(i => h('div.a-line', null, h('b', null, i.note || i.code), h('span.a-sub', null, [T.usesLeft(i.uses_left), i.expires_at && T.expires + ': ' + new Date(i.expires_at * 1000).toLocaleDateString(T.locale)].filter(Boolean).join(', ')))),
      h('a.btn', { href: '#/admin/people/invites' }, T.adInvitesAll)),
    h('div', null, aH2(T.adDevicesN(devs.length)), devs.slice(0, 3).map(d => h('div.a-line', null, h('b', null, d.name || T.platforms[d.platform]), h('span.a-sub', null, [d.username, T.platforms[d.platform], ago(Date.now() / 1000 - d.last_seen)].filter(Boolean).join(', ')))),
      h('a.btn', { href: '#/admin/people/devices' }, T.adDevicesAll)),
    h('div', null, aH2(rep.length ? T.aReportsN(rep.length) : T.aReports), rep.length ? rep.slice(0, 2).map(p => h('div.a-line', null, h('b', null, T.adQuote(p.text)), h('span.a-sub', null, T.adReportedBy(p.sender_name, p.reporter_name)))) : h('p.a-quiet', null, T.aNoReports),
      rep.length > 0 && h('a.btn', { href: '#/admin/people/reports' }, T.adLook)));
  };
  head(); paint();
  put(body, top, box, low);
  function newUser() {
    const un = h('input', { type: 'text' }), pw = h('input', { type: 'password', autocomplete: 'new-password' }), adm = h('input', { type: 'checkbox' });
    modal(T.newUser, h('div', null, field(T.username, un), field(T.password, pw), h('label.check', null, adm, T.isAdmin)), close => [h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => { const u = await POST('/api/admin/users', { username: un.value, password: pw.value, is_admin: adm.checked }); close(); if (u && u.id) sel = u.id; await reload(); head(); } }, T.create)]);
  }
  async function pwLink(u) {
    const r = await POST('/api/admin/users/' + u.id + '/password-link');
    const url = await passwordLinkURL(r.code);
    modal(T.pwLink + ': ' + u.username, passwordLinkBox(url, r.expires_at), close => [h('button.btn.primary', { onclick: close }, T.close)]);
  }
  function resetPw(u) {
    const pw = h('input', { type: 'password', autocomplete: 'new-password' });
    modal(T.resetPw + ': ' + u.username, field(T.password, pw), close => [h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => { await api('PATCH', '/api/admin/users/' + u.id, { password: pw.value }); close(); aSaid(T.adPwSet(u.username)); } }, T.save)]);
  }
}

function inviteDialog(done) {
  const note = h('input', { type: 'text', placeholder: T.egNote }), uses = h('input', { type: 'number', value: 1, min: 1, max: 100 }), hours = h('input', { type: 'number', value: 72, min: 0 });
  modal(T.newInvite, h('div', null, field(T.note, note), h('div.grid2', null, field(T.uses, uses), field(T.validHours, hours))), close => [h('button.btn', { onclick: close }, T.cancel),
    h('button.btn.primary', { onclick: async () => { await POST('/api/admin/invites', { note: note.value, uses: +uses.value, hours: +hours.value }); close(); done(); } }, T.create)]);
}

async function adminInvites(body) {
  const invs = await GET('/api/admin/invites');
  const base = (await GET('/api/admin/settings')).values.public_url || location.origin;
  const linkOf = c => base.replace(/\/+$/, '') + '/join/' + c; // a path: chat apps show a preview
  put(body, aHead(T.aInvites, T.aLedeInvites, invs.length > 0 && h('button.btn.primary', { onclick: () => inviteDialog(() => adminInvites(body)) }, icon('plus'), T.newInvite)),
    invs.length ? h('div.a-list', null, invs.map(i => h('div.entry.a-invite' + (i.uses_left > 0 ? '' : '.spent'), null,
      qrImg(linkOf(i.code)),
      h('div', null, h('div.code', null, i.code), i.note && h('p.a-invite-note', null, i.note),
        h('p.muted.small', null, T.usesLeft(i.uses_left), i.expires_at ? ` · ${T.expires}: ${new Date(i.expires_at * 1000).toLocaleString(T.locale)}` : ''),
        h('div.url-row', null, h('code.mono', null, linkOf(i.code)), h('button.btn', { onclick: () => copyText(linkOf(i.code)) }, T.copy),
          h('button.btn.danger', { onclick: async () => { if (!await confirmBox(T.confirmDelete(i.note || i.code), T.delete)) return; await api('DELETE', '/api/admin/invites/' + i.code); adminInvites(body); } }, T.delete))))))
      : emptyNote(T.noInvites, T.invitesEmptyHint, h('button.btn.primary', { onclick: () => inviteDialog(() => adminInvites(body)) }, icon('plus'), T.newInvite)));
}

// Admin → Settings → Import: Jellyfin users and watch state. Preview first (reads Jellyfin, writes nothing), then import.
const IMPORT_FORM = 'kinora-jf-import'; // address and path maps are remembered in this browser; the key never is
async function adminImport(body) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(IMPORT_FORM) || '{}'); } catch { /* private mode */ }
  const url = h('input', { type: 'url', placeholder: 'http://192.168.1.10:8096', value: saved.url || '', autocomplete: 'off' });
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: false });
  const maps = h('textarea', { rows: 3, placeholder: '/data/movies => /media/movies', spellcheck: false }, saved.maps || '');
  const out = h('div', { 'aria-live': 'polite' });
  const go1 = h('button.btn.primary', { type: 'submit' }, T.importPreview);
  const parseMaps = () => maps.value.split('\n').map(l => l.split('=>')).filter(p => p.length === 2 && p[0].trim() && p[1].trim())
    .map(([from, to]) => ({ from: from.trim(), to: to.trim() }));
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    try { localStorage.setItem(IMPORT_FORM, JSON.stringify({ url: url.value, maps: maps.value })); } catch { /* ignore */ }
    go1.disabled = true; put(out, h('p.muted', { role: 'status' }, T.importReading));
    try {
      const plan = await POST('/api/admin/import/jellyfin/preview', { url: url.value, api_key: key.value, path_maps: parseMaps() }, { quiet: true });
      showPlan(plan);
    } catch (err) {
      const code = err.body && err.body.code;
      put(out, h('div.a-error', { role: 'alert' }, h('p', null, (code && T.importErr[code]) || err.message), err.body && err.body.detail && h('p.muted.small', null, err.body.detail)));
    } finally { go1.disabled = false; }
  } },
    field(T.importURL, url), field(T.importKey, key, T.importKeyHint), field(T.importMaps, maps, T.importMapsHint), h('div.row-gap', null, go1));
  put(body, aHead(T.aImport, T.aLedeImport), aSplit(T.importJF, T.importJFHint, form), out, ...arrImportSection());

  const method = m => T.importMethod[m] || m;
  const reason = r => T.importReason[r] || r;
  const entryTitle = e => e.kind === 'episode'
    ? `${e.series || ''} ${e.season != null && e.episode != null ? T.ep(e.season, e.episode) : ''} – ${e.title}`
    : e.title + (e.year ? ` (${e.year})` : '');
  const stateText = e => [e.played && T.importPlayed, e.position > 0 && !e.played && T.importResume(fmtTime(e.position)), e.favorite && T.importFav].filter(Boolean).join(', ');

  function showPlan(plan) {
    const picks = {};
    const rows = plan.users.map(u => {
      const box = h('input', { type: 'checkbox', checked: u.action !== 'skip', disabled: u.action === 'skip', 'aria-label': u.name });
      picks[u.jellyfin_id] = box;
      return h('tr', null,
        h('td', null, box),
        tdl('', T.importColJF, h('b', null, u.name), u.is_admin && h('span.muted.small', null, ' (' + T.isAdmin + ')')),
        tdl('', T.importColKinora, T.importAction[u.action] ? T.importAction[u.action].replace('{0}', u.kinora_name) : u.action),
        tdl('', T.importColMatched, String(u.matched)),
        tdl('', T.importColUnmatched, u.unmatched ? h('span.badge.amber', null, String(u.unmatched)) : '0'));
    });
    const details = plan.users.filter(u => u.entries.length).map(u => h('details.a-sec', null,
      h('summary', null, h('b', null, u.name), ' – ', T.importDetails(u.matched, u.unmatched)),
      aTable([T.importColItem, T.importColState, T.importColResult], u.entries.slice(0, 500).map(e => h('tr', null,
        tdl('', T.importColItem, entryTitle(e), e.path && h('div.muted.small.mono', null, e.path)),
        tdl('.muted', T.importColState, stateText(e)),
        tdl('', T.importColResult, e.match
          ? h('span', null, '→ ', e.match.title, e.match.year ? ` (${e.match.year})` : '', h('span.muted.small', null, ' · ' + method(e.method)))
          : h('span.badge.warn', null, reason(e.reason))))), '.a-stack'),
      u.entries.length > 500 && h('p.muted.small', null, T.importMore(u.entries.length - 500))));
    const apply = h('button.btn.primary', { onclick: async () => {
      const users = Object.entries(picks).filter(([, b]) => b.checked && !b.disabled).map(([id]) => id);
      if (!users.length) return toast(T.importNoneSelected, true);
      if (!await confirmBox(T.importConfirm(users.length), T.importApply)) return;
      apply.disabled = true;
      try { await showReport(plan, await POST('/api/admin/import/jellyfin/apply', { plan_id: plan.id, users })); }
      finally { apply.disabled = false; }
    } }, T.importApply);
    const csv = h('a.btn', { href: '/api/admin/import/jellyfin/' + plan.id + '/export.csv', download: '' }, T.importCSV);
    const methods = Object.entries(plan.by_method || {}).map(([m, n]) => `${method(m)}: ${n}`).join(' · ');
    put(out,
      aSec(T.importPreviewTitle(plan.server_name, plan.version), T.importPreviewHint, h('div.row-gap', null, csv, apply),
        h('p', null, T.importTotals(plan.matched, plan.unmatched)), methods && h('p.muted.small', null, methods),
        aTable(['', T.importColJF, T.importColKinora, T.importColMatched, T.importColUnmatched], rows, '.a-stack')),
      ...details);
  }

  async function showReport(plan, rep) {
    const rows = await Promise.all(rep.users.map(async u => h('tr', null,
      tdl('', T.importColJF, h('b', null, u.name)),
      tdl('', T.importColKinora, u.kinora_name || '—', u.created && h('span.badge.amber', null, T.importNew)),
      tdl('', T.importColChanged, String(u.changed)),
      tdl('.muted', T.importColUnchanged, String(u.unchanged)),
      tdl('', T.importColUnmatched, String(u.unmatched)),
      tdl('', T.importColLink, u.error ? h('span.badge.warn', null, srv(u.error))
        : u.password_code ? passwordLinkBox(await passwordLinkURL(u.password_code), u.password_expires) : h('span.muted', null, T.importHasPassword)))));
    put(out, aSec(T.importDone(rep.changed), T.importDoneHint, h('div.row-gap', null,
      h('a.btn', { href: '/api/admin/import/jellyfin/' + plan.id + '/export.csv', download: '' }, T.importCSV),
      h('button.btn', { onclick: () => showPlan(plan) }, T.importBack)),
    aTable([T.importColJF, T.importColKinora, T.importColChanged, T.importColUnchanged, T.importColUnmatched, T.importColLink], rows, '.a-stack')));
  }
}

// Sonarr / Radarr / Prowlarr: followed series and wanted films, quality profiles, indexers, clients, root folders
const ARR_FORM = 'kinora-arr-import';
function arrImportSection() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(ARR_FORM) || '{}'); } catch { /* private mode */ }
  const app = h('select', null, [['sonarr', 'Sonarr'], ['radarr', 'Radarr'], ['prowlarr', 'Prowlarr']].map(([v, l]) => h('option', { value: v, selected: saved.app === v }, l)));
  const url = h('input', { type: 'url', placeholder: 'http://192.168.1.10:8989', value: saved.url || '', autocomplete: 'off' });
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: false });
  const maps = h('textarea', { rows: 3, placeholder: '/tv => /media/shows', spellcheck: false }, saved.maps || '');
  const out = h('div', { 'aria-live': 'polite' });
  const go1 = h('button.btn.primary', { type: 'submit' }, T.importPreview);
  const parseMaps = () => maps.value.split('\n').map(l => l.split('=>')).filter(p => p.length === 2 && p[0].trim() && p[1].trim())
    .map(([from, to]) => ({ from: from.trim(), to: to.trim() }));
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    try { localStorage.setItem(ARR_FORM, JSON.stringify({ app: app.value, url: url.value, maps: maps.value })); } catch { /* ignore */ }
    go1.disabled = true; put(out, h('p.muted', { role: 'status' }, T.importReading));
    try { showPlan(await POST('/api/admin/import/arr/preview', { app: app.value, url: url.value, api_key: key.value, path_maps: parseMaps() }, { quiet: true })); }
    catch (err) {
      const code = err.body && err.body.code;
      put(out, h('div.a-error', { role: 'alert' }, h('p', null, (code && T.arrErr[code]) || err.message), err.body && err.body.detail && h('p.muted.small', null, err.body.detail)));
    } finally { go1.disabled = false; }
  } }, field(T.arrApp, app), field(T.arrURL, url), field(T.importKey, key, T.importKeyHint), field(T.importMaps, maps, T.arrMapsHint), h('div.row-gap', null, go1));

  const act = (a, reason) => h('span' + (a === 'skip' ? '.badge.warn' : a === 'create' || a === 'request' || a === 'follow' ? '.badge.amber' : '.muted'), null,
    (T.arrAction[a] || a) + (reason ? ' – ' + (T.arrReason[reason] || reason) : ''));
  const notes = n => (n || []).map(x => h('div.muted.small', null, T.arrNote[x] || x));
  const res = r => r === 0 ? T.arrResUnknown : r + 'p';

  function showPlan(plan) {
    const titles = plan.app === 'sonarr' ? plan.series : plan.movies;
    const secs = [
      ['profiles', T.arrSecProfiles, plan.profiles, [T.arrColName, T.arrColResult, T.arrColDetails], p => [
        tdl('', T.arrColName, h('b', null, p.name)), tdl('', T.arrColResult, act(p.action)),
        tdl('', T.arrColDetails, h('div', null, p.profile.resolutions.map(res).join(' > '),
          p.profile.upgrade ? ' · ' + T.arrUpgrade(res(p.profile.cutoff_resolution) + ' ' + (p.profile.cutoff_source || '')) : ''), notes(p.notes))]],
      ['folders', T.arrSecFolders, plan.folders, [T.arrColPath, T.arrColResult], f => [
        tdl('', T.arrColPath, h('code.mono', null, f.path), f.mapped !== f.path && h('div.muted.small.mono', null, '→ ' + f.mapped)), tdl('', T.arrColResult, act(f.action, f.reason))]],
      ['clients', T.arrSecClients, plan.clients, [T.arrColName, T.arrColURL, T.arrColResult], x => [
        tdl('', T.arrColName, h('b', null, x.name), x.kind && h('span.muted.small', null, ' ' + x.kind)),
        tdl('', T.arrColURL, x.url && h('code.mono', null, x.url), x.category && h('div.muted.small', null, T.arrCategory(x.category))),
        tdl('', T.arrColResult, act(x.action, x.reason), notes(x.notes))]],
      ['indexers', T.arrSecIndexers, plan.indexers, [T.arrColName, T.arrColURL, T.arrColResult], x => [
        tdl('', T.arrColName, h('b', null, x.name), x.kind && h('span.muted.small', null, ' ' + x.kind)),
        tdl('', T.arrColURL, x.url && h('code.mono', null, x.url)), tdl('', T.arrColResult, act(x.action, x.reason), notes(x.notes))]],
      ['titles', plan.app === 'sonarr' ? T.arrSecSeries : T.arrSecMovies, titles, [T.arrColTitle, T.arrColResult], x => [
        tdl('', T.arrColTitle, x.title + (x.year ? ` (${x.year})` : ''),
          x.monitor && h('div.muted.small', null, T.arrMonitor[x.monitor] + (x.seasons && x.seasons.length ? ': ' + x.seasons.join(', ') : ''))),
        tdl('', T.arrColResult, act(x.action, x.reason))]],
    ].filter(([, , list]) => list && list.length);
    const picks = {};
    const count = list => list.filter(x => x.action !== 'skip' && x.action !== 'existing' && x.action !== 'link').length;
    const blocks = secs.map(([id, title, list, cols, row]) => {
      const box = picks[id] = h('input', { type: 'checkbox', checked: count(list) > 0, 'aria-label': title, onclick: e => e.stopPropagation() });
      return h('details.a-sec', { open: list.length <= 12 },
        h('summary.arr-sum', null, box, h('b', null, title), h('span.muted', null, T.arrSecCount(count(list), list.length))),
        aTable(cols, list.slice(0, 400).map(x => h('tr', null, row(x))), '.a-stack'),
        list.length > 400 && h('p.muted.small', null, T.importMore(list.length - 400)));
    });
    const apply = h('button.btn.primary', { onclick: async () => {
      const sections = Object.entries(picks).filter(([, b]) => b.checked).map(([id]) => id);
      if (!sections.length) return toast(T.importNoneSelected, true);
      if (!await confirmBox(T.arrConfirm, T.importApply)) return;
      apply.disabled = true;
      try { await POST('/api/admin/import/arr/apply', { plan_id: plan.id, sections }); follow(plan); }
      catch { apply.disabled = false; }
    } }, T.importApply);
    put(out, aSec(T.arrPreviewTitle(plan.app[0].toUpperCase() + plan.app.slice(1), plan.version), T.arrPreviewHint, h('div.row-gap', null, apply),
      (plan.blockers || []).map(b => h('div.a-error', { role: 'alert' }, h('p', null, T.arrReason[b] || b)))), ...blocks);
  }

  // the import runs in the background; this shows its progress until it ends
  async function follow(plan) {
    const bar = h('div'), info = h('div');
    put(out, aSec(T.arrRunning, null, null, bar, info));
    for (;;) {
      let r;
      try { r = await GET('/api/admin/import/arr/' + plan.id, { quiet: true }); } catch { return; }
      const p = r.progress || { done: 0, total: 0, counts: {}, errors: [] };
      put(bar, aBar(p.done, p.total), h('p.muted.small', null, `${p.done} / ${p.total}`));
      const counts = Object.entries(p.counts).filter(([k]) => !k.endsWith(':skip')).map(([k, n]) => {
        const [sec, a] = k.split(':');
        return h('li', null, `${T.arrSecName[sec] || sec}: ${T.arrAction[a] || a} × ${n}`);
      });
      put(info, counts.length > 0 && h('ul', null, counts),
        p.errors.length > 0 && h('div', null, h('p', null, h('b', null, T.arrErrors(p.errors.length))),
          h('ul', null, p.errors.slice(0, 100).map(e => h('li', null, `${e.name}: ${T.arrReason[e.error] || srv(e.error)}`)))));
      if (!p.running && r.started) { out.querySelector('h2').textContent = T.arrDone; return; }
      await new Promise(res => setTimeout(res, 1000));
      if (!out.isConnected) return;
    }
  }
  return [aSplit(T.arrTitle, T.arrHint, form), out];
}

async function adminConnect(body) {
  const c = await GET('/api/admin/connect');
  const card = (title, url, sub) => h('div.conn-card', null, qrImg(url),
    h('div', null, h('b', null, title), sub && h('p.muted.small', null, sub), h('div.url-row', null, h('code.mono', { title: url }, url), h('button.btn', { onclick: () => copyText(url) }, T.copy))));
  const kindLabel = { lan: T.lan, tailscale: 'Tailscale', other: T.otherNet };
  put(body, aHead(T.aConnect, T.connectLede),
    aSec(T.aAddresses, !c.public_url && T.noPublic, !c.public_url && h('a.btn.ghost', { href: '#/admin/settings' }, T.aSettings + ' →'),
      h('div.conn-grid', null, c.public_url && card(T.publicUrl, c.public_url), c.addresses.map(a => card(kindLabel[a.kind] + ' (' + a.iface + ')', a.url))),
      c.in_container && h('p.muted.small', { class: 'mt3' }, T.inDocker)),
    aSec(T.aRemote, T.aRemoteHint, null, remoteGuides()));
}

// how to reach the server from outside: Tailscale, Cloudflare Tunnel, a reverse proxy (Admin → Settings → Connect and the wizard)
function remoteGuides() {
  const opt = (title, ...kids) => h('details.a-opt', null, h('summary', null, title), h('div.a-opt-b', null, ...kids));
  return h('div.a-opts', null,
    opt(T.tsTitle, h('p', null, T.tsHint),
      h('pre.code', null, 'TS_AUTHKEY=tskey-... docker compose -f docker-compose.yml -f docker-compose.tailscale.yml up -d')),
    opt(T.cfTitle, h('p', null, T.cfHint),
      h('pre.code', null, 'CF_TUNNEL_TOKEN=... docker compose -f docker-compose.yml -f docker-compose.cloudflared.yml up -d'), h('p.muted.small', null, T.cfPublic)),
    opt(T.proxyTitle, h('p', null, T.proxyHint),
      h('pre.code', null, T.exampleHost + ' {\n  reverse_proxy 127.0.0.1:8096\n}'),
      h('pre.code', null, 'location / {\n  proxy_pass http://127.0.0.1:8096;\n  proxy_http_version 1.1;\n  proxy_set_header Upgrade $http_upgrade;\n  proxy_set_header Connection "upgrade";\n  proxy_set_header Host $host;\n  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n  proxy_set_header X-Forwarded-Proto $scheme;\n  proxy_buffering off;\n  client_max_body_size 0;\n}')));
}

async function adminDevices(body) {
  const r = await GET('/api/admin/devices');
  put(body, aHead(T.aDevices, T.aLedeDevices),
    r.devices.length ? h('div.a-list', null, h('p.a-count', null, T.aDevicesN(r.devices.length)), r.devices.map(d => deviceRow(d, () => adminDevices(body), true))) : emptyNote(T.aNoDevices));
}

// Watch party chat lines members reported. Deleting the sender's account (Users) removes them;
// closing a report only takes it off this list.
async function adminReports(body) {
  const r = await GET('/api/admin/party-reports');
  const row = p => h('div.entry', null, h('div', null,
    h('p', null, h('strong', null, p.sender_name), p.sender_login && h('span.muted', null, ' (' + p.sender_login + ')'), ': ', p.text),
    h('p.muted.small', null, [T.aReportBy(p.reporter_name), p.reason, T.aReportRoom(p.room), ago(Date.now() / 1000 - Date.parse(p.created_at) / 1000)].filter(Boolean).join(' · '))),
    h('span.row-gap', null,
      p.sender_user > 0 && h('a.btn.ghost', { href: '#/admin/people', onclick: () => { state.adminUser = p.sender_user; } }, T.aUsers + ' →'),
      h('button.btn', { onclick: async () => { await api('DELETE', '/api/admin/party-reports/' + p.id); toast(T.aReportClosed); adminReports(body); } }, T.aReportClose)));
  put(body, aHead(T.aReports, T.aLedeReports),
    r.reports.length ? h('div.a-list', null, h('p.a-count', null, T.aReportsN(r.reports.length)), r.reports.map(row)) : emptyNote(T.aNoReports));
}

// ------------------------------------------------------------------ languages (export, import, edit, add)
const clone = v => JSON.parse(JSON.stringify(v));
const getPath = (o, p) => p.reduce((a, k) => (a == null ? undefined : a[k]), o);
// Editable leaves of a strings object: [path, value]. Plural forms follow the language's own plural rules.
function langLeaves(o, locale) {
  const out = [];
  let cats = ['one', 'other'];
  try { cats = new Intl.PluralRules(locale).resolvedOptions().pluralCategories; } catch { /* keep default */ }
  const walk = (v, p) => {
    if (typeof v === 'string') { out.push(p); return; }
    if ((p.length === 1 || (p.length === 2 && p[0] === 'app')) && isPluralVal(v)) {
      const forms = [...Object.keys(v).filter(k => k.startsWith('=')), ...cats.filter(c => c !== 'other'), 'other'];
      for (const f of new Set(forms)) out.push([...p, f]);
      return;
    }
    if (p[0] === 'srvRe' && p.length === 1 && Array.isArray(v)) { v.forEach((e, i) => Array.isArray(e) && out.push(['srvRe', i, 1])); return; }
    if (Array.isArray(v)) v.forEach((e, i) => walk(e, [...p, i]));
    else if (isObj(v)) for (const [k, e] of Object.entries(v)) walk(e, [...p, k]);
  };
  for (const [k, v] of Object.entries(o)) if (!['kinora_language', 'code', 'name'].includes(k)) walk(v, [k]);
  return out;
}
const langFull = code => langChain(code).reduce(mergeStrings, {});
const langOwn = code => (I18N[code] && I18N[code].strings) || {};
// A row counts as translated when it has text; an extra plural form may stay empty while "other" is set.
const langDone = (own, p) => {
  const v = getPath(own, p);
  if (typeof v === 'string' && v !== '') return true;
  const parent = getPath(own, p.slice(0, -1)), f = String(p[p.length - 1]);
  return p.length > 1 && isPluralVal(parent) && !!parent.other && f !== 'other' && !f.startsWith('=');
};
function langStats(code) {
  const own = langOwn(code), rows = langLeaves(langFull(code), own.locale || code);
  const done = rows.filter(p => langDone(own, p)).length;
  return { done, total: rows.length, pct: rows.length ? Math.floor(done / rows.length * 100) : 100 };
}
function downloadJSON(name, data) {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1) + '\n'], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const langExport = code => ({ kinora_language: 1, code, name: I18N[code].name, strings: code === 'hu' ? clone(langOwn('hu')) : langFull(code) });
async function saveLang(code, name, strings) {
  await api('PUT', '/api/admin/languages/' + encodeURIComponent(code), { kinora_language: 1, code, name, strings });
  toast(T.langSavedReload);
  setTimeout(() => location.reload(), 600);
}

async function adminLangs(body) {
  const file = h('input.hidden', { type: 'file', accept: 'application/json,.json', onchange: async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    let d;
    try { d = JSON.parse(await f.text()); } catch { d = null; }
    if (!d || !isObj(d.strings) || typeof d.code !== 'string' || typeof d.name !== 'string' || (d.kinora_language && d.kinora_language !== 1)) { toast(T.langBadFile, true); return; }
    const code = d.code.trim().toLowerCase();
    if (I18N[code] && !(await askYes(T.langOverwrite(I18N[code].name), T.langImport))) return;
    try { await saveLang(code, d.name, d.strings); } catch (err) { toast(err.message, true); }
  } });
  const row = code => {
    const l = I18N[code], st = langStats(code);
    const kind = l.builtin ? (l.custom ? T.langModified : T.langBuiltin) : T.langAdded;
    return h('tr', null,
      tdl('', null, h('b', { lang: code }, l.name), h('div.small.muted.mono', null, code)),
      tdl('.small', T.langType, kind),
      tdl('', T.langProgress, h('div.pct' + (st.pct === 100 ? '.ok' : ''), null, h('div.bar', null, h('i', { style: { width: st.pct + '%' } })), T.langComplete(st.pct))),
      h('td.acts', null, h('div.row-gap', null,
        h('button.btn', { onclick: () => langEditor(body, code) }, T.edit),
        h('button.btn', { onclick: () => downloadJSON('kinora-' + code + '.json', langExport(code)) }, T.langExport),
        l.custom && h('button.btn.danger', { onclick: async () => {
          if (!(await askYes(l.builtin ? T.langResetAsk(l.name) : T.confirmDelete(l.name), l.builtin ? T.langReset : T.delete))) return;
          await api('DELETE', '/api/admin/languages/' + encodeURIComponent(code));
          toast(T.langSavedReload);
          setTimeout(() => location.reload(), 600);
        } }, l.builtin ? T.langReset : T.delete))));
  };
  put(body, aHead(T.aLangs, T.langsLede, h('button.btn', { onclick: () => file.click() }, T.langImport), h('button.btn.primary', { onclick: () => newLangDialog(body) }, icon('plus'), T.langNew)), file,
    aTable([T.language, T.langType, T.langProgress, ''], LANGS.map(([c]) => row(c)), '.a-stack'),
    h('p.a-foot-note', null, T.langFormatHint('{0}', '{1}')));
}

function askYes(text, yes) {
  return new Promise(res => {
    modal(text, null, close => [h('button.btn', { onclick: () => { close(); res(false); } }, T.cancel), h('button.btn.primary', { onclick: () => { close(); res(true); } }, yes)]);
  });
}

function newLangDialog(body) {
  const code = h('input', { type: 'text', required: true, maxlength: 12, placeholder: 'fr, pt-br', autocapitalize: 'off', spellcheck: 'false' });
  const name = h('input', { type: 'text', required: true, maxlength: 40, placeholder: 'Français' });
  const locale = h('input', { type: 'text', maxlength: 20, placeholder: 'fr-FR', autocapitalize: 'off', spellcheck: 'false' });
  const from = h('select', null, h('option', { value: '' }, T.langFromEmpty), LANGS.map(([c, n]) => h('option', { value: c }, n)));
  const err = h('p.bad.small');
  modal(T.langNew, h('div', null,
    h('label.field', null, h('span', null, T.langCode), code), h('label.field', null, h('span', null, T.langName), name),
    h('label.field', null, h('span', null, T.langLocale), locale), h('label.field', null, h('span', null, T.langCopyFrom), from), err),
  close => [h('button.btn', { onclick: close }, T.cancel), h('button.btn.primary', { onclick: async () => {
    const c = code.value.trim().toLowerCase(), n = name.value.trim();
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(c)) { err.textContent = srv('érvénytelen nyelvkód (pl. fr vagy pt-br)'); return; }
    if (!n) { err.textContent = srv('a nyelv neve 1–40 karakter lehet'); return; }
    if (I18N[c]) { err.textContent = T.langExists; return; }
    const strings = from.value ? clone(from.value === 'hu' ? langOwn('hu') : langFull(from.value)) : {};
    const loc = locale.value.trim() || c;
    strings.locale = okLocale(loc) ? loc : c;
    try { await saveLang(c, n, strings); close(); } catch (e) { err.textContent = e.message; }
  } }, T.langCreate)]);
}

function langEditor(body, code) {
  const l = I18N[code];
  const own = clone(langOwn(code));
  const full = langFull(code);
  // what an empty field falls back to, and the text a translator works from
  const fallback = langChain(code).slice(0, -1).reduce(mergeStrings, {});
  const refCode = code === 'en' ? 'hu' : 'en';
  const ref = langFull(refCode);
  const paths = langLeaves(full, own.locale || code);
  const name = h('input', { type: 'text', value: l.name, maxlength: 40, 'aria-label': T.langName });
  const q = h('input', { type: 'search', placeholder: T.langSearch, 'aria-label': T.langSearch });
  const onlyMissing = h('input', { type: 'checkbox' });
  const count = h('span.small.muted');
  const fields = paths.map(p => {
    const v = getPath(own, p);
    // "srv" and "app" are keyed by their Hungarian text; for "app", show English to other languages where there is one
    const refText = p[0] === 'srvRe' ? getPath(full, ['srvRe', p[1], 0]) : p[0] === 'srv' ? p[1]
      : p[0] === 'app' ? (code === 'en' ? p[1] : (typeof getPath(ref, p) === 'string' ? getPath(ref, p) : p[1])) : getPath(ref, p);
    const fb = getPath(fallback, p);
    const long = String(refText || fb || '').length > 70;
    const input = h(long ? 'textarea' : 'input', { type: long ? null : 'text', value: typeof v === 'string' ? v : '', placeholder: typeof fb === 'string' ? fb : '', rows: long ? 2 : null, spellcheck: 'true', lang: code, 'aria-label': p.join('.') });
    const label = p[0] === 'srv' ? 'srv' : p[0] === 'srvRe' ? 'srvRe ' + p[1] : p[0] === 'app' ? (p.length > 2 ? 'app.' + p[2] : 'app') : p.join('.');
    const tr = h('tr', null, h('td.mono.small', null, label), h('td.small.muted', { lang: refCode }, refText == null ? '' : String(refText)), h('td', null, input));
    const form = String(p[p.length - 1]);
    return { p, input, tr, optional: p.length > 1 && isPluralVal(getPath(full, p.slice(0, -1))) && form !== 'other' && !form.startsWith('='), hay: (label + ' ' + (p[0] === 'app' ? p[1] + ' ' : '') + (refText || '') + ' ' + (fb || '')).toLowerCase() };
  });
  const filter = () => {
    const s = q.value.trim().toLowerCase();
    let n = 0;
    for (const f of fields) { const show = (!s || f.hay.includes(s) || f.input.value.toLowerCase().includes(s)) && (!onlyMissing.checked || !(f.input.value || (f.optional && fields.some(o => o.p.length === f.p.length && o.p.slice(0, -1).join('\x00') === f.p.slice(0, -1).join('\x00') && o.p[o.p.length - 1] === 'other' && o.input.value)))); f.tr.classList.toggle('hidden', !show); if (show) n++; }
    count.textContent = T.langRows(n);
  };
  q.addEventListener('input', filter);
  onlyMissing.addEventListener('change', filter);
  const collect = () => {
    const out = clone(own);
    // server-message patterns: keep the ones that have a translation here
    out.srvRe = fields.filter(f => f.p[0] === 'srvRe' && f.input.value).map(f => [getPath(full, ['srvRe', f.p[1], 0]), f.input.value]);
    if (!out.srvRe.length) delete out.srvRe;
    for (const { p, input } of fields) {
      if (p[0] === 'srvRe') continue;
      const v = input.value;
      let o = out;
      for (let i = 0; i < p.length - 1; i++) {
        if (o[p[i]] == null || typeof o[p[i]] !== 'object') {
          if (!v) { o = null; break; }
          const r = getPath(full, p.slice(0, i + 1));
          o[p[i]] = Array.isArray(r) ? clone(r) : {};
        }
        o = o[p[i]];
      }
      if (!o) continue;
      const k = p[p.length - 1];
      if (v) o[k] = v;
      else if (!Array.isArray(o)) delete o[k];
    }
    // a plural form set needs "other"; borrow it from another form rather than drop the translation
    for (const v of [...Object.values(out), ...(isObj(out.app) ? Object.values(out.app) : [])]) {
      if (!isObj(v) || !Object.keys(v).length || !Object.keys(v).every(x => PLURAL_KEY.test(x))) continue;
      if (!v.other) v.other = Object.values(v).find(Boolean);
    }
    if (isObj(out.app)) for (const [k, v] of Object.entries(out.app)) if (isObj(v) && !Object.keys(v).length) delete out.app[k];
    for (const k of ['srv', 'app', 'sortLabels', 'ruleFields', 'kindOpts', 'langNames', 'platforms', 'editions']) if (isObj(out[k]) && !Object.keys(out[k]).length) delete out[k];
    return out;
  };
  put(body, h('div.a-crumb', null, h('button.btn.ghost', { onclick: () => adminLangs(body) }, '← ' + T.aLangs)),
    aHead([l.name, ' ', h('span.badge.a-code', null, code)], T.langEditorHint('{0}', '{1}')),
    h('div.a-toolbar', null, h('label.field', null, h('span', null, T.langName), name), h('label.field.grow', null, h('span', null, T.langSearch), q),
      h('label.check', null, onlyMissing, T.langOnlyMissing), count),
    h('table.tbl.lang-tbl', null, h('thead', null, h('tr', null, h('th', null, T.langKey), h('th', null, I18N[refCode] ? I18N[refCode].name : refCode), h('th', null, l.name))),
      h('tbody', null, fields.map(f => f.tr))),
    h('div.row-gap.lang-save', null,
      h('button.btn.primary', { onclick: async e => { e.target.disabled = true; try { await saveLang(code, name.value.trim() || l.name, collect()); } catch (err) { toast(err.message, true); e.target.disabled = false; } } }, T.save),
      h('button.btn', { onclick: () => downloadJSON('kinora-' + code + '.json', { kinora_language: 1, code, name: name.value.trim() || l.name, strings: collect() }) }, T.langExport)));
  filter();
}

async function uploadLogo(variant, file) {
  const res = await fetch('/api/admin/branding/logo?variant=' + variant, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(srv(data.error) || 'HTTP ' + res.status);
  state.branding = data;
  applyBranding();
  return data;
}

// ------------------------------------------------------------------ settings
// Groups on the left, the chosen one on the right; the search also finds what lives on the other pages.
const SET_GROUPS = () => [['general', T.setGeneral, T.adSumGeneral], ['access', T.adAccess, T.adSumAccess], ['look', T.aLook, T.adSumLook], ['languages', T.aLangs, T.adSumLangs],
  ['connect', T.aConnect, T.adSumConnect], ['import', T.aImport, T.adSumImport], ['system', T.adSystem, T.adSumSystem]];
// what the search finds: [words, name, address]
const setIndex = () => [
  ['general', T.serverName], ['general', T.publicUrl], ['general', T.scanInterval],
  ['access', T.qcEnabled], ['access', T.discEnabled], ['access', T.pushEnabled], ['access', T.pushRelayUrl], ['access', T.jfCompat],
  ['look', T.accent], ['look', T.adLogo], ['languages', T.aLangs, T.langExport + ' ' + T.langImport], ['connect', T.aConnect, 'QR ' + T.aAddresses], ['connect', T.aRemote, 'Tailscale Cloudflare proxy'],
  ['import', 'Jellyfin'], ['import', 'Sonarr, Radarr, Prowlarr'], ['system', T.adUpdate, 'beta ' + T.updChannel], ['system', T.backupTitle, T.backup], ['system', T.wizReopenTitle],
].map(([g, name, more]) => ({ name, words: name + ' ' + (more || ''), href: '#/admin/settings/' + g, group: g })).concat([
  ['library', T.aLibs, T.libPath + ' ' + T.scan], ['library/data', T.tmdbKey, 'TMDB'], ['library/data', T.omdbKey, 'OMDb IMDb Rotten'], ['library/data', T.osKey, 'OpenSubtitles ' + T.osUser], ['library/data', T.metaLang], ['library/data', T.watchRegion], ['library/data', T.refreshMeta],
  ['library/data', T.segDetection, T.aSegments], ['library/data', T.tpEnabled, T.aTrickplay], ['playback/encoder', T.encSetting, 'encoder NVENC VA-API Quick Sync ' + T.aTranscode], ['playback/encoder', T.codecSetting, 'HEVC AV1 H.264'], ['playback/encoder', T.hwTest],
  ['people', T.aUsers, T.resetPw + ' ' + T.isAdmin], ['people/invites', T.aInvites], ['people/devices', T.aDevices], ['people/reports', T.aReports],
  ['acquire/sources', T.acqIndexers, 'Torznab Jackett Prowlarr FlareSolverr'], ['acquire/sources', T.acqClients, ACQ_CLIENT_KINDS.map(k => k[1]).join(' ')], ['acquire/sources', T.acqProfile, T.profiles], ['acquire/sources', T.reqSettings, T.reqQuota],
].map(([p, name, more]) => ({ name, words: name + ' ' + (more || ''), href: '#/admin/' + p, page: p.split('/')[0] })));
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function adminSettings(body, sub) {
  const groups = SET_GROUPS(), cur = (groups.find(g => g[0] === sub) || groups[0])[0], pageName = Object.fromEntries(ADMIN_PAGES());
  const s = await GET('/api/admin/settings');
  state.branding = await GET('/api/branding').catch(() => state.branding);
  const q = h('input', { type: 'search', placeholder: T.adFindPh, 'aria-label': T.adFind, autocomplete: 'off' });
  const nav = h('nav.a-setnav', { 'aria-label': T.aSettings }, groups.map(([k, l, sum]) => h('a' + (k === cur ? '.on' : ''), { href: '#/admin/settings/' + k, 'aria-current': k === cur && 'page' }, h('b', null, l), h('span.a-sub', null, sum))));
  const found = h('div.a-found', { role: 'status', hidden: true });
  const index = setIndex().map(e => ({ ...e, words: plain(e.words) }));
  q.addEventListener('input', () => {
    const w = plain(q.value).split(/\s+/).filter(Boolean);
    nav.hidden = w.length > 0; found.hidden = !w.length;
    if (!w.length) return;
    const hits = index.filter(e => w.every(x => e.words.includes(x))), here = hits.filter(e => e.group), other = hits.filter(e => e.page);
    const row = (e, where) => h('a', { href: e.href, onclick: () => { if (location.hash === e.href) route(); } }, h('b', null, e.name), h('span.a-sub', null, where));
    put(found, here.map(e => row(e, groups.find(g => g[0] === e.group)[1])), other.length > 0 && h('h3', null, T.adElsewhere), other.map(e => row(e, T.adOpensIn(pageName[e.page]))), !hits.length && h('p.a-quiet', null, T.adNothing));
  });
  const pane = h('div.a-pane');
  put(body, h('div.a-set', null, h('div.a-set-side', null, h('h1', null, T.aSettings), searchField(q, 'a-find'), nav, found), pane));
  const on = nav.querySelector('.on');
  if (nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  if (matchMedia('(max-width: 860px)').matches && sub) pane.scrollIntoView();
  aLevel = 'h2'; // the pages shown in the pane are parts of this one
  await { general: setGeneral, access: setAccess, look: setLook, languages: adminLangs, connect: adminConnect, import: adminImport, system: setSystem }[cur](pane, s);
}

// How the sign-in looks on a TV, following the fields as they are typed in.
function tvPreview(s) {
  const name = h('b', null, s.values.server_name || T.appName), brand = h('span.a-tv-brand', null, state.branding && state.branding.logo_dark ? h('img', { src: state.branding.logo_dark + '?v=' + Date.now(), alt: '' }) : T.appName);
  const how = h('span');
  const code = on => put(how, on ? [h('span.a-sub', null, T.adTvCode), h('span.a-tv-code', null, '4F7 K2D')] : [h('span.a-tv-in', null, T.username), h('span.a-tv-in', null, T.password)]);
  code(s.values.quickconnect_enabled !== '0');
  const back = h('div.a-tv-art');
  GET('/api/items?kind=movie&sort=added&order=desc&limit=1', { quiet: true }).then(r => { if (r.items && r.items[0]) put(back, aArt(r.items[0])); }).catch(() => {});
  return { el: h('figure.a-tv', null, h('div.a-tv-screen', { 'aria-hidden': 'true' }, back, h('div.a-tv-b', null, brand, name, how)), h('figcaption.a-sub', null, T.adTvHint)),
    name: v => { name.textContent = v || T.appName; }, code };
}

async function setGeneral(pane, s) {
  const tv = tvPreview(s);
  put(pane, aHead(T.setGeneral), tv.el, h('div.a-form', null, aText(s, 'server_name', T.serverName, { oninput: v => { tv.name(v); state.status = null; } }),
    aText(s, 'public_url', T.publicUrl, { type: 'url', hint: T.adUrlHint, attrs: { placeholder: 'https://' + T.exampleHost } }), aText(s, 'scan_interval_min', T.scanInterval, { type: 'number', hint: T.setScanningHint, attrs: { min: 0, max: 10080 } })));
}
async function setAccess(pane, s) {
  const tv = tvPreview(s);
  put(pane, aHead(T.adAccess), tv.el, aToggle(s, 'quickconnect_enabled', T.qcEnabled, T.adQcSub, () => { state.status = null; tv.code(s.values.quickconnect_enabled !== '0'); }),
    aToggle(s, 'discovery_enabled', T.discEnabled, T.adDiscSub), aToggle(s, 'push_enabled', T.pushEnabled, T.adPushSub),
    aToggle(s, 'jellyfin_compat', T.jfCompat, T.setJellyfinHint + ' ' + (s.jellyfin_compat_addr ? T.jfCompatPort(s.jellyfin_compat_addr) : T.jfCompatNoEnv)),
    h('div.a-form', null, aText(s, 'push_relay_url', T.pushRelayUrl, { type: 'url', hint: T.pushRelayHint })));
}
async function setLook(pane, s) {
  const again = async () => { state.branding = await GET('/api/branding').catch(() => state.branding); applyBranding(); if (pane.isConnected) setLook(pane, await GET('/api/admin/settings')); };
  const tv = tvPreview(s), b = state.branding || {}, locked = s.env.brand_accent, cur = (s.values.brand_accent || '#f0b44c').toLowerCase();
  const save = v => aSave({ brand_accent: v }, T.adSaved(T.accent), again).catch(() => {});
  const own = h('input', { type: 'color', value: cur, disabled: !!locked, 'aria-label': T.adOwnColor, oninput: () => setAccent(own.value), onchange: () => save(own.value) });
  const colors = [['', '#f0b44c'], ['#e07a5f', '#e07a5f'], ['#8fc27a', '#8fc27a'], ['#6fb1c9', '#6fb1c9'], ['#b79ae0', '#b79ae0'], ['#efe7da', '#efe7da']];
  const slot = (variant, label) => {
    const url = variant === 'dark' ? b.logo_dark : b.logo_light;
    const file = h('input.hidden', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', onchange: async e => {
      if (!e.target.files[0]) return;
      try { await uploadLogo(variant, e.target.files[0]); aSaid(T.adSaved(T.adLogo)); again(); } catch (err) { toast(err.message, true); }
    } });
    return h('div.logo-slot', null, h('span.small.muted', null, label),
      h('div.logo-preview.' + variant, null, url ? h('img', { src: url + '?v=' + Date.now(), alt: label }) : h('span.muted.small', null, T.noLogo)),
      h('div.row-gap', null, h('button.btn', { type: 'button', onclick: () => file.click() }, T.uploadLogo), file,
        url && h('button.btn.danger', { type: 'button', onclick: async () => {
          if (!await confirmBox(T.adLogoAsk, T.removeLogo)) return;
          state.branding = await api('DELETE', '/api/admin/branding/logo?variant=' + variant); again();
        } }, T.removeLogo)));
  };
  put(pane, aHead(T.aLook), tv.el, h('h3', null, T.accent), h('div.a-colors', { role: 'group', 'aria-label': T.accent }, colors.map(([v, c]) => {
    const on = cur === c;
    return h('button' + (on ? '.on' : ''), { type: 'button', disabled: !!locked, 'aria-pressed': String(on), 'aria-label': v ? c : T.defaultAccent, title: v ? c : T.defaultAccent, style: { background: c }, onclick: () => save(v) }, on && icon('check'));
  }), own), locked && h('p.a-sub', null, T.envLocked(locked)),
  h('h3', null, T.adLogo), h('p.a-sub', null, T.logoHint), h('div.logo-slots', null, slot('dark', T.logoDark), slot('light', T.logoLight)));
}
async function setSystem(pane) {
  const part = aPart('div', ({ version, update, uptime, meta }) => [aH2('Kinora'), verLine(version, update, async btn => { btn.disabled = true; try { await POST('/api/admin/update-check'); } catch { /* the line says it */ } part.again(); again(); },
    async btn => {
      if (!await confirmBox(T.updConfirm(update.latest), T.updNow, h('p.muted', null, T.updConfirmBody))) return;
      btn.disabled = true;
      try { await POST('/api/admin/update-apply'); updWait = { target: update.latest, since: Date.now() }; } catch { /* api() already showed the error */ }
      part.again(); again();
    },
    async (sel, channel) => { sel.disabled = true; try { await POST('/api/admin/update-channel', { channel }); await POST('/api/admin/update-check'); } catch { /* shown */ } part.again(); again(); }),
  h('p.a-sub', null, T.adUp(uptime) + ' ' + meta)]);
  put(pane, aHead(T.adSystem), part.el, h('div', null, aH2(T.backupTitle), h('p', null, T.adBackupSub), h('a.btn', { href: '/api/admin/backup', download: '' }, icon('dl'), T.backup)),
    h('div', null, aH2(T.wizReopenTitle), h('p', null, T.wizReopenHint), h('a.btn', { href: '#/setup/' + WIZ[0] }, T.wizReopen)));
  const again = await aPoll(5000, first => GET('/api/admin/dashboard', { quiet: !first }), d => { updateAnswered(d); part.show({ version: d.version, update: d.update, uptime: aUptime(d.uptime_sec), meta: `${d.os}, ${d.go}` }); });
}

// ------------------------------------------------------------------ the pipeline: a title goes from the request to the library
async function adminAcquire(body) {
  const set = await GET('/api/admin/acquire/settings');
  if (!set.enabled && !set.indexers.length && !set.clients.length) {
    put(body, aHead(T.aGroupAcquire, T.acqModuleHint), emptyNote(T.adAcqOff, T.adAcqOffHint, h('a.btn.primary', { href: '#/admin/acquire/sources' }, T.aAcqSettings)));
    return;
  }
  const head = aPart('header.a-head', n => [h('div.a-head-t', null, h('h1', null, n ? T.adOnWay(n) : T.adNoneOnWay), h('p.a-lede', null, T.adAcqLede)),
    h('div.a-acts', null, h('a.btn.primary', { href: '#/discover', 'data-k': 'find' }, icon('search'), T.adFindTitle), h('a.btn', { href: '#/admin/acquire/requests', 'data-k': 'req' }, T.adAllReq), h('a.btn', { href: '#/admin/acquire/queue', 'data-k': 'q' }, T.adAllDl))]);
  const full = r => r.title + (r.year ? ' (' + r.year + ')' : '');
  const act = (label, cls, k, fn) => h('button.btn' + cls, { type: 'button', 'data-k': k, onclick: async e => { const b = e.currentTarget; b.disabled = true; try { await fn(); } catch { /* api() showed why */ } finally { b.disabled = false; } } }, label);
  const thumb = r => h('div.a-art.poster', null, r.poster ? h('img', { src: r.poster, alt: '', loading: 'lazy' }) : h('div.a-plate', null, icon(r.kind === 'series' || r.season >= 0 ? 'tv' : 'film')));
  const card = (x, sub, state, more, acts) => h('article.a-ticket', null, thumb(x), h('div', null, h('h3', null, full(x)), h('span.a-sub', null, sub), state, more), acts && h('div.row-gap', null, acts));
  const cols = {
    ask: r => card(r, T.adAsked(r.user_name || '–', ago(Date.now() / 1000 - r.created_at)), null, r.kind === 'series' && h('span.a-sub', null, seasonsLabel(r.seasons)),
      [act(T.reqApprove, '.primary', 'y' + r.id, async () => { await POST(`/api/admin/acquire/requests/${r.id}/approve`, {}); aSaid(T.reqApprovedToast(r.title)); again(); }), act(T.reqDeny, '.ghost', 'n' + r.id, () => denyRequest(r, () => { aSaid(T.adDenied(r.title)); again(); }))]),
    seek: r => card(r, r.user_name || '', aHealth(r.status === 'failed' ? 'bad' : 'off', reqLabel(r.status)), h('span.a-sub', null, [srv(r.note), r.status === 'waiting' && r.next_try_at > 0 && T.adNextTry(aWhen(r.next_try_at))].filter(Boolean).join(' · ')),
      [act(r.status === 'failed' ? T.retry : T.adTryNow, '', 't' + r.id, async () => { await POST(`/api/admin/acquire/requests/${r.id}/approve`, {}); aSaid(T.adRetried(r.title)); again(); }),
        r.kind === 'movie' && set.libraries.length > 0 && act(T.isInteractiveShort, '.ghost', 'i' + r.id, () => movieInteractive(r.tmdb_id, full(r), r.library_id || 0, r.id))]),
    load: g => card(g, [grabWhat(g), g.size > 0 && fmtBytes(g.size), g.quality].filter(Boolean).join(', '), g.status === 'failed' ? aHealth('bad', T.adStuck) : aHealth('ok', acqStateLabel(g.status)),
      g.status === 'failed' ? h('span.a-sub', null, srv(g.error)) : h('div', null, h('div.bar', { role: 'progressbar', 'aria-label': full(g), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(g.progress * 100) }, h('i', { style: { width: g.progress * 100 + '%' } })),
        h('span.a-sub', null, [num(g.progress * 100, 0) + '%', g.speed > 0 && fmtSpeed(g.speed), g.eta > 0 && T.adLeft(fmtRuntime(g.eta))].filter(Boolean).join(', '))),
      [g.status === 'failed' && act(T.retry, '', 't' + g.id, async () => { await POST(`/api/admin/acquire/grabs/${g.id}/retry`); aSaid(T.adRetried(g.title)); again(); }),
        act(T.acqRemove, '.ghost', 'x' + g.id, async () => { if (!await confirmBox(T.acqRemoveAsk(g.title), T.acqRemove)) return; await api('DELETE', `/api/admin/acquire/grabs/${g.id}?files=1&library=0`); aSaid(T.adRemoved(g.title)); again(); })]),
    done: g => card(g, [grabWhat(g), g.quality, g.size > 0 && fmtBytes(g.size)].filter(Boolean).join(', '), aHealth('ok', ago(Date.now() / 1000 - (g.updated_at || g.created_at)))),
  };
  const lanes = aPart('section.a-lanes', data => [['ask', T.adColAsk], ['seek', T.adColSeek], ['load', T.adColLoad], ['done', T.adColDone]].map(([k, name]) =>
    h('div.a-lane', null, h('div.a-lane-h', null, h('h2', null, name), h('span', null, data[k].length)), data[k].length ? data[k].slice(0, 8).map(cols[k]) : h('p.a-quiet', null, T.adLaneEmpty),
      data[k].length > 8 && h('a.btn.ghost', { href: '#/admin/acquire/' + (k === 'ask' || k === 'seek' ? 'requests' : 'queue') }, T.adMoreN(data[k].length - 8)))));
  const ixOn = set.indexers.filter(x => x.enabled), ixBad = ixOn.filter(x => x.last_error).length, clOn = set.clients.filter(c => c.enabled);
  const tile = (k, title, big, sub, bad, btn) => h('div', null, h('span.a-sub', null, title), h('b.a-big', null, big), h('span' + (bad ? '.bad' : ''), null, sub), h('a.btn', { href: '#/admin/acquire/sources', onclick: () => { state.acqTab = k; } }, btn));
  put(body, head.el, !set.enabled && h('p.a-warn', null, T.acqOffNote), lanes.el, h('section.a-block', null, aH2(T.adWorksWith), h('div.a-fig', null,
    tile('sources', T.acqTabSources, T.adIndexersN(ixOn.length), ixBad ? T.acqOvBad(ixBad) : ixOn.length ? T.acqOvOk : T.acqOvNone, ixBad || !ixOn.length, T.adManageSources),
    tile('clients', T.acqClients, clOn.map(c => c.name).join(', ') || '–', clOn.length ? clOn.map(c => (ACQ_CLIENT_KINDS.find(k => k[0] === c.kind) || [, c.kind])[1]).join(', ') : T.acqOvNone, !clOn.length, T.adManageClient),
    tile('quality', T.acqTabQuality, T.adProfilesN(1 + (set.profiles || []).length), set.import_mode === 'copy' ? T.acqModeCopy : T.acqModeLink, false, T.profiles),
    tile('requests', T.aAcqRequests, set.quota_week ? T.adQuota(set.quota_week) : T.adNoQuota, set.auto_approve === 'all' ? T.acqOvAutoAll : T.acqOvAutoAdmins, false, T.adRules))));
  const again = await aPoll(5000, async first => {
    const [reqs, queue] = await Promise.all([GET('/api/admin/acquire/requests', { quiet: !first }), GET('/api/admin/acquire/queue', { quiet: !first })]);
    return { reqs, queue };
  }, ({ reqs, queue }) => {
    const posters = new Map(reqs.map(r => [r.id, r.poster])), pic = g => ({ ...g, poster: posters.get(g.request_id) });
    const load = queue.filter(g => ['downloading', 'importing', 'failed'].includes(g.status)).map(pic);
    const data = { ask: reqs.filter(r => r.status === 'pending'), seek: reqs.filter(r => ['approved', 'waiting', 'failed'].includes(r.status)), load, done: queue.filter(g => g.status === 'done').map(pic).sort((a, b) => (b.updated_at || b.created_at) - (a.updated_at || a.created_at)).slice(0, 8) };
    head.show(data.ask.length + data.seek.length + data.load.length);
    lanes.show(data);
  });
}

// ===================================================================== admin: acquisition (Beszerzés)
// The built-in acquisition module (internal/acquire): find a film on TMDB, pick a release from the
// indexers, the download client fetches it, Kinora imports it into a library. Admin only (M1).
const acqStateLabel = st => ({ downloading: T.acqDownloading, importing: T.acqImporting, done: T.acqDone, failed: T.acqFailed, removed: T.acqRemoved })[st] || st;
const acqReject = code => ({ resolution: T.acqRejRes, source: T.acqRejSource, size: T.acqRejSize, seeders: T.acqRejSeeders, language: T.acqRejLang, title: T.acqRejTitle, '3d': T.acqRej3d, blocklisted: T.acqRejBlock })[code] || code;
const fmtSpeed = b => fmtBytes(b) + '/s';
// a test button for an unsaved configuration: the result stays under the form
// download clients: torrents (qBittorrent, Transmission, Deluge) and Usenet (SABnzbd, NZBGet); Kinora picks by the release
const ACQ_CLIENT_KINDS = [['qbittorrent', 'qBittorrent', 'http://192.168.1.10:8080'], ['transmission', 'Transmission', 'http://192.168.1.10:9091'],
  ['deluge', 'Deluge', 'http://192.168.1.10:8112'], ['sabnzbd', 'SABnzbd', 'http://192.168.1.10:8080'], ['nzbget', 'NZBGet', 'http://192.168.1.10:6789']];

function acqTestButton(url, body, out) {
  return h('button.btn', { type: 'button', onclick: async e => {
    const b = e.currentTarget;
    b.disabled = true; put(out, T.acqTesting); out.className = 'small muted';
    try { const r = await POST(url, body(), { quiet: true }); put(out, T.acqTestOk(r.server || '')); out.className = 'small ok'; }
    catch (err) { put(out, err.message); out.className = 'small bad'; }
    finally { b.disabled = false; }
  } }, T.acqTest);
}

// one row per film or series: its downloads are grouped, the row shows the one that matters most
// (running > failed > finished), the older attempts and the other episodes open below it
const epCode = (s, e) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
const grabWhat = g => g.season < 0 ? '' : g.episodes ? g.episodes.split(',').map(e => epCode(g.season, e)).join(', ') : T.seasonN(g.season);
const QRANK = { downloading: 0, importing: 1, failed: 2, done: 3, removed: 4 };
async function adminAcqQueue(body) {
  let t, dead = false, filter = 'active', picked = false;
  const open = new Set();
  onCleanup(() => { dead = true; clearTimeout(t); });
  const render = async () => {
    const [list, st] = await Promise.all([GET('/api/admin/acquire/queue', { quiet: true }).catch(() => null), GET('/api/admin/acquire/stats', { quiet: true }).catch(() => null)]);
    if (dead || !list) return;
    last = [list, st];
    paint();
    clearTimeout(t);
    t = setTimeout(render, list.some(g => g.status === 'downloading' || g.status === 'importing') ? 3000 : 15000);
  };
  let last;
  const paint = () => {
    const [list, st] = last;
    const groups = new Map();
    for (const g of list) {
      const k = g.series_id ? 's' + g.series_id : g.kind + g.tmdb_id;
      if (!groups.has(k)) groups.set(k, { key: k, title: g.title, year: g.year, series: !!g.series_id || g.season >= 0, grabs: [] });
      groups.get(k).grabs.push(g);
    }
    const all = [...groups.values()].map(x => {
      x.grabs.sort((a, b) => QRANK[a.status] - QRANK[b.status] || b.created_at - a.created_at);
      x.top = x.grabs[0];
      x.state = x.top.status === 'importing' ? 'downloading' : x.top.status;
      x.last = Math.max(...x.grabs.map(g => g.updated_at || g.created_at));
      return x;
    }).sort((a, b) => QRANK[a.top.status] - QRANK[b.top.status] || b.last - a.last);
    const count = { active: 0, failed: 0, done: 0, all: 0 };
    for (const x of all) {
      if (x.state === 'downloading') count.active++;
      else if (x.state === 'failed') count.failed++;
      else if (x.state === 'done') count.done++;
      if (x.state !== 'removed') count.all++;
    }
    if (!picked && filter === 'active' && !count.active) filter = count.failed ? 'failed' : 'all';
    const shown = all.filter(x => filter === 'all' ? x.state !== 'removed' : x.state === (filter === 'active' ? 'downloading' : filter));

    const acts = g => h('div.row-gap.q-acts', null,
      g.status === 'failed' && h('button.btn.small', { onclick: async () => { await POST(`/api/admin/acquire/grabs/${g.id}/retry`); render(); } }, T.retry),
      g.status !== 'removed' && h('button.btn.small.danger', { onclick: async () => {
        const done = g.status === 'done';
        // a finished download: the box can also delete the torrent's data and the film from the library
        const wipe = done && h('input', { type: 'checkbox', checked: true });
        if (!await confirmBox(done ? T.acqForgetAsk(g.title) : T.acqRemoveAsk(g.title), done ? T.acqForget : T.acqRemove,
          wipe && h('div', null, h('label.check', null, wipe, T.acqDeleteFiles), h('div.hint.mt1', null, T.acqDeleteFilesHint)))) return;
        const all = done && wipe.checked;
        try { await api('DELETE', `/api/admin/acquire/grabs/${g.id}?files=${!done || all ? 1 : 0}&library=${all ? 1 : 0}`); }
        catch { /* api() already showed the error */ }
        render();
      } }, g.status === 'done' ? T.acqForget : T.acqRemove));
    const badge = g => h('span.badge' + (g.status === 'failed' ? '.warn' : g.status === 'done' ? '.acq-have' : ''), null, acqStateLabel(g.status));
    const prog = g => (g.status === 'downloading' || g.status === 'importing') && h('div.q-prog', null, aBar(g.progress, 1),
      h('span.small.muted', null, num(g.progress * 100, 0) + '%' + (g.speed > 0 ? ' · ' + fmtSpeed(g.speed) : '') + (g.eta > 0 ? ' · ' + fmtTime(g.eta) : '')));
    const sub = g => h('div.q-detail', null,
      h('div.row-gap', null, badge(g), grabWhat(g) && h('b.small', null, grabWhat(g)), h('span.small.muted', null, [g.size ? fmtBytes(g.size) : '', ago(Date.now() / 1000 - g.created_at)].filter(Boolean).join(' · '))),
      h('div.acq-reltitle.muted', { title: g.release_title }, g.release_title),
      g.error && h('div.bad.small', null, srv(g.error)),
      g.status === 'done' && g.target_path && h('div.muted.small.mono.acq-url', null, g.target_path),
      prog(g), acts(g));
    const row = x => {
      const g = x.top, more = x.grabs.length - 1, isOpen = open.has(x.key);
      const what = x.series ? (x.grabs.length > 1 ? T.qEpisodes(x.grabs.filter(y => y.status !== 'removed').length) : grabWhat(g)) : '';
      return h('li.q-row.q-' + x.state, null,
        h('div.q-main', null,
          h('div.q-title', null, h('b', null, x.title, x.year ? h('span.muted', null, ' (' + x.year + ')') : null),
            h('div.small.muted', null, [what, g.size ? fmtBytes(g.size) : '', ago(Date.now() / 1000 - x.last)].filter(Boolean).join(' · ')),
            g.error && g.status === 'failed' && h('div.bad.small.q-err', { title: srv(g.error) }, srv(g.error))),
          h('div.q-state', null, badge(g), prog(g)),
          h('div.q-side', null, more > 0 || g.release_title ? h('button.btn.small.ghost', { 'aria-expanded': String(isOpen), onclick: () => { isOpen ? open.delete(x.key) : open.add(x.key); paint(); } },
            more > 0 ? T.qHistory(x.grabs.length) : T.qDetails) : null, acts(g))),
        isOpen && h('div.q-subs', null, x.grabs.map(sub)));
    };
    const tabs = [['active', T.qActive], ['failed', T.qFailed], ['done', T.qDone], ['all', T.qAll]];
    put(body, aHead(T.aAcqQueue, T.aLedeAcqQueue, h('a.btn', { href: '#/admin/acquire/requests' }, T.aAcqRequests)),
      st && acqStatsPanel(st),
      all.length ? [
        h('div.chips.q-tabs', { role: 'tablist' }, tabs.map(([k, l]) => h('button.chip' + (filter === k ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(filter === k), onclick: () => { filter = k; picked = true; paint(); } },
          l, h('span.n', null, ' ' + count[k])))),
        shown.length ? h('ul.q-list', null, shown.map(row)) : h('p.empty', null, T.qNone)]
        : emptyNote(T.acqQueueEmpty, null, h('a.btn', { href: '#/discover' }, T.discover)));
  };
  await render();
}

async function adminAcqSettings(body, then) {
  const [s, defs] = await Promise.all([GET('/api/admin/acquire/settings'), GET('/api/admin/acquire/definitions').catch(() => [])]);
  const rerender = next => adminAcqSettings(body, next);
  const enabled = h('input.switch', { type: 'checkbox', role: 'switch', checked: s.enabled, 'aria-label': T.acqEnable, onchange: async e => {
    await api('PUT', '/api/admin/acquire/settings', { enabled: e.target.checked }); toast(T.saved); rerender();
  } });

  // indexers (Torznab: a tracker's own API, or Jackett / Prowlarr standing in for several)
  const indexerDialog = (x, defID) => {
    const isNew = !x;
    const pre = defID && defs.find(d => d.id === defID);
    x = x || { name: pre ? pre.name : '', kind: defs.length ? 'cardigann' : 'torznab', url: '', api_key: '', categories: '', enabled: true, priority: 25, definition_id: pre ? pre.id : defs.length ? defs[0].id : '', config: '{}' };
    const name = h('input', { type: 'text', value: x.name });
    const kind = h('select', null, [['torznab', T.acqKindTorznab], ['newznab', T.acqKindNewznab], ['cardigann', T.acqKindDef]].map(([v, l]) => h('option', { value: v, selected: (x.kind || 'torznab') === v }, l)));
    // the built-in engine: a definition and a form made from its settings
    let cfg = {};
    try { cfg = JSON.parse(x.config || '{}') || {}; } catch (_) { cfg = {}; }
    const defSel = h('select', null, defs.map(d => h('option', { value: d.id, selected: d.id === x.definition_id }, d.name)));
    const defBox = h('div.a-form');
    let inputs = {};
    const drawDef = () => {
      const d = defs.find(d => d.id === defSel.value);
      inputs = {};
      if (!d) { put(defBox, h('p.small.muted', null, T.acqDefNone)); return; }
      put(defBox, h('p.small.muted', null, [d.type, d.language, (d.links || [])[0]].filter(Boolean).join(' · ')),
        ...(d.settings || []).map(st => {
          const v = st.name in cfg && d.id === x.definition_id ? cfg[st.name] : st.default;
          if (st.type === 'info') return h('p.small.muted.acq-def-info', null, (st.label || '').replace(/<[^>]+>/g, ' '));
          if (st.type === 'checkbox') {
            const el = inputs[st.name] = h('input.switch', { type: 'checkbox', role: 'switch', checked: v === true || v === 'true' });
            return h('div.form-row', null, h('label.switch-row', null, h('span', null, st.label || st.name), el));
          }
          if (st.type === 'select') {
            const el = inputs[st.name] = h('select', null, Object.entries(st.options || {}).map(([k, l]) => h('option', { value: k, selected: String(v) === k }, l)));
            return field(st.label || st.name, el);
          }
          const secret = st.type === 'password' || /^(cookie|apikey|passkey)$|token/i.test(st.name);
          const el = inputs[st.name] = h('input', { type: secret ? 'password' : 'text', value: v == null ? '' : String(v), autocomplete: 'off' });
          return field(st.label || st.name, el);
        }));
    };
    defSel.onchange = drawDef;
    drawDef();
    const config = () => { const o = {}; for (const [k, el] of Object.entries(inputs)) o[k] = el.type === 'checkbox' ? el.checked : el.value; return JSON.stringify(o); };
    const url = h('input', { type: 'url', value: x.url, placeholder: 'http://192.168.1.10:9117/api/v2.0/indexers/all/results/torznab' });
    const key = h('input', { type: 'password', value: x.api_key, autocomplete: 'off' });
    const cats = h('input', { type: 'text', value: x.categories, placeholder: '2000' });
    const prio = h('input', { type: 'number', min: 1, max: 99, value: x.priority });
    const en = h('input.switch', { type: 'checkbox', role: 'switch', checked: x.enabled });
    const out = h('p.small', { role: 'status' });
    const data = () => kind.value === 'cardigann'
      ? { id: x.id || 0, kind: 'cardigann', name: name.value, definition_id: defSel.value, config: config(), priority: +prio.value || 25, enabled: en.checked }
      : { id: x.id || 0, kind: kind.value, name: name.value, url: url.value, api_key: key.value, categories: cats.value, priority: +prio.value || 25, enabled: en.checked };
    const apiPart = h('div.a-form', null, field(T.acqUrl, url, T.acqUrlHint), field(T.acqApiKey, key), field(T.acqCats, cats, T.acqCatsHint));
    const defPart = h('div.a-form', null, defs.length ? field(T.acqDef, defSel, T.acqDefHint) : null, defBox);
    const sync = () => { const c = kind.value === 'cardigann'; apiPart.hidden = c; defPart.hidden = !c; };
    kind.addEventListener('change', sync); sync();
    modal(isNew ? T.acqAddIndexer : x.name, h('div.a-form', null, h('div.grid2', null, field(T.acqName, name), field(T.acqKind, kind)),
      apiPart, defPart, field(T.acqPriority, prio, T.acqPriorityHint),
      h('div.form-row', null, h('label.switch-row', null, h('span', null, T.acqEnabledRow), en)), out),
      close => [acqTestButton('/api/admin/acquire/indexers/test', data, out),
        h('button.btn', { onclick: close }, T.cancel),
        h('button.btn.primary', { onclick: async () => { await api(isNew ? 'POST' : 'PATCH', '/api/admin/acquire/indexers' + (isNew ? '' : '/' + x.id), data()); close(); toast(T.saved); rerender(); } }, T.save)]);
  };
  const ixRows = s.indexers.map(x => h('tr', null,
    tdl('', T.acqName, h('b', null, x.name), h('div.muted.small.mono.acq-url', null, x.kind === 'cardigann' ? T.acqDefRow((defs.find(d => d.id === x.definition_id) || {}).name || x.definition_id) : x.url)),
    tdl('', T.acqStatus, !x.enabled ? h('span.muted.small', null, T.acqIdxOff) : x.last_error ? h('span.bad.small', { title: x.last_error }, T.acqIdxError) : x.last_ok_at ? h('span.ok.small', null, T.acqIdxOk) : h('span.muted.small', null, '–')),
    tdl('', T.acqPriority, x.priority),
    tdl('.a-tbl-acts', '', h('div.row-gap', null, h('button.btn', { onclick: () => indexerDialog(x) }, T.acqEdit),
      h('button.btn.danger', { onclick: async () => { if (await confirmBox(T.confirmDelete(x.name))) { await api('DELETE', '/api/admin/acquire/indexers/' + x.id); rerender(); } } }, T.delete)))));

  // uploaded indexer definitions (Cardigann YAML, the format Jackett and Prowlarr use)
  const upload = h('input', { type: 'file', accept: '.yml,.yaml', multiple: true, hidden: true, onchange: async e => {
    const files = [...e.target.files]; e.target.value = '';
    let n = 0;
    for (const f of files) {
      try { await POST('/api/admin/acquire/definitions', { yaml: await f.text() }, { quiet: true }); n++; }
      catch (err) { toast(f.name + ': ' + err.message, true); }
    }
    if (n) { toast(T.acqDefUploaded(n)); rerender(); }
  } });
  upload.style.display = 'none';
  const defRows = defs.map(d => h('tr', null,
    tdl('', T.acqName, h('b', null, d.name), h('div.muted.small.mono', null, d.id + ((d.links || [])[0] ? ' · ' + d.links[0] : ''))),
    tdl('', T.acqKind, h('span.small', null, (d.builtin ? T.acqDefBuiltin + ' · ' : '') + (d.type || '–'))),
    tdl('', T.acqDefUsed, d.in_use),
    tdl('.a-tbl-acts', '', d.builtin ? null : h('button.btn.danger', { disabled: d.in_use > 0, title: d.in_use > 0 ? T.acqDefInUse : '', onclick: async () => {
      if (await confirmBox(T.confirmDelete(d.name))) { await api('DELETE', '/api/admin/acquire/definitions/' + encodeURIComponent(d.id)); rerender(); }
    } }, T.delete))));
  const defList = h('div', null,
    defs.length ? aTable([T.acqName, T.acqKind, T.acqDefUsed, ''], defRows, '.a-stack') : emptyNote(T.acqDefEmpty, null),
    h('div.a-form-foot', null, upload,
      h('button.btn.primary', { onclick: () => catalogDialog(id => rerender({ openDef: id })) }, icon('search'), T.catBrowse),
      defs.some(d => !d.builtin) && h('button.btn', { onclick: async e => {
        const b = e.currentTarget; b.disabled = true;
        try { const r = await POST('/api/admin/acquire/catalog/update', {}); toast(r.updated ? T.catUpdated(r.updated) : T.catUpToDate); if (r.updated) rerender(); }
        finally { b.disabled = false; }
      } }, T.catUpdate),
      h('button.btn', { onclick: () => upload.click() }, icon('plus'), T.acqDefUpload)));

  // sites behind a Cloudflare / DDoS-Guard browser check go through FlareSolverr
  const fsUrl = h('input', { type: 'url', value: s.flaresolverr || '', placeholder: 'http://flaresolverr:8191' });
  const fsOut = h('p.small', { role: 'status' });
  const fsBox = aSplit(T.fsTitle, T.fsHint, h('div.a-form', null, field(T.fsUrl, fsUrl, T.fsUrlHint), fsOut,
    h('div.a-form-foot', null, acqTestButton('/api/admin/acquire/flaresolverr/test', () => ({ url: fsUrl.value }), fsOut),
      h('button.btn.primary', { onclick: async () => { await api('PUT', '/api/admin/acquire/settings', { flaresolverr: fsUrl.value }); toast(T.saved); rerender(); } }, T.save))));

  const KINDS = ACQ_CLIENT_KINDS;
  // what a client sorts by: qBittorrent category and folder, Transmission / Deluge a folder, Usenet a category
  const isUsenet = k => k === 'sabnzbd' || k === 'nzbget';
  const hasCat = k => k !== 'transmission' && k !== 'deluge';
  const clientDialog = c => {
    const isNew = !c;
    c = c || { kind: 'qbittorrent', name: '', url: '', username: '', password: '', category: 'kinora-movies', save_path: '', category_tv: 'kinora-tv', save_path_tv: '', path_remote: '', path_local: '', enabled: true };
    const kind = h('select', null, KINDS.map(([v, l]) => h('option', { value: v, selected: c.kind === v }, l)));
    const inp = (k, more) => h('input', Object.assign({ type: 'text', value: c[k] || '' }, more));
    const ci = {
      name: inp('name'), url: inp('url', { type: 'url' }),
      username: inp('username', { autocomplete: 'off' }), password: inp('password', { type: 'password', autocomplete: 'new-password' }),
      category: inp('category'), save_path: inp('save_path'), category_tv: inp('category_tv'), save_path_tv: inp('save_path_tv'),
      path_remote: inp('path_remote', { placeholder: '/downloads' }), path_local: inp('path_local', { placeholder: '/data/downloads' }),
    };
    const en = h('input.switch', { type: 'checkbox', role: 'switch', checked: c.enabled });
    const userField = field(T.username, ci.username), passLabel = h('span', null, T.password);
    const passField = h('label.field', null, passLabel, ci.password);
    const cat = [field(T.acqCategory, ci.category), field(T.acqCategory, ci.category_tv)];
    const dir = [field(T.acqFolder, ci.save_path), field(T.acqFolder, ci.save_path_tv)];
    const where = h('p.hint.acq-where');
    // an empty field shows what applies instead: the client's default for films, the films' value for series
    const follow = () => {
      ci.category.placeholder = ci.save_path.placeholder = T.acqClientDefault;
      ci.category_tv.placeholder = ci.category.value.trim() || T.acqClientDefault;
      ci.save_path_tv.placeholder = ci.save_path.value.trim() || T.acqClientDefault;
    };
    ci.category.addEventListener('input', follow); ci.save_path.addEventListener('input', follow);
    const sync = () => {
      const k = kind.value;
      ci.url.placeholder = KINDS.find(x => x[0] === k)[2];
      passLabel.textContent = k === 'sabnzbd' ? T.acqApiKey : T.password;
      userField.classList.toggle('hidden', k === 'deluge' || k === 'sabnzbd');
      dir.forEach(f => f.classList.toggle('hidden', isUsenet(k)));
      cat.forEach(f => f.classList.toggle('hidden', !hasCat(k)));
      where.textContent = isUsenet(k) ? T.acqWhereUsenet : hasCat(k) ? T.acqWhereBoth : T.acqWhereFolder;
      follow();
    };
    kind.addEventListener('change', sync); sync();
    const out = h('p.small', { role: 'status' });
    const data = () => Object.assign({ id: c.id || 0, kind: kind.value, enabled: en.checked }, Object.fromEntries(Object.entries(ci).map(([k, el]) => [k, el.value.trim()])));
    const col = (ic, title, ...kids) => h('div.acq-route-col', null, h('h4', null, icon(ic), title), ...kids);
    modal(isNew ? T.acqAddClient : c.name, h('div.a-form.acq-cdlg', null,
      h('h3.acq-sub', null, T.acqConn),
      h('div.grid2', null, field(T.acqClientKind, kind), field(T.acqName, ci.name)),
      field(T.acqClientUrl, ci.url), h('div.grid2', null, userField, passField),
      h('h3.acq-sub', null, T.acqWhere), where,
      h('div.acq-route-grid', null, col('film', T.kinds.movies, cat[0], dir[0]), col('tv', T.kinds.shows, cat[1], dir[1], h('div.hint', null, T.acqTvHint))),
      h('details.a-opt.acq-adv', { open: !!(c.path_remote || c.path_local) }, h('summary', null, T.acqPathMap),
        h('div.a-opt-b', null, h('div.grid2', null, field(T.acqPathRemote, ci.path_remote), field(T.acqPathLocal, ci.path_local)), h('div.hint', null, T.acqPathHint))),
      h('div.form-row', null, h('label.switch-row', null, h('span', null, T.acqEnabledRow), en)), out),
    close => [acqTestButton('/api/admin/acquire/clients/test', data, out),
      h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => { await api(isNew ? 'POST' : 'PATCH', '/api/admin/acquire/clients' + (isNew ? '' : '/' + c.id), data()); close(); toast(T.saved); rerender(); } }, T.save)]);
  };
  // each client as a ruled entry: who it is, and where films and series end up
  const route = (k, category, path) => {
    const parts = [hasCat(k) && category && h('span.acq-cat', null, icon('tag'), category), !isUsenet(k) && path && h('span.mono', null, path)].filter(Boolean);
    return parts.length ? parts : h('span.muted', null, T.acqClientDefault);
  };
  const clientRows = s.clients.map(c => {
    const own = (hasCat(c.kind) && c.category_tv) || (!isUsenet(c.kind) && c.save_path_tv);
    return h('article.acq-client' + (c.enabled ? '' : '.is-off'), null,
      h('div.acq-client-h', null,
        h('div.acq-client-t', null, h('h3', null, c.name),
          h('p.small.muted', null, (KINDS.find(x => x[0] === c.kind) || [, c.kind])[1] + ' · ' + (isUsenet(c.kind) ? 'Usenet' : 'Torrent') + ' · ', h('span.mono', null, c.url))),
        h('span.acq-dot.small.' + (c.enabled ? 'ok' : 'off'), null, c.enabled ? T.acqOn : T.acqOff),
        h('div.row-gap', null, h('button.btn', { onclick: () => clientDialog(c) }, icon('pencil'), T.acqEdit),
          h('button.btn.danger', { onclick: async () => { if (await confirmBox(T.confirmDelete(c.name))) { await api('DELETE', '/api/admin/acquire/clients/' + c.id); rerender(); } } }, T.delete))),
      h('dl.acq-route', null,
        h('dt', null, icon('film'), T.kinds.movies), h('dd', null, route(c.kind, c.category, c.save_path)),
        h('dt', null, icon('tv'), T.kinds.shows), h('dd', null, own ? route(c.kind, c.category_tv || c.category, c.save_path_tv || c.save_path) : h('span.muted', null, T.acqSameAsFilms)),
        c.path_remote && [h('dt', null, T.acqPathMap), h('dd', null, h('span.mono', null, c.path_remote), ' → ', h('span.mono', null, c.path_local))]));
  });
  const clientList = h('div', null,
    s.clients.length ? h('div.acq-clients', null, clientRows) : emptyNote(T.acqNoClients, null),
    h('div.a-form-foot', null, h('button.btn', { onclick: () => clientDialog(null) }, icon('plus'), T.acqAddClient)));

  // quality profile (the built-in one; named profiles below) and import
  const builtin = qualityEditor(s.profile);
  const mode = h('select', null, [['hardlink', T.acqModeLink], ['copy', T.acqModeCopy]].map(([v, l]) => h('option', { value: v, selected: s.import_mode === v }, l)));
  const saveProfile = h('button.btn.primary', { onclick: async () => {
    await api('PUT', '/api/admin/acquire/settings', { profile: builtin.value(), import_mode: mode.value }); toast(T.saved); rerender();
  } }, T.save);
  const profileDialog = pr => {
    const isNew = !pr;
    const ed = qualityEditor(pr ? JSON.parse(pr.json) : s.profile);
    const name = h('input', { type: 'text', value: pr ? pr.name : '' });
    const def = h('input.switch', { type: 'checkbox', role: 'switch', checked: !!(pr && pr.is_default) });
    modal(isNew ? T.profAdd : pr.name, h('div.a-form', null, field(T.acqName, name),
      h('div.form-row', null, h('label.switch-row', null, h('span', null, T.profDefault), def)), ed.el),
    close => [h('button.btn', { onclick: close }, T.cancel),
      h('button.btn.primary', { onclick: async () => {
        await api(isNew ? 'POST' : 'PATCH', '/api/admin/acquire/profiles' + (isNew ? '' : '/' + pr.id), { name: name.value, is_default: def.checked, profile: ed.value() });
        close(); toast(T.saved); rerender();
      } }, T.save)]);
  };
  const profRows = (s.profiles || []).map(pr => h('tr', null,
    tdl('', T.acqName, h('b', null, pr.name), pr.is_default && h('span.badge.acq-have', { class: 'ml2' }, T.profDefaultShort)),
    tdl('', T.profSummary, profileSummary(JSON.parse(pr.json))),
    tdl('.a-tbl-acts', '', h('div.row-gap', null, h('button.btn', { onclick: () => profileDialog(pr) }, T.acqEdit),
      h('button.btn.danger', { onclick: async () => { if (await confirmBox(T.confirmDelete(pr.name))) { await api('DELETE', '/api/admin/acquire/profiles/' + pr.id); rerender(); } } }, T.delete)))));
  const sw = (label, el) => h('div.form-row', null, h('label.switch-row', null, h('span', null, label), el));

  // requests (Felfedezés): who is approved automatically, weekly quota, where requested films go
  const auto = h('select', null, [['admins', T.reqAutoAdmins], ['all', T.reqAutoAll]].map(([v, l]) => h('option', { value: v, selected: s.auto_approve === v }, l)));
  const quota = h('input', { type: 'number', min: 0, max: 1000, value: s.quota_week });
  const retryH = h('input', { type: 'number', min: 1, max: 168, value: s.retry_hours });
  const reqSettings = aSplit(T.reqSettings, T.reqSettingsHint, h('div.a-form', null,
    field(T.reqAuto, auto), h('div.grid2', null, field(T.reqQuota, quota, T.reqQuotaHint), field(T.reqRetry, retryH, T.reqRetryHint)),
    h('div.a-form-foot', null, h('button.btn.primary', { onclick: async () => {
      await api('PUT', '/api/admin/acquire/settings', { auto_approve: auto.value, quota_week: +quota.value || 0, retry_hours: +retryH.value || 6 });
      toast(T.saved); rerender();
    } }, T.save))));

  // the page: on/off in the head, an overview ledger, and the four areas as tabs
  const ixOn = s.indexers.filter(x => x.enabled), ixBad = ixOn.filter(x => x.last_error).length,
    ixNew = ixOn.filter(x => !x.last_error && !x.last_ok_at).length;
  const clOn = s.clients.filter(c => c.enabled);
  const protos = [...new Set(clOn.map(c => isUsenet(c.kind) ? 'Usenet' : 'Torrent'))];
  const TABS = [['sources', T.acqTabSources], ['clients', T.acqClients], ['quality', T.acqTabQuality], ['requests', T.reqSettings]];
  const panels = {
    sources: [aSplit(T.acqIndexers, T.acqIndexersHint,
      s.indexers.length ? aTable([T.acqName, T.acqStatus, T.acqPriority, ''], ixRows, '.a-stack') : emptyNote(T.acqNoIndexers, null),
      h('div.a-form-foot', null, h('button.btn', { onclick: () => indexerDialog(null) }, icon('plus'), T.acqAddIndexer))),
    aSplit(T.acqDefs, T.acqDefsHint, defList), fsBox],
    clients: [aSplit(T.acqClients, T.acqClientsHint, clientList)],
    quality: [aSplit(T.acqProfile, T.acqProfileHint, h('div.a-form', null, builtin.el, field(T.acqImportMode, mode, T.acqImportModeHint), h('div.a-form-foot', null, saveProfile))),
      aSplit(T.profiles, T.profilesHint,
        profRows.length ? aTable([T.acqName, T.profSummary, ''], profRows, '.a-stack') : emptyNote(T.profNone, null),
        h('div.a-form-foot', null, h('button.btn', { onclick: () => profileDialog(null) }, icon('plus'), T.profAdd)))],
    requests: [reqSettings],
  };
  // the overview ledger is the tab strip: each area with its headline figure and how it stands
  const pane = {}, tab = {};
  for (const [k, kids] of Object.entries(panels)) pane[k] = h('div.acq-pane', { role: 'tabpanel', id: 'acq-' + k, 'aria-labelledby': 'acq-t-' + k }, kids);
  const show = k => {
    state.acqTab = k;
    for (const [id] of TABS) {
      const on = id === k;
      tab[id].classList.toggle('on', on); tab[id].setAttribute('aria-selected', String(on)); pane[id].hidden = !on;
    }
  };
  const cell = (k, n, label, note, warn) => tab[k] = h('button.acq-ov-i', { type: 'button', role: 'tab', id: 'acq-t-' + k, 'aria-controls': 'acq-' + k, onclick: () => show(k) },
    h('span.acq-ov-h', null, TABS.find(t => t[0] === k)[1]), h('span.acq-ov-n', null, h('b', null, n), h('span', null, label)),
    h('small' + (warn ? '.warn' : ''), null, note));
  const tabs = h('div.acq-ov', { role: 'tablist', 'aria-label': T.aAcqSettings },
    cell('sources', ixOn.length, T.acqOvSources, ixBad ? T.acqOvBad(ixBad) : !ixOn.length ? T.acqOvNone : ixNew ? T.acqOvUnchecked : T.acqOvOk, ixBad || !ixOn.length),
    cell('clients', clOn.length, T.acqOvClients, protos.length ? protos.join(' · ') : T.acqOvNone, !clOn.length),
    cell('quality', 1 + (s.profiles || []).length, T.acqOvProfiles, s.import_mode === 'copy' ? T.acqModeCopy : T.acqModeLink),
    cell('requests', s.quota_week || '∞', T.acqOvQuota, s.auto_approve === 'all' ? T.acqOvAutoAll : T.acqOvAutoAdmins));
  put(body, aHead(T.aAcqSettings, T.acqModuleHint,
    h('label.acq-power', null, h('span.acq-dot.' + (s.enabled ? 'ok' : 'off'), null, s.enabled ? T.acqOn : T.acqOff), enabled)),
    !s.enabled && h('p.a-warn', null, T.acqOffNote),
    tabs, Object.values(pane));
  show(TABS.some(t => t[0] === state.acqTab) ? state.acqTab : 'sources');
  if (then && then.openDef) { show('sources'); indexerDialog(null, then.openDef); }
}

// the definition catalogue: the community collection Prowlarr keeps, several hundred sites; a click saves
// one and opens the new indexer's dialog with it
async function catalogDialog(added) {
  const list = h('div.cat-list', { 'aria-live': 'polite' }, aSkeleton());
  const q = h('input', { type: 'search', placeholder: T.catSearchPh, 'aria-label': T.catSearchPh });
  const f = { type: 'all', lang: '' };
  const typeChips = h('div.chips.cat-types', { role: 'group', 'aria-label': T.acqKind });
  const langSel = h('select', { 'aria-label': T.catLang });
  const count = h('p.small.muted.cat-count');
  const m = modal(T.catTitle, h('div.cat', null, h('p.small.muted', null, T.catLede),
    h('div.cat-bar', null, searchField(q, 'cat-search'), langSel), typeChips, count, list), close => [h('button.btn', { onclick: close }, T.close)]);
  m.box.classList.add('wide');
  let all;
  try { all = await GET('/api/admin/acquire/catalog', { quiet: true }); }
  catch (e) { put(list, h('p.bad', null, e.message)); return; }
  const langOf = l => (l || '').split('-')[0].toLowerCase();
  const langs = [...new Set(all.map(e => langOf(e.language)).filter(Boolean))]
    .sort((a, b) => (a === 'hu' ? -1 : b === 'hu' ? 1 : isoName(a, 'language').localeCompare(isoName(b, 'language'))));
  put(langSel, h('option', { value: '' }, T.catAnyLang), langs.map(l => h('option', { value: l }, isoName(l, 'language'))));
  const TYPES = [['all', T.catAll], ['public', T.catPublic], ['private', T.catPrivate]];
  const install = async (e, btn) => {
    btn.disabled = true;
    try { await POST('/api/admin/acquire/catalog/' + encodeURIComponent(e.id), {}); m.close(); toast(T.catAdded(e.name)); added(e.id); }
    finally { btn.disabled = false; }
  };
  const hostOf = u => { try { return new URL(u).host; } catch (_) { return ''; } };
  const row = e => {
    const btn = h('button.btn.small' + (e.installed && !e.outdated ? '' : '.primary'), { onclick: ev => install(e, ev.currentTarget) },
      e.installed ? (e.outdated ? T.catRefresh : T.catAddIndexer) : T.catAdd);
    return h('li.cat-row', null,
      h('div.cat-main', null, h('b', null, e.name),
        h('div.small.muted', null, [e.type === 'public' ? T.catPublicOne : e.type === 'semi-private' ? T.catSemiOne : T.catPrivateOne,
          e.language && isoName(langOf(e.language), 'language'), hostOf((e.links || [])[0])].filter(Boolean).join(' · ')),
        e.description && h('div.small.cat-desc', null, e.description)),
      h('div.cat-side', null, e.installed && h('span.badge.acq-have', null, T.catInstalled), btn));
  };
  const paint = () => {
    put(typeChips, TYPES.map(([k, l]) => h('button.chip' + (f.type === k ? '.on' : ''), { type: 'button', 'aria-pressed': String(f.type === k), onclick: () => { f.type = k; paint(); } }, l)));
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hits = all.filter(e => (f.type === 'all' || (f.type === 'public' ? e.type === 'public' : e.type !== 'public'))
      && (!f.lang || langOf(e.language) === f.lang)
      && words.every(w => (e.name + ' ' + e.id + ' ' + (e.description || '') + ' ' + (e.links || []).join(' ')).toLowerCase().includes(w)));
    const shown = hits.slice(0, 80);
    put(count, T.catCount(hits.length) + (hits.length > shown.length ? ' · ' + T.catNarrow : ''));
    put(list, shown.length ? h('ul.cat-ul', null, shown.map(row)) : h('p.empty', null, T.noResults));
  };
  q.addEventListener('input', debounce(paint, 150));
  langSel.addEventListener('change', () => { f.lang = langSel.value; paint(); });
  paint();
  q.focus();
}

// the quality profile controls, shared by the built-in profile and the named ones
const RES_OPTS = () => [[2160, '2160p (4K)'], [1080, '1080p'], [720, '720p'], [576, '576p'], [480, '480p'], [0, T.acqResUnknown]];
const SRC_OPTS = () => [['remux', 'Remux'], ['bluray', 'BluRay'], ['webdl', 'WEB-DL'], ['webrip', 'WEBRip'], ['hdtv', 'HDTV'], ['', T.profAnySource]];
function qualityEditor(p) {
  const RES = RES_OPTS();
  const primary = h('select', null, RES.filter(([v]) => v).map(([v, l]) => h('option', { value: v, selected: p.resolutions[0] === v }, l)));
  const resBoxes = RES.map(([v, l]) => [v, h('input', { type: 'checkbox', checked: p.resolutions.includes(v) }), l]);
  const minGB = h('input', { type: 'number', min: 0, step: 0.1, value: p.min_size_gb || 0 });
  const maxGB = h('input', { type: 'number', min: 0, step: 1, value: p.max_size_gb || 0 });
  const seeders = h('input', { type: 'number', min: 0, value: p.min_seeders || 0 });
  const swi = on => h('input.switch', { type: 'checkbox', role: 'switch', checked: !!on });
  const hun = swi(p.prefer_hun), hunOnly = swi(p.require_hun), hevc = swi(p.prefer_hevc), upgrade = swi(p.upgrade);
  const cutRes = h('select', null, RES.filter(([v]) => v).map(([v, l]) => h('option', { value: v, selected: (p.cutoff_resolution || 1080) === v }, l)));
  const cutSrc = h('select', null, SRC_OPTS().map(([v, l]) => h('option', { value: v, selected: (p.cutoff_source ?? 'bluray') === v }, l)));
  const sw = (label, el) => h('div.form-row', null, h('label.switch-row', null, h('span', null, label), el));
  const cutoff = h('div.grid2', null, field(T.profCutoffRes, cutRes), field(T.profCutoffSrc, cutSrc));
  const syncUp = () => cutoff.classList.toggle('hidden', !upgrade.checked);
  upgrade.addEventListener('change', syncUp); syncUp();
  const el = h('div', null,
    field(T.acqPrimaryRes, primary),
    h('div.form-row', null, h('span.small.muted', null, T.acqAllowedRes), h('div.acq-resboxes', null, resBoxes.map(([, b, l]) => h('label.check', null, b, l)))),
    h('div.grid2', null, field(T.acqMinGB, minGB), field(T.acqMaxGB, maxGB, T.acqMaxGBHint)),
    field(T.acqMinSeeders, seeders),
    sw(T.acqPreferHun, hun), sw(T.acqRequireHun, hunOnly), sw(T.acqPreferHevc, hevc),
    sw(T.profUpgrade, upgrade), h('div.hint', null, T.profUpgradeHint), cutoff);
  const value = () => {
    const first = +primary.value;
    // the preferred resolution first, then the other ticked ones
    const others = resBoxes.filter(([v, b]) => b.checked && v !== first).map(([v]) => v);
    return Object.assign({}, p, { resolutions: [first, ...others], min_size_gb: +minGB.value || 0, max_size_gb: +maxGB.value || 0,
      min_seeders: +seeders.value || 0, prefer_hun: hun.checked, require_hun: hunOnly.checked, prefer_hevc: hevc.checked,
      upgrade: upgrade.checked, cutoff_resolution: +cutRes.value, cutoff_source: cutSrc.value });
  };
  return { el, value };
}
const profileSummary = p => [p.resolutions.filter(Boolean).map(r => r + 'p').join(', '), p.prefer_hun && 'HUN', p.require_hun && T.profHunOnly,
  p.upgrade && T.profUpTo((p.cutoff_resolution || '') + 'p ' + ((SRC_OPTS().find(x => x[0] === p.cutoff_source) || [, ''])[1]))].filter(Boolean).join(' · ');

// ===================================================================== Felfedezés and requests (acquisition M2)
// Anyone (not from a kids profile) can ask for a film; the server downloads it once approved.
const reqLabel = st => ({ pending: T.reqPending, approved: T.reqApproved, waiting: T.reqWaiting, downloading: T.reqDownloading,
  available: T.reqAvailable, denied: T.reqDenied, failed: T.reqFailed, canceled: T.reqCanceled })[st] || st;
const reqOpen = st => ['pending', 'approved', 'waiting', 'downloading'].includes(st);
// the requester's own button: withdraw one not yet downloading, or clear away one that ended without the film
const reqDrop = (r, done) => ['pending', 'approved', 'waiting', 'failed', 'denied'].includes(r.status) &&
  h('button.btn.danger', { onclick: async () => {
    const closed = r.status === 'failed' || r.status === 'denied';
    await api('DELETE', '/api/requests/' + r.id); toast(closed ? T.reqRemovedToast : T.reqCanceledToast); done && done();
  } }, r.status === 'failed' || r.status === 'denied' ? T.reqRemove : T.reqCancel);

// nav(it), when given, opens the title instead (a dialog's "more like this" replaces that dialog)
function discoverTile(it, onChange, nav) {
  const open = () => nav ? nav(it) : openDisc(it, onChange);
  return h('button.acq-card' + (it.item_id && it.kind !== 'series' ? '.have' : ''), { type: 'button', 'aria-label': it.title + (it.year ? ' (' + it.year + ')' : ''), onclick: open },
    h('div.acq-poster', null, it.poster ? h('img', { src: it.poster, alt: '', loading: 'lazy' }) : h('span', null, it.title), seenMark(it)),
    h('b', null, it.title), h('span.muted.small', null, it.year || T.discTBA, it.rating > 0 ? ' · ★ ' + num(it.rating, 1) : ''),
    it.role && h('span.small.disc-role', null, discRole(it.role)),
    it.request && it.request !== 'canceled' ? h('span.badge' + (it.request === 'denied' || it.request === 'failed' ? '.warn' : ''), null, reqLabel(it.request))
      : it.item_id ? h('span.badge.acq-have', null, it.kind === 'series' ? T.discHaveSeries : T.discHave)
      : it.followed ? h('span.badge', null, T.seriesFollowedShort) : null);
}

// the profile has seen this title (kept by TMDB id, so it shows even after the file is gone)
function seenMark(it) {
  const w = it.watched;
  if (!w) return null;
  const series = it.kind === 'series';
  return h('span.disc-seen' + (series ? '.eps' : ''), { title: series ? T.seenEpisodes(w.episodes) : T.seenMovie },
    icon('check'), series ? h('span', null, w.episodes) : null);
}

// the watched panel of a discover dialog: when, and for a series how far in each season
function seenBlock(w, seasons) {
  if (!w) return null;
  const when = w.at > 0 ? T.seenOn(new Date(w.at * 1000).toLocaleDateString(T.locale, { year: 'numeric', month: 'short', day: 'numeric' })) : '';
  let title = T.seenMovie, rows = null;
  if (seasons) {
    const per = w.seasons || {};
    const full = seasons.length > 0 && seasons.every(s => (per[s.number] || 0) >= s.episode_count && s.episode_count > 0);
    title = full ? T.seenAll : T.seenEpisodes(w.episodes);
    const shown = seasons.filter(s => per[s.number] > 0);
    rows = shown.length > 0 && h('div.seen-seasons', null, shown.map(s => {
      const n = Math.min(per[s.number], s.episode_count || per[s.number]), of = s.episode_count || n;
      return h('div.seen-season', null, h('span', null, T.seasonN(s.number)),
        h('span.seen-bar', { role: 'img', 'aria-label': n + ' / ' + of }, h('i', { style: { width: Math.round(n / of * 100) + '%' } })),
        h('span.muted.small', null, n + ' / ' + of));
    }));
  }
  return h('div.seen-box', null,
    h('div.seen-head', null, h('span.seen-ico', null, icon('check')), h('div', null, h('b', null, title), when && h('div.muted.small', null, when))),
    rows);
}

// where a request goes: the requester picks among the films libraries (film) or the series libraries (series)
function libChoice(list, noneText) {
  if (!list.length) return { el: h('p.bad', null, noneText), value: () => 0, ok: false };
  const sel = h('select', null, list.map(l => h('option', { value: l.id }, l.name)));
  return { el: list.length > 1 ? field(T.discLibrary, sel) : null, value: () => +sel.value, ok: true };
}

// where a title streams in the server's region (TMDB, data by JustWatch); a logo opens the Felfedezés filtered to that service
function watchBlock(w, kind, close) {
  if (!w) return null;
  const prov = p => h('a.disc-prov', { href: '#/discover?kind=' + kind + '&p=' + p.id, title: p.name, onclick: () => close() },
    p.logo ? h('img', { src: p.logo, alt: '' }) : null, h('span', null, p.name));
  const other = [...new Set([...w.rent, ...w.buy].map(p => p.name))];
  return h('div.disc-watch', null, h('h3', null, T.discWhere(isoName(w.region, 'region'))),
    w.stream.length ? h('div.disc-provs', null, w.stream.map(prov)) : h('p.muted.small', null, T.discWhereNone),
    other.length > 0 && h('p.muted.small', null, T.discRentBuy + ': ' + other.slice(0, 6).join(', ')),
    h('p.muted.small.disc-jw', null, w.link ? h('a', { href: w.link, target: '_blank', rel: 'noopener noreferrer' }, T.discJustWatch) : T.discJustWatch));
}

// the YouTube trailer (TMDB): a button that turns into the embedded player; stays hidden when there is none
function trailerSlot(kind, id) {
  const slot = h('div.disc-trailer', { hidden: true });
  GET(`/api/discover/${kind}/${id}/trailer`).then(t => {
    if (!t || !t.key) return;
    const play = h('button.btn', { onclick: () => put(slot, ytEmbed(t)) }, icon('play'), T.discTrailer);
    put(slot, play); slot.hidden = false;
  }).catch(() => {});
  return slot;
}

// a library title's trailer in a dialog; the frame closes (and stops) with it
const ytEmbed = t => h('div.disc-trailer-frame', null, h('iframe', {
  src: 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(t.key) + '?autoplay=1&rel=0&hl=' + encodeURIComponent(T.locale),
  title: t.name || T.discTrailer, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true,
  referrerpolicy: 'strict-origin-when-cross-origin' }));
function trailerModal(it, t) {
  const m = modal(it.title + ' – ' + T.discTrailer, ytEmbed(t), close => [h('button.btn', { onclick: close }, T.close)]);
  m.box.classList.add('trailer-modal');
}
const trailerOf = it => GET(`/api/items/${it.id}/trailer`, { quiet: true }).catch(() => null);
// the title page's button: it shows only once the server found a trailer
function itemTrailerBtn(it) {
  if (it.kind !== 'movie' && it.kind !== 'series') return null;
  const b = h('button.btn', { hidden: true }, icon('play'), T.discTrailer);
  trailerOf(it).then(t => { if (t && t.key) { b.onclick = () => trailerModal(it, t); b.hidden = false; } });
  return b;
}
// search results: a card's menu plays its trailer (asked for only when chosen)
async function playTrailerOf(it) {
  const t = await trailerOf(it);
  if (t && t.key) trailerModal(it, t); else toast(T.noTrailer);
}

// "Hide what I have or have seen": kept per profile on this device, applied to every Felfedezés list
const discHideKey = () => 'kinora-disc-hide-' + (state.me && state.me.profile ? state.me.profile.id : 0);
function discHidePref() { try { return localStorage.getItem(discHideKey()) === '1'; } catch { return false; } }
function setDiscHidePref(on) { try { localStorage.setItem(discHideKey(), on ? '1' : '0'); } catch { /* private mode: this visit only */ } }
// nothing to do with it: it is in a library, it was asked for, or the profile has seen it
const discNew = it => !it.item_id && !it.watched && !(it.request && it.request !== 'canceled' && it.request !== 'denied');

// TMDB's English job and department names, as the people pages show them
const DISC_JOBS = { Director: 'discJobDirector', Screenplay: 'discJobScreenplay', Writer: 'discJobWriter', Novel: 'discJobNovel', Creator: 'discJobCreator',
  'Original Music Composer': 'discJobMusic', 'Director of Photography': 'discJobCamera' };
const DISC_DEPTS = { Acting: 'discDeptActing', Directing: 'discJobDirector', Writing: 'discJobWriter', Production: 'discDeptProduction', Sound: 'discJobMusic',
  Camera: 'discJobCamera', Editing: 'discDeptEditing', Creator: 'discJobCreator' };
const discJob = j => (DISC_JOBS[j] && T[DISC_JOBS[j]]) || j;
const discRole = r => (r || '').split(' · ').map(discJob).join(' · ');
const discDept = d => (DISC_DEPTS[d] && T[DISC_DEPTS[d]]) || d || '';

// a person's face, or their initials on the panel when TMDB has no photo
const initials = n => (n || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const discFace = (p, big) => h('div.disc-face' + (big ? '.big' : ''), null, p.photo ? h('img', { src: p.photo, alt: '', loading: 'lazy' }) : h('span', { 'aria-hidden': 'true' }, initials(p.name)));
const discPersonCard = (p, base = '#/discover/person/') => h('a.disc-person', { href: base + p.id, 'aria-label': p.role ? p.name + ', ' + discRole(p.role) : p.name },
  discFace(p), h('b', null, p.name), p.role && h('span.muted.small', null, discRole(p.role)));

// opens a title's Felfedezés dialog; back() reopens the dialog it was reached from
// pick, when given, is the suggestion the dialog shows (see suggestTitle)
const openDisc = (it, onChange, back, pick) => it.kind === 'series' ? seriesDialog(it.id, onChange, back, pick) : discoverDialog(it.id, onChange, back, pick);

// "Suggest something": one title at a time from what the profile has watched, in the usual dialog, with why it is
// there, a film / series switch and a button for another one. Which kind was asked for and what was already shown
// are kept per profile on this device, so the next visit starts with something new.
const suggKey = what => 'kinora-sugg-' + what + '-' + (state.me && state.me.profile ? state.me.profile.id : 0);
const suggLoad = (what, none) => { try { return JSON.parse(localStorage.getItem(suggKey(what))) ?? none; } catch { return none; } };
const suggSave = (what, v) => { try { localStorage.setItem(suggKey(what), JSON.stringify(v)); } catch { /* private mode: this visit only */ } };
const SUGG_SHOWN_MAX = 200;
const SUGG_TV_GENRES = { 10759: [28, 12], 10765: [878, 14], 10768: [10752] }; // TMDB's series genres that stand for film ones
async function suggestTitle(onChange, opts) {
  const page = state.gen, id = it => it.kind + ':' + it.id;
  let shown = suggLoad('shown', []), cur = null, dlg = null; // cur: { kind, genre, picked, list, at } of the dialog last shown; picked: the genre as chosen, before it was matched to the kind
  // run is the load under way, 0 when there is none: closing the dialog (or going on from it to a similar title)
  // calls it off, and so do leaving the page and opening another dialog before the first one is here
  let run = 1, runs = 1;
  const wanted = my => page === state.gen && run === my && (cur || !document.querySelector('.modal-back'));
  // new ones first, then those shown longest ago
  const load = async (k, g) => {
    const all = await GET('/api/discover/suggest?' + new URLSearchParams({ ...(k && { kind: k }), ...(g && { genre: g }) }), { quiet: true });
    const age = it => shown.indexOf(id(it)); // -1: never shown
    return all.filter(it => !discHidePref() || discNew(it)).sort((a, b) => age(a) - age(b));
  };
  const why = (it, g) => it.popular ? (g ? T.discSuggestPopularGenre : T.discSuggestPopular)
    : it.because.length > 1 ? (it.liked ? T.discSuggestLiked2 : T.discSuggestBecause2)(it.because[0], it.because[1])
    : it.because.length ? (it.liked ? T.discSuggestLiked : T.discSuggestBecause)(it.because[0]) : T.discSuggestHistory;
  // the genres of the chosen kind; for both, the film ones and those only series have
  const genres = k => k === 'series' ? opts.series_genres : k === 'movie' ? opts.movie_genres
    : [...opts.movie_genres, ...opts.series_genres.filter(g => !SUGG_TV_GENRES[g.id] && !opts.movie_genres.some(m => m.id === g.id))].sort((a, b) => a.name.localeCompare(b.name, T.locale));
  // the same genre for another kind (TMDB joins some of them for series), '' when it has none
  const genreFor = (k, g) => {
    const has = id => genres(k).some(x => x.id === id);
    return !g ? '' : has(g) ? g : [SUGG_TV_GENRES[g], ...Object.keys(SUGG_TV_GENRES).filter(t => SUGG_TV_GENRES[t].includes(g))].flat().map(Number).find(has) || '';
  };
  const show = async (to, my, focus) => {
    const it = to.list[to.at % to.list.length], before = dlg;
    let opened = false; // from then on it may be reopened, coming back from a similar title
    const head = h('div.sugg-head', null,
      h('div.seg', { role: 'group', 'aria-label': T.discSuggestKind }, [['', T.discSuggestAny], ['movie', T.discMovieOne], ['series', T.discSeriesOne]].map(([k, l]) =>
        h('button' + (k === to.kind ? '.on' : ''), { type: 'button', 'aria-pressed': String(k === to.kind), 'data-focus': focus === 'kind' && k === to.kind ? '' : null, onclick: () => k !== to.kind && turn({ kind: k, genre: genreFor(k, to.picked), picked: to.picked }, 'kind') }, l))),
      genres(to.kind).length > 0 && h('select.sugg-genre' + (to.genre ? '.on' : ''), { 'aria-label': T.genres, 'data-focus': focus === 'genre' ? '' : null, onchange: e => { const g = +e.target.value || ''; turn({ kind: to.kind, genre: g, picked: g }, 'genre'); },
        // the arrows open the list instead of loading every genre on the way
        onkeydown: e => { if (/^Arrow(Up|Down)$/.test(e.key) && e.target.showPicker) { e.preventDefault(); try { e.target.showPicker(); } catch { /* open already */ } } } },
        h('option', { value: '' }, T.discAnyGenre), genres(to.kind).map(g => h('option', { value: g.id, selected: g.id === to.genre }, g.name))),
      h('p.sugg-why', null, why(it, to.genre)));
    const next = to.list.length > 1 && h('button.btn.disc-back', { type: 'button', 'data-focus': focus ? null : '', onclick: () => turn() }, icon('next'), T.discSuggestNext);
    await openDisc(it, onChange, null, { head, next, alive: () => opened ? page === state.gen : wanted(my),
      opened: m => { if (!opened) before?.close(); opened = true; cur = to; dlg = m; }, closed: () => { run = 0; } });
    if (!opened) return;
    shown = [...shown.filter(x => x !== id(it)), id(it)].slice(-SUGG_SHOWN_MAX);
    suggSave('shown', shown);
    if (focus) suggSave('kind', to.kind); // the genre is for this time only
  };
  // a title TMDB can't open is passed over; when several fail in a row, something else is wrong
  const showFrom = async (to, my, focus) => {
    for (let tries = 3; wanted(my); to = { ...to, at: to.at + 1 }) {
      try { return await show(to, my, focus); } catch (e) { if (--tries === 0) throw e; }
    }
  };
  // turn() goes on to the next one, turn({ kind, genre }) starts over with that choice
  const turn = async (want, focus) => {
    const sel = dlg.box.querySelector('.sugg-genre'), unpick = () => { if (sel) sel.value = cur.genre; };
    if (run && !want) return; // a new choice takes over from the one still loading
    const my = run = ++runs, box = dlg.box;
    box.setAttribute('aria-busy', 'true');
    try {
      const to = want ? { ...want, list: await load(want.kind, want.genre), at: 0 } : { ...cur, at: cur.at + 1 };
      if (!to.list.length && focus === 'kind' && to.genre) { to.genre = to.picked = ''; to.list = await load(to.kind); } // the genre gives way to the kind asked for
      if (to.list.length) await showFrom(to, my, focus);
      else if (wanted(my)) toast(want && want.genre ? T.discSuggestNoneGenre : T.discSuggestNone);
    } catch (e) { if (wanted(my)) toast(e.message, true); } finally {
      if (run === my) run = 0;
      if (!run) { unpick(); box.removeAttribute('aria-busy'); } // unpick: a choice that led nowhere
    }
  };
  try {
    const to = { kind: suggLoad('kind', ''), genre: '', picked: '', at: 0 };
    to.list = await load(to.kind);
    if (!to.list.length && to.kind) { to.kind = ''; to.list = await load(''); }
    if (to.list.length) await showFrom(to, 1);
    else if (wanted(1)) toast(T.discSuggestNone);
  } catch (e) { if (wanted(1)) toast(e.message, true); } finally { if (run === 1) run = 0; }
}

// The lower half of a title's dialog, loaded after the dialog is open: who made it and who is in it, its
// studios and keywords (each opens the Felfedezés filtered to it), its collection and what to watch after it.
function discExtras(kind, id, here) {
  const slot = h('div.disc-extras', { 'aria-busy': 'true' }, h('div.disc-xload', { role: 'status', 'aria-label': T.loading }, h('i'), h('i'), h('i')));
  const kq = kind === 'series' ? 'kind=series&' : '';
  GET(`/api/discover/${kind === 'series' ? 'series' : 'movies'}/${id}/extras`, { quiet: true }).then(x => {
    const byRole = new Map();
    for (const c of x.crew) byRole.set(c.role, [...(byRole.get(c.role) || []), c]);
    const crew = byRole.size > 0 && h('dl.disc-crew', null, [...byRole].map(([role, ps]) => [
      h('dt', null, discJob(role)), h('dd', null, ps.map((p, i) => [i ? ', ' : '', h('a', { href: '#/discover/person/' + p.id }, p.name)]))]));
    const cast = x.cast.length > 0 && h('section.disc-xsec', { 'aria-label': T.discCast },
      h('h3', null, T.discCast), h('div.shelf-track.disc-people', null, x.cast.map(c => discPersonCard(c))));
    const col = x.collection && h('a.disc-colban', { href: '#/discover/collection/' + x.collection.id },
      x.collection.backdrop && h('img', { src: x.collection.backdrop, alt: '', loading: 'lazy' }),
      h('span.disc-colban-t', null, h('span.small', null, T.discPartOf), h('b', null, x.collection.name), h('span.small.disc-colban-go', null, T.discOpenCollection)));
    const tag = (href, name) => h('a.disc-tag', { href }, name);
    const houses = kind === 'series' ? x.networks.map(n => tag('#/discover?kind=series&nw=' + n.id, n.name)) : [];
    houses.push(...x.studios.map(s => tag('#/discover?' + kq + 'co=' + s.id, s.name)));
    const tags = (houses.length > 0 || x.keywords.length > 0) && h('div.disc-xsec', null,
      houses.length > 0 && h('div.disc-tagrow', null, h('span.muted.small', null, kind === 'series' ? T.discMadeBySeries : T.discMadeBy), houses),
      x.keywords.length > 0 && h('div.disc-tagrow', null, h('span.muted.small', null, T.discKeywords), x.keywords.map(k => tag('#/discover?' + kq + 'kw=' + k.id, k.name))));
    const hide = discHidePref();
    const recs = x.recommended.filter(it => !hide || discNew(it));
    const more = recs.length > 0 && h('section.disc-xsec', { 'aria-label': T.discMoreLike },
      h('h3', null, T.discMoreLike), h('div.shelf-track.poster', null, recs.map(it => discoverTile(it, here.onChange, it2 => here.go(it2)))));
    put(slot, crew, cast, col, tags, more);
    slot.removeAttribute('aria-busy');
    if (!slot.firstChild) slot.remove();
  }).catch(() => slot.remove());
  return slot;
}

// who made a library film or series and who is in it, under its title; hidden when TMDB knows nobody
function itemPeople(it) {
  const slot = h('section.shelf.item-people', { hidden: true, 'aria-label': T.discCast });
  GET(`/api/items/${it.id}/people`, { quiet: true }).then(x => {
    if (!x.cast.length && !x.crew.length) return;
    const byRole = new Map();
    for (const c of x.crew) byRole.set(c.role, [...(byRole.get(c.role) || []), c]);
    put(slot, h('div.shelf-head', null, h('h2', null, T.discCast)),
      byRole.size > 0 && h('dl.disc-crew', null, [...byRole].map(([role, ps]) => [
        h('dt', null, discJob(role)), h('dd', null, ps.map((p, i) => [i ? ', ' : '', h('a', { href: '#/person/' + p.id }, p.name)]))])),
      x.cast.length > 0 && h('div.shelf-track.disc-people', null, x.cast.map(p => discPersonCard(p, '#/person/'))));
    slot.hidden = false;
  }).catch(() => { /* the page goes on without them */ });
  return slot;
}

// a person from a library title's page: who they are, and what else of theirs is here
async function viewPerson(id) {
  const main = shell('item');
  const p = await GET('/api/people/' + id, { page: true });
  main.append(personHead(p));
  main.append(h('h2', { class: 'mt7 mb3' }, T.personHere, p.items.length > 0 && h('span.muted.item-col-n', null, ' ' + T.titlesN(p.items.length))),
    p.items.length ? h('div.grid', null, p.items.map(it => card(it, 'poster', { reason: discRole(p.roles[it.id] || '') }))) : h('p.muted', null, T.personNone));
  if (state.me.can_request) main.append(h('p.search-more', null, h('a', { href: '#/discover/person/' + p.id }, T.personAll)));
}

// A library film's TMDB collection on its title page: every part in release order, the ones in the library to open,
// the missing ones dimmed (and, for a profile that may ask, one tap from asking for them). Hidden when there is none.
function itemCollectionShelf(it) {
  const slot = h('section.shelf.item-col', { hidden: true });
  GET(`/api/items/${it.id}/tmdb-collection`, { quiet: true }).then(c => {
    if (!c || !c.parts || c.parts.length < 2) return;
    const asked = p => p.request && p.request !== 'canceled' && p.request !== 'denied';
    const missing = c.parts.filter(p => !p.item_id && !asked(p)).length;
    const card = p => {
      const self = p.item_id === it.id;
      const body = [h('div.acq-poster', null, p.poster ? h('img', { src: p.poster, alt: '', loading: 'lazy' }) : h('span', null, p.title)),
        h('b', null, p.title), h('span.muted.small', null, p.year || T.discTBA),
        self ? h('span.badge.hot', null, T.colThisOne) : p.item_id ? h('span.badge.acq-have', null, T.discHave) : asked(p) ? h('span.badge', null, reqLabel(p.request)) : h('span.badge', null, T.colMissing)];
      const label = p.title + (p.year ? ' (' + p.year + ')' : '');
      if (p.item_id) return h('a.acq-card' + (self ? '.self' : ''), { href: '#/item/' + p.item_id, 'aria-label': label, 'aria-current': self ? 'page' : null }, body);
      if (c.can_request) return h('button.acq-card.missing', { type: 'button', 'aria-label': label + ' – ' + T.colMissing, onclick: () => discoverDialog(p.id, () => route()) }, body);
      return h('div.acq-card.missing', { 'aria-label': label + ' – ' + T.colMissing }, body);
    };
    put(slot,
      h('div.shelf-head', null, h('h2', null, T.colPartOf(c.name), h('span.muted.item-col-n', null, T.colHaveOf(c.have, c.parts.length))),
        c.can_request ? h('a', { href: '#/discover/collection/' + c.id }, missing > 0 ? T.colAskMissing(missing) : T.discOpenCollection) : null),
      h('div.shelf-track.poster', null, c.parts.map(card)));
    slot.hidden = false;
  }).catch(() => {});
  return slot;
}

// ===================================================================== Felfedezés: a person
// the top of a person's page: portrait, name, facts and the biography, which opens on a tap when it is long
function personHead(p, facts) {
  const bio = p.bio && h('p.overview', null, p.bio);
  const bioMore = bio && h('button.overview-more.disc-biomore', { type: 'button', hidden: true, 'aria-expanded': 'false', onclick: () => {
    const open = bio.classList.toggle('open');
    bioMore.textContent = open ? T.readLess : T.readMore;
    bioMore.setAttribute('aria-expanded', String(open));
  } }, T.readMore);
  if (bioMore) requestAnimationFrame(() => { bioMore.hidden = bio.scrollHeight <= bio.clientHeight + 1; });
  return h('section.detail.disc-head', null,
    h('div.poster', null, discFace(p, true)),
    h('div', null, p.department && h('div.sub', null, discDept(p.department)), h('h1', null, p.name), facts, bio, bioMore));
}

async function viewDiscPerson(id) {
  if (!state.me.can_request) return acqOff('discover', T.discover);
  const p = await GET('/api/discover/person/' + id, { page: true });
  const main = shell('discover');
  document.title = p.name;
  const dt = s => s && new Date(s + 'T12:00:00').toLocaleDateString(T.locale, { year: 'numeric', month: 'long', day: 'numeric' });
  const age = (from, to) => { const a = new Date(from), b = to ? new Date(to) : new Date(); let n = b.getFullYear() - a.getFullYear(); if (b < new Date(b.getFullYear(), a.getMonth(), a.getDate())) n--; return n; };
  const facts = h('div.facts', null,
    p.born && h('span', null, T.discBorn(dt(p.born)) + (p.died ? '' : ' · ' + T.discAge(age(p.born)))),
    p.died && h('span', null, T.discDied(dt(p.died)) + (p.born ? ' · ' + T.discAgeAtDeath(age(p.born, p.died)) : '')),
    p.place && h('span', null, p.place));
  main.append(personHead(p, facts));

  const reload = () => route();
  // the best known first – only worth a shelf of its own when the filmography is long
  if (p.credits.length > 12 && p.known_for.length > 3) main.append(h('section.shelf.disc-shelf', { 'aria-label': T.discKnownFor },
    h('div.shelf-head', null, h('h2', null, T.discKnownFor)),
    h('div.shelf-track.poster', null, p.known_for.map(it => discoverTile(it, reload)))));

  // the filmography: everything, or the films or the series only; "hide what I have" works here too
  const nMovies = p.credits.filter(c => c.kind === 'movie').length, nSeries = p.credits.length - nMovies;
  let tab = 'all', hide = discHidePref();
  const tabs = h('div.seg.disc-kind', { role: 'tablist', 'aria-label': T.discFilmography });
  const hideBtn = h('button.fchip', { type: 'button' });
  const grid = h('div.acq-results');
  const paint = () => {
    put(tabs, [['all', T.discAllN(p.credits.length)], ['movie', T.discMoviesN(nMovies)], ['series', T.discSeriesN(nSeries)]]
      .filter(([k]) => k === 'all' || (k === 'movie' ? nMovies : nSeries) > 0)
      .map(([k, l]) => h('button' + (tab === k ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; paint(); } }, l)));
    hideBtn.classList.toggle('on', hide); hideBtn.setAttribute('aria-pressed', String(hide));
    const inTab = p.credits.filter(c => tab === 'all' || c.kind === tab);
    const list = inTab.filter(c => !hide || discNew(c));
    // how many the switch keeps out of sight, so a short list does not look like a gap in the data
    put(hideBtn, hide ? icon('check') : null, T.discOnlyNew, hide && list.length < inTab.length ? h('span.n', null, ' · ' + (inTab.length - list.length)) : null);
    put(grid, list.length ? list.map(it => discoverTile(it, reload)) : h('p.muted', null, T.discNothingNew));
  };
  hideBtn.onclick = () => { hide = !hide; setDiscHidePref(hide); paint(); };
  main.append(h('section.disc-sec', null,
    h('div.shelf-head', null, h('h2', null, T.discFilmography)),
    h('div.disc-view', null, nMovies && nSeries ? tabs : h('span'), hideBtn), grid));
  paint();
}

// ===================================================================== Felfedezés: a film collection
async function viewDiscCollection(id) {
  if (!state.me.can_request) return acqOff('discover', T.discover);
  const c = await GET('/api/discover/collection/' + id, { page: true });
  const main = shell('discover');
  document.title = c.name;
  const year = new Date().getFullYear();
  const have = c.parts.filter(p => p.item_id).length;
  const asked = c.parts.filter(p => !p.item_id && p.request && p.request !== 'canceled' && p.request !== 'denied').length;
  // what can be asked for: not in a library, not asked for yet, and already out (a dateless announcement waits)
  const missing = c.parts.filter(p => discNew({ ...p, watched: null }) && p.year > 0 && p.year <= year);
  const facts = h('div.facts', null, h('span', null, T.discFilmsN(c.parts.length)),
    have > 0 && h('span', null, T.discHaveN(have)), asked > 0 && h('span', null, T.discAskedN(asked)));
  const askBtn = missing.length > 0 && h('button.btn.primary.big', { onclick: () => askMissing(c, missing) }, icon('plus'), T.discAskMissing(missing.length));
  const head = [h('div.poster', null, c.poster ? h('img', { src: c.poster, alt: '' }) : h('div.ph', null, c.name)),
    h('div', null, h('div.sub', null, T.discCollection), h('h1', null, c.name), facts, c.overview && h('p.overview', null, c.overview),
      h('div.actions', null, askBtn || (have === c.parts.length ? h('p.ok', null, T.discHaveAll) : asked > 0 ? h('p.muted', null, T.discAllAsked) : null)))];
  main.append(c.backdrop
    ? h('section.detail-hero', null, h('div.hero-img', { style: { backgroundImage: `url("${c.backdrop}")` } }), h('div.detail', null, head))
    : h('section.detail.disc-head', null, head));
  main.append(h('section.disc-sec', null, h('div.shelf-head', null, h('h2', null, T.discParts)),
    h('div.acq-results', null, c.parts.map(it => discoverTile({ ...it, kind: 'movie' }, () => route())))));
}

// asks for every missing film of a collection, one after the other, into one films library
async function askMissing(c, missing) {
  const lc = libChoice((await GET('/api/discover/libraries')).movies, T.discNoMovieLib);
  const list = h('ul.disc-asklist', null, missing.map(p => h('li', null, p.title, p.year ? h('span.muted', null, ' (' + p.year + ')') : null)));
  modal(T.discAskMissingTitle(c.name), h('div', null, h('p.muted', null, T.discAskMissingLede), list, lc.el), close => {
    const go_ = h('button.btn.primary', { disabled: !lc.ok, onclick: async () => {
      go_.disabled = true;
      let done = 0, pending = 0;
      for (const p of missing) {
        put(go_, T.discAsking(done + 1, missing.length));
        try {
          const q = await POST('/api/requests', { tmdb_id: p.id, library_id: lc.value() });
          done++;
          if (q.status === 'pending') pending++;
        } catch { break; } // the error (a weekly limit, say) is on screen already; what went through stays
      }
      close();
      if (done) toast(pending ? T.discAskedPending(done) : T.discAskedApproved(done));
      route();
    } }, icon('plus'), T.discAskAll);
    return [h('button.btn', { onclick: close }, T.cancel), go_];
  });
}

async function discoverDialog(id, onChange, back, pick) {
  const d = await GET('/api/discover/movies/' + id, { quiet: !!pick });
  const r = d.request;
  const lc = !r && !d.item_id ? libChoice((await GET('/api/discover/libraries')).movies, T.discNoMovieLib) : null;
  if (pick && !pick.alive()) return;
  const mine = r && r.user_id === state.me.user.id;
  const facts = [d.year, d.runtime > 0 && fmtRuntime(d.runtime * 60), (d.genres || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ');
  const state_ = d.item_id ? h('p.ok', null, T.discHaveLong)
    : r ? h('p', null, h('span.badge', null, reqLabel(r.status)), ' ', r.user_name && !mine ? h('span.muted.small', null, T.reqBy(r.user_name)) : null,
      r.status === 'downloading' && r.progress > 0 ? h('div.acq-prog', null, aBar(r.progress, 1), h('span.small.muted', null, num(r.progress * 100, 0) + '%')) : null,
      r.note ? h('div.muted.small', null, srv(r.note)) : null)
    : null;
  let shut = () => {};
  const drop = mine && reqDrop(r, () => { shut(); onChange && onChange(); });
  const scores = h('div.scores-slot.compact', { hidden: true }), box = h('div.box-slot', { hidden: true });
  fillScores(`/api/discover/movies/${d.id}/scores`, scores, box, true);
  const here = { onChange, go: it => { shut(); openDisc(it, onChange, () => discoverDialog(id, onChange, back, pick)); } };
  const m = modal(d.title + (d.year ? ' (' + d.year + ')' : ''), h('div', null, pick && pick.head, h('div.disc-detail', null,
    d.poster && h('img.acq-mposter', { src: d.poster, alt: '' }),
    h('div.acq-mbody', null, d.original_title && d.original_title !== d.title && h('p.muted.small', null, d.original_title),
      facts && h('p.muted', null, facts), scores, seenBlock(d.watched), trailerSlot('movies', d.id), d.overview && h('p.acq-overview', null, d.overview), box, state_, lc && lc.el,
      watchBlock(d.watch, 'movie', () => shut()))),
    discExtras('movie', d.id, here)),
  close => (shut = close, [
    back && h('button.btn.disc-back', { onclick: () => { close(); back(); } }, icon('back'), T.back),
    pick && pick.next,
    h('button.btn', { onclick: close }, T.close),
    d.item_id ? h('a.btn.primary', { href: '#/item/' + d.item_id, onclick: close }, icon('play'), T.discWatch)
      : drop ? drop
      : !r ? h('button.btn.primary', { disabled: !lc.ok, onclick: async e => {
        const b = e.currentTarget; // null once the handler awaits
        b.disabled = true;
        try {
          const q = await POST('/api/requests', { tmdb_id: d.id, library_id: lc.value() });
          close(); toast(q.status === 'pending' ? T.reqSentPending(d.title) : T.reqSentApproved(d.title)); onChange && onChange();
        } finally { b.disabled = false; }
      } }, icon('plus'), T.discAsk) : null]), pick && pick.closed);
  pick && pick.opened(m);
  m.box.classList.add('wide', 'disc-modal');
}

// Felfedezés: search, or browse TMDB by streaming service, genre, year, rating and language; with no
// filter it shows curated shelves and one shelf per leading streaming service of the region.
const DISC_YEARS = () => {
  const y = new Date().getFullYear();
  return [['', T.discAnyTime, 0, 0], ['this', T.discThisYear, y, y], ['recent', T.discRecent, y - 2, 0], ...[2020, 2010, 2000, 1990, 1980].map(d => [d + 's', d + '–' + (d + 9), d, d + 9]), ['old', T.discOlder, 0, 1979]];
};
// the services the Felfedezés offers as filters, by their TMDB names (ads tiers and channels left out);
// the first four get a shelf. Apple TV+ goes by its id too: TMDB's plain "Apple TV" (id 2) is the store.
const BIG_PROVIDERS = [[/^netflix$/i, 'Netflix'], [/^(hbo )?max$/i, 'HBO Max'], [/^disney\s*(\+|plus)$/i, 'Disney+'], [/^amazon prime video$|^prime video$/i, 'Prime Video'],
  [/^apple tv\s*(\+|plus)$/i, 'Apple TV+', 350], [/^sky\s*showtime$/i, 'SkyShowtime'], [/^rtl\s*(\+|plus)$/i, 'RTL+']];
const isBigProvider = ([re, , id], p) => re.test(p.name) || (id != null && p.id === id);
const provName = p => BIG_PROVIDERS.find(b => isBigProvider(b, p))?.[1] || p.name;
const DISC_LANGS = ['hu', 'en', 'fr', 'de', 'es', 'it', 'da', 'sv', 'ko', 'ja'];
const DISC_COUNTRIES = ['HU', 'US', 'GB', 'FR', 'DE', 'ES', 'IT', 'DK', 'SE', 'NO', 'PL', 'TR', 'IN', 'KR', 'JP', 'CN', 'CA', 'AU', 'BR', 'MX'];
// runtime presets (minutes, 0 = open): films by length, series by episode length
const DISC_RUNTIMES = kind => kind === 'series'
  ? [['s', 0, 30], ['m', 30, 60], ['l', 60, 0]]
  : [['s', 0, 90], ['m', 90, 120], ['l', 120, 150], ['xl', 150, 0]];
const runtimeLabel = ([, a, b]) => !a ? T.discRuntimeUpTo(b) : !b ? T.discRuntimeOver(a) : T.discRuntimeRange(a, b);
// series status presets → TMDB's with_status values (0 returning, 1 planned, 2 in production, 3 ended, 4 canceled)
const DISC_STATUS = [['run', '0'], ['end', '3'], ['cancel', '4'], ['soon', '1,2']];
const DISC_SORTS = kind => [['', 'discSortPopular'], ['new', 'discSortNew'], ['old', 'discSortOld'], ['top', 'discSortTop'], ['votes', 'discSortVotes'], ['title', 'discSortTitle'],
  ...(kind === 'series' ? [] : [['revenue', 'discSortRevenue']])];
// the names of the keywords, studios and networks a filter link carries only the ids of
const discTagNames = new Map();
const isoName = (code, type) => { try { return new Intl.DisplayNames([T.locale], { type }).of(code); } catch { return code.toUpperCase(); } };

// Discover and Requests exist only while acquisition is on. A kids profile never sees them; anyone
// else reaching one by an old link or bookmark gets told why it's empty instead of a silent bounce home.
function acqOff(view, title) {
  if (state.me.profile && state.me.profile.is_kids) { go('#/home'); return true; }
  const admin = state.me.user.is_admin;
  document.title = title + ' – ' + T.appName;
  shell(view).append(h('div.empty', { class: 'pt9' }, h('h1', null, title), h('p', null, admin ? T.acqOffAdmin : T.acqOffUser),
    admin ? h('a.btn.primary', { href: '#/admin/acquire/sources' }, T.aAcqSettings) : h('a.btn', { href: '#/home' }, T.home)));
  return true;
}

async function viewDiscover(q) {
  if (!state.me.can_request) return acqOff('discover', T.discover);
  const main = shell('discover');
  const f = { q: q.get('q') || '', kind: q.get('kind') === 'series' ? 'series' : 'movie', p: new Set((q.get('p') || '').split(',').filter(Boolean)),
    g: q.get('g') || '', sort: q.get('sort') || '', y: q.get('y') || '', r: q.get('r') || '', lang: q.get('lang') || '', c: q.get('c') || '',
    rt: q.get('rt') || '', v: q.get('v') || '', st: q.get('st') || '', fresh: q.get('new') === '1' || discHidePref() };
  // keywords (with or without), studios and networks: ids in the link, names looked up once
  const idList = k => (q.get(k) || '').split(',').filter(x => /^\d+$/.test(x));
  const tags = { kw: idList('kw'), xkw: idList('xkw'), co: idList('co'), nw: idList('nw') };
  const TAG_KIND = { kw: 'keyword', xkw: 'keyword', co: 'company', nw: 'network' };
  const nTags = () => tags.kw.length + tags.xkw.length + tags.co.length + tags.nw.length;
  const filtered = () => f.p.size > 0 || f.g || f.sort || f.y || f.r || f.lang || f.c || f.rt || f.v || f.st || nTags() > 0;
  const searching = () => f.q.length >= 2; // a title search: TMDB can't combine it with the filters or a sort
  const nFilters = () => f.p.size + ['g', 'sort', 'y', 'r', 'lang', 'c', 'rt', 'v', 'st'].filter(k => f[k]).length + nTags();
  const url = () => {
    const p = new URLSearchParams();
    if (f.q) p.set('q', f.q);
    if (f.kind === 'series') p.set('kind', 'series');
    if (f.p.size) p.set('p', [...f.p].join(','));
    ['g', 'sort', 'y', 'r', 'lang', 'c', 'rt', 'v', 'st'].forEach(k => f[k] && p.set(k, f[k]));
    for (const k of Object.keys(tags)) if (tags[k].length) p.set(k, tags[k].join(','));
    const s = String(p);
    return '#/discover' + (s ? '?' + s : '');
  };
  const opts = await GET('/api/discover/options', { quiet: true }).catch(() => ({ providers: [], movie_genres: [], series_genres: [], region: '' }));
  // only the big four; a service picked earlier (a link from a title's "where to watch") stays on the bar
  const bigProvs = BIG_PROVIDERS.map(b => opts.providers.find(p => isBigProvider(b, p))).filter(Boolean);
  for (const id of f.p) { const p = opts.providers.find(x => String(x.id) === id); if (p && !bigProvs.includes(p)) bigProvs.push(p); }

  // ---- the bar: search, films / series, sort; then the streaming services; then the rest
  const input = h('input', { type: 'search', placeholder: T.discSearchPh, 'aria-label': T.discSearchPh, value: f.q });
  const kindTabs = h('div.seg.disc-kind', { role: 'tablist', 'aria-label': T.discKind });
  const sortSel = h('select', { 'aria-label': T.sort });
  const sortCtl = h('label.disc-sort', null, h('span', null, T.discSortBy), sortSel);
  const genreSel = h('select', { 'aria-label': T.genres });
  const yearSel = h('select', { 'aria-label': T.year }, DISC_YEARS().map(([v, l]) => h('option', { value: v, selected: f.y === v }, l)));
  const rateSel = h('select', { 'aria-label': T.minRating }, [['', T.discAnyRating], ['6', '★ 6+'], ['7', '★ 7+'], ['8', '★ 8+']].map(([v, l]) => h('option', { value: v, selected: f.r === v }, l)));
  const langSel = h('select', { 'aria-label': T.discLang }, h('option', { value: '' }, T.discAnyLang), DISC_LANGS.map(c => h('option', { value: c, selected: f.lang === c }, isoName(c, 'language'))));
  // country of origin: "HU" keeps only Hungarian titles, "!HU" leaves them out
  const byName = DISC_COUNTRIES.map(c => [c, isoName(c, 'region')]).sort((a, b) => (a[0] === 'HU' ? -1 : b[0] === 'HU' ? 1 : a[1].localeCompare(b[1])));
  const countrySel = h('select', { 'aria-label': T.discCountry }, h('option', { value: '' }, T.discAnyCountry),
    h('optgroup', { label: T.discCountryOnly }, byName.map(([c, n]) => h('option', { value: c, selected: f.c === c }, n))),
    h('optgroup', { label: T.discCountryNot }, byName.map(([c, n]) => h('option', { value: '!' + c, selected: f.c === '!' + c }, T.discNotIn(n)))));
  const rtSel = h('select', { 'aria-label': T.discRuntime });
  const vSel = h('select', { 'aria-label': T.discFame }, [['', T.discAnyFame], ['100', T.discVotesN(num(100, 0))], ['1000', T.discVotesN(num(1000, 0))], ['10000', T.discVotesN(num(10000, 0))]]
    .map(([v, l]) => h('option', { value: v, selected: f.v === v }, l)));
  const stSel = h('select', { 'aria-label': T.discStatus }, h('option', { value: '' }, T.discAnyStatus),
    DISC_STATUS.map(([k]) => h('option', { value: k, selected: f.st === k }, T['discSt_' + k])));
  // keywords and studios by name: one field, the matches in a list under it
  const tagInput = h('input', { type: 'search', placeholder: T.discTagPh, 'aria-label': T.discTagPh, autocomplete: 'off', 'aria-expanded': 'false', 'aria-controls': 'disc-tpop' });
  const tagPop = h('div.menu-pop.disc-tpop.hidden', { id: 'disc-tpop' });
  const tagBox = h('div.menu.disc-tagsearch', null, h('span.disc-tagico', { 'aria-hidden': 'true' }, icon('tag')), tagInput, tagPop);
  const activeRow = h('div.disc-active', { 'aria-label': T.discActiveTags });
  const fresh = h('button.fchip', { type: 'button', 'aria-pressed': String(f.fresh) });
  const clearBtn = h('button.disc-clear', { type: 'button' }, icon('x'), T.clear);
  const provBox = h('div.menu-pop.disc-spop', { role: 'group', 'aria-label': T.discServices });
  const provBtn = h('button.fchip.disc-sbtn', { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
  const provMenu = dropPill(provBtn, provBox);
  const moreFilters = h('div.disc-filters');
  const filtersBtn = h('button.btn.filters-toggle', { type: 'button', 'aria-expanded': 'false', onclick: () => filtersBtn.setAttribute('aria-expanded', String(moreFilters.classList.toggle('open'))) });
  const body = h('div', { 'aria-live': 'polite' });
  const sentinel = h('div.disc-more');

  const setKind = k => {
    if (f.kind === k) return;
    f.kind = k; f.g = '';
    if (k !== 'series') tags.nw = []; // networks are a series thing
    changed();
  };
  const paintKind = () => put(kindTabs, [['movie', T.discMovies], ['series', T.discSeries]].map(([k, l]) =>
    h('button' + (f.kind === k ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(f.kind === k), onclick: () => setKind(k) }, l)));
  const paintSelects = () => {
    if (!DISC_SORTS(f.kind).some(([v]) => v === f.sort)) f.sort = '';
    put(sortSel, DISC_SORTS(f.kind).map(([v, l]) => h('option', { value: v, selected: f.sort === v }, T[l])));
    if (!DISC_RUNTIMES(f.kind).some(([k]) => k === f.rt)) f.rt = '';
    put(rtSel, h('option', { value: '' }, T.discAnyRuntime), DISC_RUNTIMES(f.kind).map(r => h('option', { value: r[0], selected: f.rt === r[0] }, (f.kind === 'series' ? T.discEpisodes + ': ' : '') + runtimeLabel(r))));
    if (f.kind !== 'series') f.st = '';
    stSel.style.display = f.kind === 'series' ? '' : 'none';
    stSel.value = f.st;
    const gs = f.kind === 'series' ? opts.series_genres : opts.movie_genres;
    put(genreSel, h('option', { value: '' }, T.discAnyGenre), gs.map(g => h('option', { value: g.id, selected: f.g === String(g.id) }, g.name)));
    genreSel.style.display = gs.length ? '' : 'none';
  };
  const paintProv = () => {
    provMenu.style.display = bigProvs.length ? '' : 'none';
    const sel = bigProvs.filter(p => f.p.has(String(p.id)));
    provBtn.classList.toggle('on', sel.length > 0);
    put(provBtn, sel.length === 1 && sel[0].logo ? h('img', { src: sel[0].logo, alt: '' }) : null,
      sel.length === 0 ? T.discServices : sel.length === 1 ? provName(sel[0]) : T.discServices + ' · ' + sel.length, icon('chevDown'));
    put(provBox, bigProvs.map(p => {
      const on = f.p.has(String(p.id));
      return h('label.disc-sitem', null, h('input', { type: 'checkbox', checked: on, onchange: () => {
        on ? f.p.delete(String(p.id)) : f.p.add(String(p.id)); changed();
      } }), p.logo ? h('img', { src: p.logo, alt: '', loading: 'lazy' }) : h('span.disc-snologo'), h('span', null, provName(p)));
    }), opts.region && h('p.disc-region', null, T.discRegion(isoName(opts.region, 'region'))));
  };
  const paintBar = () => {
    // what a title search ignores is out of sight while it lasts, and back as it was once the search is cleared
    filtersBtn.hidden = sortCtl.hidden = moreFilters.hidden = searching();
    paintKind(); paintSelects(); paintProv(); paintTags(); clearBtn.style.display = filtered() ? '' : 'none'; // "hide what I have or saw" is a kept preference, not a filter to clear
    [genreSel, yearSel, rateSel, langSel, countrySel, rtSel, vSel, stSel].forEach(s => s.classList.toggle('on', !!s.value));
    fresh.setAttribute('aria-pressed', String(f.fresh)); fresh.classList.toggle('on', f.fresh);
    put(fresh, f.fresh ? icon('check') : null, T.discOnlyNew);
    const n = nFilters() + (f.fresh ? 1 : 0);
    put(filtersBtn, icon('filter'), T.filters, n ? h('span.n', null, '· ' + n) : null);
  };

  // the chosen keywords, studios and networks: always in view (also with the filters folded on a phone); a tap removes one
  const tagName = (k, id) => discTagNames.get(TAG_KIND[k] + ':' + id)?.name;
  function paintTags() {
    const chips = [];
    for (const k of ['kw', 'xkw', 'co', 'nw']) for (const id of tags[k]) {
      const name = tagName(k, id) || '…';
      const label = k === 'xkw' ? T.discWithout(name) : name;
      chips.push(h('button.fchip.on.disc-tchip' + (k === 'xkw' ? '.not' : ''), { type: 'button', 'aria-label': T.discRemoveTag(label),
        onclick: () => { tags[k] = tags[k].filter(x => x !== id); changed(); } },
        h('span.disc-tkind', null, k === 'co' ? T.discStudio : k === 'nw' ? T.discNetwork : T.discKeyword), h('span', null, label), icon('x')));
    }
    put(activeRow, chips);
    activeRow.hidden = chips.length === 0 || searching();
  }
  // names for ids that came in a link
  const unnamed = () => Object.keys(tags).flatMap(k => tags[k].filter(id => !tagName(k, id)).map(id => [TAG_KIND[k], id]));
  async function nameTags() {
    const need = unnamed();
    if (!need.length) return;
    const p = new URLSearchParams();
    for (const what of ['keyword', 'company', 'network']) { const ids = need.filter(([w]) => w === what).map(([, id]) => id); if (ids.length) p.set(what, ids.join(',')); }
    const r = await GET('/api/discover/tagnames?' + p, { quiet: true }).catch(() => ({}));
    for (const [what, list] of Object.entries(r || {})) for (const t of list) discTagNames.set(what + ':' + t.id, t);
    paintTags();
  }
  const addTag = (k, t) => {
    discTagNames.set(TAG_KIND[k] + ':' + t.id, t);
    const id = String(t.id);
    for (const o of ['kw', 'xkw']) if (k !== o && TAG_KIND[k] === 'keyword') tags[o] = tags[o].filter(x => x !== id); // with or without, not both
    if (!tags[k].includes(id)) tags[k] = [...tags[k], id];
    tagInput.value = ''; setTagOpen(false); changed();
  };
  const setTagOpen = open => { tagPop.classList.toggle('hidden', !open); tagInput.setAttribute('aria-expanded', String(open)); };
  const tagClose = e => { if (!tagBox.contains(e.target)) setTagOpen(false); };
  document.addEventListener('mousedown', tagClose);
  onCleanup(() => document.removeEventListener('mousedown', tagClose));
  let tagGen = 0;
  const searchTags = debounce(async () => {
    const v = tagInput.value.trim(), my = ++tagGen;
    if (v.length < 2) return setTagOpen(false);
    const [kws, cos] = await Promise.all(['keyword', 'company'].map(w => GET('/api/discover/tags?what=' + w + '&q=' + encodeURIComponent(v), { quiet: true }).catch(() => [])));
    if (my !== tagGen) return;
    const row = (k, t, extra) => h('div.disc-titem', null,
      h('button', { type: 'button', onclick: () => addTag(k, t) }, h('span', null, t.name)), extra);
    put(tagPop,
      kws.length > 0 && h('div.disc-tgroup', { role: 'group', 'aria-label': T.discKeywords }, h('p.disc-tghead', null, T.discKeywords),
        kws.slice(0, 8).map(t => row('kw', t, h('button.disc-tx', { type: 'button', 'aria-label': T.discWithout(t.name), onclick: () => addTag('xkw', t) }, T.discExclude)))),
      cos.length > 0 && h('div.disc-tgroup', { role: 'group', 'aria-label': T.discStudios }, h('p.disc-tghead', null, T.discStudios),
        cos.slice(0, 6).map(t => row('co', t))),
      !kws.length && !cos.length && h('p.muted.small.disc-tnone', null, T.discTagNone));
    setTagOpen(true);
  }, 300);
  tagInput.addEventListener('input', searchTags);
  tagInput.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' && !tagPop.classList.contains('hidden')) { e.preventDefault(); tagPop.querySelector('button')?.focus(); }
    if (e.key === 'Escape') setTagOpen(false);
  });
  tagPop.addEventListener('keydown', e => {
    const bs = [...tagPop.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' && i < bs.length - 1) { e.preventDefault(); bs[i + 1].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? bs[i - 1] : tagInput).focus(); }
    if (e.key === 'Escape') { setTagOpen(false); tagInput.focus(); }
  });

  sortSel.addEventListener('change', () => { f.sort = sortSel.value; changed(); });
  rtSel.addEventListener('change', () => { f.rt = rtSel.value; changed(); });
  vSel.addEventListener('change', () => { f.v = vSel.value; changed(); });
  stSel.addEventListener('change', () => { f.st = stSel.value; changed(); });
  genreSel.addEventListener('change', () => { f.g = genreSel.value; changed(); });
  yearSel.addEventListener('change', () => { f.y = yearSel.value; changed(); });
  rateSel.addEventListener('change', () => { f.r = rateSel.value; changed(); });
  langSel.addEventListener('change', () => { f.lang = langSel.value; changed(); });
  countrySel.addEventListener('change', () => { f.c = countrySel.value; changed(); });
  fresh.addEventListener('click', () => { f.fresh = !f.fresh; setDiscHidePref(f.fresh); changed(); });
  clearBtn.addEventListener('click', () => {
    f.p.clear(); f.g = f.sort = f.y = f.r = f.lang = f.c = f.rt = f.v = f.st = '';
    for (const k of Object.keys(tags)) tags[k] = [];
    yearSel.value = rateSel.value = langSel.value = countrySel.value = vSel.value = '';
    changed();
  });
  input.addEventListener('input', debounce(() => { f.q = input.value.trim(); changed(); }, 350));
  const suggBtn = h('button.btn.primary', { type: 'button', onclick: async () => {
    suggBtn.disabled = true; suggBtn.setAttribute('aria-busy', 'true');
    try { await suggestTitle(() => reload(), opts); } finally { suggBtn.disabled = false; suggBtn.removeAttribute('aria-busy'); }
  } }, icon('star'), T.discSuggest);

  main.append(h('div.page-head', null, h('h1', null, T.discover), h('div.disc-acts', null, suggBtn, h('a.btn', { href: '#/requests' }, T.myRequests))),
    h('p.muted.disc-lede', null, T.discLede),
    h('div.disc-bar', null,
      searchField(input, 'disc-search'),
      h('div.disc-view', null, kindTabs, h('div.disc-view-r', null, filtersBtn, sortCtl)),
      add(moreFilters, [provMenu, tagBox, genreSel, yearSel, rtSel, rateSel, vSel, stSel, langSel, countrySel, fresh, clearBtn])),
    activeRow, body, sentinel);

  // ---- results
  let gen = 0, page = 0, pages = 0, loading = false;
  const keep = it => !f.fresh || discNew(it);
  const reload = () => changed(true);
  const tiles = items => items.filter(keep).map(it => discoverTile(it, reload));
  const grid = items => h('div.acq-results', null, tiles(items));
  const browseURL = (extra = {}) => {
    const p = new URLSearchParams({ kind: f.kind });
    const prov = extra.p != null ? String(extra.p) : [...f.p].join(',');
    if (prov) p.set('providers', prov);
    const sort = extra.sort != null ? extra.sort : f.sort;
    if (sort) p.set('sort', sort);
    if (f.g) p.set('genres', f.g);
    const yr = DISC_YEARS().find(([v]) => v === f.y);
    if (yr && yr[2]) p.set('from', yr[2]);
    if (yr && yr[3]) p.set('to', yr[3]);
    if (f.r) p.set('rating', f.r);
    if (f.lang) p.set('lang', f.lang);
    if (f.c) p.set('country', f.c);
    const rt = DISC_RUNTIMES(f.kind).find(([k]) => k === f.rt);
    if (rt && rt[1]) p.set('runtime_min', rt[1]);
    if (rt && rt[2]) p.set('runtime_max', rt[2]);
    if (f.v) p.set('votes', f.v);
    const st = DISC_STATUS.find(([k]) => k === f.st);
    if (st && f.kind === 'series') p.set('status', st[1]);
    if (tags.kw.length) p.set('keywords', tags.kw.join(','));
    if (tags.xkw.length) p.set('nokeywords', tags.xkw.join(','));
    if (tags.co.length) p.set('studios', tags.co.join(','));
    if (tags.nw.length && f.kind === 'series') p.set('networks', tags.nw.join(','));
    p.set('page', extra.page || 1);
    return '/api/discover/browse?' + p;
  };
  const shelfOf = (title, items, more, logo) => items.filter(keep).length > 0 && h('section.shelf.disc-shelf', { 'aria-label': title },
    h('div.shelf-head', null, h('h2', null, logo && h('img.disc-shelflogo', { src: logo, alt: '' }), title), more && h('a', { href: more }, T.more)),
    h('div.shelf-track.poster', null, tiles(items)));

  async function showcase(my) {
    const lists = f.kind === 'series'
      ? [['tv_trending', T.discTvTrending], ['tv_airing', T.discTvAiring], ['tv_popular', T.discTvPopular]]
      : [['trending', T.discTrending], ['upcoming', T.discUpcoming], ['popular', T.discPopular], ['top', T.discTop]];
    const provs = bigProvs.slice(0, 4);
    const [res, byProv] = await Promise.all([
      Promise.all(lists.map(([l]) => GET('/api/discover?list=' + l, { quiet: true }).catch(() => []))),
      Promise.all(provs.map(p => GET(browseURL({ p: p.id }), { quiet: true }).then(r => r.results).catch(() => [])))]);
    if (my !== gen) return;
    const kindQ = f.kind === 'series' ? 'kind=series&' : '';
    const shelves = [];
    lists.forEach(([, t], i) => shelves.push(shelfOf(t, res[i])));
    // the services go between the first curated shelf and the rest
    const provShelves = provs.map((p, i) => shelfOf(T.discOnService(p.name), byProv[i], '#/discover?' + kindQ + 'p=' + p.id, p.logo));
    put(body, shelves[0], provShelves, shelves.slice(1));
    if (!body.querySelector('.shelf')) put(body, h('p.empty', null, T.discNothing));
  }

  async function more() {
    if (loading || page >= pages) return;
    loading = true;
    const my = gen;
    try {
      const r = await GET(browseURL({ page: page + 1 }), { quiet: true });
      if (my !== gen) return;
      page = r.page || page + 1; pages = r.total_pages;
      body.querySelector('.acq-results').append(...tiles(r.results));
    } catch { pages = 0; } finally { loading = false; rearm(); }
  }

  async function load() {
    const my = ++gen;
    page = pages = 0;
    put(body, aSkeleton());
    try {
      if (searching()) {
        const find = k => GET('/api/discover/search?kind=' + k + '&q=' + encodeURIComponent(f.q), { quiet: true });
        const other = f.kind === 'series' ? 'movie' : 'series';
        // the chosen kind's failure is shown as one; the other kind only adds a way over to its matches
        const [list, rest] = await Promise.all([find(f.kind), find(other).catch(() => [])]);
        if (my !== gen) return;
        const over = rest.length > 0 && h('button.btn', { type: 'button', onclick: () => setKind(other) }, other === 'series' ? T.discAlsoSeries : T.discAlsoMovies);
        // every match, also what is in the library or seen: whoever types a title wants to know that it's there
        if (list.length) put(body, h('div.acq-results', null, list.map(it => discoverTile(it, reload))), over && h('p.search-more', null, over));
        else put(body, emptyNote(T.searchEmpty, null, over));
        return;
      }
      if (!filtered()) return await showcase(my);
      const r = await GET(browseURL(), { quiet: true });
      if (my !== gen) return;
      page = r.page || 1; pages = r.total_pages;
      put(body, h('p.muted.disc-count', null, T.titlesN(r.total), f.fresh ? ' · ' + T.discHiddenNote : ''), grid(r.results));
      if (!r.total) put(body, emptyNote(T.noResults, f.p.size ? T.discNoResultsHint : null, h('button.btn', { onclick: () => clearBtn.click() }, T.clear)));
      rearm();
    } catch (e) { if (my === gen) put(body, h('p.bad', null, e.message)); }
  }

  function changed(keepURL) {
    if (!keepURL) history.replaceState(history.state, '', url());
    paintBar();
    load();
  }

  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && page > 0) more(); }, { rootMargin: '800px' });
  // observing again reports the current state, so a sentinel still in view (a short page, or one emptied by "only new") loads on
  const rearm = () => { io.unobserve(sentinel); io.observe(sentinel); };
  io.observe(sentinel);
  onCleanup(() => io.disconnect());
  paintBar();
  nameTags();
  const back = state.back?.loaded || 0, mine = state.gen;
  state.loaded = () => page;
  await load();
  while (page < Math.min(back, 15) && page < pages && mine === state.gen) { // coming back: the pages that were loaded
    if (loading) await new Promise(ok => setTimeout(ok, 50)); else await more();
  }
}

async function viewRequests() {
  if (!state.me.can_request) return acqOff('requests', T.myRequests);
  const main = shell('requests');
  main.append(h('div.page-head', null, h('h1', null, T.myRequests), h('a.btn', { href: '#/discover' }, T.discover)), h('p.muted.disc-lede', null, T.reqLede));
  const box = h('div');
  main.append(box);
  let t;
  onCleanup(() => clearTimeout(t));
  const render = async () => {
    const list = (await GET('/api/requests')).filter(r => r.status !== 'canceled');
    put(box, list.length ? h('div.req-list', null, list.map(r => h('div.entry.req', null,
      r.poster ? h('img.match-thumb', { src: r.poster, alt: '' }) : null,
      h('div', null, h('b', null, r.title, r.year ? ' (' + r.year + ')' : ''),
        h('div', null, h('span.badge' + (r.status === 'denied' || r.status === 'failed' ? '.warn' : r.status === 'available' ? '.acq-have' : ''), null, reqLabel(r.status)),
          r.kind === 'series' && h('span.muted.small', null, ' · ' + T.discSeriesOne + ': ' + seasonsLabel(r.seasons)),
          h('span.muted.small', null, ' · ' + ago(Date.now() / 1000 - r.created_at))),
        r.status === 'downloading' && h('div.acq-prog', null, aBar(r.progress, 1), h('span.small.muted', null, num(r.progress * 100, 0) + '%')),
        r.note && h('div.muted.small', null, srv(r.note))),
      h('div.row-gap', null,
        r.status === 'available' && h('button.btn', { onclick: () => (r.kind === 'series' ? seriesDialog : discoverDialog)(r.tmdb_id, render) }, T.discWatch),
        reqDrop(r, render)))))
      : emptyNote(T.reqNone, null, h('a.btn.primary', { href: '#/discover' }, T.discover)));
    clearTimeout(t);
    if (list.some(r => reqOpen(r.status))) t = setTimeout(render, 10000);
  };
  await render();
}

// told once: requested films that arrived since the last visit
async function announceArrivals() {
  if (!state.me || !state.me.can_request) return;
  const list = await GET('/api/requests/unseen', { quiet: true, noRedirect: true }).catch(() => []);
  for (const r of list.slice(0, 3)) toast(T.reqArrived(r.title));
}

// which tab of the admin's request list a state belongs to (canceled ones show only under "all")
const REQ_TAB = { pending: 'pending', approved: 'active', waiting: 'active', downloading: 'active', available: 'done', failed: 'problem', denied: 'problem' };

async function adminAcqRequests(body) {
  let t, dead = false, tab = 'pending', picked = false, list;
  onCleanup(() => { dead = true; clearTimeout(t); });
  const set = await GET('/api/admin/acquire/settings');
  const load = async () => {
    const got = await GET('/api/admin/acquire/requests', { quiet: !!list }).catch(e => { if (!list) throw e; return null; });
    if (dead) return;
    if (got) { list = got; paint(); }
    clearTimeout(t);
    t = setTimeout(load, list.some(r => r.status === 'approved' || r.status === 'downloading') ? 5000 : 30000);
  };
  const decide = async (r, approve) => {
    if (approve) { await POST(`/api/admin/acquire/requests/${r.id}/approve`, {}); toast(T.reqApprovedToast(r.title)); return load(); }
    denyRequest(r, load);
  };
  const remove = async r => {
    if (!await confirmBox(T.reqRemoveAsk(r.title), T.reqRemove)) return;
    await api('DELETE', '/api/requests/' + r.id); load();
  };
  const canSearch = r => r.kind === 'movie' && ['pending', 'approved', 'waiting', 'failed'].includes(r.status) && set.libraries.length > 0;
  const fullTitle = r => r.title + (r.year ? ' (' + r.year + ')' : '');
  // an arrived film can be searched again for another version: that download is not tied to the request,
  // so the request stays „Megérkezett” and the new file joins the film as a second version
  const canSearchMore = r => r.kind === 'movie' && r.status === 'available' && set.libraries.length > 0;
  const acts = r => {
    const more = [
      canSearch(r) && [T.isInteractive, () => movieInteractive(r.tmdb_id, fullTitle(r), r.library_id || 0, r.id)],
      ['waiting', 'failed', 'denied', 'canceled'].includes(r.status) && [T.reqRemove, () => remove(r)],
    ].filter(Boolean);
    return h('div.q-side', null,
      r.status === 'pending' && h('button.btn.small.primary', { onclick: () => decide(r, true) }, T.reqApprove),
      r.status === 'pending' && h('button.btn.small', { onclick: () => decide(r, false) }, T.reqDeny),
      ['waiting', 'failed', 'denied'].includes(r.status) && h('button.btn.small', { onclick: () => decide(r, true) }, T.retry),
      r.status === 'downloading' && h('a.btn.small.ghost', { href: '#/admin/acquire/queue' }, T.aAcqQueue),
      canSearchMore(r) && h('button.btn.small.ghost', { title: T.isInteractive, onclick: () => movieInteractive(r.tmdb_id, fullTitle(r), r.library_id || 0, 0) }, icon('search'), T.isInteractiveShort),
      more.length > 0 && h('button.btn.small.ghost.icon-only', { 'aria-label': T.moreActions, title: T.moreActions, 'aria-haspopup': 'menu', onclick: e => popMenu(e.currentTarget, more) }, icon('more', true)));
  };
  const row = r => {
    const bad = r.status === 'failed' || r.status === 'denied';
    const meta = [r.kind === 'series' ? T.discSeriesOne + ': ' + seasonsLabel(r.seasons) : '', r.library_name, T.reqBy(r.user_name || '–'), ago(Date.now() / 1000 - r.created_at)].filter(Boolean);
    return h('li.q-row.rq-row', null, h('div.rq-main', null,
      h('div.rq-thumb', null, r.poster ? h('img', { src: r.poster, alt: '', loading: 'lazy' }) : icon(r.kind === 'series' ? 'tv' : 'film')),
      h('div.q-title', null, h('b', { title: fullTitle(r) }, r.title, r.year ? h('span.muted', null, ' (' + r.year + ')') : null),
        h('div.small.muted.rq-meta', null, meta.join(' · ')),
        r.note && h('div.small.rq-note' + (bad ? '.bad' : '.muted'), { title: srv(r.note) }, srv(r.note))),
      h('div.q-state', null, h('span.badge' + (bad ? '.warn' : r.status === 'available' ? '.acq-have' : r.status === 'pending' ? '.amber' : ''), null, reqLabel(r.status)),
        r.status === 'downloading' && h('div.q-prog', null, aBar(r.progress, 1), h('span.small.muted', null, num(r.progress * 100, 0) + '%'))),
      acts(r)));
  };
  const paint = () => {
    const count = { pending: 0, active: 0, done: 0, problem: 0, all: list.length };
    for (const r of list) if (REQ_TAB[r.status]) count[REQ_TAB[r.status]]++;
    if (!picked) tab = count.pending ? 'pending' : count.active ? 'active' : count.problem ? 'problem' : 'all';
    const shown = list.filter(r => tab === 'all' || REQ_TAB[r.status] === tab);
    const tabs = [['pending', T.reqTabPending], ['active', T.qActive], ['problem', T.reqTabProblem], ['done', T.reqTabDone], ['all', T.qAll]];
    put(body, aHead(T.aAcqRequests, T.aLedeAcqRequests, h('a.btn', { href: '#/admin/acquire/queue' }, T.aAcqQueue)),
      list.length ? [
        h('div.chips.q-tabs', { role: 'tablist' }, tabs.map(([k, l]) => h('button.chip' + (tab === k ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; picked = true; paint(); } },
          l, h('span.n', null, ' ' + count[k])))),
        shown.length ? h('ul.q-list', null, shown.map(row)) : h('p.empty', null, T.qNone)]
        : emptyNote(T.reqNoneAll, T.reqNoneHint, h('a.btn', { href: '#/discover' }, T.discover)));
  };
  await load();
}

// ===================================================================== series (acquisition M3)
const seasonsLabel = s => s === 'all' || !s ? T.monAll : s === 'future' ? T.monFuture : T.seasonsList(s.split(',').join(', '));

// the "which seasons" control shared by the request dialog and the admin's follow dialog
function seasonPicker(seasons, initialMode = 'all', initialSet = []) {
  const mode = h('select', { 'aria-label': T.monWhat }, [['all', T.monAll], ['future', T.monFuture], ['seasons', T.monSeasons]].map(([v, l]) => h('option', { value: v, selected: v === initialMode }, l)));
  const boxes = seasons.map(s => [s.number, h('input', { type: 'checkbox', checked: initialSet.includes(s.number) })]);
  const list = h('div.season-picks', null, seasons.map((s, i) => h('label.check', null, boxes[i][1],
    h('span', null, T.seasonN(s.number), h('span.muted.small', null, ' · ' + T.epCount(s.episode_count) + (s.have ? ' · ' + T.seasonHave(s.have) : ''))))));
  const sync = () => list.classList.toggle('hidden', mode.value !== 'seasons');
  mode.addEventListener('change', sync); sync();
  return { el: h('div', null, field(T.monWhat, mode), list), mode: () => mode.value, chosen: () => boxes.filter(([, b]) => b.checked).map(([n]) => n) };
}

async function seriesDialog(id, onChange, back, pick) {
  const d = await GET('/api/discover/series/' + id, { quiet: !!pick });
  const r = d.request;
  const lc = !r ? libChoice((await GET('/api/discover/libraries')).shows, T.discNoShowLib) : null;
  if (pick && !pick.alive()) return;
  const mine = r && r.user_id === state.me.user.id;
  const facts = [d.year, T.seasonsCount(d.seasons.length), (d.genres || []).slice(0, 3).join(', '), d.ended ? T.seriesEnded : null].filter(Boolean).join(' · ');
  const picker = seasonPicker(d.seasons);
  const status = r ? h('p', null, h('span.badge', null, reqLabel(r.status)), ' ', h('span.muted.small', null, seasonsLabel(r.seasons)),
      r.user_name && !mine ? h('span.muted.small', null, ' · ' + T.reqBy(r.user_name)) : null, r.note ? h('div.muted.small', null, srv(r.note)) : null)
    : d.followed ? h('p.ok', null, T.seriesFollowed) : null;
  let shut = () => {};
  const scores = h('div.scores-slot.compact', { hidden: true });
  fillScores(`/api/discover/series/${d.id}/scores`, scores, null, true);
  const here = { onChange, go: it => { shut(); openDisc(it, onChange, () => seriesDialog(id, onChange, back, pick)); } };
  const m = modal(d.title + (d.year ? ' (' + d.year + ')' : ''), h('div', null, pick && pick.head, h('div.disc-detail', null,
    d.poster && h('img.acq-mposter', { src: d.poster, alt: '' }),
    h('div.acq-mbody', null, d.original_title && d.original_title !== d.title && h('p.muted.small', null, d.original_title),
      h('p.muted', null, facts), scores, seenBlock(d.watched, d.seasons), trailerSlot('series', d.id), d.overview && h('p.acq-overview', null, d.overview), status,
      watchBlock(d.watch, 'series', () => shut()),
      !r && d.seasons.length > 0 && picker.el, lc && lc.el)),
    discExtras('series', d.id, here)),
  close => (shut = close, [
    back && h('button.btn.disc-back', { onclick: () => { close(); back(); } }, icon('back'), T.back),
    pick && pick.next,
    h('button.btn', { onclick: close }, T.close),
    d.item_id ? h('a.btn', { href: '#/item/' + d.item_id, onclick: close }, icon('play'), T.discWatch) : null,
    r && mine ? reqDrop(r, () => { close(); onChange && onChange(); }) || null : null,
    !r && h('button.btn.primary', { disabled: !lc.ok, onclick: async e => {
      const b = e.currentTarget;
      const m = picker.mode(), chosen = picker.chosen();
      if (m === 'seasons' && !chosen.length) return toast(T.pickSeason, true);
      b.disabled = true;
      try {
        const q = await POST('/api/requests', { kind: 'series', tmdb_id: d.id, seasons: m === 'seasons' ? chosen.join(',') : m, library_id: lc.value() });
        close(); toast(q.status === 'pending' ? T.reqSentPending(d.title) : T.reqSentApproved(d.title)); onChange && onChange();
      } finally { b.disabled = false; }
    } }, icon('plus'), T.discAsk)]), pick && pick.closed);
  pick && pick.opened(m);
  m.box.classList.add('wide', 'disc-modal');
}


// ===================================================================== interactive search (like Radarr / Sonarr)
// Every release from every indexer in one sortable table; any of them can be downloaded – a rejected one after a
// warning that says why it was rejected. load() → { results, errors }, grab(release) starts the download.
function interactiveSearch({ title, load, grab }) {
  let sortKey = 'score', dir = -1, hideRej = false, data = null;
  const body = h('div.isearch', null, h('div.acq-loading', null, h('div.spin'), h('p.muted', null, T.acqSearching)));
  const m = modal(T.isTitle(title), body, close => [h('button.btn', { onclick: close }, T.close)]);
  m.box.classList.add('wide', 'is-modal');
  const age = r => { const t = Date.parse(r.published); return t > 0 && t < Date.now() + 864e5 ? (Date.now() - t) / 1000 : null; };
  const qrank = r => (r.release.resolution || 0) * 100 + ({ remux: 60, bluray: 50, webdl: 45, webrip: 35, hdtv: 15, dvd: 5 }[r.release.source] || 0);
  const val = {
    age: r => { const a = age(r); return a == null ? Infinity : a; },
    title: r => r.title.toLowerCase(),
    indexer: r => (r.indexer || '').toLowerCase(),
    size: r => r.size || 0,
    peers: r => r.seeders,
    quality: qrank,
    score: r => (r.rejected ? -1e6 : 0) + r.score,
  };
  const cols = [['age', T.isAge], ['title', T.acqRelease], ['indexer', T.acqIndexer], ['size', T.acqSize], ['peers', T.isPeers], ['quality', T.isQuality], ['score', T.acqScore]];
  const sent = new Set();
  function render() {
    const rows = data.results.filter(r => !hideRej || !r.rejected).slice().sort((a, b) => {
      const x = val[sortKey](a), y = val[sortKey](b);
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
    const nRej = data.results.filter(r => r.rejected).length;
    const head = h('tr', null, cols.map(([k, l]) => h('th', null, h('button.is-sort' + (k === sortKey ? '.on' : ''), { type: 'button', 'aria-sort': k === sortKey ? (dir > 0 ? 'ascending' : 'descending') : null,
      onclick: () => { if (sortKey === k) dir = -dir; else { sortKey = k; dir = k === 'title' || k === 'indexer' || k === 'age' ? 1 : -1; } render(); } },
      l, k === sortKey ? (dir > 0 ? ' ▲' : ' ▼') : ''))), h('th'));
    const row = r => {
      const key = r.info_hash || r.guid || r.title;
      const btn = h('button.btn' + (r.rejected ? '' : '.primary'), { disabled: sent.has(key), 'aria-label': T.acqGrab + ': ' + r.title, onclick: async e => {
        const b = e.currentTarget;
        if (r.rejected && !await confirmBox(T.isGrabRejected(acqReject(r.rejected)), T.acqGrab)) return;
        b.disabled = true;
        try { await grab(r); sent.add(key); toast(T.isSent(r.title)); render(); } catch { b.disabled = false; }
      } }, sent.has(key) ? icon('check') : icon('dl'));
      const a = age(r);
      return h('tr' + (r.rejected ? '.acq-rej' : ''), null,
        h('td.is-age', null, a == null ? '–' : ago(a)),
        h('td.acq-rel', null, h('div.acq-reltitle', { title: r.title }, r.title),
          h('div.acq-tags', null, r.release.season >= 0 && h('span.badge', null, r.release.episodes && r.release.episodes.length ? r.release.episodes.map(e => `S${String(r.release.season).padStart(2, '0')}E${String(e).padStart(2, '0')}`).join(' ') : T.isPack(r.release.season)),
            r.release.codec && h('span.badge', null, r.release.codec.toUpperCase()), r.release.hdr && h('span.badge', null, r.release.hdr.toUpperCase()),
            (r.release.languages || []).includes('hun') && h('span.badge.acq-hun', null, 'HUN'),
            r.info_url && /^https?:/.test(r.info_url) && h('a.small', { href: r.info_url, target: '_blank', rel: 'noopener noreferrer' }, T.acqInfo)),
          r.rejected && h('div.bad.small', null, acqReject(r.rejected))),
        h('td', null, r.indexer),
        h('td.is-num', null, r.size ? fmtBytes(r.size) : '–'),
        h('td.is-num', null, r.seeders >= 0 ? num(r.seeders, 0) + ' / ' + num(Math.max(r.peers, 0), 0) : '–'),
        h('td', null, r.quality || '–'),
        h('td.is-num', null, r.rejected ? '–' : num(r.score, 0)),
        h('td.a-tbl-acts', null, btn));
    };
    put(body,
      h('div.is-bar', null, h('span.muted.small', null, T.acqFound(data.results.length, data.results.length - nRej)),
        nRej > 0 && h('label.check.small', null, h('input', { type: 'checkbox', checked: hideRej, onchange: e => { hideRej = e.target.checked; render(); } }), T.isHideRejected)),
      (data.errors || []).length > 0 && h('div.acq-errs', { role: 'alert' }, data.errors.map(e => h('p.bad.small', null, e.name + ': ' + srv(e.error)))),
      rows.length ? h('div.scroll-x', null, h('table.tbl.is-tbl', null, h('thead', null, head), h('tbody', null, rows.map(row)))) : h('p.empty', null, T.acqNoReleases));
  }
  load().then(d => { data = { results: d.results || [], errors: d.errors || [] }; render(); }, e => put(body, h('p.bad', null, e.message)));
}

function movieInteractive(tmdbId, title, libraryId, requestId, profileId = 0) {
  interactiveSearch({
    title,
    load: () => GET('/api/admin/acquire/releases?tmdb_id=' + tmdbId + '&profile_id=' + profileId, { quiet: true }),
    grab: rel => POST('/api/admin/acquire/grab', { tmdb_id: tmdbId, library_id: libraryId, release: rel, request_id: requestId || 0, profile_id: profileId }),
  });
}

function acqStatsPanel(st) {
  const d = st.downloads, r = st.requests;
  const tile = (n, l) => h('div.acq-stat', null, h('b', null, n), h('span.muted.small', null, l));
  const rate = d.done + d.failed > 0 ? Math.round(d.done / (d.done + d.failed) * 100) + '%' : '–';
  return h('section.acq-stats', { 'aria-label': T.statTitle },
    h('div.acq-stat-row', null, tile(num(d.done, 0), T.statDone), tile(fmtBytes(d.bytes), T.statBytes), tile(rate, T.statSuccess),
      tile(num(d.active, 0), T.statActive), tile(num(r.open, 0), T.statOpenReq), tile(num(st.series, 0), T.statFollowed)),
    (st.requesters.length > 0 || st.indexers.length > 0) && h('div.acq-stat-lists', null,
      st.requesters.length > 0 && h('div', null, h('h3.small.muted', null, T.statRequesters), h('ol.small', null, st.requesters.map(x => h('li', null, x.name + ' · ' + T.statReqCount(x.count, x.done || 0))))),
      st.indexers.length > 0 && h('div', null, h('h3.small.muted', null, T.statIndexers), h('ol.small', null, st.indexers.map(x => h('li', null, x.name + ' · ' + T.statIdxCount(x.count, x.done || 0)))))));
}

