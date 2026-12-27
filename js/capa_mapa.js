/**
 * Capa base de los mapas (rediseño "Aura sobrio").
 * "Calle" es la del diseño: sigue el modo de la app (oscura en modo oscuro,
 * clara en modo claro). "Satélite" es la de antes. El técnico cambia con el
 * botón de capas y la app recuerda su elección en este teléfono.
 */
const URLS = {
  calle:    'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
  satelite: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
};
const CLAVE = 'stc_capa_mapa';
const TRANSPARENTE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function guardada() {
  try { return localStorage.getItem(CLAVE) === 'satelite' ? 'satelite' : 'calle'; } catch { return 'calle'; }
}

/** Crea la capa base en el mapa y la devuelve (con .cambiar() y .tipo()).
 *  fija: 'calle' | 'satelite' para no seguir la elección guardada (mapa pequeño del Inicio). */
export function crearCapaBase(map, extra = {}, fija = null) {
  let tipo = fija || guardada();
  const capa = L.tileLayer(URLS[tipo], {
    maxZoom: 20, attribution: '© Google', keepBuffer: 4,
    errorTileUrl: TRANSPARENTE, className: 'capa-base', ...extra,
  }).addTo(map);
  capa.on('tileerror', () => {});
  const marcar = () => map.getContainer().classList.toggle('capa-calle', tipo === 'calle');
  marcar();
  capa.tipo = () => tipo;
  capa.cambiar = () => {
    tipo = tipo === 'calle' ? 'satelite' : 'calle';
    try { localStorage.setItem(CLAVE, tipo); } catch {}
    capa.setUrl(URLS[tipo]);
    marcar();
    return tipo;
  };
  return capa;
}

/**
 * Selector visible "Mapa | Satélite" (abajo a la derecha, sobre los botones de
 * zoom). Llamarlo DESPUÉS de agregar el zoom: Leaflet apila los controles de
 * abajo poniendo el último encima.
 */
export function selectorCapa(map, capa) {
  const Ctl = L.Control.extend({
    options: { position: 'bottomright' },
    onAdd() {
      const caja = L.DomUtil.create('div', 'mapa-capas');
      caja.innerHTML = '<button type="button" data-t="calle">Mapa</button><button type="button" data-t="satelite">Satélite</button>';
      const marcar = () => caja.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === capa.tipo()));
      caja.querySelectorAll('button').forEach(b => b.onclick = e => {
        e.stopPropagation();
        if (b.dataset.t !== capa.tipo()) capa.cambiar();
        marcar();
      });
      L.DomEvent.disableClickPropagation(caja);
      marcar();
      return caja;
    },
  });
  return new Ctl().addTo(map);
}

const ICONO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';

/** Botón para cambiar entre Calle y Satélite; se pone antes de "antes" (o al final de "caja"). */
export function botonCapa(capa, caja, antes = null) {
  if (!caja) return null;
  const b = document.createElement('button');
  b.className = 'mapa-btn-icon mapa-btn-capa';
  const titulo = () => (capa.tipo() === 'calle' ? 'Ver satélite' : 'Ver calles');
  b.title = titulo(); b.setAttribute('aria-label', titulo());
  b.innerHTML = ICONO;
  b.onclick = e => { e.stopPropagation(); capa.cambiar(); b.title = titulo(); b.setAttribute('aria-label', titulo()); };
  caja.insertBefore(b, antes);
  return b;
}
