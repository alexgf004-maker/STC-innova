/**
 * js/mantenimiento_fotos.js
 * Fotos de Mantenimiento no eléctrico: reducir, guardar en cola y subir.
 *
 * Las cuadrillas toman ~20 fotos por jornada para los reportes de la oficina.
 * Cada foto se reduce en el teléfono (1600 px de lado, ~300-400 KB: nítida en
 * un reporte) más una miniatura de 360 px para las listas, y se guarda en una
 * cola del teléfono (IndexedDB). La cola sube sola a Firebase Storage cuando
 * hay señal (al tomar la foto, al volver la conexión y cada minuto), así una
 * subestación sin señal no pierde nada. Al subir, la foto se anota en la
 * jornada (`fotos`: [{ id, tomadaEn, subidaEn, w, h }]); la hora la ordena.
 * (Las primeras versiones guardaban además `momento` antes/durante/después.)
 *
 * Rutas en Storage: mantenimiento/{jornadaId}/{fotoId}.jpg y {fotoId}_m.jpg.
 * Una regla del almacenamiento (workflow storage-mantenimiento.yml) las borra a
 * los DIAS_FOTOS días: la oficina las pega a diario en sus reportes y así el
 * almacenamiento no crece. La jornada (texto, firmas) se queda para siempre.
 *
 * El SDK de Storage se carga solo cuando hace falta (no lo usa ninguna otra área).
 */
import { db } from './firebase.js';
import { COL_JORNADAS } from './mantenimiento_comun.js';

export const DIAS_FOTOS = 45;
const LADO = 1600, CALIDAD = 0.82;
const LADO_MINI = 360, CALIDAD_MINI = 0.7;
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-storage-compat.js';
const EVENTO = 'mant-fotos';

// ── SDK de Storage (bajo demanda) ─────────────────
let sdk_ = null;
function cargarSdk() {
  if (firebase.storage) return Promise.resolve();
  if (!sdk_) {
    sdk_ = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = SDK;
      s.onload = () => res();
      s.onerror = () => { sdk_ = null; s.remove(); rej(new Error('No se pudo cargar el módulo de fotos (revisa la señal)')); };
      document.head.appendChild(s);
    });
  }
  return sdk_;
}
const ruta = (jornadaId, fotoId, mini) => `mantenimiento/${jornadaId}/${fotoId}${mini ? '_m' : ''}.jpg`;

// ── Reducir la foto ───────────────────────────────
function abrirImagen(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('No se pudo leer la foto')); };
    img.src = url;
  });
}
async function reducir(blob, lado, calidad) {
  const img = await abrirImagen(blob);
  const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  const out = await new Promise(r => c.toBlob(r, 'image/jpeg', calidad));
  c.width = c.height = 0;   // liberar memoria (teléfonos con poca RAM)
  if (!out) throw new Error('No se pudo reducir la foto');
  return { blob: out, w, h };
}

// ── Cola en el teléfono (IndexedDB) ───────────────
let idb_ = null;
function idb() {
  if (!idb_) {
    idb_ = new Promise((res, rej) => {
      const r = indexedDB.open('mant_fotos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('cola', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => { idb_ = null; rej(r.error); };
    });
  }
  return idb_;
}
async function op(modo, fn) {
  const base = await idb();
  return new Promise((res, rej) => {
    const t = base.transaction('cola', modo);
    const st = t.objectStore('cola');
    const r = fn(st);
    t.oncomplete = () => res(r?.result);
    t.onerror = () => rej(t.error);
  });
}
const todos = () => op('readonly', st => st.getAll()).then(x => x || []);
const quitarDeCola = id => op('readwrite', st => st.delete(id));

/** Fotos de una jornada que siguen en el teléfono (sin subir), con su miniatura. */
export async function pendientesDe(jornadaId) {
  try { return (await todos()).filter(x => x.jornadaId === jornadaId).sort((a, b) => a.tomadaEn - b.tomadaEn); }
  catch { return []; }
}
/** Cuántas fotos faltan por subir (todas las jornadas). */
export async function cuantasPendientes() {
  try { return (await todos()).length; } catch { return 0; }
}

const avisar = () => window.dispatchEvent(new CustomEvent(EVENTO));
/** Escuchar cambios de la cola (para repintar). Devuelve la función para dejar de escuchar. */
export function alCambiar(cb) {
  window.addEventListener(EVENTO, cb);
  return () => window.removeEventListener(EVENTO, cb);
}

/**
 * Reduce las fotos y las deja en la cola.
 * onAvance(hechas, total) para mostrar el avance.
 */
export async function agregarFotos(jornadaId, archivos, uid, onAvance) {
  const lista = [...archivos].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|heic|webp)$/i.test(f.name || ''));
  let n = 0;
  for (const f of lista) {
    const g = await reducir(f, LADO, CALIDAD);
    const m = await reducir(g.blob, LADO_MINI, CALIDAD_MINI);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const tomadaEn = Math.min(Date.now(), f.lastModified && Date.now() - f.lastModified < 3 * 86400000 ? f.lastModified : Date.now());
    await op('readwrite', st => st.put({ id, jornadaId, uid, tomadaEn, blob: g.blob, mini: m.blob, w: g.w, h: g.h }));
    onAvance?.(++n, lista.length);
    avisar();
  }
  procesar();
  return n;
}

// ── Subir lo que está en la cola ──────────────────
let corriendo_ = false, otraVez_ = false, ultimoError_ = '';
export const ultimoError = () => ultimoError_;

export async function procesar() {
  if (navigator.onLine === false) return;
  if (corriendo_) { otraVez_ = true; return; }   // llegaron fotos mientras subía: se revisa al terminar
  corriendo_ = true; otraVez_ = false;
  let huboError = false;
  try {
    const items = await todos();
    if (!items.length) { ultimoError_ = ''; return; }
    await cargarSdk();
    const st = firebase.storage();
    for (const it of items.sort((a, b) => a.tomadaEn - b.tomadaEn)) {
      if (navigator.onLine === false) break;
      const meta = { contentType: 'image/jpeg', customMetadata: { uid: String(it.uid || '') } };
      await st.ref(ruta(it.jornadaId, it.id)).put(it.blob, meta);
      await st.ref(ruta(it.jornadaId, it.id, true)).put(it.mini, meta);
      const foto = { id: it.id, tomadaEn: it.tomadaEn, subidaEn: Date.now(), w: it.w, h: it.h };
      // Sin await: Firestore lo guarda en el teléfono y lo manda solo (la foto ya está arriba)
      db.collection(COL_JORNADAS).doc(it.jornadaId)
        .update({ fotos: firebase.firestore.FieldValue.arrayUnion(foto) })
        .catch(err => console.warn('[mant fotos] anotar en la jornada:', err.message));
      await quitarDeCola(it.id);
      ultimoError_ = '';
      avisar();
    }
  } catch (err) {
    huboError = true;
    ultimoError_ = err?.code === 'storage/unauthorized' ? 'Sin permiso para subir fotos (reglas del almacenamiento)'
      : err?.message || String(err);
    console.warn('[mant fotos]', err);
    avisar();
  } finally {
    corriendo_ = false;
    if (otraVez_ && !huboError) procesar();
  }
}

let iniciada_ = false;
/** Arranca la subida automática (una sola vez por sesión). */
export function iniciarCola() {
  if (iniciada_) return;
  iniciada_ = true;
  window.addEventListener('online', () => procesar());
  setInterval(() => procesar(), 60000);
  procesar();
}

// ── Ver y borrar ──────────────────────────────────
const urls_ = new Map();
/** URL de una foto subida (mini = miniatura). null si ya se borró (más de DIAS_FOTOS días). */
export async function urlFoto(jornadaId, fotoId, mini) {
  const k = ruta(jornadaId, fotoId, mini);
  if (!urls_.has(k)) {
    urls_.set(k, cargarSdk().then(() => firebase.storage().ref(k).getDownloadURL())
      .catch(err => { if (err?.code !== 'storage/object-not-found') urls_.delete(k); return null; }));
  }
  return urls_.get(k);
}

/** Fecha en que la foto se borra sola del almacenamiento. */
export function fechaBorrado(foto) {
  const d = new Date(foto?.subidaEn || foto?.tomadaEn || Date.now());
  d.setDate(d.getDate() + DIAS_FOTOS);
  return d;
}

/** Quita una foto: de la cola si no ha subido; si ya subió, de la jornada y del almacenamiento. */
export async function borrarFoto(jornadaId, fotoId) {
  const enCola = (await pendientesDe(jornadaId)).some(x => x.id === fotoId);
  if (enCola) { await quitarDeCola(fotoId); avisar(); return; }
  const ref = db.collection(COL_JORNADAS).doc(jornadaId);
  const snap = await ref.get();
  const fotos = (snap.data()?.fotos || []).filter(f => f.id !== fotoId);
  await ref.update({ fotos });
  try {
    await cargarSdk();
    await Promise.all([false, true].map(m => firebase.storage().ref(ruta(jornadaId, fotoId, m)).delete().catch(() => {})));
  } catch {}
  avisar();
}
