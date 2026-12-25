/**
 * js/mantenimiento_formato.js
 * Formato de finalización de una subestación (Mantenimiento no eléctrico): la hoja
 * "MANTENIMIENTO DE SUBESTACIONES" que se entrega al terminar el trabajo en una
 * subestación (Plan_de_Mantenimiento.xlsx de la oficina). Se llena en el teléfono
 * al cerrar la última jornada con "Trabajo terminado" (views/mantenimiento_formato.js)
 * y se guarda en el trabajo:
 *   mantenimiento_trabajos/{id}.formato = {
 *     jefeFaena, hora, charla: 'si'|'no', puntos: [{ nombre, v: 'si'|'no'|'na' }] (2 a 32),
 *     comentarios, firmaJefe: { nombre, imagen, firmadoEn } | null,
 *     supervisor: { nombre, imagen, firmadoEn } | null,
 *     llenadoPor, llenadoPorNombre, llenadoEn }
 *
 * El PDF copia la hoja TAL CUAL: la cuadrícula (anchos, altos y bordes) se sacó del
 * Excel, igual que las letras, las casillas (rectángulos redondeados, rellenos de
 * negro el marcado) y el logo (img/logo_innova.png). Carta, una página, centrada y
 * reducida como la imprime Excel ("ajustar a una página").
 */
import { PUNTOS_FORMATO, claveActividad, listaActividades, fechaTexto } from './mantenimiento_comun.js';
import { cargarPDF } from './libs.js';

export const HORA_FORMATO = '08:30 a 16:00';

// ── La hoja (del Excel: columnas B..I y filas 2..51) ──
const COLS = [16.57, 12.855, 9.855, 10.141, 8.57, 16.711, 16.711, 16.711];   // ancho en caracteres
const FILAS = [51.75, 32.25, 41.25, 18, 5.25, 20.25, 19.5, 3.75, 20.25, 26.25, 26.25, 26.25, 21.75, 26.25, 26.25, 26.25, 30, 22.5,
  26.25, 26.25, 31.5, 31.5, 31.5, 31.5, 26.25, 33.75, 27.75, 29.25, 29.25, 26.25, 31.5, 31.5, 31.5, 31.5, 31.5, 31.5, 31.5, 31.5, 31.5,
  23.25, 4.5, 18, 20.1, 20.1, 20.1, 20.1, 20.1, 20.1, 20.1, 20.1];   // alto en puntos
// Bordes: [línea entre filas, columna desde, hasta, grosor 1 fino / 2 medio] y [línea entre columnas, fila desde, hasta, grosor]
const BH = [[0, 0, 8, 2], [1, 0, 8, 2], [2, 5, 8, 1], [3, 0, 5, 1], [3, 5, 8, 2], [4, 0, 8, 2], [5, 0, 8, 2], [6, 0, 7, 1], [7, 0, 7, 1],
  ...Array.from({ length: 40 }, (_, i) => [9 + i, 0, 8, 1]), [49, 0, 4, 1], [49, 5, 8, 1], [50, 0, 8, 2]];
const BV = [[0, 0, 50, 2], [1, 1, 4, 1], [1, 41, 42, 1], [5, 0, 4, 2], [5, 6, 7, 1], [5, 9, 40, 1], [6, 1, 4, 1], [6, 6, 7, 1], [6, 9, 40, 1],
  [7, 1, 3, 1], [7, 6, 7, 1], [7, 9, 40, 1], [8, 0, 41, 2], [8, 41, 48, 1], [8, 48, 50, 2]];
// Casillas: a cuántos puntos del borde izquierdo de su columna (SI, NO, N/A) y su tamaño
const CASILLA = { x: { 5: 18.8, 6: 23, 7: 27.1 }, w: 16.5, h: 12 };
const FILA_CHARLA = 6, FILA_PUNTO2 = 9;   // la 1 (charla) y desde dónde van la 2 a la 32
const ARIAL = 1, CALIBRI = 0.9;           // Calibri se ve más chica que Helvetica al mismo tamaño

// Carta en puntos, márgenes del Excel (izq. 0.51", der. 0.31", arriba y abajo 0.16")
const PAG = { w: 612, h: 792, izq: 36.85, der: 22.68, arr: 11.34, aba: 11.34 };

const anchoPt = w => Math.trunc(w * 7 + 5) * 0.75;   // ancho de columna de Excel -> puntos

/** Prellenado desde las jornadas del trabajo: lo que se marcó algún día queda en "SI". */
export function prellenar(jornadas) {
  const hechas = new Set((jornadas || []).flatMap(j => listaActividades(j)).map(claveActividad));
  const v = n => (hechas.has(claveActividad(n)) ? 'si' : '');
  return { charla: v(PUNTOS_FORMATO[0]), puntos: PUNTOS_FORMATO.slice(1).map(nombre => ({ nombre, v: v(nombre) })) };
}

/** ¿Le falta algo para guardarse? Devuelve el texto del aviso o ''. */
export function faltaEnFormato(f) {
  if (!f.charla) return 'Marca si hubo charla de seguridad (punto 1)';
  const i = (f.puntos || []).findIndex(p => !p.v);
  if (i >= 0) return `Marca SI, NO o N/A en el punto ${i + 2}`;
  return '';
}

// ── Imágenes ──
function cargarImagen(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('no se pudo cargar la imagen')); im.src = src; });
}
let logo_ = null;
async function logo() {
  if (logo_) return logo_;
  const im = await cargarImagen('img/logo_innova.png');
  const cv = document.createElement('canvas');
  cv.width = im.naturalWidth; cv.height = im.naturalHeight;
  cv.getContext('2d').drawImage(im, 0, 0);
  logo_ = { data: cv.toDataURL('image/png'), w: im.naturalWidth, h: im.naturalHeight };
  return logo_;
}
// La firma (fondo blanco) con el fondo transparente, para que no tape las líneas de la hoja
async function firmaTransparente(dataUrl) {
  const im = await cargarImagen(dataUrl);
  const cv = document.createElement('canvas');
  cv.width = im.naturalWidth; cv.height = im.naturalHeight;
  const cx = cv.getContext('2d');
  cx.drawImage(im, 0, 0);
  const d = cx.getImageData(0, 0, cv.width, cv.height);
  for (let i = 0; i < d.data.length; i += 4) {
    const claro = Math.min(d.data[i], d.data[i + 1], d.data[i + 2]);
    if (claro > 235) d.data[i + 3] = 0;
  }
  cx.putImageData(d, 0, 0);
  return { data: cv.toDataURL('image/png'), w: im.naturalWidth, h: im.naturalHeight };
}

/**
 * PDF del formato. `t`: el trabajo con su formato (t.formato). Descarga el PDF
 * o, con `abrir` y la pestaña abierta en el mismo toque, lo muestra ahí.
 */
export async function descargarFormatoSubPdf(t, { abrir = false, ventana = null } = {}) {
  await cargarPDF();   // se carga al usarlo (js/libs.js)
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF) throw new Error('No se cargó el generador de PDF. Revisa la conexión y vuelve a intentar.');
  const f = t.formato || {};
  const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'portrait' });

  const totW = COLS.reduce((a, w) => a + anchoPt(w), 0), totH = FILAS.reduce((a, h) => a + h, 0);
  const s = Math.min((PAG.w - PAG.izq - PAG.der) / totW, (PAG.h - PAG.arr - PAG.aba) / totH);
  const x0 = PAG.izq + (PAG.w - PAG.izq - PAG.der - totW * s) / 2, y0 = PAG.arr;
  const X = [x0]; COLS.forEach(w => X.push(X[X.length - 1] + anchoPt(w) * s));
  const Y = [y0]; FILAS.forEach(h => Y.push(Y[Y.length - 1] + h * s));

  // Bordes
  doc.setDrawColor(0, 0, 0);
  const grosor = g => (g === 2 ? 0.95 : 0.45);
  BH.forEach(([r, c1, c2, g]) => { doc.setLineWidth(grosor(g)); doc.line(X[c1], Y[r], X[c2], Y[r]); });
  BV.forEach(([c, r1, r2, g]) => { doc.setLineWidth(grosor(g)); doc.line(X[c], Y[r1], X[c], Y[r2]); });

  // Texto en una celda (o celdas unidas) [r, c] a [r2, c2]
  const PAD = 2.2 * s * 1.6;
  const texto = (r, c, r2, c2, t, { tam = 11, b = false, h = 'left', v = 'center', letra = CALIBRI, ajustar = true } = {}) => {
    if (t == null || t === '') return;
    const pt = tam * s * letra;
    doc.setFont('helvetica', b ? 'bold' : 'normal');
    doc.setFontSize(pt);
    doc.setTextColor(0, 0, 0);
    const ancho = X[c2] - X[c] - PAD * 2;
    const lineas = ajustar ? doc.splitTextToSize(String(t), ancho) : [String(t)];
    const alto = pt * 1.08;
    const total = lineas.length * alto;
    let y = v === 'bottom' ? Y[r2] - PAD * 0.6 - total + alto * 0.78 : (Y[r] + Y[r2]) / 2 - total / 2 + alto * 0.78;
    lineas.forEach(l => {
      const x = h === 'center' ? (X[c] + X[c2]) / 2 : X[c] + PAD;
      doc.text(l, x, y, { align: h === 'center' ? 'center' : 'left' });
      y += alto;
    });
  };
  const casilla = (r, c, marcada) => {
    const w = CASILLA.w * s, hh = CASILLA.h * s;
    const x = X[c] + CASILLA.x[c] * s, y = (Y[r] + Y[r + 1]) / 2 - hh / 2;
    doc.setLineWidth(0.6);
    doc.setDrawColor(0, 0, 0);
    if (marcada) { doc.setFillColor(0, 0, 0); doc.roundedRect(x, y, w, hh, 2 * s, 2 * s, 'FD'); }
    else doc.roundedRect(x, y, w, hh, 2 * s, 2 * s, 'S');
  };
  const opciones = (r, valor, conNA) => {
    texto(r, 5, r + 1, 6, 'SI', { tam: 10, b: true, letra: ARIAL });
    texto(r, 6, r + 1, 7, 'NO', { tam: 11, b: true, letra: ARIAL });
    casilla(r, 5, valor === 'si');
    casilla(r, 6, valor === 'no');
    if (conNA) { texto(r, 7, r + 1, 8, 'N/A', { tam: 11, b: true }); casilla(r, 7, valor === 'na'); }
  };

  // Encabezado
  texto(0, 0, 1, 5, 'MANTENIMIENTO DE SUBESTACIONES', { tam: 12, b: true, h: 'center', letra: ARIAL });
  try {
    const lg = await logo();
    const hh = (Y[1] - Y[0]) * 0.55, ww = hh * lg.w / lg.h;
    doc.addImage(lg.data, 'PNG', (X[5] + X[8]) / 2 - ww / 2, (Y[0] + Y[1]) / 2 - hh / 2, ww, hh);
  } catch (err) { console.warn('[formato] logo:', err.message); }
  texto(1, 0, 3, 1, 'SUBESTACIÓN', { tam: 10, b: true, h: 'center', letra: ARIAL });
  texto(1, 1, 3, 5, t.subestacion || '', { tam: 12, h: 'center', letra: ARIAL });
  texto(1, 5, 2, 6, 'INICIO DEL TRABAJO', { tam: 10, b: true, h: 'center', letra: ARIAL });
  texto(1, 6, 2, 7, 'FECHA:', { tam: 10, b: true, h: 'center', letra: ARIAL });
  texto(1, 7, 2, 8, fechaTexto(t.inicio), { tam: 10, h: 'center', letra: ARIAL });
  texto(2, 5, 3, 6, 'FINALIZACIÓN DEL TRABAJO', { tam: 10, b: true, h: 'center', letra: ARIAL });
  texto(2, 6, 3, 7, 'FECHA:', { tam: 10, b: true, h: 'center', letra: ARIAL });
  texto(2, 7, 3, 8, fechaTexto(t.fin || (t.dias || []).slice().sort().pop()), { tam: 10, h: 'center', letra: ARIAL });
  texto(3, 0, 4, 1, 'JEFE DE FAENA', { tam: 10, b: true, letra: ARIAL });
  texto(3, 1, 4, 5, f.jefeFaena || '', { tam: 10, h: 'center', letra: ARIAL });
  texto(3, 5, 4, 6, 'HORA', { tam: 10, b: true, h: 'center', letra: ARIAL });
  texto(3, 6, 4, 8, f.hora || HORA_FORMATO, { tam: 10, b: true, h: 'center', letra: ARIAL });

  // I - Seguridad y II - Mantenimiento
  texto(5, 0, 6, 8, 'I - SEGURIDAD', { tam: 12, b: true });
  texto(FILA_CHARLA, 0, FILA_CHARLA + 1, 5, `1. ${PUNTOS_FORMATO[0].toUpperCase()}`);
  opciones(FILA_CHARLA, f.charla, false);
  texto(8, 0, 9, 8, 'II - MANTENIMIENTO', { tam: 12, b: true });
  PUNTOS_FORMATO.slice(1).forEach((nombre, i) => {
    const r = FILA_PUNTO2 + i;
    texto(r, 0, r + 1, 5, `${i + 2}. ${nombre}`);
    opciones(r, (f.puntos || []).find(p => claveActividad(p.nombre) === claveActividad(nombre))?.v || '', true);
  });

  // Comentarios: la primera línea sigue a "COMENTARIOS:" y las demás van a todo lo ancho
  texto(41, 0, 42, 1, 'COMENTARIOS:', { v: 'bottom', ajustar: false });
  const com = String(f.comentarios || '').trim();
  if (com) {
    const pt = 11 * s * CALIBRI;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(pt);
    const primera = doc.splitTextToSize(com, X[8] - X[1] - PAD * 2);
    const l1 = primera[0];
    const resto = doc.splitTextToSize(com.slice(com.indexOf(l1) + l1.length).trim(), X[8] - X[0] - PAD * 2);
    texto(41, 1, 42, 8, l1, { v: 'bottom', ajustar: false });
    resto.slice(0, 6).forEach((l, i) => texto(42 + i, 0, 43 + i, 8, l, { v: 'bottom', ajustar: false }));
  }

  // Firmas: sobre la línea de "Jefe de Faena" y "Firma de Supervisor"
  const firma = async (fi, c1, c2) => {
    if (!fi?.imagen) return;
    try {
      const im = await firmaTransparente(fi.imagen);
      const hh = (Y[49] - Y[47]) * 1.05, ww = Math.min(hh * im.w / im.h, (X[c2] - X[c1]) * 0.8);
      const h2 = ww * im.h / im.w;
      doc.addImage(im.data, 'PNG', (X[c1] + X[c2]) / 2 - ww / 2, Y[49] - h2 + 1.5, ww, h2);
    } catch (err) { console.warn('[formato] firma:', err.message); }
  };
  await firma(f.firmaJefe, 0, 5);
  await firma(f.supervisor, 5, 8);
  texto(49, 0, 50, 5, 'Jefe de Faena', { h: 'center', v: 'bottom', ajustar: false });
  texto(49, 5, 50, 8, 'Firma de Supervisor', { h: 'center', v: 'bottom', ajustar: false });
  if (f.supervisor?.nombre) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(5.5); doc.setTextColor(90, 90, 90);
    doc.text(f.supervisor.nombre, X[5] + PAD, Y[49] - 1.5);
  }

  const nombre = `Formato_${String(t.subestacion || 'Subestacion').normalize('NFD').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '_')}_${t.fin || t.inicio || ''}.pdf`;
  if (abrir && ventana && !ventana.closed) {
    try { ventana.location.href = doc.output('bloburl'); return; } catch {}
  }
  try { ventana?.close(); } catch {}
  doc.save(nombre);
}
