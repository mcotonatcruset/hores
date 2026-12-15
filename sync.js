import { firebaseConfig } from './firebase-config.js';

const V = '13.5.0';
const CDN = `https://www.gstatic.com/firebasejs/${V}`;

// Sincronitza tot l'estat com un sol document: users/{uid}
// onReady(push) es crida un sol cop, quan ja s'ha carregat l'estat del núvol (o no hi ha sessió).
// Si la càrrega falla, rep false.
// Fitxatges en segon pla: la drecera de l'iPhone afegeix "AAAA-MM-DD HH:MM" al camp `taps`
// del document (API REST de Firestore). onTaps(llista, esborra) els aplica i els treu.
export async function initSync({ getState, applyRemote, onStatus, onReady, onTaps }) {
  if (!firebaseConfig) { onStatus({ enabled: false }); onReady?.(null); return null; }
  onStatus({ enabled: true });

  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${CDN}/firebase-app.js`),
    import(`${CDN}/firebase-auth.js`),
    import(`${CDN}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);

  let uid = null, unsub = null, timer = null, readyDone = false;
  const ready = (ok = true) => { if (!readyDone) { readyDone = true; onReady?.(ok ? pushNow : false); } };
  const err = e => onStatus({ error: humanError(e) });

  async function pushNow(state) {
    if (!uid) return;
    try {
      // merge: no esborrar els `taps` pendents que hagi escrit la drecera
      await F.setDoc(F.doc(db, 'users', uid), { state: JSON.stringify(state), updatedAt: state.updatedAt }, { merge: true });
      onStatus({ error: null });
    } catch (e) { err(e); }
  }

  function handleTaps(snap) {
    const taps = snap.exists() ? snap.data().taps : null;
    if (!Array.isArray(taps) || !taps.length || !onTaps) return;
    const ref = snap.ref;
    onTaps([...taps], () => F.updateDoc(ref, { taps: F.arrayRemove(...taps) }).catch(err));
  }

  A.onAuthStateChanged(auth, async user => {
    unsub?.(); unsub = null;
    uid = user?.uid || null;
    onStatus({ user: user ? (user.email || user.displayName || 'usuari') : null, error: null });
    if (!user) { ready(); return; }
    try {
      const ref = F.doc(db, 'users', uid);
      const snap = await F.getDoc(ref);
      const local = getState();
      if (snap.exists() && snap.data().updatedAt > (local.updatedAt || 0)) applyRemote(JSON.parse(snap.data().state));
      else await pushNow(local);
      unsub = F.onSnapshot(ref, s => {
        if (!s.exists() || s.metadata.hasPendingWrites) return;
        if (s.data().updatedAt > (getState().updatedAt || 0)) applyRemote(JSON.parse(s.data().state));
        handleTaps(s);
      }, err);
      ready();
    } catch (e) { err(e); ready(false); }
  });

  return {
    push(state) { clearTimeout(timer); timer = setTimeout(() => pushNow(state), 800); },
    async signInGoogle() {
      try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); } catch (e) { err(e); }
    },
    async signInEmail(email, pw, create) {
      try {
        if (create) await A.createUserWithEmailAndPassword(auth, email, pw);
        else await A.signInWithEmailAndPassword(auth, email, pw);
      } catch (e) { err(e); }
    },
    signOut: () => A.signOut(auth),
    // Dades per a la drecera: el refresh token permet obtenir un token d'accés sense Safari.
    shortcutInfo: () => auth.currentUser ? { uid: auth.currentUser.uid, refreshToken: auth.currentUser.refreshToken } : null,
  };
}

function humanError(e) {
  const c = e?.code || '';
  if (c.includes('popup')) return "No s'ha pogut obrir Google. Prova amb correu i contrasenya.";
  if (c.includes('invalid-credential') || c.includes('wrong-password')) return 'Correu o contrasenya incorrectes.';
  if (c.includes('email-already-in-use')) return 'Aquest correu ja té compte: fes "Entra".';
  if (c.includes('weak-password')) return 'La contrasenya ha de tenir 6 caràcters o més.';
  if (c.includes('permission-denied')) return 'Firestore ha denegat l\'accés: revisa les regles (GUIA.md).';
  if (c.includes('unavailable')) return 'Sense connexió: es sincronitzarà més tard.';
  return e?.message || String(e);
}
