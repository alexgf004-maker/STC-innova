/**
 * js/revision_vehiculo.js
 * Revisión de vehículo antes de salir para las áreas de parejas. Por ahora
 * Cambio de Medidores (hoja "Check list Parejas" de papel): los 9 puntos del
 * vehículo con Sí/No y comentarios, y 57 herramientas y equipo de seguridad
 * con cantidad y Sí/No. Sin la sección de materiales (se controla en Bodega).
 *
 * Una por pareja al día: cambios_revisiones/{fecha}_{pareja}; la llena
 * cualquiera de los dos y al compañero ya le aparece hecha.
 * Obligatoria: el router no deja entrar a Órdenes ni Mapa sin ella
 * (faltaRevision / pantallaPendiente). Si no se puede comprobar (sin señal,
 * sin permiso en las reglas, tarda mucho) NO se bloquea: nunca dejar a una
 * pareja sin poder trabajar por una falla técnica.
 *
 * Config de la oficina: revision_config/{AREA} = { vehiculos, puntosVehiculo, herramientas }.
 * El formulario es el de Mantenimiento (views/mantenimiento_revision.js).
 */
import { db } from './firebase.js';
import { escapeHtml } from './ui.js';
import { claveDia, PUNTOS_VEHICULO_DEFECTO, HERRAMIENTAS_DEFECTO, COL_REVISIONES } from './mantenimiento_comun.js';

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

export const AREAS_REVISION = {
  CAMBIOS: { col: 'cambios_revisiones', nombre: 'Cambio de medidores', herramientas: HERRAMIENTAS_PAREJAS, tabs: ['cambios', 'mapa'] },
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
 *                 'vehiculo': una por vehículo al día (campo vehiculoId)
 *   config        el documento { vehiculos, puntosVehiculo, herramientas } que maneja la oficina
 *   herramientas  la lista de la hoja de papel (para "Restaurar")
 *   alBorrar      qué pasa si la oficina borra una revisión
 */
export const REVISIONES_OFICINA = [
  { area: 'CAMBIOS', nombre: 'Cambio de medidores', cls: 'cm', color: '#2dd4bf', col: 'cambios_revisiones', por: 'pareja',
    config: () => refConfig('CAMBIOS'), herramientas: HERRAMIENTAS_PAREJAS,
    alBorrar: 'La pareja tendrá que hacerla de nuevo para ver sus órdenes y el mapa.' },
  { area: 'Mantenimiento', nombre: 'Mantenimiento no eléctrico', corto: 'Mantenimiento', cls: 'mn', color: '#fb8c5a', col: COL_REVISIONES, por: 'vehiculo',
    config: () => db.collection('mantenimiento_config').doc('general'), herramientas: HERRAMIENTAS_DEFECTO,
    alBorrar: 'La cuadrilla tendrá que hacerla de nuevo para iniciar la jornada.',
    nota: 'Son las mismas listas de Mantenimiento, Ajustes: lo que cambies aquí se ve también allá.' },
];
const herramientasBase = area => (AREAS_REVISION[area] || REVISIONES_OFICINA.find(a => a.area === area))?.herramientas || [];

const parejaId = destino => String(destino || 'sin-pareja').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const idRevisionPareja = (fecha, destino) => `${fecha}_${parejaId(destino)}`;

/** Config de la revisión de un área (con las listas de la hoja si la oficina no ha cambiado nada). */
export function normalizarConfig(area, d = {}) {
  const limpio = a => [...new Set((Array.isArray(a) ? a : []).map(x => String(x || '').trim()).filter(Boolean))];
  const vehiculos = (Array.isArray(d.vehiculos) ? d.vehiculos : []).filter(v => v && v.nombre)
    .map(v => ({ id: String(v.id || v.nombre), nombre: String(v.nombre) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  const p = limpio(d.puntosVehiculo), h = limpio(d.herramientas);
  return { vehiculos, puntosVehiculo: p.length ? p : [...PUNTOS_VEHICULO_DEFECTO], herramientas: h.length ? h : [...herramientasBase(area)] };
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

// Ya hecha hoy (para no volver a leer en cada pantalla)
const hechas_ = new Set();
const claveHoy = session => idRevisionPareja(claveDia(), session.asignacionActual?.destino);

/**
 * true si a la pareja le falta la revisión de hoy. Si no se puede saber
 * (sin señal, sin permiso, tarda más de 4 s) devuelve false: no se bloquea.
 */
export async function faltaRevision(session) {
  const area = areaConRevision(session);
  if (!area) return false;
  const id = claveHoy(session);
  if (hechas_.has(id)) return false;
  try {
    const snap = await Promise.race([
      db.collection(AREAS_REVISION[area].col).doc(id).get(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('tardó demasiado')), ESPERA_MS)),
    ]);
    if (snap.exists) { hechas_.add(id); return false; }
    return true;
  } catch (err) {
    console.warn('[revisión vehículo] no se pudo comprobar, no se bloquea:', err.message);
    return false;
  }
}

/** Abre el formulario de la revisión de la pareja. onListo() al guardarla. */
export async function abrirRevisionPareja(session, onListo) {
  const area = areaConRevision(session);
  if (!area) return;
  const a = AREAS_REVISION[area];
  const destino = session.asignacionActual?.destino || '';
  const [cfg, mod] = await Promise.all([leerConfig(area), import('./views/mantenimiento_revision.js')]);
  mod.abrirRevision({
    session, cfg, revisionesHoy: [],
    destino: {
      col: a.col, porVehiculo: false, clave: area,
      idDoc: () => idRevisionPareja(claveDia(), destino),
      extra: { area, pareja: destino },
      listo: 'Ya puedes ver tus órdenes.',
    },
    onGuardada: () => { hechas_.add(claveHoy(session)); onListo?.(); },
  });
}

const ICO_CAMION = '<path d="M4 17H2v-5h9V7h5.5l3.5 5h1a1 1 0 011 1v4h-1"/><path d="M8.5 17h7"/><path d="M13 7v5h7"/><circle cx="6.2" cy="17.5" r="2.2"/><circle cx="17.8" cy="17.5" r="2.2"/>';
const svg = (d, n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;

/** Pantalla en lugar de Órdenes / Mapa mientras falte la revisión del día. */
export function pantallaPendiente(container, session, onListo) {
  const area = areaConRevision(session);
  container.innerHTML = `
    <div class="ds-view anim-up">
      <div class="dev-module" style="margin-top:16px;padding:28px 20px">
        <div style="width:64px;height:64px;border-radius:20px;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;color:#fbbf24;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.35)">${svg(ICO_CAMION, 30)}</div>
        <div class="dev-title" style="font-size:17px;color:#fff">Primero, la revisión del vehículo</div>
        <p style="font-size:13px">Antes de salir, revisa el vehículo y las herramientas de la pareja (${esc(session.asignacionActual?.destino || '')}). Sin ella no se ven las órdenes ni el mapa. La llena cualquiera de los dos.</p>
        <button class="btn-primary full" id="rv-ir" style="margin-top:16px">Hacer la revisión</button>
        <div style="font-size:11px;color:var(--text-4);margin-top:10px">${esc(AREAS_REVISION[area]?.nombre || '')} · una por pareja al día</div>
      </div>
    </div>`;
  container.querySelector('#rv-ir').onclick = () => abrirRevisionPareja(session, onListo);
}

/** Aviso en el Inicio del técnico si falta la revisión (no bloquea el Inicio). */
export async function avisoInicio(container, session) {
  if (!areaConRevision(session) || !(await faltaRevision(session)) || !container.isConnected) return;
  const vista = container.querySelector('.ds-view') || container;
  if (vista.querySelector('#rv-aviso')) return;
  const el = document.createElement('div');
  el.id = 'rv-aviso';
  el.className = 'mn-revision-card pend';
  el.innerHTML = `<span style="color:#fbbf24">${svg(ICO_CAMION, 22)}</span>
    <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:700;color:#fff">Revisión del vehículo pendiente</div>
      <div style="font-size:12px;color:var(--text-3)">Antes de salir. Sin ella no se ven las órdenes ni el mapa.</div></div>
    <span class="estado-badge warn">Revisar</span>`;
  el.onclick = () => abrirRevisionPareja(session, () => el.remove());
  vista.prepend(el);
}
