// Easy Apply Copilot - background (service worker)
// The control panel now lives in the app (start.bat -> hands\server.ps1, http://localhost:<port>/).
// This worker connects the LinkedIn tab to that app:
//   app -> tab : commands (Start, Stop, answers, new settings), fetched on every tick from the tab
//   tab -> app : status, logs, decisions, stuck questions, learned answers
// Settings are read from extension/profiles/ (written by the app); nothing is stored in Chrome.
const S = { tabId: null, outbox: [], app: null, appAt: 0, polling: false, migrated: false };

async function readJson(path) {
  try { const r = await fetch(chrome.runtime.getURL(path), { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (e) { return null; }
}
async function appInfo(force) {
  if (!force && S.app && Date.now() - S.appAt < 10000) return S.app;
  S.app = await readJson('profiles/app.json'); S.appAt = Date.now();
  return S.app;
}
async function appFetch(path, body) {
  const a = await appInfo(); if (!a) throw new Error('app not running');
  const r = await fetch(`http://localhost:${a.port}${path}`, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
    headers: { 'X-LEA-Key': a.key, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 403) { S.app = null; throw new Error('app key changed'); }
  return r.json();
}

// ---------- the active user's profile (files written by the app) ----------
async function activeProfile() {
  const index = await readJson('profiles/index.json');
  if (!index || !index.active) return { index, profile: null, overrides: {} };
  const profile = await readJson('profiles/' + index.active + '.json');
  if (!profile) return { index, profile: null, overrides: {}, error: 'profile file missing: profiles/' + index.active + '.json' };
  return { index, profile, overrides: {} };
}

// ---------- which LinkedIn tab runs the jobs ----------
async function linkedinTab() {
  if (S.tabId) { try { const t = await chrome.tabs.get(S.tabId); if (t && /linkedin\.com/.test(t.url || '')) return t.id; } catch (e) { } }
  const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' });
  const best = tabs.find(t => /\/jobs\//.test(t.url) && t.active) || tabs.find(t => /\/jobs\//.test(t.url)) || tabs.find(t => t.active) || tabs[0];
  S.tabId = best ? best.id : null;
  return S.tabId;
}
const toTab = (tab, cmd, args) => chrome.tabs.sendMessage(tab, { to: 'page', cmd, args }).catch(() => ({ error: 'The LinkedIn tab has no copilot loaded yet - reload that tab once.' }));

async function runCommand(c) {
  const tab = await linkedinTab();
  if (c.target === 'bg') {
    if (c.cmd === 'pushProfile') { const r = await activeProfile(); if (tab) await toTab(tab, 'profile', { profile: r.profile, overrides: {} }); return { data: 'ok' }; }
    if (c.cmd === 'focusTab') { if (!tab) return { error: 'No LinkedIn tab open' }; const t = await chrome.tabs.update(tab, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); return { data: 'ok' }; }
    return { error: 'unknown command ' + c.cmd };
  }
  if (!tab) return { error: 'No LinkedIn tab found. Open a LinkedIn jobs search in Chrome.' };
  return toTab(tab, c.cmd, c.args);
}

// one tick: send what the tab reported, fetch and run what the panel asked for
async function tick() {
  if (S.polling) return; S.polling = true;
  try {
    if (!S.migrated) await migrate();
    if (S.outbox.length) { const events = S.outbox.splice(0, 200); await appFetch('/api/ext/events', { events }).catch(e => { S.outbox.unshift(...events.slice(-100)); throw e; }); }
    const v = chrome.runtime.getManifest().version;
    const r = await appFetch('/api/ext/poll?v=' + encodeURIComponent(v));
    for (const c of (r && r.cmds) || []) {
      let res; try { res = await runCommand(c); } catch (e) { res = { error: String(e.message || e) }; }
      await appFetch('/api/ext/result', { id: String(c.id), data: res || { error: 'no answer' } }).catch(() => { });
    }
    chrome.action.setBadgeText({ text: '' });
  } catch (e) {
    S.outbox.length = Math.min(S.outbox.length, 300);
  } finally { S.polling = false; }
}

// panel changes that older versions kept in Chrome -> into the profile files (once)
async function migrate() {
  const all = await chrome.storage.local.get(null);
  const ovs = {}; for (const [k, v] of Object.entries(all)) if ((k === 'overrides' || k.startsWith('ov:')) && v && Object.keys(v).length) ovs[k] = v;
  if (Object.keys(ovs).length) {
    const r = await appFetch('/api/ext/migrate', { overrides: ovs });
    if (!r || !r.ok) return;
    await chrome.storage.local.remove(Object.keys(all).filter(k => k === 'overrides' || k.startsWith('ov:')));
  }
  S.migrated = true;
}

function onPageEvent(msg, sender) {
  if (sender.tab) S.tabId = S.tabId || sender.tab.id;
  const { type, data } = msg;
  if (type === 'ready' && sender.tab && /\/jobs\//.test(sender.tab.url || '')) S.tabId = sender.tab.id;
  S.outbox.push({ type, data });
  if (S.outbox.length > 600) S.outbox.splice(0, 200);
  if (type === 'help') {
    chrome.action.setBadgeText({ text: '!' }); chrome.action.setBadgeBackgroundColor({ color: '#d93025' });
    chrome.notifications.create('lea-help', {
      type: 'basic', iconUrl: 'icon128.png', priority: 2, requireInteraction: true,
      title: 'Easy Apply Copilot needs you', message: `${data.company || ''}: ${String(data.q || '').slice(0, 180)}`,
    });
  }
  if (type === 'help_done') { chrome.action.setBadgeText({ text: '' }); chrome.notifications.clear('lea-help'); }
  if (type === 'help' || type === 'ready' || type === 'help_done') tick();
}

async function openPanel() {
  const a = await appInfo(true);
  if (a) { try { await appFetch('/api/state?since=999999999'); await chrome.windows.create({ url: `http://localhost:${a.port}/`, type: 'popup', width: 1080, height: 900 }); return; } catch (e) { } }
  chrome.notifications.create('lea-app', { type: 'basic', iconUrl: 'icon128.png', priority: 1, title: 'Easy Apply Copilot is not running', message: 'Double-click the Easy Apply Copilot icon in the project folder (start.bat) - it opens the control panel.' });
}
chrome.action.onClicked.addListener(openPanel);
chrome.notifications.onClicked.addListener(openPanel);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.from === 'page') { onPageEvent(msg, sender); return; }
  if (msg.to === 'bg') {
    if (msg.cmd === 'tick') {
      linkedinTab().then(tab => { if (!sender.tab || sender.tab.id === tab) tick(); sendResponse({ ok: true }); });
      return true;
    }
    if (msg.cmd === 'profile') { activeProfile().then(sendResponse); return true; }
    if (msg.cmd === 'saveOverride') { sendResponse({ ok: false }); return; }      // settings are saved by the app now
  }
});
