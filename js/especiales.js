/**
 * js/especiales.js
 * Ruta especial de Cambio de medidores: medidores que no se instalan
 * normalmente (por ejemplo 240V / 120V), con un Excel distinto al de DELSUR.
 *
 * El Excel (FORMATO_1) trae una hoja por voltaje ("240V", "120V") con:
 *   Contrato | Medidor | Marca | V | Población | Distrito | Calle | Calle 4 | Nombre
 *   | MED INSTALADO | LECTURA RETIRO | COMENTARIO   (estas tres las llena la oficina)
 * No trae WO ni coordenadas: el punto se identifica por el NC (contrato) y se
 * ubica con los padrones (NC o medidor, ver js/ubicaciones.js) o, si no está,
 * por la dirección con Google (aproximado).
 *
 * Se guardan en cambios_ordenes como una orden más (mismas parejas, mismo
 * flujo y cuentan para la meta), con:
 *   especial: true, voltaje: 240 | 120, wo: '', nc, serieActual, marca, cliente,
 *   poblacion, distrito, calle, numero, direccion, rutaEspecial (archivo), hojaEspecial,
 *   filaEspecial (orden de la fila en su hoja, para devolver el Excel en el mismo orden)
 * La oficina descarga su mismo formato con libroEspecial().
 * En el mapa van como ROMBO con el voltaje escrito (iconoEspecial).
 */

const norm = s => String(s ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/** "NC 102758901" para las especiales, "WO 1234" para las demás. */
export const etiquetaOrden = o => (o?.especial && !o.wo ? `NC ${o.nc || '—'}` : `WO ${o?.wo || '—'}`);

/** Texto corto del tipo: "Especial 240V". */
export const textoEspecial = o => `Especial${o?.voltaje ? ' ' + o.voltaje + 'V' : ''}`;

/**
 * Lee el libro de Excel (SheetJS): todas las hojas con columnas Contrato y Medidor.
 * Devuelve { data, hojas: [{ nombre, filas }], repetidas, error }.
 */
export function leerExcelEspecial(wb, XLSX) {
  const data = [], hojas = [], vistos = new Set();
  let repetidas = 0;
  for (const nombre of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, defval: '' });
    let h = -1;
    for (let i = 0; i < Math.min(rows.length, 8); i++) {
      const fila = (rows[i] || []).map(norm);
      if (fila.includes('CONTRATO') && fila.includes('MEDIDOR')) { h = i; break; }
    }
    if (h === -1) continue;
    const cab = rows[h].map(norm);
    const col = (...alias) => cab.findIndex(x => alias.includes(x));
    const idx = {
      nc: col('CONTRATO', 'NC'), serie: col('MEDIDOR'), marca: col('MARCA'), v: col('V', 'VOLTAJE'),
      poblacion: col('POBLACION'), distrito: col('DISTRITO'), calle: col('CALLE'), numero: col('CALLE 4', 'NUMERO', 'CASA'),
      cliente: col('NOMBRE', 'CLIENTE'),
    };
    const val = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');
    // El voltaje: de la columna V o del nombre de la hoja ("240V")
    const vHoja = (String(nombre).match(/(\d{3})\s*V/i) || [])[1];
    let n = 0;
    rows.slice(h + 1).forEach(r => {
      const nc = val(r, idx.nc).replace(/\.0+$/, '');
      if (!nc) return;
      if (vistos.has(nc)) { repetidas++; return; }
      vistos.add(nc);
      const v = parseInt(val(r, idx.v) || vHoja, 10);
      const o = {
        especial: true, voltaje: Number.isFinite(v) ? v : null, wo: '', nc,
        serieActual: val(r, idx.serie).replace(/\.0+$/, ''), marca: val(r, idx.marca), cliente: val(r, idx.cliente),
        poblacion: val(r, idx.poblacion), distrito: val(r, idx.distrito), calle: val(r, idx.calle), numero: val(r, idx.numero),
        hojaEspecial: String(nombre), filaEspecial: n,
      };
      o.direccion = [[o.calle, o.numero].filter(Boolean).join(' '), o.distrito, o.poblacion].filter(Boolean).join(', ');
      data.push(o);
      n++;
    });
    hojas.push({ nombre: String(nombre), filas: n });
  }
  if (!hojas.length) return { data, hojas, repetidas, error: 'No se encontraron las columnas Contrato y Medidor. ¿Es el Excel de la ruta especial?' };
  if (!data.length) return { data, hojas, repetidas, error: 'El Excel no trae medidores (ninguna fila con Contrato).' };
  return { data, hojas, repetidas, error: null };
}

/**
 * Ícono del mapa: rombo del color de la pareja (o del estado) con el voltaje
 * escrito de cerca. Devuelve { html, t } (t = tamaño en px).
 */
// Realizada: palomita blanca en vez del voltaje o la T
const PALOMITA = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" style="position:relative"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
export function iconoEspecial({ color, voltaje, cerca, tenue = false, oscuro = false, hecha = false }) {
  const t = cerca ? (tenue || hecha ? 24 : 30) : (tenue ? 13 : 17);
  const txt = hecha ? (cerca ? PALOMITA : '') : cerca && voltaje ? `<span style="color:${oscuro ? '#fff' : '#0b1220'}">${voltaje}</span>` : '';
  return {
    t,
    html: `<div class="mk-esp${tenue ? ' tenue' : ''}${cerca ? ' cerca' : ''}" style="width:${t}px;height:${t}px"><div class="mk-esp-rombo" style="background:${color}"></div>${txt}</div>`,
  };
}

// ── Telegestionados (Excel TELEGESTIONADOS) ──────────────
// Órdenes normales (con WO y coordenadas) que no vienen en el mapa de DELSUR.
// Al importar ese Excel (si algún "Texto breve" dice TELEGESTIONADO se marca
// todo el archivo) quedan con telegestionado: true; las que se subieron antes
// de la marca se reconocen por el concepto. "Subir mapa nuevo" no las quita.
// En el mapa van como HEXÁGONO con una "T" (iconoTelegestionado).
export const esTelegestionado = o => !o?.especial && (!!o?.telegestionado || /TELEGESTION/i.test(String(o?.concepto || '')));

/** Ícono del mapa: hexágono del color de la pareja (o del estado) con "T" de cerca. */
export function iconoTelegestionado({ color, cerca, tenue = false, oscuro = false, hecha = false }) {
  const t = cerca ? (tenue || hecha ? 24 : 28) : (tenue ? 13 : 16);
  const txt = hecha ? (cerca ? PALOMITA : '') : cerca ? `<span style="color:${oscuro ? '#fff' : '#0b1220'}">T</span>` : '';
  return {
    t,
    html: `<div class="mk-tele${tenue ? ' tenue' : ''}${cerca ? ' cerca' : ''}" style="width:${t}px;height:${t}px"><div class="mk-tele-hex"></div><div class="mk-tele-hex in" style="background:${color}"></div>${txt}</div>`,
  };
}

// ── Descarga en su mismo formato (FORMATO_1) ──────────────
// Las 12 columnas de su Excel, tal cual (incluido "LECTURA RETITO", como viene
// en su archivo), y a la derecha lo que sabe la app de cada medidor.
const CAB_FORMATO = ['Contrato', 'Medidor', 'Marca', 'V', 'Población', 'Distrito', 'Calle', 'Calle 4', 'Nombre',
  'MED INSTALADO', 'LECTURA RETITO', 'COMENTARIO'];
const CAB_APP = ['Estado en la app', 'Fecha', 'Pareja', 'Por', 'Observación de campo'];

const ESTADO_APP = { aprobada: 'Confirmada', hecha: 'Realizada (por confirmar)', visita: 'Visita', ya_cambiado: 'Ya estaba cambiado', mal_ubicado: 'Mal ubicado' };

// Contrato / medidor / voltaje como número, igual que en su archivo
const num = v => { const t = String(v ?? '').trim(); return /^\d{1,15}$/.test(t) ? Number(t) : t; };
const fecha = ts => {
  const d = ts?.toDate ? ts.toDate() : null;
  return d ? d.toLocaleString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
};

function filaApp(o) {
  const e = o.estadoCampo || '';
  const [f, por] = e === 'hecha' || e === 'aprobada' ? [o.fechaHecha, o.hechaPor]
    : e === 'visita' ? [o.fechaVisita, o.visitadoPor]
    : e === 'ya_cambiado' ? [o.yaCambiadoEn, o.yaCambiadoPor]
    : e === 'mal_ubicado' ? [o.malUbicadoEn, o.malUbicadoPor] : [null, ''];
  const obs = e === 'visita' ? [o.motivoVisita, o.observacionVisita].filter(Boolean).join(' - ')
    : e === 'ya_cambiado' ? (o.yaCambiadoComentario || '') : '';
  return [ESTADO_APP[e] || 'Pendiente', fecha(f), o.pareja || 'Sin asignar', por || '', obs];
}

/**
 * Libro de Excel (SheetJS) con una hoja por voltaje ("240V", "120V"), en el
 * orden de su archivo. MED INSTALADO, LECTURA RETITO y COMENTARIO van vacías:
 * las llena la oficina.
 */
export function libroEspecial(ordenes, XLSX) {
  const hojas = new Map();
  ordenes.forEach(o => {
    const h = o.hojaEspecial || (o.voltaje ? `${o.voltaje}V` : 'Sin voltaje');
    if (!hojas.has(h)) hojas.set(h, []);
    hojas.get(h).push(o);
  });
  // Mismo orden de hojas que su archivo: 240V, luego 120V, luego el resto
  const volt = h => parseInt((String(h).match(/(\d{3})\s*V/i) || [])[1] || '0', 10);
  const nombres = [...hojas.keys()].sort((a, b) => volt(b) - volt(a) || a.localeCompare(b));
  const wb = XLSX.utils.book_new();
  nombres.forEach(h => {
    const filas = hojas.get(h).sort((a, b) =>
      (a.filaEspecial ?? 1e9) - (b.filaEspecial ?? 1e9) || String(a.nc).localeCompare(String(b.nc)));
    const aoa = [[...CAB_FORMATO, ...CAB_APP], ...filas.map(o => [
      num(o.nc), num(o.serieActual), o.marca || '', num(o.voltaje ?? ''), o.poblacion || '', o.distrito || '',
      o.calle || '', o.numero || '', o.cliente || '', '', '', '', ...filaApp(o),
    ])];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [12, 11, 18, 5, 20, 30, 26, 18, 32, 15, 15, 24, 24, 17, 12, 22, 30].map(wch => ({ wch }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: aoa[0].length - 1 } }) };
    XLSX.utils.book_append_sheet(wb, ws, String(h).slice(0, 31));
  });
  return wb;
}
