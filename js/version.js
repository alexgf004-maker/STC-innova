/**
 * js/version.js
 * Aviso de "hay una versión nueva" en la app abierta.
 *
 * La app abierta sigue con el código que cargó: si se publica un cambio, el
 * técnico que la dejó abierta desde la mañana no lo recibe hasta que la
 * cierra (y con reglas nuevas, algo puede fallarle). Aquí se compara el
 * version.json publicado con el que había al abrir; si cambió, sale una
 * franja con el botón "Actualizar" (no se recarga sola: podría estar llenando
 * algo).
 *
 * AL PUBLICAR: cambiar el texto de version.json (fecha y número). Si se
 * olvida, no pasa nada malo: solo no sale el aviso.
 */

const CADA_MS = 10 * 60 * 1000;   // revisar cada 10 minutos con la app a la vista
const ID = 'aviso-version';

let inicial_ = null, timer_ = null, mostrado_ = false;

async function leerVersion() {
  try {
    // Siempre la misma dirección (sin ?t=): el Service Worker guarda una copia por
    // dirección y con una distinta cada vez se llenaría su caché.
    const r = await fetch(new URL('version.json', location.href), { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.version ? String(j.version) : null;
  } catch {
    return null;   // sin señal: se revisa en la siguiente vuelta
  }
}

function pintar() {
  if (mostrado_ || document.getElementById(ID)) return;
  mostrado_ = true;
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'aviso-version';
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>
    <span><strong>Versión nueva de la app.</strong> Actualiza cuando termines lo que estás haciendo.</span>
    <button type="button" class="aviso-version-btn">Actualizar</button>`;
  el.querySelector('button').onclick = () => location.reload();
  const top = document.getElementById('topbar');
  if (top) top.insertAdjacentElement('afterend', el);
  else document.body.prepend(el);
}

async function revisar() {
  clearTimeout(timer_);
  if (document.visibilityState === 'hidden' || mostrado_) return;
  const v = await leerVersion();
  if (v) {
    if (inicial_ == null) inicial_ = v;
    else if (v !== inicial_) { pintar(); return; }
  }
  timer_ = setTimeout(revisar, CADA_MS);
}

/** ¿Se publicó una versión desde que se abrió la app? (al terminar un mantenimiento) */
export async function hayVersionNueva() {
  if (inicial_ == null) return false;
  const v = await leerVersion();
  return !!v && v !== inicial_;
}

/** Lo llama app.js al entrar. */
export function iniciarAvisoVersion() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') revisar(); else clearTimeout(timer_);
  });
  revisar();
}
