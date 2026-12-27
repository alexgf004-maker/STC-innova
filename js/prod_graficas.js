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

const SUPERFICIE = 'var(--glass)';
const GRIS = 'rgba(255,255,255,.62)';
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

/** Anillo de avance (un solo % contra su meta). Devuelve el SVG en texto. */
export function anillo(pc, { size = 92, grosor = 9, color = '#fff', pista = 'rgba(255,255,255,.24)', texto = '', sub = '' } = {}) {
  const c0 = size / 2, r = (size - grosor) / 2, L = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, pc || 0));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" class="pd-anillo" role="img" aria-label="${esc(`${texto} ${sub}`.trim())}">
    <circle class="pd-an-pista" cx="${c0}" cy="${c0}" r="${r}" fill="none" stroke="${pista}" stroke-width="${grosor}"/>
    ${frac > 0 ? `<circle class="pd-an-prg" cx="${c0}" cy="${c0}" r="${r}" fill="none" stroke="${color}" stroke-width="${grosor}" stroke-linecap="round" stroke-dasharray="${(L * frac).toFixed(2)} ${L.toFixed(2)}" transform="rotate(-90 ${c0} ${c0})"/>` : ''}
    <text x="${c0}" y="${sub ? c0 + 2 : c0 + 7}" text-anchor="middle" class="pd-anillo-v" style="font-size:${Math.round(size * 0.23)}px">${esc(texto)}</text>
    ${sub ? `<text x="${c0}" y="${c0 + 17}" text-anchor="middle" class="pd-anillo-s">${esc(sub)}</text>` : ''}
  </svg>`;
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
