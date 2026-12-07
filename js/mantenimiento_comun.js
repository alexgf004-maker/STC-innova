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
 *   mantenimiento_config/general   { subestaciones: [{ id, nombre }],
 *                                    personal: ['Nombre', …], actividades: ['…'],
 *                                    encargado: { uid, nombre } | null }
 *                                    encargado = el encargado de la cuadrilla que nombra la
 *                                    oficina (Ajustes): solo él inicia jornadas; los demás
 *                                    solo firman. Sin nombrar: cualquiera del área (como antes).
 *                                    (lo maneja la oficina; lo leen todos)
 *   mantenimiento_jornadas/{id}     una por día y subestación: subestación, encargado/a de la
 *                                    subestación (uno del personal presente), llegada,
 *                                    salida, actividades, observaciones, fotos, estado 'abierta'|'cerrada',
 *                                    personal [{ uid, nombre } | { nombre, sinUsuario }], personalUids,
 *                                    trabajoId, diaTrabajo, trabajoEstado 'sigue'|'terminado'
 *   mantenimiento_trabajos/{id}     el trabajo en una subestación, que puede tomar varios días:
 *                                    { subestacion, subestacionId, estado 'en_curso'|'terminado', inicio, fin,
 *                                      dias: ['AAAA-MM-DD'], jornadas: [ids] }
 *   mantenimiento_firmas/{jornada}_{uid}  la firma de cada persona, que firma desde SU teléfono:
 *                                    { jornadaId, uid, nombre, creadaPor (el encargado), imagen, firmadoEn }
 *                                    aparte para que la lista de jornadas no cargue las imágenes
 * El personal que firma son los usuarios asignados hoy al área Mantenimiento
 * (Usuarios); quien no tiene usuario se anota en "Otros", sin firma.
 *
 * Revisión de vehículo (antes de salir, obligatoria para iniciar la jornada):
 *   mantenimiento_revisiones/{fecha}_{vehiculoId}  una por vehículo al día (el id
 *     lo garantiza); la llena cualquiera de la cuadrilla. Es la hoja "Check list
 *     Cuadrilla" de papel: { fecha, vehiculoId, vehiculo (equipo N°),
 *     puntos: [{ nombre, ok }], comentarios, herramientas: [{ nombre, cantidad, ok }],
 *     revisadoPor, revisadoPorNombre, revisadaEn }
 *   Los vehículos, los puntos y las herramientas los maneja la oficina en Ajustes.
 */
import { db } from './firebase.js';

export const AREA = 'Mantenimiento';
export const COL_JORNADAS = 'mantenimiento_jornadas';
export const COL_FIRMAS = 'mantenimiento_firmas';
export const COL_TRABAJOS = 'mantenimiento_trabajos';
export const COL_REVISIONES = 'mantenimiento_revisiones';
export const idFirma = (jornadaId, uid) => `${jornadaId}_${uid}`;
export const idRevision = (fecha, vehiculoId) => `${fecha}_${vehiculoId}`;
const CONFIG = () => db.collection('mantenimiento_config').doc('general');

// Los 32 puntos del formato "MANTENIMIENTO DE SUBESTACIONES" (Plan_de_Mantenimiento.xlsx
// de la oficina), en su orden y con su texto: 1 es la sección I - Seguridad (Sí / No) y
// 2 a 32 la II - Mantenimiento (Sí / No / N/A). Son también las actividades de la jornada.
export const PUNTOS_FORMATO = [
  'Charla de seguridad',
  'Corte de maleza con Motoguadaña',
  'Corte de maleza con herramienta de jardin',
  'Aplicación de herbicida según requerimiento',
  'Limpieza de canaletas y drenajes de Subestación',
  'Barrido de maleza de Subestación',
  'Recolección y clasificación de residuos o desechos orgánicos',
  'Limpieza de Caseta de Control',
  'Pintura de caseta de control',
  'Limpieza de ventanas de Sala de Control',
  'Limpieza de Cuarto de Baterias',
  'Pintura de Cuarto de Baterias',
  'Engrase de bisagras de portón y puertas',
  'Pintura de portón de entrada a Subestación',
  'Pintura de puertas de Sala de Control y Cuartos de Baterías',
  'Pintura de tapaderas de pozos de visita',
  'Pintura de contorno de área de la Subestación',
  'Limpieza de baño',
  'Desague de cisterna recolectora de aceite de transformador',
  'Verificación de estado de protección perimetral de la Subestación',
  'Verificación de buen funcionamiento de aire acondicionado de Sala de Control',
  'Verificación de buen estado de Sistema de extinción de fuego',
  'Verificación de buen estado de Señales de Advertencia y Seguridad',
  'Verificación de buen estado de chorros y control de fugas de agua en Subestaciones con agua potable',
  'Verificación de buen estado de tomacorrientes de Sala de Control',
  'Verificación de buen estado de tomacorrientes de Cuarto de Baterias',
  'Verificación de buen estado de puertas y ventanas',
  'Verificación de buen estado de luminarias de Sala de Control y Cuarto de Baterías',
  'Verificación de Lámparas encendidas permanentemente dentro de la Subestación.',
  'Verificación de cisterna o tanque de captación de agua potable',
  'Verificación de agua potable en cisterna y/o tanque de captación de agua',
  'Elaborar informe del trabajo realizado',
];
export const ACTIVIDADES_DEFECTO = [...PUNTOS_FORMATO];
// La lista base de antes: si la oficina nunca la cambió, se toma la nueva
const ACTIVIDADES_VIEJAS = ['Corte de maleza con motoguadaña', 'Soplado de maleza', 'Recolección de maleza',
  'Barrido', 'Poda', 'Pintura de casetas', 'Sellado de casas de medidores', 'Limpieza general'];
/** Para comparar actividades sin importar mayúsculas, tildes ni signos. */
export const claveActividad = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
// Hoja "Check list Cuadrilla": revisión de vehículo y de equipos y herramientas
export const PUNTOS_VEHICULO_DEFECTO = [
  'Nivel de aceite', 'Nivel de agua', 'Nivel de líquido de frenos', 'Nivel de líquido de clutch',
  'Revisión visual de llantas', 'Vale de combustible', 'Frenos', 'Embrague', 'Freno de mano',
];
// Lista de subestaciones que pasó la oficina: "Subestación" + nombre, sin el número
// (en su hoja venían como "S/E 200 ATEOS"). En Ajustes un botón agrega las que
// falten a mantenimiento_config/general (sin repetir) y renombra las "S/E ..." viejas.
export const SUBESTACIONES_LISTA = [
  'NUEVO CUSCATLAN', 'CUCUMACAYAN', 'SUR', 'MONSERRAT', 'SAN VICENTE', 'ZACATECOLUCA', 'EL CHORRERON', 'SAN BARTOLO',
  'NEJAPA', 'SAN MARCOS', 'COMALAPA', 'MELARA', 'SAN MARCELINO', 'LOS BLANCOS', 'EL PEDREGAL', 'SANTO DOMINGO',
  'SAN EMILIO', 'ATIOCOYO', 'SITIO EL NIÑO', 'ATEOS', 'NUETA', 'OLOCUILTA', 'LOURDES', 'QUEZALTEPEQUE', 'MASAJAPA',
  'SANTO TOMAS', 'CORINCA', 'ETESAL OPICO', 'EL VOLCAN',
].map(n => `Subestación ${n}`).concat(['S/P PLANTEL CENTRAL', 'R/V JAYAQUE']);
// Para comparar nombres sin importar mayúsculas, tildes, signos, el "S/E" o
// "Subestación" del inicio ni el número: "S/E 200 Ateos" = "Subestación ATEOS" = "Ateos"
export const claveSubestacion = n => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  .replace(/^\s*(S\s*\/\s*E\s*\/?|SUBESTACION)\s*/, '').replace(/^\d+\s+/, '').replace(/[^A-Z0-9]+/g, '');
// Las que se escribieron como "S/E ..." se renombran a la forma de la lista
export const esNombreSE = n => /^\s*S\s*\/\s*E\b/i.test(String(n || ''));

export const HERRAMIENTAS_DEFECTO = [
  'Moto guadaña', 'Bomba achicadora', 'Escoba plástica', 'Escoba metálica', 'Rastrillo con palo', 'Trapeador',
  'Trapos para trapear (mopa)', 'Waipe', 'Pintura N.º 1244', 'Pintura N.º 1248', 'Pintura roja', 'Pintura amarilla',
  'Pintura negra', 'Brochas', 'Thinner', 'Solvente', 'Herbicida K-Tionic', 'Herbicida glifosato', 'Herbicida paraquat',
  'Herbicida Gramoxone', 'Pico', 'Bomba para aplicar herbicida', 'Termo con agua', 'Galón de gasolina', 'Aceite Stihl',
  'Cuma', 'Machete', 'Hilo para motoguadaña', 'EPP', 'Llaves de subestaciones',
  'Mangueras para bomba achicadora', 'Escalera pequeña', 'Escalera grande', 'Bolsas', 'Sopladora', 'Papel higiénico', 'Caja roja completa',
];

export const MOMENTOS = [
  { k: 'antes',   txt: 'Antes' },
  { k: 'durante', txt: 'Durante' },
  { k: 'despues', txt: 'Después' },
];

function normalizar(d = {}) {
  const subestaciones = (Array.isArray(d.subestaciones) ? d.subestaciones : [])
    .filter(s => s && s.nombre).map(s => ({ id: String(s.id || s.nombre), nombre: String(s.nombre) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  const limpio = a => [...new Set((Array.isArray(a) ? a : []).map(x => String(x || '').trim()).filter(Boolean))];
  const personal = limpio(d.personal).sort((a, b) => a.localeCompare(b, 'es'));
  let actividades = limpio(d.actividades);
  if (actividades.length === ACTIVIDADES_VIEJAS.length && actividades.every((a, i) => a === ACTIVIDADES_VIEJAS[i])) actividades = [];
  const vehiculos = (Array.isArray(d.vehiculos) ? d.vehiculos : [])
    .filter(v => v && v.nombre).map(v => ({ id: String(v.id || v.nombre), nombre: String(v.nombre) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  const puntos = limpio(d.puntosVehiculo), herr = limpio(d.herramientas);
  return {
    subestaciones, personal, actividades: actividades.length ? actividades : [...ACTIVIDADES_DEFECTO],
    vehiculos, puntosVehiculo: puntos.length ? puntos : [...PUNTOS_VEHICULO_DEFECTO],
    herramientas: herr.length ? herr : [...HERRAMIENTAS_DEFECTO],
    revisionActiva: d.revisionActiva !== false,   // el admin la apaga en Revisión de vehículos
    encargado: d.encargado && d.encargado.uid ? { uid: String(d.encargado.uid), nombre: String(d.encargado.nombre || '') } : null,
  };
}
/** ¿Esta persona puede iniciar jornadas? (el encargado nombrado, o cualquiera si no hay) */
export const puedeIniciarJornada = (cfg, uid) => !cfg?.encargado || cfg.encargado.uid === uid;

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

/** Usuarios asignados al área Mantenimiento (los que pueden firmar). Filtra por área (ver CLAUDE.md). */
export async function personalAsignado() {
  const snap = await db.collection('users').where('asignacionActual.area', '==', AREA).get();
  return snap.docs.map(d => ({ uid: d.id, nombre: d.data().displayName || d.data().username || 'Sin nombre', active: d.data().active }))
    .filter(u => u.active !== false)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/**
 * Firmas de una jornada: { uid: { imagen, firmadoEn, nombre } }.
 * `creadaPor`: el encargado (las reglas solo le dejan leer las de sus jornadas);
 * la oficina lo omite. Incluye las firmas del formato anterior (por nombre).
 */
export async function leerFirmas(jornadaId, creadaPor) {
  let q = db.collection(COL_FIRMAS).where('jornadaId', '==', jornadaId);
  if (creadaPor) q = q.where('creadaPor', '==', creadaPor);
  const out = {};
  const snap = await q.get();
  snap.docs.forEach(d => { const x = d.data(); out[x.uid] = { imagen: x.imagen, firmadoEn: x.firmadoEn, nombre: x.nombre }; });
  if (!creadaPor) {
    try {
      const vieja = await db.collection(COL_FIRMAS).doc(jornadaId).get();
      if (vieja.exists) Object.entries(vieja.data().firmas || {}).forEach(([nombre, imagen]) => { out['nombre:' + nombre] = { imagen, nombre }; });
    } catch {}
  }
  return out;
}
/** Firma de una persona de la jornada (por uid o, en el formato anterior, por nombre). */
export const firmaDe = (firmas, p) => (p.uid && firmas[p.uid]) || firmas['nombre:' + p.nombre] || null;

/** Texto "Día 2 del trabajo" / "Día 1" de una jornada. */
export const textoDia = j => j?.diaTrabajo ? `Día ${j.diaTrabajo}` : '';

/**
 * Quiénes faltan por firmar una revisión de vehículo: r.personal [{ uid, nombre }]
 * contra r.firmas { uid: { nombre, imagen, firmadoEn } }. Las revisiones de antes
 * de las firmas (sin personal) no piden firmas.
 */
export function faltanFirmas(r) {
  const firmas = r?.firmas || {};
  return (Array.isArray(r?.personal) ? r.personal : []).filter(p => p?.uid && !firmas[p.uid]);
}

/** Fallas de una revisión: los puntos, herramientas y EPP (moto) marcados "No". */
export function fallasRevision(r) {
  return [...(r?.puntos || []).filter(p => p.ok === false).map(p => p.nombre),
    ...(r?.herramientas || []).filter(h => h.ok === false).map(h => h.nombre),
    ...(r?.epp || []).filter(h => h.ok === false).map(h => h.nombre)];
}
