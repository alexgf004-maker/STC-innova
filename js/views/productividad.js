/**
 * js/views/productividad.js
 * Productividad (solo oficina): lo realizado por pareja o técnico contra la
 * meta diaria de su área, por día, semana o mes, y una ficha de cada uno.
 *
 * Cuenta igual que cada área (js/metas.js), para que los números coincidan con
 * los que ya se ven en cada pantalla:
 *   - Cambios: órdenes realizadas o aprobadas (fechaHecha), por pareja.
 *   - Caracterización: instalaciones logradas (fechaHecha) y retiros
 *     trabajados (fechaHecho), por pareja; dos metas.
 *   - Factibilidades: cerradas (fechaHecha), por técnico.
 *
 * Por técnico (Cambios y Caracterización): cada integrante de la pareja suma lo
 * de su pareja ese día. Quién iba en la pareja cada día sale de la revisión del
 * vehículo (personal), de parejaDelDia (Cambios) y de quién marcó ese día.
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
import { claveDia } from '../dias_habiles.js';
import { xlsxListo } from '../libs.js';
import { tecnicosActivos } from '../vivo.js';
import { DESTINO_CONSULTA } from '../transformadores.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const num = n => Number(n || 0).toLocaleString('es-SV');
const dec = n => Number(n || 0).toLocaleString('es-SV', { maximumFractionDigits: 1 });
const pctTxt = p => `${Math.round(p * 100)}%`;

const AREAS = {
  cambios: { nombre: 'Cambios', clase: 'cm', color: '#2dd4bf', area: 'CAMBIOS', que: 'realizadas', revisiones: 'cambios_revisiones' },
  caract:  { nombre: 'Caracterización', clase: 'cr', color: '#f87171', area: 'Caracterizacion', que: 'instalaciones', revisiones: 'caracterizacion_revisiones' },
  fact:    { nombre: 'Factibilidades', clase: 'fb', color: '#f472b6', area: 'Factibilidades', que: 'cerradas' },
};
const PERIODOS = { dia: 'Día', semana: 'Semana', mes: 'Mes' };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DIA_CORTO = ['do', 'lu', 'ma', 'mi', 'ju', 'vi', 'sá'];
const NIVELES = { titular: 'Titular', suplente1: 'Suplente 1', suplente2: 'Suplente 2' };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const SUPERFICIE = '#0f1a2c';   // fondo de las tarjetas (anillo de los puntos de la gráfica)
const GRIS = 'rgba(255,255,255,.62)';   // promedio del equipo (referencia, no una serie de color)

const ICO = {
  meta:  '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  izq:   '<polyline points="15 18 9 12 15 6"/>',
  der:   '<polyline points="9 18 15 12 9 6"/>',
  bajar: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  cerrar:'<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  subir: '<polyline points="18 15 12 9 6 15"/>',
  bajarF:'<polyline points="6 9 12 15 18 9"/>',
};
const svg = (p, s = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${s}" height="${s}">${p}</svg>`;

let container_ = null, session_ = null;
let area_ = 'cambios', periodo_ = 'semana', ref_ = new Date(), modo_ = 'pareja', medida_ = 'inst';
let metaFact_ = META_FACT_DEFECTO;
let datos_ = null, previo_ = null, detalle_ = null, pedido_ = 0, offResize_ = null;
const cache_ = new Map(), enCurso_ = new Map();

// ── Fechas ────────────────────────────────────────
const inicioDia = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const sumarDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const esHoyClave = clave => clave === claveDia(new Date());

function rangoDe(periodo, ref) {
  const r = inicioDia(ref);
  if (periodo === 'dia') return { ini: r, fin: sumarDias(r, 1) };
  if (periodo === 'semana') { const ini = sumarDias(r, -((r.getDay() + 6) % 7)); return { ini, fin: sumarDias(ini, 7) }; }
  return { ini: new Date(r.getFullYear(), r.getMonth(), 1), fin: new Date(r.getFullYear(), r.getMonth() + 1, 1) };
}

function refMovida(dir, ref = ref_) {
  const r = inicioDia(ref);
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
const periodoAnteriorTxt = () => ({ dia: 'el día anterior', semana: 'la semana anterior', mes: 'el mes anterior' })[periodo_];
const delPeriodoAnterior = () => ({ dia: 'del día anterior', semana: 'de la semana anterior', mes: 'del mes anterior' })[periodo_];

// Días del periodo hasta hoy (los que ya pasaron o están corriendo)
function diasDelPeriodo() {
  const { ini, fin } = rangoDe(periodo_, ref_);
  const tope = Math.min(+fin, +sumarDias(inicioDia(new Date()), 1));
  const lista = [];
  for (let d = new Date(ini); +d < tope; d = sumarDias(d, 1)) lista.push(new Date(d));
  return lista;
}
const fechaCorta = clave => { const [y, m, d] = clave.split('-').map(Number); const f = new Date(y, m - 1, d); return `${DIA_CORTO[f.getDay()]} ${d}`; };
const fechaLarga = clave => { const [y, m, d] = clave.split('-').map(Number); const f = new Date(y, m - 1, d); return `${cap(DIAS[f.getDay()])} ${d} de ${MESES[m - 1]}`; };
const msDe = v => (v && typeof v.toMillis === 'function') ? v.toMillis() : (v && typeof v.seconds === 'number') ? v.seconds * 1000 : (v instanceof Date ? +v : 0);
const minutosDelDia = ms => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
const horaTxt = min => { const d = new Date(2000, 0, 1, Math.floor(min / 60), Math.round(min % 60)); return d.toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' }); };

// ── Datos ─────────────────────────────────────────
const limpio = x => String(x || '').trim();

// Quién iba en cada pareja cada día: revisión del vehículo + parejaDelDia + quién marcó
async function integrantesDe(area, ini, fin) {
  const col = AREAS[area].revisiones;
  const mapa = new Map();
  if (!col) return mapa;
  try {
    const snap = await db.collection(col).where('fecha', '>=', claveDia(ini)).where('fecha', '<', claveDia(fin)).get();
    snap.docs.forEach(d => {
      const r = d.data();
      const k = `${r.fecha}|${limpio(r.pareja)}`;
      if (!mapa.has(k)) mapa.set(k, new Set());
      (Array.isArray(r.personal) ? r.personal : []).forEach(p => { const n = limpio(p?.nombre); if (n) mapa.get(k).add(n); });
    });
  } catch (err) { console.warn('[productividad] revisiones:', err.message); }
  return mapa;
}

async function traer(area, ini, fin) {
  const TS = firebase.firestore.Timestamp;
  const desde = TS.fromDate(ini), hasta = TS.fromDate(fin);
  const rango = (col, campo) => db.collection(col).where(campo, '>=', desde).where(campo, '<', hasta).get()
    .then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  let recs = [], extras = [];
  if (area === 'cambios') {
    const [hechas, visitas] = await Promise.all([rango('cambios_ordenes', 'fechaHecha'), rango('cambios_ordenes', 'fechaVisita').catch(() => [])]);
    recs = hechas.filter(cambioRealizado).map(o => ({ dia: claveDia(o.fechaHecha), ms: msDe(o.fechaHecha), unidad: limpio(o.pareja) || 'Sin pareja',
      marco: limpio(o.hechaPor), extraGente: Array.isArray(o.parejaDelDia) ? o.parejaDelDia.map(limpio).filter(Boolean) : [],
      tipo: 'n', estado: o.estadoCampo }));
    extras = visitas.map(o => ({ dia: claveDia(o.fechaVisita), ms: msDe(o.fechaVisita), unidad: limpio(o.pareja) || 'Sin pareja', marco: limpio(o.visitadoPor), tipo: 'visita' }));
  } else if (area === 'caract') {
    const [ords, rets] = await Promise.all([rango('caracterizacion_ordenes', 'fechaHecha'), rango('caracterizacion_retiros', 'fechaHecho')]);
    const cerrada = o => o.estado === 'por_confirmar' || o.estado === 'confirmada';
    recs = [
      ...ords.filter(instalacionLograda).map(o => ({ dia: claveDia(o.fechaHecha), ms: msDe(o.fechaHecha), unidad: limpio(o.pareja) || 'Sin pareja', marco: limpio(o.hechaPor), tipo: 'inst', nivel: o.logranoEn })),
      ...rets.filter(retiroHecho).map(r => ({ dia: claveDia(r.fechaHecho), ms: msDe(r.fechaHecho), unidad: limpio(r.pareja) || 'Sin pareja', marco: limpio(r.hechoPor), tipo: 'ret', retirado: r.estado === 'retirado' })),
    ];
    extras = ords.filter(o => cerrada(o) && !o.logranoEn).map(o => ({ dia: claveDia(o.fechaHecha), ms: msDe(o.fechaHecha), unidad: limpio(o.pareja) || 'Sin pareja', marco: limpio(o.hechaPor), tipo: 'sinlograr' }));
  } else {
    recs = (await rango(COL_FACT, 'fechaHecha')).filter(o => o.estado === 'cerrada').map(o => {
      const quien = limpio(o.hechaPor || o.asignadoNombre) || 'Sin nombre';
      return { dia: claveDia(o.fechaHecha), ms: msDe(o.fechaHecha), unidad: quien, marco: quien, personas: [quien], tipo: 'n',
        resultado: o.resultado, conVisita: Array.isArray(o.visitas) && o.visitas.length > 0 };
    });
    return { recs, extras };
  }
  // Integrantes de cada pareja por día
  const gente = await integrantesDe(area, ini, fin);
  const anotar = (r, nombres) => { const k = `${r.dia}|${r.unidad}`; if (!gente.has(k)) gente.set(k, new Set()); nombres.forEach(n => n && gente.get(k).add(n)); };
  recs.forEach(r => anotar(r, [r.marco, ...(r.extraGente || [])]));
  extras.forEach(r => anotar(r, [r.marco]));
  const personas = r => [...(gente.get(`${r.dia}|${r.unidad}`) || [])].sort((a, b) => a.localeCompare(b, 'es'));
  recs.forEach(r => { r.personas = personas(r); delete r.extraGente; });
  extras.forEach(r => { r.personas = personas(r); });
  return { recs, extras };
}

// Hoy: las parejas (o técnicos) asignadas al área, para que salgan aunque lleven 0
async function asignadosHoy(area) {
  const a = AREAS[area];
  const parejas = new Set(), personas = new Set();
  (await tecnicosActivos(db)).forEach(u => {
    if (u.asignacionActual?.area !== a.area) return;
    const nombre = limpio(u.displayName);
    if (area === 'fact') { if (nombre) { parejas.add(nombre); personas.add(nombre); } return; }
    const dest = limpio(u.asignacionActual?.destino);
    if (dest && dest !== DESTINO_CONSULTA) { parejas.add(dest); if (nombre) personas.add(nombre); }
  });
  return { parejas: [...parejas], personas: [...personas] };
}

// Datos de un área y periodo (los periodos ya cerrados quedan en memoria)
function datosDe(area, periodo, ref) {
  const { ini, fin } = rangoDe(periodo, ref);
  const clave = `${area}|${periodo}|${claveDia(ini)}`;
  const hoy = inicioDia(new Date());
  const pasado = +fin <= +hoy;
  if (pasado && cache_.has(clave)) return Promise.resolve(cache_.get(clave));
  if (enCurso_.has(clave)) return enCurso_.get(clave);
  const esHoy = periodo === 'dia' && +ini === +hoy;
  const p = Promise.all([
    traer(area, ini, fin),
    esHoy ? asignadosHoy(area).catch(() => ({ parejas: [], personas: [] })) : Promise.resolve({ parejas: [], personas: [] }),
  ]).then(([t, asignados]) => {
    const d = { ...t, asignados };
    if (pasado) cache_.set(clave, d);
    return d;
  }).finally(() => enCurso_.delete(clave));
  enCurso_.set(clave, p);
  return p;
}

const metaDe = (area, medida) => area === 'cambios' ? metas().cambios
  : area === 'caract' ? (medida === 'ret' ? metas().caractRet : metas().caractInst)
  : metaFact_;
const porPersonaActual = () => area_ === 'fact' || modo_ === 'tecnico';
const unidadDe = porPersona => porPersona ? 'técnico' : 'pareja';
const unidadesDe = porPersona => porPersona ? 'técnicos' : 'parejas';

// Agrupa por pareja o por técnico. Cada fila: n (o inst/ret), días trabajados, personas, registros
function agrupar(d, area, porPersona) {
  const filas = new Map();
  const fila = nombre => {
    if (!filas.has(nombre)) filas.set(nombre, { nombre, n: 0, inst: 0, ret: 0, dias: new Set(), personas: new Set(), porDia: new Map(), recs: [], factibles: 0, noFactibles: 0 });
    return filas.get(nombre);
  };
  d.recs.forEach(r => {
    const destinos = porPersona ? (r.personas.length ? r.personas : ['Sin nombre']) : [r.unidad];
    destinos.forEach(nombre => {
      const f = fila(nombre);
      f.dias.add(r.dia);
      f.recs.push(r);
      (porPersona ? [r.unidad] : r.personas).forEach(p => f.personas.add(p));
      const pd = f.porDia.get(r.dia) || { n: 0, inst: 0, ret: 0 };
      if (r.tipo === 'inst') { f.inst++; pd.inst++; }
      else if (r.tipo === 'ret') { f.ret++; pd.ret++; }
      else { f.n++; pd.n++; }
      f.porDia.set(r.dia, pd);
      if (r.resultado === 'factible') f.factibles++;
      else if (r.resultado === 'no_factible') f.noFactibles++;
    });
  });
  const asignados = porPersona ? d.asignados.personas : d.asignados.parejas;
  asignados.forEach(nombre => fila(nombre));
  const lista = [...filas.values()].map(f => {
    // Día con 0 (asignado hoy sin nada aún): la meta de hoy igual cuenta
    const dias = f.dias.size || (asignados.includes(f.nombre) ? 1 : 0);
    const r = { ...f, diasN: dias, personas: [...f.personas].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })) };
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

const valorDia = (pd, medida) => !pd ? 0 : area_ === 'caract' ? (medida === 'ret' ? pd.ret : pd.inst) : pd.n;

// Serie por día del equipo: total, unidades que trabajaron y promedio por unidad
function serieEquipo(filas, medida) {
  return diasDelPeriodo().map(fecha => {
    const clave = claveDia(fecha);
    let total = 0, unidades = 0;
    filas.forEach(f => { const pd = f.porDia.get(clave); if (pd) { unidades++; total += valorDia(pd, medida); } });
    return { fecha, clave, total, unidades, prom: unidades ? total / unidades : 0 };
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
  ref_ = new Date(); detalle_ = null;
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
  container.querySelectorAll('#pd-areas .area-tab').forEach(b => b.onclick = () => { if (b.dataset.area !== area_) { area_ = b.dataset.area; detalle_ = null; guardarEleccion(); refrescar(); } });
  container.querySelectorAll('#pd-periodos .cambios-tab').forEach(b => b.onclick = () => { if (b.dataset.per !== periodo_) { periodo_ = b.dataset.per; ref_ = new Date(); guardarEleccion(); refrescar(); } });
  container.querySelector('#pd-ant').onclick = () => { ref_ = refMovida(-1); refrescar(); };
  container.querySelector('#pd-sig').onclick = () => { if (!siguienteBloqueado()) { ref_ = refMovida(1); refrescar(); } };
  container.querySelector('#pd-metas').onclick = abrirMetas;

  // Las gráficas se dibujan al ancho real: al cambiar el tamaño de la ventana, se redibujan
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
  datos_ = null; previo_ = null; detalle_ = null;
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
const cargando = () => '<div class="loading-placeholder"><div class="loading-bar"></div><div class="loading-bar short"></div><div class="loading-bar"></div></div>';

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
  if (area_ === 'fact') modo_ = 'pareja';
  const cuerpo = container_.querySelector('#pd-cuerpo');
  cuerpo.innerHTML = cargando();
  const yo = ++pedido_;
  try {
    const [d, prev] = await Promise.all([
      datosDe(area_, periodo_, ref_),
      detalle_ ? datosDe(area_, periodo_, refMovida(-1)).catch(() => null) : Promise.resolve(null),
    ]);
    if (yo !== pedido_ || !container_) return;
    datos_ = d; previo_ = prev;
    pintar();
  } catch (err) {
    if (yo !== pedido_) return;
    console.error('[productividad]', err);
    cuerpo.innerHTML = `<div class="ds-card" style="color:#f87171;font-size:13px">No se pudo cargar: ${esc(err.message)}</div>`;
  }
}

function pintar() {
  if (detalle_) return pintarFicha();
  const cuerpo = container_?.querySelector('#pd-cuerpo');
  if (!cuerpo || !datos_) return;
  const a = AREAS[area_];
  const porPersona = porPersonaActual();
  const filas = agrupar(datos_, area_, porPersona);
  const unidadTxt = unidadDe(porPersona);
  // El resumen cuenta cada orden una vez: por pareja (por técnico, los dos
  // integrantes suman la misma orden)
  const filasResumen = porPersona && area_ !== 'fact' ? agrupar(datos_, area_, false) : filas;
  const unidadResumen = area_ === 'fact' ? 'técnico' : 'pareja';
  const vacio = !datos_.recs.length && !filas.length;
  const metaUnidades = periodo_ !== 'dia' && !vacio;

  cuerpo.innerHTML = `
    ${resumenHtml(filasResumen, a, unidadResumen)}
    ${metaUnidades ? `
      <div class="ds-card pd-graf-card">
        <div class="pd-graf-cab">
          <div>
            <div class="ds-sec" style="margin:0">Promedio por ${unidadResumen}, por día</div>
            <div style="font-size:11.5px;color:var(--text-3);margin-top:3px">${area_ === 'caract' ? (medida_ === 'ret' ? 'Retiros' : 'Instalaciones') : cap(a.que)} contra la meta diaria</div>
          </div>
          ${medidaHtml()}
        </div>
        <div class="pd-graf" id="pd-graf"></div>
        <details class="pd-tabla-dia">
          <summary>Ver por día</summary>
          <div id="pd-tabla-dia"></div>
        </details>
      </div>` : ''}
    <div class="pd-lista-cab">
      <div class="ds-sec" style="margin:0">Por ${unidadTxt}</div>
      ${area_ !== 'fact' ? `<div class="cambios-tabs pd-modo">
        <button class="cambios-tab${modo_ === 'pareja' ? ' active' : ''}" data-modo="pareja">Pareja</button>
        <button class="cambios-tab${modo_ === 'tecnico' ? ' active' : ''}" data-modo="tecnico">Técnico</button>
      </div>` : ''}
    </div>
    ${vacio ? `<div class="ds-card" style="text-align:center;color:var(--text-3);font-size:13px;padding:26px 16px">No hay trabajo registrado en este periodo.</div>`
            : `<div class="pd-lista">${filas.map((f, i) => filaHtml(f, i, a, porPersona)).join('')}</div>
               <div class="pd-toca">Toca ${porPersona ? 'un técnico' : 'una pareja'} para ver su ficha completa.</div>`}
    <div class="pd-nota">La meta se cuenta por cada día trabajado (con al menos ${area_ === 'caract' ? 'una instalación o un retiro' : area_ === 'fact' ? 'una cerrada' : 'una realizada'}): ${porPersona ? 'un técnico' : 'una pareja'} que no salió no baja el cumplimiento.${porPersona && area_ !== 'fact' ? ' Por técnico, cada integrante suma lo de su pareja ese día (quién iba sale de la revisión del vehículo y de quién marcó).' : ''}${area_ === 'caract' ? ' Instalación = lograda en algún punto (titular o suplente).' : ''}</div>
    ${vacio ? '' : `<button class="btn-action outline" id="pd-excel" style="width:100%;margin-top:12px">${svg(ICO.bajar, 15)}Descargar Excel</button>`}`;

  cuerpo.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { modo_ = b.dataset.modo; pintar(); });
  cuerpo.querySelectorAll('[data-med]').forEach(b => b.onclick = () => { medida_ = b.dataset.med; pintar(); });
  cuerpo.querySelectorAll('.pd-fila[data-i]').forEach(el => {
    const abrir = () => abrirFicha(filas[Number(el.dataset.i)].nombre, porPersona);
    el.onclick = abrir;
    el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } };
  });
  cuerpo.querySelector('#pd-excel')?.addEventListener('click', () => descargarExcel(filas, porPersona));
  const g = cuerpo.querySelector('#pd-graf');
  if (g) {
    const serie = serieEquipo(filasResumen, medida_);
    const meta = metaDe(area_, medida_);
    grafica(g, {
      color: a.color, meta,
      items: serie.map(s => ({
        marca: marcaDia(s.fecha, serie.length), v: s.prom,
        tip: [s.unidades ? `${dec(s.prom)} por ${unidadResumen}` : 'Sin trabajo', `${fechaLarga(s.clave)}${esHoyClave(s.clave) ? ' · hoy, en curso' : ''}`,
          s.unidades ? `${num(s.total)} en total · ${s.unidades} ${s.unidades === 1 ? unidadResumen : unidadesDe(area_ === 'fact')} · meta ${meta}` : `Meta ${meta}`],
      })),
      aria: `Promedio por ${unidadResumen} cada día contra la meta de ${meta}`,
    });
    tablaEquipo(cuerpo.querySelector('#pd-tabla-dia'), serie, unidadResumen);
  }
}

const medidaHtml = () => area_ === 'caract' ? `<div class="cambios-tabs pd-medida">
    <button class="cambios-tab${medida_ === 'inst' ? ' active' : ''}" data-med="inst">Instalaciones</button>
    <button class="cambios-tab${medida_ === 'ret' ? ' active' : ''}" data-med="ret">Retiros</button>
  </div>` : '';

function marcaDia(fecha, n) {
  if (n <= 8) return `${DIA_CORTO[fecha.getDay()]} ${fecha.getDate()}`;
  const cada = n <= 16 ? 2 : 5;
  return fecha.getDate() === 1 || fecha.getDate() % cada === 0 ? String(fecha.getDate()) : '';
}

function resumenHtml(filas, a, unidadTxt) {
  const jornadas = filas.reduce((s, f) => s + f.diasN, 0);
  const jTxt = `${num(jornadas)} jornada${jornadas === 1 ? '' : 's'} de ${unidadTxt}`;
  if (area_ === 'caract') {
    const inst = filas.reduce((s, f) => s + f.inst, 0), ret = filas.reduce((s, f) => s + f.ret, 0);
    const mI = filas.reduce((s, f) => s + f.metaInst, 0), mR = filas.reduce((s, f) => s + f.metaRet, 0);
    return `
      <div class="ds-pcard ${a.clase}" style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <div class="ds-pcard-lbl">Cumplimiento de la meta</div>
          <div class="ds-pcard-badge">${esc(jTxt)}</div>
        </div>
        ${lineaMeta('Instalaciones', inst, mI, metas().caractInst)}
        ${lineaMeta('Retiros', ret, mR, metas().caractRet)}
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
      <div style="font-size:12.5px;color:rgba(255,255,255,.85);margin-top:8px;line-height:1.45">${num(n)} ${esc(a.que)} de ${num(m)} · ${esc(jTxt)}${jornadas ? ` · promedio ${dec(prom)} al día` : ''}</div>
      <div class="ds-bar on-grad" style="margin-top:12px;height:6px"><i style="width:${m ? Math.min(100, Math.round(n / m * 100)) : 0}%"></i></div>
    </div>`;
}

function lineaMeta(t, n, m, metaDia) {
  return `
    <div style="margin-top:12px">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">
        <span style="font-size:13px;color:rgba(255,255,255,.85)">${t} <span style="font-size:11px;color:rgba(255,255,255,.6)">· meta ${metaDia} al día</span></span>
        <span style="font-size:17px;font-weight:700;color:#fff">${num(n)} / ${num(m)}${m ? ` <span style="font-size:12px;font-weight:600;color:rgba(255,255,255,.8)">${pctTxt(n / m)}</span>` : ''}</span>
      </div>
      <div class="ds-bar on-grad" style="margin-top:6px;height:6px"><i style="width:${m ? Math.min(100, Math.round(n / m * 100)) : 0}%"></i></div>
    </div>`;
}

function barra(p, color) {
  return `<div class="ds-bar pd-barra"><i style="width:${Math.min(100, Math.round(p * 100))}%;background:${color}"></i></div>`;
}

function filaHtml(f, i, a, porPersona) {
  const cumplida = f.p >= 1 && (f.meta || f.metaInst);
  const sub = [
    f.personas.length && area_ !== 'fact' ? f.personas.slice(0, 4).join(' · ') + (f.personas.length > 4 ? ' …' : '') : '',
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
    <div class="pd-fila pd-tocable" data-i="${i}" role="button" tabindex="0" aria-label="Ver ficha de ${esc(f.nombre)}">
      <div class="pd-fila-top">
        <div class="pd-pos">${i + 1}</div>
        <div class="pd-nom">
          <div class="pd-nom-t">${esc(f.nombre)}${cumplida ? `<span class="estado-badge ok pd-ok">${svg(ICO.check, 11)}Meta cumplida</span>` : ''}</div>
          ${sub ? `<div class="pd-nom-s">${esc(sub)}</div>` : ''}
          ${!f.dias.size ? '<div class="pd-nom-s">Sin realizadas todavía</div>' : ''}
        </div>
        <div class="pd-der">${derecha}</div>
        <div class="pd-chev">${svg(ICO.der, 16)}</div>
      </div>
      ${cuerpo}
    </div>`;
}

// ── Ficha de una pareja o técnico ─────────────────
async function abrirFicha(nombre, porPersona) {
  detalle_ = { nombre, porPersona };
  const cuerpo = container_?.querySelector('#pd-cuerpo');
  if (!cuerpo) return;
  cuerpo.innerHTML = cargando();
  document.getElementById('content-area')?.scrollTo?.({ top: 0 });
  const yo = ++pedido_;
  try {
    const prev = await datosDe(area_, periodo_, refMovida(-1)).catch(() => null);
    if (yo !== pedido_ || !detalle_) return;
    previo_ = prev;
  } catch { previo_ = null; }
  pintarFicha();
}

function cerrarFicha() {
  detalle_ = null;
  pintar();
  document.getElementById('content-area')?.scrollTo?.({ top: 0 });
}

const iniciales = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();

// Horario por día: primera y última marcada, y cuántas en ese lapso
function horarioDe(recs) {
  const porDia = new Map();
  recs.forEach(r => { if (!r.ms) return; const l = porDia.get(r.dia) || []; l.push(r.ms); porDia.set(r.dia, l); });
  const dias = [...porDia.entries()].map(([dia, l]) => { l.sort((a, b) => a - b); return { dia, primera: minutosDelDia(l[0]), ultima: minutosDelDia(l[l.length - 1]), n: l.length }; });
  const conLapso = dias.filter(d => d.n >= 2 && d.ultima > d.primera);
  const horas = conLapso.reduce((s, d) => s + (d.ultima - d.primera) / 60, 0);
  const media = k => dias.length ? dias.reduce((s, d) => s + d[k], 0) / dias.length : null;
  return {
    porDia: new Map(dias.map(d => [d.dia, d])),
    inicio: media('primera'), fin: media('ultima'),
    ritmo: horas >= 0.5 ? conLapso.reduce((s, d) => s + d.n, 0) / horas : null,
  };
}

function pintarFicha() {
  const cuerpo = container_?.querySelector('#pd-cuerpo');
  if (!cuerpo || !datos_ || !detalle_) return;
  const a = AREAS[area_];
  const { nombre, porPersona } = detalle_;
  const unidad = unidadDe(porPersona);
  const filas = agrupar(datos_, area_, porPersona);
  const pos = filas.findIndex(f => f.nombre === nombre);
  const f = filas[pos];
  const volver = `<button class="pd-volver" id="pd-volver">${svg(ICO.izq, 16)}<span>${porPersona ? 'Todos los técnicos' : 'Todas las parejas'}</span></button>`;
  if (!f) {
    cuerpo.innerHTML = `${volver}<div class="ds-card" style="text-align:center;color:var(--text-3);font-size:13px;padding:26px 16px">${esc(nombre)} no tiene trabajo registrado en este periodo.</div>`;
    cuerpo.querySelector('#pd-volver').onclick = cerrarFicha;
    return;
  }
  const esCr = area_ === 'caract';
  const metaDia = metaDe(area_, 'inst');
  const diasTrab = f.dias.size;
  // Equipo (mismo tipo de unidad): promedio por jornada
  const jornadasEq = filas.reduce((s, x) => s + x.dias.size, 0);
  const promEq = k => jornadasEq ? filas.reduce((s, x) => s + x[k], 0) / jornadasEq : 0;
  const promSujeto = k => diasTrab ? f[k] / diasTrab : 0;
  // Periodo anterior
  let delta = null, pPrev = null;
  if (previo_ && periodo_ !== 'dia') {
    const fp = agrupar(previo_, area_, porPersona).find(x => x.nombre === nombre);
    if (fp && fp.dias.size) { pPrev = fp.p; delta = Math.round((f.p - fp.p) * 100); }
  }
  const deltaHtml = periodo_ === 'dia' ? '' : delta == null
    ? `<div class="pd-delta">Sin trabajo ${esc(periodoAnteriorTxt())} para comparar</div>`
    : `<div class="pd-delta">${delta === 0 ? `Igual que ${esc(periodoAnteriorTxt())}` : `<b>${svg(delta > 0 ? ICO.subir : ICO.bajarF, 13)}${Math.abs(delta)} punto${Math.abs(delta) === 1 ? '' : 's'}</b> ${delta > 0 ? 'arriba' : 'abajo'} ${esc(delPeriodoAnterior())}`} (${pctTxt(pPrev)})</div>`;
  // Días con meta
  const diasMeta = k => [...f.porDia.values()].filter(pd => valorDia(pd, k) >= metaDe(area_, k)).length;
  // Mejor día
  const mejor = [...f.porDia.entries()].map(([dia, pd]) => ({ dia, v: valorDia(pd, 'inst') })).sort((x, y) => y.v - x.v)[0];
  const hor = horarioDe(f.recs);
  const extras = (datos_.extras || []).filter(r => porPersona ? r.personas.includes(nombre) : r.unidad === nombre);

  const comparar = (v, eq) => {
    if (!eq) return '';
    const dif = v - eq;
    if (Math.abs(dif) < 0.05) return 'igual que el equipo';
    return `${dec(Math.abs(dif))} ${dif > 0 ? 'arriba' : 'abajo'} del equipo (${dec(eq)})`;
  };
  const kpi = (lbl, valor, sub, extra = '') => `<div class="pd-kpi"><div class="pd-kpi-l">${lbl}</div><div class="pd-kpi-v">${valor}</div>${sub ? `<div class="pd-kpi-s">${sub}</div>` : ''}${extra}</div>`;
  const kpis = esCr ? [
    kpi('Instalaciones al día', dec(promSujeto('inst')), esc(comparar(promSujeto('inst'), promEq('inst')))),
    kpi('Retiros al día', dec(promSujeto('ret')), esc(comparar(promSujeto('ret'), promEq('ret')))),
    kpi('Días con meta de instalaciones', `${diasMeta('inst')}<span class="pd-kpi-de"> de ${diasTrab}</span>`, `Retiros: ${diasMeta('ret')} de ${diasTrab} días con la meta`),
    kpi('Horario', hor.inicio != null ? `${esc(horaTxt(hor.inicio))}` : '—', hor.fin != null ? `a ${esc(horaTxt(hor.fin))} en promedio${hor.ritmo ? ` · ${dec(hor.ritmo)} por hora` : ''}` : ''),
  ] : [
    kpi('Promedio al día', dec(promSujeto('n')), esc(comparar(promSujeto('n'), promEq('n')))),
    kpi('Días con la meta', `${diasMeta('inst')}<span class="pd-kpi-de"> de ${diasTrab}</span>`, `meta ${metaDia} al día`),
    kpi('Mejor día', mejor ? num(mejor.v) : '—', mejor ? esc(fechaLarga(mejor.dia)) : ''),
    kpi('Ritmo', hor.ritmo ? `${dec(hor.ritmo)}<span class="pd-kpi-de"> por hora</span>` : '—', hor.inicio != null ? `${esc(horaTxt(hor.inicio))} a ${esc(horaTxt(hor.fin))} en promedio` : ''),
  ];

  const cabNumeros = esCr
    ? `${num(f.inst)} de ${num(f.metaInst)} instalaciones · ${num(f.ret)} de ${num(f.metaRet)} retiros`
    : `${num(f.n)} ${esc(a.que)} de ${num(f.meta)}`;
  const sub = porPersona
    ? (area_ === 'fact' ? 'Técnico de Factibilidades' : `${f.personas.length > 1 ? 'Parejas' : 'Pareja'}: ${f.personas.join(', ')}`)
    : (f.personas.length ? f.personas.join(' · ') : 'Sin integrantes registrados');

  cuerpo.innerHTML = `
    ${volver}
    <div class="ds-pcard ${a.clase} pd-ficha-cab">
      <div class="pd-ficha-top">
        <div class="pd-avatar">${esc(iniciales(nombre))}</div>
        <div style="flex:1;min-width:0">
          <div class="pd-ficha-nom">${esc(nombre)}</div>
          <div class="pd-ficha-sub">${esc(sub)}</div>
        </div>
        ${filas.length > 1 ? `<div class="ds-pcard-badge" style="flex-shrink:0">Puesto ${pos + 1} de ${filas.length}</div>` : ''}
      </div>
      <div class="pd-ficha-pct">${(f.meta || f.metaInst) ? pctTxt(f.p) : '—'}<span>${esCr ? 'de la meta (promedio)' : 'de la meta'}</span></div>
      <div class="pd-ficha-num">${diasTrab ? `${cabNumeros} · ${diasTrab} día${diasTrab === 1 ? '' : 's'} trabajado${diasTrab === 1 ? '' : 's'}` : `Todavía sin ${esCr ? 'instalaciones ni retiros' : esc(a.que)} ${periodo_ === 'dia' ? 'este día' : 'en este periodo'}`}</div>
      ${deltaHtml}
      ${esCr ? `${lineaMeta('Instalaciones', f.inst, f.metaInst, metas().caractInst)}${lineaMeta('Retiros', f.ret, f.metaRet, metas().caractRet)}`
             : `<div class="ds-bar on-grad" style="margin-top:12px;height:6px"><i style="width:${Math.min(100, Math.round(f.p * 100))}%"></i></div>`}
    </div>
    <div class="pd-kpis">${kpis.join('')}</div>
    ${periodo_ !== 'dia' ? `
      <div class="ds-card pd-graf-card">
        <div class="pd-graf-cab">
          <div>
            <div class="ds-sec" style="margin:0">Día por día</div>
            <div style="font-size:11.5px;color:var(--text-3);margin-top:3px">${esCr ? (medida_ === 'ret' ? 'Retiros' : 'Instalaciones') : cap(a.que)} contra la meta y el promedio del equipo</div>
          </div>
          ${medidaHtml()}
        </div>
        <div class="pd-leyenda">
          <span><i class="pd-ley-col" style="background:${a.color}"></i>${esc(nombre)}</span>
          <span><i class="pd-ley-lin"></i>Promedio del equipo</span>
          <span><i class="pd-ley-meta"></i>Meta</span>
        </div>
        <div class="pd-graf" id="pd-graf-ficha"></div>
      </div>` : ''}
    <div class="ds-card pd-graf-card">
      <div class="ds-sec" style="margin:0">Horas de trabajo</div>
      <div style="font-size:11.5px;color:var(--text-3);margin-top:3px">A qué hora marcaron lo realizado${periodo_ === 'dia' ? '' : ' en el periodo'}</div>
      <div class="pd-graf" id="pd-graf-horas"></div>
      ${hor.inicio != null ? `<div class="pd-horario">
        <div><span>Primera del día</span><b>${esc(horaTxt(hor.inicio))}</b></div>
        <div><span>Última del día</span><b>${esc(horaTxt(hor.fin))}</b></div>
        <div><span>Ritmo</span><b>${hor.ritmo ? `${dec(hor.ritmo)} por hora` : '—'}</b></div>
      </div><div class="pd-nota" style="margin-top:8px">${periodo_ === 'dia' ? 'Hora de la primera y la última marcada del día.' : 'Promedio de los días trabajados: hora de la primera y la última marcada.'}</div>` : ''}
    </div>
    ${calidadHtml(f, extras, a)}
    ${aporteHtml(f, porPersona, a)}
    <div class="ds-card">
      <div class="ds-sec" style="margin:0 0 6px">Por día</div>
      ${tablaFicha(f, hor)}
    </div>`;

  cuerpo.querySelector('#pd-volver').onclick = cerrarFicha;
  cuerpo.querySelectorAll('[data-med]').forEach(b => b.onclick = () => { medida_ = b.dataset.med; pintarFicha(); });
  const gf = cuerpo.querySelector('#pd-graf-ficha');
  if (gf) {
    const eq = serieEquipo(filas, medida_);
    const meta = metaDe(area_, medida_);
    grafica(gf, {
      color: a.color, meta,
      items: eq.map(s => {
        const v = valorDia(f.porDia.get(s.clave), medida_);
        const trabajo = f.porDia.has(s.clave);
        return {
          marca: marcaDia(s.fecha, eq.length), v, l: s.unidades ? s.prom : null,
          tip: [trabajo ? `${num(v)} ${esCr ? (medida_ === 'ret' ? 'retiros' : 'instalaciones') : a.que}` : 'No trabajó',
            `${fechaLarga(s.clave)}${esHoyClave(s.clave) ? ' · hoy, en curso' : ''}`,
            s.unidades ? `Equipo: ${dec(s.prom)} por ${unidad} · meta ${meta}` : `Meta ${meta}`],
        };
      }),
      aria: `${nombre}: ${esCr ? (medida_ === 'ret' ? 'retiros' : 'instalaciones') : a.que} cada día contra la meta de ${meta} y el promedio del equipo`,
    });
  }
  const gh = cuerpo.querySelector('#pd-graf-horas');
  if (gh) pintarHoras(gh, f.recs, a);
}

// Horas: cuántas se marcaron en cada hora del día
function pintarHoras(el, recs, a) {
  const cuenta = new Map();
  recs.forEach(r => { if (!r.ms) return; const h = new Date(r.ms).getHours(); cuenta.set(h, (cuenta.get(h) || 0) + 1); });
  if (!cuenta.size) { el.innerHTML = '<div class="pd-nota">Sin horas registradas.</div>'; return; }
  const hs = [...cuenta.keys()];
  const desde = Math.min(7, ...hs), hasta = Math.max(17, ...hs);
  const items = [];
  const que = area_ === 'caract' ? 'instalaciones y retiros' : a.que;
  for (let h = desde; h <= hasta; h++) {
    const v = cuenta.get(h) || 0;
    const ini = horaTxt(h * 60), fin = horaTxt((h + 1) * 60);
    items.push({ marca: (h - desde) % 2 === 0 ? String(h > 12 ? h - 12 : h) : '', v, tip: [`${num(v)} ${que}`, `De ${ini} a ${fin}`] });
  }
  grafica(el, { color: a.color, meta: null, items, H: 140, aria: `Cuántas se marcaron en cada hora del día, de ${desde} a ${hasta} horas` });
}

// Barra apilada (tonos del color del área, de más a menos) con su leyenda
function apilada(partes, color) {
  const total = partes.reduce((s, p) => s + p.n, 0);
  if (!total) return '<div class="pd-nota" style="margin-top:6px">Sin datos.</div>';
  const tonos = [1, .62, .38, .2];
  partes = partes.filter(p => !p.opcional || p.n > 0);
  const vis = partes.filter(p => p.n > 0);
  return `
    <div class="pd-apilada" role="img" aria-label="${esc(partes.map(p => `${p.t}: ${p.n}`).join(', '))}">
      ${vis.map(p => `<i style="flex:${p.n};background:${color};opacity:${tonos[partes.indexOf(p)] ?? .2}"></i>`).join('')}
    </div>
    <div class="pd-apilada-ley">
      ${partes.map((p, i) => `<div><span><i style="background:${color};opacity:${tonos[i] ?? .2}"></i>${esc(p.t)}</span><b>${num(p.n)}<em>${Math.round(p.n / total * 100)}%</em></b></div>`).join('')}
    </div>`;
}

function calidadHtml(f, extras, a) {
  let bloques = [];
  if (area_ === 'cambios') {
    const aprob = f.recs.filter(r => r.estado === 'aprobada').length;
    const visitas = extras.filter(r => r.tipo === 'visita').length;
    const efect = f.n + visitas ? f.n / (f.n + visitas) : 0;
    bloques.push(`<div class="pd-cal-t">Revisión de la oficina</div>${apilada([{ t: 'Aprobadas', n: aprob }, { t: 'Por confirmar', n: f.n - aprob }], a.color)}`);
    bloques.push(`<div class="pd-cal-t">Visitas sin poder cambiar</div>
      <div class="pd-cal-fila"><span>Visitas</span><b>${num(visitas)}</b></div>
      <div class="pd-cal-fila"><span>Efectividad (realizadas de lo que visitaron)</span><b>${f.n + visitas ? pctTxt(efect) : '—'}</b></div>`);
  } else if (area_ === 'caract') {
    const inst = f.recs.filter(r => r.tipo === 'inst');
    const sinLograr = extras.filter(r => r.tipo === 'sinlograr').length;
    bloques.push(`<div class="pd-cal-t">Dónde se logró la instalación</div>${apilada([
      { t: NIVELES.titular, n: inst.filter(r => r.nivel === 'titular').length },
      { t: NIVELES.suplente1, n: inst.filter(r => r.nivel === 'suplente1').length },
      { t: NIVELES.suplente2, n: inst.filter(r => r.nivel === 'suplente2').length },
      { t: 'Sin lograr (solo visitas)', n: sinLograr }], a.color)}`);
    const rets = f.recs.filter(r => r.tipo === 'ret');
    bloques.push(`<div class="pd-cal-t">Retiros</div>${apilada([{ t: 'Retirados', n: rets.filter(r => r.retirado).length }, { t: 'No se pudo retirar', n: rets.filter(r => !r.retirado).length }], a.color)}`);
  } else {
    bloques.push(`<div class="pd-cal-t">Resultado</div>${apilada([{ t: 'Factibles', n: f.factibles }, { t: 'No factibles', n: f.noFactibles }, { t: 'Sin resultado', n: Math.max(0, f.n - f.factibles - f.noFactibles), opcional: true }], a.color)}`);
    const conVisita = f.recs.filter(r => r.conVisita).length;
    bloques.push(`<div class="pd-cal-t">Visitas previas</div>
      <div class="pd-cal-fila"><span>Cerradas después de una visita sin acceso</span><b>${num(conVisita)}</b></div>`);
  }
  return `<div class="ds-card"><div class="ds-sec" style="margin:0">Detalle del trabajo</div>${bloques.map(b => `<div class="pd-cal">${b}</div>`).join('')}</div>`;
}

function aporteHtml(f, porPersona, a) {
  if (area_ === 'fact') return '';
  const lista = new Map();
  if (porPersona) {
    // Parejas en que trabajó: días y lo realizado con cada una
    f.recs.forEach(r => { const x = lista.get(r.unidad) || { n: 0, dias: new Set() }; x.n++; x.dias.add(r.dia); lista.set(r.unidad, x); });
  } else {
    // Quién marcó lo realizado (en el teléfono)
    f.recs.forEach(r => { const k = r.marco || 'Sin nombre'; const x = lista.get(k) || { n: 0, dias: new Set() }; x.n++; x.dias.add(r.dia); lista.set(k, x); });
  }
  const filas = [...lista.entries()].sort((x, y) => y[1].n - x[1].n);
  const total = filas.reduce((s, [, x]) => s + x.n, 0) || 1;
  const propias = porPersona ? f.recs.filter(r => r.marco === f.nombre).length : 0;
  return `
    <div class="ds-card">
      <div class="ds-sec" style="margin:0">${porPersona ? 'Parejas en que trabajó' : 'Quién marcó lo realizado'}</div>
      <div style="font-size:11.5px;color:var(--text-3);margin-top:3px">${porPersona ? `Marcadas desde su teléfono: ${num(propias)} de ${num(f.recs.length)}` : 'Desde el teléfono de cada integrante'}</div>
      <div class="pd-aporte">
        ${filas.map(([n, x]) => `
          <div>
            <div class="pd-mini"><span>${esc(n)}${porPersona ? ` · ${x.dias.size} día${x.dias.size === 1 ? '' : 's'}` : ''}</span><b>${num(x.n)}</b></div>
            <div class="ds-bar pd-barra" style="margin-top:5px"><i style="width:${Math.round(x.n / total * 100)}%;background:${a.color}"></i></div>
          </div>`).join('')}
      </div>
    </div>`;
}

function tablaFicha(f, hor) {
  const esCr = area_ === 'caract';
  const ok = (v, m) => v >= m ? `<span class="pd-ok-ico" title="Cumplió la meta">${svg(ICO.check, 12)}</span>` : '';
  const dias = diasDelPeriodo().map(d => claveDia(d)).filter(k => f.porDia.has(k)).reverse();
  if (!dias.length) return '<div class="pd-nota">Sin días trabajados en este periodo.</div>';
  return `
    <table class="pd-tabla">
      <thead><tr><th>Día</th>${esCr ? '<th>Inst.</th><th>Ret.</th>' : `<th>${cap(AREAS[area_].que)}</th>`}<th>Primera</th><th>Última</th></tr></thead>
      <tbody>${dias.map(k => {
        const pd = f.porDia.get(k), h = hor.porDia.get(k);
        return `<tr>
          <td>${esc(fechaCorta(k))}${esHoyClave(k) ? ' <span class="pd-hoy">hoy</span>' : ''}</td>
          ${esCr ? `<td>${ok(pd.inst, metas().caractInst)}${num(pd.inst)}</td><td>${ok(pd.ret, metas().caractRet)}${num(pd.ret)}</td>`
                 : `<td>${ok(pd.n, metaDe(area_))}${num(pd.n)}</td>`}
          <td>${h ? esc(horaTxt(h.primera)) : '—'}</td><td>${h ? esc(horaTxt(h.ultima)) : '—'}</td></tr>`;
      }).join('')}</tbody>
    </table>
    <div class="pd-nota" style="margin-top:8px"><span class="pd-ok-ico">${svg(ICO.check, 12)}</span> = cumplió la meta del día.</div>`;
}

// ── Gráfica de columnas (con meta y, si se da, la línea del equipo) ──
// items: [{ marca, v, l?, tip: [valor, línea, línea] }]
function grafica(el, { items, meta, color, H = 176, aria = '' }) {
  const W = Math.max(280, Math.round(el.clientWidth || 320));
  const pl = 26, pr = meta ? 52 : 10, pt = 14, pb = 24;
  const conLinea = items.some(it => it.l != null);
  const maxV = Math.max(meta ? meta * 1.2 : 0, ...items.map(it => it.v), ...items.map(it => it.l || 0), 1);
  const paso = maxV <= 6 ? 2 : maxV <= 12 ? 4 : maxV <= 30 ? 10 : maxV <= 60 ? 20 : Math.ceil(maxV / 3 / 10) * 10;
  const top = Math.ceil(maxV / paso) * paso;
  const y = v => pt + (H - pt - pb) * (1 - v / top);
  const n = items.length, slot = (W - pl - pr) / n, bw = Math.min(24, slot * 0.62);
  const cx = i => pl + slot * i + slot / 2;
  const partes = [];
  for (let v = 0; v <= top; v += paso) {
    partes.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.07)" stroke-width="1"/>`,
      `<text x="${pl - 6}" y="${y(v) + 3.5}" text-anchor="end" class="pd-eje">${v}</text>`);
  }
  items.forEach((it, i) => {
    if (it.v > 0) {
      const y0 = y(0), y1 = y(it.v), x0 = cx(i) - bw / 2, r = Math.min(4, (y0 - y1), bw / 2);
      partes.push(`<path class="pd-col" data-i="${i}" fill="${color}" d="M${x0},${y0} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x0 + bw - r} Q${x0 + bw},${y1} ${x0 + bw},${y1 + r} V${y0} Z"/>`);
    }
    if (it.marca) partes.push(`<text x="${cx(i)}" y="${H - 7}" text-anchor="middle" class="pd-eje">${esc(it.marca)}</text>`);
  });
  // Meta: línea punteada sobre las columnas, con su nombre y número al final
  if (meta) partes.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(meta)}" y2="${y(meta)}" stroke="rgba(255,255,255,.55)" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    `<text x="${W - pr + 6}" y="${y(meta) + 4}" class="pd-meta-txt">Meta ${meta}</text>`);
  // Promedio del equipo: línea de 2px con puntos (anillo del color del fondo)
  if (conLinea) {
    let tramo = [];
    const tramos = [];
    items.forEach((it, i) => { if (it.l != null) tramo.push(`${cx(i)},${y(it.l)}`); else if (tramo.length) { tramos.push(tramo); tramo = []; } });
    if (tramo.length) tramos.push(tramo);
    tramos.forEach(t => { if (t.length > 1) partes.push(`<polyline points="${t.join(' ')}" fill="none" stroke="${GRIS}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`); });
    items.forEach((it, i) => { if (it.l != null) partes.push(`<circle cx="${cx(i)}" cy="${y(it.l)}" r="4" fill="${GRIS}" stroke="${SUPERFICIE}" stroke-width="2"/>`); });
  }
  // Zonas para tocar: todo el alto del día (más fácil que atinarle a la columna)
  items.forEach((it, i) => partes.push(`<rect class="pd-hit" data-i="${i}" x="${pl + slot * i}" y="${pt}" width="${slot}" height="${H - pt - pb}" fill="transparent" tabindex="0"/>`));
  el.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${partes.join('')}</svg><div class="pd-tip" hidden></div>`;

  const tip = el.querySelector('.pd-tip');
  const mostrar = i => {
    const it = items[i];
    el.querySelectorAll('.pd-col').forEach(c => c.classList.toggle('on', c.dataset.i === String(i)));
    tip.textContent = '';
    (it.tip || []).forEach((t, k) => { const dv = document.createElement('div'); dv.className = k ? 'pd-tip-l' : 'pd-tip-v'; dv.textContent = t; tip.appendChild(dv); });
    tip.hidden = false;
    const tw = tip.offsetWidth || 150;
    tip.style.left = `${Math.max(0, Math.min(W - tw, cx(i) - tw / 2))}px`;
    tip.style.top = `${Math.max(0, y(Math.max(it.v, it.l || 0, meta || 0)) - (tip.offsetHeight || 54) - 8)}px`;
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

function tablaEquipo(el, serie, unidad) {
  if (!el) return;
  const filas = serie.slice().reverse();
  el.innerHTML = `
    <table class="pd-tabla">
      <thead><tr><th>Día</th><th>Total</th><th>${unidad === 'técnico' ? 'Técnicos' : 'Parejas'}</th><th>Promedio</th></tr></thead>
      <tbody>${filas.map(s => `<tr>
        <td>${DIA_CORTO[s.fecha.getDay()]} ${s.fecha.getDate()}/${s.fecha.getMonth() + 1}</td>
        <td>${num(s.total)}</td><td>${s.unidades || '—'}</td>
        <td>${s.unidades ? dec(s.prom) : '—'}</td></tr>`).join('')}</tbody>
    </table>`;
}

// ── Excel ─────────────────────────────────────────
async function descargarExcel(filas, porPersona) {
  if (!await xlsxListo()) return;
  const a = AREAS[area_];
  const col = porPersona ? 'Técnico' : 'Pareja';
  const resumen = filas.map(f => {
    const base = { [col]: f.nombre };
    if (area_ !== 'fact') base[porPersona ? 'Parejas' : 'Integrantes'] = f.personas.join(', ');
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
    const hor = horarioDe(f.recs);
    base['Primera del día (promedio)'] = hor.inicio != null ? horaTxt(hor.inicio) : '';
    base['Última del día (promedio)'] = hor.fin != null ? horaTxt(hor.fin) : '';
    base['Ritmo por hora'] = hor.ritmo ? Math.round(hor.ritmo * 10) / 10 : '';
    return base;
  });
  const porDia = [];
  filas.forEach(f => {
    const hor = horarioDe(f.recs);
    [...f.porDia.entries()].sort().forEach(([dia, v]) => {
      const r = { 'Día': dia.split('-').reverse().join('/'), [col]: f.nombre };
      if (area_ === 'caract') Object.assign(r, { 'Instalaciones': v.inst, 'Retiros': v.ret });
      else r[cap(a.que)] = v.n;
      const h = hor.porDia.get(dia);
      r['Primera'] = h ? horaTxt(h.primera) : '';
      r['Última'] = h ? horaTxt(h.ultima) : '';
      porDia.push(r);
    });
  });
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
    h1['!cols'] = cab.map(k => ({ wch: Math.max(12, k.length + 2, (k === 'Integrantes' || k === 'Parejas') ? 36 : 0) }));
  }
  XLSX.utils.book_append_sheet(wb, h1, 'Resumen');
  XLSX.utils.book_append_sheet(wb, hoja(porDia, 'Sin trabajo en el periodo'), 'Por día');
  const { ini } = rangoDe(periodo_, ref_);
  const sufijo = periodo_ === 'mes' ? `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}` : `${periodo_ === 'semana' ? 'semana_' : ''}${claveDia(ini)}`;
  const nombreArea = a.nombre.normalize('NFD').replace(/[^\w]+/g, '');
  XLSX.writeFile(wb, `Productividad_${nombreArea}${porPersona && area_ !== 'fact' ? '_tecnicos' : ''}_${sufijo}.xlsx`);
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
