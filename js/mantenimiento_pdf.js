/**
 * js/mantenimiento_pdf.js
 * Formato en PDF de una jornada de Mantenimiento no eléctrico: la misma hoja
 * de papel que llenaban las cuadrillas, ahora con lo que recogió la app, como
 * evidencia descargable para la oficina. Mismo contenido que el papel, con
 * presentación de documento: encabezado con la marca en cada página, datos en
 * un recuadro, firmas en tarjetas y "Página X de Y". No agregar datos que no
 * estén en el formato original (lo pidió la oficina).
 *
 *   Página 1  RESUMEN AL FINAL DE LA JORNADA: solo lo del papel:
 *             subestación, encargado/a, fecha, observaciones en renglones y
 *             el personal con su firma (sin usuario en la app: "Otros").
 *   Página 2  Actividades (tabla numerada).
 *   Después   Registro fotográfico (6 por página, en orden y con su hora),
 *             si se piden las fotos.
 *
 * Usa jsPDF (global, cargado en index.html). Letra Helvetica: lleva tildes y ñ.
 */
import { MOMENTOS, fechaTexto, listaActividades, horaTexto, firmaDe } from './mantenimiento_comun.js';
import { urlFoto } from './mantenimiento_fotos.js';

const ANCHO = 215.9, ALTO = 279.4, MI = 18, MD = ANCHO - 18, UTIL = MD - MI;   // carta, en mm
// Colores (RGB): azul marino de la marca, verde de Mantenimiento, grises
const C = {
  tinta: [15, 23, 42], marca: [30, 58, 95], verde: [77, 124, 15], verdeClaro: [236, 252, 203],
  gris: [100, 116, 139], grisClaro: [148, 163, 184], linea: [203, 213, 225], fondo: [248, 250, 252], borde: [226, 232, 240],
  azulTexto: [30, 64, 175],
};

const nombreArchivo = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Subestacion';

function blobADataUrl(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
}

/**
 * Arma y descarga el PDF.
 * opciones: { firmas (de leerFirmas), conFotos, onAvance(texto) }
 * Devuelve { paginas, fotosFaltantes }.
 */
// Documento con el estilo de Mantenimiento: encabezado de marca, secciones y
// "Página X de Y". `sub` va debajo del título del encabezado.
function crearDoc(sub, area = 'Mantenimiento no eléctrico') {
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF) throw new Error('No se cargó el generador de PDF (revisa la señal y recarga la app)');
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const color = (fn, c) => doc[fn](c[0], c[1], c[2]);
  const fuente = (estilo, tam, c = C.tinta) => { doc.setFont('helvetica', estilo); doc.setFontSize(tam); color('setTextColor', c); };
  // Encabezado de cada página: franja verde, marca a la izquierda y el
  // documento a la derecha
  const encabezado = titulo => {
    color('setFillColor', C.verde); doc.rect(0, 0, ANCHO, 4, 'F');
    color('setFillColor', C.marca); doc.rect(0, 4, ANCHO, 1, 'F');
    fuente('bold', 12, C.marca); doc.text('INNOVA STC', MI, 15);
    fuente('normal', 8, C.gris); doc.text(area, MI, 19.5);
    fuente('bold', 10, C.tinta); doc.text(titulo, MD, 15, { align: 'right' });
    fuente('normal', 8, C.gris); doc.text(sub, MD, 19.5, { align: 'right' });
    color('setDrawColor', C.borde); doc.setLineWidth(0.3); doc.line(MI, 23.5, MD, 23.5);
  };
  // Título de sección con su marca verde
  const seccion = (txt, y) => {
    color('setFillColor', C.verde); doc.rect(MI, y - 3.2, 1.6, 4.2, 'F');
    fuente('bold', 9.5, C.marca); doc.text(txt.toUpperCase(), MI + 4, y);
    return y + 5;
  };
  const numerarPaginas = () => {
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      color('setDrawColor', C.borde); doc.setLineWidth(0.3); doc.line(MI, ALTO - 14, MD, ALTO - 14);
      fuente('normal', 7, C.grisClaro);
      doc.text(`Página ${p} de ${total}`, MD, ALTO - 9.5, { align: 'right' });
    }
    return total;
  };
  return { doc, color, fuente, encabezado, seccion, numerarPaginas };
}

export async function descargarFormatoPdf(j, { firmas = {}, conFotos = true, onAvance } = {}) {
  const { doc, color, fuente, encabezado, seccion, numerarPaginas } = crearDoc(`${j.subestacion || 'Subestación'} · ${fechaTexto(j.fecha)}`);

  // ── Página 1: resumen ──
  encabezado('Resumen de la jornada');
  fuente('bold', 17, C.tinta);
  doc.text('RESUMEN AL FINAL DE LA JORNADA', ANCHO / 2, 37, { align: 'center' });

  // Datos en un recuadro de 2 columnas
  // Solo los datos del formato original: subestación, encargado/a y fecha
  const datos = [
    ['Subestación', j.subestacion || '—', 0.42],
    ['Encargado/a de subestación', j.encargadoSubestacion || '—', 0.38],
    ['Fecha', fechaTexto(j.fecha) || '—', 0.20],
  ];
  let y = 46;
  const cajaAlto = 17;
  color('setFillColor', C.fondo); color('setDrawColor', C.borde); doc.setLineWidth(0.3);
  doc.roundedRect(MI, y, UTIL, cajaAlto, 2.5, 2.5, 'FD');
  let x0 = MI;
  datos.forEach(([k, v, ancho], i) => {
    const w = UTIL * ancho;
    if (i) { color('setDrawColor', C.borde); doc.line(x0, y + 3, x0, y + cajaAlto - 3); }
    fuente('bold', 6.8, C.grisClaro); doc.text(k.toUpperCase(), x0 + 5, y + 6.5);
    fuente('bold', 10.5, C.tinta); doc.text(doc.splitTextToSize(String(v), w - 9)[0], x0 + 5, y + 12.3);
    x0 += w;
  });
  y += cajaAlto + 10;

  // Observaciones en renglones (como las líneas del papel)
  y = seccion('Observaciones', y);
  const textos = String(j.observaciones || '').split(/\n+/).map(t => t.trim()).filter(Boolean);
  fuente('normal', 10.5);
  const renglones = textos.flatMap(t => doc.splitTextToSize('•  ' + t, UTIL - 6));
  const n = Math.max(6, renglones.length);
  y += 4;
  for (let i = 0; i < n; i++) {
    const yy = y + i * 8.5;
    color('setDrawColor', C.linea); doc.setLineWidth(0.2); doc.line(MI, yy + 1.6, MD, yy + 1.6);
    if (renglones[i]) { fuente('normal', 10.5, C.azulTexto); doc.text(renglones[i], MI + 2, yy); }
  }
  if (!textos.length) { fuente('italic', 9, C.grisClaro); doc.text('Sin observaciones', MI + 2, y); }
  y += n * 8.5 + 8;

  // Personal y firmas: tarjetas en 2 columnas (firma arriba, línea y nombre)
  const presentes = j.personal || [];
  const conUsuario = presentes.filter(p => p.uid || !p.sinUsuario);
  const otros = presentes.filter(p => !p.uid && p.sinUsuario);
  const TW = (UTIL - 6) / 2, TH = 28;
  const nuevaPagina = () => { doc.addPage(); encabezado('Resumen de la jornada'); y = 34; };
  if (y + 14 + TH > ALTO - 20) nuevaPagina();
  y = seccion('Personal y firmas', y);
  y += 2;
  if (!conUsuario.length && !otros.length) { fuente('italic', 9, C.grisClaro); doc.text('No se marcó personal.', MI + 2, y + 4); y += 10; }
  for (let i = 0; i < conUsuario.length; i++) {
    const col = i % 2;
    if (col === 0 && i > 0) y += TH + 5;
    if (col === 0 && y + TH > ALTO - 20) nuevaPagina();
    const x = MI + col * (TW + 6), p = conUsuario[i], f = firmaDe(firmas, p);
    color('setDrawColor', C.borde); doc.setLineWidth(0.3); doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, TW, TH, 2, 2, 'FD');
    if (f?.imagen) {
      try {
        const pr = doc.getImageProperties(f.imagen), r = pr.width / pr.height;
        let h = 15, w = h * r;
        if (w > TW - 16) { w = TW - 16; h = w / r; }
        doc.addImage(f.imagen, 'PNG', x + (TW - w) / 2, y + 18 - h, w, h);
      } catch {}
    }
    color('setDrawColor', C.grisClaro); doc.setLineWidth(0.3); doc.line(x + 8, y + 19.5, x + TW - 8, y + 19.5);
    fuente('bold', 9, C.tinta); doc.text(String(p.nombre || '').toUpperCase(), x + TW / 2, y + 24.5, { align: 'center' });
  }
  if (conUsuario.length) y += TH + 7;
  if (otros.length) {
    if (y + 10 > ALTO - 20) nuevaPagina();
    fuente('bold', 8, C.gris); doc.text('OTROS (sin usuario en la app):', MI, y);
    fuente('normal', 9, C.tinta);
    doc.text(doc.splitTextToSize(otros.map(p => p.nombre).join(', '), UTIL - 52), MI + 50, y);
  }

  // ── Página 2: actividades ──
  doc.addPage();
  encabezado('Actividades');
  fuente('bold', 17, C.tinta);
  doc.text('Actividades', ANCHO / 2, 37, { align: 'center' });
  const acts = listaActividades(j);
  y = 46;
  // Cabecera de la tabla
  color('setFillColor', C.marca); doc.roundedRect(MI, y, UTIL, 8, 1.5, 1.5, 'F');
  fuente('bold', 8, [255, 255, 255]); doc.text('N.º', MI + 5, y + 5.4); doc.text('ACTIVIDAD', MI + 18, y + 5.4);
  y += 8;
  (acts.length ? acts : ['(Sin actividades registradas)']).forEach((a, i) => {
    fuente('normal', 10.5);
    const lineas = doc.splitTextToSize(a, UTIL - 24);
    const h = Math.max(9, lineas.length * 5 + 4);
    if (y + h > ALTO - 20) { doc.addPage(); encabezado('Actividades'); y = 34; }
    if (i % 2 === 0) { color('setFillColor', C.fondo); doc.rect(MI, y, UTIL, h, 'F'); }
    color('setDrawColor', C.borde); doc.setLineWidth(0.2); doc.line(MI, y + h, MD, y + h);
    if (acts.length) { color('setFillColor', C.verdeClaro); doc.circle(MI + 7, y + h / 2, 3, 'F'); fuente('bold', 8, C.verde); doc.text(String(i + 1), MI + 7, y + h / 2 + 1.1, { align: 'center' }); }
    fuente('normal', 10.5, acts.length ? C.tinta : C.grisClaro);
    doc.text(lineas, MI + 18, y + 5.8);
    y += h;
  });

  // ── Registro fotográfico ──
  let faltantes = 0;
  const fotos = conFotos ? [...(j.fotos || [])].sort((a, b) => (a.tomadaEn || 0) - (b.tomadaEn || 0)) : [];
  const CW = (UTIL - 8) / 2, CH = 62, FILAS = 3;
  for (let i = 0; i < fotos.length; i++) {
    const k = i % (FILAS * 2);
    if (k === 0) {
      doc.addPage();
      encabezado('Registro fotográfico');
      fuente('bold', 14, C.tinta); doc.text('Registro fotográfico', MI, 33);
      fuente('normal', 8.5, C.gris); doc.text(`${fotos.length} foto${fotos.length !== 1 ? 's' : ''} en orden de hora`, MD, 33, { align: 'right' });
    }
    const f = fotos[i];
    onAvance?.(`Agregando foto ${i + 1} de ${fotos.length}…`);
    const cx = MI + (k % 2) * (CW + 8), cy = 39 + Math.floor(k / 2) * (CH + 13);
    // Marco
    color('setDrawColor', C.borde); color('setFillColor', C.fondo); doc.setLineWidth(0.3);
    doc.roundedRect(cx, cy, CW, CH + 8, 2, 2, 'FD');
    let ok = false;
    try {
      const url = await urlFoto(j.id, f.id);
      if (url) {
        const r = await fetch(url);
        if (!r.ok) throw new Error(String(r.status));
        const data = await blobADataUrl(await r.blob());
        const p = doc.getImageProperties(data);
        const esc = Math.min((CW - 4) / p.width, (CH - 4) / p.height);
        const w = p.width * esc, h = p.height * esc;
        doc.addImage(data, 'JPEG', cx + (CW - w) / 2, cy + 2 + (CH - 4 - h) / 2, w, h);
        ok = true;
      }
    } catch (err) {
      if (/Failed to fetch|NetworkError|Load failed/i.test(err.message)) throw new Error('no se pudieron bajar las fotos: falta habilitar la descarga en el almacenamiento (CORS) o no hay señal');
    }
    if (!ok) {
      faltantes++;
      fuente('italic', 9, C.grisClaro); doc.text('Foto no disponible', cx + CW / 2, cy + CH / 2, { align: 'center' });
    }
    // Pie de la foto: número y hora
    color('setDrawColor', C.borde); doc.line(cx, cy + CH, cx + CW, cy + CH);
    fuente('bold', 8, C.marca); doc.text(`Foto ${i + 1}`, cx + 3, cy + CH + 5.3);
    fuente('normal', 8, C.gris);
    doc.text(`${f.momento ? (MOMENTOS.find(m => m.k === f.momento)?.txt || '') + ' · ' : ''}${horaTexto(f.tomadaEn)}`, cx + CW - 3, cy + CH + 5.3, { align: 'right' });
  }

  const total = numerarPaginas();

  onAvance?.('Guardando el PDF…');
  doc.save(`Resumen_jornada_${nombreArchivo(j.subestacion)}_${j.fecha}.pdf`);
  return { paginas: total, fotosFaltantes: faltantes };
}

/**
 * PDF de la revisión de vehículo: la hoja "Check list Cuadrilla" con lo que
 * se marcó (revisión de vehículo con Sí/No y comentarios; equipos y
 * herramientas con cantidad y Sí/No). Solo los datos del formato original.
 */
export function descargarRevisionPdf(r) {
  const { doc, color, fuente, encabezado, seccion, numerarPaginas } = crearDoc(`Equipo N° ${r.vehiculo || ''} · ${fechaTexto(r.fecha)}`,
    r.area === 'CAMBIOS' ? 'Cambio de medidores' : 'Mantenimiento no eléctrico');
  encabezado('Revisión de vehículo');
  fuente('bold', 17, C.tinta);
  doc.text('REVISIÓN DE VEHÍCULO', ANCHO / 2, 37, { align: 'center' });

  // Fecha, equipo N° y revisado por
  const datos = [['Fecha', fechaTexto(r.fecha) || '—', 0.25], ['Equipo N°', r.vehiculo || '—', 0.30], ['Revisado por', r.revisadoPorNombre || '—', 0.45]];
  let y = 46;
  color('setFillColor', C.fondo); color('setDrawColor', C.borde); doc.setLineWidth(0.3);
  doc.roundedRect(MI, y, UTIL, 17, 2.5, 2.5, 'FD');
  let x0 = MI;
  datos.forEach(([k, v, ancho], i) => {
    const w = UTIL * ancho;
    if (i) { color('setDrawColor', C.borde); doc.line(x0, y + 3, x0, y + 14); }
    fuente('bold', 6.8, C.grisClaro); doc.text(k.toUpperCase(), x0 + 5, y + 6.5);
    fuente('bold', 10.5, C.tinta); doc.text(doc.splitTextToSize(String(v), w - 9)[0], x0 + 5, y + 12.3);
    x0 += w;
  });
  y += 26;

  // Tabla con columnas SI / NO (y CANTIDAD en herramientas)
  const tabla = (filas, conCantidad) => {
    const cS = MD - 30, cN = MD - 13, cC = MI + 4;
    const cD = conCantidad ? MI + 26 : MI + 5;
    color('setFillColor', C.marca); doc.roundedRect(MI, y, UTIL, 8, 1.5, 1.5, 'F');
    fuente('bold', 7.5, [255, 255, 255]);
    if (conCantidad) doc.text('CANTIDAD', cC, y + 5.3);
    doc.text('DESCRIPCIÓN', cD, y + 5.3);
    doc.text('SÍ', cS + 4, y + 5.3, { align: 'center' }); doc.text('NO', cN + 4, y + 5.3, { align: 'center' });
    y += 8;
    filas.forEach((f, i) => {
      if (y + 7 > ALTO - 20) { doc.addPage(); encabezado('Revisión de vehículo'); y = 32; }
      if (i % 2 === 0) { color('setFillColor', C.fondo); doc.rect(MI, y, UTIL, 7, 'F'); }
      color('setDrawColor', C.borde); doc.setLineWidth(0.2); doc.line(MI, y + 7, MD, y + 7);
      if (conCantidad) { fuente('normal', 9.5, C.tinta); doc.text(f.cantidad != null && f.cantidad !== '' ? String(f.cantidad) : '', cC + 7, y + 4.8, { align: 'center' }); }
      fuente('normal', 9.5, f.ok === false ? [185, 28, 28] : C.tinta);
      doc.text(doc.splitTextToSize(f.nombre, cS - cD - 4)[0], cD, y + 4.8);
      // Casillas de Sí y No, marcada la que corresponde
      [[cS, f.ok === true, C.verde], [cN, f.ok === false, [185, 28, 28]]].forEach(([cx, marcada, col]) => {
        color('setDrawColor', marcada ? col : C.linea); doc.setLineWidth(0.4);
        if (marcada) { color('setFillColor', col); doc.roundedRect(cx + 1.5, y + 1.3, 5, 4.4, 0.8, 0.8, 'FD'); fuente('bold', 8, [255, 255, 255]); doc.text('X', cx + 4, y + 4.8, { align: 'center' }); }
        else doc.roundedRect(cx + 1.5, y + 1.3, 5, 4.4, 0.8, 0.8, 'S');
      });
      y += 7;
    });
  };

  y = seccion('Revisión de vehículo', y) + 1;
  tabla(r.puntos || [], false);
  y += 8;
  if (y + 30 > ALTO - 20) { doc.addPage(); encabezado('Revisión de vehículo'); y = 34; }
  y = seccion('Comentarios', y) + 2;
  color('setFillColor', C.fondo); color('setDrawColor', C.borde); doc.setLineWidth(0.3);
  fuente('normal', 10, C.azulTexto);
  const com = r.comentarios ? doc.splitTextToSize(r.comentarios, UTIL - 10) : [];
  const alto = Math.max(16, com.length * 5 + 8);
  doc.roundedRect(MI, y, UTIL, alto, 2, 2, 'FD');
  if (com.length) { fuente('normal', 10, C.azulTexto); doc.text(com, MI + 5, y + 7); }
  y += alto + 10;

  if (y + 30 > ALTO - 20) { doc.addPage(); encabezado('Revisión de vehículo'); y = 34; }
  y = seccion('Revisión de equipos y herramientas', y) + 1;
  tabla(r.herramientas || [], true);

  const total = numerarPaginas();
  const nombre = String(r.vehiculo || 'vehiculo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\-]+/g, '_');
  doc.save(`Revision_vehiculo_${nombre}_${r.fecha}.pdf`);
  return { paginas: total };
}
