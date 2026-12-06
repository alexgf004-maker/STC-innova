/**
 * js/views/revisiones.js
 * Oficina: revisión de vehículo de las parejas (por ahora Cambio de Medidores,
 * ver js/revision_vehiculo.js). Se entra desde el Inicio de oficina, Gestión.
 *   Revisiones  por día: cada pareja asignada con su revisión (todo bien,
 *               fallas en rojo) o "sin revisar"; detalle, PDF y borrar para
 *               que la repitan.
 *   Ajustes     vehículos (equipo N°), puntos del vehículo y herramientas.
 * Exporta: init(container, session), cleanup()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { claveDia, fechaLarga, horaTexto, fallasRevision, PUNTOS_VEHICULO_DEFECTO } from '../mantenimiento_comun.js';
import { AREAS_REVISION, refConfig, normalizarConfig, idRevisionPareja } from '../revision_vehiculo.js';
import { htmlRevision } from './mantenimiento_revision.js';
import { descargarRevisionPdf } from '../mantenimiento_pdf.js';

const AREA = 'CAMBIOS';
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  chev:   '<polyline points="9 18 15 12 9 6"/>',
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  basura: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',
  doc:    '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
};

let container_, session_, tab_ = 'dia', dia_ = '', revs_ = null, parejas_ = null, cfg_ = null, error_ = '';
let offs_ = [], offDia_ = null;

export function cleanup() {
  offs_.forEach(f => { try { f(); } catch {} });
  offs_ = [];
  if (offDia_) { try { offDia_(); } catch {} offDia_ = null; }
  document.getElementById('rv-detalle')?.remove();
}

export function init(container, session) {
  cleanup();
  container_ = container; session_ = session;
  if (session.role !== 'admin' && session.role !== 'asistente') {
    container.innerHTML = '<div class="dev-module"><div class="dev-title">Solo para la oficina</div></div>';
    return;
  }
  dia_ = dia_ || claveDia();
  container.innerHTML = `
    <div class="ds-view anim-up">
      <div style="margin-bottom:16px">
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Revisión de vehículos</div>
        <div style="font-size:12px;color:var(--text-3);margin-top:4px">${esc(AREAS_REVISION[AREA].nombre)} · una por pareja al día, antes de salir</div>
      </div>
      <div class="area-tabs" style="margin-bottom:14px">
        <button class="area-tab rv-tab" data-tab="dia">Revisiones</button>
        <button class="area-tab rv-tab" data-tab="ajustes">Ajustes</button>
      </div>
      <div id="rv-cont"></div>
    </div>`;
  container.querySelectorAll('.rv-tab').forEach(t => t.onclick = () => setTab(t.dataset.tab));
  offs_.push(refConfig(AREA).onSnapshot(s => { cfg_ = normalizarConfig(AREA, s.exists ? s.data() : {}); if (tab_ === 'ajustes') pintar(); },
    () => { cfg_ = normalizarConfig(AREA, {}); if (tab_ === 'ajustes') pintar(); }));
  // Parejas asignadas hoy a Cambios (filtrando por área: ver CLAUDE.md)
  db.collection('users').where('asignacionActual.area', '==', AREA).get().then(snap => {
    const m = new Map();
    snap.docs.map(d => d.data()).filter(u => u.active !== false && u.role === 'tecnico').forEach(u => {
      const p = u.asignacionActual?.destino || 'Sin pareja';
      if (!m.has(p)) m.set(p, []);
      m.get(p).push(u.displayName || u.username || '');
    });
    parejas_ = [...m.entries()].map(([pareja, nombres]) => ({ pareja, nombres })).sort((a, b) => a.pareja.localeCompare(b.pareja, 'es', { numeric: true }));
    if (tab_ === 'dia') pintar();
  }).catch(() => { parejas_ = []; if (tab_ === 'dia') pintar(); });
  escucharDia();
  setTab(tab_);
}

function setTab(t) {
  tab_ = t;
  container_.querySelectorAll('.rv-tab').forEach(b => { b.classList.toggle('active', b.dataset.tab === t); b.classList.toggle('cm', b.dataset.tab === t); });
  pintar();
}
function pintar() {
  if (!container_?.isConnected) return;
  if (tab_ === 'ajustes') pintarAjustes(); else pintarDia();
}

function escucharDia() {
  if (offDia_) { try { offDia_(); } catch {} }
  revs_ = null; error_ = '';
  offDia_ = db.collection(AREAS_REVISION[AREA].col).where('fecha', '==', dia_).onSnapshot(snap => {
    revs_ = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (tab_ === 'dia') pintar();
  }, err => {
    revs_ = [];
    error_ = err.code === 'permission-denied' ? `Falta el permiso en las reglas de Firestore (${AREAS_REVISION[AREA].col}).` : err.message;
    if (tab_ === 'dia') pintar();
  });
}

function pintarDia() {
  const cont = container_.querySelector('#rv-cont');
  if (!cont) return;
  const lista = revs_ || [];
  // Cada pareja asignada, con su revisión si la hizo; y revisiones de parejas que hoy no están asignadas
  const filas = [
    ...(parejas_ || []).map(p => ({ ...p, r: lista.find(r => r.id === idRevisionPareja(dia_, p.pareja)) })),
    ...lista.filter(r => !(parejas_ || []).some(p => r.id === idRevisionPareja(dia_, p.pareja))).map(r => ({ pareja: r.pareja || 'Pareja', nombres: [], r })),
  ];
  const conFallas = lista.filter(r => fallasRevision(r).length).length;
  const sin = filas.filter(f => !f.r).length;
  cont.innerHTML = `
    <input type="date" class="form-input" id="rv-dia" value="${esc(dia_)}" style="margin-bottom:10px"/>
    <div class="ds-mini" style="margin-bottom:14px">
      <div class="ds-m"><div class="ds-num-md">${revs_ ? lista.length : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Revisadas</div></div>
      <div class="ds-m"><div class="ds-num-md" style="color:${conFallas ? '#f87171' : 'inherit'}">${revs_ ? conFallas : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Con fallas</div></div>
      <div class="ds-m"><div class="ds-num-md" style="color:${sin ? '#fbbf24' : 'inherit'}">${revs_ && parejas_ ? sin : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Sin revisar</div></div>
    </div>
    ${error_ ? `<div class="dev-module"><div class="dev-title">No se pudieron cargar las revisiones</div><p>${esc(error_)}</p></div>` : ''}
    ${dia_ === claveDia() ? '' : `<div class="mn-nota" style="margin:-4px 0 10px">Las parejas que se muestran son las asignadas hoy; las revisiones son del ${esc(dia_.split('-').reverse().join('/'))}.</div>`}
    <div class="flex-col gap-8">
      ${!revs_ || !parejas_ ? '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'
        : filas.length ? filas.map(({ pareja, nombres, r }) => {
          const f = r ? fallasRevision(r) : [];
          return `<div class="orden-card" ${r ? `data-rev="${esc(r.id)}"` : ''} style="align-items:center;${r ? '' : 'cursor:default'}">
            <div style="flex:1;min-width:0">
              <div style="font-size:14px;font-weight:700;color:#fff">${esc(pareja)}${r?.vehiculo ? ` · Equipo ${esc(r.vehiculo)}` : ''}</div>
              <div style="font-size:12px;color:var(--text-3);margin-top:2px">${r ? `${esc(r.revisadoPorNombre)} · ${esc(horaTexto(r.revisadaEn))}` : esc(nombres.join(', ') || 'Sin revisión')}</div>
              ${f.length ? `<div style="font-size:11.5px;color:#fca5a5;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">No: ${f.map(esc).join(', ')}</div>` : ''}
            </div>
            ${!r ? '<span class="estado-badge warn">Sin revisar</span>' : f.length ? `<span class="estado-badge crit">${f.length} falla${f.length !== 1 ? 's' : ''}</span>` : '<span class="estado-badge ok">Todo bien</span>'}
            ${r ? `<span style="color:var(--text-4);margin-left:4px">${svg(ICO.chev, 16)}</span>` : ''}
          </div>`;
        }).join('')
        : '<div class="dev-module"><div class="dev-title">Sin parejas</div><p>No hay técnicos asignados hoy a Cambio de Medidores.</p></div>'}
    </div>`;
  cont.querySelector('#rv-dia').onchange = e => { if (e.target.value) { dia_ = e.target.value; escucharDia(); pintar(); } };
  cont.querySelectorAll('[data-rev]').forEach(c => c.onclick = () => { const r = lista.find(x => x.id === c.dataset.rev); if (r) detalle(r); });
}

function detalle(r) {
  document.getElementById('rv-detalle')?.remove();
  const el = document.createElement('div');
  el.id = 'rv-detalle';
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0"><div>Revisión de vehículo</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(r.pareja || '')} · ${esc(fechaLarga(r.fecha))}</div></div>
        <button class="mn-icono" id="rvd-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body">
        <button class="btn-primary full" id="rvd-pdf" style="margin:0 0 14px">${svg(ICO.doc, 16)}<span style="margin-left:6px">Descargar formato (PDF)</span></button>
        ${htmlRevision(r)}
        <button class="btn-action outline" id="rvd-borrar" style="margin-top:18px">${svg(ICO.basura, 16)}Borrar para que la vuelvan a hacer</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) el.remove(); });
  el.querySelector('#rvd-x').onclick = () => el.remove();
  el.querySelector('#rvd-pdf').onclick = () => {
    try { descargarRevisionPdf(r); toast('PDF listo', 'ok'); }
    catch (err) { toast('No se pudo armar el PDF: ' + err.message, 'error', 7000); }
  };
  el.querySelector('#rvd-borrar').onclick = async () => {
    if (!window.confirm(`¿Borrar la revisión de ${r.pareja}? Tendrán que hacerla de nuevo para ver sus órdenes y el mapa.`)) return;
    try { await db.collection(AREAS_REVISION[AREA].col).doc(r.id).delete(); el.remove(); toast('Revisión borrada', 'ok'); }
    catch (err) { toast('No se pudo borrar: ' + err.message, 'error'); }
  };
}

function pintarAjustes() {
  const cont = container_.querySelector('#rv-cont');
  if (!cont) return;
  if (!cfg_) { cont.innerHTML = '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'; return; }
  const chips = (lista, k) => lista.map(x => `<span class="rv-chip">${esc(typeof x === 'string' ? x : x.nombre)}<button data-quitar-${k}="${esc(typeof x === 'string' ? x : x.id)}" aria-label="Quitar">${svg(ICO.cerrar, 12)}</button></span>`).join('');
  const tarjeta = (titulo, nota, k, lista, placeholder, base) => `
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">${titulo}</div>
      ${nota ? `<div class="mn-nota" style="margin-top:-6px;margin-bottom:8px">${nota}</div>` : ''}
      <div class="mn-chips">${chips(lista, k) || '<span class="mn-nota">Todavía no hay.</span>'}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="rva-${k}" placeholder="${placeholder}" style="flex:1"/>
        <button class="btn-action cm" id="rva-${k}-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      ${base ? `<button class="btn-action outline" id="rva-${k}-base" style="margin-top:10px;height:38px;font-size:12px">Restaurar la lista de la hoja</button>` : ''}
    </div>`;
  cont.innerHTML = tarjeta('Vehículos (equipo N°)', 'Cada pareja elige con qué vehículo sale. Si no está en la lista, lo escriben con "Otro".', 'veh', cfg_.vehiculos, 'Número o placa', false)
    + tarjeta('Revisión de vehículo: puntos', '', 'pto', cfg_.puntosVehiculo, 'Nuevo punto a revisar', true)
    + tarjeta('Equipos y herramientas', '', 'her', cfg_.herramientas, 'Nueva herramienta', true);
  const guardar = (cambios, msg) => refConfig(AREA).set(cambios, { merge: true }).then(() => msg && toast(msg, 'ok')).catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
  const valor = k => cont.querySelector(`#rva-${k}`).value.trim();
  cont.querySelector('#rva-veh-ok').onclick = () => {
    const nombre = valor('veh'); if (!nombre) return;
    const id = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (cfg_.vehiculos.some(v => v.id === id)) { toast('Ese vehículo ya está', 'warn'); return; }
    guardar({ vehiculos: [...cfg_.vehiculos, { id, nombre }] }, 'Vehículo agregado');
  };
  const agregar = (k, campo, msg) => () => {
    const v = valor(k); if (!v) return;
    if (cfg_[campo].some(x => x.toLowerCase() === v.toLowerCase())) { toast('Ya está en la lista', 'warn'); return; }
    guardar({ [campo]: [...cfg_[campo], v] }, msg);
  };
  cont.querySelector('#rva-pto-ok').onclick = agregar('pto', 'puntosVehiculo', 'Punto agregado');
  cont.querySelector('#rva-her-ok').onclick = agregar('her', 'herramientas', 'Herramienta agregada');
  cont.querySelectorAll('[data-quitar-veh]').forEach(b => b.onclick = () => {
    const v = cfg_.vehiculos.find(x => x.id === b.dataset.quitarVeh);
    if (v && window.confirm(`¿Quitar el equipo ${v.nombre}?`)) guardar({ vehiculos: cfg_.vehiculos.filter(x => x.id !== v.id) }, 'Vehículo quitado');
  });
  cont.querySelectorAll('[data-quitar-pto]').forEach(b => b.onclick = () => guardar({ puntosVehiculo: cfg_.puntosVehiculo.filter(x => x !== b.dataset.quitarPto) }));
  cont.querySelectorAll('[data-quitar-her]').forEach(b => b.onclick = () => guardar({ herramientas: cfg_.herramientas.filter(x => x !== b.dataset.quitarHer) }));
  cont.querySelector('#rva-pto-base').onclick = () => { if (window.confirm('¿Volver a los puntos de la hoja de papel?')) guardar({ puntosVehiculo: [...PUNTOS_VEHICULO_DEFECTO] }, 'Lista restaurada'); };
  cont.querySelector('#rva-her-base').onclick = () => { if (window.confirm('¿Volver a las herramientas de la hoja de papel?')) guardar({ herramientas: [...AREAS_REVISION[AREA].herramientas] }, 'Lista restaurada'); };
  ['veh', 'pto', 'her'].forEach(k => cont.querySelector(`#rva-${k}`).addEventListener('keydown', e => { if (e.key === 'Enter') cont.querySelector(`#rva-${k}-ok`).click(); }));
}
