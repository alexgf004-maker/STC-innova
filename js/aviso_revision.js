/**
 * aviso_revision.js — Rediseño "Primero lo primero": la revisión del vehículo
 * pendiente ocupa el lugar grande de arriba del Inicio del técnico (con sus 3
 * pasos y un botón), y la meta queda atenuada debajo hasta terminarla. En el
 * menú de abajo, las pestañas que se abren con la revisión llevan candado.
 *
 * Sin dependencias: lo usan revision_vehiculo.js (Cambios, Caracterización,
 * Reclamos, Factibilidades) y views/mantenimiento.js.
 */

const ICO = {
  camion: '<path d="M4 17H2v-5h9V7h5.5l3.5 5h1a1 1 0 011 1v4h-1"/><path d="M8.5 17h7"/><path d="M13 7v5h7"/><circle cx="6.2" cy="17.5" r="2.2"/><circle cx="17.8" cy="17.5" r="2.2"/>',
  moto: '<circle cx="5" cy="16" r="3"/><circle cx="19" cy="16" r="3"/><path d="M7.5 14h5l4-4H6m1.5 4l4-4"/><path d="M13 6h2l1.5 3l2 4"/>',
  flecha: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
  candado: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
};
const svg = (d, n = 18) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;

/**
 * HTML de la tarjeta. Los textos que vienen de la base (nombres, pareja,
 * vehículo) deben llegar ya escapados.
 *   est      'sin' | 'firmar' | 'esperar'
 *   moto     checklist de moto (Factibilidades)
 *   detalle  línea bajo "Antes de salir" (pareja, vehículo)
 *   quien    quien llenó la revisión (para 'firmar')
 *   faltan   quienes faltan de firmar (para 'esperar')
 *   pareja   la llenan dos y firman los dos
 *   candado  qué se abre al terminarla
 */
export function tarjetaPrimero({ est = 'sin', moto = false, detalle = '', quien = '', faltan = '', pareja = true, candado = 'Órdenes y Mapa se abren al terminarla' }) {
  const pasos = moto ? ['Moto y km', 'Revisión', 'Equipo'] : ['Vehículo y km', 'Sí / No', 'Firmas'];
  const hechos = est === 'firmar' || est === 'esperar' ? 2 : 0;   // en las dos falta alguna firma
  const t = est === 'firmar'
    ? { tit: 'Falta tu firma', txt: `${quien || 'Tu compañero'} ya la llenó. Revisa lo que marcó y fírmala.`, btn: 'Revisar y firmar', clase: 'p' }
    : est === 'esperar'
      ? { tit: 'Esperando la otra firma', txt: `Falta la firma de ${faltan || 'tu compañero'} desde su teléfono. Todo se abre solo cuando firme.`, btn: 'Ver la revisión', clase: 'g' }
      : { tit: moto ? 'Revisa la moto' : 'Revisa el vehículo',
          txt: moto ? 'Tu moto y tu equipo de protección. Toma unos 3 minutos.'
            : pareja ? 'Lo llena uno de los dos y firman ambos. Toma unos 3 minutos.' : 'El vehículo y las herramientas. Toma unos 3 minutos.',
          btn: moto ? 'Empezar el checklist' : 'Empezar la revisión', clase: 'p' };
  return `<div class="rv-primero" id="rv-aviso">
    <div class="rv-primero-cab">
      <span class="rv-primero-ic">${svg(moto ? ICO.moto : ICO.camion, 28)}</span>
      <div style="min-width:0"><div class="rv-primero-lbl">Antes de salir</div>${detalle ? `<div class="rv-primero-det">${detalle}</div>` : ''}</div>
    </div>
    <div class="rv-primero-tit">${t.tit}</div>
    <div class="rv-primero-txt">${t.txt}</div>
    <div class="rv-primero-pasos">${pasos.map((p, i) => `<div class="${i < hechos ? 'hecho' : i === hechos ? 'ahora' : ''}"><b>${i < hechos ? svg(ICO.check, 14) : i + 1}</b>${p}</div>`).join('')}</div>
    <button class="rv-primero-btn ${t.clase}" id="rv-primero-btn">${t.btn} ${svg(ICO.flecha, 18)}</button>
    <div class="rv-primero-pie">${svg(ICO.candado, 15)} ${candado}</div>
  </div>`;
}

/** Pone o quita el candado en las pestañas del menú de abajo que abre la revisión. */
export function candadosMenu(tabs = [], on = false) {
  document.body.classList.toggle('rv-pendiente', !!on);
  document.querySelectorAll('.nav-item[data-tab]').forEach(el => {
    el.classList.toggle('rv-candado', !!on && tabs.includes(el.dataset.tab));
  });
}
