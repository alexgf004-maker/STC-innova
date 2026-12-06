/**
 * js/mantenimiento_comun.js
 * Lo compartido del área Mantenimiento no eléctrico (técnico y oficina).
 *
 * El área: las cuadrillas llegan a las subestaciones a hacer mantenimiento que
 * no es eléctrico (cortar y recoger maleza, barrer, podar, pintar casetas…).
 * El encargado de la cuadrilla llena en la app el "Resumen al final de la
 * jornada" que antes era de papel: subestación, encargado de la subestación,
 * fecha, llegada y salida, actividades, observaciones, fotos y la firma de
 * cada integrante presente.
 *
 * Colecciones:
 *   mantenimiento_config/general   { subestaciones: [{ id, nombre, encargado }],
 *                                    personal: ['Nombre', …], actividades: ['…'] }
 *                                    (lo maneja la oficina; lo leen todos)
 *   mantenimiento_jornadas/{id}     una por jornada (ver campos en NUEVA)
 *   mantenimiento_firmas/{id}       mismo id que la jornada: { creadaPor, firmas: { nombre: 'data:image/png…' } }
 *                                    aparte para que la lista de jornadas no cargue las imágenes
 */
import { db } from './firebase.js';

export const AREA = 'Mantenimiento';
export const COL_JORNADAS = 'mantenimiento_jornadas';
export const COL_FIRMAS = 'mantenimiento_firmas';
const CONFIG = () => db.collection('mantenimiento_config').doc('general');

export const ACTIVIDADES_DEFECTO = [
  'Corte de maleza con motoguadaña', 'Soplado de maleza', 'Recolección de maleza',
  'Barrido', 'Poda', 'Pintura de casetas', 'Sellado de casas de medidores', 'Limpieza general',
];
export const MOMENTOS = [
  { k: 'antes',   txt: 'Antes' },
  { k: 'durante', txt: 'Durante' },
  { k: 'despues', txt: 'Después' },
];

function normalizar(d = {}) {
  const subestaciones = (Array.isArray(d.subestaciones) ? d.subestaciones : [])
    .filter(s => s && s.nombre).map(s => ({ id: String(s.id || s.nombre), nombre: String(s.nombre), encargado: String(s.encargado || '') }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const limpio = a => [...new Set((Array.isArray(a) ? a : []).map(x => String(x || '').trim()).filter(Boolean))];
  const personal = limpio(d.personal).sort((a, b) => a.localeCompare(b, 'es'));
  const actividades = limpio(d.actividades);
  return { subestaciones, personal, actividades: actividades.length ? actividades : [...ACTIVIDADES_DEFECTO] };
}

/** cb(config) cada vez que cambia. Devuelve la función para dejar de escuchar. */
export function suscribirConfig(cb) {
  return CONFIG().onSnapshot(s => cb(normalizar(s.exists ? s.data() : {})), err => {
    console.warn('[mantenimiento] config:', err.message);
    cb(normalizar({}));
  });
}
export function guardarConfig(cambios) {
  return CONFIG().set(cambios, { merge: true });
}

// 'AAAA-MM-DD' de una fecha local
export function claveDia(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
// 'AAAA-MM-DD' -> '04/12/2026'
export function fechaTexto(clave) {
  const m = String(clave || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}
// 'AAAA-MM-DD' -> 'viernes 4 de diciembre'
export function fechaLarga(clave) {
  const m = String(clave || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const t = new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
// '07:45' de un número de milisegundos o Timestamp
export function horaTexto(v) {
  const ms = typeof v === 'number' ? v : v?.toMillis?.() ?? (v?.seconds ? v.seconds * 1000 : null);
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Actividades de una jornada en una lista (las marcadas + las escritas a mano). */
export function listaActividades(j) {
  const otras = String(j?.otrasActividades || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
  return [...(Array.isArray(j?.actividades) ? j.actividades : []), ...otras];
}
