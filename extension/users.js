// Easy Apply Copilot - Users page: list, add, edit, pick who applies, delete.
// Each user is one file: extension/profiles/<id>.json (written by the app).
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const get = (o, path) => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
  const set = (o, path, v) => { const ks = path.split('.'); let c = o; ks.slice(0, -1).forEach(k => { if (typeof c[k] !== 'object' || c[k] === null) c[k] = {}; c = c[k]; }); c[ks[ks.length - 1]] = v; };

  const YN = [['Yes', 'Yes'], ['No', 'No']], NY = [['No', 'No'], ['Yes', 'Yes']];
  const ASK_YES = [['Yes - answer Yes automatically', 'Yes'], ['No - answer No automatically', 'No'], ['Ask me each time', '']];
  const ASK_NO = [['No - answer No automatically', 'No'], ['Yes - answer Yes automatically', 'Yes'], ['Ask me each time', '']];
  const STEPS = [
    ['About you', 'Your name and contact details, exactly as you want them on applications.'],
    ['Address', 'Used for address questions on application forms.'],
    ['Work and pay', 'Your current job, experience and salary. Salaries are yearly, in rupees, without commas.'],
    ['Links', 'Leave a link empty if you do not have it.'],
    ['Written answers', 'Reused for summary, cover letter, project and skills questions.'],
    ['Answer rules', 'How to answer the questions that come up again and again. "Ask me" means the run stops and asks you.'],
    ['Job search', 'Which jobs to look for and how runs behave.'],
    ['Resume', 'Optional: upload your resume as a LaTeX (.tex) file and the app builds a copy tailored to each job before it applies.'],
  ];
  const RESUME_STEP = 7;
  // [step, key, label, kind, options, generic (Same-as box starts ticked), hint, required]
  const Q = [
    [0, 'facts.first_name', 'First name', 'text', null, 0, '', 1],
    [0, 'facts.last_name', 'Last name', 'text', null, 0, '', 1],
    [0, 'facts.email', 'Email', 'text', null, 0, 'The email on your LinkedIn account', 1],
    [0, 'facts.phone', 'Mobile number', 'text', null, 0, '10 digits, no +91', 1],
    [0, 'facts.gender', 'Gender', 'choice', [['Male', 'Male'], ['Female', 'Female'], ['Prefer not to say', '@DECLINE']], 0],
    [0, 'facts.salutation', 'Title', 'choice', [['Mr.', 'Mr.'], ['Ms.', 'Ms.'], ['Mrs.', 'Mrs.'], ['Dr.', 'Dr.']], 0],
    [0, 'facts.dob', 'Date of birth', 'date', null, 0],
    [1, 'facts.address.street', 'Street address'],
    [1, 'facts.address.city', 'City'],
    [1, 'facts.address.state', 'State'],
    [1, 'facts.address.postal', 'PIN code'],
    [1, 'facts.address.country', 'Country', 'text', null, 1],
    [2, 'facts.title', 'Current job title', 'text', null, 0, 'As on your resume'],
    [2, 'facts.company', 'Current company'],
    [2, 'facts.employed', 'Currently employed?', 'choice', YN, 0],
    [2, 'facts.years', 'Years of experience to give', 'number', null, 0, 'Used for every "how many years of experience with X" question'],
    [2, 'facts.notice_days', 'Notice period (days)', 'number', null, 0, '0 if you can join immediately'],
    [2, 'facts.current_ctc', 'Current CTC per year', 'number', null, 0, 'e.g. 480000'],
    [2, 'facts.expected_ctc', 'Expected CTC per year', 'number', null, 0, 'e.g. 900000'],
    [2, 'facts.expected_monthly', 'Expected per month', 'number', null, 0, 'Leave empty to use yearly / 12'],
    [2, 'facts.bachelors', "Completed a bachelor's degree?", 'choice', YN, 1],
    [2, 'facts.masters', "Completed a master's degree?", 'choice', NY, 1],
    [2, 'facts.publications', 'Published research papers?', 'choice', NY, 1],
    [3, 'facts.links.linkedin', 'LinkedIn profile URL'],
    [3, 'facts.links.github', 'GitHub URL'],
    [3, 'facts.links.portfolio', 'Portfolio / website URL'],
    [3, 'facts.links.x', 'X (Twitter) URL'],
    [4, 'facts.headline', 'Headline', 'multi2', null, 0, 'One line, e.g. "Data Analyst | SQL, Python, Power BI"'],
    [4, 'facts.summary', 'Summary / cover letter', 'multi', null, 0, '3-5 sentences about you and your best results'],
    [4, 'facts.project', 'A recent project', 'multi', null, 0, 'What it was, your role, the challenge, the result'],
    [4, 'facts.skills', 'Skills list', 'multi', null, 0, 'Comma separated'],
    [5, 'facts.policy.experience', '"Do you have experience with X?" questions', 'choice', ASK_YES, 1],
    [5, 'facts.policy.willing', '"Are you comfortable / willing to ...?" questions', 'choice', ASK_YES, 1],
    [5, 'facts.policy.self_rating', 'Self-rating on a 1-10 scale', 'choice', [['10', '10'], ['9', '9'], ['8', '8'], ['7', '7'], ['Ask me each time', '']], 1],
    [5, 'facts.policy.level', 'Skill level dropdowns (Beginner ... Expert)', 'choice', [['Pick the highest level', '@HIGHEST'], ['Ask me each time', '']], 1],
    [5, 'facts.policy.serving_notice', 'Are you serving your notice period now?', 'choice', ASK_NO, 1],
    [5, 'facts.policy.join_within', '"Can you join within N days/weeks?"', 'choice', ASK_YES, 1],
    [5, 'facts.policy.start_now', '"Can you start immediately?"', 'choice', ASK_NO, 1],
    [5, 'facts.policy.relocate', 'Relocate / commute / work on-site or hybrid?', 'choice', ASK_YES, 1],
    [5, 'facts.policy.authorized', 'Legally allowed to work in India?', 'choice', ASK_YES, 1],
    [5, 'facts.policy.sponsorship', 'Need visa sponsorship?', 'choice', ASK_NO, 1],
    [5, 'facts.policy.passport', 'Have a valid passport?', 'choice', ASK_YES, 1],
    [5, 'facts.policy.english', 'English level', 'choice', [['Professional / fluent', 'Professional|Fluent|Advanced'], ['Native or bilingual', 'Native|Bilingual|Fluent|Professional'], ['Intermediate', 'Intermediate|Conversational|Limited'], ['Ask me each time', '']], 1],
    [5, 'facts.policy.background', 'OK with background check / drug test?', 'choice', ASK_YES, 1],
    [5, 'facts.policy.awkward', 'Criminal record, health leave, ex-employee, relative at company, side business', 'choice', ASK_NO, 1],
    [5, 'facts.policy.diversity', 'Disability, caste, religion, veteran questions', 'choice', [['Prefer not to say', '@DECLINE'], ['Ask me each time', '']], 1],
    [5, 'facts.policy.hear', '"How did you hear about us?"', 'text', null, 1],
    [6, 'settings.search.keywords', 'Job search keywords', 'text', null, 0, 'e.g. Data Analyst', 1],
    [6, 'settings.search.location', 'Location', 'text', null, 1, 'e.g. India, Bengaluru'],
    [6, 'settings.search.posted', 'Date posted', 'choice', [['Any time', ''], ['Past 24 hours', 'r86400'], ['Past week', 'r604800'], ['Past month', 'r2592000']], 1],
    [6, 'settings.search.workplace', 'Workplace', 'choice', [['Any', ''], ['On-site', '1'], ['Remote', '2'], ['Hybrid', '3'], ['Remote or hybrid', '2,3']], 1],
    [6, 'filters.include', 'Apply only if the title has one of', 'text', null, 0, 'Comma separated words, e.g. data analyst, analytics, power bi (empty = AI roles)'],
    [6, 'filters.exclude', 'Never apply if the title has', 'text', null, 1, 'Comma separated, e.g. manager, director, intern'],
    [6, 'settings.maxJobsPerRun', 'Jobs per run', 'number', null, 1],
    [6, 'settings.dailyCap', 'Most applications per day', 'number', null, 1],
    [6, 'settings.helper', 'When a question is new', 'choice', [['Ask Claude (copy a message for Claude)', 'claude'], ['I answer it myself in this control panel', 'me']], 1],
    [7, 'settings.tailorResume', 'Custom resume for every job', 'choice', [['Yes - build one per job from my .tex resume', 'true'], ['No - always send my usual LinkedIn resume', 'false']], 0, 'Needs your .tex below. Without it the usual resume is sent.'],
  ].map(([step, key, label, kind = 'text', opts = null, generic = 0, hint = '', req = 0]) => ({ step, key, label, kind, opts, generic: !!generic, hint, req: !!req }));
  const DEFAULTS = {
    'facts.address.country': 'India', 'facts.employed': 'Yes', 'facts.bachelors': 'Yes', 'facts.masters': 'No', 'facts.publications': 'No',
    'facts.policy.experience': 'Yes', 'facts.policy.willing': 'Yes', 'facts.policy.self_rating': '9', 'facts.policy.level': '@HIGHEST',
    'facts.policy.serving_notice': 'No', 'facts.policy.join_within': 'Yes', 'facts.policy.start_now': 'No', 'facts.policy.relocate': 'Yes',
    'facts.policy.authorized': 'Yes', 'facts.policy.sponsorship': 'No', 'facts.policy.passport': 'Yes', 'facts.policy.english': 'Professional|Fluent|Advanced',
    'facts.policy.background': 'Yes', 'facts.policy.awkward': 'No', 'facts.policy.diversity': '@DECLINE', 'facts.policy.hear': 'LinkedIn',
    'settings.search.location': 'India', 'settings.search.posted': '', 'settings.search.workplace': '',
    'filters.exclude': 'manager, director, head of, principal, architect, vp, vice president, intern, internship, lead\\b, chief',
    'settings.maxJobsPerRun': '20', 'settings.dailyCap': '40', 'settings.helper': 'claude', 'settings.tailorResume': 'true',
  };
  // title filters are stored as \b(a|b|c)\b and shown as "a, b, c"
  const wordsFromRegex = rx => { const m = /^\\b\((.*)\)\\b$/.exec(String(rx || '')); return m ? m[1].split('|').join(', ') : String(rx || ''); };
  const regexFromWords = w => { const parts = String(w || '').split(',').map(x => x.trim()).filter(Boolean); return parts.length ? '\\b(' + parts.join('|') + ')\\b' : ''; };

  function fieldValue(p, q) {
    if (!p) return DEFAULTS[q.key] ?? '';
    const v = get(p, q.key);
    if (q.key.startsWith('filters.')) return v === undefined ? (DEFAULTS[q.key] ?? '') : wordsFromRegex(v);
    if (q.kind === 'date') return v && v.y ? `${v.y}-${String(v.m).padStart(2, '0')}-${String(v.d).padStart(2, '0')}` : '';
    if (v === undefined || v === null) return DEFAULTS[q.key] ?? '';
    return String(v);
  }

  let users = [], active = null;
  async function load() {
    const r = await APP.api('/api/users');
    const tb = $('usersTable').querySelector('tbody');
    if (!r || r.error) { tb.innerHTML = `<tr><td colspan="7" class="muted">${esc((r && r.error) || 'Not connected')}</td></tr>`; return; }
    users = r.users || []; active = r.active;
    tb.innerHTML = users.map(u => `<tr data-id="${esc(u.id)}" class="${u.id === active ? 'is-active' : ''}">
      <td class="act">${u.id === active ? '<span class="pill-active">Active</span>' : ''}</td>
      <td>${esc(u.name)}</td><td>${esc(get(u, 'facts.email'))}</td><td>${esc(get(u, 'settings.search.keywords'))}</td><td>${esc(get(u, 'settings.search.location'))}</td>
      <td>${esc(String(u.created || '').split('T')[0])}</td>
      <td class="ctl">${u.id === active ? '' : '<button class="small uUse">Apply as this user</button>'}<button class="small uEdit">Edit</button><button class="small uDel">Delete</button></td></tr>`).join('')
      || '<tr><td colspan="7" class="muted">No users yet - click "+ New user" to set up the first one.</td></tr>';
    tb.querySelectorAll('tr[data-id]').forEach(tr => {
      const u = users.find(x => x.id === tr.dataset.id);
      tr.querySelector('.uEdit').onclick = () => openWizard(u);
      tr.ondblclick = e => { if (e.target.tagName !== 'BUTTON') openWizard(u); };
      tr.querySelector('.uDel').onclick = async () => {
        if (!confirm(`Delete ${u.name} and all of their saved answers?\n\nThis cannot be undone.`)) return;
        const x = await APP.api('/api/users/delete', { id: u.id }); if (x && x.error) return toast(x.error, 4500);
        toast(u.name + ' deleted'); await afterChange();
      };
      const use = tr.querySelector('.uUse');
      if (use) use.onclick = async () => {
        const x = await APP.api('/api/users/activate', { id: u.id }); if (x && x.error) return toast(x.error, 4500);
        toast(`Now applying as ${u.name}. Make sure Chrome is signed in to their LinkedIn account, then reload the LinkedIn tab.`, 6500); await afterChange();
      };
    });
  }
  async function afterChange() { await load(); await loadOV(); fillAll(); }
  $('uNew').onclick = () => openWizard(null);

  // ---------- wizard ----------
  let W = null;
  function openWizard(editing, opts = {}) {
    const others = users.filter(u => !editing || u.id !== editing.id);
    W = { editing, others, step: opts.step || 0, src: others[0] || null, same: {} };
    $('wizSrc').innerHTML = others.map((u, i) => `<option value="${i}">${esc(u.name)}</option>`).join('');
    $('wizSrcBox').classList.toggle('hidden', !others.length);
    $('wizSrc').onchange = () => { collect(); W.src = others[+$('wizSrc').value]; render(); };
    W.vals = {}; Q.forEach(q => { W.vals[q.key] = fieldValue(editing, q); if (!editing && others.length && q.generic) { W.same[q.key] = true; } });
    if (opts.tailor) W.vals['settings.tailorResume'] = 'true';             // opened from "Set it up": they want it on
    W.copyBank = !editing;
    $('wizSteps').innerHTML = STEPS.map(([t], i) => `<button data-i="${i}"><span class="n">${i + 1}.</span>${esc(t)}</button>`).join('');
    $('wizSteps').querySelectorAll('button').forEach(b => b.onclick = () => { collect(); W.step = +b.dataset.i; render(); });
    $('wiz').classList.remove('hidden');
    render();
    APP.api('/api/resume/status?user=' + encodeURIComponent(editing ? editing.id : '')).then(r => { if (W && W.editing === editing) { W.rs = r; if (W.step === RESUME_STEP) { collect(); render(); } } });
  }
  function resumeBlock() {
    const r = W.rs || {}, m = r.marks;
    const line = (ok, text) => `<li class="${ok ? 'ok' : 'no'}">${ok ? '&#10003;' : '&#10007;'} ${text}</li>`;
    let now;
    if (W.tex) now = `New file picked: <b>${esc(W.texName)}</b> - it is read when you click Save user.`;
    else if (r.has_base && m && m.ok) now = `Saved resume: ${(m.skills_rows || []).length} skill rows (${esc((m.skills_rows || []).map(x => x.label).join(', '))}), ${m.bullets || 0} bullets${m.summary ? ', summary' : ''}.` + (r.has_library ? ' Has a wording library.' : '');
    else if (r.has_base) now = 'A resume is saved for this user.';
    else now = 'No resume uploaded yet.';
    const warn = !W.tex && m && m.warnings && m.warnings.length ? `<ul class="rs-warn">${m.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : '';
    return `<div class="wiz-resume">
      <label class="l" for="wizTex">Your resume (.tex)</label>
      <input type="file" id="wizTex" accept=".tex">
      <div class="rs-now">${now}</div>${warn}
      <div class="hint">Works with Jake's resume template and similar ones: a <i>Skills</i> section with rows like <code>\\textbf{Languages:} Python, SQL</code> and bullets written with <code>\\resumeItem{...}</code>. In Overleaf, open your main .tex file and use its download button. Only the skills (and the summary and bullets, if you add a wording library) change; everything else stays as you wrote it.</div>
      <ul class="rs-check">
        ${line(r.python, r.python ? 'Python environment ready' : 'Python environment missing - run <b>Setup</b> (the Setup icon in the project folder)')}
        ${line(!!r.pdflatex, r.pdflatex ? 'LaTeX (pdflatex) found' : 'LaTeX not installed - run <b>Setup</b> (it installs MiKTeX)')}
      </ul>
    </div>`;
  }
  function close() { $('wiz').classList.add('hidden'); W = null; }
  function valueFor(q) { return W.same[q.key] && W.src ? fieldValue(W.src, q) : W.vals[q.key]; }
  function control(q, v, disabled) {
    const id = 'wf_' + q.key.replace(/\W/g, '_'), dis = disabled ? ' disabled' : '';
    if (q.kind === 'choice') {
      const has = q.opts.some(o => o[1] === v);
      return `<select id="${id}"${dis}>${has || v ? '' : '<option value="" selected>Choose...</option>'}${q.opts.map(o => `<option value="${esc(o[1])}"${o[1] === v ? ' selected' : ''}>${esc(o[0])}</option>`).join('')}</select>`;
    }
    if (q.kind === 'multi' || q.kind === 'multi2') return `<textarea id="${id}" rows="${q.kind === 'multi2' ? 2 : 4}"${dis}>${esc(v)}</textarea>`;
    if (q.kind === 'date') return `<input id="${id}" type="date" value="${esc(v)}"${dis}>`;
    return `<input id="${id}" ${q.kind === 'number' ? 'inputmode="numeric"' : ''} value="${esc(v)}"${dis}>`;
  }
  function render() {
    const [title, text] = STEPS[W.step];
    $('wizTitle').textContent = (W.editing ? 'Edit ' + W.editing.name + ' - ' : 'New user - ') + title; $('wizText').textContent = text;
    $('wizSteps').querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === W.step));
    const srcName = W.src ? W.src.name : '';
    $('wizBody').innerHTML = Q.filter(q => q.step === W.step).map(q => {
      const same = !!(W.same[q.key] && W.src);
      return `<div class="wq" data-k="${esc(q.key)}"><label class="l" for="wf_${q.key.replace(/\W/g, '_')}">${esc(q.label)}${q.req ? ' <span class="req">*</span>' : ''}</label>
        ${control(q, valueFor(q), same)}
        ${W.src ? `<label class="same"><input type="checkbox" class="sameBox"${same ? ' checked' : ''}> Same as ${esc(srcName)}</label>` : '<span></span>'}
        ${q.hint ? `<div class="hint">${esc(q.hint)}</div>` : ''}</div>`;
    }).join('') + (W.step === RESUME_STEP ? resumeBlock() : '') + (W.step === STEPS.length - 1 && W.src ? `<label class="wiz-copy"><input type="checkbox" id="wizCopyBank"${W.copyBank ? ' checked' : ''}> Also copy ${esc(srcName)}'s general saved answers (Yes/No answers and ones that point to profile fields - never their personal text).</label>` : '');
    $('wizBody').querySelectorAll('.wq').forEach(el => {
      const q = Q.find(x => x.key === el.dataset.k), box = el.querySelector('.sameBox');
      if (box) box.onchange = () => { collect(); W.same[q.key] = box.checked; render(); };
    });
    const cb = $('wizCopyBank'); if (cb) cb.onchange = () => { W.copyBank = cb.checked; };
    const rf = $('wizTex');
    if (rf) rf.onchange = () => {
      const f = rf.files && rf.files[0]; if (!f) return;
      if (!/\.tex$/i.test(f.name)) { toast('Pick the .tex file of your resume (not the PDF)', 4500); rf.value = ''; return; }
      const fr = new FileReader();
      fr.onload = () => {
        const t = String(fr.result || '');
        if (!/\\begin\{document\}/.test(t)) { toast('That file has no \\begin{document} - pick the main .tex of your resume', 5000); return; }
        W.tex = t; W.texName = f.name; collect(); render();
      };
      fr.readAsText(f);
    };
    $('wizBack').disabled = W.step === 0;
    $('wizNext').classList.toggle('hidden', W.step === STEPS.length - 1);
    $('wizSave').classList.toggle('hidden', !(W.step === STEPS.length - 1 || W.editing));
    $('wizBody').scrollTop = 0;
  }
  function collect() {
    if (!W) return;
    $('wizBody').querySelectorAll('.wq').forEach(el => {
      const k = el.dataset.k, c = el.querySelector('input:not(.sameBox), select, textarea');
      if (c && !W.same[k]) W.vals[k] = c.value.trim();
    });
  }
  $('wizCancel').onclick = close;
  $('wiz').onclick = e => { if (e.target === $('wiz') && confirm('Close without saving?')) close(); };
  $('wizBack').onclick = () => { collect(); if (W.step > 0) { W.step--; render(); } };
  $('wizNext').onclick = () => { collect(); if (W.step < STEPS.length - 1) { W.step++; render(); } };
  $('wizSave').onclick = async () => {
    collect();
    const vals = {}; Q.forEach(q => { vals[q.key] = String(valueFor(q) ?? '').trim(); });
    const bad = q => { W.step = q.step; render(); const el = $('wizBody').querySelector(`.wq[data-k="${q.key}"]`); if (el) { el.classList.add('bad'); el.querySelector('input,select,textarea')?.focus(); } };
    for (const q of Q) if (q.req && !vals[q.key]) { bad(q); return toast('Please fill in: ' + q.label, 4000); }
    for (const q of Q) if (q.kind === 'number' && vals[q.key] && !/^\d+(\.\d+)?$/.test(vals[q.key])) { bad(q); return toast(q.label + ': numbers only, no commas', 4000); }
    for (const k of ['filters.include', 'filters.exclude']) { try { new RegExp(regexFromWords(vals[k]), 'i'); } catch (e) { bad(Q.find(q => q.key === k)); return toast('Not a valid word list: ' + e.message, 4500); } }
    // build the profile: start from the user being edited so their answers, rules and learned answers stay
    const p = W.editing ? JSON.parse(JSON.stringify(W.editing)) : { bank: {}, concepts: [] };
    for (const q of Q) {
      let v = vals[q.key];
      if (q.key.startsWith('filters.')) { v = regexFromWords(v); if (!v && q.key === 'filters.include') { if (p.filters) delete p.filters.include; continue; } }
      else if (q.kind === 'date') { const [y, m, d] = v ? v.split('-').map(Number) : [0, 0, 0]; v = { y, m, d }; }
      else if (q.key === 'settings.maxJobsPerRun' || q.key === 'settings.dailyCap') v = parseInt(v || '20', 10);
      else if (q.key === 'settings.tailorResume') v = v !== 'false' && (!!W.tex || !!(W.rs && W.rs.has_base));   // on only with a resume
      set(p, q.key, v);
    }
    if (!get(p, 'facts.expected_monthly') && get(p, 'facts.expected_ctc')) set(p, 'facts.expected_monthly', String(Math.round(+get(p, 'facts.expected_ctc') / 12)));
    set(p, 'settings.search.sort', 'DD');
    set(p, 'settings.resumeOfferSeen', true);                                // they have seen the Resume step
    const wantedTailor = String(valueFor(Q.find(q => q.key === 'settings.tailorResume')) ?? '') !== 'false';
    set(p, 'facts.name', `${get(p, 'facts.first_name')} ${get(p, 'facts.last_name')}`.trim());
    if (!W.editing && W.copyBank && W.src && W.src.bank) {
      for (const [k, a] of Object.entries(W.src.bank)) if ((/^@/.test(String(a)) || /^(Yes|No)$/.test(String(a))) && p.bank[k] === undefined) p.bank[k] = a;
    }
    const r = await APP.api('/api/users/save', { id: W.editing ? W.editing.id : null, profile: p });
    if (!r || r.error) return toast('Not saved: ' + ((r && r.error) || 'no answer'), 5000);
    const wasNew = !W.editing, name = p.facts.name, tex = W.tex; close();
    const offNote = wantedTailor && !p.settings.tailorResume ? ' - custom resume stays off until you upload your resume .tex on the Resume page' : '';
    if (tex) {
      toast('Reading your resume and test-building it (up to a minute)...', 60000);
      const x = await APP.api('/api/resume/base', { id: r.id, tex });
      if (!x || x.error || !x.ok) {
        if (p.settings.tailorResume) { p.settings.tailorResume = false; await APP.api('/api/users/save', { id: r.id, profile: p }); }   // nothing to build from
        alert('The user was saved, but the resume could not be used, so custom resume stays off:\n\n' + ((x && x.error) || 'no answer from the app') + '\n\nFix the .tex and upload it again on the Resume page.');
      }
      else {
        const msg = `Resume saved: ${(x.skills_rows || []).length} skill rows, ${x.bullets || 0} bullets${x.summary ? ', summary' : ''}.`;
        if (x.warnings && x.warnings.length) alert(msg + '\n\nNotes:\n- ' + x.warnings.join('\n- ')); else toast(msg, 5000);
      }
    }
    await afterChange(); if (window.ResumePage) window.ResumePage.load();
    if (wasNew && active !== r.id && confirm(`${name} was added. Apply as ${name} now?`)) { await APP.api('/api/users/activate', { id: r.id }); await afterChange(); }
    toast((wasNew ? name + ' added' : 'Saved') + offNote, offNote ? 7000 : 2600);
  };

  // straight to the Resume step for one user (the "Set it up" card)
  async function openResume(id) {
    if (!users.length) await load();
    const u = users.find(x => x.id === id); if (!u) return toast('User not found: ' + id, 4000);
    openWizard(u, { step: RESUME_STEP, tailor: true });
  }
  // straight to one step of the wizard (Profile > Answer rules)
  async function openStep(id, step) {
    if (!users.length) await load();
    const u = users.find(x => x.id === id); if (!u) return toast('User not found: ' + id, 4000);
    openWizard(u, { step });
  }
  // the answer-rule questions with their labels and choices (shown read-only on the Profile page)
  const policyRows = () => Q.filter(q => q.step === 5 && q.key.startsWith('facts.policy.')).map(q => ({ key: q.key.slice('facts.policy.'.length), label: q.label, opts: q.opts }));
  window.Users = { load, openResume, openStep, policyRows, ANSWER_RULES_STEP: 5 };
  load();
})();
