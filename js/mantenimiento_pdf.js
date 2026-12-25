/**
 * js/mantenimiento_pdf.js
 * Los PDF de evidencia para la oficina: el resumen de la jornada de
 * Mantenimiento no eléctrico y la revisión de vehículo (de cualquier área).
 * Solo los datos del formato de papel original (lo pidió la oficina): no
 * agregar datos que no estén en el papel.
 *
 * Estilo "limpio y sobrio" (elegido por la oficina), con toques suaves de
 * color ("un pelín menos minimalista"): franja delgada del color del área
 * arriba de cada hoja, título grande con una línea corta de color, los datos
 * principales sobre un fondo muy claro del color del área, una marquita de
 * color en cada título de sección, la cabecera de las tablas en gris muy claro
 * y una línea fina en el pie. Colores: terracota Mantenimiento, turquesa
 * Cambios, rosa Factibilidades. El contenido va seguido, sin hojas casi
 * vacías: solo se pasa de página cuando no cabe.
 *
 *   Resumen de la jornada   subestación, encargado/a de subestación, fecha;
 *                           actividades; observaciones; personal con su firma
 *                           ("Otros" sin usuario en la app); y al final el
 *                           registro fotográfico (6 por página, con su hora)
 *                           si se piden las fotos.
 *   Checklist de motocicleta  (Factibilidades) fecha, placa, kilometraje,
 *                           conductor, hora (sin modelo); inspección con OK / No OK y
 *                           comentario; EPP con Sí / No y observación; observaciones,
 *                           resultado general y la firma del conductor. Una hoja.
 *   (Con { abrir: true } la revisión y el checklist se abren para verlos, en
 *   lugar de descargarse: es la vista previa del técnico.)
 *   Revisión de vehículo    fecha, equipo N°, revisado por; puntos del
 *                           vehículo con Sí/No; comentarios; equipos y
 *                           herramientas con cantidad y Sí/No.
 *
 * Usa jsPDF (global, cargado en index.html). Letra Helvetica: lleva tildes y ñ.
 */
import { MOMENTOS, fechaTexto, listaActividades, horaTexto, firmaDe } from './mantenimiento_comun.js';
import { urlFoto } from './mantenimiento_fotos.js';
import { RESULTADOS_MOTO } from './revision_vehiculo.js';
import { cargarPDF } from './libs.js';

const ANCHO = 215.9, ALTO = 279.4, MI = 20, MD = ANCHO - 20, UTIL = MD - MI;   // carta, en mm
const LIMITE = ALTO - 16;   // hasta dónde llega el contenido (abajo va "Página X de Y")
// Colores (RGB)
const C = {
  tinta: [29, 29, 31], texto: [51, 51, 51], gris: [136, 136, 136], grisClaro: [170, 170, 170],
  linea: [229, 229, 229], lineaSuave: [239, 239, 239], fondoFoto: [246, 246, 246], rojo: [217, 68, 58],
};
// La línea de color de cada área
const ACENTO = { 'Mantenimiento no eléctrico': [194, 80, 42], 'Cambio de medidores': [13, 148, 136], Factibilidades: [219, 39, 119],
  'Caracterización': [220, 38, 38], 'Reclamos SIGET': [217, 119, 6] };
// Título del PDF de la revisión de vehículo según el área (sin área: Mantenimiento)
const AREA_PDF = { CAMBIOS: 'Cambio de medidores', Caracterizacion: 'Caracterización', Reclamos: 'Reclamos SIGET' };

const nombreArchivo = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Subestacion';

// Descarga el PDF o, con abrir y la pestaña que abrió quien llama EN EL MISMO
// TOQUE (si se abre después, el teléfono la bloquea), lo muestra ahí: vista
// previa del técnico. Sin pestaña (Android: Chrome no muestra PDF en una
// pestaña, o el teléfono no la dejó abrir) se descarga y lo abre su visor.
function entregar(doc, nombre, abrir, ventana) {
  if (abrir && ventana && !ventana.closed) {
    try { ventana.location.href = doc.output('bloburl'); return; } catch {}
  }
  try { ventana?.close(); } catch {}
  doc.save(nombre);
}

function blobADataUrl(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
}

/** Documento con el estilo común. `area` va arriba a la derecha y decide el color. */
function crearDoc(area) {
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF) throw new Error('No se cargó el generador de PDF (revisa la señal y recarga la app)');
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const acento = ACENTO[area] || C.tinta;
  const tinte = acento.map(v => Math.round(255 - (255 - v) * 0.075));   // fondo muy claro del color del área
  const GRIS_CAB = [245, 245, 245];                                      // cabecera de las tablas
  const color = (fn, c) => doc[fn](c[0], c[1], c[2]);
  const fuente = (estilo, tam, c = C.tinta) => { doc.setFont('helvetica', estilo); doc.setFontSize(tam); color('setTextColor', c); };
  const linea = (y, c = C.linea, x1 = MI, x2 = MD) => { color('setDrawColor', c); doc.setLineWidth(0.25); doc.line(x1, y, x2, y); };
  // Texto en mayúsculas con letras espaciadas (etiquetas). jsPDF no cuenta el
  // espaciado al alinear a la derecha, así que se calcula aquí.
  const espaciado = (txt, x, y, { tam = 6.5, c = C.gris, cs = 0.3, align = 'left', estilo = 'bold' } = {}) => {
    const t = String(txt).toUpperCase();
    fuente(estilo, tam, c);
    const w = doc.getTextWidth(t) + cs * Math.max(0, t.length - 1);
    doc.text(t, align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, y, { charSpace: cs });
  };
  // Marca arriba: INNOVA STC a la izquierda y el área a la derecha
  const marca = y => {
    color('setFillColor', acento); doc.rect(0, 0, ANCHO, 2.2, 'F');   // franja del área arriba de la hoja
    espaciado('Innova STC', MI, y, { tam: 8.5, c: C.tinta, cs: 0.15 });
    espaciado(area, MD, y, { tam: 6.5, c: C.gris, cs: 0.35, estilo: 'normal', align: 'right' });
  };
  // Primera página: marca, título grande (una o más líneas) y la línea de color
  const portada = lineasTitulo => {
    marca(22);
    fuente('bold', 22, C.tinta);
    let y = 37;
    lineasTitulo.forEach((l, i) => { doc.text(l, MI, y + i * 8.8); });
    y += (lineasTitulo.length - 1) * 8.8 + 5;
    color('setFillColor', acento); doc.rect(MI, y, 12, 1.1, 'F');
    return y + 11;
  };
  const nuevaPagina = () => { doc.addPage(); marca(20); return 32; };
  const asegurar = (y, alto) => (y + alto > LIMITE ? nuevaPagina() : y);
  // Fondo muy claro del color del área (para los datos principales); va antes del texto
  const panel = (y, alto) => { color('setFillColor', tinte); doc.roundedRect(MI, y, UTIL, alto, 2, 2, 'F'); };
  // Fila de datos: etiqueta pequeña y valor debajo. Sobre un panel: conLinea false e inset (margen interno)
  const datos = (items, y, { conLinea = true, despues = 17, inset = 0 } = {}) => {
    let x = MI + inset;
    items.forEach(([k, v, frac]) => {
      const w = (UTIL - 2 * inset) * frac;
      espaciado(k, x, y, { tam: 6.2, c: C.gris, cs: 0.25, estilo: 'normal' });
      fuente('bold', 10.5, C.tinta);
      doc.text(doc.splitTextToSize(String(v || '—'), w - 6)[0], x, y + 5.6);
      x += w;
    });
    if (conLinea) linea(y + 10.5);
    return y + despues;
  };
  // Título de sección: marquita de color y la etiqueta espaciada
  const etiqueta = (txt, x, y) => {
    color('setFillColor', acento); doc.rect(x, y - 2.5, 1.2, 3.1, 'F');
    espaciado(txt, x + 3.2, y, { tam: 6.8, c: C.gris, cs: 0.4 });
  };
  const seccion = (txt, y) => { etiqueta(txt, MI, y); return y + 5; };
  /**
   * Tabla con líneas finas. cols: [{ t, x, w, align }]; filas: arrays de celdas
   * (texto o { t, c, b } para color y negrita). Si una fila no cabe, sigue en la
   * otra página y repite la cabecera. La columna `envolver` puede ocupar varias líneas.
   */
  // base: dónde va el texto dentro de la fila; paso y extra: alto de las filas de varias líneas
  const tabla = (cols, filas, y, { alto = 6.6, tam = 9, envolver = -1, base = 4.4, paso = 4.4, extra = 2.6 } = {}) => {
    const cabecera = yy => {
      color('setFillColor', GRIS_CAB); doc.rect(MI, yy, UTIL, 5.4, 'F');
      cols.forEach(c => espaciado(c.t, c.align === 'center' ? c.x + c.w / 2 : (c.x === MI ? c.x + 1.5 : c.x), yy + 3.6, { tam: 6, c: C.gris, cs: 0.25, align: c.align || 'left' }));
      linea(yy + 5.4);
      return yy + 5.4;
    };
    y = cabecera(asegurar(y, 5.4 + alto));
    filas.forEach(fila => {
      fuente('normal', tam);
      const lineas = envolver >= 0 ? doc.splitTextToSize(String(fila[envolver]?.t ?? fila[envolver] ?? ''), cols[envolver].w) : [''];
      const h = Math.max(alto, lineas.length * paso + extra);
      if (y + h > LIMITE) y = cabecera(nuevaPagina());
      fila.forEach((celda, i) => {
        const c = cols[i], v = celda && typeof celda === 'object' ? celda : { t: celda };
        if (v.t == null || v.t === '') return;
        fuente(v.b ? 'bold' : 'normal', tam, v.c || C.tinta);
        const txt = i === envolver ? lineas : doc.splitTextToSize(String(v.t), c.w)[0];
        doc.text(txt, c.align === 'center' ? c.x + c.w / 2 : (c.x === MI ? c.x + 1.5 : c.x), y + base, { align: c.align || 'left', lineHeightFactor: 1.2 });   // la 1.ª columna, alineada con su título
      });
      y += h;
      linea(y, C.lineaSuave);
    });
    return y;
  };
  /**
   * Tabla en dos columnas, para que una lista larga (las herramientas) quepa
   * en una hoja: se lee hacia abajo la columna izquierda y luego la derecha.
   * cols: [{ t, x, w, align }] con x relativa al inicio de cada columna. La
   * celda `ajustar` (la descripción) se achica un poco si no cabe en una línea.
   */
  const tablaDoble = (cols, filas, y, { alto = 4.3, tam = 7.8, ajustar = -1 } = {}) => {
    const GAP = 8, AN = (UTIL - GAP) / 2, X = [MI, MI + AN + GAP];
    const cabecera = yy => {
      X.forEach(x0 => {
        color('setFillColor', GRIS_CAB); doc.rect(x0, yy, AN, 5.2, 'F');
        cols.forEach(c => espaciado(c.t, x0 + (c.align === 'center' ? c.x + c.w / 2 : c.x === 0 ? 1.5 : c.x), yy + 3.5, { tam: 6, c: C.gris, cs: 0.25, align: c.align || 'left' }));
        linea(yy + 5.2, C.linea, x0, x0 + AN);
      });
      return yy + 5.2;
    };
    const celda = (valor, c, x0, yy, i) => {
      const v = valor && typeof valor === 'object' ? valor : { t: valor };
      if (v.t == null || v.t === '') return;
      let t = tam;
      fuente(v.b ? 'bold' : 'normal', t, v.c || C.tinta);
      if (i === ajustar) while (t > 6 && doc.getTextWidth(String(v.t)) > c.w) { t -= 0.3; doc.setFontSize(t); }
      doc.text(doc.splitTextToSize(String(v.t), c.w)[0], x0 + (c.align === 'center' ? c.x + c.w / 2 : c.x === 0 ? 1.5 : c.x), yy + alto - 1.25, { align: c.align || 'left' });
    };
    let resto = filas.slice();
    y = asegurar(y, 5.2 + alto);
    while (resto.length) {
      y = cabecera(y);
      const caben = Math.max(1, Math.floor((LIMITE - y) / alto));
      const n = Math.min(caben, Math.ceil(resto.length / 2));
      const lados = [resto.slice(0, n), resto.slice(n, 2 * n)];
      resto = resto.slice(2 * n);
      for (let k = 0; k < n; k++) {
        lados.forEach((lado, li) => {
          if (!lado[k]) return;
          lado[k].forEach((valor, i) => celda(valor, cols[i], X[li], y, i));
          linea(y + alto, C.lineaSuave, X[li], X[li] + AN);
        });
        y += alto;
      }
      if (resto.length) y = nuevaPagina();
    }
    return y;
  };
  const numerarPaginas = () => {
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      linea(ALTO - 15.5);
      fuente('normal', 6.8, C.grisClaro);
      doc.text(`Página ${p} de ${total}`, MD, ALTO - 11.5, { align: 'right' });
    }
    return total;
  };
  return { doc, color, fuente, linea, espaciado, etiqueta, portada, nuevaPagina, asegurar, panel, datos, seccion, tabla, tablaDoble, numerarPaginas };
}

/**
 * Arma y descarga el PDF del resumen de la jornada.
 * opciones: { firmas (de leerFirmas), conFotos, onAvance(texto) }
 * Devuelve { paginas, fotosFaltantes }.
 */
export async function descargarFormatoPdf(j, { firmas = {}, conFotos = true, onAvance } = {}) {
  await cargarPDF();   // se carga al usarlo (js/libs.js)
  const P = crearDoc('Mantenimiento no eléctrico');
  const { doc, color, fuente, espaciado } = P;

  let y = P.portada(['Resumen al final', 'de la jornada']);
  P.panel(y - 5.5, 14.5);
  y = P.datos([
    ['Subestación', j.subestacion, 0.38],
    ['Encargado/a de subestación', j.encargadoSubestacion, 0.40],
    ['Fecha', fechaTexto(j.fecha), 0.22],
  ], y, { conLinea: false, inset: 5 });

  // Actividades
  y = P.seccion('Actividades', y);
  const acts = listaActividades(j);
  if (acts.length) {
    y = P.tabla([{ t: 'N.º', x: MI, w: 10 }, { t: 'Actividad', x: MI + 12, w: UTIL - 12 }],
      acts.map((a, i) => [String(i + 1), a]), y, { tam: 9.5, envolver: 1 });
  } else {
    fuente('italic', 9, C.grisClaro); doc.text('Sin actividades registradas', MI, y + 2); y += 4;
  }
  y += 10;

  // Observaciones (texto corrido)
  y = P.seccion('Observaciones', P.asegurar(y, 14));
  const textos = String(j.observaciones || '').split(/\n+/).map(t => t.trim()).filter(Boolean);
  if (textos.length) {
    fuente('normal', 9.5, C.texto);
    textos.flatMap(t => doc.splitTextToSize(t, UTIL)).forEach(l => {
      if (y + 2 > LIMITE) y = P.nuevaPagina();
      fuente('normal', 9.5, C.texto); doc.text(l, MI, y + 2); y += 5;
    });
    y -= 1;
  } else {
    fuente('italic', 9, C.grisClaro); doc.text('Sin observaciones', MI, y + 2); y += 4;
  }
  y += 11;

  // Personal y firmas: dos columnas, la firma sobre la línea y el nombre debajo
  const presentes = j.personal || [];
  const conUsuario = presentes.filter(p => p.uid || !p.sinUsuario);
  const otros = presentes.filter(p => !p.uid && p.sinUsuario);
  const GAP = 14, FW = (UTIL - GAP) / 2, FH = 27;
  y = P.seccion('Personal y firmas', P.asegurar(y, 6 + FH));
  if (!conUsuario.length && !otros.length) { fuente('italic', 9, C.grisClaro); doc.text('No se marcó personal.', MI, y + 2); y += 6; }
  for (let i = 0; i < conUsuario.length; i++) {
    const col = i % 2;
    if (col === 0 && i > 0) y += FH;
    if (col === 0 && y + FH > LIMITE) y = P.nuevaPagina();
    const x = MI + col * (FW + GAP), p = conUsuario[i], f = firmaDe(firmas, p);
    if (f?.imagen) {
      try {
        const pr = doc.getImageProperties(f.imagen), r = pr.width / pr.height;
        let h = 14, w = h * r;
        if (w > FW - 4) { w = FW - 4; h = w / r; }
        doc.addImage(f.imagen, 'PNG', x, y + 15 - h, w, h);
      } catch {}
    }
    P.linea(y + 16, C.tinta, x, x + FW);
    fuente('bold', 8.5, C.tinta); doc.text(String(p.nombre || ''), x, y + 20.5);
  }
  if (conUsuario.length) y += FH;
  if (otros.length) {
    y = P.asegurar(y, 10);
    espaciado('Otros (sin usuario en la app)', MI, y, { tam: 6.2, c: C.gris, cs: 0.25, estilo: 'normal' });
    fuente('normal', 9, C.tinta);
    doc.text(doc.splitTextToSize(otros.map(p => p.nombre).join(', '), UTIL), MI, y + 5);
  }

  // Registro fotográfico: 6 por página, en orden de hora
  let faltantes = 0;
  const fotos = conFotos ? [...(j.fotos || [])].sort((a, b) => (a.tomadaEn || 0) - (b.tomadaEn || 0)) : [];
  const CW = (UTIL - 10) / 2, CH = 62, FILAS = 3;
  let y0 = 0;
  for (let i = 0; i < fotos.length; i++) {
    const k = i % (FILAS * 2);
    if (k === 0) {
      y0 = P.nuevaPagina();
      P.seccion('Registro fotográfico', y0);
      espaciado(`${fotos.length} foto${fotos.length !== 1 ? 's' : ''}`, MD, y0, { tam: 6.8, c: C.grisClaro, cs: 0.35, align: 'right', estilo: 'normal' });
      y0 += 5;
    }
    const f = fotos[i];
    onAvance?.(`Agregando foto ${i + 1} de ${fotos.length}…`);
    const cx = MI + (k % 2) * (CW + 10), cy = y0 + Math.floor(k / 2) * (CH + 12);
    color('setFillColor', C.fondoFoto); doc.rect(cx, cy, CW, CH, 'F');
    let ok = false;
    try {
      const url = await urlFoto(j.id, f.id);
      if (url) {
        const r = await fetch(url);
        if (!r.ok) throw new Error(String(r.status));
        const data = await blobADataUrl(await r.blob());
        const p = doc.getImageProperties(data);
        const esc = Math.min(CW / p.width, CH / p.height);
        const w = p.width * esc, h = p.height * esc;
        doc.addImage(data, 'JPEG', cx + (CW - w) / 2, cy + (CH - h) / 2, w, h);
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
    fuente('bold', 8, C.tinta); doc.text(`Foto ${i + 1}`, cx, cy + CH + 4.8);
    fuente('normal', 8, C.gris);
    doc.text(`${f.momento ? (MOMENTOS.find(m => m.k === f.momento)?.txt || '') + ' · ' : ''}${horaTexto(f.tomadaEn)}`, cx + CW, cy + CH + 4.8, { align: 'right' });
  }

  const total = P.numerarPaginas();
  onAvance?.('Guardando el PDF…');
  doc.save(`Resumen_jornada_${nombreArchivo(j.subestacion)}_${j.fecha}.pdf`);
  return { paginas: total, fotosFaltantes: faltantes };
}

/**
 * PDF de la revisión de vehículo (hoja "Check list" de papel): puntos del
 * vehículo con Sí/No, comentarios, y equipos y herramientas con cantidad y Sí/No.
 */
export async function descargarRevisionPdf(r, { abrir = false, ventana = null } = {}) {
  await cargarPDF();   // se carga al usarlo (js/libs.js)
  if (r.area === 'Factibilidades') return descargarChecklistMotoPdf(r, { abrir, ventana });
  const P = crearDoc(AREA_PDF[r.area] || 'Mantenimiento no eléctrico');
  const { doc, fuente } = P;

  let y = P.portada(['Revisión de vehículo']);
  P.panel(y - 5.5, 14.5);
  y = P.datos([
    ['Fecha', fechaTexto(r.fecha), 0.2],
    ['Equipo N°', r.vehiculo, 0.2],
    ['Kilometraje', r.kilometraje != null ? `${Number(r.kilometraje).toLocaleString('es-SV')} km` : '', 0.24],
    ['Revisado por', r.revisadoPorNombre, 0.36],
  ], y, { conLinea: false, inset: 5 });

  // Sí en negro, No en rojo; sin marcar, vacío
  const si = f => (f.ok === true ? { t: 'Sí', b: true } : '');
  const no = f => (f.ok === false ? { t: 'No', b: true, c: C.rojo } : '');
  // Todo en dos columnas para que la revisión quepa en una hoja
  const AN = (UTIL - 8) / 2, cS = AN - 17, cN = AN - 8;
  const SI_NO = [{ t: 'Sí', x: cS, w: 8, align: 'center' }, { t: 'No', x: cN, w: 8, align: 'center' }];

  y = P.seccion('Revisión de vehículo', y);
  y = P.tablaDoble([{ t: 'Descripción', x: 0, w: cS - 2 }, ...SI_NO],
    (r.puntos || []).map(f => [f.nombre, si(f), no(f)]), y, { ajustar: 0 });
  y += 6;

  // Comentarios (izquierda) y firmas de todos los que van (derecha)
  const personas = (r.personal || []).length ? r.personal : [{ uid: '', nombre: r.revisadoPorNombre || '' }];
  const LW = UTIL * 0.42, xF = MI + LW + 8, wF = MD - xF, FW = (wF - 6) / 2, FH = 19;
  const com = r.comentarios ? (fuente('normal', 9, C.texto), doc.splitTextToSize(String(r.comentarios), LW)) : [];
  const altoBloque = Math.max(com.length * 4.6 + 2, Math.ceil(personas.length / 2) * FH);
  y = P.asegurar(y, 5 + altoBloque);
  P.etiqueta('Comentarios', MI, y);
  P.etiqueta('Firmas', xF, y);
  y += 5;
  if (com.length) { fuente('normal', 9, C.texto); doc.text(com, MI, y + 2, { lineHeightFactor: 1.3 }); }
  else { fuente('italic', 9, C.grisClaro); doc.text('Sin comentarios', MI, y + 2); }
  personas.forEach((p, i) => {
    const x = xF + (i % 2) * (FW + 6), yy = y + Math.floor(i / 2) * FH - 3;
    const f = (r.firmas || {})[p.uid];
    if (f?.imagen) {
      try {
        const pr = doc.getImageProperties(f.imagen), k = pr.width / pr.height;
        let h = 11, w = h * k;
        if (w > FW) { w = FW; h = w / k; }
        doc.addImage(f.imagen, 'PNG', x, yy + 12 - h, w, h);
      } catch {}
    }
    P.linea(yy + 12.5, C.tinta, x, x + FW);
    fuente('bold', 7.5, C.tinta); doc.text(doc.splitTextToSize(String(p.nombre || ''), FW)[0], x, yy + 16);
  });
  y += altoBloque + 4;

  y = P.seccion('Revisión de equipos y herramientas', P.asegurar(y, 20));
  P.tablaDoble([{ t: 'Cant.', x: 0, w: 7, align: 'center' }, { t: 'Descripción', x: 10, w: cS - 12 }, ...SI_NO],
    (r.herramientas || []).map(f => [f.cantidad != null && f.cantidad !== '' ? String(f.cantidad) : '', f.nombre, si(f), no(f)]), y, { ajustar: 1, alto: 4.05 });

  const total = P.numerarPaginas();
  const nombre = String(r.vehiculo || 'vehiculo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\-]+/g, '_');
  entregar(doc, `Revision_vehiculo_${nombre}_${r.fecha}.pdf`, abrir, ventana);
  return { paginas: total };
}

/**
 * PDF del checklist de motocicleta (Factibilidades), en una hoja: datos,
 * inspección (OK / No OK y comentario), EPP (Sí / No y observación) y abajo,
 * en tres columnas, observaciones generales, resultado general y la firma.
 */
export async function descargarChecklistMotoPdf(r, { abrir = false, ventana = null } = {}) {
  await cargarPDF();
  const P = crearDoc('Factibilidades');
  const { doc, color, fuente, espaciado } = P;
  const km = r.kilometraje != null && r.kilometraje !== '' ? `${Number(r.kilometraje).toLocaleString('es-SV')} km` : '';

  let y = P.portada(['Checklist de motocicleta']);
  P.panel(y - 5.5, 26);
  y = P.datos([['Fecha', fechaTexto(r.fecha), 0.34], ['Placa', r.placa, 0.33], ['Kilometraje', km, 0.33]], y, { conLinea: false, despues: 11.5, inset: 5 });
  y = P.datos([['Conductor', r.revisadoPorNombre, 0.34], ['Hora', horaTexto(r.revisadaEn), 0.66]], y, { conLinea: false, despues: 16, inset: 5 });

  // Marca en la columna que toca: OK / Sí en negro, No OK / No en rojo
  const si = (f, t) => (f.ok === true ? { t, b: true } : '');
  const no = (f, t) => (f.ok === false ? { t, b: true, c: C.rojo } : '');
  const cOK = MI + 96, cNO = cOK + 12, cCom = cNO + 17;
  const cols = (elem, tSi, tNo, tNota) => [
    { t: 'N.º', x: MI, w: 7 }, { t: elem, x: MI + 8, w: cOK - MI - 10 },
    { t: tSi, x: cOK, w: 11, align: 'center' }, { t: tNo, x: cNO, w: 13, align: 'center' }, { t: tNota, x: cCom, w: MD - cCom },
  ];
  const op = { alto: 4.2, tam: 8, envolver: 4, base: 3.0, paso: 3.4, extra: 0.9 };

  y = P.seccion('Inspección de la motocicleta', y);
  // "No aplica" va en la columna de comentarios (el papel no tiene esa columna)
  const nota = (f, txt) => (f.ok === 'na' ? { t: 'No aplica', c: C.gris } : { t: txt || '', c: C.texto });
  y = P.tabla(cols('Elemento a revisar', 'OK', 'No OK', 'Comentarios'),
    (r.puntos || []).map((f, i) => [String(i + 1), f.nombre, si(f, 'OK'), no(f, 'No OK'), nota(f, f.comentario)]), y, op);
  y += 6;
  y = P.seccion('EPP · Equipo de protección personal', P.asegurar(y, 20));
  y = P.tabla(cols('Elemento', 'Sí', 'No', 'Observación'),
    (r.epp || []).map((f, i) => [String(i + 1), f.nombre, si(f, 'Sí'), no(f, 'No'), nota(f, f.observacion)]), y, op);
  y += 6;

  // Abajo: observaciones | resultado | firma. Si las observaciones son largas,
  // van antes a todo lo ancho y abajo quedan solo resultado y firma.
  const etiqueta = P.etiqueta;
  const GAP = 7, W1 = UTIL * 0.40;
  fuente('normal', 8.5);
  const obs = r.observaciones ? doc.splitTextToSize(String(r.observaciones), W1) : [];
  const obsAparte = obs.length > 5;
  if (obsAparte) {
    y = P.seccion('Observaciones generales', P.asegurar(y, 12));
    fuente('normal', 9, C.texto);
    doc.splitTextToSize(String(r.observaciones), UTIL).forEach(l => { y = P.asegurar(y, 5); fuente('normal', 9, C.texto); doc.text(l, MI, y + 2); y += 4.6; });
    y += 6;
  }
  y = P.asegurar(y, 27);
  const xRes = obsAparte ? MI : MI + W1 + GAP;
  const wRes = obsAparte ? (UTIL - GAP) / 2 : UTIL * 0.27;
  const xFir = xRes + wRes + GAP, wFir = MD - xFir;
  if (!obsAparte) {
    etiqueta('Observaciones generales', MI, y);
    if (obs.length) { fuente('normal', 8.5, C.texto); doc.text(obs, MI, y + 5.5, { lineHeightFactor: 1.3 }); }
    else { fuente('italic', 8.5, C.grisClaro); doc.text('Sin observaciones', MI, y + 5.5); }
  }
  etiqueta('Resultado general', xRes, y);
  RESULTADOS_MOTO.forEach((x, i) => {
    const yy = y + 5.5 + i * 5.2, elegido = r.resultado === x.k;
    const col = elegido && x.k === 'no_apta' ? C.rojo : C.tinta;
    doc.setLineWidth(0.3);
    if (elegido) { color('setFillColor', col); color('setDrawColor', col); doc.circle(xRes + 1.4, yy - 1, 1.3, 'FD'); }
    else { color('setDrawColor', C.grisClaro); doc.circle(xRes + 1.4, yy - 1, 1.3, 'S'); }
    fuente(elegido ? 'bold' : 'normal', 8.5, elegido ? col : C.gris);
    doc.text(x.txt, xRes + 4.5, yy);
  });
  etiqueta('Firma del conductor', xFir, y);
  if (r.firma) {
    try {
      const pr = doc.getImageProperties(r.firma), k = pr.width / pr.height;
      let h = 15, w = h * k;
      if (w > wFir) { w = wFir; h = w / k; }
      doc.addImage(r.firma, 'PNG', xFir, y + 20 - h, w, h);
    } catch {}
  }
  P.linea(y + 21, C.tinta, xFir, MD);
  fuente('bold', 8, C.tinta); doc.text(String(r.revisadoPorNombre || ''), xFir, y + 25);

  const total = P.numerarPaginas();
  const nombre = String(r.placa || r.vehiculo || 'moto').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\-]+/g, '_');
  entregar(doc, `Checklist_moto_${nombre}_${r.fecha}.pdf`, abrir, ventana);
  return { paginas: total };
}
