// Lo cerrado HOY en cada área (Inicio "En vivo" y Áreas de la oficina).
// Solo lee los documentos con fecha de hoy, no las colecciones completas, y
// guarda el resultado 60 s para que Inicio y Áreas no repitan lecturas.
import { db } from './firebase.js';
import { areaVisible } from './areas_ocultas.js';

const FUENTES = [
  { area: 'CAMBIOS',         col: 'cambios_ordenes',         fecha: 'fechaHecha', ok: o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada', txt: o => `marcó ${o.wo ? 'WO ' + o.wo : 'NC ' + (o.nc || '')} como realizada` },
  { area: 'Caracterizacion', col: 'caracterizacion_ordenes', fecha: 'fechaHecha', ok: o => o.estado === 'por_confirmar' || o.estado === 'confirmada', txt: o => `instaló en NC ${o.nc || o.ncTitular || ''}` },
  { area: 'Caracterizacion', col: 'caracterizacion_retiros', fecha: 'fechaHecho', ok: o => o.estado === 'retirado' || o.estado === 'no_retirado', txt: o => o.estado === 'retirado' ? 'registró un retiro' : 'marcó un retiro como no retirado' },
  { area: 'AMI',             col: 'ami_ordenes',             fecha: 'fechaHecha', ok: o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada', txt: o => `cambió el medidor AMI del NC ${o.nc || ''}` },
  { area: 'Factibilidades',  col: 'factibilidades_ordenes',  fecha: 'fechaHecha', ok: o => !!o.resultado, txt: o => `cerró la factibilidad ${o.orden || o.nc || ''}`.trim(), porTec: true },
  { area: 'Reclamos',        col: 'reclamos_siget',          fecha: 'fecha',      ok: () => true, txt: o => `registró ${o.wo ? 'WO ' + o.wo : 'un reclamo'}`, porTec: true },
];

let cache_ = null, cacheEn_ = 0, enCurso_ = null;

export function hechoHoy() {
  if (cache_ && Date.now() - cacheEn_ < 60000) return Promise.resolve(cache_);
  if (enCurso_) return enCurso_;
  const ini = new Date(); ini.setHours(0, 0, 0, 0);
  const desde = firebase.firestore.Timestamp.fromDate(ini);
  const toD = ts => ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
  const eventos = [];
  enCurso_ = Promise.all(FUENTES.filter(f => areaVisible(f.area)).map(f =>
    db.collection(f.col).where(f.fecha, '>=', desde).limit(600).get().then(snap => {
      snap.docs.forEach(d => {
        const o = d.data(); const t = toD(o[f.fecha]);
        if (!t || !f.ok(o)) return;
        const tec = o.hechaPor || o.tecnicoNombre || o.asignadoNombre || '';
        eventos.push({ area: f.area, t, quien: f.porTec ? tec : (o.pareja || tec), txt: f.txt(o), pareja: f.porTec ? (tec || '—') : (o.pareja || '—') });
      });
    }).catch(e => console.warn('[hecho_hoy]', f.col, e.message))))
    .then(() => { cache_ = eventos; cacheEn_ = Date.now(); enCurso_ = null; return eventos; });
  return enCurso_;
}
