/**
 * js/aviso_error.js
 * Los errores de toda la app: una pastilla que baja desde arriba, encima de
 * cualquier ventana, y se va sola. Tocarla la cierra. Sin dependencias (la usa
 * también login.html).
 *
 * - avisoError('texto')  muestra el error; reemplaza al que hubiera.
 * - cerrarAvisoError()   lo quita (por ejemplo cuando la persona corrige).
 * - `.form-error`: los formularios siguen escribiendo su texto y poniendo
 *   display='block' como siempre; el CSS no pinta la caja, solo arranca una
 *   animación que aquí se escucha para mostrar la pastilla. `.form-error.fijo`
 *   sí se queda en su lugar (para un aviso permanente dentro de una lista).
 */
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18">${d}</svg>`;
const ALERTA = svg('<circle cx="12" cy="12" r="9"/><line x1="12" y1="7.5" x2="12" y2="13"/><line x1="12" y1="16.4" x2="12" y2="16.5"/>');
const CANDADO = svg('<rect x="4" y="11" width="16" height="10" rx="3"/><path d="M8 11V7a4 4 0 018 0v4"/>');
const SENAL = svg('<line x1="3" y1="3" x2="21" y2="21"/><path d="M8.5 16.4a5 5 0 017 0M5 12.9a10 10 0 015.2-2.8M19 12.9a10 10 0 00-3-2.1"/><line x1="12" y1="20" x2="12" y2="20.1"/>');
const LARGO = 110;   // de aquí en adelante hay que leer con calma (listas de series, columnas del Excel)

let el = null, reloj = 0;

export function cerrarAvisoError() {
  clearTimeout(reloj);
  if (!el) return;
  const e = el; el = null;
  e.classList.add('sale');
  setTimeout(() => e.remove(), 220);
}

export function avisoError(texto) {
  const t = String(texto ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return cerrarAvisoError();
  clearTimeout(reloj);
  el?.remove();
  el = document.createElement('button');
  el.type = 'button';
  el.className = 'av-err' + (t.length > LARGO ? ' largo' : '');
  el.setAttribute('role', 'alert');
  el.innerHTML = `<i>${/demasiados intentos/i.test(t) ? CANDADO : /sin (señal|conexi|internet)|tu (señal|internet|conexi)/i.test(t) ? SENAL : ALERTA}</i><span></span>`;
  el.querySelector('span').textContent = t;
  el.addEventListener('click', e => { e.stopPropagation(); cerrarAvisoError(); });
  document.body.appendChild(el);
  reloj = setTimeout(cerrarAvisoError, t.length > LARGO ? 20000 : Math.max(5000, t.length * 75));
}

document.addEventListener('animationstart', e => {
  if (e.animationName !== 'av-err-form') return;
  avisoError(e.target.innerText || e.target.textContent);
  e.target.style.display = 'none';   // para que el mismo error vuelva a avisar en el siguiente intento
});
