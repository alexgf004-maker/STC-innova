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
 * Líneas en el tiempo (máx. 2 series: la principal de color y la de referencia gris).
 * series: [{ nombre, color, valores: [n|null] }]; tips(i) -> [título, ...]
 */
export function lineas(el, { marcas, series, ref = null, refTxt, H = 180, aria = '', fmt = String, tips }) {
  const W = ancho(el);
  const pl = 34, pr = ref != null ? 58 : 12, pt = 14, pb = 24;
  const todos = series.flatMap(s => s.valores).filter(v => v != null);
  const { paso, top } = escala(Math.max(ref != null ? ref * 1.15 : 0, ...todos, 1));
  const y = v => pt + (H - pt - pb) * (1 - v / top);
  const n = marcas.length, slot = (W - pl - pr) / Math.max(1, n);
  const cx = i => pl + slot * i + slot / 2;
  const p = [];
  for (let v = 0; v <= top; v += paso) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${REJILLA}"/>`, `<text x="${pl - 6}" y="${y(v) + 3.5}" text-anchor="end" class="pd-eje">${esc(fmt(v))}</text>`);
  const ver = etiquetasVisibles(marcas, cx);
  marcas.forEach((m, i) => { if (ver.has(i)) p.push(`<text x="${cx(i)}" y="${H - 7}" text-anchor="middle" class="pd-eje">${esc(m)}</text>`); });
  if (ref != null) p.push(`<line x1="${pl}" x2="${W - pr}" y1="${y(ref)}" y2="${y(ref)}" stroke="${META_COLOR}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    `<text x="${W - pr + 6}" y="${y(ref) + 4}" class="pd-meta-txt">${esc(refTxt || fmt(ref))}</text>`);
  p.push(`<line class="pd-cruz" x1="0" x2="0" y1="${pt}" y2="${H - pb}" stroke="rgba(255,255,255,.25)" stroke-width="1" visibility="hidden"/>`);
  // La de referencia (gris) abajo; la principal encima
  [...series].reverse().forEach(s => {
    const tramos = []; let t = [];
    s.valores.forEach((v, i) => { if (v != null) t.push(`${cx(i)},${y(v)}`); else if (t.length) { tramos.push(t); t = []; } });
    if (t.length) tramos.push(t);
    tramos.forEach(tr => { if (tr.length > 1) p.push(`<polyline points="${tr.join(' ')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`); });
    s.valores.forEach((v, i) => { if (v != null) p.push(`<circle cx="${cx(i)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="${SUPERFICIE}" stroke-width="2"/>`); });
  });
  marcas.forEach((m, i) => p.push(`<rect data-hit="${i}" x="${pl + slot * i}" y="${pt}" width="${slot}" height="${H - pt - pb}" fill="transparent" tabindex="0" class="pd-hit"/>`));
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${p.join('')}</svg>`;
  const tt = tooltip(el);
  const cruz = el.querySelector('.pd-cruz');
  conectarZonas(el, i => {
    cruz.setAttribute('x1', cx(i)); cruz.setAttribute('x2', cx(i)); cruz.setAttribute('visibility', 'visible');
    const filas = tips ? tips(i) : [marcas[i]];
    const valores = series.map(s => s.valores[i] != null ? { color: s.color, valor: fmt(Math.round(s.valores[i] * 10) / 10), nombre: s.nombre } : null);
    const alto = Math.max(...series.map(s => s.valores[i] ?? 0), ref ?? 0);
    tt.mostrar([...filas.slice(0, 1), ...valores, ...filas.slice(1)], cx(i), y(alto), W);
  }, () => { tt.ocultar(); cruz.setAttribute('visibility', 'hidden'); });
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
export function barrasH(el, { filas, color, meta = null, metaTxt, equipo = null, equipoTxt, aria = '', fmt = String, max = null, onFila }) {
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
      `<rect x="${lw}" y="${cy - bh / 2}" width="${W - lw - pr}" height="${bh}" rx="4" fill="rgba(255,255,255,.04)"/>`);
    if (f.v > 0) {
      const w = Math.max(4, x(f.v) - lw);
      p.push(`<path d="M${lw},${cy - bh / 2} H${lw + w - 4} Q${lw + w},${cy - bh / 2} ${lw + w},${cy - bh / 2 + 4} V${cy + bh / 2 - 4} Q${lw + w},${cy + bh / 2} ${lw + w - 4},${cy + bh / 2} H${lw} Z" fill="${color}"/>`);
    }
    p.push(`<text x="${x(f.v || 0) + 6}" y="${cy + 4}" class="pd-barra-val">${esc(f.txt ?? fmt(f.v))}</text>`);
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
