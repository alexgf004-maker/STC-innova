/**
 * js/views/productividad.js
 * Productividad (solo oficina): lo realizado contra la meta diaria de cada
 * área, por día, semana o mes. Pensada para leerse rápido: cada vista empieza
 * con "Lo importante" en frases (quién cumple, quién va más lejos de la meta,
 * quién mejoró o bajó) y lleva a lo mucho una gráfica sencilla.
 *   - Resumen: el equipo (por pareja; Factibilidades por técnico): lista
 *     separada en "Cumplen la meta" / "Abajo de la meta" y el promedio por día.
 *   - Técnicos: cada técnico (tabla en PC, tarjetas en el teléfono), buscador y orden.
 *   - Tendencia: varias semanas/meses/días seguidos: el equipo y cada técnico.
 * Tocar una pareja o técnico abre su ficha (js/prod_ficha.js).
 *
 * Datos y conteos: js/prod_datos.js. Gráficas: js/prod_graficas.js.
 * La meta de un periodo es la meta diaria por cada día TRABAJADO: una pareja
 * que no salió no baja el cumplimiento.
 *
 * Metas: Cambios y Caracterización en metas_config/general (js/metas.js);
 * Factibilidades en factibilidades_config/general.meta (la de su módulo).
 */
import { db } from '../firebase.js';
import { toast } from '../ui.js';
import { metas, cargarMetas, guardarMetas } from '../metas.js';
import { COL_CONFIG as COL_FACT_CFG, META_DEFECTO as META_FACT_DEFECTO, guardarConfig as guardarConfigFact } from '../factibilidades_comun.js';
import { xlsxListo } from '../libs.js';
import {
  E, AREAS, PERIODOS, MESES, esc, num, dec, pctTxt, cap, claveDia, inicioDia, sumarDias, rangoDe, refMovida,
  etiquetaPeriodo, periodoAnteriorTxt, delPeriodoAnterior, fechaLarga, esHoyClave, horaTxt, marcaDia, datosDe, datosTendencia,
  periodosTendencia, metaDe, unidadDe, unidadesDe, agrupar, serieEquipo, horarioDe, calidadDe,
  extrasDe, diasConMeta,
} from '../prod_datos.js';
import { columnas, lineas, anillo, sparkline } from '../prod_graficas.js';
import { pintarFicha, anilloItem, medidaHtml, queMedida, importanteHtml, listaNombres } from '../prod_ficha.js';

const VISTAS = { resumen: 'Resumen', tecnicos: 'Técnicos', tendencia: 'Tendencia' };
const ICO = {
  meta:  '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  izq:   '<polyline points="15 18 9 12 15 6"/>',
  der:   '<polyline points="9 18 15 12 9 6"/>',
  bajar: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  cerrar:'<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  subir: '<polyline points="18 15 12 9 6 15"/>',
  bajarF:'<polyline points="6 9 12 15 18 9"/>',
  buscar:'<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
};
const svg = (p, s = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${s}" height="${s}">${p}</svg>`;
const sinAcentos = s => String(s || '').normalize('NFD').replace(/[^\x00-\x7f]/g, '').toLowerCase();
const flecha = d => d == null ? '<span class="pd-dlt">—</span>' : d === 0 ? '<span class="pd-dlt">igual</span>'
  : `<span class="pd-dlt ${d > 0 ? 'up' : 'down'}" title="${d > 0 ? 'Subió' : 'Bajó'} ${Math.abs(d)} puntos">${svg(d > 0 ? ICO.subir : ICO.bajarF, 12)}${Math.abs(d)}</span>`;
const cargandoHtml = '<div class="loading-placeholder"><div class="loading-bar"></div><div class="loading-bar short"></div><div class="loading-bar"></div></div>';
const vacioHtml = t => `<div class="ds-card" style="text-align:center;color:var(--text-3);font-size:13px;padding:26px 16px">${t}</div>`;

let container_ = null, session_ = null;
let vista_ = 'resumen', detalle_ = null, busq_ = '', orden_ = 'cumplimiento', ordenTend_ = 'mejora', verTodos_ = false;
const EN_TELEFONO = 8;   // tarjetas de técnicos que se ven antes de "Ver todos" 
let datos_ = null, previo_ = null, tend_ = null, pedido_ = 0, offResize_ = null;

// ── Pantalla ──────────────────────────────────────
export async function init(container, session) {
  limpiar();
  container_ = container; session_ = session;
  if (session.role !== 'admin' && session.role !== 'asistente') {
    container.innerHTML = '<div class="ds-view"><div class="ds-card">Esta sección es solo para la oficina.</div></div>';
    return;
  }
  try {
    E.area = localStorage.getItem('pd_area') || E.area;
    E.periodo = localStorage.getItem('pd_periodo') || E.periodo;
    vista_ = localStorage.getItem('pd_vista') || vista_;
  } catch { /* sin almacenamiento */ }
  if (!AREAS[E.area]) E.area = 'cambios';
  if (!PERIODOS[E.periodo]) E.periodo = 'semana';
  if (!VISTAS[vista_]) vista_ = 'resumen';
  E.ref = new Date(); detalle_ = null; busq_ = '';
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
      <div class="pd-vistas" id="pd-vistas" role="tablist">
        ${Object.entries(VISTAS).map(([k, t]) => `<button class="pd-vista" role="tab" data-vista="${k}">${t}</button>`).join('')}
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
  container.querySelectorAll('#pd-areas .area-tab').forEach(b => b.onclick = () => {
    if (b.dataset.area !== E.area) { E.area = b.dataset.area; detalle_ = null; guardarEleccion(); refrescar(); }
  });
  container.querySelectorAll('#pd-vistas .pd-vista').forEach(b => b.onclick = () => {
    if (b.dataset.vista !== vista_ || detalle_) { vista_ = b.dataset.vista; detalle_ = null; guardarEleccion(); refrescar(true); }
  });
  container.querySelectorAll('#pd-periodos .cambios-tab').forEach(b => b.onclick = () => {
    if (b.dataset.per !== E.periodo) { E.periodo = b.dataset.per; E.ref = new Date(); guardarEleccion(); refrescar(); }
  });
  container.querySelector('#pd-ant').onclick = () => { E.ref = refMovida(-1); refrescar(); };
  container.querySelector('#pd-sig').onclick = () => { if (!siguienteBloqueado()) { E.ref = refMovida(1); refrescar(); } };
  container.querySelector('#pd-metas').onclick = abrirMetas;

  // Repintar si cambia el ancho (no la altura: al abrir el teclado del teléfono no se pierde lo que se escribe)
  let t = 0, ancho = container.clientWidth;
  const alCambiar = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (!container_?.isConnected || Math.abs(container_.clientWidth - ancho) < 8) return;
      ancho = container_.clientWidth;
      pintar();
    }, 200);
  };
  window.addEventListener('resize', alCambiar);
  offResize_ = () => { clearTimeout(t); window.removeEventListener('resize', alCambiar); };

  await Promise.all([cargarMetas(), leerMetaFact()]);
  refrescar();
}

export function cleanup() { limpiar(); container_ = null; }

function limpiar() {
  offResize_?.(); offResize_ = null;
  datos_ = null; previo_ = null; tend_ = null; detalle_ = null;
  pedido_++;
  document.getElementById('pd-hoja-metas')?.remove();
}

function guardarEleccion() {
  try { localStorage.setItem('pd_area', E.area); localStorage.setItem('pd_periodo', E.periodo); localStorage.setItem('pd_vista', vista_); } catch { /* sin almacenamiento */ }
}

async function leerMetaFact() {
  try {
    const d = await db.collection(COL_FACT_CFG).doc('general').get();
    const m = Number(d.exists ? d.data().meta : 0);
    E.metaFact = m > 0 ? m : META_FACT_DEFECTO;
  } catch { E.metaFact = META_FACT_DEFECTO; }
}

const siguienteBloqueado = () => +rangoDe(E.periodo, refMovida(1)).ini > +inicioDia(new Date());
const subir = () => document.getElementById('content-area')?.scrollTo?.({ top: 0 });

function etiquetaNav() {
  if (vista_ !== 'tendencia' || detalle_) return etiquetaPeriodo();
  const n = periodosTendencia(E.periodo, E.ref).length;
  const { fin } = rangoDe(E.periodo, E.ref);
  const hasta = new Date(Math.min(+sumarDias(fin, -1), +inicioDia(new Date())));
  const que = E.periodo === 'dia' ? `Últimos ${n} días` : E.periodo === 'semana' ? `Últimas ${n} semanas` : `Últimos ${n} meses`;
  return E.periodo === 'mes' ? `${que}, hasta ${MESES[hasta.getMonth()]} ${hasta.getFullYear()}` : `${que}, hasta el ${hasta.getDate()} de ${MESES[hasta.getMonth()]}`;
}

async function refrescar(arriba = false) {
  if (!container_) return;
  const a = AREAS[E.area];
  container_.querySelectorAll('#pd-areas .area-tab').forEach(b => {
    const on = b.dataset.area === E.area;
    b.classList.toggle('active', on);
    Object.values(AREAS).forEach(x => b.classList.toggle(x.clase, on && x === a));
  });
  container_.querySelectorAll('#pd-vistas .pd-vista').forEach(b => {
    const on = b.dataset.vista === vista_ && !detalle_;
    b.classList.toggle('on', b.dataset.vista === vista_);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  container_.querySelectorAll('#pd-periodos .cambios-tab').forEach(b => b.classList.toggle('active', b.dataset.per === E.periodo));
  container_.querySelector('#pd-etiqueta').textContent = etiquetaNav();
  const sig = container_.querySelector('#pd-sig');
  sig.disabled = siguienteBloqueado(); sig.style.opacity = sig.disabled ? '.3' : '';
  const cuerpo = container_.querySelector('#pd-cuerpo');
  cuerpo.innerHTML = cargandoHtml;
  verTodos_ = false;
  if (arriba) subir();
  const yo = ++pedido_;
  try {
    const delPeriodo = vista_ !== 'tendencia' || !!detalle_;
    const [d, prev, tend] = await Promise.all([
      delPeriodo ? datosDe(E.area, E.periodo, E.ref) : null,
      delPeriodo && E.periodo !== 'dia' ? datosDe(E.area, E.periodo, refMovida(-1)).catch(() => null) : null,
      delPeriodo ? null : datosTendencia(E.area, E.periodo, E.ref),
    ]);
    if (yo !== pedido_ || !container_) return;
    datos_ = d; previo_ = prev; tend_ = tend;
    pintar();
  } catch (err) {
    if (yo !== pedido_) return;
    console.error('[productividad]', err);
    cuerpo.innerHTML = `<div class="ds-card" style="color:#f87171;font-size:13px">No se pudo cargar: ${esc(err.message)}</div>`;
  }
}

function pintar() {
  const cuerpo = container_?.querySelector('#pd-cuerpo');
  if (!cuerpo) return;
  if (detalle_) {
    if (!datos_) return;
    const token = pedido_;
    pintarFicha(cuerpo, {
      datos: datos_, previo: previo_, nombre: detalle_.nombre, porPersona: detalle_.porPersona,
      volverTxt: detalle_.desde === 'tendencia' ? 'Tendencia' : (detalle_.porPersona ? 'Todos los técnicos' : 'Todas las parejas'),
      alVolver: cerrarFicha, repintar: pintar, token, vigente: tk => tk === pedido_ && !!detalle_,
    });
    return;
  }
  if (vista_ === 'tendencia') { if (tend_) pintarTendencia(cuerpo); return; }
  if (!datos_) return;
  if (vista_ === 'tecnicos') pintarTecnicos(cuerpo);
  else pintarResumen(cuerpo);
}

function abrirFicha(nombre, porPersona) {
  detalle_ = { nombre, porPersona, desde: vista_ };
  refrescar(true);
}
function cerrarFicha() {
  detalle_ = null;
  refrescar(true);
}

const conectarMedida = cuerpo => cuerpo.querySelectorAll('[data-med]').forEach(b => b.onclick = () => { E.medida = b.dataset.med; pintar(); });
const totalDe = f => E.area === 'caract' ? (E.medida === 'ret' ? f.ret : f.inst) : f.n;
const metaTotalDe = f => E.area === 'caract' ? (E.medida === 'ret' ? f.metaRet : f.metaInst) : f.meta;
const pDe = f => E.area === 'caract' ? (E.medida === 'ret' ? f.pRet : f.pInst) : f.p;
const tarjeta = (titulo, sub, cuerpo, extra = '') => `<div class="ds-card pd-graf-card"><div class="pd-graf-cab"><div><div class="ds-sec" style="margin:0">${titulo}</div>${sub ? `<div class="pd-sub">${sub}</div>` : ''}</div>${extra}</div>${cuerpo}</div>`;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function tocable(el, abrir) {
  el.onclick = abrir;
  el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } };
}

// Cumplimiento del equipo (cada orden cuenta una vez: por pareja)
function cumplimientoEquipo(filas) {
  if (E.area === 'caract') {
    const mi = filas.reduce((s, f) => s + f.metaInst, 0), mr = filas.reduce((s, f) => s + f.metaRet, 0);
    return mi ? (filas.reduce((s, f) => s + f.inst, 0) / mi + filas.reduce((s, f) => s + f.ret, 0) / mr) / 2 : null;
  }
  const m = filas.reduce((s, f) => s + f.meta, 0);
  return m ? filas.reduce((s, f) => s + f.n, 0) / m : null;
}

// "Lo importante" del equipo o de los técnicos: cuántos cumplen, quién va más lejos de la meta, quién mejoró y quién bajó
function puntosClave(trabajaron, deltas, unidades, multi) {
  const out = [];
  if (!trabajaron.length) return out;
  const cumplen = trabajaron.filter(f => f.p >= 1), abajo = trabajaron.filter(f => f.p < 1);
  const n = cumplen.length;
  out.push({ tipo: n ? 'ok' : 'mal', html: `<b>${n} de ${trabajaron.length}</b> ${unidades} ${n === 1 ? 'cumple' : 'cumplen'} la meta${n ? `: ${listaNombres(cumplen.map(f => f.nombre))}` : ''}.` });
  if (abajo.length) {
    const peores = abajo.slice().sort((x, y) => x.p - y.p).slice(0, 2);
    out.push({ tipo: 'mal', html: `Más lejos de la meta: ${peores.map(f => `<b>${esc(f.nombre)}</b> (${pctTxt(f.p)})`).join(' y ')}.` });
  }
  if (multi) {
    const con = trabajaron.map(f => ({ f, d: deltas.get(f.nombre) })).filter(x => x.d != null);
    const sube = con.filter(x => x.d > 0).sort((x, y) => y.d - x.d)[0];
    const baja = con.filter(x => x.d < 0).sort((x, y) => x.d - y.d)[0];
    const pts = d => `${Math.abs(d)} punto${Math.abs(d) === 1 ? '' : 's'}`;
    if (sube) out.push({ tipo: 'sube', html: `Más mejoró: <b>${esc(sube.f.nombre)}</b>, subió ${pts(sube.d)} contra ${esc(periodoAnteriorTxt())} (ahora ${pctTxt(sube.f.p)}).` });
    if (baja) out.push({ tipo: 'baja', html: `Más bajó: <b>${esc(baja.f.nombre)}</b>, bajó ${pts(baja.d)} contra ${esc(periodoAnteriorTxt())} (ahora ${pctTxt(baja.f.p)}).` });
  }
  return out;
}

const grupoHtml = (titulo, lista, fila) => lista.length ? `
  <div class="pd-lista-cab"><div class="ds-sec" style="margin:0">${titulo} <span class="pd-cuenta">${lista.length}</span></div></div>
  <div class="pd-lista">${lista.map(fila).join('')}</div>` : '';

// ── Resumen ───────────────────────────────────────
function pintarResumen(cuerpo) {
  const a = AREAS[E.area];
  const porPersona = E.area === 'fact';
  const unidad = unidadDe(porPersona);
  const filas = agrupar(datos_, E.area, porPersona);
  const vacio = !datos_.recs.length && !filas.length;
  const multi = E.periodo !== 'dia';
  const meta = metaDe(E.area, E.medida);
  const que = queMedida();
  const prevFilas = previo_ ? agrupar(previo_, E.area, porPersona) : [];
  const pAct = cumplimientoEquipo(filas);
  const pPrev = previo_ ? cumplimientoEquipo(prevFilas) : null;
  const deltas = new Map(filas.map(f => {
    const fp = prevFilas.find(x => x.nombre === f.nombre);
    return [f.nombre, fp && fp.dias.size && f.dias.size ? Math.round((f.p - fp.p) * 100) : null];
  }));
  const trabajaron = filas.filter(f => f.dias.size);
  const serie = multi ? serieEquipo(filas, E.medida) : [];
  const conTrabajo = serie.filter(s => s.unidades);
  const diasMeta = conTrabajo.filter(s => s.prom >= meta).length;
  const mejorDia = conTrabajo.slice().sort((x, y) => y.prom - x.prom)[0];
  const idx = new Map(filas.map((f, i) => [f, i]));
  const fila = f => filaHtml(f, idx.get(f), a, deltas.get(f.nombre), multi);
  const fraseDias = conTrabajo.length ? `El equipo llegó a la meta${E.area === 'caract' ? ` de ${esc(que)}` : ''} <b>${diasMeta} de ${conTrabajo.length}</b> día${conTrabajo.length === 1 ? '' : 's'}${mejorDia && conTrabajo.length > 1 ? `. El mejor fue el ${esc(fechaLarga(mejorDia.clave).toLowerCase())}, con ${dec(mejorDia.prom)} por ${unidad}` : ''}.` : '';

  cuerpo.innerHTML = `
    ${resumenCabHtml(filas, a, unidad, pAct, pPrev)}
    ${vacio ? vacioHtml('No hay trabajo registrado en este periodo.') : `
      ${importanteHtml(puntosClave(trabajaron, deltas, unidadesDe(porPersona), multi))}
      ${grupoHtml('Cumplen la meta', trabajaron.filter(f => f.p >= 1), fila)}
      ${grupoHtml('Abajo de la meta', trabajaron.filter(f => f.p < 1), fila)}
      ${grupoHtml('Sin trabajo todavía', filas.filter(f => !f.dias.size), fila)}
      <div class="pd-toca">Toca ${porPersona ? 'un técnico' : 'una pareja'} para ver su ficha${porPersona ? '' : '. Cada técnico por separado está en "Técnicos"'}.</div>
      ${conTrabajo.length ? tarjeta(`Promedio por ${unidad}, cada día`, fraseDias, '<div class="pd-graf" id="pd-g-dias"></div>', medidaHtml()) : ''}`}
    <div class="pd-nota">La meta se cuenta por cada día trabajado (con al menos ${E.area === 'caract' ? 'una instalación o un retiro' : E.area === 'fact' ? 'una cerrada' : 'una realizada'}): ${porPersona ? 'un técnico' : 'una pareja'} que no salió no baja el cumplimiento.${E.area === 'caract' ? ' En Caracterización el % es el promedio de instalaciones y retiros. Instalación = lograda en algún punto (titular o suplente).' : ''}</div>
    ${vacio ? '' : `<button class="btn-action outline" id="pd-excel" style="width:100%;margin-top:12px">${svg(ICO.bajar, 15)}Descargar Excel</button>`}`;

  conectarMedida(cuerpo);
  cuerpo.querySelectorAll('.pd-fila[data-i]').forEach(el => tocable(el, () => abrirFicha(filas[Number(el.dataset.i)].nombre, porPersona)));
  cuerpo.querySelector('#pd-excel')?.addEventListener('click', () => descargarExcel(filas, porPersona));
  const g = cuerpo.querySelector('#pd-g-dias');
  if (g) {
    columnas(g, {
      color: a.color, meta,
      items: serie.map(s => ({
        marca: marcaDia(s.fecha, serie.length), v: s.prom,
        tip: [s.unidades ? `${dec(s.prom)} por ${unidad}` : 'Sin trabajo', `${fechaLarga(s.clave)}${esHoyClave(s.clave) ? ' · hoy, en curso' : ''}`,
          s.unidades ? `${num(s.total)} en total · ${plural(s.unidades, unidad, unidadesDe(porPersona))} · meta ${meta}` : `Meta ${meta}`],
      })),
      aria: `Promedio por ${unidad} cada día contra la meta de ${meta}`,
    });
  }
}

function resumenCabHtml(filas, a, unidadTxt, pAct, pPrev) {
  const d = E.periodo !== 'dia' && pAct != null && pPrev != null ? Math.round((pAct - pPrev) * 100) : null;
  const contra = d == null ? '' : `<span class="pd-hero-dlt">${d === 0 ? `Igual que ${esc(periodoAnteriorTxt())}` : `${svg(d > 0 ? ICO.subir : ICO.bajarF, 13)}${Math.abs(d)} punto${Math.abs(d) === 1 ? '' : 's'} ${d > 0 ? 'arriba' : 'abajo'} ${esc(delPeriodoAnterior())}`} (${pctTxt(pPrev)})</span>`;
  if (E.area === 'caract') {
    const inst = filas.reduce((s, f) => s + f.inst, 0), ret = filas.reduce((s, f) => s + f.ret, 0);
    const mI = filas.reduce((s, f) => s + f.metaInst, 0), mR = filas.reduce((s, f) => s + f.metaRet, 0);
    return `
      <div class="ds-pcard ${a.clase}" style="margin-bottom:12px">
        <div class="ds-pcard-lbl">Cómo va el equipo</div>
        <div class="pd-hero pd-hero-2">
          ${anilloItem('Instalaciones', inst, mI, metas().caractInst)}
          ${anilloItem('Retiros', ret, mR, metas().caractRet)}
        </div>
        ${contra ? `<div class="pd-hero-txt" style="margin-top:10px">${contra}</div>` : ''}
      </div>`;
  }
  const n = filas.reduce((s, f) => s + f.n, 0), m = filas.reduce((s, f) => s + f.meta, 0);
  return `
    <div class="ds-pcard ${a.clase}" style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
        <div class="ds-pcard-lbl">Cómo va el equipo</div>
        <div class="ds-pcard-badge">Meta ${metaDe(E.area)} por ${unidadTxt} al día</div>
      </div>
      <div class="pd-hero">
        ${anillo(m ? n / m : 0, { texto: m ? pctTxt(n / m) : '—', sub: 'de la meta' })}
        <div class="pd-hero-txt">
          <b>${num(n)} de ${num(m)} ${esc(a.que)}</b>
          ${m ? `<span>${n >= m ? `${num(n - m)} arriba de la meta` : `Faltan ${num(m - n)} para la meta`}</span>` : ''}
          ${contra}
        </div>
      </div>
    </div>`;
}

const barra = (p, color) => `<div class="ds-bar pd-barra"><i style="width:${Math.min(100, Math.round(p * 100))}%;background:${color}"></i></div>`;

function filaHtml(f, i, a, delta, multi) {
  const cumplida = f.p >= 1 && (f.meta || f.metaInst);
  const sub = [
    f.personas.length && E.area !== 'fact' ? f.personas.slice(0, 4).join(' · ') + (f.personas.length > 4 ? ' …' : '') : '',
    f.diasN && E.periodo !== 'dia' ? `${f.diasN} día${f.diasN === 1 ? '' : 's'}` : '',
    E.area === 'fact' && (f.factibles || f.noFactibles) ? `${f.factibles} factible${f.factibles === 1 ? '' : 's'} · ${f.noFactibles} no` : '',
  ].filter(Boolean).join(' · ');
  const cuerpo = E.area === 'caract' ? `
      <div class="pd-doble">
        <div><div class="pd-mini"><span>Instalaciones</span><b>${num(f.inst)} / ${num(f.metaInst)}</b></div>${barra(f.pInst, a.color)}</div>
        <div><div class="pd-mini"><span>Retiros</span><b>${num(f.ret)} / ${num(f.metaRet)}</b></div>${barra(f.pRet, a.color)}</div>
      </div>` : barra(f.p, a.color);
  const derecha = E.area === 'caract'
    ? `<div class="pd-pct">${f.metaInst ? pctTxt(f.p) : '—'}</div><div class="pd-de">promedio</div>`
    : `<div class="pd-pct">${f.meta ? pctTxt(f.p) : '—'}</div><div class="pd-de">${num(f.n)} / ${num(f.meta)}</div>`;
  const cambio = multi && f.dias.size ? `<div class="pd-de">${flecha(delta)}</div>` : '';
  return `
    <div class="pd-fila pd-tocable" data-i="${i}" role="button" tabindex="0" aria-label="Ver ficha de ${esc(f.nombre)}">
      <div class="pd-fila-top">
        <div class="pd-pos">${i + 1}</div>
        <div class="pd-nom">
          <div class="pd-nom-t">${esc(f.nombre)}${cumplida ? `<span class="estado-badge ok pd-ok">${svg(ICO.check, 11)}Meta cumplida</span>` : ''}</div>
          ${sub ? `<div class="pd-nom-s">${esc(sub)}</div>` : ''}
          ${!f.dias.size ? '<div class="pd-nom-s">Sin realizadas todavía</div>' : ''}
        </div>
        <div class="pd-der">${derecha}${cambio}</div>
        <div class="pd-chev">${svg(ICO.der, 16)}</div>
      </div>
      ${cuerpo}
    </div>`;
}

// ── Técnicos ──────────────────────────────────────
function datosTecnicos() {
  const filas = agrupar(datos_, E.area, true);
  const prev = previo_ ? agrupar(previo_, E.area, true) : [];
  return filas.map((f, i) => {
    const fp = prev.find(x => x.nombre === f.nombre);
    const total = totalDe(f);
    return {
      f, puesto: i + 1, total,
      delta: fp && fp.dias.size && f.dias.size ? Math.round((f.p - fp.p) * 100) : null,
      prom: f.dias.size ? total / f.dias.size : 0,
      conMeta: diasConMeta(f, E.medida),
    };
  });
}

const ORDENES = {
  cumplimiento: { t: 'Cumplimiento', f: (x, y) => y.f.p - x.f.p, chip: true },
  mejora: { t: 'Más mejoró', f: (x, y) => (y.delta ?? -1e9) - (x.delta ?? -1e9), chip: true },
  nombre: { t: 'Nombre', f: (x, y) => x.f.nombre.localeCompare(y.f.nombre, 'es'), chip: true },
  promedio: { t: 'Al día', f: (x, y) => y.prom - x.prom },
};

function pintarTecnicos(cuerpo) {
  const a = AREAS[E.area];
  const todos = datosTecnicos();
  const multi = E.periodo !== 'dia';
  if (!todos.length) { cuerpo.innerHTML = vacioHtml('No hay trabajo registrado en este periodo.'); return; }
  if (!ORDENES[orden_] || (!multi && orden_ === 'mejora')) orden_ = 'cumplimiento';
  const trabajaron = todos.filter(x => x.f.dias.size).map(x => x.f);
  const deltas = new Map(todos.map(x => [x.f.nombre, x.delta]));

  cuerpo.innerHTML = `
    ${importanteHtml(puntosClave(trabajaron, deltas, 'técnicos', multi))}
    <div class="pd-tec-ctrl">
      <label class="pd-buscar">${svg(ICO.buscar, 16)}<input id="pd-busq" type="search" placeholder="Buscar técnico o pareja" value="${esc(busq_)}" autocomplete="off" aria-label="Buscar técnico o pareja"/></label>
      ${medidaHtml()}
    </div>
    <div class="pd-chips" id="pd-orden" aria-label="Ordenar por">
      <span class="pd-chips-t">Ordenar:</span>
      ${Object.entries(ORDENES).filter(([k, o]) => o.chip && (multi || k !== 'mejora')).map(([k, o]) => `<button class="pd-chip${orden_ === k ? ' on' : ''}" data-orden="${k}">${o.t}</button>`).join('')}
    </div>
    <div id="pd-tec-lista"></div>
    <div class="pd-nota">${E.area === 'fact' ? '' : 'Cada técnico suma lo de su pareja los días que trabajó con ella (quién iba sale de la revisión del vehículo y de quién marcó). '}Toca un técnico para ver su ficha: horario, calidad y día por día.</div>
    <button class="btn-action outline" id="pd-excel" style="width:100%;margin-top:12px">${svg(ICO.bajar, 15)}Descargar Excel de técnicos</button>`;

  const abrir = nombre => abrirFicha(nombre, true);
  const marcarOrden = () => cuerpo.querySelectorAll('#pd-orden .pd-chip').forEach(b => b.classList.toggle('on', b.dataset.orden === orden_));
  const pintarLista = () => {
    const q = sinAcentos(busq_.trim());
    const lista = todos.filter(x => !q || sinAcentos(x.f.nombre).includes(q) || x.f.personas.some(p => sinAcentos(p).includes(q)))
      .sort((x, y) => ORDENES[orden_].f(x, y) || x.puesto - y.puesto);
    const el = cuerpo.querySelector('#pd-tec-lista');
    if (!lista.length) { el.innerHTML = '<div class="pd-nota" style="text-align:center;padding:14px 0">Nadie coincide con la búsqueda.</div>'; return; }
    if (el.clientWidth >= 820) el.innerHTML = tablaTecnicosHtml(lista, a, multi);
    else {
      const corta = !q && !verTodos_ && lista.length > EN_TELEFONO + 2;
      el.innerHTML = `<div class="pd-lista">${(corta ? lista.slice(0, EN_TELEFONO) : lista).map(x => tarjetaTecnicoHtml(x, a, multi)).join('')}</div>
        ${corta ? `<button class="btn-action outline pd-ver-todos" id="pd-ver-todos">Ver los ${lista.length} técnicos</button>` : ''}`;
      el.querySelector('#pd-ver-todos')?.addEventListener('click', () => { verTodos_ = true; pintarLista(); });
    }
    el.querySelectorAll('[data-nom]').forEach(r => tocable(r, () => abrir(r.dataset.nom)));
    el.querySelectorAll('th[data-orden]').forEach(th => th.onclick = () => { orden_ = th.dataset.orden; marcarOrden(); pintarLista(); });
  };
  cuerpo.querySelector('#pd-busq').oninput = e => { busq_ = e.target.value; pintarLista(); };
  cuerpo.querySelectorAll('#pd-orden .pd-chip').forEach(b => b.onclick = () => { orden_ = b.dataset.orden; marcarOrden(); pintarLista(); });
  conectarMedida(cuerpo);
  cuerpo.querySelector('#pd-excel').onclick = () => descargarExcel(todos.map(x => x.f), true);
  pintarLista();
}

function tarjetaTecnicoHtml(x, a, multi) {
  const f = x.f;
  const cumplida = f.p >= 1 && f.dias.size;
  const sub = [E.area !== 'fact' ? f.personas.join(', ') : '', f.dias.size && multi ? `${f.dias.size} día${f.dias.size === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  const linea = f.dias.size ? [
    `${num(x.total)} ${esc(queMedida())}`,
    multi ? `${dec(x.prom)} al día` : '',
    multi ? `cumplió ${x.conMeta} de ${f.dias.size} día${f.dias.size === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' · ') : '';
  return `
    <div class="pd-fila pd-tocable pd-tec" data-nom="${esc(f.nombre)}" role="button" tabindex="0" aria-label="Ver ficha de ${esc(f.nombre)}">
      <div class="pd-fila-top">
        <div class="pd-pos">${x.puesto}</div>
        <div class="pd-nom">
          <div class="pd-nom-t">${esc(f.nombre)}${cumplida ? `<span class="estado-badge ok pd-ok">${svg(ICO.check, 11)}Meta</span>` : ''}</div>
          <div class="pd-nom-s">${esc(sub || 'Sin realizadas todavía')}</div>
        </div>
        <div class="pd-der"><div class="pd-pct">${f.dias.size ? pctTxt(f.p) : '—'}</div>${multi && f.dias.size ? `<div class="pd-de">${flecha(x.delta)}</div>` : ''}</div>
        <div class="pd-chev">${svg(ICO.der, 16)}</div>
      </div>
      ${barra(f.p, a.color)}
      ${linea ? `<div class="pd-tec-linea">${linea}</div>` : ''}
    </div>`;
}

function tablaTecnicosHtml(lista, a, multi) {
  const th = (k, t, cls = '') => `<th class="${cls}${k && orden_ === k ? ' on' : ''}"${k ? ` data-orden="${k}" title="Ordenar por ${t.toLowerCase()}"` : ''}>${t}</th>`;
  const esCr = E.area === 'caract';
  return `
    <div class="pd-ttabla-wrap"><table class="pd-ttabla">
      <thead><tr>
        ${th('', '#')}${th('nombre', 'Técnico', 'izq')}${th('cumplimiento', 'Cumplimiento', 'izq')}
        ${th('', esCr ? (E.medida === 'ret' ? 'Retiros' : 'Instal.') : 'Total')}${th('', 'Días')}${th('promedio', 'Al día')}${th('', 'Días con la meta')}
        ${multi ? th('mejora', 'Contra el anterior') : ''}
      </tr></thead>
      <tbody>${lista.map(x => `
        <tr class="pd-tocable" data-nom="${esc(x.f.nombre)}" tabindex="0">
          <td class="pd-tt-pos">${x.puesto}</td>
          <td class="izq"><div class="pd-tt-nom">${esc(x.f.nombre)}</div>${E.area !== 'fact' ? `<div class="pd-tt-sub">${esc(x.f.personas.join(', '))}</div>` : ''}</td>
          <td class="izq"><div class="pd-tt-cum"><b>${x.f.dias.size ? pctTxt(x.f.p) : '—'}</b>${barra(x.f.p, a.color)}</div></td>
          <td>${num(x.total)}</td><td>${x.f.dias.size}</td><td>${dec(x.prom)}</td><td>${x.conMeta} de ${x.f.dias.size}</td>
          ${multi ? `<td>${flecha(x.delta)}</td>` : ''}
        </tr>`).join('')}</tbody>
    </table></div>`;
}

// ── Tendencia ─────────────────────────────────────
function pintarTendencia(cuerpo) {
  const a = AREAS[E.area];
  const pers = tend_;
  const porPersona = E.area === 'fact';
  const unidad = unidadDe(porPersona);
  const gran = E.periodo;
  const nombreGran = gran === 'dia' ? 'día' : gran === 'semana' ? 'semana' : 'mes';
  const cuantos = n => gran === 'mes' ? plural(n, 'mes', 'meses') : gran === 'semana' ? plural(n, 'semana', 'semanas') : plural(n, 'día', 'días');
  const que = queMedida();
  // El equipo en cada periodo
  const equipo = pers.map(p => {
    const filas = agrupar(p.d, E.area, porPersona);
    const total = filas.reduce((s, f) => s + totalDe(f), 0);
    const metaT = filas.reduce((s, f) => s + metaTotalDe(f), 0);
    const jornadas = filas.reduce((s, f) => s + f.dias.size, 0);
    return { p, total, jornadas, unidades: filas.filter(f => f.dias.size).length, pct: metaT ? Math.round(total / metaT * 100) : null };
  });
  // Periodo de referencia: el último con trabajo; en la vista por día, hoy (en curso) no cuenta
  let h = equipo.length - 1;
  if (gran === 'dia' && h >= 0 && esHoyClave(pers[h].clave)) h--;
  while (h > 0 && !equipo[h].jornadas) h--;
  h = Math.max(0, h);
  // Cada técnico en cada periodo
  const nombres = new Map();
  pers.forEach((p, i) => agrupar(p.d, E.area, true).forEach(f => {
    if (!f.dias.size) return;
    if (!nombres.has(f.nombre)) nombres.set(f.nombre, { nombre: f.nombre, vals: pers.map(() => null), parejas: new Set() });
    const x = nombres.get(f.nombre);
    x.vals[i] = Math.round(pDe(f) * 100);
    f.personas.forEach(pp => x.parejas.add(pp));
  }));
  const tecs = [...nombres.values()].map(x => {
    const con = x.vals.filter(v => v != null);
    const ult = x.vals[h];
    let ant = null;
    for (let i = h - 1; i >= 0 && ant == null; i--) ant = x.vals[i];
    return { ...x, ult, delta: ult != null && ant != null ? ult - ant : null, prom: con.length ? Math.round(con.reduce((s, v) => s + v, 0) / con.length) : null, n: con.length };
  });
  const ordenes = {
    mejora: { t: 'Más mejoró', f: (x, y) => (y.delta ?? -1e9) - (x.delta ?? -1e9) },
    actual: { t: gran === 'semana' ? 'Última semana' : gran === 'mes' ? 'Último mes' : 'Último día', f: (x, y) => (y.ult ?? -1) - (x.ult ?? -1) },
    promedio: { t: 'Promedio', f: (x, y) => (y.prom ?? -1) - (x.prom ?? -1) },
    nombre: { t: 'Nombre', f: (x, y) => x.nombre.localeCompare(y.nombre, 'es') },
  };
  if (!ordenes[ordenTend_]) ordenTend_ = 'mejora';
  const conDelta = tecs.filter(x => x.delta != null);
  const masSube = conDelta.slice().sort((x, y) => y.delta - x.delta)[0];
  const masBaja = conDelta.slice().sort((x, y) => x.delta - y.delta)[0];
  const constantes = tecs.filter(x => x.n >= Math.max(2, Math.ceil(pers.length / 2)));
  const mejorProm = (constantes.length ? constantes : tecs).slice().sort((x, y) => (y.prom ?? -1) - (x.prom ?? -1))[0];
  const ult = equipo[h];
  let penult = null;
  for (let i = h - 1; i >= 0 && !penult; i--) if (equipo[i].pct != null) penult = equipo[i];
  const refTxt = gran === 'dia' ? fechaLarga(pers[h].clave).toLowerCase() : gran === 'semana' ? `semana del ${pers[h].etiqueta}` : MESES[pers[h].ini.getMonth()];
  const enRef = `${gran === 'dia' ? 'el' : gran === 'semana' ? 'en la' : 'en'} ${refTxt}`;
  const conPct = equipo.filter(e => e.pct != null);
  const llego = conPct.filter(e => e.pct >= 100).length;
  const imp = [];
  if (ult.pct != null) imp.push({ tipo: penult ? (ult.pct > penult.pct ? 'sube' : ult.pct < penult.pct ? 'baja' : 'info') : 'info',
    html: `El equipo llegó al <b>${ult.pct}%</b> de la meta ${esc(enRef)}${penult ? `; ${gran === 'semana' ? 'la' : 'el'} anterior, ${penult.pct}%` : ''}.` });
  if (conPct.length > 1) imp.push({ tipo: llego ? 'ok' : 'mal', html: `Llegó a la meta en <b>${llego} de ${cuantos(conPct.length)}</b>.` });
  if (masSube && masSube.delta > 0) imp.push({ tipo: 'sube', html: `Más mejoró: <b>${esc(masSube.nombre)}</b>, subió ${masSube.delta} puntos (ahora ${masSube.ult}%).` });
  if (masBaja && masBaja.delta < 0) imp.push({ tipo: 'baja', html: `Más bajó: <b>${esc(masBaja.nombre)}</b>, bajó ${-masBaja.delta} puntos (ahora ${masBaja.ult}%).` });
  if (mejorProm && mejorProm.prom != null) imp.push({ tipo: 'info', html: `Mejor promedio: <b>${esc(mejorProm.nombre)}</b>, ${mejorProm.prom}% en ${cuantos(mejorProm.n)}.` });

  if (!equipo.some(e => e.jornadas)) { cuerpo.innerHTML = vacioHtml('No hay trabajo registrado en estos periodos.'); return; }
  cuerpo.innerHTML = `
    ${importanteHtml(imp)}
    ${tarjeta('Cumplimiento del equipo', `% de la meta de ${esc(que)} cada ${nombreGran}. La línea punteada es la meta (100%)`, '<div class="pd-graf" id="pd-g-tpct"></div>', medidaHtml())}
    <div class="pd-lista-cab" style="margin-top:14px"><div class="ds-sec" style="margin:0">Cada técnico</div></div>
    <div class="pd-chips" id="pd-orden-t">${Object.entries(ordenes).map(([k, o]) => `<button class="pd-chip${ordenTend_ === k ? ' on' : ''}" data-ot="${k}">${o.t}</button>`).join('')}</div>
    <div class="pd-mults" id="pd-mults"></div>
    <div class="pd-nota">El número grande de cada técnico es su % de la meta ${esc(enRef)}, y la flecha, cuánto cambió contra su ${nombreGran} anterior con trabajo${gran === 'dia' ? ' (hoy no se compara porque va en curso)' : ''}. La línea muestra cómo le fue cada ${nombreGran}. Toca uno para ver su ficha.</div>
    <button class="btn-action outline" id="pd-excel" style="width:100%;margin-top:12px">${svg(ICO.bajar, 15)}Descargar Excel de la tendencia</button>`;

  conectarMedida(cuerpo);
  lineas(cuerpo.querySelector('#pd-g-tpct'), {
    marcas: equipo.map(e => e.p.etiqueta), ref: 100, refTxt: 'Meta', fmt: v => `${v}%`, H: 190,
    series: [{ nombre: 'de la meta', color: a.color, valores: equipo.map(e => e.pct), area: true }],
    tips: i => [equipo[i].p.largo, equipo[i].jornadas ? `${num(equipo[i].total)} ${que} · ${plural(equipo[i].jornadas, 'jornada', 'jornadas')}` : 'Sin trabajo'],
    aria: `Cumplimiento del equipo cada ${nombreGran}`,
  });
  const pintarMults = () => {
    const lista = tecs.slice().sort((x, y) => ordenes[ordenTend_].f(x, y) || x.nombre.localeCompare(y.nombre, 'es'));
    const el = cuerpo.querySelector('#pd-mults');
    el.innerHTML = lista.map(x => `
      <div class="pd-mult pd-tocable" data-nom="${esc(x.nombre)}" role="button" tabindex="0" aria-label="Ver ficha de ${esc(x.nombre)}">
        <div class="pd-mult-nom">${esc(x.nombre)}</div>
        ${E.area !== 'fact' ? `<div class="pd-mult-sub">${esc([...x.parejas].join(', '))}</div>` : ''}
        <div class="pd-mult-v"><b>${x.ult != null ? `${x.ult}%` : '—'}</b>${flecha(x.delta)}</div>
        ${sparkline(x.vals, { color: a.color, meta: 100, w: 132, h: 34 })}
        <div class="pd-mult-pie">Promedio ${x.prom != null ? `${x.prom}%` : '—'} · trabajó ${x.n} de ${cuantos(pers.length)}</div>
      </div>`).join('');
    el.querySelectorAll('[data-nom]').forEach(c => tocable(c, () => abrirFicha(c.dataset.nom, true)));
  };
  cuerpo.querySelectorAll('[data-ot]').forEach(b => b.onclick = () => {
    ordenTend_ = b.dataset.ot;
    cuerpo.querySelectorAll('[data-ot]').forEach(x => x.classList.toggle('on', x === b));
    pintarMults();
  });
  pintarMults();
  cuerpo.querySelector('#pd-excel').onclick = () => excelTendencia(pers, equipo, tecs);
}

// ── Excel ─────────────────────────────────────────
const sufijoArchivo = () => {
  const { ini } = rangoDe(E.periodo, E.ref);
  return E.periodo === 'mes' ? `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}` : `${E.periodo === 'semana' ? 'semana_' : ''}${claveDia(ini)}`;
};
const nombreArea = () => AREAS[E.area].nombre.normalize('NFD').replace(/[^\w]+/g, '');

async function descargarExcel(filas, porPersona) {
  if (!await xlsxListo()) return;
  const a = AREAS[E.area];
  const col = porPersona ? 'Técnico' : 'Pareja';
  const resumen = filas.map(f => {
    const base = { [col]: f.nombre };
    if (E.area !== 'fact') base[porPersona ? 'Parejas' : 'Integrantes'] = f.personas.join(', ');
    base['Días trabajados'] = f.dias.size;
    if (E.area === 'caract') {
      Object.assign(base, {
        'Instalaciones': f.inst, 'Meta instalaciones': f.metaInst, 'Cumplimiento instalaciones': f.metaInst ? Math.round(f.pInst * 100) / 100 : '',
        'Retiros': f.ret, 'Meta retiros': f.metaRet, 'Cumplimiento retiros': f.metaRet ? Math.round(f.pRet * 100) / 100 : '',
        'Días con meta de instalaciones': diasConMeta(f, 'inst'), 'Días con meta de retiros': diasConMeta(f, 'ret'),
      });
    } else {
      Object.assign(base, {
        [cap(a.que)]: f.n, 'Meta': f.meta, 'Cumplimiento': f.meta ? Math.round(f.p * 100) / 100 : '',
        'Promedio por día': f.dias.size ? Math.round(f.n / f.dias.size * 10) / 10 : '', 'Días con la meta': diasConMeta(f, 'inst'),
      });
      if (E.area === 'fact') Object.assign(base, { 'Factibles': f.factibles, 'No factibles': f.noFactibles });
    }
    const hor = horarioDe(f.recs);
    base['Primera del día (promedio)'] = hor.inicio != null ? horaTxt(hor.inicio) : '';
    base['Última del día (promedio)'] = hor.fin != null ? horaTxt(hor.fin) : '';
    base['Ritmo por hora'] = hor.ritmo ? Math.round(hor.ritmo * 10) / 10 : '';
    const cal = calidadDe(f, extrasDe(datos_, f.nombre, porPersona));
    base[`% ${cal.nombre.toLowerCase()}`] = cal.p != null ? Math.round(cal.p * 100) / 100 : '';
    return base;
  });
  const porDia = [];
  filas.forEach(f => {
    const hor = horarioDe(f.recs);
    [...f.porDia.entries()].sort().forEach(([dia, v]) => {
      const r = { 'Día': dia.split('-').reverse().join('/'), [col]: f.nombre };
      if (E.area === 'caract') Object.assign(r, { 'Instalaciones': v.inst, 'Retiros': v.ret });
      else r[cap(a.que)] = v.n;
      const h = hor.porDia.get(dia);
      r['Primera'] = h ? horaTxt(h.primera) : '';
      r['Última'] = h ? horaTxt(h.ultima) : '';
      r._k = dia;
      porDia.push(r);
    });
  });
  porDia.sort((x, y) => x._k.localeCompare(y._k) || String(x[col]).localeCompare(String(y[col]), 'es'));
  porDia.forEach(r => delete r._k);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hojaConPorcentajes(resumen, k => k.startsWith('Cumplimiento') || k.startsWith('% ')), 'Resumen');
  XLSX.utils.book_append_sheet(wb, porDia.length ? XLSX.utils.json_to_sheet(porDia) : XLSX.utils.aoa_to_sheet([['Sin trabajo en el periodo']]), 'Por día');
  XLSX.writeFile(wb, `Productividad_${nombreArea()}${porPersona && E.area !== 'fact' ? '_tecnicos' : ''}_${sufijoArchivo()}.xlsx`);
  toast('Excel descargado', 'ok');
}

// Hoja con las columnas de porcentaje formateadas (los valores van de 0 a 1)
function hojaConPorcentajes(filas, esPct) {
  if (!filas.length) return XLSX.utils.aoa_to_sheet([['Sin trabajo en el periodo']]);
  const h = XLSX.utils.json_to_sheet(filas);
  const cab = Object.keys(filas[0]);
  cab.forEach((k, c) => {
    if (!esPct(k)) return;
    for (let r = 1; r <= filas.length; r++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (h[ref] && typeof h[ref].v === 'number') h[ref].z = '0%';
    }
  });
  h['!cols'] = cab.map(k => ({ wch: Math.max(10, k.length + 2, (k === 'Integrantes' || k === 'Parejas') ? 36 : 0) }));
  return h;
}

async function excelTendencia(pers, equipo, tecs) {
  if (!await xlsxListo()) return;
  const periodo = (p, i, v) => [p.largo, v[i] != null ? v[i] / 100 : ''];
  const filas = [
    { 'Técnico': 'EQUIPO', ...Object.fromEntries(pers.map((p, i) => periodo(p, i, equipo.map(e => e.pct)))), 'Promedio': '', 'Cambio último periodo (puntos)': '' },
    ...tecs.slice().sort((x, y) => x.nombre.localeCompare(y.nombre, 'es')).map(x => ({
      'Técnico': x.nombre, ...Object.fromEntries(pers.map((p, i) => periodo(p, i, x.vals))),
      'Promedio': x.prom != null ? x.prom / 100 : '', 'Cambio último periodo (puntos)': x.delta ?? '',
    })),
  ];
  const h = XLSX.utils.json_to_sheet(filas);
  const cab = Object.keys(filas[0]);
  for (let r = 1; r <= filas.length; r++) cab.forEach((k, c) => {
    if (k === 'Técnico' || k.startsWith('Cambio')) return;
    const ref = XLSX.utils.encode_cell({ r, c });
    if (h[ref] && typeof h[ref].v === 'number') h[ref].z = '0%';
  });
  h['!cols'] = cab.map(k => ({ wch: Math.max(12, Math.min(30, k.length + 2)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, h, 'Tendencia');
  XLSX.writeFile(wb, `Productividad_${nombreArea()}_tendencia_${E.periodo}_${claveDia(new Date())}.xlsx`);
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
        ${campo('pdm-fact', 'Factibilidades', 'Cerradas por técnico al día (la misma de la pantalla de Factibilidades)', E.metaFact)}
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
      if (fact !== E.metaFact) { await guardarConfigFact({ meta: fact }); E.metaFact = fact; }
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
