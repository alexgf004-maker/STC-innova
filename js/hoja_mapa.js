/**
 * hoja_mapa.js — Ventana "Deslizable" de la orden sobre el mapa (Cambios,
 * Caracterización y Factibilidades). Sigue al dedo:
 *   - se abre CORTA (lo necesario) y deja ver el mapa;
 *   - deslizar arriba, o tocar la pista o la rayita: se ve todo;
 *   - deslizar abajo: vuelve a la corta y, otra vez, se cierra.
 * Para volver al mapa: la X, deslizar abajo o tocar el mapa (nunca lo tapa entero).
 *
 * Fluidez: la ventana siempre está armada en su tamaño grande y solo se MUEVE
 * (transform). La corta es la misma bajada --baja px, con el pie subido lo mismo.
 * No animar alturas ni poner backdrop-filter aquí: sobre el mapa se traba.
 *
 * El contenido lo arma cada vista con: .hoja-corta (data-clave = id de la orden),
 * .hoja-mas y .hoja-pie. Sin .hoja-corta (avisos, formularios) se ve entera.
 *
 *   engancharHoja(hoja, { cerrar })   una sola vez, al crear la vista
 *   mostrarPunto(map, latlng, hoja)   corre el mapa si la ventana tapa el punto
 *   PISTA                             texto de ayuda para el pie
 */
const EQUIS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" width="18" height="18"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
const GRANDE = 'mp-abierta';
export const PISTA = '<button type="button" class="hoja-pista"><span>Desliza arriba para ver todo</span><span>Desliza abajo para volver al mapa</span></button>';

const bajaDe = hoja => parseFloat(hoja.dataset.baja) || 0;
function poner(hoja) {
  const baja = hoja.classList.contains(GRANDE) ? 0 : bajaDe(hoja);
  hoja.style.setProperty('--baja', baja + 'px');
  hoja.style.setProperty('--pie', baja + 'px');
  hoja.classList.toggle('hoja-baja', baja > 0);
  if (baja) hoja.querySelectorAll('.panel-scroll-info').forEach(e => { e.scrollTop = 0; });
}
function medir(hoja) {
  const corta = hoja.querySelector('.hoja-corta'), pie = hoja.querySelector('.hoja-pie');
  let baja = 0;
  hoja.classList.remove('hoja-sin-mas');   // medir siempre con la pista puesta, si no oscila
  if (corta && pie && window.innerWidth < 820) {
    const y = e => { let t = 0; for (let n = e; n && n !== hoja; n = n.offsetParent) t += n.offsetTop; return t; };   // sin contar lo movido
    baja = Math.round(y(pie) - y(corta) - corta.offsetHeight - 6);
    if (baja < 24) baja = 0;
  }
  hoja.dataset.baja = baja;
  hoja.classList.toggle('hoja-sin-mas', !baja);
  poner(hoja);
}
const alternar = hoja => { if (bajaDe(hoja)) { hoja.classList.toggle(GRANDE); poner(hoja); } };

export function engancharHoja(hoja, { cerrar }) {
  if (!hoja) return;
  const barra = document.createElement('div');
  barra.className = 'hoja-barra';
  barra.innerHTML = `<i></i><button type="button" class="hoja-x" title="Volver al mapa" aria-label="Volver al mapa">${EQUIS}</button>`;
  barra.querySelector('.hoja-x').onclick = e => { e.stopPropagation(); cerrar(); };

  hoja.addEventListener('click', e => {
    const ir = e.target.closest('[data-ir]');
    if (ir) window.open(`https://www.google.com/maps/dir/?api=1&destination=${ir.dataset.ir}`, '_blank');
    else if (e.target.closest('.hoja-pista, .hoja-barra')) alternar(hoja);
  });

  // Contenido nuevo: devolver la barra y medir. La misma orden refrescada
  // conserva cómo estaba (corta o abierta); otra orden empieza corta.
  let corta = null, clave = null;
  const tamano = window.ResizeObserver ? new ResizeObserver(() => { if (!hoja.classList.contains('hoja-mueve')) medir(hoja); }) : null;
  const alCambiar = () => {
    if (hoja.firstElementChild !== barra) hoja.prepend(barra);
    const c = hoja.querySelector('.hoja-corta');
    if (c !== corta) {
      if ((c?.dataset.clave || null) !== clave) hoja.classList.remove(GRANDE);
      corta = c; clave = c?.dataset.clave || null;
    }
    if (tamano) { tamano.disconnect(); [hoja, c, hoja.querySelector('.hoja-pie')].forEach(e => e && tamano.observe(e)); }
    medir(hoja);
  };
  alCambiar();
  new MutationObserver(alCambiar).observe(hoja, { childList: true, subtree: true });
  const alGirar = () => { if (hoja.isConnected) medir(hoja); else window.removeEventListener('resize', alGirar); };
  window.addEventListener('resize', alGirar);

  // ── El dedo ──
  let y0 = null, x0 = 0, base = 0, dy = 0, mueve = false, tope = false, ult = [];
  const enTope = t => {
    for (let n = t; n && n !== hoja.parentElement; n = n.parentElement) if (n.scrollTop > 0) return false;
    return true;
  };
  hoja.addEventListener('touchstart', e => {
    y0 = null; mueve = false; dy = 0;
    if (e.touches.length !== 1 || e.target.closest('input, textarea, select')) return;
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; ult = [];
    base = hoja.classList.contains('hoja-baja') ? bajaDe(hoja) : 0;
    tope = barra.contains(e.target) || enTope(e.target);
  }, { passive: true });
  hoja.addEventListener('touchmove', e => {
    if (y0 == null) return;
    const y = e.touches[0].clientY; dy = y - y0;
    if (!mueve) {
      if (Math.abs(dy) < 4) return;
      const vale = base ? true : dy > 0 && tope;   // abierta: hacia arriba (o sin estar al inicio) desplaza la información
      if (!vale || Math.abs(e.touches[0].clientX - x0) > Math.abs(dy)) { y0 = null; return; }
      mueve = true; y0 = y; dy = 0;                // sin salto al empezar
      hoja.classList.add('hoja-mueve');
    }
    if (e.cancelable) e.preventDefault();
    ult.push([e.timeStamp, y]); if (ult.length > 5) ult.shift();
    const pos = Math.max(0, base + dy);
    hoja.style.setProperty('--baja', pos + 'px');
    hoja.style.setProperty('--pie', Math.min(pos, bajaDe(hoja)) + 'px');
  }, { passive: false });
  const soltar = e => {
    if (y0 == null || !mueve) { y0 = null; return; }
    y0 = null; mueve = false;
    hoja.classList.remove('hoja-mueve');
    const [a, b] = [ult[0], ult[ult.length - 1]];
    const v = a && b && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0;   // px por ms
    const D = bajaDe(hoja), pos = Math.max(0, base + dy);
    if (e.type === 'touchcancel') poner(hoja);
    else if (pos > D + 60 || (v > .5 && dy > 20 && (base || !D))) { poner(hoja); cerrar(); }
    else {
      // Basta un poco (50 px) o un gesto rápido en cualquiera de los dos sentidos
      const abrir = D > 0 && (v < -.3 || (v <= .3 && (base ? dy < -50 : dy < 50)));
      hoja.classList.toggle(GRANDE, abrir);
      poner(hoja);
    }
  };
  hoja.addEventListener('touchend', soltar, { passive: true });
  hoja.addEventListener('touchcancel', soltar, { passive: true });
}

export function mostrarPunto(map, latlng, hoja) {
  if (!map || !hoja || window.innerWidth >= 820) return;   // en PC la ventana no tapa el centro
  const correr = () => {
    try {
      const caja = map.getContainer().getBoundingClientRect();
      const alto = hoja.offsetHeight - (hoja.classList.contains('hoja-baja') ? bajaDe(hoja) : 0);
      const libre = Math.min(caja.height, window.innerHeight - alto - caja.top);   // hasta dónde se ve el mapa
      const p = map.latLngToContainerPoint(latlng);
      const dentroX = p.x > 24 && p.x < caja.width - 24;
      if (p.y > 110 && p.y < libre - 24 && dentroX) return;
      map.panBy([dentroX ? 0 : p.x - caja.width / 2, p.y - Math.max(110, libre * .66)], { animate: true, duration: .3 });
    } catch (e) { /* el mapa ya se cerró */ }
  };
  // Si el mapa todavía va llegando al punto (se abrió desde la lista), esperar a que termine
  requestAnimationFrame(() => {
    if (map._animatingZoom || map._panAnim?._inProgress) map.once('moveend', () => requestAnimationFrame(correr)); else correr();
  });
}
