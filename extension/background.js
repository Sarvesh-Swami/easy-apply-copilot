// Easy Apply Copilot - background (service worker)
// Opens the control panel window, routes panel commands to the LinkedIn tab, raises desktop
// notifications when the script is stuck, and keeps a small buffer of recent events.
const S = { tabId: null, logs: [], status: null, help: null, ready: null };

async function openPanel(focus = true) {
  const { panelWin } = await chrome.storage.session.get('panelWin');
  // when the script asks for help, don't steal focus from LinkedIn (the hands may be signalling there) - just flash it
  if (panelWin) { try { await chrome.windows.update(panelWin, focus ? { focused: true, drawAttention: true } : { drawAttention: true }); return; } catch (e) { } }
  const w = await chrome.windows.create({ url: 'panel.html', type: 'popup', width: 1000, height: 880, focused: focus });
  await chrome.storage.session.set({ panelWin: w.id });
}
chrome.action.onClicked.addListener(() => openPanel(true));
chrome.windows.onRemoved.addListener(async id => { const { panelWin } = await chrome.storage.session.get('panelWin'); if (panelWin === id) chrome.storage.session.remove('panelWin'); });
chrome.notifications.onClicked.addListener(() => openPanel(true));

async function linkedinTab() {
  if (S.tabId) { try { const t = await chrome.tabs.get(S.tabId); if (t && /linkedin\.com/.test(t.url || '')) return t.id; } catch (e) { } }
  const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' });
  const best = tabs.find(t => /\/jobs\//.test(t.url) && t.active) || tabs.find(t => /\/jobs\//.test(t.url)) || tabs[0];
  if (best) S.tabId = best.id;
  return best ? best.id : null;
}

function onPageEvent(msg, sender) {
  if (sender.tab) S.tabId = sender.tab.id;
  const { type, data } = msg;
  if (type === 'log') { S.logs.push(data); if (S.logs.length > 600) S.logs.splice(0, S.logs.length - 500); }
  if (type === 'status') S.status = data;
  if (type === 'ready') S.ready = { ...data, at: Date.now() };
  if (type === 'help') {
    S.help = data;
    chrome.action.setBadgeText({ text: '!' }); chrome.action.setBadgeBackgroundColor({ color: '#d93025' });
    chrome.notifications.create('lea-help', {
      type: 'basic', iconUrl: 'icon128.png', priority: 2, requireInteraction: true,
      title: 'Easy Apply Copilot needs you', message: `${data.company || ''}: ${String(data.q || '').slice(0, 180)}`,
    });
    openPanel(false);
  }
  if (type === 'help_done') { S.help = null; chrome.action.setBadgeText({ text: '' }); chrome.notifications.clear('lea-help'); }
}

// ---------- users (extension/profiles/, written by onboard.bat) ----------
async function readJson(path) {
  try { const r = await fetch(chrome.runtime.getURL(path) + '?t=' + Date.now(), { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (e) { return null; }
}
const ovKey = uid => 'ov:' + uid;
async function activeProfile() {
  const index = await readJson('profiles/index.json');
  if (!index || !index.active) return { index, profile: null, overrides: {} };
  const profile = await readJson('profiles/' + index.active + '.json');
  if (!profile) return { index, profile: null, overrides: {}, error: 'profile file missing: profiles/' + index.active + '.json' };
  const key = ovKey(profile.id);
  let ov = (await chrome.storage.local.get(key))[key];
  if (!ov && profile.legacy) {                         // first user: keep the panel changes made before users existed
    const { overrides } = await chrome.storage.local.get('overrides');
    ov = { ...(overrides || {}), _rev: profile.updated || '' }; await chrome.storage.local.set({ [key]: ov });
  }
  return { index, profile, overrides: ov || {} };
}
async function saveOverride(section, value) {
  const { profile } = await activeProfile(); if (!profile) return false;
  const key = ovKey(profile.id); const ov = (await chrome.storage.local.get(key))[key] || {};
  if (value === undefined) delete ov[section]; else ov[section] = value;
  ov._rev = profile.updated || '';
  await chrome.storage.local.set({ [key]: ov }); return true;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.from === 'page') { onPageEvent(msg, sender); return; }
  if (msg.to === 'page') {
    linkedinTab().then(tab => {
      if (!tab) { sendResponse({ error: 'No LinkedIn tab found. Open a LinkedIn jobs search in Chrome.' }); return; }
      chrome.tabs.sendMessage(tab, msg).then(r => sendResponse(r || { error: 'no answer' }))
        .catch(() => sendResponse({ error: 'The LinkedIn tab has no brain loaded yet - reload that tab once.' }));
    });
    return true;
  }
  if (msg.to === 'bg') {
    if (msg.cmd === 'profile') { activeProfile().then(sendResponse); return true; }
    if (msg.cmd === 'saveOverride') { saveOverride(msg.section, msg.value).then(ok => sendResponse({ ok })); return true; }
    if (msg.cmd === 'state') { sendResponse({ ...S, logs: S.logs.slice(-400) }); return; }
    if (msg.cmd === 'focusTab') { linkedinTab().then(async tab => { if (tab) { const t = await chrome.tabs.update(tab, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); } sendResponse({ ok: !!tab }); }); return true; }
  }
});
