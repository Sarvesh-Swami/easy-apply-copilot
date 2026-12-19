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
  const VERSION = '0.7.0';
  const PM = window.LEA_PROFILE;                        // profile-merge.js
  const GENERIC = JSON.parse(JSON.stringify(CFG));      // config.js as shipped: generic rules, no person

  // ---------- utils ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pause = ([a, b]) => sleep(rnd(a, b));
  const norm = s => (s || '').toLowerCase().replace(/[*?]/g, '').replace(/\s+/g, ' ').trim();
  const txt = el => (el && (el.innerText || el.textContent) || '').replace(/\s+/g, ' ').trim();
  // per-user storage: keys are 'lea_<userId>:<name>' once the active user is known (raw = shared)
  const LS = {
    ns: '',
    key(k, raw) { return 'lea_' + (raw ? '' : this.ns) + k; },
    get(k, d, raw) { try { const v = localStorage.getItem(this.key(k, raw)); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v, raw) { try { localStorage.setItem(this.key(k, raw), JSON.stringify(v)); } catch (e) { } },
  };
  const STATE_KEYS = ['log', 'seq', 'learned', 'lastRun', 'records', 'queue', 'seen', 'jobs', 'day'];
  let CONCEPTS = CFG.concepts.map(([id, rx, a]) => ({ id, re: new RegExp(rx, 'i'), a }));
  let RX_INC = new RegExp(CFG.filters.include, 'i'), RX_EXC = new RegExp(CFG.filters.exclude, 'i');
  const CHAN = 'x-lea-7f3a';   // private DOM event channel to the extension bridge (JSON strings only)
  const emit = (type, data) => { try { document.dispatchEvent(new CustomEvent(CHAN + ':page', { detail: JSON.stringify({ type, data }) })); } catch (e) { } };

  // ---------- state + logging ----------
  const S = {
    running: false, stopFlag: false, native: false, phase: 'idle', job: null, pending: null,
    log: LS.get('log', []), seq: LS.get('seq', 0), learned: LS.get('learned', {}),
    lastRun: LS.get('lastRun', null), records: LS.get('records', []),
    queue: LS.get('queue', []), seen: LS.get('seen', {}), jobs: LS.get('jobs', []), runTried: new Set(), runSkipped: new Set(),
    day: LS.get('day', { date: '', count: 0 }), waiters: [],
  };
  let saveT = null, learnedSent = null;
  // learned answers live in the user's profile file (the app writes them); send changes there
  function syncLearned() {
    if (!S.profileLoaded || !CFG.user) return;
    const j = JSON.stringify(S.learned);
    if (j === learnedSent) return;
    learnedSent = j; emit('learned', { user: CFG.user.id, map: S.learned });
  }
  const persist = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (S.log.length > 1500) S.log = S.log.slice(-1200);
      LS.set('log', S.log); LS.set('seq', S.seq); LS.set('learned', S.learned); LS.set('queue', S.queue);
      LS.set('seen', S.seen); LS.set('jobs', S.jobs.slice(-300)); LS.set('day', S.day); LS.set('lastRun', S.lastRun); LS.set('records', S.records.slice(-500));
      syncLearned();
    }, 300);
  };
  function log(ev, data = {}) {
    const e = { n: ++S.seq, t: new Date().toISOString().slice(11, 19), ev, ...data };
    S.log.push(e); persist();
    S.waiters.splice(0).forEach(f => f());
    emit('log', e);
    return e;
  }
  const J = () => S.job || { stats: {} };
  const bump = (k, n = 1) => { const s = J().stats; s[k] = (s[k] || 0) + n; };

  // ---------- decisions feed: what the script saw and decided (shown on the island) ----------
  S.decisions = []; S.seeing = '';
  let noteT = null;
  function decide(k, t) {
    const at = new Date().toTimeString().slice(0, 8);
    S.decisions.unshift({ k, t: String(t).replace(/\s+/g, ' ').trim().slice(0, 90), at });
    if (S.decisions.length > 5) S.decisions.length = 5;
    emit('decision', S.decisions[0]);
    clearTimeout(noteT);
    noteT = setTimeout(() => { if (S.native && !Bridge.busy) Bridge.send({ op: 'note' }, (() => { const t0 = Date.now(); return () => Date.now() - t0 > 300; })(), 900); }, 200);
  }
  const see = t => { S.seeing = String(t).replace(/\s+/g, ' ').slice(0, 80); };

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
    const el = f.el, w = el.closest('[componentkey]') || el.parentElement?.parentElement;
    const desc = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.innerText || '').join(' ');
    const t = (w ? w.innerText || '' : '') + '\n' + desc;
    if (el.getAttribute('aria-invalid') === 'true' && !/(Invalid|required|enter|select|valid|must)/i.test(t)) return 'invalid (aria-invalid)';
    const m = t.match(/(Invalid input|This field is required|Please enter[^\n]*|Please select[^\n]*|Enter a (valid )?[^\n]*|[^\n]*must be[^\n]*|Please make a selection|Select an option from the list[^\n]*)/i);
    return m ? m[0] : '';
  }

  // ---------- same question, different wording ----------
  const STOP = new Set('a an the your you is are do does did what which how many much of in on for to with and or please kindly mention enter provide select state share give us me my our this that be have has any if yes no'.split(' '));
  const toks = s => new Set(norm(s).replace(/[^a-z0-9+#. ]/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w)));
  const nums = s => (norm(s).match(/\d+/g) || []).join(',');
  function similar(q, limit = 3) {
    const A = toks(q); if (!A.size) return [];
    const pool = [...Object.keys(CFG.bank), ...Object.keys(S.learned)];
    const seen = new Set(), out = [];
    for (const k of pool) {
      if (seen.has(k) || k === norm(q)) continue; seen.add(k);
      const B = toks(k); let inter = 0; A.forEach(w => { if (B.has(w)) inter++; });
      const score = inter / (A.size + B.size - inter);
      if (score >= 0.34) out.push({ q: k, score: Math.round(score * 100) / 100, a: String(expand(S.learned[k] ?? CFG.bank[k], { type: 'text', placeholder: '' })).slice(0, 60), ref: '@Q:' + k, sameNums: nums(k) === nums(q) });
    }
    return out.sort((x, y) => y.score - x.score).slice(0, limit);
  }

  // ---------- tidy: merge wordings that mean the same thing ----------
  function factRef(v, k) {
    const F = CFG.facts, A = F.address || {}, L = F.links || {}, x = String(v).trim();
    const pairs = [['current_ctc', F.current_ctc], ['expected_ctc', F.expected_ctc], ['expected_monthly', F.expected_monthly], ['phone', F.phone], ['email', F.email], ['title', F.title], ['company', F.company], ['first_name', F.first_name], ['last_name', F.last_name]];
    for (const [key, val] of pairs) if (val && x === String(val)) return '@F:' + key;
    if (x === String(F.notice_days) && /notice|join|start/.test(k)) return '@F:notice_days';
    if (x === String(F.years) && /year|experience/.test(k)) return '@F:years';
    for (const n of Object.keys(A)) if (A[n] && x === String(A[n]) && n !== 'city' && n !== 'state') return '@F:address.' + n;
    for (const n of Object.keys(L)) if (L[n] && x === String(L[n])) return '@F:links.' + n;
    return null;
  }
  const valOf = a => String(expand(a, { type: 'text', placeholder: '' })).trim().toLowerCase();
  function tidyMap(map, isBank) {
    const out = { ...map }, report = { removed: [], linked: [] };
    for (const k of Object.keys(out)) {
      if (k === '__noop' || k === '__x') { delete out[k]; continue; }
      const saved = out[k]; if (/^@[QR]:/.test(String(saved))) continue;
      delete out[k];
      const holdBank = isBank ? CFG.bank : null; if (isBank) CFG.bank = out;
      const holdL = !isBank ? S.learned : null; if (!isBank) S.learned = out;
      const r = resolve({ q: k, type: 'text', options: [] });
      const sim = similar(k, 1)[0];
      if (isBank) CFG.bank = holdBank; else S.learned = holdL;
      if (r && valOf(r.a) === valOf(saved)) { report.removed.push(k + '  (covered by ' + r.src + ')'); continue; }
      if (sim && sim.score >= 0.5 && valOf(sim.ref) === valOf(saved)) { out[k] = sim.ref; report.linked.push(k + '  ->  ' + sim.q); continue; }
      const fr = factRef(saved, k); if (fr && fr !== saved) { out[k] = fr; report.linked.push(k + '  ->  Profile ' + fr.slice(3)); continue; }
      out[k] = saved;
    }
    return { map: out, report };
  }
  function tidyLearned() { const t = tidyMap(S.learned, false); S.learned = t.map; persist(); log('tidy', { removed: t.report.removed.length, linked: t.report.linked.length }); return t.report; }

  // ---------- answers ----------
  function resolve(f) {
    const k = norm(f.q);
    if (!k) return null;
    if (window.LEA_HOOKS && typeof window.LEA_HOOKS.resolve === 'function') { try { const h = window.LEA_HOOKS.resolve(f, k); if (h) return h; } catch (e) { } }
    if (S.learned[k] !== undefined) return { a: S.learned[k], src: 'learned' };
    if (CFG.bank[k] !== undefined) return { a: CFG.bank[k], src: 'bank' };
    if (/^yes/i.test(String((CFG.facts.policy || {}).experience || '')) && (f.type === 'radio' || f.type === 'select') && f.options.some(o => /^yes/i.test(o)) && f.options.some(o => /^no/i.test(o))
        && /years|experience|worked|hands-on|familiar|knowledge|proficien/.test(k)
        && !/master|publish|sponsor|visa|serv(ing|icing).*notice|start immediately|disabilit|veteran|criminal|convicted|resume include|link to|pvt|ltd|limited|subsidiary|associate compan|ever before|this company|ex-?employee|employee id|interview/.test(k))
      return { a: 'Yes', src: 'rule:yn_experience' };
    for (const c of CONCEPTS) {
      if (!c.re.test(k)) continue;
      if (typeof c.a === 'string' && c.a.startsWith('@F:') && expand(c.a, { type: 'text', placeholder: '' }) === '') continue;   // this user said "ask me"
      return { a: c.a, src: 'concept:' + c.id };
    }
    if (f.type === 'checkbox' && /consent|agree|acknowledge|i understand|privacy|personal data/i.test(f.q + ' ' + f.options.join(' '))) return { a: '@CHECK', src: 'rule:consent' };
    return null;
  }
  function expand(a, f, depth = 0) {
    const F = CFG.facts;
    if (typeof a === 'string' && depth < 4 && a.startsWith('@Q:')) { const k = a.slice(3); const v = S.learned[k] ?? CFG.bank[k]; return v === undefined ? '' : expand(v, f, depth + 1); }
    if (typeof a === 'string' && depth < 4 && a.startsWith('@R:')) { const c = CFG.concepts.find(x => x[0] === a.slice(3)); return c ? expand(c[2], f, depth + 1) : ''; }
    if (typeof a === 'string' && a.startsWith('@F:')) {
      const v = a.slice(3).split('.').reduce((o, k) => o?.[k], F);
      if (v === undefined || v === null) return '';
      if (typeof v === 'string' && v.startsWith('@') && !v.startsWith('@F:') && depth < 4) return expand(v, f, depth + 1);
      return MONEY[a.slice(3)] && f && f.q ? money(a.slice(3), v, f) : String(v);
    }
    if (a === '@SUMMARY') return F.summary;
    if (a === '@PROJECT') return F.project;
    if (a === '@SKILLS') return F.skills;
    if (a === '@HEADLINE') return F.headline;
    if (a === '@DOB') {
      const { y, m, d } = F.dob || {}, p = n => String(n).padStart(2, '0');
      if (!y) return '';
      if (f.subtype === 'date') return `${y}-${p(m)}-${p(d)}`;
      if (/dd.?mm/i.test(f.placeholder)) return `${p(d)}/${p(m)}/${y}`;
      if (/mm.?dd/i.test(f.placeholder)) return `${p(m)}/${p(d)}/${y}`;
      return `${p(d)}/${p(m)}/${y}`;
    }
    return a;
  }
  // ---------- salary amounts: the profile holds yearly rupees (current_ctc, expected_ctc) and monthly expected pay;
  // a question may want lakhs (LPA), crores, thousands, or a monthly figure - convert to what it asks for
  const MONEY = { current_ctc: 'year', expected_ctc: 'year', expected_monthly: 'month' };
  function moneyUnit(f) {
    const q = ((f.q || '') + ' ' + (f.placeholder || '')).toLowerCase(), all = q + ' ' + (f.options || []).join(' ').toLowerCase();
    const per = /per month|monthly|\/\s*month|\bp\.?m\.?\b|a month|in a month|per mon\b/.test(q) ? 'month' : /per annum|annual|yearly|\bp\.?a\.?\b|\blpa\b|per year|a year|\bctc\b/.test(q) ? 'year' : '';
    const unit = /crore|\bcr\b/.test(all) ? 1e7 : /\blpa\b|lakh|\blacs?\b|l\.p\.a|\d\s*l\b/.test(all) ? 1e5 : /thousand|\(k\)|\bin k\b|'000|\d\s*k\b/.test(all) ? 1e3 : 1;
    return { per, unit };
  }
  function money(key, v, f) {
    const n = parseFloat(String(v).replace(/[,\s₹]/g, '')); if (isNaN(n) || n <= 0) return String(v);
    const { per, unit } = moneyUnit(f), base = MONEY[key];
    let amount = base === 'month' ? (per === 'year' ? n * 12 : n) : (per === 'month' ? n / 12 : n);
    amount = amount / unit;
    const out = unit === 1 ? String(Math.round(amount)) : String(Math.round(amount * 100) / 100);
    if (out !== String(v) && S.job) (S.job.money = S.job.money || []).push({ q: (f.q || '').slice(0, 80), from: String(v), to: out, unit: unit === 1e5 ? 'lakh' : unit === 1e7 ? 'crore' : unit === 1e3 ? 'thousand' : 'rupees', per: per || base });
    return out;
  }
  function pickRange(opts, a) {
    const n = parseFloat(String(a).replace(/[,\s₹]/g, '')); if (isNaN(n)) return -1; let best = -1, bestW = Infinity, bestLo = -1;
    opts.forEach((t0, i) => {
      let m, lo, hi;
      // "₹5,00,000 - ₹10,00,000" / "3 LPA - 5 LPA" / "Below 3 Lakhs": drop currency + unit words, keep the numbers
      const t = String(t0).replace(/(\d),(?=\d)/g, '$1').replace(/₹|rs\.?|inr|lpa|lakhs?|lacs?|l\.p\.a\.?|per annum|p\.a\.?|ctc|years?|yrs?|months?|days?/gi, ' ').replace(/\s+/g, ' ').trim();
      if (/serv(ing|icing)/i.test(t)) return;                                  // "currently serving notice..." is a status, not a range
      if ((m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/i))) { lo = +m[1]; hi = +m[2]; }
      else if ((m = t.match(/(\d+(?:\.\d+)?)\s*\+|more than (\d+(?:\.\d+)?)|(\d+(?:\.\d+)?) or more|(?:above|over|greater than) (\d+(?:\.\d+)?)/i))) { lo = +(m[1] || m[2] || m[3] || m[4]); hi = 1e12; }
      else if ((m = t.match(/(?:less than|under|below|within|up to|upto|<)\s*(\d+(?:\.\d+)?)/i))) { lo = 0; hi = +m[1]; }
      else if ((m = t.match(/^(\d+(?:\.\d+)?)\b/))) { lo = hi = +m[1]; }
      else if (n === 0 && /immediate/i.test(t)) { lo = hi = 0; }
      else return;
      const w = hi - lo;                                                      // the tightest range that contains the value wins
      if (n >= lo && n <= hi && (w < bestW || (w === bestW && lo > bestLo))) { best = i; bestW = w; bestLo = lo; }
    });
    return best;
  }
  function fitOption(opts, a) {
    if (typeof a === 'string' && a.includes('|') && !a.startsWith('@')) {      // "A|B|C": first alternative that fits
      for (const alt of a.split('|')) { const i = fitOption(opts, alt.trim()); if (i >= 0) return i; }
      return -1;
    }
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
      if (halted() && !/^(note|record|exit)$/.test(cmd.op)) { log('native_skipped', { op: cmd.op, why: 'stopped' }); return false; }
      const id = ++this.id;
      const payload = JSON.stringify({ sid: this.sid, id, run: S.runId || 0, ...cmd, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, sig: sigPoints(), st: islandStatus() });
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
  // Signals from the hands without using the keyboard focus: the hands jump the pointer between two
  // fixed page points (A,B,A,B) - "stop" on the left edge, "hold" on the right edge.
  function sigPoints() {
    const y1 = Math.round(innerHeight * 0.40), y2 = Math.round(innerHeight * 0.60);
    const yb = innerHeight - 24, x1 = Math.round(innerWidth * 0.45), x2 = Math.round(innerWidth * 0.55);
    return { s: [[8, y1], [8, y2]], h: [[innerWidth - 30, y1], [innerWidth - 30, y2]], r: [[x1, yb], [x2, yb]] };
  }
  const moves = [];
  function checkSignal() {
    const P = sigPoints(), now = Date.now(), recent = moves.filter(m => now - m.t < 2500);
    const near = (m, p) => Math.abs(m.x - p[0]) <= 4 && Math.abs(m.y - p[1]) <= 4;
    for (const [k, pts] of [['stop', P.s], ['hold', P.h], ['resume', P.r]]) {
      const seq = recent.map(m => near(m, pts[0]) ? 'A' : near(m, pts[1]) ? 'B' : '').filter(Boolean).join('').replace(/(.)\1+/g, '$1');
      if (seq.includes('ABA')) { moves.length = 0; return k; }
    }
    return null;
  }
  addEventListener('mousemove', e => {
    if (!e.isTrusted) return; T.lastMove = Date.now();
    moves.push({ x: e.clientX, y: e.clientY, t: T.lastMove }); if (moves.length > 60) moves.shift();
    const sig = checkSignal();
    if (sig === 'stop') { S.stopFlag = true; log('stop_signal', { from: 'hands hotkey' }); emit('status', { ...window.LEA.status(), stopping: true }); }
    if (sig === 'resume' && !S.running) { log('resume_signal', { from: 'island / Ctrl+Alt+R' }); setTimeout(() => window.LEA.resume(), 100); }
    if (sig === 'hold' && S.pending && !S.pending.hold) { S.pending.hold = true; if (S.job) S.job.humanInLoop = true; log('help_hold', { from: 'message copied' }); emit('help_hold', {}); }
  }, true);
  function islandStatus() {
    const j = S.job; return { r: S.running ? 1 : 0, n: S.native ? 1 : 0, j: j ? String(j.title).slice(0, 56) : '', c: j ? String(j.company).slice(0, 34) : '', p: S.seeing || S.phase || '', a: S.day.count || 0, d: S.runDone || 0, m: S.runMax || 0, w: S.pending ? (S.pending.hold ? 2 : 1) : 0, rs: (!S.running && S.lastRun) ? S.lastRun.remaining : 0, fz: (!S.running && S.finished) ? S.finished.applied + '/' + S.finished.max : '', hp: CFG.helper || 'claude', dz: S.decisions.map(d => [d.k, d.t.slice(0, 70), d.at]) };
  }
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
    if (ok && S.records.length) setTimeout(flushRecords, 500);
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
  function clipBox(el) {                                     // the area where el can actually be seen and clicked
    let top = 70, bottom = innerHeight - 40;
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const st = getComputedStyle(n);
      if (/(auto|scroll|hidden|clip)/.test(st.overflowY)) { const q = n.getBoundingClientRect(); top = Math.max(top, q.top); bottom = Math.min(bottom, q.bottom); }
    }
    return { top, bottom };
  }
  async function bringIntoView(el) {
    for (let i = 0; i < 8; i++) {
      const r = el.getBoundingClientRect(), cb = clipBox(el);
      if (r.top >= cb.top + 2 && r.bottom <= cb.bottom - 2) return;
      if (!S.native) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); await sleep(rnd(450, 800)); return; }
      const sc = scrollParent(el);
      const sr = sc ? sc.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight, bottom: innerHeight };
      const vTop = Math.max(sr.top, cb.top), vBot = Math.min(sr.top + sr.height, cb.bottom);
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
  // after Stop (Ctrl+Alt+S / Stop button) nothing more is clicked or typed - the run freezes where it is
  function halted() { return S.running && S.stopFlag; }
  async function click(el, label = '') {
    if (!el || halted()) return false;
    await bringIntoView(el);
    await waitStable(el);
    if (S.native && isVisible(el)) {
      const since = Date.now(); let p = null;
      for (let k = 0; k < 6 && !p; k++) {                 // pick a point where el (not a sticky footer / overlay) is on top
        const q = clickPoint(el), top = deepElementFromPoint(q.x, q.y);
        if (top && (top === el || el.contains(top) || (top.tagName === 'LABEL' && top.htmlFor && document.getElementById(top.htmlFor) === el) || (el.tagName === 'LABEL' && el.htmlFor && document.getElementById(el.htmlFor) === top))) p = q;
      }
      if (!p) {                                                 // covered or clipped: scroll it fully into view and try once more
        log('click_covered', { label });
        const sc = scrollParent(el); if (sc) { el.scrollIntoView({ block: 'center' }); await waitStable(el); }
        const q = clickPoint(el), top = deepElementFromPoint(q.x, q.y);
        if (top && (top === el || el.contains(top))) p = q;
        else { if (halted()) return false; el.click(); bump('dom'); log('dom_click', { label, why: 'target not reachable by mouse' }); await pause(CFG.timing.afterAction); return true; }
      }
      const ok = await Bridge.send({ op: 'click', x: p.x, y: p.y }, () => T.clicks.some(c => c.t >= since && (c.path.includes(el) || (Math.abs(c.x - p.x) <= 3 && Math.abs(c.y - p.y) <= 3))), 7000);
      if (ok) { bump('native'); await pause(CFG.timing.afterAction); return true; }
      bump('nativeFail'); await recheckNative();
    }
    if (halted()) return false;
    el.click(); bump('dom'); log('dom_click', { label });
    await pause(CFG.timing.afterAction);
    return true;
  }
  async function typeInto(f, text) {
    const el = f.el;
    if (halted()) return false;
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
  // Typeahead fields (e.g. "Location (city)") only accept a value picked from the suggestion list.
  function suggestionOptions(el) {
    const lb = el.getAttribute('aria-controls') && document.getElementById(el.getAttribute('aria-controls'));
    const roots = [lb, document, ...shadowRoots()].filter(Boolean);
    for (const r of roots) { const o = [...r.querySelectorAll('[role=option]')].filter(isVisible); if (o.length) return o; }
    return [];
  }
  // LinkedIn refreshes the suggestion list a moment after typing, so the first list can be stale (e.g. "United States"
  // left over from an empty box). Wait until the list holds what was typed and stops changing, click the matching
  // option, then check the box really shows it - a wrong pick is cleared so the field is filled again, never kept.
  async function pickSuggestion(el) {
    const typed = (el.value || '').toLowerCase().trim(), head = typed.split(',')[0].trim();
    if (!head) return false;
    const rel = o => txt(o).toLowerCase().includes(head);
    let opts = [], prev = '', stable = 0;
    for (let i = 0; i < 30; i++) {
      await sleep(200); opts = suggestionOptions(el);
      const sig = opts.map(txt).join('|');
      if (opts.some(rel) && sig === prev) { if (++stable >= 2) break; } else stable = 0;
      prev = sig;
    }
    if (!opts.length) { log('combo_no_options', { value: el.value }); return false; }
    const match = opts.filter(rel);
    if (!match.length) { log('combo_no_match', { value: el.value, options: opts.slice(0, 6).map(o => txt(o).slice(0, 40)) }); decide('issue', `No suggestion matches "${el.value.slice(0, 30)}"`); return false; }
    const score = o => { const t = txt(o).toLowerCase(); return t.startsWith(typed) ? 4 : t.startsWith(head) ? 3 : 2; };
    const best = match.sort((x, y) => score(y) - score(x))[0], want = txt(best);
    const shows = () => (el.value || '').toLowerCase().includes(head);
    const how = [];
    await click(best, 'suggestion: ' + want.slice(0, 40)); await sleep(500); how.push('click');
    let ok = shows() && el.getAttribute('aria-invalid') !== 'true';
    if (!ok && S.native) {                                       // keyboard: arrow down to the same option, Enter
      const cur = suggestionOptions(el), idx = cur.findIndex(o => txt(o) === want);
      if (idx >= 0) { el.focus(); await Bridge.send({ op: 'keys', keys: [...Array(idx + 1).fill('down'), 'enter'] }, () => shows(), 3000); await sleep(300); ok = shows(); how.push('keys'); }
    }
    if (!ok) { const o = suggestionOptions(el).find(x => txt(x) === want); if (o && !halted()) { o.click(); await sleep(400); ok = shows(); how.push('dom'); } }
    if (!ok && !shows()) { log('combo_wrong', { wanted: want.slice(0, 60), got: el.value }); setVal(el, ''); }
    log('combo_pick', { picked: want.slice(0, 60), value: el.value, ok, how: how.join('>') });
    decide(ok ? 'answer' : 'issue', `Picked suggestion "${want.slice(0, 40)}"${ok ? '' : ' (not accepted - field cleared to try again)'}`);
    return ok;
  }
  async function recheckNative() {
    if (!S.native) return;
    let ok = await handshake();
    if (ok) return;
    if (CFG.input !== 'real') { log('native_lost', { fallback: 'dom' }); return; }
    // "Real input only": never carry on with in-page clicks - wait for the hands to come back, else stop.
    log('native_lost', { fallback: 'waiting for hands' });
    decide('issue', 'Real mouse/keyboard stopped responding - waiting for the app (Easy Apply Copilot icon / start.bat)');
    emit('hands_missing', { midRun: true });
    const t0 = Date.now();
    while (!ok && Date.now() - t0 < 90000 && !S.stopFlag) { await sleep(3000); ok = await handshake(); }
    if (ok) { decide('open', 'Real mouse/keyboard back - continuing'); return; }
    S.stopFlag = true; log('stop_no_hands'); decide('issue', 'Stopped: the hands never came back');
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
    if (CFG.onStuck === 'skip') {                       // mode 2: save the job + question, move on immediately
      bump('help');
      log('help_skipped', { kind: packet.kind, q: packet.q, type: packet.type, options: packet.options });
      S.queue.push({ q: packet.q || packet.text || packet.error, kind: packet.kind, type: packet.type, options: packet.options, job: J().key, title: J().title, company: J().company, t: new Date().toISOString() });
      persist(); emit('queue', S.queue.length);
      return undefined;
    }
    const quiet = !!(S.job && S.job.humanInLoop);              // you're already on this job: no new popup / beep
    if (quiet) packet.hold = true;                              // and keep waiting without a time limit
    S.pending = packet; bump('help');
    log('help_request', { kind: packet.kind, q: packet.q, type: packet.type, options: packet.options, text: packet.text });
    decide('ask', 'Needs you: ' + String(packet.q || packet.error || 'stuck').slice(0, 70));
    emit('help', { quiet, similar: packet.similar || [], id: packet.id, kind: packet.kind, q: packet.q || packet.error || packet.text, type: packet.type, options: packet.options, req: packet.req, job: J().title, company: J().company, timeoutMs: CFG.timing.helpTimeout });
    // Tell the hands (they watch the tab title) so they can pop up a window + beep on the desktop.
    const helpTitle = () => 'LEA#H#' + JSON.stringify({ held: S.pending && S.pending.hold ? 1 : 0,
      sid: Bridge.sid, id: 'h' + packet.id, help: true, kind: packet.kind, job: J().title || '', company: J().company || '',
      q: String(packet.q || packet.error || packet.text || '').replace(/\s+/g, ' ').slice(0, 220), type: packet.type || '',
      options: (packet.options || []).filter(Boolean).slice(0, 8).map(o => String(o).slice(0, 40)), req: !!packet.req,
      popup: CFG.desktopAlert !== false, quiet, helper: CFG.helper || 'claude', sig: sigPoints(), st: islandStatus(),
    });
    let ht = helpTitle();
    const origTitle = /LEA#/.test(document.title) ? (Bridge.orig || 'LinkedIn') : document.title;
    Bridge.orig = origTitle;
    const keepHelp = setInterval(() => { if (Bridge.busy) return; ht = helpTitle(); if (document.title !== ht) document.title = ht; }, 300);
    document.title = ht;
    // Unattended (overnight) mode: wait at most unattendedWaitMs, even if the question was put on hold.
    const capMs = CFG.unattended ? (CFG.unattendedWaitMs || 60000) : 0;
    const until = capMs ? Date.now() + capMs : CFG.timing.helpTimeout > 0 ? Date.now() + CFG.timing.helpTimeout : Infinity;
    try {
      while ((Date.now() < until || (!capMs && S.pending && S.pending.hold)) && !S.stopFlag) {
        if (S.pending && S.pending.answer !== undefined) {
          const a = S.pending.answer; packet.by = S.pending.by; S.pending = null; emit('help_done', { id: packet.id });
          if (a === '__SKIP__') { log('help_skip_job', { q: packet.q }); S.queue.push({ q: packet.q || packet.text, kind: packet.kind, type: packet.type, options: packet.options, job: J().key, title: J().title, company: J().company, t: new Date().toISOString() }); persist(); return undefined; }
          if (S.job) S.job.humanInLoop = true;
          log('help_answer', { a, by: packet.by || 'unknown' });
          if (packet.kind === 'question') recordAnswer(packet, a);
          return a;
        }
        await sleep(400);
      }
    } finally { clearInterval(keepHelp); if (/^LEA#H#/.test(document.title)) document.title = origTitle; emit('help_done', { id: packet.id }); }
    log('help_timeout', { kind: packet.kind, q: packet.q });
    if (packet.kind === 'question') S.queue.push({ q: packet.q, type: packet.type, options: packet.options, job: J().key, t: new Date().toISOString() });
    S.pending = null; persist();
    return undefined;
  }

  // Every question a person (you or Claude) answered goes to kb/update_question_bank.md (written by the
  // hands). Claude later folds them into the knowledge bank and clears the processed entries.
  // Keep a person's answer for next time - except a long free-text answer written for one company or job
  // (it names the company); that one is still logged for the knowledge bank,
  // but reusing it word for word at another company would be wrong.
  function learnAnswer(q, a) {
    const s = String(a), j = J(), co = String(j.company || '').toLowerCase().replace(/\s*[-|(].*$/, '').trim();
    const specific = s.length > 60 && !/^@/.test(s) && co.length > 2 && s.toLowerCase().includes(co);
    if (specific) { log('learn_skipped', { q, why: 'answer written for ' + (j.company || 'this job') + ' - not reused elsewhere' }); return; }
    S.learned[norm(q)] = a; persist(); emit('learned', { q: norm(q), a });
  }
  function recordAnswer(packet, a) {
    const rec = { t: new Date().toISOString().slice(0, 19), by: packet.by || 'unknown', q: String(packet.q || '').replace(/\s+/g, ' ').slice(0, 400),
      type: packet.type || '', options: (packet.options || []).filter(o => o && !/^select an option$/i.test(o)).slice(0, 10), answer: String(a).slice(0, 3000),
      mapped: /^@[QRF]:/.test(String(a)), job: J().title || '', company: J().company || '', user: (CFG.user && CFG.user.id) || '' };
    emit('record', rec);                                  // the app appends it to kb/update_question_bank.md
  }
  let flushing = false;
  async function flushRecords() {
    if (S.records.length) { S.records.splice(0).forEach(rec => emit('record', rec)); persist(); }   // left over from older versions
    if (flushing || !S.native || !S.records.length) return;
    flushing = true;
    try {
      while (S.records.length && S.native) {
        const rec = S.records[0];
        const ok = await Bridge.send({ op: 'record', rec }, (() => { const t0 = Date.now(); return () => Date.now() - t0 > 600; })(), 1500);
        if (!ok) break;
        S.records.shift(); persist();
      }
    } finally { flushing = false; }
  }

  // ---------- page handler ----------
  // ---------- custom resume per job (built by the app: resume\tailor\for_job.py) ----------
  const RESUMES = {};                                         // job id -> { ok, filename, b64, coverage..., error } (not saved: PDFs are big)
  function requestResume(meta) {
    const j = S.job; if (!j) return;
    if (CFG.tailorResume !== true) { j.resume = { state: 'off', why: 'custom resume is off (Settings, or no resume uploaded)' }; return; }
    const about = readAbout();
    if (!meta.job_id || !about || about.text.length < 80) { j.resume = { state: 'none', why: !meta.job_id ? 'no job id' : 'no job description found' }; log('resume_skip', j.resume); return; }
    j.resume = { state: 'pending', job_id: meta.job_id, asked: Date.now() };
    rtrace('requested', { job: meta.job_id, about_chars: about.text.length });
    const u = CFG.user || {};
    emit('tailor_request', { ...meta, user: u.id || '', user_name: u.name || [CFG.facts.first_name, CFG.facts.last_name].filter(Boolean).join(' '), captured_at: new Date().toISOString(), search: CFG.search ? CFG.search.keywords : '', about: { text: about.text, chars: about.text.length, truncated: about.truncated } });
    log('resume_request', { job: meta.job_id, chars: about.text.length });
  }
  // ---------- custom resume upload ----------
  // LinkedIn has shown the resume step two ways: (1) an <input type=file> inside the dialog, (2) the newer layout
  // with only the saved resumes as radios and an "Upload resume" control that creates/opens a file box when
  // clicked. For (2) the control is clicked IN THE PAGE (never with the real mouse - that would open Windows'
  // file dialog) and the file box it opens is caught before any dialog shows; the PDF is handed to it directly.
  function rtrace(stage, detail) {                           // step-by-step trace of this job's resume, sent to the app
    const rs = (S.job && S.job.resume) || null; if (!rs) return;
    const now = new Date();                                  // local time, like the app's logs
    (rs.trace = rs.trace || []).push({ t: now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0'), stage, ...(detail || {}) });
    log('resume_' + stage, detail || {});
  }
  const radioFor = (d, filename) => { const stem = filename.replace(/\.pdf$/i, '').toLowerCase(); return resumeRadios(d).find(r => (r.getAttribute('aria-label') || '').toLowerCase().startsWith(stem)); };
  function allFileInputs() {                                  // every file box in the page, shadow roots included
    const out = [], walk = root => { root.querySelectorAll('input[type=file]').forEach(i => out.push(i)); root.querySelectorAll('*').forEach(e => { if (e.shadowRoot) walk(e.shadowRoot); }); };
    walk(document); return out;
  }
  const nearText = el => { for (let n = el.parentElement, i = 0; n && i < 5; n = n.parentElement, i++) { const t = (n.innerText || '').toLowerCase(); if (t.length > 4) return t.slice(0, 300); } return ''; };
  const isResumeInput = i => /resume|\bcv\b/i.test((i.id || '') + ' ' + (i.name || '') + ' ' + (i.getAttribute('aria-label') || '')) || (/resume|\bcv\b/.test(nearText(i)) && !/cover letter/.test(nearText(i)));
  function resumeFileInput(d) {
    const ins = [...d.querySelectorAll('input[type=file]')];
    const inDlg = ins.find(isResumeInput) || (ins.length === 1 && resumeRadios(d).length ? ins[0] : null);
    if (inDlg) return inDlg;
    // outside the dialog (some layouts keep the file box at the end of <body>)
    return allFileInputs().find(i => !d.contains(i) && isResumeInput(i) && !/cover/i.test(i.id + ' ' + (i.name || ''))) || null;
  }
  function uploadControls(d) {                                // "Upload resume" buttons / labels in the dialog
    const els = [...d.querySelectorAll('button, label, [role=button], a')];
    const txtOf = e => ((e.innerText || e.textContent || '') + ' ' + (e.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
    return els.filter(e => /upload/i.test(txtOf(e)) && !/cover letter|photo|download/i.test(txtOf(e)))
      .sort((a, b) => (/resume|cv/i.test(txtOf(b)) - /resume|cv/i.test(txtOf(a))));
  }
  function captureFileInput(trigger, ms = 4000) {
    // click the control in the page and catch the file box it opens (input.click(), a label for an input, a newly
    // added input, or the browser's file-picker API) without letting any file dialog show
    return new Promise(resolve => {
      let done = false; const before = new Set(allFileInputs());
      const P = HTMLInputElement.prototype, oClick = P.click, oPicker = P.showPicker, oOpen = window.showOpenFilePicker;
      const finish = (how, el) => { if (done) return; done = true; cleanup(); resolve({ how, el }); };
      P.click = function () { if (this.type === 'file') { finish('input.click()', this); return; } return oClick.apply(this, arguments); };
      if (oPicker) P.showPicker = function () { if (this.type === 'file') { finish('input.showPicker()', this); return; } return oPicker.apply(this, arguments); };
      let pickerFile = null;
      if (oOpen) window.showOpenFilePicker = function () { finish('showOpenFilePicker', null); return new Promise(r => { const w = setInterval(() => { if (pickerFile) { clearInterval(w); r([{ kind: 'file', name: pickerFile.name, getFile: async () => pickerFile }]); } }, 50); }); };
      captureFileInput.givePickerFile = f => { pickerFile = f; };
      const onClick = e => { const t = e.target; if (t && t.tagName === 'INPUT' && t.type === 'file') { e.preventDefault(); e.stopImmediatePropagation(); finish('label/click on file box', t); } };
      document.addEventListener('click', onClick, true);
      const mo = new MutationObserver(() => { const n = allFileInputs().find(i => !before.has(i)); if (n) setTimeout(() => finish('file box added to the page', n), 30); });
      mo.observe(document.documentElement, { childList: true, subtree: true });
      const timer = setTimeout(() => finish('nothing opened', null), ms);
      function cleanup() { P.click = oClick; if (oPicker) P.showPicker = oPicker; document.removeEventListener('click', onClick, true); mo.disconnect(); clearTimeout(timer); setTimeout(() => { if (oOpen) window.showOpenFilePicker = oOpen; }, 30000); }
      try { trigger.click(); } catch (e) { finish('click failed: ' + e.message, null); }
    });
  }
  function describe(el) {
    if (!el) return null;
    return { tag: el.tagName.toLowerCase(), id: el.id || '', name: el.getAttribute('name') || '', aria: (el.getAttribute('aria-label') || '').slice(0, 80), accept: el.getAttribute('accept') || '',
      text: ((el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()).slice(0, 80), for: el.getAttribute('for') || '', visible: isVisible(el), inDialog: !!(applyDlg() && applyDlg().contains(el)) };
  }
  function uploadProbe(d) {                                   // what the page offered - written to logs\resume\ for every upload
    return { url: location.href.split('?')[0], when: new Date().toISOString(), dialogText: ((d && d.innerText) || '').replace(/\s+\n/g, '\n').slice(0, 2500),
      fileInputs: allFileInputs().map(describe), uploadControls: d ? uploadControls(d).map(describe).slice(0, 10) : [],
      radios: d ? resumeRadios(d).map(r => ({ file: r.getAttribute('aria-label'), checked: r.checked })) : [],
      buttons: d ? [...d.querySelectorAll('button, [role=button]')].map(b => btnText(b) || b.getAttribute('aria-label') || '').filter(Boolean).slice(0, 30) : [] };
  }
  function uploadReport(d, r, res) {
    const dd = applyDlg() || d, rs = (S.job && S.job.resume) || {};
    emit('resume_upload', { job_id: r.job_id, file: r.filename, ok: res.ok, why: res.why || '', how: res.how || '', title: (S.job || {}).title || '', company: (S.job || {}).company || '',
      trace: rs.trace || [], probe: uploadProbe(dd), html: String((dd && dd.outerHTML) || '').slice(0, 1500000),
      inputs: allFileInputs().map(i => i.id || i.name || '(no id)'), radios: dd ? resumeRadios(dd).map(x => x.getAttribute('aria-label')).slice(0, 8) : [] });
  }
  async function uploadResume(d, r) {
    let res;
    try { res = await uploadResumeCore(d, r); } catch (e) { res = { ok: false, why: 'error: ' + (e && e.message || e) }; rtrace('error', { msg: String(e && e.stack || e).slice(0, 600) }); }
    try { uploadReport(applyDlg() || d, r, res); } catch (e) { }
    uploadResume.why = res.why || '';
    return res.ok;
  }
  function pdfFile(r) {
    const bin = atob(r.b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], r.filename, { type: 'application/pdf', lastModified: Date.now() });
  }
  async function uploadResumeCore(d, r) {
    const file = pdfFile(r), before = resumeRadios(d).length;
    rtrace('upload_start', { file: r.filename, kb: Math.round(file.size / 1024), radios: before });
    let inp = resumeFileInput(d), how = inp ? (d.contains(inp) ? 'file box in the dialog' : 'file box elsewhere in the page') : '';
    if (!inp) {
      const ctrls = uploadControls(d);
      rtrace('controls', { found: ctrls.map(c => (btnText(c) || c.getAttribute('aria-label') || c.tagName).slice(0, 50)) });
      for (const c of ctrls.slice(0, 3)) {
        if (c.tagName === 'LABEL' && c.htmlFor) { const t = document.getElementById(c.htmlFor); if (t && t.type === 'file') { inp = t; how = 'label for=' + c.htmlFor; break; } }
        const got = await captureFileInput(c);
        rtrace('click_upload_control', { control: (btnText(c) || c.getAttribute('aria-label') || c.tagName).slice(0, 50), result: got.how });
        if (got.how === 'showOpenFilePicker') { captureFileInput.givePickerFile(file); how = 'file-picker API'; inp = 'picker'; break; }
        if (got.el) { inp = got.el; how = got.how; break; }
      }
    }
    if (!inp) { const why = 'no upload field on this page (and no "Upload resume" control that opens one)'; rtrace('no_input', {}); return { ok: false, why }; }
    if (inp !== 'picker') {
      const dt = new DataTransfer(); dt.items.add(file);
      inp.files = dt.files;
      inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
      rtrace('file_set', { how, input: describe(inp) });
    } else rtrace('file_set', { how });
    see('Uploading your resume for this job');
    for (let i = 0; i < 50; i++) {                          // LinkedIn uploads it and lists it on top (up to ~20 s)
      await sleep(400);
      const dd = applyDlg() || d;
      if (radioFor(dd, r.filename)) { rtrace('listed', { after_ms: (i + 1) * 400, radios: resumeRadios(dd).length }); return { ok: true, how }; }
      const err = (dd.innerText || '').match(/(file|upload|resume)[^.\n]{0,60}(failed|too large|exceed|not supported|error|couldn.t|try again)[^.\n]{0,40}/i);
      if (err) { rtrace('linkedin_error', { text: err[0] }); return { ok: false, why: 'LinkedIn said: ' + err[0], how }; }
    }
    rtrace('not_listed', { radios: resumeRadios(applyDlg() || d).map(x => x.getAttribute('aria-label')).slice(0, 10) });
    return { ok: false, why: 'LinkedIn did not list the uploaded file within 20 s', how };
  }
  async function chooseResume(d) {
    const rr = resumeRadios(d), j = S.job || {}, rs = j.resume || {};
    if (!rr.length && !resumeFileInput(d)) return;
    rs.sawStep = true;
    if (rs.state === 'pending') rtrace('resume_step', { radios: rr.length, ready: !!RESUMES[rs.job_id], waited_ms: Date.now() - (rs.asked || Date.now()) });
    if (rs.state === 'pending') {                            // still being built: wait a little, then go on with your usual resume
      const wait = (CFG.resumeWaitSec || 45) * 1000;
      while (!RESUMES[rs.job_id] && Date.now() - rs.asked < wait && !S.stopFlag) { see('Waiting for your custom resume'); await sleep(500); }
      const got = RESUMES[rs.job_id];
      if (!got) { rs.state = 'failed'; rs.why = 'not ready after ' + Math.round(wait / 1000) + ' s'; rtrace('timeout', { waited_s: Math.round(wait / 1000) }); }
      else if (!got.ok) { rs.state = 'failed'; rs.why = got.error || 'not built'; }
      else {
        Object.assign(rs, { filename: got.filename, coverage_before: got.coverage_before, coverage_after: got.coverage_after, theme: got.theme });
        rs.state = (await uploadResume(d, { ...got, job_id: rs.job_id })) ? 'uploaded' : 'failed';
        if (rs.state === 'failed') rs.why = 'upload did not work: ' + (uploadResume.why || 'unknown');
        delete RESUMES[rs.job_id];
      }
      if (rs.state === 'uploaded') decide('answer', `Resume: custom for this job (${got.coverage_before}% -> ${got.coverage_after}% of its keywords)`);
      else { log('resume_fallback', { why: rs.why }); decide('page', 'Custom resume not used (' + rs.why + ') - using your usual one'); }
    }
    const dd = applyDlg() || d;
    // without a custom one: your usual resume = the newest upload that is NOT a per-job resume of ours ("<You>_Resume_<Company>.pdf")
    const u = CFG.user || {}, mine = ((u.name || [CFG.facts.first_name, CFG.facts.last_name].filter(Boolean).join(' ')).replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).join('_') + '_Resume_').toLowerCase();
    const usual = resumeRadios(dd).find(r => !(r.getAttribute('aria-label') || '').toLowerCase().startsWith(mine)) || resumeRadios(dd)[0];
    const want = (rs.state === 'uploaded' && radioFor(dd, rs.filename)) || usual;
    if (!want) return;
    const file = want.getAttribute('aria-label') || '';
    if (rs.state !== 'uploaded') rs.file = file;
    if (!want.checked) { await click(want, 'resume'); log('resume_select', { file }); if (rs.state !== 'uploaded') decide('answer', 'Resume: ' + file); }
  }

  // ---------- every question of every job is recorded (job.json "answers" + logs\\jobs\\) ----------
  function readBack(f) {                                    // what the field shows now, as LinkedIn will send it
    try {
      if (f.type === 'select') { const o = f.el.options[f.el.selectedIndex]; return o ? (o.text || o.value || '').trim() : ''; }
      if (f.type === 'radio') { const i = (f.group || []).findIndex(r => r.checked); return i >= 0 ? f.options[i] : ''; }
      if (f.type === 'checkbox') return (f.group || []).map((c, i) => c.checked ? f.options[i] || 'checked' : null).filter(Boolean).join(' | ');
      return f.el && f.el.value !== undefined ? String(f.el.value) : '';
    } catch (e) { return '?'; }
  }
  function qlog(f, data) {
    const j = S.job, after = readBack(f);
    const mon = j && j.money && j.money.find(m => m.q === (f.q || '').slice(0, 80));
    const rec = { page: j && j.pages ? j.pages.length : 0, q: f.q, type: f.type, req: !!f.req, options: (f.options || []).slice(0, 25).map(o => String(o).slice(0, 120)),
      answer: data.a === undefined ? null : (typeof data.a === 'string' && data.a.length > 600 ? data.a.slice(0, 600) + '…' : data.a),
      src: data.src || '', res: data.res || '', shows: after.length > 600 ? after.slice(0, 600) + '…' : after, ...(mon ? { money: mon } : {}) };
    if (j) { (j.answers = j.answers || []).push(rec); if (j.answers.length > 250) j.answers.shift(); }
    log('q', { ...data, shows: rec.shows.slice(0, 120), ...(rec.options.length ? { options: rec.options.slice(0, 12).map(o => o.slice(0, 40)) } : {}), ...(mon ? { money: mon } : {}) });
  }
  function refreshShows() {                                 // read the fields again as the page is left (after any fixes)
    const j = S.job; if (!j || !j.answers) return;
    const page = j.pages ? j.pages.length : 0;
    for (const f of questions()) { const r = [...j.answers].reverse().find(a => a.page === page && a.q === f.q); if (r) { const v = readBack(f); if (v !== r.shows) { r.shows_at_first = r.shows; r.shows = v; } } }
  }
  async function fillPage() {
    const d = applyDlg(); if (!d) return true;
    await chooseResume(d);
    for (const f of questions(d)) {
      if (S.stopFlag) return false;
      see('Reading: ' + f.q.replace(/\*$/, ''));
      await pause(CFG.timing.readQuestion);
      bump('questions');
      let r = resolve(f), src = r && r.src, a = r && r.a;
      if (!r) {
        const sim = similar(f.q, 1)[0];
        if (sim && sim.score >= 0.8 && sim.sameNums) { r = { a: sim.ref, src: 'same as: ' + sim.q.slice(0, 50) }; src = r.src; a = r.a; S.learned[norm(f.q)] = sim.ref; persist(); log('alias_auto', { q: f.q, to: sim.q, score: sim.score }); decide('answer', `Same question as "${sim.q.slice(0, 40)}" - reused its answer`); }
      }
      if (!r && f.value) { bump('prefill'); qlog(f, { q: f.q, type: f.type, a: f.value, src: 'prefill' }); continue; }
      if (!r) {
        if (!f.req && CFG.fillOptional === false) { bump('skippedOptional'); qlog(f, { q: f.q, type: f.type, src: 'unknown_optional' }); continue; }
        a = await askHelp({ kind: 'question', q: f.q, type: f.type, options: f.options, req: f.req, value: f.value, similar: similar(f.q) });
        if (a === undefined && !f.req) { bump('skippedOptional'); qlog(f, { q: f.q, type: f.type, src: 'optional_no_answer' }); continue; }
        if (a === undefined) return 'abandon';
        src = /^@[QRF]:/.test(String(a)) ? 'mapped to ' + String(a).slice(3, 50) : 'claude'; learnAnswer(f.q, a);
      }
      let res = await fill(f, a);
      if (res === 'nofit') {
        if (f.value) { bump('prefill'); qlog(f, { q: f.q, type: f.type, a: f.value, src: 'prefill(nofit:' + a + ')' }); continue; }
        const h = await askHelp({ kind: 'question', q: f.q, type: f.type, options: f.options, req: f.req, tried: a, reason: 'answer does not fit options' });
        if (h === undefined) { if (!f.req) { bump('skippedOptional'); qlog(f, { q: f.q, type: f.type, a, src: 'nofit_optional' }); continue; } return 'abandon'; }
        learnAnswer(f.q, h); src = 'claude'; a = h; res = await fill(f, h);
      }
      if (src === 'claude') bump('helped'); else bump('auto');
      decide('answer', `${f.q.replace(/\*$/, '').slice(0, 44)} -> ${String(expand(a, f)).slice(0, 22)}`);
      qlog(f, { q: f.q, type: f.type, a: typeof a === 'string' && a.length > 80 ? a.slice(0, 80) + '…' : a, src, res });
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
  async function recoverPage() {
    let fixed = 0;
    for (const f of questions()) {
      if (f.combo && f.value) {                                  // typed but maybe never picked from the list
        const ok = await pickSuggestion(f.el) || (await typeInto(f, f.value), await pickSuggestion(f.el));
        if (ok) { fixed++; log('recover', { q: f.q, how: 'typeahead re-pick' }); }
      } else if (f.req && !f.value) {
        const r = resolve(f);
        if (r) { await fill(f, r.a); fixed++; log('recover', { q: f.q, how: 'filled empty required' }); }
      }
    }
    return fixed;
  }
  async function closeStrayDiscardPrompt() {
    if (S.abandoning) return false;
    const c = findPopup('Save this application'); if (!c) return false;
    const x = [...c.querySelectorAll('button')].find(b => /dismiss|close/i.test(b.getAttribute('aria-label') || ''));
    if (!x) return false;
    await click(x, 'close "Save this application?" (back to the form)');
    log('stray_discard_prompt', {}); decide('issue', 'Closed an unexpected "Save this application?" prompt - back to the form');
    await sleep(500); return true;
  }
  async function next() {
    await closeStrayDiscardPrompt();
    const d = applyDlg(); if (!d) return 'nodlg';
    let b = findBtn(d, ['Next', 'Review', 'Continue to next step', 'Continue']);
    for (let i = 0; i < 12 && !b; i++) { await sleep(400); const dd = applyDlg(); if (!dd) return 'nodlg'; b = findBtn(dd, ['Next', 'Review', 'Continue to next step', 'Continue']); }
    if (!b) return 'nobtn';
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = signature();
      await click(b.isConnected ? b : findBtn(applyDlg(), ['Next', 'Review', 'Continue to next step', 'Continue']), 'next');
      const t0 = Date.now();
      while (Date.now() - t0 < 5000) { await sleep(250); if (signature() !== before) return 'moved'; }
      if (await closeStrayDiscardPrompt()) continue;
      let f = await fixErrors();
      if (f < 0) return 'abandon';
      if (f === 0) f = await recoverPage();
      if (f === 0) {
        const summary = questions().map(x => `${x.q || '(no label)'} = "${x.value}"${x.req ? ' *' : ''}${fieldError(x) ? ' [' + fieldError(x) + ']' : ''}${x.combo ? ' (typeahead)' : ''}`).join(' | ');
        log('stuck_fields', { summary: summary.slice(0, 600) });
        const h = await askHelp({ kind: 'stuck', q: 'Next does not move. Fields: ' + summary.slice(0, 400), text: (applyDlg()?.innerText || '').slice(0, 600) });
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
  // The form is still open right after a Submit: LinkedIn is usually still sending it. Wait for the "sent" popup
  // or for the form to close; if it stays, close it with Dismiss and keep the draft (Save) - never Discard.
  async function settleAfterSubmit() {
    const t0 = Date.now(), ls = S.lastSubmit;
    log('after_submit_wait', { company: ls.company });
    while (Date.now() - t0 < 20000 && applyDlg() && !halted()) { await sleep(300); if (sentPopup()) await handlePopups(); }
    if (!applyDlg() || halted()) { log('after_submit_done', { secs: Math.round((Date.now() - t0) / 1000) }); return; }
    const x = findBtn(applyDlg(), ['Dismiss']); if (x) await click(x, 'close submitted form');
    for (let i = 0; i < 10; i++) { await sleep(400); const c = findPopup('Save this application'); if (c) { const b = findBtn(c, ['Save']); if (b) await click(b, 'keep draft'); break; } if (!applyDlg()) break; }
    log('after_submit_closed', { company: ls.company, note: 'form stayed open after Submit - closed it and kept the draft; check this job on LinkedIn' });
    decide('issue', `${ls.company}: form stayed open after Submit - kept as a draft, check it on LinkedIn`);
  }
  async function abandon(reason) {
    if (halted()) { log('abandon_skipped', { reason, why: 'stopped - form left as it is' }); return; }
    S.abandoning = true; setTimeout(() => { S.abandoning = false; }, 15000);
    log('abandon', { reason });
    const d = applyDlg(); if (!d) return;
    const keep = S.lastSubmit && Date.now() - S.lastSubmit.t < 90000;   // just submitted: keep the draft, never Discard it
    const x = findBtn(d, ['Dismiss']); if (x) await click(x, 'dismiss');
    for (let i = 0; i < 10; i++) { await sleep(400); const c = findPopup('Save this application'); if (c) { const b = findBtn(c, [keep ? 'Save' : 'Discard']); if (b) { await click(b, keep ? 'keep draft' : 'discard'); break; } } if (!applyDlg()) break; }
  }

  // ---------- job list ----------
  function cardInfo(el) {
    const lines = [...new Set((el.innerText || '').split('\n').map(s => s.replace(/\(Verified job\)/, '').replace(/^Selected,\s*/, '').trim()).filter(Boolean))]
      .filter(l => !/^(Easy Apply|Promoted|Viewed|Be an early applicant|Actively reviewing applicants|\d+ connections? works? here)$/i.test(l));
    const status = lines.slice(2);                         // title/company never count as the status badge
    return { title: lines[0] || '', company: lines[1] || '', applied: status.some(l => /^Applied\b/.test(l) || /·\s*Applied\b|^Applied\s*·/.test(l)), easy: /Easy Apply/.test(el.innerText || '') };
  }
  function listCards() {
    const els = [...document.querySelectorAll('main [role=button], main li, main button')].filter(e => /Easy Apply/.test(e.innerText || '') && (e.innerText || '').length < 400);
    const byKey = new Map();
    for (const e of els) { const c = cardInfo(e); if (!c.title || !c.company || (e.innerText || '').split('\n').filter(Boolean).length < 3) continue; const key = c.title + '|' + c.company; const prev = byKey.get(key); if (!prev || (e.innerText || '').length < (prev.el.innerText || '').length) byKey.set(key, { ...c, key, el: e }); }
    return [...byKey.values()];
  }
  // Job record in S.seen: { applied, tries, last, t }. Only applied jobs are done for good; jobs that
  // failed / were abandoned are retried (up to maxTries); title filters are re-checked every run.
  function seenRec(key) {
    const v = S.seen[key];
    if (!v) return null;
    if (typeof v === 'object') return v;
    if (v === 'skip:already applied') return { applied: true };
    if (typeof v === 'string' && v.startsWith('skip:')) return null;            // old filter result: re-check
    return { tries: 1, last: 'unknown (older run)' };                           // old timestamp: tried once
  }
  function skipNote(c, why) {
    if (S.runSkipped.has(c.key)) return;
    S.runSkipped.add(c.key);
    log('card_skip', { title: c.title, company: c.company, why });
    decide('skip', `${c.title} @ ${c.company} - ${why}`);
  }
  // The very next job in the list (top to bottom) that this run hasn't opened yet. Every job is
  // clicked and read; whether to apply is decided after reading it (see jobVerdict).
  function nextCard() {
    for (const c of listCards()) if (!S.runTried.has(c.key)) return c;
    return null;
  }
  // the job open in the right-hand pane: its big title link and the company link next to it
  function detailJobEl() {
    let best = null, bestFs = 0;
    for (const a of document.querySelectorAll('main a[href*="/jobs/view/"], main h1, main h1 a, main h2 a')) {
      if (!isVisible(a)) continue;
      const fs = parseFloat(getComputedStyle(a).fontSize) || 0;
      if (fs >= 18 && fs > bestFs && txt(a)) { best = a; bestFs = fs; }
    }
    return best;
  }
  function detailJob() {
    let best = null, bestFs = 0;
    for (const a of document.querySelectorAll('main a[href*="/jobs/view/"], main h1, main h1 a, main h2 a')) {
      if (!isVisible(a)) continue;
      const fs = parseFloat(getComputedStyle(a).fontSize) || 0;
      if (fs >= 18 && fs > bestFs && txt(a)) { best = a; bestFs = fs; }
    }
    if (!best) return null;
    let company = '', pane = null;
    for (let n = best.parentElement, i = 0; n && i < 10; n = n.parentElement, i++) {
      const c = n.querySelector('a[href*="/company/"]'); if (!company && c && txt(c)) company = txt(c);
      if (/About the job/i.test(n.innerText || '')) { pane = n; break; }
    }
    const pt = (pane || best.parentElement?.parentElement?.parentElement || document.body).innerText || '';
    return { title: txt(best).replace(/\s*\(Verified job\)/, ''), company, applied: /Application submitted|Applied \d+ (second|minute|hour|day|week|month)s? ago/i.test(pt), closed: /No longer accepting applications/i.test(pt) };
  }
  const sameTitle = (a, b) => { const n = x => norm(x).replace(/[^a-z0-9]+/g, ' ').trim(); return !!a && !!b && (n(a) === n(b) || n(a).startsWith(n(b)) || n(b).startsWith(n(a))); };
  // Waits until the details panel shows THIS card's job. If it doesn't, the card is clicked once more and given
  // more time. The result carries matched=false when the panel still shows another job (or nothing): nothing it
  // says ("Applied", no Easy Apply button...) may then be used for this card.
  async function waitDetail(card, ms = 6000) {
    const look = async limit => { const t0 = Date.now(); let d = null; while (Date.now() - t0 < limit) { d = detailJob(); if (d && sameTitle(d.title, card.title)) { await sleep(rnd(250, 500)); return { d: detailJob() || d, ok: true }; } await sleep(250); } return { d, ok: false }; };
    let r = await look(ms);
    if (!r.ok) {
      log('detail_mismatch', { card: card.title, company: card.company, pane: r.d && r.d.title, try: 1, ...panelProbe() });
      try { if (card.el && card.el.isConnected) await click(card.el, 'card (again)'); } catch (e) { }
      r = await look(ms + 4000);
      if (!r.ok) log('detail_mismatch', { card: card.title, company: card.company, pane: r.d && r.d.title, try: 2, ...panelProbe() });
    }
    if (r.d) r.d.matched = r.ok;
    return r.d || { matched: false, title: '', company: '', applied: false, closed: false };
  }
  function panelProbe() {                                   // what the right-hand panel showed when it did not match
    const big = [...document.querySelectorAll('main a[href*="/jobs/view/"], main h1, main h2, main h1 a, main h2 a')].filter(isVisible)
      .map(a => ({ t: txt(a).slice(0, 60), fs: Math.round(parseFloat(getComputedStyle(a).fontSize) || 0) })).slice(0, 6);
    return { url_job: (location.search.match(/currentJobId=(\d+)/) || [])[1] || '', headings: big, main_chars: ((document.querySelector('main') || {}).innerText || '').length };
  }
  // decide after reading the job: apply, or pass with a reason
  function jobVerdict(card, d) {
    const matched = !!(d && d.matched);
    const title = (matched && d.title) || card.title, rec = seenRec(card.key), maxTries = CFG.maxTries || 2;
    const inc = title.match(RX_INC), exc = title.match(RX_EXC);
    if (!inc) return { why: 'not an AI / AI-technology role' };
    if (exc) return { why: `"${exc[0].trim()}" role - excluded by your filter` };
    if (card.applied) return { why: 'already applied (the LinkedIn card says Applied)', applied: true, src: 'card' };
    if (matched && d.applied) return { why: 'already applied (the job details say so)', applied: true, src: 'details' };
    if (rec && rec.applied) {
      // memory alone: trust it for jobs this copilot submitted; older notes are checked against LinkedIn
      if (rec.src === 'submitted' || !matched) return { why: 'already applied (' + (rec.src === 'submitted' ? 'submitted by this copilot' : 'remembered from an earlier run') + (rec.t ? ' on ' + new Date(rec.t).toISOString().slice(0, 10) : '') + ')', applied: true, src: 'memory' };
      log('memory_conflict', { title, company: card.company, note: 'remembered as applied, but LinkedIn shows no application - checking again', rec });
    }
    if (!matched) return { why: 'the job details did not load for this card - it will be tried again next run', retry: true };
    if (d.closed) return { why: 'no longer accepting applications' };
    if (rec && rec.tries >= maxTries) return { why: `tried ${rec.tries}x before (${rec.last})` };
    return { apply: true, match: inc[0].trim() };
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
    decide('page', `List done - going to results page ${n}`);
    await click(b, 'list page ' + n); await sleep(4000); log('list_page', { n }); return true;
  }
  const easyBtn = () => [...document.querySelectorAll('button,a')].find(b => /Easy Apply to this job/i.test(b.getAttribute('aria-label') || '') && isVisible(b));
  const isApplied = c => { const fresh = listCards().find(x => x.key === c.key); return fresh ? fresh.applied : /Application submitted|Applied \d/.test(document.querySelector('main')?.innerText || ''); };

  const dialogLoaded = () => { const d = applyDlg(); if (!d) return false; const t = d.innerText || ''; return /\d+\/\d+ pages|Review your application|Contact info/.test(t) || !!findBtn(d, ['Submit application', 'Next', 'Review']); };
  async function dialogReady(ms = 10000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (dialogLoaded()) { await sleep(rnd(400, 800)); return true; } await sleep(250); } log('dialog_not_ready'); return false; }
  async function applyJob(card) {
    S.runTried.add(card.key);
    see('Reading: ' + card.title);
    await click(card.el, 'card');
    const d = await waitDetail(card);
    await pause(CFG.timing.readQuestion);                   // read the job before deciding
    if (S.stopFlag) { S.runTried.delete(card.key); return 'stopped'; }   // stopped while reading: decide this job next time
    const v = jobVerdict(card, d);
    const title = (d && d.matched && d.title) || card.title, company = (d && d.matched && d.company) || card.company;
    if (!v.apply) {
      if (v.applied && v.src !== 'memory') S.seen[card.key] = { ...(seenRec(card.key) || {}), applied: true, src: v.src, t: Date.now() };
      if (v.retry) S.runSkipped.add(card.key);
      persist();
      log('card_skip', { title, company, why: v.why });
      decide('skip', `${title} @ ${company} - ${v.why}`);
      return 'passed';
    }
    S.job = { key: card.key, title, company, start: Date.now(), stats: {}, pages: [] };
    await expandAbout();
    S.job.meta = jobMeta(card, d);
    requestResume(S.job.meta);                              // built in the background while the form is filled
    persist();
    S.lastSubmit = null; log('job_start', { title, company, match: v.match, native: S.native });
    decide('open', `${title} @ ${company} - AI match "${v.match}", applying`); see('Opening Easy Apply');
    let eb = easyBtn(); for (let i = 0; i < 15 && !eb; i++) { await sleep(400); eb = easyBtn(); }
    if (!eb) { const m = (document.querySelector('main')?.innerText || '').match(/No longer accepting applications|Applied \d+ \w+ ago|Application submitted|Apply on company website/i); return finishJob('skipped', 'no Easy Apply button' + (m ? ' (' + m[0] + ')' : '')); }
    await pause(CFG.timing.afterAction);
    await click(eb, 'easy apply');
    for (let i = 0; i < 20 && !applyDlg() && !S.stopFlag; i++) await sleep(400);
    if (S.stopFlag) return finishJob('stopped');
    if (!applyDlg()) return finishJob('failed', 'dialog did not open');
    if (!(await dialogReady())) return finishJob('failed', 'dialog content did not load');
    return formLoop(card);
  }
  async function formLoop(card) {
    for (let step = 0; step < 25; step++) {
      if (S.stopFlag) return finishJob('stopped', applyDlg() ? 'paused - form left open' : '');
      await handlePopups();
      if (applyDlg() && !dialogLoaded()) await dialogReady(6000);
      const st = detect(); S.phase = st.kind; J().pages.push(st.kind + (st.pages ? ' ' + st.pages : ''));
      see({ CONTACT: 'Contact info', RESUME: 'Resume', QUESTIONS: 'Questions', REVIEW: 'Review', SINGLE: 'One-page form', SENT_POPUP: 'Application sent', LIST: 'Job list' }[st.kind] || st.kind) ; if (st.pages) S.seeing += ' ' + st.pages;
      log('page', st);
      if (st.kind === 'SENT_POPUP') { const c0 = W.closed; for (let i = 0; i < 20 && W.closed === c0; i++) await sleep(150); return finishJob(isApplied(card) ? 'applied' : 'applied?'); }
      if (st.kind === 'LIST') { await sleep(1500); if (sentPopup()) continue; return finishJob(isApplied(card) ? 'applied' : 'closed'); }
      if (st.kind === 'DISCARD_CONFIRM') { if (await closeStrayDiscardPrompt()) continue; const c = findPopup('Save this application'); await click(findBtn(c, ['Discard']), 'discard'); return finishJob('abandoned'); }
      if (st.kind === 'UNKNOWN_POPUP') {
        const h = await askHelp({ kind: 'popup', text: st.text });
        const box = [...document.querySelectorAll('dialog[open],[role=dialog]')].find(isVisible);
        const b = box && (h ? findBtn(box, [h]) : findBtn(box, ['Not now', 'Dismiss', 'Close', 'Done', 'Skip']));
        if (b) await click(b, 'unknown popup'); else await sleep(1000);
        continue;
      }
      if (st.kind === 'REVIEW' || st.kind === 'SINGLE') {
        if (st.kind === 'SINGLE') { const r = await fillPage(); if (r === 'abandon') { await abandon('help timeout'); return finishJob('abandoned'); } }
        try { refreshShows(); } catch (e) { }
        if (!CFG.autoSubmit) { await abandon('autoSubmit off'); return finishJob('dry_run'); }
        const closedBefore = W.closed;                      // the "sent" popup can be closed before submit() returns
        const ok = await submit();
        log('submit', { ok });
        if (ok) {
          if (applyDlg() && appliedNow()) {               // sent, but LinkedIn left the form open with an error toast
            log('applied_dialog_left_open');
            const x = findBtn(applyDlg(), ['Dismiss']); if (x) await click(x, 'close sent form');
            for (let i = 0; i < 8; i++) { await sleep(300); const c = findPopup('Save this application'); if (c) { const db = findBtn(c, ['Discard']); if (db) await click(db, 'discard draft'); break; } if (!applyDlg()) break; }
          }
          // LinkedIn can take 10-20 s to confirm (TechNET: the "sent" popup came 13 s after Submit) - wait for it
          // instead of moving on with the form still open
          S.lastSubmit = { t: Date.now(), key: card.key, company: card.company };
          const t0 = Date.now(), closed0 = closedBefore;
          while (Date.now() - t0 < 25000 && W.closed === closed0) {
            await sleep(250);
            if (sentPopup()) { await handlePopups(); continue; }
            if (!applyDlg() && Date.now() - t0 > 3000) break;   // form closed by itself
          }
          if (W.closed === closed0) log('submit_wait', { secs: Math.round((Date.now() - t0) / 1000), formOpen: !!applyDlg() });
          return finishJob(isApplied(card) || W.closed > closed0 ? 'applied' : 'applied?', W.closed > closed0 ? 'popup closed in ' + W.lastLatency + 'ms' : 'no popup seen');
        }
        if (!ok) { const h = await askHelp({ kind: 'stuck', text: 'submit did not complete: ' + (applyDlg()?.innerText || '').slice(0, 300) }); if (h === undefined) { await abandon('submit failed'); return finishJob('failed'); } }
        continue;
      }
      const r = await fillPage();
      if (r === 'abandon' || r === false) { await abandon('help timeout'); return finishJob('abandoned'); }
      try { refreshShows(); } catch (e) { }
      const n = await next();
      if (n !== 'moved') { await abandon('next: ' + n); return finishJob('abandoned', n); }
    }
    await abandon('too many steps');
    return finishJob('failed', 'too many steps');
  }
  function finishJob(result, note = '') {
    const j = S.job; if (!j) return result;
    if (S.stopFlag && S.running && !/^applied/.test(result)) {          // stopped mid-job: not a failure, and not a try
      result = 'stopped'; note = applyDlg() ? 'paused - form left open' : note;
      if (applyDlg()) S.paused = { key: j.key, title: j.title, company: j.company };
    }
    j.result = result; j.note = note; j.ms = Date.now() - j.start; j.end = new Date().toISOString();
    const s = j.stats; s.auto = s.auto || 0; s.questions = s.questions || 0;
    j.autoRate = s.questions ? Math.round(100 * ((s.auto + (s.prefill || 0)) / s.questions)) + '%' : 'n/a';
    S.jobs.push({ ...j, el: undefined });
    const rec = seenRec(j.key) || { tries: 0 };
    if (/^applied/.test(result)) S.seen[j.key] = { applied: true, src: 'submitted', t: Date.now() };
    else if (result === 'skipped') S.seen[j.key] = { ...rec, noEasy: true, last: note, t: Date.now() };
    else if (result === 'stopped' || result === 'dry_run') S.seen[j.key] = { ...rec, last: result, t: Date.now() };   // doesn't count as a try
    else S.seen[j.key] = { ...rec, tries: (rec.tries || 0) + 1, last: result + (note ? ': ' + note : ''), t: Date.now() };
    decide(/^applied/.test(result) ? 'apply' : result === 'skipped' ? 'skip' : 'issue', `${/^applied/.test(result) ? 'Applied' : result}: ${j.title} @ ${j.company}${/^applied/.test(result) ? ' (' + Math.round(j.ms / 1000) + 's)' : ''}`);
    if (/^applied/.test(result)) { const today = new Date().toISOString().slice(0, 10); if (S.day.date !== today) S.day = { date: today, count: 0 }; S.day.count++; }
    log('job_end', { title: j.title, company: j.company, result, note, secs: Math.round(j.ms / 1000), stats: s, autoRate: j.autoRate });
    const rsx = j.resume;
    if (rsx && rsx.state === 'pending') {                    // a resume was asked for but the form never offered a resume step
      rsx.state = 'unused'; rsx.why = rsx.sawStep ? 'the resume step was left before the custom resume was used' : 'this form had no resume step - LinkedIn used your saved resume';
    }
    try {                                                    // every job's questions + answers -> logs\\jobs\\ (and applied\\...\\job.json)
      emit('job_record', { ...(j.meta || {}), title: j.title, company: j.company, result, note, secs: Math.round(j.ms / 1000), user: CFG.user ? CFG.user.id : '',
        pages: j.pages || [], answers: j.answers || [], money: j.money || [], stats: j.stats || {}, resume: j.resume ? { state: j.resume.state, why: j.resume.why || '', file: j.resume.filename || j.resume.file || '' } : null });
    } catch (e) { }
    if (rsx && rsx.state !== 'off') {                        // the whole story of this job's resume -> logs\resume\trace-<date>.log
      try { emit('resume_trace', { job_id: rsx.job_id || '', title: j.title, company: j.company, result, state: rsx.state, why: rsx.why || '', file: rsx.filename || rsx.file || '', trace: rsx.trace || [] }); } catch (e) { }
    }
    if (/^applied/.test(result)) {                           // the app saves applied\<job title>\ (job.json + the resume sent)
      const rs = j.resume || {};
      emit('job_applied', { ...(j.meta || {}), title: j.title, company: j.company, result, note, user: CFG.user ? CFG.user.id : '', answers: j.answers || [], pages: j.pages || [], money: j.money || [],
        resume: { custom: rs.state === 'uploaded', filename: rs.filename || '', file: rs.file || '', coverage_before: rs.coverage_before, coverage_after: rs.coverage_after, theme: rs.theme, why: rs.why || (rs.state === 'off' ? 'custom resume is off' : '') } });
    }
    S.job = null; persist();
    return result;
  }

  // ---------- main loop ----------
  // ---------- make sure we start on a job search list ----------
  const onJobList = () => /\/jobs\/(search|search-results|collections)/.test(location.pathname) && listCards().length > 0;
  function searchUrl() {
    const sc = CFG.search || {}, p = new URLSearchParams();
    p.set('keywords', currentKeyword());
    const loc = currentLocation(); if (loc) p.set('location', loc);
    p.set('f_AL', 'true');                                   // Easy Apply only
    if (sc.sort) p.set('sortBy', sc.sort);
    if (sc.posted) p.set('f_TPR', sc.posted);
    if (sc.workplace) p.set('f_WT', sc.workplace);
    return 'https://www.linkedin.com/jobs/search/?' + p.toString();
  }
  // ---------- search rotation (unattended mode): every keyword x every location ----------
  const listOf = (v, d) => { const l = (v || []).map(x => String(x).trim()).filter(Boolean); return l.length ? l : [d]; };
  const kwList = () => listOf(CFG.keywordRotation, (CFG.search && CFG.search.keywords) || 'AI Engineer');
  const locList = () => listOf(CFG.locationRotation, (CFG.search && CFG.search.location) || '');
  const combos = () => { const out = []; for (const kw of kwList()) for (const loc of locList()) out.push({ kw, loc }); return out; };
  const rotState = () => LS.get('rot', { i: 0, cycleApplied: 0 });
  const curCombo = () => { const c = combos(); return c[rotState().i % c.length]; };
  function currentKeyword() { return CFG.unattended ? curCombo().kw : ((CFG.search && CFG.search.keywords) || 'AI Engineer'); }
  function currentLocation() { return CFG.unattended ? curCombo().loc : ((CFG.search && CFG.search.location) || ''); }
  const searchName = c => c.loc ? `${c.kw} in ${c.loc}` : c.kw;
  // move to the next keyword/location search (the page reloads and the run continues there by itself)
  async function nextSearch(opts, appliedHere, why) {
    const l = combos(), st = rotState();
    st.cycleApplied = (st.cycleApplied || 0) + appliedHere;
    st.i = (st.i + 1) % l.length;
    if (st.i === 0) {                                          // went through every search once
      if (!st.cycleApplied) {
        const mins = CFG.idleWaitMin || 30;
        log('rotation_idle', { mins }); decide('page', `All ${l.length} searches done, nothing new - waiting ${mins} min`);
        const t0 = Date.now(); while (Date.now() - t0 < mins * 60000 && !S.stopFlag) await sleep(1000);
        if (S.stopFlag) { LS.set('rot', st); return; }
      }
      st.cycleApplied = 0;
    }
    LS.set('rot', st);
    log('rotation_next', { why, next: searchName(l[st.i]) });
    openSearch({ ...opts }, `${why} - next search "${searchName(l[st.i])}"`);
  }
  function openSearch(opts, why) {
    LS.set('pendingRun', { opts, at: Date.now(), user: CFG.user && CFG.user.id }, true);
    log('open_search', { why, url: searchUrl().replace(/^https:\/\/www\.linkedin\.com/, '') });
    decide('page', why + ' - opening your job search');
    setTimeout(() => { location.href = searchUrl(); }, 600);
  }
  async function waitForJobList(ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (onJobList()) return true; await sleep(400); } return false; }

  async function run(opts = {}) {
    if (!applyDlg() && !(await waitForJobList(3000))) {
      openSearch(opts, location.pathname.startsWith('/jobs/view') ? 'On a single job page, not the job list' : 'Not on a job search list');
      return 0;
    }
    const max = opts.max || CFG.maxJobsPerRun;
    if (opts.input) CFG.input = opts.input;
    if (opts.autoSubmit !== undefined) CFG.autoSubmit = opts.autoSubmit;
    if (opts.onStuck) CFG.onStuck = opts.onStuck;
    S.running = true; S.stopFlag = false; S.runId = Date.now(); window.LEA.__running = true; S.runDone = 0; S.runMax = max; S.lastRun = null; S.finished = null; S.runTried = new Set(); S.runSkipped = new Set();
    log('run_start', { version: VERSION, max, input: CFG.input, autoSubmit: CFG.autoSubmit });
    decide('open', `Run started - ${max} jobs`);
    await handshake();
    if (CFG.input === 'real' && !S.native) {
      log('hands_missing', { at: 'start' });
      decide('issue', 'Real mouse/keyboard not running - start the app (Easy Apply Copilot icon / start.bat), then press Start');
      emit('hands_missing', { midRun: false });
      S.running = false; window.LEA.__running = false; S.phase = 'idle';
      log('run_end', { applied: 0, reason: 'no hands' }); emit('status', window.LEA.status());
      return 0;
    }
    let done = 0, emptyPages = 0;
    const unattended = !!CFG.unattended;
    const perSearch = unattended ? (CFG.perSearch || max) : Infinity;   // unattended: N per keyword, then the next keyword
    const limit = unattended ? Infinity : max;                           // unattended: only the daily cap ends the night
    if (unattended) log('unattended', { keyword: currentKeyword(), location: currentLocation(), perSearch, dailyCap: CFG.dailyCap });
    try {
      if (S.paused && applyDlg()) {                         // stopped mid-application: carry on from the same page
        const p = S.paused; S.paused = null; S.runTried.add(p.key);
        S.job = { key: p.key, title: p.title, company: p.company, start: Date.now(), stats: {}, pages: [] };
        log('job_continue', { title: p.title, company: p.company }); decide('open', `Continuing ${p.title} @ ${p.company} from where it stopped`);
        const res = await formLoop({ key: p.key, title: p.title, company: p.company });
        if (/^applied/.test(res)) { done++; S.runDone = done; }
      }
      S.paused = null;
      while (!S.stopFlag && done < limit) {
        const today = new Date().toISOString().slice(0, 10);
        if (S.day.date === today && S.day.count >= CFG.dailyCap) { log('daily_cap', { cap: CFG.dailyCap }); break; }
        await handlePopups();
        if (applyDlg() && S.lastSubmit && Date.now() - S.lastSubmit.t < 90000) await settleAfterSubmit();
        if (applyDlg()) { await abandon('leftover dialog'); }
        if (!applyDlg() && !onJobList() && !(await waitForJobList(4000))) {
          S.stopFlag = true; openSearch({ ...opts, max: max - done }, 'Left the job list'); break;
        }
        let card = nextCard();
        for (let k = 0; k < 6 && !card; k++) { if (!(await loadMoreCards())) break; card = nextCard(); }
        if (!card) {
          if (++emptyPages > 3 || !(await nextListPage())) {
            log('no_more_jobs');
            if (unattended && !S.stopFlag) await nextSearch(opts, done, `No more jobs for "${searchName(curCombo())}"`);
            break;
          }
          continue;
        }
        emptyPages = 0;
        const res = await applyJob(card);
        if (/^applied/.test(res)) { done++; S.runDone = done; }
        if (unattended && done >= perSearch && !S.stopFlag) { await nextSearch(opts, done, `${done} applied for "${searchName(curCombo())}"`); break; }
        if (res === 'passed') { await sleep(rnd(300, 800)); continue; }   // read and passed - straight to the next job
        if (S.native) Bridge.send({ op: 'note' }, (() => { const t0 = Date.now(); return () => Date.now() - t0 > 350; })(), 1000);
        if (!S.stopFlag && done < limit) { const w = rnd(...CFG.timing.betweenJobs); log('wait', { secs: Math.round(w / 1000) }); const t0 = Date.now(); while (Date.now() - t0 < w && !S.stopFlag) await sleep(500); }
      }
    } catch (e) {
      log('crash', { msg: String(e && e.message || e), stack: String(e && e.stack || '').slice(0, 400) });
      if (CFG.unattended && !S.stopFlag) {                     // overnight: reload the search and carry on (at most 6 times per hour)
        const recent = LS.get('crashes', []).filter(t => Date.now() - t < 3600000);
        if (recent.length < 6) { LS.set('crashes', [...recent, Date.now()]); try { await abandon('error'); } catch (e2) { } openSearch({ ...opts }, 'Recovering after an error'); }
        else decide('issue', 'Too many errors in the last hour - stopped');
      }
    } finally {
      S.running = false; window.LEA.__running = false; S.phase = 'idle';
      S.lastRun = (S.stopFlag && done < max) ? { opts: { ...opts }, remaining: max - done, at: Date.now() } : null;
      if (S.lastRun) decide('page', `Stopped - ${S.lastRun.remaining} jobs left (Resume to continue)`);
      else { S.finished = { applied: done, max, at: Date.now() }; decide('page', `Run finished - applied to ${done} of ${max}`); }
      persist();
      log('run_end', { applied: done, resumable: S.lastRun ? S.lastRun.remaining : 0 }); try { tidyLearned(); } catch (e) { } emit('status', window.LEA.status());
      if (S.native) Bridge.send({ op: 'note' }, (() => { const t0 = Date.now(); return () => Date.now() - t0 > 350; })(), 1000);
    }
    return done;
  }

  // ---------- collect mode: save job descriptions for keyword extraction (no applying) ----------
  // Plain page clicks only (no real mouse/keyboard). Each job is opened, its "About the job" text is
  // expanded and read, and sent to the app, which saves keywords/jobs/<jobId>.json once.
  function aboutBox() {
    const h = [...document.querySelectorAll('main h2, main h3')].find(x => /^about the job$/i.test(txt(x)) && isVisible(x));
    if (!h) return null;
    // the nearest container that holds more than the heading itself (the description, maybe still collapsed)
    for (let n = h.parentElement, i = 0; n && n !== document.body && i < 6; n = n.parentElement, i++) {
      if (txt(n).length > txt(h).length + 10) return { heading: h, box: n };
    }
    return null;
  }
  async function expandAbout() {
    const a = aboutBox(); if (!a) return false;
    const more = [...a.box.querySelectorAll('button, [role=button], a')].find(b => { const t = btnText(b) || txt(b); return isVisible(b) && ((t.length < 20 && /(^|[^a-z])(see |show )?more$/i.test(t)) || /show more|see more|expand/i.test(b.getAttribute('aria-label') || '')); });
    if (more) { more.click(); await sleep(rnd(500, 900)); return true; }
    return false;
  }
  function readAbout() {
    const a = aboutBox(); if (!a) return null;
    let t = (a.box.innerText || '').replace(/\r/g, '');
    const at = t.search(/About the job/i); if (at >= 0) t = t.slice(at + 'About the job'.length);   // only what comes after the heading
    t = t.split(/\n\s*(About the company|Show less|See less)\s*\n/i)[0];
    t = t.replace(/\n?\s*(…\s*)?(show|see) (more|less)\s*$/i, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { text: t, truncated: !!a.box.querySelector('button[aria-expanded="false"]') || /…\s*$/.test(t) };
  }
  function jobMeta(card, d) {
    const link = [...document.querySelectorAll('main a[href*="/jobs/view/"]')].find(a => d && sameTitle(txt(a), d.title));
    const m = (link && link.getAttribute('href') || '').match(/\/jobs\/view\/(\d+)/) || location.search.match(/currentJobId=(\d+)/);
    // the detail pane = the title's ancestor that also holds "About the job"; read its small text pieces above the description
    let pane = null;
    for (let n = link || detailJobEl(), i = 0; n && i < 14; n = n.parentElement, i++) if (/About the job/i.test(n.innerText || '')) { pane = n; break; }
    const box = aboutBox() && aboutBox().box;
    const pieces = pane ? [...pane.querySelectorAll('span, a, p, li, button, div')].filter(e => (!box || !box.contains(e)) && e.children.length <= 3 && isVisible(e)).map(txt).filter(x => x && x.length < 220) : [];
    const line = pieces.find(x => /·/.test(x) && /(ago|applicant|clicked|reposted|people)/i.test(x)) || '';
    const parts = line.split('·').map(x => x.trim()).filter(Boolean);
    const exact = rx => (pieces.map(x => x.match(rx)).find(Boolean) || [])[1] || '';
    const tt = (d && d.title) || card.title || '', co = (d && d.company) || card.company || '';
    let loc = parts.find(x => !/ago|applicant|clicked|reposted|people|promoted|reviewing/i.test(x)) || exact(/^([A-Z][\w .'-]+(?:, [A-Z][\w .'-]+){1,2}|India|Remote)$/) || '';
    for (const pre of [co, tt]) if (pre && loc.toLowerCase().startsWith(pre.toLowerCase())) loc = loc.slice(pre.length).replace(/^[\s·|-]+/, '');
    const work = exact(/^(On-site|Remote|Hybrid)$/i), type = exact(/^(Full-time|Part-time|Contract|Internship|Temporary)$/i);
    return {
      job_id: m ? m[1] : '', url: m ? 'https://www.linkedin.com/jobs/view/' + m[1] + '/' : location.href.split('?')[0],
      title: (d && d.title) || card.title, company: (d && d.company) || card.company,
      location: loc, posted: (parts.find(x => /ago|reposted/i.test(x)) || ''), applicants: (parts.find(x => /applicant|clicked|people/i.test(x)) || ''),
      workplace: work, employment_type: type, easy_apply: !!easyBtn(), applied: !!(d && d.applied),
    };
  }
  async function collect(opts = {}) {
    if (S.running) return 'busy - stop the run first';
    if (!(await waitForJobList(4000))) return 'Open a LinkedIn job search list first';
    const max = Math.max(1, +opts.max || 25), onlyMatching = opts.all !== true, skip = new Set(opts.skip || []);
    const nativeWas = S.native; S.native = false;                         // plain page clicks only
    S.running = true; S.collecting = true; S.stopFlag = false; S.runId = Date.now(); window.LEA.__running = true;
    S.runTried = new Set(); S.runDone = 0; S.runMax = max;
    let saved = 0, emptyPages = 0;
    log('collect_start', { max, onlyMatching }); decide('open', `Collecting ${max} job descriptions (no applying)`);
    try {
      while (!S.stopFlag && saved < max) {
        let card = nextCard();
        for (let k = 0; k < 6 && !card; k++) { if (!(await loadMoreCards())) break; card = nextCard(); }
        if (!card) { if (++emptyPages > 3 || !(await nextListPage())) { log('no_more_jobs'); break; } continue; }
        emptyPages = 0; S.runTried.add(card.key);
        if (onlyMatching && (!RX_INC.test(card.title))) { log('collect_skip', { title: card.title, why: 'title not in your filter' }); continue; }
        see('Reading: ' + card.title);
        card.el.scrollIntoView({ block: 'center' }); await sleep(rnd(250, 500));
        card.el.click();
        const d = await waitDetail(card);
        if (!d.matched) { log('collect_skip', { title: card.title, why: 'job details did not load' }); continue; }
        await expandAbout();
        const about = readAbout();
        const meta = jobMeta(card, d);
        if (!about || about.text.length < 80) { log('collect_skip', { title: meta.title, why: 'no description found' }); decide('skip', `${meta.title} @ ${meta.company} - no description found`); continue; }
        if (!meta.job_id) { log('collect_skip', { title: meta.title, why: 'no job id' }); continue; }
        if (skip.has(meta.job_id)) { log('collect_skip', { title: meta.title, why: 'already saved' }); decide('skip', `${meta.title} @ ${meta.company} - already saved`); continue; }
        skip.add(meta.job_id);
        emit('job_capture', { ...meta, captured_at: new Date().toISOString(), user: CFG.user ? CFG.user.id : '', search: CFG.search ? CFG.search.keywords : '', about: { text: about.text, chars: about.text.length, truncated: about.truncated } });
        saved++; S.runDone = saved;
        log('collect_saved', { title: meta.title, company: meta.company, id: meta.job_id, chars: about.text.length, truncated: about.truncated });
        decide('apply', `Saved ${meta.title} @ ${meta.company} (${about.text.length} chars)`);
        await sleep(rnd(500, 1100));
      }
    } catch (e) { log('crash', { msg: String(e && e.message || e), stack: String(e && e.stack || '').slice(0, 400) }); }
    finally {
      S.running = false; S.collecting = false; window.LEA.__running = false; S.native = nativeWas; S.phase = 'idle';
      log('collect_end', { saved }); decide('page', `Collected ${saved} job descriptions`); persist(); emit('status', window.LEA.status());
    }
    return saved;
  }

  // ---------- settings / knowledge overrides from the control panel ----------
  let BASE = PM.withProfile(GENERIC, null);
  function applyOverrides(o = {}) {
    const fresh = JSON.parse(JSON.stringify(BASE));
    if (o.facts) fresh.facts = PM.mergeFacts(fresh.facts, o.facts);
    if (o.bank) fresh.bank = o.bank;
    if (o.concepts) fresh.concepts = o.concepts;
    if (o.filters) fresh.filters = { ...fresh.filters, ...o.filters };
    if (o.timing) fresh.timing = { ...fresh.timing, ...o.timing };
    if (o.settings) Object.assign(fresh, o.settings);
    Object.keys(CFG).forEach(k => delete CFG[k]); Object.assign(CFG, fresh);
    CONCEPTS = CFG.concepts.map(([id, rx, a]) => ({ id, re: new RegExp(rx, 'i'), a }));
    RX_INC = new RegExp(CFG.filters.include, 'i'); RX_EXC = new RegExp(CFG.filters.exclude, 'i');
    log('config_applied', { sections: Object.keys(o) });
    return true;
  }
  const saveOverride = (section, value) => emit('save_override', { section, value });

  // ---------- active user (extension/profiles/, chosen on the control panel's Users page) ----------
  function setProfile({ profile, overrides } = {}) {
    if (S.running) return 'busy - stop the run first';
    const ns = profile ? profile.id + ':' : '';
    if (profile && profile.legacy && localStorage.getItem('lea_' + ns + 'seq') === null) {
      for (const k of STATE_KEYS) { const v = localStorage.getItem('lea_' + k); if (v !== null) localStorage.setItem('lea_' + ns + k, v); }   // keep history from before users existed
    }
    LS.ns = ns;
    const def = { log: [], seq: 0, learned: {}, lastRun: null, records: [], queue: [], seen: {}, jobs: [], day: { date: '', count: 0 } };
    for (const k of STATE_KEYS) S[k] = LS.get(k, def[k]);
    if (profile && profile.learned && typeof profile.learned === 'object') S.learned = { ...profile.learned };   // the profile file is the source
    learnedSent = profile && profile.learned ? JSON.stringify(S.learned) : null;     // older data -> sent once to the file
    BASE = PM.withProfile(GENERIC, profile || null);
    applyOverrides(profile ? PM.freshOverrides(overrides, profile) : {});
    S.profileLoaded = true; syncLearned();
    log('user', { id: profile ? profile.id : null, name: profile ? profile.name : null });
    if (!profile) decide('issue', 'No user set up - open the control panel > Users, add a user, then reload this tab');
    else decide('page', 'Applying as ' + profile.name);
    emit('status', window.LEA.status());
    return profile ? 'user: ' + profile.name : 'no user';
  }

  // commands from the control panel (via the extension bridge)
  const COMMANDS = {
    start: a => window.LEA.start(a || {}),
    stop: () => window.LEA.stop(),
    status: () => window.LEA.status(),
    answer: a => (a && typeof a === 'object') ? window.LEA.answer(a.a, a.by || 'you') : window.LEA.answer(a, 'you'),
    resume: () => window.LEA.resume(),
    exitHands: () => window.LEA.exitHands(),
    records: () => S.records,
    lastRun: () => S.lastRun,
    hold: () => window.LEA.hold(),
    config: o => applyOverrides(o),
    profile: p => setProfile(p),
    report: () => window.LEA.report(),
    logs: n => S.log.slice(-(n || 300)),
    getLearned: () => S.learned,
    setLearned: m => { S.learned = m || {}; persist(); return true; },
    getQueue: () => S.queue,
    setQueue: q => { S.queue = q || []; persist(); return true; },
    unsee: key => { delete S.seen[key]; persist(); return true; },
    resetSeen: () => { S.seen = {}; persist(); return true; },
    resetTries: () => { Object.keys(S.seen).forEach(k => { const r = seenRec(k); if (!r || !r.applied) delete S.seen[k]; }); persist(); return true; },
    decisions: () => S.decisions,
    tidy: () => tidyLearned(),
    tidyBank: bank => tidyMap(bank || CFG.bank, true),
    openSearch: () => { location.href = searchUrl(); return true; },
    collect: o => { if (S.running) return 'busy - stop the run first'; collect(o || {}); return 'collecting'; },
    readAbout: () => ({ about: readAbout(), meta: jobMeta({ title: '', company: '' }, detailJob()) }),
    searchUrl: () => searchUrl(),
    resumeReady: a => {
      if (!a || !a.job_id) return 'no job id';
      RESUMES[a.job_id] = { ...a, at: Date.now() };
      for (const k of Object.keys(RESUMES)) if (Date.now() - RESUMES[k].at > 15 * 60 * 1000) delete RESUMES[k];
      log('resume_ready', { job: a.job_id, ok: !!a.ok, error: a.error, cov: a.coverage_after, kb: a.b64 ? Math.round(a.b64.length * 3 / 4096) : 0 });
      if (S.job && S.job.resume && S.job.resume.job_id === a.job_id) rtrace('ready', { ok: !!a.ok, error: a.error || '', after_ms: Date.now() - (S.job.resume.asked || Date.now()), kb: a.b64 ? Math.round(a.b64.length * 3 / 4096) : 0 });
      return 'ok';
    },
    effective: () => ({ facts: CFG.facts, bank: CFG.bank, concepts: CFG.concepts, filters: CFG.filters, timing: CFG.timing, settings: pickSettings() }),
    base: () => BASE,
    testQuestion: q => { const f = { q, type: 'text', options: [] }; const r = resolve(f); return r ? { ...r, value: expand(r.a, f) } : { similar: similar(q) }; },
  };
  const pickSettings = () => ({ helper: CFG.helper || 'claude', search: CFG.search, maxJobsPerRun: CFG.maxJobsPerRun, dailyCap: CFG.dailyCap, autoSubmit: CFG.autoSubmit, input: CFG.input, onStuck: CFG.onStuck || 'wait', fillOptional: CFG.fillOptional, desktopAlert: CFG.desktopAlert !== false, pasteOver: CFG.pasteOver, tailorResume: CFG.tailorResume === true });
  document.addEventListener(CHAN + ':ext', async ev => {
    let m; try { m = JSON.parse(ev.detail); } catch (e) { return; }
    let data, error;
    try { const fn = COMMANDS[m.cmd]; if (!fn) throw new Error('unknown command ' + m.cmd); data = await fn(m.args); } catch (e) { error = String(e && e.message || e); }
    emit('resp', { id: m.id, data, error });
  });

  // ---------- public API ----------
  window.LEA = {
    __running: false, version: VERSION, S,
    start(opts) { if (S.running) return 'already running'; if (!CFG.user) { emit('need_profile', {}); return 'No user is set up (or not loaded yet - press Start again in 2 seconds). Open the control panel (start.bat) > Users, add a user (or pick one) with "Apply as this user", then reload this LinkedIn tab.'; } run(opts); setTimeout(() => emit('status', window.LEA.status()), 50); return 'started'; },
    stop() { S.stopFlag = true; emit('status', { ...window.LEA.status(), stopping: true }); return 'stopping'; },
    status() {
      return { user: CFG.user, lastRun: S.lastRun && { remaining: S.lastRun.remaining }, records: S.records.length, running: S.running, native: S.native, phase: S.phase, job: S.job && { title: S.job.title, company: S.job.company, stats: S.job.stats }, pending: S.pending && { hold: !!S.pending.hold, kind: S.pending.kind, q: S.pending.q, type: S.pending.type, options: S.pending.options, error: S.pending.error, text: S.pending.text }, seq: S.seq, today: S.day, queue: S.queue.length };
    },
    since(n, max = 40) { return S.log.filter(e => e.n > n).slice(0, max); },
    wait(ms = 10000) { return new Promise(r => { const t = setTimeout(r, ms); S.waiters.push(() => { clearTimeout(t); setTimeout(r, 50); }); }); },
    answer(a, by = 'claude') { if (!S.pending) return 'nothing pending'; S.pending.by = by; S.pending.answer = a; return 'ok'; },
    resume() { if (S.running) return 'already running'; if (!S.lastRun) return 'nothing to resume'; const o = { ...S.lastRun.opts, max: S.lastRun.remaining }; S.lastRun = null; persist(); return window.LEA.start(o); },
    async exitHands() { if (S.running) { S.stopFlag = true; await sleep(1500); } if (!S.native && !(await handshake())) return 'hands not running'; await Bridge.send({ op: 'exit' }, (() => { const t0 = Date.now(); return () => Date.now() - t0 > 500; })(), 1200); S.native = false; log('hands_exit', {}); return 'hands closed'; },
    hold() { if (!S.pending) return 'nothing pending'; S.pending.hold = true; if (S.job) S.job.humanInLoop = true; log('help_hold', { from: 'claude/panel' }); emit('help_hold', {}); return 'holding'; },
    learn(q, a) { S.learned[norm(q)] = a; persist(); emit('learned', { q: norm(q), a }); return 'saved'; },
    alias(q, toQuestionOrRule) { const t = String(toQuestionOrRule); const ref = /^@[QRF]:/.test(t) ? t : (CFG.concepts.some(c => c[0] === t) ? '@R:' + t : '@Q:' + norm(t)); S.learned[norm(q)] = ref; persist(); return ref; },
    similar: q => similar(q),
    applyOverrides, saveOverride,
    addConcept(id, rx, a) { CFG.concepts.unshift([id, rx, a]); CONCEPTS = CFG.concepts.map(([i, r, x]) => ({ id: i, re: new RegExp(r, 'i'), a: x })); return CONCEPTS.length; },
    skipped() { return Object.entries(S.seen).filter(([k, v]) => String(v).startsWith('skip:')).map(([k, v]) => k + ' -> ' + v.slice(5)); },
    report() {
      const jobs = S.jobs.slice(-50);
      const sum = k => jobs.reduce((t, j) => t + (j.stats[k] || 0), 0);
      return { jobs: jobs.length, applied: jobs.filter(j => /^applied/.test(j.result)).length, results: jobs.map(j => [j.company, j.result, j.autoRate, Math.round(j.ms / 1000) + 's']), questions: sum('questions'), auto: sum('auto'), prefill: sum('prefill'), helped: sum('helped'), help: sum('help'), native: sum('native'), nativeFail: sum('nativeFail'), dom: sum('dom') };
    },
    exportLearned() { return JSON.stringify(S.learned); },
    reset(what = 'log') { if (what === 'all') { S.log = []; S.jobs = []; S.seen = {}; S.queue = []; } else S.log = []; persist(); return 'reset ' + what; },
    _debug: { detect, questions, resolve, fitOption, listCards, nextCard, handshake, chooseResume, requestResume, resumeFileInput, fillPage, expand, jobVerdict, waitDetail, detailJob, refreshShows },
  };
  // the control panel shows this status; send it whenever it changes
  let lastStatusJson = '';
  // status to the app: at once when it changes, and every 5 s anyway - a freshly (re)started app has none until then,
  // and the control panel keeps Start disabled while it has no status from this tab
  let lastStatusAt = 0;
  setInterval(() => { try { const st = window.LEA.status(); st.decisions = S.decisions.slice(0, 6); const j = JSON.stringify(st); if (j !== lastStatusJson || Date.now() - lastStatusAt > 5000) { lastStatusJson = j; lastStatusAt = Date.now(); emit('status', st); } } catch (e) { } }, 1000);
  log('loaded', { version: VERSION });
  emit('ready', { version: VERSION, url: location.pathname });
  // the bridge may not have been listening yet - keep asking for the user until the profile arrives
  (async () => { for (let i = 0; i < 20 && !S.profileLoaded; i++) { await sleep(1000); if (!S.profileLoaded) emit('ready', { version: VERSION, url: location.pathname, retry: i + 1 }); } })();
  (async () => {
    const pr = LS.get('pendingRun', null, true);
    if (!pr || Date.now() - pr.at > 3 * 60 * 1000) return;
    LS.set('pendingRun', null, true);
    for (let i = 0; i < 40 && !S.profileLoaded; i++) await sleep(250);   // wait for the active user's profile
    if (!CFG.user || (pr.user && CFG.user.id !== pr.user)) { log('resume_pending_cancelled', { reason: 'different or no user' }); return; }
    log('resume_pending', { max: pr.opts && pr.opts.max });
    await sleep(600);
    if (await waitForJobList(20000)) window.LEA.start(pr.opts || {});
    else if (CFG.unattended && /\/jobs\/search/.test(location.pathname)) await nextSearch(pr.opts || {}, 0, `No Easy Apply jobs for "${searchName(curCombo())}"`);
    else { log('open_search_failed', { path: location.pathname }); decide('issue', 'Job search did not load - start again from the panel'); }
  })();
  return 'LEA ' + VERSION + ' loaded';
})();
