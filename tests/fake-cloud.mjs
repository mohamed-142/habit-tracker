// A fake Firestore that models what matters here: each device has its own offline queue,
// its snapshots show server data + its own queued writes, and queued writes are sent when it goes online.
export const DELETE = Symbol('deleteField');
const tick = () => new Promise((r) => setTimeout(r, 2));

export function fakeCloud() {
  const server = new Map(); // path -> data
  const clients = new Set();
  const applyTo = (map, m) => {
    if (m.type === 'delete') { map.delete(m.path); return; }
    if (!m.merge) { map.set(m.path, structuredClone(m.data)); return; }
    const cur = structuredClone(map.get(m.path) || {});
    const deep = (dst, src) => { for (const k of Object.keys(src)) {
      if (src[k] === DELETE) delete dst[k];
      else if (src[k] && typeof src[k] === 'object') { dst[k] = dst[k] && typeof dst[k] === 'object' ? dst[k] : {}; deep(dst[k], src[k]); }
      else dst[k] = src[k]; } };
    deep(cur, m.data); map.set(m.path, cur);
  };
  const clone = (d) => { const o = Array.isArray(d) ? [] : {}; for (const k of Object.keys(d)) o[k] = d[k] === DELETE ? DELETE : (d[k] && typeof d[k] === 'object' ? clone(d[k]) : d[k]); return o; };

  function client() {
    const c = { online: true, pending: [], listeners: new Map(), cache: new Map() };
    clients.add(c);
    const view = () => { const v = new Map([...(c.online ? server : c.cache)].map(([p, d]) => [p, structuredClone(d)])); c.pending.forEach((b) => b.ops.forEach((m) => applyTo(v, m))); return v; };
    const snap = (path) => {
      const rows = [...view()].filter(([p]) => p.startsWith(path + '/')).map(([p, d]) => ({ id: p.slice(path.length + 1), data: () => d }));
      return { forEach: (f) => rows.forEach(f), metadata: { fromCache: !c.online, hasPendingWrites: c.pending.length > 0 } };
    };
    c.notify = () => c.listeners.forEach((set, path) => set.forEach((cb) => cb(snap(path))));
    const flush = async () => {
      while (c.online && c.pending.length) {
        const b = c.pending[0];
        await tick();
        if (!c.online) return;
        b.ops.forEach((m) => applyTo(server, m));
        c.pending.shift(); b.resolve();
        clients.forEach((x) => { if (x.online) { x.cache = new Map([...server].map(([p, d]) => [p, structuredClone(d)])); x.notify(); } });
      }
    };
    c.fs = {
      deleteField: () => DELETE,
      collection: (db, ...parts) => ({ path: parts.join('/') }),
      doc: (col, id) => ({ path: col.path + '/' + id }),
      writeBatch: () => {
        const ops = [];
        return {
          set: (d, data, opt) => ops.push({ type: 'set', path: d.path, data: clone(data), merge: !!(opt && opt.merge) }),
          delete: (d) => ops.push({ type: 'delete', path: d.path }),
          commit: () => new Promise((resolve) => { c.pending.push({ ops, resolve }); c.notify(); flush(); }),
        };
      },
      onSnapshot: (col, opts, cb) => {
        if (!c.listeners.has(col.path)) c.listeners.set(col.path, new Set());
        c.listeners.get(col.path).add(cb);
        setTimeout(() => cb(snap(col.path)), 0);
        return () => c.listeners.get(col.path).delete(cb);
      },
      getDocsFromServer: async (col) => { if (!c.online) throw Object.assign(new Error('offline'), { code: 'unavailable' }); return snap(col.path); },
    };
    c.goOffline = () => { c.online = false; };
    c.goOnline = () => { c.online = true; c.cache = new Map([...server].map(([p, d]) => [p, structuredClone(d)])); c.notify(); flush(); };
    return c;
  }
  return { server, client };
}
