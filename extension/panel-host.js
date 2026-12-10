// Easy Apply Copilot - control panel host bridge
// The panel is served by the app (start.bat). This file connects it to the app's local API:
//   APP.api(path, body)     settings, users, profile files (the one place they are stored)
//   APP.rpc(cmd, args)      a command for the LinkedIn tab, delivered through the Chrome extension
//   APP.on(fn)              live events from the LinkedIn tab (logs, decisions, questions)
// It also provides the small "chrome" surface the panel code was written against.
(() => {
  const KEY = window.LEA_KEY;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const listeners = [];
  const state = { seq: 0, ext: { connected: false }, status: null, help: null, app: true, lastOk: 0 };

  async function api(path, body) {
    try {
      const r = await fetch(path, {
        method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
        headers: { 'X-LEA-Key': KEY, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      state.app = true;
      return await r.json();
    } catch (e) { state.app = false; return { error: 'The app is not running - start it with start.bat' }; }
  }

  // a command for the LinkedIn tab: queued in the app, picked up by the extension, answer comes back
  async function rpc(target, cmd, args, timeout = 20000) {
    if (cmd === 'status' && target === 'page') {
      if (!state.app) return { error: 'The app is not running - start it with start.bat' };
      if (!state.ext.connected) return { error: 'LinkedIn tab not connected - open or reload a LinkedIn jobs tab' };
      return state.status ? { data: state.status } : { error: 'Waiting for the LinkedIn tab...' };
    }
    const q = await api('/api/rpc', { target, cmd, args: args === undefined ? null : args });
    if (!q || q.error) return { error: (q && q.error) || 'no answer' };
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      await sleep(Date.now() - t0 < 2000 ? 150 : 400);
      const r = await api('/api/result?id=' + q.id);
      if (r && r.error) return r;
      if (r && r.done) return r.data || { error: 'no answer' };
    }
    return { error: 'The LinkedIn tab did not answer in time' };
  }

  async function poll() {
    for (;;) {
      const r = await api('/api/state?since=' + state.seq);
      if (r && !r.error) {
        const wasConnected = state.ext.connected;
        state.ext = r.ext || { connected: false }; state.status = r.status; state.help = r.help; state.lastOk = Date.now();
        for (const e of r.events || []) { state.seq = Math.max(state.seq, e.seq); listeners.forEach(f => { try { f({ from: 'page', type: e.type, data: e.data }); } catch (err) { console.error(err); } }); }
        state.seq = Math.max(state.seq, r.seq || 0);
        if (wasConnected !== state.ext.connected) listeners.forEach(f => { try { f({ from: 'app', type: 'connection', data: state.ext }); } catch (err) { } });
      }
      await sleep(r && !r.error ? 700 : 2000);
    }
  }

  window.APP = { api, rpc: (cmd, args) => rpc('page', cmd, args), bg: (cmd, args) => rpc('bg', cmd, args), on: f => listeners.push(f), state };

  // what the panel code expects from "chrome"
  window.chrome = {
    runtime: {
      getManifest: () => ({ version: window.LEA_APP_VERSION || '' }),
      sendMessage: async m => {
        if (m.to === 'page') return rpc('page', m.cmd, m.args);
        if (m.to === 'bg' && m.cmd === 'profile') return api('/api/profile');
        if (m.to === 'bg') return rpc('bg', m.cmd, m.args);
        return {};
      },
      onMessage: { addListener: f => listeners.push(f) },
    },
    storage: { local: { get: async () => ({}), set: async () => { } } },
  };
  // skip the initial backlog of events (the panel loads history itself), then follow live
  api('/api/state?since=999999999999').then(r => { if (r && !r.error) { state.seq = r.seq || 0; state.ext = r.ext || state.ext; state.status = r.status; state.help = r.help; } poll(); });
})();
