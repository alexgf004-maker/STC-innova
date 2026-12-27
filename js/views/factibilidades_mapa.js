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
import { crearBarra, senalar } from '../barra_mapa.js';
import { cabeza, placa, lugar, lista, accesos, aviso, estado, telefono, icono } from '../ficha_mapa.js';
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
let tecnicos_ = [];              // oficina: técnicos del área, para filtrar y reasignar
let barra_ = null;               // Buscar | Filtrar | Vencidas (js/barra_mapa.js)
const pasaFiltro = o => !barra_ || barra_.pasa(o);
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
  if (!pasaFiltro(o)) { barra_.limpiar(); plotMarkers(); }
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
  tecnicos_ = [];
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
  barra_ = null;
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
        <div class="bm-res" id="fbm-stat"><b>Cargando…</b></div>
        ${role_ !== 'tecnico' ? `
        <button class="bm-acc" id="fbm-zona" title="Asignar zona a un técnico" aria-label="Asignar zona">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><polygon points="12 2 22 9 18 21 6 21 2 9 12 2"/></svg><span>Asignar zona</span>
        </button>` : ''}
      </div>

      <!-- Asignar por zona (oficina): controles mientras se dibuja -->
      <div id="fbm-zona-ctrl" class="bm-zona" style="display:none">
        <p id="fbm-zona-txt">Toca el mapa para marcar las esquinas de la zona.</p>
        <button type="button" id="fbm-zona-cancelar" class="bm-b">Cancelar</button>
        <button type="button" id="fbm-zona-deshacer" class="bm-b" disabled>Deshacer</button>
        <button type="button" id="fbm-zona-asignar" class="bm-b p" disabled>Asignar</button>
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

  const btnZ = container.querySelector('#fbm-zona');
  if (btnZ) btnZ.onclick = () => (dibujando_ ? terminarZona() : empezarZona());
  container.querySelector('#fbm-zona-cancelar').onclick = terminarZona;
  container.querySelector('#fbm-zona-deshacer').onclick = () => { zonaPts_.pop(); pintarZona(); };
  container.querySelector('#fbm-zona-asignar').onclick = asignarZona;
  window.__fbMapa = {
    verOrden, abrirGoogleMaps,
    resultado: id => abrirResultado(ordenes_.find(x => x.id === id), session_, () => cerrarPanel()),
    gps: id => corregirUbicacion(ordenes_.find(x => x.id === id), session_, null, watchId_ != null ? fuenteGpsMapa : undefined),
    reasignar: id => tecnicosActivos(db).then(l => { tecnicos_ = l.filter(u => u.asignacionActual?.area === AREA); })
      .catch(() => {}).then(() => abrirReasignar([ordenes_.find(x => x.id === id)], session_, tecnicos_, null, { abiertas: ordenes_, festivos: cfg_.festivosSet })),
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
  const zoom = L.control.zoom({ position: 'bottomright' }).addTo(map_).getContainer();
  armarBarra(zoom, selectorCapa(map_, capa).getContainer());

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
  // Viendo las vencidas: esas a la vista (aunque el filtro las esconda) y lo demás tenue
  const enUrg = !!barra_?.enUrgentes(), idFoco = barra_?.urgente();
  const orden = ordenes_.filter(o => pasaFiltro(o) || (enUrg && barra_.esUrgenteVista(o.id))).sort((a, b) => (sem(a).dias ?? -1) - (sem(b).dias ?? -1));
  orden.forEach(o => {
    const ll = latLngDe(o);
    if (!coordValida(ll[0], ll[1])) return;
    const tenue = enUrg && !barra_.esUrgenteVista(o.id), foco = enUrg && idFoco === o.id;
    const m = L.circleMarker(ll, {
      renderer: lienzo_, bubblingMouseEvents: false, radius: foco ? 14 : r,
      fillColor: colorDe(o), fillOpacity: tenue ? .2 : 1, opacity: tenue ? .2 : 1,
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
    if (foco) {   // halo para encontrarla de un vistazo
      const h = L.circleMarker(ll, { renderer: lienzo_, interactive: false, radius: 24, stroke: false, fillColor: colorDe(o), fillOpacity: .3 }).addTo(map_);
      m.bringToFront(); markers_.push(h);
    }
    if (conEtiquetas && !tenue && vista.contains(ll)) {
      if (o.numeroOrden) etiquetas.push({ latlng: ll, texto: String(o.numeroOrden), prioridad: -(sem(o).dias || 0) });
      puntos.push({ latlng: ll, radio: r + 2 });
    }
  });
  if (etiquetas.length) markers_.push(...ponerEtiquetas(map_, etiquetas, puntos, r));
  if (dibujando_) pintarZona();   // el conteo de la zona sigue a los datos y al filtro
}

// ── Barra: buscar, filtrar (que también es la leyenda) y vencidas ──
const actualizarChip = () => barra_?.refrescar();
const puntoDe = o => { const ll = latLngDe(o); return coordValida(ll[0], ll[1]) ? ll : null; };
const iniciales = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || '?';

function gruposFiltro() {
  const grupos = [{ clave: 'sem', titulo: 'Plazo', items: [
    ...['rojo', 'amarillo', 'verde'].map(k => ({ k, texto: k === 'rojo' ? 'Vencidas' : SEMAFORO[k].texto, simbolo: { c: SEMAFORO[k].color } })),
    { k: 'nada', texto: 'Sin fecha', simbolo: { c: COLOR_SIN_FECHA } }] }];
  if (role_ !== 'tecnico') {
    const tecs = new Map(tecnicos_.map(u => [u.id, u.displayName]));
    ordenes_.forEach(o => { if (o.asignadoUid && !tecs.has(o.asignadoUid)) tecs.set(o.asignadoUid, o.asignadoNombre || 'Sin nombre'); });
    grupos.push({ clave: 'tec', titulo: 'Técnicos', items: [
      ...[...tecs.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'es')).map(([k, n]) => ({ k, texto: n, simbolo: { t: 'ini', s: iniciales(n) } })),
      { k: 'sin', texto: 'Sin asignar', simbolo: { t: 'ini', s: '–' } }] });
  }
  return grupos;
}

// Busca en lo que la persona puede ver (el técnico, sus órdenes; con modo
// atrasadas, solo esas y las cercanas). Si un filtro la escondía, se quita.
function hallarOrden(texto) {
  const q = texto.toLowerCase(), tiene = v => v && String(v).toLowerCase().includes(q);
  return ordenes_.filter(o => [o.numeroOrden, o.cliente, o.direccion, o.nc, o.aviso].some(tiene)).map(o => ({
    id: o.id, punto: puntoDe(o), simbolo: { c: colorDe(o) },
    titulo: tiene(o.nc) && !tiene(o.numeroOrden) ? `NC ${o.nc}` : `Orden ${o.numeroOrden || '—'}`,
    sub: [textoDias(sem(o).dias), o.cliente, o.direccion].filter(Boolean).join(' · '),
    peso: String(o.numeroOrden || '').startsWith(q) ? 0 : 1,
  }));
}

function armarBarra(zoom, capas) {
  barra_ = crearBarra(document.getElementById('mapa-wrapper'), {
    map: () => map_, zoom, controles: [capas], chip: document.getElementById('fbm-stat'),
    pos: () => (ultimaPos_ ? [ultimaPos_.lat, ultimaPos_.lng] : null),
    gps: () => { if (geoMarker_ && map_) map_.setView(geoMarker_.getLatLng(), 17); },
    resumen: () => {
      if (foco_?.nivel) return [`${foco_.base} ${foco_.nivel === 'rojo' ? 'atrasada' + (foco_.base !== 1 ? 's' : '') : 'por vencer'}`,
        foco_.cercanas ? `${foco_.cercanas} cercana${foco_.cercanas !== 1 ? 's' : ''}` : ''];
      const n = ordenes_.length, porVencer = ordenes_.filter(o => sem(o).color === 'amarillo').length;
      return [n ? `${n} abierta${n !== 1 ? 's' : ''}` : 'Sin órdenes abiertas', porVencer ? `${porVencer} por vencer` : ''];
    },
    buscar: { pista: 'Orden, cliente o dirección', hallar: hallarOrden, abrir: id => {
      const o = ordenes_.find(x => x.id === id);
      if (!o) return;
      if (!pasaFiltro(o)) { barra_.limpiar(); plotMarkers(); }
      const p = puntoDe(o);
      if (p) { map_.setView(p, 17); senalar(map_, p); }
      verOrden(id);
    } },
    filtro: { que: ['orden', 'órdenes'], datos: () => ordenes_, grupos: gruposFiltro, punto: puntoDe,
      valor: (o, g) => (g === 'sem' ? sem(o).color || 'nada' : o.asignadoUid || 'sin') },
    urgentes: { uno: 'vencida', varios: 'vencidas', titulo: 'Vencidas', ver: verOrden,
      lista: () => ordenes_.filter(o => sem(o).color === 'rojo').map(o => ({
        id: o.id, punto: puntoDe(o), etiqueta: `Vencida · ${textoDias(sem(o).dias)}`, titulo: o.cliente || `Orden ${o.numeroOrden || '—'}`,
        lineas: [[o.numeroOrden ? `Orden ${o.numeroOrden}` : '', role_ === 'tecnico' ? '' : o.asignadoNombre || 'Sin asignar'].filter(Boolean).join(' · '), o.direccion],
      })) },
    repintar: plotMarkers, cerrarFicha: cerrarPanel,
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
  const { dias, color } = sem(o);
  const s = color ? SEMAFORO[color] : null;
  const lib = aFecha(o.fechaLiberacion);
  const v = vencimiento(o, cfg_.festivosSet);
  const ref = o.referencia ? textoReferencia(o.referencia) : '';
  const porPadron = o.ubicacionFuente === 'padron';
  document.getElementById('mapa-panel-content').innerHTML = `
    ${cabeza({ titulo: o.cliente || o.numeroOrden, sub: [
      o.cliente && o.numeroOrden ? `Orden ${o.numeroOrden}` : '',
      o.estado === 'visita' ? estado('Sin acceso', 'warn') : '',
      o.revision === 'devuelta' ? estado('Devuelta', 'crit') : '',
      foco_?.cercanasIds.has(o.id) ? estado('Cercana', 'on') : '',
      role_ !== 'tecnico' ? (o.asignadoNombre || estado('Sin asignar', 'warn')) : '',
    ] })}
    <div class="panel-scroll-info">
    <div class="hoja-corta" data-clave="${esc(o.id)}">
      ${placa({ etiqueta: 'Plazo', ic: 'reloj', color: s ? s.color : '',
        numero: dias == null ? 'Sin fecha' : `${dias} día${dias !== 1 ? 's' : ''} hábil${dias !== 1 ? 'es' : ''}`,
        detalle: [s ? s.texto : '', v.estado ? { html: `<b>${esc(textoVence(v, cfg_.festivosSet))}</b>` } : '', lib ? 'Liberada el ' + lib.toLocaleDateString('es-SV', { weekday: 'short', day: 'numeric', month: 'short' }) : ''] })}
      ${o.revision === 'devuelta' && o.motivoDevolucion ? aviso(`<b>Devuelta por ${esc(o.devueltaPor || 'la oficina')}:</b> ${esc(o.motivoDevolucion)}`, 'crit') : ''}
      ${lugar({ direccion: o.direccion, detalle: [ref], lat, lng })}
    </div>
    <div class="hoja-mas">
      ${foco_?.cercanasIds.has(o.id) ? aviso(`Está cerca de una de tus ${foco_.nivel === 'rojo' ? 'atrasadas' : 'por vencer'}: aprovecha y hazla de paso.`) : ''}
      ${o.ubicacionAprox && !o.coordCorregida ? aviso(porPadron
        ? `<b>Ubicación aproximada</b>: junto al ${esc(o.ubicacionNivel || 'punto de referencia')}. Guíate por la referencia; estando en el sitio, corrige la ubicación.`
        : `<b>Ubicación aproximada</b>${o.ubicacionNivel ? ` (a nivel de ${esc(o.ubicacionNivel)})` : ''}: sacada de la dirección. Guíate por la dirección y la referencia; estando en el sitio, corrige la ubicación.`) : ''}
      ${visitas.map(x => aviso(`<b>Sin acceso</b> · ${fmt(x.fecha)} · ${esc(x.tecnico || '')}${x.observacion ? '<br>' + esc(x.observacion) : ''}`, 'warn')).join('')}
      ${lista([
        ref.length > 60 ? ['Referencia', ref] : null,
        ['Tipo', o.claseActividad],
        role_ !== 'tecnico' ? ['Asignada a', (o.asignadoNombre || 'Nadie') + (o.asignacionManual ? ' (reasignada en la app)' : '')] : null,
        o.coordCorregida ? ['Ubicación corregida', [o.corregidaPor, o.fechaCorreccion ? fmt(o.fechaCorreccion) : ''].filter(Boolean).join(' · ') || 'Sí'] : null,
        ['Teléfono', telefono(o.telefono)],
      ])}
      ${accesos(actua ? [{ icono: 'gps', texto: 'Corregir ubicación con mi GPS', clic: `window.__fbMapa.gps('${o.id}')` }] : [])}
    </div>
    </div>
    <div class="hoja-pie">
      ${actua || role_ !== 'tecnico' ? `<div class="fm-fila">
        ${actua ? `<button class="fm-btn marca" onclick="window.__fbMapa.resultado('${o.id}')">${icono('check', 18, 2.8)}Resultado</button>` : ''}
        ${role_ !== 'tecnico' ? `<button class="fm-btn${actua ? '' : ' marca'}" onclick="window.__fbMapa.reasignar('${o.id}')">${icono('persona')}Reasignar</button>` : ''}
      </div>` : ''}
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
  document.getElementById('fbm-zona-ctrl').style.display = '';
  barra_?.ocultar(true);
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
  barra_?.ocultar(false);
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
  const filtrado = barra_?.hayFiltro();
  const txt = document.getElementById('fbm-zona-txt');
  if (txt) txt.innerHTML = zonaPts_.length < 3
    ? `Toca el mapa para marcar las esquinas de la zona${zonaPts_.length ? ` (${zonaPts_.length} de al menos 3)` : ''}.`
    : `<b>${n} ${n === 1 ? 'orden abierta' : 'órdenes abiertas'}</b> dentro de la zona${filtrado ? ' (con el filtro activo)' : ''}. Sigue tocando para ajustarla.`;
  const asig = document.getElementById('fbm-zona-asignar');
  if (asig) { asig.disabled = !n; asig.textContent = n ? `Asignar ${n}` : 'Asignar'; }
  const desh = document.getElementById('fbm-zona-deshacer');
  if (desh) desh.disabled = !zonaPts_.length;
}

function asignarZona() {
  const lista = ordenesEnZona();
  if (!lista.length) return;
  tecnicosActivos(db).then(l => { tecnicos_ = l.filter(u => u.asignacionActual?.area === AREA); })
    .catch(() => {})
    .then(() => abrirReasignar(lista, session_, tecnicos_, () => terminarZona(), { abiertas: ordenes_, festivos: cfg_.festivosSet }));
}
