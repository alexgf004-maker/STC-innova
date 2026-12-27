/**
 * js/views/revisiones.js
 * Oficina: la revisión de vehículo antes de salir de TODAS las áreas que la
 * tienen, en un solo lugar (Inicio de oficina, Gestión). Arriba se elige el
 * área; las áreas salen de REVISIONES_OFICINA (js/revision_vehiculo.js).
 *   Revisiones  por día: cada pareja asignada (o cada vehículo, según el área)
 *               con su revisión (todo bien, fallas en rojo) o "sin revisar";
 *               detalle, PDF y borrar para que la repitan.
 *   Kilometraje cada vehículo del área con su último kilometraje, lo recorrido
 *               en 7 y 30 días y día a día; Excel; corregir el último (si alguien
 *               se equivocó, para no dejar el vehículo trabado). Ver js/kilometraje.js.
 *   Ajustes     vehículos (equipo N°), puntos del vehículo y herramientas del área.
 * Interruptor (solo admin), debajo del selector: activar o desactivar la
 * revisión del área (revisionActiva en su config). Desactivada, a los técnicos
 * no se les pide nada; lo ya guardado se sigue viendo aquí.
 * Mantenimiento conserva además su pestaña "Vehículos": son los mismos datos.
 * La lista de vehículos y motos es UNA para toda la empresa (js/flota.js): se
 * maneja en Ajustes (la misma en todas las áreas) y el kilometraje es por vehículo.
 * Factibilidades (tipo 'moto', por técnico): el checklist de motocicleta, con
 * su resultado (apta / requiere mantenimiento / no apta) y sus propios Ajustes
 * (elementos a revisar y EPP; las motos, solo con placa, en la lista única).
 * Exporta: init(container, session), cleanup()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { claveDia, fechaLarga, horaTexto, fallasRevision, faltanFirmas, PUNTOS_VEHICULO_DEFECTO } from '../mantenimiento_comun.js';
import { REVISIONES_OFICINA, normalizarConfig, idRevisionPareja, idRevisionTecnico, resultadoMoto, PUNTOS_MOTO, EPP_MOTO } from '../revision_vehiculo.js';
import { htmlRevision } from './mantenimiento_revision.js';
import { htmlRevisionMoto } from './revision_moto.js';
import { descargarRevisionPdf } from '../mantenimiento_pdf.js';
import { COL_KM, refKm, textoKm } from '../kilometraje.js';
import { suscribirFlota, guardarFlota, guardarFlotaInicial, idDeNombre, TIPOS, normalizarMant, estadoMant, AVISO_MANT_KM, claveVehiculo, buscarEnLista } from '../flota.js';
import { xlsxListo } from '../libs.js';

const CLAVE_AREA = 'rv_area';   // el área elegida, para volver a ella (solo comodidad)
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  chev:   '<polyline points="9 18 15 12 9 6"/>',
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  basura: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',
  doc:    '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
};

let container_, session_, a_ = REVISIONES_OFICINA[0], tab_ = 'dia', dia_ = '';
let revs_ = null, parejas_ = null, tecnicos_ = null, cfg_ = null, error_ = '';
let flota_ = null, offFlota_ = null;   // la lista única de vehículos (no depende del área)
let offArea_ = [], offDia_ = null;

const leerArea = () => { try { return localStorage.getItem(CLAVE_AREA); } catch { return null; } };
const recordarArea = k => { try { localStorage.setItem(CLAVE_AREA, k); } catch {} };

function soltarArea() {
  offArea_.forEach(f => { try { f(); } catch {} });
  offArea_ = [];
  if (offDia_) { try { offDia_(); } catch {} offDia_ = null; }
}
export function cleanup() {
  soltarArea();
  if (offFlota_) { try { offFlota_(); } catch {} offFlota_ = null; }
  document.getElementById('rv-detalle')?.remove();
  document.getElementById('rv-mant-hoja')?.remove();
}

export function init(container, session) {
  cleanup();
  container_ = container; session_ = session;
  if (session.role !== 'admin' && session.role !== 'asistente') {
    container.innerHTML = '<div class="dev-module"><div class="dev-title">Solo para la oficina</div></div>';
    return;
  }
  a_ = REVISIONES_OFICINA.find(x => x.area === leerArea()) || a_ || REVISIONES_OFICINA[0];
  dia_ = dia_ || claveDia();
  container.innerHTML = `
    <div class="ds-view anim-up">
      <div style="margin-bottom:14px">
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Revisión de vehículos</div>
        <div style="font-size:12px;color:var(--text-3);margin-top:4px" id="rv-sub"></div>
      </div>
      <div class="rv-areas" role="tablist" aria-label="Área">
        ${REVISIONES_OFICINA.map(x => `<button class="rv-area" data-area="${esc(x.area)}" style="--c:${x.color}"><span class="rv-area-pt"></span>${esc(x.corto || x.nombre)}</button>`).join('')}
      </div>
      <div id="rv-activa"></div>
      <div class="area-tabs" style="margin-bottom:14px">
        <button class="area-tab rv-tab" data-tab="dia">Revisiones</button>
        <button class="area-tab rv-tab" data-tab="km">Garaje</button>
        <button class="area-tab rv-tab" data-tab="ajustes">Ajustes</button>
      </div>
      <div id="rv-cont"></div>
    </div>`;
  container.querySelectorAll('.rv-tab').forEach(t => t.onclick = () => setTab(t.dataset.tab));
  // La lista única de vehículos; la primera vez se guarda juntando las de cada área
  guardarFlotaInicial().catch(err => console.warn('[revisiones] lista de vehículos:', err.message));
  offFlota_ = suscribirFlota(l => { flota_ = l; if (tab_ !== 'dia') pintar(); });
  container.querySelectorAll('.rv-area').forEach(b => b.onclick = () => {
    const x = REVISIONES_OFICINA.find(y => y.area === b.dataset.area);
    if (x && x !== a_) elegirArea(x);
  });
  elegirArea(a_);
}

/** Cambia de área: colores, listas y revisiones de esa área. */
function elegirArea(x) {
  soltarArea();
  a_ = x; recordarArea(x.area);
  revs_ = null; parejas_ = null; tecnicos_ = null; cfg_ = null; error_ = '';
  container_.querySelectorAll('.rv-area').forEach(b => b.classList.toggle('on', b.dataset.area === x.area));
  container_.querySelector('.rv-area.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });   // con muchas áreas, que se vea la elegida
  container_.querySelector('#rv-sub').textContent = `${x.nombre} · una por ${x.por === 'pareja' ? 'pareja' : x.por === 'tecnico' ? 'técnico' : 'vehículo'} al día, antes de salir`;
  temaArea(x.cls);

  offArea_.push(x.config().onSnapshot(s => { if (a_ !== x) return; cfg_ = normalizarConfig(x.area, s.exists ? s.data() : {}); pintar(); },
    () => { if (a_ !== x) return; cfg_ = normalizarConfig(x.area, {}); pintar(); }));
  if (x.por === 'pareja') {
    // Parejas asignadas hoy al área (filtrando por área: ver CLAUDE.md)
    db.collection('users').where('asignacionActual.area', '==', x.area).get().then(snap => {
      if (a_ !== x) return;
      const m = new Map();
      snap.docs.map(d => d.data()).filter(u => u.active !== false && u.role === 'tecnico').forEach(u => {
        const p = u.asignacionActual?.destino || 'Sin pareja';
        if (!m.has(p)) m.set(p, []);
        m.get(p).push(u.displayName || u.username || '');
      });
      parejas_ = [...m.entries()].map(([pareja, nombres]) => ({ pareja, nombres })).sort((a, b) => a.pareja.localeCompare(b.pareja, 'es', { numeric: true }));
      pintar();
    }).catch(() => { if (a_ !== x) return; parejas_ = []; pintar(); });
  } else if (x.por === 'tecnico') {
    // Técnicos asignados hoy al área (filtrando por área: ver CLAUDE.md)
    db.collection('users').where('asignacionActual.area', '==', x.area).get().then(snap => {
      if (a_ !== x) return;
      tecnicos_ = snap.docs.filter(d => d.data().active !== false && d.data().role === 'tecnico')
        .map(d => ({ uid: d.id, nombre: d.data().displayName || d.data().username || 'Sin nombre' }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
      pintar();
    }).catch(() => { if (a_ !== x) return; tecnicos_ = []; pintar(); });
  }
  escucharDia();
  setTab(tab_);
}

// El tema de colores de la pantalla sigue al área elegida (como lo hace el router al entrar).
function temaArea(cls) {
  document.body.dataset.area = cls;
  clearTimeout(temaArea._t);
  temaArea._t = setTimeout(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && document.body.dataset.area === cls) meta.setAttribute('content', getComputedStyle(document.body).getPropertyValue('--tema-base').trim());
  }, 650);
}

function setTab(t) {
  tab_ = t;
  container_.querySelectorAll('.rv-tab').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === t);
    REVISIONES_OFICINA.forEach(x => b.classList.remove(x.cls));
    if (b.dataset.tab === t) b.classList.add(a_.cls);
  });
  pintar();
}
function pintar() {
  if (!container_?.isConnected) return;
  pintarInterruptor();
  if (tab_ === 'ajustes') pintarAjustes(); else if (tab_ === 'km') pintarKm(); else pintarDia();
}

// Activar o desactivar la revisión del área: solo el admin la cambia
function pintarInterruptor() {
  const el = container_.querySelector('#rv-activa');
  if (!el) return;
  if (!cfg_) { el.innerHTML = ''; return; }
  const x = a_, on = cfg_.revisionActiva !== false, admin = session_?.role === 'admin';
  const que = x.tipo === 'moto' ? 'El checklist de moto' : 'La revisión de vehículo';
  el.innerHTML = `<div class="rv-activa ${on ? 'on' : ''}">
      <div style="flex:1;min-width:0">
        <div style="font-size:14px;font-weight:700;color:var(--text)">${on ? 'Activada' : 'Desactivada'}</div>
        <div style="font-size:12px;color:var(--text-3);margin-top:2px">${on
          ? `${que} se pide a los técnicos de ${esc(x.nombre)} antes de salir.`
          : `A los técnicos de ${esc(x.nombre)} no se les pide; trabajan sin ella.`}${admin ? '' : ' Solo el admin la cambia.'}</div>
      </div>
      ${admin ? `<button type="button" class="rv-switch ${on ? 'on' : ''}" id="rv-switch" role="switch" aria-checked="${on}" aria-label="Activar o desactivar"><i></i></button>` : ''}
    </div>`;
  el.querySelector('#rv-switch')?.addEventListener('click', () => {
    const nuevo = !on;
    const msg = nuevo
      ? `¿Activar ${que.toLowerCase()} en ${x.nombre}? Desde ahora se les pedirá antes de salir${x.area === 'Mantenimiento' ? ' (sin ella no inician la jornada)' : ' (sin ella no ven órdenes ni mapa)'}.`
      : `¿Desactivar ${que.toLowerCase()} en ${x.nombre}? Ya no se les pedirá ni se les bloqueará nada. Lo ya guardado se conserva.`;
    if (!window.confirm(msg)) return;
    x.config().set({ revisionActiva: nuevo }, { merge: true })
      .then(() => toast(nuevo ? 'Revisión activada' : 'Revisión desactivada', 'ok'))
      .catch(err => toast('No se pudo cambiar: ' + err.message, 'error'));
  });
}

function escucharDia() {
  if (offDia_) { try { offDia_(); } catch {} }
  const x = a_;
  revs_ = null; error_ = '';
  offDia_ = db.collection(x.col).where('fecha', '==', dia_).onSnapshot(snap => {
    if (a_ !== x) return;
    revs_ = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.revisadaEn || 0) - (b.revisadaEn || 0));
    if (tab_ === 'dia') pintar();
  }, err => {
    if (a_ !== x) return;
    revs_ = [];
    error_ = err.code === 'permission-denied' ? `Falta el permiso en las reglas de Firestore (${x.col}).` : err.message;
    if (tab_ === 'dia') pintar();
  });
}

/** Filas del día: cada pareja (o vehículo) con su revisión, y las revisiones que no calzan con ninguna. */
function filasDia(lista) {
  if (a_.por === 'tecnico') {
    const ts = tecnicos_ || [];
    return [
      ...ts.map(t => ({ titulo: t.nombre, nombres: [], r: lista.find(r => r.id === idRevisionTecnico(dia_, t.uid)) })),
      ...lista.filter(r => !ts.some(t => r.id === idRevisionTecnico(dia_, t.uid))).map(r => ({ titulo: r.revisadoPorNombre || 'Técnico', nombres: [], r })),
    ];
  }
  if (a_.por === 'pareja') {
    const ps = parejas_ || [];
    return [
      ...ps.map(p => ({ titulo: p.pareja, nombres: p.nombres, r: lista.find(r => r.id === idRevisionPareja(dia_, p.pareja)) })),
      ...lista.filter(r => !ps.some(p => r.id === idRevisionPareja(dia_, p.pareja))).map(r => ({ titulo: r.pareja || 'Pareja', nombres: [], r })),
    ];
  }
  // Por vehículo: los revisados ese día (la lista de vehículos es de toda la empresa)
  return lista.map(r => ({ titulo: `Equipo ${r.vehiculo || ''}`, nombres: [], r }));
}

function pintarDia() {
  const cont = container_.querySelector('#rv-cont');
  if (!cont) return;
  const lista = revs_ || [];
  const listo = !!revs_ && (a_.por === 'pareja' ? !!parejas_ : a_.por === 'tecnico' ? !!tecnicos_ : !!cfg_);
  const moto = a_.tipo === 'moto';
  const filas = listo ? filasDia(lista) : [];
  // Con problema: algo en "No" o, en la moto, un resultado que no es "Apta"
  const conFallas = lista.filter(r => fallasRevision(r).length || (moto && r.resultado && r.resultado !== 'apta')).length;
  const sin = filas.filter(f => !f.r).length;
  const vacio = a_.por !== 'vehiculo'
    ? `<div class="dev-module"><div class="dev-title">Sin ${a_.por === 'pareja' ? 'parejas' : 'técnicos'}</div><p>No hay técnicos asignados hoy a ${esc(a_.nombre)}.</p></div>`
    : '<div class="dev-module"><div class="dev-title">Sin revisiones</div><p>Todavía no se ha revisado ningún vehículo este día.</p></div>';
  cont.innerHTML = `
    <input type="date" class="form-input" id="rv-dia" value="${esc(dia_)}" style="margin-bottom:10px"/>
    <div class="ds-mini" style="margin-bottom:14px">
      <div class="ds-m"><div class="ds-num-md">${revs_ ? lista.length : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Revisadas</div></div>
      <div class="ds-m"><div class="ds-num-md" style="color:${conFallas ? '#f87171' : 'inherit'}">${revs_ ? conFallas : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Con fallas</div></div>
      <div class="ds-m"><div class="ds-num-md" style="color:${sin ? '#fbbf24' : 'inherit'}">${listo && a_.por !== 'vehiculo' ? sin : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Sin revisar</div></div>
    </div>
    ${error_ ? `<div class="dev-module"><div class="dev-title">No se pudieron cargar las revisiones</div><p>${esc(error_)}</p></div>` : ''}
    ${a_.por !== 'vehiculo' && dia_ !== claveDia() ? `<div class="mn-nota" style="margin:-4px 0 10px">${a_.por === 'pareja' ? 'Las parejas que se muestran son las asignadas' : 'Los técnicos que se muestran son los asignados'} hoy; las revisiones son del ${esc(dia_.split('-').reverse().join('/'))}.</div>` : ''}
    <div class="flex-col gap-8">
      ${!listo ? '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'
        : filas.length ? filas.map(({ titulo, nombres, r }) => {
          const f = r ? fallasRevision(r) : [];
          const equipo = a_.por === 'pareja' && r?.vehiculo ? ` · Equipo ${esc(r.vehiculo)}` : moto && r?.placa ? ` · ${esc(r.placa)}` : '';
          const res = moto && r ? resultadoMoto(r.resultado) : null;
          return `<div class="orden-card" ${r ? `data-rev="${esc(r.id)}"` : ''} style="align-items:center;${r ? '' : 'cursor:default'}">
            <div style="flex:1;min-width:0">
              <div style="font-size:14px;font-weight:700;color:var(--text)">${esc(titulo)}${equipo}</div>
              <div style="font-size:12px;color:var(--text-3);margin-top:2px">${r ? [moto ? '' : r.revisadoPorNombre, kmFila(r), horaTexto(r.revisadaEn)].filter(Boolean).map(esc).join(' · ')
                : esc(nombres.join(', ') || 'Sin revisión')}</div>
              ${f.length ? `<div style="font-size:11.5px;color:#fca5a5;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">No: ${f.map(esc).join(', ')}</div>` : ''}
            </div>
            ${!r ? '<span class="estado-badge warn">Sin revisar</span>' : faltanFirmas(r).length ? `<span class="estado-badge warn" title="Falta: ${esc(faltanFirmas(r).map(p => p.nombre).join(', '))}">Faltan firmas</span>` : res ? `<span class="estado-badge ${res.cls}">${esc(res.corto)}</span>` : f.length ? `<span class="estado-badge crit">${f.length} falla${f.length !== 1 ? 's' : ''}</span>` : '<span class="estado-badge ok">Todo bien</span>'}
            ${r ? `<span style="color:var(--text-4);margin-left:4px">${svg(ICO.chev, 16)}</span>` : ''}
          </div>`;
        }).join('')
        : vacio}
    </div>`;
  cont.querySelector('#rv-dia').onchange = e => { if (e.target.value) { dia_ = e.target.value; escucharDia(); pintar(); } };
  cont.querySelectorAll('[data-rev]').forEach(c => c.onclick = () => { const r = lista.find(x => x.id === c.dataset.rev); if (r) detalle(r); });
}

// "48,215 km (+120)": el kilometraje y lo recorrido desde la revisión anterior
const kmFila = r => (r.kilometraje == null ? '' : `${textoKm(r.kilometraje)}${r.kmAnterior != null ? ` (+${Number(r.kilometraje - r.kmAnterior).toLocaleString('es-SV')})` : ''}`);

// ── Kilometraje por vehículo (últimos 30 días) ──
// Es de TODOS los vehículos (la lista es una y el kilometraje es por vehículo):
// junta las revisiones de las áreas que piden kilometraje.
let km_ = null;   // { revs, ultimos, error }
let kmVehs_ = [];  // lo pintado (para la hoja de mantenimiento)
const DIAS_KM = 30;
function cargarKm() {
  const yo = km_ = { revs: null, ultimos: null, error: '' };
  const desde = claveDia(new Date(Date.now() - (DIAS_KM - 1) * 86400000));
  const fallo = err => { if (km_ !== yo) return; yo.error = err.code === 'permission-denied' ? 'Falta el permiso en las reglas de Firestore.' : err.message; yo.revs = yo.revs || []; yo.ultimos = yo.ultimos || []; pintar(); };
  Promise.all(REVISIONES_OFICINA.map(x => db.collection(x.col).where('fecha', '>=', desde).get()
    .then(snap => snap.docs.map(d => ({ id: d.id, ...d.data(), _area: x.corto || x.nombre })))
    .catch(() => [])))
    .then(listas => { if (km_ !== yo) return; yo.revs = listas.flat().filter(r => r.kilometraje != null && r.vehiculoId); pintar(); });
  db.collection(COL_KM).get().then(snap => {
    if (km_ !== yo) return;
    yo.ultimos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    pintar();
  }).catch(fallo);
}

function pintarKm() {
  const cont = container_.querySelector('#rv-cont');
  if (!cont) return;
  if (!km_) cargarKm();
  if (!km_.revs || !km_.ultimos) { cont.innerHTML = '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'; return; }
  const hoy = claveDia(), hace7 = claveDia(new Date(Date.now() - 6 * 86400000));
  const recorrido = (lista, desde) => lista.filter(r => r.fecha >= desde && r.kmAnterior != null).reduce((t, r) => t + Math.max(0, r.kilometraje - r.kmAnterior), 0);
  // Cada vehículo (los de la lista y los que tienen kilometraje): su último
  // kilometraje (vehiculos_km), sus revisiones de los últimos 30 días y su mantenimiento
  // El mismo vehículo escrito con otros espacios o guiones ("P123456" y
  // "P 123-456") se junta en uno: con el de la lista si está, si no con el primero.
  const porClave = new Map(), canon = new Map();
  (flota_ || []).forEach(v => { canon.set(v.id, v.id); [v.nombre, v.id].forEach(t => { const k = claveVehiculo(t); if (k && !porClave.has(k)) porClave.set(k, v.id); }); });
  [...km_.ultimos.map(u => u.id), ...km_.revs.map(r => r.vehiculoId)].filter(Boolean).forEach(id => {
    if (canon.has(id)) return;
    const k = claveVehiculo(id);
    if (k && !porClave.has(k)) porClave.set(k, id);
    canon.set(id, (k && porClave.get(k)) || id);
  });
  const ids = [...new Set(canon.values())];
  const URGENCIA = { vencido: 0, proximo: 1 };
  const vehs = ids.map(id => {
    const revs = km_.revs.filter(r => canon.get(r.vehiculoId) === id).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    // Si quedó guardado en dos (escrito distinto), vale el más reciente
    const ults = km_.ultimos.filter(u => canon.get(u.id) === id)
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')) || (b.km || 0) - (a.km || 0));
    const ult = ults[0] || null;
    const f = (flota_ || []).find(v => v.id === id);
    const nombre = f?.nombre || ult?.vehiculo || revs[0]?.vehiculo || id;
    const otrosNombres = [...new Set([...ults.map(u => u.vehiculo), ...revs.map(r => r.vehiculo)].filter(n => n && claveVehiculo(n) && n !== nombre))];
    const kmAct = ult?.km ?? revs[0]?.kilometraje ?? null;
    const esMoto = f ? f.tipo === 'moto' : ults.some(u => u.area === 'Factibilidades') || revs.some(r => r._area === 'Factibilidades');
    return { id, nombre, tipo: f?.tipo || (esMoto ? 'moto' : 'vehiculo'), enLista: !!f, mant: f?.mant || null, kmAct, em: estadoMant(f?.mant, kmAct),
      ult, otrosNombres, revs, r7: recorrido(revs, hace7), r30: recorrido(revs, '0000') };
  }).sort((a, b) => (URGENCIA[a.em.nivel] ?? 2) - (URGENCIA[b.em.nivel] ?? 2) || a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  kmVehs_ = vehs;
  const nVenc = vehs.filter(v => v.em.nivel === 'vencido').length, nProx = vehs.filter(v => v.em.nivel === 'proximo').length;
  const BADGE = { vencido: '<span class="estado-badge crit">Vencido</span>', proximo: '<span class="estado-badge warn">Próximo</span>', ok: '<span class="estado-badge ok">Al día</span>', sin: '' };
  cont.innerHTML = `
    ${km_.error ? `<div class="dev-module"><div class="dev-title">No se pudo cargar todo</div><p>${esc(km_.error)}</p></div>` : ''}
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <div class="mn-nota" style="flex:1;margin:0">Todos los vehículos de la empresa, de todas las áreas. Últimos ${DIAS_KM} días; el kilometraje lo escriben en la revisión antes de salir y no puede bajar.</div>
      <button class="btn-action ${a_.cls}" id="rvk-excel" style="width:auto;padding:0 14px;height:38px;font-size:12px;flex-shrink:0" ${vehs.length ? '' : 'disabled'}>Excel</button>
    </div>
    ${nVenc || nProx ? `<div class="rv-mant-res ${nVenc ? 'vencido' : 'proximo'}">Mantenimiento: ${[nVenc && `<b>${nVenc} vencido${nVenc !== 1 ? 's' : ''}</b>`, nProx && `<b>${nProx} próximo${nProx !== 1 ? 's' : ''}</b> (faltan ${esc(textoKm(AVISO_MANT_KM))} o menos)`].filter(Boolean).join(' · ')}. Van primero en la lista.</div>` : ''}
    <div class="flex-col gap-8">
      ${vehs.length ? vehs.map(v => {
        // Garaje (rediseño): placa dibujada, cuentakilómetros, barra hasta el
        // próximo mantenimiento y la revisión de hoy.
        const cada = v.mant?.cada || 0;
        const pctMant = v.em.faltan == null || !cada ? null : Math.max(0, Math.min(100, Math.round((cada - v.em.faltan) / cada * 100)));
        const hoyRev = v.revs.find(r => r.fecha === hoy);
        const digitos = v.kmAct == null ? '— — — — — —' : String(Math.round(v.kmAct)).padStart(6, '0').split('').join('');
        return `
        <div class="ds-card rv-km rv-garaje ${v.em.nivel}">
          <div class="rv-g-cab">
            <div class="rv-placa ${v.tipo === 'moto' ? 'moto' : ''}"><small>EL SALVADOR</small><b>${esc(v.nombre)}</b></div>
            <div class="rv-g-info">
              ${v.tipo === 'moto' ? '<span class="rv-tipo">Moto</span>' : ''}
              ${v.otrosNombres.length ? `<div class="rv-g-nota">También escrito como: ${esc(v.otrosNombres.join(', '))}</div>` : ''}
              ${v.enLista ? '' : '<div class="rv-g-nota warn">No está en la lista de vehículos (lo escribieron a mano)</div>'}
              <div class="rv-g-hoy">${hoyRev ? `<span class="estado-badge ${fallasRevision(hoyRev).length ? 'crit' : 'ok'}">${fallasRevision(hoyRev).length ? `Hoy: ${fallasRevision(hoyRev).length} falla${fallasRevision(hoyRev).length !== 1 ? 's' : ''}` : 'Revisado hoy'}</span> <span>${esc(hoyRev.revisadoPorNombre || '')} · ${esc(horaTexto(hoyRev.revisadaEn) || '')}</span>` : '<span class="estado-badge muted">Sin revisión hoy</span>'}</div>
            </div>
          </div>
          <div class="rv-odo-fila">
            <div class="rv-odo">${digitos.split('').map(d => `<i>${esc(d)}</i>`).join('')}<span>km</span></div>
            <div class="rv-g-ult">${v.ult ? `${esc((v.ult.fecha || '').split('-').reverse().join('/'))} · ${esc(v.ult.nombre || '')}${v.ult.corregidoPorNombre ? ` · corregido por ${esc(v.ult.corregidoPorNombre)}` : ''}` : 'Sin kilometraje guardado'}</div>
            ${v.ult ? `<button class="btn-action outline" data-corregir="${esc(v.id)}" style="width:auto;padding:0 12px;height:32px;font-size:11.5px;flex-shrink:0">Corregir</button>` : ''}
          </div>
          <div class="rv-mant ${v.em.nivel}">
            <div style="flex:1;min-width:0">
              <div style="font-size:11px;color:var(--text-4);text-transform:uppercase;letter-spacing:.04em">Mantenimiento ${BADGE[v.em.nivel]}</div>
              <div style="font-size:12.5px;color:var(--text-2);margin-top:3px">${esc(v.em.texto)}</div>
              ${pctMant != null ? `<div class="rv-mant-bar"><i style="width:${pctMant}%"></i></div>` : ''}
            </div>
            ${v.enLista ? `<button class="btn-action ${v.em.nivel === 'sin' ? a_.cls : 'outline'}" data-mant="${esc(v.id)}" style="width:auto;padding:0 12px;height:32px;font-size:11.5px;flex-shrink:0">${v.em.nivel === 'sin' ? 'Programar' : 'Editar'}</button>`
              : `<button class="btn-action ${a_.cls}" data-agregar="${esc(v.id)}" style="width:auto;padding:0 12px;height:32px;font-size:11.5px;flex-shrink:0">Agregar a la lista</button>`}
          </div>
          <div class="rv-km-tot"><span>7 días <b>${esc(textoKm(v.r7) || '0 km')}</b></span><span>${DIAS_KM} días <b>${esc(textoKm(v.r30) || '0 km')}</b></span></div>
          ${v.revs.length ? `<details class="rv-g-hist"><summary>Historial (${Math.min(10, v.revs.length)})</summary><div class="rv-km-lista">${v.revs.slice(0, 10).map(r => `<div><span>${esc(String(r.fecha).split('-').reverse().slice(0, 2).join('/'))}</span><b>${esc(textoKm(r.kilometraje))}</b><span>${r.kmAnterior != null ? `+${esc(Number(r.kilometraje - r.kmAnterior).toLocaleString('es-SV'))}` : '—'}</span><span>${esc(r.revisadoPorNombre || '')} · ${esc(r._area || '')}</span></div>`).join('')}</div></details>` : ''}
        </div>`; }).join('')
        : '<div class="dev-module"><div class="dev-title">Todavía no hay vehículos</div><p>Agrégalos en Ajustes; el kilometraje aparece cuando los técnicos hagan la revisión antes de salir.</p></div>'}
    </div>`;
  cont.querySelector('#rvk-excel').onclick = () => excelKm(vehs);
  cont.querySelectorAll('[data-mant]').forEach(b => b.onclick = () => abrirMant(b.dataset.mant));
  cont.querySelectorAll('[data-corregir]').forEach(b => b.onclick = () => corregirKm(vehs.find(v => v.id === b.dataset.corregir)));
  cont.querySelectorAll('[data-agregar]').forEach(b => b.onclick = () => agregarALista(vehs.find(v => v.id === b.dataset.agregar)));
}

// Un vehículo que escribieron a mano ("Otro") pasa a la lista de la empresa con
// el mismo id de su kilometraje, para que no se parta y se le pueda programar
// el mantenimiento.
function agregarALista(v) {
  if (!v || !flota_) return;
  const que = v.tipo === 'moto' ? 'la moto' : 'el vehículo';
  const ya = buscarEnLista(flota_, v.nombre);
  if (ya) { toast(`Ya está en la lista como ${ya.nombre}`, 'warn'); return; }
  const txt = window.prompt(`Agregar ${que} a la lista de toda la empresa (así se le programa el mantenimiento y sale para elegirlo en la revisión).\n\n${v.tipo === 'moto' ? 'Placa' : 'Equipo N° o placa'}:`, String(v.nombre).toUpperCase());
  if (txt == null) return;
  const nombre = txt.trim();
  if (!nombre) { toast('Escribe el nombre', 'warn'); return; }
  const otro = buscarEnLista(flota_, nombre);
  if (otro) { toast(`Ya está en la lista como ${otro.nombre}`, 'warn'); return; }
  guardarFlota([...flota_, { id: v.id, nombre, modelo: '', tipo: v.tipo === 'moto' ? 'moto' : 'vehiculo' }])
    .then(() => toast(v.tipo === 'moto' ? 'Moto agregada a la lista' : 'Vehículo agregado a la lista', 'ok'))
    .catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
}

// Si alguien escribió un número mal (por ejemplo, un cero de más), el vehículo
// queda trabado: nadie puede poner uno menor. La oficina lo corrige aquí.
function corregirKm(v) {
  if (!v?.ult) return;
  const txt = window.prompt(`Kilometraje correcto de ${v.nombre} (ahora: ${textoKm(v.ult.km)}). El próximo que escriban no podrá ser menor a este.`, String(v.ult.km));
  if (txt == null) return;
  const limpio = String(txt).replace(/[^\d]/g, '');
  if (!limpio) { toast('Escribe solo el número', 'warn'); return; }
  const km = +limpio;
  if (!window.confirm(`¿Dejar ${v.nombre} en ${textoKm(km)}?`)) return;
  refKm(v.ult.id).set({ km, corregidoPor: session_.uid, corregidoPorNombre: session_.displayName || '', corregidoEn: Date.now(), uid: session_.uid }, { merge: true })
    .then(() => { toast('Kilometraje corregido', 'ok'); cargarKm(); pintar(); })
    .catch(err => toast('No se pudo corregir: ' + err.message, 'error'));
}

async function excelKm(vehs) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const filas = vehs.flatMap(v => v.revs.map(r => ({
    'Fecha': String(r.fecha).split('-').reverse().join('/'), 'Vehículo': v.nombre, 'Kilometraje': r.kilometraje,
    'Km anterior': r.kmAnterior ?? '', 'Recorrido (km)': r.kmAnterior != null ? r.kilometraje - r.kmAnterior : '',
    'Revisó': r.revisadoPorNombre || '', 'Área': r._area || '', 'Pareja': r.pareja || '',
  })));
  const ws = XLSX.utils.json_to_sheet(filas.length ? filas : [{ 'Fecha': '', 'Vehículo': '', 'Kilometraje': '' }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Kilometraje');
  // Hoja del mantenimiento de cada vehículo
  const ESTADO = { vencido: 'Vencido', proximo: 'Próximo', ok: 'Al día', sin: 'Sin programar' };
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(vehs.map(v => ({
    'Vehículo': v.nombre, 'Tipo': v.tipo === 'moto' ? 'Moto' : 'Vehículo', 'Km actual': v.kmAct ?? '',
    'Cada (km)': v.mant?.cada ?? '', 'Próximo a los (km)': v.mant?.proximoKm ?? '', 'Faltan (km)': v.em.faltan ?? '',
    'Estado': ESTADO[v.em.nivel], 'Último mantenimiento (km)': v.mant?.ultimoKm ?? '',
    'Fecha del último': v.mant?.ultimaFecha ? v.mant.ultimaFecha.split('-').reverse().join('/') : '',
  }))), 'Mantenimiento');
  XLSX.writeFile(wb, `Kilometraje_vehiculos_${claveDia()}.xlsx`);
}

// ── Mantenimiento por kilometraje de un vehículo (lo lleva la oficina) ──
// Se guarda en la lista única (revision_config/flota, js/flota.js).
function abrirMant(id) {
  const v = kmVehs_.find(x => x.id === id);
  if (!v || !flota_?.some(f => f.id === id)) return;
  const m = v.mant || {};
  const fecha = f => String(f || '').split('-').reverse().join('/');
  document.getElementById('rv-mant-hoja')?.remove();
  const el = document.createElement('div');
  el.id = 'rv-mant-hoja';
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0"><div>Mantenimiento</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(v.nombre)} · ${v.kmAct != null ? `ahora ${esc(textoKm(v.kmAct))}` : 'todavía sin kilometraje'}</div></div>
        <button class="mn-icono" id="rvm-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body">
        <div class="mn-sec" style="margin-top:0">Cada cuántos km le toca</div>
        <input class="form-input" id="rvm-cada" type="number" inputmode="numeric" min="1" placeholder="Ej: 5000" value="${m.cada ?? ''}"/>
        <div class="mn-sec">Próximo mantenimiento a los (km)</div>
        <input class="form-input" id="rvm-prox" type="number" inputmode="numeric" min="0" placeholder="Ej: 50000" value="${m.proximoKm ?? ''}"/>
        <div class="mn-nota" id="rvm-prox-nota" style="margin-top:6px"></div>
        <button class="btn-primary full" id="rvm-guardar" style="margin-top:12px">Guardar</button>

        <div class="mn-sec" style="margin-top:22px">Ya se le hizo el mantenimiento</div>
        <div class="mn-nota" style="margin:-4px 0 8px">${m.ultimoKm != null ? `Último: ${esc(textoKm(m.ultimoKm))}${m.ultimaFecha ? ' · ' + esc(fecha(m.ultimaFecha)) : ''}${m.ultimoPor ? ' · registró ' + esc(m.ultimoPor) : ''}.` : 'Todavía no se ha registrado ninguno.'} Escribe el kilometraje que tenía al hacerlo: el próximo queda en ese + cada cuántos km.</div>
        <input class="form-input" id="rvm-hecho" type="number" inputmode="numeric" min="0" placeholder="Kilometraje al hacerlo" value="${v.kmAct ?? ''}"/>
        <button class="btn-action ${a_.cls}" id="rvm-hecho-ok" style="margin-top:8px">Registrar mantenimiento hecho</button>
        ${(m.historial || []).length ? `<div class="mn-sec" style="margin-top:22px">Historial</div>
          <div class="rv-km-lista" style="margin-top:0">${m.historial.map(h => `<div><span>${esc(fecha(h.fecha).slice(0, 5))}</span><b>${esc(textoKm(h.km))}</b><span></span><span>${esc(h.por)}</span></div>`).join('')}</div>` : ''}
      </div>
    </div>`;
  document.body.appendChild(el);
  const cerrar = () => el.remove();
  el.addEventListener('click', e => { if (e.target === el) cerrar(); });
  el.querySelector('#rvm-x').onclick = cerrar;
  const iCada = el.querySelector('#rvm-cada'), iProx = el.querySelector('#rvm-prox'), nota = el.querySelector('#rvm-prox-nota');
  const num = i => (/^\d+$/.test(i.value.trim()) ? +i.value.trim() : null);
  // Con un mantenimiento ya registrado, el próximo se calcula solo (último + cada) mientras no lo escriban
  let proxTocado = m.proximoKm != null && !(m.ultimoKm != null && m.cada && m.proximoKm === m.ultimoKm + m.cada);
  const notaProx = () => {
    const p = num(iProx);
    nota.textContent = p == null ? (m.ultimoKm != null ? 'Escribe cada cuántos km y se calcula solo.' : 'Escribe a los cuántos km le toca.')
      : v.kmAct == null ? '' : p < v.kmAct ? `Ya se pasó: lleva ${textoKm(v.kmAct)}.` : `Faltan ${textoKm(p - v.kmAct)}.`;
  };
  iCada.oninput = () => { if (!proxTocado && m.ultimoKm != null && num(iCada)) iProx.value = m.ultimoKm + num(iCada); notaProx(); };
  iProx.oninput = () => { proxTocado = true; notaProx(); };
  notaProx();
  const guardar = (nuevo, msj) => guardarFlota(flota_.map(f => (f.id === id ? { ...f, mant: normalizarMant(nuevo) } : f)))
    .then(() => { toast(msj, 'ok'); cerrar(); })
    .catch(err => toast('No se pudo guardar: ' + (err.code === 'permission-denied' ? 'falta el permiso' : err.message), 'error', 7000));
  el.querySelector('#rvm-guardar').onclick = () => {
    const cada = num(iCada), prox = num(iProx);
    if (iCada.value.trim() && !cada) { toast('Cada cuántos km: escribe solo el número', 'warn'); return; }
    if (prox == null) { toast('Escribe a los cuántos km le toca el próximo', 'warn'); iProx.focus(); return; }
    guardar({ ...m, cada, proximoKm: prox }, `${v.nombre}: mantenimiento a los ${textoKm(prox)}`);
  };
  el.querySelector('#rvm-hecho-ok').onclick = () => {
    const hecho = num(el.querySelector('#rvm-hecho')), cada = num(iCada) || m.cada || null;
    if (hecho == null) { toast('Escribe el kilometraje que tenía al hacerle el mantenimiento', 'warn'); return; }
    if (!cada) { toast('Escribe primero cada cuántos km le toca, para calcular el próximo', 'warn'); iCada.focus(); return; }
    if (v.kmAct != null && hecho > v.kmAct + 5000 && !window.confirm(`Ese kilometraje es mucho mayor al último registrado (${textoKm(v.kmAct)}). ¿Está bien?`)) return;
    const prox = hecho + cada;
    if (!window.confirm(`¿Registrar el mantenimiento de ${v.nombre} a los ${textoKm(hecho)}? El próximo queda a los ${textoKm(prox)}.`)) return;
    const por = session_.displayName || '';
    guardar({ ...m, cada, proximoKm: prox, ultimoKm: hecho, ultimaFecha: claveDia(), ultimoPor: por,
      historial: [{ km: hecho, fecha: claveDia(), por }, ...(m.historial || [])] }, `Mantenimiento registrado. Próximo a los ${textoKm(prox)}`);
  };
}

// ── Lista única de vehículos y motos (la misma en Ajustes de todas las áreas) ──
let tipoNuevo_ = 'vehiculo';
function tarjetaFlota() {
  const l = flota_;
  // Al entrar a un área, lo que se agrega es del tipo que usa (moto en Factibilidades)
  if (tarjetaFlota._area !== a_.area) { tipoNuevo_ = a_.tipo === 'moto' ? 'moto' : 'vehiculo'; tarjetaFlota._area = a_.area; }
  return `
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Vehículos y motos de la empresa</div>
      <div class="mn-nota" style="margin-top:-6px;margin-bottom:8px">Es la MISMA lista para todas las áreas: un vehículo puede salir con cualquiera y su kilometraje se lleva igual. La revisión de vehículo usa los vehículos; el checklist de moto, las motos.</div>
      <div class="mn-chips">${!l ? '<span class="mn-nota">Cargando…</span>' : l.map(v => `<span class="rv-chip">${esc(v.nombre)}${v.modelo && v.tipo !== 'moto' ? ` · ${esc(v.modelo)}` : ''}${v.tipo === 'moto' ? ' <span class="rv-tipo">Moto</span>' : ''}<button data-quitar-flota="${esc(v.id)}" aria-label="Quitar">${svg(ICO.cerrar, 12)}</button></span>`).join('') || '<span class="mn-nota">Todavía no hay.</span>'}</div>
      <div class="mn-chips" style="margin-top:10px">${TIPOS.map(t => `<button type="button" class="mn-chip-sel ${tipoNuevo_ === t.k ? 'on' : ''}" data-tipo="${t.k}">${t.txt}</button>`).join('')}</div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <input class="form-input" id="rvf-nombre" placeholder="${tipoNuevo_ === 'moto' ? 'Placa de la moto' : 'Equipo N° o placa'}" style="flex:1;min-width:0"/>
        <input class="form-input" id="rvf-modelo" placeholder="Modelo (opcional)" style="flex:1;min-width:0;${tipoNuevo_ === 'moto' ? 'display:none' : ''}"/>
      </div>
      <button class="btn-action ${a_.cls}" id="rvf-ok" style="margin-top:8px">Agregar</button>
    </div>`;
}
function conectarFlota(cont) {
  cont.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => {
    tipoNuevo_ = b.dataset.tipo;
    cont.querySelectorAll('[data-tipo]').forEach(x => x.classList.toggle('on', x === b));
    // Las motos solo llevan placa
    cont.querySelector('#rvf-modelo').style.display = tipoNuevo_ === 'moto' ? 'none' : '';
    cont.querySelector('#rvf-nombre').placeholder = tipoNuevo_ === 'moto' ? 'Placa de la moto' : 'Equipo N° o placa';
  });
  const agregar = () => {
    const nombre = cont.querySelector('#rvf-nombre').value.trim(), modelo = tipoNuevo_ === 'moto' ? '' : cont.querySelector('#rvf-modelo').value.trim();
    if (!nombre) { toast(tipoNuevo_ === 'moto' ? 'Escribe la placa' : 'Escribe el equipo N° o la placa', 'warn'); return; }
    if (!flota_) return;
    const ya = buscarEnLista(flota_, nombre);
    if (ya || flota_.some(v => v.id === idDeNombre(nombre))) { toast(ya ? `Ya está en la lista como ${ya.nombre}` : 'Ese ya está en la lista', 'warn'); return; }
    const tipo = tipoNuevo_;
    // Si ya tiene kilometraje (lo escribieron a mano en la revisión, aunque sea
    // con otros espacios o guiones), se agrega con ese mismo id para no partirlo.
    const ultimos = km_?.ultimos
      ? Promise.resolve(km_.ultimos)
      : db.collection(COL_KM).get().then(snap => snap.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []);
    ultimos.then(lista => {
      const k = claveVehiculo(nombre);
      const previo = lista.filter(u => claveVehiculo(u.id) === k)
        .sort((x, y) => String(y.fecha || '').localeCompare(String(x.fecha || '')))[0];
      return guardarFlota([...flota_, { id: previo ? previo.id : idDeNombre(nombre), nombre, modelo, tipo }]);
    })
      .then(() => toast(tipo === 'moto' ? 'Moto agregada' : 'Vehículo agregado', 'ok'))
      .catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
  };
  cont.querySelector('#rvf-ok').onclick = agregar;
  ['#rvf-nombre', '#rvf-modelo'].forEach(s => cont.querySelector(s).addEventListener('keydown', e => { if (e.key === 'Enter') agregar(); }));
  cont.querySelectorAll('[data-quitar-flota]').forEach(b => b.onclick = () => {
    const v = (flota_ || []).find(y => y.id === b.dataset.quitarFlota);
    if (!v || !window.confirm(`¿Quitar ${v.tipo === 'moto' ? 'la moto' : 'el vehículo'} ${v.nombre} de la lista de toda la empresa? Lo ya guardado (revisiones y kilometraje) no se toca.`)) return;
    guardarFlota(flota_.filter(y => y.id !== v.id)).then(() => toast('Quitado de la lista', 'ok')).catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
  });
}

function detalle(r) {
  const x = a_;
  const quien = x.por === 'pareja' ? (r.pareja || '') : x.por === 'tecnico' ? (r.revisadoPorNombre || '') : `Equipo ${r.vehiculo || ''}`;
  document.getElementById('rv-detalle')?.remove();
  const el = document.createElement('div');
  el.id = 'rv-detalle';
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0"><div>${x.tipo === 'moto' ? 'Checklist de motocicleta' : 'Revisión de vehículo'}</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(x.nombre)} · ${esc(quien)} · ${esc(fechaLarga(r.fecha))}</div></div>
        <button class="mn-icono" id="rvd-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body">
        <button class="btn-primary full" id="rvd-pdf" style="margin:0 0 14px">${svg(ICO.doc, 16)}<span style="margin-left:6px">Descargar formato (PDF)</span></button>
        ${x.tipo === 'moto' ? htmlRevisionMoto(r) : htmlRevision(r)}
        <button class="btn-action outline" id="rvd-borrar" style="margin-top:18px">${svg(ICO.basura, 16)}Borrar para que la vuelvan a hacer</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) el.remove(); });
  el.querySelector('#rvd-x').onclick = () => el.remove();
  el.querySelector('#rvd-pdf').onclick = async () => {
    try { await descargarRevisionPdf(r); toast('PDF listo', 'ok'); }
    catch (err) { toast('No se pudo armar el PDF: ' + err.message, 'error', 7000); }
  };
  el.querySelector('#rvd-borrar').onclick = async () => {
    if (!window.confirm(`¿Borrar la revisión de ${quien}? ${x.alBorrar}`)) return;
    try { await db.collection(x.col).doc(r.id).delete(); el.remove(); toast('Revisión borrada', 'ok'); }
    catch (err) { toast('No se pudo borrar: ' + err.message, 'error'); }
  };
}

function pintarAjustes() {
  const cont = container_.querySelector('#rv-cont');
  if (!cont) return;
  if (!cfg_) { cont.innerHTML = '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'; return; }
  if (a_.tipo === 'moto') { pintarAjustesMoto(cont); return; }
  const x = a_, cfg = cfg_;
  const chips = (lista, k) => lista.map(v => `<span class="rv-chip">${esc(typeof v === 'string' ? v : v.nombre)}<button data-quitar-${k}="${esc(typeof v === 'string' ? v : v.id)}" aria-label="Quitar">${svg(ICO.cerrar, 12)}</button></span>`).join('');
  const tarjeta = (titulo, nota, k, lista, placeholder, base) => `
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">${titulo}</div>
      ${nota ? `<div class="mn-nota" style="margin-top:-6px;margin-bottom:8px">${nota}</div>` : ''}
      <div class="mn-chips">${chips(lista, k) || '<span class="mn-nota">Todavía no hay.</span>'}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="rva-${k}" placeholder="${placeholder}" style="flex:1"/>
        <button class="btn-action ${x.cls}" id="rva-${k}-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      ${base ? `<button class="btn-action outline" id="rva-${k}-base" style="margin-top:10px;height:38px;font-size:12px">Restaurar la lista de la hoja</button>` : ''}
    </div>`;
  cont.innerHTML = (x.nota ? `<div class="mn-nota" style="margin:-2px 0 12px">${esc(x.nota)}</div>` : '')
    + tarjetaFlota()
    + tarjeta('Revisión de vehículo: puntos', '', 'pto', cfg.puntosVehiculo, 'Nuevo punto a revisar', true)
    + tarjeta('Equipos y herramientas', '', 'her', cfg.herramientas, 'Nueva herramienta', true);
  // Solo se guarda el campo que cambia (merge): en Mantenimiento el documento tiene más cosas.
  const guardar = (cambios, msg) => x.config().set(cambios, { merge: true }).then(() => msg && toast(msg, 'ok')).catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
  const valor = k => cont.querySelector(`#rva-${k}`).value.trim();
  conectarFlota(cont);
  const agregar = (k, campo, msg) => () => {
    const v = valor(k); if (!v) return;
    if (cfg[campo].some(y => y.toLowerCase() === v.toLowerCase())) { toast('Ya está en la lista', 'warn'); return; }
    guardar({ [campo]: [...cfg[campo], v] }, msg);
  };
  cont.querySelector('#rva-pto-ok').onclick = agregar('pto', 'puntosVehiculo', 'Punto agregado');
  cont.querySelector('#rva-her-ok').onclick = agregar('her', 'herramientas', 'Herramienta agregada');
  cont.querySelectorAll('[data-quitar-pto]').forEach(b => b.onclick = () => guardar({ puntosVehiculo: cfg.puntosVehiculo.filter(y => y !== b.dataset.quitarPto) }));
  cont.querySelectorAll('[data-quitar-her]').forEach(b => b.onclick = () => guardar({ herramientas: cfg.herramientas.filter(y => y !== b.dataset.quitarHer) }));
  cont.querySelector('#rva-pto-base').onclick = () => { if (window.confirm('¿Volver a los puntos de la hoja de papel?')) guardar({ puntosVehiculo: [...PUNTOS_VEHICULO_DEFECTO] }, 'Lista restaurada'); };
  cont.querySelector('#rva-her-base').onclick = () => { if (window.confirm('¿Volver a las herramientas de la hoja de papel?')) guardar({ herramientas: [...x.herramientas] }, 'Lista restaurada'); };
  ['pto', 'her'].forEach(k => cont.querySelector(`#rva-${k}`).addEventListener('keydown', e => { if (e.key === 'Enter') cont.querySelector(`#rva-${k}-ok`).click(); }));
}

/** Ajustes del checklist de moto: la lista única (motos solo con placa), elementos a revisar y EPP. */
function pintarAjustesMoto(cont) {
  const x = a_, cfg = cfg_;
  const chips = (lista, k) => lista.map(v => `<span class="rv-chip">${esc(typeof v === 'string' ? v : v.nombre)}<button data-quitar-${k}="${esc(typeof v === 'string' ? v : v.id)}" aria-label="Quitar">${svg(ICO.cerrar, 12)}</button></span>`).join('');
  const lista = (titulo, k, items, placeholder) => `
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">${titulo}</div>
      <div class="mn-chips">${chips(items, k) || '<span class="mn-nota">Todavía no hay.</span>'}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="rva-${k}" placeholder="${placeholder}" style="flex:1"/>
        <button class="btn-action ${x.cls}" id="rva-${k}-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      <button class="btn-action outline" id="rva-${k}-base" style="margin-top:10px;height:38px;font-size:12px">Restaurar la lista de la hoja</button>
    </div>`;
  cont.innerHTML = `
    ${tarjetaFlota()}
    ${lista('Inspección de la motocicleta: elementos', 'pto', cfg.puntosMoto, 'Nuevo elemento a revisar')}
    ${lista('EPP · Equipo de protección personal', 'epp', cfg.epp, 'Nuevo elemento de EPP')}`;
  // Solo se guarda el campo que cambia (merge)
  const guardar = (cambios, msg) => x.config().set(cambios, { merge: true }).then(() => msg && toast(msg, 'ok')).catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
  const valor = id => cont.querySelector(id).value.trim();
  conectarFlota(cont);
  const agregar = (k, campo, msg) => () => {
    const v = valor(`#rva-${k}`); if (!v) return;
    if (cfg[campo].some(y => y.toLowerCase() === v.toLowerCase())) { toast('Ya está en la lista', 'warn'); return; }
    guardar({ [campo]: [...cfg[campo], v] }, msg);
  };
  cont.querySelector('#rva-pto-ok').onclick = agregar('pto', 'puntosMoto', 'Elemento agregado');
  cont.querySelector('#rva-epp-ok').onclick = agregar('epp', 'epp', 'Elemento agregado');
  cont.querySelectorAll('[data-quitar-pto]').forEach(b => b.onclick = () => guardar({ puntosMoto: cfg.puntosMoto.filter(y => y !== b.dataset.quitarPto) }));
  cont.querySelectorAll('[data-quitar-epp]').forEach(b => b.onclick = () => guardar({ epp: cfg.epp.filter(y => y !== b.dataset.quitarEpp) }));
  cont.querySelector('#rva-pto-base').onclick = () => { if (window.confirm('¿Volver a los elementos de la hoja de papel?')) guardar({ puntosMoto: [...PUNTOS_MOTO] }, 'Lista restaurada'); };
  cont.querySelector('#rva-epp-base').onclick = () => { if (window.confirm('¿Volver al EPP de la hoja de papel?')) guardar({ epp: [...EPP_MOTO] }, 'Lista restaurada'); };
  [['#rva-pto', '#rva-pto-ok'], ['#rva-epp', '#rva-epp-ok']].forEach(([i, bt]) =>
    cont.querySelector(i).addEventListener('keydown', e => { if (e.key === 'Enter') cont.querySelector(bt).click(); }));
}
