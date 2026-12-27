/**
 * js/tablero.js
 * Inicio del técnico "Tablero": meta de hoy, un mapa pequeño con lo pendiente
 * cerca y cuadros (lo urgente del área, despachos por aceptar, vehículo y la
 * semana). Lo usan Cambios, Caracterización, AMI, Reclamos, Consulta
 * (views/home.js) y Factibilidades (views/factibilidades.js).
 *
 * La pantalla entrega datos crudos; aquí se escapan los textos.
 * El cuadro del vehículo (#tb-veh) lo llena js/revision_vehiculo.js y el de los
 * despachos (#tb-mat) views/home.js, los dos con ponerCuadro().
 */
import { escapeHtml } from './ui.js';
import { crearCapaBase } from './capa_mapa.js';
import { distanciaM } from './transformadores.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const ICO = {
  alerta: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  caja:   '<path d="M21 16V8l-9-5-9 5v8l9 5z"/><polyline points="3 8 12 13 21 8"/><line x1="12" y1="13" x2="12" y2="21"/>',
  camion: '<path d="M4 17H2v-5h9V7h5.5l3.5 5h1a1 1 0 011 1v4h-1"/><path d="M8.5 17h7"/><path d="M13 7v5h7"/><circle cx="6.2" cy="17.5" r="2.2"/><circle cx="17.8" cy="17.5" r="2.2"/>',
  moto:   '<circle cx="5" cy="16" r="3"/><circle cx="19" cy="16" r="3"/><path d="M7.5 14h5l4-4H6m1.5 4l4-4"/><path d="M13 6h2l1.5 3l2 4"/>',
  check:  '<polyline points="20 6 9 17 4 12"/>',
  reloj:  '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
  retiro: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  mes:    '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
};
const ic = (k, n = 19) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[k] || ICO.check}</svg>`;

const arco = (n, meta) => {
  const p = meta ? Math.min(100, Math.round(n / meta * 100)) : 0;
  return `<div class="tb-arco"><svg viewBox="0 0 200 112" aria-hidden="true"><path class="md-trk" d="M16 102 A84 84 0 0 1 184 102" pathLength="100"/>${p ? `<path class="md-prg" d="M16 102 A84 84 0 0 1 184 102" pathLength="100" style="--p:${p}"/>` : ''}</svg>
    <b>${n}${meta ? `<small> / ${meta}</small>` : ''}</b></div>`;
};

/** Metros en texto corto: "650 m", "1.2 km". */
const lejos = m => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);

/** Lunes 0:00 de esta semana. */
export function lunes(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7);
}

/** Llena un cuadro: { ico, tono: 'a'|'o'|'w'|'x'|'n', n, titulo, texto, clic }. */
export function ponerCuadro(el, { ico, tono = 'n', n = null, titulo = '', texto = '', clic = null }) {
  if (!el) return;
  el.innerHTML = `<div class="tb-ic ${tono}">${ic(ico, 20)}</div>
    ${n != null ? `<b class="tb-n">${esc(n)}</b>` : `<b class="tb-t">${esc(titulo)}</b>`}<span class="tb-s">${esc(texto)}</span>`;
  el.onclick = clic;
  el.disabled = !clic;
}

let mapa_ = null, vez_ = 0;
export function cerrarTablero() {
  vez_++;
  if (mapa_) { try { mapa_.remove(); } catch {} mapa_ = null; }
}

const iniciales = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(p => [...p][0] || '').join('').toUpperCase();

/** Posición del teléfono, solo si ya dio el permiso (el Inicio no lo pide). */
async function posicion() {
  try {
    const p = await navigator.permissions.query({ name: 'geolocation' });
    if (p.state !== 'granted') return null;
    return await new Promise(ok => navigator.geolocation.getCurrentPosition(
      x => ok({ lat: x.coords.latitude, lng: x.coords.longitude }), () => ok(null), { maximumAge: 120000, timeout: 6000 }));
  } catch { return null; }
}

/**
 * Pinta el tablero en `container`.
 * o: { etiqueta, mapa: bool, uno: bool (primer cuadro), semana: bool, medio: html, pie: html }
 */
export function crearTablero(container, o = {}) {
  cerrarTablero();
  const yo = vez_;
  container.innerHTML = `
    <div class="ds-view anim-up tb">
      <div id="home-despachos-slot"></div>
      <div class="tb-c tb-meta"><div class="tb-lbl">${esc(o.etiqueta || 'Meta de hoy')}</div><div class="tb-s">Cargando…</div></div>
      <div id="tb-avisos"></div>
      ${o.mapa ? '<div class="tb-ruta" hidden><div class="tb-mapa"></div><div class="tb-sobre"></div></div>' : ''}
      ${o.medio || ''}
      <div class="tb-cuadros">
        ${o.uno ? '<button type="button" class="tb-c tb-q" id="tb-uno" disabled><span class="tb-s">Cargando…</span></button>' : ''}
        <button type="button" class="tb-c tb-q" id="tb-mat" disabled><span class="tb-s">Cargando…</span></button>
        <button type="button" class="tb-c tb-q" id="tb-veh" disabled><span class="tb-s">Cargando…</span></button>
        ${o.semana ? '<div class="tb-c tb-sem"><div class="tb-lbl">Tu semana</div></div>' : ''}
      </div>
      ${o.pie || ''}
    </div>`;
  const $ = s => container.querySelector(s);
  const vivo = () => yo === vez_ && container.isConnected;
  let capa = null;

  return {
    vivo,
    uno: d => { if (vivo()) ponerCuadro($('#tb-uno'), d); },

    /** partes: [{ n, meta, nombre }] (una, o dos en Caracterización) · con: nombres de los compañeros (sin él, el área es individual) */
    meta({ partes, titulo, lineas = [], con = null }) {
      const el = $('.tb-meta');
      if (!vivo() || !el) return;
      const l = lineas.filter(Boolean).map(x => `<div class="tb-s">${esc(x)}</div>`).join('');
      const lbl = `<div class="tb-lbl">${esc(o.etiqueta || 'Meta de hoy')}</div>`;
      el.innerHTML = partes.length > 1
        ? `${lbl}<div class="tb-dos">${partes.map(p => `<div>${arco(p.n, p.meta)}<div class="tb-s">${esc(p.nombre)}</div></div>`).join('')}</div><div class="tb-t">${esc(titulo)}</div>${l}`
        : `<div class="tb-una">${arco(partes[0].n, partes[0].meta)}<div>${lbl}<div class="tb-t">${esc(titulo)}</div>${l}</div></div>`;
      // Con quién va: nombres grandes
      if (con) el.innerHTML += `<div class="tb-con"><div class="tb-lbl">Hoy vas con</div>${con.length
        ? `<div class="tb-gente">${con.map(x => `<div><i>${esc(iniciales(x))}</i><b>${esc(x)}</b></div>`).join('')}</div>`
        : '<div class="tb-s">Todavía no hay nadie asignado contigo</div>'}</div>`;
    },

    /** d: { puntos: [{ lat, lng, color, cuadro, urge, fuera }], total, uno, varios, ir } · fuera: no cuenta como la más cercana */
    async ruta(d) {
      const caja = $('.tb-ruta');
      if (!vivo() || !caja) return;
      const pts = d.puntos.map(p => ({ ...p, lat: parseFloat(p.lat), lng: parseFloat(p.lng) })).filter(p => isFinite(p.lat) && isFinite(p.lng) && (p.lat || p.lng));
      const conMapa = !!pts.length && !!window.L;
      caja.hidden = false;
      caja.classList.toggle('sin', !conMapa);
      const sobre = (tx) => {
        $('.tb-sobre').innerHTML = `<div class="tb-c"><b class="tb-t">${d.total ? `${d.total} ${esc(d.total === 1 ? d.uno : d.varios)}` : 'Sin pendientes'}</b><span class="tb-s">${esc(tx)}</span></div>
          ${d.total ? '<button type="button" class="tb-ir">Seguir ruta</button>' : ''}`;
        const b = $('.tb-ir');
        if (b) b.onclick = e => { e.stopPropagation(); d.ir(); };
      };
      sobre(d.total ? 'Toca para ver tu ruta' : 'Terminaste lo asignado');
      caja.onclick = d.total ? d.ir : null;
      if (mapa_) { mapa_.remove(); mapa_ = null; }
      if (!conMapa) return;
      const leerColor = () => getComputedStyle(container).getPropertyValue('--tema-acento').trim() || '#38bdf8';
      const color = leerColor(), delArea = [];
      const map = mapa_ = L.map($('.tb-mapa'), { zoomControl: false, attributionControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false,
        doubleClickZoom: false, boxZoom: false, keyboard: false, zoomAnimation: false, fadeAnimation: false, preferCanvas: true });
      const ver = l => map.fitBounds(L.latLngBounds(l.map(p => [p.lat, p.lng])), { paddingTopLeft: [26, 26], paddingBottomRight: [26, 88], maxZoom: 16, animate: false });
      ver(pts);
      capa = crearCapaBase(map, { keepBuffer: 0 }, 'calle');   // siempre calle, aunque el mapa grande esté en satélite
      const lienzo = L.canvas({ padding: 0.1 });
      const punto = (p, r, c, borde = 2) => L.circleMarker([p.lat, p.lng], { renderer: lienzo, radius: r, color: '#fff', weight: borde, fillColor: c, fillOpacity: 1, interactive: false }).addTo(map);
      const aro = (p, r, c) => L.circleMarker([p.lat, p.lng], { renderer: lienzo, radius: r, stroke: false, fillColor: c, fillOpacity: .24, interactive: false }).addTo(map);
      pts.filter(p => !p.urge).forEach(p => { const m = punto(p, 6, p.color || color); if (!p.color) delArea.push(m); });
      // El color del área entra con una transición de .6 s (@property): al terminar, y al cambiar de modo, se repintan
      const repintar = () => setTimeout(() => { if (mapa_ === map) { const c = leerColor(); delArea.forEach(m => m.setStyle({ fillColor: c })); } }, 700);
      repintar();
      window.addEventListener('modo-cambiado', repintar);
      map.on('unload', () => window.removeEventListener('modo-cambiado', repintar));
      pts.filter(p => p.urge).forEach(p => { aro(p, 12, '#ef4444'); punto(p, 6.5, '#ef4444'); });
      const pos = await posicion();
      if (!pos || !vivo() || map !== mapa_) return;
      const cerca = pts.filter(p => !p.fuera).map(p => ({ ...p, m: distanciaM(pos, p) })).sort((a, b) => a.m - b.m);
      aro(pos, 17, '#3b82f6'); punto(pos, 8, '#3b82f6', 3);
      if (!cerca.length) return;
      sobre(`La más cerca a ${lejos(cerca[0].m)}`);
      if (cerca[0].m < 40000) ver([pos, ...cerca.slice(0, 9)]);
    },

    /** fechas: lo hecho esta semana (Date). El fin de semana solo sale si hay algo o si es hoy. */
    semana(fechas) {
      const el = $('.tb-sem');
      if (!vivo() || !el) return;
      const ini = lunes(), hoy = (new Date().getDay() + 6) % 7, n = Array(7).fill(0);
      fechas.forEach(f => { if (f && f >= ini) { const i = (f.getDay() + 6) % 7; if (f - ini < 7.1 * 864e5) n[i]++; } });
      const dias = [0, 1, 2, 3, 4, 5, 6].filter(i => i < 5 || n[i] || i === hoy || (i === 5 && hoy === 6)), max = Math.max(1, ...n), total = n.reduce((a, b) => a + b, 0);
      el.innerHTML = `<div class="tb-lbl">Tu semana<em>${total}</em></div>
        <div class="tb-barras" role="img" aria-label="${dias.map(i => `${['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'][i]} ${n[i]}`).join(', ')}">${dias.map(i =>
          `<div class="${i === hoy ? 'hoy' : ''}"><i class="${n[i] ? '' : 'cero'}" style="height:${n[i] ? Math.round(10 + n[i] / max * 34) : 5}px"></i>${'LMMJVSD'[i]}</div>`).join('')}</div>`;
    },
  };
}
