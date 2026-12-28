/**
 * js/views/mapa.js
 * Mapa de campo — Leaflet + Google Maps Hybrid.
 * Exporta: init(container, session)
 *
 * Roles:
 *   tecnico  → solo su pareja, panel inferior al tocar marcador
 *   admin/asistente → todas las parejas, asignación por zona
 */

import { lecturaQueBloquea } from '../lectura.js';
import { crearCapaBase, selectorCapa } from '../capa_mapa.js';
import { engancharHoja, mostrarPunto, PISTA } from '../hoja_mapa.js';
import { crearBarra, senalar, simbolo } from '../barra_mapa.js';
import { cabeza, placa, lugar, lista, accesos, aviso, estado, telefono, metros, icono } from '../ficha_mapa.js';
import { db } from '../firebase.js';
import { leerPadron } from '../padrones.js';
import { suscribir, leer } from '../vivo.js';
import { toast, escapeHtml, guardarConEspera } from '../ui.js';
import { ponerEtiquetas } from './etiquetas_mapa.js';
import { fichaBloqueada } from './ficha_bloqueada.js';
import { avisoOrdenDuplicada } from './orden_duplicada.js';
import { etiquetaOrden, textoEspecial, iconoEspecial, esTelegestionado, iconoTelegestionado } from '../especiales.js';
import { xlsxListo } from '../libs.js';
import { mostrarListo } from '../listo.js';
import { parejaDeHoy, pedirPareja } from '../pareja_dia.js';
import { HECHA, puntoHecho } from '../punto_hecho.js';
import { pintarMotivos, anotarUso } from '../motivos.js';
import { metas, cargarMetas } from '../metas.js';

const PAREJA_COLORS = {
  'Pareja 1': '#2dd4bf',
  'Pareja 2': '#f472b6',
  'Pareja 3': '#a78bfa',
  'Pareja 4': '#fbbf24',
  null:       '#6b7280',
};

const ESTADO_COLORS = {
  'hecha':        HECHA,
  'aprobada':     HECHA,
  'visita':       '#111827',
  'ya_cambiado':  '#f97316',
  'urgente':      '#ef4444',
  'mal_ubicado':  '#8b5cf6',
  null:           null,
};

let map_ = null;
let calendario_ = []; // lecturas cargadas desde Firestore

const lecturaQueBloquea_ = orden => lecturaQueBloquea(orden, calendario_);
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
let barra_ = null;             // Buscar | Filtrar | Urgentes (js/barra_mapa.js)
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
  barra_ = null;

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
        <div class="bm-res" id="mapa-stat"><b>Cargando…</b></div>
        ${!isTecnico ? `
        <button class="bm-acc" id="btn-asignar-zona" title="Asignar zona a pareja" aria-label="Asignar zona">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><polygon points="12 2 22 9 18 21 6 21 2 9 12 2"/></svg><span>Asignar zona</span>
        </button>
        <button class="bm-acc" id="btn-marcar-azul" title="Marcar puntos con Excel" aria-label="Marcar con Excel">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>Marcar</span>
        </button>
        <input type="file" id="file-marcar-azul" accept=".xlsx,.xls" style="display:none"/>` : ''}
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
  const fileAzul = document.getElementById('file-marcar-azul');
  document.getElementById('btn-marcar-azul')?.addEventListener('click', () => abrirMenuMarcarAzul(fileAzul));
  if (fileAzul) fileAzul.onchange = (e) => procesarMarcarAzul(e.target.files[0]);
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
  // (El botón de "Sí, realizada" usa onclick en su HTML; antes además tenía
  //  addEventListener y guardaba la orden dos veces.)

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

  // Capa base: calle (sigue el modo, como el diseño) o satélite; selector "Mapa | Satélite" sobre el zoom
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
  const o = ordenes_.find(x => x.id === id), centro = o && puntoDe(o);
  if (!centro || !map_) return;
  const p = map_.latLngToContainerPoint(centro), radio = map_.getZoom() >= 13 ? 18 : 10;
  const solo = barra_?.enUrgentes() && barra_.esUrgenteVista(id);   // viendo urgentes, lo demás está atenuado
  const ids = new Set(markers_.filter(m => m._ordenId && map_.latLngToContainerPoint(m.getLatLng()).distanceTo(p) <= radio
    && (!solo || barra_.esUrgenteVista(m._ordenId))).map(m => m._ordenId));
  if (ids.size <= 1) { verOrden(id); return; }
  const lugar1 = x => (x.estadoCampo === 'hecha' ? 1 : 0);   // lo que falta por hacer, primero
  elegirOrden(ordenes_.filter(x => ids.has(x.id)).sort((a, b) => lugar1(a) - lugar1(b)));
}

function elegirOrden(varias) {
  selectedOrden_ = null;
  const panel = document.getElementById('mapa-panel'), content = document.getElementById('mapa-panel-content');
  const est = x => ESTADO_TXT[x.estadoCampo] || (isBlocked_(x) ? 'Bloqueada por lectura' : x.urgente ? 'Urgente' : 'Pendiente');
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
  // Viendo las urgentes: esas a la vista (aunque el filtro las esconda) y lo demás tenue
  const enUrg = !!barra_?.enUrgentes(), foco = barra_?.urgente();
  const visibles = ordenes_.filter(o => o.estadoCampo !== 'aprobada' && (pasaFiltro(o) || (enUrg && barra_.esUrgenteVista(o.id))))
    .sort((a, b) => (a.estadoCampo === 'hecha' ? 0 : 1) - (b.estadoCampo === 'hecha' ? 0 : 1));   // lo pendiente queda encima de lo ya realizado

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
      const ic = iconoEspecial({ color, voltaje: orden.voltaje, cerca, hecha, tenue: bloqueada, oscuro: visita || bloqueada || marcadoAzul || !orden.pareja });
      marker = L.marker(latlng, { icon: L.divIcon({ className: '', html: ic.html, iconSize: [ic.t, ic.t], iconAnchor: [ic.t / 2, ic.t / 2] }), zIndexOffset: hecha ? 100 : 400 });
    } else if (tele && !esUrgente && !yaCambiado && !esMalUbicado) {
      // Telegestionados: hexágono con "T" (mismos colores que los demás)
      const hecha = orden.estadoCampo === 'hecha', visita = orden.estadoCampo === 'visita';
      const color = marcadoAzul ? '#3b82f6' : visita ? '#111827'
        : ESTADO_COLORS[orden.estadoCampo] || PAREJA_COLORS[orden.pareja] || PAREJA_COLORS[null];
      const ic = iconoTelegestionado({ color, cerca, hecha, oscuro: visita || marcadoAzul || !orden.pareja });
      marker = L.marker(latlng, { icon: L.divIcon({ className: '', html: ic.html, iconSize: [ic.t, ic.t], iconAnchor: [ic.t / 2, ic.t / 2] }), zIndexOffset: hecha ? 100 : 400 });
    } else if (esUrgente || yaCambiado || esMalUbicado) {
      const t = enUrg && foco === orden.id ? 32 : cerca ? 20 : 14;
      const html = esUrgente ? `
        <div style="position:relative;width:${t}px;height:${t}px">
          <div style="position:absolute;inset:0;background:rgba(239,68,68,.35);border-radius:50%;animation:pulso-urgente 1.5s ease-out infinite"></div>
          <div style="position:absolute;inset:${cerca ? 3 : 2}px;background:#ef4444;border:2px solid #fff;border-radius:50%;box-shadow:0 2px 8px rgba(239,68,68,.6)"></div>
        </div>` : `
        <div style="width:${t}px;height:${t}px;border-radius:${cerca ? 6 : 4}px;display:flex;align-items:center;justify-content:center;
          background:${yaCambiado ? '#f97316' : '#8b5cf6'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.45);
          font-size:${cerca ? 12 : 9}px;font-weight:800;color:#fff;line-height:1;font-family:'Outfit',sans-serif">${yaCambiado ? '!' : '?'}</div>`;
      marker = L.marker(latlng, { icon: L.divIcon({ className: '', html, iconSize: [t, t], iconAnchor: [t / 2, t / 2] }), zIndexOffset: enUrg && foco === orden.id ? 900 : 500 });
    } else {
      const hecha  = orden.estadoCampo === 'hecha';
      const visita = orden.estadoCampo === 'visita';
      const color = bloqueada ? '#64748b'
        : marcadoAzul ? '#3b82f6'
        : visita ? '#0f172a'
        : ESTADO_COLORS[orden.estadoCampo] || PAREJA_COLORS[orden.pareja] || PAREJA_COLORS[null];
      // Realizada: verde lleno con palomita (de lejos, solo el verde). Antes era un
      // verde transparente que se confundía con el turquesa de Pareja 1.
      marker = (hecha && cerca ? puntoHecho : L.circleMarker)(latlng, {
        renderer:    lienzo_,
        // Sin esto el toque sigue hasta el mapa, que cierra el panel en el
        // mismo instante en que el punto lo abre (parecía que no respondía).
        bubblingMouseEvents: false,
        radius:      bloqueada ? Math.max(2, r - 1) : hecha && cerca ? r + 1 : r,
        fillColor:   color,
        fillOpacity: bloqueada ? 0.8 : 1,
        // Ubicación aproximada (por dirección): borde amarillo punteado.
        // Bloqueada: gris pizarra con borde claro fino (antes punteado, que a
        // radio chico se veía como un pentágono).
        color:       bloqueada ? (cerca ? '#cbd5e1' : 'rgba(203,213,225,.7)') : orden.ubicacionAprox ? '#fbbf24' : visita ? '#cbd5e1' : cerca ? '#ffffff' : 'rgba(5,10,20,.55)',
        weight:      bloqueada ? (cerca ? 1.5 : 1) : cerca ? 2 : 1,
        opacity:     1,
        dashArray:   !bloqueada && orden.ubicacionAprox && cerca ? '3 3' : null,
      });
    }
    const tenue = enUrg && !barra_.esUrgenteVista(orden.id);
    if (tenue && marker.setStyle) marker.setStyle({ opacity: .2, fillOpacity: .22 });
    marker._ordenId = orden.id;
    marker.on('click', e => tocarPunto(ordenMasCercana(e, orden.id)));
    marker.addTo(map_);
    if (tenue && marker.setOpacity) marker.setOpacity(.25);
    markers_.push(marker);
    if (tenue) return;

    // Etiqueta con el WO de cerca (solo lo que está en pantalla); se ponen
    // después, sin encimarse (ver etiquetas_mapa.js).
    const textoEtiq = orden.wo || (orden.especial ? orden.nc : '');
    if (mostrarLabels && textoEtiq && !bloqueada && vista.contains(latlng)) {
      etiquetas.push({ latlng, texto: textoEtiq, prioridad: orden.estadoCampo ? 1 : 0 });
    }
    if (mostrarLabels && vista.contains(latlng)) puntos.push({ latlng, hecha: orden.estadoCampo === 'hecha', radio: marker instanceof L.CircleMarker ? r + 2 : orden.especial || tele ? 15 : 11 });
  });
  if (etiquetas.length) markers_.push(...ponerEtiquetas(map_, etiquetas, puntos, r));
  if (puntos.length > 1) ponerCuantas(puntos);

  // Si el mapa pierde layers offline, re-añadir marcadores al recuperarse
  map_.once('layeradd', () => {
    markers_.forEach(m => { if (!map_.hasLayer(m)) m.addTo(map_); });
  });
}

// ── Barra: buscar, filtrar (que también es la leyenda) y urgentes ──
const pasaFiltro = o => !barra_ || barra_.pasa(o);
const puntoDe = o => { const p = [parseFloat(o.latitud), parseFloat(o.longitud)]; return isFinite(p[0]) && isFinite(p[1]) ? p : null; };
const numSerie = o => String(o.serieActual || o.serie || '').split('-')[0].trim();
const ESTADO_TXT = { aprobada: 'Aprobada', hecha: 'Realizada', visita: 'Visita', mal_ubicado: 'Mal ubicada', ya_cambiado: 'Ya cambiado' };

function tipoDe(o) {
  if (o.estadoCampo) return o.estadoCampo === 'aprobada' ? 'hecha' : o.estadoCampo;
  const b = isBlocked_(o);
  if (o.urgente) return b ? ['urgente', 'bloqueada'] : 'urgente';
  return b ? 'bloqueada' : o.marcadoAzul ? 'azul' : 'pendiente';
}
function claseDe(o) {
  const c = o.especial ? [o.voltaje ? 'v' + o.voltaje : 'esp'] : [];
  if (esTelegestionado(o)) c.push('tele');
  return c.length ? c : 'normal';
}
function simboloDe(o) {
  const t = [].concat(tipoDe(o))[0];
  return { c: { urgente: '#ef4444', bloqueada: '#334155', azul: '#3b82f6', visita: '#0f172a', hecha: HECHA, ya_cambiado: '#f97316', mal_ubicado: '#8b5cf6' }[t] || PAREJA_COLORS[o.pareja] || PAREJA_COLORS[null],
    t: t === 'bloqueada' ? 'candado' : t === 'hecha' ? 'hecha' : t === 'ya_cambiado' || t === 'mal_ubicado' ? 'signo' : '', s: t === 'ya_cambiado' ? '!' : '?' };
}
function gruposFiltro() {
  const tec = role_ === 'tecnico';
  const volt = [...new Set(ordenes_.filter(o => o.especial && o.voltaje).map(o => String(o.voltaje)))].sort();
  const parejas = [...new Set([...Object.keys(PAREJA_COLORS).filter(p => p !== 'null'), ...ordenes_.map(o => o.pareja).filter(Boolean)])];
  return [
    { clave: 'tipo', titulo: 'Órdenes', items: [
      { k: 'pendiente', texto: 'Pendientes', simbolo: tec ? { c: PAREJA_COLORS[pareja_] || PAREJA_COLORS[null] } : { c: 'conic-gradient(#2dd4bf 0 25%,#f472b6 0 50%,#a78bfa 0 75%,#fbbf24 0)' } },
      { k: 'urgente', texto: 'Urgentes', simbolo: { c: '#ef4444' } },
      { k: 'azul', texto: 'Marcadas', simbolo: { c: '#3b82f6' } },
      { k: 'visita', texto: 'Visita', simbolo: { c: '#0f172a' } },
      { k: 'hecha', texto: 'Realizadas', simbolo: { c: HECHA, t: 'hecha' } },
      { k: 'ya_cambiado', texto: 'Ya cambiado', simbolo: { c: '#f97316', t: 'signo', s: '!' } },
      { k: 'mal_ubicado', texto: 'Mal ubicado', simbolo: { c: '#8b5cf6', t: 'signo', s: '?' } },
      { k: 'bloqueada', texto: 'Bloqueadas', simbolo: { c: '#334155', t: 'candado' } },
    ] },
    ...(tec ? [] : [{ clave: 'pareja', titulo: 'Parejas', items: [
      ...parejas.map(p => ({ k: p, texto: p, simbolo: { c: PAREJA_COLORS[p] || PAREJA_COLORS[null] } })),
      { k: 'sin', texto: 'Sin asignar', simbolo: { c: PAREJA_COLORS[null] } },
    ] }]),
    { clave: 'clase', titulo: 'Medidor', items: [
      { k: 'normal', texto: 'Normales', simbolo: { c: '#64748b' } },
      ...volt.map(v => ({ k: 'v' + v, texto: v + ' V', simbolo: { c: '#475569', t: 'rombo' } })),
      { k: 'esp', texto: 'Especiales', simbolo: { c: '#475569', t: 'rombo' } },
      { k: 'tele', texto: 'Telegestión', simbolo: { t: 'hex' } },
    ] },
  ];
}

// Por WO, NC o serie de medidor: primero la que coincide completa, luego la que empieza igual
function hallarOrden(q) {
  const sal = [];
  ordenes_.forEach(o => {
    const wo = String(o.wo ?? '').trim(), nc = String(o.nc ?? '').trim(), serie = numSerie(o);
    const v = [wo, nc, serie].find(x => x.includes(q));
    if (v === undefined) return;
    sal.push({
      id: o.id, simbolo: simboloDe(o), punto: puntoDe(o),
      titulo: v === wo ? `WO ${wo}` : v === nc ? `NC ${nc}` : `Medidor ${serie}`,
      sub: [o.cliente, role_ === 'tecnico' ? '' : o.pareja || 'Sin asignar', ESTADO_TXT[o.estadoCampo] || (isBlocked_(o) ? 'Bloqueada por lectura' : o.urgente ? 'Urgente' : 'Pendiente')].filter(Boolean).join(' · '),
      hecha: ['aprobada', 'hecha', 'ya_cambiado'].includes(o.estadoCampo),
      peso: v === q ? 0 : v.startsWith(q) ? 1 : 2,
    });
  });
  return sal;
}

function armarBarra(zoom, capas) {
  barra_ = crearBarra(document.getElementById('mapa-wrapper'), {
    map: () => map_, zoom, controles: [capas], chip: document.getElementById('mapa-stat'),
    pos: () => { const p = geoMarker_?.getLatLng(); return p ? [p.lat, p.lng] : null; },
    gps: () => { if (geoMarker_) map_.setView(geoMarker_.getLatLng(), 17); else toast('Obteniendo ubicación…', 'ok'); },
    nueva: role_ === 'tecnico' ? abrirGenerarOrden : null,
    resumen: () => {
      const act = ordenes_.filter(o => o.estadoCampo !== 'aprobada');
      const hechas = act.filter(o => o.estadoCampo === 'hecha').length, sin = role_ === 'tecnico' ? 0 : act.filter(o => !o.pareja).length;
      const pend = act.length - hechas;
      return [pend ? `${pend} pendiente${pend !== 1 ? 's' : ''}` : 'Sin pendientes',
        sin ? `${sin} sin asignar` : hechas ? `${hechas} realizada${hechas !== 1 ? 's' : ''}` : ''];
    },
    buscar: { pista: 'WO, NC o medidor', teclado: 'numeric', hallar: hallarOrden, abrir: id => {
      const o = ordenes_.find(x => x.id === id), p = o && puntoDe(o);
      if (!p) return;
      if (!pasaFiltro(o)) { barra_.limpiar(); plotMarkers(); }
      map_.setView(p, 19);
      senalar(map_, p);
      verOrden(id);
    } },
    filtro: { que: ['orden', 'órdenes'], datos: () => ordenes_.filter(o => o.estadoCampo !== 'aprobada'), grupos: gruposFiltro, punto: puntoDe,
      valor: (o, g) => (g === 'tipo' ? tipoDe(o) : g === 'clase' ? claseDe(o) : o.pareja || 'sin') },
    urgentes: { uno: 'urgente', varios: 'urgentes', titulo: 'Urgentes', ver: verOrden,
      lista: () => ordenes_.filter(o => o.urgente && !o.estadoCampo).map(o => {
        const b = isBlocked_(o);
        return { id: o.id, punto: puntoDe(o), titulo: o.cliente || etiquetaOrden(o), etiqueta: b ? 'Urgente · bloqueada por lectura' : 'Urgente', alFinal: b,
          lineas: [[etiquetaOrden(o), role_ === 'tecnico' ? '' : o.pareja || 'Sin asignar'].filter(Boolean).join(' · '), o.direccion] };
      }) },
    repintar: plotMarkers, cerrarFicha: closePanel,
  });
}

const updateStatChip = () => barra_?.refrescar();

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
    panel.classList.remove('mp-desl', 'mp-abierta');
    panel.classList.add('open');
    return;
  }

  // Diseño "Placa del medidor" (js/ficha_mapa.js): corta con lo necesario para
  // llegar, comparar el medidor y cerrar; al deslizar, el resto de los datos.
  let dist = '';
  try {
    if (geoMarker_ && o.latitud && o.longitud) dist = metros(map_.distance(geoMarker_.getLatLng(), [parseFloat(o.latitud), parseFloat(o.longitud)]));
  } catch (e) { dist = ''; }
  const est = o.estadoCampo === 'hecha' ? estado('Realizada', 'ok')
    : o.estadoCampo === 'aprobada' ? estado('Confirmada', 'ok')
    : o.estadoCampo === 'visita' ? estado('Visita', 'warn')
    : 'Pendiente';
  const puedeCerrar = isTecnico && (!o.estadoCampo || o.estadoCampo === 'visita');
  const etiqueta = etiquetaOrden(o);
  const ref = o.referencia ? textoReferencia(o.referencia) : '';

  content.innerHTML = `
    ${cabeza({ titulo: o.cliente || etiqueta, sub: [
      o.cliente ? etiqueta : '',
      o.nc && !etiqueta.includes(String(o.nc)) ? `NC ${o.nc}` : '',
      est,
      !isTecnico ? (o.pareja ? { html: `<em class="fm-par" style="--c:${c}">${escapeHtml(o.pareja)}</em>` } : estado('Sin asignar', 'warn')) : '',
    ] })}
    <div class="panel-scroll-info">
    <div class="hoja-corta" data-clave="${escapeHtml(o.id)}">
      ${placa({ numero: o.serieActual || o.serie, detalle: [o.marca, o.tarifa ? `Tarifa ${o.tarifa}` : ''] })}
      ${o.especial || esTelegestionado(o) ? `<div class="mp-tags">
        ${o.especial ? `<div class="mapa-esp-chip"><span class="leyenda-rombo"></span>Ruta especial · ${escapeHtml(o.voltaje ? o.voltaje + 'V' : 'medidor especial')}</div>` : ''}
        ${esTelegestionado(o) ? '<div class="mapa-tele-chip"><span class="leyenda-hex"></span>Telegestionado</div>' : ''}
      </div>` : ''}
      ${lugar({ direccion: o.direccion, detalle: [dist, ref], lat: o.latitud, lng: o.longitud })}
    </div><!-- fin hoja-corta -->
    <div class="hoja-mas">
      ${o.ubicacionAprox ? aviso(`<b>Ubicación aproximada</b>: sacada de la dirección. Puede estar lejos de la casa; guíate por la dirección${o.referencia ? ' y la referencia' : ''}.`) : ''}
      ${o.motivoVisita ? aviso(`<b>Motivo de visita</b>: ${escapeHtml(o.motivoVisita)}${o.observacionVisita ? ' — ' + escapeHtml(o.observacionVisita) : ''}`, 'warn') : ''}
      ${lista([
        ref.length > 60 ? ['Referencia', ref] : null,
        ['Concepto', o.concepto], ['MRU', o.unidadLectura], ['DSCT', o.dsct], ['Tipo', o.woClass],
        ['Teléfono', telefono(o.telefono)],
      ])}
      ${accesos(puedeCerrar ? [
        !o.estadoCampo && { icono: 'reloj', texto: 'Registrar visita', clic: `window.__mapa.marcarVisita('${o.id}')` },
        { icono: 'cambio', texto: 'Ya estaba cambiado', tono: 'ambar', clic: `window.__mapa.abrirYaCambiado('${o.id}')` },
        { icono: 'ayuda', texto: 'Pedir ayuda', tono: 'rojo', clic: `window.__mapa.abrirPedirAyuda('${o.id}')` },
      ] : [])}
    </div>
    </div><!-- fin panel-scroll-info -->

    <div class="hoja-pie">
      ${puedeCerrar ? `<button class="fm-btn marca" onclick="window.__mapa.marcarHecha('${o.id}')">${icono('check', 18, 2.8)}Realizada</button>` : ''}
      ${!isTecnico ? `<div class="fm-fila">
        <button class="fm-btn marca" onclick="window.__mapa.asignarIndividual('${o.id}')">${icono('persona')}${o.pareja ? 'Cambiar pareja' : 'Asignar pareja'}</button>
        <button class="fm-btn rojo solo" title="Eliminar orden" aria-label="Eliminar orden" onclick="window.__mapa.eliminarOrden('${o.id}')">${icono('basura')}</button>
      </div>` : ''}
      ${PISTA}
    </div>
  `;
  panel.classList.add('mp-desl');
  panel.classList.add('open');
  if (o.latitud && o.longitud) mostrarPunto(map_, [parseFloat(o.latitud), parseFloat(o.longitud)], panel);
}

function closePanel() {
  document.getElementById('mapa-panel')?.classList.remove('open', 'mp-abierta');
  selectedOrden_ = null;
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
  pedirPareja(session_);
  openSheet('sheet-realizada');
}

async function confirmarRealizada() {
  if (!selectedOrden_) return;
  const id = selectedOrden_.id;
  closeSheet('sheet-realizada');
  selectedOrden_ = null;

  // Quiénes andan hoy en la pareja; no detiene el guardado aunque no haya señal
  const parejaDelDia = await parejaDeHoy(session_);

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
    if (role_ === 'tecnico') pantallaListo(o); else toast('Orden realizada', 'ok');
  } catch (err) {
    console.error('[mapa] Error marcando hecha:', err);
    toast('Error al guardar', 'error');
  }
}

// "¡Listo!" tras marcar realizada: avance de la meta de hoy y la siguiente
// orden pendiente más cercana (a la ubicación del técnico o, si no hay GPS,
// a la orden recién cerrada).
async function pantallaListo(hecha) {
  try { await cargarMetas(); } catch (e) { /* usa la meta por defecto */ }
  const hoy = new Date().toDateString();
  const fecha = ts => ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
  const hechasHoy = ordenes_.filter(x => (x.estadoCampo === 'hecha' || x.estadoCampo === 'aprobada') && fecha(x.fechaHecha)?.toDateString() === hoy).length;
  const desde = geoMarker_ ? geoMarker_.getLatLng() : (hecha ? L.latLng(parseFloat(hecha.latitud), parseFloat(hecha.longitud)) : null);
  let sig = null, mejor = Infinity;
  ordenes_.forEach(x => {
    if (x.estadoCampo || (hecha && x.id === hecha.id) || lecturaQueBloquea_(x)) return;
    const d = desde ? map_.distance(desde, [parseFloat(x.latitud), parseFloat(x.longitud)]) : 0;
    const peso = (x.urgente ? -1e7 : 0) + (isFinite(d) ? d : 1e9);
    if (peso < mejor) { mejor = peso; sig = x; }
  });
  let dist = '';
  if (sig && geoMarker_) {
    const m = map_.distance(geoMarker_.getLatLng(), [parseFloat(sig.latitud), parseFloat(sig.longitud)]);
    if (isFinite(m)) dist = m < 995 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
  }
  mostrarListo({
    sub: hecha ? `${etiquetaOrden(hecha)} quedó realizada` : 'Orden realizada',
    hechasHoy, meta: Number(metas().cambios) || 0,
    siguiente: sig ? { titulo: etiquetaOrden(sig), cliente: sig.cliente || '', dist } : null,
    onSiguiente: sig ? () => { try { map_.setView([parseFloat(sig.latitud), parseFloat(sig.longitud)], 17); } catch (e) {} verOrden(sig.id); } : null,
  });
}

function marcarVisita(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  closePanel();           // limpia panel pero también pone selectedOrden_ = null
  selectedOrden_ = o;     // restaurar después de closePanel

  document.getElementById('visita-obs').value = '';
  document.getElementById('visita-error').style.display = 'none';
  // Motivos de la oficina (js/motivos.js): los que más usa este técnico primero
  motivoElegido_ = () => null;
  pintarMotivos(document.getElementById('visita-motivo-row'), 'CAMBIOS', {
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
    await guardarConEspera(db.collection('cambios_ordenes').doc(id).update({
      estadoCampo:       'visita',
      fechaVisita:       now,
      visitadoPor:       session_.displayName,
      motivoVisita:      motivo,
      observacionVisita: obs || null,
    }));
    anotarUso('CAMBIOS', motivo);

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
      radius: 5, color: '#2dd4bf', fillColor: '#2dd4bf', fillOpacity: 1, weight: 2
    }).addTo(map_);
  } else {
    poliPreview_ = L.polygon(puntos_, {
      color: '#2dd4bf', weight: 2, fillOpacity: 0.1, dashArray: '6,4'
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
    color: '#2dd4bf', weight: 2, fillOpacity: 0.12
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
  barra_ = null;
  document.getElementById('btn-limpiar-contiguos')?.remove();
  markersContiguos_ = [];
  document.getElementById('mapa-zona-ctrl')?.remove();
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
    <div style="background:var(--sheet-bg);border:1px solid var(--border);border-radius:16px;padding:20px;max-width:360px;width:100%">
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
