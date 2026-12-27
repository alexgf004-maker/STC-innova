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
// Guíame (rediseño): rumbo del teléfono (brújula) y el transformador al que se va
let rumbo_ = null, guiaT_ = null, offBrujula_ = null;

// Rumbo de A a B en grados (0 = norte, 90 = este)
function rumboA(a, b) {
  const r = Math.PI / 180, f1 = a.lat * r, f2 = b.lat * r, dl = (b.lng - a.lng) * r;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}
const PUNTOS_CARD = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
const haciaTxt = g => PUNTOS_CARD[Math.round(g / 45) % 8];

function pararBrujula() { if (offBrujula_) { offBrujula_(); offBrujula_ = null; } rumbo_ = null; }
// La brújula: iPhone pide permiso (se llama desde un toque); sin sensor queda en null
async function iniciarBrujula() {
  pararBrujula();
  const D = window.DeviceOrientationEvent;
  if (!D) return false;
  try { if (typeof D.requestPermission === 'function' && (await D.requestPermission()) !== 'granted') return false; } catch { return false; }
  const al = e => {
    let h = null;
    if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === 'number') h = (360 - e.alpha) % 360;
    if (h == null) return;
    rumbo_ = h; actualizarGuia();
  };
  const ev = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  window.addEventListener(ev, al);
  offBrujula_ = () => window.removeEventListener(ev, al);
  return true;
}

function actualizarGuia() {
  const el = cont_?.querySelector('#tr-guia');
  if (!el || !guiaT_) return;
  if (!pos_) { el.querySelector('.tr-guia-m').textContent = 'Buscando tu ubicación…'; return; }
  const d = distanciaM(pos_, guiaT_), b = rumboA(pos_, guiaT_);
  const giro = rumbo_ == null ? b : (b - rumbo_ + 360) % 360;
  el.querySelector('.tr-guia-flecha').style.transform = `rotate(${giro}deg)`;
  el.querySelector('.tr-guia-m').textContent = d < 15 ? '¡Llegaste! Está aquí cerca' : `${fmtDist(d)} hacia el ${haciaTxt(b)}`;
  el.querySelector('.tr-guia-s').textContent = rumbo_ == null
    ? 'Sin brújula: la flecha apunta respecto al norte (arriba = norte).'
    : `Sigue la flecha · precisión del GPS ±${Math.round(pos_.precision || 0)} m`;
  el.classList.toggle('llegaste', d < 15);
}

// Radar: los cercanos alrededor tuyo (arriba = norte), a escala del más lejano
function radarHtml(lista) {
  if (!pos_ || !lista.length) return '';
  const top = lista.slice(0, 8), max = Math.max(...top.map(t => t.distancia ?? distanciaM(pos_, t)), 50);
  const R = 120;
  const puntos = top.map((t, i) => {
    const d = t.distancia ?? distanciaM(pos_, t), b = rumboA(pos_, t) * Math.PI / 180, r = 14 + (R - 22) * (d / max);
    const x = R + r * Math.sin(b), y = R - r * Math.cos(b);
    return `<g class="tr-radar-p" data-cod="${esc(t.codigo)}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle r="${i ? 7 : 9}"/><text y="-12" text-anchor="middle">${esc(t.codigo)}</text></g>`;
  }).join('');
  return `<div class="tr-radar">
    <svg viewBox="0 0 ${R * 2} ${R * 2}" role="img" aria-label="Radar de transformadores cercanos">
      <circle class="tr-radar-a" cx="${R}" cy="${R}" r="${R - 2}"/><circle class="tr-radar-a" cx="${R}" cy="${R}" r="${(R - 2) * 2 / 3}"/><circle class="tr-radar-a" cx="${R}" cy="${R}" r="${(R - 2) / 3}"/>
      <line class="tr-radar-a" x1="${R}" y1="4" x2="${R}" y2="${R * 2 - 4}"/><line class="tr-radar-a" x1="4" y1="${R}" x2="${R * 2 - 4}" y2="${R}"/>
      <text class="tr-radar-n" x="${R}" y="16" text-anchor="middle">N</text>
      ${puntos}
      <circle class="tr-radar-yo" cx="${R}" cy="${R}" r="7"/>
    </svg>
    <div class="tr-radar-esc">Borde: ${fmtDist(max)}</div>
  </div>`;
}

export function cleanup() {
  clearTimeout(tmBuscar_);
  pararGps();
  pararBrujula(); guiaT_ = null;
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
  // Rediseño "Radar": si el teléfono ya dio permiso de ubicación, el radar de
  // los cercanos sale solo al entrar (sin permiso, queda el botón para pedirlo)
  try {
    const st = await navigator.permissions?.query({ name: 'geolocation' });
    if (st?.state === 'granted' && cont_ && !q.value.trim()) buscarCercanos();
  } catch {}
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

function pintarLista(titulo, lista, vacio, conRadar = false) {
  vista_ = 'buscar';
  pararBrujula(); guiaT_ = null;
  if (map_) { try { map_.remove(); } catch {} map_ = null; }
  const res = cont_?.querySelector('#tr-res');
  if (!res) return;
  res.innerHTML = lista.length
    ? `${titulo ? `<div class="tr-titulo">${titulo}</div>` : ''}${conRadar ? radarHtml(lista) : ''}<div class="flex-col gap-6">${lista.map(tarjeta).join('')}</div>`
    : (vacio ? `<div class="tr-vacio">${vacio}</div>` : '');
  res.querySelectorAll('.tr-item, .tr-radar-p').forEach(b => b.addEventListener('click', () => verDetalle(idx_.porCodigo.get(b.dataset.cod))));
}

function pintarBusqueda(texto) {
  if (!idx_) return;
  const t = String(texto || '').trim();
  if (!t && pos_) { pintarLista('Los más cercanos a ti', cercanos(idx_, pos_, 15), 'No hay transformadores en el padrón.', true); return; }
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
      actualizarGuia();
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
    pintarLista(`Los más cercanos a ti (precisión ±${Math.round(p.precision)} m)`, cercanos(idx_, p, 15), 'No hay transformadores en el padrón.', true);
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
        <div class="tr-guia" id="tr-guia">
          <div class="tr-guia-rosa"><svg class="tr-guia-flecha" viewBox="0 0 60 60" aria-hidden="true"><path d="M30 6 L44 46 L30 38 L16 46 Z"/></svg></div>
          <div style="min-width:0"><div class="tr-guia-m">Toca Guíame para que la flecha te lleve</div><div class="tr-guia-s">Usa el GPS y la brújula del teléfono.</div></div>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="btn-action outline" id="tr-guiame" style="flex:1;width:auto">${svg(ICO.gps, 15)} Guíame</button>
          <button class="btn-primary" id="tr-navegar" style="flex:1">${svg(ICO.nav, 15)} Google Maps</button>
          <button class="btn-action outline" id="tr-copiar" style="flex:0 0 48px;width:48px;padding:0" title="Copiar coordenadas" aria-label="Copiar coordenadas">${svg(ICO.copiar, 16)}</button>
        </div>
      </div>
    </div>`;
  res.querySelector('#tr-volver').onclick = () => pintarBusqueda(cont_.querySelector('#tr-q').value);
  guiaT_ = t;
  if (pos_) actualizarGuia();
  res.querySelector('#tr-guiame').onclick = async () => {
    const hay = await iniciarBrujula();   // dentro del toque: el iPhone pide permiso aquí
    if (!pos_ || gpsId_ == null) { try { await pedirPosicion(); } catch (err) { toast(err.message, 'warn', 5000); } }
    actualizarGuia();
    if (!hay) toast('Este teléfono no da la brújula: la flecha apunta respecto al norte.', 'warn', 5000);
  };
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
