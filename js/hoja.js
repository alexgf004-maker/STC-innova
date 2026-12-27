/**
 * js/hoja.js
 * Ventana (hoja) con el diseño nuevo: encabezado con etiqueta, título y X;
 * cuerpo que se desplaza y pie fijo con el botón principal. En el teléfono
 * sale desde abajo; en PC, centrada.
 *
 * abrirHoja(id, { etiqueta, titulo, sub, cuerpo, pie, alCerrar }) -> elemento
 * cerrarHoja(id)   ·   hojaHtml(id, {...}) para las que ya van en la vista
 * etiqueta, titulo y sub se escapan aquí; cuerpo y pie son HTML ya escapado.
 */
import { escapeHtml } from './ui.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const ico = (d, n, w = 2.2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const X = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';
const CHECK = '<polyline points="20 6 9 17 4 12"/>';
const CANDADO = '<rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 018 0v4"/>';
export const CHECK_HOJA = ico(CHECK, 13, 3.4);

export const cabezaHoja = ({ etiqueta, titulo, sub }) => `
  <div class="sheet-handle"></div>
  <div class="hj-cab"><div>${etiqueta ? `<div class="tb-lbl">${esc(etiqueta)}</div>` : ''}<div class="hj-tit">${esc(titulo)}</div>${sub ? `<div class="hj-sub">${esc(sub)}</div>` : ''}</div>
    <button type="button" class="hj-x" data-cerrar aria-label="Cerrar">${ico(X, 17)}</button></div>`;

export const hojaHtml = (id, o) => `
  <div class="sheet-backdrop" id="${id}">
    <div class="sheet hj" role="dialog" aria-modal="true" aria-label="${esc(o.titulo)}">
      ${cabezaHoja(o)}
      <div class="sheet-body" id="${id}-body">${o.cuerpo || ''}</div>
      ${o.pie ? `<div class="hj-pie">${o.pie}</div>` : ''}
    </div>
  </div>`;

export function abrirHoja(id, o) {
  document.getElementById(id)?.remove();
  document.body.insertAdjacentHTML('beforeend', hojaHtml(id, o));
  const sh = document.getElementById(id);
  sh.addEventListener('click', e => { if (e.target === sh || e.target.closest('[data-cerrar]')) (o.alCerrar || (() => cerrarHoja(id)))(); });
  requestAnimationFrame(() => sh.classList.add('open'));
  return sh;
}

export function cerrarHoja(id) {
  const sh = document.getElementById(id);
  if (!sh) return;
  sh.classList.remove('open');
  setTimeout(() => sh.remove(), 250);
}

// ── Botones grandes de resultado (Factible / No factible / Sin acceso) ──
const TONO = { ok: ['#22c55e', CHECK], crit: ['#ef4444', X], warn: ['#f59e0b', CANDADO] };
/** opciones: [[clave, { texto, pill }]] · elegido: clave o null */
export const botonesResultado = (opciones, elegido = null) => `<div class="hj-res" style="--n:${opciones.length}">${opciones.map(([k, r]) =>
  `<button type="button" class="hj-op ${k === elegido ? 'on' : ''}" data-val="${esc(k)}" aria-pressed="${k === elegido}" style="--c:${TONO[r.pill][0]}"><span>${ico(TONO[r.pill][1], 24, 2.5)}</span>${esc(r.texto)}</button>`).join('')}</div>`;

/** Una sola opción marcada dentro de `raiz`; avisa con el botón elegido. */
export function elegirUno(raiz, selector, alElegir) {
  const todos = [...raiz.querySelectorAll(selector)];
  todos.forEach(b => b.onclick = () => {
    todos.forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    alElegir(b);
  });
}
