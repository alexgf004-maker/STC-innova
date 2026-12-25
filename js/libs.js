/**
 * js/libs.js
 * Librerías pesadas que se cargan solo cuando se usan (no al abrir la app).
 *
 * Excel (XLSX, 861 KB) y PDF (jsPDF, 356 KB) se cargaban al abrir la app para
 * todos, aunque casi nadie los usa en el día: en un teléfono lento con 3G la
 * primera apertura tardaba 2 s más y la app ocupaba más memoria.
 *
 * Uso: `await cargarXLSX();` (o `cargarPDF()`) antes de usar `XLSX` o
 * `window.jspdf`. La segunda vez ya está cargada y no espera nada.
 * Sin señal: el Service Worker (sw.js) guarda las dos en el teléfono, así que
 * siguen funcionando. Si aun así no cargan, se avisa y se lanza un error.
 *
 * El sello de integridad (integrity) es el mismo que tenían en index.html: si
 * el CDN entregara otro archivo, el navegador no lo corre.
 */
import { toast } from './ui.js';

const LIBS = {
  xlsx: {
    src: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
    integrity: 'sha512-r22gChDnGvBylk90+2e/ycr3RVrDi8DIOkIGNhJlKfuyQM4tIRAI062MaV8sfjQKYVGjOBaZBOA87z+IhZE9DA==',
    listo: () => !!window.XLSX,
    falla: 'No se pudo cargar el lector de Excel. Revisa la señal y vuelve a intentar.',
  },
  pdf: {
    src: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    integrity: 'sha512-qZvrmS2ekKPF2mSznTQsxqPgnpkI4DNTlrdUmTzrDgektczlKNRRhy5X5AAOnx5S09ydFYWWNSfcEqDTTHgtNA==',
    listo: () => !!(window.jspdf && window.jspdf.jsPDF),
    falla: 'No se pudo cargar el generador de PDF. Revisa la señal y vuelve a intentar.',
  },
};

export const URL_LIBS = Object.values(LIBS).map(l => l.src);

const cargando_ = {};

function cargar(nombre) {
  const lib = LIBS[nombre];
  if (lib.listo()) return Promise.resolve();
  if (!cargando_[nombre]) {
    cargando_[nombre] = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.integrity = lib.integrity;
      s.crossOrigin = 'anonymous';
      s.src = lib.src;
      s.onload = () => (lib.listo() ? res() : rej(new Error(lib.falla)));
      s.onerror = () => rej(new Error(lib.falla));
      document.head.appendChild(s);
    }).catch(err => {
      // Para que el siguiente intento lo vuelva a pedir (p. ej. ya con señal)
      delete cargando_[nombre];
      document.querySelectorAll(`script[src="${lib.src}"]`).forEach(x => x.remove());
      throw err;
    });
  }
  return cargando_[nombre];
}

export const cargarXLSX = () => cargar('xlsx');
export const cargarPDF = () => cargar('pdf');

/** Para botones sin manejo de error: carga Excel, o avisa y devuelve false. */
export async function xlsxListo() {
  try { await cargarXLSX(); return true; }
  catch (err) { toast(err.message, 'error'); return false; }
}
