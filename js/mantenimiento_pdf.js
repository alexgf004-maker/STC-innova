/**
 * js/mantenimiento_pdf.js
 * Formato en PDF de una jornada de Mantenimiento no eléctrico: la misma hoja
 * de papel que llenaban las cuadrillas, ahora con lo que recogió la app, como
 * evidencia descargable para la oficina.
 *
 *   Página 1  RESUMEN AL FINAL DE LA JORNADA: subestación, encargado/a,
 *             fecha, observaciones en renglones y el personal con su firma
 *             (los usuarios de la app arriba; quien no tiene usuario en "OTROS").
 *   Página 2  Actividades (con guiones, como en el papel).
 *   Después   Registro fotográfico (6 por página, en orden y con su hora),
 *             si se piden las fotos.
 *
 * Usa jsPDF (global, cargado en index.html). Letra Helvetica: lleva tildes y ñ.
 */
import { MOMENTOS, fechaTexto, listaActividades, horaTexto, firmaDe, textoDia } from './mantenimiento_comun.js';
import { urlFoto } from './mantenimiento_fotos.js';

const ANCHO = 215.9, ALTO = 279.4, MI = 22, MD = ANCHO - 22;   // carta, en mm

const nombreArchivo = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Subestacion';
const fechaCorta = clave => { const t = fechaTexto(clave); return t ? t.slice(0, 6) + t.slice(8) : ''; };   // 04/12/26, como en el papel

function blobADataUrl(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
}

/**
 * Arma y descarga el PDF.
 * opciones: { firmas (de leerFirmas), conFotos, onAvance(texto) }
 * Devuelve { paginas, fotosFaltantes }.
 */
export async function descargarFormatoPdf(j, { firmas = {}, conFotos = true, onAvance } = {}) {
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF) throw new Error('No se cargó el generador de PDF (revisa la señal y recarga la app)');
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const generado = new Date();
  const pie = () => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(140);
    doc.text(`INNOVA STC · Mantenimiento no eléctrico · Registró: ${j.creadaPorNombre || '—'} · Generado el ${generado.toLocaleDateString('es-SV')} ${generado.toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' })}`, ANCHO / 2, ALTO - 10, { align: 'center' });
    doc.setTextColor(0);
  };
  const etiqueta = (txt, x, y) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text(txt, x, y); return x + doc.getTextWidth(txt) + 2; };
  const linea = (x1, x2, y) => { doc.setDrawColor(0); doc.setLineWidth(0.3); doc.line(x1, y + 1, x2, y + 1); };
  const valor = (txt, x, y) => { doc.setFont('helvetica', 'normal'); doc.setFontSize(12); doc.setTextColor(20, 40, 120); doc.text(String(txt || ''), x + 2, y); doc.setTextColor(0); };

  // ── Página 1: resumen ──
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
  doc.text('RESUMEN AL FINAL DE LA JORNADA', ANCHO / 2, 32, { align: 'center' });
  let y = 52;
  let x = etiqueta('SUBESTACIÓN:', MI, y);
  linea(x, 150, y); valor(j.subestacion, x, y);
  y += 16;
  x = etiqueta('ENCARGADO/A DE SUBESTACIÓN:', MI, y);
  linea(x, 138, y); valor(j.encargadoSubestacion, x, y);
  x = etiqueta('FECHA:', 144, y);
  linea(x, MD, y); valor(fechaCorta(j.fecha), x, y);
  y += 9;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`Llegada: ${j.llegada || '—'}     Salida: ${j.salida || '—'}${j.diaTrabajo ? `     ${textoDia(j)} del trabajo en esta subestación` : ''}${j.trabajoEstado === 'terminado' ? ' (terminado)' : ''}`, MI, y);
  doc.setTextColor(0);

  // Observaciones en renglones (como las líneas del papel)
  y += 14;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(11.5);
  const textos = String(j.observaciones || '').split(/\n+/).map(t => t.trim()).filter(Boolean);
  const renglones = textos.flatMap(t => doc.splitTextToSize('- ' + t, MD - MI - 4));
  const n = Math.max(8, renglones.length);
  for (let i = 0; i < n; i++) {
    const yy = y + i * 10;
    linea(MI, MD, yy);
    if (renglones[i]) { doc.setTextColor(20, 40, 120); doc.text(renglones[i], MI + 2, yy - 0.5); doc.setTextColor(0); }
  }
  y += n * 10 + 14;

  // Personal y firmas: dos columnas, firma encima de la línea
  const presentes = j.personal || [];
  const conUsuario = presentes.filter(p => p.uid || !p.sinUsuario);
  const otros = presentes.filter(p => !p.uid && p.sinUsuario);
  const enGrilla = conUsuario.length ? conUsuario : otros;
  const resto = conUsuario.length ? otros : [];
  const firmaEn = (p, x0, ancho, yy) => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    const etq = String(p.nombre || '').toUpperCase();
    doc.text(etq, x0, yy);
    const xl = x0 + doc.getTextWidth(etq) + 2;
    const img = firmaDe(firmas, p)?.imagen;
    if (img) {
      try {
        const p = doc.getImageProperties(img), r = p.width / p.height, cabe = x0 + ancho - xl - 2;
        let h = 15, w = h * r;
        if (w > cabe) { w = cabe; h = w / r; }
        doc.addImage(img, 'PNG', xl + 2, yy - h + 2, w, h);
      } catch {}
    }
    linea(xl, x0 + ancho, yy);   // después de la firma: su fondo blanco no la tapa
  };
  const col = (MD - MI) / 2;
  const asegurarEspacio = alto => { if (y + alto > ALTO - 20) { pie(); doc.addPage(); y = 30; } };
  for (let i = 0; i < enGrilla.length; i += 2) {
    asegurarEspacio(22);
    firmaEn(enGrilla[i], MI, col - 8, y);
    if (enGrilla[i + 1]) firmaEn(enGrilla[i + 1], MI + col + 4, col - 4, y);
    y += 22;
  }
  asegurarEspacio(16);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text('OTROS', MI, y);
  y += 10;
  for (let i = 0; i < resto.length; i += 2) {
    asegurarEspacio(22);
    firmaEn(resto[i], MI, col - 8, y);
    if (resto[i + 1]) firmaEn(resto[i + 1], MI + col + 4, col - 4, y);
    y += 22;
  }
  pie();

  // ── Página 2: actividades ──
  doc.addPage();
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  doc.text('Actividades', ANCHO / 2, 32, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(12.5);
  y = 50;
  const acts = listaActividades(j);
  (acts.length ? acts : ['(Sin actividades registradas)']).forEach(a => {
    doc.splitTextToSize(`-   ${a}`, MD - MI - 10).forEach((l, k) => {
      if (y > ALTO - 25) { pie(); doc.addPage(); y = 30; }
      doc.text(k ? '     ' + l.trim() : l, MI + 6, y);
      y += 9;
    });
    y += 2;
  });
  pie();

  // ── Registro fotográfico ──
  let faltantes = 0;
  const fotos = conFotos ? [...(j.fotos || [])].sort((a, b) => (a.tomadaEn || 0) - (b.tomadaEn || 0)) : [];
  const CW = (MD - MI - 8) / 2, CH = 64, FILAS = 3;
  for (let i = 0; i < fotos.length; i++) {
    const k = i % (FILAS * 2);
    if (k === 0) {
      doc.addPage();
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
      doc.text('Registro fotográfico', ANCHO / 2, 22, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(90);
      doc.text(`${j.subestacion || ''} · ${fechaTexto(j.fecha)}${j.diaTrabajo ? ' · ' + textoDia(j) : ''}`, ANCHO / 2, 28, { align: 'center' });
      doc.setTextColor(0);
      pie();
    }
    const f = fotos[i];
    onAvance?.(`Agregando foto ${i + 1} de ${fotos.length}…`);
    const cx = MI + (k % 2) * (CW + 8), cy = 36 + Math.floor(k / 2) * (CH + 13);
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
      doc.setDrawColor(190); doc.rect(cx, cy, CW, CH);
      doc.setFontSize(9); doc.setTextColor(140); doc.text('Foto no disponible', cx + CW / 2, cy + CH / 2, { align: 'center' }); doc.setTextColor(0);
    }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(`Foto ${i + 1}${f.momento ? ' · ' + (MOMENTOS.find(m => m.k === f.momento)?.txt || '') : ''} · ${horaTexto(f.tomadaEn)}`, cx + CW / 2, cy + CH + 5, { align: 'center' });
  }

  onAvance?.('Guardando el PDF…');
  doc.save(`Resumen_jornada_${nombreArchivo(j.subestacion)}_${j.fecha}.pdf`);
  return { paginas: doc.getNumberOfPages(), fotosFaltantes: faltantes };
}
