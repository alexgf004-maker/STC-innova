/**
 * js/auth.js
 * Maneja login, logout y verificación de sesión.
 * Cargado en login.html como módulo principal.
 */

import { db, auth, llamar, mensajeServidor } from './firebase.js';
import { avisoError, cerrarAvisoError } from './aviso_error.js';

const SESSION_KEY  = 'innova_session';
const REMEMBER_KEY = 'innova_remember_user';
// Credencial (rediseño de la entrada): nombre, puesto y área de la última
// persona que entró en este teléfono con "Recordar". Solo datos para
// mostrar el carné; nunca el PIN.
const CRED_KEY     = 'innova_credencial';
const BASE_PATH    = '/STC-innova/';

// Redirigir si ya hay sesión
const existingSession = localStorage.getItem(SESSION_KEY);
if (existingSession) {
  window.location.replace(BASE_PATH);
}

// ── Elementos ─────────────────────────────────────
const inpUser    = document.getElementById('inp-user');
const inpPin     = document.getElementById('inp-pin');
const btnLogin   = document.getElementById('btn-login');   // la flecha del teclado
const FLECHA     = btnLogin.innerHTML;
let   entrando   = false;
const chkRemember = document.getElementById('chk-remember');

// Restaurar usuario recordado
const savedUser = localStorage.getItem(REMEMBER_KEY);
if (savedUser) {
  inpUser.value = savedUser;
  chkRemember.checked = true;
  mostrarCredencial(savedUser);
}

function mostrarCredencial(usuario) {
  let c = null;
  try { c = JSON.parse(localStorage.getItem(CRED_KEY) || 'null'); } catch (e) { c = null; }
  if (!c || c.username !== usuario) return;   // teléfono sin carné: queda el campo de usuario
  const AREA_TXT = { CAMBIOS: 'Cambios', Caracterizacion: 'Caracterización', Reclamos: 'Reclamos SIGET', AMI: 'AMI', Factibilidades: 'Factibilidades', Mantenimiento: 'Mantenimiento', OTC: 'OTC' };
  const AREA_CLS = { CAMBIOS: 'cm', Caracterizacion: 'cr', Reclamos: 'rc', AMI: 'am', Factibilidades: 'fb', Mantenimiento: 'mn' };
  const ROL_TXT = { tecnico: 'Técnico', admin: 'Coordinación', asistente: 'Asistente', bodega: 'Bodega', consulta: 'Consulta' };
  const ini = String(c.displayName || '').trim().split(/\s+/).slice(0, 2).map(p => (p.match(/[\p{L}\p{N}]/u) || [''])[0]).join('').toUpperCase() || '?';
  const txt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  txt('cred-av', ini);
  txt('cred-nombre', c.displayName || usuario);
  txt('cred-puesto', [ROL_TXT[c.role] || 'Usuario', AREA_TXT[c.area] || ''].filter(Boolean).join(' · '));
  txt('cred-dest', c.destino ? `Último turno: ${c.destino}` : '');
  txt('cred-user', '@' + usuario);
  if (AREA_CLS[c.area]) document.body.dataset.area = AREA_CLS[c.area];
  document.getElementById('cred-carne').hidden = false;
  document.getElementById('cred-otro').hidden = false;
  document.getElementById('campo-usuario').hidden = true;
  document.getElementById('login-head').hidden = true;
  document.getElementById('cred-aviso').hidden = c.role !== 'tecnico';
  document.body.classList.add('con-credencial');
  document.getElementById('cred-otro').addEventListener('click', () => {
    document.getElementById('cred-carne').hidden = true;
    document.getElementById('cred-otro').hidden = true;
    document.getElementById('cred-aviso').hidden = true;
    document.getElementById('campo-usuario').hidden = false;
    document.getElementById('login-head').hidden = false;
    document.body.classList.remove('con-credencial');
    delete document.body.dataset.area;
    inpUser.value = ''; chkRemember.checked = false;
    inpUser.focus();
  });
}

// Al corregir, el error se quita
inpUser.addEventListener('input', cerrarAvisoError);
inpPin.addEventListener('input',  cerrarAvisoError);
inpUser.addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });

// ── Error ─────────────────────────────────────────
// Pastilla desde arriba (js/aviso_error.js). Tras un fallo el PIN se borra.
function showError(msg) {
  avisoError(msg);
  inpPin.value = '';
  inpPin.dispatchEvent(new Event('pin-borrado'));   // login.html repinta los puntos
}

// ── Login ─────────────────────────────────────────
btnLogin.addEventListener('click', doLogin);

function setLoading(loading) {
  entrando = loading;
  btnLogin.disabled = loading;
  btnLogin.innerHTML = loading ? '<div class="spinner"></div>' : FLECHA;
}

async function doLogin() {
  const username = inpUser.value.trim().toLowerCase();
  const pin      = inpPin.value;
  if (entrando) return;
  if (username.length < 2) { avisoError('Escribe tu usuario'); return inpUser.focus(); }
  if (pin.length < 4) return avisoError(pin ? 'El PIN lleva al menos 4 números' : 'Escribe tu PIN');

  setLoading(true);
  cerrarAvisoError();

  try {
    // PASO 1 — El servidor revisa usuario y PIN (con límite de intentos) y
    // entrega un token de acceso. El PIN ya no se revisa en el teléfono.
    const { token } = await llamar('login', { username, pin });
    await auth.signInWithCustomToken(token);
    const uid = auth.currentUser.uid;

    // PASO 2 — Ya autenticado: leer el perfil completo
    const doc = await db.collection('users').doc(uid).get();
    if (!doc.exists) {
      await auth.signOut();
      showError('Usuario no encontrado');
      setLoading(false);
      return;
    }
    const data = doc.data();

    // Acceso concedido
    const session = {
      uid:         uid,
      username:    data.username,
      displayName: data.displayName,
      role:        data.role,
      asignacion:  data.asignacion || { area: null, pareja: null },
    };

    // Guardar o limpiar usuario recordado
    if (chkRemember.checked) {
      localStorage.setItem(REMEMBER_KEY, username);
      const asg = data.asignacionActual || {};
      try {
        localStorage.setItem(CRED_KEY, JSON.stringify({
          username, displayName: data.displayName || '', role: data.role || '',
          area: asg.area || null, destino: asg.destino || null,
        }));
      } catch (e) { /* sin espacio: queda el campo de usuario */ }
    } else {
      localStorage.removeItem(REMEMBER_KEY);
      localStorage.removeItem(CRED_KEY);
    }

    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    window.location.replace(BASE_PATH);

  } catch (err) {
    console.error('[auth] Login error:', err);
    if (err.code === 'auth/network-request-failed') {
      showError('Sin conexión. Verifica tu internet.');
    } else if (String(err.code || '').startsWith('functions/')) {
      showError(mensajeServidor(err, 'Error al iniciar sesión. Intenta de nuevo.'));
    } else {
      showError('Error al iniciar sesión. Intenta de nuevo.');
    }
    setLoading(false);
  }
}
