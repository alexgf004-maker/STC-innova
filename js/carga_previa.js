/**
 * js/carga_previa.js
 * Ventana "así va a quedar" al subir un Excel (Caracterización: instalaciones,
 * retiros y BDTH). Se abre al elegir el archivo y ahí mismo se revisa, se
 * carga o se cancela: nada se guarda hasta tocar el botón.
 *
 *   const v = abrirCarga({ etiqueta, titulo, archivo, otro });   // leyendo…
 *   v.error(texto)
 *   v.mostrar({ total, unidad, sub, filas, puntos, revisar, nota, boton, alCargar })
 *
 * filas:   [{ n, txt, sub, color }]
 * puntos:  [{ lat, lng, color }] (null = sin mapa) · leyenda: [[color, texto]]
 * revisar: [{ n, txt, lista, grave, sinNumero }]  (n = 0 no sale) lista = textos que se ven al tocarlo
 * Todos los textos se escapan aquí.
 *
 * Las piezas (totalHtml, mapaHtml, filasHtml, revisarHtml, pintarMapa) las usa
 * también el importador de Factibilidades, que lleva más cosas en la ventana.
 */
import { abrirHoja, cerrarHoja } from './hoja.js';
import { escapeHtml } from './ui.js';

const ID = 'hoja-carga';
const esc = v => escapeHtml(v == null ? '' : String(v));
const num = n => Number(n || 0).toLocaleString('es-SV');
const MAX_LISTA = 60;

export function abrirCarga({ etiqueta, titulo, archivo, otro }) {
  let mapa = null, guardando = false, cerrada = false;
  const quitarMapa = () => { if (mapa) { try { mapa.remove(); } catch {} mapa = null; } };
  const cerrar = () => { if (guardando) return; cerrada = true; quitarMapa(); cerrarHoja(ID); };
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
    mostrar({ total, unidad, sub, filas = [], puntos = null, leyenda = [], revisar = [], nota = '', boton, alCargar }) {
      quitarMapa();
      cuerpo.innerHTML = `
        ${totalHtml(total, unidad, sub)}${mapaHtml(puntos, leyenda)}${filasHtml(filas)}${revisarHtml(revisar)}
        ${nota ? `<p class="hj-ayuda cp-nota">${esc(nota)}</p>` : ''}`;
      pie.innerHTML = `<div class="hj-par"><button type="button" class="hj-btn dos" data-cerrar>${boton ? 'Cancelar' : 'Cerrar'}</button>${boton ? `<button type="button" class="hj-btn" data-cargar>${esc(boton)}</button>` : ''}</div>`;
      const el = cuerpo.querySelector('.cp-mapa');
      if (el) mapa = pintarMapa(el, puntos);
      const ok = pie.querySelector('[data-cargar]');
      if (ok) ok.onclick = async () => {
        if (guardando) return;
        guardando = true;
        ok.disabled = true; ok.textContent = 'Guardando…';
        pie.querySelector('[data-cerrar]').disabled = true;
        try {
          await alCargar();
          guardando = false;
          cerrar();
        } catch (err) {
          guardando = false;
          ok.disabled = false; ok.textContent = 'Reintentar';
          pie.querySelector('[data-cerrar]').disabled = false;
          pie.querySelector('.cp-fallo')?.remove();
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
export function pintarMapa(el, puntos) {
  if (typeof L === 'undefined') { el.closest('.imp-mapa-caja').remove(); return null; }
  const m = L.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true });
  L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', { maxZoom: 20, errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' }).addTo(m);
  const lista = puntos.slice(0, 4000);
  lista.forEach(p => L.circleMarker([p.lat, p.lng], { radius: 5, weight: 1, color: '#0b1220', fillColor: p.color, fillOpacity: .95 }).addTo(m));
  const ajustar = () => m.fitBounds(lista.map(p => [p.lat, p.lng]), { padding: [22, 22], maxZoom: 15, animate: false });
  ajustar();
  setTimeout(() => { if (el.isConnected) { m.invalidateSize(); ajustar(); } }, 300);
  return m;
}
