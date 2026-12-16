/**
 * js/transformadores.js
 * Consulta de ubicación de transformadores (Caracterización).
 *
 * Para el técnico que hace la descarga de medidores: solo busca dónde está un
 * transformador (código CT… o DS…) y llega con Google Maps. No ve Instalación,
 * Retiro ni el mapa de órdenes.
 *
 * Quién la ve: en Usuarios se le asigna el área Caracterización con el destino
 * DESTINO_CONSULTA ("Consulta transformadores") en lugar de una pareja. Como es
 * un destino más, las reglas de la revisión del vehículo (pareja == destino)
 * sirven sin cambios: llena la revisión de vehículo de Caracterización y la
 * firma él solo; la oficina la ve en Revisión de vehículos como una "pareja".
 *
 * Padrón "transformadores" (Padrones de clientes, Excel, solo admin): la hoja
 * con CODIGO + Latitude + Longitude (+ DESCRIPCION y otras columnas, que se
 * muestran en la consulta). Se guarda compacto:
 *   [codigo, lat, lng, descripcion | null (= la de la fila anterior), extra?]
 * El teléfono guarda una copia (IndexedDB) y solo la vuelve a bajar cuando la
 * oficina sube una versión nueva (actualizadoEn del padrón).
 */
import { leerPadron, infoPadron } from './padrones.js';

export const DESTINO_CONSULTA = 'Consulta transformadores';
export const PADRON = 'transformadores';

/** ¿Este técnico es el de consulta de transformadores (no hace órdenes)? */
export const esConsultaTransformadores = s =>
  s?.role === 'tecnico' && s.asignacionActual?.area === 'Caracterizacion' && s.asignacionActual?.destino === DESTINO_CONSULTA;

const norm = s => String(s ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
/** Clave del código para comparar: sin espacios ni guiones ("ct-11034 " -> "CT11034"). */
export const claveCodigo = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const enSV = (lat, lng) => lat > 12.9 && lat < 14.6 && lng > -90.3 && lng < -87.5;
function numero(v) {
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v ?? '').trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

const CAB = {
  cod: ['CODIGO', 'COD', 'CODIGO EQUIPO', 'EQUIPO', 'TRANSFORMADOR', 'CT', 'DS', 'UBIC.TECN.', 'UBICACION TECNICA'],
  lat: ['LATITUDE', 'LATITUD', 'LAT', 'Y'],
  lng: ['LONGITUDE', 'LONGITUD', 'LONG', 'LON', 'LNG', 'X'],
  desc: ['DESCRIPCION', 'DESCRIPCION EQUIPO', 'TIPO'],
};

/**
 * Hojas del libro (cada una como filas de celdas) -> padrón compacto.
 * Devuelve { filas, leidas, descartadas, repetidas, hojas } o { error }.
 */
export function leerPadronTransformadores(hojas) {
  const filas = [], vistos = new Set();
  let leidas = 0, descartadas = 0, repetidas = 0, usadas = 0, ultDesc;
  for (const rows of hojas) {
    let h = -1, ix = null;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const H = (rows[i] || []).map(norm);
      const c = a => H.findIndex(x => a.includes(x));
      const t = { cod: c(CAB.cod), lat: c(CAB.lat), lng: c(CAB.lng), desc: c(CAB.desc) };
      if (t.cod >= 0 && t.lat >= 0 && t.lng >= 0) { h = i; ix = t; break; }
    }
    if (h < 0) continue;
    usadas++;
    // Otras columnas con encabezado: se muestran tal cual en la consulta
    const cab = rows[h].map(x => String(x ?? '').trim());
    const otras = cab.map((n, i) => (n && ![ix.cod, ix.lat, ix.lng, ix.desc].includes(i) ? i : -1)).filter(i => i >= 0);
    for (const r of rows.slice(h + 1)) {
      if (!r || !r.length) continue;
      const cod = claveCodigo(r[ix.cod]);
      if (!cod) continue;
      leidas++;
      if (vistos.has(cod)) { repetidas++; continue; }
      let lat = numero(r[ix.lat]), lng = numero(r[ix.lng]);
      if (!enSV(lat, lng) && enSV(lng, lat)) [lat, lng] = [lng, lat];   // columnas cruzadas
      if (!enSV(lat, lng)) { descartadas++; continue; }
      vistos.add(cod);
      const desc = ix.desc >= 0 ? String(r[ix.desc] ?? '').trim() : '';
      const extra = otras.map(i => [cab[i], String(r[i] ?? '').trim()]).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 200);
      const fila = [cod, Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6, desc === ultDesc ? null : desc];
      if (extra) fila.push(extra);
      filas.push(fila);
      ultDesc = desc;
    }
  }
  if (!usadas) return { error: 'No se encontró una hoja con las columnas CODIGO, Latitude y Longitude.' };
  if (!filas.length) return { error: `Se leyeron ${leidas} filas pero ninguna con coordenadas dentro de El Salvador.` };
  return { filas, leidas, descartadas, repetidas, hojas: usadas };
}

// ── Copia en el teléfono (IndexedDB) ──────────────
const BD = 'stc_transformadores', ALM = 'padron';
function abrirBD() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BD, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ALM);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}
async function leerCopia() {
  try {
    const bd = await abrirBD();
    return await new Promise(ok => {
      const t = bd.transaction(ALM, 'readonly').objectStore(ALM).get('actual');
      t.onsuccess = () => ok(t.result || null);
      t.onerror = () => ok(null);
    });
  } catch { return null; }
}
async function guardarCopia(v) {
  try {
    const bd = await abrirBD();
    bd.transaction(ALM, 'readwrite').objectStore(ALM).put(v, 'actual');
  } catch {}
}

// ── Índice ────────────────────────────────────────
function armar(filas) {
  const lista = [];
  let desc = '';
  for (const f of filas || []) {
    if (!Array.isArray(f) || !f[0]) continue;
    if (f[3] != null) desc = f[3];
    lista.push({ codigo: f[0], lat: f[1], lng: f[2], desc, extra: f[4] || '' });
  }
  return { lista, porCodigo: new Map(lista.map(t => [t.codigo, t])) };
}

let indice_ = null;   // { lista, porCodigo, version, actualizadoEn }

/**
 * Carga el padrón: la copia del teléfono si es la versión vigente; si no, de
 * Firebase. Sin señal usa la copia que haya. Devuelve el índice, o null si la
 * oficina todavía no lo sube.
 */
export async function cargarTransformadores() {
  let info = null;
  try { info = await infoPadron(PADRON); }
  catch (err) {
    if (indice_) return indice_;
    const c = await leerCopia();
    if (c?.filas) return (indice_ = { ...armar(c.filas), version: c.version, actualizadoEn: c.version ? new Date(c.version) : null, sinConexion: true });
    throw err;
  }
  if (!info?.partes) return null;
  const version = info.actualizadoEn?.toMillis ? info.actualizadoEn.toMillis() : 0;
  if (indice_ && indice_.version === version) return indice_;
  const c = await leerCopia();
  if (c?.filas && c.version === version) return (indice_ = { ...armar(c.filas), version, actualizadoEn: version ? new Date(version) : null });
  const filas = await leerPadron(PADRON);
  guardarCopia({ version, filas });
  return (indice_ = { ...armar(filas), version, actualizadoEn: version ? new Date(version) : null });
}

/** Para que la próxima consulta lea la versión recién subida. */
export function olvidarTransformadores() { indice_ = null; }

/**
 * Busca por código: el exacto primero, luego los que empiezan igual. Si se
 * escriben solo números, también los que tienen esos números después del
 * prefijo ("11034" encuentra CT11034).
 */
export function buscarTransformadores(idx, texto, max = 30) {
  const q = claveCodigo(texto);
  if (!idx || !q) return [];
  const exacto = idx.porCodigo.get(q);
  const soloNum = /^\d+$/.test(q);
  const res = [];
  for (const t of idx.lista) {
    if (t === exacto) continue;
    if (t.codigo.startsWith(q) || (soloNum && t.codigo.replace(/^[A-Z]+/, '').startsWith(q))) res.push(t);
  }
  res.sort((a, b) => a.codigo.length - b.codigo.length || a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
  return [...(exacto ? [exacto] : []), ...res].slice(0, max);
}

/** Distancia en metros (aproximada, sobra para distancias cortas). */
export function distanciaM(a, b) {
  const rad = Math.PI / 180, R = 6371000;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad), y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * R;
}

/** Los n más cercanos a una posición. */
export function cercanos(idx, pos, n = 15) {
  if (!idx || !pos) return [];
  return idx.lista.map(t => ({ t, d: distanciaM(pos, t) })).sort((a, b) => a.d - b.d).slice(0, n).map(x => ({ ...x.t, distancia: x.d }));
}
