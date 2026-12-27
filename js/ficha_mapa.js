/**
 * ficha_mapa.js — Lo que se ve dentro de la ventana de la orden en los mapas
 * (diseño "Placa del medidor"). Mismas piezas para Cambios, Caracterización y
 * Factibilidades; cada una devuelve HTML y YA escapa los textos que recibe:
 *
 *   cabeza({ titulo, sub })            cliente y, debajo, WO · NC · estado
 *   placa({ etiqueta, numero, detalle, color })   el dato que se compara en campo
 *   lugar({ direccion, detalle, lat, lng })       dirección con el botón "Ir"
 *   lista([[nombre, valor], ...])      los demás datos, una línea cada uno
 *   accesos([{ icono, texto, clic, id, tono }])   acciones secundarias
 *   aviso(html, tono)                  ojo: este recibe HTML ya escapado
 *
 * En sub y lista un valor puede ser { html } si ya viene escapado.
 * "Ir" (data-ir) y la pista de deslizar los atiende js/hoja_mapa.js.
 */
import { escapeHtml } from './ui.js';

const TRAZOS = {
  nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  reloj: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  ayuda: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  cambio: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 014-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 01-4 4H3"/>',
  persona: '<path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  basura: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',
  medidor: '<rect x="4" y="3" width="16" height="18" rx="3"/><rect x="8" y="7" width="8" height="4" rx="1"/><line x1="12" y1="15" x2="12" y2="17"/>',
  gps: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  atras: '<polyline points="15 18 9 12 15 6"/>',
};
export const icono = (n, t = 18, g = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${g}" stroke-linecap="round" stroke-linejoin="round" width="${t}" height="${t}">${TRAZOS[n] || ''}</svg>`;

const txt = v => (v && typeof v === 'object' ? v.html || '' : escapeHtml(String(v ?? '')));
const hay = v => v != null && v !== '' && v !== false;
const PUNTO = '<i>·</i>';

export function cabeza({ titulo, sub = [] }) {
  return `<div class="fm-cab"><b>${txt(titulo || '—')}</b><div class="fm-sub">${sub.filter(hay).map(v => `<span>${txt(v)}</span>`).join(PUNTO)}</div></div>`;
}

export function placa({ etiqueta = 'Medidor', numero, detalle = [], color = '', ic = 'medidor' }) {
  const n = String(numero ?? '').trim();
  const det = detalle.filter(hay);
  return `<div class="fm-placa${ic === 'medidor' ? '' : ' plazo'}"${color ? ` style="--pl:${color}"` : ''}>
    <div class="fm-placa-et">${escapeHtml(etiqueta)}${icono(ic, 17)}</div>
    <div class="fm-placa-n${n.length > 11 ? ' largo' : ''}${n ? '' : ' vacio'}">${n ? escapeHtml(n) : 'Sin número'}</div>
    ${det.length ? `<div class="fm-placa-d">${det.map(v => `<span>${txt(v)}</span>`).join(PUNTO)}</div>` : ''}
  </div>`;
}

export function lugar({ direccion, detalle = [], lat, lng }) {
  const la = Number(lat), ln = Number(lng), ir = la && ln;
  const det = detalle.filter(hay);
  if (!direccion && !det.length && !ir) return '';
  return `<div class="fm-lugar"><div>${escapeHtml(direccion || 'Sin dirección')}${det.length ? `<small>${det.map(txt).join(' · ')}</small>` : ''}</div>
    ${ir ? `<button type="button" class="fm-ir" data-ir="${la},${ln}" aria-label="Navegar con Google Maps">${icono('nav', 16)}Ir</button>` : ''}</div>`;
}

export function lista(filas) {
  const f = filas.filter(x => x && hay(x[1]));
  return f.length ? `<dl class="fm-lista">${f.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${txt(v)}</dd></div>`).join('')}</dl>` : '';
}

export const telefono = t => (t ? { html: `<a href="tel:${escapeHtml(t)}">${escapeHtml(t)}</a>` } : '');

export function accesos(items) {
  const a = items.filter(Boolean);
  return a.length ? `<div class="fm-accesos">${a.map(x => `<button type="button"${x.id ? ` id="${x.id}"` : ''}${x.clic ? ` onclick="${escapeHtml(x.clic)}"` : ''} class="${x.tono || ''}">${icono(x.icono, 19)}<span>${escapeHtml(x.texto)}</span></button>`).join('')}</div>` : '';
}

export const aviso = (html, tono = '') => `<div class="mp-aviso ${tono}">${tono === 'warn' ? '' : icono('info', 15)}<span>${html}</span></div>`;

export const estado = (texto, tono = '') => ({ html: `<em class="fm-est ${tono}">${escapeHtml(texto)}</em>` });

export const metros = m => (!isFinite(m) ? '' : 'a ' + (m < 995 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`));
