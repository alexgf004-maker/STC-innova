/**
 * js/views/mapa.js
 * Mapa de campo — Leaflet + Google Maps Hybrid.
 * Exporta: init(container, session)
 *
 * Roles:
 *   tecnico  → solo su pareja, panel inferior al tocar marcador
 *   admin/asistente → todas las parejas, asignación por zona
 */

import { db } from '../firebase.js';
import { leerPadron } from '../padrones.js';
import { suscribir, leer } from '../vivo.js';
import { toast, escapeHtml, guardarConEspera } from '../ui.js';
import { ponerEtiquetas } from './etiquetas_mapa.js';
import { fichaBloqueada } from './ficha_bloqueada.js';
import { avisoOrdenDuplicada } from './orden_duplicada.js';
import { etiquetaOrden, textoEspecial, iconoEspecial, esTelegestionado, iconoTelegestionado } from '../especiales.js';
import { xlsxListo } from '../libs.js';

const PAREJA_COLORS = {
  'Pareja 1': '#2dd4bf',
  'Pareja 2': '#f472b6',
  'Pareja 3': '#a78bfa',
  'Pareja 4': '#fbbf24',
  null:       '#6b7280',
};

const ESTADO_COLORS = {
  'hecha':        '#22c55e',
  'aprobada':     '#22c55e',
  'visita':       '#111827',
  'ya_cambiado':  '#f97316',
  'urgente':      '#ef4444',
  'mal_ubicado':  '#8b5cf6',
  null:           null,
};

let map_ = null;
let calendario_ = []; // lecturas cargadas desde Firestore

// Entrada del calendario de lecturas que bloquea hoy esta orden (o null):
// { fecha: 'AAAA-MM-DD', mru }. Se bloquea ±2 días alrededor de la lectura.
function lecturaQueBloquea_(orden) {
  if (!orden.unidadLectura || !calendario_.length) return null;
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  for (const cal of calendario_) {
    if (!orden.unidadLectura.startsWith(cal.mru)) continue;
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
    if (Math.abs((fecha - hoy) / (1000*60*60*24)) <= 2) {
      const clave = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
      return { fecha: clave, mru: cal.mru };
    }
  }
  return null;
}
const isBlocked_ = orden => !!lecturaQueBloquea_(orden);
let markers_ = [];
let markersContiguos_ = [];   // marcadores temporales de contiguos
let contiguosData_ = null;     // caché del JSON de contiguos
let contiguosIndex_ = null;    // índice NC -> posición
let contiguosLoading_ = false;
let drawnItems_ = null;
let drawControl_ = null;
let session_, role_, pareja_;
let ordenes_ = [];
let urgentesVistas_ = new Set();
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
      @keyframes pulso-urgente {
        0%   { transform:scale(1);   opacity:.7; }
        100% { transform:scale(2.5); opacity:0;  }
      }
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
        <div class="mapa-stat-chip" id="mapa-stat">
          <div class="mapa-stat-dot"></div>
          <span id="mapa-stat-txt">Cargando…</span>
        </div>
        ${!isTecnico ? `
        <button class="mapa-btn" id="btn-asignar-zona" title="Asignar zona a pareja">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/>
          </svg>
          Asignar zona
        </button>
        <button class="mapa-btn" id="btn-marcar-azul" title="Marcar puntos con Excel" style="background:rgba(13,22,38,.92);border:1px solid rgba(130,165,225,.2);color:#60a5fa;box-shadow:0 10px 24px -12px rgba(0,0,0,.8)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          Marcar
        </button>
        <input type="file" id="file-marcar-azul" accept=".xlsx,.xls" style="display:none"/>` : ''}
        <button class="mapa-btn-icon" id="btn-mi-ubicacion" title="Mi ubicación">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
            <circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
          </svg>
        </button>
        <button class="mapa-btn-icon" id="btn-buscar-orden" title="Buscar orden o medidor" style="border-color:rgba(45,212,191,.4);color:var(--cm-light)">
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

      <!-- Buscador por WO, NC o serie de medidor (oculto hasta tocar la lupa) -->
      <div id="buscar-orden-box" style="display:none;position:absolute;top:64px;left:12px;right:12px;z-index:1000;background:rgba(13,22,38,.97);border:1px solid rgba(130,165,225,.2);border-radius:12px;padding:10px">
        <div style="display:flex;gap:8px;align-items:center">
          <input id="input-buscar-orden" type="text" inputmode="numeric" placeholder="WO, NC o serie de medidor"
            style="flex:1;padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--glass);color:#f1f5f9;font-size:13px;font-family:inherit;outline:none"/>
          <button id="btn-cerrar-buscar-orden" style="padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--glass);color:#94a3b8;font-size:12px;cursor:pointer;font-family:inherit">Cerrar</button>
        </div>
        <div id="resultado-buscar-orden" style="margin-top:8px"></div>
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
          border:none;
          background:var(--marca);
          color:#fff;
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
      <div class="mapa-leyenda plegada" id="mapa-leyenda" onclick="this.classList.toggle('plegada')">
        <div class="leyenda-tit"><span>Leyenda</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="12" height="12"><polyline points="18 15 12 9 6 15"/></svg></div>
        ${isTecnico ? '' : Object.entries(PAREJA_COLORS)
          .filter(([k]) => k !== 'null')
          .map(([p, c]) => `
            <div class="leyenda-item">
              <div class="leyenda-dot" style="background:${c}"></div>
              <span>${p}</span>
            </div>
          `).join('')}
        <div class="leyenda-item">
          <div class="leyenda-dot" style="background:#22c55e"></div>
          <span>Realizada</span>
        </div>
        <div class="leyenda-item">
          <div class="leyenda-dot" style="background:#111827;border:1.5px solid #4b5563"></div>
          <span>Visita</span>
        </div>
        <div class="leyenda-item">
          <div class="leyenda-dot" style="background:#f97316;border-radius:4px"></div>
          <span>Ya cambiado</span>
        </div>
        <div class="leyenda-item">
          <div class="leyenda-dot" style="background:#ef4444"></div>
          <span>Urgente</span>
        </div>
        <div class="leyenda-item">
          <div class="leyenda-dot" style="background:#8b5cf6;border-radius:4px"></div>
          <span>Mal ubicado</span>
        </div>
        <div class="leyenda-item">
          <div class="mk-lock leyenda-lock"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg></div>
          <span>Bloqueada por lectura</span>
        </div>
        <div id="leyenda-esp"></div>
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


  // Buscador por WO, NC o serie de medidor (técnico y admin)
  document.getElementById('btn-buscar-orden')?.addEventListener('click', () => {
    const box = document.getElementById('buscar-orden-box');
    if (!box) return;
    const visible = box.style.display !== 'none';
    box.style.display = visible ? 'none' : 'block';
    if (!visible) document.getElementById('input-buscar-orden')?.focus();
  });
  document.getElementById('btn-cerrar-buscar-orden')?.addEventListener('click', () => {
    const box = document.getElementById('buscar-orden-box');
    if (box) box.style.display = 'none';
  });
  {
    const inpOrd = document.getElementById('input-buscar-orden');
    if (inpOrd) {
      let tm = null;
      inpOrd.oninput = () => { clearTimeout(tm); const v = inpOrd.value; tm = setTimeout(() => buscarOrden(v), 350); };
    }
  }

  // Eventos del mapa-wrapper
  document.getElementById('btn-asignar-zona')?.addEventListener('click', activarModoZona);
  const fileAzul = document.getElementById('file-marcar-azul');
  document.getElementById('btn-marcar-azul')?.addEventListener('click', () => abrirMenuMarcarAzul(fileAzul));
  if (fileAzul) fileAzul.onchange = (e) => procesarMarcarAzul(e.target.files[0]);
  document.getElementById('btn-mi-ubicacion')?.addEventListener('click', () => {
    if (geoMarker_) {
      map_.setView(geoMarker_.getLatLng(), 17);
    } else {
      toast('Obteniendo ubicación…', 'ok');
    }
  });
  // Cerrar panel al tocar fuera
  document.getElementById('mapa-panel')?.addEventListener('click', e => {
    if (e.target === document.getElementById('mapa-panel')) closePanel();
  });

  // Eventos de sheets (ahora ya existen en el DOM)
  document.getElementById('btn-confirmar-zona')?.addEventListener('click', confirmarZona);
  document.getElementById('btn-cancelar-zona')?.addEventListener('click', cancelarZona);
  document.getElementById('btn-confirmar-visita')?.addEventListener('click', confirmarVisita);
  // (El botón de "Sí, realizada" usa onclick en su HTML; antes además tenía
  //  addEventListener y guardaba la orden dos veces.)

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

  window.__mapa = { verOrden, marcarHecha, marcarVisita, abrirGoogleMaps, confirmarRealizada, confirmarVisita, asignarIndividual, confirmarIndividual, confirmarZona, cancelarZona, abrirYaCambiado, abrirPedirAyuda, abrirGenerarOrden, buscarContiguos, limpiarContiguos, eliminarOrden };

  // onSnapshot ya maneja actualizaciones en tiempo real
  // Este listener es fallback para cambios desde cambios.js
  window.addEventListener('cambios:updated', () => {
    // onSnapshot se encarga automáticamente
  });
}

// ── Listener en tiempo real ───────────────────────
let unsubscribe_ = null; // para cancelar el listener al salir del módulo

function suscribirOrdenes() {
  // Cancelar listener anterior si existe
  if (unsubscribe_) { unsubscribe_(); unsubscribe_ = null; }

  // Listener compartido con el panel de Cambios y el inicio (js/vivo.js):
  // entrar y salir del mapa ya no vuelve a leer la colección completa.
  const tec = role_ === 'tecnico' && pareja_;
  unsubscribe_ = suscribir(tec ? `cambios_ordenes|${pareja_}` : 'cambios_ordenes|*',
    () => tec ? db.collection('cambios_ordenes').where('pareja', '==', pareja_) : db.collection('cambios_ordenes'),
    (lista, _cambios, err) => {
    if (err) { console.error('[mapa] Error en listener:', err); return; }
    ordenes_ = lista
      .filter(o => {
        const lat = parseFloat(o.latitud);
        const lng = parseFloat(o.longitud);
        // Validar coordenadas dentro del rango de El Salvador/Centroamérica
        return !isNaN(lat) && !isNaN(lng)
          && lat !== 0 && lng !== 0
          && lat > 12 && lat < 16
          && lng > -92 && lng < -87;
      });

    plotMarkers();
    updateStatChip();
  });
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

  // Notificar urgentes nuevas al técnico (solo una vez por sesión por orden)
  if (role_ === 'tecnico') {
    const urgentes = ordenes_.filter(o => o.urgente && !o.estadoCampo && o.pareja === pareja_);
    const nuevas   = urgentes.filter(o => !urgentesVistas_.has(o.id));
    if (nuevas.length) {
      nuevas.forEach(o => urgentesVistas_.add(o.id));
      setTimeout(() => mostrarAlertaUrgente(nuevas), 800);
    }
  }

  // Ajustar bounds si hay órdenes con coordenadas válidas
  if (markers_.length > 0) {
    try {
      const group = L.featureGroup(markers_);
      const bounds = group.getBounds();
      if (bounds.isValid()) {
        map_.fitBounds(bounds.pad(0.1));
      }
    } catch(e) {
      console.warn('[mapa] fitBounds error:', e);
    }
  }

  // Actualizar stat chip
  updateStatChip();

  // Geolocalización — mostrar posición actual
  iniciarGeolocalizacion();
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
// Los puntos normales se dibujan en canvas (L.circleMarker): son cientos y
// así el mapa va fluido. Su tamaño depende del zoom: de lejos son puntitos
// sin borde blanco (antes eran círculos grandes que se amontonaban en una
// mancha); de cerca crecen y llevan borde. Solo los pocos especiales
// (urgente, ya cambiado, mal ubicado) usan ícono HTML.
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
  if (!map_) return;   // el primer onSnapshot puede llegar antes de crear el mapa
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
  const visibles = ordenes_.filter(o => o.estadoCampo !== 'aprobada' && pasaFiltroEsp(o));
  pintarFiltroEsp();

  visibles.forEach(orden => {
    if (!orden.latitud || !orden.longitud) return;

    const bloqueada    = !orden.estadoCampo && isBlocked_(orden);
    const marcadoAzul  = orden.marcadoAzul && !orden.estadoCampo;
    const yaCambiado   = orden.estadoCampo === 'ya_cambiado';
    const esMalUbicado = orden.estadoCampo === 'mal_ubicado';
    const esUrgente    = orden.urgente && !orden.estadoCampo && !esMalUbicado;
    const tele         = esTelegestionado(orden);
    // Las coordenadas pueden venir como texto (del Excel): con texto,
    // vista.contains() de Leaflet entra en recursión infinita al acercar
    // (zoom 16+, cuando se ponen las etiquetas) y no se dibujaba ningún punto.
    const latlng = [parseFloat(orden.latitud), parseFloat(orden.longitud)];
    if (!isFinite(latlng[0]) || !isFinite(latlng[1])) return;
    let marker;

    if (bloqueada) {
      // Bloqueada por lectura: CANDADO (antes era un punto gris que no se distinguía)
      const t = cerca ? 22 : 15;
      const html = `<div class="mk-lock${cerca ? ' cerca' : ''}${orden.especial ? ' esp' : tele ? ' tele' : ''}${orden.urgente ? ' urg' : ''}" style="width:${t}px;height:${t}px">`
        + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg></div>`;
      marker = L.marker(latlng, { icon: L.divIcon({ className: '', html, iconSize: [t, t], iconAnchor: [t / 2, t / 2] }), zIndexOffset: -200 });
    } else if (orden.especial && !esUrgente && !yaCambiado && !esMalUbicado) {
      const hecha = orden.estadoCampo === 'hecha', visita = orden.estadoCampo === 'visita';
      const color = bloqueada ? '#64748b' : marcadoAzul ? '#3b82f6' : visita ? '#111827'
        : ESTADO_COLORS[orden.estadoCampo] || PAREJA_COLORS[orden.pareja] || PAREJA_COLORS[null];
      const ic = iconoEspecial({ color, voltaje: orden.voltaje, cerca, tenue: hecha || bloqueada, oscuro: visita || bloqueada || marcadoAzul || !orden.pareja });
      marker = L.marker(latlng, { icon: L.divIcon({ className: '', html: ic.html, iconSize: [ic.t, ic.t], iconAnchor: [ic.t / 2, ic.t / 2] }), zIndexOffset: hecha ? 100 : 400 });
    } else if (tele && !esUrgente && !yaCambiado && !esMalUbicado) {
      // Telegestionados: hexágono con "T" (mismos colores que los demás)
      const hecha = orden.estadoCampo === 'hecha', visita = orden.estadoCampo === 'visita';
      const color = marcadoAzul ? '#3b82f6' : visita ? '#111827'
        : ESTADO_COLORS[orden.estadoCampo] || PAREJA_COLORS[orden.pareja] || PAREJA_COLORS[null];
      const ic = iconoTelegestionado({ color, cerca, tenue: hecha, oscuro: visita || marcadoAzul || !orden.pareja });
      marker = L.marker(latlng, { icon: L.divIcon({ className: '', html: ic.html, iconSize: [ic.t, ic.t], iconAnchor: [ic.t / 2, ic.t / 2] }), zIndexOffset: hecha ? 100 : 400 });
    } else if (esUrgente || yaCambiado || esMalUbicado) {
      const t = cerca ? 20 : 14;
      const html = esUrgente ? `
        <div style="position:relative;width:${t}px;height:${t}px">
          <div style="position:absolute;inset:0;background:rgba(239,68,68,.35);border-radius:50%;animation:pulso-urgente 1.5s ease-out infinite"></div>
          <div style="position:absolute;inset:${cerca ? 3 : 2}px;background:#ef4444;border:2px solid #fff;border-radius:50%;box-shadow:0 2px 8px rgba(239,68,68,.6)"></div>
        </div>` : `
        <div style="width:${t}px;height:${t}px;border-radius:${cerca ? 6 : 4}px;display:flex;align-items:center;justify-content:center;
          background:${yaCambiado ? '#f97316' : '#8b5cf6'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.45);
          font-size:${cerca ? 12 : 9}px;font-weight:800;color:#fff;line-height:1;font-family:'Outfit',sans-serif">${yaCambiado ? '!' : '?'}</div>`;
      marker = L.marker(latlng, { icon: L.divIcon({ className: '', html, iconSize: [t, t], iconAnchor: [t / 2, t / 2] }), zIndexOffset: 500 });
    } else {
      const hecha  = orden.estadoCampo === 'hecha';
      const visita = orden.estadoCampo === 'visita';
      const color = bloqueada ? '#64748b'
        : marcadoAzul ? '#3b82f6'
        : visita ? '#0f172a'
        : ESTADO_COLORS[orden.estadoCampo] || PAREJA_COLORS[orden.pareja] || PAREJA_COLORS[null];
      marker = L.circleMarker(latlng, {
        renderer:    lienzo_,
        // Sin esto el toque sigue hasta el mapa, que cierra el panel en el
        // mismo instante en que el punto lo abre (parecía que no respondía).
        bubblingMouseEvents: false,
        radius:      hecha || bloqueada ? Math.max(2, r - 1) : r,
        fillColor:   color,
        fillOpacity: hecha ? 0.6 : bloqueada ? 0.8 : 1,
        // Ubicación aproximada (por dirección): borde amarillo punteado.
        // Bloqueada: gris pizarra con borde claro fino (antes punteado, que a
        // radio chico se veía como un pentágono).
        color:       bloqueada ? (cerca ? '#cbd5e1' : 'rgba(203,213,225,.7)') : orden.ubicacionAprox ? '#fbbf24' : visita ? '#cbd5e1' : cerca ? '#ffffff' : 'rgba(5,10,20,.55)',
        weight:      bloqueada ? (cerca ? 1.5 : 1) : cerca ? 2 : 1,
        opacity:     1,
        dashArray:   !bloqueada && orden.ubicacionAprox && cerca ? '3 3' : null,
      });
    }
    marker._ordenId = orden.id;
    marker.on('click', e => verOrden(ordenMasCercana(e, orden.id)));
    marker.addTo(map_);
    markers_.push(marker);

    // Etiqueta con el WO de cerca (solo lo que está en pantalla); se ponen
    // después, sin encimarse (ver etiquetas_mapa.js).
    const textoEtiq = orden.wo || (orden.especial ? orden.nc : '');
    if (mostrarLabels && textoEtiq && !bloqueada && vista.contains(latlng)) {
      etiquetas.push({ latlng, texto: textoEtiq, prioridad: orden.estadoCampo ? 1 : 0 });
    }
    if (mostrarLabels && vista.contains(latlng)) puntos.push({ latlng, radio: marker instanceof L.CircleMarker ? r + 2 : orden.especial || tele ? 15 : 11 });
  });
  if (etiquetas.length) markers_.push(...ponerEtiquetas(map_, etiquetas, puntos, r));

  // Si el mapa pierde layers offline, re-añadir marcadores al recuperarse
  map_.once('layeradd', () => {
    markers_.forEach(m => { if (!map_.hasLayer(m)) m.addTo(map_); });
  });
}

// Filtro de la ruta especial y los telegestionados, en la leyenda: todas /
// solo especiales / 240 / 120 / telegestionados / solo normales. Solo salen
// los botones de lo que hay en el mapa.
let filtroEsp_ = 'todas';
const FILTROS_ESP = [['todas', 'Todas'], ['esp', 'Solo especiales'], ['240', '240V'], ['120', '120V'], ['tele', 'Telegestionados'], ['normales', 'Solo normales']];
function pasaFiltroEsp(o) {
  if (filtroEsp_ === 'todas') return true;
  if (filtroEsp_ === 'normales') return !o.especial && !esTelegestionado(o);
  if (filtroEsp_ === 'esp') return !!o.especial;
  if (filtroEsp_ === 'tele') return esTelegestionado(o);
  return !!o.especial && String(o.voltaje) === filtroEsp_;
}
function pintarFiltroEsp() {
  const el = document.getElementById('leyenda-esp');
  if (!el) return;
  const activas = ordenes_.filter(o => o.estadoCampo !== 'aprobada');
  const hayEsp = activas.some(o => o.especial), hayTele = activas.some(esTelegestionado);
  const disponibles = FILTROS_ESP.filter(([k]) => k === 'todas' || k === 'normales' || (k === 'tele' ? hayTele : hayEsp));
  if (!disponibles.some(([k]) => k === filtroEsp_)) filtroEsp_ = 'todas';
  if (!hayEsp && !hayTele) { el.innerHTML = ''; return; }
  const clave = `${filtroEsp_}|${hayEsp}|${hayTele}`;
  if (el.dataset.f === clave && el.innerHTML) return;
  el.dataset.f = clave;
  const txtNormales = hayEsp && hayTele ? 'Solo normales' : hayEsp ? 'Sin especiales' : 'Sin telegestionados';
  el.innerHTML = `
    ${hayEsp ? '<div class="leyenda-item"><div class="leyenda-rombo"></div><span>Ruta especial (240 / 120)</span></div>' : ''}
    ${hayTele ? '<div class="leyenda-item"><div class="leyenda-hex"></div><span>Telegestionados</span></div>' : ''}
    <div class="leyenda-esp-f">${disponibles.map(([k, t]) => `<button type="button" data-fesp="${k}" class="${k === filtroEsp_ ? 'on' : ''}">${k === 'normales' ? txtNormales : t}</button>`).join('')}</div>`;
  el.querySelectorAll('[data-fesp]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    filtroEsp_ = b.dataset.fesp;
    plotMarkers();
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
    txt.textContent = `${sinAsig} sin asignar · ${hechas}/${total} pendientes`;
    document.querySelector('.mapa-stat-dot').style.background = '#f59e0b';
  } else if (total === 0) {
    txt.textContent = `${aprobadas} órdenes aprobadas`;
    document.querySelector('.mapa-stat-dot').style.background = '#22c55e';
  } else {
    txt.textContent = `${hechas} realizadas · ${total - hechas} pendientes · ${aprobadas} aprobadas`;
    document.querySelector('.mapa-stat-dot').style.background = '#22c55e';
  }
}

// ── Panel inferior de detalle ─────────────────────
// Referencia del Excel de clientes nuevos (vecino o transformador cercano).
function textoReferencia(ref) {
  const r = String(ref || '').toUpperCase();
  if (r.startsWith('MD')) return `Medidor vecino ${r.slice(2)}`;
  if (r.startsWith('DS') || r.startsWith('CT')) return `Transformador ${r}`;
  if (r.startsWith('NC')) return `NC vecino ${r.slice(2)}`;
  if (/^\d{9}$/.test(r)) return `NC vecino ${r}`;
  return r;
}

function verOrden(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  selectedOrden_ = o;

  const isTecnico = role_ === 'tecnico';
  const c = PAREJA_COLORS[o.pareja] || '#6b7280';

  const panel   = document.getElementById('mapa-panel');
  const content = document.getElementById('mapa-panel-content');

  // Si está bloqueada por lectura, mostrar solo la ficha de bloqueo
  const lect = lecturaQueBloquea_(o);
  if (lect) {
    content.innerHTML = fichaBloqueada({
      titulo: o.wo ? `WO ${o.wo}` : `NC ${o.nc || '—'}`, cliente: o.cliente, direccion: o.direccion,
      fechaLectura: lect.fecha, ruta: o.unidadLectura, etiquetaRuta: 'Unidad de lectura', extra: [['NC', o.wo ? o.nc : '']],
    });
    panel.classList.add('open');
    return;
  }

  content.innerHTML = `
    <div class="panel-scroll-info">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:11px">
      <div style="flex:1;min-width:0">
        <div style="font-size:17px;font-weight:800;color:#fff;letter-spacing:-.01em">${escapeHtml(etiquetaOrden(o))}</div>
        <div style="font-size:13px;font-weight:500;color:rgba(255,255,255,.85);margin-top:2px">${escapeHtml(o.cliente || '—')}</div>
        ${o.especial ? `<div class="mapa-esp-chip"><span class="leyenda-rombo"></span>Ruta especial · ${escapeHtml(o.voltaje ? o.voltaje + 'V' : 'medidor especial')}</div>` : ''}
        ${esTelegestionado(o) ? '<div class="mapa-tele-chip"><span class="leyenda-hex"></span>Telegestionado</div>' : ''}
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0">
        ${o.pareja ? `<div class="pareja-chip" style="color:${c};border-color:${c}33;background:${c}15">${o.pareja}</div>` : ''}
        ${o.estadoCampo === 'hecha'  ? '<div class="estado-badge ok">Realizada</div>'    : ''}
        ${o.estadoCampo === 'visita' ? '<div class="estado-badge warn">Visita</div>'     : ''}
        ${!o.estadoCampo             ? '<div class="estado-badge muted">Pendiente</div>' : ''}
      </div>
    </div>

    <!-- Dirección — legible bajo el sol -->
    ${o.direccion ? `
    <div style="display:flex;align-items:flex-start;gap:8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:11px;padding:10px 12px;margin-bottom:11px">
      <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" style="flex-shrink:0;margin-top:1px"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
      <div style="font-size:13px;font-weight:500;color:rgba(255,255,255,.95);line-height:1.4">${escapeHtml(o.direccion)}</div>
    </div>` : ''}
    ${o.ubicacionAprox ? `
    <div style="display:flex;align-items:flex-start;gap:8px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.35);border-radius:11px;padding:9px 12px;margin-bottom:11px;font-size:12px;color:#fde68a;line-height:1.4">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15" style="flex-shrink:0;margin-top:1px"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      <span><b>Ubicación aproximada</b>: sacada de la dirección. Puede estar lejos de la casa; guíate por la dirección${o.referencia ? ' y la referencia' : ''}.</span>
    </div>` : ''}

    <!-- Info técnica -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:14px">
      ${(o.serieActual || o.serie) ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px;grid-column:1 / -1">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">Serie medidor</div>
        <div style="font-size:15px;font-weight:700;color:var(--cm-light);font-family:monospace">${escapeHtml(o.serieActual || o.serie)}</div>
      </div>` : ''}
      ${o.nc ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">NC</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.nc)}</div>
      </div>` : ''}
      ${o.marca ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">Marca</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.marca)}</div>
      </div>` : ''}
      ${o.dsct ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">DSCT</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.dsct)}</div>
      </div>` : ''}
      ${o.unidadLectura ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">MRU</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.unidadLectura)}</div>
      </div>` : ''}
      ${o.tarifa ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">Tarifa</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.tarifa)}</div>
      </div>` : ''}
      ${o.woClass ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">Tipo</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(o.woClass)}</div>
      </div>` : ''}
      ${o.referencia ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px;grid-column:1 / -1">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">Referencia</div>
        <div style="font-size:14px;font-weight:700;color:var(--text)">${escapeHtml(textoReferencia(o.referencia))}</div>
      </div>` : ''}
      ${o.concepto ? `<div style="background:var(--glass);border:1px solid var(--border);border-radius:10px;padding:9px 11px;grid-column:1 / -1">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:3px">Concepto</div>
        <div style="font-size:13px;font-weight:600;color:var(--text)">${escapeHtml(o.concepto)}</div>
      </div>` : ''}
      ${o.motivoVisita ? `<div style="background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3);border-radius:10px;padding:9px 11px;grid-column:1 / -1">
        <div style="font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#fbbf24;margin-bottom:3px">Motivo visita</div>
        <div style="font-size:13px;font-weight:600;color:var(--text)">${escapeHtml(o.motivoVisita)}${o.observacionVisita ? ' — ' + escapeHtml(o.observacionVisita) : ''}</div>
      </div>` : ''}
    </div>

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
        <button class="btn-action cm" onclick="window.__mapa.marcarHecha('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          Realizada
        </button>` : ''}
      <button class="btn-action outline" onclick="window.__mapa.abrirGoogleMaps(${o.latitud},${o.longitud})">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>
        Navegar
      </button>
      ${!isTecnico ? `
        <button class="btn-action cm" onclick="window.__mapa.asignarIndividual('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>
          Asignar pareja
        </button>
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

function closePanel() {
  document.getElementById('mapa-panel')?.classList.remove('open');
  selectedOrden_ = null;
}

// Buscar por WO, NC o serie de medidor y ubicar la gota en el mapa.
// Busca sobre ordenes_ (las que están dibujadas, es decir con coordenadas).
function buscarOrden(texto) {
  const cont = document.getElementById('resultado-buscar-orden');
  if (!cont) return;
  const q = String(texto || '').trim();
  if (!q) { cont.innerHTML = ''; return; }

  const numDe = (s) => String(s ?? '').split('-')[0].trim();
  const coincidencias = ordenes_.filter(o => {
    const wo = String(o.wo ?? '').trim();
    const nc = String(o.nc ?? '').trim();
    const serie = numDe(o.serieActual || o.serie);
    return wo === q || nc === q || serie === q || wo.startsWith(q) || nc.startsWith(q) || serie.startsWith(q);
  }).slice(0, 25);

  if (!coincidencias.length) {
    cont.innerHTML = `<div style="padding:12px;background:var(--glass);border-radius:9px;font-size:12px;color:#94a3b8"><b style="color:#f1f5f9">${q}</b> no coincide con ninguna WO, NC ni serie en el mapa.</div>`;
    return;
  }

  const estadoTxt = (o) => o.estadoCampo === 'aprobada' ? 'Aprobada'
    : o.estadoCampo === 'hecha' ? 'Realizada'
    : o.estadoCampo === 'visita' ? 'Visita'
    : o.estadoCampo === 'mal_ubicado' ? 'Mal ubicada'
    : o.estadoCampo === 'ya_cambiado' ? 'Reportada ya cambiada'
    : o.urgente ? 'Urgente'
    : 'Pendiente';

  cont.innerHTML = coincidencias.map(o => `
    <div style="padding:12px;background:var(--glass);border:1px solid var(--border);border-radius:9px;margin-bottom:8px">
      <div style="font-size:13px;font-weight:800;color:#f1f5f9">${escapeHtml(etiquetaOrden(o))}</div>
      <div style="font-size:11px;color:#94a3b8;margin:2px 0 6px">${escapeHtml(o.cliente || '—')} · ${escapeHtml(o.pareja || 'Sin asignar')} · ${estadoTxt(o)}</div>
      <button class="btn-ir-orden" data-id="${o.id}" style="width:100%;padding:8px;border-radius:9px;border:1px solid rgba(45,212,191,.4);background:rgba(45,212,191,.14);color:var(--cm-light);font-size:12px;font-weight:700;cursor:pointer;font-family:inherit">Ver en el mapa</button>
    </div>`).join('');

  cont.querySelectorAll('.btn-ir-orden').forEach(b => {
    b.onclick = () => {
      const o = ordenes_.find(x => x.id === b.dataset.id);
      if (o && o.latitud && o.longitud) {
        document.getElementById('buscar-orden-box').style.display = 'none';
        map_.setView([parseFloat(o.latitud), parseFloat(o.longitud)], 19);
        verOrden(o.id);
      }
    };
  });
}

// Eliminar una orden — solo admin/asistente, con confirmación (evita miss-clicks).
// El onSnapshot re-renderiza ordenes_ y los pines automáticamente.
async function eliminarOrden(id) {
  const o = ordenes_.find(x => x.id === id);
  const ref = `${etiquetaOrden(o)}${o?.cliente ? ' · ' + o.cliente : ''}`;
  if (!confirm(`¿Eliminar esta orden?\n\n${ref}\n\nSe borra de forma permanente y desaparece del mapa. Esta acción no se puede deshacer.`)) return;
  try {
    await db.collection('cambios_ordenes').doc(id).delete();
    closePanel();
    toast('Orden eliminada', 'ok');
    window.dispatchEvent(new CustomEvent('cambios:updated'));
  } catch (err) {
    toast('Error al eliminar: ' + err.message, 'error');
  }
}

// ── Acciones desde mapa ───────────────────────────
function marcarHecha(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  closePanel();           // limpia panel pero también pone selectedOrden_ = null
  selectedOrden_ = o;     // restaurar después de closePanel
  openSheet('sheet-realizada');
}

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
    await guardarConEspera(db.collection('cambios_ordenes').doc(id).update({
      estadoCampo:       'hecha',
      fechaHecha:        now,
      hechaPor:          session_.displayName,
      parejaDelDia,
    }));
    const o = ordenes_.find(x => x.id === id);
    if (o) { o.estadoCampo = 'hecha'; o.parejaDelDia = parejaDelDia; }
    plotMarkers();
    updateStatChip();
    window.dispatchEvent(new CustomEvent('cambios:updated'));
    toast('Orden realizada', 'ok');
  } catch (err) {
    console.error('[mapa] Error marcando hecha:', err);
    toast('Error al guardar', 'error');
  }
}

function marcarVisita(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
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
    await guardarConEspera(db.collection('cambios_ordenes').doc(id).update({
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
    window.dispatchEvent(new CustomEvent('cambios:updated'));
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
function mostrarAlertaUrgente(urgentes) {
  document.getElementById('alerta-urgente')?.remove();
  const div = document.createElement('div');
  div.id = 'alerta-urgente';
  div.style.cssText = 'position:fixed;bottom:90px;left:50%;transform:translateX(-50%);background:#1f1f2e;border:1px solid rgba(239,68,68,.5);border-radius:16px;padding:14px 18px;z-index:1000;max-width:320px;width:calc(100% - 40px);box-shadow:0 4px 24px rgba(239,68,68,.25);font-family:Outfit,sans-serif;cursor:pointer';
  div.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
      <div style="width:8px;height:8px;background:#ef4444;border-radius:50%;flex-shrink:0"></div>
      <div style="font-size:13px;font-weight:700;color:#ef4444">${urgentes.length} orden${urgentes.length > 1 ? 'es urgentes' : ' urgente'}</div>
    </div>
    ${urgentes.map(o => `<div style="font-size:12px;color:#e2e8f0;margin-bottom:2px">· ${escapeHtml(etiquetaOrden(o))} — ${escapeHtml(o.cliente || '—')}</div>`).join('')}
    <div style="font-size:11px;color:#64748b;margin-top:8px">Toca para cerrar</div>
  `;
  div.addEventListener('click', () => div.remove());
  document.body.appendChild(div);
  setTimeout(() => div?.remove(), 8000);
}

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
    await guardarConEspera(db.collection('cambios_ordenes').doc(selectedOrden_.id).update({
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
    + `WO: ${o.wo || '—'}\n`
    + `NC: ${o.nc || '—'}\n`
    + `Cliente: ${o.cliente || '—'}\n`
    + `Dirección: ${o.direccion || '—'}\n`
    + `Serie medidor: ${o.serieActual || o.serie || '—'}\n`
    + `Marca: ${o.marca || '—'}\n`
    + `\nMotivo: ${motivo}`;

  // Si el motivo es punto mal ubicado, marcar en Firestore
  if (motivo.toLowerCase().includes('mal ubicado')) {
    // Actualizar local primero para feedback inmediato
    const orden = ordenes_.find(x => x.id === o.id);
    if (orden) orden.estadoCampo = 'mal_ubicado';
    plotMarkers();

    db.collection('cambios_ordenes').doc(o.id).update({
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
  document.getElementById('mapa-campo-wo').value  = '';
  document.getElementById('mapa-campo-nc').value  = '';
  document.getElementById('mapa-campo-obs').value = '';
  document.getElementById('mapa-campo-error').style.display = 'none';
  openSheet('sheet-campo-mapa');
}

async function guardarOrdenCampoMapa() {
  const wo   = document.getElementById('mapa-campo-wo').value.trim();
  const nc   = document.getElementById('mapa-campo-nc').value.trim();
  const obs  = document.getElementById('mapa-campo-obs').value.trim();
  const errEl = document.getElementById('mapa-campo-error');
  errEl.style.display = 'none';

  if (!wo) {
    errEl.textContent = 'El número WO es obligatorio.';
    errEl.style.display = 'block';
    return;
  }

  setLoading('btn-campo-mapa-lbl', 'Revisando…', true);
  const dup = await avisoOrdenDuplicada('cambios_ordenes', 'wo', wo, 'WO');
  if (dup) {
    setLoading('btn-campo-mapa-lbl', 'Registrar orden', false);
    errEl.textContent = dup;
    errEl.style.display = 'block';
    return;
  }
  setLoading('btn-campo-mapa-lbl', 'Registrando…', true);
  try {
    const data = {
      wo, nc: nc || null, observacion: obs || null,
      pareja: pareja_,
      estadoCampo: 'hecha',
      actualizadaDelsur: false,
      generadaEnCampo: true,
      generadaPor: session_.displayName,
      fechaHecha: firebase.firestore.Timestamp.now(),
      hechaPor: session_.displayName,
    };
    // Sin señal queda guardada en el teléfono y se avisa (antes se quedaba
    // "Registrando…" y el técnico reintentaba)
    const r = await guardarConEspera(db.collection('cambios_ordenes').doc().set(data));
    closeSheet('sheet-campo-mapa');
    if (r === 'ok') toast('Orden registrada', 'ok');
    window.dispatchEvent(new CustomEvent('cambios:updated'));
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
  document.getElementById('sheet-indiv-title').textContent = `Asignar: ${etiquetaOrden(o)}`;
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
    await guardarConEspera(db.collection('cambios_ordenes').doc(id).update({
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
// o aprobadas siguen en los datos (las 'hecha' se dibujan atenuadas, las
// 'aprobada' ni se dibujan) pero NO deben re-asignarse a otra pareja al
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
    btnCerrar.style.cssText = 'position:fixed;bottom:100px;left:50%;transform:translateX(-50%);z-index:500;background:var(--cm-light);color:#0d1117;border:none;border-radius:20px;padding:10px 24px;font-size:13px;font-weight:700;font-family:Outfit,sans-serif;cursor:pointer;display:none;box-shadow:0 4px 20px rgba(0,0,0,.4)';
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
      radius: 5, color: '#2dd4bf', fillColor: '#2dd4bf', fillOpacity: 1, weight: 2
    }).addTo(map_);
  } else {
    poliPreview_ = L.polygon(puntos_, {
      color: '#2dd4bf', weight: 2, fillOpacity: 0.1, dashArray: '6,4'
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
    color: '#2dd4bf', weight: 2, fillOpacity: 0.12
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
      batch.update(db.collection('cambios_ordenes').doc(o.id), { pareja, asignadoEn: ts });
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
  // Al salir del mapa: cortar el listener en vivo y el GPS (antes seguían
  // corriendo en segundo plano y se acumulaba un watchPosition por visita).
  if (unsubscribe_) { unsubscribe_(); unsubscribe_ = null; }
  if (watchId_ != null && navigator.geolocation) { navigator.geolocation.clearWatch(watchId_); watchId_ = null; }
  ['sheet-visita','sheet-realizada','sheet-zona','sheet-ya-cambiado','sheet-pedir-ayuda','sheet-asignar-individual','sheet-campo-mapa','sheet-contiguos'].forEach(id => {
    document.getElementById(id)?.remove();
  });
  document.getElementById('alerta-urgente')?.remove();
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
            <div class="form-label">WO (Work Order) *</div>
            <input class="form-input" id="mapa-campo-wo" type="text" placeholder="Ej: 12345678" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">NC (opcional)</div>
            <input class="form-input" id="mapa-campo-nc" type="text" placeholder="Número de cliente" autocomplete="off"/>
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
            La orden queda como realizada y pasa a confirmación.
          </p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="btn-action cm" id="btn-confirmar-realizada" onclick="window.__mapa.confirmarRealizada()">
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
            <div class="select-chip" data-val="Pareja 1">Pareja 1</div>
            <div class="select-chip" data-val="Pareja 2">Pareja 2</div>
            <div class="select-chip" data-val="Pareja 3">Pareja 3</div>
            <div class="select-chip" data-val="Pareja 4">Pareja 4</div>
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
            <div class="select-chip" data-val="Pareja 1">Pareja 1</div>
            <div class="select-chip" data-val="Pareja 2">Pareja 2</div>
            <div class="select-chip" data-val="Pareja 3">Pareja 3</div>
            <div class="select-chip" data-val="Pareja 4">Pareja 4</div>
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

// ══════════════════════════════════════════════════════════════
//  MARCAR PUNTOS EN AZUL (admin) — "hacer, pero no urgentes"
//  Se sube un Excel con los números de orden (WO). La app cruza
//  contra las órdenes del mapa y las marca en azul. Otra acción
//  limpia todas las marcas. Persistido en cambios_ordenes.marcadoAzul.
// ══════════════════════════════════════════════════════════════

function abrirMenuMarcarAzul(fileInput) {
  const yaMarcadas = ordenes_.filter(o => o.marcadoAzul).length;

  let modal = document.getElementById('marcar-azul-modal');
  if (modal) modal.remove();
  modal = document.createElement('div');
  modal.id = 'marcar-azul-modal';
  modal.style.cssText = 'position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:20px';
  modal.innerHTML = `
    <div style="background:#0d1117;border:1px solid var(--border);border-radius:16px;padding:20px;max-width:360px;width:100%">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <div style="width:12px;height:12px;border-radius:50%;background:#3b82f6"></div>
        <div style="font-size:16px;font-weight:800">Marcar puntos en azul</div>
      </div>
      <div style="font-size:12px;color:var(--text-4);line-height:1.5;margin-bottom:16px">
        Sube un Excel con los números de orden (WO) a marcar. Se pintarán de azul para todos.${yaMarcadas ? ` Ahora hay <b style="color:#60a5fa">${yaMarcadas}</b> marcadas.` : ''}
      </div>
      <button id="maz-subir" class="btn-primary full" style="margin-bottom:8px">Subir Excel y marcar</button>
      ${yaMarcadas ? `<button id="maz-limpiar" style="width:100%;padding:12px;border-radius:10px;border:1px solid rgba(239,68,68,.3);background:rgba(239,68,68,.08);color:#f87171;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:8px">Quitar todas las marcas (${yaMarcadas})</button>` : ''}
      <button id="maz-cerrar" style="width:100%;padding:11px;border-radius:10px;border:1px solid var(--border);background:transparent;color:var(--text-4);font-size:12px;font-weight:600;cursor:pointer;font-family:inherit">Cerrar</button>
    </div>`;
  document.body.appendChild(modal);

  modal.querySelector('#maz-cerrar').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
  modal.querySelector('#maz-subir').onclick = () => { modal.remove(); fileInput.click(); };
  const btnLimpiar = modal.querySelector('#maz-limpiar');
  if (btnLimpiar) btnLimpiar.onclick = () => { modal.remove(); limpiarMarcasAzul(); };
}

async function procesarMarcarAzul(file) {
  if (!file) return;
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    if (!rows.length) { toast('El archivo está vacío', 'error'); return; }

    // Detectar la columna de WO (flexible) o tomar la primera
    const claves = Object.keys(rows[0]);
    const normal = s => String(s ?? '').toLowerCase().replace(/[\s._-]/g, '');
    let colWO = claves.find(k => ['wo','orden','numeroorden','norden','ot','numero','no'].includes(normal(k)));
    if (!colWO) colWO = claves[0];

    // Set de WO a marcar (como texto, sin espacios)
    const objetivo = new Set();
    rows.forEach(r => {
      const v = String(r[colWO] ?? '').trim();
      if (v) objetivo.add(v);
    });
    if (!objetivo.size) { toast('No encontré números de orden en el archivo', 'error'); return; }

    // Cruzar con las órdenes cargadas
    const aMarcar = ordenes_.filter(o => objetivo.has(String(o.wo ?? '').trim()) && !o.marcadoAzul);
    const noEncontradas = objetivo.size - ordenes_.filter(o => objetivo.has(String(o.wo ?? '').trim())).length;

    if (!aMarcar.length) {
      toast(`Ninguna orden nueva para marcar${noEncontradas ? ` · ${noEncontradas} WO no están en el mapa` : ''}`, 'warn');
      return;
    }

    toast('Marcando…', 'ok');
    let batch = db.batch(), count = 0; const commits = [];
    for (const o of aMarcar) {
      batch.update(db.collection('cambios_ordenes').doc(o.id), { marcadoAzul: true });
      o.marcadoAzul = true;
      if (++count === 499) { commits.push(batch.commit()); batch = db.batch(); count = 0; }
    }
    if (count > 0) commits.push(batch.commit());
    await Promise.all(commits);

    plotMarkers();
    toast(`${aMarcar.length} marcadas en azul${noEncontradas ? ` · ${noEncontradas} no estaban en el mapa` : ''}`, 'ok');
  } catch (err) {
    toast('Error al procesar: ' + err.message, 'error');
  } finally {
    const inp = document.getElementById('file-marcar-azul');
    if (inp) inp.value = '';
  }
}

async function limpiarMarcasAzul() {
  const marcadas = ordenes_.filter(o => o.marcadoAzul);
  if (!marcadas.length) { toast('No hay marcas que quitar', 'warn'); return; }
  try {
    toast('Quitando marcas…', 'ok');
    let batch = db.batch(), count = 0; const commits = [];
    for (const o of marcadas) {
      batch.update(db.collection('cambios_ordenes').doc(o.id), { marcadoAzul: false });
      o.marcadoAzul = false;
      if (++count === 499) { commits.push(batch.commit()); batch = db.batch(); count = 0; }
    }
    if (count > 0) commits.push(batch.commit());
    await Promise.all(commits);

    plotMarkers();
    toast(`${marcadas.length} marcas quitadas`, 'ok');
  } catch (err) {
    toast('Error al limpiar: ' + err.message, 'error');
  }
}
