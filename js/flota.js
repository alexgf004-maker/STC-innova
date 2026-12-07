/**
 * js/flota.js
 * Lista ÚNICA de vehículos y motos de toda la empresa: la usan todas las áreas
 * (un vehículo de Cambios puede salir mañana con Mantenimiento o Caracterización).
 *   revision_config/flota = { vehiculos: [{ id, nombre, tipo: 'vehiculo' | 'moto', modelo }] }
 * Las motos van solo con su placa (sin marca ni modelo: lo pidió la oficina); el
 * modelo es opcional y solo para los vehículos.
 * nombre: equipo N° o placa. La maneja la oficina en Revisión de vehículos, Ajustes
 * (misma lista en todas las áreas). La revisión de vehículo (Cambios, Mantenimiento)
 * elige de los 'vehiculo'; el checklist de moto (Factibilidades), de las 'moto'.
 * El kilometraje es por vehículo, no por área (js/kilometraje.js).
 *
 * Antes cada área tenía su lista (revision_config/CAMBIOS.vehiculos,
 * mantenimiento_config/general.vehiculos, revision_config/Factibilidades.motos):
 * mientras no exista la lista única se arma juntándolas (sin repetir), y la
 * oficina la guarda así la primera vez que abre la página (guardarFlotaInicial).
 */
import { db } from './firebase.js';

export const refFlota = () => db.collection('revision_config').doc('flota');
export const TIPOS = [{ k: 'vehiculo', txt: 'Vehículo' }, { k: 'moto', txt: 'Moto' }];
export const idDeNombre = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Lista limpia y ordenada: [{ id, nombre, tipo, modelo }]. */
export function normalizarFlota(lista) {
  const vistos = new Set();
  return (Array.isArray(lista) ? lista : [])
    .filter(v => v && v.nombre)
    .map(v => ({ id: String(v.id || idDeNombre(v.nombre)), nombre: String(v.nombre), tipo: v.tipo === 'moto' ? 'moto' : 'vehiculo', modelo: v.tipo === 'moto' ? '' : String(v.modelo || '') }))
    .filter(v => (vistos.has(v.id) ? false : vistos.add(v.id)))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
}

// Las listas de antes, juntas (para el primer uso)
async function listasViejas() {
  const leer = ref => ref.get().then(s => (s.exists ? s.data() : {})).catch(() => ({}));
  const [cm, mn, fb] = await Promise.all([
    leer(db.collection('revision_config').doc('CAMBIOS')),
    leer(db.collection('mantenimiento_config').doc('general')),
    leer(db.collection('revision_config').doc('Factibilidades')),
  ]);
  return normalizarFlota([
    ...(cm.vehiculos || []).map(v => ({ ...v, tipo: 'vehiculo' })),
    ...(mn.vehiculos || []).map(v => ({ ...v, tipo: 'vehiculo' })),
    ...(fb.motos || []).map(m => ({ id: m.id, nombre: m.placa, tipo: 'moto' })),
  ]);
}

/** La lista única (o, si todavía no existe, las de antes juntas). */
export async function leerFlota() {
  try {
    const s = await refFlota().get();
    if (s.exists && Array.isArray(s.data().vehiculos)) return normalizarFlota(s.data().vehiculos);
  } catch {}
  return listasViejas();
}

/** cb(lista) cada vez que cambia. Devuelve la función para dejar de escuchar. */
export function suscribirFlota(cb) {
  return refFlota().onSnapshot(s => {
    if (s.exists && Array.isArray(s.data().vehiculos)) cb(normalizarFlota(s.data().vehiculos));
    else listasViejas().then(cb);
  }, () => listasViejas().then(cb));
}

/** La oficina guarda la lista única la primera vez (juntando las de antes). */
export async function guardarFlotaInicial() {
  const s = await refFlota().get();
  if (s.exists && Array.isArray(s.data().vehiculos)) return false;
  await refFlota().set({ vehiculos: await listasViejas() }, { merge: true });
  return true;
}

export const guardarFlota = lista => refFlota().set({ vehiculos: normalizarFlota(lista) }, { merge: true });

/** Solo los de un tipo, con la forma que usan los formularios. */
export const vehiculosDe = flota => flota.filter(v => v.tipo === 'vehiculo').map(v => ({ id: v.id, nombre: v.nombre, modelo: v.modelo }));
export const motosDe = flota => flota.filter(v => v.tipo === 'moto')
  .map(v => ({ id: v.id, placa: v.nombre, nombre: v.nombre }));
