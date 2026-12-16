// Easy Apply Copilot - keyword collector: reads the LinkedIn job search page (runs inside the page).
// Loaded by linkedin.py with page.evaluate(); everything is exposed as window.__kw.
// Only reads the page and makes plain clicks (no real mouse / keyboard).
(() => {
  const txt = el => (el && (el.innerText || el.textContent) || '').replace(/\s+/g, ' ').trim();
  const isVisible = el => { if (!el || !el.getClientRects) return false; const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
  const btnText = b => (b.innerText || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const sameTitle = (a, b) => !!a && !!b && (norm(a) === norm(b) || norm(a).startsWith(norm(b)) || norm(b).startsWith(norm(a)));

  // ---- job cards in the left list ----
  function cardInfo(el) {
    const lines = [...new Set((el.innerText || '').split('\n').map(s => s.replace(/\(Verified job\)/, '').replace(/^Selected,\s*/, '').trim()).filter(Boolean))]
      .filter(l => !/^(Easy Apply|Promoted|Viewed|Be an early applicant|Actively reviewing applicants|\d+ connections? works? here)$/i.test(l));
    return { title: lines[0] || '', company: lines[1] || '', applied: lines.slice(2).some(l => /^Applied\b/.test(l) || /·\s*Applied\b/.test(l)) };
  }
  function cardEls() {
    const els = [...document.querySelectorAll('main [role=button], main li, main button, main [data-job-id], main [data-occludable-job-id]')]
      .filter(e => { const t = e.innerText || ''; return t.length < 600 && (/Easy Apply/.test(t) || e.querySelector('a[href*="/jobs/view/"]') || e.hasAttribute('data-job-id')); });
    const byKey = new Map();
    for (const e of els) {
      const c = cardInfo(e);
      if (!c.title || !c.company || (e.innerText || '').split('\n').filter(Boolean).length < 3) continue;
      const key = c.title + '|' + c.company, prev = byKey.get(key);
      if (!prev || (e.innerText || '').length < (prev.el.innerText || '').length) byKey.set(key, { ...c, key, el: e });
    }
    return [...byKey.values()];
  }
  const cards = () => cardEls().map(({ el, ...c }) => c);
  function clickCard(key) {
    const c = cardEls().find(x => x.key === key); if (!c) return false;
    c.el.scrollIntoView({ block: 'center' });
    (c.el.querySelector('a[href*="/jobs/view/"]') || c.el).click();
    return true;
  }
  function scrollList() {                    // LinkedIn renders cards lazily: scroll the list box to reveal more
    const c = cardEls(); if (!c.length) return false;
    let box = null;
    for (let n = c[0].el.parentElement; n && n !== document.body; n = n.parentElement) { const st = getComputedStyle(n); if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 20) { box = n; break; } }
    if (!box) { c[c.length - 1].el.scrollIntoView({ block: 'end' }); return true; }
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 8) return false;
    box.scrollTop += box.clientHeight * 0.9; return true;
  }
  function nextPage() {
    const bs = [...document.querySelectorAll('main button')];
    const cur = bs.find(b => b.getAttribute('aria-current') === 'true' || b.getAttribute('aria-current') === 'page');
    const n = cur ? parseInt(btnText(cur)) + 1 : 2;
    const b = bs.find(b => btnText(b) === String(n)) || bs.find(b => /^Next$/i.test(btnText(b)) || /next page/i.test(b.getAttribute('aria-label') || ''));
    if (!b) return false;
    b.click(); return n;
  }

  // ---- the job open in the right pane ----
  function detail() {
    let best = null, bestFs = 0;
    for (const a of document.querySelectorAll('main a[href*="/jobs/view/"], main h1, main h1 a, main h2 a')) {
      if (!isVisible(a)) continue;
      const fs = parseFloat(getComputedStyle(a).fontSize) || 0;
      if (fs >= 18 && fs > bestFs && txt(a)) { best = a; bestFs = fs; }
    }
    if (!best) return null;
    let company = '';
    for (let n = best.parentElement, i = 0; n && i < 10; n = n.parentElement, i++) { const c = n.querySelector('a[href*="/company/"]'); if (c && txt(c)) { company = txt(c); break; } }
    return { title: txt(best).replace(/\s*\(Verified job\)/, ''), company };
  }
  function aboutBox() {
    const h = [...document.querySelectorAll('main h2, main h3')].find(x => /^about the job$/i.test(txt(x)) && isVisible(x));
    if (!h) return null;
    for (let n = h.parentElement, i = 0; n && n !== document.body && i < 6; n = n.parentElement, i++) if (txt(n).length > txt(h).length + 10) return n;
    return null;
  }
  function expand() {                        // click "… more" under the description, if it is collapsed
    const box = aboutBox(); if (!box) return false;
    const more = [...box.querySelectorAll('button, [role=button], a')].find(b => { const t = btnText(b) || txt(b); return isVisible(b) && ((t.length < 20 && /(^|[^a-z])(see |show )?more$/i.test(t)) || /show more|see more|expand/i.test(b.getAttribute('aria-label') || '')); });
    if (more) { more.click(); return true; }
    return false;
  }
  function about() {
    const box = aboutBox(); if (!box) return null;
    let t = (box.innerText || '').replace(/\r/g, '');
    const at = t.search(/About the job/i); if (at >= 0) t = t.slice(at + 'About the job'.length);
    t = t.split(/\n\s*(About the company|Show less|See less)\s*\n/i)[0];
    t = t.replace(/\n?\s*(…\s*)?(show|see) (more|less)\s*$/i, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { text: t, chars: t.length, truncated: !!box.querySelector('button[aria-expanded="false"]') };
  }
  // the right-hand pane: the nearest ancestor of the big title that also holds "About the job"
  function pane(titleEl) {
    const box = aboutBox();
    for (let n = titleEl && titleEl.parentElement; n && n !== document.body; n = n.parentElement) if (!box || n.contains(box)) return n;
    return document.querySelector('main') || document.body;
  }
  function titleEl(title) {
    let best = null, bestFs = 0;
    for (const a of document.querySelectorAll('main a[href*="/jobs/view/"], main h1, main h1 a, main h2 a')) {
      if (!isVisible(a)) continue;
      const fs = parseFloat(getComputedStyle(a).fontSize) || 0;
      if (fs >= 18 && fs > bestFs && txt(a) && (!title || sameTitle(txt(a), title))) { best = a; bestFs = fs; }
    }
    return best;
  }
  function meta(card) {
    const d = detail() || {};
    const t = titleEl(d.title || card.title);
    const href = t ? (t.getAttribute('href') || (t.querySelector('a') || {}).getAttribute?.('href') || '') : '';
    const m = href.match(/\/jobs\/view\/(\d+)/) || location.search.match(/currentJobId=(\d+)/) || location.pathname.match(/\/jobs\/view\/(\d+)/);
    const p = pane(t);
    const box = aboutBox();
    // small text pieces in the top part of the pane (everything before "About the job")
    const pieces = [...p.querySelectorAll('span, a, p, li, button, div')]
      .filter(e => (!box || !box.contains(e)) && isVisible(e) && e.children.length <= 3)
      .map(e => txt(e)).filter(x => x && x.length < 220);
    const line = pieces.find(x => /·/.test(x) && /(ago|applicant|clicked|reposted|people)/i.test(x)) || '';
    const parts = line.split('·').map(x => x.trim()).filter(Boolean);
    const exact = rx => (pieces.map(x => x.match(rx)).find(Boolean) || [])[1] || '';
    return {
      job_id: m ? m[1] : '', url: m ? 'https://www.linkedin.com/jobs/view/' + m[1] + '/' : location.href.split('?')[0],
      title: d.title || card.title, company: d.company || card.company,
      location: parts.find(x => !/ago|applicant|clicked|reposted|people|promoted|reviewing/i.test(x))
        || exact(/^([A-Z][\w .'-]+(?:, [A-Z][\w .'-]+){1,2}|India|Remote)$/) || '',
      posted: parts.find(x => /ago|reposted/i.test(x)) || exact(/^((?:Reposted )?\d+\s+\w+\s+ago)$/i),
      applicants: parts.find(x => /applicant|clicked|people/i.test(x)) || exact(/^((?:Over )?\d[\d,]*\s+(?:applicants|people clicked apply))$/i),
      workplace: exact(/^(On-site|Remote|Hybrid)$/i), employment_type: exact(/^(Full-time|Part-time|Contract|Internship|Temporary)$/i),
      easy_apply: !![...p.querySelectorAll('button,a')].find(b => /Easy Apply/i.test(b.getAttribute('aria-label') || '') && isVisible(b)),
      applied: /Application submitted|Applied \d+ (second|minute|hour|day|week|month)s? ago/i.test(p.innerText || ''),
    };
  }
  const detailIs = title => { const d = detail(); return !!d && sameTitle(d.title, title); };
  const loggedOut = () => /\/(login|authwall|checkpoint|signup)/.test(location.pathname) || !!document.querySelector('form[action*="login"], a[href*="/login"][data-tracking-control-name*="nav"]');

  window.__kw = { cards, clickCard, scrollList, nextPage, detail, detailIs, expand, about, meta, loggedOut };
})();
