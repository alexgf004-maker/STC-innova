/**
 * js/metas.js
 * Metas diarias por área, en un solo lugar.
 *
 * Antes el Inicio del técnico y la pantalla de Caracterización tenían cada uno
 * su propia meta (10 y 7 instalaciones) y contaban distinto: el técnico veía
 * números diferentes según la pantalla.
 *
 * Las metas las cambia la oficina desde Productividad y se guardan en
 * metas_config/general (Cambios y Caracterización). La de Factibilidades sigue
 * en factibilidades_config/general.meta (la usa su propio módulo) y las de AMI,
 * pareja por pareja, en ami_config/metas (ver metaAmiDe). Hasta que
 * cargan, o si no se pueden leer, valen las de siempre (METAS_DEFECTO).
 */
import { db } from './firebase.js';

export const METAS_DEFECTO = { cambios: 15, caractInst: 7, caractRet: 12 };
export const COL_METAS = 'metas_config';
const DOC_METAS = 'general';

// Se llena desde Firestore; quien lo lea en el momento de pintar ve la vigente.
const METAS = { ...METAS_DEFECTO };
let carga_ = null, cargadaEn_ = 0, listas_ = false;

/** Valor vigente de las metas (las de siempre hasta que cargan). */
export const metas = () => METAS;
export const metasListas = () => listas_;

function aplicar(v) {
  Object.keys(METAS_DEFECTO).forEach(k => {
    const n = Number(v && v[k]);
    METAS[k] = n > 0 ? Math.round(n) : METAS_DEFECTO[k];
  });
}

/** Lee las metas (una vez cada 10 min). Nunca falla: sin acceso quedan las de siempre. */
export function cargarMetas() {
  if (!carga_ || Date.now() - cargadaEn_ > 10 * 60 * 1000) {
    cargadaEn_ = Date.now();
    carga_ = db.collection(COL_METAS).doc(DOC_METAS).get()
      .then(d => { aplicar(d.exists ? d.data() : {}); listas_ = true; return METAS; })
      .catch(err => { console.warn('[metas]', err.message); listas_ = true; return METAS; });
  }
  return carga_;
}

/** Guarda metas (solo oficina). `cambios`: { cambios?, caractInst?, caractRet? }. */
export async function guardarMetas(cambios, quien) {
  const datos = {};
  Object.keys(METAS_DEFECTO).forEach(k => {
    if (cambios[k] == null) return;
    const n = Math.round(Number(cambios[k]));
    if (!(n > 0 && n <= 1000)) throw new Error('Cada meta debe ser un número de 1 a 1000.');
    datos[k] = n;
  });
  await db.collection(COL_METAS).doc(DOC_METAS).set({
    ...datos, actualizadoPor: quien || '', actualizado: firebase.firestore.Timestamp.now(),
  }, { merge: true });
  Object.assign(METAS, datos);
  cargadaEn_ = Date.now();
  carga_ = Promise.resolve(METAS);
}

// Caracterización, por pareja y por día. Una instalación cuenta solo si se
// logró en algún punto (titular o suplente): cerrar una orden solo con
// visitas no es instalación. Los retiros cuentan retirados y no retirados.
// (Con getters: siempre devuelve la meta vigente.)
export const META_CARACT = {
  get instalaciones() { return METAS.caractInst; },
  get retiros() { return METAS.caractRet; },
};

/** ¿La orden de Caracterización cuenta como instalación hecha? */
export const instalacionLograda = o => (o.estado === 'por_confirmar' || o.estado === 'confirmada') && !!o.logranoEn;

/** ¿El retiro ya se trabajó? (retirado o no se pudo) */
export const retiroHecho = r => r.estado === 'retirado' || r.estado === 'no_retirado';

// AMI: ami_config/metas = { parejas: { 'Pareja 1': 25 }, general: 15 }. Cada pareja
// tiene su meta diaria (Panel de AMI, "Cambiar metas"); la que no tenga usa la general
// (Productividad, Metas). Sin ninguna de las dos el técnico no ve meta (0) y
// Productividad compara con META_AMI_DEFECTO.
export const META_AMI_DEFECTO = 15;
export const refMetasAmi = () => db.collection('ami_config').doc('metas');
export const metaAmiDe = (datos, pareja) => Number(datos?.parejas?.[pareja]) || Number(datos?.general) || 0;

/** ¿La orden de Cambios (o AMI) cuenta como realizada? */
export const cambioRealizado = o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada';
