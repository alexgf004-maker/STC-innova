/**
 * js/ui.js
 * Helpers de UI compartidos por todos los módulos.
 * toast, spinner de pantalla completa, confirmación.
 */

import { avisoError } from './aviso_error.js';

// ── Toast ─────────────────────────────────────────
let toastContainer = null;
document.addEventListener('DOMContentLoaded', () => {
  toastContainer = document.getElementById('toast-container');
});

/**
 * Muestra un toast.
 * @param {string} msg
 * @param {'ok'|'error'|'warn'} type
 * @param {number} duration ms
 */
// Aviso abajo (rediseño "Expresivo"): icono del estado, texto y una barra que
// marca el tiempo que le queda. Con `accion` ({ texto, fn }) muestra un botón,
// por ejemplo "Deshacer"; tocarlo ejecuta fn y cierra el aviso.
const ICO_TOAST = {
  ok: '<polyline points="20 6 9 17 4 12"/>',
  warn: '<line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
};
export function toast(msg, type = 'ok', duration = 3000, { accion = null } = {}) {
  if (type === 'error') return avisoError(msg);   // los errores bajan desde arriba (js/aviso_error.js)
  if (!toastContainer) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.style.setProperty('--dur', `${duration}ms`);
  el.innerHTML = `<div class="toast-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" width="15" height="15">${ICO_TOAST[type] || ICO_TOAST.ok}</svg></div><span></span><i class="toast-t"></i>`;
  el.querySelector('span').textContent = String(msg ?? '');
  let cerrado = false;
  const cerrar = () => {
    if (cerrado) return; cerrado = true;
    el.style.transition = 'opacity .3s ease, transform .3s ease';
    el.style.opacity = '0'; el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 300);
  };
  if (accion?.texto) {
    const b = document.createElement('button');
    b.className = 'toast-acc'; b.textContent = accion.texto;
    b.addEventListener('click', () => { try { accion.fn?.(); } finally { cerrar(); } });
    el.insertBefore(b, el.querySelector('.toast-t'));
  }
  toastContainer.appendChild(el);
  setTimeout(cerrar, duration);
}

// Escapa texto para insertarlo en innerHTML. Usar en todo texto que venga de
// usuarios (comentarios, observaciones, motivos, notas) o de archivos Excel.
// 'AAAA-MM-DD' de hoy en la hora del teléfono (toISOString da la fecha de Londres:
// después de las 6 de la tarde ya marcaba el día siguiente)
export function hoyLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Franjas bajo la barra superior ("Sin internet", "Tienes material por recibir"):
// van dentro de la página y empujan el contenido, pero los mapas se fijan a la
// pantalla. --avisos-h dice cuánto miden juntas para que los mapas bajen también.
const AVISOS = ['#aviso-version', '#aviso-conexion', '.am-franja'];
let avisosH_ = null;
function medirAvisos() {
  let h = 0;
  for (const sel of AVISOS) {
    const el = document.querySelector(sel);
    if (!el || !el.isConnected) continue;
    const cs = getComputedStyle(el);
    h += el.offsetHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
  }
  const v = `${Math.round(h)}px`;
  if (v === avisosH_) return;
  avisosH_ = v;
  document.documentElement.style.setProperty('--avisos-h', v);
  // El mapa abierto cambió de alto: Leaflet se reacomoda con el evento resize
  window.dispatchEvent(new Event('resize'));
}
export function vigilarAvisos() {
  const col = document.querySelector('.main-col');
  if (!col || col.__avisos) return;
  col.__avisos = true;
  new MutationObserver(medirAvisos).observe(col, { childList: true });
  window.addEventListener('resize', medirAvisos);
  medirAvisos();
}

export function escapeHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ── Spinner de topbar (botón refresh) ────────────
export function setRefreshLoading(loading) {
  const btn = document.getElementById('btn-refresh');
  if (!btn) return;
  const svg = btn.querySelector('svg');
  if (svg) svg.style.animation = loading ? 'spin .7s linear infinite' : '';
}

export function setupRefreshBtn(onRefresh) {
  const btn = document.getElementById('btn-refresh');
  if (!btn) return;
  btn.style.display = '';
  btn.addEventListener('click', async () => {
    setRefreshLoading(true);
    try { await onRefresh(); } finally { setRefreshLoading(false); }
  });
}

// ── Confirmación simple ───────────────────────────
/**
 * Dialog de confirmación nativo (reemplazable por sheet en el futuro).
 * @param {string} msg
 * @returns {boolean}
 */
export function confirm(msg) {
  return window.confirm(msg);
}

// ── Helpers de elementos ──────────────────────────
/**
 * Shorthand para querySelector.
 */
export const $ = (sel, ctx = document) => ctx.querySelector(sel);
export const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

/**
 * Genera iconos SVG de navegación.
 */
export function getNavIcon(name) {
  const icons = {
    home:   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`,
    zap:    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M2 12h2M20 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>`,
    bolt:   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    box:    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`,
    users:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg>`,
    list:   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
    map:    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>`,
    trend:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>`,
    alert:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
    truck:  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`,
  };
  return icons[name] || icons.home;
}

// ── Pestañas animadas ─────────────────────────────
// A toda barra de pestañas (.cambios-tabs / .area-tabs) se le agrega una
// píldora del color del área que se estira hacia la pestaña nueva y luego
// se encoge, como una gota; el contenido entra deslizándose de ese lado.
// Las vistas no cambian: siguen poniendo y quitando la clase "active" y
// aquí se observa ese cambio.
const SEL_PESTANA = '.cambios-tab, .area-tab';
const RE_CONTENIDO = /-(content|estado|resumen|lista)$/;

function prepararBarra(bar) {
  if (bar._pildora) return;
  const ind = document.createElement('i');
  ind.className = 'tab-pildora';
  bar.appendChild(ind);
  bar.classList.add('tabs-anim');
  const st = bar._pildora = { ind, act: -1 };

  const colocar = anim => {
    const ps = [...bar.querySelectorAll(SEL_PESTANA)];
    const i = ps.findIndex(p => p.classList.contains('active'));
    if (i < 0) { ind.style.opacity = '0'; st.act = -1; return; }
    const p = ps[i];
    if (!p.offsetWidth) return;                         // barra oculta
    const l = p.offsetLeft, r = bar.clientWidth - l - p.offsetWidth;
    const mover = anim && st.act >= 0 && i !== st.act;
    if (mover) {
      // El borde que va adelante se mueve primero y el de atrás después.
      const ida = i > st.act, rap = '.28s cubic-bezier(.4,0,.2,1)', len = '.42s cubic-bezier(.4,0,.2,1)';
      ind.style.transition = ida ? `right ${rap}, left ${len} .12s` : `left ${rap}, right ${len} .12s`;
      // Al mapa no: va en position:fixed y, si se arma mientras el contenido
      // está desplazado (transform), Leaflet mide mal y queda descuadrado.
      if (p.dataset.tab !== 'mapa') deslizarContenido(bar, ida);
    } else {
      ind.style.transition = 'none';
    }
    ind.style.left = l + 'px';
    ind.style.right = r + 'px';
    ind.style.opacity = '1';
    st.act = i;
  };

  new MutationObserver(() => requestAnimationFrame(() => colocar(true)))
    .observe(bar, { attributes: true, attributeFilter: ['class'], subtree: true });
  if (window.ResizeObserver) new ResizeObserver(() => colocar(false)).observe(bar);
  requestAnimationFrame(() => colocar(false));
}

function deslizarContenido(bar, ida) {
  const cls = ida ? 'pestana-der' : 'pestana-izq';
  for (let el = bar.nextElementSibling; el; el = el.nextElementSibling) {
    if (!el.id || !RE_CONTENIDO.test(el.id) || el.querySelector('.leaflet-container')) continue;
    el.classList.remove('pestana-der', 'pestana-izq');
    void el.offsetWidth;
    el.classList.add(cls);
    const fin = e => { if (e.target !== el) return; el.classList.remove(cls); el.removeEventListener('animationend', fin); };
    el.addEventListener('animationend', fin);
  }
}

export function activarPestanasAnimadas(raiz) {
  if (!raiz) return;
  let pendiente = false;
  const buscar = () => {
    pendiente = false;
    raiz.querySelectorAll('.cambios-tabs:not(.tabs-anim), .area-tabs:not(.tabs-anim)').forEach(prepararBarra);
  };
  new MutationObserver(() => {
    if (!pendiente) { pendiente = true; requestAnimationFrame(buscar); }
  }).observe(raiz, { childList: true, subtree: true });
  buscar();
}

// ── Guardar sin señal ─────────────────────────────
// Sin señal, Firestore deja el cambio guardado en el teléfono y lo manda solo
// al volver la conexión, pero la promesa no termina hasta entonces: la
// pantalla se quedaba "Registrando…" sin confirmar y el técnico reintentaba
// (con material, duplicaba el consumo). Esto espera hasta `ms`; si no hubo
// respuesta del servidor, lo da por guardado en el teléfono y avisa.
// Un error que llegue antes (por ejemplo, permisos) se lanza igual que antes.
export async function guardarConEspera(promesa, ms = 4000) {
  let t;
  const r = await Promise.race([
    promesa.then(() => 'ok'),
    new Promise(res => { t = setTimeout(() => res('pendiente'), ms); }),
  ]);
  clearTimeout(t);
  if (r === 'pendiente') {
    toast('Sin señal: quedó guardado en el teléfono y se enviará solo al volver la conexión', 'warn', 6000);
    promesa.catch(err => toast('No se pudo enviar un cambio guardado sin señal: ' + err.message, 'error', 8000));
  }
  return r;
}
