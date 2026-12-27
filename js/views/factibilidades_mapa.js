/**
 * js/views/factibilidades_mapa.js
 * Mapa de Factibilidades: Leaflet + Google Maps Hybrid.
 * Base tomada de ami_mapa.js, sin lo que no aplica a esta área (parejas,
 * residuos ni padrón de ya cambiados). La oficina asigna por zona: dibuja un
 * polígono y las órdenes abiertas dentro se asignan a un técnico.
 * Exporta: init(container, session), cleanup()
 *
 * Roles:
 *   tecnico         -> solo sus órdenes abiertas
 *   admin/asistente -> todas las órdenes abiertas
 */

import { crearCapaBase, selectorCapa } from '../capa_mapa.js';
import { engancharHoja, mostrarPunto, PISTA } from '../hoja_mapa.js';
import { db } from '../firebase.js';
import { tecnicosActivos } from '../vivo.js';
import { suscribirAbiertas, suscribirConfig, META_DEFECTO, AREA, aplicarModoAtrasadas } from '../factibilidades_comun.js';
import { semaforoOrden, SEMAFORO, aFecha, vencimiento, textoVence } from '../dias_habiles.js';
import { escapeHtml } from '../ui.js';
import { ponerEtiquetas } from './etiquetas_mapa.js';
import { abrirResultado, corregirUbicacion, abrirReasignar, puedeActuar, cerrarHojas } from './factibilidades_acciones.js';

const COLOR_SIN_FECHA = '#94a3b8';

let map_ = null, lienzo_ = null, markers_ = [], yaCentrado_ = false;
let session_, role_;
let ordenes_ = [];
let todas_ = [], foco_ = null;   // técnico: todas sus abiertas y el modo atrasadas (ordenes_ = lo que ve)
// Oficina: filtros por semáforo y técnico, y técnicos del área para reasignar
let semF_ = 'todas', tecF_ = 'todos', tecnicos_ = [];
const pasaFiltro = o => (semF_ === 'todas' || sem(o).color === semF_)
  && (tecF_ === 'todos' || (tecF_ === 'sin' ? !o.asignadoUid : o.asignadoUid === tecF_));
const visibles = () => ordenes_.filter(pasaFiltro);
let off_ = null, offCfg_ = null;
let cfg_ = { festivos: [], festivosSet: new Set(), meta: META_DEFECTO };
let geoMarker_ = null, geoCircle_ = null, watchId_ = null;
let pendiente_ = null;   // orden que pidió abrir la lista ("Ver en el mapa")
// Asignar por zona (oficina): puntos del polígono que se está dibujando
let zonaPts_ = [], zonaCapa_ = null, dibujando_ = false;
// Última lectura del GPS del mapa, para "Corregir ubicación" (así no se abre
// un segundo GPS en el teléfono y la lectura sale al instante).
let ultimaPos_ = null, errorGps_ = null;
const oyentesGps_ = new Set();
// Referencia del Excel (vecino o transformador cercano), en palabras.
function textoReferencia(ref) {
  const r = String(ref || '').toUpperCase();
  if (r.startsWith('MD')) return `Medidor vecino ${r.slice(2)}`;
  if (r.startsWith('DS') || r.startsWith('CT')) return `Transformador ${r}`;
  if (r.startsWith('NC')) return `NC vecino ${r.slice(2)}`;
  if (/^\d{9}$/.test(r)) return `NC vecino ${r}`;
  return r;
}

function fuenteGpsMapa(ok, fallo) {
  if (ultimaPos_) ok(ultimaPos_);
  else if (errorGps_) fallo(errorGps_);
  oyentesGps_.add(ok);
  return () => oyentesGps_.delete(ok);
}

/** La lista pide abrir una orden: se centra y se abre al tener los datos. */
export function pedirAbrir(id) { pendiente_ = id; if (map_ && ordenes_.length) abrirPendiente(); }

function abrirPendiente() {
  const o = pendiente_ && ordenes_.find(x => x.id === pendiente_);
  if (!o || !map_) return;
  pendiente_ = null;
  const ll = latLngDe(o);
  if (coordValida(ll[0], ll[1])) { yaCentrado_ = true; map_.setView(ll, 17); }
  verOrden(o.id);
}

const esc = v => escapeHtml(v == null ? '' : String(v));
const coordValida = (lat, lng) => isFinite(lat) && isFinite(lng) && lat > 12 && lat < 16 && lng > -92 && lng < -87;
const latLngDe = o => [parseFloat(o.latitud), parseFloat(o.longitud)];
// El pin lleva el color del semáforo (no el de un técnico o pareja)
const sem = o => semaforoOrden(o, cfg_.festivosSet);
const colorDe = o => { const c = sem(o).color; return c ? SEMAFORO[c].color : COLOR_SIN_FECHA; };
const textoDias = n => n == null ? 'Sin fecha' : `${n} día${n !== 1 ? 's' : ''} hábil${n !== 1 ? 'es' : ''}`;

export function init(container, session) {
  cleanup();
  session_ = session;
  role_    = session.role;
  yaCentrado_ = false;
  todas_ = []; ordenes_ = []; foco_ = null;
  semF_ = 'todas'; tecF_ = 'todos'; tecnicos_ = [];
  if (role_ !== 'tecnico') {
    tecnicosActivos(db).then(l => { tecnicos_ = l.filter(u => u.asignacionActual?.area === AREA); })
      .catch(err => console.warn('[fb-mapa] técnicos:', err.message));
  }

  renderShell(container);
  initMap();
  // Técnico con modo atrasadas: solo sus atrasadas y las cercanas a ellas
  const derivar = () => {
    if (role_ !== 'tecnico') { ordenes_ = todas_; foco_ = null; return; }
    const r = aplicarModoAtrasadas(todas_, cfg_, session_.uid);
    ordenes_ = r.lista; foco_ = r.foco;
  };
  offCfg_ = suscribirConfig(cfg => { cfg_ = cfg; derivar(); plotMarkers(); actualizarChip(); refrescarPanel(); });
  off_ = suscribirAbiertas(session, (lista, err) => {
    if (err) { console.warn('[fb-mapa]', err.message); return; }
    todas_ = lista;
    derivar();
    if (pendiente_) abrirPendiente();
    plotMarkers();
    centrarEnOrdenes();
    actualizarChip();
    refrescarPanel();
  });
}

// Si el panel abierto es de una orden que cambió (o se cerró), actualizarlo
let abierta_ = null;
function refrescarPanel() {
  if (!abierta_ || !document.getElementById('mapa-panel')?.classList.contains('open')) return;
  if (ordenes_.some(x => x.id === abierta_)) verOrden(abierta_);
  else { abierta_ = null; cerrarPanel(); }
}

// Llamado por el router (o por la pestaña Mapa de la oficina) al salir
export function cleanup() {
  if (off_) { try { off_(); } catch {} off_ = null; }
  if (offCfg_) { try { offCfg_(); } catch {} offCfg_ = null; }
  cerrarHojas();
  document.getElementById('fbm-sheet-filtro')?.remove();
  abierta_ = null;
  if (watchId_ != null && navigator.geolocation) { navigator.geolocation.clearWatch(watchId_); watchId_ = null; }
  if (map_) { try { map_.remove(); } catch {} map_ = null; }
  lienzo_ = null; markers_ = []; geoMarker_ = null; geoCircle_ = null;
  zonaPts_ = []; zonaCapa_ = null; dibujando_ = false;
  ultimaPos_ = null; errorGps_ = null; oyentesGps_.clear();
}

// ── Shell ─────────────────────────────────────────
function renderShell(container) {
  container.innerHTML = `
    <style>
      #leaflet-map .leaflet-top.leaflet-left { display: none; }
      #leaflet-map .leaflet-control-attribution { display: none; }
    </style>
    <div id="mapa-wrapper" style="position:fixed;top:calc(var(--topbar-h, 62px) + var(--avisos-h, 0px));left:0;right:0;bottom:var(--navbar-h, 72px);z-index:1">
      <div id="leaflet-map" style="width:100%;height:100%"></div>

      <div class="mapa-controls-top">
        <div class="mapa-stat-chip" style="border-color:var(--fb-border);background:var(--fb-glass)">
          <div class="mapa-stat-dot" style="background:var(--fb-light)"></div>
          <span style="font-weight:800;color:var(--fb-light);letter-spacing:.04em;margin-right:2px">FACT</span>
          <span id="fbm-stat-txt">Cargando…</span>
        </div>
        ${role_ !== 'tecnico' ? `
        <button class="mapa-btn-icon" id="fbm-filtro" title="Filtrar" style="border-color:var(--fb-border);color:var(--fb-light)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
        </button>
        <button class="mapa-btn-icon" id="fbm-zona" title="Asignar zona a un técnico" style="border-color:var(--fb-border);color:var(--fb-light)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polygon points="12 2 22 9 18 21 6 21 2 9 12 2"/></svg>
        </button>` : ''}
        <button class="mapa-btn-icon" id="fbm-mi-ubicacion" title="Mi ubicación">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
        </button>
        <button class="mapa-btn-icon" id="fbm-buscar" title="Buscar orden" style="border-color:var(--fb-border);color:var(--fb-light)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </button>
      </div>

      <!-- Buscador de órdenes (oculto hasta tocar la lupa) -->
      <div id="fbm-buscar-box" style="display:none;position:absolute;top:64px;left:12px;right:12px;z-index:1000;background:rgba(13,17,23,.96);border:1px solid var(--fb-border);border-radius:12px;padding:10px">
        <div style="display:flex;gap:8px;align-items:center">
          <input id="fbm-buscar-input" type="text" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="Número de orden, cliente o dirección"
            style="flex:1;min-width:0;padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--glass);color:#f1f5f9;font-size:13px;font-family:inherit;outline:none"/>
          <button id="fbm-buscar-cerrar" style="padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--glass);color:#94a3b8;font-size:12px;cursor:pointer;font-family:inherit">Cerrar</button>
        </div>
        <div id="fbm-buscar-res" style="margin-top:8px;max-height:45vh;overflow-y:auto"></div>
      </div>

      <!-- Asignar por zona (oficina): controles mientras se dibuja -->
      <div id="fbm-zona-ctrl" style="display:none;position:absolute;left:12px;right:12px;bottom:calc(var(--nav-espacio, 0px) + 16px);z-index:900;background:rgba(13,17,23,.96);border:1px solid var(--fb-border);border-radius:14px;padding:10px 12px;box-shadow:0 6px 24px rgba(0,0,0,.45)">
        <div id="fbm-zona-txt" style="font-size:12.5px;color:#e2e8f0;margin-bottom:8px;line-height:1.4">Toca el mapa para marcar las esquinas de la zona.</div>
        <div style="display:flex;gap:8px">
          <button id="fbm-zona-cancelar" style="flex:1;padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--glass);color:#cbd5e1;font-size:13px;font-weight:700;font-family:inherit;cursor:pointer">Cancelar</button>
          <button id="fbm-zona-deshacer" style="flex:1;padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--glass);color:#cbd5e1;font-size:13px;font-weight:700;font-family:inherit;cursor:pointer" disabled>Deshacer</button>
          <button id="fbm-zona-asignar" style="flex:1.4;padding:10px;border-radius:10px;border:none;background:var(--fb-light);color:#0d1117;font-size:13px;font-weight:800;font-family:inherit;cursor:pointer;opacity:.45" disabled>Asignar</button>
        </div>
      </div>

      <div class="mapa-panel" id="mapa-panel">
        <div id="mapa-panel-content"></div>
      </div>
    </div>`;

  // Alturas reales del topbar y navbar (igual que los otros mapas)
  const topbar = document.querySelector('.topbar');
  const navbar = document.querySelector('.navbar');
  const wrapper = container.querySelector('#mapa-wrapper');
  if (window.innerWidth >= 768) {
    wrapper.style.top    = `calc(${topbar ? topbar.offsetHeight : 56}px + var(--avisos-h, 0px))`;
    wrapper.style.bottom = '0px';
    wrapper.style.left   = (navbar ? navbar.offsetWidth : 200) + 'px';
    wrapper.style.right  = '0px';
  } else {
    if (topbar) wrapper.style.top = `calc(${topbar.offsetHeight}px + var(--avisos-h, 0px))`;
    wrapper.style.bottom = '0px';
    if (navbar) wrapper.style.setProperty('--nav-espacio', navbar.offsetHeight + 'px');
  }

  container.querySelector('#fbm-mi-ubicacion').onclick = () => {
    if (geoMarker_ && map_) map_.setView(geoMarker_.getLatLng(), 17);
  };
  const btnF = container.querySelector('#fbm-filtro');
  if (btnF) btnF.onclick = abrirFiltro;
  const btnZ = container.querySelector('#fbm-zona');
  if (btnZ) btnZ.onclick = () => (dibujando_ ? terminarZona() : empezarZona());
  container.querySelector('#fbm-zona-cancelar').onclick = terminarZona;
  container.querySelector('#fbm-zona-deshacer').onclick = () => { zonaPts_.pop(); pintarZona(); };
  container.querySelector('#fbm-zona-asignar').onclick = asignarZona;
  // Buscador: solo se repintan los resultados (el campo no se vuelve a crear,
  // así el teclado que se esté usando no cambia al escribir)
  const caja = container.querySelector('#fbm-buscar-box');
  const inpB = container.querySelector('#fbm-buscar-input');
  container.querySelector('#fbm-buscar').onclick = () => {
    const abrir = caja.style.display === 'none';
    caja.style.display = abrir ? 'block' : 'none';
    if (abrir) { inpB.focus(); buscarOrden(inpB.value); }
  };
  container.querySelector('#fbm-buscar-cerrar').onclick = () => { caja.style.display = 'none'; inpB.blur(); };
  let tmB = null;
  inpB.oninput = () => { clearTimeout(tmB); tmB = setTimeout(() => buscarOrden(inpB.value), 200); };
  window.__fbMapa = {
    verOrden, abrirGoogleMaps,
    resultado: id => abrirResultado(ordenes_.find(x => x.id === id), session_, () => cerrarPanel()),
    gps: id => corregirUbicacion(ordenes_.find(x => x.id === id), session_, null, watchId_ != null ? fuenteGpsMapa : undefined),
    reasignar: id => tecnicosActivos(db).then(l => { tecnicos_ = l.filter(u => u.asignacionActual?.area === AREA); })
      .catch(() => {}).then(() => abrirReasignar([ordenes_.find(x => x.id === id)], session_, tecnicos_)),
  };
}

// ── Mapa ──────────────────────────────────────────
function initMap() {
  engancharHoja(document.getElementById('mapa-panel'), { cerrar: cerrarPanel });
  const conRotacion = role_ === 'tecnico';
  map_ = L.map('leaflet-map', {
    center: [13.7942, -88.8965], zoom: 8,
    zoomControl: false, attributionControl: false,
    ...(conRotacion ? { rotate: true, touchRotate: true, rotateControl: false } : {}),
  });
  // Capa base: calle (sigue el modo, como el diseño) o satélite
  const capa = crearCapaBase(map_);
  L.control.zoom({ position: 'bottomright' }).addTo(map_);
  selectorCapa(map_, capa);

  map_.on('click', e => (dibujando_ ? agregarPuntoZona(e.latlng) : cerrarPanel()));
  map_.on('zoomend', () => plotMarkers());
  // Al pellizcar, Leaflet solo estira la imagen del lienzo: las gotas se
  // agrandaban y, en el mapa con giro (técnico), se corrían de su lugar y al
  // soltar "saltaban". Se redibujan en su sitio en cada paso del pellizco;
  // con el mapa girado se ocultan mientras dura el gesto (igual que en los
  // mapas de Cambios y AMI).
  map_.on('zoom', () => {
    if (map_._animatingZoom || !lienzo_ || !map_.hasLayer(lienzo_)) return;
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

  iniciarGeolocalizacion();

  // Si el contenedor aún no tiene su tamaño final, el mapa sale vacío
  const refrescar = () => { if (!map_) return; map_.invalidateSize(true); centrarEnOrdenes(); plotMarkers(); };
  requestAnimationFrame(refrescar);
  setTimeout(refrescar, 150);
  setTimeout(refrescar, 400);
  setTimeout(refrescar, 900);
}

function centrarEnOrdenes() {
  if (!map_ || yaCentrado_ || !markers_.length) return;
  try {
    const b = L.featureGroup(markers_.filter(m => m._ordenId)).getBounds();
    if (b.isValid()) { map_.fitBounds(b.pad(0.1), { maxZoom: 16 }); yaCentrado_ = true; }
  } catch (e) { console.warn('[fb-mapa] fitBounds:', e); }
}

function iniciarGeolocalizacion() {
  if (!navigator.geolocation) return;
  if (watchId_ != null) navigator.geolocation.clearWatch(watchId_);
  watchId_ = navigator.geolocation.watchPosition(pos => {
    const { latitude: lat, longitude: lng, accuracy } = pos.coords;
    ultimaPos_ = { lat, lng, precision: accuracy }; errorGps_ = null;
    oyentesGps_.forEach(fn => { try { fn(ultimaPos_); } catch {} });
    if (!map_) return;
    if (geoMarker_) {
      geoMarker_.setLatLng([lat, lng]);
      geoCircle_.setLatLng([lat, lng]).setRadius(accuracy);
    } else {
      geoMarker_ = L.marker([lat, lng], {
        icon: L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8],
          html: '<div style="width:16px;height:16px;background:#3b82f6;border:3px solid white;border-radius:50%;box-shadow:0 0 0 4px rgba(59,130,246,.3)"></div>' }),
        zIndexOffset: 1000, interactive: false,
      }).addTo(map_);
      geoCircle_ = L.circle([lat, lng], { interactive: false, radius: accuracy, color: '#3b82f6', fillColor: '#3b82f6', fillOpacity: 0.08, weight: 1 }).addTo(map_);
    }
  }, err => { errorGps_ = err; console.warn('[fb-mapa] Geolocalización:', err.message); },
  { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 });
}

// ── Marcadores ────────────────────────────────────
function radioPorZoom(z) { return z <= 10 ? 3 : z <= 11 ? 4 : z <= 12 ? 5 : z <= 13 ? 6 : z <= 14 ? 7 : 8; }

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
  if (!map_) return;
  markers_.forEach(m => map_.removeLayer(m));
  markers_ = [];
  if (!lienzo_) lienzo_ = L.canvas({ padding: 0.5, tolerance: 14 });

  const z = map_.getZoom();
  const r = radioPorZoom(z);
  const cerca = z >= 13;
  const conEtiquetas = z >= 16;
  const vista = conEtiquetas ? map_.getBounds().pad(0.2) : null;
  const etiquetas = [], puntos = [];

  // Las rojas se dibujan al final para que queden encima
  const orden = visibles().sort((a, b) => (sem(a).dias ?? -1) - (sem(b).dias ?? -1));
  orden.forEach(o => {
    const ll = latLngDe(o);
    if (!coordValida(ll[0], ll[1])) return;
    const m = L.circleMarker(ll, {
      renderer: lienzo_, bubblingMouseEvents: false, radius: r,
      fillColor: colorDe(o), fillOpacity: 1,
      // Ubicación aproximada (por dirección, sin corregir): borde amarillo punteado
      // Modo atrasadas: las cercanas (de paso) llevan borde violeta
      color: foco_?.cercanasIds.has(o.id) ? '#a78bfa' : o.ubicacionAprox && !o.coordCorregida ? '#fbbf24' : cerca ? '#ffffff' : 'rgba(5,10,20,.55)',
      weight: foco_?.cercanasIds.has(o.id) ? (cerca ? 3 : 2) : cerca ? 2 : 1,
      dashArray: o.ubicacionAprox && !o.coordCorregida && cerca ? '3 3' : null,
    });
    m._ordenId = o.id;
    m.on('click', e => (dibujando_ ? agregarPuntoZona(e.latlng) : tocarPunto(ordenMasCercana(e, o.id))));
    m.addTo(map_);
    markers_.push(m);
    if (conEtiquetas && vista.contains(ll)) {
      if (o.numeroOrden) etiquetas.push({ latlng: ll, texto: String(o.numeroOrden), prioridad: -(sem(o).dias || 0) });
      puntos.push({ latlng: ll, radio: r + 2 });
    }
  });
  if (etiquetas.length) markers_.push(...ponerEtiquetas(map_, etiquetas, puntos, r));
  if (dibujando_) pintarZona();   // el conteo de la zona sigue a los datos y al filtro
}

function actualizarChip() {
  const el = document.getElementById('fbm-stat-txt');
  if (!el) return;
  const vis = visibles();
  const rojas = vis.filter(o => sem(o).color === 'rojo').length;
  const filtrado = semF_ !== 'todas' || tecF_ !== 'todos';
  if (foco_?.nivel) {
    el.innerHTML = `<span style="color:${SEMAFORO[foco_.nivel].color}">${foco_.base} ${foco_.nivel === 'rojo' ? 'atrasada' + (foco_.base !== 1 ? 's' : '') : 'por vencer'}</span>`
      + (foco_.cercanas ? ` · <span style="color:#a78bfa">${foco_.cercanas} cercana${foco_.cercanas !== 1 ? 's' : ''}</span>` : '');
    return;
  }
  el.innerHTML = `${vis.length}${filtrado ? ' de ' + ordenes_.length : ''} abierta${ordenes_.length !== 1 ? 's' : ''}${rojas ? ` · <span style="color:${SEMAFORO.rojo.color}">${rojas} vencida${rojas !== 1 ? 's' : ''}</span>` : ''}`;
  document.getElementById('fbm-filtro')?.style.setProperty('background', filtrado ? 'var(--fb-glass)' : '');
}

// ── Buscar orden ──────────────────────────────────
// Busca en lo que la persona puede ver (el técnico, sus órdenes; con modo
// atrasadas, solo esas y las cercanas). Al elegir, centra la gota y abre la
// ficha; si un filtro de la oficina la escondía, se quitan los filtros.
function buscarOrden(texto) {
  const res = document.getElementById('fbm-buscar-res');
  if (!res) return;
  const q = String(texto || '').trim().toLowerCase();
  if (!q) { res.innerHTML = ''; return; }
  const hallados = ordenes_
    .filter(o => [o.numeroOrden, o.cliente, o.direccion, o.nc, o.aviso].some(v => v && String(v).toLowerCase().includes(q)))
    .sort((a, b) => (sem(b).dias ?? -1) - (sem(a).dias ?? -1));
  res.innerHTML = hallados.length ? hallados.slice(0, 8).map(o => {
    const ll = latLngDe(o);
    const conPunto = coordValida(ll[0], ll[1]);
    return `
      <button class="fbm-res" data-id="${esc(o.id)}" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 10px;margin-top:6px;border-radius:10px;border:1px solid var(--border);background:var(--glass);cursor:pointer;font-family:inherit">
        <span style="width:10px;height:10px;border-radius:50%;background:${colorDe(o)};flex-shrink:0"></span>
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700;color:#f1f5f9">${esc(o.numeroOrden || '—')} <span style="font-weight:500;color:${colorDe(o)}">· ${textoDias(sem(o).dias)}</span></div>
          <div style="font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(o.cliente || '')}${o.cliente && o.direccion ? ' · ' : ''}${esc(o.direccion || '')}</div>
        </div>
        ${conPunto ? '' : '<span style="font-size:10.5px;color:#fbbf24;flex-shrink:0">Sin punto</span>'}
      </button>`;
  }).join('') + (hallados.length > 8 ? `<div style="font-size:11px;color:#94a3b8;margin-top:6px;text-align:center">${hallados.length - 8} más: escribe más del número</div>` : '')
    : `<div style="font-size:12px;color:#94a3b8;padding:6px 2px">Ninguna orden coincide${role_ === 'tecnico' ? ' entre las tuyas' : ''}.</div>`;
  res.querySelectorAll('.fbm-res').forEach(b => b.onclick = () => {
    const o = ordenes_.find(x => x.id === b.dataset.id);
    if (!o) return;
    if (!pasaFiltro(o)) { semF_ = 'todas'; tecF_ = 'todos'; plotMarkers(); actualizarChip(); }
    document.getElementById('fbm-buscar-box').style.display = 'none';
    document.getElementById('fbm-buscar-input')?.blur();
    const ll = latLngDe(o);
    if (map_ && coordValida(ll[0], ll[1])) map_.setView(ll, 17);
    verOrden(o.id);
  });
}

// ── Panel ─────────────────────────────────────────
// Si hay varias gotas encimadas, primero una lista para elegir.
function tocarPunto(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o || !map_) return;
  const pt = map_.latLngToContainerPoint(latLngDe(o));
  const cercanas = visibles().filter(x => {
    const ll = latLngDe(x);
    if (!coordValida(ll[0], ll[1])) return false;
    const p = map_.latLngToContainerPoint(ll);
    return Math.hypot(p.x - pt.x, p.y - pt.y) <= 22;
  });
  if (cercanas.length <= 1) { verOrden(id); return; }

  const content = document.getElementById('mapa-panel-content');
  content.innerHTML = `
    <div style="padding:4px 4px 10px">
      <div style="font-size:14px;font-weight:800;margin-bottom:2px;color:var(--text)">${cercanas.length} órdenes aquí</div>
      <div style="font-size:11px;color:var(--text-3);margin-bottom:12px">Están muy juntas. Elige cuál quieres abrir.</div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${cercanas.map(x => `
          <button class="fbm-encimada" data-id="${x.id}" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--glass);cursor:pointer;font-family:inherit">
            <span style="width:10px;height:10px;border-radius:50%;background:${colorDe(x)};flex-shrink:0"></span>
            <div style="flex:1;min-width:0">
              <div style="font-size:13px;font-weight:700;color:var(--text)">${esc(x.numeroOrden || '—')} <span style="font-weight:500;color:${colorDe(x)}">· ${textoDias(sem(x).dias)}</span></div>
              <div style="font-size:11px;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.direccion || '')}</div>
            </div>
          </button>`).join('')}
      </div>
    </div>`;
  document.getElementById('mapa-panel').classList.add('open');
  content.querySelectorAll('.fbm-encimada').forEach(b => { b.onclick = () => verOrden(b.dataset.id); });
}

function verOrden(id) {
  const o = ordenes_.find(x => x.id === id);
  if (!o) return;
  const nueva = abierta_ !== id;
  abierta_ = id;
  const [lat, lng] = latLngDe(o);
  const actua = puedeActuar(o, session_);
  const fmt = v => { const d = aFecha(v); return d ? d.toLocaleString('es-SV', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };
  const visitas = (Array.isArray(o.visitas) ? o.visitas : []).slice().sort((a, b) => (aFecha(b.fecha) || 0) - (aFecha(a.fecha) || 0));
  const fila = (k, v) => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;margin-bottom:3px"><span style="color:var(--text-3)">${k}</span><span style="color:var(--text);text-align:right">${v}</span></div>`;
  const { dias, color } = sem(o);
  const s = color ? SEMAFORO[color] : null;
  const lib = aFecha(o.fechaLiberacion);
  document.getElementById('mapa-panel-content').innerHTML = `
    <div class="panel-scroll-info">
      <div class="hoja-corta" data-clave="${esc(o.id)}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:11px">
        <div style="flex:1;min-width:0">
          <div style="font-size:17px;font-weight:800;color:var(--text);letter-spacing:-.01em">${esc(o.numeroOrden || '—')}</div>
          ${o.cliente ? `<div style="font-size:13px;font-weight:500;color:var(--text-2);margin-top:2px">${esc(o.cliente)}</div>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0">
          ${o.estado === 'visita' ? '<div class="estado-badge warn">Sin acceso</div>' : ''}
          ${o.revision === 'devuelta' ? '<div class="estado-badge crit">Devuelta</div>' : ''}
          ${foco_?.cercanasIds.has(o.id) ? '<div class="estado-badge" style="color:#a78bfa;border-color:rgba(167,139,250,.45);background:rgba(139,92,246,.15)">Cercana</div>' : ''}
        </div>
      </div>
      ${o.revision === 'devuelta' && o.motivoDevolucion ? `<div style="font-size:12px;line-height:1.45;color:var(--crit-light);background:rgba(239,68,68,.14);border:1px solid rgba(239,68,68,.4);border-radius:10px;padding:8px 10px;margin:-2px 0 11px"><b>Devuelta por ${esc(o.devueltaPor || 'la oficina')}:</b> ${esc(o.motivoDevolucion)}</div>` : ''}
      ${foco_?.cercanasIds.has(o.id) ? `<div style="font-size:12px;color:#a78bfa;margin:-4px 0 11px">Está cerca de una de tus ${foco_.nivel === 'rojo' ? 'atrasadas' : 'por vencer'}: aprovecha y hazla de paso.</div>` : ''}
      <div style="display:flex;align-items:center;gap:12px;border-radius:12px;padding:10px 12px;margin-bottom:11px;background:${s ? s.color + '1f' : 'var(--glass)'};border:1px solid ${s ? s.color + '66' : 'var(--border)'}">
        <div style="font-size:30px;font-weight:600;line-height:1;color:${s ? s.color : 'var(--text)'}">${dias ?? '—'}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700;color:var(--text)">${dias == null ? 'Sin fecha de liberación' : `día${dias !== 1 ? 's' : ''} hábil${dias !== 1 ? 'es' : ''} · ${s.texto}`}</div>
          <div style="font-size:12px;color:var(--text-3);margin-top:2px">${lib ? 'Liberada el ' + lib.toLocaleDateString('es-SV', { weekday: 'short', day: 'numeric', month: 'short' }) : ''}</div>
          ${(() => { const v = vencimiento(o, cfg_.festivosSet); return v.estado ? `<div style="font-size:13px;font-weight:800;margin-top:4px;color:${v.estado === 'vencida' ? 'var(--crit-light)' : v.estado === 'hoy' ? 'var(--warn-light)' : 'var(--warn-light)'}">${esc(textoVence(v, cfg_.festivosSet))}</div>` : ''; })()}
        </div>
      </div>
      ${o.direccion ? `
      <div class="ds-hilite" style="display:flex;align-items:flex-start;gap:8px;margin-bottom:11px">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" style="flex-shrink:0;margin-top:1px"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
        <div style="font-size:13px;font-weight:500;color:var(--text);line-height:1.4">${esc(o.direccion)}</div>
      </div>` : ''}
      </div>
      <div class="hoja-mas">
      ${o.ubicacionAprox && !o.coordCorregida ? `
      <div style="display:flex;align-items:flex-start;gap:8px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.35);border-radius:11px;padding:9px 12px;margin-bottom:11px;font-size:12px;color:var(--warn-light);line-height:1.4">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15" style="flex-shrink:0;margin-top:1px"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        <span>${o.ubicacionFuente === 'padron'
          ? `<b>Ubicación aproximada</b>: junto al ${esc(o.ubicacionNivel || 'punto de referencia')}. Guíate por la referencia; estando en el sitio, corrige la ubicación.`
          : `<b>Ubicación aproximada</b>${o.ubicacionNivel ? ` (a nivel de ${esc(o.ubicacionNivel)})` : ''}: sacada de la dirección. Guíate por la dirección y la referencia; estando en el sitio, corrige la ubicación.`}</span>
      </div>` : ''}
      ${o.referencia || o.telefono || o.claseActividad ? `
      <div style="padding:10px 12px;background:var(--glass);border:1px solid var(--border);border-radius:10px;margin-bottom:11px">
        ${o.claseActividad ? fila('Tipo', esc(o.claseActividad)) : ''}
        ${o.referencia ? fila('Referencia', esc(textoReferencia(o.referencia))) : ''}
        ${o.telefono ? fila('Teléfono', `<a href="tel:${esc(o.telefono)}" style="color:#3b82f6">${esc(o.telefono)}</a>`) : ''}
      </div>` : ''}
      ${role_ !== 'tecnico' ? `<div style="font-size:12px;color:var(--text-3);margin-bottom:11px">Asignada a <b style="color:${o.asignadoNombre ? 'var(--text)' : 'var(--warn-light)'}">${esc(o.asignadoNombre || 'nadie')}</b>${o.asignacionManual ? ' · reasignada en la app' : ''}</div>` : ''}
      ${visitas.length ? `
      <div style="padding:10px 12px;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.3);border-radius:10px;margin-bottom:11px">
        <div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:var(--warn-light);margin-bottom:6px">Visitas sin acceso (${visitas.length})</div>
        ${visitas.map(v => `<div style="font-size:12px;color:var(--text);margin-bottom:4px"><span style="color:var(--text-3)">${fmt(v.fecha)} · ${esc(v.tecnico || '')}</span><br>${esc(v.observacion || '')}</div>`).join('')}
      </div>` : ''}
      ${o.coordCorregida ? `
      <div style="padding:10px 12px;background:var(--glass);border:1px solid var(--border);border-radius:10px;margin-bottom:11px">
        <div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:var(--fb-light);margin-bottom:6px">Ubicación corregida</div>
        ${fila('Por', esc(o.corregidaPor || ''))}
        ${o.fechaCorreccion ? fila('Cuándo', fmt(o.fechaCorreccion)) : ''}
      </div>` : ''}
      </div>
    </div>
    <div class="hoja-pie">
    <div class="panel-orden-actions panel-actions-fixed">
      ${actua ? `
      <button class="btn-action fb" onclick="window.__fbMapa.resultado('${o.id}')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
        Resultado
      </button>` : ''}
      <button class="btn-action outline" onclick="window.__fbMapa.abrirGoogleMaps(${lat},${lng})">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>
        Navegar
      </button>
      ${role_ !== 'tecnico' ? `
      <button class="btn-action fb" onclick="window.__fbMapa.reasignar('${o.id}')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
        Reasignar
      </button>` : ''}
      ${actua ? `
      <button class="btn-action outline" style="flex-basis:100%" onclick="window.__fbMapa.gps('${o.id}')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
        Corregir ubicación con mi GPS
      </button>` : ''}
    </div>
    ${PISTA}
    </div>`;
  const panel = document.getElementById('mapa-panel');
  panel.classList.add('open');
  if (nueva && coordValida(lat, lng)) mostrarPunto(map_, [lat, lng], panel);
}

function cerrarPanel() {
  abierta_ = null;
  document.getElementById('mapa-panel')?.classList.remove('open', 'mp-abierta');
}

function abrirGoogleMaps(lat, lng) {
  window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`, '_blank');
}

// ── Filtros de la oficina ─────────────────────────
// ── Asignar por zona (oficina) ────────────────────
// Como en Cambios, AMI y Caracterización: se dibuja un polígono tocando el
// mapa y las órdenes abiertas que caen dentro (respetando el filtro activo)
// se asignan a un técnico con la misma hoja de "Reasignar".
function dentroDe(ll, poli) {
  let dentro = false;
  for (let i = 0, j = poli.length - 1; i < poli.length; j = i++) {
    const [yi, xi] = [poli[i].lat, poli[i].lng], [yj, xj] = [poli[j].lat, poli[j].lng];
    if ((xi > ll[1]) !== (xj > ll[1]) && ll[0] < (yj - yi) * (ll[1] - xi) / (xj - xi) + yi) dentro = !dentro;
  }
  return dentro;
}
const ordenesEnZona = () => zonaPts_.length < 3 ? [] : visibles().filter(o => {
  const ll = latLngDe(o);
  return coordValida(ll[0], ll[1]) && dentroDe(ll, zonaPts_);
});

function empezarZona() {
  if (!map_) return;
  cerrarPanel();
  dibujando_ = true;
  zonaPts_ = [];
  map_.doubleClickZoom.disable();
  map_.getContainer().style.cursor = 'crosshair';
  document.getElementById('fbm-zona-ctrl').style.display = 'block';
  const bz = document.getElementById('fbm-zona'); if (bz) bz.style.background = 'rgba(244,114,182,.28)';
  // La barra de la zona tapa los botones + / - (se sigue pudiendo pellizcar)
  const zc = map_.getContainer().querySelector('.leaflet-control-zoom'); if (zc) zc.style.display = 'none';
  pintarZona();
}

function terminarZona() {
  dibujando_ = false;
  zonaPts_ = [];
  if (zonaCapa_ && map_) { map_.removeLayer(zonaCapa_); }
  zonaCapa_ = null;
  if (map_) { map_.doubleClickZoom.enable(); map_.getContainer().style.cursor = ''; }
  const ctrl = document.getElementById('fbm-zona-ctrl');
  if (ctrl) ctrl.style.display = 'none';
  const bz = document.getElementById('fbm-zona'); if (bz) bz.style.background = '';
  const zc = map_?.getContainer().querySelector('.leaflet-control-zoom'); if (zc) zc.style.display = '';
}

function agregarPuntoZona(ll) {
  const ultimo = zonaPts_[zonaPts_.length - 1];
  if (ultimo && map_.latLngToContainerPoint(ultimo).distanceTo(map_.latLngToContainerPoint(ll)) < 8) return;
  zonaPts_.push(ll);
  pintarZona();
}

function pintarZona() {
  if (!map_) return;
  if (zonaCapa_) map_.removeLayer(zonaCapa_);
  zonaCapa_ = null;
  const color = '#f472b6';
  if (zonaPts_.length === 1) zonaCapa_ = L.circleMarker(zonaPts_[0], { radius: 6, color, fillColor: color, fillOpacity: 1, weight: 2, interactive: false });
  else if (zonaPts_.length === 2) zonaCapa_ = L.polyline(zonaPts_, { color, weight: 3, dashArray: '6 5', interactive: false });
  else if (zonaPts_.length >= 3) zonaCapa_ = L.polygon(zonaPts_, { color, weight: 3, fillColor: color, fillOpacity: .14, interactive: false });
  if (zonaCapa_) zonaCapa_.addTo(map_);
  const n = ordenesEnZona().length;
  const filtrado = semF_ !== 'todas' || tecF_ !== 'todos';
  const txt = document.getElementById('fbm-zona-txt');
  if (txt) txt.innerHTML = zonaPts_.length < 3
    ? `Toca el mapa para marcar las esquinas de la zona${zonaPts_.length ? ` (${zonaPts_.length} de al menos 3)` : ''}.`
    : `<b style="color:#f9a8d4">${n} ${n === 1 ? 'orden abierta' : 'órdenes abiertas'}</b> dentro de la zona${filtrado ? ' (con el filtro activo)' : ''}. Sigue tocando para ajustarla.`;
  const asig = document.getElementById('fbm-zona-asignar');
  if (asig) { asig.disabled = !n; asig.style.opacity = n ? '1' : '.45'; asig.textContent = n ? `Asignar ${n}` : 'Asignar'; }
  const desh = document.getElementById('fbm-zona-deshacer');
  if (desh) desh.disabled = !zonaPts_.length;
}

function asignarZona() {
  const lista = ordenesEnZona();
  if (!lista.length) return;
  tecnicosActivos(db).then(l => { tecnicos_ = l.filter(u => u.asignacionActual?.area === AREA); })
    .catch(() => {})
    .then(() => abrirReasignar(lista, session_, tecnicos_, () => terminarZona()));
}

function abrirFiltro() {
  document.getElementById('fbm-sheet-filtro')?.remove();
  const tecs = new Map(tecnicos_.map(u => [u.id, u.displayName]));
  ordenes_.forEach(o => { if (o.asignadoUid && !tecs.has(o.asignadoUid)) tecs.set(o.asignadoUid, o.asignadoNombre || 'Sin nombre'); });
  const listaTec = [['todos', 'Todos'], ...[...tecs.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'es')), ['sin', 'Sin asignar']];
  const sems = [['todas', 'Todas'], ['rojo', SEMAFORO.rojo.texto], ['amarillo', SEMAFORO.amarillo.texto], ['verde', SEMAFORO.verde.texto]];
  document.body.insertAdjacentHTML('beforeend', `
    <div class="sheet-backdrop" id="fbm-sheet-filtro">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Filtrar el mapa</div>
        <div class="sheet-body" style="padding-bottom:16px">
          <div class="form-field">
            <div class="form-label">Semáforo</div>
            <div class="select-row flex-wrap" id="fbm-f-sem">${sems.map(([k, t]) => `<div class="select-chip ${semF_ === k ? 'active' : ''}" data-val="${k}">${t}</div>`).join('')}</div>
          </div>
          <div class="form-field">
            <div class="form-label">Técnico</div>
            <div class="select-row flex-wrap" id="fbm-f-tec">${listaTec.map(([k, t]) => `<div class="select-chip ${tecF_ === k ? 'active' : ''}" data-val="${esc(k)}">${esc(t)}</div>`).join('')}</div>
          </div>
          <button class="btn-primary full" id="fbm-f-ok">Ver en el mapa</button>
        </div>
      </div>
    </div>`);
  const sh = document.getElementById('fbm-sheet-filtro');
  const cerrar = () => sh.remove();
  sh.addEventListener('click', e => { if (e.target === sh) cerrar(); });
  ['fbm-f-sem', 'fbm-f-tec'].forEach(id => sh.querySelectorAll(`#${id} .select-chip`).forEach(c => c.onclick = () => {
    sh.querySelectorAll(`#${id} .select-chip`).forEach(x => x.classList.toggle('active', x === c));
  }));
  sh.querySelector('#fbm-f-ok').onclick = () => {
    semF_ = sh.querySelector('#fbm-f-sem .active')?.dataset.val || 'todas';
    tecF_ = sh.querySelector('#fbm-f-tec .active')?.dataset.val || 'todos';
    cerrar(); cerrarPanel();
    plotMarkers(); actualizarChip();
    // Encuadrar lo filtrado
    const pts = visibles().map(latLngDe).filter(ll => coordValida(ll[0], ll[1]));
    if (pts.length && map_) map_.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 16 });
  };
  requestAnimationFrame(() => sh.classList.add('open'));
}
