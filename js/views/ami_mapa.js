/**
 * js/views/ami_mapa.js
 * Mapa de campo — Leaflet + Google Maps Hybrid.
 * Exporta: init(container, session)
 *
 * Roles:
 *   tecnico  → solo su pareja, panel inferior al tocar marcador
 *   admin/asistente → todas las parejas, asignación por zona
 */

import { db } from '../firebase.js';
import { leerPadron } from '../padrones.js';
import { suscribir, leer, tecnicosActivos } from '../vivo.js';
import { padronAmi } from './ami_padron.js';
import { toast, escapeHtml, guardarConEspera } from '../ui.js';
import { ponerEtiquetas } from './etiquetas_mapa.js';
import { enLectura, liberaEl, textoFecha } from '../lectura.js';
import { fichaBloqueada } from './ficha_bloqueada.js';
import { avisoOrdenDuplicada } from './orden_duplicada.js';
import { devolverAPendiente, puedeDevolverse } from './ami_devolver.js';
import { abrirVistaCondominio, refrescarVistaCondominio, cerrarVistaCondominio, claveEdificio } from './ami_condominio.js';
import { xlsxListo } from '../libs.js';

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
  'hecha':        '#22c55e',
  'aprobada':     '#22c55e',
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

  // Cargar parejas activas y padrón ANTES de render/suscribir, para que
  // los selectores de pareja salgan con las cuadrillas reales.
  await cargarParejasActivas();
  await cargarPadronCambiados();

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

// ── Shell ─────────────────────────────────────────
function renderShell(container) {
  const isTecnico = role_ === 'tecnico';

  container.innerHTML = `
    <style>
      /* Ocultar contenedores de control de Leaflet vacíos (arriba-izq),
         que dejan un recuadro blanco fantasma. El zoom vive abajo-derecha. */
      #leaflet-map .leaflet-top.leaflet-left { display: none; }
      #leaflet-map .leaflet-control-attribution { display: none; }
    </style>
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
        <div class="mapa-stat-chip" id="mapa-stat" style="border-color:rgba(139,92,246,.4);background:rgba(139,92,246,.12)">
          <div class="mapa-stat-dot" style="background:#a78bfa"></div>
          <span style="font-weight:800;color:#a78bfa;letter-spacing:.04em;margin-right:2px">AMI</span>
          <span id="mapa-stat-txt">Cargando…</span>
        </div>
        ${!isTecnico ? `
        <button class="mapa-btn-icon" id="btn-asignar-zona" title="Asignar zona a pareja" style="border-color:rgba(139,92,246,.4);color:#a78bfa">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/>
          </svg>
        </button>
        <button class="mapa-btn" id="btn-subir-cambiados" title="Subir NC ya cambiados" style="background:rgba(22,163,74,.2);border-color:rgba(22,163,74,.4);color:#16a34a">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          NC
        </button>
        <input type="file" id="file-cambiados" accept=".xlsx,.xls" style="display:none"/>` : ''}
        <button class="mapa-btn-icon" id="btn-mi-ubicacion" title="Mi ubicación">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
          </svg>
        </button>
        <button class="mapa-btn-icon" id="btn-buscar-medidor" title="Buscar orden o medidor" style="border-color:rgba(139,92,246,.4);color:#a78bfa">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
        </button>
        ${role_ === 'tecnico' ? `
        <button class="mapa-btn-icon" id="btn-reset-norte" title="Volver al norte" style="display:none">
          <svg id="brujula-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
          </svg>
        </button>` : ''}
      </div>

      <!-- Buscador por NC o número de medidor (oculto hasta tocar la lupa) -->
      <div id="buscar-medidor-box" style="display:none;position:absolute;top:64px;left:12px;right:12px;z-index:1000;background:rgba(13,17,23,.96);border:1px solid rgba(139,92,246,.4);border-radius:12px;padding:10px">
        <div style="display:flex;gap:8px;align-items:center">
          <input id="input-buscar-medidor" type="text" inputmode="numeric" placeholder="NC o número de medidor"
            style="flex:1;padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--glass);color:#f1f5f9;font-size:13px;font-family:inherit;outline:none"/>
          <button id="btn-cerrar-buscar-medidor" style="padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--glass);color:#94a3b8;font-size:12px;cursor:pointer;font-family:inherit">Cerrar</button>
        </div>
        <div id="resultado-buscar-medidor" style="margin-top:8px"></div>
      </div>

      ${isTecnico ? `
      <!-- Botón flotante generar orden -->
      <button id="btn-generar-orden-mapa" onclick="window.__mapa.abrirGenerarOrden()"
        style="
          position:absolute;
          bottom:calc(var(--nav-espacio, 0px) + 16px);left:50%;transform:translateX(-50%);
          z-index:800;
          display:flex;align-items:center;gap:8px;
          height:44px;padding:0 20px;
          border-radius:22px;
          border:1px solid rgba(139,92,246,.4);
          background:rgba(13,31,53,.92);
          color:#a78bfa;
          font-size:13px;font-weight:600;
          font-family:'Outfit',sans-serif;
          cursor:pointer;
          box-shadow:0 4px 16px rgba(0,0,0,.4);
          backdrop-filter:blur(8px);
        ">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="15" height="15">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        Generar orden
      </button>` : ''}

      <!-- Leyenda -->
      <div class="mapa-leyenda plegada" id="mapa-leyenda" onclick="this.classList.toggle('plegada')" style="border-radius:12px;padding:10px 12px">
        <div class="leyenda-tit"><span>Leyenda</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="12" height="12"><polyline points="18 15 12 9 6 15"/></svg></div>
        ${isTecnico ? '' : Object.entries(PAREJA_COLORS)
          .filter(([k]) => k !== 'null')
          .map(([p, c]) => `
            <div class="leyenda-item" style="display:flex;align-items:center;gap:7px;margin-bottom:5px">
              <div class="leyenda-dot" style="width:11px;height:11px;border-radius:50%;background:${c}"></div>
              <span style="font-size:12px;color:rgba(255,255,255,.85);font-weight:500">${p}</span>
            </div>
          `).join('')}
        <div class="leyenda-item" style="display:flex;align-items:center;gap:7px;margin-bottom:5px">
          <div class="leyenda-dot" style="width:11px;height:11px;border-radius:50%;background:#22c55e"></div>
          <span style="font-size:12px;color:rgba(255,255,255,.85);font-weight:500">Realizada</span>
        </div>
        <div class="leyenda-item" style="display:flex;align-items:center;gap:7px;margin-bottom:5px">
          <div class="leyenda-dot" style="width:11px;height:11px;border-radius:50%;background:#111827;border:1.5px solid #6b7280"></div>
          <span style="font-size:12px;color:rgba(255,255,255,.85);font-weight:500">Visita</span>
        </div>
        <div class="leyenda-item" style="display:flex;align-items:center;gap:7px;margin-bottom:5px">
          <div class="leyenda-dot" style="width:11px;height:11px;border-radius:3px;background:#f97316"></div>
          <span style="font-size:12px;color:rgba(255,255,255,.85);font-weight:500">Ya cambiado</span>
        </div>
        <div class="leyenda-item" style="display:flex;align-items:center;gap:7px">
          <div class="leyenda-dot" style="width:11px;height:11px;border-radius:3px;background:#8b5cf6"></div>
          <span style="font-size:12px;color:rgba(255,255,255,.85);font-weight:500">Mal ubicado</span>
        </div>
      </div>

      <!-- Panel inferior (detalle orden) -->
      <div class="mapa-panel" id="mapa-panel">
        <div class="mapa-panel-handle" onclick="document.getElementById('mapa-panel').classList.remove('open')"></div>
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
  const fileCambiados = document.getElementById('file-cambiados');
  document.getElementById('btn-subir-cambiados')?.addEventListener('click', () => fileCambiados?.click());
  if (fileCambiados) fileCambiados.onchange = (e) => procesarCambiadosExcel(e.target.files[0]);
  document.getElementById('btn-mi-ubicacion')?.addEventListener('click', () => {
    if (geoMarker_) {
      map_.setView(geoMarker_.getLatLng(), 17);
    } else {
      toast('Obteniendo ubicación…', 'ok');
    }
  });
  // Buscador por NC o número de medidor (técnico y admin)
  document.getElementById('btn-buscar-medidor')?.addEventListener('click', () => {
    const box = document.getElementById('buscar-medidor-box');
    if (!box) return;
    const visible = box.style.display !== 'none';
    box.style.display = visible ? 'none' : 'block';
    if (!visible) document.getElementById('input-buscar-medidor')?.focus();
  });
  document.getElementById('btn-cerrar-buscar-medidor')?.addEventListener('click', () => {
    const box = document.getElementById('buscar-medidor-box');
    if (box) box.style.display = 'none';
  });
  {
    const inpMed = document.getElementById('input-buscar-medidor');
    if (inpMed) {
      let tm = null;
      inpMed.oninput = () => { clearTimeout(tm); const v = inpMed.value; tm = setTimeout(() => buscarPorMedidor(v), 400); };
    }
  }
  // Cerrar panel al tocar fuera
  document.getElementById('mapa-panel')?.addEventListener('click', e => {
    if (e.target === document.getElementById('mapa-panel')) closePanel();
  });

  // Eventos de sheets (ahora ya existen en el DOM)
  document.getElementById('btn-confirmar-zona')?.addEventListener('click', confirmarZona);
  document.getElementById('btn-cancelar-zona')?.addEventListener('click', cancelarZona);
  document.getElementById('btn-confirmar-visita')?.addEventListener('click', confirmarVisita);
  document.getElementById('btn-confirmar-realizada')?.addEventListener('click', () => confirmarRealizada());

  // Select chips
  setupSelectChips('zona-pareja-row');
  setupSelectChips('visita-motivo-row');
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
    if (role_ === 'tecnico') {
      try { padronCambiados_ = await padronAmi(false, lista.map(o => o.nc)); } catch {}
      if (sec !== secuencia) return;
    }
    const todos = lista;
    // Condominios: se agrupan por edificio (gota propia + Vista Condominio).
    condoOrdenes_ = todos.filter(o => o.tipoSitio === 'condominio');
    condoOrdenes_.forEach(o => { o._yaCambiada = padronCambiados_.has(String(o.nc ?? '').trim()); });
    if (role_ === 'tecnico') condoOrdenes_ = condoOrdenes_.filter(o => !o._yaCambiada);
    ordenes_ = todos
      .filter(o => {
        // Condominios: cientos de medidores en el mismo punto. No se pintan
        // como pines sueltos; tendrán su propia gota y vista (fases 2 y 4).
        if (o.tipoSitio === 'condominio') return false;
        const lat = parseFloat(o.latitud);
        const lng = parseFloat(o.longitud);
        // Validar coordenadas dentro del rango de El Salvador/Centroamérica
        return !isNaN(lat) && !isNaN(lng)
          && lat !== 0 && lng !== 0
          && lat > 12 && lat < 16
          && lng > -92 && lng < -87;
      });

    // Cruce con el padrón de NC ya cambiados: marcar y (para el técnico) esconder.
    ordenes_.forEach(o => { o._yaCambiada = padronCambiados_.has(String(o.nc ?? '').trim()); });
    if (role_ === 'tecnico') {
      ordenes_ = ordenes_.filter(o => !o._yaCambiada);
    }

    plotMarkers();
    centrarEnOrdenes();
    updateStatChip();
    refrescarVistaCondominio();
  });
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
async function procesarCambiadosExcel(file) {
  if (!file) return;
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const matriz = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    if (!matriz.length) { toast('El archivo está vacío', 'error'); return; }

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
      if (nc) ncs.add(nc);
    }
    if (!ncs.size) { toast('No se encontraron NC en el archivo', 'error'); return; }

    // Cuántos son nuevos respecto al padrón actual
    const nuevos = [...ncs].filter(nc => !padronCambiados_.has(nc));
    if (!confirm(`Se encontraron ${ncs.size} NC en el archivo.\n${nuevos.length} son nuevos (no estaban en el padrón).\n\n¿Agregar al padrón de ya cambiados?`)) return;

    toast('Guardando NC cambiados…', 'ok');
    const lista = [...ncs];
    for (let i = 0; i < lista.length; i += 400) {
      const batch = db.batch();
      lista.slice(i, i + 400).forEach(nc => {
        // El id del doc es el NC → evita duplicados automáticamente
        batch.set(db.collection('ami_cambiados').doc(nc), {
          nc, cargadoEn: firebase.firestore.Timestamp.now(), cargadoPor: session_.displayName,
        }, { merge: true });
      });
      await batch.commit();
    }

    // Actualizar el padrón en memoria y re-cruzar
    lista.forEach(nc => padronCambiados_.add(nc));
    ordenes_.forEach(o => { o._yaCambiada = padronCambiados_.has(String(o.nc ?? '').trim()); });
    if (role_ === 'tecnico') ordenes_ = ordenes_.filter(o => !o._yaCambiada);
    plotMarkers();
    updateStatChip();
    toast(`Padrón actualizado: ${nuevos.length} NC nuevos`, 'ok');
  } catch (err) {
    toast('Error al procesar: ' + err.message, 'error');
  } finally {
    const inp = document.getElementById('file-cambiados');
    if (inp) inp.value = '';
  }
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

  // Google Maps Hybrid tiles
  const tileLayer_ = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    maxZoom: 20,
    attribution: '© Google',
    errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', // tile transparente en error
    keepBuffer: 4, // mantener más tiles en buffer
  }).addTo(map_);

  // Si falla un tile, no hacer nada — marcadores y GPS siguen visibles
  tileLayer_.on('tileerror', () => {});

  // Cuando se recupera la señal, recargar tiles sin tocar marcadores
  window.addEventListener('online', () => {
    tileLayer_.redraw();
  });

  // Zoom control en posición correcta
  L.control.zoom({ position: 'bottomright' }).addTo(map_);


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
            background:rgba(10,22,40,.85);border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:1px 6px">${escapeHtml(edif)} · ${hechas}/${arr.length}</div>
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
  const visibles = ordenes_.filter(o => o.estadoCampo !== 'aprobada');

  visibles.forEach(orden => {
    if (!orden.latitud || !orden.longitud) return;
    // Las coordenadas pueden venir como texto (del Excel): con texto,
    // vista.contains() de Leaflet entra en recursión infinita al acercar
    // (zoom 16+, cuando se ponen las etiquetas) y no se dibujaba ningún punto.
    const latlng = [parseFloat(orden.latitud), parseFloat(orden.longitud)];
    if (!isFinite(latlng[0]) || !isFinite(latlng[1])) return;
    const bloqueada = (!orden.estadoCampo || orden.estadoCampo === 'visita') && isBlocked_(orden);
    const yaCambiado  = orden.estadoCampo === 'ya_cambiado';
    const esMalUbicado = orden.estadoCampo === 'mal_ubicado';
    let marker;

    if (yaCambiado || esMalUbicado) {
      const t = cerca ? 20 : 14;
      marker = L.marker(latlng, { zIndexOffset: 500, icon: L.divIcon({ className: '', iconSize: [t, t], iconAnchor: [t / 2, t / 2], html: `
        <div style="width:${t}px;height:${t}px;border-radius:${cerca ? 6 : 4}px;display:flex;align-items:center;justify-content:center;
          background:${yaCambiado ? '#f97316' : '#8b5cf6'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.45);
          font-size:${cerca ? 12 : 9}px;font-weight:800;color:#fff;line-height:1;font-family:'Outfit',sans-serif">${yaCambiado ? '!' : '?'}</div>` }) });
    } else {
      const hecha = orden.estadoCampo === 'hecha';
      const visita = orden.estadoCampo === 'visita';
      const residuo = esResiduoAMI(orden);
      const color = orden._yaCambiada ? '#16a34a'
        : bloqueada ? '#64748b'
        : visita ? '#0f172a'
        : ESTADO_COLORS[orden.estadoCampo] || PAREJA_COLORS[orden.pareja] || PAREJA_COLORS[null];
      marker = L.circleMarker(latlng, {
        renderer: lienzo_,
        bubblingMouseEvents: false,   // que el toque no cierre el panel al abrirlo
        radius: hecha || bloqueada ? Math.max(2, r - 1) : r,
        fillColor: color,
        fillOpacity: hecha ? 0.6 : bloqueada ? 0.8 : 1,
        // Bloqueada: gris pizarra con borde claro fino (antes punteado, que a
        // radio chico se veía como un pentágono).
        color: bloqueada ? (cerca ? '#cbd5e1' : 'rgba(203,213,225,.7)') : residuo ? '#f59e0b' : visita ? '#cbd5e1' : cerca ? '#ffffff' : 'rgba(5,10,20,.55)',
        weight: bloqueada ? (cerca ? 1.5 : 1) : residuo ? (cerca ? 3 : 2) : cerca ? 2 : 1,
        opacity: 1,
      });
    }
    marker._ordenId = orden.id;
    marker.on('click', e => tocarPunto(ordenMasCercana(e, orden.id)));
    marker.addTo(map_);
    markers_.push(marker);

    // Etiqueta con el NC de cerca (solo lo que está en pantalla); se ponen
    // después, sin encimarse (ver etiquetas_mapa.js).
    if (mostrarLabels && orden.nc && !bloqueada && vista.contains(latlng)) {
      etiquetas.push({ latlng, texto: orden.nc, prioridad: orden.estadoCampo ? 1 : 0 });
    }
    if (mostrarLabels && vista.contains(latlng)) puntos.push({ latlng, radio: marker instanceof L.CircleMarker ? r + 2 : 11 });
  });
  if (etiquetas.length) markers_.push(...ponerEtiquetas(map_, etiquetas, puntos, r));

  plotCondominios();

  // Si el mapa pierde layers offline, re-añadir marcadores al recuperarse
  map_.once('layeradd', () => {
    markers_.forEach(m => { if (!map_.hasLayer(m)) m.addTo(map_); });
  });
}

function updateStatChip() {
  const activas  = ordenes_.filter(o => o.estadoCampo !== 'aprobada');
  const total    = activas.length;
  const hechas   = activas.filter(o => o.estadoCampo === 'hecha').length;
  const sinAsig  = activas.filter(o => !o.pareja).length;
  const aprobadas = ordenes_.filter(o => o.estadoCampo === 'aprobada').length;

  const txt = document.getElementById('mapa-stat-txt');
  if (!txt) return;

  if (sinAsig > 0) {
    txt.textContent = `${sinAsig} sin asig · ${total} pend`;
    document.querySelector('.mapa-stat-dot').style.background = '#f59e0b';
  } else if (total === 0) {
    txt.textContent = `${aprobadas} aprob`;
    document.querySelector('.mapa-stat-dot').style.background = '#22c55e';
  } else {
    txt.textContent = `${hechas} hechas · ${total - hechas} pend`;
    document.querySelector('.mapa-stat-dot').style.background = '#22c55e';
  }
}

// ── Panel inferior de detalle ─────────────────────
// Al tocar una gota: si hay varias muy cerca (encimadas), mostrar una lista
// para elegir cuál abrir. Si hay una sola, abrir su detalle directamente.
function tocarPunto(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o || !map_) { verOrden(id); return; }

  // Punto tocado en coordenadas de pantalla (pixeles)
  const ptTocado = map_.latLngToContainerPoint([o.latitud, o.longitud]);
  const RADIO_PX = 22;   // qué tan cerca cuenta como "encimada"

  // Buscar todas las órdenes visibles cuyo pin esté dentro del radio
  const cercanas = ordenes_.filter(x => {
    if (!x.latitud || !x.longitud) return false;
    if (x.estadoCampo === 'aprobada') return false;   // esas no se dibujan
    const p = map_.latLngToContainerPoint([x.latitud, x.longitud]);
    const dist = Math.hypot(p.x - ptTocado.x, p.y - ptTocado.y);
    return dist <= RADIO_PX;
  });

  if (cercanas.length <= 1) { verOrden(id); return; }

  // Varias encimadas: mostrar lista para elegir
  mostrarSelectorEncimadas(cercanas);
}

// Lista de órdenes encimadas en el panel, para elegir cuál abrir.
function mostrarSelectorEncimadas(lista) {
  const panel   = document.getElementById('mapa-panel');
  const content = document.getElementById('mapa-panel-content');
  if (!panel || !content) { verOrden(lista[0].id); return; }

  const estadoTxt = (x) => x._yaCambiada ? 'Ya cambiada'
    : (!x.estadoCampo || x.estadoCampo === 'visita') && isBlocked_(x) ? 'Bloqueada por lectura'
    : x.estadoCampo === 'hecha' ? 'Realizada'
    : x.estadoCampo === 'visita' ? 'Visita'
    : x.estadoCampo === 'ya_cambiado' ? 'Ya cambiado'
    : x.estadoCampo === 'mal_ubicado' ? 'Mal ubicado'
    : 'Pendiente';

  content.innerHTML = `
    <div style="padding:4px 4px 10px">
      <div style="font-size:14px;font-weight:800;margin-bottom:2px;color:#f1f5f9">${lista.length} órdenes aquí</div>
      <div style="font-size:11px;color:#94a3b8;margin-bottom:12px">Están muy juntas. Elige cuál quieres abrir.</div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${lista.map(x => {
          const col = PAREJA_COLORS[x.pareja] || '#6b7280';
          return `
          <button class="ami-encimada-item" data-id="${x.id}"
            style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--glass);cursor:pointer;font-family:inherit">
            <span style="width:10px;height:10px;border-radius:50%;background:${col};flex-shrink:0"></span>
            <div style="flex:1;min-width:0">
              <div style="font-size:13px;font-weight:700;color:#f1f5f9">NC ${escapeHtml(x.nc || '—')}</div>
              <div style="font-size:11px;color:#94a3b8">${x.pareja || 'Sin asignar'} · ${estadoTxt(x)}</div>
            </div>
          </button>`;
        }).join('')}
      </div>
    </div>`;
  panel.classList.add('open');

  content.querySelectorAll('.ami-encimada-item').forEach(btn => {
    btn.onclick = () => verOrden(btn.dataset.id);
  });
}

// Buscar por número de medidor en TODA la campaña AMI (técnico).
// El medidor viene como "1261964-EM-10 (120V)": el número es lo de antes
// del primer guion. Dice si es del técnico, de otra pareja, ya cambiado, o no está.
let todasAmiCache_ = null;
async function buscarPorMedidor(texto) {
  const cont = document.getElementById('resultado-buscar-medidor');
  if (!cont) return;
  const q = String(texto || '').trim();
  if (!q) { cont.innerHTML = ''; return; }

  cont.innerHTML = `<div style="padding:10px;color:#94a3b8;font-size:12px;text-align:center">Buscando…</div>`;

  // Cargar todas las órdenes de AMI una vez (cache en memoria por sesión de mapa)
  try {
    if (!todasAmiCache_) {
      // Sin condominios por ahora: no tienen pin propio al que llevar (fase 2).
      todasAmiCache_ = (await leer('ami_ordenes|*', () => db.collection('ami_ordenes'))).filter(o => o.tipoSitio !== 'condominio');
    }
  } catch (e) {
    cont.innerHTML = `<div style="padding:10px;color:#f87171;font-size:12px">Error al consultar. Intenta de nuevo.</div>`;
    return;
  }

  const numDe = (med) => String(med ?? '').split('-')[0].trim();
  const esAdminMapa = role_ !== 'tecnico';
  // Coincide por número de medidor (antes del guion) o por NC, exacto o por
  // prefijo para permitir escribir de a poco.
  const coincidencias = todasAmiCache_.filter(o => {
    const med = numDe(o.medidor);
    const nc  = String(o.nc ?? '').trim();
    return med === q || nc === q || med.startsWith(q) || nc.startsWith(q);
  }).slice(0, 25);

  if (!coincidencias.length) {
    cont.innerHTML = `<div style="padding:12px;background:var(--glass);border-radius:9px;font-size:12px;color:#94a3b8"><b style="color:#f1f5f9">${q}</b> no coincide con ninguna NC ni medidor cargado en AMI.</div>`;
    return;
  }

  const miPareja = session_.asignacionActual?.destino || null;

  // Vista admin/asistente: cualquier resultado se puede ubicar en el mapa.
  if (esAdminMapa) {
    cont.innerHTML = coincidencias.map(o => {
      const yaCambiada = o._yaCambiada || padronCambiados_.has(String(o.nc ?? '').trim());
      const est = yaCambiada ? 'Ya cambiada'
        : o.estadoCampo === 'aprobada' ? 'Aprobada'
        : o.estadoCampo === 'hecha' ? 'Realizada'
        : o.estadoCampo === 'visita' ? 'Visita'
        : o.estadoCampo === 'mal_ubicado' ? 'Mal ubicada'
        : o.estadoCampo === 'ya_cambiado' ? 'Reportada ya cambiada'
        : 'Pendiente';
      const sinCoords = !o.latitud || !o.longitud;
      return `
        <div style="padding:12px;background:var(--glass);border:1px solid var(--border);border-radius:9px;margin-bottom:8px">
          <div style="font-size:13px;font-weight:800;color:#f1f5f9">NC ${escapeHtml(o.nc || '—')}</div>
          <div style="font-size:11px;color:#94a3b8;margin:2px 0 6px">Medidor ${escapeHtml(o.medidor || '—')} · ${escapeHtml(o.pareja || 'Sin asignar')} · ${est}</div>
          ${sinCoords
            ? `<div style="font-size:11px;color:#fbbf24">Sin coordenadas — no se puede ubicar en el mapa</div>`
            : `<button class="btn-ir-medidor" data-id="${o.id}" style="width:100%;padding:8px;border-radius:9px;border:1px solid rgba(167,139,250,.4);background:rgba(167,139,250,.14);color:#a78bfa;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit">Ver en el mapa</button>`}
        </div>`;
    }).join('');
  } else {
    // Vista técnico: dice si es suyo, de otra pareja, o ya cambiado.
    cont.innerHTML = coincidencias.map(o => {
      const yaCambiada = padronCambiados_.has(String(o.nc ?? '').trim());
      let estado, color, accion = '';
      if (yaCambiada) {
        estado = 'Ya está cambiado'; color = '#16a34a';
      } else if (!o.pareja) {
        estado = 'Sin asignar aún'; color = '#94a3b8';
      } else if (o.pareja === miPareja) {
        estado = 'Es tuyo — lo llevas'; color = '#22c55e';
        accion = `<button class="btn-ir-medidor" data-id="${o.id}" style="margin-top:8px;width:100%;padding:8px;border-radius:9px;border:1px solid rgba(34,197,94,.4);background:rgba(34,197,94,.14);color:#22c55e;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit">Ver en el mapa</button>`;
      } else {
        estado = `Lo lleva ${o.pareja}`; color = '#fbbf24';
      }
      return `
        <div style="padding:12px;background:var(--glass);border:1px solid ${color}55;border-radius:9px;margin-bottom:8px">
          <div style="font-size:13px;font-weight:800;color:#f1f5f9">NC ${escapeHtml(o.nc || '—')}</div>
          <div style="font-size:11px;color:#94a3b8;margin:2px 0 6px">Medidor ${escapeHtml(o.medidor || '—')}</div>
          <div style="font-size:12px;font-weight:700;color:${color}">${estado}</div>
          ${accion}
        </div>`;
    }).join('');
  }

  cont.querySelectorAll('.btn-ir-medidor').forEach(b => {
    b.onclick = () => {
      const o = coincidencias.find(x => x.id === b.dataset.id);
      if (o && o.latitud && o.longitud) {
        document.getElementById('buscar-medidor-box').style.display = 'none';
        map_.setView([o.latitud, o.longitud], 19);
        verOrden(o.id);
      }
    };
  });
}

function verOrden(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  selectedOrden_ = o;

  const isTecnico = role_ === 'tecnico';
  const c = PAREJA_COLORS[o.pareja] || '#6b7280';

  const panel   = document.getElementById('mapa-panel');
  const content = document.getElementById('mapa-panel-content');

  // Bloqueada por lectura (pendiente o visita): el técnico solo ve el
  // candado; la oficina ve la ficha con el aviso, pero no se puede marcar.
  const bloqueada = (!o.estadoCampo || o.estadoCampo === 'visita') && isBlocked_(o);
  const fechasLect = o.fechaLectura && enLectura(o.fechaLectura)
    ? `Lectura el ${escapeHtml(textoFecha(o.fechaLectura))}${o.rutaLectura ? ' (ruta ' + escapeHtml(o.rutaLectura) + ')' : ''}. Se libera el ${escapeHtml(textoFecha(liberaEl(o.fechaLectura)))}.`
    : '';
  if (bloqueada && isTecnico) {
    content.innerHTML = fichaBloqueada({
      titulo: `NC ${o.nc || '—'}`, cliente: o.cliente, direccion: o.direccion,
      fechaLectura: o.fechaLectura, ruta: o.rutaLectura, extra: [['Medidor', o.medidor]],
    });
    panel.classList.add('open');
    return;
  }

  content.innerHTML = `
    <div class="panel-scroll-info">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:11px">
      <div style="flex:1;min-width:0">
        <div style="font-size:17px;font-weight:800;color:#fff;letter-spacing:-.01em">NC ${escapeHtml(o.nc || '—')}</div>
        <div style="font-size:13px;font-weight:500;color:rgba(255,255,255,.85);margin-top:2px">${escapeHtml(o.cliente || '—')}</div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0">
        ${o.pareja ? `<div class="pareja-chip" style="color:${c};border-color:${c}33;background:${c}15">${o.pareja}</div>` : ''}
        ${o._yaCambiada ? `<div class="estado-badge ok" style="background:rgba(22,163,74,.15);border-color:rgba(22,163,74,.4);color:#16a34a">Ya cambiada</div>` : ''}
        ${esResiduoAMI(o) && !bloqueada ? `<div class="estado-badge warn">Arrastrada</div>` : ''}
        ${o.estadoCampo === 'hecha'  ? '<div class="estado-badge ok">Realizada</div>'    : ''}
        ${o.estadoCampo === 'visita' ? '<div class="estado-badge warn">Visita</div>'     : ''}
        ${!o.estadoCampo             ? `<div class="estado-badge muted">${bloqueada ? 'Bloqueada' : 'Pendiente'}</div>` : ''}
      </div>
    </div>
    ${bloqueada ? `
    <div style="display:flex;align-items:flex-start;gap:8px;background:rgba(100,116,139,.16);border:1px solid rgba(148,163,184,.35);border-radius:11px;padding:9px 12px;margin-bottom:11px;font-size:12px;color:#cbd5e1;line-height:1.4">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15" style="flex-shrink:0;margin-top:1px"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
      <span><b>Bloqueada por lectura.</b> ${fechasLect || 'Está en período de lectura.'} El técnico no puede marcarla estos días.</span>
    </div>` : ''}

    <!-- Dirección — legible bajo el sol sin exagerar -->
    ${o.direccion ? `
    <div style="display:flex;align-items:flex-start;gap:8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:11px;padding:10px 12px;margin-bottom:11px">
      <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" style="flex-shrink:0;margin-top:1px"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
      <div style="font-size:13px;font-weight:500;color:rgba(255,255,255,.95);line-height:1.4">${escapeHtml(o.direccion)}</div>
    </div>` : ''}

    <!-- Info técnica -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:14px">
      ${(o.medidor || o.serieActual || o.serie) ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px;grid-column:1 / -1">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">Medidor</div>
        <div style="font-size:15px;font-weight:700;color:#c4b5fd;font-family:monospace">${escapeHtml(o.medidor || o.serieActual || o.serie)}</div>
      </div>` : ''}
      ${o.nc ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">NC</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.nc)}</div>
      </div>` : ''}
      ${(o.ds || o.dsct) ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">DS</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.ds || o.dsct)}</div>
      </div>` : ''}
      ${o.motivoVisita ? `<div style="background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3);border-radius:10px;padding:9px 11px;grid-column:1 / -1">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#fbbf24;margin-bottom:3px">Motivo visita</div>
        <div style="font-size:13px;font-weight:500;color:#fff">${escapeHtml(o.motivoVisita)}${o.observacionVisita ? ' — ' + escapeHtml(o.observacionVisita) : ''}</div>
      </div>` : ''}
    </div>

    ${(o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') ? (() => {
      const fmt = (ts) => { const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null); return d ? d.toLocaleString('es-SV', {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}) : ''; };
      const pareja = Array.isArray(o.parejaDelDia) && o.parejaDelDia.length ? o.parejaDelDia.join(', ') : (o.pareja || '');
      return `
      <div style="margin-top:12px;padding:10px 12px;background:rgba(34,197,94,.08);border:1px solid rgba(34,197,94,.25);border-radius:10px">
        <div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:#22c55e;margin-bottom:6px">Trazabilidad</div>
        ${o.hechaPor ? `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;margin-bottom:3px"><span style="color:#94a3b8">Marcó</span><span style="color:#e2e8f0;text-align:right">${escapeHtml(o.hechaPor)}</span></div>` : ''}
        ${pareja ? `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;margin-bottom:3px"><span style="color:#94a3b8">Cuadrilla</span><span style="color:#e2e8f0;text-align:right">${pareja}</span></div>` : ''}
        ${o.fechaHecha ? `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;margin-bottom:3px"><span style="color:#94a3b8">Cuándo</span><span style="color:#e2e8f0;text-align:right">${fmt(o.fechaHecha)}</span></div>` : ''}
        ${o.estadoCampo === 'aprobada' && o.aprobadoPor ? `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;margin-bottom:3px"><span style="color:#94a3b8">Confirmó</span><span style="color:#22c55e;text-align:right">${escapeHtml(o.aprobadoPor)}${o.fechaAprobacion ? ' · ' + fmt(o.fechaAprobacion) : ''}</span></div>` : ''}
      </div>`;
    })() : ''}

    ${o.telefono ? `
    <div class="panel-orden-tel">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13">
        <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 014.17 9.82a19.79 19.79 0 01-3.07-8.59A2 2 0 013.08 1h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L7.09 8.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z"/>
      </svg>
      <a href="tel:${escapeHtml(o.telefono)}">${escapeHtml(o.telefono)}</a>
    </div>` : ''}
    </div><!-- fin panel-scroll-info -->

    <div class="panel-orden-actions panel-actions-fixed">
      ${isTecnico && (!o.estadoCampo || o.estadoCampo === 'visita') ? `
        <button class="btn-action am" onclick="window.__mapa.marcarHecha('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          Realizada
        </button>` : ''}
      <button class="btn-action outline" onclick="window.__mapa.abrirGoogleMaps(${o.latitud},${o.longitud})">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>
        Navegar
      </button>
      ${!isTecnico ? `
        <button class="btn-action am" onclick="window.__mapa.asignarIndividual('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>
          Asignar pareja
        </button>` : ''}
      ${!isTecnico && o.estadoCampo === 'hecha' ? `
        <button class="btn-action" style="background:rgba(34,197,94,.15);border:1px solid rgba(34,197,94,.4);color:#22c55e" onclick="window.__mapa.confirmarOrden('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="20 6 9 17 4 12"/></svg>
          Confirmar
        </button>` : ''}
      ${!isTecnico && puedeDevolverse(o) ? `
        <button class="btn-action" style="background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.35);color:#fbbf24" onclick="window.__mapa.devolverOrden('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 00-4-4H4"/></svg>
          Devolver
        </button>` : ''}
      ${!isTecnico ? `
        <button class="icon-btn" title="Eliminar orden" style="color:#f87171;border-color:rgba(239,68,68,.3)" onclick="window.__mapa.eliminarOrden('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
        </button>` : ''}
      ${isTecnico && !o.estadoCampo ? `
        <button class="icon-btn" title="Registrar visita" onclick="window.__mapa.marcarVisita('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        </button>` : ''}
      ${isTecnico && (!o.estadoCampo || o.estadoCampo === 'visita') ? `
        <button class="icon-btn" title="Ya estaba cambiado" style="color:#fb923c;border-color:rgba(249,115,22,.3)" onclick="window.__mapa.abrirYaCambiado('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        </button>
        <button class="icon-btn" title="Pedir ayuda" style="color:#fbbf24;border-color:rgba(251,191,36,.3)" onclick="window.__mapa.abrirPedirAyuda('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        </button>` : ''}
    </div>
  `;

  panel.classList.add('open');
}

// Confirmar (aprobar) una orden hecha — solo admin/asistente.
// Admin: devolver a pendiente una orden marcada por error (realizada o visita)
async function devolverOrden(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  if (await devolverAPendiente(o, session_)) {
    closePanel();
    plotMarkers();
    updateStatChip();
  }
}

async function confirmarOrden(id) {
  const o = ordenes_.find(x => x.id === id);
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
  document.getElementById('mapa-panel')?.classList.remove('open');
  selectedOrden_ = null;
}

// Eliminar una orden — solo admin/asistente, con confirmación (evita miss-clicks).
async function eliminarOrden(id) {
  const o = ordenes_.find(x => x.id === id) || (todasAmiCache_ || []).find(x => x.id === id);
  const ref = `NC ${o?.nc || '—'}${o?.medidor ? ' · medidor ' + o.medidor : ''}`;
  if (!confirm(`¿Eliminar esta orden?\n\n${ref}\n\nSe borra de forma permanente y desaparece del mapa. Esta acción no se puede deshacer.`)) return;
  try {
    await db.collection('ami_ordenes').doc(id).delete();
    ordenes_ = ordenes_.filter(x => x.id !== id);
    if (todasAmiCache_) todasAmiCache_ = todasAmiCache_.filter(x => x.id !== id);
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
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  if (bloqueadaParaTecnico(o)) return;
  closePanel();           // limpia panel pero también pone selectedOrden_ = null
  selectedOrden_ = o;     // restaurar después de closePanel
  openSheet('sheet-realizada');
}

// En AMI no se registra si se actualizó en DELSUR (no lo hacen): marcar
// realizada solo pide confirmar, para evitar toques por error.
async function confirmarRealizada() {
  if (!selectedOrden_) return;
  const id = selectedOrden_.id;
  closeSheet('sheet-realizada');
  selectedOrden_ = null;

  // Obtener pareja del día (misma pareja Y misma área, para no mezclar
  // gente de otras campañas que use el mismo nombre de pareja).
  let parejaDelDia = [session_.displayName];
  try {
    const destino = session_.asignacionActual?.destino;
    const area = session_.asignacionActual?.area;
    if (destino && area) {
      const snap = await db.collection('users')
        .where('asignacionActual.destino', '==', destino)
        .where('asignacionActual.area', '==', area)
        .where('active', '==', true).get();
      parejaDelDia = snap.docs.map(d => d.data().displayName);
    }
  } catch { /* sin conexión */ }

  try {
    const now = firebase.firestore.Timestamp.now();
    await guardarConEspera(db.collection('ami_ordenes').doc(id).update({
      estadoCampo:       'hecha',
      fechaHecha:        now,
      hechaPor:          session_.displayName,
      parejaDelDia,
    }));
    const o = ordenes_.find(x => x.id === id);
    if (o) { o.estadoCampo = 'hecha'; o.parejaDelDia = parejaDelDia; }
    plotMarkers();
    updateStatChip();
    window.dispatchEvent(new CustomEvent('ami:updated'));
    toast('Orden realizada', 'ok');
  } catch (err) {
    console.error('[mapa] Error marcando hecha:', err);
    toast('Error al guardar', 'error');
  }
}

function marcarVisita(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  if (bloqueadaParaTecnico(o)) return;
  closePanel();           // limpia panel pero también pone selectedOrden_ = null
  selectedOrden_ = o;     // restaurar después de closePanel

  document.querySelectorAll('#visita-motivo-row .select-chip').forEach(c => c.classList.remove('active'));
  document.getElementById('visita-obs').value = '';
  document.getElementById('visita-error').style.display = 'none';

  openSheet('sheet-visita');
}

async function confirmarVisita() {
  if (!selectedOrden_) return;

  const motivo = getSelectedChip('visita-motivo-row');
  const obs    = document.getElementById('visita-obs').value.trim();
  const errEl  = document.getElementById('visita-error');

  if (!motivo) {
    errEl.textContent = 'Selecciona un motivo de visita.';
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

    const o = ordenes_.find(x => x.id === id);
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
  selectedOrden_ = ordenes_.find(x => x.id === id) || selectedOrden_;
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
    const o = ordenes_.find(x => x.id === selectedOrden_.id);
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
  selectedOrden_ = ordenes_.find(x => x.id === id) || selectedOrden_;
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
    const orden = ordenes_.find(x => x.id === o.id);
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
        + '<div style="margin-top:2px;background:rgba(10,22,40,.85);padding:1px 6px;border-radius:6px;font-size:10px;font-weight:700;color:white;white-space:nowrap">NC ' + c.nc + '</div>'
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
  const colorEtiqueta = esCentro ? 'var(--cm-light)' : '#fbbf24';

  content.innerHTML = `
    <div class="panel-orden-header">
      <div style="flex:1;min-width:0">
        <div class="panel-orden-wo">NC ${escapeHtml(c.nc)}</div>
        <div class="panel-orden-cliente">${escapeHtml(c.nombre || '—')}</div>
        <div class="panel-orden-dir">${escapeHtml(c.direccion || '')}</div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0">
        <div class="pareja-chip" style="color:${colorEtiqueta};border-color:${colorEtiqueta}33;background:${colorEtiqueta}15">${etiqueta}</div>
      </div>
    </div>
    <div class="panel-detail-grid">
      ${c.aparato ? `<div class="panel-detail-item"><div class="panel-detail-key">Medidor</div><div class="panel-detail-val" style="font-family:monospace;font-weight:700;color:var(--cm-light)">${c.aparato}</div></div>` : ''}
      ${c.marca ? `<div class="panel-detail-item"><div class="panel-detail-key">Marca</div><div class="panel-detail-val">${escapeHtml(c.marca)}</div></div>` : ''}
    </div>
    <div class="panel-orden-actions">
      <button class="btn-action outline" onclick="window.__mapa.abrirGoogleMaps(${c.lat},${c.lng})">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>
        Navegar
      </button>
    </div>
  `;
  panel.classList.add('open');
}

function mostrarBotonLimpiarContiguos() {
  if (document.getElementById('btn-limpiar-contiguos')) return;
  const btn = document.createElement('button');
  btn.id = 'btn-limpiar-contiguos';
  btn.style.cssText = 'position:absolute;top:74px;right:12px;z-index:850;width:40px;height:40px;border-radius:50%;border:1px solid rgba(239,68,68,.4);background:rgba(13,31,53,.92);color:#f87171;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 10px rgba(0,0,0,.4);backdrop-filter:blur(8px)';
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
  const o = ordenes_.find(x => x.id === id);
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
    const o = ordenes_.find(x => x.id === id);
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
  toast('Toca para agregar puntos · Cierra el polígono con el botón o doble toque', 'ok', 5000);

  let btnCerrar = document.getElementById('btn-cerrar-poligono');
  if (!btnCerrar) {
    btnCerrar = document.createElement('button');
    btnCerrar.id = 'btn-cerrar-poligono';
    btnCerrar.textContent = 'Cerrar polígono';
    btnCerrar.style.cssText = 'position:fixed;bottom:100px;left:50%;transform:translateX(-50%);z-index:500;background:#a78bfa;color:#0d1117;border:none;border-radius:20px;padding:10px 24px;font-size:13px;font-weight:700;font-family:Outfit,sans-serif;cursor:pointer;display:none;box-shadow:0 4px 20px rgba(0,0,0,.4)';
    document.body.appendChild(btnCerrar);
    btnCerrar.addEventListener('click', cerrarPoligono);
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
  if (btnCerrar) btnCerrar.style.display = puntos_.length >= 3 ? '' : 'none';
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

  const btnCerrar = document.getElementById('btn-cerrar-poligono');
  if (btnCerrar) btnCerrar.style.display = 'none';

  if (poliPreview_) { map_.removeLayer(poliPreview_); poliPreview_ = null; }

  zonaPoligono_ = L.polygon(puntos_, {
    color: '#a78bfa', weight: 2, fillOpacity: 0.12
  }).addTo(map_);
  zonaActual_ = zonaPoligono_;

  const dentro = ordenes_.filter(o =>
    esAsignableZona(o) &&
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
  const btn = document.getElementById('btn-cerrar-poligono');
  if (btn) btn.style.display = 'none';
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
    esAsignableZona(o) &&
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
  const btn = document.getElementById('btn-cerrar-poligono');
  if (btn) btn.remove();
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
          <button class="btn-action" style="width:100%;margin-top:12px;height:44px;background:rgba(45,212,191,.12);border:1px solid rgba(45,212,191,.35);color:var(--cm-light)" onclick="window.__mapa.buscarContiguos()">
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
          <div class="select-row flex-wrap" id="visita-motivo-row" style="margin-bottom:16px">
            <div class="select-chip" data-val="Medidor interno">Medidor interno</div>
            <div class="select-chip" data-val="Medidor sobre techo">Medidor sobre techo</div>
            <div class="select-chip" data-val="Panal de abejas cerca">Panal de abejas</div>
            <div class="select-chip" data-val="Cliente ausente">Cliente ausente</div>
          </div>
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
        <div class="sheet-title">¿Marcar como realizada?</div>
        <div class="sheet-body">
          <p style="font-size:13px;color:var(--text-3);margin-bottom:20px;line-height:1.6">
            Confirma que el medidor de esta orden ya quedó cambiado.
          </p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="btn-action am" id="btn-confirmar-realizada">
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
