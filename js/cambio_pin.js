/**
 * js/cambio_pin.js
 * Cambiar PIN con la "Credencial" de la entrada: el carné de la persona y el
 * teclado grande. Tres pasos: PIN actual, PIN nuevo y repetirlo.
 *
 * abrirCambioPin({ session, obligatorio, motivo, iniciales, puesto, alSalir })
 *   -> Promise<boolean>  (true: se cambió · false: canceló)
 * obligatorio: no se puede cerrar; solo cambiar el PIN o cerrar sesión.
 * El servidor revisa el PIN actual y guarda el nuevo (functions/index.js).
 */
import { avisoError, cerrarAvisoError } from './aviso_error.js';
import { llamar, mensajeServidor } from './firebase.js';
import { escapeHtml, toast } from './ui.js';

const PINS_PROHIBIDOS = ['1234','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999','4321','1212','123456','000000','123123','121212','112233'];

// 1234, 2345, 9876... (mismo criterio que functions/index.js)
function esEscalera(pin) {
  const paso = Number(pin[1]) - Number(pin[0]);
  if (Math.abs(paso) !== 1) return false;
  for (let i = 1; i < pin.length; i++) if (Number(pin[i]) - Number(pin[i - 1]) !== paso) return false;
  return true;
}

function validarPinNuevo(pin, pinActual) {
  if (!/^\d{4,8}$/.test(pin))        return 'El PIN debe tener entre 4 y 8 números.';
  if (/^(\d)\1+$/.test(pin))         return 'No uses todos los números iguales.';
  if (PINS_PROHIBIDOS.includes(pin) || esEscalera(pin)) return 'Ese PIN es muy fácil de adivinar. Elige otro.';
  if (pin === pinActual)             return 'El PIN nuevo debe ser distinto al actual.';
  return null;
}

// Por qué se pide el PIN nuevo (users.pinMotivo, lo pone el servidor)
const MOTIVO = {
  facil:    ['Cambia tu PIN', 'El que usas es muy fácil de adivinar. Primero escribe tu PIN actual.'],
  temporal: ['Crea tu PIN personal', 'Primero escribe el PIN que te dio el administrador.'],
};
const PASOS = [
  { etq: 'PIN actual', tit: 'Escribe tu PIN actual',  sub: 'El que usas ahora para entrar.', btn: 'Continuar' },
  { etq: 'PIN nuevo',  tit: 'Escribe tu PIN nuevo',   sub: 'De 4 a 8 números. Solo tú debes conocerlo.', btn: 'Continuar' },
  { etq: 'Repite el PIN', tit: 'Repite tu PIN nuevo', sub: 'Así nos aseguramos de que quedó como quieres.', btn: 'Guardar PIN' },
];

const ico = (d, n = 24, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const OJO = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
const OJO_NO = OJO + '<line x1="3" y1="3" x2="21" y2="21"/>';
const BORRAR = '<path d="M21 4H8l-7 8 7 8h13a2 2 0 002-2V6a2 2 0 00-2-2z"/><line x1="18" y1="9" x2="12" y2="15"/><line x1="12" y1="9" x2="18" y2="15"/>';

export function abrirCambioPin({ session, obligatorio = false, motivo = '', iniciales = '', puesto = '', alSalir }) {
  return new Promise(resolve => {
    document.getElementById('cambio-pin')?.remove();
    const pines = ['', '', ''];
    let paso = 0, ver = false, guardando = false;

    const ov = document.createElement('div');
    ov.id = 'cambio-pin';
    ov.className = 'pn aura-pant';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Cambiar PIN');
    ov.innerHTML = `
      <div class="pn-col">
        <div class="cred-carne">
          <i class="cred-brillo"></i>
          <div class="cred-top">
            <span class="cred-logo">${ico('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>', 18)}</span><b>INNOVA STC</b>
            ${obligatorio ? '' : `<button type="button" class="pn-x" aria-label="Cancelar">${ico('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 20, 2.2)}</button>`}
          </div>
          <div class="cred-persona"><span class="cred-av">${escapeHtml(iniciales)}</span><div style="min-width:0"><b>${escapeHtml(session.displayName || '')}</b><div>${escapeHtml(puesto)}</div></div></div>
          <div class="pn-pin"><span class="pn-etq"></span><span class="pn-puntos"></span></div>
        </div>
        <div class="pn-txt" aria-live="polite"><b></b><span></span><button type="button" class="pn-otra" hidden>Elegir otro PIN</button></div>
        <div class="pn-tec">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-k="${n}">${n}</button>`).join('')}
          <button type="button" data-k="ver"></button><button type="button" data-k="0">0</button><button type="button" data-k="borrar" aria-label="Borrar">${ico(BORRAR, 26)}</button>
        </div>
        <button type="button" class="hj-btn pn-ok"></button>
        ${obligatorio ? '<button type="button" class="pn-salir">Cerrar sesión</button>' : ''}
      </div>`;
    document.body.appendChild(ov);
    const $ = s => ov.querySelector(s);

    function pintar() {
      const p = PASOS[paso], v = pines[paso], n = Math.max(4, v.length);
      const [tit, sub] = (paso === 0 && obligatorio && MOTIVO[motivo]) || [p.tit, p.sub];
      $('.pn-etq').textContent = p.etq;
      $('.pn-puntos').innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < v.length ? 'on' : ''}">${ver && i < v.length ? v[i] : ''}</i>`).join('');
      $('.pn-puntos').classList.toggle('ver', ver);
      $('.pn-txt b').textContent = tit;
      $('.pn-txt span').textContent = sub;
      $('.pn-otra').hidden = paso !== 2 || guardando;
      const o = $('[data-k="ver"]'); o.innerHTML = ico(ver ? OJO_NO : OJO, 24); o.setAttribute('aria-label', ver ? 'Ocultar PIN' : 'Mostrar PIN');
      const b = $('.pn-ok'); b.disabled = guardando || v.length < 4;
      if (guardando) b.innerHTML = '<div class="spinner"></div>'; else b.textContent = p.btn;
    }

    function fallar(msg, aPaso = paso) {
      avisoError(msg);
      for (let i = aPaso; i < 3; i++) pines[i] = '';
      paso = aPaso;
      pintar();
      const c = $('.pn-pin'); c.classList.remove('mal'); void c.offsetWidth; c.classList.add('mal');
    }

    function tecla(k) {
      if (guardando) return;
      if (k === 'ver') { ver = !ver; return pintar(); }
      cerrarAvisoError(); $('.pn-pin').classList.remove('mal');
      pines[paso] = k === 'borrar' ? pines[paso].slice(0, -1) : (pines[paso] + k).slice(0, 8);
      pintar();
    }

    async function seguir() {
      if (guardando || pines[paso].length < 4) return;
      const [actual, nuevo, conf] = pines;
      if (paso === 0) { paso = 1; return pintar(); }
      if (paso === 1) {
        const e = validarPinNuevo(nuevo, actual);
        if (e) return fallar(e);
        paso = 2; return pintar();
      }
      if (nuevo !== conf) return fallar('No coincide con el PIN nuevo. Escríbelo otra vez.');
      guardando = true; cerrarAvisoError(); pintar();
      try {
        await llamar('cambiarPin', { actual, nuevo });
        session.pinChanged = true;
        cerrar(true);
        toast('Listo, tu PIN nuevo ya quedó guardado', 'ok');
      } catch (e) {
        console.error('[pin] Error cambiando PIN:', e);
        guardando = false;
        const msg = mensajeServidor(e, 'No se pudo guardar. Intenta de nuevo.');
        const cod = String(e?.code || '');
        if (cod === 'functions/permission-denied') fallar(msg, 0);        // el actual no era
        else if (cod === 'functions/invalid-argument') fallar(msg, 1);    // el nuevo no sirve
        else { avisoError(msg); pintar(); }                                   // sin señal: no se borra nada
      }
    }

    function cerrar(ok) {
      document.removeEventListener('keydown', teclado, true);
      ov.remove();
      resolve(ok);
    }

    // En PC sirve el teclado físico
    function teclado(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || !ov.isConnected) return;
      if (/^[0-9]$/.test(e.key)) tecla(e.key);
      else if (e.key === 'Backspace') tecla('borrar');
      else if (e.key === 'Enter') { if (e.target.closest?.('.pn-x, .pn-salir, .pn-otra, [data-k="ver"]')) return; seguir(); }
      else if (e.key === 'Escape' && !obligatorio && !guardando) cerrar(false);
      else return;
      e.preventDefault(); e.stopPropagation();
    }
    document.addEventListener('keydown', teclado, true);

    $('.pn-tec').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { tecla(b.dataset.k); try { navigator.vibrate?.(8); } catch {} } });
    $('.pn-ok').addEventListener('click', seguir);
    $('.pn-otra').addEventListener('click', () => { cerrarAvisoError(); pines[1] = pines[2] = ''; paso = 1; pintar(); });
    $('.pn-x')?.addEventListener('click', () => { if (!guardando) cerrar(false); });
    $('.pn-salir')?.addEventListener('click', () => alSalir?.());
    pintar();
  });
}
