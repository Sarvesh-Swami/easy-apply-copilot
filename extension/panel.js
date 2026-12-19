// Easy Apply Copilot - control panel
const GENERIC = JSON.parse(JSON.stringify(window.LEA_CONFIG));   // generic rules from config.js
let BASE = GENERIC;                                              // generic + the active user's profile
let USER = null, USERS = null;                                   // active profile (extension/profiles/<id>.json) - the one place settings live
const $ = id => document.getElementById(id);
const norm = s => (s || '').toLowerCase().replace(/[*?]/g, '').replace(/\s+/g, ' ').trim();
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const page = (cmd, args) => chrome.runtime.sendMessage({ to: 'page', cmd, args }).catch(e => ({ error: String(e.message || e) }));
let toastT; function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms); }

// ---------- effective config = defaults + your changes ----------
function eff() {
  const c = JSON.parse(JSON.stringify(BASE));
  if (USER && USER.timing) c.timing = { ...c.timing, ...USER.timing };
  return c;
}
async function loadOV() {
  const r = await APP.api('/api/profile');
  if (r && r.error) return;
  USER = r && r.profile || null; USERS = r && r.index || null;
  BASE = window.LEA_PROFILE.withProfile(GENERIC, USER);
  showUser(); resumeOffer(); setupCheck();
}
// one-time card for people who used the app before custom resumes existed (and anyone who skipped the Resume step)
let RS = null;
async function resumeOffer() {
  const box = $('resumeOffer'); if (!box) return;
  const s = (USER && USER.settings) || {};
  if (!USER || s.tailorResume === true || s.resumeOfferSeen) { box.classList.add('hidden'); return; }
  RS = await APP.api('/api/resume/status?user=' + encodeURIComponent(USER.id));
  box.classList.toggle('hidden', !RS || !!RS.error || !!RS.has_base);
}
async function tailorHint() {
  const h = $('tailorHint'); if (!h) return; h.textContent = '';
  if (!USER) return;
  const r = await APP.api('/api/resume/status?user=' + encodeURIComponent(USER.id)); if (!r || r.error) return;
  h.textContent = !r.has_base ? '- no resume uploaded yet' : !r.pdflatex ? '- LaTeX not installed: run Setup' : '';
}
$('offerLater').onclick = async () => { $('resumeOffer').classList.add('hidden'); await saveSection('settings', { resumeOfferSeen: true }, true); };
$('offerSetup').onclick = () => { if (USER) goTab('resume'); };
function goTab(t) { const b = document.querySelector('#tabs button[data-tab="' + t + '"]'); if (b) b.click(); }

// ---------- "Getting set up" checklist on the Run page (hidden once everything is done) ----------
async function setupCheck() {
  const card = $('setupCard'); if (!card) return;
  const f = (USER && USER.facts) || {}, st = USER ? (window.ResumePage && window.ResumePage.status()) || await APP.api('/api/resume/status?user=' + encodeURIComponent(USER.id)) : null;
  const s = (USER && USER.settings) || {}, conn = !!(APP.state && APP.state.ext && APP.state.ext.connected);
  const items = [
    [!!USER, 'Add the person to apply as', 'Users', 'users'],
    [!!(f.email && f.phone && f.years !== undefined && String(f.years) !== ''), 'Fill in your profile (email, phone, experience, pay)', 'Profile', 'profile'],
    [!!(st && st.has_base) || s.resumeOfferSeen === true, 'Optional: upload your LaTeX resume for a custom resume per job', 'Resume', 'resume'],
    [!!(s.search && s.search.keywords), 'Choose the job search (keywords, location)', 'Job search', 'search'],
    [conn, 'Open a LinkedIn jobs tab in Chrome (with the extension loaded)', '', ''],
  ];
  const done = items.filter(x => x[0]).length;
  card.classList.toggle('hidden', done === items.length);
  $('setupCount').textContent = done + ' of ' + items.length + ' done';
  $('setupList').innerHTML = items.map(([ok, text, btn, tab]) => `<li class="${ok ? 'ok' : ''}"><span class="tick">${ok ? '&#10003;' : ''}</span><span class="grow">${text}</span>${!ok && tab ? `<button class="btn ghost sm" data-go="${tab}">${btn}</button>` : ''}</li>`).join('');
  $('setupList').querySelectorAll('[data-go]').forEach(b => b.onclick = () => goTab(b.dataset.go));
}
function showUser() {
  const n = (USERS && USERS.users || []).length;
  $('userName').textContent = USER ? USER.name : 'No user set up';
  $('userSub').textContent = USER ? (n > 1 ? n + ' users - switch in Users' : 'applying as this user') : 'add one in Users';
  $('userBox').classList.toggle('warn', !USER);
}
// every Save writes into the active user's profile file; the LinkedIn tab picks it up straight away
async function saveSection(section, value, quiet) {
  if (!USER) { toast('No user yet - add one on the Users page first', 4500); return false; }
  const r = await APP.api('/api/profile/save', { section, value });
  if (!r || r.error) { toast('Not saved: ' + ((r && r.error) || 'no answer'), 5000); return false; }
  await loadOV();
  if (!quiet) toast(r.applied ? 'Saved and applied to the LinkedIn tab' : 'Saved - the LinkedIn tab uses it when it connects');
  return true;
}

// ---------- tabs ----------
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + b.dataset.tab));
  const t = b.dataset.tab;
  if (t === 'users' && window.Users) window.Users.load();
  if (t === 'queue') loadQueue(); if (t === 'run') { loadJobs(); setupCheck(); } if (t === 'knowledge') renderKnowledge();
  if (t === 'resume' && window.ResumePage) window.ResumePage.load(); if (t === 'profile') fillPolicy();
});
document.querySelectorAll('#ksub button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#ksub button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.ksec').forEach(s => s.classList.toggle('hidden', s.id !== 'k-' + b.dataset.k));
  if (b.dataset.k === 'learned') loadLearned(); if (b.dataset.k === 'raw') $('rawJson').value = JSON.stringify(USER || {}, null, 2);
  if (b.dataset.k === 'ai') aiLoad();
});

// ---------- connection + status ----------
let lastStatus = null;
async function refreshStatus() {
  const r = await page('status');
  const dot = $('dot'), txt = $('connText');
  if (!r || r.error) { dot.className = 'dot bad'; txt.textContent = r?.error || 'Not connected'; $('btnStart').disabled = true; $('btnStart').title = 'Start is off: ' + (r?.error || 'not connected'); $('btnStop').disabled = true; $('btnResume').classList.add('hidden'); return; }
  const s = r.data; lastStatus = s;
  dot.className = 'dot ' + (s.running ? 'busy' : 'ok');
  txt.textContent = s.running ? 'Running' + (s.native ? ' - real mouse & keyboard' : ' - in-page input') : 'LinkedIn tab ready' + (s.user ? ' - ' + s.user.name : '');
  $('btnStart').disabled = s.running; $('btnStop').disabled = !s.running; $('btnStart').title = s.running ? 'A run is in progress' : '';
  const canResume = !s.running && s.lastRun && s.lastRun.remaining > 0;
  $('btnResume').classList.toggle('hidden', !canResume); if (canResume) $('btnResume').lastChild.textContent = `Resume (${s.lastRun.remaining} left)`;
  if ($('recPending')) $('recPending').textContent = s.records ? `(${s.records} waiting for the hands to write them)` : '';
  $('stState').textContent = s.running ? 'running' : 'idle';
  $('stJob').textContent = s.job ? `${s.job.title} @ ${s.job.company}` : '-';
  $('stPage').textContent = s.phase || '-';
  $('stToday').textContent = s.today && s.today.date === new Date().toISOString().slice(0, 10) ? s.today.count : (s.today?.count ?? 0);
  $('stInput').textContent = s.native ? 'real' : (s.running ? 'in-page' : '-');
  setQueueCount(s.queue || 0);
  if (s.pending && !helpShown) { showHelp({ ...s.pending, job: s.job?.title, company: s.job?.company }); if (s.pending.hold) { stopBeep(); markHold(); } }
  if (!s.pending && helpShown) hideHelp();
}
function setQueueCount(n) { const p = $('qCount'); p.textContent = n; p.classList.toggle('hidden', !n); }

// ---------- run ----------
function fillRun() {
  const c = eff();
  $('runMax').value = c.maxJobsPerRun; $('runStuck').value = c.onStuck || 'wait'; $('runInput').value = c.input || 'real'; $('runSubmit').value = String(c.autoSubmit !== false);
}
$('btnStart').onclick = async () => {
  const opts = { max: +$('runMax').value || 5, onStuck: $('runStuck').value, input: $('runInput').value, autoSubmit: $('runSubmit').value === 'true' };
  await loadOV();
  if (!USER) return toast('No user set up yet - add one on the Users page first.', 6000);
  const r = await page('start', opts);
  const msg = r?.error ? 'Could not start: ' + r.error : (r?.data && r.data !== 'started' ? String(r.data) : 'Started as ' + USER.name + ' - ' + opts.max + ' jobs');
  toast(msg, r?.data && r.data !== 'started' ? 6000 : 2600);
  setTimeout(refreshStatus, 600);
};
$('btnStop').onclick = async () => { await page('stop'); toast('Stopping after the current step - you can Resume later'); setTimeout(refreshStatus, 1500); };
$('btnResume').onclick = async () => { const r = await page('resume'); toast(r?.error ? r.error : (r?.data === 'started' ? 'Resumed' : String(r?.data || ''))); setTimeout(refreshStatus, 800); };
$('btnExitHands').onclick = async () => {
  if (lastStatus?.running && !confirm('A run is in progress. Stop it and close the hands?')) return;
  await APP.api('/api/app', { op: 'exit' });            // the app stops the run and closes at once
  document.body.innerHTML = '<div style="padding:60px;font:16px Segoe UI,system-ui;text-align:center">Easy Apply Copilot is closed.<br><br>Start it again with the <b>Easy Apply Copilot</b> icon in the project folder (start.bat). You can close this window.</div>';
};
function searchUrl() {
  const sc = eff().search || {}, p = new URLSearchParams();
  p.set('keywords', sc.keywords || 'AI Engineer'); if (sc.location) p.set('location', sc.location); p.set('f_AL', 'true');
  if (sc.sort) p.set('sortBy', sc.sort); if (sc.posted) p.set('f_TPR', sc.posted); if (sc.workplace) p.set('f_WT', sc.workplace);
  return 'https://www.linkedin.com/jobs/search/?' + p.toString();
}
$('btnFocus').onclick = async () => {
  if (APP.state.ext.connected) { const r = await APP.bg('focusTab'); if (!r?.error) return; }
  await APP.api('/api/app', { op: 'openLinkedIn', url: searchUrl() }); toast('Opening your job search in Chrome');
};
$('btnRefreshJobs').onclick = loadJobs;
async function loadJobs() {
  const r = await page('report'); if (!r || r.error) return;
  const d = r.data;
  $('sumLine').textContent = `${d.applied}/${d.jobs} applied · ${d.questions} questions: ${d.auto} by rules, ${d.prefill} prefilled, ${d.helped} answered by you/Claude · real input ${d.native} / failed ${d.nativeFail} / in-page ${d.dom}`;
  $('jobsTable').querySelector('tbody').innerHTML = d.results.slice().reverse().map(([c, res, a, t]) => `<tr><td>${esc(c)}</td><td>${esc(res)}</td><td>${esc(a)}</td><td>${esc(t)}</td></tr>`).join('');
}

// ---------- stuck banner + sound ----------
let helpShown = null, beepTimer = null, beepUntil = 0, helpSince = 0, ac = null;
// Soft two-note chime (like a gentle notification), repeated every 3 s for up to 15 s.
function beepOnce() {
  try {
    ac = ac || new AudioContext(); const t0 = ac.currentTime;
    [[659.25, 0], [987.77, 0.18]].forEach(([f, d]) => {
      const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.06, t0 + d + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 1.1);
      o.connect(g); g.connect(ac.destination); o.start(t0 + d); o.stop(t0 + d + 1.2);
    });
  } catch (e) { }
}
function startBeep() { stopBeep(); beepUntil = Date.now() + 15000; beepOnce(); beepTimer = setInterval(() => { if (Date.now() > beepUntil) return stopBeep(); beepOnce(); }, 3000); }
function stopBeep() { clearInterval(beepTimer); beepTimer = null; }
function showHelp(h) {
  helpShown = h; helpSince = Date.now();
  $('stuck').classList.remove('hidden');
  $('stuckWhere').textContent = `${h.job || ''} @ ${h.company || ''} · ${h.kind || 'question'}${h.type ? ' · ' + h.type : ''}${h.req === false ? ' · optional' : ''}`;
  $('stuckQ').textContent = h.q || h.text || '(no question text)';
  const opts = (h.options || []).filter(o => o && !/^select an option$/i.test(o));
  $('stuckOpts').innerHTML = opts.map(o => `<button data-o="${esc(o)}">${esc(o)}</button>`).join('');
  $('stuckOpts').querySelectorAll('button').forEach(b => b.onclick = () => sendAnswer(b.dataset.o));
  const meMode = (eff().helper || 'claude') === 'me';
  $('stuckCopy').classList.toggle('hidden', meMode); $('stuckHold').classList.toggle('hidden', !meMode);
  const sims = (h.similar || []).filter(x => x && x.q);
  $('stuckSame').classList.toggle('hidden', !sims.length);
  $('stuckSameList').innerHTML = sims.map(x => `<button data-ref="${esc(x.ref)}" title="Reuses this existing answer (no new entry is added)">${esc(x.q.slice(0, 70))}<b>${esc(x.a)}</b></button>`).join('');
  $('stuckSameList').querySelectorAll('button').forEach(b => b.onclick = () => sendAnswer(b.dataset.ref));
  $('stuckInput').value = ''; $('stuckInput').focus();
  // one sound source only: the hands beep when they run (and their popup is on); the panel beeps otherwise.
  // A repeat stop in a job you're already handling is silent.
  const handsBeep = lastStatus && lastStatus.native && eff().desktopAlert !== false;
  if (!h.quiet && !h.hold && !handsBeep) startBeep();
  if (h.quiet || h.hold) markHold();
  document.title = '(!) Easy Apply Copilot';
}
function hideHelp() { helpShown = null; stopBeep(); $('stuck').classList.add('hidden'); document.title = 'Easy Apply Copilot'; }
async function sendAnswer(a) {
  if (a === undefined || a === null || a === '') return;
  stopBeep();
  const r = await page('answer', { a, by: 'you' });
  if (r?.error || r?.data === 'nothing pending') toast('Nothing is waiting any more'); else toast(a === '__SKIP__' ? 'Job saved to the queue - moving on' : /^@[QRF]:/.test(a) ? 'Mapped to the existing question - no new entry added' : 'Answer sent and saved');
  hideHelp(); setTimeout(refreshStatus, 800);
}
$('stuckSend').onclick = () => sendAnswer($('stuckInput').value.trim());
$('stuckInput').onkeydown = e => { stopBeep(); if (e.key === 'Enter') sendAnswer($('stuckInput').value.trim()); };
$('stuckSkip').onclick = () => sendAnswer('__SKIP__');
$('stuckCopy').onclick = async () => {
  const h = helpShown || {}; const opts = (h.options || []).filter(Boolean);
  const msg = `LEA is stuck (${h.kind || 'question'}) at ${h.company || ''} - ${h.job || ''}: "${h.q || ''}"${h.type ? ' [' + h.type + ']' : ''}${opts.length ? ' Options: ' + opts.join(' / ') + '.' : ''} Please read the LEA log in my LinkedIn tab, answer it and take over.`;
  try { await navigator.clipboard.writeText(msg); } catch (e) { const t = document.createElement('textarea'); t.value = msg; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
  stopBeep(); await page('hold'); markHold(); toast('Copied - paste it into the Claude side panel. The script waits until it is answered.', 4000);
};
$('stuckHold').onclick = async () => { stopBeep(); await page('hold'); markHold(); toast('On hold - take your time'); };
function markHold() { if (!helpShown) return; helpShown.hold = true; $('stuckTimer').textContent = 'on hold - waiting for you / Claude'; }
$('stuckMute').onclick = stopBeep;
document.addEventListener('pointerdown', () => { if (helpShown) stopBeep(); });
setInterval(() => {
  if (!helpShown) return;
  const s = Math.round((Date.now() - helpSince) / 1000), lim = eff().timing.helpTimeout;
  $('stuckTimer').textContent = helpShown.hold ? `on hold ${s}s - waiting for you / Claude (no time limit)` : lim > 0 ? `waiting ${s}s of ${Math.round(lim / 1000)}s` : `waiting ${s}s`;
}, 1000);

// ---------- settings ----------
function fillSettings() {
  const c = eff();
  $('setMax').value = c.maxJobsPerRun; $('setCap').value = c.dailyCap; $('setStuck').value = c.onStuck || 'wait';
  $('setHelpMin').value = (c.timing.helpTimeout || 0) / 60000; $('setGapMin').value = c.timing.betweenJobs[0] / 1000; $('setGapMax').value = c.timing.betweenJobs[1] / 1000;
  $('setInput').value = c.input || 'real'; $('setSubmit').value = String(c.autoSubmit !== false); $('setPaste').value = c.pasteOver || 90; $('setTries').value = c.maxTries || 2;
  $('setHelper').value = c.helper || 'claude'; $('setOptional').checked = c.fillOptional !== false; $('setDesktop').checked = c.desktopAlert !== false; $('setTailor').checked = c.tailorResume === true; tailorHint();
  $('setInclude').value = c.filters.include; $('setExclude').value = c.filters.exclude;
  const sc = c.search || {}; $('srchKw').value = sc.keywords || ''; $('srchLoc').value = sc.location || ''; $('srchSort').value = sc.sort || 'DD'; $('srchPosted').value = sc.posted || ''; $('srchWork').value = sc.workplace || '';
}
$('btnSaveSettings').onclick = async () => {
  try { new RegExp($('setInclude').value, 'i'); new RegExp($('setExclude').value, 'i'); } catch (e) { return toast('Title pattern is not a valid regex: ' + e.message, 4000); }
  const gmin = +$('setGapMin').value * 1000, gmax = Math.max(gmin, +$('setGapMax').value * 1000);
  const settings = { helper: $('setHelper').value, search: { keywords: $('srchKw').value.trim() || 'AI Engineer', location: $('srchLoc').value.trim(), sort: $('srchSort').value, posted: $('srchPosted').value, workplace: $('srchWork').value }, maxJobsPerRun: +$('setMax').value, dailyCap: +$('setCap').value, onStuck: $('setStuck').value, input: $('setInput').value, autoSubmit: $('setSubmit').value === 'true', pasteOver: +$('setPaste').value, maxTries: +$('setTries').value || 2, fillOptional: $('setOptional').checked, desktopAlert: $('setDesktop').checked, tailorResume: $('setTailor').checked };
  const timing = { helpTimeout: Math.round(+$('setHelpMin').value * 60000), betweenJobs: [gmin, gmax] };
  if (await saveSection('settings', settings, true) && await saveSection('timing', timing, true)) await saveSection('filters', { include: $('setInclude').value, exclude: $('setExclude').value });
  fillSettings(); fillRun();
};
$('btnOpenSearch').onclick = async () => { const r = await page('openSearch'); toast(r?.error ? r.error : 'Opening the job search in the LinkedIn tab'); };
$('btnResetSettings').onclick = async () => { await loadOV(); fillSettings(); fillRun(); toast('Unsaved changes discarded'); };
$('btnSaveSearch').onclick = () => $('btnSaveSettings').onclick();         // one save for all run settings
$('btnResetSearch').onclick = () => $('btnResetSettings').onclick();
$('titleTest').oninput = () => {
  const t = $('titleTest').value; if (!t) return $('titleTestOut').textContent = '';
  try { const inc = new RegExp($('setInclude').value, 'i').test(t), exc = new RegExp($('setExclude').value, 'i').test(t); $('titleTestOut').textContent = inc && !exc ? '✓ would apply' : exc ? '✗ skipped (excluded word)' : '✗ skipped (not matching)'; } catch (e) { $('titleTestOut').textContent = 'invalid regex'; }
};

// ---------- profile ----------
const PROF_BASIC = [['name', 'Full name'], ['first_name', 'First name'], ['last_name', 'Last name'], ['email', 'Email'], ['phone', 'Phone'], ['title', 'Current job title'], ['company', 'Current company'], ['years', 'Years of experience'], ['notice_days', 'Notice period (days)'], ['current_ctc', 'Current CTC (per year)'], ['expected_ctc', 'Expected CTC (per year)'], ['expected_monthly', 'Expected (per month)']];
const PROF_ADDR = [['address.street', 'Street'], ['address.city', 'City'], ['address.state', 'State'], ['address.postal', 'Postal code'], ['address.country', 'Country'], ['links.linkedin', 'LinkedIn URL'], ['links.github', 'GitHub URL'], ['links.portfolio', 'Portfolio URL'], ['links.x', 'X / Twitter URL']];
const PROF_LONG = [['headline', 'Headline', 2], ['summary', 'Summary / cover letter', 5], ['project', 'Recent project description', 6], ['skills', 'Skills list', 3]];
const getP = (o, k) => k.split('.').reduce((a, x) => a?.[x], o);
function fillProfile() {
  const f = eff().facts;
  $('profBasics').innerHTML = PROF_BASIC.map(([k, l]) => `<label>${l}<input data-p="${k}" value="${esc(getP(f, k))}"></label>`).join('')
    + `<label>Date of birth<input data-p="dob" type="date" value="${f.dob && f.dob.y ? f.dob.y + '-' + String(f.dob.m).padStart(2, '0') + '-' + String(f.dob.d).padStart(2, '0') : ''}"></label>`;
  $('profAddr').innerHTML = PROF_ADDR.map(([k, l]) => `<label>${l}<input data-p="${k}" value="${esc(getP(f, k))}"></label>`).join('');
  $('profLong').innerHTML = PROF_LONG.map(([k, l, r]) => `<label>${l}<textarea data-p="${k}" rows="${r}">${esc(f[k])}</textarea></label>`).join('');
}
$('btnSaveProfile').onclick = async () => {
  const f = JSON.parse(JSON.stringify(eff().facts));
  document.querySelectorAll('[data-p]').forEach(el => {
    const k = el.dataset.p, v = el.value;
    if (k === 'dob') { const [y, m, d] = v.split('-').map(Number); if (y) f.dob = { y, m, d }; return; }
    const parts = k.split('.'); if (parts.length === 2) f[parts[0]][parts[1]] = v; else f[k] = v;
  });
  await saveSection('facts', f);
};
$('btnResetProfile').onclick = async () => { await loadOV(); fillProfile(); toast('Unsaved changes discarded'); };
// answer rules (facts.policy) - shown here, edited in the step-by-step editor
function fillPolicy() {
  const box = $('profPolicy'); if (!box) return;
  const rows = (window.Users && window.Users.policyRows) ? window.Users.policyRows() : [], pol = (eff().facts && eff().facts.policy) || {};
  const show = (r, v) => { if (v === undefined || v === '') return '<span class="muted">Ask me</span>'; const o = (r.opts || []).find(x => x[1] === v); return esc(o ? o[0].replace(/ - answer (Yes|No) automatically$/, '') : v); };
  box.innerHTML = rows.map(r => `<div class="pol"><span>${esc(r.label)}</span><b>${show(r, pol[r.key])}</b></div>`).join('') || '<p class="muted">No user yet.</p>';
}
$('btnEditRules').onclick = () => { if (!USER) return toast('Add a user on the Users page first', 4000); window.Users.openStep(USER.id, window.Users.ANSWER_RULES_STEP); };

// ---------- knowledge: answers ----------
function renderKnowledge() { renderBank(); renderRules(); }
function renderBank() {
  const q = norm($('bankSearch').value), bank = eff().bank;
  const rows = Object.entries(bank).filter(([k, v]) => !q || k.includes(q) || String(v).toLowerCase().includes(q));
  $('bankTable').querySelector('tbody').innerHTML = rows.map(([k, v]) => `<tr><td><input class="bq" value="${esc(k)}"></td><td><input class="ba" value="${esc(v)}"></td><td class="ctl"><button class="small bdel">Delete</button></td></tr>`).join('');
  $('bankTable').querySelectorAll('.bdel').forEach(b => b.onclick = () => b.closest('tr').remove());
}
$('bankSearch').oninput = renderBank;
$('bankTidy').onclick = async () => {
  const a = await page('tidy'); const b = await page('tidyBank', eff().bank);
  if (a?.error || b?.error) return toast('Open the LinkedIn tab first (the merge runs inside the script)', 4000);
  const lr = a.data, br = b.data.report;
  await saveSection('bank', b.data.map); renderBank();
  const lines = [`Learned in runs: ${lr.removed.length} removed (a rule already answers them), ${lr.linked.length} linked to the original`,
    `Answers bank: ${br.removed.length} removed, ${br.linked.length} linked`, '', ...lr.removed.map(x => '- removed  ' + x), ...lr.linked.map(x => '~ linked   ' + x), ...br.removed.map(x => '- removed  ' + x), ...br.linked.map(x => '~ linked   ' + x)];
  $('tidyOut').textContent = lines.join('\n'); $('tidyOut').classList.remove('hidden');
  toast('Duplicates merged');
};
$('bankAdd').onclick = () => { const tr = document.createElement('tr'); tr.innerHTML = `<td><input class="bq" placeholder="question"></td><td><input class="ba" placeholder="answer"></td><td class="ctl"><button class="small bdel">Delete</button></td>`; tr.querySelector('.bdel').onclick = () => tr.remove(); $('bankTable').querySelector('tbody').prepend(tr); tr.querySelector('.bq').focus(); };
$('bankSave').onclick = async () => {
  const bank = { ...eff().bank };
  const visibleKeys = new Set();
  if ($('bankSearch').value) { /* only edited the filtered rows: keep the rest */ } else Object.keys(bank).forEach(k => delete bank[k]);
  $('bankTable').querySelectorAll('tbody tr').forEach(tr => { const k = norm(tr.querySelector('.bq').value), v = tr.querySelector('.ba').value; if (k) { bank[k] = v; visibleKeys.add(k); } });
  if ($('bankSearch').value) { const q = norm($('bankSearch').value); Object.keys(bank).forEach(k => { if ((k.includes(q) || String(bank[k]).toLowerCase().includes(q)) && !visibleKeys.has(k)) delete bank[k]; }); }
  await saveSection('bank', bank); renderBank();
};

// ---------- knowledge: rules ----------
function renderRules() {
  const mine = (USER && USER.concepts) || [];
  $('rulesTable').querySelector('tbody').innerHTML = mine.map(([id, rx, a]) => ruleRow(id, rx, a)).join('') || '';
  wireRules();
  const g = $('rulesGeneric'); if (g) g.querySelector('tbody').innerHTML = GENERIC.concepts.map(([id, rx, a]) => `<tr><td>${esc(id)}</td><td class="mono">${esc(rx)}</td><td>${esc(a)}</td></tr>`).join('');
}
const ruleRow = (id, rx, a) => `<tr><td class="ctl"><button class="small up">↑</button><button class="small dn">↓</button></td><td><input class="rid" value="${esc(id)}"></td><td><input class="rrx" value="${esc(rx)}"></td><td><input class="ra" value="${esc(a)}"></td><td class="ctl"><button class="small rdel">Delete</button></td></tr>`;
function wireRules() {
  const tb = $('rulesTable').querySelector('tbody');
  tb.querySelectorAll('.up').forEach(b => b.onclick = () => { const tr = b.closest('tr'); if (tr.previousElementSibling) tb.insertBefore(tr, tr.previousElementSibling); });
  tb.querySelectorAll('.dn').forEach(b => b.onclick = () => { const tr = b.closest('tr'); if (tr.nextElementSibling) tb.insertBefore(tr.nextElementSibling, tr); });
  tb.querySelectorAll('.rdel').forEach(b => b.onclick = () => b.closest('tr').remove());
}
$('ruleAdd').onclick = () => { const tb = $('rulesTable').querySelector('tbody'); tb.insertAdjacentHTML('afterbegin', ruleRow('new_rule', '', '')); wireRules(); tb.querySelector('.rrx').focus(); };
$('rulesSave').onclick = async () => {
  const out = [];
  for (const tr of $('rulesTable').querySelectorAll('tbody tr')) {
    const id = tr.querySelector('.rid').value.trim(), rx = tr.querySelector('.rrx').value, a = tr.querySelector('.ra').value;
    if (!rx) continue;
    try { new RegExp(rx, 'i'); } catch (e) { tr.querySelector('.rrx').focus(); return toast(`Rule "${id}" has an invalid pattern: ${e.message}`, 4500); }
    out.push([id || 'rule', rx, a]);
  }
  await saveSection('concepts', out);
};

// ---------- knowledge: learned ----------
async function loadLearned() {
  await loadOV();
  const live = APP.state.ext.connected ? await page('getLearned') : null; const tb = $('learnedTable').querySelector('tbody');
  const L = live && !live.error ? (live.data || {}) : { ...((USER && USER.learned) || {}) };
  const setL = async m => { if (APP.state.ext.connected) { const r = await page('setLearned', m); if (!r?.error) return; } await saveSection('learned', m, true); };
  tb.innerHTML = Object.entries(L).map(([k, v]) => `<tr data-k="${esc(k)}"><td>${esc(k)}</td><td>${esc(v)}</td><td class="ctl"><button class="small lpro">To Answers</button><button class="small ldel">Delete</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing learned yet</td></tr>';
  tb.querySelectorAll('.lpro').forEach(b => b.onclick = async () => { const k = b.closest('tr').dataset.k; const bank = { ...eff().bank, [k]: L[k] }; delete L[k]; await saveSection('bank', bank); await setL(L); loadLearned(); });
  tb.querySelectorAll('.ldel').forEach(b => b.onclick = async () => { const k = b.closest('tr').dataset.k; delete L[k]; await setL(L); loadLearned(); });
}
$('learnedReload').onclick = loadLearned;
$('learnedPromote').onclick = async () => {
  const r = APP.state.ext.connected ? await page('getLearned') : null; const L = r && !r.error ? (r.data || {}) : ((USER && USER.learned) || {});
  await saveSection('bank', { ...eff().bank, ...L });
  if (APP.state.ext.connected) { const x = await page('setLearned', {}); if (!x?.error) return loadLearned(); }
  await saveSection('learned', {}, true); loadLearned();
};

// ---------- knowledge: test ----------
function showA(a) { if (typeof a === 'string' && a.startsWith('@F:')) { const v = a.slice(3).split('.').reduce((o, k) => o?.[k], eff().facts); return `${v}  (from Profile: ${a.slice(3)})`; } return a; }
function localResolve(q) {
  const c = eff(), k = norm(q);
  if (c.bank[k] !== undefined) return { a: showA(c.bank[k]), src: 'answers (exact)' };
  for (const [id, rx, a] of c.concepts) { try { if (new RegExp(rx, 'i').test(k)) return { a: showA(a), src: 'rule: ' + id }; } catch (e) { } }
  return null;
}
$('testBtn').onclick = async () => {
  const q = $('testQ').value; const loc = localResolve(q); const r = await page('testQuestion', q);
  const live = r && !r.error ? r.data : null;
  const simTxt = live && live.similar && live.similar.length ? '\n\nclosest known questions:\n' + live.similar.map(x => `  ${Math.round(x.score * 100)}%  ${x.q}  ->  ${x.a}`).join('\n') : '';
  $('testOut').textContent = `normalized: ${norm(q)}\n\nanswer: ${loc ? loc.a : '(none - the script would ask)'}\nsource: ${loc ? loc.src : '-'}` + (live && live.src ? `\n\nrunning script says: ${live.value ?? live.a} (${live.src})` : '') + simTxt + `\n\nNote: yes/no radio questions about experience also get "Yes" from the built-in experience rule.`;
};

// ---------- knowledge: raw JSON / import / export ----------
$('rawSave').onclick = async () => { let o; try { o = JSON.parse($('rawJson').value || '{}'); } catch (e) { return toast('Invalid JSON: ' + e.message, 4500); } if (!o.facts) return toast('This is not a profile (no "facts")', 4500); await saveSection('whole', o); fillAll(); };
$('rawReset').onclick = async () => { await loadOV(); $('rawJson').value = JSON.stringify(USER || {}, null, 2); toast('Unsaved changes discarded'); };
$('rawExport').onclick = async () => {
  await loadOV(); const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), profile: USER }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'easy-apply-knowledge-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
};
$('rawImport').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const d = JSON.parse(await f.text()); const p = d.profile || d; if (!p.facts) throw new Error('no profile in this file'); await saveSection('whole', { ...USER, ...p }); fillAll(); toast('Imported into ' + (USER && USER.name)); } catch (err) { toast('Import failed: ' + err.message, 4500); }
};

// ---------- queue ----------
async function loadQueue() {
  const r = await page('getQueue'); const box = $('queueList');
  if (!r || r.error) { box.innerHTML = `<p class="muted">${esc(r?.error || 'Not connected')}</p>`; return; }
  const Q = r.data || []; setQueueCount(Q.length);
  box.innerHTML = Q.map((it, i) => `<div class="qitem" data-i="${i}"><div class="q">${esc(it.q || '(no text)')}</div>
    <div class="meta">${esc(it.title || '')} @ ${esc(it.company || '')} · ${esc(it.kind || '')}${it.type ? ' · ' + esc(it.type) : ''} · ${esc((it.t || '').slice(0, 16).replace('T', ' '))}</div>
    ${(it.options || []).filter(Boolean).length ? `<div class="opts">${it.options.filter(o => o && !/^select an option$/i.test(o)).map(o => `<button class="small qo" data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div>` : ''}
    <div class="row"><input class="qa" placeholder="Answer"><button class="primary small qsave">Save answer &amp; retry job</button><button class="ghost small qretry">Retry job only</button><button class="ghost small qdel">Remove</button></div></div>`).join('') || '<p class="muted">Queue is empty.</p>';
  box.querySelectorAll('.qitem').forEach(el => {
    const i = +el.dataset.i, it = Q[i];
    el.querySelectorAll('.qo').forEach(b => b.onclick = () => { el.querySelector('.qa').value = b.dataset.o; });
    el.querySelector('.qsave').onclick = async () => {
      const a = el.querySelector('.qa').value.trim(); if (!a) return toast('Type or pick an answer first');
      if (it.q) await saveSection('bank', { ...eff().bank, [norm(it.q)]: a });
      if (it.job) await page('unsee', it.job);
      Q.splice(i, 1); await page('setQueue', Q); loadQueue();
    };
    el.querySelector('.qretry').onclick = async () => { if (it.job) await page('unsee', it.job); Q.splice(i, 1); await page('setQueue', Q); loadQueue(); toast('Job will be tried again in the next run'); };
    el.querySelector('.qdel').onclick = async () => { Q.splice(i, 1); await page('setQueue', Q); loadQueue(); };
  });
}
$('queueReload').onclick = loadQueue;
$('queueClear').onclick = async () => { if (!confirm('Clear all saved questions?')) return; await page('setQueue', []); loadQueue(); };

// ---------- logs ----------
const KEY = new Set(['run_start', 'run_end', 'job_start', 'job_end', 'help_request', 'help_answer', 'help_skipped', 'help_skip_job', 'help_timeout', 'abandon', 'crash', 'card_skip', 'field_error', 'submit', 'submit_retry', 'popup', 'list_page', 'list_scroll', 'no_more_jobs', 'native_lost', 'handshake', 'numeric_retry', 'daily_cap', 'config_applied', 'stop_key', 'applied_dialog_left_open']);
const allLogs = [];
function fmt(e) {
  const d = { ...e }; delete d.n; delete d.t; delete d.ev;
  const bits = Object.entries(d).filter(([k, v]) => v !== undefined && v !== '' && k !== 'stack').map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`);
  return `${e.t}  ${e.ev.padEnd(14)} ${bits.join('  ')}`;
}
function logVisible(e) { const f = $('logFilter').value; return f === 'all' || (f === 'key' && KEY.has(e.ev)) || (f === 'q' && (e.ev === 'q' || e.ev.startsWith('help'))); }
function addLog(e, render = true) {
  if (allLogs.length && allLogs[allLogs.length - 1].n >= e.n) return;
  allLogs.push(e); if (allLogs.length > 3000) allLogs.splice(0, 500);
  if (!render || $('logPause').checked || !logVisible(e)) return;
  const v = $('logView'), stick = v.scrollTop + v.clientHeight >= v.scrollHeight - 30;
  const div = document.createElement('div'); div.className = 'ev-' + e.ev; div.textContent = fmt(e); v.appendChild(div);
  if (stick) v.scrollTop = v.scrollHeight;
}
function rerenderLogs() { const v = $('logView'); v.innerHTML = ''; allLogs.filter(logVisible).slice(-1500).forEach(e => { const d = document.createElement('div'); d.className = 'ev-' + e.ev; d.textContent = fmt(e); v.appendChild(d); }); v.scrollTop = v.scrollHeight; }
$('logFilter').onchange = rerenderLogs; $('logClear').onclick = () => { $('logView').innerHTML = ''; };
$('logExport').onclick = () => { const blob = new Blob([allLogs.map(fmt).join('\n')], { type: 'text/plain' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'easy-apply-log-' + new Date().toISOString().slice(0, 16).replace(':', '') + '.txt'; a.click(); };
async function loadLogs() { const r = await page('logs', 600); if (r && !r.error) { r.data.forEach(e => addLog(e, false)); rerenderLogs(); } }

// ---------- live decisions ----------
const decs = [];
function addDecision(d) {
  if (!d) return; decs.unshift(d); if (decs.length > 12) decs.length = 12;
  $('decList').innerHTML = decs.map(x => `<div class="dec ${esc(x.k)}"><span class="at">${esc(x.at)}</span><span class="k">${esc(x.k)}</span><span>${esc(x.t)}</span></div>`).join('');
}
$('btnResetTries').onclick = async () => { const r = await page('resetTries'); toast(r?.error ? r.error : 'Failed / abandoned jobs will be tried again'); };
(async () => { const r = await page('decisions'); if (r && !r.error && Array.isArray(r.data)) r.data.slice().reverse().forEach(addDecision); })();

// ---------- live events from the LinkedIn tab ----------
chrome.runtime.onMessage.addListener(msg => {
  if (msg.from === 'app') { refreshStatus(); setupCheck(); if (msg.data && msg.data.connected) { loadLogs(); loadJobs(); } return; }
  if (msg.from !== 'page') return;
  const { type, data } = msg;
  if (type === 'log') { addLog(data); if (data.ev === 'job_end' || data.ev === 'run_end') { loadJobs(); refreshStatus(); } if (data.ev === 'page') $('stPage').textContent = data.kind; if (data.ev === 'job_start') $('stJob').textContent = `${data.title} @ ${data.company}`; }
  if (type === 'help') showHelp(data);
  if (type === 'decision') addDecision(data);
  if (type === 'help_done') hideHelp();
  if (type === 'help_hold') markHold();
  if (type === 'status') refreshStatus();
  if (type === 'queue') setQueueCount(data);
  if (type === 'hands_missing') { toast(data && data.midRun ? 'The real mouse/keyboard stopped responding - waiting up to 90 s' : 'Not started: the real mouse/keyboard did not answer. Keep the LinkedIn tab in front (not minimised) and press Start again.', 7000); refreshStatus(); }
  if (type === 'ready' && !(data && data.retry)) { loadOV().then(fillAll); toast('LinkedIn tab connected (brain ' + data.version + ')'); refreshStatus(); loadLogs(); }
});

// ---------- init ----------
function fillAll() { fillRun(); fillSettings(); fillProfile(); fillPolicy(); renderKnowledge(); setupCheck(); if (window.ResumePage) window.ResumePage.load(); }
(async () => {
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  await loadOV(); fillAll();
  if (!USER) document.querySelector('#tabs button[data-tab=users]')?.click();
  await new Promise(r => setTimeout(r, 400));
  await refreshStatus(); loadJobs(); loadLogs();
  setInterval(refreshStatus, 1500);
})();

// ---------- Knowledge > Update with AI (kb/ai_update.py through the app) ----------
let AI = {}, aiTimer = null;
function aiShow() {
  $('aiPending').textContent = AI.pending === undefined ? '-' : AI.pending + (AI.pending === 1 ? ' question' : ' questions');
  $('aiBaseBox').classList.toggle('hidden', $('aiProvider').value !== 'custom');
  $('aiKey').placeholder = AI.has_key && $('aiProvider').value === AI.provider ? (AI.key_hint && AI.key_hint !== 'saved' ? 'saved key ' + AI.key_hint : 'key saved') + ' (type to replace)' : 'paste your key';
  $('aiUpdate').disabled = !!AI.running || !AI.has_key || !AI.model || !AI.pending;
  $('aiUpdate').title = !AI.has_key ? 'Check a key first' : !AI.model ? 'Choose a model' : !AI.pending ? 'No answered questions are waiting' : '';
}
async function aiLoad() {
  const r = await APP.api('/api/ai/settings'); if (!r || r.error) return toast((r && r.error) || 'The app is not running', 4000);
  AI = r; $('aiProvider').value = r.provider || ''; $('aiBase').value = r.base || '';
  if (r.model) $('aiModel').innerHTML = `<option value="${esc(r.model)}">${esc(r.model)}</option>`, $('aiModel').disabled = false;
  $('aiKeyState').textContent = r.has_key ? 'Key saved' + (r.model ? ' - model ' + r.model : ' - check it to list the models') : '';
  if (!r.python) $('aiKeyState').textContent = 'Python environment missing - run Setup (the Setup icon in the project folder) first';
  aiShow(); if (r.running) aiPoll();
}
$('aiProvider').onchange = () => { $('aiModel').innerHTML = '<option value="">Check the key first</option>'; $('aiModel').disabled = true; $('aiKeyState').textContent = ''; aiShow(); };
$('aiCheck').onclick = async () => {
  const provider = $('aiProvider').value; if (!provider) return toast('Choose the AI provider first', 3000);
  const key = $('aiKey').value.trim();
  if (!key && !(AI.has_key && AI.provider === provider)) return toast('Paste the API key first', 3000);
  $('aiCheck').disabled = true; $('aiKeyState').textContent = 'Checking the key...';
  const r = await APP.api('/api/ai/models', { provider, key, base: $('aiBase').value.trim() });
  $('aiCheck').disabled = false;
  if (!r || !r.ok) { $('aiKeyState').textContent = 'Not working: ' + ((r && r.error) || 'no answer from the app'); return; }
  AI = r.settings || AI; $('aiKey').value = '';
  const ms = r.models || [];
  $('aiModel').innerHTML = (ms.length ? '<option value="">Choose a model...</option>' : '<option value="">No models for this key</option>') +
    ms.map(m => `<option value="${esc(m.id)}"${m.id === AI.model ? ' selected' : ''}>${esc(m.name && m.name !== m.id ? m.name + '  (' + m.id + ')' : m.id)}</option>`).join('');
  $('aiModel').disabled = !ms.length;
  $('aiKeyState').textContent = `Key works - ${ms.length} model${ms.length === 1 ? '' : 's'} available`;
  aiShow();
};
$('aiModel').onchange = async () => { const r = await APP.api('/api/ai/settings', { model: $('aiModel').value }); if (r && !r.error) AI = r; aiShow(); };
function aiReport(r) {
  const o = $('aiOut'); o.classList.remove('hidden');
  if (!r || r.error || r.ok === false) { o.textContent = 'Not updated: ' + ((r && r.error) || 'no answer from the app'); return; }
  const L = [];
  if (r.summary) L.push(r.summary, '');
  const say = a => a.do === 'skip' ? 'skipped' : a.do === 'widen_rule' ? `rule "${a.rule}" now also matches: ${a.pattern}` : a.do === 'add_rule' ? `new rule "${a.rule}" -> ${a.answer}` : a.do === 'bank' ? `saved answer for ${a.user}: ${a.answer}` : a.do === 'user_rule' ? `new rule for ${a.user} "${a.rule}" -> ${a.answer}` : a.do;
  L.push(`Changed (${(r.applied || []).length}):`);
  (r.applied || []).forEach(a => L.push(`  + ${say(a)}    [${a.questions.length} question${a.questions.length === 1 ? '' : 's'}: ${a.questions[0].slice(0, 70)}${a.questions.length > 1 ? ' ...' : ''}]`));
  if ((r.rejected || []).length) { L.push('', `Refused (${r.rejected.length}) - these questions stay in the file:`); r.rejected.forEach(a => L.push(`  - ${a.do}: ${a.error}    [${a.questions[0].slice(0, 60)}]`)); }
  const miss = (r.answers_now || []).filter(x => x.now === null && !/^@SKIP$/.test(x.was));
  if ((r.answers_now || []).length) L.push('', `Now answered by the knowledge bank: ${(r.answers_now.length - miss.length)} of ${r.answers_now.length} handled questions` + (miss.length ? ' (the rest were skipped as one-off or already learned)' : ''));
  L.push('', `Questions left in the file: ${r.left ?? '-'}` + (r.backup ? `   Backup: ${r.backup}` : ''));
  if ((r.applied || []).some(a => a.do !== 'skip')) L.push('', 'Reload the extension (chrome://extensions) and the LinkedIn tab so the new rules are used.');
  o.textContent = L.join('\n');
}
async function aiPoll() {
  clearTimeout(aiTimer);
  const r = await APP.api('/api/ai/status'); if (!r || r.error) { $('aiRun').textContent = ''; return; }
  if (r.running) {
    AI.running = true; aiShow();
    $('aiRun').textContent = (r.progress.slice(-1)[0] || 'Starting...') + ` (${r.seconds}s)`;
    aiTimer = setTimeout(aiPoll, 1500); return;
  }
  AI.running = false; $('aiRun').textContent = '';
  if (r.result) { aiReport(r.result); if (r.result.ok) { toast('Knowledge bank updated', 3500); await loadOV(); } }
  aiLoad();
}
$('aiUpdate').onclick = async () => {
  if (!confirm(`Send ${AI.pending} answered question(s) to ${$('aiProvider').selectedOptions[0].textContent} (${AI.model}) and apply its changes to the knowledge bank?`)) return;
  const r = await APP.api('/api/ai/update', {}); if (!r || r.error) return toast((r && r.error) || 'Not started', 4500);
  $('aiOut').classList.add('hidden'); AI.running = true; aiShow(); aiPoll();
};
$('aiCopy').onclick = async () => {
  const r = await APP.api('/api/ai/prompt'); if (!r || !r.ok) return toast('No prompt: ' + ((r && r.error) || 'no answer'), 4500);
  if (!r.entries) return toast('No answered questions are waiting - nothing to copy', 3500);
  try { await navigator.clipboard.writeText(r.prompt); }
  catch (e) { const t = document.createElement('textarea'); t.value = r.prompt; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
  $('aiPasteBox').open = true;
  toast(`Prompt copied (${r.entries} question${r.entries === 1 ? '' : 's'}). Paste it into any AI chat, then paste the reply below.`, 6000);
};
$('aiApply').onclick = async () => {
  const reply = $('aiReply').value.trim(); if (!reply) return toast('Paste the AI reply first', 3000);
  $('aiApply').disabled = true;
  const r = await APP.api('/api/ai/apply', { reply });
  $('aiApply').disabled = false; aiReport(r);
  if (r && r.ok) { $('aiReply').value = ''; toast('Knowledge bank updated', 3500); await loadOV(); aiLoad(); }
};
