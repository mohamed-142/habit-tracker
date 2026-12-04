// Cloud sync logic, kept free of Firebase imports and of the page so tests can run it against a fake cloud
// (see tests/sync.test.mjs). sync.js loads the real Firebase SDK and hands it in.
// Same engine as the money tracker (sign-in, link, mirror, offline flag); the storage layout differs.
//
// Layout in Firestore, one small document per month:
//   users/{uid}/habit-chunks/meta        -> { v: 1, cfg, cfgAt }   the task list and schedule as one JSON
//                                            string, and when it was last edited
//   users/{uid}/habit-chunks/m-YYYY-MM   -> { t: { "YYYY-MM-DD|taskId": true, ... } }   that month's ticks
//
// Every tick is its own field, and a save sends only the fields that changed ("set this one",
// "delete that one"). So a save made while a device was offline cannot wipe a tick that another
// device saved in the same month meanwhile: the two changes touch different fields.
// The task list is small and rarely edited, so it is synced whole: the copy edited last wins.
// The money tracker keeps its own data in users/{uid}/chunks in the same Firebase project; this app never touches it.

export const COLLECTION = 'habit-chunks';

const monthOf = (key) => 'm-' + key.slice(0, 7);
export const hasData = (ticks) => Object.keys(ticks).length > 0;
// Two copies that both have ticks: keep every tick from both sides.
export const merge = (cloud, local) => ({ ...cloud, ...local });
export const same = (a, b) => { const ka = Object.keys(a); return ka.length === Object.keys(b).length && ka.every((k) => b[k] === true); };

// What has to be written so that `base` becomes `local`: { docId: { add: [keys], del: [keys] } }
export function diff(base, local) {
  const out = {};
  const slot = (key) => (out[monthOf(key)] ??= { add: [], del: [] });
  for (const key of Object.keys(local)) if (!base[key]) slot(key).add.push(key);
  for (const key of Object.keys(base)) if (!local[key]) slot(key).del.push(key);
  return out;
}

// app:  the bridge from app.js ({ KEY, get, normalize, replace, getConfig, replaceConfig, setSync, toast,
//       onSave, signIn, signOut })
// ls:   { get, set, del } over localStorage
// fs:   Firestore functions (collection, doc, writeBatch, onSnapshot, getDocsFromServer, deleteField)
// auth: { onChange(cb), signIn(), signOut() }
// onOnline(cb): call cb once when the network comes back
export function createEngine({ app, ls, fs, db, auth, onOnline }) {
  const LINK_KEY = app.KEY + ':sync-uid'; // which account this device's data already belongs to
  const DIRTY_KEY = app.KEY + ':dirty';   // set by app.js on every save, cleared once the cloud has it

  let user = null;
  let col = null;       // this account's collection
  let remote = {};      // the ticks the cloud holds as far as we know
  let remoteDocs = 0;   // how many documents the cloud holds (0 = this account was never linked)
  let remoteCfgAt = 0;  // edit time of the task list the cloud holds (0 = none)
  let synced = {};      // this device's ticks as of the last push or download
  let unsub = null;
  let inFlight = 0;     // writes sent and not yet confirmed by the server
  let pushSeq = 0;
  let first = true;     // first snapshot after the listener starts
  let last = null;      // the latest answer from the cloud: { cloud, meta }
  let session = 0;      // bumps on every sign-in/out so late answers from an old session are ignored

  const copy = () => ({ ...app.get() });
  const linked = () => !!user && ls.get(LINK_KEY) === user.uid;
  const status = () => app.setSync(user ? { state: 'in', email: user.email, pending: inFlight > 0 || ls.get(DIRTY_KEY) === '1' } : { state: 'out' });
  const read = (snap) => {
    const ticks = {}; let docs = 0; let cfg = null;
    snap.forEach((d) => {
      docs++;
      const data = d.data();
      if (d.id === 'meta' && typeof data.cfg === 'string' && Number.isFinite(data.cfgAt)) cfg = { json: data.cfg, at: data.cfgAt };
      const t = data.t;
      if (t && typeof t === 'object') for (const key of Object.keys(t)) if (t[key] === true) ticks[key] = true;
    });
    return { ticks: app.normalize(ticks), docs, cfg };
  };
  const localCfg = () => (app.getConfig ? app.getConfig() : { json: '', at: 0 });
  // Note what the cloud holds, and take its task list if it was edited after ours.
  const takeConfig = (cloud) => {
    remoteCfgAt = cloud.cfg ? cloud.cfg.at : 0;
    if (cloud.cfg && cloud.cfg.at > localCfg().at) app.replaceConfig(cloud.cfg.json);
  };
  const cfgBehind = () => localCfg().at > remoteCfgAt; // this device has a newer task list than the cloud
  const adopt = (ticks) => { app.replace(ticks); synced = copy(); };
  const denied = (e) => !!e && e.code === 'permission-denied';

  // Normal save: send only the ticks this device just changed.
  // full = true (first link, recovery): send whatever makes the cloud equal to this device.
  function push(full) {
    if (!col) return;
    const local = copy();
    const changes = diff(full ? remote : synced, local);
    const batch = fs.writeBatch(db);
    let n = 0;
    for (const id of Object.keys(changes)) {
      const t = {};
      for (const key of changes[id].add) t[key] = true;
      for (const key of changes[id].del) t[key] = fs.deleteField();
      batch.set(fs.doc(col, id), { t }, { merge: true });
      n++;
    }
    const cfg = localCfg();
    if (cfg.at > remoteCfgAt) {
      batch.set(fs.doc(col, 'meta'), { v: 1, cfg: cfg.json, cfgAt: cfg.at }, { merge: true });
      remoteCfgAt = cfg.at; n++;
    } else if (full && remoteDocs === 0) { batch.set(fs.doc(col, 'meta'), { v: 1 }, { merge: true }); n++; }
    synced = local;
    if (!n) { if (inFlight === 0) ls.del(DIRTY_KEY); status(); return; }
    const seq = ++pushSeq; const mine = session;
    inFlight++; status();
    batch.commit()
      .then(() => { if (mine === session && seq === pushSeq) ls.del(DIRTY_KEY); })
      .catch((e) => {
        if (mine !== session) return;
        app.toast(denied(e) ? 'الحساب رفض الحفظ. قواعد Firestore محتاجة تتظبط.' : 'الحفظ على الحساب فشل. هيتجرب تاني لما تفتح التطبيق.');
      })
      .finally(() => {
        if (mine !== session) return;
        inFlight--;
        // The answer that confirmed this write may have arrived a moment before this point and been
        // set aside as "still on its way". Look at it again now that nothing is in flight.
        if (inFlight === 0 && last) reconcile(last.cloud, last.meta);
        status();
      });
  }

  // Compare the cloud's answer with this device and act on it.
  function reconcile(cloud, meta) {
    const settled = !meta.fromCache && !meta.hasPendingWrites && inFlight === 0;
    // An empty answer never wipes this device: either the cache is cold or the cloud is empty, so upload.
    if (!cloud.docs) {
      if (settled) { first = false; remote = {}; remoteDocs = 0; push(true); }
      return;
    }
    const wasFirst = first; first = false;
    remote = cloud.ticks; remoteDocs = cloud.docs;
    takeConfig(cloud);
    const local = app.get();
    if (same(local, cloud.ticks)) {
      if (settled && cfgBehind()) { push(false); return; } // only the task list needs sending
      if (settled) ls.del(DIRTY_KEY);
      status(); return;
    }
    // Our own writes are still on their way (maybe queued since the device was offline). Wait: once
    // they land, the next answer holds them together with whatever other devices saved meanwhile.
    if (meta.hasPendingWrites || inFlight > 0) { first = wasFirst; return; }
    // Changes made here that were never even queued (no offline storage, e.g. private mode):
    // keep them and the cloud's ticks, then send what the cloud is missing.
    if (wasFirst && ls.get(DIRTY_KEY) === '1') {
      if (meta.fromCache) { first = true; return; } // wait for the real answer before deciding
      app.replace(merge(cloud.ticks, local));
      push(true);
      return;
    }
    adopt(cloud.ticks);
    if (cfgBehind()) push(false);
    status();
  }

  function listen() {
    first = true; last = null;
    const mine = session;
    unsub = fs.onSnapshot(col, { includeMetadataChanges: true }, (snap) => {
      if (mine !== session) return;
      last = { cloud: read(snap), meta: { fromCache: snap.metadata.fromCache, hasPendingWrites: snap.metadata.hasPendingWrites } };
      reconcile(last.cloud, last.meta);
    }, (e) => {
      if (mine !== session) return;
      app.toast(denied(e) ? 'الحساب رفض القراءة. قواعد Firestore محتاجة تتظبط.' : 'الاتصال بالحساب اتقطع. افتح التطبيق تاني.');
    });
  }

  // First time this device meets this account: download, merge, then start mirroring.
  async function link() {
    const mine = session;
    let snap;
    try { snap = await fs.getDocsFromServer(col); }
    catch (e) {
      if (mine !== session) return;
      if (denied(e)) { app.toast('الحساب رفض القراءة. قواعد Firestore محتاجة تتظبط.'); return; }
      app.toast('محتاج نت عشان أجيب بياناتك من الحساب.');
      onOnline(() => { if (mine === session && !linked()) link(); });
      return;
    }
    if (mine !== session) return;
    const cloud = read(snap);
    remote = cloud.ticks; remoteDocs = cloud.docs;
    takeConfig(cloud);
    const local = app.get();
    const hadCloud = hasData(cloud.ticks);
    if (hadCloud) app.replace(hasData(local) ? merge(cloud.ticks, local) : cloud.ticks);
    ls.set(LINK_KEY, user.uid);
    push(true);
    listen();
    app.toast(hadCloud ? 'بياناتك رجعت من الحساب' : 'بياناتك بقت محفوظة على حسابك');
  }

  auth.onChange((u) => {
    if (unsub) { unsub(); unsub = null; }
    session++;
    user = u; remote = {}; remoteDocs = 0; remoteCfgAt = 0; inFlight = 0; last = null;
    synced = copy();
    col = u ? fs.collection(db, 'users', u.uid, COLLECTION) : null;
    status();
    if (!u) return;
    if (linked()) listen(); else link();
  });

  app.onSave = () => { if (linked()) push(false); else status(); };
  app.signIn = () => auth.signIn();
  // Signing out leaves the data on this device; it just stops mirroring.
  app.signOut = () => { ls.del(LINK_KEY); auth.signOut(); };
}
