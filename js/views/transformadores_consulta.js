/**
 * js/views/transformadores_consulta.js
 * Pantalla del técnico de consulta de transformadores (Caracterización, destino
 * "Consulta transformadores", ver js/transformadores.js). Es lo único que ve en
 * Caracterización: buscar un transformador por código, los más cercanos a
 * donde está, y el punto en el mapa con "Navegar" (Google Maps).
 * La revisión del vehículo del día la pide el router antes de abrir esta
 * pantalla (igual que a las parejas).
 */
import { toast, escapeHtml } from '../ui.js';
import { cargarTransformadores, buscarTransformadores, cercanos, distanciaM } from '../transformadores.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  buscar: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  gps: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  copiar: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>',
  volver: '<polyline points="15 18 9 12 15 6"/>',
};
const fmtDist = m => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);

let cont_ = null, idx_ = null, pos_ = null, map_ = null, tmBuscar_ = null, gpsId_ = null, vista_ = 'buscar';

export function cleanup() {
  clearTimeout(tmBuscar_);
  pararGps();
  if (map_) { try { map_.remove(); } catch {} map_ = null; }
  cont_ = null;
}

function pararGps() {
  if (gpsId_ != null && navigator.geolocation) navigator.geolocation.clearWatch(gpsId_);
  gpsId_ = null;
}

export async function init(container) {
  cleanup();
  cont_ = container;
  vista_ = 'buscar';
  container.innerHTML = `
    <div class="ds-view anim-up tr-consulta">
      <div style="margin-bottom:14px">
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Transformadores</div>
        <div style="font-size:12.5px;color:var(--text-3);margin-top:4px">Consulta de ubicación · Caracterización</div>
      </div>
      <div class="tr-buscador">
        <span class="tr-buscador-ico">${svg(ICO.buscar, 18)}</span>
        <input class="form-input" id="tr-q" type="search" inputmode="text" autocomplete="off" autocapitalize="characters" placeholder="Código: CT11034, DS101383…" disabled/>
      </div>
      <button class="btn-action outline" id="tr-cerca" style="margin-top:10px;width:100%" disabled>${svg(ICO.gps, 15)} Los más cercanos a mí</button>
      <div id="tr-estado" style="font-size:11.5px;color:var(--text-3);margin:10px 2px 0">Cargando el padrón de transformadores…</div>
      <div id="tr-res" style="margin-top:12px"></div>
    </div>`;
  const q = container.querySelector('#tr-q');
  q.oninput = () => { clearTimeout(tmBuscar_); tmBuscar_ = setTimeout(() => pintarBusqueda(q.value), 150); };
  q.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(tmBuscar_); pintarBusqueda(q.value); q.blur(); } };
  container.querySelector('#tr-cerca').onclick = buscarCercanos;

  try {
    idx_ = await cargarTransformadores();
  } catch (err) {
    if (!cont_) return;
    estado(err?.code === 'permission-denied'
      ? 'Tu usuario todavía no tiene permiso para leer el padrón de transformadores. Avísale a la coordinación.'
      : `No se pudo cargar el padrón: ${esc(err.message)}. Revisa tu conexión y vuelve a entrar.`, '#f87171');
    return;
  }
  if (!cont_) return;
  if (!idx_) { estado('La oficina todavía no sube el padrón de transformadores. Avísale a la coordinación.', '#fbbf24'); return; }
  const f = idx_.actualizadoEn;
  estado(`${idx_.lista.length.toLocaleString('es-SV')} transformadores`
    + (f ? ` · padrón del ${f.toLocaleDateString('es-SV', { day: 'numeric', month: 'short', year: 'numeric' })}` : '')
    + (idx_.sinConexion ? ' · sin señal: usando la copia del teléfono' : ''));
  q.disabled = false;
  container.querySelector('#tr-cerca').disabled = false;
  pintarBusqueda(q.value);
}

function estado(html, color) {
  const el = cont_?.querySelector('#tr-estado');
  if (!el) return;
  el.innerHTML = html;
  el.style.color = color || 'var(--text-3)';
}

function tarjeta(t) {
  const d = t.distancia ?? (pos_ ? distanciaM(pos_, t) : null);
  return `<button class="tr-item" data-cod="${esc(t.codigo)}">
    <div style="flex:1;min-width:0;text-align:left">
      <div class="tr-cod">${esc(t.codigo)}</div>
      ${t.desc ? `<div class="tr-sub">${esc(t.desc)}</div>` : ''}
    </div>
    ${d != null ? `<span class="tr-dist">${fmtDist(d)}</span>` : ''}
  </button>`;
}

function pintarLista(titulo, lista, vacio) {
  vista_ = 'buscar';
  if (map_) { try { map_.remove(); } catch {} map_ = null; }
  const res = cont_?.querySelector('#tr-res');
  if (!res) return;
  res.innerHTML = lista.length
    ? `${titulo ? `<div class="tr-titulo">${titulo}</div>` : ''}<div class="flex-col gap-6">${lista.map(tarjeta).join('')}</div>`
    : (vacio ? `<div class="tr-vacio">${vacio}</div>` : '');
  res.querySelectorAll('.tr-item').forEach(b => b.onclick = () => verDetalle(idx_.porCodigo.get(b.dataset.cod)));
}

function pintarBusqueda(texto) {
  if (!idx_) return;
  const t = String(texto || '').trim();
  if (!t) { pintarLista('', [], 'Escribe el código del transformador (completo o el inicio). También puedes ver los más cercanos a donde estás.'); return; }
  const lista = buscarTransformadores(idx_, t);
  pintarLista(lista.length >= 30 ? 'Primeros 30: escribe más del código para afinar' : '', lista,
    `No se encontró "${esc(t)}". Revisa el código (por ejemplo CT11034 o DS101383).`);
}

// Posición del teléfono: se pide una vez y se sigue actualizando mientras se usa
function pedirPosicion() {
  return new Promise((ok, mal) => {
    if (!navigator.geolocation) { mal(new Error('Este teléfono no tiene GPS disponible.')); return; }
    let primero = true;
    pararGps();
    gpsId_ = navigator.geolocation.watchPosition(p => {
      pos_ = { lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy };
      if (primero) { primero = false; ok(pos_); }
    }, e => { if (primero) { primero = false; mal(new Error(e.code === 1 ? 'Permite el acceso a la ubicación para esta app.' : 'El GPS no responde. Sal a cielo abierto e intenta de nuevo.')); } },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
  });
}

async function buscarCercanos() {
  if (!idx_) return;
  const btn = cont_.querySelector('#tr-cerca');
  btn.disabled = true;
  const txt = btn.innerHTML;
  btn.innerHTML = '<div class="spinner"></div>';
  try {
    const p = await pedirPosicion();
    if (!cont_) return;
    cont_.querySelector('#tr-q').value = '';
    pintarLista(`Los más cercanos a ti (precisión ±${Math.round(p.precision)} m)`, cercanos(idx_, p, 15), 'No hay transformadores en el padrón.');
  } catch (err) {
    toast(err.message, 'warn', 5000);
  } finally {
    if (cont_) { btn.disabled = false; btn.innerHTML = txt; }
  }
}

function verDetalle(t) {
  if (!t || !cont_) return;
  vista_ = 'detalle';
  const res = cont_.querySelector('#tr-res');
  const d = pos_ ? distanciaM(pos_, t) : null;
  const coords = `${t.lat.toFixed(6)}, ${t.lng.toFixed(6)}`;
  res.innerHTML = `
    <button class="tr-volver" id="tr-volver">${svg(ICO.volver, 15)} Volver a la lista</button>
    <div class="ds-card" style="padding:0;overflow:hidden;margin-top:8px">
      <div id="tr-mapa" style="height:260px;background:#0b1220"></div>
      <div style="padding:14px 15px">
        <div style="display:flex;align-items:center;gap:8px">
          <div class="tr-cod" style="font-size:20px;flex:1">${esc(t.codigo)}</div>
          ${d != null ? `<span class="tr-dist">a ${fmtDist(d)}</span>` : ''}
        </div>
        ${t.desc ? `<div class="tr-sub" style="font-size:13px;margin-top:2px">${esc(t.desc)}</div>` : ''}
        ${t.extra ? `<div style="font-size:12.5px;color:var(--text-2);margin-top:8px;line-height:1.5">${esc(t.extra)}</div>` : ''}
        <div style="font-size:12px;color:var(--text-3);margin-top:8px;font-family:monospace">${coords}</div>
        <div style="display:flex;gap:8px;margin-top:14px">
          <button class="btn-primary" id="tr-navegar" style="flex:1">${svg(ICO.nav, 15)} Navegar</button>
          <button class="btn-action outline" id="tr-copiar" style="flex:1;width:auto" title="Copiar coordenadas">${svg(ICO.copiar, 15)} Copiar</button>
        </div>
      </div>
    </div>`;
  res.querySelector('#tr-volver').onclick = () => pintarBusqueda(cont_.querySelector('#tr-q').value);
  res.querySelector('#tr-navegar').onclick = () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${t.lat},${t.lng}`, '_blank');
  res.querySelector('#tr-copiar').onclick = async () => {
    try { await navigator.clipboard.writeText(coords); toast('Coordenadas copiadas', 'ok'); }
    catch { window.prompt('Copia las coordenadas:', coords); }
  };
  res.scrollIntoView({ block: 'start', behavior: 'smooth' });
  pintarMapa(t);
}

function pintarMapa(t) {
  if (map_) { try { map_.remove(); } catch {} map_ = null; }
  if (typeof L === 'undefined') { const m = cont_.querySelector('#tr-mapa'); if (m) m.style.display = 'none'; return; }
  map_ = L.map('tr-mapa', { center: [t.lat, t.lng], zoom: 18, zoomControl: false, attributionControl: false });
  L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    maxZoom: 20, errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  }).addTo(map_).on('tileerror', () => {});
  L.control.zoom({ position: 'bottomright' }).addTo(map_);
  L.marker([t.lat, t.lng], { icon: L.divIcon({ className: '', html: `<div class="tr-pin"><span>${esc(t.codigo)}</span></div>`, iconSize: [0, 0] }) }).addTo(map_);
  if (pos_) {
    L.circleMarker([pos_.lat, pos_.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#3b82f6', fillOpacity: 1 }).addTo(map_);
    if (distanciaM(pos_, t) < 20000) map_.fitBounds([[t.lat, t.lng], [pos_.lat, pos_.lng]], { padding: [40, 40], maxZoom: 18 });
  }
  setTimeout(() => map_?.invalidateSize(), 60);
}
