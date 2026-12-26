/**
 * js/prod_graficas.js
 * Gráficas de Productividad, en SVG y sin librerías. Siguen unas reglas fijas:
 *   - columnas de máx. 24px con la punta redondeada (4px) y la base recta;
 *   - líneas de 2px; puntos de 4px de radio con anillo del color del fondo;
 *   - la meta es una línea punteada de 1.5px con su nombre y número al final;
 *   - el promedio del equipo va en gris (es referencia, no una serie);
 *   - cuadrícula de 1px casi invisible; un solo eje Y;
 *   - todo valor se puede ver al tocar (tooltip) y los textos que vienen de los
 *     datos se insertan con textContent o escapados.
 */
import { esc } from './prod_datos.js';

export const SUPERFICIE = '#0f1a2c';
export const GRIS = 'rgba(255,255,255,.62)';
const REJILLA = 'rgba(255,255,255,.07)';
const META_COLOR = 'rgba(255,255,255,.55)';

// Paso "redondo" del eje
function escala(maxV) {
  const paso = maxV <= 6 ? 2 : maxV <= 12 ? 4 : maxV <= 30 ? 10 : maxV <= 60 ? 20 : maxV <= 150 ? 50 : Math.ceil(maxV / 3 / 100) * 100;
  return { paso, top: Math.max(paso, Math.ceil(maxV / paso) * paso) };
}

// Tooltip de una gráfica: un solo cuadro, el valor primero
function tooltip(el) {
  const tip = document.createElement('div');
  tip.className = 'pd-tip'; tip.hidden = true;
  el.appendChild(tip);
  return {
    mostrar(lineas, x, y, ancho) {
      tip.textContent = '';
      lineas.filter(Boolean).forEach((t, k) => {
        const dv = document.createElement('div');
        if (typeof t === 'object') {
          dv.className = 'pd-tip-l pd-tip-serie';
          const key = document.createElement('i'); key.style.background = t.color; dv.appendChild(key);
          const b = document.createElement('b'); b.textContent = t.valor; dv.appendChild(b);
          dv.appendChild(document.createTextNode(' ' + t.nombre));
        } else {
          dv.className = k ? 'pd-tip-l' : 'pd-tip-v';
          dv.textContent = t;
        }
        tip.appendChild(dv);
      });
      tip.hidden = false;
      const tw = tip.offsetWidth || 150, th = tip.offsetHeight || 54;
      tip.style.left = `${Math.max(0, Math.min(ancho - tw, x - tw / 2))}px`;
      tip.style.top = `${Math.max(0, y - th - 10)}px`;
    },
    ocultar() { tip.hidden = true; },
  };
}

function conectarZonas(el, mostrar, ocultar) {
  el.querySelectorAll('[data-hit]').forEach(h => {
    const i = Number(h.dataset.hit);
    h.addEventListener('pointerenter', () => mostrar(i));
    h.addEventListener('click', e => { e.stopPropagation(); mostrar(i); });
    h.addEventListener('focus', () => mostrar(i));
    h.addEventListener('blur', ocultar);
  });
  el.querySelector('svg')?.addEventListener('pointerleave', ocultar);
}

const ancho = el => Math.max(260, Math.round(el.clientWidth || 320));
// Qué etiquetas del eje X se muestran sin encimarse (de izquierda a derecha; la última, si cabe)
function etiquetasVisibles(marcas, cx) {
  const w = m => String(m || '').length * 6.2 + 8;
  const ver = new Set();
  let ultX = -1e9, ultW = 0;
  marcas.forEach((m, i) => {
    if (!m) return;
    if (cx(i) - ultX >= (w(m) + ultW) / 2) { ver.add(i); ultX = cx(i); ultW = w(m); }
  });
  return ver;
}
const colPath = (x0, y0, y1, bw) => {
  const r = Math.min(4, y0 - y1, bw / 2);
  return `M${x0},${y0} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x0 + bw - r} Q${x0 + bw},${y1} ${x0 + bw},${y1 + r} V${y0} Z`;
};

/**
 * Columnas por categoría (días, horas, periodos), con meta y línea del equipo opcionales.
 * items: [{ marca, v, l?, tip: [valor, línea...] }]
 */
export function columnas(el, { items, meta = null, metaTxt, color, H = 176, aria = '', fmt = String }) {
  const W = ancho(el);
  const pl = 30, pr = meta ? 58 : 10, pt = 14, pb = 24;
  const conLinea = items.some(it => it.l != null);
  const { paso, top } = escala(Math.max(meta ? meta * 1.15 : 0, ...items.map(it => it.v || 0), ...items.map(it => it.l || 0), 1));
  const y = v => pt + (H - pt - pb) * (1 - v / top);
  const n = items.length, slot = (W - pl - pr) / n, bw = Math.min(24, slot * 0.62);
  const cx = i => pl + slot * i + slot / 2;
  const p = [];
  for (let v = 0; v <= top; v += paso) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${REJILLA}"/>`, `<text x="${pl - 6}" y="${y(v) + 3.5}" text-anchor="end" class="pd-eje">${esc(fmt(v))}</text>`);
  const ver = etiquetasVisibles(items.map(it => it.marca), cx);
  items.forEach((it, i) => {
    if (it.v > 0) p.push(`<path class="pd-col" data-i="${i}" fill="${color}" d="${colPath(cx(i) - bw / 2, y(0), y(it.v), bw)}"/>`);
    if (ver.has(i)) p.push(`<text x="${cx(i)}" y="${H - 7}" text-anchor="middle" class="pd-eje">${esc(it.marca)}</text>`);
  });
  if (meta) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(meta)}" y2="${y(meta)}" stroke="${META_COLOR}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    `<text x="${W - pr + 6}" y="${y(meta) + 4}" class="pd-meta-txt">${esc(metaTxt || `Meta ${fmt(meta)}`)}</text>`);
  if (conLinea) {
    const tramos = []; let t = [];
    items.forEach((it, i) => { if (it.l != null) t.push(`${cx(i)},${y(it.l)}`); else if (t.length) { tramos.push(t); t = []; } });
    if (t.length) tramos.push(t);
    tramos.forEach(tr => { if (tr.length > 1) p.push(`<polyline points="${tr.join(' ')}" fill="none" stroke="${GRIS}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`); });
    items.forEach((it, i) => { if (it.l != null) p.push(`<circle cx="${cx(i)}" cy="${y(it.l)}" r="4" fill="${GRIS}" stroke="${SUPERFICIE}" stroke-width="2"/>`); });
  }
  items.forEach((it, i) => p.push(`<rect data-hit="${i}" x="${pl + slot * i}" y="${pt}" width="${slot}" height="${H - pt - pb}" fill="transparent" tabindex="0" class="pd-hit"/>`));
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  conectarZonas(el, i => {
    el.querySelectorAll('.pd-col').forEach(c => c.classList.toggle('on', c.dataset.i === String(i)));
    tt.mostrar(items[i].tip || [], cx(i), y(Math.max(items[i].v || 0, items[i].l || 0, meta || 0)), W);
  }, () => { tt.ocultar(); el.querySelectorAll('.pd-col.on').forEach(c => c.classList.remove('on')); });
}

/**
 * Líneas en el tiempo. La primera serie es la principal (color del área); las
 * demás, referencia (gris o punteada).
 * series: [{ nombre, color, valores: [n|null], area?: bool, punteada?: bool }]; tips(i) -> [título, ...]
 */
export function lineas(el, { marcas, series, ref = null, refTxt, H = 180, aria = '', fmt = String, tips }) {
  const W = ancho(el);
  const pl = 34, pr = ref != null ? 58 : 12, pt = 14, pb = 24;
  const todos = series.flatMap(s => s.valores).filter(v => v != null);
  const { paso, top } = escala(Math.max(ref != null ? ref * 1.15 : 0, ...todos, 1));
  const y = v => pt + (H - pt - pb) * (1 - v / top);
  const n = marcas.length, slot = (W - pl - pr) / Math.max(1, n);
  const cx = i => pl + slot * i + slot / 2;
  const conPuntos = n <= 16;
  const p = [];
  for (let v = 0; v <= top; v += paso) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${REJILLA}"/>`, `<text x="${pl - 6}" y="${y(v) + 3.5}" text-anchor="end" class="pd-eje">${esc(fmt(v))}</text>`);
  const ver = etiquetasVisibles(marcas, cx);
  marcas.forEach((m, i) => { if (ver.has(i)) p.push(`<text x="${cx(i)}" y="${H - 7}" text-anchor="middle" class="pd-eje">${esc(m)}</text>`); });
  if (ref != null) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(ref)}" y2="${y(ref)}" stroke="${META_COLOR}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    `<text x="${W - pr + 6}" y="${y(ref) + 4}" class="pd-meta-txt">${esc(refTxt || fmt(ref))}</text>`);
  p.push(`<line class="pd-cruz" x1="0" x2="0" y1="${pt}" y2="${H - pb}" stroke="rgba(255,255,255,.25)" stroke-width="1" visibility="hidden"/>`);
  // Las de referencia abajo; la principal encima
  [...series].reverse().forEach(s => {
    const tramos = []; let t = [];
    s.valores.forEach((v, i) => { if (v != null) t.push([cx(i), y(v)]); else if (t.length) { tramos.push(t); t = []; } });
    if (t.length) tramos.push(t);
    tramos.forEach(tr => {
      if (tr.length < 2) return;
      const pts = tr.map(q => q.join(',')).join(' ');
      if (s.area) p.push(`<polygon points="${tr[0][0]},${y(0)} ${pts} ${tr[tr.length - 1][0]},${y(0)}" fill="${s.color}" opacity=".16"/>`);
      p.push(`<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.punteada ? ' stroke-dasharray="5 4"' : ''}/>`);
    });
    if (s.punteada) return;
    let ult = s.valores.length - 1; while (ult >= 0 && s.valores[ult] == null) ult--;
    s.valores.forEach((v, i) => {
      const suelto = v != null && s.valores[i - 1] == null && s.valores[i + 1] == null;
      if (v != null && (conPuntos || i === ult || suelto)) p.push(`<circle cx="${cx(i)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="${SUPERFICIE}" stroke-width="2"/>`);
    });
  });
  series.forEach((s, k) => p.push(`<circle class="pd-foco" data-s="${k}" r="5" cx="0" cy="0" fill="${s.color}" stroke="${SUPERFICIE}" stroke-width="2" visibility="hidden"/>`));
  marcas.forEach((m, i) => p.push(`<rect data-hit="${i}" x="${pl + slot * i}" y="${pt}" width="${slot}" height="${H - pt - pb}" fill="transparent" tabindex="0" class="pd-hit"/>`));
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  const cruz = el.querySelector('.pd-cruz');
  const focos = [...el.querySelectorAll('.pd-foco')];
  conectarZonas(el, i => {
    cruz.setAttribute('x1', cx(i)); cruz.setAttribute('x2', cx(i)); cruz.setAttribute('visibility', 'visible');
    series.forEach((s, k) => {
      const v = s.valores[i];
      focos[k].setAttribute('visibility', v != null && !s.punteada ? 'visible' : 'hidden');
      if (v != null) { focos[k].setAttribute('cx', cx(i)); focos[k].setAttribute('cy', y(v)); }
    });
    const filas = tips ? tips(i) : [marcas[i]];
    const valores = series.map(s => s.valores[i] != null ? { color: s.color, valor: fmt(Math.round(s.valores[i] * 10) / 10), nombre: s.nombre } : null);
    const alto = Math.max(...series.map(s => s.valores[i] ?? 0), ref ?? 0);
    tt.mostrar([...filas.slice(0, 1), ...valores, ...filas.slice(1)], cx(i), y(alto), W);
  }, () => { tt.ocultar(); cruz.setAttribute('visibility', 'hidden'); focos.forEach(f => f.setAttribute('visibility', 'hidden')); });
}

/**
 * Dispersión: un punto por persona con dos medidas (las dos de 0 a 1, en %).
 * Líneas de referencia (meta en X, equipo en Y) que parten el plano en cuatro.
 * puntos: [{ etiqueta, x, y, tip }]
 */
export function dispersion(el, { puntos, color, refX = null, refXTxt = 'Meta', refY = null, refYTxt = 'Equipo', ejeX = '', ejeY = '', cuadrantes = null, H = 300, aria = '', fmt = v => `${Math.round(v * 100)}%`, onPunto }) {
  const W = ancho(el);
  const pl = 40, pr = 14, pt = 26, pb = 40;
  const xs = puntos.map(q => q.x), ys = puntos.map(q => q.y);
  const pasoX = 0.25;
  const x1 = Math.max(1, Math.ceil(Math.max(...xs, refX ?? 0) * 1.06 / pasoX) * pasoX);
  const minY = Math.min(...ys, refY ?? 1);
  const y0 = Math.max(0, Math.floor((minY - 0.06) * 10) / 10), y1 = 1;
  const pasoY = (y1 - y0) > 0.5 ? 0.2 : 0.1;
  const X = v => pl + (W - pl - pr) * (v / x1);
  const Y = v => pt + (H - pt - pb) * (1 - (v - y0) / (y1 - y0));
  const p = [];
  for (let v = 0; v <= x1 + 1e-9; v += pasoX) p.push(`<line x1="${X(v)}" x2="${X(v)}" y1="${pt}" y2="${H - pb}" stroke="${REJILLA}"/>`, `<text x="${X(v)}" y="${H - pb + 15}" text-anchor="middle" class="pd-eje">${esc(fmt(v))}</text>`);
  for (let v = y0; v <= y1 + 1e-9; v += pasoY) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="${REJILLA}"/>`, `<text x="${pl - 6}" y="${Y(v) + 3.5}" text-anchor="end" class="pd-eje">${esc(fmt(v))}</text>`);
  p.push(`<text x="${(pl + W - pr) / 2}" y="${H - 6}" text-anchor="middle" class="pd-eje-t">${esc(ejeX)}</text>`, `<text x="${pl}" y="12" class="pd-eje-t">${esc(ejeY)}</text>`);
  if (refX != null) p.push(`<line x1="${X(refX)}" x2="${X(refX)}" y1="${pt}" y2="${H - pb}" stroke="${META_COLOR}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    `<text x="${X(refX)}" y="${pt - 6}" text-anchor="middle" class="pd-meta-txt">${esc(refXTxt)}</text>`);
  if (refY != null) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${Y(refY)}" y2="${Y(refY)}" stroke="${GRIS}" stroke-width="1.5" stroke-dasharray="2 3"/>`);
  // Textos fijos (nombre de cada cuarto y "Equipo"): solo donde no tapan un punto; las etiquetas los esquivan
  const puestas = [];
  const tapaPunto = r => puntos.some(q => { const px = X(q.x), py = Y(q.y); return px + 7 > r.x && px - 7 < r.x + r.w && py + 7 > r.y && py - 7 < r.y + r.h; });
  const fijo = (t, xx, yy, anc, cls) => {
    const w = t.length * 6, r = { x: anc === 'end' ? xx - w : xx, y: yy - 10, w, h: 13 };
    if (tapaPunto(r)) return false;
    puestas.push(r); p.push(`<text x="${xx}" y="${yy}" text-anchor="${anc}" class="${cls}">${esc(t)}</text>`);
    return true;
  };
  if (refY != null) fijo(refYTxt, W - pr, Y(refY) - 5, 'end', 'pd-eje') || fijo(refYTxt, W - pr, Y(refY) + 14, 'end', 'pd-eje');
  if (cuadrantes && refX != null && refY != null) {
    const caja = [[cuadrantes[0], pl + 4, X(refX) - 4, pt + 12, 'start'], [cuadrantes[1], X(refX) + 4, W - pr - 4, pt + 12, 'end'],
      [cuadrantes[2], pl + 4, X(refX) - 4, H - pb - 6, 'start'], [cuadrantes[3], X(refX) + 4, W - pr - 4, H - pb - 6, 'end']];
    caja.forEach(([t, a, b, yy, anc]) => {
      const r = { x: anc === 'end' ? b - t.length * 6 : a, y: yy - 10, w: t.length * 6, h: 13 };
      if (t && b - a > r.w && !puestas.some(o => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y)) fijo(t, anc === 'start' ? a : b, yy, anc, 'pd-cuad');
    });
  }
  // Puntos (los de abajo primero) y etiquetas que no se encimen
  const orden = puntos.map((q, i) => i).sort((a, b) => puntos[a].y - puntos[b].y);
  orden.forEach(i => { const q = puntos[i]; p.push(`<circle class="pd-punto" data-i="${i}" cx="${X(q.x)}" cy="${Y(q.y)}" r="6" fill="${color}" stroke="${SUPERFICIE}" stroke-width="2"/>`); });
  const choca = r => puestas.some(o => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y)
    || puntos.some(q => { const px = X(q.x), py = Y(q.y); return px + 6 > r.x && px - 6 < r.x + r.w && py + 6 > r.y && py - 6 < r.y + r.h; });
  [...orden].reverse().forEach(i => {
    const q = puntos[i], w = q.etiqueta.length * 6.1, px = X(q.x), py = Y(q.y);
    const opciones = [{ x: px + 9, y: py - 7 }, { x: px - 9 - w, y: py - 7 }, { x: px - w / 2, y: py - 22 }, { x: px - w / 2, y: py + 9 }];
    const r = opciones.map(o => ({ ...o, w, h: 14 })).find(o => o.x >= pl && o.x + o.w <= W - 2 && o.y >= pt - 4 && o.y + o.h <= H - pb && !choca(o));
    if (r) { puestas.push(r); p.push(`<text x="${r.x}" y="${r.y + 11}" class="pd-punto-txt">${esc(q.etiqueta)}</text>`); }
  });
  puntos.forEach((q, i) => p.push(`<circle data-hit="${i}" cx="${X(q.x)}" cy="${Y(q.y)}" r="14" fill="transparent" tabindex="0" class="pd-hit"/>`));
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  conectarZonas(el, i => {
    el.querySelectorAll('.pd-punto').forEach(c => c.classList.toggle('on', c.dataset.i === String(i)));
    tt.mostrar(puntos[i].tip || [], X(puntos[i].x), Y(puntos[i].y) - 4, W);
  }, () => { tt.ocultar(); el.querySelectorAll('.pd-punto.on').forEach(c => c.classList.remove('on')); });
  // Con mouse, clic = abrir; en el teléfono, el primer toque muestra el dato y el segundo abre
  if (onPunto) {
    let tocado = -1, abrir = false;
    el.querySelectorAll('[data-hit]').forEach(h => {
      const i = Number(h.dataset.hit);
      h.addEventListener('pointerdown', e => { abrir = e.pointerType === 'mouse' || tocado === i; });
      h.addEventListener('click', () => { if (abrir) onPunto(i); tocado = i; });
    });
  }
}

/**
 * Antes y ahora (pesas): por persona, el % del periodo anterior (punto hueco)
 * y el de este (punto lleno), unidos; el cambio en puntos a la derecha.
 * filas: [{ nombre, antes, ahora, tip }] (valores de 0 a 1+)
 */
export function pesas(el, { filas, color, meta = 1, aria = '', onFila }) {
  const W = ancho(el);
  const lw = Math.min(124, Math.round(W * 0.3)), pr = 44, top = 20, rh = 30;
  const H = top + filas.length * rh + 4;
  const tope = Math.max(1.2, ...filas.flatMap(f => [f.antes || 0, f.ahora || 0])) * 1.05;
  const x = v => lw + (W - lw - pr) * Math.min(1, v / tope);
  const corta = (t, px) => { const m = Math.max(4, Math.floor(px / 6.6)); return t.length > m ? t.slice(0, m - 1) + '…' : t; };
  const p = [];
  [0, 0.5, 1, 1.5, 2].filter(v => v <= tope).forEach(v => p.push(`<line x1="${x(v)}" x2="${x(v)}" y1="${top - 4}" y2="${H - 2}" stroke="${REJILLA}"/>`, `<text x="${x(v)}" y="11" text-anchor="middle" class="pd-eje">${Math.round(v * 100)}%</text>`));
  if (meta != null) p.push(`<line x1="${x(meta)}" x2="${x(meta)}" y1="${top - 4}" y2="${H - 2}" stroke="${META_COLOR}" stroke-width="1.5" stroke-dasharray="6 4"/>`);
  filas.forEach((f, i) => {
    const cy = top + i * rh + rh / 2;
    const xa = x(f.antes), xb = x(f.ahora), d = Math.round((f.ahora - f.antes) * 100);
    p.push(`<text x="0" y="${cy + 4}" class="pd-calor-nom${onFila ? ' pd-calor-link' : ''}" data-fila="${i}">${esc(corta(f.nombre, lw - 8))}</text>`,
      `<line x1="${xa}" x2="${xb}" y1="${cy}" y2="${cy}" stroke="${color}" stroke-width="3" opacity=".45" stroke-linecap="round"/>`,
      `<circle cx="${xa}" cy="${cy}" r="5" fill="${SUPERFICIE}" stroke="${color}" stroke-width="2"/>`,
      `<circle cx="${xb}" cy="${cy}" r="6" fill="${color}" stroke="${SUPERFICIE}" stroke-width="2"/>`,
      `<text x="${W - 2}" y="${cy + 4}" text-anchor="end" class="pd-barra-val">${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)}</text>`,
      `<rect data-hit="${i}" x="${lw}" y="${top + i * rh}" width="${W - lw}" height="${rh}" fill="transparent" class="pd-hit"/>`);
  });
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  conectarZonas(el, i => tt.mostrar(filas[i].tip || [], x(filas[i].ahora), top + i * rh + 4, W), () => tt.ocultar());
  if (onFila) el.querySelectorAll('[data-fila]').forEach(t => t.addEventListener('click', () => onFila(Number(t.dataset.fila))));
}

/** Anillo de avance (un solo % contra su meta). Devuelve el SVG en texto. */
export function anillo(pc, { size = 92, grosor = 9, color = '#fff', pista = 'rgba(255,255,255,.24)', texto = '', sub = '' } = {}) {
  const c0 = size / 2, r = (size - grosor) / 2, L = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, pc || 0));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" class="pd-anillo" role="img" aria-label="${esc(`${texto} ${sub}`.trim())}">
    <circle cx="${c0}" cy="${c0}" r="${r}" fill="none" stroke="${pista}" stroke-width="${grosor}"/>
    ${frac > 0 ? `<circle cx="${c0}" cy="${c0}" r="${r}" fill="none" stroke="${color}" stroke-width="${grosor}" stroke-linecap="round" stroke-dasharray="${(L * frac).toFixed(2)} ${L.toFixed(2)}" transform="rotate(-90 ${c0} ${c0})"/>` : ''}
    <text x="${c0}" y="${sub ? c0 + 2 : c0 + 7}" text-anchor="middle" class="pd-anillo-v" style="font-size:${Math.round(size * 0.23)}px">${esc(texto)}</text>
    ${sub ? `<text x="${c0}" y="${c0 + 17}" text-anchor="middle" class="pd-anillo-s">${esc(sub)}</text>` : ''}
  </svg>`;
}

// Texto blanco o casi negro según lo claro del fondo (el que dé más contraste)
export function tinta(hex) {
  const h = hex.replace('#', ''); const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? '#0a1628' : '#ffffff';
}

/**
 * Mapa de calor: filas (parejas o técnicos) × columnas (días).
 * filas: [{ nombre, celdas: [{ nivel 0..4, texto, tip }] }]; rampa: 4 colores (menos -> más)
 */
export function calor(el, { filas, columnas: cols, rampa, aria = '', onFila }) {
  const W = ancho(el);
  const lw = Math.min(124, Math.round(W * 0.3));
  const n = cols.length, cw = (W - lw) / Math.max(1, n), ch = 26, gap = 2, top = 18;
  const H = top + filas.length * ch;
  const numeros = cw >= 22;
  const verCol = etiquetasVisibles(cols.map(c => c.marca), j => lw + cw * j + cw / 2);
  const corta = (t, px) => { const max = Math.max(4, Math.floor(px / 6.6)); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
  const p = [];
  cols.forEach((c, j) => { if (verCol.has(j)) p.push(`<text x="${lw + cw * j + cw / 2}" y="11" text-anchor="middle" class="pd-eje">${esc(c.marca)}</text>`); });
  filas.forEach((f, i) => {
    const yy = top + i * ch;
    p.push(`<text x="0" y="${yy + ch / 2 + 4}" class="pd-calor-nom${onFila ? ' pd-calor-link' : ''}" data-fila="${i}">${esc(corta(f.nombre, lw - 8))}</text>`);
    f.celdas.forEach((c, j) => {
      const x = lw + cw * j + gap / 2, w = Math.max(2, cw - gap), h = ch - gap;
      if (c.nivel) {
        const col = rampa[c.nivel - 1];
        p.push(`<rect x="${x}" y="${yy + gap / 2}" width="${w}" height="${h}" rx="4" fill="${col}"/>`);
        if (numeros && c.texto !== '') p.push(`<text x="${x + w / 2}" y="${yy + ch / 2 + 4}" text-anchor="middle" class="pd-calor-num" fill="${tinta(col)}">${esc(c.texto)}</text>`);
      } else {
        p.push(`<rect x="${x + 0.5}" y="${yy + gap / 2 + 0.5}" width="${w - 1}" height="${h - 1}" rx="4" fill="none" stroke="rgba(255,255,255,.07)"/>`);
      }
      p.push(`<rect data-hit="${i * n + j}" x="${lw + cw * j}" y="${yy}" width="${cw}" height="${ch}" fill="transparent" class="pd-hit"/>`);
    });
  });
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  conectarZonas(el, k => {
    const i = Math.floor(k / n), j = k % n;
    tt.mostrar(filas[i].celdas[j].tip || [], lw + cw * j + cw / 2, top + i * ch, W);
  }, () => tt.ocultar());
  if (onFila) el.querySelectorAll('[data-fila]').forEach(t => t.addEventListener('click', () => onFila(Number(t.dataset.fila))));
}

/** Leyenda del mapa de calor (HTML). */
export function leyendaCalor(rampa, nombres) {
  return `<div class="pd-calor-ley">${nombres.map((t, i) => `<span><i style="${i ? `background:${rampa[i - 1]}` : 'border:1px solid rgba(255,255,255,.18)'}"></i>${esc(t)}</span>`).join('')}</div>`;
}

/**
 * Jornada: una barra por persona desde la hora promedio de la primera a la de la última.
 * filas: [{ nombre, ini (min), fin (min), tip }]
 */
export function rangos(el, { filas, color, aria = '', onFila }) {
  const W = ancho(el);
  const lw = Math.min(124, Math.round(W * 0.3)), pr = 12, top = 20, rh = 30;
  const mins = filas.flatMap(f => [f.ini, f.fin]).filter(v => v != null);
  const h0 = Math.min(7, Math.floor(Math.min(...mins) / 60)), h1 = Math.max(16, Math.ceil(Math.max(...mins) / 60));
  const x = m => lw + (W - lw - pr) * ((m / 60 - h0) / (h1 - h0));
  const H = top + filas.length * rh;
  const corta = (t, px) => { const max = Math.max(4, Math.floor(px / 6.6)); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
  const p = [];
  const cada = (h1 - h0) > 9 ? 2 : 1;
  for (let h = h0; h <= h1; h++) {
    p.push(`<line x1="${x(h * 60)}" x2="${x(h * 60)}" y1="${top - 4}" y2="${H}" stroke="${REJILLA}"/>`);
    if ((h - h0) % cada === 0) p.push(`<text x="${x(h * 60)}" y="11" text-anchor="middle" class="pd-eje">${((h + 11) % 12) + 1}${h < 12 ? 'a' : 'p'}</text>`);
  }
  filas.forEach((f, i) => {
    const cy = top + i * rh + rh / 2;
    p.push(`<text x="0" y="${cy + 4}" class="pd-calor-nom${onFila ? ' pd-calor-link' : ''}" data-fila="${i}">${esc(corta(f.nombre, lw - 8))}</text>`);
    if (f.ini == null) return;
    const xa = x(f.ini), xb = Math.max(x(f.fin), xa + 2);
    p.push(`<rect x="${xa}" y="${cy - 4}" width="${xb - xa}" height="8" rx="4" fill="${color}" opacity=".45"/>`,
      `<circle cx="${xa}" cy="${cy}" r="4.5" fill="${color}" stroke="${SUPERFICIE}" stroke-width="2"/>`,
      `<circle cx="${xb}" cy="${cy}" r="4.5" fill="${color}" stroke="${SUPERFICIE}" stroke-width="2"/>`);
    p.push(`<rect data-hit="${i}" x="${lw}" y="${top + i * rh}" width="${W - lw}" height="${rh}" fill="transparent" class="pd-hit"/>`);
  });
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  conectarZonas(el, i => tt.mostrar(filas[i].tip || [], (x(filas[i].ini) + x(filas[i].fin)) / 2, top + i * rh + 6, W), () => tt.ocultar());
  if (onFila) el.querySelectorAll('[data-fila]').forEach(t => t.addEventListener('click', () => onFila(Number(t.dataset.fila))));
}

/**
 * Barras horizontales (comparar personas). Valor al final de la barra; meta
 * punteada y promedio del equipo en gris (opcionales).
 * filas: [{ nombre, v, txt, tip }]
 */
export function barrasH(el, { filas, color, meta = null, metaTxt, equipo = null, equipoTxt, aria = '', fmt = String, max = null, onFila, paleta = false }) {
  const W = ancho(el);
  const lw = Math.min(124, Math.round(W * 0.3)), pr = 44, top = (meta != null || equipo != null) ? 18 : 4, rh = 28, bh = 14;
  const H = top + filas.length * rh + 4;
  const tope = max ?? Math.max(meta ? meta * 1.1 : 0, equipo || 0, ...filas.map(f => f.v || 0), 1);
  const x = v => lw + (W - lw - pr) * Math.min(1, v / tope);
  const corta = (t, px) => { const m = Math.max(4, Math.floor(px / 6.6)); return t.length > m ? t.slice(0, m - 1) + '…' : t; };
  const p = [];
  filas.forEach((f, i) => {
    const cy = top + i * rh + rh / 2;
    p.push(`<text x="0" y="${cy + 4}" class="pd-calor-nom${onFila ? ' pd-calor-link' : ''}" data-fila="${i}">${esc(corta(f.nombre, lw - 8))}</text>`,
      paleta ? `<line x1="${lw}" x2="${W - pr}" y1="${cy}" y2="${cy}" stroke="rgba(255,255,255,.06)" stroke-width="2"/>`
        : `<rect x="${lw}" y="${cy - bh / 2}" width="${W - lw - pr}" height="${bh}" rx="4" fill="rgba(255,255,255,.04)"/>`);
    if (f.v > 0 && paleta) {
      p.push(`<line x1="${lw}" x2="${x(f.v)}" y1="${cy}" y2="${cy}" stroke="${color}" stroke-width="2" opacity=".55"/>`,
        `<circle cx="${x(f.v)}" cy="${cy}" r="6" fill="${color}" stroke="${SUPERFICIE}" stroke-width="2"/>`);
    } else if (f.v > 0) {
      const w = Math.max(4, x(f.v) - lw);
      p.push(`<path d="M${lw},${cy - bh / 2} H${lw + w - 4} Q${lw + w},${cy - bh / 2} ${lw + w},${cy - bh / 2 + 4} V${cy + bh / 2 - 4} Q${lw + w},${cy + bh / 2} ${lw + w - 4},${cy + bh / 2} H${lw} Z" fill="${color}"/>`);
    }
    p.push(`<text x="${x(f.v || 0) + (paleta ? 11 : 6)}" y="${cy + 4}" class="pd-barra-val">${esc(f.txt ?? fmt(f.v))}</text>`);
    p.push(`<rect data-hit="${i}" x="${lw}" y="${top + i * rh}" width="${W - lw}" height="${rh}" fill="transparent" class="pd-hit"/>`);
  });
  if (equipo != null) p.push(`<line x1="${x(equipo)}" x2="${x(equipo)}" y1="${top - 2}" y2="${H - 2}" stroke="${GRIS}" stroke-width="1.5" stroke-dasharray="2 3"/>`);
  if (meta != null) p.push(`<line x1="${x(meta)}" x2="${x(meta)}" y1="${top - 2}" y2="${H - 2}" stroke="${META_COLOR}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    `<text x="${x(meta)}" y="11" text-anchor="middle" class="pd-meta-txt">${esc(metaTxt || `Meta ${fmt(meta)}`)}</text>`);
  if (equipo != null && (meta == null || Math.abs(x(equipo) - x(meta)) > 70)) p.push(`<text x="${x(equipo)}" y="11" text-anchor="middle" class="pd-eje">${esc(equipoTxt || `Equipo ${fmt(equipo)}`)}</text>`);
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  conectarZonas(el, i => tt.mostrar(filas[i].tip || [], x(filas[i].v || 0), top + i * rh + 4, W), () => tt.ocultar());
  if (onFila) el.querySelectorAll('[data-fila]').forEach(t => t.addEventListener('click', () => onFila(Number(t.dataset.fila))));
}

/** Línea chica (sin ejes) para una fila; la meta punteada si se da. Devuelve el SVG en texto. */
export function sparkline(valores, { color, meta = null, w = 96, h = 28 } = {}) {
  const vs = valores.map(v => v == null ? null : Number(v));
  const hay = vs.filter(v => v != null);
  if (hay.length < 2) return `<svg width="${w}" height="${h}" class="pd-spark" aria-hidden="true"></svg>`;
  const top = Math.max(meta || 0, ...hay, 1) * 1.1;
  const x = i => 3 + (w - 6) * (vs.length === 1 ? 0.5 : i / (vs.length - 1));
  const y = v => h - 3 - (h - 6) * (v / top);
  // Une los puntos con dato (un día o periodo sin trabajo se salta, no baja a cero)
  const tramos = [vs.map((v, i) => v == null ? null : `${x(i)},${y(v)}`).filter(Boolean)];
  let ult = vs.length - 1; while (ult >= 0 && vs[ult] == null) ult--;
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="pd-spark" aria-hidden="true">
    ${meta ? `<line x1="2" x2="${w - 2}" y1="${y(meta)}" y2="${y(meta)}" stroke="${META_COLOR}" stroke-width="1" stroke-dasharray="3 3"/>` : ''}
    ${tramos.map(tr => `<polyline points="${tr.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
    ${ult >= 0 ? `<circle cx="${x(ult)}" cy="${y(vs[ult])}" r="3" fill="${color}" stroke="${SUPERFICIE}" stroke-width="1.5"/>` : ''}
  </svg>`;
}
