/**
 * js/prod_datos.js
 * Datos de Productividad (js/views/productividad.js): estado compartido,
 * fechas, consultas a Firestore y cálculos (agrupar por pareja o técnico,
 * horario, series por día, periodos de tendencia).
 *
 * Cuenta igual que cada área (js/metas.js):
 *   - Cambios: realizadas o aprobadas (fechaHecha), por pareja. Visitas: fechaVisita.
 *   - Caracterización: instalaciones logradas (fechaHecha) y retiros
 *     trabajados (fechaHecho), por pareja; dos metas.
 *   - Factibilidades: cerradas (fechaHecha), por técnico.
 *   - AMI: como Cambios, pero cada pareja tiene su propia meta (ami_config/metas):
 *     cada registro lleva la de su pareja y la fila suma la de cada día (metaDia).
 * Por técnico, cada integrante suma lo de su pareja ese día. Quién iba en cada
 * pareja cada día: personal de la revisión del vehículo + parejaDelDia (Cambios)
 * + quien marcó algo de esa pareja ese día.
 */
import { db } from './firebase.js';
import { escapeHtml } from './ui.js';
import { metas, instalacionLograda, retiroHecho, cambioRealizado, metaAmiDe, META_AMI_DEFECTO } from './metas.js';
import { areaVisible } from './areas_ocultas.js';
import { COL_ORDENES as COL_FACT, META_DEFECTO as META_FACT_DEFECTO } from './factibilidades_comun.js';
import { claveDia } from './dias_habiles.js';
import { tecnicosActivos } from './vivo.js';
import { DESTINO_CONSULTA } from './transformadores.js';

export { claveDia };
export const esc = v => escapeHtml(v == null ? '' : String(v));
export const num = n => Number(n || 0).toLocaleString('es-SV');
export const dec = n => Number(n || 0).toLocaleString('es-SV', { maximumFractionDigits: 1 });
export const pctTxt = p => `${Math.round(p * 100)}%`;
export const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

export const AREAS = {
  cambios: { nombre: 'Cambios', clase: 'cm', color: '#2dd4bf', area: 'CAMBIOS', que: 'realizadas', revisiones: 'cambios_revisiones',
    rampa: ['#1a5d61', '#208580', '#27aca0', '#2dd4bf'] },
  caract:  { nombre: 'Caracterización', clase: 'cr', color: '#f87171', area: 'Caracterizacion', que: 'instalaciones', revisiones: 'caracterizacion_revisiones',
    rampa: ['#713f49', '#9e4f56', '#cb6064', '#f87171'] },
  fact:    { nombre: 'Factibilidades', clase: 'fb', color: '#f472b6', area: 'Factibilidades', que: 'cerradas',
    rampa: ['#6f3f66', '#9b5081', '#c8619b', '#f472b6'] },
  ami:     { nombre: 'AMI', clase: 'am', color: '#a78bfa', area: 'AMI', que: 'realizadas', revisiones: 'ami_revisiones',
    rampa: ['#4d4675', '#6a5da1', '#8874ce', '#a78bfa'] },
};
/** Las áreas que se muestran (AMI va y viene: js/areas_ocultas.js). */
export const areasVisibles = () => Object.keys(AREAS).filter(k => areaVisible(AREAS[k].area));
export const PERIODOS = { dia: 'Día', semana: 'Semana', mes: 'Mes' };
export const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const MESES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const DIA_CORTO = ['do', 'lu', 'ma', 'mi', 'ju', 'vi', 'sá'];
export const NIVELES = { titular: 'Titular', suplente1: 'Suplente 1', suplente2: 'Suplente 2' };

// Estado de la pantalla (lo comparten la vista y la ficha)
export const E = {
  area: 'cambios', periodo: 'semana', ref: new Date(), medida: 'inst', metaFact: META_FACT_DEFECTO,
  metasAmi: {},   // ami_config/metas
};

// ── Fechas ────────────────────────────────────────
export const inicioDia = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const sumarDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const esHoyClave = clave => clave === claveDia(new Date());

export function rangoDe(periodo, ref) {
  const r = inicioDia(ref);
  if (periodo === 'dia') return { ini: r, fin: sumarDias(r, 1) };
  if (periodo === 'semana') { const ini = sumarDias(r, -((r.getDay() + 6) % 7)); return { ini, fin: sumarDias(ini, 7) }; }
  return { ini: new Date(r.getFullYear(), r.getMonth(), 1), fin: new Date(r.getFullYear(), r.getMonth() + 1, 1) };
}

export function refMovida(dir, ref = E.ref, periodo = E.periodo) {
  const r = inicioDia(ref);
  if (periodo === 'dia') return sumarDias(r, dir);
  if (periodo === 'semana') return sumarDias(r, 7 * dir);
  return new Date(r.getFullYear(), r.getMonth() + dir, 1);
}

export function etiquetaPeriodo(periodo = E.periodo, ref = E.ref) {
  const { ini, fin } = rangoDe(periodo, ref);
  const hoy = inicioDia(new Date());
  if (periodo === 'dia') return `${cap(DIAS[ini.getDay()])} ${ini.getDate()} de ${MESES[ini.getMonth()]}${+ini === +hoy ? ' · hoy' : ''}`;
  if (periodo === 'semana') {
    const f = sumarDias(fin, -1);
    const actual = hoy >= ini && hoy < fin ? ' · esta semana' : '';
    return ini.getMonth() === f.getMonth() ? `${ini.getDate()} al ${f.getDate()} de ${MESES[f.getMonth()]}${actual}`
      : `${ini.getDate()} de ${MESES[ini.getMonth()]} al ${f.getDate()} de ${MESES[f.getMonth()]}${actual}`;
  }
  return `${cap(MESES[ini.getMonth()])} ${ini.getFullYear()}`;
}
export const periodoAnteriorTxt = () => ({ dia: 'el día anterior', semana: 'la semana anterior', mes: 'el mes anterior' })[E.periodo];
export const delPeriodoAnterior = () => ({ dia: 'del día anterior', semana: 'de la semana anterior', mes: 'del mes anterior' })[E.periodo];

// Días del periodo hasta hoy (los que ya pasaron o están corriendo)
export function diasDelPeriodo(periodo = E.periodo, ref = E.ref) {
  const { ini, fin } = rangoDe(periodo, ref);
  const tope = Math.min(+fin, +sumarDias(inicioDia(new Date()), 1));
  const lista = [];
  for (let d = new Date(ini); +d < tope; d = sumarDias(d, 1)) lista.push(new Date(d));
  return lista;
}
const deClave = clave => { const [y, m, d] = clave.split('-').map(Number); return new Date(y, m - 1, d); };
export const fechaCorta = clave => { const f = deClave(clave); return `${DIA_CORTO[f.getDay()]} ${f.getDate()}`; };
export const fechaLarga = clave => { const f = deClave(clave); return `${cap(DIAS[f.getDay()])} ${f.getDate()} de ${MESES[f.getMonth()]}`; };
export const diaSemanaDe = clave => deClave(clave).getDay();
export const msDe = v => (v && typeof v.toMillis === 'function') ? v.toMillis() : (v && typeof v.seconds === 'number') ? v.seconds * 1000 : (v instanceof Date ? +v : 0);
export const minutosDelDia = ms => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
export const horaTxt = min => new Date(2000, 0, 1, Math.floor(min / 60), Math.round(min % 60)).toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' });
export const horaCorta = h => { const x = ((h + 11) % 12) + 1; return `${x}${h < 12 ? 'a' : 'p'}`; };

export function marcaDia(fecha, n) {
  if (n <= 8) return `${DIA_CORTO[fecha.getDay()]} ${fecha.getDate()}`;
  const cada = n <= 16 ? 2 : 5;
  return fecha.getDate() === 1 || fecha.getDate() % cada === 0 ? String(fecha.getDate()) : '';
}

// ── Consultas ─────────────────────────────────────
const limpio = x => String(x || '').trim();
const cache_ = new Map(), enCurso_ = new Map();
// El periodo en curso se vuelve a pedir, pero no antes de 2 minutos (ir y venir entre vistas no relee todo)
const VIVO_MS = 2 * 60 * 1000;
const vivo_ = new Map();

// Revisiones del vehículo del periodo: quiénes salieron juntos cada día. fecha -> [Set de nombres]
async function equiposDe(area, ini, fin) {
  const col = AREAS[area].revisiones;
  const mapa = new Map();
  if (!col) return mapa;
  try {
    const snap = await db.collection(col).where('fecha', '>=', claveDia(ini)).where('fecha', '<', claveDia(fin)).get();
    snap.docs.forEach(d => {
      const r = d.data();
      const gente = new Set((Array.isArray(r.personal) ? r.personal : []).map(p => limpio(p?.nombre)).filter(Boolean));
      if (!gente.size) return;
      if (!mapa.has(r.fecha)) mapa.set(r.fecha, []);
      mapa.get(r.fecha).push(gente);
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
  if (area === 'cambios' || area === 'ami') {
    const col = area === 'ami' ? 'ami_ordenes' : 'cambios_ordenes';
    const [hechas, visitas] = await Promise.all([rango(col, 'fechaHecha'), rango(col, 'fechaVisita').catch(() => [])]);
    recs = hechas.filter(cambioRealizado).map(o => ({ dia: claveDia(o.fechaHecha), ms: msDe(o.fechaHecha), unidad: limpio(o.pareja) || 'Sin pareja',
      marco: limpio(o.hechaPor), extraGente: Array.isArray(o.parejaDelDia) ? o.parejaDelDia.map(limpio).filter(Boolean) : [],
      tipo: 'n', estado: o.estadoCampo, destino: limpio(o.pareja) }));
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
  // El equipo de CADA orden (las parejas cambian casi a diario y la pareja asignada en la app no
  // siempre es quien la hizo): quien la marcó + con quién salió ese día según la revisión del
  // vehículo; sin revisión, los que guardó el teléfono al marcar (Cambios: parejaDelDia); si no, solo
  // quien la marcó. Así a cada técnico solo se le cuenta lo de su pareja real de ese día.
  const equipos = await equiposDe(area, ini, fin);
  const equipoDe = r => {
    const g = new Set();
    if (r.marco) {
      g.add(r.marco);
      const rev = (equipos.get(r.dia) || []).find(e => e.has(r.marco));
      if (rev) rev.forEach(n => g.add(n));
      else (r.extraGente || []).forEach(n => g.add(n));
    } else (r.extraGente || []).forEach(n => g.add(n));
    return [...g].sort((a, b) => a.localeCompare(b, 'es'));
  };
  [...recs, ...extras].forEach(r => {
    r.personas = equipoDe(r);
    // La "unidad" del equipo (para la meta por pareja al día sin contar doble) = ese equipo
    if (r.personas.length) r.unidad = r.personas.join(' · ');
    delete r.extraGente;
  });
  return { recs, extras };
}

// Hoy: las parejas (o técnicos) asignadas al área, para que salgan aunque lleven 0
async function asignadosHoy(area) {
  const a = AREAS[area];
  const parejas = new Map(), personas = new Set();   // destino -> integrantes
  (await tecnicosActivos(db)).forEach(u => {
    if (u.asignacionActual?.area !== a.area) return;
    const nombre = limpio(u.displayName);
    if (area === 'fact') { if (nombre) { parejas.set(nombre, new Set([nombre])); personas.add(nombre); } return; }
    const dest = limpio(u.asignacionActual?.destino);
    if (dest && dest !== DESTINO_CONSULTA) {
      if (!parejas.has(dest)) parejas.set(dest, new Set());
      if (nombre) { parejas.get(dest).add(nombre); personas.add(nombre); }
    }
  });
  return {
    parejas: [...parejas.entries()].map(([dest, g]) => { const miembros = [...g].sort((a, b) => a.localeCompare(b, 'es')); return { nombre: miembros.join(' · ') || dest, miembros, destino: dest }; }),
    personas: [...personas],
  };
}

const SIN_ASIGNADOS = { parejas: [], personas: [] };

/** Datos de un área y periodo (los periodos ya cerrados quedan en memoria). */
export function datosDe(area, periodo, ref) {
  const { ini, fin } = rangoDe(periodo, ref);
  const clave = `${area}|${periodo}|${claveDia(ini)}`;
  const hoy = inicioDia(new Date());
  const pasado = +fin <= +hoy;
  if (pasado && cache_.has(clave)) return Promise.resolve(cache_.get(clave));
  const v = vivo_.get(clave);
  if (!pasado && v && Date.now() - v.en < VIVO_MS) return Promise.resolve(v.d);
  if (enCurso_.has(clave)) return enCurso_.get(clave);
  const esHoy = periodo === 'dia' && +ini === +hoy;
  const p = Promise.all([
    traer(area, ini, fin),
    esHoy ? asignadosHoy(area).catch(() => SIN_ASIGNADOS) : Promise.resolve(SIN_ASIGNADOS),
  ]).then(([t, asignados]) => {
    const d = { ...t, asignados };
    if (pasado) cache_.set(clave, d); else vivo_.set(clave, { d, en: Date.now() });
    return d;
  }).finally(() => enCurso_.delete(clave));
  enCurso_.set(clave, p);
  return p;
}

// ── Cálculos ──────────────────────────────────────
const metaAmi = destino => metaAmiDe(E.metasAmi, destino) || META_AMI_DEFECTO;
export const metaDe = (area, medida) => area === 'cambios' ? metas().cambios
  : area === 'ami' ? metaAmi('')
  : area === 'caract' ? (medida === 'ret' ? metas().caractRet : metas().caractInst)
  : E.metaFact;
/** Meta de una fila ese día (en AMI, la de la pareja con la que trabajó). */
export const metaDiaDe = (f, dia, area, medida) => f?.metaDia?.get(dia) ?? metaDe(area, medida);
/** Meta para textos y para la línea de las gráficas: en AMI, el promedio de las de esas filas. */
export function metaRef(area, medida, filas = []) {
  if (area !== 'ami') return metaDe(area, medida);
  const dias = filas.reduce((s, f) => s + (f.meta ? f.diasN : 0), 0);
  return dias ? Math.round(filas.reduce((s, f) => s + (f.meta || 0), 0) / dias) : metaDe(area, medida);
}
export const unidadDe = porPersona => porPersona ? 'técnico' : 'pareja';
export const unidadesDe = porPersona => porPersona ? 'técnicos' : 'parejas';
export const valorDia = (pd, medida, area = E.area) => !pd ? 0 : area === 'caract' ? (medida === 'ret' ? pd.ret : pd.inst) : pd.n;

/** Agrupa por pareja o por técnico. Cada fila: n (o inst/ret), días, personas, registros, cumplimiento. */
export function agrupar(d, area, porPersona) {
  const filas = new Map();
  const fila = nombre => {
    if (!filas.has(nombre)) filas.set(nombre, { nombre, n: 0, inst: 0, ret: 0, dias: new Set(), personas: new Set(), porDia: new Map(), recs: [], factibles: 0, noFactibles: 0, con: new Map(), conDia: new Map(), metaDia: area === 'ami' ? new Map() : null });
    return filas.get(nombre);
  };
  d.recs.forEach(r => {
    const destinos = porPersona ? (r.personas.length ? r.personas : ['Sin nombre']) : [r.unidad];
    destinos.forEach(nombre => {
      const f = fila(nombre);
      f.dias.add(r.dia);
      f.recs.push(r);
      if (f.metaDia) f.metaDia.set(r.dia, Math.max(f.metaDia.get(r.dia) || 0, metaAmi(r.destino)));
      (porPersona ? [r.unidad] : r.personas).forEach(p => f.personas.add(p));
      // Con quién trabajó (las parejas cambian casi a diario): días con cada compañero y compañeros de cada día
      if (porPersona) r.personas.forEach(p => {
        if (p === nombre) return;
        if (!f.con.has(p)) f.con.set(p, new Set());
        f.con.get(p).add(r.dia);
        if (!f.conDia.has(r.dia)) f.conDia.set(r.dia, new Set());
        f.conDia.get(r.dia).add(p);
      });
      const pd = f.porDia.get(r.dia) || { n: 0, inst: 0, ret: 0 };
      if (r.tipo === 'inst') { f.inst++; pd.inst++; }
      else if (r.tipo === 'ret') { f.ret++; pd.ret++; }
      else { f.n++; pd.n++; }
      f.porDia.set(r.dia, pd);
      if (r.resultado === 'factible') f.factibles++;
      else if (r.resultado === 'no_factible') f.noFactibles++;
    });
  });
  // Hoy: los asignados sin nada todavía también cuentan (una pareja asignada, solo si nadie de ella ya marcó algo)
  const conTrabajo = new Set(d.recs.flatMap(r => r.personas));
  const asignados = porPersona ? d.asignados.personas
    : d.asignados.parejas.filter(p => !p.miembros.some(m => conTrabajo.has(m))).map(p => p.nombre);
  asignados.forEach(nombre => {
    const f = fila(nombre);
    if (!f.metaDia || f.metaDia.size) return;
    const p = d.asignados.parejas.find(x => x.nombre === nombre || x.miembros.includes(nombre));
    f.metaHoy = metaAmi(p?.destino);
  });
  const lista = [...filas.values()].map(f => {
    // Día con 0 (asignado hoy sin nada aún): la meta de hoy igual cuenta
    const dias = f.dias.size || (asignados.includes(f.nombre) ? 1 : 0);
    const r = { ...f, diasN: dias, personas: [...f.personas].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })),
      companeros: [...f.con.entries()].map(([nombre, ds]) => ({ nombre, dias: ds.size })).sort((a, b) => b.dias - a.dias || a.nombre.localeCompare(b.nombre, 'es')),
      conDia: new Map([...f.conDia.entries()].map(([k, v]) => [k, [...v].sort((a, b) => a.localeCompare(b, 'es'))])) };
    delete r.con;
    if (area === 'caract') {
      r.metaInst = metas().caractInst * dias; r.metaRet = metas().caractRet * dias;
      r.pInst = r.metaInst ? r.inst / r.metaInst : 0; r.pRet = r.metaRet ? r.ret / r.metaRet : 0;
      r.p = (r.pInst + r.pRet) / 2;
    } else {
      r.meta = f.metaDia ? ([...f.metaDia.values()].reduce((s, n) => s + n, 0) || (dias ? f.metaHoy || metaDe(area) : 0)) : metaDe(area) * dias;
      r.p = r.meta ? r.n / r.meta : 0;
    }
    return r;
  });
  return lista.sort((a, b) => b.p - a.p || (b.n + b.inst + b.ret) - (a.n + a.inst + a.ret) || a.nombre.localeCompare(b.nombre, 'es'));
}

/**
 * Para comparar técnicos solo cuentan los que fueron una parte razonable del
 * periodo: al menos la mitad de los días que trabajó el equipo en esa área.
 * Quien fue un día a una campaña y llegó a la meta no es "el mejor técnico".
 * En la vista del día todos van un día: no aplica.
 */
export const diasEquipo = d => new Set(d.recs.map(r => r.dia)).size;
export const diasMinimos = (d, periodo = E.periodo) => periodo === 'dia' ? 1 : Math.max(1, Math.ceil(diasEquipo(d) / 2));

/** "Beto Prueba (5 días) y Ana Prueba (1 día)": con quién trabajó, los que más días primero (texto sin escapar). */
export function conQuienTxt(f, max = 3, conDias = true) {
  const c = f.companeros || [];
  if (!c.length) return '';
  const t = x => conDias ? `${x.nombre} (${x.dias} día${x.dias === 1 ? '' : 's'})` : x.nombre;
  if (c.length <= max) return c.length === 1 ? t(c[0]) : `${c.slice(0, -1).map(t).join(', ')} y ${t(c[c.length - 1])}`;
  return `${c.slice(0, max - 1).map(t).join(', ')} y ${c.length - max + 1} más`;
}

/** Serie por día del equipo: total, unidades que trabajaron y promedio por unidad. */
export function serieEquipo(filas, medida, dias = diasDelPeriodo()) {
  return dias.map(fecha => {
    const clave = claveDia(fecha);
    let total = 0, unidades = 0;
    filas.forEach(f => { const pd = f.porDia.get(clave); if (pd) { unidades++; total += valorDia(pd, medida); } });
    return { fecha, clave, total, unidades, prom: unidades ? total / unidades : 0 };
  });
}

/** Horario por día: primera y última marcada, y ritmo por hora. */
export function horarioDe(recs) {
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

/** Indicador de calidad de cada área (para comparar técnicos). */
export function calidadDe(f, extras, area = E.area) {
  if (area === 'cambios' || area === 'ami') {
    const visitas = extras.filter(r => r.tipo === 'visita').length;
    return { nombre: 'Efectividad', ayuda: 'realizadas de todo lo que visitaron', p: f.n + visitas ? f.n / (f.n + visitas) : null, visitas };
  }
  if (area === 'caract') {
    const inst = f.recs.filter(r => r.tipo === 'inst');
    const sin = extras.filter(r => r.tipo === 'sinlograr').length;
    return { nombre: 'Logradas', ayuda: 'instalaciones logradas de las órdenes que cerraron', p: inst.length + sin ? inst.length / (inst.length + sin) : null, sin };
  }
  return { nombre: 'Factibles', ayuda: 'factibles de las que cerraron', p: f.factibles + f.noFactibles ? f.factibles / (f.factibles + f.noFactibles) : null };
}
export const extrasDe = (d, nombre, porPersona) => (d.extras || []).filter(r => porPersona ? r.personas.includes(nombre) : r.unidad === nombre);

/** Días en que cumplió la meta (con la medida dada). */
export const diasConMeta = (f, medida) => [...f.porDia.entries()].filter(([dia, pd]) => valorDia(pd, medida) >= metaDiaDe(f, dia, E.area, medida)).length;

// ── Tendencia ─────────────────────────────────────
/** Periodos de la tendencia que terminan en el periodo de `ref`. */
export function periodosTendencia(gran, ref) {
  const n = gran === 'dia' ? 14 : gran === 'semana' ? 8 : 4;
  const lista = [];
  for (let i = n - 1; i >= 0; i--) {
    const r = refMovida(-i, ref, gran);
    const { ini, fin } = rangoDe(gran, r);
    if (+ini > +inicioDia(new Date())) continue;
    const etiqueta = gran === 'dia' ? `${DIA_CORTO[ini.getDay()]} ${ini.getDate()}`
      : gran === 'semana' ? `${ini.getDate()} ${MESES_CORTO[ini.getMonth()]}`
      : `${cap(MESES_CORTO[ini.getMonth()])}`;
    lista.push({ ref: r, ini, fin, clave: claveDia(ini), etiqueta, largo: etiquetaPeriodo(gran, r) });
  }
  return lista;
}

/** Datos de cada periodo de la tendencia (los días se sacan de sus semanas). */
export async function datosTendencia(area, gran, ref) {
  const pers = periodosTendencia(gran, ref);
  if (gran !== 'dia') {
    const datos = await Promise.all(pers.map(p => datosDe(area, gran, p.ref)));
    return pers.map((p, i) => ({ ...p, d: datos[i] }));
  }
  const semanas = new Map();
  pers.forEach(p => { const k = claveDia(rangoDe('semana', p.ini).ini); if (!semanas.has(k)) semanas.set(k, p.ini); });
  const porSemana = new Map();
  await Promise.all([...semanas.entries()].map(async ([k, ini]) => porSemana.set(k, await datosDe(area, 'semana', ini))));
  return pers.map(p => {
    const sd = porSemana.get(claveDia(rangoDe('semana', p.ini).ini));
    const dia = p.clave;
    return { ...p, d: { recs: sd.recs.filter(r => r.dia === dia), extras: (sd.extras || []).filter(r => r.dia === dia), asignados: SIN_ASIGNADOS } };
  });
}
