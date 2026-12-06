// Easy Apply Copilot - bridge (content script, isolated world)
// Relays between the brain (page world) and the extension (background + control panel).
// Page <-> bridge use a private DOM event channel with JSON strings; bridge <-> extension use chrome.runtime.
(() => {
  const CHAN = 'x-lea-7f3a';
  const pending = new Map(); let seq = 0;
  const alive = () => { try { return !!chrome.runtime?.id; } catch (e) { return false; } };

  function toPage(cmd, args, timeout = 15000) {
    return new Promise(res => {
      const id = ++seq; pending.set(id, res);
      document.dispatchEvent(new CustomEvent(CHAN + ':ext', { detail: JSON.stringify({ id, cmd, args }) }));
      setTimeout(() => { if (pending.has(id)) { pending.delete(id); res({ error: 'brain did not answer (is the page still loading?)' }); } }, timeout);
    });
  }

  document.addEventListener(CHAN + ':page', ev => {
    let m; try { m = JSON.parse(ev.detail); } catch (e) { return; }
    if (m.type === 'resp') { const r = pending.get(m.data.id); if (r) { pending.delete(m.data.id); r(m.data); } return; }
    if (!alive()) return;
    if (m.type === 'ready') {                         // hand the brain the active user's profile + their panel changes
      chrome.runtime.sendMessage({ to: 'bg', cmd: 'profile' }).then(r => toPage('profile', { profile: r && r.profile, overrides: (r && r.overrides) || {} })).catch(() => { });
    }
    if (m.type === 'save_override') {
      chrome.runtime.sendMessage({ to: 'bg', cmd: 'saveOverride', section: m.data.section, value: m.data.value }).catch(() => { });
    }
    try { chrome.runtime.sendMessage({ from: 'page', type: m.type, data: m.data }).catch(() => { }); } catch (e) { }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.to !== 'page') return;
    toPage(msg.cmd, msg.args).then(r => sendResponse(r));
    return true;
  });
})();
