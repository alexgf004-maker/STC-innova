/**
 * js/views/ami_mapa.js
 * Mapa de campo — Leaflet + Google Maps Hybrid.
 * Exporta: init(container, session)
 *
 * Roles:
 *   tecnico  → solo su pareja, panel inferior al tocar marcador
 *   admin/asistente → todas las parejas, asignación por zona
 */

import { crearCapaBase, selectorCapa } from '../capa_mapa.js';
import { engancharHoja, mostrarPunto, PISTA } from '../hoja_mapa.js';
import { crearBarra, senalar, simbolo } from '../barra_mapa.js';
import { cabeza, placa, lugar, lista, accesos, aviso, estado, telefono, metros, icono } from '../ficha_mapa.js';
import { db } from '../firebase.js';
import { metaAmiDe, refMetasAmi } from '../metas.js';
import { leerPadron } from '../padrones.js';
import { suscribir, leer, tecnicosActivos } from '../vivo.js';
import { padronAmi, visibleAmi, enPadronAmi } from './ami_padron.js';
import { toast, escapeHtml, guardarConEspera } from '../ui.js';
import { ponerEtiquetas } from './etiquetas_mapa.js';
import { enLectura, liberaEl, textoFecha } from '../lectura.js';
import { fichaBloqueada } from './ficha_bloqueada.js';
import { avisoOrdenDuplicada } from './orden_duplicada.js';
import { devolverAPendiente, puedeDevolverse } from './ami_devolver.js';
import { abrirVistaCondominio, refrescarVistaCondominio, cerrarVistaCondominio, claveEdificio } from './ami_condominio.js';
import { xlsxListo } from '../libs.js';
import { abrirCarga, elegirExcel, leerHoja, guardarLotes } from '../carga_previa.js';
import { mostrarListo } from '../listo.js';
import { parejaDeHoy, pedirPareja } from '../pareja_dia.js';
import { HECHA, puntoHecho } from '../punto_hecho.js';
import { pintarMotivos, anotarUso } from '../motivos.js';

const PAREJA_COLORS = {
  'Pareja 1': '#2dd4bf',
  'Pareja 2': '#f472b6',
  'Pareja 3': '#a78bfa',
  'Pareja 4': '#fbbf24',
  'Pareja 5': '#60a5fa',
  'Pareja 6': '#fb923c',
  null:       '#6b7280',
};

const ESTADO_COLORS = {
  'hecha':        HECHA,
  'aprobada':     HECHA,
  'visita':       '#111827',
  'ya_cambiado':  '#f97316',
  'mal_ubicado':  '#8b5cf6',
  null:           null,
};

let map_ = null;
let calendario_ = []; // lecturas cargadas desde Firestore

function isBlocked_(orden) {
  // AMI: cada orden trae su fecha de lectura (Excel con "F. Lectura")
  if (enLectura(orden.fechaLectura)) return true;
  if (!orden.unidadLectura || !calendario_.length) return false;
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  return calendario_.some(cal => {
    if (!orden.unidadLectura.startsWith(cal.mru)) return false;
    let fecha;
    if (cal.fechaLectura?.toDate) {
      fecha = cal.fechaLectura.toDate();
    } else if (typeof cal.fechaLectura === 'string') {
      const [y,m,d] = cal.fechaLectura.split('-').map(Number);
      fecha = new Date(y, m-1, d);
    } else {
      fecha = new Date(cal.fechaLectura);
    }
    fecha.setHours(0,0,0,0);
    return Math.abs((fecha - hoy) / (1000*60*60*24)) <= 2;
  });
}

// El técnico no puede trabajar una orden bloqueada por lectura (por si el
// panel quedó abierto desde antes de que empezara el bloqueo).
function bloqueadaParaTecnico(o) {
  if (role_ !== 'tecnico' || !((!o.estadoCampo || o.estadoCampo === 'visita') && isBlocked_(o))) return false;
  toast('Orden bloqueada por lectura: no se puede trabajar estos días', 'error');
  return true;
}

// Residuo: orden pendiente cuya ruta (fechaRuta) es de un día anterior a hoy.
function esResiduoAMI(orden) {
  if (orden.estadoCampo) return false;   // ya tiene estado = no es residuo pendiente
  const ts = orden.fechaRuta;
  const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
  if (!d) return false;
  d.setHours(0,0,0,0);
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  return (hoy - d) / 86400000 >= 1;
}

let markers_ = [];
let yaCentrado_ = false;   // si ya se centró el mapa en las órdenes (una vez)
let markersContiguos_ = [];   // marcadores temporales de contiguos
let contiguosData_ = null;     // caché del JSON de contiguos
let contiguosIndex_ = null;    // índice NC -> posición
let contiguosLoading_ = false;
let drawnItems_ = null;
let drawControl_ = null;
let session_, role_, pareja_;
let ordenes_ = [];
let sinPunto_ = [];                 // órdenes sin coordenadas: no salen en el mapa, pero sí al buscar
let barra_ = null;                  // Buscar | Filtrar | Arrastradas (js/barra_mapa.js)
let condoOrdenes_ = [];             // órdenes de condominio: una gota por edificio, no pines sueltos
let padronCambiados_ = new Set();   // NC ya cambiados (padrón permanente)
let parejasActivas_ = [];           // parejas con técnico activo en AMI
let selectedOrden_ = null;

// ── Entry point ───────────────────────────────────
export async function init(container, session) {
  session_ = session;
  role_    = session.role;
  pareja_  = session.asignacionActual?.destino || null;

  // Cancelar listener anterior si el módulo se reinicia
  if (unsubscribe_) { unsubscribe_(); unsubscribe_ = null; }
  if (map_) { map_.remove(); map_ = null; markers_ = []; markersContiguos_ = []; }
  lienzo_ = null;   // el lienzo de canvas pertenece al mapa anterior
  yaCentrado_ = false;
  barra_ = null; ordenes_ = []; sinPunto_ = []; condoOrdenes_ = []; todasAmi_ = null;

  // Cargar parejas activas y padrón ANTES de render/suscribir, para que los
  // selectores de pareja salgan con las cuadrillas reales. Solo la oficina: al
  // técnico no le hacen falta y, con mala señal, le tardaban el mapa.
  if (role_ !== 'tecnico') {
    await cargarParejasActivas();
    await cargarPadronCambiados();
  } else cargarMeta();

  renderShell(container);

  // Iniciar listener en tiempo real ANTES de initMap
  suscribirOrdenes();

  // Esperar primera carga antes de inicializar el mapa
  await loadOrdenes();

  // Cargar calendario de lecturas para bloqueos visuales
  try {
    calendario_ = await leer('cambios_calendario', () => db.collection('cambios_calendario'));
  } catch(err) {
    console.warn('[mapa] Error cargando calendario:', err);
  }
  initMap();
}

// Desde la lista de órdenes: entrar al mapa ya con una orden abierta o con
// "Generar orden". Se atiende una sola vez, cuando el mapa termina de armarse.
let entrada_ = null;
export function alEntrar(que) { entrada_ = { ...que, cuando: Date.now() }; }
function atenderEntrada() {
  const e = entrada_; entrada_ = null;
  if (!e || Date.now() - e.cuando > 20000) return;
  if (e.generar) { abrirGenerarOrden(); return; }
  const o = ordenPorId(e.orden);
  if (!o) { toast('Esa orden ya no está en tu ruta', 'warn'); return; }
  const p = sinPunto_.includes(o) ? null : puntoDe(o);
  yaCentrado_ = true;   // que no se vuelva a alejar a toda la ruta
  if (p) { map_.setView(p, 18, { animate: false }); senalar(map_, p); }
  verOrden(o.id);
}

// ── Shell ─────────────────────────────────────────
function renderShell(container) {
  const isTecnico = role_ === 'tecnico';

  container.innerHTML = `
    <div id="mapa-wrapper" style="
      position:fixed;
      top: calc(var(--topbar-h, 62px) + var(--avisos-h, 0px));
      left:0; right:0;
      bottom: var(--navbar-h, 72px);
      z-index:1;
    ">
      <!-- Mapa -->
      <div id="leaflet-map" style="width:100%;height:100%;"></div>

      <!-- Controles superiores -->
      <div class="mapa-controls-top">
        <div class="bm-res" id="mapa-stat"><b>Cargando…</b></div>
        ${!isTecnico ? `
        <button class="bm-acc" id="btn-asignar-zona" title="Asignar zona a pareja" aria-label="Asignar zona">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><polygon points="12 2 22 9 18 21 6 21 2 9 12 2"/></svg><span>Asignar zona</span>
        </button>
        <button class="bm-acc" id="btn-subir-cambiados" title="Subir los NC ya cambiados (Excel)" aria-label="Subir NC ya cambiados">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>NC ya cambiados</span>
        </button>` : ''}
        ${isTecnico ? `<button class="mapa-btn-icon" id="btn-reset-norte" title="Volver al norte" aria-label="Volver al norte" style="display:none">
          <svg id="brujula-svg" viewBox="0 0 24 24" width="20" height="20"><polygon points="12 2.5 16 12 8 12" fill="#ef4444"/><polygon points="12 21.5 16 12 8 12" fill="currentColor" opacity=".55"/></svg>
        </button>` : ''}
      </div>

      <!-- Panel inferior (detalle orden) -->
      <div class="mapa-panel" id="mapa-panel">
        <div id="mapa-panel-content"></div>
      </div>

    </div>
  `;

  // Eliminar sheets anteriores si quedaron del body
  ['sheet-visita','sheet-realizada','sheet-zona','sheet-ya-cambiado','sheet-pedir-ayuda','sheet-asignar-individual','sheet-campo-mapa','sheet-contiguos'].forEach(id => {
    document.getElementById(id)?.remove();
  });
  // Insertar sheets en body (position:fixed necesita estar fuera de content-area)
  document.body.insertAdjacentHTML('beforeend', sheetsMapaHTML());

  // Listener generar orden
  document.getElementById('btn-guardar-campo-mapa')?.addEventListener('click', guardarOrdenCampoMapa);

  // Calcular alturas reales del topbar y navbar
  const topbar = document.querySelector('.topbar');
  const navbar  = document.querySelector('.navbar');
  const wrapper = document.getElementById('mapa-wrapper');

  const isPC = window.innerWidth >= 768;
  if (isPC) {
    // En PC: sidebar a la izquierda, no hay navbar inferior
    const sidebarW = navbar ? navbar.offsetWidth : 200;
    const topbarH  = topbar ? topbar.offsetHeight : 56;
    wrapper.style.top    = `calc(${topbarH}px + var(--avisos-h, 0px))`;
    wrapper.style.bottom = '0px';
    wrapper.style.left   = sidebarW + 'px';
    wrapper.style.right  = '0px';
  } else {
    // En móvil el mapa llega hasta abajo y el menú flota encima (antes el
    // mapa se cortaba arriba del menú y quedaba una franja vacía). Lo que va
    // pegado abajo (leyenda, zoom, botones, panel) sube con --nav-espacio.
    if (topbar) wrapper.style.top    = `calc(${topbar.offsetHeight}px + var(--avisos-h, 0px))`;
    wrapper.style.bottom = '0px';
    if (navbar) wrapper.style.setProperty('--nav-espacio', navbar.offsetHeight + 'px');
  }


  // Eventos del mapa-wrapper
  document.getElementById('btn-asignar-zona')?.addEventListener('click', activarModoZona);
  document.getElementById('btn-subir-cambiados')?.addEventListener('click', () => elegirExcel(procesarCambiadosExcel));
  // Cerrar panel al tocar fuera
  document.getElementById('mapa-panel')?.addEventListener('click', e => {
    if (e.target === document.getElementById('mapa-panel')) closePanel();
  });
  // X, deslizar abajo para volver al mapa y arriba para ver todo (js/hoja_mapa.js)
  engancharHoja(document.getElementById('mapa-panel'), { cerrar: closePanel });

  // Eventos de sheets (ahora ya existen en el DOM)
  document.getElementById('btn-confirmar-zona')?.addEventListener('click', confirmarZona);
  document.getElementById('btn-cancelar-zona')?.addEventListener('click', cancelarZona);
  document.getElementById('btn-confirmar-visita')?.addEventListener('click', confirmarVisita);

  // Select chips
  setupSelectChips('zona-pareja-row');
  setupSelectChips('indiv-pareja-row');

  // Cerrar sheets al tocar backdrop
  document.getElementById('sheet-zona')?.addEventListener('click', e => {
    if (e.target === document.getElementById('sheet-zona')) cancelarZona();
  });
  ['sheet-visita', 'sheet-realizada', 'sheet-asignar-individual', 'sheet-campo-mapa', 'sheet-ya-cambiado', 'sheet-pedir-ayuda', 'sheet-contiguos'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', e => {
      if (e.target === document.getElementById(id)) closeSheet(id);
    });
  });

  document.getElementById('btn-confirmar-ya-cambiado')?.addEventListener('click', confirmarYaCambiado);

  // Opciones de ayuda
  document.querySelectorAll('.ayuda-opcion').forEach(btn => {
    btn.addEventListener('click', () => {
      const motivo = btn.dataset.motivo;
      enviarAyudaWhatsApp(motivo);
    });
  });

  window.__mapa = { verOrden, marcarHecha, marcarVisita, abrirGoogleMaps, confirmarRealizada, confirmarVisita, asignarIndividual, confirmarIndividual, confirmarZona, cancelarZona, abrirYaCambiado, abrirPedirAyuda, abrirGenerarOrden, buscarContiguos, limpiarContiguos, confirmarOrden, eliminarOrden, devolverOrden };

  // onSnapshot ya maneja actualizaciones en tiempo real
  // Este listener es fallback para cambios desde cambios.js
  window.addEventListener('ami:updated', () => {
    // onSnapshot se encarga automáticamente
  });
}

// ── Listener en tiempo real ───────────────────────
let unsubscribe_ = null; // para cancelar el listener al salir del módulo

function suscribirOrdenes() {
  // Cancelar listener anterior si existe
  if (unsubscribe_) { unsubscribe_(); unsubscribe_ = null; }

  // Listener compartido con el panel de AMI y el inicio (js/vivo.js)
  const tec = role_ === 'tecnico' && pareja_;
  let secuencia = 0;
  unsubscribe_ = suscribir(tec ? `ami_ordenes|${pareja_}` : 'ami_ordenes|*',
    () => tec ? db.collection('ami_ordenes').where('pareja', '==', pareja_) : db.collection('ami_ordenes'),
    async (lista, _cambios, err) => {
    if (err) { console.error('[mapa] Error en listener:', err); return; }
    const sec = ++secuencia;
    // Técnico: el padrón se consulta solo para los NC de su ruta
    // (con mala señal no se espera: el mapa sale ya y se corrige al llegar).
    if (role_ === 'tecnico') {
      const consulta = padronAmi(false, lista.map(o => o.nc)).catch(() => null);
      const listo = await Promise.race([consulta, new Promise(r => setTimeout(() => r(undefined), 1500))]);
      if (sec !== secuencia) return;
      if (listo) padronCambiados_ = listo;
      else if (listo === undefined) consulta.then(p => { if (p?.size && sec === secuencia && unsubscribe_) { padronCambiados_ = p; repartir(lista); } });
    }
    repartir(lista);
  });
}

// Separa condominios, órdenes con punto y órdenes sin coordenadas, y redibuja.
function repartir(traidas) {
    const todos = traidas.filter(visibleAmi);
    const conPunto = o => {
      const lat = parseFloat(o.latitud), lng = parseFloat(o.longitud);
      // Coordenadas dentro del rango de El Salvador/Centroamérica
      return lat > 12 && lat < 16 && lng > -92 && lng < -87;
    };
    // Condominios: se agrupan por edificio (gota propia + Vista Condominio).
    condoOrdenes_ = todos.filter(o => o.tipoSitio === 'condominio');
    condoOrdenes_.forEach(o => { o._yaCambiada = enPadronAmi(o, padronCambiados_); });
    if (role_ === 'tecnico') condoOrdenes_ = condoOrdenes_.filter(o => !o._yaCambiada);
    // Condominios: cientos de medidores en el mismo punto. No se pintan como
    // pines sueltos; tienen su propia gota y vista.
    ordenes_ = todos.filter(o => o.tipoSitio !== 'condominio' && conPunto(o));
    sinPunto_ = todos.filter(o => o.tipoSitio !== 'condominio' && !conPunto(o));

    // Cruce con el padrón de NC ya cambiados: marcar y (para el técnico) esconder.
    ordenes_.forEach(o => { o._yaCambiada = enPadronAmi(o, padronCambiados_); });
    if (role_ === 'tecnico') {
      ordenes_ = ordenes_.filter(o => !o._yaCambiada);
    }

    plotMarkers();
    centrarEnOrdenes();
    updateStatChip();
    refrescarVistaCondominio();
}

// Cargar el padrón de NC ya cambiados (colección ami_cambiados)
async function cargarPadronCambiados() {
  try {
    // Admin: padrón completo (compartido). Técnico: se consulta con sus órdenes.
    if (role_ !== 'tecnico') padronCambiados_ = await padronAmi(true);
  } catch (err) {
    console.warn('[ami] No se pudo cargar padrón de cambiados:', err.message);
    padronCambiados_ = new Set();
  }
}

// Parejas con al menos un técnico activo asignado a AMI (para los selectores).
async function cargarParejasActivas() {
  try {
    const set = new Set();
    if (role_ !== 'tecnico') {
      (await tecnicosActivos(db)).forEach(u => { if (u.asignacionActual?.area === 'AMI' && u.asignacionActual?.destino) set.add(u.asignacionActual.destino); });
    } else {
      const us = await db.collection('users')
        .where('asignacionActual.area', '==', 'AMI')
        .where('active', '==', true).get();
      us.docs.forEach(d => { const p = d.data().asignacionActual?.destino; if (p) set.add(p); });
    }
    parejasActivas_ = [...set].sort((a, b) =>
      (parseInt(String(a).replace(/\D/g,''),10)||0) - (parseInt(String(b).replace(/\D/g,''),10)||0));
  } catch (err) {
    parejasActivas_ = [];
  }
}

// Subir Excel de NC ya cambiados → agrega al padrón permanente ami_cambiados.
// Detecta la columna de NC de forma flexible. Acumula (no borra los previos).
async function procesarCambiadosExcel(file, otro) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const v = abrirCarga({ etiqueta: 'AMI', titulo: 'Medidores ya cambiados', archivo: file.name, otro });
  try {
    const matriz = await leerHoja(file, { matriz: true });
    // Buscar la columna de NC (encabezado que contenga "nc" o "contrato")
    const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[\s._-]/g,'');
    let headerRow = matriz.findIndex(r => r.some(c => ['nc','contrato','nic'].includes(norm(c))));
    let colIdx = 0;
    if (headerRow === -1) { headerRow = -1; colIdx = 0; }   // sin encabezado: primera columna
    else colIdx = matriz[headerRow].findIndex(c => ['nc','contrato','nic'].includes(norm(c)));

    const filas = matriz.slice(headerRow + 1);
    const ncs = new Set();
    for (const r of filas) {
      const nc = String(r[colIdx] ?? '').trim();
      if (nc && (headerRow >= 0 || /\d{4,}/.test(nc))) ncs.add(nc);   // sin encabezado: solo lo que parece un NC
    }
    if (!ncs.size) throw new Error('No encontré NC en el archivo.');
    if (!v.abierta) return;
    // Cuántos son nuevos respecto al padrón actual
    // Las que volvieron en un listado ignoran el padrón (sinPadron): cuentan como nuevas
    const vueltas = ordenes_.filter(o => o.sinPadron && !o.estadoCampo && ncs.has(String(o.nc ?? '').trim())), nv = new Set(vueltas.map(o => String(o.nc).trim()));
    const lista = [...ncs], nuevos = lista.filter(nc => !padronCambiados_.has(nc) || nv.has(nc)), una = (k, a, b) => (k === 1 ? a : b);
    const enMapa = ordenes_.filter(o => ncs.has(String(o.nc ?? '').trim()) && !o._yaCambiada).map(o => 'NC ' + o.nc);
    v.mostrar({
      total: nuevos.length,
      unidad: una(nuevos.length, 'NC nuevo', 'NC nuevos'),
      sub: nuevos.length ? 'Pasan a "ya cambiados" y no les salen a los técnicos' : 'Todos los del archivo ya estaban en la lista',
      filas: lista.length > nuevos.length ? [{ n: lista.length - nuevos.length, txt: 'Ya estaban en la lista' }] : [],
      revisar: [{ n: enMapa.length, txt: una(enMapa.length, 'está hoy en el mapa: deja de salirle al técnico', 'están hoy en el mapa: dejan de salirles a los técnicos'), lista: enMapa }],
      boton: nuevos.length ? `Agregar ${nuevos.length}` : '',
      alCargar: async avance => {
        const ahora = firebase.firestore.Timestamp.now();
        // El id del doc es el NC: evita duplicados
        await guardarLotes(db, [...lista.map(nc => b => b.set(db.collection('ami_cambiados').doc(nc), { nc, cargadoEn: ahora, cargadoPor: session_.displayName }, { merge: true })),
          ...vueltas.map(o => b => b.update(db.collection('ami_ordenes').doc(o.id), { sinPadron: false }))], avance);
        vueltas.forEach(o => { o.sinPadron = false; });
        // Actualizar el padrón en memoria y re-cruzar
        lista.forEach(nc => padronCambiados_.add(nc));
        ordenes_.forEach(o => { o._yaCambiada = enPadronAmi(o, padronCambiados_); });
        if (document.getElementById('btn-subir-cambiados')) { plotMarkers(); updateStatChip(); }
        toast(`Padrón actualizado: ${nuevos.length} NC nuevos`, 'ok');
      },
    });
  } catch (err) { v.error(err.message); }
}

async function loadOrdenes() {
  // Mantener compatibilidad — la carga inicial la hace suscribirOrdenes
  return new Promise(resolve => {
    if (ordenes_.length) { resolve(); return; }
    const timer = setTimeout(resolve, 3000); // máx 3s de espera
    const check = setInterval(() => {
      if (ordenes_.length) { clearTimeout(timer); clearInterval(check); resolve(); }
    }, 100);
  });
}

// ── Inicializar mapa Leaflet ──────────────────────
function initMap() {
  // Centro inicial — El Salvador
  const center = [13.7942, -88.8965];
  const zoom   = ordenes_.length ? 13 : 8;

  // Rotación solo para técnicos
  const conRotacion = role_ === 'tecnico';

  map_ = L.map('leaflet-map', {
    center,
    zoom,
    zoomControl: false,
    attributionControl: false,
    ...(conRotacion ? { rotate: true, touchRotate: true, rotateControl: false } : {}),
  });

  // Capa base: calle (sigue el modo) o satélite; selector "Mapa | Satélite" sobre el zoom
  const tileLayer_ = crearCapaBase(map_);

  // Cuando se recupera la señal, recargar tiles sin tocar marcadores
  window.addEventListener('online', () => {
    tileLayer_.redraw();
  });

  // Zoom control en posición correcta
  const zoomCtl = L.control.zoom({ position: 'bottomright' }).addTo(map_);
  const capaCtl = selectorCapa(map_, tileLayer_);
  armarBarra(zoomCtl.getContainer(), capaCtl.getContainer());


  // Cerrar panel al tocar el mapa
  map_.on('click', closePanel);

  // Redibujar etiquetas al cambiar zoom
  map_.on('zoomend', () => plotMarkers());
  // Al pellizcar, Leaflet solo estira la imagen del lienzo: las gotas se
  // agrandaban con el zoom y en el mapa con giro (técnico) además se corrían
  // de su lugar, y al soltar "saltaban". Ahora se redibujan en su sitio y con
  // su tamaño en cada paso del pellizco (el zoom animado de los botones no
  // pasa por aquí).
  map_.on('zoom', () => {
    if (map_._animatingZoom || !lienzo_ || !map_.hasLayer(lienzo_)) return;
    // Con el mapa girado, leaflet-rotate ubica mal el lienzo a medio gesto:
    // ahí se oculta mientras dura el pellizco y vuelve al soltar, ya en su
    // lugar (mejor que verlas correrse).
    const giro = map_._rotate ? (map_.getBearing() || 0) : 0;   // solo el mapa del técnico gira
    if (Math.round(giro) % 360 !== 0) {
      lienzo_._container.style.opacity = '0';
      return;
    }
    lienzo_._reset();
    // Dibujar ya (no en el próximo cuadro) para que no se vean un paso atrás.
    if (lienzo_._redrawRequest) { L.Util.cancelAnimFrame(lienzo_._redrawRequest); lienzo_._redraw(); }
  });
  map_.on('zoomend', () => { if (lienzo_?._container) lienzo_._container.style.opacity = ''; });
  map_.on('moveend', () => { if (map_.getZoom() >= 16) plotMarkers(); });

  // Brújula — solo para técnicos
  if (conRotacion) {
    document.getElementById('btn-reset-norte')?.addEventListener('click', () => {
      map_.setBearing(0);
    });
    map_.on('rotate', () => {
      const bearing = map_.getBearing();
      const btn = document.getElementById('btn-reset-norte');
      const svg = document.getElementById('brujula-svg');
      if (btn) btn.style.display = Math.abs(bearing) > 1 ? '' : 'none';
      if (svg) svg.style.transform = `rotate(${-bearing}deg)`;
    });
  }

  // Solo admin/asistente tiene el botón de zona — se activa con btn-asignar-zona
  // (no hay listener de click aquí, se maneja en activarModoZona)

  // Dibujar marcadores
  plotMarkers();

  // Ajustar bounds si hay órdenes con coordenadas válidas
  centrarEnOrdenes();

  // Actualizar stat chip
  updateStatChip();

  // Geolocalización — mostrar posición actual
  iniciarGeolocalizacion();

  // FIX del mapa vacío al entrar directo: si el contenedor aún no tiene su
  // tamaño final cuando Leaflet se monta (común en la 1ª carga en móviles),
  // el mapa renderiza vacío hasta que algo lo "refresca". Forzamos el
  // recálculo varias veces en los primeros instantes para asegurarlo.
  const refrescarMapa = () => {
    if (!map_) return;
    map_.invalidateSize(true);
    centrarEnOrdenes();
    plotMarkers();
  };
  requestAnimationFrame(refrescarMapa);
  setTimeout(refrescarMapa, 150);
  setTimeout(refrescarMapa, 400);
  setTimeout(refrescarMapa, 900);
  if (entrada_) setTimeout(() => { if (map_) atenderEntrada(); }, 420);
}

// Centra el mapa en las órdenes. Se hace una sola vez (la primera con datos),
// para que si los datos llegan DESPUÉS de crear el mapa (conexión lenta),
// igual se centre cuando lleguen, en vez de quedar lejos en zoom 8.
function centrarEnOrdenes() {
  if (!map_ || yaCentrado_) return;
  if (markers_.length > 0) {
    try {
      const group = L.featureGroup(markers_);
      const bounds = group.getBounds();
      if (bounds.isValid()) {
        map_.fitBounds(bounds.pad(0.1));
        yaCentrado_ = true;
      }
    } catch(e) {
      console.warn('[mapa] fitBounds error:', e);
    }
  }
}

// ── Condominios: una gota por edificio ────────────
// Todos los medidores de un edificio comparten casi la misma coordenada;
// en vez de cientos de pines encimados se dibuja una sola gota con el avance.
function plotCondominios() {
  const grupos = new Map();
  condoOrdenes_.forEach(o => {
    const k = claveEdificio(o);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(o);
  });
  grupos.forEach((arr, key) => {
    const conCoord = arr.find(o => {
      const lat = parseFloat(o.latitud), lng = parseFloat(o.longitud);
      return lat > 12 && lat < 16 && lng > -92 && lng < -87;
    });
    if (!conCoord) return;
    const hechas = arr.filter(o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada').length;
    const completo = hechas === arr.length;
    const edif = String(arr[0].edificio || 'Edificio');
    const icon = L.divIcon({
      className: '',
      html: `
        <div style="position:relative;display:flex;flex-direction:column;align-items:center">
          <div style="width:38px;height:38px;border-radius:11px;background:${completo ? '#15803d' : '#5b45b0'};border:2px solid rgba(255,255,255,.9);
            display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(0,0,0,.5)">
            <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="19" height="19"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/></svg>
          </div>
          <div style="margin-top:3px;white-space:nowrap;font-size:10px;font-weight:700;font-family:'Outfit',sans-serif;color:#fff;
            background:rgba(9,12,18,.85);border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:1px 6px">${escapeHtml(edif)} · ${hechas}/${arr.length}</div>
        </div>`,
      iconSize: [38, 56],
      iconAnchor: [19, 19],
    });
    const marker = L.marker([parseFloat(conCoord.latitud), parseFloat(conCoord.longitud)], { icon, zIndexOffset: 1000 });
    marker.on('click', () => abrirVistaCondominio({
      key, session: session_, parejas: parejasActivas_, obtener: () => condoOrdenes_,
    }));
    marker.addTo(map_);
    markers_.push(marker);
  });
}

// ── Geolocalización ───────────────────────────────
let geoMarker_ = null;
let geoCircle_ = null;
let watchId_ = null;   // id del watchPosition, para limpiarlo al salir

function iniciarGeolocalizacion() {
  if (!navigator.geolocation) return;

  const iconHtml = `
    <div style="
      width:16px; height:16px;
      background:#3b82f6;
      border:3px solid white;
      border-radius:50%;
      box-shadow:0 0 0 4px rgba(59,130,246,.3);
    "></div>
  `;

  if (watchId_ != null) navigator.geolocation.clearWatch(watchId_);
  watchId_ = navigator.geolocation.watchPosition(
    pos => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;

      if (!map_) return; // mapa ya no existe

      if (geoMarker_) {
        geoMarker_.setLatLng([lat, lng]);
        geoCircle_.setLatLng([lat, lng]).setRadius(accuracy);
        // Re-añadir al mapa si se perdió (puede pasar offline)
        if (!map_.hasLayer(geoMarker_)) geoMarker_.addTo(map_);
        if (!map_.hasLayer(geoCircle_)) geoCircle_.addTo(map_);
      } else {
        geoMarker_ = L.marker([lat, lng], {
          icon: L.divIcon({
            className: '',
            html: iconHtml,
            iconSize:   [16, 16],
            iconAnchor: [8, 8],
          }),
          zIndexOffset: 1000,
          // Sin interacción: el toque pasa a la gota que esté debajo (antes
          // la ubicación propia y su círculo tapaban los puntos cercanos).
          interactive: false,
        }).addTo(map_);

        geoCircle_ = L.circle([lat, lng], {
          interactive: false,
          radius:      accuracy,
          color:       '#3b82f6',
          fillColor:   '#3b82f6',
          fillOpacity: 0.08,
          weight:      1,
        }).addTo(map_);
      }
    },
    err => console.warn('[mapa] Geolocalización:', err.message),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
  );
}

// ── Marcadores ────────────────────────────────────
// Puntos normales en canvas (L.circleMarker), con tamaño según el zoom, igual
// que el mapa de Cambios: con cientos de órdenes el mapa va más fluido que con
// un ícono HTML por punto. Ya cambiado y mal ubicado siguen como íconos.
let lienzo_ = null;
function radioPorZoom(z) { return z <= 10 ? 3 : z <= 11 ? 4 : z <= 12 ? 5 : z <= 13 ? 6 : z <= 14 ? 7 : 8; }

// El toque puede alcanzar a varios puntos (con la tolerancia del lienzo):
// abrir el que quede más cerca del dedo, no el que se dibujó encima.
function ordenMasCercana(e, porDefecto) {
  const p = e?.containerPoint;
  if (!p || !map_) return porDefecto;
  let mejor = porDefecto, dist = Infinity;
  markers_.forEach(m => {
    if (!m._ordenId) return;
    const d = map_.latLngToContainerPoint(m.getLatLng()).distanceTo(p);
    if (d < dist) { dist = d; mejor = m._ordenId; }
  });
  return mejor;
}

// De cerca, cuando varias órdenes caen en el mismo punto, un numerito dice
// cuántas hay (si no, parecía una sola). No mueve ni agrupa las gotas.
function ponerCuantas(puntos) {
  const pts = puntos.map(o => ({ p: map_.latLngToContainerPoint(o.latlng), ...o })), visto = new Set();
  pts.forEach((a, i) => {
    if (visto.has(i)) return;
    const grupo = pts.map((b, j) => j).filter(j => j >= i && !visto.has(j) && pts[j].p.distanceTo(a.p) <= 7);
    if (grupo.length < 2) return;
    grupo.forEach(j => visto.add(j));
    const d = Math.max(...grupo.map(j => pts[j].radio)) * .72;
    const listas = grupo.filter(j => pts[j].hecha).length, parte = listas > 0 && listas < grupo.length;   // 1/2: una hecha de dos
    markers_.push(L.marker(a.latlng, { interactive: false, keyboard: false, zIndexOffset: 950, icon: L.divIcon({ className: '', iconSize: [0, 0],
      html: `<div class="mk-cuantas${parte ? ' parte' : ''}" style="left:${Math.round(d)}px;top:${-Math.round(d)}px">${parte ? listas + '/' : ''}${grupo.length}</div>` }) }).addTo(map_));
  });
}

// Tocar una gota: si hay varias encimadas, primero una lista para elegir (antes
// se abría siempre la misma y la de abajo no se podía marcar).
function tocarPunto(id) {
  const o = ordenPorId(id), centro = o && puntoDe(o);
  if (!centro || !map_) return;
  const p = map_.latLngToContainerPoint(centro), radio = map_.getZoom() >= 13 ? 18 : 10;
  const solo = barra_?.enUrgentes() && barra_.esUrgenteVista(id);   // viendo arrastradas, lo demás está atenuado
  const ids = new Set(markers_.filter(m => m._ordenId && map_.latLngToContainerPoint(m.getLatLng()).distanceTo(p) <= radio
    && (!solo || barra_.esUrgenteVista(m._ordenId))).map(m => m._ordenId));
  if (ids.size <= 1) { verOrden(id); return; }
  const lugar1 = x => (x.estadoCampo === 'hecha' ? 1 : 0);   // lo que falta por hacer, primero
  elegirOrden(ordenes_.filter(x => ids.has(x.id)).sort((a, b) => lugar1(a) - lugar1(b)));
}

function elegirOrden(varias) {
  selectedOrden_ = null;
  const panel = document.getElementById('mapa-panel'), content = document.getElementById('mapa-panel-content');
  const est = x => estadoTxt(x);
  content.innerHTML = `
    ${cabeza({ titulo: `${varias.length} órdenes aquí`, sub: [`Están juntas. Elige cuál abrir${map_.getZoom() < 16 ? ' o acércate más' : ''}`] })}
    <div class="panel-scroll-info"><div class="mp-varias">
      ${varias.map(x => `<button type="button" data-id="${escapeHtml(x.id)}">
        ${simbolo(simboloDe(x))}
        <span><b>${escapeHtml(x.cliente || etiquetaOrden(x))}</b>
        <small>${escapeHtml([x.cliente ? etiquetaOrden(x) : '', numSerie(x) ? `Medidor ${numSerie(x)}` : '', role_ === 'tecnico' ? '' : x.pareja || 'Sin asignar'].filter(Boolean).join(' · '))}</small></span>
        <em>${escapeHtml(est(x))}</em>
      </button>`).join('')}
    </div></div>`;
  content.querySelectorAll('.mp-varias button').forEach(b => { b.onclick = () => verOrden(b.dataset.id); });
  panel.classList.remove('mp-abierta');
  panel.classList.add('mp-desl', 'open');
  const c = puntoDe(varias[0]);
  if (c) mostrarPunto(map_, c, panel);
}

function plotMarkers() {
  // Si el mapa aún no existe (el snapshot llegó antes de initMap), no hacer
  // nada: initMap llamará a plotMarkers al terminar y dibujará lo que haya.
  if (!map_) return;
  markers_.forEach(m => map_.removeLayer(m));
  markers_ = [];
  // tolerance: los puntos son pequeños y con el dedo costaba atinarles
  // (solo respondían justo encima). Ahora el toque cuenta hasta ~14 px
  // alrededor, y si alcanza a varios se abre el más cercano al dedo.
  if (!lienzo_) lienzo_ = L.canvas({ padding: 0.5, tolerance: 14 });

  const z = map_.getZoom();
  const r = radioPorZoom(z);
  const cerca = z >= 13;
  const mostrarLabels = z >= 16;
  const vista = mostrarLabels ? map_.getBounds().pad(0.2) : null;
  const etiquetas = [], puntos = [];
  // Viendo las arrastradas: esas a la vista (aunque el filtro las esconda) y lo demás tenue
  const enArr = !!barra_?.enUrgentes(), foco = barra_?.urgente();
  const lista1 = o => (yaHecha(o) ? 0 : 1);
  const visibles = ordenes_.filter(o => o.estadoCampo !== 'aprobada' && (pasaFiltro(o) || (enArr && barra_.esUrgenteVista(o.id))))
    .sort((a, b) => lista1(a) - lista1(b));   // lo pendiente queda encima de lo ya realizado

  visibles.forEach(orden => {
    // Las coordenadas pueden venir como texto (del Excel): con texto,
    // vista.contains() de Leaflet entra en recursión infinita al acercar
    // (zoom 16+, cuando se ponen las etiquetas) y no se dibujaba ningún punto.
    const latlng = puntoDe(orden);
    if (!latlng) return;
    const hecha = yaHecha(orden);
    const visita = !hecha && orden.estadoCampo === 'visita';
    const bloqueada = !hecha && estaBloqueada(orden);
    const yaCambiado  = orden.estadoCampo === 'ya_cambiado';
    const esMalUbicado = orden.estadoCampo === 'mal_ubicado';
    const residuo = !hecha && esResiduoAMI(orden);
    const enfocada = enArr && foco === orden.id;
    let marker;

    if (yaCambiado || esMalUbicado) {
      const t = cerca ? 20 : 14;
      marker = L.marker(latlng, { zIndexOffset: 500, icon: L.divIcon({ className: '', iconSize: [t, t], iconAnchor: [t / 2, t / 2], html: `
        <div style="width:${t}px;height:${t}px;border-radius:${cerca ? 6 : 4}px;display:flex;align-items:center;justify-content:center;
          background:${yaCambiado ? '#f97316' : '#8b5cf6'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.45);
          font-size:${cerca ? 12 : 9}px;font-weight:800;color:#fff;line-height:1;font-family:'Outfit',sans-serif">${yaCambiado ? '!' : '?'}</div>` }) });
    } else if (bloqueada) {
      // Bloqueada por lectura: candado, como en Cambios
      const t = cerca ? 22 : 15;
      marker = L.marker(latlng, { zIndexOffset: -200, icon: L.divIcon({ className: '', iconSize: [t, t], iconAnchor: [t / 2, t / 2],
        html: `<div class="mk-lock${cerca ? ' cerca' : ''}" style="width:${t}px;height:${t}px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg></div>` }) });
    } else {
      const color = hecha ? HECHA : visita ? '#0f172a' : PAREJA_COLORS[orden.pareja] || PAREJA_COLORS[null];
      // Realizada: verde lleno con palomita (js/punto_hecho.js); de lejos, solo el verde.
      marker = (hecha && cerca ? puntoHecho : L.circleMarker)(latlng, {
        renderer: lienzo_,
        bubblingMouseEvents: false,   // que el toque no cierre el panel al abrirlo
        radius: enfocada ? r + 5 : hecha && cerca ? r + 1 : r,
        fillColor: color,
        fillOpacity: 1,
        color: residuo ? '#f59e0b' : visita ? '#cbd5e1' : cerca ? '#ffffff' : 'rgba(5,10,20,.55)',
        weight: residuo ? (cerca ? 3 : 2) : cerca ? 2 : 1,
        opacity: 1,
      });
    }
    const tenue = enArr && !barra_.esUrgenteVista(orden.id);
    if (tenue && marker.setStyle) marker.setStyle({ opacity: .2, fillOpacity: .22 });
    marker._ordenId = orden.id;
    marker.on('click', e => tocarPunto(ordenMasCercana(e, orden.id)));
    marker.addTo(map_);
    if (tenue && marker.setOpacity) marker.setOpacity(.25);
    markers_.push(marker);
    if (tenue) return;

    // Etiqueta con el NC de cerca (solo lo que está en pantalla); se ponen
    // después, sin encimarse (ver etiquetas_mapa.js).
    if (mostrarLabels && orden.nc && !bloqueada && vista.contains(latlng)) {
      etiquetas.push({ latlng, texto: orden.nc, prioridad: orden.estadoCampo ? 1 : 0 });
    }
    if (mostrarLabels && vista.contains(latlng)) puntos.push({ latlng, hecha, radio: marker instanceof L.CircleMarker ? r + 2 : 11 });
  });
  if (etiquetas.length) markers_.push(...ponerEtiquetas(map_, etiquetas, puntos, r));
  if (puntos.length > 1) ponerCuantas(puntos);

  plotCondominios();

  // Si el mapa pierde layers offline, re-añadir marcadores al recuperarse
  map_.once('layeradd', () => {
    markers_.forEach(m => { if (!map_.hasLayer(m)) m.addTo(map_); });
  });
}

// ── Barra: buscar, filtrar (que también es la leyenda) y arrastradas ──
const pasaFiltro = o => !barra_ || barra_.pasa(o);
const ordenPorId = id => ordenes_.find(x => x.id === id) || sinPunto_.find(x => x.id === id);
const puntoDe = o => { const p = [parseFloat(o.latitud), parseFloat(o.longitud)]; return isFinite(p[0]) && isFinite(p[1]) && p[0] && p[1] ? p : null; };
const medidorDe = o => String(o.medidor || o.serieActual || o.serie || '').trim();
const numSerie = o => medidorDe(o).split('-')[0].trim();   // "1261964-EM-10 (120V)" -> 1261964
const etiquetaOrden = o => `NC ${o.nc || '—'}`;
const yaHecha = o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada' || !!o._yaCambiada;
const estaBloqueada = o => (!o.estadoCampo || o.estadoCampo === 'visita') && isBlocked_(o);
const ESTADO_TXT = { aprobada: 'Confirmada', hecha: 'Realizada', visita: 'Visita', mal_ubicado: 'Mal ubicada', ya_cambiado: 'Reportada ya cambiada' };
const estadoTxt = o => o._yaCambiada ? 'Ya cambiada' : estaBloqueada(o) ? 'Bloqueada por lectura' : ESTADO_TXT[o.estadoCampo] || (esResiduoAMI(o) ? 'Arrastrada' : 'Pendiente');

function tipoDe(o) {
  if (o._yaCambiada) return 'padron';
  if (estaBloqueada(o)) return 'bloqueada';
  if (o.estadoCampo) return o.estadoCampo === 'aprobada' ? 'hecha' : o.estadoCampo;
  return esResiduoAMI(o) ? 'arrastrada' : 'pendiente';
}
function simboloDe(o) {
  const t = tipoDe(o);
  return { c: { bloqueada: '#334155', visita: '#0f172a', hecha: HECHA, padron: HECHA, ya_cambiado: '#f97316', mal_ubicado: '#8b5cf6' }[t] || PAREJA_COLORS[o.pareja] || PAREJA_COLORS[null],
    t: t === 'bloqueada' ? 'candado' : t === 'hecha' || t === 'padron' ? 'hecha' : t === 'ya_cambiado' || t === 'mal_ubicado' ? 'signo' : t === 'arrastrada' ? 'arrastra' : '', s: t === 'ya_cambiado' ? '!' : '?' };
}
function gruposFiltro() {
  const tec = role_ === 'tecnico';
  const mio = PAREJA_COLORS[pareja_] || PAREJA_COLORS[null];
  const mezcla = 'conic-gradient(#2dd4bf 0 25%,#f472b6 0 50%,#a78bfa 0 75%,#fbbf24 0)';
  const parejas = [...new Set([...parejasActivas_, ...ordenes_.map(o => o.pareja).filter(Boolean)])]
    .sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true }));
  return [
    { clave: 'tipo', titulo: 'Órdenes', items: [
      { k: 'pendiente', texto: 'Pendientes', simbolo: { c: tec ? mio : mezcla } },
      { k: 'arrastrada', texto: 'Arrastradas', simbolo: { c: tec ? mio : mezcla, t: 'arrastra' } },
      { k: 'visita', texto: 'Visita', simbolo: { c: '#0f172a' } },
      { k: 'hecha', texto: 'Realizadas', simbolo: { c: HECHA, t: 'hecha' } },
      { k: 'padron', texto: 'En el padrón', simbolo: { c: HECHA, t: 'hecha' } },
      { k: 'ya_cambiado', texto: 'Ya cambiado', simbolo: { c: '#f97316', t: 'signo', s: '!' } },
      { k: 'mal_ubicado', texto: 'Mal ubicado', simbolo: { c: '#8b5cf6', t: 'signo', s: '?' } },
      { k: 'bloqueada', texto: 'Bloqueadas', simbolo: { c: '#334155', t: 'candado' } },
    ] },
    ...(tec ? [] : [{ clave: 'pareja', titulo: 'Parejas', items: [
      ...parejas.map(p => ({ k: p, texto: p, simbolo: { c: PAREJA_COLORS[p] || PAREJA_COLORS[null] } })),
      { k: 'sin', texto: 'Sin asignar', simbolo: { c: PAREJA_COLORS[null] } },
    ] }]),
  ];
}

// El técnico puede preguntar por cualquier NC o medidor de la campaña ("¿quién
// lleva este?"): la lista completa se pide hasta que escribe la primera búsqueda.
let todasAmi_ = null, pidiendoTodas_ = null;
function pedirTodas() {
  if (role_ !== 'tecnico' || todasAmi_ || pidiendoTodas_) return;
  pidiendoTodas_ = leer('ami_ordenes|*', () => db.collection('ami_ordenes')).then(l => {
    todasAmi_ = l.filter(visibleAmi);
    const c = document.querySelector('.bm-hoja[data-h="buscar"] input');
    if (c?.value.trim()) c.dispatchEvent(new Event('input'));   // completar lo que ya está buscando
  }).catch(e => console.warn('[ami] búsqueda en toda la campaña:', e.message)).finally(() => { pidiendoTodas_ = null; });
}

// Por NC o medidor: primero la que coincide completa, luego la que empieza igual
function hallarOrden(q) {
  pedirTodas();
  const tec = role_ === 'tecnico', sal = [], mias = new Set();
  const revisar = (o, extra) => {
    const nc = String(o.nc ?? '').trim(), serie = numSerie(o);
    const v = [nc, serie].find(x => x.includes(q));
    if (v === undefined) return;
    sal.push({
      titulo: v === nc ? `NC ${nc}` : `Medidor ${serie}`, punto: puntoDe(o), simbolo: simboloDe(o), hecha: yaHecha(o) || o.estadoCampo === 'ya_cambiado',
      peso: (v === q ? 0 : v.startsWith(q) ? 1 : 2) + (extra.peso || 0),
      id: extra.id || o.id, sub: [extra.sub, o.cliente, tec ? '' : o.pareja || 'Sin asignar', estadoTxt(o)].filter(Boolean).join(' · '),
    });
  };
  ordenes_.forEach(o => { mias.add(o.id); revisar(o, {}); });
  sinPunto_.forEach(o => { mias.add(o.id); revisar(o, { id: 'sin:' + o.id }); });
  condoOrdenes_.forEach(o => { mias.add(o.id); revisar(o, { id: 'condo:' + o.id, sub: o.edificio }); });
  (todasAmi_ || []).forEach(o => { if (!mias.has(o.id)) revisar(o, { id: 'otra:' + o.id, peso: 5, sub: o.pareja === pareja_ ? 'Ya está cambiado' : o.pareja ? `La lleva ${o.pareja}` : 'Sin asignar aún' }); });
  return sal;
}
function abrirHallada(id) {
  const [clase, real] = id.includes(':') ? [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)] : ['', id];
  if (clase === 'sin') { verOrden(real); toast('Esa orden no tiene coordenadas: guíate por la dirección', 'warn'); return; }
  if (clase === 'otra') {
    const o = (todasAmi_ || []).find(x => x.id === real);
    toast(!o ? 'Esa orden no es tuya' : o.pareja === pareja_ ? `NC ${o.nc || ''}: ya está cambiado` : o.pareja ? `NC ${o.nc || ''}: la lleva ${o.pareja}` : `NC ${o.nc || ''}: todavía sin asignar`, 'warn');
    return;
  }
  if (clase === 'condo') {
    const o = condoOrdenes_.find(x => x.id === real);
    if (o) abrirVistaCondominio({ key: claveEdificio(o), session: session_, parejas: parejasActivas_, obtener: () => condoOrdenes_, busq: numSerie(o) });
    return;
  }
  const o = ordenes_.find(x => x.id === real), p = o && puntoDe(o);
  if (!p) return;
  if (!pasaFiltro(o)) { barra_.limpiar(); plotMarkers(); }
  map_.setView(p, 19);
  senalar(map_, p);
  verOrden(real);
}

function armarBarra(zoom, capas) {
  barra_ = crearBarra(document.getElementById('mapa-wrapper'), {
    map: () => map_, zoom, controles: [capas], chip: document.getElementById('mapa-stat'),
    pos: () => { const p = geoMarker_?.getLatLng(); return p ? [p.lat, p.lng] : null; },
    gps: () => { if (geoMarker_) map_.setView(geoMarker_.getLatLng(), 17); else toast('Obteniendo ubicación…', 'ok'); },
    nueva: role_ === 'tecnico' ? abrirGenerarOrden : null,
    resumen: () => {
      const act = ordenes_.filter(o => o.estadoCampo !== 'aprobada');
      const hechas = act.filter(yaHecha).length, sin = role_ === 'tecnico' ? 0 : act.filter(o => !o.pareja && !yaHecha(o)).length;
      const pend = act.filter(o => !o.estadoCampo && !yaHecha(o) && !isBlocked_(o)).length;   // lo mismo que cuenta "Mis órdenes"
      return [pend ? `${pend} pendiente${pend !== 1 ? 's' : ''}` : 'Sin pendientes',
        sin ? `${sin} sin asignar` : hechas ? `${hechas} realizada${hechas !== 1 ? 's' : ''}` : ''];
    },
    buscar: { pista: 'NC o medidor', teclado: 'numeric', hallar: hallarOrden, abrir: abrirHallada },
    filtro: { que: ['orden', 'órdenes'], datos: () => ordenes_.filter(o => o.estadoCampo !== 'aprobada'), grupos: gruposFiltro, punto: puntoDe,
      valor: (o, g) => (g === 'tipo' ? tipoDe(o) : o.pareja || 'sin') },
    // Lo que quedó pendiente de rutas de días anteriores: tarjeta por tarjeta, la más cerca primero
    urgentes: { uno: 'arrastrada', varios: 'arrastradas', titulo: 'Arrastradas', ver: verOrden,
      lista: () => ordenes_.filter(o => tipoDe(o) === 'arrastrada').map(o => ({
        id: o.id, punto: puntoDe(o), titulo: o.cliente || etiquetaOrden(o), etiqueta: `Arrastrada · ruta del ${fechaCorta(o.fechaRuta)}`,
        lineas: [[etiquetaOrden(o), role_ === 'tecnico' ? '' : o.pareja || 'Sin asignar'].filter(Boolean).join(' · '), o.direccion],
      })) },
    repintar: plotMarkers, cerrarFicha: closePanel,
  });
}
const aFecha = ts => (ts?.toDate ? ts.toDate() : ts ? new Date(ts) : null);
const fechaCorta = ts => { const d = aFecha(ts); return d && !isNaN(d) ? d.toLocaleDateString('es-SV', { day: 'numeric', month: 'short' }) : 'día anterior'; };

const updateStatChip = () => barra_?.refrescar();

// ── Ventana de la orden ("Placa del medidor", js/ficha_mapa.js) ──
function verOrden(id) {
  const o = ordenPorId(id);
  if (!o) return;
  selectedOrden_ = o;

  const isTecnico = role_ === 'tecnico';
  const c = PAREJA_COLORS[o.pareja] || '#6b7280';
  const panel   = document.getElementById('mapa-panel');
  const content = document.getElementById('mapa-panel-content');

  // Bloqueada por lectura (pendiente o visita): el técnico solo ve el
  // candado; la oficina ve la ficha con el aviso, pero no se puede marcar.
  const bloqueada = estaBloqueada(o);
  if (bloqueada && isTecnico) {
    content.innerHTML = fichaBloqueada({
      titulo: etiquetaOrden(o), cliente: o.cliente, direccion: o.direccion,
      fechaLectura: o.fechaLectura, ruta: o.rutaLectura, extra: [['Medidor', medidorDe(o)]],
    });
    panel.classList.remove('mp-desl', 'mp-abierta');
    panel.classList.add('open');
    return;
  }
  const fechasLect = o.fechaLectura && enLectura(o.fechaLectura)
    ? `Lectura el ${escapeHtml(textoFecha(o.fechaLectura))}${o.rutaLectura ? ' (ruta ' + escapeHtml(o.rutaLectura) + ')' : ''}. Se libera el ${escapeHtml(textoFecha(liberaEl(o.fechaLectura)))}.`
    : 'Está en período de lectura.';

  let dist = '';
  const p = puntoDe(o);
  try { if (geoMarker_ && p) dist = metros(map_.distance(geoMarker_.getLatLng(), p)); } catch (e) { dist = ''; }
  const tono = { hecha: 'ok', aprobada: 'ok', visita: 'warn', ya_cambiado: 'warn', mal_ubicado: 'warn' }[o.estadoCampo];
  const est = o._yaCambiada ? estado('Ya cambiada', 'ok') : tono ? estado(ESTADO_TXT[o.estadoCampo], tono)
    : bloqueada ? 'Bloqueada' : esResiduoAMI(o) ? estado('Arrastrada', 'warn') : 'Pendiente';
  const puedeCerrar = isTecnico && (!o.estadoCampo || o.estadoCampo === 'visita');
  const serie = numSerie(o), resto = medidorDe(o).slice(serie.length).replace(/^[\s-]+/, '');
  const hecha = o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada';
  const cuadrilla = Array.isArray(o.parejaDelDia) && o.parejaDelDia.length ? o.parejaDelDia.join(', ') : '';
  const cuando = d => (d ? d.toLocaleString('es-SV', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

  content.innerHTML = `
    ${cabeza({ titulo: o.cliente || etiquetaOrden(o), sub: [
      o.cliente ? etiquetaOrden(o) : '',
      est,
      !isTecnico ? (o.pareja ? { html: `<em class="fm-par" style="--c:${c}">${escapeHtml(o.pareja)}</em>` } : estado('Sin asignar', 'warn')) : '',
    ] })}
    <div class="panel-scroll-info">
    <div class="hoja-corta" data-clave="${escapeHtml(o.id)}">
      ${placa({ numero: serie, detalle: [resto, o.marca, o.modelo] })}
      ${o.medidorInstalar || o.programacion ? aviso(`<b>Instalar</b>: ${[o.medidorInstalar ? 'medidor ' + o.medidorInstalar : '', o.programacion].filter(Boolean).map(escapeHtml).join(' · ')}`) : ''}
      ${lugar({ direccion: o.direccion, detalle: [dist], lat: o.latitud, lng: o.longitud })}
    </div><!-- fin hoja-corta -->
    <div class="hoja-mas">
      ${bloqueada ? aviso(`<b>Bloqueada por lectura.</b> ${fechasLect} El técnico no puede marcarla estos días.`) : ''}
      ${o.motivoVisita ? aviso(`<b>Motivo de visita</b>: ${escapeHtml(o.motivoVisita)}${o.observacionVisita ? ' — ' + escapeHtml(o.observacionVisita) : ''}`, 'warn') : ''}
      ${lista([
        ['Forma', o.forma], ['Bidireccional', o.bidireccional ? 'Sí' : ''],
        ['Municipio', o.municipio], ['DS', o.ds || o.dsct], ['Ruta del', o.fechaRuta ? fechaCorta(o.fechaRuta) : ''], ['Observación', o.observacion],
        ['Teléfono', telefono(o.telefono)],
        ...(hecha ? [['Marcó', o.hechaPor], ['Cuadrilla', cuadrilla], ['Cuándo', cuando(aFecha(o.fechaHecha))], ['Confirmó', o.estadoCampo === 'aprobada' ? o.aprobadoPor : '']] : []),
      ])}
      ${accesos(puedeCerrar ? [
        !o.estadoCampo && { icono: 'reloj', texto: 'Registrar visita', clic: `window.__mapa.marcarVisita('${o.id}')` },
        { icono: 'cambio', texto: 'Ya estaba cambiado', tono: 'ambar', clic: `window.__mapa.abrirYaCambiado('${o.id}')` },
        { icono: 'ayuda', texto: 'Pedir ayuda', tono: 'rojo', clic: `window.__mapa.abrirPedirAyuda('${o.id}')` },
      ] : !isTecnico ? [
        o.estadoCampo === 'hecha' && { icono: 'persona', texto: o.pareja ? 'Cambiar pareja' : 'Asignar pareja', clic: `window.__mapa.asignarIndividual('${o.id}')` },
        puedeDevolverse(o) && { icono: 'atras', texto: 'Devolver a pendiente', tono: 'ambar', clic: `window.__mapa.devolverOrden('${o.id}')` },
      ] : [])}
    </div>
    </div><!-- fin panel-scroll-info -->

    <div class="hoja-pie">
      ${puedeCerrar ? `<button class="fm-btn marca" onclick="window.__mapa.marcarHecha('${o.id}')">${icono('check', 18, 2.8)}Realizada</button>` : ''}
      ${!isTecnico ? `<div class="fm-fila">
        ${o.estadoCampo === 'hecha'
          ? `<button class="fm-btn marca" onclick="window.__mapa.confirmarOrden('${o.id}')">${icono('check', 18, 2.8)}Confirmar</button>`
          : `<button class="fm-btn marca" onclick="window.__mapa.asignarIndividual('${o.id}')">${icono('persona')}${o.pareja ? 'Cambiar pareja' : 'Asignar pareja'}</button>`}
        <button class="fm-btn rojo solo" title="Eliminar orden" aria-label="Eliminar orden" onclick="window.__mapa.eliminarOrden('${o.id}')">${icono('basura')}</button>
      </div>` : ''}
      ${PISTA}
    </div>
  `;
  panel.classList.add('mp-desl');
  panel.classList.add('open');
  if (p) mostrarPunto(map_, p, panel);
}

// Confirmar (aprobar) una orden hecha — solo admin/asistente.
// Admin: devolver a pendiente una orden marcada por error (realizada o visita)
async function devolverOrden(id) {
  const o = ordenPorId(id);
  if (!o) return;
  if (await devolverAPendiente(o, session_)) {
    closePanel();
    plotMarkers();
    updateStatChip();
  }
}

async function confirmarOrden(id) {
  const o = ordenPorId(id);
  if (!o) return;
  if (!confirm(`Confirmar NC ${o.nc} como aprobada?`)) return;
  try {
    await guardarConEspera(db.collection('ami_ordenes').doc(id).update({
      estadoCampo: 'aprobada',
      aprobadoPor: session_.displayName,
      fechaAprobacion: firebase.firestore.Timestamp.now(),
    }));
    o.estadoCampo = 'aprobada';
    if (typeof toast === 'function') toast('Orden confirmada', 'ok');
    closePanel();
    plotMarkers();
    updateStatChip();
    window.dispatchEvent(new CustomEvent('ami:updated'));
  } catch (err) {
    if (typeof toast === 'function') toast('Error al confirmar: ' + err.message, 'error');
  }
}

function closePanel() {
  document.getElementById('mapa-panel')?.classList.remove('open', 'mp-abierta');
  selectedOrden_ = null;
}

// Eliminar una orden — solo admin/asistente, con confirmación (evita miss-clicks).
async function eliminarOrden(id) {
  const o = ordenPorId(id);
  const ref = `NC ${o?.nc || '—'}${o?.medidor ? ' · medidor ' + o.medidor : ''}`;
  if (!confirm(`¿Eliminar esta orden?\n\n${ref}\n\nSe borra de forma permanente y desaparece del mapa. Esta acción no se puede deshacer.`)) return;
  try {
    await db.collection('ami_ordenes').doc(id).delete();
    ordenes_ = ordenes_.filter(x => x.id !== id);
    closePanel();
    plotMarkers();
    updateStatChip();
    if (typeof toast === 'function') toast('Orden eliminada', 'ok');
    window.dispatchEvent(new CustomEvent('ami:updated'));
  } catch (err) {
    if (typeof toast === 'function') toast('Error al eliminar: ' + err.message, 'error');
  }
}

// ── Acciones desde mapa ───────────────────────────
function marcarHecha(id) {
  const o = ordenPorId(id);
  if (!o) return;
  if (bloqueadaParaTecnico(o)) return;
  closePanel();           // limpia panel pero también pone selectedOrden_ = null
  selectedOrden_ = o;     // restaurar después de closePanel
  pedirPareja(session_);
  openSheet('sheet-realizada');
}

// En AMI no se registra si se actualizó en DELSUR (no lo hacen): marcar
// realizada solo pide confirmar, para evitar toques por error.
async function confirmarRealizada() {
  if (!selectedOrden_) return;
  const id = selectedOrden_.id;
  closeSheet('sheet-realizada');
  selectedOrden_ = null;

  // Quiénes andan hoy en la pareja; no detiene el guardado aunque no haya señal
  const parejaDelDia = await parejaDeHoy(session_);

  try {
    const now = firebase.firestore.Timestamp.now();
    await guardarConEspera(db.collection('ami_ordenes').doc(id).update({
      estadoCampo:       'hecha',
      fechaHecha:        now,
      hechaPor:          session_.displayName,
      parejaDelDia,
    }));
    const o = ordenPorId(id);
    if (o) { o.estadoCampo = 'hecha'; o.fechaHecha = now; o.hechaPor = session_.displayName; o.parejaDelDia = parejaDelDia; }
    plotMarkers();
    updateStatChip();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    if (role_ === 'tecnico') pantallaListo(o); else toast('Orden realizada', 'ok');
  } catch (err) {
    console.error('[mapa] Error marcando hecha:', err);
    toast('Error al guardar', 'error');
  }
}

// "¡Listo!" tras marcar realizada: avance de la meta de la pareja (la de AMI la
// pone la oficina pareja por pareja) y la siguiente más cercana.
let meta_ = 0;
async function cargarMeta() {
  meta_ = 0;
  try { meta_ = metaAmiDe((await refMetasAmi().get()).data(), pareja_); } catch (e) { /* sin señal: solo dice cuántas lleva */ }
}
function pantallaListo(hecha) {
  const hoy = new Date().toDateString();
  const hechasHoy = [...ordenes_, ...sinPunto_, ...condoOrdenes_].filter(x => (x.estadoCampo === 'hecha' || x.estadoCampo === 'aprobada') && aFecha(x.fechaHecha)?.toDateString() === hoy).length;
  const yo = geoMarker_ ? geoMarker_.getLatLng() : null, desde = yo || (hecha && puntoDe(hecha));
  let sig = null, mejor = Infinity;
  ordenes_.forEach(x => {
    if (x.estadoCampo || x._yaCambiada || (hecha && x.id === hecha.id) || isBlocked_(x)) return;
    // Las arrastradas primero, igual que en "Mis órdenes"
    const d = (tipoDe(x) === 'arrastrada' ? 0 : 1e7) + (desde ? map_.distance(desde, puntoDe(x)) : 0);
    if (d < mejor) { mejor = d; sig = x; }
  });
  mostrarListo({
    sub: hecha ? `${etiquetaOrden(hecha)} quedó realizada` : 'Orden realizada',
    hechasHoy, meta: meta_,
    siguiente: sig ? { titulo: etiquetaOrden(sig), cliente: sig.cliente || '', dist: yo ? metros(map_.distance(yo, puntoDe(sig))).replace('a ', '') : '' } : null,
    onSiguiente: sig ? () => { try { map_.setView(puntoDe(sig), 17); } catch (e) {} verOrden(sig.id); } : null,
  });
}

function marcarVisita(id) {
  const o = ordenPorId(id);
  if (!o) return;
  if (bloqueadaParaTecnico(o)) return;
  closePanel();           // limpia panel pero también pone selectedOrden_ = null
  selectedOrden_ = o;     // restaurar después de closePanel

  document.getElementById('visita-obs').value = '';
  document.getElementById('visita-error').style.display = 'none';
  // Motivos de la oficina (js/motivos.js): los que más usa este técnico primero
  motivoElegido_ = () => null;
  pintarMotivos(document.getElementById('visita-motivo-row'), 'AMI', {
    alElegir: () => { document.getElementById('visita-error').style.display = 'none'; },
  }).then(fn => { motivoElegido_ = fn; });

  openSheet('sheet-visita');
}
let motivoElegido_ = () => null;

async function confirmarVisita() {
  if (!selectedOrden_) return;

  const motivo = motivoElegido_();
  const obs    = document.getElementById('visita-obs').value.trim();
  const errEl  = document.getElementById('visita-error');

  if (!motivo) {
    errEl.textContent = 'Selecciona un motivo de visita (o escribe uno en "Otro").';
    errEl.style.display = 'block';
    return;
  }

  const id = selectedOrden_.id;
  setLoading('btn-visita-label', 'Registrando…', true);

  try {
    const now = firebase.firestore.Timestamp.now();
    await guardarConEspera(db.collection('ami_ordenes').doc(id).update({
      estadoCampo:       'visita',
      fechaVisita:       now,
      visitadoPor:       session_.displayName,
      motivoVisita:      motivo,
      observacionVisita: obs || null,
    }));
    anotarUso('AMI', motivo);

    const o = ordenPorId(id);
    if (o) {
      o.estadoCampo       = 'visita';
      o.motivoVisita      = motivo;
      o.observacionVisita = obs || null;
    }

    selectedOrden_ = null;
    plotMarkers();
    updateStatChip();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    closeSheet('sheet-visita');
    toast(`Visita registrada — ${motivo}`, 'ok');
  } catch (err) {
    console.error('[mapa] Error registrando visita:', err);
    errEl.textContent = 'Error al guardar. Intenta de nuevo.';
    errEl.style.display = 'block';
  } finally {
    setLoading('btn-visita-label', 'Registrar visita', false);
  }
}

// ── Ya estaba cambiado ────────────────────────────
function abrirYaCambiado(id) {
  selectedOrden_ = ordenPorId(id) || selectedOrden_;
  document.getElementById('ya-cambiado-comentario').value = '';
  document.getElementById('ya-cambiado-error').style.display = 'none';
  openSheet('sheet-ya-cambiado');
}

async function confirmarYaCambiado() {
  if (!selectedOrden_) return;
  const comentario = document.getElementById('ya-cambiado-comentario').value.trim();
  setLoading('btn-ya-cambiado-lbl', 'Guardando…', true);
  try {
    await guardarConEspera(db.collection('ami_ordenes').doc(selectedOrden_.id).update({
      estadoCampo:  'ya_cambiado',
      yaCambiadoPor: session_.displayName,
      yaCambiadoEn:  firebase.firestore.Timestamp.now(),
      yaCambiadoComentario: comentario || null,
    }));
    const o = ordenPorId(selectedOrden_.id);
    if (o) o.estadoCampo = 'ya_cambiado';
    closeSheet('sheet-ya-cambiado');
    closePanel();
    plotMarkers();
    toast('Orden reportada como ya cambiada', 'ok');
  } catch(err) {
    document.getElementById('ya-cambiado-error').textContent = `Error: ${err.message}`;
    document.getElementById('ya-cambiado-error').style.display = 'block';
  } finally {
    setLoading('btn-ya-cambiado-lbl', 'Confirmar reporte', false);
  }
}

// ── Pedir ayuda por WhatsApp ──────────────────────
function abrirPedirAyuda(id) {
  selectedOrden_ = ordenPorId(id) || selectedOrden_;
  openSheet('sheet-pedir-ayuda');
}

function enviarAyudaWhatsApp(motivo) {
  const o = selectedOrden_;
  if (!o) return;
  const msg = `Necesito ayuda con una orden\n`
    + `NC: ${o.nc || '—'}\n`
    + `Cliente: ${o.cliente || '—'}\n`
    + `Dirección: ${o.direccion || '—'}\n`
    + `Medidor: ${o.medidor || o.serieActual || o.serie || '—'}\n`
    + `DS: ${o.ds || o.dsct || '—'}\n`
    + `\nMotivo: ${motivo}`;

  // Si el motivo es punto mal ubicado, marcar en Firestore
  if (motivo.toLowerCase().includes('mal ubicado')) {
    // Actualizar local primero para feedback inmediato
    const orden = ordenPorId(o.id);
    if (orden) orden.estadoCampo = 'mal_ubicado';
    plotMarkers();

    db.collection('ami_ordenes').doc(o.id).update({
      estadoCampo: 'mal_ubicado',
      malUbicadoPor: session_.displayName,
      malUbicadoEn:  firebase.firestore.Timestamp.now(),
    }).then(() => {
      toast('Punto marcado como mal ubicado', 'ok');
    }).catch(err => {
      console.error('[mapa] Error mal_ubicado:', err);
      toast('Error al marcar: ' + err.message, 'error');
      // Revertir local si falla
      if (orden) orden.estadoCampo = null;
      plotMarkers();
    });
  }

  const url = `https://wa.me/50371185821?text=${encodeURIComponent(msg)}`;
  closeSheet('sheet-pedir-ayuda');
  window.open(url, '_blank');
}

// ── Buscar contiguos ──────────────────────────────
async function cargarContiguosData() {
  if (contiguosData_) return true;            // ya cargado
  if (contiguosLoading_) {                    // ya está cargando, esperar
    let intentos = 0;
    while (contiguosLoading_ && intentos < 100) {
      await new Promise(r => setTimeout(r, 100));
      intentos++;
    }
    return !!contiguosData_;
  }
  contiguosLoading_ = true;
  try {
    // Vive en Firestore (oficina y técnicos de Cambios y AMI, ver padrones.js). Antes era
    // un archivo público del sitio.
    contiguosData_ = await leerPadron('contiguos');
    if (!contiguosData_) throw new Error('La base de contiguos no está cargada');
    // Construir índice NC -> posición
    contiguosIndex_ = {};
    for (let i = 0; i < contiguosData_.length; i++) {
      contiguosIndex_[contiguosData_[i][0]] = i;
    }
    return true;
  } catch(err) {
    console.error('[contiguos] Error:', err);
    contiguosData_ = null;
    return false;
  } finally {
    contiguosLoading_ = false;
  }
}

async function buscarContiguos() {
  const o = selectedOrden_;
  if (!o) return;
  const nc = String(o.nc || '').trim();
  if (!nc) {
    toast('Esta orden no tiene NC', 'error');
    return;
  }

  closeSheet('sheet-pedir-ayuda');
  toast('Cargando base de contiguos…', 'ok');

  const ok = await cargarContiguosData();
  if (!ok) {
    toast('No se pudo cargar la base de contiguos', 'error');
    return;
  }

  const pos = contiguosIndex_[nc];
  if (pos === undefined) {
    toast('NC no encontrado en la base de lectura', 'error');
    return;
  }

  // Obtener 2 antes y 2 después
  const contiguos = [];
  for (let offset = -2; offset <= 2; offset++) {
    const i = pos + offset;
    if (i < 0 || i >= contiguosData_.length) continue;
    const r = contiguosData_[i];
    contiguos.push({
      nc: r[0], nombre: r[1], direccion: r[2],
      marca: r[3], aparato: r[4], lat: r[5], lng: r[6],
      offset,
    });
  }

  mostrarContiguos(contiguos);
}

function mostrarContiguos(contiguos) {
  // Limpiar marcadores temporales previos
  limpiarMarcadoresContiguos();

  // Plotear marcadores temporales tocables en el mapa
  const latlngs = [];
  contiguos.forEach(c => {
    if (!c.lat || !c.lng) return;
    const esCentro = c.offset === 0;
    const color = esCentro ? '#2dd4bf' : '#fbbf24';
    const icon = L.divIcon({
      className: '',
      html: '<div style="position:relative;display:flex;flex-direction:column;align-items:center">'
        + '<div style="width:' + (esCentro ? 24 : 20) + 'px;height:' + (esCentro ? 24 : 20) + 'px;background:' + color + ';border:2px solid white;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:#0a1628">' + (esCentro ? '●' : (c.offset < 0 ? '↑' : '↓')) + '</div>'
        + '<div style="margin-top:2px;background:rgba(9,12,18,.85);padding:1px 6px;border-radius:6px;font-size:10px;font-weight:700;color:white;white-space:nowrap">NC ' + c.nc + '</div>'
        + '</div>',
      iconSize: [60, 44],
      iconAnchor: [30, 22],
    });
    const m = L.marker([c.lat, c.lng], { icon, zIndexOffset: 1000 }).addTo(map_);
    m.on('click', () => verContiguo(c));
    markersContiguos_.push(m);
    latlngs.push([c.lat, c.lng]);
  });

  if (!latlngs.length) {
    toast('Los contiguos no tienen coordenadas', 'error');
    return;
  }

  // Centrar el mapa en los contiguos
  try {
    const bounds = L.latLngBounds(latlngs);
    if (bounds.isValid()) map_.fitBounds(bounds.pad(0.3));
  } catch(e) {}

  // Mostrar botón flotante X para limpiar
  mostrarBotonLimpiarContiguos();

  // Abrir info del punto central automáticamente
  const centro = contiguos.find(c => c.offset === 0);
  if (centro) verContiguo(centro);

  toast('Contiguos en el mapa — toca cada punto para ver info', 'ok');
}

function verContiguo(c) {
  selectedOrden_ = null; // no es una orden real
  const panel   = document.getElementById('mapa-panel');
  const content = document.getElementById('mapa-panel-content');
  if (!panel || !content) return;

  const esCentro = c.offset === 0;
  const etiqueta = esCentro ? 'NC buscado'
    : c.offset < 0 ? Math.abs(c.offset) + ' antes en la ruta'
    : c.offset + ' después en la ruta';

  content.innerHTML = `
    ${cabeza({ titulo: c.nombre || `NC ${c.nc}`, sub: [c.nombre ? `NC ${c.nc}` : '', estado(etiqueta, esCentro ? 'on' : 'warn')] })}
    <div class="panel-scroll-info">
      ${placa({ numero: c.aparato, detalle: [c.marca] })}
      ${lugar({ direccion: c.direccion, lat: c.lat, lng: c.lng })}
    </div>
  `;
  panel.classList.remove('mp-desl', 'mp-abierta');
  panel.classList.add('open');
}

function mostrarBotonLimpiarContiguos() {
  if (document.getElementById('btn-limpiar-contiguos')) return;
  const btn = document.createElement('button');
  btn.id = 'btn-limpiar-contiguos';
  btn.style.cssText = 'position:absolute;top:74px;right:12px;z-index:850;width:40px;height:40px;border-radius:50%;border:1px solid rgba(239,68,68,.4);background:var(--sheet-bg);color:#f87171;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 10px rgba(0,0,0,.4);backdrop-filter:blur(8px)';
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  btn.onclick = limpiarContiguos;
  const wrapper = document.getElementById('mapa-wrapper');
  if (wrapper) wrapper.appendChild(btn);
}

function limpiarMarcadoresContiguos() {
  markersContiguos_.forEach(m => { try { map_.removeLayer(m); } catch(e){} });
  markersContiguos_ = [];
}

function limpiarContiguos() {
  limpiarMarcadoresContiguos();
  document.getElementById('btn-limpiar-contiguos')?.remove();
  closePanel();
}

function abrirGenerarOrden() {
  document.getElementById('mapa-campo-nc').value  = '';
  document.getElementById('mapa-campo-obs').value = '';
  document.getElementById('mapa-campo-error').style.display = 'none';
  openSheet('sheet-campo-mapa');
}

async function guardarOrdenCampoMapa() {
  const nc   = document.getElementById('mapa-campo-nc').value.trim();
  const obs  = document.getElementById('mapa-campo-obs').value.trim();
  const errEl = document.getElementById('mapa-campo-error');
  errEl.style.display = 'none';

  if (!nc) {
    errEl.textContent = 'El NC es obligatorio.';
    errEl.style.display = 'block';
    return;
  }

  setLoading('btn-campo-mapa-lbl', 'Revisando…', true);
  const dup = await avisoOrdenDuplicada('ami_ordenes', 'nc', nc, 'NC');
  if (dup) {
    setLoading('btn-campo-mapa-lbl', 'Registrar orden', false);
    errEl.textContent = dup;
    errEl.style.display = 'block';
    return;
  }
  setLoading('btn-campo-mapa-lbl', 'Registrando…', true);
  try {
    const data = {
      nc, observacion: obs || null,
      pareja: pareja_,
      estadoCampo: 'hecha',
      generadaEnCampo: true,
      generadaPor: session_.displayName,
      fechaHecha: firebase.firestore.Timestamp.now(),
      hechaPor: session_.displayName,
    };
    // Sin señal queda guardada en el teléfono y se avisa (antes se quedaba
    // "Registrando…" y el técnico reintentaba)
    const r = await guardarConEspera(db.collection('ami_ordenes').doc().set(data));
    closeSheet('sheet-campo-mapa');
    if (r === 'ok') toast('Orden registrada', 'ok');
    window.dispatchEvent(new CustomEvent('ami:updated'));
  } catch(err) {
    errEl.textContent = 'Error al registrar. Intenta de nuevo.';
    errEl.style.display = 'block';
  } finally {
    setLoading('btn-campo-mapa-lbl', 'Registrar orden', false);
  }
}

function abrirGoogleMaps(lat, lng) {
  window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`, '_blank');
}

// ── Asignación individual ─────────────────────────
function asignarIndividual(id) {
  const o = ordenPorId(id);
  if (!o) return;
  closePanel();
  selectedOrden_ = o;

  // Pre-seleccionar pareja actual si existe
  document.querySelectorAll('#indiv-pareja-row .select-chip').forEach(c => {
    c.classList.toggle('active', c.dataset.val === (o.pareja || 'null'));
  });
  document.getElementById('indiv-error').style.display = 'none';
  document.getElementById('sheet-indiv-title').textContent = `Asignar: NC ${o.nc || '—'}`;
  openSheet('sheet-asignar-individual');
}

async function confirmarIndividual() {
  if (!selectedOrden_) return;
  const parejaVal = getSelectedChip('indiv-pareja-row');
  if (!parejaVal) {
    document.getElementById('indiv-error').textContent = 'Selecciona una pareja.';
    document.getElementById('indiv-error').style.display = 'block';
    return;
  }

  const pareja = parejaVal === 'null' ? null : parejaVal;
  const id     = selectedOrden_.id;

  setLoading('btn-indiv-label', 'Guardando…', true);
  try {
    await guardarConEspera(db.collection('ami_ordenes').doc(id).update({
      pareja,
      asignadoEn: firebase.firestore.FieldValue.serverTimestamp(),
    }));
    const o = ordenPorId(id);
    if (o) o.pareja = pareja;
    selectedOrden_ = null;
    plotMarkers();
    updateStatChip();
    closeSheet('sheet-asignar-individual');
    toast(pareja ? `Asignada a ${pareja}` : 'Orden desasignada', 'ok');
  } catch (err) {
    console.error('[mapa] Error asignando:', err);
    document.getElementById('indiv-error').textContent = 'Error al guardar.';
    document.getElementById('indiv-error').style.display = 'block';
  } finally {
    setLoading('btn-indiv-label', 'Confirmar', false);
  }
}

// ── Asignación por polígono ─────────────────────
let zonaActual_   = null;
let zonaPoligono_ = null;
let poliPreview_  = null;
let puntos_       = [];

// Solo se cuentan/asignan por zona las órdenes aún pendientes. Las ya hechas
// o aprobadas siguen en los datos pero NO deben re-asignarse a otra pareja al
// delimitar una zona — antes se "cargaban" e inflaban el conteo.
function esAsignableZona(o) {
  return !o.estadoCampo || o.estadoCampo === 'visita';
}

// Ray casting — punto dentro de polígono
function pointInPolygon(point, vertices) {
  const x = point.lat, y = point.lng;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].lat, yi = vertices[i].lng;
    const xj = vertices[j].lat, yj = vertices[j].lng;
    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function activarModoZona() {
  if (!map_) return;
  closePanel();
  puntos_ = [];
  limpiarPoligono();
  map_.getContainer().style.cursor = 'crosshair';
  barra_?.ocultar(true);   // vuelve en limpiarPoligono()

  let ctrl = document.getElementById('mapa-zona-ctrl');
  if (!ctrl) {
    ctrl = document.createElement('div');
    ctrl.id = 'mapa-zona-ctrl';
    ctrl.className = 'bm-zona';
    ctrl.innerHTML = '<p>Toca el mapa para marcar las esquinas de la zona.</p><button type="button" class="bm-b">Cancelar</button><button type="button" class="bm-b p" id="btn-cerrar-poligono" disabled>Cerrar zona</button>';
    ctrl.querySelector('.bm-b').addEventListener('click', cancelarZona);
    ctrl.lastChild.addEventListener('click', cerrarPoligono);
    document.getElementById('mapa-wrapper').appendChild(ctrl);
  }

  map_.on('click', onMapClick_);
  map_.on('dblclick', onMapDblClick_);
}

function onMapClick_(e) {
  if (puntos_.length > 0) {
    const dist = map_.distance(puntos_[puntos_.length - 1], e.latlng);
    if (dist < 5) return;
  }
  puntos_.push(e.latlng);

  if (poliPreview_) map_.removeLayer(poliPreview_);

  if (puntos_.length === 1) {
    poliPreview_ = L.circleMarker(puntos_[0], {
      radius: 5, color: '#a78bfa', fillColor: '#a78bfa', fillOpacity: 1, weight: 2
    }).addTo(map_);
  } else {
    poliPreview_ = L.polygon(puntos_, {
      color: '#a78bfa', weight: 2, fillOpacity: 0.1, dashArray: '6,4'
    }).addTo(map_);
  }

  const btnCerrar = document.getElementById('btn-cerrar-poligono');
  if (btnCerrar) btnCerrar.disabled = puntos_.length < 3;
}

function onMapDblClick_(e) {
  L.DomEvent.stop(e);
  if (puntos_.length >= 3) cerrarPoligono();
}

function cerrarPoligono() {
  if (puntos_.length < 3) { toast('Necesitas al menos 3 puntos', 'warn'); return; }

  map_.off('click', onMapClick_);
  map_.off('dblclick', onMapDblClick_);
  map_.getContainer().style.cursor = '';

  document.getElementById('mapa-zona-ctrl')?.remove();

  if (poliPreview_) { map_.removeLayer(poliPreview_); poliPreview_ = null; }

  zonaPoligono_ = L.polygon(puntos_, {
    color: '#a78bfa', weight: 2, fillOpacity: 0.12
  }).addTo(map_);
  zonaActual_ = zonaPoligono_;

  const dentro = ordenes_.filter(o =>
    esAsignableZona(o) && pasaFiltro(o) &&
    o.latitud && o.longitud &&
    pointInPolygon(L.latLng(parseFloat(o.latitud), parseFloat(o.longitud)), puntos_)
  );

  document.getElementById('zona-count').textContent = dentro.length;
  document.getElementById('zona-preview').style.display = dentro.length ? '' : 'none';
  document.getElementById('zona-error').style.display = 'none';
  document.querySelectorAll('#zona-pareja-row .select-chip').forEach(c => c.classList.remove('active'));
  openSheet('sheet-zona');
}

function limpiarPoligono() {
  if (zonaPoligono_) { map_.removeLayer(zonaPoligono_); zonaPoligono_ = null; }
  if (poliPreview_)  { map_.removeLayer(poliPreview_);  poliPreview_  = null; }
  document.getElementById('mapa-zona-ctrl')?.remove();
  barra_?.ocultar(false);
}

function cancelarZona() {
  map_.off('click', onMapClick_);
  map_.off('dblclick', onMapDblClick_);
  map_.getContainer().style.cursor = '';
  limpiarPoligono();
  zonaActual_ = null;
  puntos_     = [];
  closeSheet('sheet-zona');
}
// ── Helpers ───────────────────────────────────────
async function confirmarZona() {
  const parejaVal = getSelectedChip('zona-pareja-row');
  const errEl     = document.getElementById('zona-error');

  if (!parejaVal) {
    errEl.textContent = 'Selecciona una pareja o "Sin pareja".';
    errEl.style.display = 'block';
    return;
  }
  if (!zonaActual_ || puntos_.length < 3) {
    errEl.textContent = 'Dibuja una zona primero.';
    errEl.style.display = 'block';
    return;
  }

  const pareja = parejaVal === 'null' ? null : parejaVal;
  const dentro = ordenes_.filter(o =>
    esAsignableZona(o) && pasaFiltro(o) &&
    o.latitud && o.longitud &&
    pointInPolygon(L.latLng(parseFloat(o.latitud), parseFloat(o.longitud)), puntos_)
  );

  if (!dentro.length) {
    errEl.textContent = 'No hay órdenes en esa zona.';
    errEl.style.display = 'block';
    return;
  }

  setLoading('btn-zona-label', 'Asignando…', true);
  try {
    const ts = firebase.firestore.FieldValue.serverTimestamp();
    let batch = db.batch();
    let count = 0;
    const batches = [];

    for (const o of dentro) {
      batch.update(db.collection('ami_ordenes').doc(o.id), { pareja, asignadoEn: ts });
      count++;
      if (count === 499) { batches.push(batch.commit()); batch = db.batch(); count = 0; }
    }
    if (count > 0) batches.push(batch.commit());
    await Promise.all(batches);

    dentro.forEach(o => { o.pareja = pareja; });
    limpiarPoligono();
    zonaActual_ = null;
    puntos_     = [];
    plotMarkers();
    updateStatChip();
    closeSheet('sheet-zona');
    toast(pareja
      ? `${dentro.length} órdenes asignadas a ${pareja}`
      : `${dentro.length} órdenes desasignadas`, 'ok');
  } catch(err) {
    console.error('[mapa] Error asignando zona:', err);
    errEl.textContent = `Error: ${err.message}`;
    errEl.style.display = 'block';
  } finally {
    setLoading('btn-zona-label', 'Confirmar asignación', false);
  }
}

function openSheet(id)  { document.getElementById(id)?.classList.add('open'); }
function closeSheet(id) { document.getElementById(id)?.classList.remove('open'); }
// Exponer para onclick en HTML
window.__mapaCloseSheet = closeSheet;

// Llamado por el router al navegar fuera del mapa
export function cleanup() {
  cerrarVistaCondominio();
  // Al salir del mapa: cortar el listener en vivo y el GPS (antes seguían
  // corriendo en segundo plano y se acumulaba un watchPosition por visita).
  if (unsubscribe_) { unsubscribe_(); unsubscribe_ = null; }
  if (watchId_ != null && navigator.geolocation) { navigator.geolocation.clearWatch(watchId_); watchId_ = null; }
  ['sheet-visita','sheet-realizada','sheet-zona','sheet-ya-cambiado','sheet-pedir-ayuda','sheet-asignar-individual','sheet-campo-mapa','sheet-contiguos'].forEach(id => {
    document.getElementById(id)?.remove();
  });
  document.getElementById('btn-limpiar-contiguos')?.remove();
  markersContiguos_ = [];
  document.getElementById('mapa-zona-ctrl')?.remove();
  barra_ = null;
}

function setupSelectChips(rowId) {
  const row = document.getElementById(rowId);
  if (!row) return;
  row.querySelectorAll('.select-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      row.querySelectorAll('.select-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
    });
  });
}

function getSelectedChip(rowId) {
  return document.querySelector(`#${rowId} .select-chip.active`)?.dataset.val || null;
}

function setLoading(labelId, text, loading) {
  const el = document.getElementById(labelId);
  if (!el) return;
  el.innerHTML = loading ? '<div class="spinner"></div>' : text;
  const btn = el.closest('button');
  if (btn) btn.disabled = loading;
}

// ── HTML de sheets del mapa ──────────────────────
function sheetsMapaHTML() {
  return `
    <!-- Sheet generar orden en campo -->
    <div class="sheet-backdrop" id="sheet-campo-mapa">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Generar orden</div>
        <div class="sheet-body">
          <div class="form-field">
            <div class="form-label">NC (Número de cliente) *</div>
            <input class="form-input" id="mapa-campo-nc" type="text" placeholder="Ej: 604091900" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">Observación</div>
            <input class="form-input" id="mapa-campo-obs" type="text" placeholder="Breve descripción" autocomplete="off"/>
          </div>
          <div id="mapa-campo-error" class="form-error"></div>
          <button class="btn-primary full" id="btn-guardar-campo-mapa">
            <span id="btn-campo-mapa-lbl">Registrar orden</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Sheet ya estaba cambiado -->
    <div class="sheet-backdrop" id="sheet-ya-cambiado">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Ya estaba cambiado</div>
        <div class="sheet-body">
          <div style="font-size:13px;color:var(--text-2);margin-bottom:16px;line-height:1.6">
            Indica que el medidor de esta orden ya fue cambiado anteriormente. El asistente lo revisará y decidirá si eliminarla.
          </div>
          <div class="form-field">
            <div class="form-label">Comentario (opcional)</div>
            <textarea class="form-input" id="ya-cambiado-comentario" rows="3" placeholder="Ej. El medidor nuevo es de marca X..." style="resize:none"></textarea>
          </div>
          <div id="ya-cambiado-error" class="form-error"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px">
            <button onclick="window.__mapaCloseSheet('sheet-ya-cambiado')"
              style="height:44px;border-radius:12px;border:1px solid var(--border);background:transparent;color:var(--text-3);font-size:13px;font-weight:600;font-family:'Outfit',sans-serif;cursor:pointer">
              Cancelar
            </button>
            <button id="btn-confirmar-ya-cambiado"
              style="height:44px;border-radius:12px;border:1px solid rgba(249,115,22,.4);background:rgba(249,115,22,.15);color:#fb923c;font-size:13px;font-weight:600;font-family:'Outfit',sans-serif;cursor:pointer">
              <span id="btn-ya-cambiado-lbl">Confirmar</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet pedir ayuda -->
    <div class="sheet-backdrop" id="sheet-pedir-ayuda">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Pedir ayuda</div>
        <div class="sheet-body">
          <div class="form-label" style="margin-bottom:12px">¿Cuál es el problema?</div>
          <div class="flex-col gap-8" id="ayuda-opciones">
            <button class="ayuda-opcion" data-motivo="Punto mal ubicado — la dirección no coincide con el lugar físico">
              <div style="font-size:13px;font-weight:600;color:var(--text)">Punto mal ubicado</div>
              <div style="font-size:11px;color:var(--text-4);margin-top:2px">La dirección no coincide con el lugar</div>
            </button>
            <button class="ayuda-opcion" data-motivo="Medidor ya fue cambiado — aparece como pendiente pero ya fue reemplazado">
              <div style="font-size:13px;font-weight:600;color:var(--text)">Medidor ya fue cambiado</div>
              <div style="font-size:11px;color:var(--text-4);margin-top:2px">Aparece pendiente pero ya fue reemplazado</div>
            </button>
            <button class="ayuda-opcion" data-motivo="Otro problema">
              <div style="font-size:13px;font-weight:600;color:var(--text)">Otro problema</div>
              <div style="font-size:11px;color:var(--text-4);margin-top:2px">Especifica en el mensaje de WhatsApp</div>
            </button>
          </div>
          <button class="btn-action" style="width:100%;margin-top:12px;height:44px;background:rgba(167,139,250,.14);border:1px solid rgba(167,139,250,.38);color:var(--am-light)" onclick="window.__mapa.buscarContiguos()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            Buscar contiguos
          </button>
          <button class="btn-action outline" style="width:100%;margin-top:8px;height:44px" onclick="window.__mapaCloseSheet('sheet-pedir-ayuda')">Cancelar</button>
        </div>
      </div>
    </div>

    <!-- Sheet resultado contiguos -->
    <div class="sheet-backdrop" id="sheet-contiguos">
      <div class="sheet" style="max-height:88vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Medidores contiguos</div>
        <div class="sheet-body" style="padding-bottom:8px">
          <div id="contiguos-resultado" style="max-height:62vh;overflow-y:auto" class="flex-col gap-8"></div>
          <button class="btn-action outline" style="width:100%;margin-top:12px;height:44px" onclick="window.__mapa.limpiarContiguos()">Cerrar y limpiar mapa</button>
        </div>
      </div>
    </div>

    <!-- Sheet motivo visita -->
    <div class="sheet-backdrop" id="sheet-visita">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Motivo de visita</div>
        <div class="sheet-body">
          <div class="form-label" style="margin-bottom:8px">Motivo principal</div>
          <div id="visita-motivo-row" class="mv-caja" style="margin-bottom:16px"></div>
          <div class="form-label" style="margin-bottom:8px">Observación adicional (opcional)</div>
          <input class="form-input" id="visita-obs" type="text" placeholder="Describe la situación…" style="margin-bottom:16px"/>
          <div id="visita-error" class="form-error"></div>
          <button class="btn-primary full" id="btn-confirmar-visita" onclick="window.__mapa.confirmarVisita()">
            <span id="btn-visita-label">Registrar visita</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Sheet confirmación realizada -->
    <div class="sheet-backdrop" id="sheet-realizada">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-confirma-ic ok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" width="30" height="30"><polyline points="20 6 9 17 4 12"/></svg></div>
        <div class="sheet-title" style="text-align:center">¿Marcar como realizada?</div>
        <div class="sheet-body">
          <p style="font-size:13.5px;color:var(--text-3);margin-bottom:20px;line-height:1.6;text-align:center">
            La orden queda como realizada y pasa a confirmación de la oficina.
          </p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="btn-action am" id="btn-confirmar-realizada" onclick="window.__mapa.confirmarRealizada()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
              Sí, marcar realizada
            </button>
            <button class="btn-action outline" onclick="document.getElementById('sheet-realizada').classList.remove('open')">
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet asignación individual -->
    <div class="sheet-backdrop" id="sheet-asignar-individual">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title" id="sheet-indiv-title">Asignar pareja</div>
        <div class="sheet-body">
          <div class="form-label" style="margin-bottom:8px">Selecciona la pareja</div>
          <div class="select-row flex-wrap" id="indiv-pareja-row" style="margin-bottom:16px">
            ${parejasActivas_.map(p => `<div class="select-chip" data-val="${p}">${p}</div>`).join('')}
            <div class="select-chip" data-val="null" style="color:var(--text-4)">Sin pareja</div>
          </div>
          <div id="indiv-error" class="form-error"></div>
          <button class="btn-primary full" onclick="window.__mapa.confirmarIndividual()">
            <span id="btn-indiv-label">Confirmar</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Sheet zona -->
    <div class="sheet-backdrop" id="sheet-zona">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Asignar zona</div>
        <div class="sheet-body">
          <div id="zona-preview" style="display:none" class="zona-preview-box">
            <div class="zona-preview-num" id="zona-count">0</div>
            <div class="zona-preview-label">órdenes en la zona seleccionada</div>
          </div>
          <div class="form-label" style="margin:12px 0 8px">Asignar a</div>
          <div class="select-row flex-wrap" id="zona-pareja-row" style="margin-bottom:16px">
            ${parejasActivas_.map(p => `<div class="select-chip" data-val="${p}">${p}</div>`).join('')}
            <div class="select-chip" data-val="null" style="color:var(--text-4)">Sin pareja</div>
          </div>
          <div id="zona-error" class="form-error"></div>
          <button class="btn-primary full" id="btn-confirmar-zona" onclick="window.__mapa.confirmarZona()">
            <span id="btn-zona-label">Confirmar asignación</span>
          </button>
          <button class="btn-action outline" id="btn-cancelar-zona" onclick="window.__mapa.cancelarZona()" style="margin-top:8px;width:100%;height:44px">
            Cancelar y borrar zona
          </button>
        </div>
      </div>
    </div>
  `;
}
