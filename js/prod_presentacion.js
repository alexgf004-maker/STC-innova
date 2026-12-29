/**
 * js/prod_presentacion.js
 * Modo presentación de Productividad: pantalla completa, página por página,
 * para enseñar a jefaturas o a cada técnico. Usa el periodo elegido en
 * Productividad (día, semana o mes) y TODAS las áreas.
 *   - Todo el equipo: portada con las áreas y, por área, cómo va, ranking y
 *     quién cumple, día por día, tendencia (8 semanas / 4 meses / 14 días) y
 *     calidad y horarios.
 *   - Un técnico: portada, y por cada área en que trabajó su resultado, su día
 *     por día contra el equipo, calidad y horario, y su tendencia.
 * Mismas reglas que la pantalla: todo por técnico (con su pareja real de cada
 * día), y solo se compara a quien fue suficientes días (diasMinimos).
 * Se navega con flechas, teclado (← → Esc) o deslizando el dedo.
 */
import {
  E, AREAS, areasVisibles, esc, num, dec, pctTxt, cap, refMovida, etiquetaPeriodo, fechaLarga, horaTxt, marcaDia,
  datosDe, datosTendencia, metaRef, agrupar, serieEquipo, horarioDe, calidadDe, extrasDe, diasConMeta, conQuienTxt,
  diasEquipo, diasMinimos, esHoyClave, unidadDe,
} from './prod_datos.js';
import { metas } from './metas.js';
import { columnas, lineas, anillo } from './prod_graficas.js';

const ICO = {
  izq: '<polyline points="15 18 9 12 15 6"/>',
  der: '<polyline points="9 18 15 12 9 6"/>',
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  grande: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  subir: '<polyline points="18 15 12 9 6 15"/>',
  bajar: '<polyline points="6 9 12 15 18 9"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  alerta: '<line x1="12" y1="7" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  punto: '<circle cx="12" cy="12" r="2.5" fill="currentColor"/>',
  equipo: '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/>',
  persona: '<path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  buscar: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
};
const svg = (p, s = 18) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${s}" height="${s}">${p}</svg>`;
const ICO_IMP = { ok: ICO.check, mal: ICO.alerta, sube: ICO.subir, baja: ICO.bajar, info: ICO.punto };
const sinAcentos = s => String(s || '').normalize('NFD').replace(/[^\x00-\x7f]/g, '').toLowerCase();
const iniciales = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const POR_PAGINA = 10;
const trozos = (l, n) => { const r = []; for (let i = 0; i < l.length; i += n) r.push(l.slice(i, i + n)); return r.length ? r : [[]]; };
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

let raiz_ = null, paginas_ = [], actual_ = 0, datos_ = null, tend_ = {}, offs_ = [], pedido_ = 0;

// Las funciones de prod_datos leen el área de E: se cambia mientras se calcula un área y se regresa
function conArea(area, fn) {
  const a0 = E.area, m0 = E.medida;
  E.area = area; E.medida = 'inst';
  try { return fn(); } finally { E.area = a0; E.medida = m0; }
}

// Cumplimiento del equipo (cada equipo-día una vez)
function cumplimiento(filas, area) {
  if (area === 'caract') {
    const mi = filas.reduce((s, f) => s + f.metaInst, 0), mr = filas.reduce((s, f) => s + f.metaRet, 0);
    return mi ? (filas.reduce((s, f) => s + f.inst, 0) / mi + filas.reduce((s, f) => s + f.ret, 0) / mr) / 2 : null;
  }
  const m = filas.reduce((s, f) => s + f.meta, 0);
  return m ? filas.reduce((s, f) => s + f.n, 0) / m : null;
}

// ── Abrir / cerrar ────────────────────────────────
export async function abrirPresentacion() {
  cerrarPresentacion();
  const yo = ++pedido_;
  raiz_ = document.createElement('div');
  raiz_.className = 'pp';
  raiz_.setAttribute('role', 'dialog');
  raiz_.setAttribute('aria-modal', 'true');
  raiz_.setAttribute('aria-label', 'Presentación de productividad');
  raiz_.innerHTML = `
    <div class="pp-top">
      <div class="pp-tit" id="pp-tit">Presentación</div>
      <div class="pp-cnt" id="pp-cnt"></div>
      <button class="pp-btn" id="pp-full" aria-label="Pantalla completa" title="Pantalla completa">${svg(ICO.grande, 18)}</button>
      <button class="pp-btn" id="pp-cerrar" aria-label="Cerrar presentación" title="Cerrar (Esc)">${svg(ICO.cerrar, 20)}</button>
    </div>
    <div class="pp-lienzo" id="pp-lienzo"><div class="pp-cargando">Preparando la presentación…</div></div>
    <div class="pp-pie" id="pp-pie" hidden>
      <button class="pp-nav" id="pp-ant">${svg(ICO.izq, 20)}<span>Anterior</span></button>
      <div class="pp-puntos" id="pp-puntos"></div>
      <button class="pp-nav" id="pp-sig"><span>Siguiente</span>${svg(ICO.der, 20)}</button>
    </div>`;
  document.body.appendChild(raiz_);
  document.body.classList.add('pp-abierta');
  raiz_.querySelector('#pp-cerrar').onclick = cerrarPresentacion;
  const full = raiz_.querySelector('#pp-full');
  if (!document.documentElement.requestFullscreen) full.hidden = true;
  full.onclick = () => document.fullscreenElement ? document.exitFullscreen?.() : raiz_.requestFullscreen?.().catch(() => {});
  raiz_.querySelector('#pp-ant').onclick = () => ir(actual_ - 1);
  raiz_.querySelector('#pp-sig').onclick = () => ir(actual_ + 1);
  conectarTeclas();
  try {
    datos_ = await cargarPeriodo();
    if (yo !== pedido_ || !raiz_) return;
    elegir();
  } catch (err) {
    if (yo !== pedido_ || !raiz_) return;
    console.error('[presentacion]', err);
    raiz_.querySelector('#pp-lienzo').innerHTML = `<div class="pp-cargando">No se pudo cargar: ${esc(err.message)}</div>`;
  }
}

export function cerrarPresentacion() {
  pedido_++;
  offs_.forEach(f => f()); offs_ = [];
  if (document.fullscreenElement && raiz_?.contains(document.fullscreenElement)) document.exitFullscreen?.().catch(() => {});
  raiz_?.remove(); raiz_ = null;
  document.body.classList.remove('pp-abierta');
  paginas_ = []; datos_ = null; tend_ = {};
}

function conectarTeclas() {
  const tecla = e => {
    if (!raiz_ || !paginas_.length || e.target.closest?.('input')) { if (e.key === 'Escape' && raiz_ && !document.fullscreenElement) cerrarPresentacion(); return; }
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); ir(actual_ + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); ir(actual_ - 1); }
    else if (e.key === 'Home') ir(0);
    else if (e.key === 'End') ir(paginas_.length - 1);
    else if (e.key === 'Escape' && !document.fullscreenElement) cerrarPresentacion();
  };
  document.addEventListener('keydown', tecla);
  // Deslizar con el dedo (horizontal, sin que sea un scroll vertical)
  let x0 = null, y0 = null;
  const ini = e => { if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } };
  const fin = e => {
    if (x0 == null || !paginas_.length) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) ir(actual_ + (dx < 0 ? 1 : -1));
  };
  raiz_.addEventListener('touchstart', ini, { passive: true });
  raiz_.addEventListener('touchend', fin, { passive: true });
  // Repintar la página si cambia el ancho (gráficas)
  let t = 0, w = window.innerWidth;
  const rs = () => { clearTimeout(t); t = setTimeout(() => { if (Math.abs(window.innerWidth - w) >= 8 && paginas_.length) { w = window.innerWidth; ir(actual_); } }, 200); };
  window.addEventListener('resize', rs);
  offs_.push(() => { document.removeEventListener('keydown', tecla); window.removeEventListener('resize', rs); clearTimeout(t); });
}

// ── Datos ─────────────────────────────────────────
async function cargarPeriodo() {
  const multi = E.periodo !== 'dia';
  const res = {};
  await Promise.all(areasVisibles().map(async area => {
    const [d, prev] = await Promise.all([
      datosDe(area, E.periodo, E.ref),
      multi ? datosDe(area, E.periodo, refMovida(-1)).catch(() => null) : null,
    ]);
    res[area] = conArea(area, () => resumenArea(area, d, prev));
  }));
  // En el orden de siempre (Cambios, Caracterización, Factibilidades, AMI), no en el que llegaron
  return Object.fromEntries(areasVisibles().map(a => [a, res[a]]));
}

async function cargarTendencias(areas) {
  await Promise.all(areas.filter(a => !tend_[a]).map(async area => {
    const pers = await datosTendencia(area, E.periodo, E.ref).catch(() => null);
    if (pers) tend_[area] = conArea(area, () => tendenciaArea(area, pers));
  }));
}

function resumenArea(area, d, prev) {
  const porPar = area !== 'fact';
  const tec = agrupar(d, area, true);
  const tecPrev = prev ? agrupar(prev, area, true) : [];
  const minimo = diasMinimos(d), minPrev = prev ? diasMinimos(prev) : 1;
  const eq = porPar ? agrupar(d, area, false) : tec;
  const eqPrev = prev ? (porPar ? agrupar(prev, area, false) : tecPrev) : null;
  const lista = tec.filter(f => f.dias.size).map(f => {
    const fp = tecPrev.find(x => x.nombre === f.nombre);
    const regular = f.dias.size >= minimo;
    const cal = calidadDe(f, extrasDe(d, f.nombre, true), area);
    return {
      f, regular, cal, hor: horarioDe(f.recs),
      delta: regular && fp && fp.dias.size >= minPrev ? Math.round((f.p - fp.p) * 100) : null,
      pPrev: fp && fp.dias.size ? fp.p : null,
      conMeta: diasConMeta(f, 'inst'), conMetaRet: area === 'caract' ? diasConMeta(f, 'ret') : null,
    };
  });
  const comparables = lista.filter(x => x.regular);
  comparables.forEach((x, i) => { x.puesto = i + 1; });
  const tot = area === 'caract'
    ? { inst: eq.reduce((s, f) => s + f.inst, 0), ret: eq.reduce((s, f) => s + f.ret, 0), mI: eq.reduce((s, f) => s + f.metaInst, 0), mR: eq.reduce((s, f) => s + f.metaRet, 0) }
    : { n: eq.reduce((s, f) => s + f.n, 0), m: eq.reduce((s, f) => s + f.meta, 0) };
  return {
    area, d, lista, comparables, pocos: lista.filter(x => !x.regular), minimo, diasEq: diasEquipo(d), tot, porPar,
    p: cumplimiento(eq, area), pPrev: eqPrev ? cumplimiento(eqPrev, area) : null,
    serie: serieEquipo(eq, 'inst'), serieRet: area === 'caract' ? serieEquipo(eq, 'ret') : null,
    eqFilas: eq,
  };
}

function tendenciaArea(area, pers) {
  const porPar = area !== 'fact';
  const equipo = pers.map(p => {
    const filas = agrupar(p.d, area, !porPar);
    const c = cumplimiento(filas, area);
    return { p, pct: c == null ? null : Math.round(c * 100), jornadas: filas.reduce((s, f) => s + f.dias.size, 0) };
  });
  let h = equipo.length - 1;
  if (E.periodo === 'dia' && h >= 0 && esHoyClave(pers[h].clave)) h--;
  while (h > 0 && !equipo[h].jornadas) h--;
  h = Math.max(0, h);
  const minimos = pers.map(p => diasMinimos(p.d, E.periodo));
  const nombres = new Map();
  pers.forEach((p, i) => agrupar(p.d, area, true).forEach(f => {
    if (!f.dias.size) return;
    if (!nombres.has(f.nombre)) nombres.set(f.nombre, { nombre: f.nombre, vals: pers.map(() => null), reg: pers.map(() => false) });
    const x = nombres.get(f.nombre);
    x.vals[i] = Math.round(f.p * 100);
    x.reg[i] = f.dias.size >= minimos[i];
  }));
  const tecs = [...nombres.values()].map(x => {
    let ant = null;
    for (let i = h - 1; i >= 0 && ant == null; i--) if (x.reg[i]) ant = x.vals[i];
    return { ...x, ult: x.vals[h], delta: x.vals[h] != null && x.reg[h] && ant != null ? x.vals[h] - ant : null };
  });
  return { pers, equipo, h, tecs };
}

// ── Elegir qué presentar ──────────────────────────
function elegir() {
  const tit = raiz_.querySelector('#pp-tit');
  tit.textContent = 'Presentación';
  raiz_.querySelector('#pp-cnt').textContent = '';
  raiz_.querySelector('#pp-pie').hidden = true;
  paginas_ = [];
  // Técnicos de todas las áreas en el periodo
  const gente = new Map();
  Object.values(datos_).forEach(r => r.lista.forEach(x => {
    if (!gente.has(x.f.nombre)) gente.set(x.f.nombre, []);
    gente.get(x.f.nombre).push(AREAS[r.area].nombre);
  }));
  const nombres = [...gente.keys()].sort((a, b) => a.localeCompare(b, 'es'));
  const lienzo = raiz_.querySelector('#pp-lienzo');
  lienzo.innerHTML = `
    <div class="pp-elegir">
      <div class="pp-eyebrow">${esc(cap(etiquetaPeriodo()))}</div>
      <h1 class="pp-h1">¿Qué quieres presentar?</h1>
      <div class="pp-sub">Se presenta el periodo elegido en Productividad. Para otro, ciérrala, cambia el periodo y vuelve a abrirla.</div>
      <button class="pp-opcion" id="pp-equipo">
        <span class="pp-opcion-ico">${svg(ICO.equipo, 26)}</span>
        <span><b>Todo el equipo</b><span>Para jefaturas. Todas las áreas: cómo va, ranking y quién cumple, día por día, tendencia, calidad y horarios.</span></span>
      </button>
      <div class="pp-opcion pp-opcion-tec">
        <span class="pp-opcion-ico">${svg(ICO.persona, 26)}</span>
        <span style="flex:1;min-width:0"><b>Un técnico</b><span>Para enseñárselo al técnico: su resultado, su día por día contra el equipo, calidad, horario y tendencia.</span>
          ${nombres.length ? `
          <label class="pp-buscar">${svg(ICO.buscar, 16)}<input id="pp-busq" type="search" placeholder="Buscar técnico" autocomplete="off" aria-label="Buscar técnico"/></label>
          <div class="pp-tecs" id="pp-tecs"></div>` : '<span class="pp-vacio">Nadie trabajó en este periodo.</span>'}
        </span>
      </div>
    </div>`;
  lienzo.querySelector('#pp-equipo').onclick = () => armar('equipo');
  const pintarTecs = () => {
    const q = sinAcentos(lienzo.querySelector('#pp-busq')?.value.trim());
    const el = lienzo.querySelector('#pp-tecs');
    if (!el) return;
    const l = nombres.filter(n => !q || sinAcentos(n).includes(q));
    el.innerHTML = l.length ? l.map(n => `<button class="pp-tec" data-nom="${esc(n)}"><span class="pp-av">${esc(iniciales(n))}</span><span><b>${esc(n)}</b><span>${esc(gente.get(n).join(' · '))}</span></span></button>`).join('')
      : '<span class="pp-vacio">Nadie coincide.</span>';
    el.querySelectorAll('[data-nom]').forEach(b => b.onclick = () => armar('tecnico', b.dataset.nom));
  };
  const busq = lienzo.querySelector('#pp-busq');
  if (busq) busq.oninput = pintarTecs;
  pintarTecs();
}

async function armar(tipo, nombre) {
  const yo = ++pedido_;
  const lienzo = raiz_.querySelector('#pp-lienzo');
  lienzo.innerHTML = '<div class="pp-cargando">Preparando la presentación…</div>';
  const areas = Object.values(datos_).filter(r => tipo === 'equipo' ? r.lista.length : r.lista.some(x => x.f.nombre === nombre)).map(r => r.area);
  await cargarTendencias(areas);
  if (yo !== pedido_ || !raiz_) return;
  paginas_ = tipo === 'equipo' ? paginasEquipo(areas) : paginasTecnico(nombre, areas);
  raiz_.querySelector('#pp-tit').textContent = tipo === 'equipo' ? 'Productividad del equipo' : nombre;
  raiz_.querySelector('#pp-pie').hidden = false;
  ir(0);
}

function ir(i) {
  if (!raiz_ || !paginas_.length) return;
  actual_ = Math.max(0, Math.min(paginas_.length - 1, i));
  const pg = paginas_[actual_];
  const lienzo = raiz_.querySelector('#pp-lienzo');
  lienzo.innerHTML = `<section class="pp-pag" style="--c:${pg.color || 'var(--text)'}">
    ${pg.area ? `<div class="pp-eyebrow"><i style="background:${pg.color}"></i>${esc(pg.area)} · ${esc(etiquetaPeriodo())}</div>` : ''}
    ${pg.titulo ? `<h2 class="pp-h2">${pg.titulo}</h2>` : ''}
    ${pg.html}
  </section>`;
  lienzo.scrollTop = 0;
  pg.pintar?.(lienzo);
  raiz_.querySelector('#pp-cnt').textContent = `${actual_ + 1} / ${paginas_.length}`;
  raiz_.querySelector('#pp-ant').disabled = actual_ === 0;
  raiz_.querySelector('#pp-sig').disabled = actual_ === paginas_.length - 1;
  const puntos = raiz_.querySelector('#pp-puntos');
  puntos.innerHTML = paginas_.length <= 24 ? paginas_.map((_, k) => `<button class="pp-punto${k === actual_ ? ' on' : ''}" data-k="${k}" aria-label="Página ${k + 1}"></button>`).join('') : '';
  puntos.querySelectorAll('[data-k]').forEach(b => b.onclick = () => ir(Number(b.dataset.k)));
}

// ── Piezas ────────────────────────────────────────
const frases = items => items.length ? `<ul class="pp-frases">${items.map(x => `<li><span class="pp-ico ${x.tipo}">${svg(ICO_IMP[x.tipo] || ICO.punto, 15)}</span><span>${x.html}</span></li>`).join('')}</ul>` : '';
const nombresB = (l, max = 4) => {
  const b = n => `<b>${esc(n)}</b>`;
  if (l.length <= max) return l.length <= 1 ? l.map(b).join('') : `${l.slice(0, -1).map(b).join(', ')} y ${b(l[l.length - 1])}`;
  return `${l.slice(0, max - 1).map(b).join(', ')} y ${l.length - max + 1} más`;
};
const flecha = d => d == null ? '<span class="pp-dlt">—</span>' : d === 0 ? '<span class="pp-dlt">igual</span>'
  : `<span class="pp-dlt ${d > 0 ? 'up' : 'down'}">${svg(d > 0 ? ICO.subir : ICO.bajar, 14)}${Math.abs(d)} pts</span>`;
const barra = (p, color) => `<div class="pp-barra"><i style="width:${Math.min(100, Math.round(p * 100))}%;background:${color}"></i></div>`;
const anilloGrande = (p, color, sub = 'de la meta', size = 190) => anillo(p ?? 0, { size, grosor: Math.round(size / 11), color, pista: 'rgba(255,255,255,.1)', texto: p == null ? '—' : pctTxt(p), sub });
const periodoAnterior = () => ({ dia: 'el día anterior', semana: 'la semana anterior', mes: 'el mes anterior' })[E.periodo];
const nombreGran = () => E.periodo === 'dia' ? 'día' : E.periodo;
const cuantos = n => E.periodo === 'mes' ? plural(n, 'mes', 'meses') : E.periodo === 'semana' ? plural(n, 'semana', 'semanas') : plural(n, 'día', 'días');
const queDe = area => area === 'caract' ? 'instalaciones y retiros' : AREAS[area].que;

function totalTxt(r) {
  if (r.area === 'caract') return `${num(r.tot.inst)} de ${num(r.tot.mI)} instalaciones · ${num(r.tot.ret)} de ${num(r.tot.mR)} retiros`;
  return `${num(r.tot.n)} de ${num(r.tot.m)} ${AREAS[r.area].que}`;
}

// Gráfica de lo que se hizo cada día (Caracterización: instalaciones y retiros, una al lado de otra)
function diaPorDia(lienzo, r, sujeto) {
  const a = AREAS[r.area];
  const H = window.innerWidth >= 900 ? 300 : 220;
  const una = (el, serie, medida) => {
    const meta = metaRef(r.area, medida, sujeto ? [sujeto] : r.eqFilas);
    columnas(el, {
      color: a.color, meta, H,
      items: serie.map(s => {
        const pd = sujeto?.porDia.get(s.clave);
        const v = sujeto ? (pd ? (medida === 'ret' ? pd.ret : r.area === 'caract' ? pd.inst : pd.n) : 0) : s.prom;
        return {
          marca: marcaDia(s.fecha, serie.length), v, l: sujeto && s.unidades ? s.prom : null,
          tip: [sujeto ? (pd ? `${num(v)}` : 'No trabajó') : (s.unidades ? `${dec(s.prom)} por ${unidadDe(!r.porPar)}` : 'Sin trabajo'),
            `${fechaLarga(s.clave)}${esHoyClave(s.clave) ? ' · hoy, en curso' : ''}`, s.unidades ? `Equipo: ${dec(s.prom)} · meta ${meta}` : `Meta ${meta}`],
        };
      }),
      aria: `${r.area === 'caract' ? (medida === 'ret' ? 'Retiros' : 'Instalaciones') : cap(a.que)} cada día contra la meta de ${meta}`,
    });
  };
  const g1 = lienzo.querySelector('#pp-g1'), g2 = lienzo.querySelector('#pp-g2');
  if (g1) una(g1, r.serie, 'inst');
  if (g2 && r.serieRet) una(g2, r.serieRet, 'ret');
}

const leyendaDia = (r, sujeto) => `<div class="pp-leyenda">
  ${sujeto ? `<span><i class="pp-ley-col" style="background:${AREAS[r.area].color}"></i>${esc(sujeto)}</span><span><i class="pp-ley-eq"></i>Promedio del equipo</span>`
           : `<span><i class="pp-ley-col" style="background:${AREAS[r.area].color}"></i>Promedio por ${unidadDe(!r.porPar)}</span>`}
  <span><i class="pp-ley-meta"></i>Meta</span></div>`;

const graficasDia = r => r.area === 'caract'
  ? `<div class="pp-dos"><div><div class="pp-gt">Instalaciones</div><div class="pd-graf" id="pp-g1"></div></div><div><div class="pp-gt">Retiros</div><div class="pd-graf" id="pp-g2"></div></div></div>`
  : '<div class="pd-graf" id="pp-g1"></div>';

// ── Todo el equipo ────────────────────────────────
function paginasEquipo(areas) {
  const pags = [];
  const rs = areas.map(a => datos_[a]);
  // Portada: cada área con su anillo
  pags.push({
    html: `
      <div class="pp-portada">
        <div class="pp-eyebrow">Productividad del equipo</div>
        <h1 class="pp-h1">${esc(cap(etiquetaPeriodo()))}</h1>
        <div class="pp-areas">${rs.map(r => `
          <div class="pp-area-card" style="--c:${AREAS[r.area].color}">
            ${anilloGrande(r.p, AREAS[r.area].color, 'de la meta', 130)}
            <div><b>${esc(AREAS[r.area].nombre)}</b><span>${esc(totalTxt(r))}</span>
              <span>${plural(r.comparables.length, 'técnico', 'técnicos')} · ${r.comparables.filter(x => x.f.p >= 1).length} cumplen la meta</span>
              ${r.pPrev != null && E.periodo !== 'dia' ? `<span class="pp-mini-dlt">${flecha(Math.round((r.p - r.pPrev) * 100))} contra ${periodoAnterior()}</span>` : ''}</div>
          </div>`).join('') || '<div class="pp-vacio">Nadie trabajó en este periodo.</div>'}
        </div>
        <div class="pp-nota">La meta se cuenta por cada día trabajado. A cada técnico se le cuenta lo que hizo con su pareja real de cada día. Solo se compara a quien fue al menos la mitad de los días que trabajó el equipo.</div>
      </div>`,
  });
  rs.forEach(r => {
    const a = AREAS[r.area], color = a.color;
    const base = { area: a.nombre, color };
    // 1. Cómo va
    const cumplen = r.comparables.filter(x => x.f.p >= 1), abajo = r.comparables.filter(x => x.f.p < 1);
    const sube = r.comparables.filter(x => x.delta > 0).sort((x, y) => y.delta - x.delta)[0];
    const baja = r.comparables.filter(x => x.delta < 0).sort((x, y) => x.delta - y.delta)[0];
    const imp = [];
    if (r.comparables.length) imp.push({ tipo: cumplen.length ? 'ok' : 'mal', html: `<b>${cumplen.length} de ${r.comparables.length}</b> técnicos ${cumplen.length === 1 ? 'cumple' : 'cumplen'} la meta${cumplen.length ? `: ${nombresB(cumplen.map(x => x.f.nombre))}` : ''}.` });
    if (abajo.length) imp.push({ tipo: 'mal', html: `Más lejos de la meta: ${abajo.slice().sort((x, y) => x.f.p - y.f.p).slice(0, 2).map(x => `<b>${esc(x.f.nombre)}</b> (${pctTxt(x.f.p)})`).join(' y ')}.` });
    if (sube) imp.push({ tipo: 'sube', html: `Más mejoró: <b>${esc(sube.f.nombre)}</b>, +${sube.delta} puntos (ahora ${pctTxt(sube.f.p)}).` });
    if (baja) imp.push({ tipo: 'baja', html: `Más bajó: <b>${esc(baja.f.nombre)}</b>, ${baja.delta} puntos (ahora ${pctTxt(baja.f.p)}).` });
    if (r.pocos.length) imp.push({ tipo: 'info', html: `${plural(r.pocos.length, 'técnico fue', 'técnicos fueron')} menos de ${r.minimo} de los ${r.diasEq} días y no ${r.pocos.length === 1 ? 'entra' : 'entran'} en la comparación.` });
    const dP = r.pPrev != null && E.periodo !== 'dia' ? Math.round((r.p - r.pPrev) * 100) : null;
    pags.push({ ...base, titulo: `Cómo va ${esc(a.nombre)}`, html: `
      <div class="pp-hero">
        ${anilloGrande(r.p, color)}
        <div class="pp-hero-txt">
          <div class="pp-big">${esc(totalTxt(r))}</div>
          ${r.area !== 'caract' && r.tot.m ? `<div>${r.tot.n >= r.tot.m ? `${num(r.tot.n - r.tot.m)} arriba de la meta` : `${r.serie.some(x => esHoyClave(x.clave)) ? 'Faltan' : 'Faltaron'} ${num(r.tot.m - r.tot.n)} para la meta`}</div>` : ''}
          ${dP != null ? `<div>${flecha(dP)} contra ${periodoAnterior()} (${pctTxt(r.pPrev)})</div>` : ''}
          <div class="pp-tenue">Meta: ${r.area === 'caract' ? `${metas().caractInst} instalaciones y ${metas().caractRet} retiros` : `${metaRef(r.area, 'inst', r.eqFilas)} ${esc(a.que)}`} por ${unidadDe(!r.porPar)} al día</div>
        </div>
      </div>
      ${frases(imp)}` });
    // 2. Ranking (varias páginas si son muchos)
    const paginasRank = trozos(r.comparables, POR_PAGINA);
    paginasRank.forEach((l, k) => {
      const ultima = k === paginasRank.length - 1;
      pags.push({ ...base, titulo: `Ranking y quién cumple${paginasRank.length > 1 ? ` <span class="pp-tenue">(${k + 1} de ${paginasRank.length})</span>` : ''}`, html: `
        ${l.length ? `<div class="pp-tabla-wrap"><table class="pp-tabla">
          <thead><tr><th>#</th><th class="izq">Técnico</th><th class="izq">Cumplimiento</th><th class="pp-ext">${r.area === 'caract' ? 'Inst. / Ret.' : cap(a.que)}</th><th class="pp-ext">Días con la meta</th>${E.periodo !== 'dia' ? `<th class="pp-ext">Contra ${periodoAnterior()}</th>` : ''}</tr></thead>
          <tbody>${l.map(x => `<tr>
            <td class="pp-pos">${x.puesto}</td>
            <td class="izq"><b>${esc(x.f.nombre)}</b>${x.f.p >= 1 ? `<span class="pp-ok">${svg(ICO.check, 12)}Meta</span>` : ''}${r.porPar && conQuienTxt(x.f, 2, false) ? `<div class="pp-tenue pp-con">con ${esc(conQuienTxt(x.f, 2, false))}</div>` : ''}
              <div class="pp-solo-cel pp-tenue pp-con">${r.area === 'caract' ? `${num(x.f.inst)} inst. · ${num(x.f.ret)} ret.` : `${num(x.f.n)} ${esc(a.que)}`} · cumplió ${r.area === 'caract' ? `inst. ${x.conMeta} · ret. ${x.conMetaRet}` : x.conMeta} de ${plural(x.f.dias.size, 'día', 'días')}${E.periodo !== 'dia' && x.delta != null ? ` · ${flecha(x.delta)}` : ''}</div></td>
            <td class="izq"><div class="pp-cum"><b>${pctTxt(x.f.p)}</b>${barra(x.f.p, color)}</div></td>
            <td class="pp-ext">${r.area === 'caract' ? `${num(x.f.inst)} / ${num(x.f.ret)}` : num(x.f.n)}</td>
            <td class="pp-ext">${r.area === 'caract' ? `${x.conMeta} inst. · ${x.conMetaRet} ret. de ${x.f.dias.size}` : `${x.conMeta} de ${x.f.dias.size}`}</td>
            ${E.periodo !== 'dia' ? `<td class="pp-ext">${flecha(x.delta)}</td>` : ''}
          </tr>`).join('')}</tbody></table></div>` : '<div class="pp-vacio">Nadie fue suficientes días para compararlo.</div>'}
        ${ultima && r.pocos.length ? `<div class="pp-nota"><b>Fueron pocos días</b> (menos de ${r.minimo} de ${r.diasEq}; no se comparan): ${r.pocos.map(x => `${esc(x.f.nombre)} (${plural(x.f.dias.size, 'día', 'días')}, ${pctTxt(x.f.p)})`).join(' · ')}.</div>` : ''}
        ${r.area === 'caract' ? '<div class="pp-nota">En Caracterización el cumplimiento es el promedio de instalaciones y retiros; "días con la meta" cuenta por separado los de instalaciones y los de retiros.</div>' : ''}` });
    });
    // 3. Día por día
    if (E.periodo !== 'dia') {
      // Hoy (en curso) no cuenta para "llegó a la meta"
      const con = r.serie.filter(s => s.unidades && !esHoyClave(s.clave));
      const meta = metaRef(r.area, 'inst', r.eqFilas);
      const llego = con.filter(s => s.prom >= meta).length;
      const mejor = con.slice().sort((x, y) => y.prom - x.prom)[0];
      pags.push({ ...base, titulo: 'Día por día', html: `
        <div class="pp-sub">${r.area === 'caract' ? 'Instalaciones y retiros' : cap(a.que)} por ${unidadDe(!r.porPar)}, en promedio, cada día. El equipo llegó a la meta${r.area === 'caract' ? ' de instalaciones' : ''} <b>${llego} de ${con.length}</b> días${mejor && con.length > 1 ? `; el mejor fue el ${esc(fechaLarga(mejor.clave).toLowerCase())}` : ''}.</div>
        ${leyendaDia(r)}${graficasDia(r)}`,
        pintar: l => diaPorDia(l, r) });
    }
    // 4. Tendencia
    const t = tend_[r.area];
    if (t && t.equipo.some(e => e.jornadas)) {
      const conPct = t.equipo.filter(e => e.pct != null);
      const subieron = t.tecs.filter(x => x.delta > 0).sort((x, y) => y.delta - x.delta).slice(0, 3);
      const bajaron = t.tecs.filter(x => x.delta < 0).sort((x, y) => x.delta - y.delta).slice(0, 3);
      const lst = (l, s) => l.length ? l.map(x => `<li><b>${esc(x.nombre)}</b><span>${x.ult}% · ${flecha(x.delta)}</span></li>`).join('') : `<li class="pp-tenue">${s}</li>`;
      pags.push({ ...base, titulo: `Tendencia: ${t.pers.length} ${E.periodo === 'mes' ? 'meses' : E.periodo === 'semana' ? 'semanas' : 'días'}`, html: `
        <div class="pp-sub">Cumplimiento del equipo cada ${nombreGran()}. Llegó a la meta en <b>${conPct.filter(e => e.pct >= 100).length} de ${cuantos(conPct.length)}</b>. La línea punteada es la meta (100%).</div>
        <div class="pp-tend">
          <div class="pd-graf" id="pp-gt"></div>
          <div class="pp-cambios">
            <div><div class="pp-gt">Más mejoraron</div><ul>${lst(subieron, 'Nadie subió')}</ul></div>
            <div><div class="pp-gt">Más bajaron</div><ul>${lst(bajaron, 'Nadie bajó')}</ul></div>
            <div class="pp-tenue" style="font-size:12px">Contra su ${nombreGran()} anterior con suficientes días.</div>
          </div>
        </div>`,
        pintar: l => lineas(l.querySelector('#pp-gt'), {
          marcas: t.equipo.map(e => e.p.etiqueta), ref: 100, refTxt: 'Meta', fmt: v => `${v}%`, H: window.innerWidth >= 900 ? 300 : 210,
          series: [{ nombre: 'de la meta', color, valores: t.equipo.map(e => e.pct), area: true }],
          tips: i => [t.equipo[i].p.largo],
          aria: `Cumplimiento del equipo de ${a.nombre} cada ${nombreGran()}`,
        }) });
    }
    // 5. Calidad y horarios
    const cal0 = r.comparables[0]?.cal || r.lista[0]?.cal;
    if (cal0) {
      trozos(r.comparables.slice().sort((x, y) => (y.cal.p ?? -1) - (x.cal.p ?? -1)), POR_PAGINA).forEach((l, k, todas) => {
        if (!l.length) return;
        pags.push({ ...base, titulo: `Calidad y horarios${todas.length > 1 ? ` <span class="pp-tenue">(${k + 1} de ${todas.length})</span>` : ''}`, html: `
          <div class="pp-sub">${esc(cal0.nombre)}: ${esc(cal0.ayuda)}. Horario: promedio de la primera y la última marcada del día en el teléfono.</div>
          <div class="pp-tabla-wrap"><table class="pp-tabla">
            <thead><tr><th class="izq">Técnico</th><th class="izq">${esc(cal0.nombre)}</th><th class="pp-ext">Empieza</th><th class="pp-ext">Termina</th><th class="pp-ext">Por hora</th></tr></thead>
            <tbody>${l.map(x => `<tr>
              <td class="izq"><b>${esc(x.f.nombre)}</b><div class="pp-solo-cel pp-tenue pp-con">${x.hor.inicio != null ? `${esc(horaTxt(x.hor.inicio))} a ${esc(horaTxt(x.hor.fin))}` : 'Sin horario'}${x.hor.ritmo ? ` · ${dec(x.hor.ritmo)} por hora` : ''}</div></td>
              <td class="izq"><div class="pp-cum"><b>${x.cal.p != null ? pctTxt(x.cal.p) : '—'}</b>${x.cal.p != null ? barra(x.cal.p, color) : ''}</div></td>
              <td class="pp-ext">${x.hor.inicio != null ? esc(horaTxt(x.hor.inicio)) : '—'}</td>
              <td class="pp-ext">${x.hor.fin != null ? esc(horaTxt(x.hor.fin)) : '—'}</td>
              <td class="pp-ext">${x.hor.ritmo ? dec(x.hor.ritmo) : '—'}</td>
            </tr>`).join('')}</tbody></table></div>` });
      });
    }
  });
  return pags;
}

// ── Un técnico ────────────────────────────────────
function paginasTecnico(nombre, areas) {
  const pags = [];
  const suyos = areas.map(a => ({ r: datos_[a], x: datos_[a].lista.find(y => y.f.nombre === nombre) })).filter(s => s.x);
  pags.push({
    html: `
      <div class="pp-portada">
        <div class="pp-av pp-av-xl">${esc(iniciales(nombre))}</div>
        <h1 class="pp-h1">${esc(nombre)}</h1>
        <div class="pp-eyebrow" style="justify-content:center">${esc(cap(etiquetaPeriodo()))}</div>
        <div class="pp-areas">${suyos.map(({ r, x }) => `
          <div class="pp-area-card" style="--c:${AREAS[r.area].color}">
            ${anilloGrande(x.f.p, AREAS[r.area].color, 'de la meta', 130)}
            <div><b>${esc(AREAS[r.area].nombre)}</b>
              <span>${plural(x.f.dias.size, 'día trabajado', 'días trabajados')}</span>
              <span>${x.regular ? `Puesto ${x.puesto} de ${r.comparables.length}` : 'Pocos días: no se compara'}</span></div>
          </div>`).join('')}
        </div>
      </div>`,
  });
  suyos.forEach(({ r, x }) => {
    const a = AREAS[r.area], color = a.color, f = x.f;
    const base = { area: a.nombre, color };
    const esCr = r.area === 'caract';
    const multi = E.periodo !== 'dia';
    const jEq = r.eqFilas.reduce((s, y) => s + y.dias.size, 0);
    const promEq = k => jEq ? r.eqFilas.reduce((s, y) => s + y[k], 0) / jEq : 0;
    const prom = k => f.dias.size ? f[k] / f.dias.size : 0;
    // 1. Resultado
    const imp = [];
    if (!x.regular) imp.push({ tipo: 'mal', html: `Fue <b>${f.dias.size} de los ${r.diasEq} días</b> que se trabajó, así que su % no se compara con el resto.` });
    imp.push(esCr
      ? { tipo: (x.conMeta + x.conMetaRet) >= f.dias.size ? 'ok' : 'mal', html: `Cumplió la meta de instalaciones <b>${x.conMeta} de ${f.dias.size}</b> días y la de retiros <b>${x.conMetaRet} de ${f.dias.size}</b>.` }
      : { tipo: x.conMeta * 2 >= f.dias.size ? 'ok' : 'mal', html: `Cumplió la meta (${metaRef(r.area, 'inst', [f])} al día) <b>${x.conMeta} de ${f.dias.size}</b> día${f.dias.size === 1 ? '' : 's'}.` });
    imp.push(esCr
      ? { tipo: 'info', html: `Al día: <b>${dec(prom('inst'))} instalaciones y ${dec(prom('ret'))} retiros</b>; el equipo, ${dec(promEq('inst'))} y ${dec(promEq('ret'))}.` }
      : { tipo: 'info', html: `Hizo <b>${dec(prom('n'))} al día</b>; el promedio del equipo es ${dec(promEq('n'))}.` });
    if (r.porPar && f.companeros?.length) imp.push({ tipo: 'info', html: `Trabajó con ${esc(conQuienTxt(f, 4, multi))}.` });
    pags.push({ ...base, titulo: 'Resultado', html: `
      <div class="pp-hero">
        ${esCr ? `<div class="pp-anillos">${anilloGrande(f.pInst, color, 'instalaciones', 160)}${anilloGrande(f.pRet, color, 'retiros', 160)}</div>` : anilloGrande(f.p, color)}
        <div class="pp-hero-txt">
          <div class="pp-big">${esCr ? `${num(f.inst)} de ${num(f.metaInst)} instalaciones · ${num(f.ret)} de ${num(f.metaRet)} retiros` : `${num(f.n)} de ${num(f.meta)} ${esc(a.que)}`}</div>
          <div>${x.regular ? `Puesto <b>${x.puesto} de ${r.comparables.length}</b>` : 'Pocos días: no entra en el ranking'} · ${plural(f.dias.size, 'día trabajado', 'días trabajados')}</div>
          ${x.delta != null ? `<div>${flecha(x.delta)} contra ${periodoAnterior()} (${pctTxt(x.pPrev)})</div>` : ''}
        </div>
      </div>
      ${frases(imp)}` });
    // 2. Día por día
    if (multi) pags.push({ ...base, titulo: 'Día por día', html: `
      <div class="pp-sub">Lo que hizo cada día contra la meta y contra el promedio del equipo.</div>
      ${leyendaDia(r, nombre)}${graficasDia(r)}`,
      pintar: l => diaPorDia(l, r, f) });
    // 3. Calidad y horario
    const cal = x.cal;
    const det = r.area === 'cambios' || r.area === 'ami' ? `${num(f.n)} realizadas y ${num(cal.visitas)} visitas sin poder cambiar`
      : esCr ? `${num(f.recs.filter(q => q.tipo === 'inst').length)} logradas y ${num(cal.sin)} sin lograr`
      : `${num(f.factibles)} factibles y ${num(f.noFactibles)} no factibles`;
    const calEq = r.comparables.filter(y => y.cal.p != null);
    const pEq = calEq.length ? calEq.reduce((s, y) => s + y.cal.p, 0) / calEq.length : null;
    pags.push({ ...base, titulo: 'Calidad y horario', html: `
      <div class="pp-stats">
        <div class="pp-stat"><span>${esc(cal.nombre)}</span><b>${cal.p != null ? pctTxt(cal.p) : '—'}</b><em>${esc(det)}${pEq != null ? `<br>Equipo: ${pctTxt(pEq)}` : ''}</em></div>
        <div class="pp-stat"><span>Empieza</span><b>${x.hor.inicio != null ? esc(horaTxt(x.hor.inicio)) : '—'}</b><em>${multi ? 'promedio de la primera marcada' : 'primera marcada'}</em></div>
        <div class="pp-stat"><span>Termina</span><b>${x.hor.fin != null ? esc(horaTxt(x.hor.fin)) : '—'}</b><em>${multi ? 'promedio de la última marcada' : 'última marcada'}</em></div>
        <div class="pp-stat"><span>Por hora</span><b>${x.hor.ritmo ? dec(x.hor.ritmo) : '—'}</b><em>${esc(queDe(r.area))} entre la primera y la última</em></div>
      </div>
      <div class="pp-nota">${esc(cap(cal.ayuda))}. Las horas son las de cuando se marcó en el teléfono.</div>` });
    // 4. Tendencia contra el equipo
    const t = tend_[r.area];
    const suyo = t?.tecs.find(y => y.nombre === nombre);
    if (t && suyo && suyo.vals.filter(v => v != null).length >= 2) pags.push({ ...base, titulo: `Tendencia: ${t.pers.length} ${E.periodo === 'mes' ? 'meses' : E.periodo === 'semana' ? 'semanas' : 'días'}`, html: `
      <div class="pp-sub">Su cumplimiento cada ${nombreGran()} contra el del equipo. La línea punteada es la meta (100%).</div>
      <div class="pp-leyenda"><span><i class="pp-ley-lin" style="background:${color}"></i>${esc(nombre)}</span><span><i class="pp-ley-lin" style="background:rgba(255,255,255,.62)"></i>Equipo</span></div>
      <div class="pd-graf" id="pp-gt"></div>`,
      pintar: l => lineas(l.querySelector('#pp-gt'), {
        marcas: t.equipo.map(e => e.p.etiqueta), ref: 100, refTxt: 'Meta', fmt: v => `${v}%`, H: window.innerWidth >= 900 ? 320 : 220,
        series: [{ nombre, color, valores: suyo.vals }, { nombre: 'Equipo', color: 'rgba(255,255,255,.62)', valores: t.equipo.map(e => e.pct) }],
        tips: i => [t.pers[i].largo],
        aria: `Cumplimiento de ${nombre} cada ${nombreGran()} contra el equipo`,
      }) });
  });
  return pags;
}
