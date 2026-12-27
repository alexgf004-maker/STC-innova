/**
 * js/views/factibilidades_acciones.js
 * Acciones del técnico sobre una orden de Factibilidades, compartidas por la
 * lista y el mapa: registrar resultado y corregir la ubicación con el GPS.
 *
 * Cada acción guarda quién y cuándo (trazabilidad). El técnico solo toca los
 * campos que permiten las reglas de Firestore (SPEC sección 10): nunca
 * latOriginal/lngOriginal (los guarda el importador una sola vez),
 * asignadoUid ni fechaLiberacion.
 */

import { db } from '../firebase.js';
import { COL_ORDENES } from '../factibilidades_comun.js';
import { toast, escapeHtml, guardarConEspera } from '../ui.js';
import { abrirHoja, cerrarHoja, botonesResultado, elegirUno, CHECK_HOJA } from '../hoja.js';
import { vencimiento } from '../dias_habiles.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const ID_RESULTADO = 'fb-sheet-resultado';
const ID_GPS = 'fb-sheet-gps';
const ID_REASIGNAR = 'fb-sheet-reasignar';

export const RESULTADOS = {
  factible:    { texto: 'Factible',    pill: 'ok',   cierra: true,  obsObligatoria: false },
  no_factible: { texto: 'No factible', pill: 'crit', cierra: true,  obsObligatoria: false },
  sin_acceso:  { texto: 'Sin acceso',  pill: 'warn', cierra: false, obsObligatoria: true },
};

/** ¿Puede este usuario registrar resultado o corregir la ubicación? */
export function puedeActuar(o, session) {
  return !!o && session.role === 'tecnico' && o.asignadoUid === session.uid && o.estado !== 'cerrada';
}

const hoja = (id, o) => abrirHoja(id, { ...o, alCerrar: () => cerrar(id) });
function cerrar(id) {
  if (id === ID_GPS) pararGps();
  cerrarHoja(id);
}

/** Quitar las hojas al salir de la vista. */
export function cerrarHojas() {
  pararGps();
  [ID_RESULTADO, ID_GPS, ID_REASIGNAR].forEach(id => document.getElementById(id)?.remove());
}

// ── Registrar resultado ───────────────────────────
// Factible y No factible cierran la orden. Sin acceso la deja abierta
// (sigue contando días) y suma la visita al historial.
export function abrirResultado(o, session, alGuardar) {
  if (!puedeActuar(o, session)) return;
  const sh = hoja(ID_RESULTADO, {
    etiqueta: `Orden ${o.numeroOrden || ''}`, titulo: o.cliente || 'Resultado de la visita', sub: o.direccion || '',
    cuerpo: `
      <div id="fbr-opciones">${botonesResultado(Object.entries(RESULTADOS))}</div>
      <div class="hj-ayuda" id="fbr-ayuda">¿Cómo salió la visita?</div>
      <textarea class="form-input hj-nota" id="fbr-obs" rows="3" placeholder="Observación" aria-label="Observación"></textarea>
      <div class="form-error" id="fbr-error"></div>`,
    pie: '<button class="hj-btn" id="fbr-guardar" disabled><span id="fbr-guardar-lbl">Elige el resultado</span></button>' });

  let elegido = null;
  const ayuda = {
    factible:    'La orden se cierra como factible.',
    no_factible: 'La orden se cierra como no factible. Si quieres, anota por qué.',
    sin_acceso:  'Sigue abierta y sigue contando días. Queda registrada la visita.',
  };
  const textoBoton = () => (RESULTADOS[elegido].cierra ? `Cerrar como ${RESULTADOS[elegido].texto.toLowerCase()}` : 'Guardar visita');
  elegirUno(sh, '#fbr-opciones .hj-op', b => {
    elegido = b.dataset.val;
    sh.querySelector('#fbr-obs').placeholder = RESULTADOS[elegido].obsObligatoria ? '¿Por qué no se pudo entrar? (obligatorio)' : 'Observación (opcional)';
    sh.querySelector('#fbr-ayuda').textContent = ayuda[elegido];
    sh.querySelector('#fbr-error').style.display = 'none';
    sh.querySelector('#fbr-guardar').disabled = false;
    sh.querySelector('#fbr-guardar-lbl').textContent = textoBoton();
  });

  sh.querySelector('#fbr-guardar').onclick = async () => {
    const err = sh.querySelector('#fbr-error');
    const obs = sh.querySelector('#fbr-obs').value.trim();
    const falla = m => { err.textContent = m; err.style.display = 'block'; };
    if (!elegido) return falla('Elige el resultado.');
    const r = RESULTADOS[elegido];
    if (r.obsObligatoria && obs.length < 3) return falla('Escribe la observación: es obligatoria para "' + r.texto + '".');

    const btn = sh.querySelector('#fbr-guardar');
    btn.disabled = true;
    sh.querySelector('#fbr-guardar-lbl').innerHTML = '<div class="spinner"></div>';
    const ahora = firebase.firestore.Timestamp.now();
    const cambios = r.cierra
      ? { estado: 'cerrada', resultado: elegido, observacion: obs, fechaHecha: ahora, hechaPor: session.displayName }
      : { estado: 'visita', resultado: elegido, observacion: obs,
          visitas: firebase.firestore.FieldValue.arrayUnion({ fecha: ahora, tecnico: session.displayName, observacion: obs }) };
    try {
      await guardarConEspera(db.collection(COL_ORDENES).doc(o.id).update(cambios));
      cerrar(ID_RESULTADO);
      toast(r.cierra ? `Orden cerrada · ${r.texto}` : 'Visita sin acceso registrada', 'ok');
      if (alGuardar) alGuardar(elegido);
    } catch (e) {
      console.error('[factibilidades] resultado:', e);
      falla('No se pudo guardar: ' + e.message);
      btn.disabled = false;
      sh.querySelector('#fbr-guardar-lbl').textContent = textoBoton();
    }
  };
}

// ── Corregir ubicación con el GPS ─────────────────
// Estando en el sitio, toma la posición del teléfono como la coordenada
// correcta. La precisión se actualiza en vivo mientras la hoja está abierta
// (mejora a los pocos segundos) y se pide confirmar antes de guardar.
const PRECISION_BUENA = 25;    // metros
const PRECISION_MAXIMA = 100;  // con más error que esto no se deja guardar
let pararGps_ = null;
function pararGps() { if (pararGps_) { try { pararGps_(); } catch {} pararGps_ = null; } }

// Fuente de posiciones: fn(ok, fallo) -> función para dejar de escuchar.
// El mapa pasa la suya (ya tiene el GPS encendido); si no, se abre uno aquí.
function gpsPropio(ok, fallo) {
  const id = navigator.geolocation.watchPosition(
    p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy }),
    fallo, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  return () => navigator.geolocation.clearWatch(id);
}

function distanciaM(a, b) {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';

// Coordenadas escritas o pegadas: "13.70123, -89.21234", "13.70123 -89.21234",
// con coma decimal ("13,70123 -89,21234") o un enlace de Google Maps. Si
// falta el signo de la longitud o vienen al revés, se corrige (El Salvador).
const enSV = (lat, lng) => lat > 12.9 && lat < 14.6 && lng > -90.3 && lng < -87.5;
export function leerCoordenadas(texto) {
  let t = String(texto || '').trim();
  if (!t) return null;
  const enlace = t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  let nums;
  if (enlace) nums = [enlace[1], enlace[2]];
  else if (/^-?\d+,\d+[\s;]+-?\d+,\d+$/.test(t)) nums = t.split(/[\s;]+/).map(x => x.replace(',', '.'));
  else nums = t.match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length !== 2) return null;
  let [a, b] = nums.map(Number);
  if (!isFinite(a) || !isFinite(b)) return null;
  for (const [lat, lng] of [[a, b], [b, a], [a, -Math.abs(b)], [b, -Math.abs(a)]]) if (enSV(lat, lng)) return { lat, lng };
  return null;
}

export function corregirUbicacion(o, session, alGuardar, fuenteGps = gpsPropio) {
  if (!puedeActuar(o, session)) return;
  const hayGps = !!navigator.geolocation;

  const sh = hoja(ID_GPS, {
    etiqueta: `Orden ${o.numeroOrden || ''}`, titulo: 'Corregir ubicación', sub: 'Hazlo estando en el sitio: tu posición queda como la correcta',
    cuerpo: `
      <div class="hj-caja" id="fbg-estado"><div class="spinner" style="flex-shrink:0"></div><div class="tb-s" style="margin:0">Buscando tu posición…</div></div>
      <div class="form-error" id="fbg-error"></div>
      <button class="hj-btn" id="fbg-guardar" disabled>Usar esta ubicación</button>
      <button class="hj-btn dos" id="fbg-manual-abrir">Escribir las coordenadas a mano</button>
      <div id="fbg-manual" style="display:none">
        <div class="tb-lbl" style="margin:20px 0 9px">Coordenadas a mano</div>
        <input class="form-input hj-nota" id="fbg-manual-val" inputmode="text" autocomplete="off" spellcheck="false" placeholder="13.70123, -89.21234" aria-label="Coordenadas"/>
        <div class="tb-s" style="margin-top:7px">Latitud y longitud, o pega el enlace o las coordenadas que copias de Google Maps.</div>
        <div class="tb-s" id="fbg-manual-info" style="min-height:18px"></div>
        <button class="hj-btn" id="fbg-manual-guardar" disabled>Guardar estas coordenadas</button>
      </div>` });

  const sinGps = (t, s) => {
    sh.querySelector('#fbg-estado').innerHTML = `<span class="hj-ic" style="--c:#ef4444"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="22" height="22"><path d="M3 3l18 18M12 2v3M12 19v3M2 12h3M19 12h3"/></svg></span>
      <div style="flex:1;min-width:0"><div class="tb-t">${t}</div><div class="tb-s">${s}</div></div>`;
  };
  let pos = null;
  const btnG = sh.querySelector('#fbg-guardar');
  const actual = [parseFloat(o.latitud), parseFloat(o.longitud)];
  const hayActual = isFinite(actual[0]) && isFinite(actual[1]);

  const medir = () => {
    pararGps();
    pararGps_ = fuenteGps(p => {
      if (!document.getElementById(ID_GPS)) return;
      pos = p;
      sh.querySelector('#fbg-error').style.display = 'none';
      const buena = pos.precision <= PRECISION_BUENA;
      const usable = pos.precision <= PRECISION_MAXIMA;
      const color = buena ? '#22c55e' : usable ? '#fbbf24' : '#ef4444';
      const dist = hayActual ? distanciaM(actual, [pos.lat, pos.lng]) : null;
      sh.querySelector('#fbg-estado').innerHTML = `
        <span class="hj-ic" style="--c:${color}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="22" height="22"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg></span>
        <div style="flex:1;min-width:0">
          <div class="tb-t">Precisión de ±${Math.round(pos.precision)} m</div>
          <div class="tb-s">${buena ? 'Buena señal' : usable ? 'Señal regular: si puedes, espera unos segundos a cielo abierto' : 'Señal muy débil: espera a cielo abierto, se actualiza sola'}</div>
          ${dist != null ? `<div class="tb-s">El punto se moverá ${fmtDist(dist)}</div>` : ''}
        </div>`;
      btnG.disabled = !usable;
    }, e => {
      if (!document.getElementById(ID_GPS) || pos) return;
      if (e.code === 1) { sinGps('Sin permiso de ubicación', 'Permite el acceso a la ubicación para esta app, o escribe las coordenadas a mano.'); return; }
      const err = sh.querySelector('#fbg-error');
      err.textContent = 'El GPS aún no responde. Sal a cielo abierto y espera un momento.';
      err.style.display = 'block';
    });
  };
  if (hayGps) medir();
  else sinGps('Sin GPS disponible', 'Escribe las coordenadas a mano.');

  // Guarda la ubicación (por GPS o escrita a mano) con los mismos campos
  const guardar = async (p, boton, pregunta) => {
    const dist = hayActual ? distanciaM(actual, [p.lat, p.lng]) : null;
    if (dist != null && dist > 2000 && !confirm(`La nueva ubicación está a ${fmtDist(dist)} del punto actual. ${pregunta}`)) return;
    boton.disabled = true;
    try {
      await guardarConEspera(db.collection(COL_ORDENES).doc(o.id).update({
        latitud: p.lat, longitud: p.lng,
        coordCorregida: true,
        corregidaPor: session.displayName,
        fechaCorreccion: firebase.firestore.Timestamp.now(),
      }));
      cerrar(ID_GPS);
      toast('Ubicación corregida', 'ok');
      if (alGuardar) alGuardar(p);
    } catch (e) {
      console.error('[factibilidades] ubicación:', e);
      const err = sh.querySelector('#fbg-error');
      err.textContent = 'No se pudo guardar: ' + e.message;
      err.style.display = 'block';
      boton.disabled = false;
    }
  };

  btnG.onclick = () => { if (pos) guardar(pos, btnG, '¿Seguro que estás en el sitio de la orden?'); };

  // A mano: se valida mientras escribe y se dice cuánto se moverá el punto
  const caja = sh.querySelector('#fbg-manual');
  const inpM = sh.querySelector('#fbg-manual-val');
  const infoM = sh.querySelector('#fbg-manual-info');
  const btnM = sh.querySelector('#fbg-manual-guardar');
  let manual = null;
  sh.querySelector('#fbg-manual-abrir').onclick = e => {
    caja.style.display = 'block';
    e.currentTarget.style.display = 'none';
    inpM.focus();
  };
  if (!hayGps) sh.querySelector('#fbg-manual-abrir').click();
  inpM.oninput = () => {
    manual = leerCoordenadas(inpM.value);
    if (!inpM.value.trim()) infoM.innerHTML = '';
    else if (!manual) infoM.innerHTML = '<span class="hj-mal">No se entienden o no caen en El Salvador. Ejemplo: 13.70123, -89.21234</span>';
    else {
      const d = hayActual ? distanciaM(actual, [manual.lat, manual.lng]) : null;
      infoM.innerHTML = `<span class="hj-bien">${manual.lat.toFixed(6)}, ${manual.lng.toFixed(6)}</span>`
        + (d != null ? `<span style="color:var(--text-3)"> · el punto se moverá ${fmtDist(d)}</span>` : '');
    }
    btnM.disabled = !manual;
  };
  btnM.onclick = () => { if (manual) guardar(manual, btnM, '¿Seguro que son las coordenadas de esta orden?'); };
}

// ── Reasignar (admin / asistente) ─────────────────
// Una o varias órdenes a otro técnico del área. Marca asignacionManual para
// que una nueva importación del Excel no pise la decisión del admin.
// abiertas: todas las abiertas a la vista, para mostrar la carga de cada quien.
const INICIALES = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(p => [...p][0] || '').join('').toUpperCase();
const PERSONA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 016-6h4a6 6 0 016 6v1"/></svg>';
export function abrirReasignar(ordenes, session, tecnicos, alGuardar, { abiertas = [], festivos = new Set() } = {}) {
  const lista = (ordenes || []).filter(Boolean);
  if (!lista.length || session.role === 'tecnico') return;
  const duenos = new Set(lista.map(o => o.asignadoUid || ''));
  const unico = duenos.size === 1 ? [...duenos][0] : null, una = lista.length === 1;
  const tecs = [...tecnicos].sort((a, b) => String(a.displayName).localeCompare(String(b.displayName), 'es'));
  const carga = new Map();
  abiertas.filter(o => o.estado !== 'cerrada').forEach(o => {
    const c = carga.get(o.asignadoUid || '') || { n: 0, venc: 0 };
    c.n++; if (vencimiento(o, festivos).estado === 'vencida') c.venc++;
    carga.set(o.asignadoUid || '', c);
  });
  const de = uid => carga.get(uid) || { n: 0, venc: 0 };
  // Con cuántas quedaría: las que ya son suyas no se suman dos veces
  const suma = uid => lista.filter(o => (o.asignadoUid || '') !== uid).length;
  const otros = tecs.filter(u => u.id !== unico);
  const tarjeta = u => { const c = de(u.id); return `<button type="button" class="hj-tec" data-uid="${esc(u.id)}" aria-pressed="false">
      <span class="hj-tec-c"><i>${esc(INICIALES(u.displayName))}</i>${c.venc ? `<em>${c.venc} vencida${c.venc === 1 ? '' : 's'}</em>` : ''}<u>${CHECK_HOJA}</u></span>
      <b class="tb-t">${esc(u.displayName)}</b>
      <span class="tb-n">${c.n}<small> pendiente${c.n === 1 ? '' : 's'}</small><strong> &rarr; ${c.n + suma(u.id)}</strong></span></button>`; };
  const quien = unico === null ? `Ahora están repartidas entre ${duenos.size}${duenos.has('') ? ', contando las libres' : ' técnicos'}`
    : unico === '' ? `Ahora ${una ? 'está' : 'están'} sin asignar` : `Ahora ${una ? 'la' : 'las'} tiene ${lista[0].asignadoNombre || 'otro técnico'}`;
  const sh = hoja(ID_REASIGNAR, {
    etiqueta: una ? `Orden ${lista[0].numeroOrden || ''}` : '', titulo: una ? 'Reasignar orden' : `Reasignar ${lista.length} órdenes`, sub: quien,
    cuerpo: `${tecs.length ? '' : '<div class="tb-s" style="margin-bottom:12px">No hay técnicos activos asignados a Factibilidades. Asígnalos en Usuarios.</div>'}
      <div class="hj-tecs">${otros.map(tarjeta).join('')}
        ${unico === '' ? '' : `<button type="button" class="hj-tec libre" data-uid="" aria-pressed="false"><span class="hj-tec-c"><i>${PERSONA}</i><u>${CHECK_HOJA}</u></span>
          <b class="tb-t">Sin asignar</b><span class="tb-s">Ningún técnico ${una ? 'la' : 'las'} verá</span></button>`}</div>
      <div class="form-error" id="fbx-error"></div>`,
    pie: '<button class="hj-btn" id="fbx-guardar" disabled><span id="fbx-guardar-lbl">Elige un técnico</span></button>' });

  let elegido = null;
  const textoBoton = () => (elegido ? `Reasignar a ${tecs.find(u => u.id === elegido)?.displayName || ''}` : 'Dejar sin asignar');
  elegirUno(sh, '.hj-tec', b => {
    elegido = b.dataset.uid;
    sh.querySelector('#fbx-guardar').disabled = false;
    sh.querySelector('#fbx-guardar-lbl').textContent = textoBoton();
  });
  sh.querySelector('#fbx-guardar').onclick = async () => {
    const err = sh.querySelector('#fbx-error');
    if (elegido == null) return;
    const tec = tecs.find(u => u.id === elegido) || null;
    const btn = sh.querySelector('#fbx-guardar');
    btn.disabled = true;
    sh.querySelector('#fbx-guardar-lbl').innerHTML = '<div class="spinner"></div>';
    const datos = {
      asignadoUid: tec ? tec.id : null,
      asignadoNombre: tec ? tec.displayName : null,
      asignacionManual: true,
      reasignadoPor: session.displayName,
      reasignadoEn: firebase.firestore.Timestamp.now(),
    };
    try {
      // Lotes de hasta 450 escrituras (el límite de Firestore es 500)
      for (let i = 0; i < lista.length; i += 450) {
        const lote = db.batch();
        lista.slice(i, i + 450).forEach(o => lote.update(db.collection(COL_ORDENES).doc(o.id), datos));
        await guardarConEspera(lote.commit());
      }
      cerrar(ID_REASIGNAR);
      toast(`${lista.length === 1 ? 'Orden reasignada' : lista.length + ' órdenes reasignadas'} ${tec ? 'a ' + tec.displayName : 'sin técnico'}`, 'ok');
      if (alGuardar) alGuardar(tec);
    } catch (e) {
      console.error('[factibilidades] reasignar:', e);
      err.textContent = 'No se pudo guardar: ' + e.message; err.style.display = 'block';
      btn.disabled = false;
      sh.querySelector('#fbx-guardar-lbl').textContent = textoBoton();
    }
  };
}
