/**
 * js/carga_previa.js
 * Ventana "así va a quedar" al subir un Excel. La usan todas las cargas de la
 * oficina (Cambios, AMI, Caracterización, Reclamos, Bodega). Se abre al elegir
 * el archivo y ahí mismo se revisa, se carga o se cancela: nada se guarda hasta
 * tocar el botón.
 *
 *   elegirExcel((file, otro) => …)   // abre el selector de archivos
 *   const v = abrirCarga({ etiqueta, titulo, archivo, otro });   // leyendo…
 *   v.error(texto)
 *   v.mostrar({ total, unidad, sub, filas, puntos, revisar, nota, boton, alCargar })
 *
 * alCargar(avance): guarda; avance('Guardando 3/9…') cambia el texto del botón.
 *   Si falla, el botón queda en "Reintentar" y se vuelve a llamar: tiene que
 *   poder repetirse sin duplicar (crear las referencias .doc() ANTES, fuera de
 *   alCargar). Si devuelve false, la ventana sigue abierta (no confirmó).
 * arriba / abajo: HTML propio de cada carga, YA ESCAPADO (campos, modo…).
 * alPintar({ cuerpo, boton(texto, activo) }): para enganchar esos campos.
 * filas:   [{ n, txt, sub, color }]
 * puntos:  [{ lat, lng, color }] (null = sin mapa) · leyenda: [[color, texto]]
 * revisar: [{ n, txt, lista, grave, sinNumero }]  (n = 0 no sale) lista = textos que se ven al tocarlo
 * lineas:  [{ de:{lat,lng}, a:{lat,lng} }] (las que se mueven en el mapa)
 * Los demás textos se escapan aquí.
 *
 * Las piezas (totalHtml, mapaHtml, filasHtml, revisarHtml, pintarMapa) las usa
 * también el importador de Factibilidades, que lleva más cosas en la ventana.
 */
import { abrirHoja, cerrarHoja } from './hoja.js';
import { escapeHtml, toast } from './ui.js';

const ID = 'hoja-carga';
const esc = v => escapeHtml(v == null ? '' : String(v));
const num = n => Number(n || 0).toLocaleString('es-SV');
const MAX_LISTA = 60;

/** Abre el selector de archivos. fn(file, otro): otro() lo vuelve a abrir. */
export function elegirExcel(fn) {
  document.getElementById('cp-archivo')?.remove();
  const inp = document.createElement('input');
  Object.assign(inp, { type: 'file', id: 'cp-archivo', accept: '.xlsx,.xlsm,.xls' });
  inp.style.display = 'none';
  document.body.appendChild(inp);
  inp.onchange = () => { const f = inp.files[0]; inp.value = ''; if (f) fn(f, () => elegirExcel(fn)); };
  inp.click();
}

export function abrirCarga({ etiqueta, titulo, archivo, otro }) {
  let mapa = null, guardando = false, cerrada = false;
  const quitarMapa = () => { if (mapa) { try { mapa.remove(); } catch {} mapa = null; } };
  const cerrar = () => { if (guardando || cerrada) return; cerrada = true; quitarMapa(); cerrarHoja(ID); };
  const sh = abrirHoja(ID, {
    etiqueta, titulo, sub: archivo, alCerrar: cerrar,
    cuerpo: '<div class="cp-espera"><div class="spinner"></div><span>Leyendo el archivo…</span></div>',
    pie: '<div class="hj-par"><button type="button" class="hj-btn dos" data-cerrar>Cancelar</button></div>',
  });
  const cuerpo = sh.querySelector('.sheet-body'), pie = sh.querySelector('.hj-pie');

  return {
    cerrar,
    error(texto) {
      if (cerrada) return;
      quitarMapa();
      cuerpo.innerHTML = `<div class="imp-rev cp-mal"><b>No se pudo leer el archivo</b><div>${esc(texto)}</div></div>`;
      pie.innerHTML = `<div class="hj-par"><button type="button" class="hj-btn dos" data-cerrar>Cerrar</button>${otro ? '<button type="button" class="hj-btn" data-otro>Elegir otro</button>' : ''}</div>`;
      const b = pie.querySelector('[data-otro]');
      if (b) b.onclick = () => { cerrar(); otro(); };
    },
    mostrar({ total, unidad, sub, filas = [], puntos = null, leyenda = [], lineas = [], revisar = [], nota = '', arriba = '', abajo = '', alPintar, boton, alCargar }) {
      if (cerrada) return;
      const donde = cuerpo.scrollTop;   // al repintar (cambiar de modo) no brinca
      quitarMapa();
      cuerpo.innerHTML = `
        ${arriba}${totalHtml(total, unidad, sub)}${mapaHtml(puntos, leyenda)}${filasHtml(filas)}${revisarHtml(revisar)}
        ${abajo}${nota ? `<p class="hj-ayuda cp-nota">${esc(nota)}</p>` : ''}`;
      pie.innerHTML = `<div class="hj-par"><button type="button" class="hj-btn dos" data-cerrar>${boton ? 'Cancelar' : 'Cerrar'}</button>${boton ? `<button type="button" class="hj-btn" data-cargar>${esc(boton)}</button>` : ''}</div>`;
      const el = cuerpo.querySelector('.cp-mapa');
      if (el) mapa = pintarMapa(el, puntos, lineas);
      cuerpo.scrollTop = donde;
      const ok = pie.querySelector('[data-cargar]');
      alPintar?.({ cuerpo, boton: (texto, activo = true) => { if (ok) { ok.textContent = texto; ok.disabled = !activo; } } });
      if (ok) ok.onclick = async () => {
        if (guardando) return;
        const texto = ok.textContent, no = pie.querySelector('[data-cerrar]');
        pie.querySelector('.cp-fallo')?.remove();
        guardando = true;
        ok.disabled = no.disabled = true; ok.textContent = 'Guardando…';
        // Si tarda mucho no se queda atrapado: puede cerrar y sigue guardando
        const t = setTimeout(() => { guardando = false; no.disabled = false; no.textContent = 'Cerrar'; }, 25000);
        const libre = txt => { clearTimeout(t); guardando = false; ok.disabled = no.disabled = false; no.textContent = 'Cancelar'; ok.textContent = txt; };
        try {
          if (!navigator.onLine) throw new Error('no hay internet. Inténtalo cuando vuelva la señal');
          if (await alCargar(txt => { ok.textContent = txt; }) === false) { libre(texto); return; }
          clearTimeout(t); guardando = false;
          cerrar();
        } catch (err) {
          console.error('[carga]', titulo, err);
          if (cerrada) { clearTimeout(t); toast(`${titulo}: no se pudo guardar (${err.message})`, 'error', 8000); return; }
          libre('Reintentar');
          pie.insertAdjacentHTML('afterbegin', `<div class="cp-fallo">No se pudo guardar: ${esc(err.message)}</div>`);
        }
      };
    },
    // La cancelaron mientras leía: no seguir (no mirar la clase 'open', llega un cuadro después)
    get abierta() { return !cerrada && sh.isConnected; },
  };
}

export const totalHtml = (total, unidad, sub) => `<div class="cp-total"><b>${num(total)}</b><div><span>${esc(unidad)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`;

export const mapaHtml = (puntos, leyenda) => (puntos && puntos.length ? `<div class="imp-mapa-caja"><div class="cp-mapa"></div>
  <div class="imp-ley">${leyenda.map(([c, t]) => `<span><i style="background:${esc(c)}"></i>${esc(t)}</span>`).join('')}</div></div>` : '');

export const filasHtml = filas => (filas.length ? `<div class="cp-filas">${filas.map(f => `
  <div><b style="color:${esc(f.color || 'var(--text)')}">${num(f.n)}</b><div><span>${esc(f.txt)}</span>${f.sub ? `<small>${esc(f.sub)}</small>` : ''}</div></div>`).join('')}</div>` : '');

export function revisarHtml(revisar) {
  const ojo = revisar.filter(r => r.n);
  return ojo.length ? `<div class="imp-rev ${ojo.some(r => r.grave) ? 'cp-mal' : ''}"><b>Revisar antes de cargar</b>${ojo.map(r => {
    const t = `${r.sinNumero ? '' : `<b>${num(r.n)}</b> `}${esc(r.txt)}`;
    return r.lista && r.lista.length
      ? `<details class="cp-det"><summary>${t}</summary><div>${r.lista.slice(0, MAX_LISTA).map(esc).join('<br>')}${r.lista.length > MAX_LISTA ? `<br>… y ${num(r.lista.length - MAX_LISTA)} más` : ''}</div></details>`
      : `<div class="cp-det">${t}</div>`;
  }).join('')}</div>` : '';
}

/** Pinta los puntos [{ lat, lng, color }]; devuelve el mapa (quitarlo con .remove()) o null. */
export function pintarMapa(el, puntos, lineas = []) {
  if (typeof L === 'undefined') { el.closest('.imp-mapa-caja').remove(); return null; }
  const m = L.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true });
  L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', { maxZoom: 20, errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' }).addTo(m);
  const lista = puntos.slice(0, 4000);
  lineas.slice(0, 1500).forEach(x => L.polyline([[x.de.lat, x.de.lng], [x.a.lat, x.a.lng]], { color: '#60a5fa', weight: 2, opacity: .8 }).addTo(m));
  lista.forEach(p => L.circleMarker([p.lat, p.lng], { radius: 5, weight: 1, color: '#0b1220', fillColor: p.color, fillOpacity: .95 }).addTo(m));
  const ajustar = () => m.fitBounds(lista.map(p => [p.lat, p.lng]), { padding: [22, 22], maxZoom: 15, animate: false });
  ajustar();
  setTimeout(() => { if (el.isConnected) { m.invalidateSize(); ajustar(); } }, 300);
  return m;
}

/** Punto { lat, lng, color } si las coordenadas sirven; si no, null. */
export function puntoDe(lat, lng, color) {
  const a = parseFloat(String(lat ?? '').replace(',', '.')), b = parseFloat(String(lng ?? '').replace(',', '.'));
  return a && b && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lng: b, color } : null;
}

/** Lee la hoja del Excel (la primera, o la que coincida). matriz: filas como arreglos. */
export async function leerHoja(file, { matriz = false, hoja = null } = {}) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const nombre = (hoja && wb.SheetNames.find(n => hoja.test(n))) || wb.SheetNames[0];
  const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], matriz ? { header: 1, defval: '' } : { defval: '' });
  if (!filas.length) throw new Error('El archivo está vacío.');
  return filas;
}

/** Todas las hojas con datos: [{ nombre, filas }] (filas como arreglos). */
export async function leerHojas(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const hojas = wb.SheetNames.map(nombre => ({ nombre, filas: XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, defval: '' }) })).filter(h => h.filas.length);
  if (!hojas.length) throw new Error('El archivo está vacío.');
  return hojas;
}

/** Escribe en lotes de 400. ops: [batch => …] */
export async function guardarLotes(db, ops, avance) {
  for (let i = 0; i < ops.length; i += 400) {
    const lote = db.batch();
    ops.slice(i, i + 400).forEach(op => op(lote));
    await lote.commit();
    if (ops.length > 400) avance?.(`Guardando ${num(Math.min(i + 400, ops.length))}/${num(ops.length)}…`);
  }
}
