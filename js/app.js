/**
 * js/app.js
 * Punto de entrada principal — cargado por index.html.
 * Verifica sesión, configura topbar, inicia router.
 */

import { auth, db, llamar, mensajeServidor } from './firebase.js';
import { initRouter, navigateTo, goBack, canGoBack } from './router.js';
import { toast as __appToast, vigilarAvisos } from './ui.js';
import { PADRONES, infoPadron, subirPadron } from './padrones.js';
import { leerPadronUbicaciones, olvidarIndiceUbicaciones } from './ubicaciones.js';
import { leerPadronTransformadores, olvidarTransformadores } from './transformadores.js';
import { iniciarAvisoMaterial } from './aviso_material.js';
import { iniciarAvisoVencimientos } from './aviso_vencimientos.js';
import { iniciarNovedades, abrirNovedades } from './novedades.js';
import { iniciarAvisoConexion } from './conexion.js';
import { iniciarAvisoVersion } from './version.js';
import { cargarMetas } from './metas.js';
import { cargarXLSX } from './libs.js';
import { modoActual, ponerModo } from './modo.js';

const SESSION_KEY = 'innova_session';
const LOGIN_PATH  = '/STC-innova/login.html';

// Exponer navigateTo globalmente para los onclick de la navbar
window.__router = { navigateTo, goBack, canGoBack };

// ── Verificar sesión ──────────────────────────────
const raw = localStorage.getItem(SESSION_KEY);
if (!raw) {
  window.location.replace(LOGIN_PATH);
}

let session;
try {
  session = JSON.parse(raw);
} catch {
  localStorage.removeItem(SESSION_KEY);
  window.location.replace(LOGIN_PATH);
}

// ── Cerrar sesión ─────────────────────────────────
async function cerrarSesion() {
  try { await auth.signOut(); } catch {}
  localStorage.removeItem(SESSION_KEY);
  window.location.replace(LOGIN_PATH);
}

// ── Cambio de PIN ─────────────────────────────────
const PINS_PROHIBIDOS = ['1234','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999','4321','1212','123456','000000'];

// 1234, 2345, 9876... (mismo criterio que functions/index.js)
function esEscalera(pin) {
  const paso = Number(pin[1]) - Number(pin[0]);
  if (Math.abs(paso) !== 1) return false;
  for (let i = 1; i < pin.length; i++) if (Number(pin[i]) - Number(pin[i - 1]) !== paso) return false;
  return true;
}

function validarPinNuevo(pin, pinActual) {
  if (!/^\d{4,8}$/.test(pin))        return 'El PIN debe tener entre 4 y 8 dígitos.';
  if (PINS_PROHIBIDOS.includes(pin)) return 'Ese PIN es muy fácil de adivinar. Elige otro.';
  if (/^(\d)\1+$/.test(pin))         return 'No uses todos los dígitos iguales.';
  if (esEscalera(pin))               return 'Ese PIN es muy fácil de adivinar. Elige otro.';
  if (pin === pinActual)             return 'El PIN nuevo debe ser distinto al actual.';
  return null;
}

// obligatorio = true  -> pantalla bloqueante (primer ingreso)
// obligatorio = false -> con botón cancelar (cambio voluntario)
// Por qué se pide el PIN nuevo (users.pinMotivo, lo pone el servidor)
const MOTIVO_PIN = {
  facil:    ['Cambia tu PIN', 'Tu PIN es muy fácil de adivinar (como 1234 o 0000). Elige uno nuevo, que solo tú conozcas, para continuar.'],
  temporal: ['Crea tu PIN personal', 'El PIN con que entraste te lo dio el administrador. Elige uno propio, que solo tú conozcas, para continuar.'],
};

function abrirCambioPin(obligatorio, motivo) {
  const [tituloM, textoM] = MOTIVO_PIN[motivo] || [];
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:900;background:var(--tema-base,#060912);overflow-y:auto;display:flex;align-items:center;justify-content:center;padding:24px';
    ov.innerHTML = `
      <div style="width:100%;max-width:400px">
        <div style="text-align:center;margin-bottom:24px">
          <div style="width:52px;height:52px;margin:0 auto 12px;border-radius:15px;background:var(--tema-acento);color:var(--marca-tx,#fff);display:flex;align-items:center;justify-content:center">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="26" height="26">
              <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>
            </svg>
          </div>
          <div style="font-size:19px;font-weight:800">${obligatorio ? (tituloM || 'Crea tu PIN personal') : 'Cambiar PIN'}</div>
          <div style="font-size:12px;color:var(--text-3);margin-top:6px;line-height:1.5">
            ${obligatorio
              ? (textoM || 'Tu PIN es tu firma dentro del sistema. Define uno propio, que solo tú conozcas, para continuar.')
              : 'Elige un PIN nuevo. Solo tú debes conocerlo.'}
          </div>
        </div>

        <div style="background:var(--glass);border:1px solid var(--border);border-radius:20px;padding:20px">
          <div class="form-field">
            <div class="form-label">PIN actual</div>
            <input class="form-input" id="pin-actual" type="password" inputmode="numeric" maxlength="8" placeholder="El que usas ahora" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">PIN nuevo</div>
            <input class="form-input" id="pin-nuevo" type="password" inputmode="numeric" maxlength="8" placeholder="4 a 8 dígitos" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">Confirma el PIN nuevo</div>
            <input class="form-input" id="pin-conf" type="password" inputmode="numeric" maxlength="8" placeholder="Repítelo" autocomplete="off"/>
          </div>

          <div id="pin-error" class="form-error" style="margin-bottom:10px"></div>
          <button class="btn-primary full" id="pin-guardar"><span id="pin-guardar-lbl">Guardar PIN</span></button>

          ${obligatorio
            ? `<button id="pin-salir" style="width:100%;height:42px;margin-top:10px;border-radius:12px;border:none;background:transparent;color:var(--text-4);font-size:12px;font-weight:600;cursor:pointer;font-family:'Outfit',sans-serif">Cerrar sesión</button>`
            : `<button id="pin-cancelar" style="width:100%;height:44px;margin-top:10px;border-radius:12px;border:1px solid var(--border);background:transparent;color:var(--text-3);font-size:13px;font-weight:600;cursor:pointer;font-family:'Outfit',sans-serif">Cancelar</button>`}
        </div>
      </div>`;
    document.body.appendChild(ov);

    const errEl = ov.querySelector('#pin-error');
    const btn   = ov.querySelector('#pin-guardar');
    const lbl   = ov.querySelector('#pin-guardar-lbl');
    const mostrarError = (msg) => { errEl.textContent = msg; errEl.style.display = 'block'; };

    ov.querySelector('#pin-salir')?.addEventListener('click', cerrarSesion);
    ov.querySelector('#pin-cancelar')?.addEventListener('click', () => { ov.remove(); resolve(false); });

    btn.addEventListener('click', async () => {
      errEl.style.display = 'none';
      const actual = ov.querySelector('#pin-actual').value.trim();
      const nuevo  = ov.querySelector('#pin-nuevo').value.trim();
      const conf   = ov.querySelector('#pin-conf').value.trim();

      if (!actual)        return mostrarError('Ingresa tu PIN actual.');
      if (nuevo !== conf) return mostrarError('Los PIN nuevos no coinciden.');
      const err = validarPinNuevo(nuevo, actual);
      if (err) return mostrarError(err);

      btn.disabled = true;
      lbl.innerHTML = '<div class="spinner"></div>';

      try {
        // El servidor revisa el PIN actual y guarda el nuevo (ver functions/index.js)
        await llamar('cambiarPin', { actual, nuevo });

        session.pinChanged = true;
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        ov.remove();
        resolve(true);
      } catch (e) {
        console.error('[app] Error cambiando PIN:', e);
        btn.disabled = false;
        lbl.textContent = 'Guardar PIN';
        mostrarError(mensajeServidor(e, 'No se pudo guardar. Intenta de nuevo.'));
      }
    });

    setTimeout(() => ov.querySelector('#pin-actual')?.focus(), 120);
  });
}

// ── Padrones de clientes (solo admin) ─────────────
// Los padrones con datos de clientes ya no son archivos públicos del sitio:
// viven en Firestore (ver padrones.js). Aquí el admin los sube o actualiza.
function abrirPadrones() {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;z-index:900;background:var(--tema-base,#060912);overflow-y:auto;padding:24px 16px';
  ov.innerHTML = `
    <div style="max-width:460px;margin:0 auto">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
        <div style="flex:1;font-size:20px;font-weight:600">Padrones de clientes</div>
        <button class="cm-ico-btn" id="pad-cerrar" title="Cerrar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" width="18" height="18"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
      </div>
      <div style="font-size:12.5px;color:var(--text-3);line-height:1.5;margin-bottom:16px">
        Se guardan en Firebase y solo los ven usuarios con sesión activa. Para actualizar uno, sube su archivo de nuevo.
      </div>
      <div id="pad-lista" style="display:flex;flex-direction:column;gap:10px"></div>
    </div>`;
  document.body.appendChild(ov);
  ov.querySelector('#pad-cerrar').onclick = () => ov.remove();

  const lista = ov.querySelector('#pad-lista');
  Object.entries(PADRONES).forEach(([nombre, def]) => {
    const card = document.createElement('div');
    card.className = 'ds-card';
    card.style.padding = '16px';
    card.innerHTML = `
      <div style="font-size:14px;font-weight:600"></div>
      <div class="pad-estado" style="font-size:12px;color:var(--text-3);margin-top:4px">Revisando…</div>
      <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
        <button class="cm-btn marca pad-archivo">Subir archivo ${def.excel ? 'Excel' : '.json'}</button>
        <input type="file" accept="${def.excel ? '.xlsx,.xls,.csv' : '.json,application/json'}" style="display:none"/>
      </div>
      ${def.excel ? `<div style="font-size:11.5px;color:var(--text-3);line-height:1.5;margin-top:8px">${def.ayuda || 'Columnas: NC (o Contrato) y/o Medidor, opcional DS, y Latitud y Longitud (o una columna Coordenadas). Se toman todas las hojas que tengan esas columnas.'}</div>` : ''}
      <div class="pad-prog" style="font-size:12px;color:var(--text-2);margin-top:8px"></div>`;
    card.firstElementChild.textContent = def.titulo;
    lista.appendChild(card);

    const estado = card.querySelector('.pad-estado');
    const prog = card.querySelector('.pad-prog');
    const botones = card.querySelectorAll('button');
    const pintarEstado = async () => {
      try {
        const info = await infoPadron(nombre);
        if (info?.partes) {
          const f = info.actualizadoEn?.toDate?.();
          estado.textContent = `En Firebase: ${Number(info.total || 0).toLocaleString('es-SV')} registros`
            + (f ? ` · ${f.toLocaleDateString('es-SV', { day: 'numeric', month: 'short', year: 'numeric' })}` : '');
          estado.style.color = '#22c55e';
        } else {
          estado.textContent = 'Todavía no está en Firebase';
          estado.style.color = '#fbbf24';
        }
      } catch (e) { estado.textContent = 'No se pudo revisar: ' + e.message; }
    };
    const subir = async (obtener) => {
      botones.forEach(b => b.disabled = true);
      try {
        prog.textContent = 'Leyendo…';
        const datos = await obtener();
        const resumen = datos._resumen || '';
        const n = await subirPadron(nombre, datos.filas || datos, session.displayName, (i, t) => { prog.textContent = `Subiendo parte ${i} de ${t}…`; });
        if (nombre === 'transformadores') olvidarTransformadores();
        else if (def.excel) olvidarIndiceUbicaciones();
        prog.textContent = `Listo: ${n} parte${n > 1 ? 's' : ''}.` + (resumen ? ' ' + resumen : '');
        await pintarEstado();
      } catch (e) {
        prog.textContent = 'Error: ' + e.message;
      } finally {
        botones.forEach(b => b.disabled = false);
      }
    };
    const inp = card.querySelector('input[type=file]');
    card.querySelector('.pad-archivo').onclick = () => inp.click();
    inp.onchange = () => {
      const f = inp.files[0];
      inp.value = '';
      if (!f) return;
      if (!def.excel) { subir(async () => JSON.parse(await f.text())); return; }
      subir(async () => {
        await cargarXLSX();
        // CSV como texto: si viene con punto y coma y coma decimal (Excel en
        // español), "13,7" no debe leerse como 137 (ubicaciones.js lo convierte).
        const csv = /\.csv$/i.test(f.name);
        const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', raw: csv });
        if (nombre === 'transformadores') {
          const t = leerPadronTransformadores(wb.SheetNames.map(n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })));
          if (t.error) throw new Error(t.error);
          return {
            filas: t.filas,
            _resumen: `${t.filas.length.toLocaleString('es-SV')} transformadores con coordenadas`
              + (t.descartadas ? ` · ${t.descartadas.toLocaleString('es-SV')} descartados (sin coordenadas válidas)` : '')
              + (t.repetidas ? ` · ${t.repetidas.toLocaleString('es-SV')} códigos repetidos (se tomó el primero)` : ''),
          };
        }
        const r = leerPadronUbicaciones(wb.SheetNames.map(n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })));
        if (r.error) throw new Error(r.error);
        return {
          filas: r.filas,
          _resumen: `${r.filas.length.toLocaleString('es-SV')} con coordenadas`
            + (r.descartadas ? ` · ${r.descartadas.toLocaleString('es-SV')} descartadas (sin coordenadas válidas)` : '')
            + ` · Columnas usadas: NC = ${r.columnas.nc || '(ninguna)'}, Medidor = ${r.columnas.md || '(ninguna)'}, DS = ${r.columnas.ds || '(ninguna)'}`,
        };
      });
    };
    pintarEstado();
  });
}

// ── Modo mantenimiento ────────────────────────────
// Lee config/app { maintenance: true|false, maintenanceMsg: "..." }
// Si está activo y el usuario NO es admin, bloquea la app.
let mantenimientoActivo_ = false;

async function estaEnMantenimiento() {
  try {
    const doc = await db.collection('config').doc('app').get();
    if (!doc.exists) return { activo: false, msg: '' };
    const d = doc.data();
    return { activo: d.maintenance === true, msg: d.maintenanceMsg || '' };
  } catch (err) {
    // Si no se puede leer, NO bloquear (mejor dejar pasar que trancar a todos)
    console.warn('[app] No se pudo leer config de mantenimiento:', err);
    return { activo: false, msg: '' };
  }
}

// Enciende/apaga el mantenimiento (solo admin)
async function toggleMantenimiento() {
  const encender = !mantenimientoActivo_;
  const texto = encender
    ? 'Activar modo mantenimiento?\n\nLos técnicos y asistentes no podrán usar la app hasta que lo apagues.'
    : 'Desactivar modo mantenimiento?\n\nTodos podrán volver a usar la app.';
  if (!window.confirm(texto)) return;

  try {
    await db.collection('config').doc('app').set({ maintenance: encender }, { merge: true });
    mantenimientoActivo_ = encender;
    pintarEstadoMantenimiento();
  } catch (err) {
    console.error('[app] Error cambiando mantenimiento:', err);
    window.alert('No se pudo cambiar: ' + err.message);
  }
}

// Refresca el estado en el menú de cuenta, el punto del avatar y la franja de aviso
function pintarEstadoMantenimiento() {
  const est = document.getElementById('menu-mant-estado');
  if (est) {
    est.textContent = mantenimientoActivo_ ? 'Activo' : 'Apagado';
    est.className = 'estado-badge ' + (mantenimientoActivo_ ? 'warn' : 'muted');
  }
  document.getElementById('btn-cuenta')?.classList.toggle('alerta', mantenimientoActivo_);

  document.getElementById('aviso-mant')?.remove();
  if (mantenimientoActivo_) {
    const aviso = document.createElement('div');
    aviso.id = 'aviso-mant';
    aviso.className = 'aviso-mant';   // flota arriba de la barra de navegación
    aviso.textContent = 'Modo mantenimiento activo — solo tú puedes entrar. Toca para apagar.';
    aviso.addEventListener('click', toggleMantenimiento);
    document.body.appendChild(aviso);
  }
}

// Pantalla para técnicos y asistentes mientras el admin tiene la app en
// mantenimiento. Revisa sola cada 30 s y entra en cuanto se apaga.
function mostrarPantallaMantenimiento(msg) {
  const SEG = 30;
  const nombre = String(session?.displayName || '').trim().split(/\s+/)[0] || '';
  const ov = document.createElement('div');
  ov.className = 'mnt-pantalla';
  ov.innerHTML = `
    <div class="mnt-marca">
      <div class="topbar-logo" style="width:30px;height:30px;border-radius:9px">
        <svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
      </div>
      <span>INNOVA STC</span>
    </div>

    <div class="mnt-centro">
      <div class="mnt-ilus">
        <span class="mnt-onda"></span><span class="mnt-onda d2"></span>
        <div class="mnt-icono">
          <svg class="mnt-engrane" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="34" height="34">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"/>
          </svg>
        </div>
      </div>

      <div class="mnt-titulo">${nombre ? 'Un momento, <span id="mnt-nombre"></span>' : 'Un momento'}</div>
      <div class="mnt-sub">Ando haciéndole unas cosillas a la app</div>
      <div class="mnt-msg" id="mnt-msg"></div>

      <div class="ds-card mnt-estado">
        <div style="display:flex;align-items:center;gap:10px">
          <span class="mnt-punto"></span>
          <div style="flex:1;min-width:0;text-align:left">
            <div style="font-size:13px;font-weight:600">Te dejo entrar en cuanto termine</div>
            <div style="font-size:12px;color:var(--text-3);margin-top:2px" id="mnt-cuenta">Revisando…</div>
          </div>
        </div>
        <div class="ds-bar" style="margin-top:12px;height:4px"><i id="mnt-barra" style="width:0%;background:#fbbf24;transition:width 1s linear"></i></div>
      </div>
    </div>

    <div class="mnt-pie">
      <button class="mnt-btn" id="mnt-reintentar">Revisar ahora</button>
      <button class="mnt-btn-link" id="mnt-salir">Cerrar sesión</button>
      <div class="mnt-nota">Lo que ya guardaste no se pierde. Si es urgente, escríbeme.</div>
    </div>`;
  document.body.appendChild(ov);
  if (nombre) ov.querySelector('#mnt-nombre').textContent = nombre;
  ov.querySelector('#mnt-msg').textContent = msg || 'Ya casi queda, dame unos minutitos.';

  // Cuenta regresiva + revisión automática del estado
  let falta = SEG, revisando = false;
  const cuenta = ov.querySelector('#mnt-cuenta');
  const barra = ov.querySelector('#mnt-barra');
  const pintar = () => {
    cuenta.textContent = revisando ? 'Revisando…' : `Vuelvo a revisar en ${falta} s`;
    barra.style.width = `${((SEG - falta) / SEG) * 100}%`;
  };
  const revisar = async () => {
    if (revisando) return;
    revisando = true; pintar();
    const m = await estaEnMantenimiento();
    if (!m.activo) { cuenta.textContent = 'Listo, entrando…'; location.reload(); return; }
    if (m.msg) ov.querySelector('#mnt-msg').textContent = m.msg;
    revisando = false; falta = SEG; pintar();
  };
  const timer = setInterval(() => { if (revisando) return; falta--; if (falta <= 0) revisar(); else pintar(); }, 1000);
  pintar();

  ov.querySelector('#mnt-reintentar').addEventListener('click', revisar);
  ov.querySelector('#mnt-salir').addEventListener('click', async () => {
    clearInterval(timer);
    try { await auth.signOut(); } catch {}
    localStorage.removeItem(SESSION_KEY);
    window.location.replace(LOGIN_PATH);
  });
}

// ── Configurar topbar ─────────────────────────────
function setupTopbar(session) {
  const { displayName, role, asignacionActual } = session;
  const area = asignacionActual?.area || null;

  document.getElementById('topbar-name').textContent = displayName;
  document.getElementById('topbar-sub').textContent  = getSubtitle(role, area);

  // Botón refresh para admin y asistente
  if (role === 'admin' || role === 'asistente') {
    document.getElementById('btn-refresh').style.display = '';
    // onclick (no addEventListener): setupTopbar corre dos veces al arrancar
    document.getElementById('btn-refresh').onclick = () => {
      navigateTo(window.__router.currentTab || 'home');
    };
  }

  // Menú de cuenta (avatar con iniciales): Cambiar PIN, mantenimiento (admin)
  // y Cerrar sesión. Deja la barra con solo lo esencial a la vista.
  const acc = document.querySelector('.topbar-actions');
  const salir = document.getElementById('btn-logout');
  if (acc && salir && !document.getElementById('btn-cuenta')) {
    salir.style.display = 'none';   // su acción se dispara desde el menú
    const ini = iniciales(displayName);
    const btn = document.createElement('div');
    btn.className = 'topbar-avatar';
    btn.id = 'btn-cuenta';
    btn.title = 'Tu cuenta';
    btn.textContent = ini;
    acc.appendChild(btn);

    const menu = document.createElement('div');
    menu.className = 'topbar-menu';
    menu.id = 'menu-cuenta';
    const icono = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17">${d}</svg>`;
    menu.innerHTML = `
      <div class="topbar-menu-head">
        <div class="topbar-avatar" style="cursor:default">${ini}</div>
        <div style="min-width:0">
          <div style="font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" id="menu-nombre"></div>
          <div style="font-size:11px;color:var(--text-3);margin-top:2px" id="menu-rol"></div>
        </div>
        <button class="cuenta-cerrar" id="menu-cerrar" aria-label="Cerrar">${icono('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>')}</button>
      </div>
      <div class="cuenta-lbl">Apariencia</div>
      <div class="cuenta-prev">
        <button class="cuenta-mini" data-modo="oscuro"><span class="cuenta-tel oscuro"><i></i><i></i><i></i><i></i></span><span class="cuenta-mini-t">${icono('<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>')}Oscuro</span></button>
        <button class="cuenta-mini" data-modo="claro"><span class="cuenta-tel claro"><i></i><i></i><i></i><i></i></span><span class="cuenta-mini-t">${icono('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>')}Claro</span></button>
      </div>
      <div class="cuenta-switch-fila" id="menu-modo" role="switch" tabindex="0"><b>Modo claro</b><span class="cuenta-sub">Mejor bajo el sol</span><span class="cuenta-switch"><i></i></span></div>
      <div class="cuenta-lbl">Cuenta</div>
      <div class="topbar-menu-item" id="menu-pin">${icono('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>')}<span>Cambiar PIN</span></div>
      <div class="topbar-menu-item" id="menu-novedades">${icono('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16v4M17 18h4"/>')}<span>Novedades</span></div>
      ${role === 'admin' ? `<div class="topbar-menu-item" id="menu-mant">${icono('<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>')}<span>Modo mantenimiento</span><span class="estado-badge muted" id="menu-mant-estado" style="margin-left:auto">Apagado</span></div>` : ''}
      ${role === 'admin' ? `<div class="topbar-menu-item" id="menu-padrones">${icono('<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>')}<span>Padrones de clientes</span></div>` : ''}
      <div class="topbar-menu-item salir" id="menu-salir">${icono('<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>')}<span>Cerrar sesión</span></div>`;
    document.getElementById('topbar').appendChild(menu);

    const cerrar = () => menu.classList.remove('abierto');
    btn.addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('abierto'); });
    document.addEventListener('click', e => { if (!menu.contains(e.target)) cerrar(); });
    menu.querySelector('#menu-pin').addEventListener('click', () => { cerrar(); abrirCambioPin(false); });
    menu.querySelector('#menu-novedades').addEventListener('click', () => { cerrar(); abrirNovedades(session); });
    menu.querySelector('#menu-mant')?.addEventListener('click', () => { cerrar(); toggleMantenimiento(); });
    menu.querySelector('#menu-padrones')?.addEventListener('click', () => { cerrar(); abrirPadrones(); });
    menu.querySelector('#menu-salir').addEventListener('click', () => { cerrar(); salir.click(); });
    menu.querySelector('#menu-cerrar').addEventListener('click', e => { e.stopPropagation(); cerrar(); });
    // Interruptor de modo claro: las miniaturas y el interruptor hacen lo mismo
    const pintarModo = () => {
      const claro = modoActual() === 'claro';
      menu.querySelector('#menu-modo').setAttribute('aria-checked', claro ? 'true' : 'false');
      menu.querySelectorAll('.cuenta-mini').forEach(b => b.classList.toggle('on', b.dataset.modo === (claro ? 'claro' : 'oscuro')));
    };
    menu.querySelectorAll('.cuenta-mini').forEach(b => b.addEventListener('click', () => { ponerModo(b.dataset.modo); pintarModo(); }));
    const alternar = () => { ponerModo(modoActual() === 'claro' ? 'oscuro' : 'claro'); pintarModo(); };
    menu.querySelector('#menu-modo').addEventListener('click', alternar);
    menu.querySelector('#menu-modo').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar(); } });
    pintarModo();
    window.addEventListener('modo-cambiado', pintarModo);   // también se cambia desde Novedades
  }
  // Técnico (rediseño Mi día): en el Inicio la barra muestra su avatar a la
  // izquierda, "Buenos días" + su nombre y una campana a la derecha.
  document.body.classList.toggle('es-tec', role === 'tecnico');
  if (role === 'tecnico') {
    const tit = document.querySelector('.topbar-title');
    if (tit && !document.getElementById('topbar-saludo')) {
      const sal = document.createElement('small');
      sal.id = 'topbar-saludo'; sal.className = 'topbar-saludo';
      tit.prepend(sal);
    }
    const h = new Date().getHours();
    const sal = document.getElementById('topbar-saludo');
    if (sal) sal.textContent = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
    if (!document.getElementById('btn-campana')) {
      const cam = document.createElement('button');
      cam.id = 'btn-campana'; cam.className = 'topbar-btn topbar-campana'; cam.title = 'Avisos'; cam.setAttribute('aria-label', 'Avisos');
      cam.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>';
      cam.onclick = async () => {
        const am = await import('./aviso_material.js');
        if (am.materialPendiente?.().length) am.abrirMaterialPendiente();
        else (await import('./ui.js')).toast('No tienes avisos nuevos', 'ok');
      };
      document.getElementById('topbar').appendChild(cam);
      const marcar = async () => { const am = await import('./aviso_material.js'); cam.classList.toggle('hay', !!am.materialPendiente?.().length); };
      window.addEventListener('material-pendiente', marcar);
      marcar();
    }
  }
  // Datos del menú (se actualizan si la sesión se refrescó)
  const nom = document.getElementById('menu-nombre');
  if (nom) nom.textContent = displayName || '';
  const rol = document.getElementById('menu-rol');
  if (rol) rol.textContent = getSubtitle(role, area);
  const av = document.getElementById('btn-cuenta');
  if (av) av.textContent = iniciales(displayName);
}

function iniciales(nombre) {
  return String(nombre || '').trim().split(/\s+/).slice(0, 2)
    .map(p => (p.match(/[\p{L}\p{N}]/u) || [''])[0]).join('').toUpperCase() || '?';
}

function getSubtitle(role, area) {
  if (role === 'admin')     return 'Coordinadora · Vista ejecutiva';
  if (role === 'asistente') return 'Asistente · Operación diaria';
  if (role === 'tecnico') {
    if (!area) return 'Técnico · Sin asignación hoy';
    const AREA_TXT = { CAMBIOS: 'Cambios', Caracterizacion: 'Caracterización', Reclamos: 'Reclamos SIGET', AMI: 'AMI', Factibilidades: 'Factibilidades', Mantenimiento: 'Mantenimiento' };
    return `Técnico · ${AREA_TXT[area] || area}`;
  }
  return 'INNOVA STC';
}

// ── Logout ────────────────────────────────────────
document.getElementById('btn-logout').addEventListener('click', async () => {
  if (!window.confirm('¿Cerrar sesión?')) return;
  try { await auth.signOut(); } catch {}
  localStorage.removeItem(SESSION_KEY);
  window.location.replace(LOGIN_PATH);
});

// ── Splash + arranque ─────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  const splash = document.getElementById('splash');
  const appEl  = document.getElementById('app');

  let debeCambiarPin = false, motivoPin = '';
  let sinAcceso = false;

  // Refrescar datos del usuario desde Firestore
  // Así asignaciones y cambios de rol se reflejan sin cerrar sesión
  try {
    const doc = await db.collection('users').doc(session.uid).get();
    // Usuario eliminado o desactivado por el admin: pierde el acceso aquí,
    // no solo en el próximo login.
    if (!doc.exists || doc.data().active === false) sinAcceso = true;
    else {
      const fresh = doc.data();
      // OJO: solo sobrescribir si el dato viene bien. Si Firestore devuelve
      // algo incompleto, NO pisamos la sesión buena con undefined.
      if (fresh.role)        session.role        = fresh.role;
      if (fresh.displayName) session.displayName = fresh.displayName;
      session.asignacionActual = fresh.asignacionActual || null;
      session.pinChanged       = fresh.pinChanged === true;
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));

      // Nunca ha personalizado su PIN, o el que tiene es fácil o temporal -> obligarlo.
      // Solo con el dato del servidor: sin señal no podría guardar el PIN nuevo y
      // se quedaría trabado en esa pantalla (se le pide la próxima vez, con señal).
      debeCambiarPin = fresh.pinChanged !== true && !doc.metadata?.fromCache;
      motivoPin = fresh.pinMotivo || '';

      // Admin: sacar de una vez los PIN que aún estén en las fichas de usuario
      // (que leen todos) y pasarlos a la colección protegida. Una vez por equipo.
      // v2: además marca a quien tenga un PIN fácil de antes (se le pide cambiarlo).
      if (fresh.role === 'admin' && !localStorage.getItem('innova_pines_migrados_v2')) {
        llamar('migrarPines').then(r => {
          localStorage.setItem('innova_pines_migrados_v2', '1');
          if (r?.movidos) console.info('[app] PIN protegidos:', r.movidos);
          if (r?.marcados) __appToast(`${r.marcados === 1 ? '1 persona tiene' : r.marcados + ' personas tienen'} un PIN fácil de adivinar: al abrir la app se les pedirá cambiarlo (${(r.nombres || []).slice(0, 6).join(', ')}${r.marcados > 6 ? '…' : ''}).`, 'warn', 12000);
        }).catch(e => console.warn('[app] migrarPines:', e.message));
      }
    }
  } catch (err) {
    // Sin conexión o cuota agotada — usar sesión cacheada, no bloquear el acceso
    console.warn('[app] No se pudo refrescar el usuario, usando sesión cacheada');
  }

  // ── Sesión válida o nada ──────────────────────────
  // Sin un rol conocido la app NO arranca. Antes caía al menú de asistente
  // y un técnico terminaba viendo pantallas que no le tocaban.
  const ROLES_VALIDOS = ['admin', 'asistente', 'tecnico'];
  if (sinAcceso) {
    console.warn('[app] Usuario desactivado o eliminado — cerrando sesión');
    await cerrarSesion();
    return;
  }
  if (!session.uid || !ROLES_VALIDOS.includes(session.role)) {
    console.error('[app] Sesión inválida (rol:', session.role, ') — cerrando sesión');
    await cerrarSesion();
    return;
  }

  splash.classList.add('hidden');

  // ── Muro de mantenimiento (todos menos admin) ──
  const mnt = await estaEnMantenimiento();
  mantenimientoActivo_ = mnt.activo;

  if (mnt.activo && session.role !== 'admin') {
    splash.remove();
    mostrarPantallaMantenimiento(mnt.msg);
    return;   // no se monta la app
  }

  appEl.style.display = 'flex';
  setupTopbar(session);

  // ── PIN obligatorio: bloquea hasta que defina uno propio ──
  if (debeCambiarPin) {
    await abrirCambioPin(true, motivoPin);
    setupTopbar(session);
  }

  // Metas del día (Productividad): se piden ya, sin esperar, para que las pantallas las tengan
  cargarMetas();

  initRouter(session);

  // Sin internet: franja arriba en todas las pantallas (lo que se ve puede no estar al día)
  vigilarAvisos();
  iniciarAvisoConexion();
  // Versión nueva publicada: franja con "Actualizar" (la app abierta no se renueva sola)
  iniciarAvisoVersion();

  // Material por recibir (técnico): aviso en cualquier pantalla, no solo el Inicio
  iniciarAvisoMaterial(session);

  // Cambios importantes de la app: ventana "Novedades", una vez por persona
  iniciarNovedades(session);

  // Factibilidades: lo que vence hoy, mañana o ya venció (una vez al día)
  iniciarAvisoVencimientos(session);

  // Aviso de solicitudes de material (admin/asistente)
  if (session.role === 'admin' || session.role === 'asistente') {
    iniciarAvisoSolicitudes(session);
  }

  // Pinta el botón y la franja según el estado (solo relevante para admin)
  if (session.role === 'admin') pintarEstadoMantenimiento();

  setTimeout(() => splash.remove(), 400);
});

// ══════════════════════════════════════════════════════════════
//  AVISO DE SOLICITUDES DE MATERIAL (admin / asistente)
//  Listener en vivo: badge en la pestaña Bodega + vibración/sonido
//  al llegar una solicitud nueva. Se guarda el conteo por campaña.
// ══════════════════════════════════════════════════════════════

let __unsubSolic = null;
let __solicConocidas = null;   // Set de IDs ya vistos (para detectar nuevas)
window.__solicPorCampana = {}; // { CAMBIOS: 3, AMI: 1, ... }

const CAMP_LABEL_AVISO = {
  CAMBIOS:'Cambio de medidores', AMI:'AMI',
  Caracterizacion:'Caracterización', ReclamosSIGET:'Reclamos SIGET', OTC:'OTC',
};

// Solicitudes pendientes y las que ya tienen un despacho esperando que el
// técnico acepte: esas ya se atendieron y no cuentan en el globo rojo.
let __solicPend = [];                 // [{id, area}]
let __solicEnviadas = new Set();      // solicitudId de despachos por aceptar
let __unsubDespSolic = null;

function recontarSolicitudes(){
  const porCampana={};
  __solicPend.forEach(s=>{
    if (__solicEnviadas.has(s.id)) return;
    porCampana[s.area]=(porCampana[s.area]||0)+1;
  });
  window.__solicPorCampana=porCampana;
  pintarBadgeSolicitudes();
}
window.__recontarSolicitudes = recontarSolicitudes;

function iniciarAvisoSolicitudes(session){
  try{
    // Cerrar listener anterior si lo hubiera
    if (__unsubSolic) { try{ __unsubSolic(); }catch{} __unsubSolic=null; }
    if (__unsubDespSolic) { try{ __unsubDespSolic(); }catch{} __unsubDespSolic=null; }

    __unsubDespSolic = db.collection('despachos_pendientes')
      .onSnapshot(snap=>{
        __solicEnviadas=new Set(snap.docs.map(d=>d.data().solicitudId).filter(Boolean));
        recontarSolicitudes();
      }, err=>{
        console.warn('[app] Listener de despachos por aceptar falló:', err.message);
      });

    __unsubSolic = db.collection('solicitudes_material')
      .where('estado','==','pendiente')
      .onSnapshot(snap=>{
        const idsActuales=new Set();
        __solicPend=[];
        snap.forEach(doc=>{
          const s=doc.data();
          idsActuales.add(doc.id);
          __solicPend.push({id:doc.id, area:s.area||'CAMBIOS'});
        });

        // Detectar solicitudes NUEVAS (no en la primera carga)
        if (__solicConocidas !== null){
          let hayNueva=false;
          idsActuales.forEach(id=>{ if(!__solicConocidas.has(id)) hayNueva=true; });
          if (hayNueva) avisarSolicitudNueva();
        }
        __solicConocidas=idsActuales;

        recontarSolicitudes();
      }, err=>{
        console.warn('[app] Listener de solicitudes falló:', err.message);
      });
  }catch(e){
    console.warn('[app] No se pudo iniciar aviso de solicitudes:', e.message);
  }
}

// Pinta el badge rojo sobre la pestaña Bodega con el total pendiente
function pintarBadgeSolicitudes(){
  const total=Object.values(window.__solicPorCampana||{}).reduce((a,b)=>a+b,0);
  const badge=document.querySelector('.nav-badge[data-badge-for="bodega"]');
  if(badge){
    if(total>0){ badge.textContent=total>99?'99+':String(total); badge.style.display=''; }
    else badge.style.display='none';
  }
  // Avisar al dashboard si está escuchando
  if(window.__onSolicitudesCambio) window.__onSolicitudesCambio(window.__solicPorCampana);
}
window.__pintarBadgeSolicitudes = pintarBadgeSolicitudes;

// Vibración + sonido corto al llegar una solicitud nueva
function avisarSolicitudNueva(){
  try{ if(navigator.vibrate) navigator.vibrate([120,60,120]); }catch{}
  try{
    const ctx=new (window.AudioContext||window.webkitAudioContext)();
    const o=ctx.createOscillator(), g=ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value=880; o.type='sine';
    g.gain.setValueAtTime(0.001,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25,ctx.currentTime+0.03);
    g.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+0.4);
    o.start(); o.stop(ctx.currentTime+0.42);
  }catch{}
  // Toast si está disponible
  try{ __appToast('Nueva solicitud de material','ok'); }catch{}
}
