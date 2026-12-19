// Easy Apply Copilot - control panel: the Resume page
// One place to set up and control the custom resume: upload or replace the LaTeX (.tex) resume, download the
// current one to edit it, turn "custom resume for every job" on or off, see the checks and the resumes built.
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let ST = null, busy = false;
  const user = () => (typeof USER !== 'undefined' && USER) ? USER : null;

  async function status() {
    const u = user(); if (!u) return null;
    const r = await APP.api('/api/resume/status?user=' + encodeURIComponent(u.id));
    return r && !r.error ? r : null;
  }

  function render() {
    const u = user(), r = ST || {}, m = r.marks, on = !!(u && u.settings && u.settings.tailorResume === true);
    $('setTailor').checked = on;
    const state = !u ? ['No user yet', 'bad'] : !r.has_base ? ['Not set up', 'warn'] : on ? (r.pdflatex ? ['On', 'ok'] : ['On - LaTeX missing', 'bad']) : ['Off', 'muted'];
    $('rsState').textContent = state[0]; $('rsState').className = 'pill ' + state[1];
    $('rsBadge').classList.toggle('hidden', !u || !!r.has_base);
    $('tailorHint').textContent = !u ? '' : !r.has_base ? '- upload your resume .tex first' : !r.pdflatex ? '- LaTeX not installed: run Setup' : '';
    let now;
    if (!u) now = 'Add a user on the Users page first.';
    else if (r.has_base && m && m.ok) now = `<b>Saved.</b> ${(m.skills_rows || []).length} skill rows (${esc((m.skills_rows || []).map(x => x.label).join(', '))}), ${m.bullets || 0} bullets${m.summary ? ', a summary' : ''}.` + (r.has_library ? ' Has a wording library.' : '');
    else if (r.has_base) now = '<b>Saved.</b> A resume is set up for this user.';
    else now = 'No resume uploaded yet. Upload the main .tex file of your resume to start.';
    $('rsNow').innerHTML = now;
    $('rsUploadText').textContent = r.has_base ? 'Replace .tex' : 'Upload .tex';
    $('rsDownload').disabled = !r.has_base;
    const w = m && m.warnings || [];
    $('rsWarn').innerHTML = w.map(x => `<li>${esc(x)}</li>`).join(''); $('rsWarn').classList.toggle('hidden', !w.length);
    const line = (ok, text) => `<li class="${ok ? 'ok' : 'no'}">${ok ? '&#10003;' : '&#10007;'} ${text}</li>`;
    $('rsChecks').innerHTML = !u ? '' : [
      line(!!r.has_base, r.has_base ? 'Resume .tex uploaded' : 'Resume .tex not uploaded yet'),
      line(!!r.python, r.python ? 'Python environment ready' : 'Python environment missing - run <b>Setup</b> (the Setup icon in the project folder)'),
      line(!!r.pdflatex, r.pdflatex ? 'LaTeX (pdflatex) found' : 'LaTeX not installed - run <b>Setup</b> (it installs MiKTeX)'),
      line(on, on ? 'Custom resume is on' : 'Custom resume is off - your usual LinkedIn resume is sent'),
    ].join('');
  }

  async function recent() {
    const u = user(), tb = $('rsTable').querySelector('tbody');
    if (!u) { tb.innerHTML = ''; return; }
    const r = await APP.api('/api/resume/recent?user=' + encodeURIComponent(u.id));
    const items = (r && r.items) || [];
    tb.innerHTML = items.length ? items.map(x => `<tr>
        <td>${esc(x.company || '-')}</td><td>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title || x.job_id)}</a>` : esc(x.title || x.job_id)}</td>
        <td class="nowrap">${esc(x.made_at)}</td>
        <td class="nowrap">${x.before != null ? Math.round(x.before) + '% &rarr; ' + Math.round(x.after) + '%' : '-'}</td>
        <td class="small">${esc((x.added || []).join(', ')) || '-'}</td>
        <td class="ctl">${x.has_pdf ? `<button class="btn ghost sm rsPdf" data-job="${esc(x.job_id)}">Open PDF</button>` : ''}</td></tr>`).join('')
      : '<tr><td colspan="6" class="muted">None yet - they appear here after a run with custom resume on.</td></tr>';
    tb.querySelectorAll('.rsPdf').forEach(b => b.onclick = () => openPdf(b.dataset.job));
  }

  async function openPdf(job) {
    const u = user(); if (!u) return;
    const w = window.open('', '_blank');
    const r = await APP.api('/api/resume/pdf?user=' + encodeURIComponent(u.id) + '&job=' + encodeURIComponent(job));
    if (!r || !r.ok) { if (w) w.close(); return toast((r && r.error) || 'Could not open the PDF', 4000); }
    const bin = atob(r.b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([a], { type: 'application/pdf' }));
    if (w) w.location = url; else window.open(url, '_blank');
  }

  async function load() {
    ST = await status(); render(); recent();
  }

  // upload / replace
  $('rsFile').onchange = async () => {
    const f = $('rsFile').files[0]; $('rsFile').value = '';
    const u = user(); if (!f) return; if (!u) return toast('Add a user on the Users page first', 4000);
    if (!/\.tex$/i.test(f.name)) return toast('Pick the .tex file of your resume (not the PDF)', 4500);
    const tex = await f.text();
    if (!/\\begin\{document\}/.test(tex)) return toast('That file has no \\begin{document} - pick the main .tex of your resume', 5000);
    if (busy) return; busy = true;
    $('rsNow').innerHTML = `Reading <b>${esc(f.name)}</b> and test-building it (up to a minute)...`;
    toast('Reading your resume and test-building it (up to a minute)...', 60000);
    const x = await APP.api('/api/resume/base', { id: u.id, tex });
    busy = false;
    if (!x || x.error || !x.ok) {
      await load();
      return alert('The resume could not be used:\n\n' + ((x && x.error) || 'no answer from the app') + '\n\nYour previous resume (if any) is still in use. Fix the .tex and upload it again.');
    }
    const msg = `Resume saved: ${(x.skills_rows || []).length} skill rows, ${x.bullets || 0} bullets${x.summary ? ', summary' : ''}.`;
    if (x.warnings && x.warnings.length) alert(msg + '\n\nNotes:\n- ' + x.warnings.join('\n- ')); else toast(msg, 5000);
    ST = await status(); render();
    if (!(u.settings && u.settings.tailorResume === true) && confirm('Your resume is ready. Turn on a custom resume for every job now?')) await setOn(true);
    else await saveSection('settings', { resumeOfferSeen: true }, true);
    await load();
  };

  // download the current .tex to edit it
  $('rsDownload').onclick = async () => {
    const u = user(); if (!u) return;
    const r = await APP.api('/api/resume/tex?user=' + encodeURIComponent(u.id));
    if (!r || !r.ok) return toast((r && r.error) || 'Could not read the resume', 4000);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([r.tex], { type: 'application/x-tex' }));
    a.download = r.name || 'resume.tex'; document.body.appendChild(a); a.click(); a.remove();
    toast('Downloaded ' + (r.name || 'resume.tex') + ' (saved ' + r.saved + ')', 3500);
  };

  // on / off - saved straight away
  async function setOn(on) {
    const u = user(); if (!u) { $('setTailor').checked = false; return toast('Add a user on the Users page first', 4000); }
    if (on && !(ST && ST.has_base)) { $('setTailor').checked = false; return toast('Upload your resume .tex first (below)', 4000); }
    const ok = await saveSection('settings', { tailorResume: on, resumeOfferSeen: true }, true);
    if (ok) toast(on ? 'Custom resume on - every job gets its own resume' : 'Custom resume off - your usual LinkedIn resume is sent', 3500);
    render();
  }
  $('setTailor').onchange = () => setOn($('setTailor').checked);
  $('rsRecheck').onclick = load;
  $('rsReload').onclick = recent;

  window.ResumePage = { load, status: () => ST };
})();
