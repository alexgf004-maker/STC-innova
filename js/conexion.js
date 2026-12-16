/**
 * js/conexion.js
 * Aviso de "sin internet" en todas las pantallas (oficina y técnicos).
 *
 * Sin internet la app sigue mostrando la última copia guardada en el equipo
 * (persistencia de Firestore) y no se notaba: la oficina veía órdenes como
 * abiertas que los técnicos ya habían cerrado. Con esta franja se sabe que lo
 * que se ve puede no estar al día; al volver la conexión se quita sola y los
 * datos se ponen al día solos.
 *
 * navigator.onLine solo dice si hay red (wifi o datos), no si hay internet:
 * con red se comprueba pidiendo una respuesta vacía a Google (generate_204,
 * sin caché). Hacen falta 2 fallas seguidas para mostrar el aviso, así una
 * señal lenta no lo hace parpadear.
 */

const PRUEBA_URL = 'https://www.gstatic.com/generate_204';
const ESPERA_MS = 10000;          // cuánto se espera la respuesta de la prueba
const CADA_MS_EN_LINEA = 60000;   // con internet: revisar cada minuto
const CADA_MS_SIN = 15000;        // sin internet: revisar seguido para quitar el aviso pronto
const ID = 'aviso-conexion';

let sinInternet_ = false, fallas_ = 0, timer_ = null, probando_ = false;

async function hayInternet() {
  if (!navigator.onLine) return false;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const tm = setTimeout(() => ctrl && ctrl.abort(), ESPERA_MS);
  try {
    await fetch(`${PRUEBA_URL}?t=${Date.now()}`, { mode: 'no-cors', cache: 'no-store', signal: ctrl?.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(tm);
  }
}

function pintar() {
  let el = document.getElementById(ID);
  if (!sinInternet_) { if (el) el.remove(); return; }
  if (el) return;
  el = document.createElement('div');
  el.id = ID;
  el.className = 'aviso-conexion';
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><line x1="2" y1="2" x2="22" y2="22"/><path d="M8.5 16.5a5 5 0 017 0"/><path d="M2 8.82a15 15 0 014.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 012.22 1.68"/><path d="M5 13a10 10 0 015.24-2.76"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
    <span><strong>Sin internet:</strong> lo que ves puede no estar al día. Se actualiza solo al volver la conexión.</span>`;
  const top = document.getElementById('topbar');
  if (top) top.insertAdjacentElement('afterend', el);
  else document.body.prepend(el);
}

function programar() {
  clearTimeout(timer_);
  if (document.visibilityState === 'hidden') return;   // en segundo plano no se revisa
  // Tras una falla (o sin internet) se revisa seguido: así el aviso sale o se quita pronto
  timer_ = setTimeout(revisar, sinInternet_ || fallas_ ? CADA_MS_SIN : CADA_MS_EN_LINEA);
}

async function revisar() {
  if (probando_) return;
  probando_ = true;
  try {
    if (!navigator.onLine) { fallas_ = 2; }
    else fallas_ = (await hayInternet()) ? 0 : fallas_ + 1;
    const antes = sinInternet_;
    sinInternet_ = fallas_ >= 2;
    pintar();
    if (antes && !sinInternet_) document.dispatchEvent(new CustomEvent('conexion-de-vuelta'));
  } finally {
    probando_ = false;
    programar();
  }
}

/** Arranca el aviso. Se llama una vez al abrir la app. */
export function iniciarAvisoConexion() {
  window.addEventListener('offline', () => { fallas_ = 2; sinInternet_ = true; pintar(); programar(); });
  window.addEventListener('online', () => { fallas_ = 0; revisar(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisar(); else clearTimeout(timer_); });
  revisar();
}

/** ¿Está mostrándose el aviso? (para pantallas que quieran decirlo también). */
export const estaSinInternet = () => sinInternet_;
