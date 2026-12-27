/**
 * js/views/mantenimiento_oficina.js
 * Mantenimiento no eléctrico, vista de oficina (admin / asistente):
 *   Trabajos  lo hecho en cada subestación, que puede tomar varios días: días,
 *             jornadas de cada día, fotos de todo el trabajo en ZIP y marcarlo
 *             terminado o en curso.
 *   Jornadas  por mes y subestación; detalle con actividades, firmas y fotos;
 *             formato PDF, fotos en ZIP (para los reportes), Excel del mes y
 *             reabrir una jornada cerrada.
 *   Ajustes   subestaciones y la lista de actividades que se
 *             marcan en campo. El personal sale de Usuarios (área Mantenimiento).
 * Exporta: init(container, session), cleanup()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { COL_JORNADAS, COL_TRABAJOS, COL_REVISIONES, PUNTOS_VEHICULO_DEFECTO, HERRAMIENTAS_DEFECTO, SUBESTACIONES_LISTA, claveSubestacion, esNombreSE, fallasRevision, MOMENTOS, ACTIVIDADES_DEFECTO, suscribirConfig, guardarConfig, personalAsignado, fechaTexto, fechaLarga, horaTexto, listaActividades, leerFirmas, firmaDe, textoDia, claveDia } from '../mantenimiento_comun.js';
import { urlFoto, fechaBorrado, DIAS_FOTOS } from '../mantenimiento_fotos.js';
import { descargarFormatoPdf, descargarRevisionPdf } from '../mantenimiento_pdf.js';
import { htmlRevision } from './mantenimiento_revision.js';
import { mejorarSelects } from '../selector.js';
import { xlsxListo } from '../libs.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  chev:   '<polyline points="9 18 15 12 9 6"/>',
  bajar:  '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  basura: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',
  abrir:  '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/>',
  doc:    '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
};
const JSZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';

let personal_ = null;   // los asignados a Mantenimiento (para nombrar al encargado)
let container_, session_, tab_ = 'trabajos', cfg_ = null, jornadas_ = null, trabajos_ = null, mes_ = '', subF_ = '', errorJ_ = '';
let offs_ = [], offMes_ = null, offRev_ = null, revDia_ = '', revisiones_ = null;
const etiquetaFoto = f => horaTexto(f.tomadaEn) || MOMENTOS.find(m => m.k === f.momento)?.txt || '';
const porHora = (a, b) => (a.tomadaEn || 0) - (b.tomadaEn || 0);

export function cleanup() {
  offs_.forEach(f => { try { f(); } catch {} });
  offs_ = [];
  if (offMes_) { try { offMes_(); } catch {} offMes_ = null; }
  if (offRev_) { try { offRev_(); } catch {} offRev_ = null; }
  ['mno-detalle', 'mno-trabajo', 'mno-revision', 'mn-visor'].forEach(id => document.getElementById(id)?.remove());
}

export function init(container, session) {
  cleanup();
  container_ = container; session_ = session;
  const d = new Date();
  mes_ = mes_ || `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  container.innerHTML = `
    <div class="ds-view anim-up">
      <div style="margin-bottom:16px">
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Mantenimiento</div>
        <div style="font-size:12px;color:var(--text-3);margin-top:4px">No eléctrico · Jornadas en subestaciones</div>
      </div>
      <div class="area-tabs" style="margin-bottom:14px">
        <button class="area-tab mn-tab" data-tab="trabajos">Trabajos</button>
        <button class="area-tab mn-tab" data-tab="jornadas">Jornadas</button>
        <button class="area-tab mn-tab" data-tab="revisiones">Vehículos</button>
        <button class="area-tab mn-tab" data-tab="ajustes">Ajustes</button>
      </div>
      <div id="mno-cont"></div>
    </div>`;
  container.querySelectorAll('.mn-tab').forEach(t => t.onclick = () => setTab(t.dataset.tab));
  offs_.push(suscribirConfig(c => { cfg_ = c; pintar(); }));
  escucharMes();
  // Trabajos de los últimos 6 meses (rango por `inicio`: un solo campo)
  offs_.push(db.collection(COL_TRABAJOS).where('inicio', '>=', claveDia(new Date(Date.now() - 183 * 86400000))).onSnapshot(snap => {
    trabajos_ = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (tab_ === 'trabajos') pintarTrabajos();
    const det = document.getElementById('mno-trabajo');
    if (det) { const t = trabajos_.find(x => x.id === det.dataset.id); if (t) abrirTrabajo(t, true); }
  }, err => { trabajos_ = []; errorJ_ = err.code === 'permission-denied' ? 'Falta el permiso en las reglas de Firestore (mantenimiento_trabajos).' : err.message; if (tab_ === 'trabajos') pintarTrabajos(); }));
  setTab(tab_);
}

function setTab(t) {
  tab_ = t;
  container_.querySelectorAll('.mn-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  container_.querySelectorAll('.mn-tab').forEach(b => b.classList.toggle('mn', b.dataset.tab === t));
  pintar();
}
function pintar() {
  if (!container_?.isConnected) return;
  if (tab_ === 'ajustes') pintarAjustes(); else if (tab_ === 'trabajos') pintarTrabajos();
  else if (tab_ === 'revisiones') pintarRevisiones(); else pintarJornadas();
}

// Jornadas del mes elegido (rango por `fecha` 'AAAA-MM-DD': un solo campo, sin índice compuesto)
function escucharMes() {
  if (offMes_) { try { offMes_(); } catch {} }
  jornadas_ = null; errorJ_ = '';
  offMes_ = db.collection(COL_JORNADAS).where('fecha', '>=', `${mes_}-01`).where('fecha', '<=', `${mes_}-31`).onSnapshot(snap => {
    jornadas_ = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || (b.creadaEn?.seconds || 0) - (a.creadaEn?.seconds || 0));
    if (tab_ === 'jornadas') pintarJornadas();
    const det = document.getElementById('mno-detalle');
    if (det) { const j = jornadas_.find(x => x.id === det.dataset.id); if (j) pintarDetalle(j, true); }
  }, err => {
    errorJ_ = err.code === 'permission-denied' ? 'Falta el permiso en las reglas de Firestore (mantenimiento_jornadas).' : err.message;
    jornadas_ = [];
    if (tab_ === 'jornadas') pintarJornadas();
  });
}

const visibles = () => (jornadas_ || []).filter(j => !subF_ || j.subestacion === subF_);

function pintarJornadas() {
  const cont = container_.querySelector('#mno-cont');
  if (!cont) return;
  const subs = [...new Set([...(cfg_?.subestaciones || []).map(s => s.nombre), ...(jornadas_ || []).map(j => j.subestacion).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'es'));
  const lista = visibles();
  const fotos = lista.reduce((n, j) => n + (j.fotos || []).length, 0);
  const abiertas = lista.filter(j => j.estado !== 'cerrada').length;
  cont.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">
      <input type="month" class="form-input" id="mno-mes" value="${esc(mes_)}"/>
      <select class="form-input" id="mno-sub" data-titulo="Subestación">
        <option value="">Todas las subestaciones</option>
        ${subs.map(s => `<option value="${esc(s)}" ${s === subF_ ? 'selected' : ''}>${esc(s)}</option>`).join('')}
      </select>
    </div>
    <div class="ds-mini" style="margin-bottom:12px">
      <div class="ds-m"><div class="ds-num-md">${jornadas_ ? lista.length : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Jornadas</div></div>
      <div class="ds-m"><div class="ds-num-md">${jornadas_ ? fotos : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Fotos</div></div>
      <div class="ds-m"><div class="ds-num-md" style="color:${abiertas ? '#7dd3fc' : 'inherit'}">${jornadas_ ? abiertas : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Abiertas</div></div>
    </div>
    <button class="btn-action mn" id="mno-excel" style="margin-bottom:14px" ${lista.length ? '' : 'disabled'}>${svg(ICO.bajar, 16)}Excel del mes</button>
    ${errorJ_ ? `<div class="dev-module"><div class="dev-title">No se pudieron cargar las jornadas</div><p>${esc(errorJ_)}</p></div>` : ''}
    <div class="flex-col gap-8" id="mno-lista">
      ${!jornadas_ ? '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'
        : lista.length ? lista.map(tarjeta).join('')
        : '<div class="dev-module"><div class="dev-title">Sin jornadas</div><p>No hay jornadas registradas en este mes.</p></div>'}
    </div>`;
  cont.querySelector('#mno-mes').onchange = e => { if (e.target.value) { mes_ = e.target.value; escucharMes(); pintarJornadas(); } };
  cont.querySelector('#mno-sub').onchange = e => { subF_ = e.target.value; pintarJornadas(); };
  mejorarSelects(cont);
  cont.querySelector('#mno-excel').onclick = excelMes;
  cont.querySelectorAll('[data-j]').forEach(el => el.onclick = () => {
    const j = (jornadas_ || []).find(x => x.id === el.dataset.j);
    if (j) pintarDetalle(j);
  });
}

function tarjeta(j) {
  const n = (j.fotos || []).length, acts = listaActividades(j).length;
  const pres = (j.personal || []).length;
  return `<div class="orden-card" data-j="${esc(j.id)}" style="align-items:center">
    <div style="flex:1;min-width:0">
      <div style="font-size:14px;font-weight:700;color:var(--text)">${esc(j.subestacion || 'Sin subestación')}</div>
      <div style="font-size:12px;color:var(--text-3);margin-top:2px">${esc(fechaTexto(j.fecha))}${j.llegada ? ` · ${esc(j.llegada)}${j.salida ? '–' + esc(j.salida) : ''}` : ''} · ${esc(j.creadaPorNombre || '')}</div>
      <div style="font-size:11.5px;color:var(--text-4);margin-top:3px">${textoDia(j) ? `<b style="color:var(--mn-light);font-weight:600">${esc(textoDia(j))}</b> · ` : ''}${acts} actividad${acts !== 1 ? 'es' : ''} · ${n} foto${n !== 1 ? 's' : ''} · ${pres} persona${pres !== 1 ? 's' : ''}</div>
    </div>
    ${j.estado === 'cerrada' ? '<span class="estado-badge ok">Cerrada</span>' : '<span class="estado-badge info">Abierta</span>'}
    <span style="color:var(--text-4);margin-left:4px">${svg(ICO.chev, 16)}</span>
  </div>`;
}

// ── Trabajos (una subestación, uno o varios días) ─
const rango = t => { const d = [...(t.dias || [])].sort(); return d.length > 1 ? `${fechaTexto(d[0])} al ${fechaTexto(d[d.length - 1])}` : fechaTexto(d[0] || t.inicio); };
const nDias = t => (t.dias || []).length || 1;

function pintarTrabajos() {
  const cont = container_.querySelector('#mno-cont');
  if (!cont) return;
  const lista = [...(trabajos_ || [])].filter(t => !subF_ || t.subestacion === subF_)
    .sort((a, b) => (a.estado === 'terminado') - (b.estado === 'terminado') || String(b.inicio).localeCompare(String(a.inicio)));
  const enCurso = lista.filter(t => t.estado !== 'terminado');
  const term = lista.filter(t => t.estado === 'terminado');
  const prom = term.length ? (term.reduce((n, t) => n + nDias(t), 0) / term.length) : 0;
  const subs = [...new Set((trabajos_ || []).map(t => t.subestacion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  cont.innerHTML = `
    <select class="form-input" id="mnt-sub" data-titulo="Subestación" style="margin-bottom:10px">
      <option value="">Todas las subestaciones</option>
      ${subs.map(x => `<option value="${esc(x)}" ${x === subF_ ? 'selected' : ''}>${esc(x)}</option>`).join('')}
    </select>
    <div class="ds-mini" style="margin-bottom:14px">
      <div class="ds-m"><div class="ds-num-md" style="color:${enCurso.length ? '#7dd3fc' : 'inherit'}">${trabajos_ ? enCurso.length : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">En curso</div></div>
      <div class="ds-m"><div class="ds-num-md">${trabajos_ ? term.length : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Terminados</div></div>
      <div class="ds-m"><div class="ds-num-md">${trabajos_ && term.length ? prom.toFixed(1).replace('.0', '') : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Días promedio</div></div>
    </div>
    ${errorJ_ && !(trabajos_ || []).length ? `<div class="dev-module"><div class="dev-title">No se pudieron cargar los trabajos</div><p>${esc(errorJ_)}</p></div>` : ''}
    <div class="flex-col gap-8">
      ${!trabajos_ ? '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'
        : lista.length ? lista.map(t => `<div class="orden-card" data-t="${esc(t.id)}" style="align-items:center">
            <div style="flex:1;min-width:0">
              <div style="font-size:14px;font-weight:700;color:var(--text)">${esc(t.subestacion)}</div>
              <div style="font-size:12px;color:var(--text-3);margin-top:2px">${esc(rango(t))}</div>
              <div style="font-size:11.5px;color:var(--mn-light);margin-top:3px;font-weight:600">${nDias(t)} día${nDias(t) !== 1 ? 's' : ''} de trabajo</div>
            </div>
            ${t.estado === 'terminado' ? (t.formato ? '<span class="estado-badge ok">Terminado</span>' : '<span class="estado-badge warn">Sin formato</span>') : '<span class="estado-badge info">En curso</span>'}
            <span style="color:var(--text-4);margin-left:4px">${svg(ICO.chev, 16)}</span>
          </div>`).join('')
        : '<div class="dev-module"><div class="dev-title">Sin trabajos</div><p>Cuando una cuadrilla inicie una jornada, el trabajo en esa subestación aparece aquí.</p></div>'}
    </div>`;
  cont.querySelector('#mnt-sub').onchange = e => { subF_ = e.target.value; pintarTrabajos(); };
  mejorarSelects(cont);
  cont.querySelectorAll('[data-t]').forEach(el => el.onclick = () => {
    const t = (trabajos_ || []).find(x => x.id === el.dataset.t);
    if (t) abrirTrabajo(t);
  });
}

async function abrirTrabajo(t, repintar) {
  let el = document.getElementById('mno-trabajo');
  if (!el) {
    if (repintar) return;
    el = document.createElement('div');
    el.id = 'mno-trabajo';
    el.className = 'sheet-backdrop open';
    document.body.appendChild(el);
    el.addEventListener('click', e => { if (e.target === el) el.remove(); });
  }
  el.dataset.id = t.id;
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">
          <div>${esc(t.subestacion)}</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(rango(t))} · ${nDias(t)} día${nDias(t) !== 1 ? 's' : ''}</div>
        </div>
        ${t.estado === 'terminado' ? '<span class="estado-badge ok">Terminado</span>' : '<span class="estado-badge info">En curso</span>'}
        <button class="mn-icono" id="mnt-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body">
        <div class="mn-sec" style="margin-top:0">Días</div>
        <div class="flex-col gap-8" id="mnt-dias"><div class="ds-lbl" style="text-align:center;padding:12px">Cargando…</div></div>
        ${t.estado === 'terminado' ? `<div class="mn-sec">Formato de finalización</div>
        ${t.formato ? `<div class="mn-nota" style="margin:-4px 0 8px">Lo llenó ${esc(t.formato.llenadoPorNombre || t.formato.jefeFaena || '')}${t.formato.supervisor?.imagen ? ' · con firma del supervisor' : ' · sin firma del supervisor'}</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <button class="btn-action mn" id="mnt-fpdf">Descargar PDF</button>
            <button class="btn-action outline" id="mnt-fedit">Ver / corregir</button>
          </div>`
        : `<div class="mn-nota" style="margin:-4px 0 8px">Todavía no se ha llenado. Lo llena el encargado al cerrar la última jornada; también se puede llenar aquí.</div>
          <button class="btn-action mn" id="mnt-fedit">Llenar el formato</button>`}` : ''}
        <button class="btn-action mn" id="mnt-zip" style="margin-top:14px" disabled>${svg(ICO.bajar, 16)}<span>Fotos de todo el trabajo (ZIP)</span></button>
        <button class="btn-action outline" id="mnt-estado" style="margin-top:10px">${t.estado === 'terminado' ? 'Volver a ponerlo en curso' : 'Marcar como terminado'}</button>
      </div>
    </div>`;
  el.querySelector('#mnt-x').onclick = () => el.remove();
  el.querySelector('#mnt-fpdf')?.addEventListener('click', () => import('../mantenimiento_formato.js').then(m => m.descargarFormatoSubPdf(t))
    .catch(err => toast('No se pudo armar el PDF: ' + err.message, 'error', 7000)));
  el.querySelector('#mnt-fedit')?.addEventListener('click', () => import('./mantenimiento_formato.js')
    .then(m => m.abrirFormato({ session: session_, cfg: cfg_, trabajo: t, onGuardado: nt => { el.remove(); abrirTrabajo(nt); } })));
  el.querySelector('#mnt-estado').onclick = async () => {
    const terminar = t.estado !== 'terminado';
    const dias = [...(t.dias || [])].sort();
    try {
      await db.collection(COL_TRABAJOS).doc(t.id).update(terminar
        ? { estado: 'terminado', fin: dias[dias.length - 1] || t.inicio, terminadoPor: session_.displayName || '' }
        : { estado: 'en_curso', fin: null });
      toast(terminar ? 'Trabajo terminado' : 'Trabajo en curso otra vez', 'ok');
    } catch (err) { toast('No se pudo cambiar: ' + err.message, 'error'); }
  };
  let js = [];
  try {
    const snap = await db.collection(COL_JORNADAS).where('trabajoId', '==', t.id).get();
    js = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || (a.diaTrabajo || 0) - (b.diaTrabajo || 0));
  } catch (err) { toast('No se pudieron leer las jornadas: ' + err.message, 'error'); }
  if (el.dataset.id !== t.id || !el.isConnected) return;
  const cont = el.querySelector('#mnt-dias');
  cont.innerHTML = js.length ? js.map(tarjeta).join('') : '<div class="mn-nota">No hay jornadas en este trabajo.</div>';
  cont.querySelectorAll('[data-j]').forEach(c => c.onclick = () => { const j = js.find(x => x.id === c.dataset.j); if (j) pintarDetalle(j); });
  const items = js.flatMap(j => [...(j.fotos || [])].sort(porHora).filter(f => fechaBorrado(f) > new Date()).map(f => ({ j, f })));
  const zb = el.querySelector('#mnt-zip');
  zb.querySelector('span').textContent = items.length ? `Fotos de todo el trabajo (${items.length}, ZIP)` : 'Sin fotos para descargar';
  zb.disabled = !items.length;
  zb.onclick = () => descargarZip(items, `${nombreArchivo(t.subestacion)}_trabajo_${t.inicio}`, zb);
}

// ── Revisiones de vehículo (una por vehículo al día) ─
function escucharRevisiones() {
  if (offRev_) { try { offRev_(); } catch {} }
  revisiones_ = null;
  offRev_ = db.collection(COL_REVISIONES).where('fecha', '==', revDia_).onSnapshot(snap => {
    revisiones_ = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.revisadaEn || 0) - (b.revisadaEn || 0));
    if (tab_ === 'revisiones') pintarRevisiones();
  }, err => {
    revisiones_ = [];
    if (tab_ === 'revisiones') pintarRevisiones(err.code === 'permission-denied' ? 'Falta el permiso en las reglas de Firestore (mantenimiento_revisiones).' : err.message);
  });
}

function pintarRevisiones(error) {
  const cont = container_.querySelector('#mno-cont');
  if (!cont) return;
  if (!revDia_) { revDia_ = claveDia(); escucharRevisiones(); }
  const lista = revisiones_ || [];
  // Los vehículos revisados ese día (la lista de vehículos es de toda la empresa: js/flota.js)
  const filas = lista.map(r => ({ nombre: r.vehiculo, r }));
  const conFallas = lista.filter(r => fallasRevision(r).length).length;
  const sinRevisar = filas.filter(f => !f.r).length;
  cont.innerHTML = `
    <input type="date" class="form-input" id="mnv-dia" value="${esc(revDia_)}" style="margin-bottom:10px"/>
    <div class="ds-mini" style="margin-bottom:14px">
      <div class="ds-m"><div class="ds-num-md">${revisiones_ ? lista.length : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Revisados</div></div>
      <div class="ds-m"><div class="ds-num-md" style="color:${conFallas ? '#f87171' : 'inherit'}">${revisiones_ ? conFallas : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Con fallas</div></div>
      <div class="ds-m"><div class="ds-num-md" style="color:${sinRevisar ? '#fbbf24' : 'inherit'}">${revisiones_ ? sinRevisar : '—'}</div><div class="ds-lbl-sm" style="margin-top:6px">Sin revisar</div></div>
    </div>
    ${error ? `<div class="dev-module"><div class="dev-title">No se pudieron cargar las revisiones</div><p>${esc(error)}</p></div>` : ''}
    <div class="flex-col gap-8">
      ${!revisiones_ ? '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'
        : filas.length ? filas.map(({ nombre, r }) => {
          const f = r ? fallasRevision(r) : [];
          return `<div class="orden-card" ${r ? `data-rev="${esc(r.id)}"` : ''} style="align-items:center;${r ? '' : 'cursor:default'}">
            <div style="flex:1;min-width:0">
              <div style="font-size:14px;font-weight:700;color:var(--text)">Equipo ${esc(nombre)}</div>
              <div style="font-size:12px;color:var(--text-3);margin-top:2px">${r ? `${esc(r.revisadoPorNombre)} · ${esc(horaTexto(r.revisadaEn))}` : 'Nadie lo ha revisado este día'}</div>
              ${f.length ? `<div style="font-size:11.5px;color:#fca5a5;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">No: ${f.map(esc).join(', ')}</div>` : ''}
            </div>
            ${!r ? '<span class="estado-badge warn">Sin revisar</span>' : f.length ? `<span class="estado-badge crit">${f.length} falla${f.length !== 1 ? 's' : ''}</span>` : '<span class="estado-badge ok">Todo bien</span>'}
            ${r ? `<span style="color:var(--text-4);margin-left:4px">${svg(ICO.chev, 16)}</span>` : ''}
          </div>`;
        }).join('')
        : '<div class="dev-module"><div class="dev-title">Sin vehículos</div><p>Carga los vehículos (equipo N°) en Ajustes. Las revisiones de este día aparecerán aquí.</p></div>'}
    </div>`;
  cont.querySelector('#mnv-dia').onchange = e => { if (e.target.value) { revDia_ = e.target.value; escucharRevisiones(); pintarRevisiones(); } };
  cont.querySelectorAll('[data-rev]').forEach(c => c.onclick = () => { const r = lista.find(x => x.id === c.dataset.rev); if (r) abrirRevisionOficina(r); });
}

function abrirRevisionOficina(r) {
  document.getElementById('mno-revision')?.remove();
  const el = document.createElement('div');
  el.id = 'mno-revision';
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0"><div>Revisión de vehículo</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(fechaLarga(r.fecha))}</div></div>
        <button class="mn-icono" id="mnr-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body">
        <button class="btn-primary full" id="mnr-pdf" style="margin:0 0 14px">${svg(ICO.doc, 16)}<span style="margin-left:6px">Descargar formato (PDF)</span></button>
        ${htmlRevision(r)}
        <button class="btn-action outline" id="mnr-borrar" style="margin-top:18px">${svg(ICO.basura, 16)}Borrar para que la vuelvan a hacer</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) el.remove(); });
  el.querySelector('#mnr-x').onclick = () => el.remove();
  el.querySelector('#mnr-pdf').onclick = async () => {
    try { await descargarRevisionPdf(r); toast('PDF listo', 'ok'); }
    catch (err) { toast('No se pudo armar el PDF: ' + err.message, 'error', 7000); }
  };
  el.querySelector('#mnr-borrar').onclick = async () => {
    if (!window.confirm(`¿Borrar la revisión del equipo ${r.vehiculo}? La cuadrilla tendrá que hacerla de nuevo para iniciar la jornada.`)) return;
    try { await db.collection(COL_REVISIONES).doc(r.id).delete(); el.remove(); toast('Revisión borrada', 'ok'); }
    catch (err) { toast('No se pudo borrar: ' + err.message, 'error'); }
  };
}

// ── Detalle de una jornada ────────────────────────
async function pintarDetalle(j, repintar) {
  let el = document.getElementById('mno-detalle');
  if (!el) {
    if (repintar) return;
    el = document.createElement('div');
    el.id = 'mno-detalle';
    el.className = 'sheet-backdrop open';
    document.body.appendChild(el);
    el.addEventListener('click', e => { if (e.target === el) el.remove(); });
  }
  el.dataset.id = j.id;
  const acts = listaActividades(j);
  const fotos = [...(j.fotos || [])].sort(porHora);
  const borradas = fotos.length && fechaBorrado(fotos[0]) < new Date();
  const fila = (k, v) => v ? `<div class="mn-fila"><span>${k}</span><b>${v}</b></div>` : '';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">
          <div>${esc(j.subestacion || 'Sin subestación')}</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(fechaLarga(j.fecha))}${textoDia(j) ? ' · ' + esc(textoDia(j)) + ' del trabajo' : ''}</div>
        </div>
        ${j.estado === 'cerrada' ? '<span class="estado-badge ok">Cerrada</span>' : '<span class="estado-badge info">Abierta</span>'}
        <button class="mn-icono" id="mnd-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body">
        <div class="ds-card" style="margin-bottom:14px">
          ${fila('Encargado/a de subestación', esc(j.encargadoSubestacion))}
          ${fila('Llegada', esc(j.llegada))}
          ${fila('Salida', esc(j.salida))}
          ${fila('Registró', esc(j.creadaPorNombre))}
          ${fila('El trabajo', j.trabajoEstado === 'terminado' ? 'Quedó terminado' : j.trabajoEstado === 'sigue' ? 'Sigue el próximo día' : '')}
        </div>
        <button class="btn-primary full" id="mnd-pdf" style="margin:0">${svg(ICO.doc, 16)}<span style="margin-left:6px">Descargar formato (PDF)</span></button>
        ${fotos.length && !borradas ? `<label class="mn-check-txt"><input type="checkbox" id="mnd-pdf-fotos" checked/> Incluir las ${fotos.length} fotos en el PDF</label>` : ''}
        <div class="mn-nota" style="margin-bottom:6px">El resumen de la jornada como en el papel, con las firmas${fotos.length && !borradas ? ', las actividades y el registro fotográfico' : ' y las actividades'}.</div>
        <div class="mn-sec">Actividades</div>
        ${acts.length ? `<ul class="mn-lista">${acts.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '<div class="mn-nota">Sin actividades.</div>'}
        <div class="mn-sec">Observaciones</div>
        <div class="ds-card" style="white-space:pre-wrap;font-size:13.5px;line-height:1.5">${esc(j.observaciones) || '<span style="color:var(--text-4)">Sin observaciones</span>'}</div>
        <div class="mn-sec" style="display:flex;align-items:center">Fotos <span style="margin-left:8px;font-size:12px;font-weight:500;color:var(--text-3)">${fotos.length || ''}</span></div>
        ${fotos.length ? `<div class="mn-nota" style="margin-top:-6px">${borradas ? `Fotos eliminadas del almacenamiento (más de ${DIAS_FOTOS} días).` : `Se borran el ${fechaBorrado(fotos[0]).toLocaleDateString('es-SV')}: descárgalas antes para el reporte.`}</div>
          <div class="mn-fotos" id="mnd-fotos">${fotos.map(f => `<div class="mn-foto" data-foto="${esc(f.id)}"><img alt="" loading="lazy"/><span class="mn-foto-tag">${esc(etiquetaFoto(f))}</span></div>`).join('')}</div>
          ${borradas ? '' : `<button class="btn-action mn" id="mnd-zip" style="margin-top:10px">${svg(ICO.bajar, 16)}<span>Descargar las ${fotos.length} fotos (ZIP)</span></button>`}`
          : '<div class="mn-nota">Sin fotos.</div>'}
        <div class="mn-sec">Personal y firmas</div>
        <div id="mnd-personal">${(j.personal || []).length ? '' : '<div class="mn-nota">Nadie marcado.</div>'}</div>
        ${j.estado === 'cerrada' ? `<button class="btn-action outline" id="mnd-reabrir" style="margin-top:18px">${svg(ICO.abrir, 16)}Reabrir para que el encargado corrija</button>` : ''}
      </div>
    </div>`;
  el.querySelector('#mnd-x').onclick = () => el.remove();
  const cont = el.querySelector('#mnd-fotos');
  if (cont && !borradas) fotos.forEach(async f => {
    const url = await urlFoto(j.id, f.id, true);
    const img = cont.querySelector(`[data-foto="${CSS.escape(f.id)}"] img`);
    if (img) { if (url) img.src = url; else img.closest('.mn-foto').classList.add('borrada'); }
  });
  cont?.querySelectorAll('[data-foto]').forEach(d => d.onclick = () => verFoto(j, fotos.find(x => x.id === d.dataset.foto)));
  el.querySelector('#mnd-zip')?.addEventListener('click', e => descargarZip(fotos.map(f => ({ j, f })), `${nombreArchivo(j.subestacion)}_${j.fecha}`, e.currentTarget));
  el.querySelector('#mnd-reabrir')?.addEventListener('click', async () => {
    if (!window.confirm('¿Reabrir la jornada? El encargado podrá corregirla y volver a cerrarla.')) return;
    try { await db.collection(COL_JORNADAS).doc(j.id).update({ estado: 'abierta', reabiertaPor: session_.displayName || '', reabiertaEn: firebase.firestore.Timestamp.now() }); toast('Jornada reabierta', 'ok'); }
    catch (err) { toast('No se pudo reabrir: ' + err.message, 'error'); }
  });
  // Firmas (documento aparte para que la lista no cargue las imágenes)
  const firmasP = leerFirmas(j.id).catch(() => ({}));
  el.querySelector('#mnd-pdf').onclick = async e => {
    const btn = e.currentTarget, lbl = btn.querySelector('span'), txt = lbl.textContent;
    btn.disabled = true; lbl.textContent = 'Armando el PDF…';
    try {
      const r = await descargarFormatoPdf(j, {
        firmas: await firmasP,
        conFotos: !!el.querySelector('#mnd-pdf-fotos')?.checked, onAvance: t => { lbl.textContent = t; },
      });
      toast(r.fotosFaltantes ? `PDF listo; ${r.fotosFaltantes} foto(s) ya no estaban` : `PDF listo (${r.paginas} páginas)`, r.fotosFaltantes ? 'warn' : 'ok');
    } catch (err) {
      console.warn('[mant pdf]', err);
      toast('No se pudo armar el PDF: ' + err.message, 'error', 7000);
    } finally { btn.disabled = false; lbl.textContent = txt; }
  };
  const firmas = await firmasP;
  const p = el.querySelector('#mnd-personal');
  if (p && (j.personal || []).length) p.innerHTML = (j.personal || []).map(x => {
    const fx = firmaDe(firmas, x);
    return `<div class="mn-persona on">
      <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600;color:var(--text)">${esc(x.nombre)}</div>
        <div style="font-size:11px;color:${fx || !x.uid ? 'var(--text-4)' : '#fbbf24'}">${fx ? `Firmó${fx.firmadoEn ? ' ' + horaTexto(fx.firmadoEn) : ''}` : x.uid ? 'Falta su firma' : 'Sin usuario en la app'}</div></div>
      ${fx ? `<img class="mn-firma-mini" src="${fx.imagen}" alt="Firma de ${esc(x.nombre)}"/>` : ''}
    </div>`;
  }).join('');
}

function verFoto(j, f) {
  if (!f) return;
  document.getElementById('mn-visor')?.remove();
  const v = document.createElement('div');
  v.id = 'mn-visor';
  v.className = 'mn-visor';
  v.innerHTML = `<img alt=""/><div class="mn-visor-bar"><span>${esc(etiquetaFoto(f))}</span>
    <button class="mn-icono" id="mnv-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button></div>`;
  document.body.appendChild(v);
  urlFoto(j.id, f.id).then(u => { const img = v.querySelector('img'); if (u) img.src = u; else img.alt = 'Foto eliminada'; });
  v.querySelector('#mnv-x').onclick = () => v.remove();
  v.onclick = e => { if (e.target === v) v.remove(); };
}

// ── ZIP de fotos ──────────────────────────────────
let jszip_ = null;
function cargarJsZip() {
  if (window.JSZip) return Promise.resolve();
  if (!jszip_) jszip_ = new Promise((res, rej) => {
    const s = document.createElement('script');
    // Sello de integridad: si el CDN entregara otro archivo, el navegador no lo corre
    s.integrity = 'sha512-XMVd28F1oH/O71fzwBnV7HucLxVwtxf26XV8P4wPk26EDxuGZ91N8bsOttmnomcCD3CS5ZMRL50H0GgOHvegtg==';
    s.crossOrigin = 'anonymous';
    s.src = JSZIP; s.onload = () => res();
    s.onerror = () => { jszip_ = null; s.remove(); rej(new Error('No se pudo cargar el compresor (revisa la señal)')); };
    document.head.appendChild(s);
  });
  return jszip_;
}
const nombreArchivo = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Subestacion';

// items: [{ j (jornada), f (foto) }]; los nombres llevan subestación, fecha, número y hora
async function descargarZip(items, base, btn) {
  const lbl = btn.querySelector('span');
  const txt = lbl.textContent;
  btn.disabled = true;
  try {
    await cargarJsZip();
    const zip = new window.JSZip();
    let n = 0, fallas = 0;
    for (const { j, f } of items) {
      lbl.textContent = `Descargando ${n + 1} de ${items.length}…`;
      n++;
      const url = await urlFoto(j.id, f.id);
      if (!url) { fallas++; continue; }
      const r = await fetch(url);
      if (!r.ok) throw new Error(`no se pudo bajar una foto (${r.status})`);
      zip.file(`${nombreArchivo(j.subestacion)}_${j.fecha}_${String(n).padStart(2, '0')}_${(horaTexto(f.tomadaEn) || f.momento || 'foto').replace(':', '')}.jpg`, await r.blob());
    }
    lbl.textContent = 'Armando el ZIP…';
    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Mantenimiento_${base}.zip`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    toast(fallas ? `ZIP listo; ${fallas} foto(s) ya no estaban` : 'ZIP descargado', fallas ? 'warn' : 'ok');
  } catch (err) {
    console.warn('[mant zip]', err);
    toast(/Failed to fetch|NetworkError|Load failed/i.test(err.message)
      ? 'No se pudieron bajar las fotos: falta habilitar la descarga en el almacenamiento (CORS) o no hay señal'
      : 'No se pudo armar el ZIP: ' + err.message, 'error', 7000);
  } finally {
    btn.disabled = false;
    lbl.textContent = txt;
  }
}

// ── Excel del mes ─────────────────────────────────
async function excelMes() {
  const lista = visibles();
  if (!lista.length) return;
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const filas = [...lista].reverse().map(j => ({
    'Fecha': fechaTexto(j.fecha),
    'Subestación': j.subestacion || '',
    'Día del trabajo': j.diaTrabajo || '',
    'Trabajo': j.trabajoEstado === 'terminado' ? 'Terminado' : j.trabajoEstado === 'sigue' ? 'Sigue' : '',
    'Encargado/a de subestación': j.encargadoSubestacion || '',
    'Llegada': j.llegada || '',
    'Salida': j.salida || '',
    'Actividades': listaActividades(j).join('; '),
    'Observaciones': j.observaciones || '',
    'Personal presente': (j.personal || []).map(p => p.nombre).join(', '),
    'Fotos': (j.fotos || []).length,
    'Registró': j.creadaPorNombre || '',
    'Estado': j.estado === 'cerrada' ? 'Cerrada' : 'Abierta',
  }));
  const ws = XLSX.utils.json_to_sheet(filas);
  ws['!cols'] = [10, 22, 9, 10, 22, 8, 8, 50, 50, 36, 7, 20, 9].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Jornadas');
  XLSX.writeFile(wb, `Mantenimiento_${mes_}${subF_ ? '_' + nombreArchivo(subF_) : ''}.xlsx`);
}

// ── Ajustes (catálogos) ───────────────────────────
function pintarAjustes() {
  const cont = container_.querySelector('#mno-cont');
  if (!cont) return;
  if (!cfg_) { cont.innerHTML = '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'; return; }
  // Las de la lista de la oficina que todavía no están
  const subFaltan = SUBESTACIONES_LISTA.filter(n => !cfg_.subestaciones.some(s => claveSubestacion(s.nombre) === claveSubestacion(n)));
  // Las "S/E 200 ATEOS" de antes: se renombran a "Subestación ATEOS" (mismo id)
  const subRenombrar = cfg_.subestaciones.map(s => {
    const n = esNombreSE(s.nombre) && SUBESTACIONES_LISTA.find(x => claveSubestacion(x) === claveSubestacion(s.nombre));
    return n && n !== s.nombre ? { id: s.id, nombre: n } : null;
  }).filter(Boolean);
  const subCambios = [subFaltan.length && `${subFaltan.length} por agregar`, subRenombrar.length && `${subRenombrar.length} por renombrar`].filter(Boolean).join(', ');
  const chips = (lista, k) => lista.map(x => `<span class="mn-chip">${esc(x)}<button data-quitar-${k}="${esc(x)}" aria-label="Quitar">${svg(ICO.cerrar, 12)}</button></span>`).join('');
  if (!personal_) {
    personal_ = [];
    personalAsignado().then(l => { personal_ = l; if (tab_ === 'ajustes') pintar(); })
      .catch(err => console.warn('[mantenimiento] personal:', err.message));
  }
  const enc = cfg_.encargado;
  const encFuera = enc && !personal_.some(p => p.uid === enc.uid);   // ya no está asignado al área
  cont.innerHTML = `
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Encargado de la cuadrilla</div>
      <div class="mn-nota" style="margin-top:-6px">Solo esta persona inicia y llena la jornada; los demás de la cuadrilla firman desde su teléfono. Sin nombrar, cualquiera del área puede iniciarla.</div>
      <select class="form-input" id="mna-enc">
        <option value="">Sin nombrar (cualquiera del área)</option>
        ${personal_.map(p => `<option value="${esc(p.uid)}" ${enc?.uid === p.uid ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
        ${encFuera ? `<option value="${esc(enc.uid)}" selected>${esc(enc.nombre)} (ya no está en Mantenimiento)</option>` : ''}
      </select>
      ${encFuera ? '<div class="mn-nota" style="color:#fca5a5;margin-top:6px">Ya no está asignado a Mantenimiento en Usuarios: nadie más puede iniciar la jornada. Nombra a otro.</div>' : ''}
    </div>
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Subestaciones</div>
      <div class="mn-nota" style="margin-top:-6px">En campo se eligen de esta lista. El encargado/a de la subestación lo elige la cuadrilla cada día entre los presentes.</div>
      <div class="flex-col gap-8" style="margin-bottom:10px">
        ${cfg_.subestaciones.map(s => `<div class="mn-persona on">
          <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600;color:var(--text)">${esc(s.nombre)}</div>
</div>
          <button class="mn-icono" data-editar-sub="${esc(s.id)}" aria-label="Editar">${svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/>', 16)}</button>
          <button class="mn-icono" data-quitar-sub="${esc(s.id)}" aria-label="Quitar">${svg(ICO.basura, 16)}</button>
        </div>`).join('') || '<div class="mn-nota">Todavía no hay subestaciones.</div>'}
      </div>
      <div style="display:grid;grid-template-columns:1fr auto;gap:8px">
        <input class="form-input" id="mna-sub" placeholder="Nombre de la subestación"/>
        <button class="btn-action mn" id="mna-sub-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      ${subCambios ? `<button class="btn-action outline" id="mna-sub-lista" style="margin-top:10px;height:38px;font-size:12px">Actualizar la lista de subestaciones (${subCambios})</button>` : ''}
    </div>
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Personal</div>
      <div class="mn-nota" style="margin-top:-6px">Quienes firman las jornadas son los usuarios asignados a <b>Mantenimiento</b> en Usuarios. Cada uno firma desde su teléfono.</div>
      <button class="btn-action outline" style="margin-top:10px;height:38px;font-size:12px" onclick="window.__router.navigateTo('usuarios')">Ir a Usuarios</button>
    </div>
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Vehículos (equipo N°)</div>
      <div class="mn-nota" style="margin-top:-6px">La lista de vehículos es una sola para toda la empresa (un vehículo puede salir con cualquier área). Se maneja en Revisión de vehículos, Ajustes.</div>
      <button class="btn-action outline" style="margin-top:10px;height:38px;font-size:12px" onclick="try{localStorage.setItem('rv_area','Mantenimiento')}catch(e){};window.__router.navigateTo('revisiones')">Ir a Revisión de vehículos</button>
    </div>
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Revisión de vehículo: puntos</div>
      <div class="mn-chips">${chips(cfg_.puntosVehiculo, 'pto')}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="mna-pto" placeholder="Nuevo punto a revisar" style="flex:1"/>
        <button class="btn-action mn" id="mna-pto-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      <button class="btn-action outline" id="mna-pto-base" style="margin-top:10px;height:38px;font-size:12px">Restaurar la lista de la hoja</button>
    </div>
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Equipos y herramientas</div>
      <div class="mn-chips">${chips(cfg_.herramientas, 'her')}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="mna-her" placeholder="Nueva herramienta" style="flex:1"/>
        <button class="btn-action mn" id="mna-her-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      <button class="btn-action outline" id="mna-her-base" style="margin-top:10px;height:38px;font-size:12px">Restaurar la lista de la hoja</button>
    </div>
    <div class="ds-card">
      <div class="mn-sec" style="margin-top:0">Actividades para marcar</div>
      <div class="mn-chips">${chips(cfg_.actividades, 'act')}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="mna-act" placeholder="Nueva actividad" style="flex:1"/>
        <button class="btn-action mn" id="mna-act-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      <button class="btn-action outline" id="mna-act-base" style="margin-top:10px;height:38px;font-size:12px">Usar la lista del Plan de Mantenimiento</button>
    </div>`;

  const guardar = (cambios, msg) => guardarConfig(cambios).then(() => msg && toast(msg, 'ok')).catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
  cont.querySelector('#mna-enc').onchange = e => {
    const p = personal_.find(x => x.uid === e.target.value);
    guardar({ encargado: p ? { uid: p.uid, nombre: p.nombre } : null }, p ? `Encargado: ${p.nombre}` : 'Sin encargado: cualquiera del área inicia la jornada');
  };
  cont.querySelector('#mna-sub-ok').onclick = () => {
    const nombre = cont.querySelector('#mna-sub').value.trim();
    if (!nombre) return;
    if (cfg_.subestaciones.some(s => s.nombre.toLowerCase() === nombre.toLowerCase())) { toast('Esa subestación ya está', 'warn'); return; }
    const id = Date.now().toString(36);
    guardar({ subestaciones: [...cfg_.subestaciones, { id, nombre }] }, 'Subestación agregada');
  };
  cont.querySelector('#mna-sub-lista')?.addEventListener('click', () => {
    if (!window.confirm(`¿Actualizar la lista de subestaciones (${subCambios})? Las que ya están no se repiten y las jornadas registradas no se tocan.`)) return;
    const base = Date.now().toString(36);
    const nuevoNombre = new Map(subRenombrar.map(x => [x.id, x.nombre]));
    guardar({ subestaciones: [
      ...cfg_.subestaciones.map(s => nuevoNombre.has(s.id) ? { id: s.id, nombre: nuevoNombre.get(s.id) } : s),
      ...subFaltan.map((nombre, i) => ({ id: `${base}-${i}`, nombre })),
    ] }, 'Lista de subestaciones actualizada');
  });
  cont.querySelectorAll('[data-editar-sub]').forEach(b => b.onclick = () => {
    const s = cfg_.subestaciones.find(x => x.id === b.dataset.editarSub);
    if (!s) return;
    const nombre = window.prompt('Nombre de la subestación', s.nombre);
    if (nombre == null) return;
    guardar({ subestaciones: cfg_.subestaciones.map(x => x.id === s.id ? { id: x.id, nombre: nombre.trim() || x.nombre } : x) }, 'Guardado');
  });
  cont.querySelectorAll('[data-quitar-sub]').forEach(b => b.onclick = () => {
    const s = cfg_.subestaciones.find(x => x.id === b.dataset.quitarSub);
    if (s && window.confirm(`¿Quitar ${s.nombre} de la lista? Las jornadas ya registradas no se tocan.`))
      guardar({ subestaciones: cfg_.subestaciones.filter(x => x.id !== s.id) }, 'Subestación quitada');
  });
  const agregarA = (k, inputSel, msg) => {
    const v = cont.querySelector(inputSel).value.trim();
    if (!v) return;
    if (cfg_[k].some(x => x.toLowerCase() === v.toLowerCase())) { toast('Ya está en la lista', 'warn'); return; }
    guardar({ [k]: [...cfg_[k], v] }, msg);
  };
  cont.querySelector('#mna-act-ok').onclick = () => agregarA('actividades', '#mna-act', 'Actividad agregada');
  cont.querySelectorAll('[data-quitar-act]').forEach(b => b.onclick = () => guardar({ actividades: cfg_.actividades.filter(x => x !== b.dataset.quitarAct) }));
  cont.querySelector('#mna-act-base').onclick = () => {
    if (window.confirm('¿Usar las 32 actividades del Plan de Mantenimiento (las del formato de finalización)? Se quitan las que agregaste.')) guardar({ actividades: [...ACTIVIDADES_DEFECTO] }, 'Lista del Plan de Mantenimiento');
  };
  cont.querySelector('#mna-pto-ok').onclick = () => agregarA('puntosVehiculo', '#mna-pto', 'Punto agregado');
  cont.querySelector('#mna-her-ok').onclick = () => agregarA('herramientas', '#mna-her', 'Herramienta agregada');
  cont.querySelectorAll('[data-quitar-pto]').forEach(b => b.onclick = () => guardar({ puntosVehiculo: cfg_.puntosVehiculo.filter(x => x !== b.dataset.quitarPto) }));
  cont.querySelectorAll('[data-quitar-her]').forEach(b => b.onclick = () => guardar({ herramientas: cfg_.herramientas.filter(x => x !== b.dataset.quitarHer) }));
  cont.querySelector('#mna-pto-base').onclick = () => { if (window.confirm('¿Volver a los puntos de la hoja de papel?')) guardar({ puntosVehiculo: [...PUNTOS_VEHICULO_DEFECTO] }, 'Lista restaurada'); };
  cont.querySelector('#mna-her-base').onclick = () => { if (window.confirm('¿Volver a las herramientas de la hoja de papel?')) guardar({ herramientas: [...HERRAMIENTAS_DEFECTO] }, 'Lista restaurada'); };
  ['#mna-pto', '#mna-her'].forEach(sel => cont.querySelector(sel).addEventListener('keydown', e => { if (e.key === 'Enter') cont.querySelector(sel + '-ok').click(); }));
  ['#mna-sub', '#mna-act'].forEach(sel => cont.querySelector(sel).addEventListener('keydown', e => {
    if (e.key === 'Enter') cont.querySelector(sel === '#mna-sub' ? '#mna-sub-ok' : sel + '-ok').click();
  }));
}
