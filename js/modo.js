/**
 * js/modo.js
 * Modo oscuro / claro de la app (rediseño). Lo elige cada persona con el
 * interruptor del menú de cuenta y queda guardado en ESE teléfono
 * (localStorage innova_modo). index.html y login.html lo aplican en el <head>,
 * antes de pintar, para que no parpadee. Los colores salen de css/styles.css
 * (html[data-modo="claro"]).
 * Exporta: modoActual(), ponerModo(modo)
 */
const CLAVE = 'innova_modo';

export function modoActual() {
  return document.documentElement.dataset.modo === 'claro' ? 'claro' : 'oscuro';
}

export function ponerModo(modo) {
  const claro = modo === 'claro';
  if (claro) document.documentElement.dataset.modo = 'claro';
  else delete document.documentElement.dataset.modo;
  try { localStorage.setItem(CLAVE, claro ? 'claro' : 'oscuro'); } catch (e) { /* sin espacio: solo esta vez */ }
  // La franja de abajo de Android (la de la rayita) la pinta el teléfono con el
  // color del manifest de la app instalada, no la página: hay uno por modo.
  // Chrome actualiza la app instalada por su cuenta, puede tardar 1 o 2 días.
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', claro ? 'manifest-claro.json' : 'manifest.json');
  // La barra del teléfono toma el fondo nuevo cuando termina la transición.
  setTimeout(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', getComputedStyle(document.body).getPropertyValue('--tema-base').trim() || (claro ? '#f3f5f9' : '#060912'));
  }, 650);
  window.dispatchEvent(new CustomEvent('modo-cambiado', { detail: { modo: claro ? 'claro' : 'oscuro' } }));
}
