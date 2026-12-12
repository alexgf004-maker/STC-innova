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
 *   poblacion, distrito, calle, numero, direccion, rutaEspecial (archivo), hojaEspecial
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
        hojaEspecial: String(nombre),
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
export function iconoEspecial({ color, voltaje, cerca, tenue = false, oscuro = false }) {
  const t = cerca ? (tenue ? 24 : 30) : (tenue ? 13 : 17);
  const txt = cerca && voltaje ? `<span style="color:${oscuro ? '#fff' : '#0b1220'}">${voltaje}</span>` : '';
  return {
    t,
    html: `<div class="mk-esp${tenue ? ' tenue' : ''}${cerca ? ' cerca' : ''}" style="width:${t}px;height:${t}px"><div class="mk-esp-rombo" style="background:${color}"></div>${txt}</div>`,
  };
}
