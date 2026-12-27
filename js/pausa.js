/**
 * js/pausa.js
 * Modo mantenimiento de la app completa (config/app { maintenance: true }).
 * No confundir con el área Mantenimiento de subestaciones.
 *
 * - Al abrir la app: si está en mantenimiento, todos menos el admin ven la
 *   pantalla de los íconos (revisarPausa). Se abre sola cuando el admin quiere.
 * - A quien ya está adentro (vigilarPausa): sale un aviso arriba con 2 minutos
 *   para guardar y luego la misma pantalla. Si el admin se arrepiente antes,
 *   el aviso se quita.
 * - Al admin: hoja para encender o apagar y una tarjeta fija mientras dura.
 *
 * Sin señal NO se bloquea a nadie: solo cuenta lo que diga el servidor, nunca
 * la copia guardada en el teléfono.
 */
import { db } from './firebase.js';
import { toast } from './ui.js';
import { avisoError } from './aviso_error.js';
import { abrirHoja, cerrarHoja } from './hoja.js';
import { hayVersionNueva } from './version.js';

const PLAZO_MS = 2 * 60 * 1000;    // para guardar, a quien ya está adentro
const GRANDE_MS = 9000;            // el aviso empieza completo y luego se encoge
const FINAL_MS = 30000;            // y vuelve a crecer al final
const HOJA = 'hoja-pausa';

const svg = (d, n = 22, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}" aria-hidden="true">${d}</svg>`;
const RAYO = '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>';
const LLAVE = '<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>';
const GENTE = '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>';
// Los íconos que pasan de fondo: las partes de la app y lo que se usa en campo
const ICONOS = [
  LLAVE,
  '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-7H9v7H4a1 1 0 01-1-1z"/>',
  '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  '<path d="M9 18l-6 3V6l6-3 6 3 6-3v15l-6 3-6-3zM9 3v15M15 6v15"/>',
  '<path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>',
  '<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01"/>',
  RAYO,
  '<path d="M12 21s-7-6.5-7-12a7 7 0 0114 0c0 5.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  '<path d="M4 17v-6a8 8 0 0116 0v6M2 17h20M12 3v7"/>',
  '<path d="M3 16V8h11v8M14 11h4l3 3v2M6 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4zM8 17h7"/>',
  '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  '<path d="M9 11l3 3 8-8M20 12v7a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1h10"/>',
  '<path d="M7 3v6M17 3v6M5 9h14v3a7 7 0 01-14 0zM12 19v3"/>',
];

const refApp = () => db.collection('config').doc('app');
const encendido = snap => !!snap?.exists && snap.data()?.maintenance === true;
const delTelefono = snap => snap?.metadata?.fromCache === true;

let activo_ = false;       // lo último que se sabe del servidor
let salir_ = null;         // cerrar sesión (lo da app.js)
let pantalla_ = null, tapados_ = [];
let aviso_ = null, reloj_ = 0;

// ── Pantalla "La app está en mantenimiento" ───────
function muro() {
  const ancho = window.innerWidth, alto = window.innerHeight, lado = ancho >= 768 ? 142 : 108;   // ícono + separación (styles.css)
  const cols = Math.max(9, Math.ceil(ancho * 1.9 / lado) + 1), filas = Math.max(6, Math.ceil(alto * .92 / lado));
  let h = '';
  for (let f = 0; f < filas; f++) {
    let t = '';
    for (let c = 0; c < cols; c++) {
      const ic = svg(ICONOS[(f * 5 + c * 3 + (c >> 2)) % ICONOS.length], 38, 1.7);
      const luz = (f * 3 + c * 5) % 7 === 0 ? `<b style="animation-delay:-${((f * 1.7 + c * 2.3) % 6).toFixed(1)}s">${ic}</b>` : '';
      t += `<i>${ic}${luz}</i>`;
    }
    h += `<div class="pau-fila">${t}${t}</div>`;   // dos veces lo mismo: el paso de una a otra no se nota
  }
  return h;
}

function mostrarPantalla() {
  if (pantalla_) return;
  quitarAviso();
  document.activeElement?.blur?.();
  // Lo que queda debajo (una ventana abierta, el mapa) no se toca ni con teclado
  tapados_ = [...document.body.children].filter(e => !e.inert && !/^(SCRIPT|STYLE)$/.test(e.tagName));
  tapados_.forEach(e => { e.inert = true; });
  pantalla_ = document.createElement('div');
  pantalla_.className = 'pau';
  pantalla_.setAttribute('role', 'alertdialog');
  pantalla_.setAttribute('aria-labelledby', 'pau-t');
  pantalla_.innerHTML = `
    <div class="pau-muro" aria-hidden="true"><div>${muro()}</div></div>
    <div class="pau-marca"><i>${svg(RAYO, 16, 2.2)}</i>INNOVA STC</div>
    <div class="pau-tx">
      <h1 id="pau-t">La app está en mantenimiento</h1>
      <p>Le estamos haciendo mejoras. Se abre sola en cuanto esté lista.</p>
      <button type="button">Cerrar sesión</button>
    </div>`;
  pantalla_.querySelector('button').onclick = e => { e.currentTarget.disabled = true; salir_?.(); };
  document.body.appendChild(pantalla_);
}

async function quitarPantalla() {
  if (!pantalla_) return;
  // Si en el mantenimiento se publicó una versión, se entra ya con ella
  const nueva = await Promise.race([hayVersionNueva(), new Promise(res => setTimeout(() => res(false), 4000))]);   // con mala señal no se espera más
  if (nueva) { location.reload(); return; }
  if (activo_ || !pantalla_) return;     // la volvieron a cerrar mientras tanto
  tapados_.forEach(e => { e.inert = false; }); tapados_ = [];
  const p = pantalla_; pantalla_ = null;
  p.classList.add('sale');
  setTimeout(() => p.remove(), 350);
}

// ── Aviso a quien ya está adentro ─────────────────
function quitarAviso() {
  clearInterval(reloj_);
  aviso_?.remove();
  aviso_ = null;
}

function avisar() {
  if (aviso_ || pantalla_) return;
  const inicio = Date.now(), fin = inicio + PLAZO_MS;
  let abiertoHasta = inicio + GRANDE_MS, ultimo = false;
  aviso_ = document.createElement('button');
  aviso_.type = 'button';
  aviso_.className = 'pau-av';
  aviso_.setAttribute('role', 'alert');
  aviso_.innerHTML = `<i>${svg(LLAVE, 20, 2.2)}</i><span><b>La app entra en mantenimiento</b><small>Guarda lo que estás haciendo</small></span><em></em>`;
  aviso_.onclick = () => { abiertoHasta = Date.now() + GRANDE_MS; pintar(); };
  document.body.appendChild(aviso_);
  const pintar = () => {
    const falta = fin - Date.now();
    if (falta <= 0) { mostrarPantalla(); return; }
    if (falta <= FINAL_MS && !ultimo) { ultimo = true; try { navigator.vibrate?.(120); } catch {} }
    const s = Math.ceil(falta / 1000);
    aviso_.querySelector('em').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    aviso_.classList.toggle('chico', !ultimo && Date.now() > abiertoHasta);
  };
  try { navigator.vibrate?.([80, 60, 80]); } catch {}
  pintar();
  reloj_ = setInterval(pintar, 1000);
}

// ── Lo que usa app.js ─────────────────────────────
/** Al abrir la app. true = se quedó en la pantalla de mantenimiento (no montar nada). */
export async function revisarPausa(session, alSalir) {
  salir_ = alSalir;
  try {
    const snap = await refApp().get();
    activo_ = encendido(snap) && !delTelefono(snap);
  } catch (err) {
    console.warn('[pausa] No se pudo leer el modo mantenimiento:', err.message);   // mejor dejar pasar que trancar a todos
  }
  if (!activo_ || session.role === 'admin') return false;
  mostrarPantalla();
  escuchar(on => { if (!on) location.reload(); });
  return true;
}

/** Con la app ya montada: a los demás les avisa y los saca; al admin le pinta su tarjeta. */
export function vigilarPausa(session) {
  if (session.role === 'admin') { pintarAdmin(); escuchar(pintarAdmin); return; }
  escuchar(on => {
    if (on) { avisar(); return; }
    if (pantalla_) { quitarPantalla(); return; }
    if (aviso_) { quitarAviso(); toast('La app sigue abierta', 'ok'); }
  });
}

function escuchar(alCambiar) {
  const oir = () => refApp().onSnapshot({ includeMetadataChanges: true }, snap => {
    if (delTelefono(snap) || snap.metadata?.hasPendingWrites) return;   // solo lo confirmado por el servidor
    const on = encendido(snap);
    if (on === activo_ && !(on && !pantalla_ && !aviso_)) return;
    activo_ = on;
    alCambiar(on);
  }, err => {
    console.warn('[pausa] Se cortó el aviso de mantenimiento:', err.message);
    setTimeout(oir, 30000);
  });
  oir();
}

// ── Admin: encender, apagar y tarjeta ─────────────
async function cambiar(on, boton) {
  if (!navigator.onLine) { avisoError('Sin señal. No se pudo cambiar el modo mantenimiento.'); return; }
  const texto = boton.textContent;
  boton.disabled = true;
  boton.textContent = on ? 'Poniendo…' : 'Abriendo…';
  try {
    const r = await Promise.race([
      refApp().set({ maintenance: on }, { merge: true }).then(() => 'ok'),
      new Promise(res => setTimeout(() => res('lento'), 12000)),
    ]);
    if (r === 'lento') avisoError('Tu señal está débil. El cambio se hará solo en cuanto mejore.');
    else {
      activo_ = on;
      pintarAdmin();
      toast(on ? 'La app quedó en mantenimiento' : 'La app ya está abierta para todos', 'ok');
    }
    cerrarHoja(HOJA);
  } catch (err) {
    console.error('[pausa]', err);
    avisoError('No se pudo cambiar el modo mantenimiento. Intenta de nuevo.');
  }
  boton.disabled = false;
  boton.textContent = texto;
}

/** Hoja del menú de cuenta (solo admin). */
export function abrirHojaPausa() {
  const renglon = (ic, t) => `<div class="pau-r">${svg(ic, 22, 2.1)}<span>${t}</span></div>`;
  const h = abrirHoja(HOJA, activo_ ? {
    titulo: 'La app está en mantenimiento',
    cuerpo: renglon(GENTE, 'Al abrirla, todos entran de nuevo sin tener que hacer nada.'),
    pie: '<button type="button" class="hj-btn">Abrir la app</button>',
  } : {
    titulo: 'Poner en mantenimiento',
    cuerpo: renglon(LLAVE, 'Nadie más podrá usar la app hasta que tú la abras.') + renglon(GENTE, 'A quienes están adentro les avisa y les da 2 minutos para guardar.'),
    pie: '<button type="button" class="hj-btn">Poner en mantenimiento</button>',
  });
  const poner = !activo_, b = h.querySelector('.hj-btn');
  b.onclick = () => cambiar(poner, b);
}

function pintarAdmin() {
  const est = document.getElementById('menu-mant-estado');
  if (est) {
    est.textContent = activo_ ? 'Activo' : 'Apagado';
    est.className = 'estado-badge ' + (activo_ ? 'warn' : 'muted');
  }
  document.getElementById('btn-cuenta')?.classList.toggle('alerta', activo_);
  const hay = document.getElementById('pau-adm');
  if (!activo_) { hay?.remove(); return; }
  if (hay) return;
  const t = document.createElement('div');
  t.id = 'pau-adm';
  t.className = 'pau-adm';
  t.innerHTML = `<i>${svg(LLAVE, 21, 2.3)}</i><div><b>En mantenimiento</b><span>Solo tú puedes entrar</span></div><button type="button">Abrir la app</button>`;
  const b = t.querySelector('button');
  b.onclick = () => cambiar(false, b);
  document.body.appendChild(t);
}
