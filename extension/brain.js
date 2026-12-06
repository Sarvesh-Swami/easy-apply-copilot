/* Easy Apply Copilot - brain (runs inside the LinkedIn tab)
 * Load config.js first (window.LEA_CONFIG), then this file.
 * Console / Claude API:  LEA.start({max:5}) LEA.stop() LEA.status() LEA.wait(ms) LEA.answer(text) LEA.report()
 * Inputs: real mouse/keyboard through hands.ps1 (title bridge) when it is running, DOM actions otherwise.
 */
(() => {
  'use strict';
  const CFG = window.LEA_CONFIG;
  if (!CFG) throw new Error('LEA_CONFIG missing - load config.js first');
  if (window.LEA && window.LEA.__running) return 'LEA already running';
  const VERSION = '0.1.6';

  // ---------- utils ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pause = ([a, b]) => sleep(rnd(a, b));
  const norm = s => (s || '').toLowerCase().replace(/[*?]/g, '').replace(/\s+/g, ' ').trim();
  const txt = el => (el && (el.innerText || el.textContent) || '').replace(/\s+/g, ' ').trim();
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('lea_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('lea_' + k, JSON.stringify(v)); } catch (e) { } },
  };
  let CONCEPTS = CFG.concepts.map(([id, rx, a]) => ({ id, re: new RegExp(rx, 'i'), a }));
  const RX_INC = new RegExp(CFG.filters.include, 'i'), RX_EXC = new RegExp(CFG.filters.exclude, 'i');

  // ---------- state + logging ----------
  const S = {
    running: false, stopFlag: false, native: false, phase: 'idle', job: null, pending: null,
    log: LS.get('log', []), seq: LS.get('seq', 0), learned: LS.get('learned', {}),
    queue: LS.get('queue', []), seen: LS.get('seen', {}), jobs: LS.get('jobs', []),
    day: LS.get('day', { date: '', count: 0 }), waiters: [],
  };
  let saveT = null;
  const persist = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (S.log.length > 1500) S.log = S.log.slice(-1200);
      LS.set('log', S.log); LS.set('seq', S.seq); LS.set('learned', S.learned); LS.set('queue', S.queue);
      LS.set('seen', S.seen); LS.set('jobs', S.jobs.slice(-300)); LS.set('day', S.day);
    }, 300);
  };
  function log(ev, data = {}) {
    const e = { n: ++S.seq, t: new Date().toISOString().slice(11, 19), ev, ...data };
    S.log.push(e); persist();
    S.waiters.splice(0).forEach(f => f());
    return e;
  }
  const J = () => S.job || { stats: {} };
  const bump = (k, n = 1) => { const s = J().stats; s[k] = (s[k] || 0) + n; };

  // ---------- DOM finders ----------
  const applyDlg = () => [...document.querySelectorAll('dialog[open]')].find(d => /Apply to /.test(d.innerText || '')) || null;
  const shadowRoots = () => { const out = []; const walk = r => r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) { out.push(e.shadowRoot); walk(e.shadowRoot); } }); walk(document); return out; };
  function findPopup(match) {
    const re = new RegExp(match, 'i');
    const roots = [document, ...shadowRoots()];
    for (const r of roots) {
      if (!re.test(r.textContent || '')) continue;
      const box = [...r.querySelectorAll('dialog,[role=dialog],[role=alertdialog],[role=alert],div,section')]
        .filter(e => re.test(e.textContent || '') && e.querySelector('button') && isVisible(e))
        .sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0];
      if (box) return box;
    }
    return null;
  }
  const btnText = b => (b.innerText || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  const findBtn = (root, names) => {
    const bs = [...root.querySelectorAll('button')].filter(isVisible);
    for (const n of names) { const b = bs.find(b => btnText(b).toLowerCase() === n.toLowerCase()); if (b) return b; }
    for (const n of names) { const b = bs.find(b => (b.getAttribute('aria-label') || '').toLowerCase().includes(n.toLowerCase())); if (b) return b; }
    return null;
  };
  function isVisible(el) { if (!el || !el.getClientRects) return false; const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; }
  const optText = r => { let n = r; for (let k = 0; k < 4 && n; k++) { n = n.parentElement; const t = txt(n); if (t) return t; } return r.value || ''; };
  function qText(el) {
    const al = el.getAttribute('aria-label');
    if (al && !/\.(pdf|docx?)$/i.test(al)) return al.trim();
    const w = el.closest('[componentkey]');
    const scope = w || el.parentElement?.parentElement?.parentElement;
    if (scope) {
      if (el.id) { const l = scope.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l && txt(l)) return txt(l); }
      const c = [...scope.querySelectorAll('legend,label,p,span')].map(txt).filter(t => t.length > 2 && !/characters|^\d+\/\d+/.test(t));
      if (c[0]) return c[0];
    }
    return '';
  }

  // ---------- "application sent" popup watcher ----------
  // LinkedIn renders it inside the shadow root of #interop-outlet, 1-2 s after submit.
  // Checked every 150 ms; closed with a direct click (it is not part of the form, so no mouse trip).
  function sentPopup() {
    const sr = document.getElementById('interop-outlet')?.shadowRoot;
    if (!sr || !/application was sent to/i.test(sr.textContent || '')) return null;
    return [...sr.querySelectorAll('div')].filter(e => /application was sent to/i.test(e.textContent || '') && e.querySelector('button'))
      .sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0] || null;
  }
  const W = { seenAt: 0, closed: 0, lastLatency: null, busy: false };
  setInterval(() => {
    const box = sentPopup();
    if (!box) { W.seenAt = 0; return; }
    if (!W.seenAt) W.seenAt = Date.now();
    const b = [...box.querySelectorAll('button')].find(b => /^not now$/i.test(btnText(b))) || [...box.querySelectorAll('button')].find(b => /dismiss|close/i.test(b.getAttribute('aria-label') || ''));
    if (!b || W.busy || Date.now() - W.seenAt < 120) return;   // tiny delay so it isn't closed in the same frame it paints
    W.busy = true;
    const seen = W.seenAt, company = (box.innerText.match(/sent to ([^!\n]+)/) || [])[1];
    const done = how => { W.closed++; W.lastLatency = Date.now() - seen; W.busy = false; W.seenAt = 0; log('popup', { id: 'sent', by: how, ms: W.lastLatency, company }); };
    if (S.native) click(b, 'popup not now').then(() => done('mouse'), () => { b.click(); done('dom'); });
    else { b.click(); done('dom'); }
  }, 150);

  // ---------- page detection ----------
  function detect() {
    if (sentPopup()) return { kind: 'SENT_POPUP' };
    if (findPopup('Save this application')) return { kind: 'DISCARD_CONFIRM' };
    const d = applyDlg();
    if (d) {
      const t = d.innerText || '';
      const pg = (t.match(/(\d+)\/(\d+) pages/) || []);
      const base = { pages: pg[0] || '', head: t.split('\n')[0] };
      if (/Review your application/.test(t)) return { kind: 'REVIEW', ...base };
      const hasSubmit = !!findBtn(d, ['Submit application']);
      if (!pg[0] && hasSubmit) return { kind: 'SINGLE', ...base };
      if (/Contact info/.test(t)) return { kind: 'CONTACT', ...base };
      if (resumeRadios(d).length && !questions(d).length) return { kind: 'RESUME', ...base };
      return { kind: 'QUESTIONS', ...base, section: (t.split('\n').find(l => l.length > 3 && !/Apply to|pages/.test(l)) || '') };
    }
    const other = [...document.querySelectorAll('dialog[open],[role=alertdialog],[aria-modal=true]')].find(isVisible);
    if (other && txt(other)) return { kind: 'UNKNOWN_POPUP', text: txt(other).slice(0, 200) };
    return { kind: 'LIST' };
  }
  const signature = () => { const d = applyDlg(); if (!d) return 'none'; const qs = questions(d); return (d.innerText.match(/\d+\/\d+ pages/) || [''])[0] + '|' + (qs[0]?.q || '') + '|' + /Review your application/.test(d.innerText); };
  const resumeRadios = d => [...d.querySelectorAll('input[type=radio]')].filter(r => /\.(pdf|docx?)$/i.test(r.getAttribute('aria-label') || ''));

  // ---------- question extraction ----------
  function questions(d = applyDlg()) {
    if (!d) return [];
    const out = [], seenNames = new Set(), seenBoxes = new Set();
    const els = [...d.querySelectorAll('input:not([type=hidden]):not([type=file]),select,textarea')];
    for (const el of els) {
      let type = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : (el.type || 'text');
      if (type === 'radio') {
        if (/\.(pdf|docx?)$/i.test(el.getAttribute('aria-label') || '')) continue;
        if (seenNames.has(el.name)) continue; seenNames.add(el.name);
        const group = [...d.querySelectorAll(`input[type=radio][name="${CSS.escape(el.name)}"]`)];
        const ch = group.find(r => r.checked);
        out.push({ type, el, group, q: qText(el), options: group.map(optText), value: ch ? optText(ch) : '', req: isReq(el) });
      } else if (type === 'checkbox') {
        const q = qText(el), o = optText(el);
        if (/^follow /i.test(o) || /^follow /i.test(q)) continue;
        const box = el.closest('[componentkey]') || el.parentElement;
        if (seenBoxes.has(box)) continue; seenBoxes.add(box);
        const group = [...box.querySelectorAll('input[type=checkbox]')];
        out.push({ type, el, group, q: q || o, options: group.map(optText), value: group.filter(c => c.checked).map(optText).join(', '), req: isReq(el) });
      } else if (type === 'select') {
        const opts = [...el.options].map(o => o.text.trim());
        out.push({ type, el, q: qText(el), options: opts, value: el.selectedIndex > 0 ? opts[el.selectedIndex] : '', req: isReq(el) });
      } else {
        const combo = el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete');
        out.push({ type: type === 'textarea' ? 'textarea' : 'text', subtype: el.type, combo, el, q: qText(el), value: el.value || '', req: isReq(el), placeholder: el.placeholder || '' });
      }
    }
    return out;
  }
  function isReq(el) {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    const w = el.closest('[componentkey]'); const first = w ? (w.innerText || '').split('\n')[0] : '';
    return /\*\s*$/.test(first);
  }
  function fieldError(f) {
    const w = f.el.closest('[componentkey]') || f.el.parentElement?.parentElement;
    const t = w ? w.innerText || '' : '';
    const m = t.match(/(Invalid input|This field is required|Please enter[^\n]*|Enter a (valid )?[^\n]*|[^\n]*must be[^\n]*|Please make a selection)/i);
    return m ? m[0] : '';
  }

  // ---------- answers ----------
  function resolve(f) {
    const k = norm(f.q);
    if (!k) return null;
    if (window.LEA_HOOKS && typeof window.LEA_HOOKS.resolve === 'function') { try { const h = window.LEA_HOOKS.resolve(f, k); if (h) return h; } catch (e) { } }
    if (S.learned[k] !== undefined) return { a: S.learned[k], src: 'learned' };
    if (CFG.bank[k] !== undefined) return { a: CFG.bank[k], src: 'bank' };
    if ((f.type === 'radio' || f.type === 'select') && f.options.some(o => /^yes/i.test(o)) && f.options.some(o => /^no/i.test(o))
        && /years|experience|worked|hands-on|familiar|knowledge|proficien/.test(k)
        && !/master|publish|sponsor|visa|serv(ing|icing).*notice|start immediately|disabilit|veteran|criminal|convicted|resume include|link to/.test(k))
      return { a: 'Yes', src: 'rule:yn_experience' };
    for (const c of CONCEPTS) if (c.re.test(k)) return { a: c.a, src: 'concept:' + c.id };
    if (f.type === 'checkbox' && /consent|agree|acknowledge|i understand|privacy|personal data/i.test(f.q + ' ' + f.options.join(' '))) return { a: '@CHECK', src: 'rule:consent' };
    return null;
  }
  function expand(a, f) {
    const F = CFG.facts;
    if (a === '@SUMMARY') return F.summary;
    if (a === '@PROJECT') return F.project;
    if (a === '@SKILLS') return F.skills;
    if (a === '@HEADLINE') return F.headline;
    if (a === '@DOB') {
      const { y, m, d } = F.dob, p = n => String(n).padStart(2, '0');
      if (f.subtype === 'date') return `${y}-${p(m)}-${p(d)}`;
      if (/dd.?mm/i.test(f.placeholder)) return `${p(d)}/${p(m)}/${y}`;
      if (/mm.?dd/i.test(f.placeholder)) return `${p(m)}/${p(d)}/${y}`;
      return `${p(d)}/${p(m)}/${y}`;
    }
    return a;
  }
  function pickRange(opts, a) {
    const n = parseFloat(a); if (isNaN(n)) return -1; let best = -1, bestLo = -1;
    opts.forEach((t, i) => {
      let m, lo, hi;
      if ((m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/i))) { lo = +m[1]; hi = +m[2]; }
      else if ((m = t.match(/(\d+)\s*\+|more than (\d+)|(\d+) or more|above (\d+)/i))) { lo = +(m[1] || m[2] || m[3] || m[4]); hi = 1e9; }
      else if ((m = t.match(/less than (\d+)|under (\d+)|<\s*(\d+)/i))) { lo = 0; hi = +(m[1] || m[2] || m[3]); }
      else if ((m = t.match(/^(\d+(?:\.\d+)?)\b/))) { lo = hi = +m[1]; }
      else return;
      if (n >= lo && n <= hi && lo > bestLo) { best = i; bestLo = lo; }
    });
    return best;
  }
  function fitOption(opts, a) {
    const valid = opts.map((o, i) => ({ o, i })).filter(x => x.o && !/^(select an option|select|choose|--)/i.test(x.o));
    if (!valid.length) return -1;
    const al = String(a).toLowerCase().trim();
    if (a === '@HIGHEST') return valid[valid.length - 1].i;
    if (a === '@DECLINE') { const d = valid.find(x => /prefer not|decline|don.?t wish|not to (say|disclose)|rather not/i.test(x.o)); return d ? d.i : -1; }
    let x = valid.find(v => v.o.toLowerCase() === al); if (x) return x.i;
    x = valid.find(v => v.o.toLowerCase().startsWith(al) || al.startsWith(v.o.toLowerCase())); if (x) return x.i;
    if (/^(yes|no)\b/.test(al)) { x = valid.find(v => v.o.toLowerCase().startsWith(al.split(/\W/)[0])); if (x) return x.i; }
    const r = pickRange(opts, a); if (r >= 0 && valid.some(v => v.i === r)) return r;
    x = valid.find(v => v.o.toLowerCase().includes(al) || (al.length > 3 && al.includes(v.o.toLowerCase()))); if (x) return x.i;
    return -1;
  }
  function numericOf(a, q) {
    if (/^yes/i.test(a) && /experience|years|worked|hands-on/i.test(q)) return CFG.facts.years;
    if (/lpa|lakh/i.test(a)) { const n = parseFloat(a); if (!isNaN(n)) return String(Math.round(n * 100000)); }
    const m = String(a).match(/\d+(\.\d+)?/); return m ? m[0] : null;
  }

  // ---------- native bridge (title channel to hands.ps1) ----------
  const Bridge = {
    id: 0, sid: Math.random().toString(36).slice(2, 8),
    busy: false,
    async send(cmd, verify, timeout) {
      while (this.busy) await sleep(60);
      this.busy = true;
      try { return await this._send(cmd, verify, timeout); } finally { this.busy = false; }
    },
    async _send(cmd, verify, timeout) {
      const id = ++this.id;
      const payload = JSON.stringify({ sid: this.sid, id, ...cmd, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio });
      const title = 'LEA#' + id + '#' + payload;
      const orig = /^(\(\d+\)\s*)?LEA#/.test(document.title) ? (this.orig || 'LinkedIn') : document.title;
      this.orig = orig;
      document.title = title;
      const keep = setInterval(() => { if (document.title !== title) document.title = title; }, 250);
      const t0 = Date.now(); let ok = false;
      try {
        while (Date.now() - t0 < timeout) { if (verify()) { ok = true; break; } await sleep(80); }
      } finally { clearInterval(keep); document.title = orig; }
      log(ok ? 'native_ok' : 'native_timeout', { op: cmd.op, ms: Date.now() - t0 });
      return ok;
    },
  };
  // trusted-event watchers
  const T = { lastMove: 0, lastKey: 0, clicks: [] };
  addEventListener('mousemove', e => { if (e.isTrusted) T.lastMove = Date.now(); }, true);
  addEventListener('keydown', e => {
    if (!e.isTrusted) return; T.lastKey = Date.now();
    if (e.key === 'Pause') { S.stopFlag = true; log('stop_key'); }
  }, true);
  addEventListener('click', e => { if (e.isTrusted) T.clicks.push({ t: Date.now(), path: e.composedPath(), x: e.clientX, y: e.clientY }); if (T.clicks.length > 20) T.clicks.shift(); }, true);

  async function handshake() {
    if (CFG.input === 'dom') { S.native = false; return false; }
    let ok = false;
    for (let i = 0; i < 2 && !ok; i++) {
      const since = Date.now();
      ok = await Bridge.send({ op: 'move', x: Math.round(innerWidth * rnd(0.25, 0.75)), y: Math.round(innerHeight * rnd(0.15, 0.85)) }, () => T.lastMove > since, 5000);
    }
    S.native = ok;
    log('handshake', { native: ok });
    return ok;
  }

  // ---------- actions (native first, DOM fallback) ----------
  function deepElementFromPoint(x, y) { let e = document.elementFromPoint(x, y); while (e && e.shadowRoot) { const d = e.shadowRoot.elementFromPoint(x, y); if (!d || d === e) break; e = d; } return e; }
  function clickPoint(el) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width * rnd(0.35, 0.65)), y: Math.round(r.top + r.height * rnd(0.35, 0.65)) };
  }
  function scrollParent(el) {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const st = getComputedStyle(n);
      if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 4) return n;
    }
    return null;
  }
  async function bringIntoView(el) {
    for (let i = 0; i < 8; i++) {
      const r = el.getBoundingClientRect();
      if (r.top >= 70 && r.bottom <= innerHeight - 40) return;
      if (!S.native) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); await sleep(rnd(450, 800)); return; }
      const sc = scrollParent(el);
      const sr = sc ? sc.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight, bottom: innerHeight };
      const vTop = Math.max(sr.top, 70), vBot = Math.min(sr.top + sr.height, innerHeight - 40);
      const dy = (r.top + r.height / 2) - (vTop + vBot) / 2;                  // > 0: content must move up (scroll down)
      const notches = Math.max(-5, Math.min(5, Math.round(dy / 100) || Math.sign(dy)));
      const pt = { x: Math.round(sr.left + sr.width * rnd(0.3, 0.7)), y: Math.round(vTop + (vBot - vTop) * rnd(0.35, 0.65)) };
      const scroller = sc || document.scrollingElement;
      const canDown = scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2, canUp = scroller.scrollTop > 2;
      if ((notches > 0 && !canDown) || (notches < 0 && !canUp)) return;   // already at the end: element is as visible as it gets
      const before = r.top;
      const ok = await Bridge.send({ op: 'wheel', x: pt.x, y: pt.y, notches }, () => Math.abs(el.getBoundingClientRect().top - before) > 15, 5000);
      if (!ok) { el.scrollIntoView({ block: 'center' }); bump('dom'); await sleep(400); return; }
      bump('native'); await sleep(rnd(250, 550));
    }
  }
  async function waitStable(el, ms = 1500) {
    let last = null, same = 0; const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const r = el.getBoundingClientRect(); const k = Math.round(r.top) + ',' + Math.round(r.left);
      if (k === last) { if (++same >= 2) return true; } else { same = 0; last = k; }
      await sleep(80);
    }
    return false;
  }
  async function click(el, label = '') {
    if (!el) return false;
    await bringIntoView(el);
    await waitStable(el);
    if (S.native && isVisible(el)) {
      const since = Date.now(); let p = null;
      for (let k = 0; k < 6 && !p; k++) {                 // pick a point where el (not a sticky footer / overlay) is on top
        const q = clickPoint(el), top = deepElementFromPoint(q.x, q.y);
        if (top && (top === el || el.contains(top) || top.contains(el) || (top.tagName === 'LABEL' && top.htmlFor && document.getElementById(top.htmlFor) === el))) p = q;
      }
      if (!p) { log('click_covered', { label }); p = clickPoint(el); }
      const ok = await Bridge.send({ op: 'click', x: p.x, y: p.y }, () => T.clicks.some(c => c.t >= since && (c.path.includes(el) || (Math.abs(c.x - p.x) <= 3 && Math.abs(c.y - p.y) <= 3))), 7000);
      if (ok) { bump('native'); await pause(CFG.timing.afterAction); return true; }
      bump('nativeFail'); await recheckNative();
    }
    el.click(); bump('dom'); log('dom_click', { label });
    await pause(CFG.timing.afterAction);
    return true;
  }
  async function typeInto(f, text) {
    const el = f.el;
    if (S.native) {
      await click(el, 'focus ' + f.q.slice(0, 40));
      if ((document.activeElement === el || el.contains(document.activeElement)) && text.length > (CFG.pasteOver || 90)) {
        const ok = await Bridge.send({ op: 'paste', text, selectAll: true }, () => el.value === text, 6000);
        if (ok) { bump('native'); if (f.combo) await pickSuggestion(el); return true; }
      }
      if (document.activeElement === el || el.contains(document.activeElement)) {
        const chunks = text.match(/[\s\S]{1,120}/g) || [''];
        let ok = true;
        for (let i = 0; i < chunks.length && ok; i++) {
          const target = chunks.slice(0, i + 1).join('');
          ok = await Bridge.send({ op: 'type', text: chunks[i], selectAll: i === 0 }, () => el.value === target, 6000 + chunks[i].length * 260);
        }
        if (ok && el.value === text) { bump('native'); if (f.combo) await pickSuggestion(el); return true; }
        bump('nativeFail'); await recheckNative();
      }
    }
    setVal(el, text); bump('dom');
    if (f.combo) await pickSuggestion(el);
    return true;
  }
  function setVal(el, v) {
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  }
  async function pickSuggestion(el) {
    await sleep(1300);
    const lb = el.getAttribute('aria-controls') && document.getElementById(el.getAttribute('aria-controls'));
    const opt = (lb || document).querySelector('[role=option]');
    if (opt && isVisible(opt)) await click(opt, 'suggestion');
  }
  async function recheckNative() {
    if (!S.native) return;
    const ok = await handshake();
    if (!ok) log('native_lost', { fallback: 'dom' });
  }

  // ---------- fill one question ----------
  async function fill(f, a) {
    const ans = expand(a, f);
    if (ans === '@SKIP') return 'skip';
    if (f.type === 'radio') {
      const i = fitOption(f.options, ans); if (i < 0) return 'nofit';
      const r = f.group[i]; if (r.checked) return 'same';
      const lab = r.id && document.querySelector(`label[for="${CSS.escape(r.id)}"]`);
      const tgt = [lab, r, r.parentElement?.parentElement].find(isVisible) || r;
      await click(tgt, f.q.slice(0, 40) + ' -> ' + f.options[i]);
      if (!r.checked) { r.click(); bump('dom'); }
      return r.checked ? 'ok' : 'fail';
    }
    if (f.type === 'checkbox') {
      if (ans !== '@CHECK' && ans !== 'Yes') {
        const i = fitOption(f.options, ans); if (i < 0) return 'nofit';
        const c = f.group[i]; if (c.checked) return 'same';
        await click([c.id && document.querySelector(`label[for="${CSS.escape(c.id)}"]`), c].find(isVisible) || c, 'checkbox');
        return c.checked ? 'ok' : 'fail';
      }
      const c = f.group[0]; if (c.checked) return 'same';
      await click([c.id && document.querySelector(`label[for="${CSS.escape(c.id)}"]`), c].find(isVisible) || c, 'consent');
      if (!c.checked) c.click();
      return c.checked ? 'ok' : 'fail';
    }
    if (f.type === 'select') {
      const i = fitOption(f.options, ans); if (i < 0) return 'nofit';
      if (f.el.selectedIndex === i) return 'same';
      await bringIntoView(f.el);
      if (S.native) {
        const cur = Math.max(0, f.el.selectedIndex), d = i - cur;
        await click(f.el, 'open ' + f.q.slice(0, 30));
        await sleep(rnd(250, 500));
        const keys = Array(Math.abs(d)).fill(d > 0 ? 'down' : 'up').concat(['enter']);
        const ok = await Bridge.send({ op: 'keys', keys }, () => f.el.selectedIndex === i, 4000 + keys.length * 250);
        if (ok) { bump('native'); await pause(CFG.timing.afterAction); return 'ok'; }
        bump('nativeFail');
        if (f.el.selectedIndex === i) return 'ok';
      }
      f.el.value = f.el.options[i].value; f.el.selectedIndex = i;
      f.el.dispatchEvent(new Event('change', { bubbles: true })); f.el.dispatchEvent(new Event('input', { bubbles: true }));
      bump('dom'); await pause(CFG.timing.afterAction);
      return 'ok';
    }
    if (f.el.value === ans) return 'same';
    await typeInto(f, String(ans));
    return 'ok';
  }

  // ---------- help channel (Claude answers via LEA.answer) ----------
  async function askHelp(packet) {
    packet.id = Date.now();
    S.pending = packet; bump('help');
    log('help_request', { kind: packet.kind, q: packet.q, type: packet.type, options: packet.options, text: packet.text });
    const until = Date.now() + CFG.timing.helpTimeout;
    while (Date.now() < until && !S.stopFlag) {
      if (S.pending && S.pending.answer !== undefined) { const a = S.pending.answer; S.pending = null; log('help_answer', { a }); return a; }
      await sleep(400);
    }
    log('help_timeout', { kind: packet.kind, q: packet.q });
    if (packet.kind === 'question') S.queue.push({ q: packet.q, type: packet.type, options: packet.options, job: J().key, t: new Date().toISOString() });
    S.pending = null; persist();
    return undefined;
  }

  // ---------- page handler ----------
  async function fillPage() {
    const d = applyDlg(); if (!d) return true;
    const rr = resumeRadios(d);
    if (rr.length) {
      const want = rr.find(r => (r.getAttribute('aria-label') || '') === CFG.facts.resume_file);
      if (want && !want.checked) { await click(want, 'resume'); log('resume_select', { file: CFG.facts.resume_file }); }
    }
    for (const f of questions(d)) {
      if (S.stopFlag) return false;
      await pause(CFG.timing.readQuestion);
      bump('questions');
      let r = resolve(f), src = r && r.src, a = r && r.a;
      if (!r && f.value) { bump('prefill'); log('q', { q: f.q, type: f.type, a: f.value, src: 'prefill' }); continue; }
      if (!r) {
        if (!f.req && CFG.fillOptional === false) { bump('skippedOptional'); log('q', { q: f.q, type: f.type, src: 'unknown_optional' }); continue; }
        a = await askHelp({ kind: 'question', q: f.q, type: f.type, options: f.options, req: f.req, value: f.value });
        if (a === undefined && !f.req) { bump('skippedOptional'); log('q', { q: f.q, type: f.type, src: 'optional_no_answer' }); continue; }
        if (a === undefined) return 'abandon';
        src = 'claude'; S.learned[norm(f.q)] = a; persist();
      }
      let res = await fill(f, a);
      if (res === 'nofit') {
        if (f.value) { bump('prefill'); log('q', { q: f.q, type: f.type, a: f.value, src: 'prefill(nofit:' + a + ')' }); continue; }
        const h = await askHelp({ kind: 'question', q: f.q, type: f.type, options: f.options, req: f.req, tried: a, reason: 'answer does not fit options' });
        if (h === undefined) { if (!f.req) { bump('skippedOptional'); log('q', { q: f.q, type: f.type, a, src: 'nofit_optional' }); continue; } return 'abandon'; }
        S.learned[norm(f.q)] = h; persist(); src = 'claude'; a = h; res = await fill(f, h);
      }
      if (src === 'claude') bump('helped'); else bump('auto');
      log('q', { q: f.q, type: f.type, a: typeof a === 'string' && a.length > 80 ? a.slice(0, 80) + '…' : a, src, res });
    }
    return true;
  }
  async function fixErrors() {
    let fixed = 0;
    for (const f of questions()) {
      const e = fieldError(f); if (!e) continue;
      log('field_error', { q: f.q, err: e, value: f.value });
      if (/invalid/i.test(e) && (f.type === 'text') && f.value) {
        const n = numericOf(f.value, f.q);
        if (n && n !== f.value) { await typeInto(f, n); S.learned[norm(f.q)] = n; fixed++; log('numeric_retry', { q: f.q, a: n }); continue; }
      }
      const h = await askHelp({ kind: 'stuck', q: f.q, type: f.type, options: f.options, error: e, value: f.value });
      if (h === undefined) return -1;
      S.learned[norm(f.q)] = h; await fill(questions().find(x => x.q === f.q) || f, h); fixed++;
    }
    return fixed;
  }
  async function next() {
    const d = applyDlg(); if (!d) return 'nodlg';
    let b = findBtn(d, ['Next', 'Review', 'Continue to next step', 'Continue']);
    for (let i = 0; i < 12 && !b; i++) { await sleep(400); const dd = applyDlg(); if (!dd) return 'nodlg'; b = findBtn(dd, ['Next', 'Review', 'Continue to next step', 'Continue']); }
    if (!b) return 'nobtn';
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = signature();
      await click(b.isConnected ? b : findBtn(applyDlg(), ['Next', 'Review', 'Continue to next step', 'Continue']), 'next');
      const t0 = Date.now();
      while (Date.now() - t0 < 5000) { await sleep(250); if (signature() !== before) return 'moved'; }
      const f = await fixErrors();
      if (f < 0) return 'abandon';
      if (f === 0) {
        const h = await askHelp({ kind: 'stuck', text: (applyDlg()?.innerText || '').slice(0, 600) });
        if (h === undefined) return 'abandon';
      }
    }
    return 'stuck';
  }
  const appliedNow = () => { const c = S.job && listCards().find(x => x.key === S.job.key); return !!(c && c.applied); };
  async function submit() {
    const d = applyDlg(); const b = d && findBtn(d, ['Submit application']); if (!b) return false;
    await pause(CFG.timing.beforeSubmit);
    for (let i = 0; i < 3; i++) {
      if (i > 0 && appliedNow()) { log('submit_already_applied'); return true; }
      await click(b.isConnected ? b : findBtn(applyDlg() || document, ['Submit application']), 'submit');
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        await sleep(300);
        const dd = applyDlg();
        if (sentPopup() || !dd || !findBtn(dd, ['Submit application']) || appliedNow()) return true;
      }
      log('submit_retry', { i });
    }
    return false;
  }
  async function handlePopups() {
    let handled = 0;
    for (const p of CFG.popups) {
      if (p.id === 'discard_confirm' || p.id === 'sent') continue;
      const box = findPopup(p.match); if (!box) continue;
      const b = findBtn(box, p.click); if (!b) continue;
      await click(b, 'popup ' + p.id);
      log('popup', { id: p.id, clicked: btnText(b) }); handled++;
    }
    return handled;
  }
  async function abandon(reason) {
    log('abandon', { reason });
    const d = applyDlg(); if (!d) return;
    const x = findBtn(d, ['Dismiss']); if (x) await click(x, 'dismiss');
    for (let i = 0; i < 10; i++) { await sleep(400); const c = findPopup('Save this application'); if (c) { const b = findBtn(c, ['Discard']); if (b) { await click(b, 'discard'); break; } } if (!applyDlg()) break; }
  }

  // ---------- job list ----------
  function cardInfo(el) {
    const lines = [...new Set((el.innerText || '').split('\n').map(s => s.replace(/\(Verified job\)/, '').replace(/^Selected,\s*/, '').trim()).filter(Boolean))];
    const status = lines.slice(2);                         // title/company never count as the status badge
    return { title: lines[0] || '', company: lines[1] || '', applied: status.some(l => /^Applied\b/.test(l) || /·\s*Applied\b|^Applied\s*·/.test(l)), easy: /Easy Apply/.test(el.innerText || '') };
  }
  function listCards() {
    const els = [...document.querySelectorAll('main [role=button], main li, main button')].filter(e => /Easy Apply/.test(e.innerText || '') && (e.innerText || '').length < 400);
    const byKey = new Map();
    for (const e of els) { const c = cardInfo(e); const key = c.title + '|' + c.company; const prev = byKey.get(key); if (!prev || (e.innerText || '').length < (prev.el.innerText || '').length) byKey.set(key, { ...c, key, el: e }); }
    return [...byKey.values()];
  }
  function nextCard() {
    for (const c of listCards()) {
      if (S.seen[c.key]) continue;
      let why = c.applied ? 'already applied' : !RX_INC.test(c.title) ? 'title not AI/ML' : RX_EXC.test(c.title) ? 'excluded seniority' : '';
      if (why) { S.seen[c.key] = 'skip:' + why; log('card_skip', { title: c.title, company: c.company, why }); continue; }
      return c;
    }
    persist();
    return null;
  }
  function jobListBox() {
    const c = listCards()[0]; if (!c) return null;
    for (let n = c.el.parentElement; n && n !== document.body; n = n.parentElement) { const st = getComputedStyle(n); if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 20) return n; }
    return null;
  }
  async function loadMoreCards() {                     // LinkedIn renders cards lazily: scroll the list to reveal the rest
    const box = jobListBox(); if (!box) return false;
    const before = listCards().length, top0 = box.scrollTop;
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 8) return false;
    const last = listCards().slice(-1)[0];
    if (last) await bringIntoView(last.el); else box.scrollTop += box.clientHeight;
    await sleep(rnd(900, 1500));
    const grew = listCards().length > before || box.scrollTop > top0 + 20;
    log('list_scroll', { cards: listCards().length, grew });
    return grew;
  }
  async function nextListPage() {
    const cur = [...document.querySelectorAll('main button')].find(b => b.getAttribute('aria-current') === 'true' || b.getAttribute('aria-current') === 'page');
    const n = cur ? parseInt(btnText(cur)) + 1 : 2;
    const b = [...document.querySelectorAll('main button')].find(b => btnText(b) === String(n)) || [...document.querySelectorAll('main button')].find(b => /^Next$/i.test(btnText(b)) || /next page/i.test(b.getAttribute('aria-label') || ''));
    if (!b) return false;
    await click(b, 'list page ' + n); await sleep(4000); log('list_page', { n }); return true;
  }
  const easyBtn = () => [...document.querySelectorAll('button,a')].find(b => /Easy Apply to this job/i.test(b.getAttribute('aria-label') || '') && isVisible(b));
  const isApplied = c => { const fresh = listCards().find(x => x.key === c.key); return fresh ? fresh.applied : /Application submitted|Applied \d/.test(document.querySelector('main')?.innerText || ''); };

  const dialogLoaded = () => { const d = applyDlg(); if (!d) return false; const t = d.innerText || ''; return /\d+\/\d+ pages|Review your application|Contact info/.test(t) || !!findBtn(d, ['Submit application', 'Next', 'Review']); };
  async function dialogReady(ms = 10000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (dialogLoaded()) { await sleep(rnd(400, 800)); return true; } await sleep(250); } log('dialog_not_ready'); return false; }
  async function applyJob(card) {
    S.job = { key: card.key, title: card.title, company: card.company, start: Date.now(), stats: {}, pages: [] };
    S.seen[card.key] = Date.now(); persist();
    log('job_start', { title: card.title, company: card.company, native: S.native });
    await click(card.el, 'card');
    let eb = null; for (let i = 0; i < 20 && !eb; i++) { await sleep(400); eb = easyBtn(); }
    if (!eb) { const m = (document.querySelector('main')?.innerText || '').match(/No longer accepting applications|Applied \d+ \w+ ago|Application submitted|Apply on company website/i); return finishJob('skipped', 'no Easy Apply button' + (m ? ' (' + m[0] + ')' : '')); }
    await pause(CFG.timing.afterAction);
    await click(eb, 'easy apply');
    for (let i = 0; i < 20 && !applyDlg(); i++) await sleep(400);
    if (!applyDlg()) return finishJob('failed', 'dialog did not open');
    if (!(await dialogReady())) return finishJob('failed', 'dialog content did not load');
    for (let step = 0; step < 25; step++) {
      if (S.stopFlag) { await abandon('stopped'); return finishJob('stopped'); }
      await handlePopups();
      if (applyDlg() && !dialogLoaded()) await dialogReady(6000);
      const st = detect(); S.phase = st.kind; J().pages.push(st.kind + (st.pages ? ' ' + st.pages : ''));
      log('page', st);
      if (st.kind === 'SENT_POPUP') { const c0 = W.closed; for (let i = 0; i < 20 && W.closed === c0; i++) await sleep(150); return finishJob(isApplied(card) ? 'applied' : 'applied?'); }
      if (st.kind === 'LIST') { await sleep(1500); if (sentPopup()) continue; return finishJob(isApplied(card) ? 'applied' : 'closed'); }
      if (st.kind === 'DISCARD_CONFIRM') { const c = findPopup('Save this application'); await click(findBtn(c, ['Discard']), 'discard'); return finishJob('abandoned'); }
      if (st.kind === 'UNKNOWN_POPUP') {
        const h = await askHelp({ kind: 'popup', text: st.text });
        const box = [...document.querySelectorAll('dialog[open],[role=dialog]')].find(isVisible);
        const b = box && (h ? findBtn(box, [h]) : findBtn(box, ['Not now', 'Dismiss', 'Close', 'Done', 'Skip']));
        if (b) await click(b, 'unknown popup'); else await sleep(1000);
        continue;
      }
      if (st.kind === 'REVIEW' || st.kind === 'SINGLE') {
        if (st.kind === 'SINGLE') { const r = await fillPage(); if (r === 'abandon') { await abandon('help timeout'); return finishJob('abandoned'); } }
        if (!CFG.autoSubmit) { await abandon('autoSubmit off'); return finishJob('dry_run'); }
        const ok = await submit();
        log('submit', { ok });
        if (ok) {
          if (applyDlg() && appliedNow()) {               // sent, but LinkedIn left the form open with an error toast
            log('applied_dialog_left_open');
            const x = findBtn(applyDlg(), ['Dismiss']); if (x) await click(x, 'close sent form');
            for (let i = 0; i < 8; i++) { await sleep(300); const c = findPopup('Save this application'); if (c) { const db = findBtn(c, ['Discard']); if (db) await click(db, 'discard draft'); break; } if (!applyDlg()) break; }
          }
          const t0 = Date.now(), closed0 = W.closed;
          while (Date.now() - t0 < 6000 && W.closed === closed0) await sleep(150);
          return finishJob(isApplied(card) || W.closed > closed0 ? 'applied' : 'applied?', W.closed > closed0 ? 'popup closed in ' + W.lastLatency + 'ms' : 'no popup seen');
        }
        if (!ok) { const h = await askHelp({ kind: 'stuck', text: 'submit did not complete: ' + (applyDlg()?.innerText || '').slice(0, 300) }); if (h === undefined) { await abandon('submit failed'); return finishJob('failed'); } }
        continue;
      }
      const r = await fillPage();
      if (r === 'abandon' || r === false) { await abandon('help timeout'); return finishJob('abandoned'); }
      const n = await next();
      if (n !== 'moved') { await abandon('next: ' + n); return finishJob('abandoned', n); }
    }
    await abandon('too many steps');
    return finishJob('failed', 'too many steps');
  }
  function finishJob(result, note = '') {
    const j = S.job; if (!j) return result;
    j.result = result; j.note = note; j.ms = Date.now() - j.start; j.end = new Date().toISOString();
    const s = j.stats; s.auto = s.auto || 0; s.questions = s.questions || 0;
    j.autoRate = s.questions ? Math.round(100 * ((s.auto + (s.prefill || 0)) / s.questions)) + '%' : 'n/a';
    S.jobs.push({ ...j, el: undefined });
    if (/^applied/.test(result)) { const today = new Date().toISOString().slice(0, 10); if (S.day.date !== today) S.day = { date: today, count: 0 }; S.day.count++; }
    log('job_end', { title: j.title, company: j.company, result, note, secs: Math.round(j.ms / 1000), stats: s, autoRate: j.autoRate });
    S.job = null; persist();
    return result;
  }

  // ---------- main loop ----------
  async function run(opts = {}) {
    const max = opts.max || CFG.maxJobsPerRun;
    if (opts.input) CFG.input = opts.input;
    if (opts.autoSubmit !== undefined) CFG.autoSubmit = opts.autoSubmit;
    S.running = true; S.stopFlag = false; window.LEA.__running = true;
    log('run_start', { version: VERSION, max, input: CFG.input, autoSubmit: CFG.autoSubmit });
    await handshake();
    let done = 0, emptyPages = 0;
    try {
      while (!S.stopFlag && done < max) {
        const today = new Date().toISOString().slice(0, 10);
        if (S.day.date === today && S.day.count >= CFG.dailyCap) { log('daily_cap', { cap: CFG.dailyCap }); break; }
        await handlePopups();
        if (applyDlg()) { await abandon('leftover dialog'); }
        let card = nextCard();
        for (let k = 0; k < 6 && !card; k++) { if (!(await loadMoreCards())) break; card = nextCard(); }
        if (!card) { if (++emptyPages > 3 || !(await nextListPage())) { log('no_more_jobs'); break; } continue; }
        emptyPages = 0;
        const res = await applyJob(card);
        if (/^applied/.test(res)) done++;
        if (!S.stopFlag && done < max) { const w = rnd(...CFG.timing.betweenJobs); log('wait', { secs: Math.round(w / 1000) }); const t0 = Date.now(); while (Date.now() - t0 < w && !S.stopFlag) await sleep(500); }
      }
    } catch (e) {
      log('crash', { msg: String(e && e.message || e), stack: String(e && e.stack || '').slice(0, 400) });
    } finally {
      S.running = false; window.LEA.__running = false; S.phase = 'idle';
      log('run_end', { applied: done });
    }
    return done;
  }

  // ---------- public API ----------
  window.LEA = {
    __running: false, version: VERSION, S,
    start(opts) { if (S.running) return 'already running'; run(opts); return 'started'; },
    stop() { S.stopFlag = true; return 'stopping'; },
    status() {
      return { running: S.running, native: S.native, phase: S.phase, job: S.job && { title: S.job.title, company: S.job.company, stats: S.job.stats }, pending: S.pending && { kind: S.pending.kind, q: S.pending.q, type: S.pending.type, options: S.pending.options, error: S.pending.error, text: S.pending.text }, seq: S.seq, today: S.day, queue: S.queue.length };
    },
    since(n, max = 40) { return S.log.filter(e => e.n > n).slice(0, max); },
    wait(ms = 10000) { return new Promise(r => { const t = setTimeout(r, ms); S.waiters.push(() => { clearTimeout(t); setTimeout(r, 50); }); }); },
    answer(a) { if (!S.pending) return 'nothing pending'; S.pending.answer = a; return 'ok'; },
    learn(q, a) { S.learned[norm(q)] = a; persist(); return 'saved'; },
    addConcept(id, rx, a) { CFG.concepts.unshift([id, rx, a]); CONCEPTS = CFG.concepts.map(([i, r, x]) => ({ id: i, re: new RegExp(r, 'i'), a: x })); return CONCEPTS.length; },
    skipped() { return Object.entries(S.seen).filter(([k, v]) => String(v).startsWith('skip:')).map(([k, v]) => k + ' -> ' + v.slice(5)); },
    report() {
      const jobs = S.jobs.slice(-50);
      const sum = k => jobs.reduce((t, j) => t + (j.stats[k] || 0), 0);
      return { jobs: jobs.length, applied: jobs.filter(j => /^applied/.test(j.result)).length, results: jobs.map(j => [j.company, j.result, j.autoRate, Math.round(j.ms / 1000) + 's']), questions: sum('questions'), auto: sum('auto'), prefill: sum('prefill'), helped: sum('helped'), help: sum('help'), native: sum('native'), nativeFail: sum('nativeFail'), dom: sum('dom') };
    },
    exportLearned() { return JSON.stringify(S.learned); },
    reset(what = 'log') { if (what === 'all') { S.log = []; S.jobs = []; S.seen = {}; S.queue = []; } else S.log = []; persist(); return 'reset ' + what; },
    _debug: { detect, questions, resolve, fitOption, listCards, nextCard, handshake },
  };
  log('loaded', { version: VERSION });
  return 'LEA ' + VERSION + ' loaded';
})();
