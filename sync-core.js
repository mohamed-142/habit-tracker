// Cloud sync logic, kept free of Firebase imports and of the page so tests can run it against a fake cloud
// (see tests/sync.test.mjs). sync.js loads the real Firebase SDK and hands it in.
// Same engine as the money tracker; only the data shape and the collection name differ.
//
// Layout in Firestore, one small document per month so a save rewrites little:
//   users/{uid}/habit-chunks/meta        -> { json }  a marker, so a linked account is never empty
//   users/{uid}/habit-chunks/m-YYYY-MM   -> { json }  that month's ticks, as a sorted list of "date|taskId"
// Each document holds its content as one JSON string, so comparing local and cloud is a string compare.
// The money tracker keeps its own data in users/{uid}/chunks in the same Firebase project; this app never touches it.

export const COLLECTION = 'habit-chunks';

// ticks = { "2027-01-15|fajr": true, ... }
export function toChunks(ticks) {
  const months = {};
  for (const key of Object.keys(ticks)) (months['m-' + key.slice(0, 7)] ??= []).push(key);
  const strings = { meta: JSON.stringify({ v: 1 }) };
  for (const m of Object.keys(months)) strings[m] = JSON.stringify(months[m].sort());
  return strings;
}
export function fromChunks(strings, normalize) {
  const ticks = {};
  for (const k of Object.keys(strings)) {
    if (k === 'meta') continue;
    let list; try { list = JSON.parse(strings[k]); } catch (e) { continue; }
    if (Array.isArray(list)) for (const key of list) ticks[key] = true;
  }
  return normalize(ticks);
}
export const hasData = (ticks) => Object.keys(ticks).length > 0;
// Two copies that both have ticks: keep every tick from both sides. A tick is never lost this way;
// the price is that a box unticked on only one side comes back.
export const merge = (cloud, local) => ({ ...cloud, ...local });
export const same = (a, b) => { const ka = Object.keys(a); return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]); };

// app:  the bridge from app.js ({ KEY, get, normalize, replace, setSync, toast, onSave, signIn, signOut })
// ls:   { get, set, del } over localStorage
// fs:   Firestore functions (collection, doc, writeBatch, onSnapshot, getDocsFromServer)
// auth: { onChange(cb), signIn(), signOut() }
// onOnline(cb): call cb once when the network comes back
export function createEngine({ app, ls, fs, db, auth, onOnline }) {
  const LINK_KEY = app.KEY + ':sync-uid'; // which account this device's data already belongs to
  const DIRTY_KEY = app.KEY + ':dirty';   // set by app.js on every save, cleared once the cloud has it

  let user = null;
  let col = null;       // this account's chunks collection
  let remote = {};      // what the cloud holds as far as we know: { chunkId: jsonString }
  let synced = {};      // this device's chunks as of the last push or download
  let unsub = null;
  let inFlight = 0;     // writes sent and not yet confirmed by the server
  let pushSeq = 0;
  let first = true;     // first snapshot after the listener starts
  let session = 0;      // bumps on every sign-in/out so late answers from an old session are ignored

  const linked = () => !!user && ls.get(LINK_KEY) === user.uid;
  const status = () => app.setSync(user ? { state: 'in', email: user.email, pending: inFlight > 0 || ls.get(DIRTY_KEY) === '1' } : { state: 'out' });
  const read = (snap) => { const out = {}; snap.forEach((d) => { const j = d.data().json; if (typeof j === 'string') out[d.id] = j; }); return out; };
  const adopt = (data) => { app.replace(data); synced = toChunks(app.get()); };
  const denied = (e) => !!e && e.code === 'permission-denied';

  // Normal save: send only the chunks this device just changed, so another device's months are left alone.
  // full = true (first link, recovery): make the cloud equal to this device.
  function push(full) {
    if (!col) return;
    const local = toChunks(app.get());
    const base = full ? remote : synced;
    const batch = fs.writeBatch(db);
    let n = 0;
    for (const k of Object.keys(local)) if (local[k] !== base[k]) { batch.set(fs.doc(col, k), { json: local[k] }); n++; }
    for (const k of Object.keys(base)) if (!(k in local)) { batch.delete(fs.doc(col, k)); n++; }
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
      .finally(() => { if (mine === session) { inFlight--; status(); } });
  }

  function listen() {
    first = true;
    const mine = session;
    unsub = fs.onSnapshot(col, { includeMetadataChanges: true }, (snap) => {
      if (mine !== session) return;
      const cloud = read(snap);
      // An empty answer never wipes this device: either the cache is cold or the cloud is empty, so upload.
      if (!Object.keys(cloud).length) {
        if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites && inFlight === 0) { first = false; remote = {}; push(true); }
        return;
      }
      const wasFirst = first; first = false;
      remote = cloud;
      const local = toChunks(app.get());
      if (same(local, cloud)) {
        if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites && inFlight === 0) ls.del(DIRTY_KEY);
        status(); return;
      }
      // Ticks made here that never reached the cloud (app was closed offline): keep them AND whatever
      // another device saved meanwhile, then make the cloud match. (The money tracker lets this device
      // win outright; for ticks made on two devices in the same month, merging loses nothing.)
      if (wasFirst && ls.get(DIRTY_KEY) === '1' && inFlight === 0) {
        if (!snap.metadata.fromCache) app.replace(merge(fromChunks(cloud, app.normalize), app.get()));
        push(true);
        return;
      }
      if (snap.metadata.hasPendingWrites || inFlight > 0) return; // our own writes still on their way
      adopt(fromChunks(cloud, app.normalize));
      status();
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
    remote = read(snap);
    const cloud = fromChunks(remote, app.normalize);
    const local = app.get();
    const hadCloud = hasData(cloud);
    if (hadCloud) app.replace(hasData(local) ? merge(cloud, local) : cloud);
    ls.set(LINK_KEY, user.uid);
    push(true);
    listen();
    app.toast(hadCloud ? 'بياناتك رجعت من الحساب' : 'بياناتك بقت محفوظة على حسابك');
  }

  auth.onChange((u) => {
    if (unsub) { unsub(); unsub = null; }
    session++;
    user = u; remote = {}; inFlight = 0;
    synced = toChunks(app.get());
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
