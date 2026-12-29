/**
 * js/revision_vehiculo.js
 * Revisión de vehículo antes de salir para las áreas de parejas. Por ahora
 * Cambio de medidores (hoja "Check list Parejas" de papel): los 9 puntos del
 * vehículo con Sí/No y comentarios, y 57 herramientas y equipo de seguridad
 * con cantidad y Sí/No. Sin la sección de materiales (se controla en Bodega).
 *
 * Una por pareja al día: cambios_revisiones/{fecha}_{pareja}; la llena
 * cualquiera de los dos y FIRMAN LOS DOS (cada uno desde su teléfono): las
 * órdenes y el mapa se abren cuando está la última firma.
 * Obligatoria: el router no deja entrar a Órdenes ni Mapa sin ella
 * (faltaRevision / pantallaPendiente). Si no se puede comprobar (sin señal,
 * sin permiso en las reglas, tarda mucho) NO se bloquea: nunca dejar a una
 * pareja sin poder trabajar por una falla técnica.
 *
 * Config de la oficina: revision_config/{AREA} = { vehiculos, puntosVehiculo, herramientas }.
 * El formulario es el de Mantenimiento (views/mantenimiento_revision.js).
 *
 * Factibilidades usa motocicleta: "Checklist de motocicleta" (inspección
 * preoperacional): moto (placa y modelo de la lista de la oficina), kilometraje,
 * 20 elementos con OK / No OK y comentario, 7 de EPP con Sí / No y observación,
 * observaciones generales, resultado general (apta / requiere mantenimiento /
 * no apta) y la firma del conductor. Una por técnico al día:
 * factibilidades_revisiones/{fecha}_{uid}. Bloquea Órdenes y Mapa igual que
 * Cambios; "No apta" NO bloquea más: se registra y la oficina lo ve en rojo.
 * Config: revision_config/Factibilidades = { motos: [{ id, placa, modelo }], puntosMoto, epp }.
 * Formulario: views/revision_moto.js.
 *
 * Interruptor del admin: revisionActiva en la config de cada área
 * (revision_config/{AREA}, y mantenimiento_config/general para Mantenimiento).
 * Si es false, a los técnicos de esa área no se les pide nada: sin bloqueo ni
 * aviso. Si no está, la revisión está activa.
 */
import { ponerCuadro } from './tablero.js';
import { db } from './firebase.js';
import { escapeHtml } from './ui.js';
import { claveDia, PUNTOS_VEHICULO_DEFECTO, HERRAMIENTAS_DEFECTO, COL_REVISIONES, faltanFirmas } from './mantenimiento_comun.js';
import { leerFlota, vehiculosDe, motosDe } from './flota.js';
import { esConsultaTransformadores } from './transformadores.js';
import { tarjetaPrimero, candadosMenu } from './aviso_revision.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const ESPERA_MS = 4000;

// Hoja "Check list Parejas": revisión de equipos y herramientas
export const HERRAMIENTAS_PAREJAS = [
  'Arnés de tipo H', 'Barbiquejo Bullard', 'Bolsa de lona para guante aislado a 1000 V', 'Bolso porta herramienta 16" nylon',
  'Bolsa curva para visor facial', 'Bolsa porta lentes', 'Botiquín para vehículo', 'Broca concreto F 1/4"', 'Brocha cerda de 2" Plus',
  'Capa para lluvia Truper', 'Casco de seguridad', 'Cepillo de alambre 3 x 15 hileras con mango', 'Cincho para talín',
  'Cinta de señalización', 'Cinturón de seguridad', 'Conos de seguridad 28"', 'Correaje para cinturón de seguridad', 'Cortafrío',
  'Cuerda de anclaje', 'Cuerda de vida', 'Desatornillador cubo de 1/2', "Escalera de 12'", "Escalera de 2'", "Escalera de 28' extensible",
  "Escalera de 8'", "Escalera de 24' extensible", 'Extintor para vehículo', 'Guante cuero lona M/C Mustang T-L', 'Guante de algodón',
  'Guantes aislados a 1000 V', 'Juego de dados para nicopresadora', 'Juego de destornilladores aislados 1000 V', 'Lazo perlón de 1/2',
  'Lazo perlón de 3/8', 'Lentes binoculares 10 x 25', 'Lentes de seguridad claros', 'Lentes de seguridad oscuros',
  'Lima triangular machete 6"', 'Llave Allen 8 mm', 'Linterna de casco LED', 'Llave cangreja 8" cromada', 'Machete pulido 24" remachado',
  'Martillo de hule 16 oz mango fibra de vidrio', 'Navaja para instalador', 'Nicopresadora MD6', 'Pinza corte diagonal',
  'Portavisor plástico Bullard', 'Protector de cuero para guante aislado a 1000 V',
  'Sierra con marco ajustable Stanley #15', 'Taladro DeWalt', 'Talín', 'Tenazas de 9" aisladas hasta 600 V', 'Tenaza amperimétrica 1000 V',
  'Termo 5 galones plástico', 'Vaina machete cerrada 24" cuero', 'Visor de policarbonato Bullard', 'Botas de hule para lluvia',
];

// Hoja "Checklist de motocicleta": inspección de la moto y EPP
export const PUNTOS_MOTO = [
  'Llantas (estado y presión)', 'Frenos delantero y trasero', 'Luces (delantera, trasera, direccionales)', 'Claxon', 'Espejos',
  'Suspensión (fugas o daños)', 'Cadena / transmisión (tensión y lubricación)', 'Motor (fugas de aceite o combustible)',
  'Nivel de aceite del motor', 'Refrigerante (si aplica)', 'Filtro de aire', 'Escape (fugas o daños)', 'Cables y conexiones eléctricas',
  'Manubrio y controles (acelerador, embrague, freno)', 'Batería (carga y terminales)', 'Caballete / soporte',
  'Placa y documentos (vigentes)', 'Estado general de la carrocería', 'Instrumentos (velocímetro, testigos)', 'Otros',
];
export const EPP_MOTO = [
  'Casco certificado y ajustado', 'Chaqueta o chamarra de protección', 'Guantes', 'Pantalón de protección',
  'Botas o calzado cerrado', 'Chaleco reflectante (si aplica)', 'Protección adicional (rodilleras, coderas, etc.)',
];
// Resultado general de la moto (cls: color en la app)
export const RESULTADOS_MOTO = [
  { k: 'apta', txt: 'Apta para circular', corto: 'Apta', cls: 'ok' },
  { k: 'mantenimiento', txt: 'Requiere mantenimiento', corto: 'Requiere mant.', cls: 'warn' },
  { k: 'no_apta', txt: 'No apta (no circular)', corto: 'No apta', cls: 'crit' },
];
export const resultadoMoto = k => RESULTADOS_MOTO.find(x => x.k === k) || null;
// "No aplica" solo donde tiene sentido: los elementos que dicen "(si aplica)" y
// "Otros" (también los que la oficina agregue así en Ajustes). En la revisión
// se guarda ok: 'na'; no cuenta como falla.
export const admiteNoAplica = nombre => /si aplica/i.test(nombre) || /^otros?$/i.test(String(nombre).trim());

// Áreas con revisión obligatoria antes de ver Órdenes y Mapa.
//   por 'pareja': una por pareja al día (la llena cualquiera de los dos)
//   por 'tecnico': una por técnico al día (cada uno con su moto)
export const AREAS_REVISION = {
  CAMBIOS: { col: 'cambios_revisiones', nombre: 'Cambio de medidores', por: 'pareja', herramientas: HERRAMIENTAS_PAREJAS, tabs: ['cambios', 'mapa'] },
  // Caracterización, Reclamos y AMI: la misma revisión de Cambios (hoja de parejas), cada una con su colección y sus Ajustes
  Caracterizacion: { col: 'caracterizacion_revisiones', nombre: 'Caracterización', por: 'pareja', herramientas: HERRAMIENTAS_PAREJAS, tabs: ['caracterizacion', 'caracterizacion_mapa'] },
  Reclamos: { col: 'reclamos_revisiones', nombre: 'Reclamos SIGET', por: 'pareja', herramientas: HERRAMIENTAS_PAREJAS, tabs: ['reclamos'] },
  AMI: { col: 'ami_revisiones', nombre: 'AMI', por: 'pareja', herramientas: HERRAMIENTAS_PAREJAS, tabs: ['ami', 'ami_mapa'] },
  Factibilidades: { col: 'factibilidades_revisiones', nombre: 'Factibilidades', por: 'tecnico', tipo: 'moto', tabs: ['factibilidades', 'factibilidades_mapa'] },
};

/**
 * Áreas cuya revisión de vehículo ve y administra la oficina en un solo lugar:
 * Inicio de oficina, Gestión, "Revisión de vehículos" (views/revisiones.js), con
 * un selector de área arriba. Para sumar un área nueva a esa página basta con
 * agregarla aquí (el formulario y el bloqueo del lado del técnico van aparte):
 *   area          el valor de asignacionActual.area
 *   nombre, cls   cómo se llama el área y su tema de colores (corto: el nombre en el selector, si es largo)
 *   col           la colección de sus revisiones (un documento por revisión, con fecha 'AAAA-MM-DD')
 *   por           'pareja': una por pareja al día (id fecha_pareja, ver idRevisionPareja)
 *                 'tecnico': una por técnico al día (id fecha_uid, ver idRevisionTecnico)
 *                 'vehiculo': una por vehículo al día (campo vehiculoId)
 *   tipo          'moto': el checklist de motocicleta (otra hoja, otros Ajustes y otro PDF)
 *   config        el documento { vehiculos, puntosVehiculo, herramientas } que maneja la oficina
 *   herramientas  la lista de la hoja de papel (para "Restaurar")
 *   alBorrar      qué pasa si la oficina borra una revisión
 */
export const REVISIONES_OFICINA = [
  { area: 'CAMBIOS', nombre: 'Cambio de medidores', cls: 'cm', color: '#2dd4bf', col: 'cambios_revisiones', por: 'pareja',
    config: () => refConfig('CAMBIOS'), herramientas: HERRAMIENTAS_PAREJAS,
    alBorrar: 'La pareja tendrá que hacerla de nuevo para ver sus órdenes y el mapa.' },
  { area: 'Caracterizacion', nombre: 'Caracterización', cls: 'cr', color: '#f87171', col: 'caracterizacion_revisiones', por: 'pareja',
    config: () => refConfig('Caracterizacion'), herramientas: HERRAMIENTAS_PAREJAS,
    alBorrar: 'La pareja tendrá que hacerla de nuevo para ver sus órdenes y el mapa.' },
  { area: 'Reclamos', nombre: 'Reclamos SIGET', corto: 'Reclamos', cls: 'rc', color: '#fbbf24', col: 'reclamos_revisiones', por: 'pareja',
    config: () => refConfig('Reclamos'), herramientas: HERRAMIENTAS_PAREJAS,
    alBorrar: 'La pareja tendrá que hacerla de nuevo para ver sus reclamos.' },
  { area: 'AMI', nombre: 'AMI', cls: 'am', color: '#a78bfa', col: 'ami_revisiones', por: 'pareja',
    config: () => refConfig('AMI'), herramientas: HERRAMIENTAS_PAREJAS,
    alBorrar: 'La pareja tendrá que hacerla de nuevo para ver sus órdenes y el mapa.' },
  { area: 'Factibilidades', nombre: 'Factibilidades', cls: 'fb', color: '#f472b6', col: 'factibilidades_revisiones', por: 'tecnico', tipo: 'moto',
    config: () => refConfig('Factibilidades'),
    alBorrar: 'El técnico tendrá que llenarlo de nuevo para ver sus órdenes y el mapa.' },
  { area: 'Mantenimiento', nombre: 'Mantenimiento no eléctrico', corto: 'Mantenimiento', cls: 'mn', color: '#fb8c5a', col: COL_REVISIONES, por: 'vehiculo',
    config: () => db.collection('mantenimiento_config').doc('general'), herramientas: HERRAMIENTAS_DEFECTO,
    alBorrar: 'La cuadrilla tendrá que hacerla de nuevo para iniciar la jornada.',
    nota: 'Son las mismas listas de Mantenimiento, Ajustes: lo que cambies aquí se ve también allá.' },
];
const herramientasBase = area => (AREAS_REVISION[area] || REVISIONES_OFICINA.find(a => a.area === area))?.herramientas || [];

const parejaId = destino => String(destino || 'sin-pareja').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const idRevisionPareja = (fecha, destino) => `${fecha}_${parejaId(destino)}`;

/**
 * La oficina cambió a un técnico de pareja (Usuarios): la revisión de HOY de
 * cada pareja sigue a quienes van en ella, para no tener que borrarla.
 *   · Sale de la de su pareja anterior si no la había firmado (si ya firmó,
 *     su firma se queda en el formato).
 *   · Entra a la de su pareja nueva, si ya está hecha, y la firma desde su
 *     teléfono (soloMiFirma en las reglas lo deja: queda en personalUids).
 * Solo las áreas por pareja (Cambios, Caracterización, Reclamos, AMI). Lo escribe la
 * oficina (las reglas dejan a admin y asistente). Devuelve los avisos.
 */
export async function moverEnRevisionesHoy(uid, nombre, antes, despues) {
  if (antes?.area === despues?.area && antes?.destino === despues?.destino) return [];
  const fecha = claveDia(), avisos = [];
  const ajustar = async (asig, entra) => {
    const a = AREAS_REVISION[asig?.area];
    if (!a || a.por !== 'pareja' || !asig.destino) return;
    const ref = db.collection(a.col).doc(idRevisionPareja(fecha, asig.destino));
    await db.runTransaction(async tx => {
      const s = await tx.get(ref);
      if (!s.exists) return;
      const r = s.data();
      const personal = Array.isArray(r.personal) ? r.personal : [];
      const esta = personal.some(p => p?.uid === uid);
      let nuevo = null;
      if (entra && !esta) {
        nuevo = [...personal, { uid, nombre: nombre || 'Sin nombre' }];
        avisos.push(`Entra a la revisión de hoy de ${asig.destino}: le falta firmarla desde su teléfono.`);
      } else if (!entra && esta && !r.firmas?.[uid]) {
        nuevo = personal.filter(p => p?.uid !== uid);
        avisos.push(`Sale de la revisión de hoy de ${asig.destino} (no la había firmado).`);
      }
      if (nuevo) tx.update(ref, { personal: nuevo, personalUids: nuevo.map(p => p.uid) });
    });
  };
  // Si a un área le falta el permiso en las reglas de Firestore, no hay revisión que
  // mover ahí: no debe impedir pasar la de la otra
  const sinPermiso = err => { if (err.code !== 'permission-denied') throw err; console.warn('[revisión vehículo] sin permiso para moverla:', err.message); };
  await ajustar(antes, false).catch(sinPermiso);
  await ajustar(despues, true).catch(sinPermiso);
  return avisos;
}
export const idRevisionTecnico = (fecha, uid) => `${fecha}_${uid}`;

/** Config de la revisión de un área (con las listas de la hoja si la oficina no ha cambiado nada). */
export function normalizarConfig(area, d = {}) {
  if (AREAS_REVISION[area]?.tipo === 'moto') return normalizarConfigMoto(d);
  const limpio = a => [...new Set((Array.isArray(a) ? a : []).map(x => String(x || '').trim()).filter(Boolean))];
  const vehiculos = (Array.isArray(d.vehiculos) ? d.vehiculos : []).filter(v => v && v.nombre)
    .map(v => ({ id: String(v.id || v.nombre), nombre: String(v.nombre) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  const p = limpio(d.puntosVehiculo), h = limpio(d.herramientas);
  return { vehiculos, puntosVehiculo: p.length ? p : [...PUNTOS_VEHICULO_DEFECTO], herramientas: h.length ? h : [...herramientasBase(area)],
    revisionActiva: d.revisionActiva !== false };
}
/** Config del checklist de moto: motos (placa y modelo), elementos y EPP (los del papel si no hay). */
export function normalizarConfigMoto(d = {}) {
  const limpio = a => [...new Set((Array.isArray(a) ? a : []).map(x => String(x || '').trim()).filter(Boolean))];
  const motos = (Array.isArray(d.motos) ? d.motos : []).filter(m => m && m.placa)
    .map(m => ({ id: String(m.id || m.placa), placa: String(m.placa), modelo: String(m.modelo || '') }))
    .map(m => ({ ...m, nombre: m.modelo ? `${m.placa} · ${m.modelo}` : m.placa }))
    .sort((a, b) => a.placa.localeCompare(b.placa, 'es', { numeric: true }));
  const p = limpio(d.puntosMoto), e = limpio(d.epp);
  return { motos, puntosMoto: p.length ? p : [...PUNTOS_MOTO], epp: e.length ? e : [...EPP_MOTO], revisionActiva: d.revisionActiva !== false };
}
export const refConfig = area => db.collection('revision_config').doc(area);
export async function leerConfig(area) {
  try { const s = await refConfig(area).get(); return normalizarConfig(area, s.exists ? s.data() : {}); }
  catch { return normalizarConfig(area, {}); }
}

/** ¿Aplica la revisión a esta sesión y pantalla? */
export function areaConRevision(session, tabId) {
  if (session?.role !== 'tecnico') return null;
  const area = session.asignacionActual?.area;
  const a = AREAS_REVISION[area];
  return a && (!tabId || a.tabs.includes(tabId)) ? area : null;
}

// Ya hecha hoy y con todas las firmas (para no volver a leer en cada pantalla)
const hechas_ = new Set();
const claveHoy = session => AREAS_REVISION[session.asignacionActual?.area]?.por === 'tecnico'
  ? idRevisionTecnico(claveDia(), session.uid)
  : idRevisionPareja(claveDia(), session.asignacionActual?.destino);
const refHoy = session => db.collection(AREAS_REVISION[areaConRevision(session)].col).doc(claveHoy(session));

/**
 * Estado de la revisión de hoy para quien usa el teléfono:
 *   'sin'      no está hecha
 *   'firmar'   está hecha y le falta SU firma
 *   'esperar'  él ya firmó; falta la firma de otro (desde su teléfono)
 *   'lista'    hecha y firmada por todos
 */
function estadoDe(r, session) {
  if (!r) return 'sin';
  const faltan = faltanFirmas(r);
  if (!faltan.length) return 'lista';
  return faltan.some(p => p.uid === session.uid) ? 'firmar' : 'esperar';
}

/**
 * true si a la pareja (o al técnico) le falta la revisión de hoy o alguna firma.
 * Si no se puede saber (sin señal, sin permiso, tarda más de 4 s) devuelve
 * false: no se bloquea.
 */
// ¿La revisión del área está activa? (interruptor del admin). Se guarda 1 min
// para no leer la config en cada pantalla. Si no se puede leer: activa (como
// antes; si tampoco se puede leer la revisión, no se bloquea igual).
const activas_ = new Map();
export async function revisionActiva(area) {
  const c = activas_.get(area);
  if (c && Date.now() - c.t < 60000) return c.v;
  try {
    const s = await Promise.race([
      refConfig(area).get(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('tardó demasiado')), ESPERA_MS)),
    ]);
    const v = !s.exists || s.data().revisionActiva !== false;
    activas_.set(area, { v, t: Date.now() });
    return v;
  } catch { return true; }
}

export async function faltaRevision(session) {
  const area = areaConRevision(session);
  if (!area) return false;
  if (!(await revisionActiva(area))) return false;   // el admin la desactivó
  const id = claveHoy(session);
  if (hechas_.has(id)) return false;
  try {
    const snap = await Promise.race([
      refHoy(session).get(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('tardó demasiado')), ESPERA_MS)),
    ]);
    if (estadoDe(snap.exists ? snap.data() : null, session) === 'lista') { hechas_.add(id); return false; }
    return true;
  } catch (err) {
    console.warn('[revisión vehículo] no se pudo comprobar, no se bloquea:', err.message);
    return false;
  }
}

// Los de la pareja asignados hoy (filtrando por área: ver CLAUDE.md)
async function integrantesPareja(area, destino) {
  const snap = await db.collection('users').where('asignacionActual.area', '==', area).where('asignacionActual.destino', '==', destino).get();
  return snap.docs.filter(d => d.data().active !== false && d.data().role === 'tecnico')
    .map(d => ({ uid: d.id, nombre: d.data().displayName || d.data().username || 'Sin nombre' }));
}

/** Abre el formulario de la revisión del área (pareja o moto). onListo(revision) al guardarla. */
export async function abrirRevisionPareja(session, onListo) {
  const area = areaConRevision(session);
  if (!area) return;
  const a = AREAS_REVISION[area];
  const alGuardar = r => { if (estadoDe(r, session) === 'lista') hechas_.add(claveHoy(session)); onListo?.(r); };
  // Los vehículos y las motos salen de la lista única de la empresa (js/flota.js)
  if (a.tipo === 'moto') {
    const [cfg, mod, flota] = await Promise.all([leerConfig(area), import('./views/revision_moto.js'), leerFlota()]);
    mod.abrirRevisionMoto({ session, cfg: { ...cfg, motos: motosDe(flota) }, onGuardada: alGuardar });
    return;
  }
  const destino = session.asignacionActual?.destino || '';
  const [cfg, mod, flota] = await Promise.all([leerConfig(area), import('./views/mantenimiento_revision.js'), leerFlota()]);
  mod.abrirRevision({
    session, cfg: { ...cfg, vehiculos: vehiculosDe(flota) }, revisionesHoy: [],
    destino: {
      col: a.col, porVehiculo: false, clave: area, areaKm: area,
      idDoc: () => idRevisionPareja(claveDia(), destino),
      extra: { area, pareja: destino },
      integrantes: () => integrantesPareja(area, destino),
      listo: esConsultaTransformadores(session) ? 'Ya puedes usar la consulta de transformadores.' : 'Ya puedes ver tus órdenes.',
    },
    onGuardada: alGuardar,
  });
}

/** Ver la revisión de hoy (con su PDF y, si le falta, para firmarla). */
async function verHoy(session, r, onCambio) {
  if (AREAS_REVISION[areaConRevision(session)]?.tipo === 'moto') {
    (await import('./views/revision_moto.js')).verRevisionMoto(r);
    return;
  }
  (await import('./views/mantenimiento_revision.js')).verRevision(r, { session, onCambio });
}

const ICO_MOTO = '<circle cx="5" cy="16" r="3"/><circle cx="19" cy="16" r="3"/><path d="M7.5 14h5l4-4H6m1.5 4l4-4"/><path d="M13 6h2l1.5 3l2 4"/>';
const ICO_CAMION = '<path d="M4 17H2v-5h9V7h5.5l3.5 5h1a1 1 0 011 1v4h-1"/><path d="M8.5 17h7"/><path d="M13 7v5h7"/><circle cx="6.2" cy="17.5" r="2.2"/><circle cx="17.8" cy="17.5" r="2.2"/>';
const svg = (d, n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const nombres = lista => lista.map(p => p.nombre).join(' y ');

/**
 * Pantalla en lugar de Órdenes / Mapa mientras falte la revisión del día o una
 * firma. Escucha la revisión: cuando firma el último, entra sola (onListo).
 * Si no se puede leer, no bloquea.
 */
export function pantallaPendiente(container, session, onListo) {
  const area = areaConRevision(session);
  const moto = AREAS_REVISION[area]?.tipo === 'moto';
  const id = claveHoy(session);
  container.innerHTML = `<div class="ds-view anim-up"><div id="rv-pend" style="margin-top:16px">
    <div class="ds-card"><div class="ds-lbl" style="text-align:center;padding:28px 16px">Cargando…</div></div></div></div>`;
  const caja = container.querySelector('#rv-pend');
  let r = null, off = null, terminado = false;
  const tabsRev = AREAS_REVISION[area]?.tabs || [];
  candadosMenu(tabsRev, true);
  const listo = () => { if (terminado) return; terminado = true; off?.(); hechas_.add(id); candadosMenu(tabsRev, false); onListo?.(); };
  const pintar = () => {
    // Rediseño "Primero lo primero": la misma tarjeta del Inicio
    const est = estadoDe(r, session);
    const faltan = r ? faltanFirmas(r).filter(p => p.uid !== session.uid) : [];
    const consulta = esConsultaTransformadores(session);
    const detalle = [
      moto ? 'Checklist de hoy' : consulta ? 'Consulta de transformadores' : esc(session.asignacionActual?.destino || ''),
      r?.vehiculo ? esc(r.vehiculo) : '',
    ].filter(Boolean).join(' · ');
    caja.innerHTML = tarjetaPrimero({ est, moto, detalle, pareja: AREAS_REVISION[area]?.por === 'pareja' && !consulta,
      quien: esc(r?.revisadoPorNombre || ''), faltan: esc(nombres(faltan)),
      candado: consulta ? 'La consulta se abre al terminarla' : area === 'Reclamos' ? 'Reclamos se abre al terminarla' : 'Órdenes y Mapa se abren al terminarla' });
    caja.querySelector('#rv-primero-btn').onclick = () => est === 'sin'
      ? abrirRevisionPareja(session, nueva => { r = nueva; if (estadoDe(r, session) === 'lista') listo(); else pintar(); })
      : verHoy(session, r, nueva => { r = nueva; if (estadoDe(r, session) === 'lista') listo(); else pintar(); });
  };
  try {
    off = refHoy(session).onSnapshot(s => {
      if (terminado) return;
      if (!container.contains(caja)) { off?.(); return; }   // ya se fue a otra pantalla
      r = s.exists ? { id: s.id, ...s.data() } : null;
      if (estadoDe(r, session) === 'lista') { listo(); return; }
      pintar();
    }, err => { console.warn('[revisión vehículo] no se pudo escuchar, no se bloquea:', err.message); listo(); });
  } catch (err) { listo(); }
}

/**
 * Tarjeta arriba del Inicio del técnico: pendiente (llenar, firmar o esperar
 * la otra firma) o, ya lista, para ver la de hoy y su formato en PDF.
 */
export async function avisoInicio(container, session) {
  const area = areaConRevision(session);
  const cuadro = container.querySelector('#tb-veh');   // Inicio "Tablero" (js/tablero.js)
  if (!area) { cuadro?.remove(); return; }
  if (!container.isConnected) return;
  if (!(await revisionActiva(area)) || !container.isConnected) { cuadro?.remove(); return; }   // desactivada: nada en el Inicio
  const moto = AREAS_REVISION[area]?.tipo === 'moto';
  const vista = container.querySelector('.ds-view') || container;
  let off = null, r;
  const pintar = () => {
    if (!container.isConnected) { off?.(); return; }
    vista.querySelector('#rv-aviso')?.remove();
    vista.querySelector('#rv-lista')?.remove();
    vista.classList.remove('rv-pend');
    const est = estadoDe(r, session);
    candadosMenu(AREAS_REVISION[area]?.tabs || [], est !== 'lista');
    const el = document.createElement('div');
    const que = moto ? 'Checklist de la moto' : 'Revisión del vehículo';
    if (cuadro) {
      const f = r?.revisadaEn?.toDate ? r.revisadaEn.toDate() : null, otros = r ? faltanFirmas(r).filter(p => p.uid !== session.uid) : [];
      const abrir = () => (est === 'sin' ? abrirRevisionPareja(session, nueva => { r = nueva; pintar(); }) : verHoy(session, r, nueva => { r = nueva; pintar(); }));
      ponerCuadro(cuadro, { ico: moto ? 'moto' : 'camion', tono: est === 'lista' ? 'o' : 'w', clic: abrir,
        titulo: est === 'lista' ? (moto ? 'Moto lista' : 'Vehículo listo') : moto ? 'Moto' : 'Vehículo',
        texto: est === 'lista' ? `Revisad${moto ? 'a' : 'o'}${f ? ` ${f.getHours() % 12 || 12}:${String(f.getMinutes()).padStart(2, '0')}` : ' hoy'}${r.vehiculo ? ` · ${r.vehiculo}` : ''}`
          : est === 'sin' ? 'Falta la revisión de hoy' : est === 'firmar' ? 'Falta tu firma' : `Falta la firma de ${nombres(otros)}` });
      if (est === 'lista') return;
    }
    const slotTl = vista.querySelector('#md-tl-rv');
    if (slotTl) slotTl.innerHTML = '';
    if (est === 'lista' && slotTl) {
      const f = r.revisadaEn?.toDate ? r.revisadaEn.toDate() : null;
      slotTl.innerHTML = `<div class="md-tl-it md-tl-toca" id="rv-lista" role="button" tabindex="0">
        <div class="md-tl-h">${f ? `${f.getHours() % 12 || 12}:${String(f.getMinutes()).padStart(2, '0')}` : 'Hoy'}</div>
        <div class="md-tl-eje"><span class="md-tl-ic ok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><polyline points="20 6 9 17 4 12"/></svg></span><i></i></div>
        <div class="md-tl-tx"><b>${que}</b><span>Lista${r.vehiculo ? ` · ${esc(r.vehiculo)}` : ''}</span></div>
      </div>`;
      const it = slotTl.firstElementChild;
      it.onclick = () => verHoy(session, r, nueva => { r = nueva; pintar(); });
      it.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); it.onclick(); } };
      return;
    }
    if (est === 'lista') {
      el.id = 'rv-lista';
      el.className = 'mn-revision-card ok';
      el.style.marginBottom = '12px';
      el.innerHTML = `<span style="color:var(--tema-acento)">${svg(moto ? ICO_MOTO : ICO_CAMION, 22)}</span>
        <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:700;color:var(--text)">${que} de hoy lista</div>
          <div style="font-size:12px;color:var(--text-3)">${esc(r.revisadoPorNombre || '')}${r.vehiculo ? ` · ${esc(r.vehiculo)}` : ''}. Toca para ver el formato.</div></div>
        <span class="estado-badge ok">Ver</span>`;
      el.onclick = () => verHoy(session, r, nueva => { r = nueva; pintar(); });
    } else if (vista.querySelector('.md-hero, .tb-meta')) {
      // Rediseño "Primero lo primero": la revisión arriba, en grande; la meta atenuada debajo
      const faltan = r ? faltanFirmas(r).filter(p => p.uid !== session.uid) : [];
      const consulta = esConsultaTransformadores(session);
      const porPareja = AREAS_REVISION[area]?.por === 'pareja' && !consulta;
      const detalle = [
        moto ? 'Checklist de hoy' : consulta ? 'Consulta de transformadores' : esc(session.asignacionActual?.destino || ''),
        r?.vehiculo ? esc(r.vehiculo) : '',
      ].filter(Boolean).join(' · ');
      const caja = document.createElement('div');
      caja.innerHTML = tarjetaPrimero({ est: est === 'esperar' ? 'esperar' : est, moto, detalle, pareja: porPareja,
        quien: esc(r?.revisadoPorNombre || ''), faltan: esc(nombres(faltan)),
        candado: consulta ? 'La consulta se abre al terminarla' : area === 'Reclamos' ? 'Reclamos se abre al terminarla' : 'Órdenes y Mapa se abren al terminarla' });
      const tarjeta = caja.firstElementChild;
      tarjeta.querySelector('#rv-primero-btn').onclick = () => est === 'sin'
        ? abrirRevisionPareja(session, nueva => { r = nueva; pintar(); })
        : verHoy(session, r, nueva => { r = nueva; pintar(); });
      const hero = vista.querySelector('.md-hero, .tb-meta');
      hero.parentNode.insertBefore(tarjeta, hero);
      vista.classList.add('rv-pend');
      return;
    } else {
      const faltan = r ? faltanFirmas(r).filter(p => p.uid !== session.uid) : [];
      const tx = est === 'sin'
        ? { tit: `${que} pendiente`, sub: esConsultaTransformadores(session) ? 'Antes de salir. Sin ella no se abre la consulta de transformadores.' : 'Antes de salir. Sin ella no se ven las órdenes ni el mapa.', badge: 'Revisar' }
        : est === 'firmar'
          ? { tit: 'Falta tu firma en la revisión', sub: `La hizo ${esc(r.revisadoPorNombre || 'tu compañero')}. Sin tu firma no se ven las órdenes.`, badge: 'Firmar' }
          : { tit: 'Esperando la otra firma', sub: `Falta la firma de ${esc(nombres(faltan))} desde su teléfono.`, badge: 'Ver' };
      el.id = 'rv-aviso';
      el.className = 'mn-revision-card pend';
      el.innerHTML = `<span style="color:var(--tema-acento)">${svg(moto ? ICO_MOTO : ICO_CAMION, 22)}</span>
        <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:700;color:var(--text)">${tx.tit}</div>
          <div style="font-size:12px;color:var(--text-3)">${tx.sub}</div></div>
        <span class="estado-badge warn">${tx.badge}</span>`;
      el.onclick = () => est === 'sin'
        ? abrirRevisionPareja(session, nueva => { r = nueva; pintar(); })
        : verHoy(session, r, nueva => { r = nueva; pintar(); });
    }
    vista.prepend(el);
  };
  try {
    off = refHoy(session).onSnapshot(s => {
      r = s.exists ? { id: s.id, ...s.data() } : null;
      if (estadoDe(r, session) === 'lista') hechas_.add(claveHoy(session));
      pintar();
    }, err => { console.warn('[revisión vehículo] aviso:', err.message); if (r === undefined) cuadro?.remove(); });
  } catch {}
}
