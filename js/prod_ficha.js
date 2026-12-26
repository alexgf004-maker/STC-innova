/**
 * js/prod_ficha.js
 * Ficha de una pareja o técnico en Productividad (se abre al tocarlo).
 * Cumplimiento y puesto, contra el periodo anterior y el equipo, indicadores,
 * día por día, calendario del mes, día de la semana, horas, tendencia,
 * detalle del trabajo, quién marcó / parejas, y tabla por día.
 */
import {
  E, AREAS, NIVELES, DIA_CORTO, esc, num, dec, pctTxt, cap, claveDia, metaDe, unidadDe, valorDia, agrupar,
  serieEquipo, porDiaSemana, horarioDe, extrasDe, diasConMeta, diasDelPeriodo, rangoDe, marcaDia, fechaLarga, fechaCorta,
  esHoyClave, horaTxt, horaCorta, periodoAnteriorTxt, delPeriodoAnterior, nivelCalor, NIVELES_CALOR, datosTendencia,
} from './prod_datos.js';
import { metas } from './metas.js';
import { columnas, lineas, leyendaCalor, tinta, GRIS } from './prod_graficas.js';

const ICO = {
  izq: '<polyline points="15 18 9 12 15 6"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  subir: '<polyline points="18 15 12 9 6 15"/>',
  bajar: '<polyline points="6 9 12 15 18 9"/>',
};
const svg = (p, s = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${s}" height="${s}">${p}</svg>`;
const iniciales = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const cargando = '<div class="loading-placeholder"><div class="loading-bar"></div><div class="loading-bar short"></div></div>';

export function lineaMeta(t, n, m, metaDia) {
  return `
    <div style="margin-top:12px">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">
        <span style="font-size:13px;color:rgba(255,255,255,.85)">${t} <span style="font-size:11px;color:rgba(255,255,255,.6)">· meta ${metaDia} al día</span></span>
        <span style="font-size:17px;font-weight:700;color:#fff">${num(n)} / ${num(m)}${m ? ` <span style="font-size:12px;font-weight:600;color:rgba(255,255,255,.8)">${pctTxt(n / m)}</span>` : ''}</span>
      </div>
      <div class="ds-bar on-grad" style="margin-top:6px;height:6px"><i style="width:${m ? Math.min(100, Math.round(n / m * 100)) : 0}%"></i></div>
    </div>`;
}

export function medidaHtml() {
  return E.area === 'caract' ? `<div class="cambios-tabs pd-medida">
    <button class="cambios-tab${E.medida === 'inst' ? ' active' : ''}" data-med="inst">Instalaciones</button>
    <button class="cambios-tab${E.medida === 'ret' ? ' active' : ''}" data-med="ret">Retiros</button>
  </div>` : '';
}
export const queMedida = () => E.area === 'caract' ? (E.medida === 'ret' ? 'retiros' : 'instalaciones') : AREAS[E.area].que;

/**
 * ctx: { datos, previo, nombre, porPersona, volverTxt, alVolver(), repintar() }
 */
export function pintarFicha(cuerpo, ctx) {
  const a = AREAS[E.area];
  const { datos, previo, nombre, porPersona } = ctx;
  const unidad = unidadDe(porPersona);
  const filas = agrupar(datos, E.area, porPersona);
  const pos = filas.findIndex(f => f.nombre === nombre);
  const f = filas[pos];
  const volver = `<button class="pd-volver" id="pd-volver">${svg(ICO.izq, 16)}<span>${esc(ctx.volverTxt)}</span></button>`;
  if (!f) {
    cuerpo.innerHTML = `${volver}<div class="ds-card" style="text-align:center;color:var(--text-3);font-size:13px;padding:26px 16px">${esc(nombre)} no tiene trabajo registrado en este periodo.</div>
      <div id="pd-f-tend-wrap"></div>`;
    cuerpo.querySelector('#pd-volver').onclick = ctx.alVolver;
    tendenciaFicha(cuerpo, ctx);
    return;
  }
  const esCr = E.area === 'caract';
  const metaDia = metaDe(E.area, 'inst');
  const diasTrab = f.dias.size;
  const jornadasEq = filas.reduce((s, x) => s + x.dias.size, 0);
  const promEq = k => jornadasEq ? filas.reduce((s, x) => s + x[k], 0) / jornadasEq : 0;
  const promSujeto = k => diasTrab ? f[k] / diasTrab : 0;
  let delta = null, pPrev = null;
  if (previo && E.periodo !== 'dia') {
    const fp = agrupar(previo, E.area, porPersona).find(x => x.nombre === nombre);
    if (fp && fp.dias.size) { pPrev = fp.p; delta = Math.round((f.p - fp.p) * 100); }
  }
  const deltaHtml = E.periodo === 'dia' ? '' : delta == null
    ? `<div class="pd-delta">Sin trabajo ${esc(periodoAnteriorTxt())} para comparar</div>`
    : `<div class="pd-delta">${delta === 0 ? `Igual que ${esc(periodoAnteriorTxt())}` : `<b>${svg(delta > 0 ? ICO.subir : ICO.bajar, 13)}${Math.abs(delta)} punto${Math.abs(delta) === 1 ? '' : 's'}</b> ${delta > 0 ? 'arriba' : 'abajo'} ${esc(delPeriodoAnterior())}`} (${pctTxt(pPrev)})</div>`;
  const mejor = [...f.porDia.entries()].map(([dia, pd]) => ({ dia, v: valorDia(pd, 'inst') })).sort((x, y) => y.v - x.v)[0];
  const hor = horarioDe(f.recs);
  const extras = extrasDe(datos, nombre, porPersona);
  const comparar = (v, eq) => {
    if (!eq) return '';
    const dif = v - eq;
    if (Math.abs(dif) < 0.05) return 'igual que el equipo';
    return `${dec(Math.abs(dif))} ${dif > 0 ? 'arriba' : 'abajo'} del equipo (${dec(eq)})`;
  };
  const kpi = (lbl, valor, sub) => `<div class="pd-kpi"><div class="pd-kpi-l">${lbl}</div><div class="pd-kpi-v">${valor}</div>${sub ? `<div class="pd-kpi-s">${sub}</div>` : ''}</div>`;
  const kpis = esCr ? [
    kpi('Instalaciones al día', dec(promSujeto('inst')), esc(comparar(promSujeto('inst'), promEq('inst')))),
    kpi('Retiros al día', dec(promSujeto('ret')), esc(comparar(promSujeto('ret'), promEq('ret')))),
    kpi('Días con meta de instalaciones', `${diasConMeta(f, 'inst')}<span class="pd-kpi-de"> de ${diasTrab}</span>`, `Retiros: ${diasConMeta(f, 'ret')} de ${diasTrab} días con la meta`),
    kpi('Horario', hor.inicio != null ? esc(horaTxt(hor.inicio)) : '—', hor.fin != null ? `a ${esc(horaTxt(hor.fin))} en promedio${hor.ritmo ? ` · ${dec(hor.ritmo)} por hora` : ''}` : ''),
  ] : [
    kpi('Promedio al día', dec(promSujeto('n')), esc(comparar(promSujeto('n'), promEq('n')))),
    kpi('Días con la meta', `${diasConMeta(f, 'inst')}<span class="pd-kpi-de"> de ${diasTrab}</span>`, `meta ${metaDia} al día`),
    kpi('Mejor día', mejor ? num(mejor.v) : '—', mejor ? esc(fechaLarga(mejor.dia)) : ''),
    kpi('Ritmo', hor.ritmo ? `${dec(hor.ritmo)}<span class="pd-kpi-de"> por hora</span>` : '—', hor.inicio != null ? `${esc(horaTxt(hor.inicio))} a ${esc(horaTxt(hor.fin))} en promedio` : ''),
  ];
  const cabNumeros = esCr
    ? `${num(f.inst)} de ${num(f.metaInst)} instalaciones · ${num(f.ret)} de ${num(f.metaRet)} retiros`
    : `${num(f.n)} ${esc(a.que)} de ${num(f.meta)}`;
  const sub = porPersona
    ? (E.area === 'fact' ? 'Técnico de Factibilidades' : `${f.personas.length > 1 ? 'Parejas' : 'Pareja'}: ${f.personas.join(', ')}`)
    : (f.personas.length ? f.personas.join(' · ') : 'Sin integrantes registrados');
  const multi = E.periodo !== 'dia';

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
      <div class="pd-ficha-num">${diasTrab ? `${cabNumeros} · ${diasTrab} día${diasTrab === 1 ? '' : 's'} trabajado${diasTrab === 1 ? '' : 's'}` : `Todavía sin ${esCr ? 'instalaciones ni retiros' : esc(a.que)} ${E.periodo === 'dia' ? 'este día' : 'en este periodo'}`}</div>
      ${deltaHtml}
      ${esCr ? `${lineaMeta('Instalaciones', f.inst, f.metaInst, metas().caractInst)}${lineaMeta('Retiros', f.ret, f.metaRet, metas().caractRet)}`
             : `<div class="ds-bar on-grad" style="margin-top:12px;height:6px"><i style="width:${Math.min(100, Math.round(f.p * 100))}%"></i></div>`}
    </div>
    <div class="pd-kpis">${kpis.join('')}</div>
    ${multi ? `
      <div class="ds-card pd-graf-card">
        <div class="pd-graf-cab">
          <div>
            <div class="ds-sec" style="margin:0">Día por día</div>
            <div class="pd-sub">${cap(queMedida())} contra la meta y el promedio del equipo</div>
          </div>
          ${medidaHtml()}
        </div>
        <div class="pd-leyenda">
          <span><i class="pd-ley-col" style="background:${a.color}"></i>${esc(nombre)}</span>
          <span><i class="pd-ley-lin"></i>Promedio del equipo</span>
          <span><i class="pd-ley-meta"></i>Meta</span>
        </div>
        <div class="pd-graf" id="pd-f-dias"></div>
      </div>` : ''}
    ${E.periodo === 'mes' ? `
      <div class="ds-card">
        <div class="ds-sec" style="margin:0">Calendario</div>
        <div class="pd-sub">Cada día según la meta de ${esc(queMedida())}; toca un día para ver el detalle</div>
        ${calendarioHtml(f, a)}
        <div class="pd-cal-info" id="pd-f-cal-info">${esc(NIVELES_CALOR.slice(1).join(' · '))}</div>
        ${leyendaCalor(a.rampa, NIVELES_CALOR)}
      </div>
      <div class="ds-card pd-graf-card">
        <div class="ds-sec" style="margin:0">Por día de la semana</div>
        <div class="pd-sub">Promedio de ${esc(queMedida())} los días que trabajó, contra el equipo</div>
        <div class="pd-leyenda">
          <span><i class="pd-ley-col" style="background:${a.color}"></i>${esc(nombre)}</span>
          <span><i class="pd-ley-lin"></i>Promedio del equipo</span>
          <span><i class="pd-ley-meta"></i>Meta</span>
        </div>
        <div class="pd-graf" id="pd-f-semana"></div>
      </div>` : ''}
    <div class="ds-card pd-graf-card">
      <div class="ds-sec" style="margin:0">Horas de trabajo</div>
      <div class="pd-sub">A qué hora marcaron lo realizado${multi ? ' en el periodo' : ''}</div>
      <div class="pd-graf" id="pd-f-horas"></div>
      ${hor.inicio != null ? `<div class="pd-horario">
        <div><span>Primera del día</span><b>${esc(horaTxt(hor.inicio))}</b></div>
        <div><span>Última del día</span><b>${esc(horaTxt(hor.fin))}</b></div>
        <div><span>Ritmo</span><b>${hor.ritmo ? `${dec(hor.ritmo)} por hora` : '—'}</b></div>
      </div><div class="pd-nota" style="margin-top:8px">${multi ? 'Promedio de los días trabajados: hora de la primera y la última marcada.' : 'Hora de la primera y la última marcada del día.'}</div>` : ''}
    </div>
    <div id="pd-f-tend-wrap"></div>
    ${calidadHtml(f, extras, a)}
    ${aporteHtml(f, porPersona, a)}
    <div class="ds-card">
      <div class="ds-sec" style="margin:0 0 6px">Por día</div>
      ${tablaFicha(f, hor)}
    </div>`;

  cuerpo.querySelector('#pd-volver').onclick = ctx.alVolver;
  cuerpo.querySelectorAll('[data-med]').forEach(b => b.onclick = () => { E.medida = b.dataset.med; ctx.repintar(); });
  // Día por día
  const gd = cuerpo.querySelector('#pd-f-dias');
  if (gd) {
    const eq = serieEquipo(filas, E.medida);
    const meta = metaDe(E.area, E.medida);
    columnas(gd, {
      color: a.color, meta,
      items: eq.map(s => {
        const v = valorDia(f.porDia.get(s.clave), E.medida);
        return {
          marca: marcaDia(s.fecha, eq.length), v, l: s.unidades ? s.prom : null,
          tip: [f.porDia.has(s.clave) ? `${num(v)} ${queMedida()}` : 'No trabajó', `${fechaLarga(s.clave)}${esHoyClave(s.clave) ? ' · hoy, en curso' : ''}`,
            s.unidades ? `Equipo: ${dec(s.prom)} por ${unidad} · meta ${meta}` : `Meta ${meta}`],
        };
      }),
      aria: `${nombre}: ${queMedida()} cada día contra la meta de ${meta} y el promedio del equipo`,
    });
  }
  // Calendario: tocar un día
  cuerpo.querySelectorAll('.pd-calm-dia[data-clave]').forEach(c => c.onclick = () => {
    cuerpo.querySelectorAll('.pd-calm-dia.on').forEach(x => x.classList.remove('on'));
    c.classList.add('on');
    const k = c.dataset.clave, pd = f.porDia.get(k), h = hor.porDia.get(k);
    const info = cuerpo.querySelector('#pd-f-cal-info');
    info.textContent = pd
      ? `${fechaLarga(k)}: ${esCr ? `${pd.inst} instalaciones y ${pd.ret} retiros` : `${pd.n} ${a.que}`} (meta ${metaDe(E.area, E.medida)})${h ? ` · de ${horaTxt(h.primera)} a ${horaTxt(h.ultima)}` : ''}`
      : `${fechaLarga(k)}: no trabajó`;
  });
  // Día de la semana
  const gs = cuerpo.querySelector('#pd-f-semana');
  if (gs) {
    const ds = porDiaSemana(filas, E.medida, nombre);
    const meta = metaDe(E.area, E.medida);
    columnas(gs, {
      color: a.color, meta, H: 160,
      items: ds.map(x => ({
        marca: DIA_CORTO[x.dw], v: x.propio || 0, l: x.equipo,
        tip: [x.propio != null ? `${dec(x.propio)} al día` : 'No trabajó ese día', `${cap(['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'][x.dw])} · ${x.propiosDias} día${x.propiosDias === 1 ? '' : 's'}`,
          x.equipo != null ? `Equipo: ${dec(x.equipo)} · meta ${meta}` : `Meta ${meta}`],
      })),
      aria: `Promedio por día de la semana de ${nombre} contra el equipo`,
    });
  }
  // Horas
  const gh = cuerpo.querySelector('#pd-f-horas');
  if (gh) pintarHoras(gh, f.recs, a);
  tendenciaFicha(cuerpo, ctx);
}

// Calendario del mes (lu..do): cada día del color según la meta
function calendarioHtml(f, a) {
  const { ini, fin } = rangoDe('mes', E.ref);
  const hoy = claveDia(new Date());
  const meta = metaDe(E.area, E.medida);
  const celdas = [];
  const vacias = (ini.getDay() + 6) % 7;
  for (let i = 0; i < vacias; i++) celdas.push('<div class="pd-calm-vacio"></div>');
  for (let d = new Date(ini); d < fin; d.setDate(d.getDate() + 1)) {
    const k = claveDia(d);
    const futuro = k > hoy;
    const pd = f.porDia.get(k);
    const v = pd ? valorDia(pd, E.medida) : null;
    const nivel = pd ? nivelCalor(v, meta) : 0;
    const fondo = nivel ? `background:${a.rampa[nivel - 1]};color:${tinta(a.rampa[nivel - 1])}` : '';
    celdas.push(`<button class="pd-calm-dia${futuro ? ' futuro' : ''}${nivel ? '' : ' vacio'}" ${futuro ? 'disabled' : `data-clave="${k}"`} style="${fondo}" aria-label="${esc(fechaLarga(k))}: ${pd ? `${v}` : 'no trabajó'}">
      <span class="pd-calm-n">${d.getDate()}</span>${pd ? `<b>${v}</b>` : ''}</button>`);
  }
  return `<div class="pd-calm">${['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'].map(t => `<div class="pd-calm-cab">${t}</div>`).join('')}${celdas.join('')}</div>`;
}

// Horas: cuántas se marcaron en cada hora del día
export function pintarHoras(el, recs, a) {
  const cuenta = new Map();
  recs.forEach(r => { if (!r.ms) return; const h = new Date(r.ms).getHours(); cuenta.set(h, (cuenta.get(h) || 0) + 1); });
  if (!cuenta.size) { el.innerHTML = '<div class="pd-nota">Sin horas registradas.</div>'; return; }
  const hs = [...cuenta.keys()];
  const desde = Math.min(7, ...hs), hasta = Math.max(17, ...hs);
  const que = E.area === 'caract' ? 'instalaciones y retiros' : a.que;
  const items = [];
  for (let h = desde; h <= hasta; h++) {
    const v = cuenta.get(h) || 0;
    items.push({ marca: horaCorta(h), v, tip: [`${num(v)} ${que}`, `De ${horaTxt(h * 60)} a ${horaTxt((h + 1) * 60)}`] });
  }
  columnas(el, { color: a.color, items, H: 140, aria: `Cuántas se marcaron en cada hora del día, de ${desde} a ${hasta} horas` });
}

// Tendencia del sujeto contra el equipo. Trae varias semanas o meses de datos,
// así que la primera vez se pide con un botón; después se carga sola en la sesión.
let tendenciaPedida_ = false;
function tendenciaFicha(cuerpo, ctx) {
  const wrap = cuerpo.querySelector('#pd-f-tend-wrap');
  if (!wrap) return;
  const gran = E.periodo === 'mes' ? 'mes' : 'semana';
  const titulo = gran === 'mes' ? 'Tendencia: últimos 4 meses' : 'Tendencia: últimas 8 semanas';
  if (tendenciaPedida_) { cargarTendencia(wrap, ctx, gran, titulo); return; }
  wrap.innerHTML = `<div class="ds-card pd-graf-card">
    <div class="ds-sec" style="margin:0">${titulo}</div>
    <div class="pd-sub">Cumplimiento de la meta ${gran === 'mes' ? 'mes a mes' : 'semana a semana'}, contra el equipo</div>
    <button class="btn-action outline" id="pd-f-tend-btn" style="width:100%;margin-top:12px">Ver la tendencia</button>
  </div>`;
  wrap.querySelector('#pd-f-tend-btn').onclick = () => { tendenciaPedida_ = true; cargarTendencia(wrap, ctx, gran, titulo); };
}

async function cargarTendencia(wrap, ctx, gran, titulo) {
  const a = AREAS[E.area];
  wrap.innerHTML = `<div class="ds-card pd-graf-card"><div class="ds-sec" style="margin:0">${titulo}</div><div class="pd-sub">Cumplimiento de la meta, contra el equipo</div>${cargando}</div>`;
  const token = ctx.token;
  let pers;
  try { pers = await datosTendencia(E.area, gran, E.ref); } catch (err) { wrap.innerHTML = ''; console.warn('[productividad] tendencia:', err.message); return; }
  if (ctx.vigente && !ctx.vigente(token)) return;
  if (!wrap.isConnected) return;
  const pc = (filas, porPersona, nombre) => {
    if (nombre) {
      const f = filas.find(x => x.nombre === nombre);
      if (!f || !f.dias.size) return null;
      return E.area === 'caract' ? (E.medida === 'ret' ? f.pRet : f.pInst) : f.p;
    }
    const n = filas.reduce((s, x) => s + (E.area === 'caract' ? (E.medida === 'ret' ? x.ret : x.inst) : x.n), 0);
    const m = filas.reduce((s, x) => s + (E.area === 'caract' ? (E.medida === 'ret' ? x.metaRet : x.metaInst) : x.meta), 0);
    return m ? n / m : null;
  };
  const propios = pers.map(p => { const v = pc(agrupar(p.d, E.area, ctx.porPersona), ctx.porPersona, ctx.nombre); return v == null ? null : Math.round(v * 100); });
  const equipo = pers.map(p => { const v = pc(agrupar(p.d, E.area, E.area === 'fact'), false, null); return v == null ? null : Math.round(v * 100); });
  const conDatos = propios.filter(v => v != null);
  wrap.innerHTML = `
    <div class="ds-card pd-graf-card">
      <div class="pd-graf-cab"><div>
        <div class="ds-sec" style="margin:0">${titulo}</div>
        <div class="pd-sub">Cumplimiento de ${esc(queMedida())} (% de la meta), contra el equipo</div>
      </div></div>
      <div class="pd-leyenda">
        <span><i class="pd-ley-lin" style="--c:${a.color}"></i>${esc(ctx.nombre)}</span>
        <span><i class="pd-ley-lin"></i>Equipo</span>
        <span><i class="pd-ley-meta"></i>Meta (100%)</span>
      </div>
      <div class="pd-graf" id="pd-f-tend"></div>
      ${conDatos.length >= 2 ? `<div class="pd-nota" style="margin-top:8px">${resumenTendencia(propios)}</div>` : ''}
    </div>`;
  lineas(wrap.querySelector('#pd-f-tend'), {
    marcas: pers.map(p => p.etiqueta),
    series: [{ nombre: ctx.nombre, color: a.color, valores: propios }, { nombre: 'Equipo', color: GRIS, valores: equipo }],
    ref: 100, refTxt: 'Meta', fmt: v => `${v}%`,
    tips: i => [pers[i].largo],
    aria: `${titulo} de ${ctx.nombre} contra el equipo`,
  });
}

function resumenTendencia(vals) {
  const v = vals.filter(x => x != null);
  const ult = v[v.length - 1], ant = v[v.length - 2];
  const prom = Math.round(v.reduce((s, x) => s + x, 0) / v.length);
  const dif = ult - ant;
  return `Promedio del periodo: ${prom}%. ${dif === 0 ? 'Igual que el periodo anterior.' : `${dif > 0 ? 'Subió' : 'Bajó'} ${Math.abs(dif)} puntos respecto al periodo anterior.`}`;
}

// Barra apilada (tonos del color del área, de más a menos) con su leyenda
function apilada(partes, color) {
  partes = partes.filter(p => !p.opcional || p.n > 0);
  const total = partes.reduce((s, p) => s + p.n, 0);
  if (!total) return '<div class="pd-nota" style="margin-top:6px">Sin datos.</div>';
  const tonos = [1, .62, .38, .2];
  return `
    <div class="pd-apilada" role="img" aria-label="${esc(partes.map(p => `${p.t}: ${p.n}`).join(', '))}">
      ${partes.map((p, i) => p.n > 0 ? `<i style="flex:${p.n};background:${color};opacity:${tonos[i] ?? .2}"></i>` : '').join('')}
    </div>
    <div class="pd-apilada-ley">
      ${partes.map((p, i) => `<div><span><i style="background:${color};opacity:${tonos[i] ?? .2}"></i>${esc(p.t)}</span><b>${num(p.n)}<em>${Math.round(p.n / total * 100)}%</em></b></div>`).join('')}
    </div>`;
}

function calidadHtml(f, extras, a) {
  const bloques = [];
  if (E.area === 'cambios') {
    const aprob = f.recs.filter(r => r.estado === 'aprobada').length;
    const visitas = extras.filter(r => r.tipo === 'visita').length;
    bloques.push(`<div class="pd-cal-t">Revisión de la oficina</div>${apilada([{ t: 'Aprobadas', n: aprob }, { t: 'Por confirmar', n: f.n - aprob }], a.color)}`);
    bloques.push(`<div class="pd-cal-t">Visitas sin poder cambiar</div>
      <div class="pd-cal-fila"><span>Visitas</span><b>${num(visitas)}</b></div>
      <div class="pd-cal-fila"><span>Efectividad (realizadas de lo que visitaron)</span><b>${f.n + visitas ? pctTxt(f.n / (f.n + visitas)) : '—'}</b></div>`);
  } else if (E.area === 'caract') {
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
    bloques.push(`<div class="pd-cal-t">Visitas previas</div>
      <div class="pd-cal-fila"><span>Cerradas después de una visita sin acceso</span><b>${num(f.recs.filter(r => r.conVisita).length)}</b></div>`);
  }
  return `<div class="ds-card"><div class="ds-sec" style="margin:0">Detalle del trabajo</div>${bloques.map(b => `<div class="pd-cal">${b}</div>`).join('')}</div>`;
}

function aporteHtml(f, porPersona, a) {
  if (E.area === 'fact') return '';
  const lista = new Map();
  f.recs.forEach(r => {
    const k = porPersona ? r.unidad : (r.marco || 'Sin nombre');
    const x = lista.get(k) || { n: 0, dias: new Set() }; x.n++; x.dias.add(r.dia); lista.set(k, x);
  });
  const filas = [...lista.entries()].sort((x, y) => y[1].n - x[1].n);
  const total = filas.reduce((s, [, x]) => s + x.n, 0) || 1;
  const propias = porPersona ? f.recs.filter(r => r.marco === f.nombre).length : 0;
  return `
    <div class="ds-card">
      <div class="ds-sec" style="margin:0">${porPersona ? 'Parejas en que trabajó' : 'Quién marcó lo realizado'}</div>
      <div class="pd-sub">${porPersona ? `Marcadas desde su teléfono: ${num(propias)} de ${num(f.recs.length)}` : 'Desde el teléfono de cada integrante'}</div>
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
  const esCr = E.area === 'caract';
  const ok = (v, m) => v >= m ? `<span class="pd-ok-ico" title="Cumplió la meta">${svg(ICO.check, 12)}</span>` : '';
  const dias = diasDelPeriodo().map(d => claveDia(d)).filter(k => f.porDia.has(k)).reverse();
  if (!dias.length) return '<div class="pd-nota">Sin días trabajados en este periodo.</div>';
  return `
    <table class="pd-tabla">
      <thead><tr><th>Día</th>${esCr ? '<th>Inst.</th><th>Ret.</th>' : `<th>${cap(AREAS[E.area].que)}</th>`}<th>Primera</th><th>Última</th></tr></thead>
      <tbody>${dias.map(k => {
        const pd = f.porDia.get(k), h = hor.porDia.get(k);
        return `<tr>
          <td>${esc(fechaCorta(k))}${esHoyClave(k) ? ' <span class="pd-hoy">hoy</span>' : ''}</td>
          ${esCr ? `<td>${ok(pd.inst, metas().caractInst)}${num(pd.inst)}</td><td>${ok(pd.ret, metas().caractRet)}${num(pd.ret)}</td>`
                 : `<td>${ok(pd.n, metaDe(E.area))}${num(pd.n)}</td>`}
          <td>${h ? esc(horaTxt(h.primera)) : '—'}</td><td>${h ? esc(horaTxt(h.ultima)) : '—'}</td></tr>`;
      }).join('')}</tbody>
    </table>
    <div class="pd-nota" style="margin-top:8px"><span class="pd-ok-ico">${svg(ICO.check, 12)}</span> = cumplió la meta del día.</div>`;
}
