/**
 * js/views/factibilidades.js
 * Área Factibilidades: verificación de factibilidad de conexión.
 *
 * A diferencia de Cambios y AMI, cada técnico trabaja SOLO (sin pareja) y lo
 * central es el tiempo: el semáforo de días hábiles dirige qué se atiende
 * primero. El mapa (factibilidades_mapa.js) sirve para llegar al sitio.
 *
 * Exporta: init(container, session), cleanup(), initHomeTecnico(container, session)
 *
 * Roles:
 *   admin / asistente -> Panel, todas las órdenes, cerradas (revisión) y mapa
 *   tecnico           -> sus órdenes abiertas y su historial de cerradas
 */

import { db } from '../firebase.js';
import { tecnicosActivos } from '../vivo.js';
import { suscribirAbiertas, suscribirConfig, suscribirCerradas, guardarConfig, META_DEFECTO, AREA, COL_ORDENES, aplicarModoAtrasadas, textoModoAtrasadas, RADIO_CERCANAS_DEFECTO } from '../factibilidades_comun.js';
import { semaforoOrden, SEMAFORO, aFecha, claveDia, diasHabiles, vencimiento, textoVence, cuandoProximoHabil, proximoHabil } from '../dias_habiles.js';
import { toast, escapeHtml } from '../ui.js';
import { abrirResultado, abrirReasignar, puedeActuar, cerrarHojas, corregirUbicacion } from './factibilidades_acciones.js';
import { abrirImportar, abrirAsignarCodigos } from './factibilidades_importar.js';
import { porRevisar, renderCerradasOficina, renderHistorialTecnico, filtrarCerradas, cerrarHojasCerradas } from './factibilidades_cerradas.js';
import { cargarXLSX } from '../libs.js';

const ICO = {
  subir:  '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  lista:  '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  mapa:   '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>',
  buscar: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  cal:    '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  chev:   '<polyline points="9 18 15 12 9 6"/>',
  check:  '<path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  nav:    '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  alerta: '<path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  meta:   '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  dots:   '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  bajar:  '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  usuario:'<path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  marcar: '<polyline points="20 6 9 17 4 12"/>',
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  basura: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',
};
const svg = (d, n = 16, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}" ${extra}>${d}</svg>`;
const esc = v => escapeHtml(v == null ? '' : String(v));

let container_, session_, esAdmin_, activeTab_;
let ordenes_ = [], cargado_ = false, error_ = null;
let todas_ = [], foco_ = null;   // técnico: todas sus abiertas y el modo atrasadas (ordenes_ = lo que ve)
let off_ = null, offCfg_ = null, mapaMod_ = null;   // mapaMod_: mapa abierto como pestaña (oficina)
let cfg_ = { festivos: [], festivosSet: new Set(), meta: META_DEFECTO, modoAtrasadas: {}, radioCercanas: RADIO_CERCANAS_DEFECTO };
let filtroSem_ = 'todas', busq_ = '', limite_ = 40;
let filtroPedido_ = null;          // el inicio del técnico pide abrir la lista ya filtrada
let tecPedido_ = null;             // y, desde el aviso de vencimientos, de un técnico

/** Abrir Factibilidades directo en la lista con ese filtro (lo usa el aviso de vencimientos). */
export function pedirLista(filtro, tec = null) { filtroPedido_ = filtro; tecPedido_ = tec; }
let cerradas_ = [], offCerr_ = null, tecnicos_ = [];   // oficina: cerradas desde el mes pasado y técnicos del área
let tecF_ = 'todos', modoSel_ = false, selec_ = new Set();
let diaSel_ = null;   // técnico (rediseño C): día elegido en la tira "Hoy / Lun / Mar…"   // oficina: filtro por técnico y selección para reasignar

// Días hábiles y color de cada orden (una sola función compartida)
const sem = o => semaforoOrden(o, cfg_.festivosSet);
// Vencimiento: 'vencida' | 'hoy' | 'manana' | null (plazo de 5 días hábiles)
const venc = o => vencimiento(o, cfg_.festivosSet);
// Lo que más urge, en este orden: vence hoy, vence mañana, vencidas
const VENCE = {
  hoy:     { t: 'Vencen hoy',    uno: 'Vence hoy',    pill: 'naranja', color: '#fb923c', sub: 'Último día del plazo: atenderlas hoy' },
  manana:  { t: 'Vencen mañana', uno: 'Vence mañana', pill: 'warn',    color: '#fbbf24', sub: 'Vencen el próximo día hábil' },
  vencida: { t: 'Vencidas',      uno: 'Vencida',      pill: 'crit',    color: '#ef4444', sub: 'Pasaron los 5 días hábiles' },
};
// "Vencen mañana", o "Vencen el lunes" si mañana no es día hábil
const tituloVence = (k, uno = false, fest = cfg_.festivosSet) => k === 'manana'
  ? `${uno ? 'Vence' : 'Vencen'} ${cuandoProximoHabil(fest)}` : (uno ? VENCE[k].uno : VENCE[k].t);
const pillVence = o => { const v = venc(o); return v.estado ? `<span class="cm-pill ${VENCE[v.estado].pill}" style="font-weight:700">${esc(textoVence(v, cfg_.festivosSet))}</span>` : ''; };
const textoDias = n => n == null ? 'Sin fecha' : `${n} día${n !== 1 ? 's' : ''} hábil${n !== 1 ? 'es' : ''}`;
const fmtFecha = v => { const d = aFecha(v); return d ? d.toLocaleDateString('es-SV', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'; };
// Más días primero (rojas arriba); las que no traen fecha, al final
const porDias = (a, b) => (sem(b).dias ?? -1) - (sem(a).dias ?? -1);

// ── Entry point ───────────────────────────────────
export function init(container, session) {
  cleanup();
  container_ = container;
  session_   = session;
  esAdmin_   = session.role === 'admin' || session.role === 'asistente';
  activeTab_ = esAdmin_ && !filtroPedido_ ? 'panel' : 'ordenes';
  ordenes_ = []; todas_ = []; foco_ = null; cargado_ = false; error_ = null;
  filtroSem_ = filtroPedido_ || 'todas'; filtroPedido_ = null; busq_ = ''; limite_ = 40;
  cerradas_ = []; tecnicos_ = [];
  tecF_ = tecPedido_ || 'todos'; tecPedido_ = null; modoSel_ = false; selec_ = new Set();

  renderShell();
  setTab(activeTab_);
  const repintar = () => { if (container_.isConnected && activeTab_ !== 'mapa') setTab(activeTab_); };
  // Técnico con modo atrasadas: solo ve sus atrasadas y las cercanas a ellas
  const derivar = () => {
    if (esAdmin_) { ordenes_ = todas_; foco_ = null; return; }
    const r = aplicarModoAtrasadas(todas_, cfg_, session_.uid);
    ordenes_ = r.lista; foco_ = r.foco;
  };
  offCfg_ = suscribirConfig(cfg => {
    cfg_ = cfg;
    derivar();
    repintar();
    if (container_.querySelector('#fb-sheet-festivos')?.classList.contains('open')) pintarFestivos();
  });
  off_ = suscribirAbiertas(session, (lista, err) => {
    if (err) { error_ = err; } else { todas_ = lista; derivar(); error_ = null; }
    cargado_ = true;
    repintar();
  });
  if (esAdmin_) {
    // Cerradas desde el mes pasado: cerradas hoy contra la meta, promedio de
    // atención del mes y la pestaña Cerradas (revisión). Desde el mes pasado
    // para que los cierres por revisar de fin de mes no se pierdan el día 1.
    const hoy = new Date();
    offCerr_ = suscribirCerradas(session, new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1), (lista, err) => {
      if (err) { console.warn('[factibilidades] cerradas:', err.message); return; }
      cerradas_ = lista;
      if (activeTab_ === 'panel' || activeTab_ === 'cerradas') repintar();
    });
    refrescarTecnicos().then(() => { if (activeTab_ === 'panel') repintar(); });
  }
}

export function cleanup() {
  if (off_) { try { off_(); } catch {} off_ = null; }
  if (offCfg_) { try { offCfg_(); } catch {} offCfg_ = null; }
  if (offCerr_) { try { offCerr_(); } catch {} offCerr_ = null; }
  cerrarHojas();
  cerrarHojasCerradas();
  cerrarMapa();
}

function cerrarMapa() {
  if (mapaMod_) { try { mapaMod_.cleanup(); } catch {} mapaMod_ = null; }
}

// ── Shell ─────────────────────────────────────────
// Técnicos del área. Se vuelve a pedir al abrir cada hoja de asignación (el
// listener compartido ya está abierto: no cuesta lecturas) para que aparezca
// quien se haya asignado al área con esta pantalla abierta.
async function refrescarTecnicos() {
  try {
    const lista = await tecnicosActivos(db);
    tecnicos_ = lista.filter(u => u.asignacionActual?.area === AREA);
  } catch (err) { console.warn('[factibilidades] técnicos:', err.message); }
  return tecnicos_;
}

function renderShell() {
  const tabs = esAdmin_
    ? [{ id: 'panel', label: 'Panel' }, { id: 'ordenes', label: 'Órdenes' }, { id: 'cerradas', label: 'Cerradas' }, { id: 'mapa', label: 'Mapa' }]
    : [{ id: 'ordenes', label: 'Abiertas' }, { id: 'cerradas', label: 'Cerradas' }];

  container_.innerHTML = `
    <div class="fb-scope" style="max-width:1100px;margin:0 auto">
      <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:16px">
        <div style="flex:1;min-width:0">
          <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Factibilidades</div>
          <div style="font-size:12px;color:var(--text-3);margin-top:4px">Verificación de conexión${esAdmin_ ? '' : ' · ' + esc(session_.displayName)}</div>
        </div>
        ${esAdmin_ ? `<button class="cm-ico-btn" id="fb-menu" title="Acciones">${svg(ICO.dots, 18)}</button>` : ''}
      </div>
      ${tabs.length > 1 ? `
      <div class="area-tabs" style="margin-bottom:14px">
        ${tabs.map(t => `<button class="area-tab fb-tab" data-tab="${t.id}">${t.label}</button>`).join('')}
      </div>` : ''}
      <div id="fb-content"></div>
      ${esAdmin_ ? hoja('fb-sheet-festivos', 'Días festivos', '') + hoja('fb-sheet-meta', 'Meta diaria', '')
        + hoja('fb-sheet-acciones', 'Acciones de Factibilidades', `<div class="flex-col gap-8">
            ${accion('fb-a-importar', ICO.subir, 'Importar Excel', 'Órdenes nuevas; asigna por usuario DELSUR')}
            ${accion('fb-a-codigos', ICO.lista, 'Asignar por usuario DELSUR', 'Todas las de DGUERR, AAPERE… a un técnico')}
            ${accion('fb-a-dia', ICO.bajar, 'Excel del día', 'Cierres y visitas del día que elijas, con resumen por técnico')}
            ${accion('fb-a-excel', ICO.bajar, 'Excel de todas las órdenes', 'Abiertas con su semáforo y cerradas desde una fecha')}
            ${accion('fb-a-meta', ICO.meta, 'Meta diaria', 'Órdenes cerradas por técnico al día')}
            ${accion('fb-a-festivos', ICO.cal, 'Días festivos', 'No cuentan como días hábiles')}
          </div>`)
        + hoja('fb-sheet-excel', 'Excel de todas las órdenes', '') + hoja('fb-sheet-dia', 'Excel del día', '') : ''}
    </div>`;
  container_.querySelectorAll('.fb-tab').forEach(t => { t.onclick = () => setTab(t.dataset.tab, true); });
  container_.querySelectorAll('.sheet-backdrop').forEach(sh => sh.addEventListener('click', e => { if (e.target === sh) sh.classList.remove('open'); }));
  if (!esAdmin_) return;
  const abrirH = id => container_.querySelector('#' + id).classList.add('open');
  const cerrarH = id => container_.querySelector('#' + id).classList.remove('open');
  container_.querySelector('#fb-menu').onclick = () => abrirH('fb-sheet-acciones');
  container_.querySelector('#fb-a-importar').onclick = async () => { cerrarH('fb-sheet-acciones'); abrirImportar(session_, await refrescarTecnicos()); };
  container_.querySelector('#fb-a-codigos').onclick = async () => { cerrarH('fb-sheet-acciones'); abrirAsignarCodigos(session_, await refrescarTecnicos(), ordenes_); };
  container_.querySelector('#fb-a-excel').onclick = () => { cerrarH('fb-sheet-acciones'); abrirExportar(); };
  container_.querySelector('#fb-a-dia').onclick = () => { cerrarH('fb-sheet-acciones'); abrirExcelDia(); };
  container_.querySelector('#fb-a-meta').onclick = () => { cerrarH('fb-sheet-acciones'); abrirMeta(); };
  container_.querySelector('#fb-a-festivos').onclick = () => { cerrarH('fb-sheet-acciones'); abrirFestivos(); };
}

function accion(id, ico, txt, sub) {
  return `<button class="us-accion" id="${id}">${svg(ico, 18)}<span style="flex:1;text-align:left"><span style="display:block">${txt}</span><span class="us-accion-sub">${sub}</span></span></button>`;
}

function hoja(id, titulo, cuerpo) {
  return `
    <div class="sheet-backdrop" id="${id}">
      <div class="sheet" style="max-height:92vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title" id="${id}-title">${titulo}</div>
        <div class="sheet-body" id="${id}-body" style="padding-bottom:16px">${cuerpo}</div>
      </div>
    </div>`;
}

// desdeClic: la persona tocó la pestaña (el historial del técnico se vuelve
// a leer); sin él es un repintado por datos en vivo.
function setTab(tab, desdeClic = false) {
  if (tab !== 'mapa') cerrarMapa();
  activeTab_ = tab;
  container_.querySelectorAll('.fb-tab').forEach(t => {
    const activa = t.dataset.tab === tab;
    t.classList.toggle('active', activa);
    t.classList.toggle('fb', activa);
  });
  const cont = container_.querySelector('#fb-content');
  if (!cont) return;
  if (tab === 'mapa') {
    cont.innerHTML = '';
    import('./factibilidades_mapa.js')
      .then(mod => { if (activeTab_ === 'mapa' && !mapaMod_) { mapaMod_ = mod; mod.init(cont, session_); } })
      .catch(err => {
        console.warn('[factibilidades] Error cargando el mapa:', err.message);
        cont.innerHTML = `<div class="dev-module"><div class="dev-title">No se pudo cargar el mapa</div><p>Intenta de nuevo en un momento.</p></div>`;
      });
    return;
  }
  if (!cargado_) { cont.innerHTML = `<div style="padding:32px 0;text-align:center"><div class="spinner" style="margin:0 auto"></div></div>`; return; }
  if (error_) { cont.innerHTML = `<div class="dev-module"><div class="dev-title">No se pudieron cargar las órdenes</div><p>${esc(error_.message)}</p></div>`; return; }
  if (tab === 'panel') renderPanel(cont);
  else if (tab === 'cerradas') {
    if (esAdmin_) renderCerradasOficina(cont, session_, ctxCerradas());
    else renderHistorialTecnico(cont, session_, ctxCerradas(), desdeClic);
  }
  else renderOrdenes(cont);
}

const ctxCerradas = () => ({ cerradas: cerradas_, tecnicos: tecnicos_, sem, textoDias });

// ── Panel (admin / asistente) ─────────────────────
const esHoy = v => { const d = aFecha(v); return !!d && claveDia(d) === claveDia(new Date()); };
const iniciales = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || '?';
const barra = (n, meta, color) => `<div class="ds-bar" style="height:5px;margin-top:6px"><i style="width:${meta ? Math.min(100, Math.round(n / meta * 100)) : 0}%;background:${color}"></i></div>`;

// Resumen por técnico: pendientes por semáforo (a tiempo / por vencer /
// atrasadas), cerradas hoy y promedio de atención
function resumenTecnicos() {
  const filas = new Map();
  const fila = (uid, nombre) => {
    if (!filas.has(uid)) filas.set(uid, { uid, nombre, pend: 0, rojas: 0, verde: 0, amarillo: 0, rojo: 0, hoy: 0, dias: [], vence: { hoy: 0, manana: 0, vencida: 0 } });
    return filas.get(uid);
  };
  tecnicos_.forEach(u => fila(u.id, u.displayName));
  ordenes_.forEach(o => {
    if (!o.asignadoUid) return;
    const f = fila(o.asignadoUid, o.asignadoNombre || 'Sin nombre');
    f.pend++;
    const c = sem(o).color;
    if (c) f[c]++;
    if (c === 'rojo') f.rojas++;
    const v = venc(o).estado;
    if (v) f.vence[v]++;
  });
  const iniMes = new Date(); iniMes.setDate(1); iniMes.setHours(0, 0, 0, 0);
  cerradas_.forEach(o => {
    if (!o.asignadoUid || !(aFecha(o.fechaHecha) >= iniMes)) return;
    const f = fila(o.asignadoUid, o.asignadoNombre || o.hechaPor || 'Sin nombre');
    if (esHoy(o.fechaHecha)) f.hoy++;
    const d = sem(o).dias;
    if (d != null) f.dias.push(d);
  });
  return [...filas.values()].sort((a, b) => b.rojas - a.rojas || b.pend - a.pend || String(a.nombre).localeCompare(String(b.nombre)));
}

function renderPanel(cont) {
  const sinAsignar = ordenes_.filter(o => !o.asignadoUid);
  // Prioridad: por cada vencimiento, cuántas tiene cada técnico
  const nv = { hoy: 0, manana: 0, vencida: 0 }, porTec = { hoy: new Map(), manana: new Map(), vencida: new Map() };
  ordenes_.forEach(o => {
    const v = venc(o).estado;
    if (!v) return;
    nv[v]++;
    const k = o.asignadoUid || '';
    const m = porTec[v];
    if (!m.has(k)) m.set(k, { uid: k, nombre: o.asignadoNombre || 'Sin asignar', n: 0 });
    m.get(k).n++;
  });
  const prioridad = ['hoy', 'manana', 'vencida'].filter(k => nv[k]).map(k => `
    <div class="cm-fila" style="flex-wrap:wrap;row-gap:8px;cursor:default">
      <div style="flex:1;min-width:0;cursor:pointer" data-ir="${k}">
        <div class="cm-fila-t"><span class="cm-pill ${VENCE[k].pill}" style="margin-right:6px">${nv[k]}</span>${tituloVence(k, nv[k] === 1)}</div>
        <div class="cm-fila-s">${VENCE[k].sub}</div>
      </div>
      <div style="flex-basis:100%;display:flex;flex-wrap:wrap;gap:6px">
        ${[...porTec[k].values()].sort((a, b) => b.n - a.n).map(t => `<button class="filter-chip" data-ir="${k}" data-tecir="${esc(t.uid || 'sin')}" style="margin:0">${esc(t.nombre)} · ${t.n}</button>`).join('')}
      </div>
    </div>`).join('');
  const proximos = cfg_.festivos.filter(f => f >= claveDia(new Date()));
  const meta = cfg_.meta;
  const filas = resumenTecnicos();
  const hoyTotal = cerradas_.filter(o => esHoy(o.fechaHecha)).length;
  const nRevisar = cerradas_.filter(porRevisar).length;
  const prom = arr => arr.length ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : '—';

  cont.innerHTML = `
    <!-- Panel C (rediseño): 4 números + una tarjeta por técnico -->
    <div class="pa-kpis">
      <div class="pa-kpi"><small>Cerradas hoy</small><b>${hoyTotal}${filas.length ? `<span> / ${filas.length * meta}</span>` : ''}</b><div class="pa-kpi-bar"><i style="width:${filas.length ? Math.min(100, Math.round(hoyTotal / (filas.length * meta) * 100)) : 0}%"></i></div></div>
      ${['hoy', 'manana', 'vencida'].map(k => `
        <div class="pa-kpi ${nv[k] && k === 'vencida' ? 'warn' : ''}" data-ir="${k}"><small>${tituloVence(k)}</small><b>${nv[k]}</b><span class="pa-kpi-s">${k === 'vencida' ? `de ${ordenes_.length} pendientes` : VENCE[k].sub}</span></div>`).join('')}
    </div>
    ${prioridad ? `<div class="ds-sec" style="margin-top:0">Prioridad</div><div class="cm-lista" style="margin-bottom:22px">${prioridad}</div>` : ''}

    ${ordenes_.length ? `
    <div class="cm-lista" style="margin-bottom:22px">
      ${sinAsignar.length ? `<div class="cm-fila" data-ir="sin">
        <div class="cm-fila-ic warn">${svg(ICO.alerta, 17)}</div>
        <div style="flex:1;min-width:0"><div class="cm-fila-t">${sinAsignar.length} sin asignar</div><div class="cm-fila-s">No cruzaron con ningún técnico al importar</div></div>
        ${svg(ICO.chev, 16, 'style="color:var(--text-3);flex-shrink:0"')}
      </div>` : ''}
      ${nRevisar ? `<div class="cm-fila" id="fb-ir-revisar">
        <div class="cm-fila-ic warn">${svg(ICO.check, 17)}</div>
        <div style="flex:1;min-width:0"><div class="cm-fila-t">${nRevisar} cierre${nRevisar !== 1 ? 's' : ''} por revisar</div><div class="cm-fila-s">Aprobar, corregir el resultado o devolver al técnico</div></div>
        ${svg(ICO.chev, 16, 'style="color:var(--text-3);flex-shrink:0"')}
      </div>` : ''}
      <div class="cm-fila" id="fb-por-codigo">
        <div class="cm-fila-ic muted">${svg(ICO.lista, 17)}</div>
        <div style="flex:1;min-width:0"><div class="cm-fila-t">Asignar por usuario DELSUR</div><div class="cm-fila-s">Todas las de un usuario (DGUERR…) a un técnico</div></div>
        ${svg(ICO.chev, 16, 'style="color:var(--text-3);flex-shrink:0"')}
      </div>
    </div>` : ''}

    <div class="ds-sec" style="display:flex;align-items:center">Por técnico
      <span style="margin-left:auto;font-size:11px;font-weight:600;color:var(--text-3);text-transform:none;letter-spacing:0">Meta ${meta} al día</span>
    </div>
    ${filas.length ? `
    <div class="pa-parejas">
      ${filas.map(f => { const pc = meta ? Math.min(100, Math.round(f.hoy / meta * 100)) : 0; return `
        <div class="pa-par">
          <div class="pa-par-cab">
            <div class="pa-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="md-trk" cx="50" cy="50" r="42" pathLength="100"/><circle class="md-prg" cx="50" cy="50" r="42" pathLength="100" style="--p:${pc}"/></svg><b>${f.hoy}<small>/${meta}</small></b></div>
            <div style="min-width:0;flex:1">
              <div class="pa-par-t">${esc(f.nombre)}</div>
              <div class="pa-par-s">${f.pend} pendiente${f.pend !== 1 ? 's' : ''} · prom. ${prom(f.dias)} días</div>
              <div class="pa-par-pills">${['vencida', 'hoy', 'manana'].filter(k => f.vence[k]).map(k => `<span class="cm-pill ${VENCE[k].pill} fb-sem" data-tec="${esc(f.uid)}" data-color="${k}" style="cursor:pointer">${f.vence[k]} ${tituloVence(k, f.vence[k] === 1).toLowerCase()}</span>`).join('') || '<span class="cm-pill muted">Nada por vencer</span>'}</div>
            </div>
          </div>
          ${f.pend ? `<div class="ds-bar" style="height:5px;margin:2px 0 12px;display:flex;overflow:hidden">${['verde', 'amarillo', 'rojo'].map(c => f[c] ? `<i style="width:${(f[c] / f.pend * 100).toFixed(1)}%;background:${SEMAFORO[c].color}"></i>` : '').join('')}</div>` : ''}
          <div class="pa-par-acc">
            <button class="cm-btn" data-tec-ver="${esc(f.uid)}">Ver sus órdenes</button>
            <button class="fb-modo ${cfg_.modoAtrasadas[f.uid] ? 'on' : ''}" data-modo="${esc(f.uid)}" title="Que solo vea sus atrasadas y las cercanas a ellas">
              <span class="fb-modo-sw"></span>Solo atrasadas
            </button>
          </div>
        </div>`; }).join('')}
    </div>` : `<div class="ds-card" style="text-align:center;padding:18px;color:var(--text-3);font-size:13px;margin-bottom:22px">No hay técnicos asignados a Factibilidades hoy.</div>`}
    ${ordenes_.length ? '' : `<div class="dev-module" style="margin-bottom:22px"><div class="dev-title">Aún no hay órdenes</div><p>El importador del Excel de DELSUR se habilita cuando llegue el archivo real.</p></div>`}

    <div class="ds-sec">Configuración</div>
    <div class="cm-lista">
      <div class="cm-fila" id="fb-abrir-meta">
        <div class="cm-fila-ic muted">${svg(ICO.meta, 17)}</div>
        <div style="flex:1;min-width:0"><div class="cm-fila-t">Meta diaria por técnico</div><div class="cm-fila-s">${meta} órdenes cerradas al día</div></div>
        ${svg(ICO.chev, 16, 'style="color:var(--text-3);flex-shrink:0"')}
      </div>
      <div class="cm-fila" id="fb-abrir-festivos">
        <div class="cm-fila-ic muted">${svg(ICO.cal, 17)}</div>
        <div style="flex:1;min-width:0"><div class="cm-fila-t">Días festivos</div><div class="cm-fila-s">${proximos.length ? `${proximos.length} próximo${proximos.length !== 1 ? 's' : ''} · no cuentan como días hábiles` : 'Ninguno próximo · no cuentan como días hábiles'}</div></div>
        ${svg(ICO.chev, 16, 'style="color:var(--text-3);flex-shrink:0"')}
      </div>
    </div>`;
  cont.querySelector('#fb-abrir-festivos').onclick = abrirFestivos;
  cont.querySelector('#fb-ir-revisar')?.addEventListener('click', () => { filtrarCerradas('revisar'); setTab('cerradas'); });
  const porCod = cont.querySelector('#fb-por-codigo');
  if (porCod) porCod.onclick = async () => abrirAsignarCodigos(session_, await refrescarTecnicos(), ordenes_);
  cont.querySelector('#fb-abrir-meta').onclick = abrirMeta;
  cont.querySelectorAll('[data-ir]').forEach(el => el.onclick = e => {
    e.stopPropagation();
    if (el.dataset.ir === 'sin') irALista('todas', 'sin');
    else irALista(el.dataset.ir, el.dataset.tecir || 'todos');
  });
  cont.querySelectorAll('[data-tec-ver]').forEach(el => el.onclick = () => irALista('todas', el.dataset.tecVer));
  // Tocar "2 vencen hoy" de un técnico abre su lista ya filtrada
  cont.querySelectorAll('.fb-sem').forEach(el => el.onclick = e => { e.stopPropagation(); irALista(el.dataset.color, el.dataset.tec); });
  cont.querySelectorAll('.fb-modo').forEach(b => b.onclick = e => { e.stopPropagation(); cambiarModoAtrasadas(b.dataset.modo); });
}

// Modo atrasadas por técnico (se guarda en la config del área)
async function cambiarModoAtrasadas(uid) {
  const activar = !cfg_.modoAtrasadas[uid];
  const nombre = (tecnicos_.find(u => u.id === uid) || {}).displayName || ordenes_.find(o => o.asignadoUid === uid)?.asignadoNombre || 'el técnico';
  if (activar && !confirm(`Modo atrasadas para ${nombre}\n\nSolo verá sus órdenes atrasadas y las que estén a menos de ${cfg_.radioCercanas} m de alguna de ellas. Cuando termine las atrasadas verá las por vencer, y luego todo.\n\n¿Activar?`)) return;
  try {
    await guardarConfig({ modoAtrasadas: { [uid]: activar } });
    toast(activar ? `Modo atrasadas activado para ${nombre}` : `${nombre} vuelve a ver todas sus órdenes`, 'ok');
  } catch (err) {
    console.error('[factibilidades] modo atrasadas:', err);
    toast('No se pudo guardar: ' + err.message, 'error');
  }
}

function irALista(filtro, tec = 'todos') {
  filtroSem_ = filtro; tecF_ = tec; busq_ = ''; limite_ = 40;
  setTab('ordenes');
}

// ── Meta diaria (admin / asistente) ───────────────
function abrirMeta() {
  const body = container_.querySelector('#fb-sheet-meta-body');
  body.innerHTML = `
    <div style="font-size:12px;color:var(--text-3);line-height:1.5;margin-bottom:14px">Órdenes cerradas que se esperan de cada técnico al día. Es la misma para todos.</div>
    <div class="form-field">
      <div class="form-label">Meta por técnico</div>
      <input class="form-input" id="fb-meta-val" type="number" inputmode="numeric" min="1" max="99" value="${cfg_.meta}"/>
    </div>
    <div class="form-field">
      <div class="form-label">Modo atrasadas: distancia de las cercanas (metros)</div>
      <input class="form-input" id="fb-radio-val" type="number" inputmode="numeric" min="50" max="3000" step="50" value="${cfg_.radioCercanas}"/>
      <div style="font-size:11.5px;color:var(--text-3);margin-top:6px">Con el modo activo, el técnico ve además las órdenes a esta distancia de una atrasada.</div>
    </div>
    <button class="btn-primary full" id="fb-meta-guardar">Guardar</button>`;
  body.querySelector('#fb-meta-guardar').onclick = async () => {
    const v = parseInt(body.querySelector('#fb-meta-val').value, 10);
    if (!(v >= 1 && v <= 99)) { toast('Escribe una meta entre 1 y 99', 'warn'); return; }
    const radio = parseInt(body.querySelector('#fb-radio-val').value, 10);
    if (!(radio >= 50 && radio <= 3000)) { toast('La distancia debe estar entre 50 y 3000 metros', 'warn'); return; }
    try {
      await guardarConfig({ meta: v, radioCercanas: radio, metaActualizadaPor: session_.displayName, metaActualizadaEn: firebase.firestore.Timestamp.now() });
      container_.querySelector('#fb-sheet-meta').classList.remove('open');
      toast('Meta guardada', 'ok');
    } catch (err) {
      console.error('[factibilidades] meta:', err);
      toast('No se pudo guardar: ' + err.message, 'error');
    }
  };
  container_.querySelector('#fb-sheet-meta').classList.add('open');
}

// ── Exportar a Excel (admin / asistente) ──────────
// Para reportar a DELSUR: abiertas y cerradas desde una fecha, con días
// hábiles, resultado y si la coordenada fue corregida.
function abrirExportar() {
  const hoy = new Date();
  const ini = claveDia(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
  const body = container_.querySelector('#fb-sheet-excel-body');
  body.innerHTML = `
    <div style="font-size:12px;color:var(--text-3);line-height:1.5;margin-bottom:14px">Incluye todas las órdenes abiertas y las cerradas desde la fecha que elijas. Los días hábiles se calculan igual que en la app.</div>
    <div class="form-field">
      <div class="form-label">Cerradas desde</div>
      <input class="form-input" id="fb-exp-desde" type="date" value="${ini}" max="${claveDia(hoy)}"/>
    </div>
    <div class="form-error" id="fb-exp-error"></div>
    <button class="btn-primary full" id="fb-exp-btn"><span id="fb-exp-lbl">Descargar Excel</span></button>`;
  body.querySelector('#fb-exp-btn').onclick = async () => {
    const v = body.querySelector('#fb-exp-desde').value;
    const err = body.querySelector('#fb-exp-error');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { err.textContent = 'Elige la fecha.'; err.style.display = 'block'; return; }
    const btn = body.querySelector('#fb-exp-btn');
    btn.disabled = true;
    body.querySelector('#fb-exp-lbl').innerHTML = '<div class="spinner"></div>';
    try {
      await exportarExcel(aFecha(v));
      container_.querySelector('#fb-sheet-excel').classList.remove('open');
    } catch (e) {
      console.error('[factibilidades] excel:', e);
      err.textContent = 'No se pudo generar: ' + e.message; err.style.display = 'block';
    } finally {
      btn.disabled = false;
      body.querySelector('#fb-exp-lbl').textContent = 'Descargar Excel';
    }
  };
  container_.querySelector('#fb-sheet-excel').classList.add('open');
}

async function exportarExcel(desde) {
  await cargarXLSX();   // se carga al usarlo (js/libs.js); el botón muestra el error
  if (typeof XLSX === 'undefined') throw new Error('falta la librería de Excel (revisa la conexión)');
  // Cerradas desde la fecha: una consulta puntual (no queda escuchando)
  const snap = await db.collection(COL_ORDENES).where('fechaHecha', '>=', firebase.firestore.Timestamp.fromDate(desde)).get();
  const cerradas = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(o => o.estado === 'cerrada');
  const ESTADO = { null: 'Abierta', visita: 'Abierta (sin acceso)', cerrada: 'Cerrada' };
  const RES = { factible: 'Factible', no_factible: 'No factible', sin_acceso: 'Sin acceso' };
  const f = v => { const d = aFecha(v); return d ? d.toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''; };
  const fh = v => { const d = aFecha(v); return d ? d.toLocaleString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
  const num = v => { const n = parseFloat(v); return isFinite(n) ? n : ''; };
  const filas = [...ordenes_, ...cerradas].sort(porDias).map(o => {
    const { dias, color } = sem(o);
    const visitas = Array.isArray(o.visitas) ? o.visitas : [];
    return {
      'Orden': o.numeroOrden || '',
      'Tipo': o.claseActividad || '',
      'Cliente': o.cliente || '',
      'Dirección': o.direccion || '',
      'Técnico': o.asignadoNombre || 'Sin asignar',
      'Reasignada en la app': o.asignacionManual ? 'Sí' : 'No',
      'Fecha liberación': f(o.fechaLiberacion),
      'Días hábiles': dias ?? '',
      'Semáforo': color ? SEMAFORO[color].texto : '',
      'Estado': ESTADO[o.estado ?? null] || o.estado || '',
      'Resultado': RES[o.resultado] || '',
      'Observación': o.observacion || '',
      'Visitas sin acceso': visitas.length || '',
      'Fecha cierre': fh(o.fechaHecha),
      'Cerrada por': o.hechaPor || '',
      'Revisión': o.estado === 'cerrada' ? (o.revision === 'aprobada' ? 'Revisada' : 'Por revisar') : o.revision === 'devuelta' ? 'Devuelta al técnico' : '',
      'Revisada por': o.revision === 'aprobada' ? (o.revisadaPor || '') : '',
      'Motivo devolución': o.revision === 'devuelta' ? (o.motivoDevolucion || '') : '',
      'Coordenada corregida': o.coordCorregida ? 'Sí' : 'No',
      'Corregida por': o.corregidaPor || '',
      'Fecha corrección': fh(o.fechaCorreccion),
      'Latitud': num(o.latitud),
      'Longitud': num(o.longitud),
      'Latitud original': num(o.latOriginal),
      'Longitud original': num(o.lngOriginal),
    };
  });
  const ws = filas.length ? XLSX.utils.json_to_sheet(filas) : XLSX.utils.aoa_to_sheet([['Sin órdenes']]);
  const anchos = { 'Orden': 13, 'Cliente': 28, 'Dirección': 40, 'Técnico': 22, 'Fecha liberación': 14, 'Semáforo': 12, 'Estado': 20, 'Observación': 36, 'Fecha cierre': 18, 'Cerrada por': 20, 'Revisada por': 20, 'Motivo devolución': 36, 'Corregida por': 20, 'Fecha corrección': 18 };
  if (filas.length) ws['!cols'] = Object.keys(filas[0]).map(k => ({ wch: anchos[k] || Math.max(10, k.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Factibilidades');
  XLSX.writeFile(wb, `Factibilidades_${claveDia(new Date())}.xlsx`);
  toast(`Excel descargado · ${filas.length} órdenes`, 'ok');
}

// ── Excel del día (como en AMI) ───────────────────
// Lo que se trabajó un día: cada cierre (factible / no factible) y cada
// visita sin acceso, con la información de la orden, y un resumen por
// técnico contra la meta. Consultas puntuales: las cerradas DESDE ese día
// (así salen también las visitas de órdenes que se cerraron después) y las
// quitadas del mapa desde ese día; las abiertas ya están en memoria.
async function datosDelDia(dia) {
  const ini = aFecha(dia);
  const fin = new Date(ini); fin.setDate(fin.getDate() + 1);
  const desde = firebase.firestore.Timestamp.fromDate(ini);
  // Además de las cerradas, las que se quitaron del mapa desde ese día (al
  // reemplazarlo): sus visitas sin acceso de ese día también cuentan.
  const [snap, snapQ] = await Promise.all([
    db.collection(COL_ORDENES).where('fechaHecha', '>=', desde).get(),
    db.collection(COL_ORDENES).where('quitadaEn', '>=', desde).get(),
  ]);
  const cerradas = [...snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(o => o.estado === 'cerrada'),
                    ...snapQ.docs.map(d => ({ id: d.id, ...d.data() })).filter(o => o.estado === 'quitada')];
  const enDia = v => { const d = aFecha(v); return !!d && d >= ini && d < fin; };
  const todas = new Map([...ordenes_, ...cerradas].map(o => [o.id, o]));
  const eventos = [];
  todas.forEach(o => {
    if (o.estado === 'cerrada' && enDia(o.fechaHecha))
      eventos.push({ o, tipo: o.resultado, ts: o.fechaHecha, tecnico: o.hechaPor || o.asignadoNombre || '', obs: o.observacion || '' });
    (Array.isArray(o.visitas) ? o.visitas : []).forEach(v => {
      if (enDia(v.fecha)) eventos.push({ o, tipo: 'sin_acceso', ts: v.fecha, tecnico: v.tecnico || o.asignadoNombre || '', obs: v.observacion || '' });
    });
  });
  return eventos.sort((a, b) => (aFecha(a.ts) || 0) - (aFecha(b.ts) || 0));
}

const EVENTO_TXT = { factible: 'Factible', no_factible: 'No factible', sin_acceso: 'Sin acceso' };

function resumenDelDia(eventos) {
  const filas = new Map();
  eventos.forEach(e => {
    const k = e.tecnico || 'Sin nombre';
    if (!filas.has(k)) filas.set(k, { 'Técnico': k, 'Cerradas': 0, 'Factibles': 0, 'No factibles': 0, 'Sin acceso (visitas)': 0 });
    const r = filas.get(k);
    if (e.tipo === 'sin_acceso') r['Sin acceso (visitas)']++;
    else { r['Cerradas']++; r[e.tipo === 'factible' ? 'Factibles' : 'No factibles']++; }
  });
  return [...filas.values()].sort((a, b) => b['Cerradas'] - a['Cerradas'] || String(a['Técnico']).localeCompare(String(b['Técnico']), 'es'));
}

function abrirExcelDia() {
  const hoy = claveDia(new Date());
  const body = container_.querySelector('#fb-sheet-dia-body');
  body.innerHTML = `
    <div class="form-field">
      <div class="form-label">Día</div>
      <input class="form-input" id="fb-dia-fecha" type="date" value="${hoy}" max="${hoy}"/>
    </div>
    <div class="ds-card" id="fb-dia-resumen" style="margin-bottom:12px"></div>
    <div class="form-error" id="fb-dia-error"></div>
    <button class="btn-primary full" id="fb-dia-btn"><span id="fb-dia-lbl">Descargar Excel</span></button>`;
  const inp = body.querySelector('#fb-dia-fecha');
  const btn = body.querySelector('#fb-dia-btn');
  const lbl = body.querySelector('#fb-dia-lbl');
  const res = body.querySelector('#fb-dia-resumen');
  let eventos = [], pedido = 0;
  const pintar = async () => {
    const dia = inp.value;
    btn.disabled = true; btn.style.opacity = '.45';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) { res.innerHTML = '<div style="font-size:13px;color:var(--text-3)">Elige el día.</div>'; return; }
    const mio = ++pedido;
    res.innerHTML = '<div style="padding:10px 0;text-align:center"><div class="spinner" style="margin:0 auto"></div></div>';
    try {
      const ev = await datosDelDia(dia);
      if (mio !== pedido) return;   // se cambió de día mientras cargaba
      eventos = ev;
    } catch (e) {
      if (mio !== pedido) return;
      console.error('[factibilidades] excel del día:', e);
      res.innerHTML = `<div style="font-size:13px;color:#f87171">No se pudo leer ese día: ${esc(e.message)}</div>`;
      return;
    }
    const cierres = eventos.filter(e => e.tipo !== 'sin_acceso');
    const n = t => eventos.filter(e => e.tipo === t).length;
    const fila = (k, v, color) => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:5px 0"><span style="color:var(--text-3)">${k}</span><span style="font-weight:600;${color ? 'color:' + color : ''}">${v}</span></div>`;
    const tecs = resumenDelDia(eventos);
    res.innerHTML = fila('Cerradas', cierres.length) + fila('Factibles', n('factible'), '#22c55e') + fila('No factibles', n('no_factible'), '#f87171') + fila('Visitas sin acceso', n('sin_acceso'), '#fbbf24')
      + (tecs.length ? `<div style="height:1px;background:var(--border);margin:6px 0"></div>`
        + tecs.map(t => fila(esc(t['Técnico']), `${t['Cerradas']} / ${cfg_.meta}${t['Sin acceso (visitas)'] ? ` · ${t['Sin acceso (visitas)']} sin acceso` : ''}`, t['Cerradas'] >= cfg_.meta ? '#22c55e' : '')).join('') : '');
    const vacio = !eventos.length;
    btn.disabled = vacio; btn.style.opacity = vacio ? '.45' : '';
    lbl.textContent = vacio ? 'No hay trabajo registrado ese día' : 'Descargar Excel';
  };
  inp.addEventListener('change', pintar);
  btn.onclick = async () => {
    const err = body.querySelector('#fb-dia-error');
    try {
      await cargarXLSX();
      excelDelDia(inp.value, eventos);
      container_.querySelector('#fb-sheet-dia').classList.remove('open');
    } catch (e) {
      console.error('[factibilidades] excel del día:', e);
      err.textContent = 'No se pudo generar: ' + e.message; err.style.display = 'block';
    }
  };
  container_.querySelector('#fb-sheet-dia').classList.add('open');
  pintar();
}

function excelDelDia(dia, eventos) {
  if (typeof XLSX === 'undefined') throw new Error('falta la librería de Excel (revisa la conexión)');
  if (!eventos.length) throw new Error('no hay trabajo registrado ese día');
  const hora = v => { const d = aFecha(v); return d ? d.toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' }) : ''; };
  const f = v => { const d = aFecha(v); return d ? d.toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''; };
  const num = v => { const n = parseFloat(v); return isFinite(n) ? n : ''; };
  const ESTADO = { null: 'Abierta', visita: 'Abierta (sin acceso)', cerrada: 'Cerrada', quitada: 'Quitada del mapa' };
  const trabajo = eventos.map(({ o, tipo, ts, tecnico, obs }) => ({
    'Hora': hora(ts),
    'Resultado': EVENTO_TXT[tipo] || tipo || '',
    'Orden': o.numeroOrden || '',
    'Tipo': o.claseActividad || '',
    'Cliente': o.cliente || '',
    'Dirección': o.direccion || '',
    'Técnico': tecnico,
    'Observación': obs,
    // Días hábiles desde la liberación hasta ese cierre o esa visita
    'Días hábiles': aFecha(o.fechaLiberacion) && aFecha(ts) ? diasHabiles(o.fechaLiberacion, ts, cfg_.festivosSet) : '',
    'Fecha liberación': f(o.fechaLiberacion),
    'Estado actual': ESTADO[o.estado ?? null] || o.estado || '',
    'Revisión': o.estado === 'cerrada' ? (o.revision === 'aprobada' ? 'Revisada' : 'Por revisar') : o.revision === 'devuelta' ? 'Devuelta al técnico' : '',
    'Coordenada corregida': o.coordCorregida ? 'Sí' : 'No',
    'Latitud': num(o.latitud),
    'Longitud': num(o.longitud),
  }));
  const resumen = resumenDelDia(eventos).map(r => ({ ...r, 'Meta': cfg_.meta, 'Cumplimiento': cfg_.meta ? `${Math.round(r['Cerradas'] / cfg_.meta * 100)}%` : '' }));
  const tot = { 'Técnico': 'Total', 'Cerradas': 0, 'Factibles': 0, 'No factibles': 0, 'Sin acceso (visitas)': 0, 'Meta': '', 'Cumplimiento': '' };
  resumen.forEach(r => ['Cerradas', 'Factibles', 'No factibles', 'Sin acceso (visitas)'].forEach(c => { tot[c] += r[c]; }));
  resumen.push(tot);
  const hojaXls = (filas, anchos) => {
    const ws = XLSX.utils.json_to_sheet(filas);
    ws['!cols'] = Object.keys(filas[0]).map(k => ({ wch: anchos[k] || Math.max(10, k.length + 2) }));
    return ws;
  };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hojaXls(trabajo, { 'Hora': 8, 'Orden': 13, 'Cliente': 28, 'Dirección': 40, 'Técnico': 22, 'Observación': 36, 'Fecha liberación': 14, 'Estado actual': 20 }), 'Trabajo del día');
  XLSX.utils.book_append_sheet(wb, hojaXls(resumen, { 'Técnico': 24, 'Sin acceso (visitas)': 20 }), 'Resumen');
  XLSX.writeFile(wb, `Factibilidades_${dia}.xlsx`);
  toast(`Excel del ${dia.split('-').reverse().join('/')} descargado`, 'ok');
}

// ── Festivos (admin / asistente) ──────────────────
// Lista editable: Semana Santa cambia cada año y pueden decretarse asuetos.
function abrirFestivos() {
  pintarFestivos();
  container_.querySelector('#fb-sheet-festivos').classList.add('open');
}

function pintarFestivos() {
  const body = container_.querySelector('#fb-sheet-festivos-body');
  if (!body) return;
  const hoy = claveDia(new Date());
  const proximos = cfg_.festivos.filter(f => f >= hoy);
  const pasados = cfg_.festivos.filter(f => f < hoy).reverse();
  const fila = f => {
    const finDeSemana = [0, 6].includes(aFecha(f).getDay());
    return `
    <div class="cm-fila" style="cursor:default">
      <div style="flex:1;min-width:0">
        <div class="cm-fila-t">${esc(aFecha(f).toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</div>
        ${finDeSemana ? '<div class="cm-fila-s">Cae en fin de semana: no cambia el conteo</div>' : ''}
      </div>
      <button class="cm-ico-btn" data-quitar="${f}" title="Quitar">${svg(ICO.basura, 16)}</button>
    </div>`;
  };
  body.innerHTML = `
    <div style="font-size:12px;color:var(--text-3);line-height:1.5;margin-bottom:14px">Los festivos, sábados y domingos no cuentan en los días hábiles del semáforo. El cambio se ve al instante en todas las pantallas.</div>
    <div style="display:flex;gap:8px;margin-bottom:16px">
      <input class="form-input" id="fb-fest-nuevo" type="date" style="flex:1"/>
      <button class="btn-action marca" id="fb-fest-agregar" style="flex:0 0 auto;width:auto;padding:0 18px">Agregar</button>
    </div>
    <div class="ds-sec">Próximos</div>
    ${proximos.length ? `<div class="cm-lista" style="margin-bottom:16px">${proximos.map(fila).join('')}</div>` : '<div class="ds-card" style="text-align:center;padding:16px;color:var(--text-3);font-size:13px;margin-bottom:16px">No hay festivos próximos.</div>'}
    ${pasados.length ? `<div class="ds-sec">Pasados</div><div class="cm-lista">${pasados.map(fila).join('')}</div>` : ''}`;

  body.querySelector('#fb-fest-agregar').onclick = async () => {
    const v = body.querySelector('#fb-fest-nuevo').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { toast('Elige una fecha', 'warn'); return; }
    if (cfg_.festivosSet.has(v)) { toast('Esa fecha ya está en la lista', 'warn'); return; }
    await guardarFestivos([...cfg_.festivos, v].sort());
  };
  body.querySelectorAll('[data-quitar]').forEach(b => b.onclick = async () => {
    if (!confirm('¿Quitar este festivo? Las órdenes volverán a contar ese día.')) return;
    await guardarFestivos(cfg_.festivos.filter(f => f !== b.dataset.quitar));
  });
}

async function guardarFestivos(lista) {
  try {
    await guardarConfig({ festivos: lista, festivosActualizadoPor: session_.displayName, festivosActualizadoEn: firebase.firestore.Timestamp.now() });
    toast('Festivos guardados', 'ok');
  } catch (err) {
    console.error('[factibilidades] festivos:', err);
    toast('No se pudo guardar: ' + err.message, 'error');
  }
}

// ── Órdenes ───────────────────────────────────────
const FILTROS = [
  { id: 'todas',    t: 'Todas',      f: () => true },
  { id: 'hoy',      t: 'Vencen hoy',    f: o => venc(o).estado === 'hoy' },
  { id: 'manana',   get t() { return tituloVence('manana'); }, f: o => venc(o).estado === 'manana' },
  { id: 'vencida',  t: 'Vencidas',      f: o => venc(o).estado === 'vencida' },
  { id: 'verde',    t: 'A tiempo',      f: o => sem(o).color === 'verde' },
  // Se siguen aceptando (el mapa y avisos viejos piden por color); no salen como botón
  { id: 'rojo',     t: 'Vencidas',      f: o => sem(o).color === 'rojo', oculto: true },
  { id: 'amarillo', t: 'Por vencer',    f: o => sem(o).color === 'amarillo', oculto: true },
  { id: 'visita',   t: 'Sin acceso', f: o => o.estado === 'visita' },
];

// Técnicos para filtrar y reasignar: los activos del área y quien tenga órdenes
function tecnicosConOrdenes() {
  const m = new Map(tecnicos_.map(u => [u.id, u.displayName]));
  ordenes_.forEach(o => { if (o.asignadoUid && !m.has(o.asignadoUid)) m.set(o.asignadoUid, o.asignadoNombre || 'Sin nombre'); });
  return [...m.entries()].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
}
const pasaTec = o => tecF_ === 'todos' || (tecF_ === 'sin' ? !o.asignadoUid : o.asignadoUid === tecF_);

function renderOrdenes(cont) {
  if (!ordenes_.length) {
    cont.innerHTML = `<div class="dev-module"><div class="dev-title">${esAdmin_ ? 'Aún no hay órdenes' : 'No tienes órdenes abiertas'}</div><p>${esAdmin_ ? 'Las órdenes llegan con el Excel de DELSUR.' : 'Cuando te asignen órdenes aparecerán aquí.'}</p></div>`;
    return;
  }
  // El buscador se crea una sola vez y solo se repintan los resultados: si se
  // volvía a crear al escribir (o al llegar un cambio en vivo), el teléfono
  // perdía el teclado que se estaba usando (el numérico volvía al de letras)
  // y escribir rápido se trababa.
  let cuerpo = cont.querySelector('#fb-ord-cuerpo');
  if (!cuerpo || !cont.querySelector('#fb-buscar')) {
    cont.innerHTML = `
      <div id="fb-ord-aviso"></div>
      <div class="buscar-wrap" style="margin-bottom:12px">
        ${svg(ICO.buscar, 14, 'style="color:var(--text-4);flex-shrink:0"')}
        <input class="buscar-input" id="fb-buscar" enterkeyhint="search" placeholder="Buscar orden, cliente o dirección…" autocomplete="off" spellcheck="false" value="${esc(busq_)}"/>
      </div>
      <div id="fb-ord-cuerpo"></div>`;
    const inp = cont.querySelector('#fb-buscar');
    let tm = null;
    inp.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { busq_ = inp.value; limite_ = 40; renderOrdenes(cont); }, 200); };
    cuerpo = cont.querySelector('#fb-ord-cuerpo');
  }
  const inpB = cont.querySelector('#fb-buscar');
  if (inpB.value !== busq_ && document.activeElement !== inpB) inpB.value = busq_;
  cont.querySelector('#fb-ord-aviso').innerHTML = foco_ ? avisoModo() : '';
  const q = busq_.trim().toLowerCase();
  const filtro = FILTROS.find(x => x.id === filtroSem_) || FILTROS[0];
  const base = ordenes_.filter(pasaTec);
  // Técnico (rediseño C "Atiende primero"): la más urgente arriba y una tira con
  // cuántas vencen hoy y los próximos días hábiles; tocar un día filtra la lista.
  const conTira = !esAdmin_ && !q;
  const dias = conTira ? diasTira() : [];
  if (diaSel_ && !dias.some(d => d.clave === diaSel_)) diaSel_ = null;
  const delDia = o => { const v = venc(o); return diaSel_ === 'hoy' ? (v.estado === 'hoy' || v.estado === 'vencida') : !!v.fecha && claveDia(v.fecha) === diaSel_; };
  const mostrar = (q ? ordenes_ : base)
    .filter(o => q ? [o.numeroOrden, o.cliente, o.direccion, o.asignadoNombre].some(v => v && String(v).toLowerCase().includes(q)) : (conTira && diaSel_ ? delDia(o) : filtro.f(o)))
    .sort(porDias);
  const primera = conTira && !diaSel_ ? base.slice().sort(porDias)[0] : null;
  const vis = (primera ? mostrar.filter(o => o !== primera) : mostrar).slice(0, limite_);
  const tecs = esAdmin_ ? tecnicosConOrdenes() : [];
  // Técnico sin filtro (rediseño C): la lista va por secciones según cuándo vence
  const porSecciones = conTira && !diaSel_ && filtroSem_ === 'todas';
  const secciones = porSecciones ? [
    { t: 'Vencidas', f: o => venc(o).estado === 'vencida' },
    { t: 'Vencen hoy', f: o => venc(o).estado === 'hoy' },
    { t: tituloVence('manana'), f: o => venc(o).estado === 'manana' },
    { t: 'Más adelante', f: o => !venc(o).estado },
  ].map(x => ({ t: x.t, arr: vis.filter(x.f) })).filter(x => x.arr.length) : [];
  [...selec_].forEach(id => { if (!ordenes_.some(o => o.id === id)) selec_.delete(id); });   // ya se cerraron

  cuerpo.innerHTML = `
    ${!q && esAdmin_ ? `
    <div class="filter-row" style="margin-bottom:8px">
      ${[{ id: 'todos', nombre: 'Todos los técnicos' }, ...tecs, { id: 'sin', nombre: 'Sin asignar' }].map(t => `<div class="filter-chip ${tecF_ === t.id ? 'active' : ''}" data-tecf="${esc(t.id)}">${esc(t.nombre)}</div>`).join('')}
    </div>` : ''}
    ${primera ? atiendePrimero(primera) : ''}
    ${conTira ? `<div class="fb-tira">${dias.map(d => `<button class="fb-dia ${diaSel_ === d.clave ? 'sel' : ''} ${d.n ? '' : 'cero'}" data-dia="${d.clave}"><small>${d.t}</small><b>${d.n}</b></button>`).join('')}</div>
    ${diaSel_ ? `<div class="ds-sec" style="display:flex;align-items:center">${diaSel_ === 'hoy' ? 'Vencen hoy (y vencidas)' : `Vencen el ${esc(dias.find(d => d.clave === diaSel_)?.largo || '')}`}<button class="us-mini-btn" style="margin-left:auto" data-dia="${diaSel_}">Ver todas</button></div>` : ''}` : ''}
    ${q ? `<div style="font-size:12px;color:var(--text-3);margin:2px 2px 10px">${mostrar.length} resultado${mostrar.length !== 1 ? 's' : ''}</div>` : (conTira && diaSel_) || porSecciones ? '' : `
    <div class="cm-tabs-est">
      ${FILTROS.filter(x => !x.oculto || x.id === filtroSem_).map(x => { const n = base.filter(x.f).length; return `<div class="cm-est ${x.id === filtroSem_ ? 'active' : ''} ${n ? '' : 'vacio'}" data-sem="${x.id}">${x.t}<span>${n}</span></div>`; }).join('')}
    </div>`}
    ${esAdmin_ && mostrar.length ? (modoSel_ ? `
    <div class="ds-card" style="position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;padding:10px 12px;margin-bottom:12px">
      <button class="cm-ico-btn" id="fb-sel-salir" title="Cancelar" style="flex-shrink:0">${svg(ICO.cerrar, 16)}</button>
      <div style="flex:1;min-width:0;font-size:13px;font-weight:600;white-space:nowrap">${selec_.size} selec.</div>
      <button class="cm-btn" id="fb-sel-todas">${mostrar.every(o => selec_.has(o.id)) ? 'Ninguna' : `Todas (${mostrar.length})`}</button>
      <button class="cm-btn marca" id="fb-sel-reasignar" ${selec_.size ? '' : 'disabled style="opacity:.5"'}>Reasignar</button>
    </div>` : `
    <button class="cm-btn" id="fb-sel-entrar" style="width:100%;height:40px;margin-bottom:12px">${svg(ICO.usuario, 14)} Seleccionar para reasignar</button>`) : ''}
    ${porSecciones && vis.length ? secciones.map(x => `<div class="ds-sec" style="margin:16px 2px 8px">${esc(x.t)}</div><div class="crc-grid">${x.arr.map(tarjeta).join('')}</div>`).join('')
      + (mostrar.length > vis.length ? `<button class="cm-btn" id="fb-ver-mas" style="width:100%;height:44px;margin-top:10px">Ver más</button>` : '')
    : vis.length ? `<div class="crc-grid">${vis.map(tarjeta).join('')}</div>
      ${mostrar.length > vis.length ? `<button class="cm-btn" id="fb-ver-mas" style="width:100%;height:44px;margin-top:10px">Ver ${Math.min(40, mostrar.length - vis.length)} más (${mostrar.length - vis.length} restantes)</button>` : ''}`
      : primera && !q ? '' : `<div class="ds-card" style="text-align:center;padding:24px 16px;color:var(--text-3);font-size:13px">${q ? 'Nada coincide.' : `No hay órdenes en "${filtro.t}".`}</div>`}`;

  cont.querySelectorAll('[data-sem]').forEach(c => c.onclick = () => { filtroSem_ = c.dataset.sem; limite_ = 40; renderOrdenes(cont); });
  cont.querySelectorAll('[data-dia]').forEach(c => c.onclick = () => { diaSel_ = diaSel_ === c.dataset.dia ? null : c.dataset.dia; limite_ = 40; renderOrdenes(cont); });
  cont.querySelectorAll('[data-tecf]').forEach(c => c.onclick = () => { tecF_ = c.dataset.tecf; limite_ = 40; renderOrdenes(cont); });
  cont.querySelector('#fb-sel-entrar')?.addEventListener('click', () => { modoSel_ = true; selec_.clear(); renderOrdenes(cont); });
  cont.querySelector('#fb-sel-salir')?.addEventListener('click', () => { modoSel_ = false; selec_.clear(); renderOrdenes(cont); });
  cont.querySelector('#fb-sel-todas')?.addEventListener('click', () => {
    if (mostrar.every(o => selec_.has(o.id))) mostrar.forEach(o => selec_.delete(o.id));
    else mostrar.forEach(o => selec_.add(o.id));
    renderOrdenes(cont);
  });
  cont.querySelector('#fb-sel-reasignar')?.addEventListener('click', () => {
    if (!selec_.size) return;
    refrescarTecnicos().then(tecs => abrirReasignar(ordenes_.filter(o => selec_.has(o.id)), session_, tecs, () => { modoSel_ = false; selec_.clear(); renderOrdenes(cont); }));
  });
  cont.querySelectorAll('[data-sel]').forEach(c => c.onclick = () => {
    const id = c.dataset.sel;
    if (selec_.has(id)) selec_.delete(id); else selec_.add(id);
    renderOrdenes(cont);
  });
  cont.querySelectorAll('[data-reasignar]').forEach(b => b.onclick = () => refrescarTecnicos().then(tecs => abrirReasignar([ordenes_.find(o => o.id === b.dataset.reasignar)], session_, tecs)));
  cont.querySelector('#fb-ver-mas')?.addEventListener('click', () => { limite_ += 40; renderOrdenes(cont); });
  cont.querySelectorAll('[data-resultado]').forEach(b => b.onclick = () => abrirResultado(ordenes_.find(o => o.id === b.dataset.resultado), session_));
  // Sin punto en el mapa: fijar la ubicación con el GPS o escribiendo las coordenadas
  cont.querySelectorAll('[data-ubicar]').forEach(b => b.onclick = () => corregirUbicacion(ordenes_.find(o => o.id === b.dataset.ubicar), session_));
  cont.querySelectorAll('[data-vermapa]').forEach(b => b.onclick = () => verEnMapa(b.dataset.vermapa));
  cont.querySelectorAll('[data-abrir]').forEach(c => c.onclick = e => {
    if (e.target.closest('button')) return;
    const o = ordenes_.find(x => x.id === c.dataset.abrir);
    if (!o) return;
    if (coordOk(o)) verEnMapa(o.id); else if (puedeActuar(o, session_)) abrirResultado(o, session_);
  });
  cont.querySelectorAll('[data-navegar]').forEach(b => b.onclick = () => {
    const o = ordenes_.find(x => x.id === b.dataset.navegar);
    if (o) window.open(`https://www.google.com/maps/dir/?api=1&destination=${o.latitud},${o.longitud}`, '_blank');
  });
}

// Hoy y los 4 días hábiles que siguen, con cuántas órdenes vencen ese día
function diasTira() {
  const fest = cfg_.festivosSet, base = ordenes_;
  const vs = base.map(o => venc(o));
  const out = [{ clave: 'hoy', t: 'Hoy', largo: 'hoy', n: vs.filter(v => v.estado === 'hoy' || v.estado === 'vencida').length }];
  let d = new Date();
  const CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const LARGO = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  for (let i = 0; i < 4; i++) {
    d = proximoHabil(d, fest);
    if (!d) break;
    const k = claveDia(d);
    out.push({ clave: k, t: CORTO[d.getDay()], largo: `${LARGO[d.getDay()]} ${d.getDate()}`, n: vs.filter(v => v.fecha && claveDia(v.fecha) === k && v.estado !== 'vencida' && v.estado !== 'hoy').length });
  }
  return out;
}

// La más urgente, grande arriba, con Navegar y Poner resultado
function atiendePrimero(o) {
  const v = venc(o), s = sem(o);
  const pill = v.estado ? `<span class="cm-pill ${VENCE[v.estado].pill}">${esc(textoVence(v, cfg_.festivosSet))}</span>` : `<span class="cm-pill muted">${textoDias(s.dias)}</span>`;
  return `<div class="fb-primero">
    <div class="fb-primero-cab"><span>Atiende primero</span>${pill}</div>
    <div class="fb-primero-cli">${esc(o.cliente || o.numeroOrden || '—')}</div>
    <div class="fb-primero-dir">${[o.numeroOrden, o.direccion].filter(Boolean).map(esc).join(' · ')}</div>
    <div class="fb-primero-acc">
      ${coordOk(o) ? `<button class="cm-btn" data-navegar="${o.id}">${svg(ICO.nav, 16)} Navegar</button>` : puedeActuar(o, session_) ? `<button class="cm-btn" data-ubicar="${o.id}">${svg(ICO.mapa, 16)} Ubicar</button>` : ''}
      ${puedeActuar(o, session_) ? `<button class="cm-btn marca" data-resultado="${o.id}">Poner resultado</button>` : ''}
    </div>
  </div>`;
}

// Abre la orden en el mapa (el técnico tiene su pestaña Mapa; la oficina, la del área)
async function verEnMapa(id) {
  try {
    const m = await import('./factibilidades_mapa.js');
    m.pedirAbrir(id);
    if (esAdmin_) setTab('mapa'); else window.__router.navigateTo('factibilidades_mapa');
  } catch (err) { console.warn('[factibilidades] mapa:', err.message); }
}

// Técnico (rediseño C): tarjeta simple; tocarla abre la orden en el mapa
// (allí están Navegar y Poner resultado). Sin coordenadas, abre el resultado.
function tarjetaTec(o) {
  const { dias } = sem(o);
  const v = venc(o);
  return `
    <div class="cm-ord fb-tj" data-abrir="${o.id}">
      <div style="display:flex;align-items:flex-start;gap:10px">
        <div style="flex:1;min-width:0">
          <div class="cm-wo" style="font-size:15px">${esc(o.cliente || o.numeroOrden || '—')}</div>
          <div class="cm-cli" style="font-weight:400;color:var(--text-3)">${[o.numeroOrden, o.direccion].filter(Boolean).map(esc).join(' · ')}</div>
        </div>
        ${!coordOk(o) && puedeActuar(o, session_) ? `<button class="cm-btn" data-ubicar="${o.id}" style="flex-shrink:0;height:34px">${svg(ICO.mapa, 14)} Ubicar</button>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px">
        ${v.estado ? pillVence(o) : `<span class="cm-pill muted">${textoDias(dias)}</span>`}
        ${o.estado === 'visita' ? '<span class="cm-pill muted">Sin acceso</span>' : ''}
        ${o.revision === 'devuelta' ? '<span class="cm-pill crit">Devuelta</span>' : ''}
        ${foco_?.cercanasIds.has(o.id) ? '<span class="cm-pill violet">Cercana</span>' : ''}
      </div>
      ${o.revision === 'devuelta' && o.motivoDevolucion ? `<div class="cm-meta">Devuelta por ${esc(o.devueltaPor || 'la oficina')}: ${esc(o.motivoDevolucion)}</div>` : ''}
    </div>`;
}

function tarjeta(o) {
  if (!esAdmin_) return tarjetaTec(o);
  const { dias, color } = sem(o);
  const s = color ? SEMAFORO[color] : null;
  const sel = modoSel_ && esAdmin_;
  const marcada = sel && selec_.has(o.id);
  return `
    <div class="cm-ord" ${sel ? `data-sel="${o.id}"` : ''} style="cursor:${sel ? 'pointer' : 'default'}${s ? `;box-shadow:inset 3px 0 0 ${s.color}, var(--sh-card)` : ''}${marcada ? ';outline:2px solid var(--fb-light);outline-offset:-2px' : ''}">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        ${sel ? `<span style="width:20px;height:20px;border-radius:6px;flex-shrink:0;display:flex;align-items:center;justify-content:center;border:1.5px solid ${marcada ? 'var(--fb-light)' : 'var(--border-md)'};background:${marcada ? 'var(--fb-light)' : 'transparent'};color:#fff">${marcada ? svg(ICO.marcar, 13) : ''}</span>` : ''}
        <span class="cm-wo">${esc(o.numeroOrden || '—')}</span>
        <span class="cm-pill ${s ? s.pill : 'muted'}">${textoDias(dias)}</span>
        ${pillVence(o)}
        ${o.estado === 'visita' ? '<span class="cm-pill muted">Sin acceso</span>' : ''}
        ${o.revision === 'devuelta' ? '<span class="cm-pill crit">Devuelta</span>' : ''}
        ${foco_?.cercanasIds.has(o.id) ? '<span class="cm-pill violet">Cercana</span>' : ''}
      </div>
      ${o.revision === 'devuelta' && o.motivoDevolucion ? `<div class="cm-meta" style="color:#fca5a5">Devuelta por ${esc(o.devueltaPor || 'la oficina')}: ${esc(o.motivoDevolucion)}</div>` : ''}
      ${o.cliente ? `<div class="cm-cli">${esc(o.cliente)}</div>` : ''}
      ${o.direccion ? `<div class="cm-meta">${esc(o.direccion)}</div>` : ''}
      <div class="cm-meta">${o.claseActividad ? esc(o.claseActividad) + ' · ' : ''}Liberada ${fmtFecha(o.fechaLiberacion)}</div>
      ${esAdmin_ ? `<div class="cm-meta">${o.asignadoNombre ? esc(o.asignadoNombre) : '<span style="color:#fbbf24">Sin asignar</span>'}${o.asignacionManual ? ' · reasignada' : ''}</div>` : ''}
      ${sel ? '' : `<div class="cm-ord-acc">
        ${puedeActuar(o, session_) ? `<button class="cm-btn marca" data-resultado="${o.id}" style="flex:1">${svg(ICO.check, 14)} Resultado</button>` : ''}
        ${esAdmin_ ? `<button class="cm-btn marca" data-reasignar="${o.id}" style="flex:1">${svg(ICO.usuario, 14)} Reasignar</button>` : ''}
        ${coordOk(o) ? `<button class="cm-btn" data-vermapa="${o.id}">${svg(ICO.mapa, 14)} Mapa</button>
        <button class="cm-btn" data-navegar="${o.id}">${svg(ICO.nav, 14)} Navegar</button>`
          : puedeActuar(o, session_) ? `<button class="cm-btn" data-ubicar="${o.id}">${svg(ICO.mapa, 14)} Ubicar</button>` : '<span class="cm-meta" style="margin:0">Sin coordenadas</span>'}
      </div>`}
    </div>`;
}

const coordOk = o => isFinite(parseFloat(o.latitud)) && isFinite(parseFloat(o.longitud));

// Aviso del modo atrasadas para el técnico (lista e inicio)
function avisoModo(foco = foco_) {
  return `<div class="fb-aviso-modo">${svg(ICO.alerta, 16)}<span>${esc(textoModoAtrasadas(foco))}</span></div>`;
}

// ── Inicio del técnico (lo abre home.js) ──────────
// Meta del día (cerradas hoy contra la meta) y, destacadas, las rojas y
// amarillas: es lo que debe atacar primero. Devuelve la limpieza.
export function initHomeTecnico(container, session) {
  let abiertas = null, cerradasHoy = null, cfg = { festivos: [], festivosSet: new Set(), meta: META_DEFECTO };

  container.innerHTML = `
    <div class="ds-view anim-up">
      <div id="home-despachos-slot"></div>
      <!-- Mi día (rediseño): medidor de la meta de hoy -->
      <div class="md-hero">
        <div class="md-lbl">Meta de hoy · Factibilidades</div>
        <div class="md-gauge">
          <svg viewBox="0 0 200 112" aria-hidden="true"><path class="md-trk" d="M16 102 A84 84 0 0 1 184 102" pathLength="100"/><path class="md-prg" id="fbh-gauge" d="M16 102 A84 84 0 0 1 184 102" pathLength="100" style="--p:0"/></svg>
          <div class="md-num" id="fbh-frac">—</div>
        </div>
        <div class="md-sub" id="fbh-sub">Cargando…</div>
      </div>

      <!-- Diseño Mi día: sin cuadros de vencimiento (lo urgente sale en el aviso de prioridad) -->
      <div class="pa-kpis igual" style="display:none">
        ${['hoy', 'manana', 'vencida'].map(k => `<div class="pa-kpi" data-ir="${k}"><small id="fbh-v-${k}-t">${tituloVence(k, false, new Set())}</small><b id="fbh-v-${k}">—</b></div>`).join('')}
      </div>
      <div id="fbh-prioridad"></div>
      <div style="font-size:12px;color:var(--text-3);margin:0 4px 6px" id="fbh-aviso"></div>

      <div class="md-sec">Tu día</div>
      <div class="md-tl-caja ds-card"><div id="md-tl-pre"><div id="md-tl-rv"></div><div id="md-tl-mat"></div></div><div class="md-tl" id="fbh-hoy"><div class="md-tl-vacio">Cargando…</div></div></div>
    </div>`;

  container.querySelectorAll('[data-ir]').forEach(el => el.onclick = () => {
    filtroPedido_ = el.dataset.ir;
    window.__router.navigateTo('factibilidades');
  });

  const pintar = () => {
    if (!container.isConnected) return;
    const meta = cfg.meta;
    const q = id => container.querySelector(id);
    if (cerradasHoy) {
      const n = cerradasHoy.length;
      const pc = Math.min(100, Math.round(n / meta * 100));
      q('#fbh-frac').innerHTML = `${n}<small> / ${meta}</small>`;
      q('#fbh-gauge').style.setProperty('--p', pc);
      q('#fbh-sub').textContent = n >= meta ? 'Meta alcanzada' : `Vas al ${pc}% · faltan ${meta - n} para la meta`;
      // "Tu día" (rediseño Mi día): lo cerrado hoy, por hora, y lo que falta
      const res = { factible: ['ok', 'Factible'], no_factible: ['crit', 'No factible'] };
      const hc = d => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
      const chk = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><polyline points="20 6 9 17 4 12"/></svg>';
      const orden = cerradasHoy.slice().sort((a, b) => (aFecha(a.fechaHecha) || 0) - (aFecha(b.fechaHecha) || 0)).slice(-6);
      const items = orden.map(o => {
        const r = res[o.resultado] || ['muted', o.resultado || 'Cerrada'];
        const d = aFecha(o.fechaHecha);
        return { h: d ? hc(d) : '', c: o.resultado === 'no_factible' ? 'ne' : 'ok', i: chk,
          t: `Orden ${esc(o.numeroOrden || '—')} <span class="cm-pill ${r[0]}" style="vertical-align:2px;margin-left:4px">${r[1]}</span>`, s: esc(o.direccion || '') };
      });
      const abiertasN = abiertas ? abiertas.length : null;
      items.push({ h: 'Ahora', c: 'ne', i: svg(ICO.mapa, 15),
        t: abiertasN == null ? 'Cargando…' : abiertasN ? `${abiertasN} ${abiertasN === 1 ? 'abierta' : 'abiertas'}` : 'Sin órdenes abiertas',
        s: n ? (abiertasN ? 'Sigue con tu ruta' : 'Terminaste lo asignado') : 'Todavía no cierras órdenes hoy',
        x: abiertasN ? '<button class="md-seguir" id="fbh-mapa">Seguir con la ruta</button>' : '' });
      q('#fbh-hoy').innerHTML = items.map((it, k) => `<div class="md-tl-it">
          <div class="md-tl-h">${it.h}</div>
          <div class="md-tl-eje"><span class="md-tl-ic ${it.c}">${it.i}</span>${k < items.length - 1 ? '<i></i>' : ''}</div>
          <div class="md-tl-tx"><b>${it.t}</b><span>${it.s}</span>${it.x || ''}</div>
        </div>`).join('');
      const bm = q('#fbh-mapa');
      if (bm) bm.onclick = () => window.__router.navigateTo('factibilidades_mapa');
    }
    if (abiertas) {
      // Con modo atrasadas solo cuenta lo que tiene a la vista
      const { lista, foco } = aplicarModoAtrasadas(abiertas, cfg, session.uid);
      const c = { hoy: 0, manana: 0, vencida: 0 };
      lista.forEach(o => { const k = vencimiento(o, cfg.festivosSet).estado; if (k) c[k]++; });
      q('#fbh-v-manana-t').textContent = tituloVence('manana', false, cfg.festivosSet);
      ['hoy', 'manana', 'vencida'].forEach(k => {
        const el = q('#fbh-v-' + k);
        el.textContent = c[k];
        el.closest('.pa-kpi')?.classList.toggle('warn', !!c[k] && k !== 'manana');
      });
      // Aviso de prioridad: lo que vence hoy primero
      const partes = [
        c.hoy && `<span class="cm-pill ${VENCE.hoy.pill}">${c.hoy} ${c.hoy === 1 ? 'vence' : 'vencen'} hoy</span>`,
        c.manana && `<span class="cm-pill ${VENCE.manana.pill}">${c.manana} ${tituloVence('manana', c.manana === 1, cfg.festivosSet).toLowerCase()}</span>`,
        c.vencida && `<span class="cm-pill ${VENCE.vencida.pill}">${c.vencida} ${c.vencida === 1 ? 'ya está vencida' : 'ya están vencidas'}</span>`,
      ].filter(Boolean);
      q('#fbh-prioridad').innerHTML = partes.length ? `
        <div class="ds-card" data-ir="${c.hoy ? 'hoy' : c.vencida ? 'vencida' : 'manana'}" style="cursor:pointer;display:flex;gap:10px;align-items:flex-start;padding:12px 14px;margin-bottom:10px">
          <div style="color:var(--tema-acento);flex-shrink:0;margin-top:1px">${svg(ICO.alerta, 18)}</div>
          <div style="font-size:13px;line-height:1.5;color:var(--text-2)"><div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px">${partes.join('')}</div><span style="color:var(--text-3)">${c.hoy ? 'Atiende primero las que vencen hoy.' : c.vencida ? 'Atiende las vencidas cuanto antes.' : `Planifícalas para ${cuandoProximoHabil(cfg.festivosSet)}.`} Toca para verlas.</span></div>
        </div>` : '';
      q('#fbh-prioridad').querySelectorAll('[data-ir]').forEach(el => el.onclick = () => { filtroPedido_ = el.dataset.ir; window.__router.navigateTo('factibilidades'); });
      if (foco) q('#fbh-aviso').innerHTML = avisoModo(foco);
      else q('#fbh-aviso').textContent = '';
    }
  };

  const offs = [
    suscribirConfig(x => { cfg = x; pintar(); }),
    suscribirAbiertas(session, lista => { if (lista) { abiertas = lista; pintar(); } }),
    suscribirCerradas(session, new Date(), lista => { if (lista) { cerradasHoy = lista.filter(o => esHoy(o.fechaHecha)); pintar(); } }),
  ];
  return () => offs.forEach(off => { try { off(); } catch {} });
}
