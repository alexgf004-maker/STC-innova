/**
 * js/views/mantenimiento_oficina.js
 * Mantenimiento no eléctrico, vista de oficina (admin / asistente):
 *   Jornadas  por mes y subestación; detalle con actividades, firmas y fotos;
 *             descargar las fotos de una jornada en ZIP (para los reportes),
 *             Excel del mes y reabrir una jornada cerrada.
 *   Ajustes   subestaciones (con su encargado), personal de las cuadrillas y
 *             la lista de actividades que se marcan en campo.
 * Exporta: init(container, session), cleanup()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { COL_JORNADAS, COL_FIRMAS, MOMENTOS, ACTIVIDADES_DEFECTO, suscribirConfig, guardarConfig, fechaTexto, fechaLarga, listaActividades } from '../mantenimiento_comun.js';
import { urlFoto, fechaBorrado, DIAS_FOTOS } from '../mantenimiento_fotos.js';
import { descargarFormatoPdf } from '../mantenimiento_pdf.js';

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

let container_, session_, tab_ = 'jornadas', cfg_ = null, jornadas_ = null, mes_ = '', subF_ = '', errorJ_ = '';
let offs_ = [], offMes_ = null;

export function cleanup() {
  offs_.forEach(f => { try { f(); } catch {} });
  offs_ = [];
  if (offMes_) { try { offMes_(); } catch {} offMes_ = null; }
  document.getElementById('mno-detalle')?.remove();
  document.getElementById('mn-visor')?.remove();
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
        <button class="area-tab mn-tab" data-tab="jornadas">Jornadas</button>
        <button class="area-tab mn-tab" data-tab="ajustes">Ajustes</button>
      </div>
      <div id="mno-cont"></div>
    </div>`;
  container.querySelectorAll('.mn-tab').forEach(t => t.onclick = () => setTab(t.dataset.tab));
  offs_.push(suscribirConfig(c => { cfg_ = c; pintar(); }));
  escucharMes();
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
  if (tab_ === 'ajustes') pintarAjustes(); else pintarJornadas();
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
      <select class="form-input" id="mno-sub">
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
  cont.querySelector('#mno-excel').onclick = excelMes;
  cont.querySelectorAll('[data-j]').forEach(el => el.onclick = () => {
    const j = (jornadas_ || []).find(x => x.id === el.dataset.j);
    if (j) pintarDetalle(j);
  });
}

function tarjeta(j) {
  const n = (j.fotos || []).length, acts = listaActividades(j).length;
  const pres = (j.personal || []).length, firmas = (j.personal || []).filter(p => p.firmado).length;
  return `<div class="orden-card" data-j="${esc(j.id)}" style="align-items:center">
    <div style="flex:1;min-width:0">
      <div style="font-size:14px;font-weight:700;color:#fff">${esc(j.subestacion || 'Sin subestación')}</div>
      <div style="font-size:12px;color:var(--text-3);margin-top:2px">${esc(fechaTexto(j.fecha))}${j.llegada ? ` · ${esc(j.llegada)}${j.salida ? '–' + esc(j.salida) : ''}` : ''} · ${esc(j.creadaPorNombre || '')}</div>
      <div style="font-size:11.5px;color:var(--text-4);margin-top:3px">${acts} actividad${acts !== 1 ? 'es' : ''} · ${n} foto${n !== 1 ? 's' : ''} · ${firmas}/${pres} firmas</div>
    </div>
    ${j.estado === 'cerrada' ? '<span class="estado-badge ok">Cerrada</span>' : '<span class="estado-badge info">Abierta</span>'}
    <span style="color:var(--text-4);margin-left:4px">${svg(ICO.chev, 16)}</span>
  </div>`;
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
  const fotos = [...(j.fotos || [])].sort((a, b) => MOMENTOS.findIndex(m => m.k === a.momento) - MOMENTOS.findIndex(m => m.k === b.momento) || a.tomadaEn - b.tomadaEn);
  const borradas = fotos.length && fechaBorrado(fotos[0]) < new Date();
  const fila = (k, v) => v ? `<div class="mn-fila"><span>${k}</span><b>${v}</b></div>` : '';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">
          <div>${esc(j.subestacion || 'Sin subestación')}</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(fechaLarga(j.fecha))}</div>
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
          <div class="mn-fotos" id="mnd-fotos">${fotos.map(f => `<div class="mn-foto" data-foto="${esc(f.id)}"><img alt="" loading="lazy"/><span class="mn-foto-tag">${esc(MOMENTOS.find(m => m.k === f.momento)?.txt || '')}</span></div>`).join('')}</div>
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
  el.querySelector('#mnd-zip')?.addEventListener('click', e => descargarZip(j, fotos, e.currentTarget));
  el.querySelector('#mnd-reabrir')?.addEventListener('click', async () => {
    if (!window.confirm('¿Reabrir la jornada? El encargado podrá corregirla y volver a cerrarla.')) return;
    try { await db.collection(COL_JORNADAS).doc(j.id).update({ estado: 'abierta', reabiertaPor: session_.displayName || '', reabiertaEn: firebase.firestore.Timestamp.now() }); toast('Jornada reabierta', 'ok'); }
    catch (err) { toast('No se pudo reabrir: ' + err.message, 'error'); }
  });
  // Firmas (documento aparte para que la lista no cargue las imágenes)
  const firmasP = db.collection(COL_FIRMAS).doc(j.id).get().then(f => f.exists ? (f.data().firmas || {}) : {}).catch(() => ({}));
  el.querySelector('#mnd-pdf').onclick = async e => {
    const btn = e.currentTarget, lbl = btn.querySelector('span'), txt = lbl.textContent;
    btn.disabled = true; lbl.textContent = 'Armando el PDF…';
    try {
      const r = await descargarFormatoPdf(j, {
        firmas: await firmasP, personalLista: cfg_?.personal || [],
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
  if (p && (j.personal || []).length) p.innerHTML = (j.personal || []).map(x => `
    <div class="mn-persona on">
      <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600;color:#fff">${esc(x.nombre)}</div>
        <div style="font-size:11px;color:var(--text-4)">${x.firmado ? 'Firmó' : 'Sin firma'}</div></div>
      ${firmas[x.nombre] ? `<img class="mn-firma-mini" src="${firmas[x.nombre]}" alt="Firma de ${esc(x.nombre)}"/>` : ''}
    </div>`).join('');
}

function verFoto(j, f) {
  if (!f) return;
  document.getElementById('mn-visor')?.remove();
  const v = document.createElement('div');
  v.id = 'mn-visor';
  v.className = 'mn-visor';
  v.innerHTML = `<img alt=""/><div class="mn-visor-bar"><span>${esc(MOMENTOS.find(m => m.k === f.momento)?.txt || '')}</span>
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
    s.src = JSZIP; s.onload = () => res();
    s.onerror = () => { jszip_ = null; s.remove(); rej(new Error('No se pudo cargar el compresor (revisa la señal)')); };
    document.head.appendChild(s);
  });
  return jszip_;
}
const nombreArchivo = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Subestacion';

async function descargarZip(j, fotos, btn) {
  const lbl = btn.querySelector('span');
  const txt = lbl.textContent;
  btn.disabled = true;
  try {
    await cargarJsZip();
    const zip = new window.JSZip();
    const base = `${nombreArchivo(j.subestacion)}_${j.fecha}`;
    let n = 0, fallas = 0;
    for (const f of fotos) {
      lbl.textContent = `Descargando ${n + 1} de ${fotos.length}…`;
      const url = await urlFoto(j.id, f.id);
      if (!url) { fallas++; n++; continue; }
      const r = await fetch(url);
      if (!r.ok) throw new Error(`no se pudo bajar una foto (${r.status})`);
      n++;
      zip.file(`${base}_${String(n).padStart(2, '0')}_${f.momento || 'foto'}.jpg`, await r.blob());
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
function excelMes() {
  const lista = visibles();
  if (!lista.length) return;
  const filas = [...lista].reverse().map(j => ({
    'Fecha': fechaTexto(j.fecha),
    'Subestación': j.subestacion || '',
    'Encargado/a de subestación': j.encargadoSubestacion || '',
    'Llegada': j.llegada || '',
    'Salida': j.salida || '',
    'Actividades': listaActividades(j).join('; '),
    'Observaciones': j.observaciones || '',
    'Personal presente': (j.personal || []).map(p => p.nombre).join(', '),
    'Firmas': `${(j.personal || []).filter(p => p.firmado).length}/${(j.personal || []).length}`,
    'Fotos': (j.fotos || []).length,
    'Registró': j.creadaPorNombre || '',
    'Estado': j.estado === 'cerrada' ? 'Cerrada' : 'Abierta',
  }));
  const ws = XLSX.utils.json_to_sheet(filas);
  ws['!cols'] = [10, 22, 22, 8, 8, 50, 50, 36, 8, 7, 20, 9].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Jornadas');
  XLSX.writeFile(wb, `Mantenimiento_${mes_}${subF_ ? '_' + nombreArchivo(subF_) : ''}.xlsx`);
}

// ── Ajustes (catálogos) ───────────────────────────
function pintarAjustes() {
  const cont = container_.querySelector('#mno-cont');
  if (!cont) return;
  if (!cfg_) { cont.innerHTML = '<div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div>'; return; }
  const chips = (lista, k) => lista.map(x => `<span class="mn-chip">${esc(x)}<button data-quitar-${k}="${esc(x)}" aria-label="Quitar">${svg(ICO.cerrar, 12)}</button></span>`).join('');
  cont.innerHTML = `
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Subestaciones</div>
      <div class="mn-nota" style="margin-top:-6px">En campo se eligen de esta lista; el encargado se llena solo.</div>
      <div class="flex-col gap-8" style="margin-bottom:10px">
        ${cfg_.subestaciones.map(s => `<div class="mn-persona on">
          <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600;color:#fff">${esc(s.nombre)}</div>
            <div style="font-size:11.5px;color:var(--text-3)">${s.encargado ? 'Encargado/a: ' + esc(s.encargado) : 'Sin encargado'}</div></div>
          <button class="mn-icono" data-editar-sub="${esc(s.id)}" aria-label="Editar">${svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/>', 16)}</button>
          <button class="mn-icono" data-quitar-sub="${esc(s.id)}" aria-label="Quitar">${svg(ICO.basura, 16)}</button>
        </div>`).join('') || '<div class="mn-nota">Todavía no hay subestaciones.</div>'}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:8px">
        <input class="form-input" id="mna-sub" placeholder="Subestación"/>
        <input class="form-input" id="mna-enc" placeholder="Encargado/a" list="mna-personal"/>
        <button class="btn-action mn" id="mna-sub-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      <datalist id="mna-personal">${cfg_.personal.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    </div>
    <div class="ds-card" style="margin-bottom:14px">
      <div class="mn-sec" style="margin-top:0">Personal de las cuadrillas</div>
      <div class="mn-nota" style="margin-top:-6px">Aparecen en la jornada para marcar quién vino y que firme.</div>
      <div class="mn-chips">${chips(cfg_.personal, 'per') || '<span class="mn-nota">Nadie todavía.</span>'}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="mna-per" placeholder="Nombre completo" style="flex:1"/>
        <button class="btn-action mn" id="mna-per-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
    </div>
    <div class="ds-card">
      <div class="mn-sec" style="margin-top:0">Actividades para marcar</div>
      <div class="mn-chips">${chips(cfg_.actividades, 'act')}</div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <input class="form-input" id="mna-act" placeholder="Nueva actividad" style="flex:1"/>
        <button class="btn-action mn" id="mna-act-ok" style="padding:0 14px;width:auto">Agregar</button>
      </div>
      <button class="btn-action outline" id="mna-act-base" style="margin-top:10px;height:38px;font-size:12px">Restaurar la lista base</button>
    </div>`;

  const guardar = (cambios, msg) => guardarConfig(cambios).then(() => msg && toast(msg, 'ok')).catch(err => toast('No se pudo guardar: ' + err.message, 'error'));
  cont.querySelector('#mna-sub-ok').onclick = () => {
    const nombre = cont.querySelector('#mna-sub').value.trim(), encargado = cont.querySelector('#mna-enc').value.trim();
    if (!nombre) return;
    if (cfg_.subestaciones.some(s => s.nombre.toLowerCase() === nombre.toLowerCase())) { toast('Esa subestación ya está', 'warn'); return; }
    const id = Date.now().toString(36);
    guardar({ subestaciones: [...cfg_.subestaciones, { id, nombre, encargado }] }, 'Subestación agregada');
  };
  cont.querySelectorAll('[data-editar-sub]').forEach(b => b.onclick = () => {
    const s = cfg_.subestaciones.find(x => x.id === b.dataset.editarSub);
    if (!s) return;
    const nombre = window.prompt('Nombre de la subestación', s.nombre);
    if (nombre == null) return;
    const encargado = window.prompt('Encargado/a de la subestación', s.encargado);
    if (encargado == null) return;
    guardar({ subestaciones: cfg_.subestaciones.map(x => x.id === s.id ? { ...x, nombre: nombre.trim() || x.nombre, encargado: encargado.trim() } : x) }, 'Guardado');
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
  cont.querySelector('#mna-per-ok').onclick = () => agregarA('personal', '#mna-per', 'Persona agregada');
  cont.querySelector('#mna-act-ok').onclick = () => agregarA('actividades', '#mna-act', 'Actividad agregada');
  cont.querySelectorAll('[data-quitar-per]').forEach(b => b.onclick = () => guardar({ personal: cfg_.personal.filter(x => x !== b.dataset.quitarPer) }));
  cont.querySelectorAll('[data-quitar-act]').forEach(b => b.onclick = () => guardar({ actividades: cfg_.actividades.filter(x => x !== b.dataset.quitarAct) }));
  cont.querySelector('#mna-act-base').onclick = () => {
    if (window.confirm('¿Volver a la lista base de actividades? Se quitan las que agregaste.')) guardar({ actividades: [...ACTIVIDADES_DEFECTO] }, 'Lista restaurada');
  };
  ['#mna-sub', '#mna-per', '#mna-act'].forEach(sel => cont.querySelector(sel).addEventListener('keydown', e => {
    if (e.key === 'Enter') cont.querySelector(sel === '#mna-sub' ? '#mna-sub-ok' : sel + '-ok').click();
  }));
}
