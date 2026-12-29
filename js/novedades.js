/**
 * js/novedades.js
 * Ventana "Novedades": avisa los cambios importantes de la app.
 *
 * Sale sola UNA vez por persona (se recuerda en el teléfono), en el Inicio y
 * sin otra ventana abierta: nunca interrumpe a alguien que está trabajando.
 * Queda siempre en el menú de cuenta ("Novedades") para volver a verla.
 *
 * PARA AVISAR ALGO NUEVO: agregar una entrada AL INICIO de NOVEDADES con la
 * fecha de publicación como id (si ya hay una de ese día, 'AAAA-MM-DD.2').
 * Solo cambios que la gente nota o tiene que aprender; un arreglo no se avisa.
 * Cada punto dice para quién es: 'todos', 'oficina', 'tecnicos' o las áreas
 * de los técnicos (['CAMBIOS', …]). Quien no tiene puntos, no ve la ventana.
 * Pasados DIAS_VIGENTE días ya no sale sola.
 */
import { abrirHoja, cerrarHoja } from './hoja.js';
import { modoActual, ponerModo } from './modo.js';

const ID = 'novedades-hoja';
let abierta_ = false;   // ya se cerró la ventana pero sigue el globo
const DIAS_VIGENTE = 30;
const ICO = {
  modo:    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  luna:    '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>',
  inicio:  '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-7H9v7H4a1 1 0 01-1-1z"/>',
  mapa:    '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>',
  listo:   '<circle cx="12" cy="12" r="10"/><polyline points="16 9.5 11 14.5 8 11.5"/>',
  color:   '<path d="M12 3s7 7.2 7 12a7 7 0 01-14 0c0-4.8 7-12 7-12z"/>',
  gente:   '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8"/>',
};
const svg = (d, n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;

const NOVEDADES = [
  {
    id: '2026-12-29',
    puntos: [
      { para: ['AMI'], ico: 'listo', t: 'Revisión del vehículo', s: 'Se llena antes de salir, una por pareja, y firman los dos desde su teléfono. Órdenes y Mapa se abren al terminarla.' },
      { para: 'oficina', ico: 'listo', t: 'AMI en Productividad y Revisiones', s: 'Ves su avance contra la meta de cada pareja y la revisión diaria de sus vehículos.' },
    ],
  },
  {
    id: '2026-12-28',
    puntos: [
      { para: 'oficina', ico: 'listo', t: 'Volvió AMI', s: 'Está en Áreas, Usuarios y Bodega. La ruta del día se carga en los tres puntos de su Panel.' },
      { para: ['AMI'], ico: 'listo', t: 'Mis órdenes', s: 'Arriba sale la siguiente y abajo las demás por cercanía. Las arrastradas van primero.' },
      { para: ['AMI'], ico: 'mapa', t: 'Mapa nuevo', s: 'Buscar, filtrar y arrastradas están abajo. Si hay dos órdenes juntas, tócalas y elige cuál.' },
    ],
  },
  {
    id: '2026-12-27.2',
    puntos: [
      { para: 'todos', modo: true, ico: 'modo', t: 'Modo claro', s: 'Se ve mejor bajo el sol. Tú decides cuál usar: tócalo para probarlo.' },
      { para: ['CAMBIOS', 'Caracterizacion', 'Factibilidades'], ico: 'inicio', t: 'Inicio nuevo', s: 'Tu meta de hoy, con quién vas y un mapa con lo que te toca.' },
      { para: ['Factibilidades'], ico: 'listo', t: 'Poner resultado', s: 'Ahora son tres botones grandes: Factible, No factible y Sin acceso.' },
      { para: 'oficina', ico: 'color', t: 'Cada área con su color', s: 'Al entrar a un área, el fondo y los botones toman su color.' },
      { para: 'oficina', ico: 'gente', t: 'Reasignar en Factibilidades', s: 'Ves cuántas órdenes tiene cada técnico y con cuántas quedaría.' },
      { para: ['oficina', 'CAMBIOS', 'Caracterizacion', 'Factibilidades'], ico: 'mapa', t: 'Mapas', s: 'Buscar y filtrar están abajo, y puedes elegir entre Mapa y Satélite.' },
    ],
  },
];

const oficina = s => s.role === 'admin' || s.role === 'asistente';
const leToca = (p, s) => [].concat(p.para).some(q => q === 'todos'
  || (q === 'oficina' && oficina(s))
  || (s.role === 'tecnico' && (q === 'tecnicos' || q === s.asignacionActual?.area)));
const puntosDe = (n, s) => n.puntos.filter(p => leToca(p, s));

const clave = uid => `novedades_${uid}`;
const ultimaVista = uid => { try { return localStorage.getItem(clave(uid)) || ''; } catch { return ''; } };
const marcarVista = uid => { try { localStorage.setItem(clave(uid), NOVEDADES[0].id); } catch { /* sin espacio: volverá a salir */ } };
const vigente = n => Date.now() - new Date(n.id.slice(0, 10) + 'T00:00').getTime() < DIAS_VIGENTE * 864e5;

/** Lo llama app.js al entrar. */
export function iniciarNovedades(session) {
  if (!session?.uid) return;
  const vista = ultimaVista(session.uid);
  const puntos = NOVEDADES.filter(n => n.id > vista && vigente(n)).flatMap(n => puntosDe(n, session));
  if (!puntos.length) return;
  const reloj = setInterval(() => {
    if (window.__router?.currentTab !== 'home' || document.hidden) return;
    if (document.querySelector('.am-fondo, .listo-fondo, .sel-fondo, .sheet-backdrop.open, .topbar-menu.abierto')) return;
    clearInterval(reloj);
    if (!document.getElementById(ID)) mostrar(session, puntos);
  }, 900);
}

/** Desde el menú de cuenta: lo último que le toca a esta persona. */
export function abrirNovedades(session) {
  const n = NOVEDADES.find(x => puntosDe(x, session).length);
  if (n) mostrar(session, puntosDe(n, session));
}

/** Ejecuta fn cuando la ventana no esté abierta (para que otro aviso no se encime). */
export function trasNovedades(fn) {
  if (abierta_ || document.getElementById(ID)) window.addEventListener('novedades-cerrada', () => setTimeout(fn, 350), { once: true });
  else fn();
}

// Dónde se cambia el modo: en PC, el interruptor del menú de la izquierda; en el
// teléfono, las iniciales de arriba (abren el menú con Oscuro / Claro).
const seVe = el => !!el && el.getClientRects().length > 0;
const botonModo = () => [document.querySelector('.nav-modo'), document.getElementById('btn-cuenta')].find(seVe) || null;

/** Globo que apunta al botón real. No bloquea: se va al tocar cualquier parte o solo a los 9 s. */
function senalarModo(alTerminar) {
  const b = botonModo();
  if (!b) { alTerminar(); return; }
  const pc = b.classList.contains('nav-modo');
  const g = document.createElement('div');
  g.className = 'nv-guia'; g.setAttribute('role', 'status');
  g.innerHTML = `<i class="nv-aro"></i><div class="nv-globo"><b>Aquí cambias el modo</b><span>${pc ? 'Con este interruptor pasas de oscuro a claro.' : 'Toca tus iniciales y elige Oscuro o Claro, cuando quieras.'}</span></div>`;
  document.body.appendChild(g);
  const aro = g.firstElementChild, globo = g.lastElementChild;
  const ubicar = () => {
    const c = b.getBoundingClientRect(), m = 5, an = Math.min(270, innerWidth - 24);
    Object.assign(aro.style, { left: `${c.left - m}px`, top: `${c.top - m}px`, width: `${c.width + m * 2}px`, height: `${c.height + m * 2}px`, borderRadius: pc ? '19px' : '50%' });
    const x = Math.max(12, Math.min(c.left + c.width / 2 - an / 2, innerWidth - an - 12));
    Object.assign(globo.style, { width: `${an}px`, left: `${x}px`, top: pc ? '' : `${c.bottom + 18}px`, bottom: pc ? `${innerHeight - c.top + 18}px` : '' });
    globo.classList.toggle('arriba', pc);
    globo.style.setProperty('--pico', `${c.left + c.width / 2 - x}px`);
  };
  const fin = () => {
    clearTimeout(tm); window.removeEventListener('resize', ubicar); document.removeEventListener('pointerdown', fin, true);
    g.remove(); alTerminar();
  };
  const tm = setTimeout(fin, 9000);
  ubicar();
  window.addEventListener('resize', ubicar);
  document.addEventListener('pointerdown', fin, true);
}

function mostrar(session, puntos) {
  let cerrada = false;
  const cerrar = () => {
    if (cerrada) return;
    cerrada = true; abierta_ = true;
    marcarVista(session.uid); cerrarHoja(ID);
    const fin = () => { abierta_ = false; window.dispatchEvent(new CustomEvent('novedades-cerrada')); };
    if (puntos.some(p => p.modo)) setTimeout(() => senalarModo(fin), 300); else fin();
  };
  const b = botonModo();
  const donde = b?.classList.contains('nav-modo')
    ? `<div class="nv-donde"><span class="nv-sw">${svg(ICO.modo, 15)}Modo claro<i></i></span><span>Para cambiarlo después, está <b>abajo en el menú de la izquierda</b>.</span></div>`
    : `<div class="nv-donde"><span class="nv-ini"></span><span>Para cambiarlo después, <b>toca tus iniciales</b> arriba en la pantalla.</span></div>`;
  const mini = (m, ico, t) => `<button type="button" class="cuenta-mini" data-modo="${m}"><span class="cuenta-tel ${m}"><i></i><i></i><i></i><i></i></span><span class="cuenta-mini-t">${svg(ico, 17)}${t}</span></button>`;
  const sh = abrirHoja(ID, {
    etiqueta: 'Novedades', titulo: 'Lo nuevo en la app', alCerrar: cerrar,
    cuerpo: `<div class="nv-lista">${puntos.map(p => `
      <div class="nv-p"><span class="hj-ic" style="--c:var(--tema-acento)">${svg(ICO[p.ico], 21)}</span><div><b class="tb-t">${p.t}</b><span class="tb-s">${p.s}</span></div></div>
      ${p.modo ? `<div class="cuenta-prev nv-modo">${mini('oscuro', ICO.luna, 'Oscuro')}${mini('claro', ICO.modo, 'Claro')}</div>${donde}` : ''}`).join('')}</div>`,
    pie: '<button type="button" class="hj-btn" data-cerrar>Entendido</button>',
  });
  const ini = sh.querySelector('.nv-ini');
  if (ini) ini.textContent = document.getElementById('btn-cuenta')?.textContent || '';
  const minis = [...sh.querySelectorAll('.nv-modo .cuenta-mini')];
  const pintar = () => minis.forEach(b => { b.classList.toggle('on', b.dataset.modo === modoActual()); b.setAttribute('aria-pressed', b.dataset.modo === modoActual()); });
  minis.forEach(b => { b.onclick = () => { ponerModo(b.dataset.modo); pintar(); }; });
  pintar();
}
