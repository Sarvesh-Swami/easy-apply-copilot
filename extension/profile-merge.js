// Easy Apply Copilot - combines the generic config (config.js) with one person's profile
// (extension/profiles/<id>.json, written by the app's Users page). Used by the brain and the control panel.
(() => {
  const clone = o => JSON.parse(JSON.stringify(o));
  const SUB = ['address', 'links', 'dob', 'policy'];
  function mergeFacts(base = {}, add = {}) {
    const out = { ...base, ...add };
    for (const k of SUB) out[k] = { ...(base[k] || {}), ...(add[k] || {}) };
    return out;
  }
  // Keys the onboarding app owns. A panel change to these is dropped once the profile file is newer.
  const PROFILE_SETTINGS = ['search', 'helper', 'maxJobsPerRun', 'dailyCap'];
  function withProfile(generic, p) {
    const c = clone(generic);
    if (!p) { c.user = null; return c; }
    c.facts = mergeFacts(c.facts, p.facts);
    c.bank = { ...(c.bank || {}), ...(p.bank || {}) };
    c.concepts = [...(p.concepts || []), ...(c.concepts || [])];
    c.filters = { ...c.filters, ...(p.filters || {}) };
    Object.assign(c, clone(p.settings || {}));
    c.user = { id: p.id, name: p.name, updated: p.updated || '' };
    return c;
  }
  // overrides saved from the control panel for this user; stale profile-owned parts are dropped
  function freshOverrides(ov, p) {
    const o = clone(ov || {});
    if (p && o._rev && o._rev !== (p.updated || '')) {
      delete o.facts; delete o.filters;
      if (o.settings) for (const k of PROFILE_SETTINGS) delete o.settings[k];
      o._rev = p.updated || '';
    }
    return o;
  }
  window.LEA_PROFILE = { mergeFacts, withProfile, freshOverrides };
})();
