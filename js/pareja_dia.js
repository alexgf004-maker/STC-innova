/**
 * js/pareja_dia.js
 * Quiénes andan hoy en la pareja del técnico (misma pareja Y misma área), para
 * guardarlo en la orden al marcarla realizada.
 *
 * Marcar una orden NUNCA debe esperar por este dato: con mala señal la consulta
 * podía tardar muchos segundos y mientras tanto la orden no se guardaba ni
 * cambiaba de color. Ahora se pide desde que se abre la confirmación y, si no
 * llega a tiempo, se usa lo último que sabía el teléfono.
 */
import { db } from './firebase.js';

const sabidas = new Map();    // clave -> nombres de la última respuesta de hoy
const pedidos = new Map();    // clave -> { cuando, promesa }
const claveDe = s => {
  const a = s?.asignacionActual;
  return a?.destino && a?.area ? `${a.area}|${a.destino}|${new Date().toDateString()}` : null;
};
const consulta = s => db.collection('users')
  .where('asignacionActual.destino', '==', s.asignacionActual.destino)
  .where('asignacionActual.area', '==', s.asignacionActual.area)
  .where('active', '==', true);
const nombres = snap => snap.docs.map(d => d.data().displayName).filter(Boolean);
const conTope = (promesa, ms) => Promise.race([promesa.catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);

/** Adelanta la consulta (al abrir la confirmación). No hace falta esperarla. */
export function pedirPareja(session) {
  const k = claveDe(session);
  if (!k) return Promise.resolve(null);
  const p = pedidos.get(k);
  if (p && Date.now() - p.cuando < 30000) return p.promesa;
  const promesa = consulta(session).get().then(snap => {
    const n = nombres(snap);
    if (n.length) sabidas.set(k, n);
    return n.length ? n : null;
  }).catch(() => { pedidos.delete(k); return null; });
  pedidos.set(k, { cuando: Date.now(), promesa });
  return promesa;
}

/** Nombres de la pareja de hoy; responde siempre en menos de 2 segundos. */
export async function parejaDeHoy(session) {
  const k = claveDe(session), yo = [session.displayName];
  if (!k) return yo;
  return await conTope(pedirPareja(session), 1200)
    || sabidas.get(k)
    || await conTope(Promise.resolve().then(() => consulta(session).get({ source: 'cache' })).then(s => { const n = nombres(s); return n.length ? n : null; }), 500)
    || yo;
}
