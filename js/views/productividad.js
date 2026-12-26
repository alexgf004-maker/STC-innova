/**
 * js/views/productividad.js
 * Productividad (solo oficina): lo realizado por pareja o técnico contra la
 * meta diaria de su área, por día, semana o mes.
 *
 * Cuenta igual que cada área (js/metas.js), para que los números coincidan con
 * los que ya se ven en cada pantalla:
 *   - Cambios: órdenes realizadas o aprobadas (fechaHecha), por pareja; o por
 *     técnico con parejaDelDia (cada integrante suma la orden).
 *   - Caracterización: instalaciones logradas (fechaHecha) y retiros
 *     trabajados (fechaHecho), por pareja; dos metas.
 *   - Factibilidades: cerradas (fechaHecha), por técnico.
 *
 * La meta de un periodo es la meta diaria por cada día TRABAJADO (con al menos
 * una realizada): una pareja de vacaciones no baja el cumplimiento. Hoy, en la
 * vista del día, también salen las parejas asignadas que aún no tienen nada.
 *
 * Metas: Cambios y Caracterización en metas_config/general (js/metas.js);
 * Factibilidades en factibilidades_config/general.meta (la de su módulo).
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { metas, cargarMetas, guardarMetas, instalacionLograda, retiroHecho, cambioRealizado } from '../metas.js';
import { COL_ORDENES as COL_FACT, COL_CONFIG as COL_FACT_CFG, META_DEFECTO as META_FACT_DEFECTO, guardarConfig as guardarConfigFact } from '../factibilidades_comun.js';
import { claveDia, aFecha } from '../dias_habiles.js';
import { xlsxListo } from '../libs.js';
import { tecnicosActivos } from '../vivo.js';
import { DESTINO_CONSULTA } from '../transformadores.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const num = n => Number(n || 0).toLocaleString('es-SV');
const pctTxt = p => `${Math.round(p * 100)}%`;

const AREAS = {
  cambios: { nombre: 'Cambios', largo: 'Cambios de medidores', clase: 'cm', color: '#2dd4bf', area: 'CAMBIOS', que: 'realizadas' },
  caract:  { nombre: 'Caracterización', largo: 'Caracterización', clase: 'cr', color: '#f87171', area: 'Caracterizacion', que: 'instalaciones' },
  fact:    { nombre: 'Factibilidades', largo: 'Factibilidades', clase: 'fb', color: '#f472b6', area: 'Factibilidades', que: 'cerradas' },
};
const PERIODOS = { dia: 'Día', semana: 'Semana', mes: 'Mes' };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DIA_CORTO = ['do', 'lu', 'ma', 'mi', 'ju', 'vi', 'sá'];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

const ICO = {
  meta:  '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  izq:   '<polyline points="15 18 9 12 15 6"/>',
  der:   '<polyline points="9 18 15 12 9 6"/>',
  bajar: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  cerrar:'<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
};
const svg = (p, s = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${s}" height="${s}">${p}</svg>`;

let container_ = null, session_ = null;
let area_ = 'cambios', periodo_ = 'semana', ref_ = new Date(), modo_ = 'pareja', medida_ = 'inst';
let metaFact_ = META_FACT_DEFECTO;
let datos_ = null, pedido_ = 0, offResize_ = null;
const cache_ = new Map();

// ── Fechas ────────────────────────────────────────
const inicioDia = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const sumarDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function rangoDe(periodo, ref) {
  const r = inicioDia(ref);
  if (periodo === 'dia') return { ini: r, fin: sumarDias(r, 1) };
  if (periodo === 'semana') { const ini = sumarDias(r, -((r.getDay() + 6) % 7)); return { ini, fin: sumarDias(ini, 7) }; }
  return { ini: new Date(r.getFullYear(), r.getMonth(), 1), fin: new Date(r.getFullYear(), r.getMonth() + 1, 1) };
}

function refMovida(dir) {
  const r = inicioDia(ref_);
  if (periodo_ === 'dia') return sumarDias(r, dir);
  if (periodo_ === 'semana') return sumarDias(r, 7 * dir);
  return new Date(r.getFullYear(), r.getMonth() + dir, 1);
}

function etiquetaPeriodo() {
  const { ini, fin } = rangoDe(periodo_, ref_);
  const hoy = inicioDia(new Date());
  if (periodo_ === 'dia') return `${cap(DIAS[ini.getDay()])} ${ini.getDate()} de ${MESES[ini.getMonth()]}${+ini === +hoy ? ' · hoy' : ''}`;
  if (periodo_ === 'semana') {
    const f = sumarDias(fin, -1);
    const mismo = ini.getMonth() === f.getMonth();
    const actual = hoy >= ini && hoy < fin ? ' · esta semana' : '';
    return mismo ? `${ini.getDate()} al ${f.getDate()} de ${MESES[f.getMonth()]}${actual}`
                 : `${ini.getDate()} de ${MESES[ini.getMonth()]} al ${f.getDate()} de ${MESES[f.getMonth()]}${actual}`;
  }
  return `${cap(MESES[ini.getMonth()])} ${ini.getFullYear()}`;
}

// Días del periodo hasta hoy (los que ya pasaron o están corriendo)
function diasDelPeriodo() {
  const { ini, fin } = rangoDe(periodo_, ref_);
  const tope = Math.min(+fin, +sumarDias(inicioDia(new Date()), 1));
  const lista = [];
  for (let d = new Date(ini); +d < tope; d = sumarDias(d, 1)) lista.push(new Date(d));
  return lista;
}

// ── Datos ─────────────────────────────────────────
const personasDe = o => (Array.isArray(o.parejaDelDia) && o.parejaDelDia.length ? o.parejaDelDia : [o.hechaPor]).map(x => String(x || '').trim()).filter(Boolean);

async function traer(area, ini, fin) {
  const TS = firebase.firestore.Timestamp;
  const desde = TS.fromDate(ini), hasta = TS.fromDate(fin);
  const rango = (col, campo) => db.collection(col).where(campo, '>=', desde).where(campo, '<', hasta).get()
    .then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  if (area === 'cambios') {
    return (await rango('cambios_ordenes', 'fechaHecha')).filter(cambioRealizado)
      .map(o => ({ dia: claveDia(o.fechaHecha), unidad: String(o.pareja || 'Sin pareja'), personas: personasDe(o), tipo: 'n' }));
  }
  if (area === 'caract') {
    const [ords, rets] = await Promise.all([rango('caracterizacion_ordenes', 'fechaHecha'), rango('caracterizacion_retiros', 'fechaHecho')]);
    return [
      ...ords.filter(instalacionLograda).map(o => ({ dia: claveDia(o.fechaHecha), unidad: String(o.pareja || 'Sin pareja'), personas: [String(o.hechaPor || '').trim()].filter(Boolean), tipo: 'inst' })),
      ...rets.filter(retiroHecho).map(r => ({ dia: claveDia(r.fechaHecho), unidad: String(r.pareja || 'Sin pareja'), personas: [String(r.hechoPor || '').trim()].filter(Boolean), tipo: 'ret' })),
    ];
  }
  return (await rango(COL_FACT, 'fechaHecha')).filter(o => o.estado === 'cerrada').map(o => {
    const quien = String(o.hechaPor || o.asignadoNombre || 'Sin nombre').trim();
    return { dia: claveDia(o.fechaHecha), unidad: quien, personas: [quien], tipo: 'n', resultado: o.resultado };
  });
}

// Hoy: las parejas (o técnicos) asignadas al área, para que salgan aunque lleven 0
async function asignadosHoy(area) {
  const a = AREAS[area];
  const set = new Set();
  (await tecnicosActivos(db)).forEach(u => {
    if (u.asignacionActual?.area !== a.area) return;
    if (area === 'fact') { if (u.displayName) set.add(String(u.displayName).trim()); return; }
    const dest = String(u.asignacionActual?.destino || '').trim();
    if (dest && dest !== DESTINO_CONSULTA) set.add(dest);
  });
  return [...set];
}

async function cargarDatos() {
  const { ini, fin } = rangoDe(periodo_, ref_);
  const clave = `${area_}|${periodo_}|${claveDia(ini)}`;
  const hoy = inicioDia(new Date());
  const pasado = +fin <= +hoy;
  const yo = ++pedido_;
  if (pasado && cache_.has(clave)) return cache_.get(clave);
  const esHoy = periodo_ === 'dia' && +ini === +hoy;
  const [recs, asignados] = await Promise.all([
    traer(area_, ini, fin),
    esHoy ? asignadosHoy(area_).catch(() => []) : Promise.resolve([]),
  ]);
  const d = { recs, asignados };
  if (pasado) cache_.set(clave, d);
  return yo === pedido_ ? d : null;
}

const metaDe = (area, medida) => area === 'cambios' ? metas().cambios
  : area === 'caract' ? (medida === 'ret' ? metas().caractRet : metas().caractInst)
  : metaFact_;

// Agrupa por pareja o por técnico. Cada fila: n (o inst/ret), días trabajados, personas
function agrupar(d, area, porPersona) {
  const filas = new Map();
  const fila = nombre => {
    if (!filas.has(nombre)) filas.set(nombre, { nombre, n: 0, inst: 0, ret: 0, dias: new Set(), personas: new Set(), porDia: new Map(), factibles: 0, noFactibles: 0 });
    return filas.get(nombre);
  };
  d.recs.forEach(r => {
    const destinos = porPersona ? (r.personas.length ? r.personas : ['Sin nombre']) : [r.unidad];
    destinos.forEach(nombre => {
      const f = fila(nombre);
      f.dias.add(r.dia);
      if (!porPersona) r.personas.forEach(p => f.personas.add(p));
      const pd = f.porDia.get(r.dia) || { n: 0, inst: 0, ret: 0 };
      if (r.tipo === 'inst') { f.inst++; pd.inst++; }
      else if (r.tipo === 'ret') { f.ret++; pd.ret++; }
      else { f.n++; pd.n++; }
      f.porDia.set(r.dia, pd);
      if (r.resultado === 'factible') f.factibles++;
      else if (r.resultado === 'no_factible') f.noFactibles++;
    });
  });
  if (!porPersona) d.asignados.forEach(nombre => fila(nombre));
  if (porPersona && area === 'fact') d.asignados.forEach(nombre => fila(nombre));
  const lista = [...filas.values()].map(f => {
    // Día con 0 (asignado hoy sin nada aún): la meta de hoy igual cuenta
    const dias = f.dias.size || (d.asignados.includes(f.nombre) ? 1 : 0);
    const r = { ...f, diasN: dias, personas: [...f.personas] };
    if (area === 'caract') {
      r.metaInst = metas().caractInst * dias; r.metaRet = metas().caractRet * dias;
      r.pInst = r.metaInst ? r.inst / r.metaInst : 0; r.pRet = r.metaRet ? r.ret / r.metaRet : 0;
      r.p = (r.pInst + r.pRet) / 2;
    } else {
      r.meta = metaDe(area) * dias;
      r.p = r.meta ? r.n / r.meta : 0;
    }
    return r;
  });
  return lista.sort((a, b) => b.p - a.p || (b.n + b.inst + b.ret) - (a.n + a.inst + a.ret) || a.nombre.localeCompare(b.nombre, 'es'));
}

// Serie por día: total, unidades que trabajaron y promedio por unidad
function serieDiaria(d, medida) {
  return diasDelPeriodo().map(fecha => {
    const clave = claveDia(fecha);
    const del = d.recs.filter(r => r.dia === clave && (area_ !== 'caract' || r.tipo === medida));
    const unidades = new Set(d.recs.filter(r => r.dia === clave).map(r => r.unidad)).size;
    return { fecha, clave, total: del.length, unidades, prom: unidades ? del.length / unidades : 0 };
  });
}

// ── Pantalla ──────────────────────────────────────
export async function init(container, session) {
  limpiar();
  container_ = container; session_ = session;
  if (session.role !== 'admin' && session.role !== 'asistente') {
    container.innerHTML = '<div class="ds-view"><div class="ds-card">Esta sección es solo para la oficina.</div></div>';
    return;
  }
  try { area_ = localStorage.getItem('pd_area') || area_; periodo_ = localStorage.getItem('pd_periodo') || periodo_; } catch { /* sin almacenamiento */ }
  if (!AREAS[area_]) area_ = 'cambios';
  if (!PERIODOS[periodo_]) periodo_ = 'semana';
  ref_ = new Date();
  container.innerHTML = `
    <div class="ds-view anim-up pd">
      <div class="pd-cab">
        <div style="min-width:0">
          <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Productividad</div>
          <div style="font-size:12px;color:var(--text-3);margin-top:4px">Lo realizado contra la meta, por pareja y técnico</div>
        </div>
        <button class="btn-action outline pd-metas-btn" id="pd-metas">${svg(ICO.meta, 15)}<span>Metas</span></button>
      </div>
      <div class="area-tabs" id="pd-areas" style="margin-bottom:10px">
        ${Object.entries(AREAS).map(([k, a]) => `<button class="area-tab" data-area="${k}">${esc(a.nombre)}</button>`).join('')}
      </div>
      <div class="pd-fila-per">
        <div class="cambios-tabs pd-per" id="pd-periodos">
          ${Object.entries(PERIODOS).map(([k, t]) => `<button class="cambios-tab" data-per="${k}">${t}</button>`).join('')}
        </div>
      </div>
      <div class="pd-nav">
        <button class="pd-flecha" id="pd-ant" aria-label="Periodo anterior">${svg(ICO.izq, 18)}</button>
        <div class="pd-nav-txt" id="pd-etiqueta"></div>
        <button class="pd-flecha" id="pd-sig" aria-label="Periodo siguiente">${svg(ICO.der, 18)}</button>
      </div>
      <div id="pd-cuerpo"></div>
    </div>`;
  container.querySelectorAll('#pd-areas .area-tab').forEach(b => b.onclick = () => { if (b.dataset.area !== area_) { area_ = b.dataset.area; guardarEleccion(); refrescar(); } });
  container.querySelectorAll('#pd-periodos .cambios-tab').forEach(b => b.onclick = () => { if (b.dataset.per !== periodo_) { periodo_ = b.dataset.per; ref_ = new Date(); guardarEleccion(); refrescar(); } });
  container.querySelector('#pd-ant').onclick = () => { ref_ = refMovida(-1); refrescar(); };
  container.querySelector('#pd-sig').onclick = () => { if (!siguienteBloqueado()) { ref_ = refMovida(1); refrescar(); } };
  container.querySelector('#pd-metas').onclick = abrirMetas;

  // La gráfica se dibuja al ancho real: al cambiar el tamaño de la ventana, se redibuja
  let t = 0;
  const alCambiar = () => { clearTimeout(t); t = setTimeout(() => { if (datos_ && container_?.isConnected) pintar(); }, 200); };
  window.addEventListener('resize', alCambiar);
  offResize_ = () => window.removeEventListener('resize', alCambiar);

  await Promise.all([cargarMetas(), leerMetaFact()]);
  refrescar();
}

export function cleanup() { limpiar(); container_ = null; }

function limpiar() {
  offResize_?.(); offResize_ = null;
  datos_ = null;
  document.getElementById('pd-hoja-metas')?.remove();
}

function guardarEleccion() {
  try { localStorage.setItem('pd_area', area_); localStorage.setItem('pd_periodo', periodo_); } catch { /* sin almacenamiento */ }
}

async function leerMetaFact() {
  try {
    const d = await db.collection(COL_FACT_CFG).doc('general').get();
    const m = Number(d.exists ? d.data().meta : 0);
    metaFact_ = m > 0 ? m : META_FACT_DEFECTO;
  } catch { metaFact_ = META_FACT_DEFECTO; }
}

const siguienteBloqueado = () => +rangoDe(periodo_, refMovida(1)).ini > +inicioDia(new Date());

async function refrescar() {
  if (!container_) return;
  const a = AREAS[area_];
  container_.querySelectorAll('#pd-areas .area-tab').forEach(b => {
    const on = b.dataset.area === area_;
    b.classList.toggle('active', on);
    Object.values(AREAS).forEach(x => b.classList.toggle(x.clase, on && x === a));
  });
  container_.querySelectorAll('#pd-periodos .cambios-tab').forEach(b => b.classList.toggle('active', b.dataset.per === periodo_));
  container_.querySelector('#pd-etiqueta').textContent = etiquetaPeriodo();
  const sig = container_.querySelector('#pd-sig');
  sig.disabled = siguienteBloqueado(); sig.style.opacity = sig.disabled ? '.3' : '';
  if (area_ !== 'cambios') modo_ = 'pareja';
  const cuerpo = container_.querySelector('#pd-cuerpo');
  cuerpo.innerHTML = '<div class="loading-placeholder"><div class="loading-bar"></div><div class="loading-bar short"></div><div class="loading-bar"></div></div>';
  try {
    const d = await cargarDatos();
    if (!d || !container_) return;
    datos_ = d;
    pintar();
  } catch (err) {
    console.error('[productividad]', err);
    cuerpo.innerHTML = `<div class="ds-card" style="color:#f87171;font-size:13px">No se pudo cargar: ${esc(err.message)}</div>`;
  }
}

function pintar() {
  const cuerpo = container_?.querySelector('#pd-cuerpo');
  if (!cuerpo || !datos_) return;
  const a = AREAS[area_];
  const porPersona = area_ === 'fact' || (area_ === 'cambios' && modo_ === 'tecnico');
  const filas = agrupar(datos_, area_, porPersona);
  const unidadTxt = porPersona ? 'técnico' : 'pareja';
  // El resumen cuenta cada orden una vez: en Cambios siempre por pareja (por
  // técnico, los dos integrantes suman la misma orden)
  const filasResumen = area_ === 'cambios' && porPersona ? agrupar(datos_, area_, false) : filas;
  const unidadResumen = area_ === 'fact' ? 'técnico' : 'pareja';
  const vacio = !datos_.recs.length && !filas.length;

  cuerpo.innerHTML = `
    ${resumenHtml(filasResumen, a, unidadResumen)}
    ${periodo_ !== 'dia' && !vacio ? `
      <div class="ds-card pd-graf-card">
        <div class="pd-graf-cab">
          <div>
            <div class="ds-sec" style="margin:0">Promedio por ${area_ === 'fact' ? 'técnico' : 'pareja'}, por día</div>
            <div style="font-size:11.5px;color:var(--text-3);margin-top:3px">${area_ === 'caract' ? (medida_ === 'ret' ? 'Retiros' : 'Instalaciones') : cap(a.que)} contra la meta diaria</div>
          </div>
          ${area_ === 'caract' ? `<div class="cambios-tabs pd-medida">
            <button class="cambios-tab${medida_ === 'inst' ? ' active' : ''}" data-med="inst">Instalaciones</button>
            <button class="cambios-tab${medida_ === 'ret' ? ' active' : ''}" data-med="ret">Retiros</button>
          </div>` : ''}
        </div>
        <div class="pd-graf" id="pd-graf"></div>
        <details class="pd-tabla-dia">
          <summary>Ver por día</summary>
          <div id="pd-tabla-dia"></div>
        </details>
      </div>` : ''}
    <div class="pd-lista-cab">
      <div class="ds-sec" style="margin:0">Por ${unidadTxt}</div>
      ${area_ === 'cambios' ? `<div class="cambios-tabs pd-modo">
        <button class="cambios-tab${modo_ === 'pareja' ? ' active' : ''}" data-modo="pareja">Pareja</button>
        <button class="cambios-tab${modo_ === 'tecnico' ? ' active' : ''}" data-modo="tecnico">Técnico</button>
      </div>` : ''}
    </div>
    ${vacio ? `<div class="ds-card" style="text-align:center;color:var(--text-3);font-size:13px;padding:26px 16px">No hay trabajo registrado en este periodo.</div>`
            : `<div class="pd-lista">${filas.map((f, i) => filaHtml(f, i, a, porPersona)).join('')}</div>`}
    <div class="pd-nota">La meta se cuenta por cada día trabajado (con al menos ${area_ === 'caract' ? 'una instalación o un retiro' : area_ === 'fact' ? 'una cerrada' : 'una realizada'}): ${porPersona ? 'un técnico' : 'una pareja'} que no salió no baja el cumplimiento.${area_ === 'cambios' && modo_ === 'tecnico' ? ' Por técnico, cada integrante de la pareja suma la orden.' : ''}${area_ === 'caract' ? ' Instalación = lograda en algún punto (titular o suplente).' : ''}</div>
    ${vacio ? '' : `<button class="btn-action outline" id="pd-excel" style="width:100%;margin-top:12px">${svg(ICO.bajar, 15)}Descargar Excel</button>`}`;

  cuerpo.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { modo_ = b.dataset.modo; pintar(); });
  cuerpo.querySelectorAll('[data-med]').forEach(b => b.onclick = () => { medida_ = b.dataset.med; pintar(); });
  cuerpo.querySelector('#pd-excel')?.addEventListener('click', () => descargarExcel(filas, porPersona));
  const g = cuerpo.querySelector('#pd-graf');
  if (g) {
    const serie = serieDiaria(datos_, medida_);
    pintarGrafica(g, serie, metaDe(area_, medida_), a.color);
    pintarTablaDia(cuerpo.querySelector('#pd-tabla-dia'), serie);
  }
}

function resumenHtml(filas, a, unidadTxt) {
  const jornadas = filas.reduce((s, f) => s + f.diasN, 0);
  const jTxt = `${num(jornadas)} jornada${jornadas === 1 ? '' : 's'} de ${unidadTxt}`;
  if (area_ === 'caract') {
    const inst = filas.reduce((s, f) => s + f.inst, 0), ret = filas.reduce((s, f) => s + f.ret, 0);
    const mI = filas.reduce((s, f) => s + f.metaInst, 0), mR = filas.reduce((s, f) => s + f.metaRet, 0);
    const linea = (t, n, m, metaDia) => `
      <div style="margin-top:12px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">
          <span style="font-size:13px;color:rgba(255,255,255,.85)">${t} <span style="font-size:11px;color:rgba(255,255,255,.6)">· meta ${metaDia} al día</span></span>
          <span style="font-size:17px;font-weight:700;color:#fff">${num(n)} / ${num(m)}${m ? ` <span style="font-size:12px;font-weight:600;color:rgba(255,255,255,.8)">${pctTxt(n / m)}</span>` : ''}</span>
        </div>
        <div class="ds-bar on-grad" style="margin-top:6px;height:6px"><i style="width:${m ? Math.min(100, Math.round(n / m * 100)) : 0}%"></i></div>
      </div>`;
    return `
      <div class="ds-pcard ${a.clase}" style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <div class="ds-pcard-lbl">Cumplimiento de la meta</div>
          <div class="ds-pcard-badge">${esc(jTxt)}</div>
        </div>
        ${linea('Instalaciones', inst, mI, metas().caractInst)}
        ${linea('Retiros', ret, mR, metas().caractRet)}
      </div>`;
  }
  const n = filas.reduce((s, f) => s + f.n, 0), m = filas.reduce((s, f) => s + f.meta, 0);
  const metaDia = metaDe(area_);
  const prom = jornadas ? n / jornadas : 0;
  return `
    <div class="ds-pcard ${a.clase}" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
        <div class="ds-pcard-lbl">Cumplimiento de la meta</div>
        <div class="ds-pcard-badge">Meta ${metaDia} por ${unidadTxt} al día</div>
      </div>
      <div style="font-size:38px;font-weight:500;letter-spacing:-.02em;line-height:1;color:#fff;margin-top:8px">${m ? pctTxt(n / m) : '—'}</div>
      <div style="font-size:12.5px;color:rgba(255,255,255,.85);margin-top:8px;line-height:1.45">${num(n)} ${esc(a.que)} de ${num(m)} · ${esc(jTxt)}${jornadas ? ` · promedio ${prom.toLocaleString('es-SV', { maximumFractionDigits: 1 })} al día` : ''}</div>
      <div class="ds-bar on-grad" style="margin-top:12px;height:6px"><i style="width:${m ? Math.min(100, Math.round(n / m * 100)) : 0}%"></i></div>
    </div>`;
}

function barra(p, color) {
  return `<div class="ds-bar pd-barra"><i style="width:${Math.min(100, Math.round(p * 100))}%;background:${color}"></i></div>`;
}

function filaHtml(f, i, a, porPersona) {
  const cumplida = f.p >= 1 && (f.meta || f.metaInst);
  const sub = [
    !porPersona && f.personas.length ? f.personas.slice(0, 4).join(' · ') + (f.personas.length > 4 ? ' …' : '') : '',
    f.diasN && periodo_ !== 'dia' ? `${f.diasN} día${f.diasN === 1 ? '' : 's'}` : '',
    area_ === 'fact' && (f.factibles || f.noFactibles) ? `${f.factibles} factible${f.factibles === 1 ? '' : 's'} · ${f.noFactibles} no` : '',
  ].filter(Boolean).join(' · ');
  const cuerpo = area_ === 'caract' ? `
      <div class="pd-doble">
        <div><div class="pd-mini"><span>Instalaciones</span><b>${num(f.inst)} / ${num(f.metaInst)}</b></div>${barra(f.pInst, a.color)}</div>
        <div><div class="pd-mini"><span>Retiros</span><b>${num(f.ret)} / ${num(f.metaRet)}</b></div>${barra(f.pRet, a.color)}</div>
      </div>` : barra(f.p, a.color);
  const derecha = area_ === 'caract'
    ? `<div class="pd-pct">${f.metaInst ? pctTxt(f.p) : '—'}</div><div class="pd-de">promedio</div>`
    : `<div class="pd-pct">${f.meta ? pctTxt(f.p) : '—'}</div><div class="pd-de">${num(f.n)} / ${num(f.meta)}</div>`;
  return `
    <div class="pd-fila">
      <div class="pd-fila-top">
        <div class="pd-pos">${i + 1}</div>
        <div class="pd-nom">
          <div class="pd-nom-t">${esc(f.nombre)}${cumplida ? `<span class="estado-badge ok pd-ok">${svg(ICO.check, 11)}Meta cumplida</span>` : ''}</div>
          ${sub ? `<div class="pd-nom-s">${esc(sub)}</div>` : ''}
          ${!f.dias.size ? '<div class="pd-nom-s">Sin realizadas todavía</div>' : ''}
        </div>
        <div class="pd-der">${derecha}</div>
      </div>
      ${cuerpo}
    </div>`;
}

// ── Gráfica: columnas por día (promedio por pareja/técnico) y la meta ──
function pintarGrafica(el, serie, meta, color) {
  const W = Math.max(280, Math.round(el.clientWidth || 320)), H = 176;
  const pl = 26, pr = 52, pt = 14, pb = 24;
  const maxV = Math.max(meta * 1.2, ...serie.map(s => s.prom), 1);
  const paso = maxV <= 6 ? 2 : maxV <= 12 ? 4 : maxV <= 30 ? 10 : maxV <= 60 ? 20 : Math.ceil(maxV / 3 / 10) * 10;
  const top = Math.ceil(maxV / paso) * paso;
  const y = v => pt + (H - pt - pb) * (1 - v / top);
  const n = serie.length, slot = (W - pl - pr) / n, bw = Math.min(24, slot * 0.62);
  const ticks = []; for (let v = 0; v <= top; v += paso) ticks.push(v);
  const cadaX = n <= 8 ? 1 : n <= 16 ? 2 : 5;
  const ns = 'http://www.w3.org/2000/svg';
  const partes = [];
  ticks.forEach(v => partes.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.07)" stroke-width="1"/>`,
    `<text x="${pl - 6}" y="${y(v) + 3.5}" text-anchor="end" class="pd-eje">${v}</text>`));
  serie.forEach((s, i) => {
    const cx = pl + slot * i + slot / 2;
    if (s.prom > 0) {
      const y0 = y(0), y1 = y(s.prom), x0 = cx - bw / 2, r = Math.min(4, (y0 - y1), bw / 2);
      partes.push(`<path class="pd-col" data-i="${i}" fill="${color}" d="M${x0},${y0} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x0 + bw - r} Q${x0 + bw},${y1} ${x0 + bw},${y1 + r} V${y0} Z"/>`);
    }
    const d = s.fecha;
    const marca = n <= 8 ? `${DIA_CORTO[d.getDay()]} ${d.getDate()}` : (d.getDate() === 1 || d.getDate() % cadaX === 0 ? String(d.getDate()) : '');
    if (marca) partes.push(`<text x="${cx}" y="${H - 7}" text-anchor="middle" class="pd-eje">${marca}</text>`);
  });
  // Meta: línea punteada sobre las columnas, con su nombre y número al final
  partes.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(meta)}" y2="${y(meta)}" stroke="rgba(255,255,255,.55)" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    `<text x="${W - pr + 6}" y="${y(meta) + 4}" class="pd-meta-txt">Meta ${meta}</text>`);
  // Zonas para tocar: todo el alto del día (más fácil que atinarle a la columna)
  serie.forEach((s, i) => partes.push(`<rect class="pd-hit" data-i="${i}" x="${pl + slot * i}" y="${pt}" width="${slot}" height="${H - pt - pb}" fill="transparent" tabindex="0"/>`));
  const prom = serie.filter(s => s.unidades).length;
  el.innerHTML = `<svg xmlns="${ns}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Promedio por día contra la meta de ${meta}; ${prom} días con trabajo">${partes.join('')}</svg><div class="pd-tip" hidden></div>`;

  const tip = el.querySelector('.pd-tip');
  const unidad = area_ === 'fact' ? 'técnico' : 'pareja';
  const mostrar = i => {
    const s = serie[i];
    el.querySelectorAll('.pd-col').forEach(c => c.classList.toggle('on', c.dataset.i === String(i)));
    tip.textContent = '';
    const v = document.createElement('div'); v.className = 'pd-tip-v';
    v.textContent = s.unidades ? `${s.prom.toLocaleString('es-SV', { maximumFractionDigits: 1 })} por ${unidad}` : 'Sin trabajo';
    const l1 = document.createElement('div'); l1.className = 'pd-tip-l';
    l1.textContent = `${cap(DIAS[s.fecha.getDay()])} ${s.fecha.getDate()} de ${MESES[s.fecha.getMonth()]}${s.clave === claveDia(new Date()) ? ' · hoy, en curso' : ''}`;
    const l2 = document.createElement('div'); l2.className = 'pd-tip-l';
    l2.textContent = s.unidades ? `${num(s.total)} en total · ${s.unidades} ${unidad}${s.unidades === 1 ? '' : (unidad === 'pareja' ? 's' : 's')} · meta ${meta}` : `Meta ${meta}`;
    tip.append(v, l1, l2);
    tip.hidden = false;
    const cx = pl + slot * i + slot / 2;
    const tw = tip.offsetWidth || 150;
    tip.style.left = `${Math.max(0, Math.min(W - tw, cx - tw / 2))}px`;
    tip.style.top = `${Math.max(0, y(Math.max(s.prom, meta)) - (tip.offsetHeight || 54) - 8)}px`;
  };
  const ocultar = () => { tip.hidden = true; el.querySelectorAll('.pd-col.on').forEach(c => c.classList.remove('on')); };
  el.querySelectorAll('.pd-hit').forEach(h => {
    const i = Number(h.dataset.i);
    h.addEventListener('pointerenter', () => mostrar(i));
    h.addEventListener('click', () => mostrar(i));
    h.addEventListener('focus', () => mostrar(i));
    h.addEventListener('blur', ocultar);
  });
  el.querySelector('svg').addEventListener('pointerleave', ocultar);
}

function pintarTablaDia(el, serie) {
  if (!el) return;
  const unidad = area_ === 'fact' ? 'Técnicos' : 'Parejas';
  const filas = serie.slice().reverse();
  el.innerHTML = `
    <table class="pd-tabla">
      <thead><tr><th>Día</th><th>Total</th><th>${unidad}</th><th>Promedio</th></tr></thead>
      <tbody>${filas.map(s => `<tr>
        <td>${DIA_CORTO[s.fecha.getDay()]} ${s.fecha.getDate()}/${s.fecha.getMonth() + 1}</td>
        <td>${num(s.total)}</td><td>${s.unidades || '—'}</td>
        <td>${s.unidades ? s.prom.toLocaleString('es-SV', { maximumFractionDigits: 1 }) : '—'}</td></tr>`).join('')}</tbody>
    </table>`;
}

// ── Excel ─────────────────────────────────────────
async function descargarExcel(filas, porPersona) {
  if (!await xlsxListo()) return;
  const a = AREAS[area_];
  const col = porPersona ? 'Técnico' : 'Pareja';
  const resumen = filas.map(f => {
    const base = { [col]: f.nombre };
    if (!porPersona) base['Integrantes'] = f.personas.join(', ');
    base['Días trabajados'] = f.dias.size;
    if (area_ === 'caract') {
      Object.assign(base, {
        'Instalaciones': f.inst, 'Meta instalaciones': f.metaInst, 'Cumplimiento instalaciones': f.metaInst ? Math.round(f.pInst * 100) / 100 : '',
        'Retiros': f.ret, 'Meta retiros': f.metaRet, 'Cumplimiento retiros': f.metaRet ? Math.round(f.pRet * 100) / 100 : '',
      });
    } else {
      Object.assign(base, { [cap(a.que)]: f.n, 'Meta': f.meta, 'Cumplimiento': f.meta ? Math.round(f.p * 100) / 100 : '',
        'Promedio por día': f.dias.size ? Math.round(f.n / f.dias.size * 10) / 10 : '' });
      if (area_ === 'fact') Object.assign(base, { 'Factibles': f.factibles, 'No factibles': f.noFactibles });
    }
    return base;
  });
  const porDia = [];
  filas.forEach(f => [...f.porDia.entries()].sort().forEach(([dia, v]) => {
    const r = { 'Día': dia.split('-').reverse().join('/'), [col]: f.nombre };
    if (area_ === 'caract') Object.assign(r, { 'Instalaciones': v.inst, 'Retiros': v.ret });
    else r[cap(a.que)] = v.n;
    porDia.push(r);
  }));
  porDia.sort((x, y) => x['Día'].split('/').reverse().join('').localeCompare(y['Día'].split('/').reverse().join('')) || String(x[col]).localeCompare(String(y[col]), 'es'));
  const wb = XLSX.utils.book_new();
  const hoja = (filasH, vacio) => filasH.length ? XLSX.utils.json_to_sheet(filasH) : XLSX.utils.aoa_to_sheet([[vacio]]);
  const h1 = hoja(resumen, 'Sin trabajo en el periodo');
  // Cumplimiento como porcentaje
  if (resumen.length) {
    const cab = Object.keys(resumen[0]);
    cab.forEach((k, c) => {
      if (!k.startsWith('Cumplimiento')) return;
      for (let r = 1; r <= resumen.length; r++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (h1[ref] && typeof h1[ref].v === 'number') h1[ref].z = '0%';
      }
    });
    h1['!cols'] = cab.map(k => ({ wch: Math.max(12, k.length + 2, k === 'Integrantes' ? 36 : 0) }));
  }
  XLSX.utils.book_append_sheet(wb, h1, 'Resumen');
  XLSX.utils.book_append_sheet(wb, hoja(porDia, 'Sin trabajo en el periodo'), 'Por día');
  const { ini } = rangoDe(periodo_, ref_);
  const sufijo = periodo_ === 'mes' ? `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}` : `${periodo_ === 'semana' ? 'semana_' : ''}${claveDia(ini)}`;
  const nombreArea = a.nombre.normalize('NFD').replace(/[^\w]+/g, '');
  XLSX.writeFile(wb, `Productividad_${nombreArea}_${sufijo}.xlsx`);
  toast('Excel descargado', 'ok');
}

// ── Metas ─────────────────────────────────────────
function abrirMetas() {
  document.getElementById('pd-hoja-metas')?.remove();
  const m = metas();
  const campo = (id, titulo, sub, valor) => `
    <div class="form-field">
      <div class="form-label">${titulo}</div>
      <input class="form-input" id="${id}" type="number" inputmode="numeric" min="1" max="1000" value="${valor}"/>
      <div style="font-size:11.5px;color:var(--text-4);margin-top:5px">${sub}</div>
    </div>`;
  const el = document.createElement('div');
  el.id = 'pd-hoja-metas';
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">Metas diarias</div>
        <button class="mn-icono" id="pdm-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body">
        <div style="font-size:12.5px;color:var(--text-3);line-height:1.5;margin-bottom:14px">Son también la "Meta del día" que ven los técnicos en su Inicio. La semana y el mes se calculan solos.</div>
        ${campo('pdm-cambios', 'Cambios de medidores', 'Órdenes realizadas por pareja al día', m.cambios)}
        ${campo('pdm-inst', 'Caracterización: instalaciones', 'Instalaciones logradas por pareja al día', m.caractInst)}
        ${campo('pdm-ret', 'Caracterización: retiros', 'Retiros trabajados por pareja al día', m.caractRet)}
        ${campo('pdm-fact', 'Factibilidades', 'Cerradas por técnico al día (la misma de la pantalla de Factibilidades)', metaFact_)}
        <div class="form-error" id="pdm-error"></div>
        <button class="btn-primary full" id="pdm-guardar"><span id="pdm-lbl">Guardar metas</span></button>
      </div>
    </div>`;
  document.body.appendChild(el);
  const cerrar = () => el.remove();
  el.addEventListener('click', e => { if (e.target === el) cerrar(); });
  el.querySelector('#pdm-x').onclick = cerrar;
  el.querySelector('#pdm-guardar').onclick = async () => {
    const val = id => Math.round(Number(el.querySelector(id).value));
    const nuevas = { cambios: val('#pdm-cambios'), caractInst: val('#pdm-inst'), caractRet: val('#pdm-ret') };
    const fact = val('#pdm-fact');
    const err = el.querySelector('#pdm-error');
    err.style.display = 'none';
    if (![...Object.values(nuevas), fact].every(n => n >= 1 && n <= 1000)) {
      err.textContent = 'Cada meta debe ser un número de 1 a 1000.'; err.style.display = 'block'; return;
    }
    const btn = el.querySelector('#pdm-guardar'), lbl = el.querySelector('#pdm-lbl');
    btn.disabled = true; lbl.textContent = 'Guardando…';
    try {
      const cambio = Object.keys(nuevas).some(k => nuevas[k] !== metas()[k]);
      if (cambio) await guardarMetas(nuevas, session_?.displayName);
      if (fact !== metaFact_) { await guardarConfigFact({ meta: fact }); metaFact_ = fact; }
      cerrar();
      toast('Metas guardadas', 'ok');
      pintar();
    } catch (e) {
      const permiso = /permission|insufficient/i.test(e.message || '');
      err.textContent = permiso ? 'No se pudo guardar: falta pegar las reglas nuevas de Firebase.' : 'No se pudo guardar: ' + e.message;
      err.style.display = 'block';
      btn.disabled = false; lbl.textContent = 'Guardar metas';
    }
  };
}
