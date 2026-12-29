/**
 * js/prod_ficha.js
 * Ficha de una pareja o técnico en Productividad (se abre al tocarlo).
 * Cumplimiento y puesto, contra el periodo anterior, "Lo importante" en
 * frases (días con la meta, contra el equipo, mejor día, horario, calidad),
 * día por día y tabla por día.
 */
import {
  E, AREAS, esc, num, dec, pctTxt, cap, claveDia, metaRef, metaDiaDe, unidadDe, valorDia, agrupar, calidadDe,
  serieEquipo, horarioDe, extrasDe, diasConMeta, diasDelPeriodo, marcaDia, fechaLarga, fechaCorta,
  esHoyClave, horaTxt, periodoAnteriorTxt, delPeriodoAnterior, conQuienTxt, diasEquipo, diasMinimos,
} from './prod_datos.js';
import { metas } from './metas.js';
import { columnas, anillo } from './prod_graficas.js';

const ICO = {
  izq: '<polyline points="15 18 9 12 15 6"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  subir: '<polyline points="18 15 12 9 6 15"/>',
  bajar: '<polyline points="6 9 12 15 18 9"/>',
  alerta: '<line x1="12" y1="7" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  punto: '<circle cx="12" cy="12" r="2.5" fill="currentColor"/>',
};
const svg = (p, s = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${s}" height="${s}">${p}</svg>`;
const iniciales = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();

// "Lo importante": frases cortas, cada una con su icono (ok, mal, sube, baja, info)
const ICO_IMP = { ok: ICO.check, mal: ICO.alerta, sube: ICO.subir, baja: ICO.bajar, info: ICO.punto };
export function importanteHtml(items, titulo = 'Lo importante') {
  if (!items.length) return '';
  return `<div class="ds-card pd-imp-card">
    <div class="ds-sec" style="margin:0 0 10px">${titulo}</div>
    <ul class="pd-imp">${items.map(x => `<li><span class="pd-imp-ico ${x.tipo}">${svg(ICO_IMP[x.tipo] || ICO.punto, 13)}</span><span>${x.html}</span></li>`).join('')}</ul>
  </div>`;
}
// "Ana", "Ana y Beto", "Ana, Beto y Carla", "Ana, Beto y 3 más" (escapado, en negritas)
export function listaNombres(nombres, max = 3) {
  const b = n => `<b>${esc(n)}</b>`;
  if (nombres.length <= 1) return nombres.map(b).join('');
  if (nombres.length <= max) return `${nombres.slice(0, -1).map(b).join(', ')} y ${b(nombres[nombres.length - 1])}`;
  return `${nombres.slice(0, max - 1).map(b).join(', ')} y ${nombres.length - max + 1} más`;
}

// Anillo con su nombre y números (Caracterización: uno para instalaciones y otro para retiros)
export function anilloItem(t, n, m, metaDia) {
  return `<div class="pd-hero-it">
    ${anillo(m ? n / m : 0, { size: 84, grosor: 8, texto: m ? pctTxt(n / m) : '—' })}
    <div class="pd-hero-txt"><b>${t}</b><span>${num(n)} de ${num(m)}</span><span>meta ${metaDia} al día</span></div>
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
  const f = filas.find(x => x.nombre === nombre);
  // Puesto solo entre los que fueron suficientes días (quien fue un día a la campaña no se compara)
  const minimo = diasMinimos(datos), diasEq = diasEquipo(datos);
  const comparables = filas.filter(x => x.dias.size >= minimo);
  const pos = comparables.indexOf(f);
  const volver = `<button class="pd-volver" id="pd-volver">${svg(ICO.izq, 16)}<span>${esc(ctx.volverTxt)}</span></button>`;
  if (!f) {
    cuerpo.innerHTML = `${volver}<div class="ds-card" style="text-align:center;color:var(--text-3);font-size:13px;padding:26px 16px">${esc(nombre)} no tiene trabajo registrado en este periodo.</div>`;
    cuerpo.querySelector('#pd-volver').onclick = ctx.alVolver;
    return;
  }
  const esCr = E.area === 'caract';
  const metaDia = metaRef(E.area, 'inst', [f]);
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
  const multi = E.periodo !== 'dia';
  const imp = [];
  if (diasTrab && pos < 0) imp.push({ tipo: 'mal', html: `Fue <b>${diasTrab} de los ${diasEq} días</b> que se trabajó en esta área, así que su % no se compara con el resto (se compara desde ${minimo} días).` });
  if (diasTrab) {
    const dTxt = n => `${n} de ${diasTrab} día${diasTrab === 1 ? '' : 's'}`;
    if (esCr) {
      const ci = diasConMeta(f, 'inst'), cr = diasConMeta(f, 'ret');
      imp.push({ tipo: (ci + cr) * 2 >= diasTrab * 2 ? 'ok' : 'mal',
        html: `Cumplió la meta de instalaciones <b>${dTxt(ci)}</b> y la de retiros <b>${dTxt(cr)}</b>.` });
      imp.push({ tipo: 'info', html: `Hace <b>${dec(promSujeto('inst'))} instalaciones y ${dec(promSujeto('ret'))} retiros al día</b>; el equipo, ${dec(promEq('inst'))} y ${dec(promEq('ret'))}.` });
    } else {
      const c = diasConMeta(f, 'inst');
      imp.push({ tipo: c * 2 >= diasTrab ? 'ok' : 'mal',
        html: diasTrab === 1 ? (c ? `Cumplió la meta del día (${metaDia}).` : `No llegó a la meta del día (${metaDia}).`)
          : `Cumplió la meta (${metaDia} al día) <b>${dTxt(c)}</b>.` });
      const ps = promSujeto('n'), pe = promEq('n');
      imp.push({ tipo: 'info', html: `Hace <b>${dec(ps)} al día</b>; el promedio del equipo es ${dec(pe)}.` });
    }
    if (multi && mejor && diasTrab > 1) imp.push({ tipo: 'info', html: `Su mejor día fue el ${esc(fechaLarga(mejor.dia).toLowerCase())}, con ${num(mejor.v)}${esCr ? ' instalaciones' : ''}.` });
    if (hor.inicio != null) imp.push({ tipo: 'info', html: `${multi ? 'Trabaja' : 'Trabajó'} de <b>${esc(horaTxt(hor.inicio))} a ${esc(horaTxt(hor.fin))}</b>${multi ? ' en promedio' : ''}${hor.ritmo ? `, ${dec(hor.ritmo)} por hora` : ''}.` });
    const cal = calidadDe(f, extrasDe(datos, nombre, porPersona));
    if (cal.p != null) {
      const det = E.area === 'cambios' || E.area === 'ami' ? `${num(f.n)} realizadas y ${num(cal.visitas)} visitas sin poder cambiar`
        : E.area === 'caract' ? `${num(f.recs.filter(r => r.tipo === 'inst').length)} logradas y ${num(cal.sin)} sin lograr`
        : `${num(f.factibles)} factibles y ${num(f.noFactibles)} no factibles`;
      imp.push({ tipo: 'info', html: `${esc(cal.nombre)}: <b>${pctTxt(cal.p)}</b> (${det}).` });
    }
  }
  const sub = porPersona
    ? (E.area === 'fact' ? 'Técnico de Factibilidades' : f.companeros?.length ? `Trabajó con ${conQuienTxt(f, 4, E.periodo !== 'dia')}` : 'Sin compañero registrado')
    : (f.personas.length ? f.personas.join(' · ') : 'Sin integrantes registrados');
  const diasTxt = diasTrab ? `${diasTrab} día${diasTrab === 1 ? '' : 's'} trabajado${diasTrab === 1 ? '' : 's'}`
    : `Todavía sin ${esCr ? 'instalaciones ni retiros' : esc(a.que)} ${E.periodo === 'dia' ? 'este día' : 'en este periodo'}`;

  cuerpo.innerHTML = `
    ${volver}
    <div class="ds-pcard neutro pd-ficha-cab">
      <div class="pd-ficha-top">
        <div class="pd-avatar">${esc(iniciales(nombre))}</div>
        <div style="flex:1;min-width:0">
          <div class="pd-ficha-nom">${esc(nombre)}</div>
          <div class="pd-ficha-sub">${esc(sub)}</div>
        </div>
        ${pos >= 0 && comparables.length > 1 ? `<div class="ds-pcard-badge" style="flex-shrink:0">Puesto ${pos + 1} de ${comparables.length}</div>`
          : pos < 0 && diasTrab ? '<div class="ds-pcard-badge" style="flex-shrink:0">Pocos días</div>' : ''}
      </div>
      ${esCr ? `
        <div class="pd-hero pd-hero-2">
          ${anilloItem('Instalaciones', f.inst, f.metaInst, metas().caractInst)}
          ${anilloItem('Retiros', f.ret, f.metaRet, metas().caractRet)}
        </div>
        <div class="pd-ficha-num">${f.metaInst ? `${pctTxt(f.p)} de la meta en promedio · ` : ''}${diasTxt}</div>
        ${deltaHtml}` : `
        <div class="pd-hero">
          ${anillo(f.meta ? f.p : 0, { texto: f.meta ? pctTxt(f.p) : '—', sub: 'de la meta' })}
          <div class="pd-hero-txt">
            <b>${num(f.n)} ${esc(a.que)}</b>
            <span>de ${num(f.meta)} que pedía la meta</span>
            <span>${diasTxt}</span>
            ${deltaHtml}
          </div>
        </div>`}
    </div>
    ${importanteHtml(imp)}
    ${multi ? `
      <div class="ds-card pd-graf-card">
        <div class="pd-graf-cab">
          <div>
            <div class="ds-sec" style="margin:0">Día por día</div>
            <div class="pd-sub">${cap(queMedida())} de cada día. La línea punteada es la meta; la gris, el promedio del equipo</div>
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
    const meta = metaRef(E.area, E.medida, f.dias.size ? [f] : filas);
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
          <td>${esc(fechaCorta(k))}${esHoyClave(k) ? ' <span class="pd-hoy">hoy</span>' : ''}${f.conDia?.get(k)?.length ? `<div class="pd-tt-sub">con ${esc(f.conDia.get(k).join(', '))}</div>` : ''}</td>
          ${esCr ? `<td>${ok(pd.inst, metas().caractInst)}${num(pd.inst)}</td><td>${ok(pd.ret, metas().caractRet)}${num(pd.ret)}</td>`
                 : `<td>${ok(pd.n, metaDiaDe(f, k, E.area))}${num(pd.n)}</td>`}
          <td>${h ? esc(horaTxt(h.primera)) : '—'}</td><td>${h ? esc(horaTxt(h.ultima)) : '—'}</td></tr>`;
      }).join('')}</tbody>
    </table>
    <div class="pd-nota" style="margin-top:8px"><span class="pd-ok-ico">${svg(ICO.check, 12)}</span> = cumplió la meta del día.</div>`;
}
