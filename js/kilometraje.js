/**
 * js/kilometraje.js
 * Kilometraje de los vehículos (y motos) en la revisión antes de salir.
 * Cada vehículo guarda su ÚLTIMO kilometraje en vehiculos_km/{vehiculoId} (por
 * vehículo, NO por área: la lista de vehículos es una sola, js/flota.js; "area"
 * dice qué área lo usó la última vez):
 *   { area, vehiculoId, vehiculo, km, fecha, revisionId, uid, nombre, actualizadoEn }
 * El nuevo no puede ser menor (lo revisa la app y lo exige la regla de
 * Firestore); si sube mucho de golpe (SALTO_GRANDE) se pide confirmarlo, por
 * si es un error de dedo. La oficina puede corregirlo (Revisión de vehículos,
 * pestaña Kilometraje). Cada revisión guarda además kilometraje y kmAnterior,
 * para ver lo recorrido día a día.
 * Áreas que lo piden: 'CAMBIOS', 'Caracterizacion', 'Reclamos', 'AMI', 'Mantenimiento', 'Factibilidades' (motos).
 */
import { db } from './firebase.js';

export const COL_KM = 'vehiculos_km';
export const SALTO_GRANDE = 1000;   // km de más que piden confirmación
// Topes de la regla de Firestore (vehiculos_km): más de esto de un día a otro es un
// error de dedo y trabaría el vehículo; si es real, la oficina lo corrige.
export const SALTO_MAXIMO = 20000;
export const KM_MAXIMO = 2000000;
const ESPERA_MS = 4000;

export const refKm = vehiculoId => db.collection(COL_KM).doc(String(vehiculoId));
export const textoKm = n => (n == null || n === '' ? '' : `${Number(n).toLocaleString('es-SV')} km`);

/**
 * Último kilometraje de un vehículo: { km, fecha, nombre } o null si no tiene.
 * Si no se puede leer (sin señal), devuelve undefined: no se sabe.
 */
export async function leerUltimoKm(vehiculoId) {
  if (!vehiculoId) return null;
  try {
    const s = await Promise.race([
      refKm(vehiculoId).get(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('tardó demasiado')), ESPERA_MS)),
    ]);
    return s.exists ? s.data() : null;
  } catch (err) {
    console.warn('[kilometraje] no se pudo leer el último:', err.message);
    return undefined;
  }
}

/**
 * Revisa el kilometraje escrito contra el último:
 *   { error } si falta o es menor; { confirmar } si sube mucho; {} si está bien.
 */
export function validarKm(texto, ultimo) {
  if (texto === '' || texto == null || !/^\d+$/.test(String(texto))) return { error: 'Escribe el kilometraje' };
  const km = +texto;
  if (km > KM_MAXIMO) return { error: 'Ese kilometraje es demasiado alto. Revisa el número.' };
  if (ultimo && ultimo.km != null && km < ultimo.km) {
    return { error: `El kilometraje no puede ser menor al último registrado (${textoKm(ultimo.km)}${ultimo.fecha ? `, ${fechaCorta(ultimo.fecha)}` : ''})` };
  }
  if (ultimo && ultimo.km != null && km - ultimo.km > SALTO_MAXIMO) {
    return { error: `Son ${textoKm(km - ultimo.km)} más que la última vez (${textoKm(ultimo.km)}). Revisa el número; si de verdad es ese, pide a la oficina que corrija el último kilometraje.` };
  }
  if (ultimo && ultimo.km != null && km - ultimo.km > SALTO_GRANDE) {
    return { confirmar: `Son ${textoKm(km - ultimo.km)} más que la última vez (${textoKm(ultimo.km)}${ultimo.fecha ? ` el ${fechaCorta(ultimo.fecha)}` : ''}). ¿Está bien el número?` };
  }
  return {};
}

// 'AAAA-MM-DD' -> '06/12'
const fechaCorta = f => { const m = String(f || '').match(/^\d{4}-(\d{2})-(\d{2})$/); return m ? `${m[2]}/${m[1]}` : ''; };

/** Texto del último kilometraje para mostrar debajo del campo. */
export function textoUltimo(ultimo) {
  if (ultimo === undefined) return 'Sin señal: no se pudo ver el último kilometraje.';
  if (!ultimo) return 'Primer registro de este vehículo.';
  return `Último: ${textoKm(ultimo.km)}${ultimo.fecha ? ` · ${fechaCorta(ultimo.fecha)}` : ''}${ultimo.nombre ? ` · ${ultimo.nombre}` : ''}. El de hoy no puede ser menor.`;
}

/** Datos del último kilometraje que se guardan junto con la revisión (en el mismo batch). */
export function datosKm({ area, vehiculoId, vehiculo, km, fecha, revisionId, session }) {
  return {
    area, vehiculoId, vehiculo: vehiculo || '', km, fecha, revisionId,
    uid: session.uid, nombre: session.displayName || '', actualizadoEn: Date.now(),
  };
}
