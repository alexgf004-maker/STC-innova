/**
 * js/views/ami.js
 * Módulo AMI (medidores telegestionados / remotos).
 *
 * AMI es, en el fondo, un cambio de medidores igual que el área "Cambios",
 * pero para medidores telegestionados y en campaña separada. Diferencias:
 *   - Las órdenes NO traen WO; se identifican solo por NC.
 *   - Versión más sencilla: sin órdenes urgentes ni cargas de listados aparte.
 *
 * Campaña temporal: se muestra u oculta en js/areas_ocultas.js.
 * Mismo diseño que Cambios: Panel de la oficina con números y parejas en campo,
 * y para el técnico "Mis órdenes" (la siguiente destacada y el resto por cercanía).
 *
 * Exporta: init(container, session), cleanup()
 *
 * Roles:
 *   admin / asistente → Panel de gestión + todas las parejas
 *   tecnico (AMI)     → Solo su pareja
 */

import { db } from '../firebase.js';
import { metaAmiDe, refMetasAmi } from '../metas.js';
import { leer, suscribir, tecnicosActivos } from '../vivo.js';
import { padronAmi, visibleAmi, enPadronAmi } from './ami_padron.js';
import { toast, escapeHtml } from '../ui.js';
import { abrirHoja, cerrarHoja, CHECK_HOJA } from '../hoja.js';
import { devolverAPendiente, puedeDevolverse } from './ami_devolver.js';
import { claveEdificio } from './ami_condominio.js';
import { abrirEditorMotivos } from '../motivos.js';
import { fechaLecturaDe, enLectura, liberaEl, textoFecha } from '../lectura.js';
import { xlsxListo } from '../libs.js';
import { abrirCarga, elegirExcel, leerHoja, leerHojas, guardarLotes, puntoDe } from '../carga_previa.js';

// ── Identidad del área ────────────────────────────
const AREA = 'AMI';
const COLECCION = 'ami_ordenes';        // colección propia en Firestore
const ACCENT = '#a78bfa';               // morado/violeta (distinto de las otras áreas)
const ACCENT_GLASS = 'rgba(139,92,246,.12)';

// Parejas (mismas que Cambios; se ajustará si AMI usa otras cuadrillas)
const PAREJAS = ['Pareja 1', 'Pareja 2', 'Pareja 3', 'Pareja 4', 'Pareja 5', 'Pareja 6'];
const PALETA_PAREJA = ['#2dd4bf', '#f472b6', '#a78bfa', '#fbbf24', '#60a5fa', '#fb923c'];
function colorPareja(pareja) {
  const n = parseInt(String(pareja).replace(/\D/g, ''), 10);
  return PALETA_PAREJA[(n - 1) % PALETA_PAREJA.length] || '#94a3b8';
}

// ── Residuos (órdenes arrastradas de rutas anteriores) ──
// Una orden es "residuo" si sigue pendiente y su fechaRuta es de un día
// anterior a hoy. La ruta que DELSUR manda cada día trae fechaRuta = ese día.
function claveDiaAMI(ts) {
  const d = ts?.toDate ? ts.toDate() : (ts instanceof Date ? ts : (ts ? new Date(ts) : null));
  if (!d) return null;
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function diasArrastrada(o) {
  const clave = claveDiaAMI(o.fechaRuta);
  if (!clave) return 0;
  const [y,m,d] = clave.split('-').map(Number);
  const ruta = new Date(y, m-1, d); ruta.setHours(0,0,0,0);
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const dias = Math.round((hoy - ruta) / 86400000);
  return dias > 0 ? dias : 0;
}
function esResiduo(o) {
  const hecha = o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada';
  return !hecha && diasArrastrada(o) > 0;
}

// Cuántas órdenes marcó una pareja HOY (por fechaHecha), cuenten o no como
// arrastradas. Es el avance hacia la meta diaria.
function hechasHoyPorPareja(pareja) {
  const hoy = claveDiaAMI(firebase.firestore.Timestamp.now());
  // Incluye condominios: lo que la pareja cambia ahí también cuenta para su meta
  return [...ordenes_, ...condominios_].filter(o => {
    if (o.pareja !== pareja) return false;
    if (o.estadoCampo !== 'hecha' && o.estadoCampo !== 'aprobada') return false;
    return claveDiaAMI(o.fechaHecha) === hoy;
  }).length;
}

// ── Estado del módulo ─────────────────────────────
let container_, session_, role_, pareja_;
let ordenes_ = [];
let busquedaActuales_ = [];  // órdenes que salieron en la búsqueda por NC (para devolver)
let condominios_ = [];       // órdenes de condominio (tipoSitio:'condominio'), aparte de la ruta diaria
let activeTab_ = 'panel';   // 'panel' | 'resumen' | 'ordenes' | 'mapa'
let esAdmin_ = false;
let metas_ = {};            // { "Pareja 1": 25, ... } — meta diaria por pareja
let metaGral_ = 0;          // la de las parejas sin meta propia (Productividad, Metas)
const metaDe = p => metaAmiDe({ parejas: metas_, general: metaGral_ }, p);
let parejasActivas_ = [];   // parejas con al menos un técnico activo en AMI
let nombresPareja_ = {};    // { "Pareja 1": ['Nombre', ...] }
let errorCarga_ = '';
let off_ = null, clave_ = null, repintarTm_ = null, vista_ = 0;   // actualización en vivo
let filtroOrd_ = 'pendientes', parejaF_ = 'todas', busq_ = '', limite_ = 40;
let revTipo_ = 'yc';        // hoja de revisión abierta: 'yc' (ya cambiadas) | 'mu' (mal ubicadas)

// ── Íconos y piezas ──
const ICO_A = {
  dots:   '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  buscar: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  subir:  '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  bajar:  '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  check:  '<path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  alerta: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  pin:    '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/>',
  reloj:  '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  edif:   '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/>',
  mapa:   '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>',
  mas:    '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  nav:    '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  lista:  '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
  chev:   '<polyline points="9 18 15 12 9 6"/>',
  candado: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',
};
const svgA = (d, n = 16, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}" ${extra}>${d}</svg>`;
const escA = v => escapeHtml(v == null ? '' : String(v));
function accionA(id, ico, txt, sub) {
  return `<button class="us-accion" id="${id}">${svgA(ico, 18)}<span style="flex:1;text-align:left"><span style="display:block">${txt}</span><span class="us-accion-sub">${sub}</span></span></button>`;
}
function filaA(cls, ico, titulo, sub, accion) {
  return `
    <div class="cm-fila" data-accion="${accion}">
      <div class="cm-fila-ic ${cls}">${svgA(ico, 17)}</div>
      <div style="flex:1;min-width:0"><div class="cm-fila-t">${titulo}</div><div class="cm-fila-s">${sub}</div></div>
      ${svgA(ICO_A.chev, 16, 'style="color:var(--text-3);flex-shrink:0"')}
    </div>`;
}
const realizada = o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada';
// Bloqueada por lectura: pendiente (o visita) y hoy cae en los días de su lectura
const bloqueadaLect = o => (!o.estadoCampo || o.estadoCampo === 'visita') && enLectura(o.fechaLectura);
const fmtFA = (ts, conHora = true) => {
  const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
  return d ? d.toLocaleString('es-SV', conHora ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' }) : '';
};

// Lo realizado en condominios que espera confirmación. Va aparte de la ruta en el
// avance del día, pero SÍ en todo lo que diga "por confirmar": Áreas e Inicio
// cuentan todo AMI y aquí tiene que salir el mismo número.
const condosPorConfirmar = (pareja = null) => condominios_.filter(o => o.estadoCampo === 'hecha'
  && (!pareja || (pareja === 'sin' ? !o.pareja : o.pareja === pareja)));
let entrada_ = null;
/** Desde Áreas, "Revisar N": entra a AMI ya con la hoja "Por confirmar" abierta. */
export function alEntrar(que) { entrada_ = { que, cuando: Date.now() }; }

// ── Entry point ───────────────────────────────────
export async function init(container, session) {
  container_ = container;
  session_   = session;
  role_      = session.role;
  esAdmin_   = role_ === 'admin' || role_ === 'asistente';
  pareja_    = session.asignacionActual?.destino || null;
  activeTab_ = esAdmin_ ? 'panel' : 'ordenes';
  filtroOrd_ = 'pendientes'; parejaF_ = 'todas'; busq_ = ''; limite_ = 40;

  posTec_ = null; errorCarga_ = '';
  const mia = ++vista_;
  renderShell();
  await cargarOrdenes();
  if (mia !== vista_) return;   // ya salió de AMI mientras cargaba
  setTab(activeTab_);
  if (esAdmin_ && entrada_?.que === 'confirmar' && Date.now() - entrada_.cuando < 30000) abrirConfirmar();
  entrada_ = null;
  seguirEnVivo(mia);
}

export function cleanup() {
  vista_++;
  clearTimeout(repintarTm_);
  if (off_) { try { off_(); } catch {} off_ = null; }
  if (activeTab_ === 'mapa') import('./ami_mapa.js').then(m => m.cleanup?.()).catch(() => {});
  posTec_ = null;   // al volver a Órdenes se toma la posición de nuevo
}

// Lo que marcan los técnicos (o asigna la oficina) aparece solo, como en Cambios.
function seguirEnVivo(mia) {
  if (off_) { try { off_(); } catch {} off_ = null; }
  if (!esAdmin_ && !pareja_) return;
  let primera = true;   // la primera llamada repite lo que ya se pintó
  off_ = suscribir(claveVivo(), consultaVivo, async (lista, _c, err) => {
    if (err || !lista || mia !== vista_) return;
    if (primera) { primera = false; return; }
    await repartirOrdenes(lista);
    clearTimeout(repintarTm_);
    repintarTm_ = setTimeout(() => repintarEnVivo(mia), 700);
  });
}
function repintarEnVivo(mia) {
  if (mia !== vista_ || activeTab_ === 'mapa' || !container_?.querySelector('#ami-content')) return;
  if (document.querySelector('.sheet-backdrop.open, .cd-flow')) { clearTimeout(repintarTm_); repintarTm_ = setTimeout(() => repintarEnVivo(mia), 2000); return; }
  setTab(activeTab_);
}
const claveVivo = () => (esAdmin_ ? `${COLECCION}|*` : `${COLECCION}|${pareja_}`);
const consultaVivo = () => (esAdmin_ ? db.collection(COLECCION) : db.collection(COLECCION).where('pareja', '==', pareja_));

// ── Cargar órdenes ────────────────────────────────
// Admin: toda la colección. Técnico: SOLO las de su pareja (antes bajaba
// la colección completa y filtraba en el teléfono).
async function cargarOrdenes() {
  try {
    // Las metas se piden a la vez que las órdenes, para no esperar una detrás de otra
    const pideMetas = refMetasAmi().get().catch(() => null);
    // Mismo listener que el mapa y el inicio (js/vivo.js)
    await repartirOrdenes(esAdmin_ || pareja_ ? await leer(claveVivo(), consultaVivo) : []);

    // Metas diarias por pareja (persistentes: se mantienen hasta cambiarlas)
    try {
      const cfg = await conTope(pideMetas, esAdmin_ ? 8000 : 400);
      if (cfg) { metas_ = cfg.exists ? (cfg.data().parejas || {}) : {}; metaGral_ = cfg.exists ? Number(cfg.data().general) || 0 : 0; }
    } catch (e) { metas_ = {}; }

    // Parejas activas: las que tienen al menos un técnico activo en AMI
    if (esAdmin_) {
      try {
        nombresPareja_ = {};
        (await tecnicosActivos(db)).forEach(u => {
          const a = u.asignacionActual;
          if (a?.area === AREA && a?.destino) (nombresPareja_[a.destino] = nombresPareja_[a.destino] || []).push(u.displayName || '');
        });
        parejasActivas_ = Object.keys(nombresPareja_).sort((a, b) =>
          (parseInt(String(a).replace(/\D/g,''),10)||0) - (parseInt(String(b).replace(/\D/g,''),10)||0));
      } catch (e) { parejasActivas_ = []; }
    } else {
      parejasActivas_ = pareja_ ? [pareja_] : [];
    }
  } catch (err) {
    console.warn('[ami] No se pudieron cargar órdenes todavía:', err.message);
    ordenes_ = []; condominios_ = [];
    errorCarga_ = 'No se pudieron cargar las órdenes. Revisa la señal y vuelve a entrar.';
  }
}
const conTope = (promesa, ms) => Promise.race([promesa, new Promise(res => setTimeout(() => res(null), ms))]);

// Marca lo que ya está en el padrón de cambiados y separa los condominios.
async function repartirOrdenes(todas) {
  // El admin lee el padrón completo; el técnico solo pregunta por los NC de su
  // ruta (de 30 en 30) y, con mala señal, no se queda esperándolo: la lista
  // sale y se corrige sola cuando el padrón llega.
  const mia = vista_;
  const pide = padronAmi(esAdmin_, todas.map(o => o.nc)).catch(() => new Set());   // si no existe aún, padrón vacío
  const padron = await (esAdmin_ ? pide : conTope(pide, 1500));
  separar(todas, padron || new Set());
  if (!padron) pide.then(p => { if (p.size && mia === vista_) { separar(todas, p); repintarEnVivo(mia); } });
}
let ocultas_ = [];   // archivadas (solo oficina): Excel del día y "Órdenes ocultas"
function separar(traidas, padron) {
  const todas = traidas.filter(visibleAmi);
  ocultas_ = esAdmin_ ? traidas.filter(o => !visibleAmi(o)) : [];
  todas.forEach(o => { o._yaCambiada = enPadronAmi(o, padron); });
  const lista = esAdmin_ ? todas : todas.filter(o => !o._yaCambiada);
  // Los condominios son una campaña de semanas con su propia vista: no se
  // mezclan con la ruta diaria (avance del día, listas, arrastradas).
  condominios_ = lista.filter(o => o.tipoSitio === 'condominio');
  ordenes_ = lista.filter(o => o.tipoSitio !== 'condominio');
}

// ── Shell (pestañas, acciones y hojas) ────────────
function renderShell() {
  const tabs = esAdmin_
    ? [{ id: 'panel', label: 'Panel' }, { id: 'ordenes', label: 'Órdenes' }, { id: 'mapa', label: 'Mapa' }]
    : [{ id: 'ordenes', label: 'Órdenes' }, { id: 'resumen', label: 'Resumen' }];

  container_.innerHTML = `
    <div class="ami-scope" style="max-width:1100px;margin:0 auto">
      <div class="area-tabs" style="margin-bottom:14px">
        ${tabs.map(t => `<button class="area-tab ami-tab" data-tab="${t.id}">${t.label}</button>`).join('')}
      </div>
      <div id="ami-content"><div class="loading-placeholder"><div class="loading-bar"></div><div class="loading-bar short"></div><div class="loading-bar"></div></div></div>

      ${esAdmin_ ? `
      ${hoja('ami-sheet-acciones', 'Acciones de AMI', `<div class="flex-col gap-8">
        ${accionA('ami-a-ruta', ICO_A.subir, 'Cargar ruta del día', 'Excel con NC, nombre, dirección y coordenadas')}
        ${accionA('ami-a-condo', ICO_A.edif, 'Cargar condominio', 'Excel de un edificio, aparte de la ruta')}
        ${accionA('ami-a-hist', ICO_A.reloj, 'Cargar historial', 'Trabajos anteriores y padrón de ya cambiados')}
        ${accionA('ami-a-ocultas', ICO_A.reloj, 'Órdenes ocultas', 'Ver las que ocultaste y volver a mostrarlas')}
        <div class="cm-acc-sep">Ajustes</div>
        ${accionA('ami-a-metas', ICO_A.check, 'Metas por pareja', 'Cuántos cambios debe hacer cada una al día')}
        ${accionA('ami-a-motivos', ICO_A.lista, 'Motivos de visita', 'La lista que ven los técnicos')}
        <div class="cm-acc-sep">Reportes</div>
        ${accionA('ami-a-excel', ICO_A.bajar, 'Excel del día', 'Trabajo, ruta y resumen del día que elijas')}
      </div>`)}
      ${hoja('ami-sheet-confirmar', 'Por confirmar', '', true)}
      ${hoja('ami-sheet-rev', 'Revisar', '', true)}
      ${hoja('ami-sheet-metas', 'Metas del día por pareja', '')}` : ''}
    </div>`;

  container_.querySelectorAll('.ami-tab').forEach(tab => { tab.onclick = () => setTab(tab.dataset.tab); });
  if (!esAdmin_) return;

  container_.querySelectorAll('.sheet-backdrop').forEach(sh => sh.addEventListener('click', e => { if (e.target === sh) sh.classList.remove('open'); }));
  const abrirH = id => container_.querySelector('#' + id).classList.add('open');
  const cerrarH = id => container_.querySelector('#' + id).classList.remove('open');
  abrirAcciones_ = () => abrirH('ami-sheet-acciones');
  container_.querySelector('#ami-a-ruta').onclick = () => { cerrarH('ami-sheet-acciones'); elegirExcel(importarRuta); };
  container_.querySelector('#ami-a-condo').onclick = () => { cerrarH('ami-sheet-acciones'); elegirExcel(importarCondominio); };
  container_.querySelector('#ami-a-hist').onclick = () => { cerrarH('ami-sheet-acciones'); elegirExcel(importarHistorial); };
  container_.querySelector('#ami-a-ocultas').onclick = () => { cerrarH('ami-sheet-acciones'); abrirOcultas(); };
  container_.querySelector('#ami-a-metas').onclick = () => { cerrarH('ami-sheet-acciones'); abrirMetas(); };
  container_.querySelector('#ami-a-motivos').onclick = () => { cerrarH('ami-sheet-acciones'); abrirEditorMotivos('AMI', 'Motivos de visita de AMI'); };
  container_.querySelector('#ami-a-excel').onclick = () => { cerrarH('ami-sheet-acciones'); abrirExportarDia(); };
}

let abrirAcciones_ = () => {};

function cabecera(titulo, sub, botones = '') {
  return `
      <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:16px">
        <div style="flex:1;min-width:0">
          <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">${titulo}</div>
          <div style="font-size:12px;color:var(--text-3);margin-top:4px" class="ami-sub">${sub}</div>
        </div>${botones}
      </div>`;
}

function hoja(id, titulo, cuerpo, alta = false) {
  return `
    <div class="sheet-backdrop" id="${id}">
      <div class="sheet" ${alta ? 'style="max-height:92vh"' : ''}>
        <div class="sheet-handle"></div>
        <div class="sheet-title" id="${id}-title">${titulo}</div>
        <div class="sheet-body" id="${id}-body" style="padding-bottom:16px">${cuerpo}</div>
      </div>
    </div>`;
}

function setTab(tab) {
  if (activeTab_ === 'mapa' && tab !== 'mapa') import('./ami_mapa.js').then(m => { if (activeTab_ !== 'mapa') m.cleanup?.(); }).catch(() => {});
  activeTab_ = tab;
  container_.querySelectorAll('.ami-tab').forEach(t => {
    const activa = t.dataset.tab === tab;
    t.classList.toggle('active', activa);
    t.classList.toggle('am', activa);
  });
  const cont = container_.querySelector('#ami-content');
  if (!cont) return;
  if (tab === 'mapa') {
    cont.innerHTML = '';
    import('./ami_mapa.js')
      .then(mod => mod.init(cont, session_))
      .catch(err => {
        cont.innerHTML = bloquePreparacion('No se pudo cargar el mapa', 'Intenta de nuevo en un momento.');
        console.warn('[ami] Error cargando ami_mapa:', err.message);
      });
  }
  else if (tab === 'ordenes') renderOrdenes(cont);
  else if (tab === 'resumen') renderResumenTec(cont);
  else renderPanel(cont);
}

// Repinta la pestaña actual y las hojas abiertas (después de una acción)
function refrescar() {
  if (activeTab_ !== 'mapa') setTab(activeTab_);
  if (container_.querySelector('#ami-sheet-confirmar')?.classList.contains('open')) pintarConfirmar();
  if (container_.querySelector('#ami-sheet-rev')?.classList.contains('open')) pintarRevision();
}

function irAOrdenes(filtro) {
  filtroOrd_ = filtro; busq_ = ''; limite_ = 40; setTab('ordenes');
  document.getElementById('content-area')?.scrollTo?.({ top: 0 });
}

// Tocar una orden la abre en el mapa, con su ventana y sus botones (los medidores
// de un condominio abren su edificio).
async function abrirOrden(id) {
  const o = [...ordenes_, ...condominios_].find(x => x.id === id);
  if (!o) return;
  if (o.tipoSitio === 'condominio') { abrirEdificio(claveEdificio(o), String(o.medidor || '').split('-')[0].trim()); return; }
  const mapa = await import('./ami_mapa.js');
  mapa.alEntrar({ orden: id });
  if (esAdmin_) setTab('mapa'); else window.__router.navigateTo('ami_mapa');
}
async function abrirEdificio(key, busq = '') {
  const mod = await import('./ami_condominio.js');
  mod.abrirVistaCondominio({
    key, busq, session: session_, parejas: parejasActivas_,
    obtener: () => condominios_,
    alCerrar: async ({ eliminado } = {}) => {
      if (eliminado) await cargarOrdenes();
      if (activeTab_ !== 'mapa') setTab(activeTab_);
    },
  });
}

// Distancia a las órdenes: una sola lectura del GPS al abrir Órdenes; sin
// permiso, la lista queda en su orden de siempre.
let posTec_ = null, pidiendoPos_ = false;
function pedirPosicion() {
  if (esAdmin_ || posTec_ || pidiendoPos_ || !navigator.geolocation) return;
  pidiendoPos_ = true;
  navigator.geolocation.getCurrentPosition(p => {
    posTec_ = { lat: p.coords.latitude, lng: p.coords.longitude }; pidiendoPos_ = false;
    const cont = container_?.querySelector('#ami-content');
    if (activeTab_ === 'ordenes' && cont?.querySelector('#ami-ord-cuerpo')) renderOrdenes(cont);
  }, () => { pidiendoPos_ = false; }, { maximumAge: 120000, timeout: 15000, enableHighAccuracy: false });
}
function coordsDe(o) {
  const lat = parseFloat(o.latitud), lng = parseFloat(o.longitud);
  return lat > 12 && lat < 16 && lng > -92 && lng < -87 ? { lat, lng } : null;
}
function metrosA(o) {
  const c = posTec_ && coordsDe(o);
  if (!c) return null;
  const rad = x => x * Math.PI / 180, dLat = rad(c.lat - posTec_.lat), dLng = rad(c.lng - posTec_.lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(posTec_.lat)) * Math.cos(rad(c.lat)) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(a));
}
const txtDist = m => (m == null ? '' : m < 995 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

// ── Revisión admin: "ya cambiadas" y "mal ubicadas" ──
async function aprobarYaCambiadoAdmin(id) {
  if (!confirm('¿Confirmar que esta orden la hicimos nosotros? Pasará a aprobada y quedará registrada.')) return;
  try {
    await db.collection(COLECCION).doc(id).update({
      estadoCampo: 'aprobada',
      aprobadoPor: session_.displayName,
      fechaAprobacion: firebase.firestore.Timestamp.now(),
    });
    const o = ordenes_.find(x => x.id === id);
    if (o) { o.estadoCampo = 'aprobada'; o.aprobadoPor = session_.displayName; }
    refrescar();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    toast('Orden confirmada como hecha por nosotros', 'ok');
  } catch (err) { toast('Error: ' + err.message, 'error'); }
}

async function revertirYaCambiadoAdmin(id) {
  if (!confirm('¿Revertir esta orden a pendiente? El técnico podrá trabajarla de nuevo.')) return;
  try {
    await db.collection(COLECCION).doc(id).update({
      estadoCampo: null, yaCambiadoPor: null, yaCambiadoEn: null, yaCambiadoComentario: null,
    });
    const o = ordenes_.find(x => x.id === id);
    if (o) { o.estadoCampo = null; o.yaCambiadoPor = null; }
    refrescar();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    toast('Orden revertida a pendiente', 'ok');
  } catch (err) { toast('Error: ' + err.message, 'error'); }
}

async function corregirCoordenadasAdmin(id) {
  const lat = parseFloat(document.getElementById(`ami-lat-${id}`)?.value);
  const lng = parseFloat(document.getElementById(`ami-lng-${id}`)?.value);
  if (isNaN(lat) || isNaN(lng)) { toast('Ingresa coordenadas válidas', 'error'); return; }
  try {
    await db.collection(COLECCION).doc(id).update({
      latitud: lat, longitud: lng, estadoCampo: null, malUbicadoPor: null, malUbicadoEn: null,
    });
    const o = ordenes_.find(x => x.id === id);
    if (o) { o.latitud = lat; o.longitud = lng; o.estadoCampo = null; }
    refrescar();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    toast('Coordenadas actualizadas', 'ok');
  } catch (err) { toast('Error: ' + err.message, 'error'); }
}

async function revertirMalUbicadoAdmin(id) {
  if (!confirm('¿Revertir esta orden a pendiente?')) return;
  try {
    await db.collection(COLECCION).doc(id).update({
      estadoCampo: null, malUbicadoPor: null, malUbicadoEn: null,
    });
    const o = ordenes_.find(x => x.id === id);
    if (o) o.estadoCampo = null;
    refrescar();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    toast('Orden revertida a pendiente', 'ok');
  } catch (err) { toast('Error: ' + err.message, 'error'); }
}

// Guarda la meta de una pareja (persistente en ami_config/metas).
async function guardarMeta(pareja, valor) {
  const n = parseInt(valor, 10);
  metas_[pareja] = isNaN(n) || n < 0 ? 0 : n;
  try {
    await refMetasAmi().set({ parejas: metas_ }, { merge: true });
    if (activeTab_ !== 'ordenes' && activeTab_ !== 'mapa') setTab(activeTab_);
  } catch (err) {
    toast('No se pudo guardar la meta: ' + err.message, 'error');
  }
}

function abrirRevision(tipo) {
  revTipo_ = tipo;
  pintarRevision();
  container_.querySelector('#ami-sheet-rev')?.classList.add('open');
}

function pintarRevision() {
  const body = container_.querySelector('#ami-sheet-rev-body');
  if (!body) return;
  const yc = revTipo_ === 'yc';
  const arr = ordenes_.filter(o => o.estadoCampo === (yc ? 'ya_cambiado' : 'mal_ubicado'));
  container_.querySelector('#ami-sheet-rev-title').textContent = yc ? 'Reportadas como ya cambiadas' : 'Mal ubicadas';
  const ycCard = (o) => `
    <div class="cm-verif" style="flex-direction:column;align-items:stretch;gap:8px">
      <div style="display:flex;justify-content:space-between;gap:10px">
        <div style="min-width:0"><div class="cm-wo">NC ${escA(o.nc || '—')}</div><div class="cm-cli">${escA(o.cliente || '—')}</div></div>
        <div class="cm-meta" style="text-align:right;flex-shrink:0">${fmtFA(o.yaCambiadoEn)}<br>${escA(o.yaCambiadoPor || '—')}</div>
      </div>
      ${o.yaCambiadoComentario ? `<div style="font-size:12px;color:var(--text-2);padding:8px 10px;background:rgba(255,255,255,.04);border-radius:8px">${escA(o.yaCambiadoComentario)}</div>` : ''}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <button class="cm-btn ok ami-yc-aprobar" data-id="${o.id}">Lo hicimos nosotros</button>
        <button class="cm-btn ami-yc-revertir" data-id="${o.id}">Revertir</button>
      </div>
    </div>`;
  const muCard = (o) => `
    <div class="cm-verif" style="flex-direction:column;align-items:stretch;gap:8px">
      <div style="display:flex;justify-content:space-between;gap:10px">
        <div style="min-width:0"><div class="cm-wo">NC ${escA(o.nc || '—')}</div><div class="cm-cli">${escA(o.cliente || '—')}</div><div class="cm-meta">${escA(o.direccion || '')}</div></div>
        <div class="cm-meta" style="text-align:right;flex-shrink:0">${fmtFA(o.malUbicadoEn, false)}<br>${escA(o.malUbicadoPor || '—')}</div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <input class="form-input" id="ami-lat-${o.id}" type="number" step="any" placeholder="Latitud" value="${escA(o.latitud || '')}" style="font-size:13px;padding:9px 10px"/>
        <input class="form-input" id="ami-lng-${o.id}" type="number" step="any" placeholder="Longitud" value="${escA(o.longitud || '')}" style="font-size:13px;padding:9px 10px"/>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <button class="cm-btn ok ami-mu-guardar" data-id="${o.id}">Guardar coordenadas</button>
        <button class="cm-btn ami-mu-revertir" data-id="${o.id}">Revertir a pendiente</button>
      </div>
    </div>`;
  body.innerHTML = arr.length
    ? `<div style="font-size:12.5px;color:var(--text-3);margin-bottom:12px">${yc ? 'Confirma si las hicimos nosotros o devuélvelas a pendiente.' : 'Corrige las coordenadas o devuélvelas a pendiente.'}</div>
       <div class="flex-col gap-8">${arr.map(yc ? ycCard : muCard).join('')}</div>`
    : `<div style="text-align:center;padding:24px;color:var(--text-3);font-size:13px">Nada pendiente de revisar.</div>`;
  body.querySelectorAll('.ami-yc-aprobar').forEach(b => b.onclick = () => aprobarYaCambiadoAdmin(b.dataset.id));
  body.querySelectorAll('.ami-yc-revertir').forEach(b => b.onclick = () => revertirYaCambiadoAdmin(b.dataset.id));
  body.querySelectorAll('.ami-mu-guardar').forEach(b => b.onclick = () => corregirCoordenadasAdmin(b.dataset.id));
  body.querySelectorAll('.ami-mu-revertir').forEach(b => b.onclick = () => revertirMalUbicadoAdmin(b.dataset.id));
}

function abrirMetas() {
  const body = container_.querySelector('#ami-sheet-metas-body');
  if (!body) return;
  // Todas las parejas de AMI, no solo las que tienen técnicos asignados hoy:
  // si hoy nadie estaba asignado, la hoja salía vacía y no se podía editar.
  const parejas = [...new Set([...parejasActivas_, ...Object.keys(metas_), ...ordenes_.map(o => o.pareja)].filter(Boolean))]
    .sort((a, b) => (parseInt(String(a).replace(/\D/g, ''), 10) || 0) - (parseInt(String(b).replace(/\D/g, ''), 10) || 0));
  body.innerHTML = parejas.length ? `
    <div style="font-size:12.5px;color:var(--text-3);margin-bottom:12px">Cuántos cambios debe hacer cada pareja al día. Se guarda solo y se mantiene hasta que lo cambies.${metaGral_ ? ` La que dejes vacía usa la general: ${metaGral_} (se cambia en Productividad, Metas).` : ''}</div>
    <div class="flex-col gap-8">
      ${parejas.map(p => `
        <div class="cm-verif">
          <span class="cm-par-dot" style="background:${colorPareja(p)}"></span>
          <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600">${escA(p)}</div>${parejasActivas_.includes(p) ? '' : '<div style="font-size:11px;color:var(--text-4)">Sin técnicos asignados hoy</div>'}</div>
          <input type="number" min="0" inputmode="numeric" class="form-input ami-meta-input" data-pareja="${escA(p)}" value="${Number(metas_[p] || 0) || ''}" placeholder="${metaGral_ || 0}" style="width:76px;text-align:center;font-size:15px;padding:9px"/>
        </div>`).join('')}
    </div>` : `<div style="text-align:center;padding:24px;color:var(--text-3);font-size:13px">No hay parejas asignadas a AMI. Asígnalas en Usuarios.</div>`;
  body.querySelectorAll('.ami-meta-input').forEach(inp => { inp.onchange = () => guardarMeta(inp.dataset.pareja, inp.value); });
  container_.querySelector('#ami-sheet-metas')?.classList.add('open');
}

// ── Panel (admin) ─────────────────────────────────
function renderPanel(cont) {
  if (errorCarga_) { cont.innerHTML = `<div class="dev-module"><div class="dev-title">No se pudo cargar</div><p>${escA(errorCarga_)}</p></div>`; return; }
  const total = ordenes_.length;
  const confirmadas = ordenes_.filter(o => o.estadoCampo === 'aprobada').length;
  const porConfirmar = ordenes_.filter(o => o.estadoCampo === 'hecha');
  const visitas = ordenes_.filter(o => o.estadoCampo === 'visita').length;
  const pendientes = ordenes_.filter(o => !o.estadoCampo && !o._yaCambiada).length;
  const arrastradas = ordenes_.filter(o => esResiduo(o) && !o.estadoCampo && !o._yaCambiada && !bloqueadaLect(o)).length;
  const bloqueadas = ordenes_.filter(o => !o.estadoCampo && !o._yaCambiada && bloqueadaLect(o)).length;
  const padron = ordenes_.filter(o => o._yaCambiada).length;
  const yc = ordenes_.filter(o => o.estadoCampo === 'ya_cambiado').length;
  const mu = ordenes_.filter(o => o.estadoCampo === 'mal_ubicado').length;
  const parejas = parejasActivas_;
  const totalHoy = parejas.reduce((s, p) => s + hechasHoyPorPareja(p), 0);
  const totalMeta = parejas.reduce((s, p) => s + metaDe(p), 0);
  const seg = n => total ? (n / total * 100).toFixed(2) : 0;
  const condoConf = condosPorConfirmar().length, totConf = porConfirmar.length + condoConf;
  const deDonde = condoConf ? (porConfirmar.length ? `${porConfirmar.length} de la ruta y ${condoConf} de condominios` : 'De condominios') : '';
  const hora = ts => ts?.toDate ? ts.toDate().toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' }) : '';

  const revisar = [
    totConf ? filaA('warn', ICO_A.check, `${totConf} por confirmar`, deDonde || 'Confirmar por día o todas', 'confirmar') : '',
    yc ? filaA('orange', ICO_A.alerta, `${yc} reportada${yc > 1 ? 's' : ''} como ya cambiada${yc > 1 ? 's' : ''}`, '¿Las hicimos nosotros o se revierten?', 'yc') : '',
    mu ? filaA('violet', ICO_A.pin, `${mu} mal ubicada${mu > 1 ? 's' : ''}`, 'Corregir coordenadas', 'mu') : '',
    arrastradas ? filaA('muted', ICO_A.reloj, `${arrastradas} arrastrada${arrastradas > 1 ? 's' : ''}`, 'Pendientes de rutas anteriores', 'arrastradas') : '',
    bloqueadas ? filaA('muted', ICO_A.candado, `${bloqueadas} bloqueada${bloqueadas > 1 ? 's' : ''} por lectura`, 'No se pueden trabajar estos días', 'bloqueadas') : '',
  ].join('');

  cont.innerHTML = `
    ${cabecera('AMI', `Medidores telegestionados · ${total} en la ruta${condominios_.length ? ` y ${condominios_.length} de condominios` : ''}`,
      `<button class="cm-ico-btn" id="ami-ir-buscar" title="Buscar orden" aria-label="Buscar orden">${svgA(ICO_A.buscar, 17)}</button>
       <button class="cm-ico-btn" id="ami-menu" title="Acciones" aria-label="Acciones">${svgA(ICO_A.dots, 18)}</button>`)}

    <div class="pa-kpis">
      <div class="pa-kpi" data-accion="metas"><small>Hechas hoy</small><b>${totalHoy}${totalMeta ? `<span> / ${totalMeta}</span>` : ''}</b>${totalMeta ? `<div class="pa-kpi-bar"><i style="width:${Math.min(100, Math.round(totalHoy / totalMeta * 100))}%"></i></div>` : '<span class="pa-kpi-s">Toca para poner metas</span>'}</div>
      <div class="pa-kpi ${totConf ? 'warn' : ''}" data-accion="confirmar"><small>Por confirmar</small><b>${totConf}</b><span class="pa-kpi-s">${deDonde || (totConf ? 'Toca para confirmar' : 'Al día')}</span></div>
      <div class="pa-kpi" data-accion="pendientes"><small>Pendientes</small><b>${pendientes - bloqueadas}</b><span class="pa-kpi-s">${arrastradas ? `${arrastradas} arrastrada${arrastradas > 1 ? 's' : ''}` : 'Ninguna arrastrada'}</span></div>
      <div class="pa-kpi" data-accion="visitas"><small>Visitas</small><b>${visitas}</b><span class="pa-kpi-s">Para volver a pasar</span></div>
    </div>

    <div class="ds-sec" style="display:flex;align-items:center">Parejas en campo
      <span data-accion="metas" style="margin-left:auto;font-size:11.5px;font-weight:600;color:var(--tema-acento);text-transform:none;letter-spacing:0;cursor:pointer;padding:4px 0 4px 12px">Cambiar metas</span>
    </div>
    ${parejas.length ? `<div class="pa-parejas">
      ${parejas.map(p => {
        const n = hechasHoyPorPareja(p), meta = metaDe(p);
        const suyas = ordenes_.filter(o => o.pareja === p);
        const porConf = suyas.filter(o => o.estadoCampo === 'hecha').length + condosPorConfirmar(p).length;
        const pend = suyas.filter(o => !o.estadoCampo && !o._yaCambiada && !bloqueadaLect(o));
        const arr = pend.filter(esResiduo).length;
        const ult = suyas.filter(realizada).sort((a, b) => (b.fechaHecha?.seconds || 0) - (a.fechaHecha?.seconds || 0)).slice(0, 3);
        return `
        <div class="pa-par">
          <div class="pa-par-cab">
            <div class="pa-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="md-trk" cx="50" cy="50" r="42" pathLength="100"/><circle class="md-prg" cx="50" cy="50" r="42" pathLength="100" style="--p:${meta ? Math.min(100, Math.round(n / meta * 100)) : 0}"/></svg><b>${n}${meta ? `<small>/${meta}</small>` : ''}</b></div>
            <div style="min-width:0;flex:1">
              <div class="pa-par-t">${escA(p)}</div>
              <div class="pa-par-s">${escA((nombresPareja_[p] || []).join(' · ') || 'Sin técnicos')}</div>
              <div class="pa-par-pills">${porConf ? `<span class="cm-pill warn">${porConf} por confirmar</span>` : ''}<span class="cm-pill muted">${pend.length} pendiente${pend.length !== 1 ? 's' : ''}</span>${arr ? `<span class="cm-pill orange">${arr} arrastrada${arr > 1 ? 's' : ''}</span>` : ''}</div>
            </div>
          </div>
          <div class="pa-ult">
            ${ult.length ? ult.map(o => `<div data-orden="${escA(o.id)}"><span>NC ${escA(o.nc || '—')}</span><span class="pa-ult-c">${escA(o.cliente || '')}</span><span class="pa-ult-h">${claveDiaAMI(o.fechaHecha) === claveDiaAMI(new Date()) ? hora(o.fechaHecha) : fmtFA(o.fechaHecha, false)}</span></div>`).join('') : '<div class="pa-ult-vacio">Sin órdenes realizadas todavía</div>'}
          </div>
          <div class="pa-par-acc">
            ${porConf ? `<button class="cm-btn marca" data-conf-pareja="${escA(p)}">Confirmar ${porConf}</button>` : ''}
            <button class="cm-btn" data-ver-pareja="${escA(p)}">Ver órdenes</button>
          </div>
        </div>`;
      }).join('')}
    </div>` : `<div class="ds-card" style="margin-bottom:22px;font-size:13px;color:var(--text-3)">No hay parejas asignadas a AMI hoy. <span style="color:var(--tema-acento);font-weight:600;cursor:pointer" data-accion="usuarios">Asignar técnicos</span></div>`}

    <div class="ds-sec">Para revisar</div>
    <div class="cm-lista" style="margin-bottom:22px">
      ${revisar || `<div class="cm-fila" style="cursor:default"><div class="cm-fila-ic ok">${svgA(ICO_A.check, 17)}</div><div style="flex:1"><div class="cm-fila-t">Todo al día</div><div class="cm-fila-s">Nada pendiente de revisar</div></div></div>`}
    </div>

    ${condominios_.length ? `<div style="margin-bottom:22px">${renderResumenCondominios()}</div>` : ''}

    <div class="ds-sec">Avance de la ruta</div>
    ${total ? `
    <div class="ds-card">
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px">
        <div class="ds-num-md">${confirmadas + porConfirmar.length}<span style="font-size:14px;font-weight:500;color:var(--text-3)"> / ${total} realizadas</span></div>
        <div style="font-size:15px;font-weight:600;color:var(--am-light)">${Math.round((confirmadas + porConfirmar.length) / total * 100)}%</div>
      </div>
      <div class="cm-seg">
        <i style="width:${seg(confirmadas)}%;background:#22c55e"></i>
        <i style="width:${seg(porConfirmar.length)}%;background:#fbbf24"></i>
        <i style="width:${seg(visitas)}%;background:#94a3b8"></i>
      </div>
      <div class="cm-leyenda">
        <span><b style="background:#22c55e"></b>${confirmadas} confirmadas</span>
        <span><b style="background:#fbbf24"></b>${porConfirmar.length} por confirmar</span>
        <span><b style="background:#94a3b8"></b>${visitas} visitas</span>
        <span><b style="background:rgba(255,255,255,.15)"></b>${pendientes} pendientes</span>
        ${padron ? `<span><b style="background:#16a34a"></b>${padron} ya en el padrón</span>` : ''}
      </div>
    </div>` : `<div class="dev-module"><div class="dev-title">Aún no hay ruta cargada</div><p>Sube el Excel que manda DELSUR con los puntos del día.</p><button class="btn-action marca" data-accion="cargar" style="margin-top:14px">${svgA(ICO_A.subir, 16)} Cargar ruta del día</button></div>`}`;

  cont.querySelector('#ami-menu').onclick = () => abrirAcciones_();
  cont.querySelector('#ami-ir-buscar').onclick = () => { irAOrdenes('pendientes'); container_.querySelector('#ami-buscar')?.focus(); };
  cont.querySelectorAll('[data-orden]').forEach(f => { f.onclick = () => abrirOrden(f.dataset.orden); });
  cont.querySelectorAll('[data-conf-pareja]').forEach(b => { b.onclick = () => abrirConfirmar(b.dataset.confPareja); });
  cont.querySelectorAll('[data-ver-pareja]').forEach(b => { b.onclick = () => { parejaF_ = b.dataset.verPareja; irAOrdenes('pendientes'); }; });
  cont.querySelectorAll('[data-accion]').forEach(f => f.onclick = () => {
    const a = f.dataset.accion;
    if (a === 'confirmar') abrirConfirmar();
    else if (a === 'metas') abrirMetas();
    else if (a === 'usuarios') window.__router?.navigateTo('usuarios');
    else if (a === 'cargar') elegirExcel(importarRuta);
    else if (a === 'yc' || a === 'mu') abrirRevision(a);
    else if (a === 'arrastradas') irAOrdenes('arrastradas');
    else { parejaF_ = 'todas'; irAOrdenes(a); }   // pendientes, visitas, bloqueadas
  });
  cont.querySelectorAll('.ami-condo-abrir').forEach(el => { el.onclick = () => abrirEdificio(el.dataset.key); });
}

// ── Resumen (técnico) ─────────────────────────────
function renderResumenTec(cont) {
  if (!pareja_) {
    cont.innerHTML = `<div class="dev-module"><div class="dev-title">Sin pareja asignada</div><p>Pide que te asignen a una pareja de AMI.</p></div>`;
    return;
  }
  const hoy = claveDiaAMI(firebase.firestore.Timestamp.now());
  const meta = metaDe(pareja_);
  const n = hechasHoyPorPareja(pareja_);
  const pendientes = ordenes_.filter(o => !o.estadoCampo && !bloqueadaLect(o)).length;
  const arrastradas = ordenes_.filter(o => esResiduo(o) && !o.estadoCampo && !bloqueadaLect(o)).length;
  const bloqueadas = ordenes_.filter(o => !o.estadoCampo && bloqueadaLect(o)).length;
  const visitasHoy = ordenes_.filter(o => o.estadoCampo === 'visita' && claveDiaAMI(o.fechaVisita) === hoy).length;
  const hoyLista = [...ordenes_, ...condominios_]
    .filter(o => (realizada(o) && claveDiaAMI(o.fechaHecha) === hoy) || (o.estadoCampo === 'visita' && claveDiaAMI(o.fechaVisita) === hoy))
    .sort((a, b) => ((b.fechaHecha || b.fechaVisita)?.seconds || 0) - ((a.fechaHecha || a.fechaVisita)?.seconds || 0));

  cont.innerHTML = `
    <div class="pa-kpis">
      <div class="pa-kpi"><small>Meta del día</small><b>${n}${meta ? `<span> / ${meta}</span>` : ''}</b>${meta ? `<div class="pa-kpi-bar"><i style="width:${Math.min(100, Math.round(n / meta * 100))}%"></i></div>` : '<span class="pa-kpi-s">Sin meta definida</span>'}</div>
      <div class="pa-kpi" data-ir="visitas"><small>Visitas hoy</small><b>${visitasHoy}</b><span class="pa-kpi-s">Para volver a pasar</span></div>
      <div class="pa-kpi" data-ir="pendientes"><small>Pendientes</small><b>${pendientes}</b><span class="pa-kpi-s">${escA(pareja_)}</span></div>
      <div class="pa-kpi ${arrastradas ? 'warn' : ''}" data-ir="arrastradas"><small>Arrastradas</small><b>${arrastradas}</b><span class="pa-kpi-s">${arrastradas ? 'De rutas anteriores' : 'Ninguna'}</span></div>
    </div>
    ${bloqueadas ? `<div class="cm-lista" style="margin-bottom:20px">${filaA('muted', ICO_A.candado, `${bloqueadas} bloqueada${bloqueadas > 1 ? 's' : ''} por lectura`, 'No se pueden trabajar estos días', 'bloqueadas')}</div>` : ''}

    <div class="ds-sec">Hoy</div>
    ${hoyLista.length ? `<div class="flex-col gap-8">${hoyLista.map(o => tarjetaAmi(o, { estado: true, compacta: true })).join('')}</div>`
      : `<div class="ds-card" style="text-align:center;padding:22px 16px;color:var(--text-3);font-size:13px">Aún no hay cambios ni visitas hoy.</div>`}`;
  cont.querySelectorAll('[data-ir]').forEach(m => m.onclick = () => irAOrdenes(m.dataset.ir));
  cont.querySelectorAll('[data-accion="bloqueadas"]').forEach(f => f.onclick = () => irAOrdenes('bloqueadas'));
  engancharTarjetasAmi(cont, () => renderResumenTec(cont));
}

// ── Órdenes ───────────────────────────────────────
function gruposAmi(lista) {
  const reciente = arr => arr.sort((a, b) => (b.fechaHecha?.seconds || 0) - (a.fechaHecha?.seconds || 0));
  const g = [{ id: 'pendientes', t: 'Pendientes',
    arr: lista.filter(o => !o.estadoCampo && !o._yaCambiada && !bloqueadaLect(o)).sort((a, b) => diasArrastrada(b) - diasArrastrada(a)) }];
  const arrastradas = g[0].arr.filter(esResiduo);
  if (arrastradas.length || filtroOrd_ === 'arrastradas') g.push({ id: 'arrastradas', t: 'Arrastradas', arr: arrastradas });
  if (esAdmin_) {
    g.push({ id: 'porconfirmar', t: 'Por confirmar', arr: reciente([...lista.filter(o => o.estadoCampo === 'hecha'), ...condosPorConfirmar(parejaF_ === 'todas' ? null : parejaF_)]) });
    g.push({ id: 'confirmadas',  t: 'Confirmadas',   arr: reciente(lista.filter(o => o.estadoCampo === 'aprobada')) });
  } else {
    g.push({ id: 'hechas', t: 'Realizadas', arr: reciente(lista.filter(realizada)) });
  }
  g.push({ id: 'visitas', t: 'Visitas', arr: lista.filter(o => o.estadoCampo === 'visita') });
  g.push({ id: 'bloqueadas', t: 'Bloqueadas', arr: lista.filter(o => !o.estadoCampo && !o._yaCambiada && bloqueadaLect(o))
    .sort((a, b) => String(a.fechaLectura).localeCompare(String(b.fechaLectura))) });
  if (esAdmin_) g.push({ id: 'padron', t: 'En el padrón', arr: lista.filter(o => o._yaCambiada && !o.estadoCampo) });
  return g;
}

function renderOrdenes(cont) {
  let lista = ordenes_;
  if (esAdmin_ && parejaF_ !== 'todas') lista = lista.filter(o => parejaF_ === 'sin' ? !o.pareja : o.pareja === parejaF_);
  const grupos = gruposAmi(lista);
  if (!grupos.some(g => g.id === filtroOrd_)) filtroOrd_ = 'pendientes';
  const grupo = grupos.find(g => g.id === filtroOrd_);
  const q = busq_.trim().toLowerCase();
  let mostrar = q
    ? [...ordenes_, ...condominios_].filter(o => [o.nc, o.cliente, o.medidor, o.direccion].some(v => v && String(v).toLowerCase().includes(q)))
    : grupo.arr;
  // Técnico en Pendientes: la siguiente va destacada arriba (las arrastradas
  // primero, porque ya se pasaron de su día) y el resto por cercanía.
  let sig = null;
  if (!esAdmin_ && !q && ['pendientes', 'arrastradas'].includes(filtroOrd_)) {
    pedirPosicion();
    if (posTec_) mostrar = [...mostrar].sort((a, b) => (esResiduo(b) ? 1 : 0) - (esResiduo(a) ? 1 : 0) || (metrosA(a) ?? 1e9) - (metrosA(b) ?? 1e9));
    sig = mostrar[0] || null;
    if (sig) mostrar = mostrar.slice(1);
  }
  const vis = mostrar.slice(0, limite_);
  const parejasL = [...new Set([...ordenes_, ...(esAdmin_ ? condosPorConfirmar() : [])].map(o => o.pareja).filter(Boolean))].sort((a, b) => (parseInt(String(a).replace(/\D/g,''),10)||0) - (parseInt(String(b).replace(/\D/g,''),10)||0));

  // El buscador se crea una sola vez y solo se repintan los resultados: si se
  // volvía a crear al escribir, el teléfono perdía el teclado que se estaba
  // usando (el numérico volvía al de letras) y escribir rápido se trababa.
  let cuerpo = cont.querySelector('#ami-ord-cuerpo');
  if (!cuerpo || !cont.querySelector('#ami-buscar')) {
    cont.innerHTML = `
      ${cabecera(esAdmin_ ? 'Órdenes' : 'Mis órdenes', '', esAdmin_ ? '' : `<button class="cm-btn marca" id="ami-generar" style="height:38px;padding:0 14px">${svgA(ICO_A.mas, 14)} Generar orden</button>`)}
      <div class="buscar-wrap" style="margin-bottom:12px">
        ${svgA(ICO_A.buscar, 14, 'style="color:var(--text-4);flex-shrink:0"')}
        <input class="buscar-input" id="ami-buscar" enterkeyhint="search" placeholder="Buscar NC, cliente o medidor…" autocomplete="off" spellcheck="false" value="${escA(busq_)}"/>
      </div>
      <div id="ami-ord-cuerpo"></div>`;
    cont.querySelector('#ami-generar')?.addEventListener('click', async () => { (await import('./ami_mapa.js')).alEntrar({ generar: true }); window.__router.navigateTo('ami_mapa'); });
    const inp = cont.querySelector('#ami-buscar');
    let tm = null;
    inp.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { busq_ = inp.value; limite_ = 40; renderOrdenes(cont); }, 200); };
    cuerpo = cont.querySelector('#ami-ord-cuerpo');
  }
  cont.querySelector('.ami-sub').textContent = `${!esAdmin_ && pareja_ ? pareja_ + ' · ' : ''}${lista.length} ${lista.length === 1 ? 'orden' : 'órdenes'} en la ruta`;
  const inpB = cont.querySelector('#ami-buscar');
  if (inpB.value !== busq_ && document.activeElement !== inpB) inpB.value = busq_;

  cuerpo.innerHTML = `
    ${!q && esAdmin_ && parejasL.length ? `
    <div class="filter-row" style="margin-bottom:8px">
      ${['todas', ...parejasL, 'sin'].map(p => `<div class="filter-chip ${parejaF_ === p ? 'active' : ''}" data-pareja="${escA(p)}">${p === 'todas' ? 'Todas las parejas' : p === 'sin' ? 'Sin asignar' : escA(p)}</div>`).join('')}
    </div>` : ''}
    ${!q ? `
    <div class="cm-tabs-est">
      ${grupos.map(g => `<div class="cm-est ${g.id === filtroOrd_ ? 'active' : ''} ${g.arr.length ? '' : 'vacio'}" data-est="${g.id}">${g.t}<span>${g.arr.length}</span></div>`).join('')}
    </div>` : `<div style="font-size:12px;color:var(--text-3);margin:2px 2px 10px">${mostrar.length} resultado${mostrar.length !== 1 ? 's' : ''} en la ruta y condominios</div>`}
    ${!q && esAdmin_ && filtroOrd_ === 'arrastradas' && grupo.arr.length ? '<button type="button" class="cm-btn" id="ami-quitar-arr" style="margin:0 0 12px">Quitar órdenes viejas</button>' : ''}
    ${!q && esAdmin_ && filtroOrd_ === 'porconfirmar' && grupo.arr.length ? `
    <button class="btn-action marca" id="ami-conf-btn" style="margin-bottom:12px">${svgA(ICO_A.check, 16)} Confirmar por día o edificio</button>` : ''}
    ${sig ? `
    <div class="cm-sig" data-orden="${escA(sig.id)}">
      <div class="cm-sig-lbl">${esResiduo(sig) ? `Arrastrada ${diasArrastrada(sig)} día${diasArrastrada(sig) > 1 ? 's' : ''}` : 'Siguiente'}${metrosA(sig) != null ? ` · ${txtDist(metrosA(sig))}` : ''}</div>
      <div class="cm-sig-wo"><b>NC ${escA(sig.nc || '—')}</b>${sig.medidor ? `<span>Medidor ${escA(String(sig.medidor).split('-')[0].trim())}</span>` : ''}</div>
      <div class="cm-sig-cli">${escA(sig.cliente || '—')}</div>
      <div class="cm-sig-dir">${escA(sig.direccion || '')}</div>
      <div class="cm-sig-acc">
        <button class="cm-btn">Detalle</button>
        ${coordsDe(sig) ? `<button class="cm-btn marca" data-navegar="${escA(sig.id)}">${svgA(ICO_A.nav, 15)} Navegar</button>` : ''}
      </div>
    </div>
    ${vis.length ? `<div class="ds-sec" style="margin:18px 2px 8px">Después${posTec_ ? ' · por cercanía' : ''}</div>` : ''}` : ''}
    ${vis.length ? `<div class="crc-grid">${vis.map(o => tarjetaAmi(o, { estado: !!q || ['hechas', 'confirmadas'].includes(filtroOrd_) })).join('')}</div>
      ${mostrar.length > vis.length ? `<button class="cm-btn" id="ami-ver-mas" style="width:100%;height:44px;margin-top:10px">Ver ${Math.min(40, mostrar.length - vis.length)} más (${mostrar.length - vis.length} restantes)</button>` : ''}`
      : sig ? '' : `<div class="ds-card" style="text-align:center;padding:24px 16px;color:var(--text-3);font-size:13px">${errorCarga_ ? escA(errorCarga_) : q ? 'Nada coincide en la ruta actual.' : ordenes_.length ? `No hay órdenes en "${grupo.t}".` : 'Aún no hay ruta cargada.'}</div>`}
    <div id="ami-hist-resultados"></div>`;

  cont.querySelectorAll('[data-pareja]').forEach(c => c.onclick = () => { parejaF_ = c.dataset.pareja; limite_ = 40; renderOrdenes(cont); });
  cont.querySelectorAll('[data-est]').forEach(c => c.onclick = () => { filtroOrd_ = c.dataset.est; limite_ = 40; renderOrdenes(cont); });
  cont.querySelector('#ami-ver-mas')?.addEventListener('click', () => { limite_ += 40; renderOrdenes(cont); });
  cont.querySelector('#ami-conf-btn')?.addEventListener('click', () => abrirConfirmar());
  cont.querySelector('#ami-quitar-arr')?.addEventListener('click', abrirQuitarArrastradas);
  engancharTarjetasAmi(cont, () => renderOrdenes(cont));
  // Historial: solo el admin y cuando escribe un NC completo (consulta filtrada)
  if (esAdmin_ && /^\d{6,}$/.test(busq_.trim())) buscarHistorial(busq_.trim());
}

// ── Quitar arrastradas (oficina) ──────────────────
// Borra de ami_ordenes las pendientes de rutas anteriores que ya no se van a
// trabajar. Vienen marcadas las de más de 30 días; se quitan solo las marcadas.
function abrirQuitarArrastradas() {
  const ID = 'hoja-quitar-arr', una = (k, a, b) => (k === 1 ? a : b);
  const lista = ordenes_.filter(o => esResiduo(o) && !o.estadoCampo && !o._yaCambiada && !bloqueadaLect(o)
    && (parejaF_ === 'todas' || (parejaF_ === 'sin' ? !o.pareja : o.pareja === parejaF_))).sort((a, b) => diasArrastrada(b) - diasArrastrada(a));
  const sel = new Set(lista.filter(o => diasArrastrada(o) > 30).map(o => o.id));
  let guardando = false;
  const sh = abrirHoja(ID, {
    etiqueta: 'AMI', titulo: 'Quitar órdenes viejas', sub: 'Pendientes de rutas anteriores',
    alCerrar: () => { if (!guardando) cerrarHoja(ID); },
    cuerpo: `<div class="qa-cab"><span></span><button type="button" data-todas></button></div>
      <div class="cp-filas qa-lista">${lista.map(o => `<button type="button" role="checkbox" data-id="${escA(o.id)}"><i>${CHECK_HOJA}</i>
        <div><span>NC ${escA(o.nc || '—')}</span><small>${[o.cliente, o.pareja || 'Sin asignar'].filter(Boolean).map(escA).join(' · ')}</small></div>
        <em>${diasArrastrada(o)} ${una(diasArrastrada(o), 'día', 'días')}</em></button>`).join('')}</div>
      <p class="hj-ayuda cp-nota">Se borran para siempre y dejan de salirles a los técnicos. Si DELSUR las vuelve a mandar en una ruta, entran como nuevas.</p>`,
    pie: '<div class="hj-par"><button type="button" class="hj-btn dos" data-cerrar>Cancelar</button><button type="button" class="hj-btn qa-ok" data-ok></button></div>',
  });
  const ok = sh.querySelector('[data-ok]'), no = sh.querySelector('.hj-pie [data-cerrar]'), todas = sh.querySelector('[data-todas]');
  const pintar = () => {
    sh.querySelectorAll('[data-id]').forEach(b => { const on = sel.has(b.dataset.id); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    sh.querySelector('.qa-cab span').textContent = `${sel.size} de ${lista.length} ${una(lista.length, 'marcada', 'marcadas')}`;
    todas.textContent = sel.size === lista.length ? 'Desmarcar todas' : 'Marcar todas';
    ok.disabled = !sel.size;
    ok.textContent = sel.size ? `Quitar ${sel.size} ${una(sel.size, 'orden', 'órdenes')}` : 'Marca las que quieras quitar';
  };
  sh.querySelector('.qa-lista').onclick = ev => {
    const b = ev.target.closest('[data-id]');
    if (!b || guardando) return;
    if (!sel.delete(b.dataset.id)) sel.add(b.dataset.id);
    pintar();
  };
  todas.onclick = () => { if (guardando) return; if (sel.size === lista.length) sel.clear(); else lista.forEach(o => sel.add(o.id)); pintar(); };
  ok.onclick = async () => {
    if (guardando) return;
    sh.querySelector('.cp-fallo')?.remove();
    guardando = true; ok.disabled = no.disabled = true; ok.textContent = 'Quitando…';
    try {
      if (!navigator.onLine) throw new Error('no hay internet. Inténtalo cuando vuelva la señal');
      // Se leen otra vez: si alguien acaba de trabajar una, esa no se borra
      const col = db.collection(COLECCION);
      const docs = await Promise.all([...sel].map(id => col.doc(id).get()));
      const borrar = docs.filter(d => d.exists && !d.data().estadoCampo);
      const trabajadas = docs.filter(d => d.exists && d.data().estadoCampo).length;
      await guardarLotes(db, borrar.map(d => b => b.delete(col.doc(d.id))));
      guardando = false;
      cerrarHoja(ID);
      toast(`${borrar.length} ${una(borrar.length, 'orden quitada', 'órdenes quitadas')}${trabajadas ? ` · ${trabajadas} no, porque ya ${una(trabajadas, 'la trabajaron', 'las trabajaron')}` : ''}`, 'ok', 5000);
      if (container_?.isConnected) { await cargarOrdenes(); setTab(activeTab_); }
      window.dispatchEvent(new CustomEvent('ami:updated'));
    } catch (err) {
      guardando = false; no.disabled = false; pintar();
      sh.querySelector('.hj-pie').insertAdjacentHTML('afterbegin', `<div class="cp-fallo">No se pudieron quitar: ${escA(err.message)}</div>`);
    }
  };
  pintar();
}

function tarjetaAmi(o, { estado = false, compacta = false } = {}) {
  const dias = diasArrastrada(o);
  const bloq = bloqueadaLect(o);
  const arrastrada = esResiduo(o) && !o.estadoCampo && !bloq;
  const est = o.estadoCampo === 'aprobada' ? ['ok', 'Confirmada']
    : o.estadoCampo === 'hecha' ? (esAdmin_ ? ['warn', 'Por confirmar'] : ['ok', 'Realizada'])
    : o.estadoCampo === 'visita' ? ['warn', 'Visita']
    : o.estadoCampo === 'ya_cambiado' ? ['orange', 'Ya cambiado']
    : o.estadoCampo === 'mal_ubicado' ? ['violet', 'Mal ubicado']
    : ['muted', 'Pendiente'];
  const fecha = o.fechaHecha || o.fechaVisita;
  const meta = [
    realizada(o) && o.hechaPor ? escA(o.hechaPor) : '',
    o.estadoCampo === 'visita' && o.motivoVisita ? escA(o.motivoVisita) : '',
    (realizada(o) || o.estadoCampo === 'visita') && fecha ? fmtFA(fecha) : '',
  ].filter(Boolean).join(' · ');
  return `
    <div class="cm-ord ${arrastrada ? 'arr' : ''} ${bloq ? 'bloq' : ''}" data-orden="${escA(o.id)}">
      <div style="display:flex;align-items:flex-start;gap:10px"><div style="flex:1;min-width:0">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span class="cm-wo">NC ${escA(o.nc || '—')}</span>
        ${arrastrada ? `<span class="cm-pill warn">Arrastrada · ${dias} día${dias > 1 ? 's' : ''}</span>` : ''}
        ${bloq ? `<span class="cm-pill muted">${svgA(ICO_A.candado, 11)} Lectura ${escA(textoFecha(o.fechaLectura))} · se libera ${escA(textoFecha(liberaEl(o.fechaLectura)))}</span>` : ''}
        ${o.tipoSitio === 'condominio' ? `<span class="cm-pill violet">${escA(o.edificio || 'Condominio')}</span>` : ''}
        ${o._yaCambiada ? '<span class="cm-pill ok">En el padrón</span>' : ''}
        ${!o.estadoCampo && !o._yaCambiada && !coordsDe(o) ? '<span class="cm-pill orange">Sin ubicación</span>' : ''}
        ${estado ? `<span class="cm-pill ${est[0]}">${est[1]}</span>` : ''}
      </div>
      ${o.cliente ? `<div class="cm-cli">${escA(o.cliente)}</div>` : ''}
      ${o.tipoSitio === 'condominio' ? `<div class="cm-cli">${escA([o.nivel, o.etiqueta, o.medidor ? 'Medidor ' + o.medidor : ''].filter(Boolean).join(' · '))}</div>` : ''}
      ${o.direccion && !compacta ? `<div class="cm-meta">${escA(o.direccion)}</div>` : ''}
      ${meta ? `<div class="cm-meta">${meta}</div>` : ''}
      </div>
      ${!esAdmin_ && !o.estadoCampo && metrosA(o) != null ? `<span class="cm-dist">${txtDist(metrosA(o))}</span>` : ''}
      ${esAdmin_ ? (o.pareja ? `<span class="cm-pareja" style="color:${colorPareja(o.pareja)};border-color:${colorPareja(o.pareja)}55;background:${colorPareja(o.pareja)}1a">${escA(String(o.pareja).replace('Pareja ', 'P'))}</span>` : '<span class="cm-pill warn" style="flex-shrink:0">Sin asignar</span>') : ''}
      </div>
      ${esAdmin_ && (o.estadoCampo === 'hecha' || puedeDevolverse(o)) ? `
      <div class="cm-ord-acc">
        ${o.estadoCampo === 'hecha' ? `<button class="cm-btn ok" data-confirmar="${o.id}">${svgA(ICO_A.check, 14)} Confirmar</button>` : ''}
        ${puedeDevolverse(o) ? `<button class="cm-btn" data-devolver="${o.id}" style="${o.estadoCampo === 'hecha' ? '' : 'flex:1'}">Devolver a pendiente</button>` : ''}
      </div>` : ''}
    </div>`;
}

function engancharTarjetasAmi(cont, repintar) {
  cont.querySelectorAll('[data-orden]').forEach(t => { t.onclick = e => {
    const nav = e.target.closest('[data-navegar]');
    if (nav) {
      const c = coordsDe(ordenes_.find(x => x.id === nav.dataset.navegar) || {});
      if (c) window.open(`https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`, '_blank');
    } else if (!e.target.closest('[data-confirmar], [data-devolver]')) abrirOrden(t.dataset.orden);
  }; });
  cont.querySelectorAll('[data-confirmar]').forEach(b => b.onclick = () => confirmarOrdenes([b.dataset.confirmar]));
  cont.querySelectorAll('[data-devolver]').forEach(b => b.onclick = async () => {
    const o = [...ordenes_, ...condominios_].find(x => x.id === b.dataset.devolver);
    if (o && await devolverAPendiente(o, session_)) repintar();
  });
}

// Confirmar (aprobar) órdenes hechas — una o varias en lote. Solo admin.
async function confirmarOrdenes(ids, etiqueta) {
  if (!ids || !ids.length) { toast('No hay órdenes por confirmar', 'warn'); return false; }
  const msg = ids.length === 1
    ? '¿Confirmar esta orden como aprobada?'
    : `¿Confirmar ${ids.length} órdenes${etiqueta ? ' ' + etiqueta.trim() : ''}?`;
  if (!confirm(msg)) return false;
  try {
    const ahora = firebase.firestore.Timestamp.now();
    for (let i = 0; i < ids.length; i += 400) {
      const batch = db.batch();
      ids.slice(i, i + 400).forEach(id => {
        batch.update(db.collection(COLECCION).doc(id), {
          estadoCampo: 'aprobada',
          aprobadoPor: session_.displayName,
          fechaAprobacion: ahora,
        });
      });
      await batch.commit();
    }
    ids.forEach(id => { const o = [...ordenes_, ...condominios_].find(x => x.id === id); if (o) { o.estadoCampo = 'aprobada'; o.aprobadoPor = session_.displayName; } });
    toast(ids.length === 1 ? 'Orden confirmada' : `${ids.length} órdenes confirmadas`, 'ok');
    refrescar();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    return true;
  } catch (err) {
    toast('Error al confirmar: ' + err.message, 'error');
    return false;
  }
}

// ── Confirmar por día o todas ──
let confGruposAmi_ = [], confPareja_ = null;
function abrirConfirmar(pareja = null) {
  confPareja_ = pareja || (activeTab_ === 'ordenes' && parejaF_ !== 'todas' && parejaF_ !== 'sin' ? parejaF_ : null);
  pintarConfirmar();
  container_.querySelector('#ami-sheet-confirmar')?.classList.add('open');
}
function pintarConfirmar() {
  const body = container_.querySelector('#ami-sheet-confirmar-body');
  if (!body) return;
  const pareja = confPareja_;
  const lista = ordenes_.filter(o => o.estadoCampo === 'hecha' && (!pareja || o.pareja === pareja))
    .sort((a, b) => (b.fechaHecha?.seconds || 0) - (a.fechaHecha?.seconds || 0));
  const porDia = {};
  lista.forEach(o => { const k = claveDiaAMI(o.fechaHecha) || 'sin-fecha'; (porDia[k] = porDia[k] || []).push(o); });
  const hoy = claveDiaAMI(new Date()), ayerD = new Date(); ayerD.setDate(ayerD.getDate() - 1);
  const ayer = claveDiaAMI(ayerD);
  const etiqueta = k => {
    if (k === 'sin-fecha') return 'Sin fecha';
    const [y, m, d] = k.split('-').map(Number);
    const t = new Date(y, m - 1, d).toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'short' });
    return (k === hoy ? 'Hoy · ' : k === ayer ? 'Ayer · ' : '') + t.charAt(0).toUpperCase() + t.slice(1);
  };
  confGruposAmi_ = Object.keys(porDia).sort().reverse().map(k => ({ fecha: etiqueta(k), ordenes: porDia[k] }));
  container_.querySelector('#ami-sheet-confirmar-title').textContent = 'Por confirmar' + (pareja ? ' · ' + pareja : '');

  // Condominios: por edificio (se cargan y se trabajan así)
  const condos = condosPorConfirmar(pareja), edificios = new Map();
  condos.forEach(o => { const k = claveEdificio(o); if (!edificios.has(k)) edificios.set(k, []); edificios.get(k).push(o); });
  const deEdificio = [...edificios.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'es', { numeric: true }));
  const condosHtml = deEdificio.length ? `
    <div class="ds-sec" style="margin:${lista.length ? 22 : 0}px 2px 8px">Condominios · ${condos.length}</div>
    <div class="flex-col gap-8">
      ${deEdificio.map(([, arr], i) => `
        <div class="cm-verif">
          <div style="flex:1;min-width:0;cursor:pointer" data-ver-edif="${i}">
            <div class="cm-wo" style="font-size:13.5px">${escA(arr[0].edificio || 'Sin edificio')}</div>
            <div class="cm-cli">${escA([arr[0].condominio, `${arr.length} medidor${arr.length > 1 ? 'es' : ''}`].filter(Boolean).join(' · '))}</div>
            <div class="cm-meta">Toca para verlos por nivel</div>
          </div>
          <button class="cm-btn ok" data-conf-edif="${i}">${svgA(ICO_A.check, 14)} Confirmar ${arr.length}</button>
        </div>`).join('')}
    </div>` : '';

  body.innerHTML = lista.length || condos.length ? `${lista.length ? `
    <div style="font-size:12.5px;color:var(--text-3);margin-bottom:12px">${lista.length} realizada${lista.length > 1 ? 's' : ''}${condos.length ? ' de la ruta' : ''} esperando confirmación${pareja ? '' : ' en todas las parejas'}.</div>
    <button class="btn-action marca" style="margin-bottom:16px" data-lote="-1">${svgA(ICO_A.check, 16)} Confirmar todas${condos.length ? ' las de la ruta' : ''} (${lista.length})</button>
    <div class="flex-col" style="gap:16px">
      ${confGruposAmi_.map((g, i) => `
        <div>
          <div class="cm-dia">
            <div style="flex:1;min-width:0"><div class="cm-dia-t">${g.fecha}</div><div class="cm-dia-s">${g.ordenes.length} ${g.ordenes.length > 1 ? 'órdenes' : 'orden'}</div></div>
            <button class="cm-btn ok" data-lote="${i}">${svgA(ICO_A.check, 14)} Confirmar día</button>
          </div>
          <div class="flex-col gap-8">
            ${g.ordenes.map(o => `
              <div class="cm-verif">
                <div style="flex:1;min-width:0">
                  <div class="cm-wo" style="font-size:13.5px">NC ${escA(o.nc || '—')}</div>
                  <div class="cm-cli">${escA(o.cliente || '—')}${!pareja && o.pareja ? ' · ' + escA(o.pareja) : ''}</div>
                  <div class="cm-meta">${escA(o.hechaPor || '—')}</div>
                </div>
                <button class="cm-btn ok" data-uno="${o.id}">${svgA(ICO_A.check, 14)}</button>
              </div>`).join('')}
          </div>
        </div>`).join('')}
    </div>` : ''}${condosHtml}` : `
    <div style="text-align:center;padding:26px 10px">
      <div class="hm-ic am" style="margin:0 auto 12px">${svgA(ICO_A.check, 20)}</div>
      <div style="font-size:15px;font-weight:600">Nada por confirmar</div>
      <div style="font-size:12.5px;color:var(--text-3);margin-top:4px">Todas las realizadas ya están confirmadas.</div>
    </div>`;
  body.querySelectorAll('[data-lote]').forEach(b => b.onclick = () => {
    const i = parseInt(b.dataset.lote, 10);
    const arr = i === -1 ? confGruposAmi_.flatMap(g => g.ordenes) : confGruposAmi_[i].ordenes;
    const etq = (i === -1 ? '' : 'del ' + confGruposAmi_[i].fecha.replace(/^(Hoy|Ayer) · /, '').toLowerCase()) + (pareja ? ' de ' + pareja : '');
    confirmarOrdenes(arr.map(o => o.id), etq);
  });
  body.querySelectorAll('[data-conf-edif]').forEach(b => b.onclick = () => {
    const [, arr] = deEdificio[+b.dataset.confEdif];
    confirmarOrdenes(arr.map(o => o.id), `de ${arr[0].edificio || 'condominio'}`);
  });
  body.querySelectorAll('[data-ver-edif]').forEach(b => b.onclick = () => {
    container_.querySelector('#ami-sheet-confirmar')?.classList.remove('open');
    abrirEdificio(deEdificio[+b.dataset.verEdif][0]);
  });
  body.querySelectorAll('[data-uno]').forEach(b => b.onclick = () => confirmarOrdenes([b.dataset.uno]));
}

// Historial por NC (ami_historial, consulta filtrada por NC exacto)
async function buscarHistorial(nc) {
  const cont = container_.querySelector('#ami-hist-resultados');
  if (!cont) return;
  try {
    const snapH = await db.collection('ami_historial').where('nc', '==', nc).get();
    if (snapH.empty || busq_.trim() !== nc) return;
    const regs = snapH.docs.map(d => d.data()).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    cont.innerHTML = `
      <div class="ds-sec" style="margin-top:18px">Historial del NC <span style="color:var(--text-3);font-weight:500">· ${regs.length}</span></div>
      <div class="flex-col gap-8">
        ${regs.map(r => `
          <div class="cm-ord" style="cursor:default;box-shadow:inset 3px 0 0 #16a34a, var(--sh-card)">
            <div class="cm-wo" style="font-size:13.5px">${escA(r.trabajo || 'Trabajo')}</div>
            <div class="cm-meta">${[r.medidorNuevo ? 'Medidor nuevo ' + escA(r.medidorNuevo) : '', escA(r.pareja || ''), escA(r.fecha || '')].filter(Boolean).join(' · ')}</div>
          </div>`).join('')}
      </div>`;
  } catch (e) { /* sin historial */ }
}

// ── Importar ruta diaria (Excel) ──────────────────
// Columnas: NC (o Contrato), NOMBRE, DIRECCIÓN, DS, MEDIDOR, LATITUD, LONGITUD
// y, si vienen, R.Lec (ruta de lectura), F. Lectura y Forma. Con la fecha de
// lectura la orden se bloquea esos días (ver js/lectura.js).
// NC nuevo -> crea orden con fechaRuta = hoy. NC existente -> actualiza datos
// pero CONSERVA su fechaRuta original (para no perder los días de arrastre).
async function importarRuta(file, otro) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const v = abrirCarga({ etiqueta: 'AMI', titulo: 'Cargar ruta del día', archivo: file.name, otro });
  try {
    const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[\s._-]/g,'');
    // Se leen TODAS las hojas que tengan NC o Contrato (el listado de DELSUR trae
    // "Residencial" y "Forma S"). Cada registro lleva solo lo que su hoja trae.
    const registros = [], repetidos = [], vistos = new Set(), porHoja = [], sinFecha = [];
    let conLectura = false;
    for (const { nombre, filas } of await leerHojas(file)) {
      const hIdx = filas.findIndex(r => r.some(c => ['nc', 'contrato'].includes(norm(c))));
      if (hIdx === -1) continue;
      const head = filas[hIdx].map(norm);
      const col = (...alias) => head.findIndex(h => alias.includes(h));
      const iNc = col('nc', 'contrato'), iLat = col('latitud','lat'), iLng = col('longitud','long','lng'), iLect = col('flectura', 'fechalectura', 'fechadelectura', 'flec'), iBid = col('bidireccional');
      const campos = Object.entries({
        nombre: col('nombre','cliente'),
        direccion: col('direccion','direccin','direc','direcc'),
        municipio: col('municipio'),
        ds: col('ds', 'transformador'),
        medidor: col('medidor', 'serie', 'serial', 'medidoractual'),
        marca: col('fabricante', 'marca'),
        modelo: col('denomtipo', 'modelo'),
        rutaLectura: col('rlec', 'rutalectura', 'rutalec', 'ruta', 'ulec', 'unlect'),
        forma: col('forma'),
        medidorInstalar: col('medidorainstalar'),
        programacion: col('programacion'),
      }).filter(([, k]) => k >= 0);
      const formaHoja = (/^\s*forma\s+(\S+)/i.exec(nombre) || [])[1] || '';   // hoja "Forma S"
      const antes = registros.length;
      if (iLect >= 0) conLectura = true;
      for (const r of filas.slice(hIdx + 1)) {
        const val = k => String(r[k] ?? '').replace(/\s+/g, ' ').trim();
        const nc = val(iNc);
        if (!nc) continue;
        if (vistos.has(nc)) { repetidos.push(nc); continue; }   // repetido en el archivo: una sola vez
        vistos.add(nc);
        const datos = Object.fromEntries(campos.map(([c, k]) => [c, val(k)]));
        if ('nombre' in datos) datos.cliente = datos.nombre;
        if (formaHoja && !datos.forma) datos.forma = formaHoja;
        if (iBid >= 0) datos.bidireccional = !!val(iBid) && !/^no$/i.test(val(iBid));
        if (iLat >= 0 && iLng >= 0) { datos.latitud = val(iLat); datos.longitud = val(iLng); }
        if (iLect >= 0) { datos.fechaLectura = fechaLecturaDe(r[iLect]); if (!datos.fechaLectura) sinFecha.push(nc); }
        registros.push({ nc, datos, latitud: datos.latitud, longitud: datos.longitud, fechaLectura: datos.fechaLectura || '' });
      }
      if (registros.length > antes) porHoja.push([nombre, registros.length - antes]);
    }
    if (!porHoja.length) throw new Error(vistos.size ? 'No encontré órdenes con NC.' : 'No encontré la columna NC o Contrato, o no trae órdenes.');

    // Lo que ya hay en AMI (sin las ocultas)
    const snap = await db.collection(COLECCION).get();
    const activas = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(visibleAmi);
    const existentesPorNC = new Map();
    activas.forEach(o => { const nc = String(o.nc ?? '').trim(); if (nc) existentesPorNC.set(nc, o); });
    let padron = new Set();
    try { padron = await padronAmi(true); } catch {}
    if (!v.abierta) return;
    const col = db.collection(COLECCION);
    const refs = new Map(registros.map(r => [r.nc, col.doc()]));   // fijas: si hay que reintentar no se duplican
    const lote = col.doc().id;                                       // para volver a mostrar juntas las que se ocultan
    const una = (k, a, b) => (k === 1 ? a : b);
    const TERMINADAS = ['hecha', 'aprobada', 'ya_cambiado', 'mal_ubicado', 'visita'];
    const ultima = o => Math.max(0, ...[o.fechaHecha, o.fechaVisita, o.yaCambiadoEn, o.malUbicadoEn].map(x => aFecha(x)?.getTime() || 0));

    // Para qué fecha es la ruta (permite cargar hoy una ruta del sábado sin
    // que se marque como arrastrada). Por defecto: mañana. 'sin' = listado de
    // pendientes que no es de un solo día: sin fechaRuta, nunca sale arrastrada.
    const dia = n => { const d = new Date(); d.setDate(d.getDate() + n); return claveDiaAMI(d); };
    let clave = dia(1), modo = 'agregar', condos = 'dejar';
    const fecha = () => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clave); return m ? new Date(+m[1], +m[2] - 1, +m[3], 6, 0, 0) : null; };

    // Qué pasa con cada orden. 'solo': queda únicamente este listado. Lo que
    // estaba trabajado hace más de 15 días se oculta y entra otra vez como
    // pendiente; lo trabajado hace poco es de ahora y no se deshace.
    const planear = () => {
      const solo = modo === 'solo', p = { crear: [], otraVez: [], siguen: [], recientes: [], ocultar: [] };
      registros.forEach(r => {
        const o = existentesPorNC.get(r.nc), condo = o?.tipoSitio === 'condominio';
        if (!o) p.crear.push(r);
        else if (!solo) p.siguen.push(r);
        else if (condo && condos === 'ocultar') p.otraVez.push(r);
        else if (!TERMINADAS.includes(o.estadoCampo)) p.siguen.push(r);
        else if (Date.now() - ultima(o) < 15 * 86400000) p.recientes.push(r);
        else p.otraVez.push(r);
      });
      if (solo) {
        const quedan = new Set([...p.siguen, ...p.recientes].map(r => existentesPorNC.get(r.nc).id));
        p.ocultar = activas.filter(o => !quedan.has(o.id) && (o.tipoSitio !== 'condominio' || condos === 'ocultar' || p.otraVez.some(r => existentesPorNC.get(r.nc).id === o.id)));
      }
      return p;
    };

    const pintar = () => {
      const p = planear(), solo = modo === 'solo', entran = [...p.crear, ...p.otraVez];
      const nc = l => l.map(r => r.nc);
      const total = solo ? entran.length + p.siguen.length : p.crear.length;
      const conDia = entran.length > 0;
      const trabajadas = solo ? [] : p.siguen.filter(r => ['hecha', 'aprobada', 'ya_cambiado'].includes(existentesPorNC.get(r.nc).estadoCampo));
      const enPadron = solo ? [] : p.crear.filter(r => padron.has(r.nc));
      const sinPunto = entran.filter(r => !puntoDe(r.latitud, r.longitud)), sinMedidor = registros.filter(r => !r.datos.medidor && !existentesPorNC.get(r.nc)?.medidor);
      const bloqueadas = registros.filter(r => enLectura(r.fechaLectura));
      const ids = new Set(p.otraVez.map(r => existentesPorNC.get(r.nc).id)), otras = p.ocultar.filter(o => !ids.has(o.id));
      const porConf = otras.filter(o => o.estadoCampo === 'hecha').length, hayCondos = activas.some(o => o.tipoSitio === 'condominio');
      const textoBoton = () => { const d = fecha(); return conDia && clave !== 'sin' && !d ? 'Elige el día' : solo ? `Dejar solo ${una(total, 'esta orden', `estas ${total}`)}` : !conDia ? `Actualizar ${p.siguen.length}` : clave === 'sin' ? `Cargar ${total} sin día fijo` : `Cargar para el ${d.toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'short' })}`; };
      v.mostrar({
        arriba: `${activas.length ? `<div class="cp-modo" role="group" aria-label="Qué hacer con las que ya están">
            <button type="button" class="${solo ? '' : 'on'}" aria-pressed="${!solo}" data-modo="agregar">Agregar</button>
            <button type="button" class="${solo ? 'on' : ''}" aria-pressed="${solo}" data-modo="solo">Dejar solo este listado</button></div>` : ''}
          ${conDia ? `<div class="cp-campo"><b>¿De qué día es esta ruta?</b>
          <div class="cp-ops"><button type="button" data-dia="${dia(0)}">Hoy</button><button type="button" data-dia="${dia(1)}">Mañana</button><button type="button" data-dia="sin">Sin día fijo</button></div>
          <input class="form-input" type="date" aria-label="Día de la ruta" value="${clave === 'sin' ? dia(1) : escA(clave)}"/><small></small></div>` : ''}
          ${solo && hayCondos ? `<div class="cp-campo"><b>¿Y los condominios?</b><div class="cp-ops" style="margin:0">
            <button type="button" class="${condos === 'dejar' ? 'on' : ''}" aria-pressed="${condos === 'dejar'}" data-condos="dejar">Dejarlos</button>
            <button type="button" class="${condos === 'ocultar' ? 'on' : ''}" aria-pressed="${condos === 'ocultar'}" data-condos="ocultar">Ocultarlos también</button></div></div>` : ''}`,
        total,
        unidad: solo ? una(total, 'orden pendiente', 'órdenes pendientes') : una(total, 'orden nueva', 'órdenes nuevas'),
        sub: solo ? 'Es lo único que queda en la ruta de AMI' : total ? 'Entran sin pareja: se asignan en el mapa' : 'Todas las del archivo ya estaban en AMI',
        puntos: (solo ? [...entran, ...p.siguen] : entran).map(r => puntoDe(r.latitud, r.longitud, enLectura(r.fechaLectura) ? '#94a3b8' : '#22c55e')).filter(Boolean),
        leyenda: [['#22c55e', solo ? 'Pendientes' : 'Nuevas'], ...(bloqueadas.length ? [['#94a3b8', 'En lectura hoy']] : [])],
        filas: [
          ...(porHoja.length > 1 && !solo ? porHoja.map(([h, n]) => ({ n, txt: `De la hoja "${h}"` })) : []),
          solo && p.crear.length && { n: p.crear.length, txt: 'Nuevas', sub: 'No estaban en AMI. Entran sin pareja', color: '#22c55e' },
          p.otraVez.length && { n: p.otraVez.length, txt: 'Ya se habían trabajado: vuelven a pendientes', sub: 'Entran sin pareja. Lo que se hizo antes queda guardado', color: '#f59e0b' },
          p.siguen.length && { n: p.siguen.length, txt: solo ? 'Ya estaban pendientes: se quedan' : 'Ya estaban: se actualizan sus datos', sub: solo ? 'Conservan su pareja' : 'Conservan su día de ruta, estado y pareja', color: '#60a5fa' },
          p.recientes.length && { n: p.recientes.length, txt: 'Trabajadas hace poco: no se tocan', sub: 'Se marcaron en los últimos 15 días' },
          otras.length && { n: otras.length, txt: 'Se ocultan', sub: 'No se borran: puedes volver a mostrarlas en Acciones', color: '#f87171' },
          bloqueadas.length && { n: bloqueadas.length, txt: 'Bloqueadas hoy por lectura' },
        ].filter(Boolean),
        revisar: [
          { n: porConf, txt: `de las que se ocultan ${una(porConf, 'está hecha y sin confirmar', 'están hechas y sin confirmar')}` },
          { n: trabajadas.length, txt: una(trabajadas.length, 'ya está trabajada: no vuelve a salir pendiente. Para que salga, usa "Dejar solo este listado"', 'ya están trabajadas: no vuelven a salir pendientes. Para que salgan, usa "Dejar solo este listado"'), lista: nc(trabajadas) },
          { n: sinPunto.length, txt: una(sinPunto.length, 'sin coordenadas: no sale en el mapa', 'sin coordenadas: no salen en el mapa'), lista: nc(sinPunto) },
          { n: enPadron.length, txt: una(enPadron.length, 'nueva está en "ya cambiados": no le sale al técnico', 'nuevas están en "ya cambiados": no les salen a los técnicos'), lista: nc(enPadron) },
          { n: sinMedidor.length, txt: 'sin número de medidor', lista: nc(sinMedidor) },
          { n: sinFecha.length, txt: 'sin fecha de lectura válida: no se bloquean', lista: sinFecha },
          { n: conLectura ? 0 : 1, sinNumero: true, txt: 'El archivo no trae fecha de lectura: ninguna se bloquea por lectura' },
          { n: repetidos.length, txt: una(repetidos.length, 'NC repetido en el archivo: se carga una vez', 'NC repetidos en el archivo: se cargan una vez'), lista: repetidos },
        ],
        alPintar: ({ cuerpo, boton }) => {
          const inp = cuerpo.querySelector('input[type="date"]'), ops = cuerpo.querySelectorAll('[data-dia]');
          const marcar = () => {
            ops.forEach(b => { b.classList.toggle('on', b.dataset.dia === clave); b.setAttribute('aria-pressed', b.dataset.dia === clave); });
            if (inp) { inp.hidden = clave === 'sin'; cuerpo.querySelector('.cp-campo small').textContent = clave === 'sin' ? 'Para un listado de pendientes que se trabaja en varios días: no salen como arrastradas.' : 'Lo que no se haga ese día sale después como arrastrado.'; }
            boton(textoBoton(), !conDia || clave === 'sin' || !!fecha());
          };
          ops.forEach(b => { b.onclick = () => { clave = b.dataset.dia; if (clave !== 'sin') inp.value = clave; marcar(); }; });
          if (inp) inp.oninput = () => { clave = inp.value; marcar(); };
          cuerpo.querySelectorAll('[data-modo]').forEach(b => { b.onclick = () => { if (modo === b.dataset.modo) return; modo = b.dataset.modo; if (modo === 'solo') clave = 'sin'; pintar(); }; });
          cuerpo.querySelectorAll('[data-condos]').forEach(b => { b.onclick = () => { condos = b.dataset.condos; pintar(); }; });
          marcar();
        },
        boton: textoBoton(),
        alCargar: async avance => {
          const ahora = firebase.firestore.Timestamp.now(), f = fecha();
          const deDia = clave === 'sin' || !f ? { fechaRuta: null, sinDia: true } : { fechaRuta: firebase.firestore.Timestamp.fromDate(f) };
          await guardarLotes(db, [
            ...entran.map(r => b => b.set(refs.get(r.nc), {
              nombre: '', cliente: '', direccion: '', ds: '', medidor: '', latitud: '', longitud: '',
              ...r.datos, nc: r.nc, pareja: null, estadoCampo: null, ...deDia, importadaEn: ahora, ...(solo ? { sinPadron: true } : {}),
            })),
            // Las que ya estaban conservan estado y pareja. Solo se escribe lo que
            // trae el archivo: una columna que no viene no borra el dato. Con "solo
            // este listado" las pendientes viejas dejan de ser arrastradas.
            ...p.siguen.map(r => {
              const o = existentesPorNC.get(r.nc), upd = { ...r.datos };
              if (solo) { upd.sinPadron = true; if (o.tipoSitio !== 'condominio' && clave === 'sin') Object.assign(upd, deDia); }
              return Object.keys(upd).length ? b => b.update(col.doc(o.id), upd) : null;
            }).filter(Boolean),
            ...p.ocultar.map(o => b => b.update(col.doc(o.id), { archivada: true, archivadaEn: ahora, archivadaPor: session_.displayName, archivadaLote: lote })),
          ], avance);
          toast(solo ? `AMI quedó con ${total} pendientes · ${p.ocultar.length} ocultas` : `Ruta cargada: ${p.crear.length} nuevas, ${p.siguen.length} actualizadas`, 'ok', 5000);
          await despuesDeCargar();
        },
      });
    };
    pintar();
  } catch (err) { v.error(err.message); }
}

// ── Órdenes ocultas: volver a mostrarlas, por tandas ──
function abrirOcultas() {
  const ID = 'hoja-ocultas', una = (k, a, b) => (k === 1 ? a : b);
  const tandas = new Map();
  ocultas_.forEach(o => { const k = o.archivadaLote || 'x'; (tandas.get(k) || tandas.set(k, []).get(k)).push(o); });
  const lista = [...tandas.values()].sort((a, b) => (aFecha(b[0].archivadaEn) || 0) - (aFecha(a[0].archivadaEn) || 0));
  const sh = abrirHoja(ID, {
    etiqueta: 'AMI', titulo: 'Órdenes ocultas', sub: 'No salen en listas ni en el mapa. Lo hecho sigue en los reportes',
    cuerpo: lista.length ? `<div class="cp-filas">${lista.map((t, i) => {
      const hechas = t.filter(o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada').length;
      return `<div><b>${t.length}</b><div style="flex:1;min-width:0"><span>Ocultas el ${escA(txtFechaHora(t[0].archivadaEn) || '—')}</span><small>${escA([t[0].archivadaPor, `${hechas} ${una(hechas, 'realizada', 'realizadas')}`].filter(Boolean).join(' · '))}</small></div>
        <button type="button" class="cm-btn" data-tanda="${i}">Mostrar</button></div>`; }).join('')}</div>`
      : '<p class="hj-ayuda" style="padding:18px 0">No hay órdenes ocultas.</p>',
    pie: '<button type="button" class="hj-btn dos" data-cerrar>Cerrar</button>',
  });
  sh.querySelectorAll('[data-tanda]').forEach(b => { b.onclick = async () => {
    // Si el NC ya está otra vez en la ruta, la vieja sigue oculta: saldría doble
    const hay = new Set([...ordenes_, ...condominios_].map(o => String(o.nc ?? '').trim()));
    const t = lista[+b.dataset.tanda], van = t.filter(o => !hay.has(String(o.nc ?? '').trim())), no = t.length - van.length;
    if (!van.length) { toast('Todas esas ya están otra vez en la ruta', 'warn'); return; }
    if (!confirm(`¿Volver a mostrar ${van.length} ${una(van.length, 'orden', 'órdenes')}?${no ? `\n\n${no} ${una(no, 'sigue oculta', 'siguen ocultas')} porque su NC ya está otra vez en la ruta.` : ''}`)) return;
    b.disabled = true; b.textContent = 'Un momento…';
    try {
      if (!navigator.onLine) throw new Error('no hay internet');
      await guardarLotes(db, van.map(o => x => x.update(db.collection(COLECCION).doc(o.id), { archivada: false })));
      cerrarHoja(ID);
      toast(`${van.length} ${una(van.length, 'orden visible', 'órdenes visibles')} otra vez`, 'ok');
      await despuesDeCargar();
    } catch (err) { b.disabled = false; b.textContent = 'Mostrar'; toast('No se pudo: ' + err.message, 'error'); }
  }; });
}

// Con lo recién cargado: Panel al día y aviso al mapa
async function despuesDeCargar() {
  if (container_?.isConnected) { await cargarOrdenes(); setTab('panel'); }
  window.dispatchEvent(new CustomEvent('ami:updated'));
}

// ══════════════════════════════════════════════════
// CONDOMINIOS — Fase 1: importador (ver SPEC_AMI_Condominios.md)
// Cada medidor sigue siendo su propia orden en ami_ordenes, con los campos
// tipoSitio:'condominio', condominio, edificio, nivel (+ etiqueta, forma).
// Sin fechaRuta: no entran a la lógica de arrastradas.
// ══════════════════════════════════════════════════

// Orden natural de niveles: PB/Sótano antes de 1, 2 antes de 10.
function claveNivel(n) {
  const t = String(n ?? '').toLowerCase();
  if (/s[oó]tano|^s\d/.test(t)) return -10 + (parseInt(t.replace(/\D/g, ''), 10) || 0) * -1;
  if (/^pb$|planta ?baja|^p\.?b\.?$/.test(t.trim())) return 0;
  const num = parseInt(t.replace(/\D/g, ''), 10);
  return isNaN(num) ? 999 : num;
}
const ordenarNiveles = arr => arr.slice().sort((a, b) => claveNivel(a) - claveNivel(b) || String(a).localeCompare(String(b)));

// "13.69, -89.19" · "13.69 -89.19" · enlace de Google Maps con "@13.69,-89.19"
function parseCoordenadas(txt) {
  const nums = String(txt || '').match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 2) return null;
  const lat = parseFloat(nums[0]), lng = parseFloat(nums[1]);
  // Mismo rango que valida el mapa (El Salvador / Centroamérica)
  if (!(lat > 12 && lat < 16 && lng > -92 && lng < -87)) return null;
  return { lat, lng };
}

// Resumen en el Panel (admin): qué condominios/edificios hay cargados y su avance
function renderResumenCondominios() {
  if (!condominios_.length) return '';
  const grupos = new Map();
  condominios_.forEach(o => {
    const k = `${o.condominio || 'Sin nombre'}|${o.edificio || 'Sin edificio'}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(o);
  });
  const filas = [...grupos.entries()].map(([k, arr]) => {
    const [condo, edif] = k.split('|');
    const hechas = arr.filter(o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada').length;
    const pct = arr.length ? Math.round(hechas / arr.length * 100) : 0;
    const niveles = new Set(arr.map(o => o.nivel || '')).size;
    const sinAsignar = arr.filter(o => !o.pareja).length;
    const porConf = arr.filter(o => o.estadoCampo === 'hecha').length;
    return `
      <div class="ami-condo-abrir" data-key="${escapeHtml(k)}" style="padding:12px 0;border-top:1px solid var(--border);cursor:pointer">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:8px">
          <div style="min-width:0">
            <div style="font-size:14px;font-weight:600">${escapeHtml(edif)}</div>
            <div style="font-size:11px;color:var(--text-4);margin-top:2px">${escapeHtml(condo)} · ${niveles} nivel${niveles !== 1 ? 'es' : ''}${sinAsignar ? ` · ${sinAsignar} sin asignar` : ''}</div>
            ${porConf ? `<div style="margin-top:6px"><span class="cm-pill warn">${porConf} por confirmar</span></div>` : ''}
          </div>
          <div style="font-size:12px;color:var(--text-3);white-space:nowrap;display:flex;align-items:center;gap:6px">${hechas} / ${arr.length}
            <svg viewBox="0 0 24 24" fill="none" stroke="var(--text-4)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="9 18 15 12 9 6"/></svg></div>
        </div>
        <div class="ds-bar"><i class="am" style="width:${pct}%"></i></div>
      </div>`;
  }).join('');
  return `
    <div class="ds-card" style="margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px">
        <div style="font-size:14px;font-weight:600">Condominios</div>
        <div style="font-size:12px;color:var(--text-4)">${condominios_.length} medidores</div>
      </div>
      <div style="font-size:11px;color:var(--text-4);margin-bottom:6px">Aparte de la ruta diaria. Toca un edificio para asignar niveles a parejas y confirmar; el técnico lo ve en el mapa como una sola gota.</div>
      ${filas}
    </div>`;
}

async function importarCondominio(file, otro) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const v = abrirCarga({ etiqueta: 'AMI', titulo: 'Cargar condominio', archivo: file.name, otro });
  try {
    const matriz = await leerHoja(file, { matriz: true });
    const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s._/-]/g, '');
    // Encabezados: la fila que tenga NC o Contrato (en los Excel de condominio el NC viene como "Contrato")
    const hIdx = matriz.findIndex(r => r.some(c => ['nc', 'contrato'].includes(norm(c))));
    if (hIdx === -1) throw new Error('No encontré la columna NC o Contrato.');
    const head = matriz[hIdx].map(norm);
    const col = (...alias) => head.findIndex(h => alias.includes(h));
    const colIncl = (...parts) => head.findIndex(h => parts.some(p => h.includes(p)));
    const idx = {
      nc:        col('nc', 'contrato'),
      nivel:     colIncl('nivel', 'piso'),
      edificio:  colIncl('edificio', 'torre'),
      etiqueta:  colIncl('etiqueta', 'apartamento', 'apto', 'unidad', 'local'),
      medidor:   col('medidor', 'serie'),
      nombre:    col('nombre', 'cliente'),
      forma:     colIncl('forma'),
      direccion: col('direccion', 'direccin', 'direc'),
      ds:        col('ds'),
      lat:       col('latitud', 'lat'),
      lng:       col('longitud', 'long', 'lng'),
    };
    if (idx.nivel === -1) throw new Error('No encontré la columna de Nivel o Piso.');
    const val = (r, i) => i >= 0 ? String(r[i] ?? '').trim().replace(/\s+/g, ' ') : '';

    const filas = [];
    for (const r of matriz.slice(hIdx + 1)) {
      const nc = val(r, idx.nc);
      if (!nc) continue;
      filas.push({
        nc, nivel: val(r, idx.nivel), edificio: val(r, idx.edificio), etiqueta: val(r, idx.etiqueta),
        medidor: val(r, idx.medidor), nombre: val(r, idx.nombre), forma: val(r, idx.forma),
        direccion: val(r, idx.direccion), ds: val(r, idx.ds), latitud: val(r, idx.lat), longitud: val(r, idx.lng),
      });
    }
    if (!filas.length) throw new Error('No encontré medidores con NC.');

    // Lo que ya existe en AMI (por NC) para no duplicar
    const snap = await db.collection(COLECCION).get();
    const existentesPorNC = new Map();
    snap.docs.forEach(d => { const nc = String(d.data().nc ?? '').trim(); if (nc && visibleAmi(d.data())) existentesPorNC.set(nc, { id: d.id, ...d.data() }); });
    if (!v.abierta) return;

    // Edificio sugerido a partir del nombre del archivo: "Torre_A_clientes.xlsx" -> "Torre A"
    const sugerido = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
      .replace(/\b(clientes?|medidores|listado|lista)\b/gi, '').replace(/\s+/g, ' ').trim();
    const traeEdificio = filas.some(f => f.edificio);
    const estado = { condominio: '', edificio: traeEdificio ? '' : sugerido, coords: '' };

    const vistos = new Set(), repetidos = [];
    const unicas = filas.filter(f => { if (vistos.has(f.nc)) { repetidos.push(f.nc); return false; } vistos.add(f.nc); return true; });
    const nombre = f => [f.nc, f.etiqueta].filter(Boolean).join(' · ');
    const sinNivel = unicas.filter(f => !f.nivel).map(nombre), sinMedidor = unicas.filter(f => !f.medidor).map(nombre);
    const sinEdificio = traeEdificio ? unicas.filter(f => !f.edificio).map(nombre) : [];
    const nuevas = unicas.filter(f => !existentesPorNC.has(f.nc)), existentes = unicas.filter(f => existentesPorNC.has(f.nc));
    const deRuta = existentes.filter(f => existentesPorNC.get(f.nc).tipoSitio !== 'condominio').map(nombre);
    const faltaCoordsFila = unicas.some(f => !parseCoordenadas(`${f.latitud},${f.longitud}`));
    const porEdificio = new Map();
    unicas.forEach(f => {
      const ed = f.edificio || (traeEdificio ? 'Sin edificio' : '');
      if (!porEdificio.has(ed)) porEdificio.set(ed, new Map());
      const m = porEdificio.get(ed), n = f.nivel || 'Sin nivel';
      m.set(n, (m.get(n) || 0) + 1);
    });
    const una = (k, a, b) => (k === 1 ? a : b);
    const refs = nuevas.map(() => db.collection(COLECCION).doc());   // fijas: si hay que reintentar no se duplican
    const listo = () => !!(estado.condominio.trim() && (traeEdificio || estado.edificio.trim())
      && (parseCoordenadas(estado.coords) || !faltaCoordsFila) && !sinNivel.length);
    const campo = (id, titulo, valor, ej, extra = '') => `<label class="cp-campo" style="display:block"><b>${titulo}</b>
      <input class="form-input" id="${id}" value="${escapeHtml(valor)}" placeholder="${ej}" autocomplete="off" ${extra}/></label>`;
    v.mostrar({
      arriba: `${campo('cd-condo', 'Nombre del condominio', '', 'Ej. Residencial Las Palmas')}
        ${traeEdificio ? '' : campo('cd-edif', 'Edificio o torre', estado.edificio, 'Ej. Torre A')}
        <div style="margin-top:-2px">${campo('cd-coords', `Ubicación del edificio${faltaCoordsFila ? '' : ' (opcional)'}`, '', '13.6929, -89.2182')}</div>
        <div class="cp-campo" style="margin-top:-8px"><small id="cd-coords-msg"></small></div>`,
      total: unicas.length,
      unidad: una(unicas.length, 'medidor', 'medidores'),
      sub: 'Van aparte de la ruta diaria',
      filas: [...porEdificio.entries()].flatMap(([ed, niveles]) => ordenarNiveles([...niveles.keys()]).map(n => ({ n: niveles.get(n), txt: [ed, n].filter(Boolean).join(' · ') }))),
      revisar: [
        { n: sinNivel.length, grave: true, txt: 'sin nivel: corrige el Excel antes de guardar', lista: sinNivel },
        { n: sinEdificio.length, txt: 'sin edificio en el archivo', lista: sinEdificio },
        { n: deRuta.length, txt: una(deRuta.length, 'está en la ruta diaria y pasa al condominio', 'están en la ruta diaria y pasan al condominio'), lista: deRuta },
        { n: existentes.length, txt: una(existentes.length, 'ya estaba en AMI: conserva su estado y pareja', 'ya estaban en AMI: conservan su estado y pareja') },
        { n: sinMedidor.length, txt: 'sin número de medidor: no se podrán buscar por medidor', lista: sinMedidor },
        { n: repetidos.length, txt: una(repetidos.length, 'NC repetido en el archivo: se guarda una vez', 'NC repetidos en el archivo: se guardan una vez'), lista: repetidos },
      ],
      alPintar: ({ cuerpo, boton }) => {
        const msg = cuerpo.querySelector('#cd-coords-msg');
        const refrescar = () => {
          const c = parseCoordenadas(estado.coords), mal = !!estado.coords.trim() && !c;
          boton(`Guardar ${unicas.length} ${una(unicas.length, 'medidor', 'medidores')}`, listo() && !mal);
          msg.className = mal ? 'mal' : '';
          msg.textContent = mal ? 'No reconozco esas coordenadas. Pega latitud y longitud, por ejemplo desde Google Maps.'
            : c ? `Se usará ${c.lat.toFixed(6)}, ${c.lng.toFixed(6)} para todos los medidores.`
            : 'En Google Maps, mantén presionado el edificio y copia los dos números.';
        };
        [['#cd-condo', 'condominio'], ['#cd-edif', 'edificio'], ['#cd-coords', 'coords']].forEach(([id, k]) => {
          const el = cuerpo.querySelector(id);
          if (el) el.oninput = () => { estado[k] = el.value; refrescar(); };
        });
        refrescar();
      },
      boton: 'Guardar',
      alCargar: async avance => {
        const condominio = estado.condominio.trim(), edificioGeneral = estado.edificio.trim();
        const coords = parseCoordenadas(estado.coords), ahora = firebase.firestore.Timestamp.now();
        const datos = f => {
          const edificio = f.edificio || edificioGeneral;
          const c = coords || parseCoordenadas(`${f.latitud},${f.longitud}`);
          return {
            tipoSitio: 'condominio', condominio, edificio, nivel: f.nivel,
            etiqueta: f.etiqueta, forma: f.forma,
            nombre: f.nombre, cliente: f.nombre, medidor: f.medidor, ds: f.ds,
            direccion: f.direccion || [condominio, edificio, f.etiqueta].filter(Boolean).join(' · '),
            latitud: c ? String(c.lat) : '', longitud: c ? String(c.lng) : '',
          };
        };
        await guardarLotes(db, [
          ...nuevas.map((f, k) => b => b.set(refs[k], { nc: f.nc, ...datos(f), pareja: null, estadoCampo: null, importadaEn: ahora })),
          ...existentes.map(f => b => b.update(db.collection(COLECCION).doc(existentesPorNC.get(f.nc).id), datos(f))),
        ], avance);
        toast(`Condominio cargado: ${nuevas.length} nuevas${existentes.length ? `, ${existentes.length} actualizadas` : ''}`, 'ok');
        await despuesDeCargar();
      },
    });
  } catch (err) { v.error(err.message); }
}

// ══════════════════════════════════════════════════
// EXTRACCIÓN POR DÍA (Excel) — admin/asistente
// Usa las órdenes que el Panel ya tiene en memoria (ruta + condominios), así
// que no hace lecturas extra a Firestore. Tres hojas:
//   Trabajo del día: lo que pasó ese día (realizada, visita, ya cambiado,
//                    mal ubicado) con toda la información de la gota.
//   Ruta del día:    las órdenes cargadas para ese día y su estado actual.
//   Resumen:         conteo por pareja.
// ══════════════════════════════════════════════════
const ESTADO_TXT = { hecha: 'Realizada', aprobada: 'Confirmada', visita: 'Visita', ya_cambiado: 'Ya cambiado', mal_ubicado: 'Mal ubicado' };
const aFecha = ts => ts?.toDate ? ts.toDate() : (ts instanceof Date ? ts : (ts ? new Date(ts) : null));
const txtFechaHora = ts => {
  const d = aFecha(ts); if (!d || isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const txtHora = ts => { const t = txtFechaHora(ts); return t ? t.slice(11) : ''; };

// Eventos de una orden en un día (una orden puede tener visita y luego realizada)
function eventosDelDia(o, dia) {
  const ev = [];
  if (claveDiaAMI(o.fechaVisita) === dia)  ev.push({ tipo: 'Visita', ts: o.fechaVisita });
  if (claveDiaAMI(o.fechaHecha) === dia && (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada'))
    ev.push({ tipo: 'Realizada', ts: o.fechaHecha });
  if (claveDiaAMI(o.yaCambiadoEn) === dia) ev.push({ tipo: 'Ya cambiado', ts: o.yaCambiadoEn });
  if (claveDiaAMI(o.malUbicadoEn) === dia) ev.push({ tipo: 'Mal ubicado', ts: o.malUbicadoEn });
  return ev;
}

function datosDelDia(dia) {
  const todas = [...ordenes_, ...condominios_, ...ocultas_];
  const trabajo = [];
  todas.forEach(o => { const ev = eventosDelDia(o, dia); if (ev.length) trabajo.push({ o, ev }); });
  trabajo.sort((a, b) => (aFecha(a.ev[0].ts) || 0) - (aFecha(b.ev[0].ts) || 0));
  const ruta = todas.filter(o => claveDiaAMI(o.fechaRuta) === dia);
  return { trabajo, ruta };
}

function abrirExportarDia() {
  const hoy = claveDiaAMI(new Date());
  const sh = document.createElement('div');
  sh.className = 'sheet-backdrop open';
  document.body.appendChild(sh);
  sh.addEventListener('click', e => { if (e.target === sh) sh.remove(); });
  sh.innerHTML = `<div class="sheet">
    <div class="sheet-handle"></div>
    <div class="sheet-title">Extraer Excel del día</div>
    <div class="sheet-body flex-col gap-12">
      <div class="form-field">
        <div class="form-label">Día</div>
        <input class="form-input" id="exp-dia" type="date" value="${hoy}" max="${hoy}"/>
      </div>
      <div class="ds-card" id="exp-resumen"></div>
      <button class="btn-primary full" id="exp-descargar">Descargar Excel</button>
    </div>
  </div>`;
  const inp = sh.querySelector('#exp-dia');
  const btn = sh.querySelector('#exp-descargar');
  const pintarResumen = () => {
    const { trabajo, ruta } = datosDelDia(inp.value);
    const cuenta = t => trabajo.filter(x => x.ev.some(e => e.tipo === t)).length;
    const fila = (lbl, n, color) => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:5px 0"><span style="color:var(--text-3)">${lbl}</span><span style="font-weight:600;${color ? 'color:' + color : ''}">${n}</span></div>`;
    sh.querySelector('#exp-resumen').innerHTML =
      fila('Realizadas', cuenta('Realizada'), '#22c55e') + fila('Visitas', cuenta('Visita'), '#fbbf24') +
      fila('Ya cambiado', cuenta('Ya cambiado')) + fila('Mal ubicado', cuenta('Mal ubicado')) +
      `<div style="height:1px;background:var(--border);margin:6px 0"></div>` +
      fila('Órdenes en la ruta de ese día', ruta.length);
    const vacio = !trabajo.length && !ruta.length;
    btn.disabled = vacio; btn.style.opacity = vacio ? '.45' : '';
    btn.textContent = vacio ? 'No hay datos ese día' : 'Descargar Excel';
  };
  inp.addEventListener('input', pintarResumen);
  btn.addEventListener('click', async () => { if (!await xlsxListo()) return; if (exportarDia(inp.value)) sh.remove(); });
  pintarResumen();
}

function exportarDia(dia) {
  if (typeof XLSX === 'undefined') { toast('No se pudo cargar el generador de Excel. Revisa la conexión.', 'error'); return false; }
  const { trabajo, ruta } = datosDelDia(dia);
  if (!trabajo.length && !ruta.length) { toast('No hay datos para ese día', 'error'); return false; }
  const pareja = o => o.pareja || '';
  const cuadrilla = o => Array.isArray(o.parejaDelDia) ? o.parejaDelDia.join(', ') : (o.parejaDelDia || '');
  const reportadoPor = o => [o.yaCambiadoPor, o.malUbicadoPor].filter(Boolean).join(', ');

  const filasTrabajo = trabajo.map(({ o, ev }) => ({
    'Evento': ev.map(e => e.tipo).join(' + '),
    'Hora': ev.map(e => txtHora(e.ts)).join(' / '),
    'NC': o.nc || '',
    'Medidor': o.medidor || '',
    'Cliente': o.cliente || o.nombre || '',
    'Dirección': o.direccion || '',
    'DS': o.ds || '',
    'Pareja asignada': pareja(o),
    'Realizada por': o.hechaPor || '',
    'Cuadrilla del día': cuadrilla(o),
    'Estado actual': ESTADO_TXT[o.estadoCampo] || 'Pendiente',
    'Motivo visita': o.motivoVisita || '',
    'Observación visita': o.observacionVisita || '',
    'Visitada por': o.visitadoPor || '',
    'Comentario ya cambiado': o.yaCambiadoComentario || '',
    'Reportado por': reportadoPor(o),
    'Confirmada por': o.aprobadoPor || '',
    'Fecha confirmación': txtFechaHora(o.fechaAprobacion),
    'Observación': o.observacion || '',
    'Latitud': o.latitud || '',
    'Longitud': o.longitud || '',
    'Condominio': o.condominio || '',
    'Edificio': o.edificio || '',
    'Nivel': o.nivel || '',
    'Unidad': o.etiqueta || '',
    'Forma': o.forma || '',
    'Fecha ruta': txtFechaHora(o.fechaRuta).slice(0, 10),
    'Generada en campo': o.generadaEnCampo ? 'Sí' : '',
  }));

  const filasRuta = ruta.map(o => ({
    'NC': o.nc || '',
    'Medidor': o.medidor || '',
    'Cliente': o.cliente || o.nombre || '',
    'Dirección': o.direccion || '',
    'DS': o.ds || '',
    'Pareja asignada': pareja(o),
    'Estado actual': ESTADO_TXT[o.estadoCampo] || 'Pendiente',
    'Realizada': txtFechaHora(o.fechaHecha),
    'Realizada por': o.hechaPor || '',
    'Motivo visita': o.motivoVisita || '',
    'Latitud': o.latitud || '',
    'Longitud': o.longitud || '',
  }));

  // Resumen por pareja (según la pareja asignada a la orden)
  const porPareja = new Map();
  trabajo.forEach(({ o, ev }) => {
    const k = pareja(o) || 'Sin pareja';
    if (!porPareja.has(k)) porPareja.set(k, { 'Pareja': k, 'Realizadas': 0, 'Visitas': 0, 'Ya cambiado': 0, 'Mal ubicado': 0 });
    const r = porPareja.get(k);
    ev.forEach(e => { const col = e.tipo === 'Realizada' ? 'Realizadas' : e.tipo === 'Visita' ? 'Visitas' : e.tipo; r[col]++; });
  });
  const numP = x => parseInt(String(x).replace(/\D/g, ''), 10) || 999;
  const filasResumen = [...porPareja.values()].sort((a, b) => numP(a.Pareja) - numP(b.Pareja));
  if (filasResumen.length) {
    const tot = { 'Pareja': 'Total', 'Realizadas': 0, 'Visitas': 0, 'Ya cambiado': 0, 'Mal ubicado': 0 };
    filasResumen.forEach(r => ['Realizadas', 'Visitas', 'Ya cambiado', 'Mal ubicado'].forEach(c => tot[c] += r[c]));
    filasResumen.push(tot);
  }

  const hoja = (filas, anchos, vacio) => {
    const ws = filas.length ? XLSX.utils.json_to_sheet(filas) : XLSX.utils.aoa_to_sheet([[vacio]]);
    if (filas.length) ws['!cols'] = Object.keys(filas[0]).map(k => ({ wch: anchos[k] || Math.max(10, k.length + 2) }));
    return ws;
  };
  const anchos = { 'Evento': 14, 'Hora': 9, 'NC': 12, 'Medidor': 14, 'Cliente': 30, 'Dirección': 40, 'Pareja asignada': 14, 'Realizada por': 22, 'Cuadrilla del día': 30, 'Estado actual': 13, 'Motivo visita': 22, 'Observación visita': 30, 'Comentario ya cambiado': 30, 'Observación': 30, 'Latitud': 12, 'Longitud': 12, 'Realizada': 17 };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hoja(filasTrabajo, anchos, 'Sin trabajo registrado ese día'), 'Trabajo del día');
  XLSX.utils.book_append_sheet(wb, hoja(filasRuta, anchos, 'No hubo ruta cargada para ese día'), 'Ruta del día');
  XLSX.utils.book_append_sheet(wb, hoja(filasResumen, { 'Pareja': 14 }, 'Sin trabajo registrado ese día'), 'Resumen');
  XLSX.writeFile(wb, `AMI_${dia}.xlsx`);
  toast(`Excel del ${dia.split('-').reverse().join('/')} descargado`, 'ok');
  return true;
}

// ── Importar historial de trabajos hechos (Excel) ──
// Doble propósito: guarda el historial consultable (ami_historial) Y agrega
// cada NC al padrón de ya cambiados (ami_cambiados). Lee las dos hojas.
// Campos: NC, trabajo, medidor nuevo, pareja, fecha. Normaliza may/tildes.
function normalizaTexto(s) {
  let t = String(s ?? '').trim().replace(/\s+/g, ' ');
  if (!t) return '';
  t = t.replace(/\s*-\s*/g, '-');                                  // "A - B" -> "A-B"
  t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');          // quitar tildes
  t = t.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());      // Título
  return t;
}

async function importarHistorial(file, otro) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const v = abrirCarga({ etiqueta: 'AMI', titulo: 'Cargar historial', archivo: file.name, otro });
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[\s._-]/g,'');

    const registros = [];
    for (const nombreHoja of wb.SheetNames) {
      const matriz = XLSX.utils.sheet_to_json(wb.Sheets[nombreHoja], { header: 1, defval: '' });
      if (!matriz.length) continue;
      const hIdx = matriz.findIndex(r => r.some(c => { const n = norm(c); return n.includes('orden') || n.includes('contrato'); }));
      if (hIdx === -1) continue;
      const head = matriz[hIdx].map(norm);
      const col = (...alias) => head.findIndex(h => alias.some(a => h.includes(a)));
      const idx = {
        nc:       col('contrato','orden'),
        trabajo:  col('trabajo'),
        medNuevo: col('medidornuevo'),
        pareja:   col('pareja'),
        fecha:    col('fecha'),
      };
      for (const r of matriz.slice(hIdx + 1)) {
        const nc = String(r[idx.nc] ?? '').trim();
        if (!nc) continue;
        let fecha = null;
        const rawF = r[idx.fecha];
        if (rawF) {
          if (typeof rawF === 'number') {
            const d = new Date(Math.round((rawF - 25569) * 86400 * 1000));
            if (!isNaN(d)) fecha = d.toISOString().split('T')[0];
          } else {
            const d = new Date(String(rawF));
            fecha = isNaN(d) ? String(rawF).split(' ')[0] : d.toISOString().split('T')[0];
          }
        }
        registros.push({
          nc,
          trabajo: idx.trabajo>=0 ? normalizaTexto(r[idx.trabajo]) : '',
          medidorNuevo: idx.medNuevo>=0 ? String(r[idx.medNuevo] ?? '').trim() : '',
          pareja: idx.pareja>=0 ? normalizaTexto(r[idx.pareja]) : '',
          fecha,
        });
      }
    }
    if (!registros.length) throw new Error('No encontré registros. El Excel debe llevar una columna Contrato u Orden.');
    if (!v.abierta) return;
    const listaNC = [...new Set(registros.map(r => r.nc))], una = (k, a, b) => (k === 1 ? a : b);
    const refs = registros.map(() => db.collection('ami_historial').doc());   // fijas: si hay que reintentar no se duplican
    v.mostrar({
      total: registros.length,
      unidad: una(registros.length, 'trabajo anterior', 'trabajos anteriores'),
      sub: 'Se podrán consultar buscando el NC',
      filas: [{ n: listaNC.length, txt: una(listaNC.length, 'NC pasa a "ya cambiados"', 'NC pasan a "ya cambiados"'), sub: 'Si vienen en una ruta, ya no le salen al técnico' }],
      revisar: [{ n: registros.filter(r => !r.fecha).length, txt: 'sin fecha' }],
      nota: 'Sube cada archivo una sola vez: si lo repites, los trabajos quedan dobles en el historial.',
      boton: `Cargar ${registros.length} ${una(registros.length, 'trabajo', 'trabajos')}`,
      alCargar: async avance => {
        const ahora = firebase.firestore.Timestamp.now();
        await guardarLotes(db, [
          ...registros.map((r, k) => b => b.set(refs[k], { ...r, cargadoEn: ahora })),
          ...listaNC.map(nc => b => b.set(db.collection('ami_cambiados').doc(nc), { nc, cargadoEn: ahora, cargadoPor: session_.displayName, origen: 'historial' }, { merge: true })),
          ...ordenes_.filter(o => o.sinPadron && !o.estadoCampo && listaNC.includes(String(o.nc ?? '').trim())).map(o => b => b.update(db.collection(COLECCION).doc(o.id), { sinPadron: false })),
        ], avance);
        toast(`Historial: ${registros.length} registros, ${listaNC.length} NC al padrón`, 'ok');
        await despuesDeCargar();
      },
    });
  } catch (err) { v.error(err.message); }
}

function bloquePreparacion(titulo, texto) {
  return `
    <div style="text-align:center;padding:36px 20px;border:1px dashed var(--border);border-radius:16px;background:var(--glass)">
      <div style="width:48px;height:48px;border-radius:14px;background:${ACCENT_GLASS};display:flex;align-items:center;justify-content:center;margin:0 auto 14px">
        <svg viewBox="0 0 24 24" fill="none" stroke="${ACCENT}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="22" height="22"><path d="M12 2v4"/><path d="M12 18v4"/><path d="M4.9 4.9l2.9 2.9"/><path d="M16.2 16.2l2.9 2.9"/><path d="M2 12h4"/><path d="M18 12h4"/><path d="M4.9 19.1l2.9-2.9"/><path d="M16.2 7.8l2.9-2.9"/></svg>
      </div>
      <div style="font-size:14px;font-weight:700;margin-bottom:6px">${titulo}</div>
      <div style="font-size:12px;color:var(--text-4);line-height:1.5;max-width:320px;margin:0 auto">${texto}</div>
    </div>`;
}
