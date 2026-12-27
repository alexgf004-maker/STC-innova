/**
 * js/views/cambios.js
 * Módulo Cambios de Medidor.
 * Exporta: init(container, session)
 *
 * Roles:
 *   admin / asistente → Panel de gestión + todas las parejas
 *   tecnico (CAMBIOS) → Solo su pareja
 */

import { db } from '../firebase.js';
import { leer, suscribir, tecnicosActivos } from '../vivo.js';
import { toast, escapeHtml, guardarConEspera } from '../ui.js';
import { avisoOrdenDuplicada } from './orden_duplicada.js';
import { geocodificar, leerClave, guardarClave } from '../geocodificar.js';
import { etiquetaOrden, textoEspecial, esTelegestionado } from '../especiales.js';
import { xlsxListo } from '../libs.js';
import { metas, cargarMetas } from '../metas.js';
import { abrirEditorMotivos } from '../motivos.js';

// ── Caché ─────────────────────────────────────────
const cache = {
  ordenes:    { data: null, ts: 0, TTL: 2 * 60 * 1000 },
  calendario: { data: null, ts: 0, TTL: 30 * 60 * 1000 },
};

function cacheValid(key) {
  return cache[key].data && (Date.now() - cache[key].ts < cache[key].TTL);
}
function invalidateOrdenes() {
  cache.ordenes.data = null;
  cache.ordenes.ts   = 0;
}

// ── Constantes ────────────────────────────────────
const PAREJAS = ['Pareja 1', 'Pareja 2', 'Pareja 3', 'Pareja 4'];
const PAREJA_COLORS = {
  'Pareja 1': { accent: '#2dd4bf', glass: 'rgba(13,148,136,.12)', border: 'rgba(13,148,136,.25)' },
  'Pareja 2': { accent: '#60a5fa', glass: 'rgba(37,99,235,.12)',  border: 'rgba(37,99,235,.25)'  },
  'Pareja 3': { accent: '#a78bfa', glass: 'rgba(139,92,246,.12)', border: 'rgba(139,92,246,.25)' },
  'Pareja 4': { accent: '#fbbf24', glass: 'rgba(245,158,11,.12)', border: 'rgba(245,158,11,.25)' },
};

const ICO_CM = {
  subir:  '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  bajar:  '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  alerta: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  cal:    '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  check:  '<path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  pin:    '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/>',
  sync:   '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>',
  lock:   '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',
  chev:   '<polyline points="9 18 15 12 9 6"/>',
  buscar: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  dots:   '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  reloj:  '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
};
const svgCm = (d, n = 16, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}" ${extra}>${d}</svg>`;
const esc = v => escapeHtml(v == null ? '' : String(v));
function accionCm(fn, ico, txt, sub, cls = '') {
  return `<button class="us-accion ${cls}" onclick="document.getElementById('sheet-cm-acciones').classList.remove('open');window.__cambios.${fn}()">${svgCm(ico, 18)}<span style="flex:1;text-align:left"><span style="display:block">${txt}</span><span class="us-accion-sub">${sub}</span></span></button>`;
}
function esDeHoy(ts) {
  const f = ts?.toDate ? ts.toDate() : null;
  if (!f) return false;
  const h = new Date(); h.setHours(0, 0, 0, 0);
  return f >= h;
}
function fechaHoyTxt() {
  const t = new Date().toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
// Estado legible de una orden (para las pastillas)
function estadoOrden(o) {
  if (o.estadoCampo === 'aprobada')    return { t: 'Confirmada',  c: 'ok' };
  if (o.estadoCampo === 'hecha')       return { t: role_ === 'tecnico' ? 'Realizada' : 'Por confirmar', c: role_ === 'tecnico' ? 'ok' : 'warn' };
  if (o.estadoCampo === 'visita')      return { t: 'Visita',      c: 'warn' };
  if (o.estadoCampo === 'ya_cambiado') return { t: 'Ya cambiado', c: 'orange' };
  if (o.estadoCampo === 'mal_ubicado') return { t: 'Mal ubicado', c: 'violet' };
  if (isBlocked(o))                    return { t: 'Bloqueada',   c: 'muted' };
  return { t: 'Pendiente', c: 'muted' };
}

let container_, session_, role_, pareja_;
let ordenes = [], calendario = [];
let asignaciones_ = {};   // { 'Pareja 1': ['Juan','Pedro'], ... } — solo parejas con técnicos en campo hoy
let filtroSinActualizar_ = 'todas';
let filtroOrd_ = 'pendientes';   // pestaña Órdenes: qué grupo se ve
let parejaFiltro_ = 'todas';     // pestaña Órdenes (admin): qué pareja
let busqOrd_ = '';               // pestaña Órdenes: texto de búsqueda
let limiteOrd_ = 40;             // cuántas tarjetas se pintan (el resto con "Ver más")
let activeTab = 'panel'; // 'panel' | 'ordenes'
let selectedOrden = null;

// ── Entry point ───────────────────────────────────
export async function init(container, session) {
  container_ = container;
  session_   = session;
  role_      = session.role;
  pareja_    = session.asignacionActual?.destino || null;
  activeTab  = role_ === 'tecnico' ? 'resumen' : 'panel';
  filtroOrd_ = 'pendientes'; parejaFiltro_ = 'todas'; busqOrd_ = ''; limiteOrd_ = 40;

  renderShell();
  // Meta del día: la vigente (la cambia la oficina en Productividad). Ya viene
  // cargada desde app.js; si no, se repinta al llegar.
  const metaAntes = metas().cambios;
  cargarMetas().then(m => { if (container_ === container && m.cambios !== metaAntes && (activeTab === 'resumen' || activeTab === 'panel')) renderTab(); });
  await Promise.all([loadCalendario(), loadOrdenes(), loadAsignaciones()]);

  // Escuchar actualizaciones desde el mapa. Se registra UNA sola vez:
  // antes se sumaba un listener cada vez que se entraba a Cambios y cada
  // confirmación volvía a leer la colección completa varias veces.
  if (!escuchandoMapa_) {
    escuchandoMapa_ = true;
    window.addEventListener('cambios:updated', () => {
      invalidateOrdenes();
      if (!document.getElementById('cambios-content')) return;   // no está en Cambios
      // Dentro de la pestaña Mapa no se repinta (reiniciaría el mapa);
      // se recarga al volver a otra pestaña.
      if (activeTab === 'mapa') { recargarAlSalirMapa_ = true; return; }
      loadOrdenes();
    });
  }
}
let escuchandoMapa_ = false, recargarAlSalirMapa_ = false;

// ── Asignaciones activas (qué técnicos andan en qué pareja hoy) ──
async function loadAsignaciones() {
  if (role_ === 'tecnico') return;   // solo lo necesita el panel de gestión
  try {
    const tecnicos = await tecnicosActivos(db);   // compartido (js/vivo.js)
    const mapa = {};
    tecnicos.forEach(u => {
      const destino = u.asignacionActual?.destino;
      const area    = u.asignacionActual?.area;
      if (!destino || area !== 'CAMBIOS') return;   // solo los que andan en Cambios hoy
      if (!mapa[destino]) mapa[destino] = [];
      mapa[destino].push(u.displayName || '—');
    });
    asignaciones_ = mapa;
    if (activeTab === 'panel') renderPanel();
  } catch (err) {
    console.warn('[cambios] No se pudieron cargar asignaciones:', err);
  }
}

// ── Shell ─────────────────────────────────────────
function renderShell() {
  const isTecnico = role_ === 'tecnico';
  const tabs = isTecnico
    ? [{ id:'resumen', label:'Resumen' }, { id:'ordenes', label:'Órdenes' }]
    : [{ id:'panel',   label:'Panel'   }, { id:'ordenes', label:'Órdenes' }, { id:'mapa', label:'Mapa' }, { id:'gestion', label:'Gestión' }];

  container_.innerHTML = `
    <!-- Tabs -->
    <div class="cambios-tabs">
      ${tabs.map((t, i) => `
        <div class="cambios-tab ${i === 0 ? 'active' : ''}" data-tab="${t.id}">${t.label}</div>
      `).join('')}
      <div class="cambios-tab-indicator"></div>
    </div>

    <!-- Contenido del tab activo -->
    <div id="cambios-content" style="padding-top:12px">
      <div class="loading-placeholder">
        <div class="loading-bar"></div>
        <div class="loading-bar short"></div>
        <div class="loading-bar"></div>
      </div>
    </div>

    <!-- Sheet detalle orden -->
    <div class="sheet-backdrop" id="sheet-orden">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title" id="sheet-orden-title">Orden</div>
        <div class="sheet-body" id="sheet-orden-body"></div>
      </div>
    </div>

    <!-- Sheet nueva orden campo -->
    <div class="sheet-backdrop" id="sheet-campo">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Orden generada en campo</div>
        <div class="sheet-body">
          <div class="form-field">
            <div class="form-label">WO (Work Order) *</div>
            <input class="form-input" id="campo-wo" type="text" placeholder="Ej: 12345678"/>
          </div>
          <div class="form-field">
            <div class="form-label">NC (opcional)</div>
            <input class="form-input" id="campo-nc" type="text" placeholder="Número de cliente"/>
          </div>
          <div class="form-field">
            <div class="form-label">Observación</div>
            <input class="form-input" id="campo-obs" type="text" placeholder="Breve descripción"/>
          </div>
          <div id="campo-error" class="form-error"></div>
          <button class="btn-primary full" id="btn-guardar-campo">
            <span id="btn-campo-label">Registrar orden</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Sheet importar Excel (solo admin/asistente) -->
    ${!isTecnico ? `
    <div class="sheet-backdrop" id="sheet-import">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Subir mapa de órdenes</div>
        <div class="sheet-body">
          <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
            Excel oficial de DELSUR o formato simple con <strong>WO</strong> al inicio. Antes de aplicar te muestro qué entra, qué se actualiza y qué se quita.
          </div>
          <div class="import-dropzone" id="import-dropzone">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="32" height="32" style="color:var(--text-4)">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <p>Toca para seleccionar archivo Excel</p>
            <span>.xlsx · .xlsm · .xls</span>
          </div>
          <input type="file" id="import-file" accept=".xlsx,.xlsm,.xls" style="display:none"/>
          <div id="import-preview" style="display:none">
            <div class="import-info" id="import-info"></div>
            <div id="import-error" class="form-error"></div>
            <button class="btn-primary full" id="btn-confirmar-import">
              <span id="btn-import-label">Reemplazar mapa</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet gestionar lecturas -->
    <div class="sheet-backdrop" id="sheet-lecturas">
      <div class="sheet" style="max-height:90vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Calendario de lecturas</div>
        <div class="sheet-body" style="padding-bottom:8px">
          <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
            Asigna la fecha de lectura a cada MRU. Las órdenes de esa zona se bloquearán ±2 días alrededor de esa fecha.
          </div>
          <div id="lect-grupos" style="max-height:55vh;overflow-y:auto" class="flex-col gap-12">
            <div style="text-align:center;padding:24px;color:var(--text-4);font-size:12px">Cargando…</div>
          </div>
          <div style="padding-top:12px;border-top:1px solid var(--border);margin-top:12px">
            <div id="lect-error" class="form-error" style="margin-bottom:8px"></div>
            <button class="btn-primary full" id="btn-guardar-lecturas">
              <span id="btn-lect-lbl">Guardar cambios</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet importar calendario Excel -->
    <div class="sheet-backdrop" id="sheet-import-lecturas">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Importar calendario (Excel)</div>
        <div class="sheet-body">
          <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
            Sube el Excel con columnas <strong>MRU</strong> y <strong>fechaLectura</strong>. Úsalo la primera vez para registrar todos los MRUs.
          </div>
          <div class="import-dropzone" id="lect-dropzone">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="32" height="32" style="color:var(--text-4)">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
              <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
              <line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
            <p>Toca para seleccionar archivo Excel</p>
            <span>.xlsx · .xlsm · .xls</span>
          </div>
          <input type="file" id="lect-file" accept=".xlsx,.xlsm,.xls" style="display:none"/>
          <div id="lect-preview" style="display:none">
            <div class="import-info" id="lect-info"></div>
            <div id="lect-import-error" class="form-error"></div>
            <button class="btn-primary full" id="btn-confirmar-lecturas">
              <span id="btn-lecturas-label">Guardar calendario</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet nueva orden urgente -->
    <div class="sheet-backdrop" id="sheet-urgente">
      <div class="sheet" style="max-height:90vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title" style="color:#ef4444">Nueva orden urgente</div>
        <div class="sheet-body">
          <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
            Si la WO ya existe en el mapa se marcará como urgente. Si es nueva se creará directamente.
          </div>
          <div class="form-field">
            <div class="form-label">WO <span style="color:#ef4444">*</span></div>
            <input class="form-input" id="urg-wo" type="text" placeholder="802059502" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">NC</div>
            <input class="form-input" id="urg-nc" type="text" placeholder="210769501" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">Cliente</div>
            <input class="form-input" id="urg-cliente" type="text" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">Dirección</div>
            <input class="form-input" id="urg-direccion" type="text" autocomplete="off"/>
          </div>
          <div class="form-field">
            <div class="form-label">Pareja</div>
            <div class="select-row" id="urg-pareja-row">
              <div class="select-chip" data-val="Pareja 1">Pareja 1</div>
              <div class="select-chip" data-val="Pareja 2">Pareja 2</div>
              <div class="select-chip" data-val="Pareja 3">Pareja 3</div>
              <div class="select-chip" data-val="Pareja 4">Pareja 4</div>
            </div>
          </div>
          <div class="form-field">
            <div class="form-label">Coordenadas (opcional)</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              <input class="form-input" id="urg-lat" type="number" step="any" placeholder="Latitud"/>
              <input class="form-input" id="urg-lng" type="number" step="any" placeholder="Longitud"/>
            </div>
          </div>
          <div id="urg-error" class="form-error"></div>
          <button class="btn-primary full" id="btn-confirmar-urgente" style="background:rgba(239,68,68,.2);border:1px solid rgba(239,68,68,.4);color:#f87171">
            <span id="btn-urg-lbl">Crear orden urgente</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Sheet importar urgentes (Excel) -->
    <div class="sheet-backdrop" id="sheet-urgentes-import">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title" style="color:#ef4444">Órdenes urgentes (Excel)</div>
        <div class="sheet-body">
          <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
            Sube un Excel con las WO urgentes (columna <strong>WO</strong> obligatoria; opcionales NC, nombre, dirección, DS, medidor, latitud, longitud). Las WO que ya estén en el mapa se marcarán en rojo; las nuevas se crearán como urgentes.
          </div>
          <div class="import-dropzone" id="urg-import-dropzone">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="32" height="32" style="color:var(--text-4)">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <p>Toca para seleccionar archivo Excel</p>
            <span>.xlsx · .xlsm · .xls</span>
          </div>
          <input type="file" id="urg-import-file" accept=".xlsx,.xlsm,.xls" style="display:none"/>
          <div id="urg-import-preview" style="display:none">
            <div class="import-info" id="urg-import-info"></div>
            <div id="urg-import-error" class="form-error"></div>
            <button class="btn-primary full" id="btn-confirmar-urgentes-import" style="background:rgba(239,68,68,.2);border:1px solid rgba(239,68,68,.4);color:#f87171">
              <span id="btn-urgentes-import-label">Marcar / crear urgentes</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet mal ubicadas -->
    <div class="sheet-backdrop" id="sheet-mal-ubicadas">
      <div class="sheet" style="max-height:90vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title" style="color:#8b5cf6">Órdenes mal ubicadas</div>
        <div class="sheet-body" style="padding-bottom:8px">
          <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
            Reportadas por los técnicos. Investiga la ubicación correcta e ingresa las coordenadas.
          </div>
          <div id="mal-ubicadas-lista" style="max-height:65vh;overflow-y:auto" class="flex-col gap-10"></div>
        </div>
      </div>
    </div>

    <!-- Sheet confirmar realizadas (por día o todas) -->
    ${!isTecnico ? `
    <div class="sheet-backdrop" id="sheet-cm-confirmar">
      <div class="sheet" style="max-height:92vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title" id="cm-conf-title">Por confirmar</div>
        <div class="sheet-body" id="cm-conf-body" style="padding-bottom:16px"></div>
      </div>
    </div>` : ''}

    <!-- Sheet acciones del panel -->
    ${!isTecnico ? `
    <div class="sheet-backdrop" id="sheet-cm-acciones">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Acciones de Cambios</div>
        <div class="sheet-body">
          <div class="flex-col gap-8">
            ${accionCm('openImport', ICO_CM.subir, 'Subir mapa nuevo', 'Reemplaza el mapa; lo ya hecho se conserva')}
            ${accionCm('openImportEspecial', ICO_CM.subir, 'Subir ruta especial', 'Excel de medidores especiales (240V / 120V)')}
            ${accionCm('ubicarSinCoordenadas', ICO_CM.pin, 'Ubicar órdenes sin coordenadas', 'Por dirección, con Google (aproximado)')}
            ${accionCm('openNuevaUrgente', ICO_CM.alerta, 'Nueva orden urgente', 'Una WO a mano', 'danger')}
            ${accionCm('openUrgentesImport', ICO_CM.subir, 'Órdenes urgentes', 'Varias WO desde Excel', 'danger')}
            <div class="cm-acc-sep">Calendario de lecturas</div>
            ${accionCm('openGestionarLecturas', ICO_CM.cal, 'Gestionar calendario', 'Fechas de lectura por MRU')}
            ${accionCm('editarMotivos', ICO_CM.check, 'Motivos de visita', 'La lista que eligen los técnicos')}
            ${accionCm('openImportLecturas', ICO_CM.subir, 'Importar calendario', 'Excel con MRU y fecha')}
            <div class="cm-acc-sep">Reportes</div>
            ${accionCm('descargarHoy', ICO_CM.bajar, 'Reporte de hoy', 'Excel con lo realizado hoy')}
            ${accionCm('descargarMensual', ICO_CM.bajar, 'Reporte del mes', 'Excel con lo realizado este mes')}
            ${accionCm('descargarEspecial', ICO_CM.bajar, 'Ruta especial', 'Su mismo Excel (240V / 120V) con el estado de cada medidor')}
          </div>
        </div>
      </div>
    </div>` : ''}

    <!-- Sheet buscador de órdenes -->
    <div class="sheet-backdrop" id="sheet-buscar">
      <div class="sheet" style="max-height:90vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title">Buscar orden</div>
        <div class="sheet-body" style="padding-bottom:8px">
          <div class="buscar-wrap" style="margin-bottom:12px">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14" style="color:var(--text-4);flex-shrink:0"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input class="buscar-input" id="buscar-orden-input" placeholder="WO, NC o nombre del cliente…" autocomplete="off" spellcheck="false"/>
          </div>
          <div id="buscar-resultados" style="max-height:65vh;overflow-y:auto" class="flex-col gap-6">
            <p style="text-align:center;font-size:12px;color:var(--text-4);padding:20px">Escribe para buscar…</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet ya cambiadas -->
    <div class="sheet-backdrop" id="sheet-ya-cambiadas">
      <div class="sheet" style="max-height:90vh">
        <div class="sheet-handle"></div>
        <div class="sheet-title" style="color:#fb923c">Órdenes ya cambiadas</div>
        <div class="sheet-body" style="padding-bottom:8px">
          <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
            Estas órdenes fueron reportadas por los técnicos como ya cambiadas. Confirma si las hicimos nosotros o reviértelas a pendiente.
          </div>
          <div id="ya-cambiadas-lista" style="max-height:65vh;overflow-y:auto" class="flex-col gap-10">
          </div>
        </div>
      </div>
    </div>` : ''}
  `;

  // Eventos tabs
  activeTab = tabs[0].id;
  document.querySelectorAll('.cambios-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.cambios-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      activeTab = tab.dataset.tab;
      if (recargarAlSalirMapa_ && activeTab !== 'mapa') { recargarAlSalirMapa_ = false; loadOrdenes(); }
      else renderTab();
    });
  });

  // Cerrar sheets
  ['sheet-orden', 'sheet-cm-acciones', 'sheet-cm-confirmar', 'sheet-campo', 'sheet-import', 'sheet-lecturas', 'sheet-import-lecturas', 'sheet-buscar', 'sheet-ya-cambiadas', 'sheet-urgente', 'sheet-urgentes-import', 'sheet-mal-ubicadas'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', e => { if (e.target === el) closeSheet(id); });
  });

  // Buscador de órdenes
  document.getElementById('buscar-orden-input')?.addEventListener('input', onBuscarInput);

  // Orden en campo
  document.getElementById('btn-guardar-campo')?.addEventListener('click', guardarOrdenCampo);

  // Import Excel
  const dropzone = document.getElementById('import-dropzone');
  const fileInput = document.getElementById('import-file');
  dropzone?.addEventListener('click', () => fileInput.click());
  fileInput?.addEventListener('change', handleFileSelect);
  document.getElementById('btn-confirmar-import')?.addEventListener('click', confirmarImport);

  // Import urgentes Excel
  const urgDropzone = document.getElementById('urg-import-dropzone');
  const urgFileInput = document.getElementById('urg-import-file');
  urgDropzone?.addEventListener('click', () => urgFileInput.click());
  urgFileInput?.addEventListener('change', handleUrgentesFileSelect);
  document.getElementById('btn-confirmar-urgentes-import')?.addEventListener('click', confirmarUrgentesImport);

  // Exponer para onclick
  // Gestionar lecturas
  document.getElementById('btn-guardar-lecturas')?.addEventListener('click', guardarLecturas);

  // Importar lecturas Excel
  const lectDropzone = document.getElementById('lect-dropzone');
  const lectInput    = document.getElementById('lect-file');
  if (lectDropzone && lectInput) {
    lectDropzone.addEventListener('click', () => lectInput.click());
    lectInput.addEventListener('change', handleLecturasSelect);
  }
  document.getElementById('btn-confirmar-lecturas')?.addEventListener('click', confirmarLecturas);

  // Urgente — chips de pareja y botón
  document.getElementById('urg-pareja-row')?.addEventListener('click', e => {
    const chip = e.target.closest('.select-chip');
    if (!chip) return;
    document.querySelectorAll('#urg-pareja-row .select-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
  });
  document.getElementById('btn-confirmar-urgente')?.addEventListener('click', confirmarNuevaUrgente);

  window.__cambios = { verOrden, verOrdenDesdeBuscar, marcarHecha, marcarVisita, actualizadaDelsur, aprobar, aprobarYaCambiado, rechazar, revertirYaCambiado, openCampo, openImport, openImportEspecial, ubicarSinCoordenadas, openImportLecturas, openGestionarLecturas, openBuscar, openYaCambiadas, openMalUbicadas, corregirCoordenadas, revertirMalUbicado, openNuevaUrgente, openUrgentesImport, marcarUrgente, eliminarOrden, filtrarSinActualizar, buscarSinActualizar, toggleAcordeon, descargarHoy, descargarMensual, descargarEspecial, toggleMenuAcciones, irAOrdenes, setFiltroOrd, setParejaOrd, verMasOrd, abrirConfirmar, confirmarLote, verDesdeConfirmar, navegarOrden, verOrdenesPareja, confirmarSeleccion, editarMotivos: () => abrirEditorMotivos('CAMBIOS', 'Motivos de visita · Cambios') };
}

// ── Cargar datos ──────────────────────────────────
async function loadCalendario() {
  if (cacheValid('calendario')) return;
  try {
    calendario = await leer('cambios_calendario', () => db.collection('cambios_calendario'));
    cache.calendario.data = calendario;
    cache.calendario.ts   = Date.now();
  } catch (err) {
    console.warn('[cambios] Error cargando calendario:', err);
    calendario = [];
  }
}

// En vivo: lo que marcan los técnicos se ve sin salir ni recargar. Antes el
// panel leía una sola vez (y a veces la copia vieja del teléfono): había que
// recargar varias veces para ver las barras al día.
let offOrdenes_ = null, claveOrdenes_ = null, repintarTm_ = null;

export function cleanup() {
  if (offOrdenes_) { try { offOrdenes_(); } catch {} offOrdenes_ = null; claveOrdenes_ = null; }
  clearTimeout(repintarTm_);
  posTec_ = null;   // al volver a Órdenes se toma la posición de nuevo
}

// Repinta la pestaña sin cerrar las parejas que estaban desplegadas
function repintarEnVivo() {
  if (!document.getElementById('cambios-content')) return;   // ya no está en Cambios
  if (activeTab === 'mapa') { recargarAlSalirMapa_ = true; return; }
  if (document.querySelector('.sheet-backdrop.open')) { clearTimeout(repintarTm_); repintarTm_ = setTimeout(repintarEnVivo, 2000); return; }
  const abiertos = [...document.querySelectorAll('#cambios-content [id^="body-"]')].filter(b => b.style.display !== 'none').map(b => b.id);
  renderTab();
  abiertos.forEach(id => {
    const b = document.getElementById(id);
    if (b && b.style.display === 'none') toggleAcordeon(id.slice(5).replace('-', ' '));
  });
}

async function loadOrdenes() {
  try {
    // Mismo listener que el mapa y el inicio (js/vivo.js): si ya está
    // abierto no cuesta lecturas; si no, lo abre y queda vivo un rato.
    // leer() espera la respuesta del servidor, no la copia del teléfono.
    const tec = role_ === 'tecnico' && pareja_;
    const clave = tec ? `cambios_ordenes|${pareja_}` : 'cambios_ordenes|*';
    const consulta = () => tec ? db.collection('cambios_ordenes').where('pareja', '==', pareja_) : db.collection('cambios_ordenes');
    ordenes = await leer(clave, consulta);
    cache.ordenes.data = ordenes;
    cache.ordenes.ts   = Date.now();
    renderTab();
    if (claveOrdenes_ !== clave) {
      if (offOrdenes_) { try { offOrdenes_(); } catch {} }
      claveOrdenes_ = clave;
      let primera = true;   // la primera llamada repite lo que ya se pintó
      offOrdenes_ = suscribir(clave, consulta, (lista, _cambios, err) => {
        if (err || !lista) return;
        if (primera) { primera = false; return; }
        ordenes = lista;
        cache.ordenes.data = lista;
        cache.ordenes.ts   = Date.now();
        clearTimeout(repintarTm_);
        repintarTm_ = setTimeout(repintarEnVivo, 700);
      });
    }
  } catch (err) {
    console.error('[cambios] Error cargando órdenes:', err);
    document.getElementById('cambios-content').innerHTML = `
      <div class="dev-module">
        <div class="dev-title">Error al cargar órdenes</div>
        <p>${err.message || 'Verifica tu conexión e intenta de nuevo.'}</p>
      </div>
    `;
  }
}

// ── Bloqueo por lectura ───────────────────────────
function isBlocked(orden) {
  if (!orden.unidadLectura || !calendario.length) return false;
  const hoy = new Date();
  // Normalizar hoy a medianoche local
  hoy.setHours(0, 0, 0, 0);
  return calendario.some(cal => {
    if (!orden.unidadLectura.startsWith(cal.mru)) return false;
    let fecha;
    if (cal.fechaLectura?.toDate) {
      fecha = cal.fechaLectura.toDate();
    } else if (typeof cal.fechaLectura === 'string') {
      // "2026-05-21" — parsear como fecha local, no UTC
      const [y, m, d] = cal.fechaLectura.split('-').map(Number);
      fecha = new Date(y, m - 1, d);
    } else {
      fecha = new Date(cal.fechaLectura);
    }
    fecha.setHours(0, 0, 0, 0);
    const diffDias = Math.abs((fecha - hoy) / (1000 * 60 * 60 * 24));
    return diffDias <= 2;
  });
}

// ── Priorizar órdenes ─────────────────────────────
function priorizarOrdenes(lista) {
  const sinActualizar = lista.filter(o => (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') && !o.actualizadaDelsur);
  const hechas        = lista.filter(o => (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') && o.actualizadaDelsur);
  const visitas       = lista.filter(o => o.estadoCampo === 'visita');
  const pendientes    = lista.filter(o => !o.estadoCampo && !isBlocked(o));
  const bloqueadas    = lista.filter(o => !o.estadoCampo && isBlocked(o));
  return { sinActualizar, hechas, visitas, pendientes, bloqueadas };
}

// ── Render tab activo ─────────────────────────────
function renderTab() {
  if      (activeTab === 'panel')   renderPanel();
  else if (activeTab === 'gestion') renderGestion();
  else if (activeTab === 'mapa')    renderMapaTab();
  else if (activeTab === 'resumen') renderResumenTecnico();
  else                              renderOrdenes();
}

// ── Resumen técnico (Cambios) ─────────────────────
function renderResumenTecnico() {
  const content = document.getElementById('cambios-content');
  if (!content) return;

  // Si las órdenes aún no cargaron, mostrar loading y esperar
  if (!ordenes || !ordenes.length) {
    content.innerHTML = `<div class="loading-placeholder"><div class="loading-bar"></div><div class="loading-bar short"></div></div>`;
    loadOrdenes();
    return;
  }
  const miLista       = ordenes.filter(o => o.pareja === pareja_);
  const hechasHoy     = miLista.filter(o => (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') && esDeHoy(o.fechaHecha));
  const visitasHoy    = miLista.filter(o => o.estadoCampo === 'visita' && esDeHoy(o.fechaVisita));
  const pendientes    = miLista.filter(o => !o.estadoCampo && !isBlocked(o));
  const urgentes      = pendientes.filter(o => o.urgente);
  const bloqueadas    = miLista.filter(o => !o.estadoCampo && isBlocked(o));
  const META_DIARIA   = metas().cambios;   // js/metas.js (Productividad)
  const pct           = Math.min(100, Math.round((hechasHoy.length / META_DIARIA) * 100));
  const hoyLista = [...hechasHoy, ...visitasHoy].sort((a, b) =>
    ((b.fechaHecha || b.fechaVisita)?.seconds || 0) - ((a.fechaHecha || a.fechaVisita)?.seconds || 0));

  content.innerHTML = `
    <div class="anim-up">
      <div class="ds-pcard cm" style="margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div class="ds-pcard-lbl">Meta del día</div>
          <div class="ds-pcard-badge">${esc(pareja_ || 'Cambios')}</div>
        </div>
        <div style="font-size:38px;font-weight:500;letter-spacing:-.02em;line-height:1;color:#fff;margin-top:6px">${hechasHoy.length}<span style="font-size:18px;color:rgba(255,255,255,.7)"> / ${META_DIARIA}</span></div>
        <div class="ds-bar on-grad" style="margin-top:14px"><i style="width:${pct}%;background:#fff"></i></div>
        <div style="font-size:12px;color:rgba(255,255,255,.8);margin-top:9px">${hechasHoy.length >= META_DIARIA ? 'Meta alcanzada' : `Faltan ${META_DIARIA - hechasHoy.length} para la meta`} · ${fechaHoyTxt()}</div>
      </div>

      <div class="ds-mini" style="margin-bottom:16px">
        <div class="ds-m"><div class="ds-num-md" style="color:#22c55e">${hechasHoy.length}</div><div class="ds-lbl-sm" style="margin-top:6px">Hechas hoy</div></div>
        <div class="ds-m"><div class="ds-num-md" style="color:#fbbf24">${visitasHoy.length}</div><div class="ds-lbl-sm" style="margin-top:6px">Visitas hoy</div></div>
        <div class="ds-m" style="cursor:pointer" onclick="window.__cambios.irAOrdenes('pendientes')"><div class="ds-num-md">${pendientes.length}</div><div class="ds-lbl-sm" style="margin-top:6px">Pendientes</div></div>
      </div>

      ${urgentes.length || bloqueadas.length ? `
      <div class="cm-lista" style="margin-bottom:20px">
        ${urgentes.length ? filaAtencion('crit', ICO_CM.alerta, `${urgentes.length} urgente${urgentes.length > 1 ? 's' : ''} pendiente${urgentes.length > 1 ? 's' : ''}`, 'Hazlas primero', "window.__cambios.irAOrdenes('pendientes')") : ''}
        ${bloqueadas.length ? filaAtencion('muted', ICO_CM.lock, `${bloqueadas.length} bloqueada${bloqueadas.length > 1 ? 's' : ''} por lectura`, 'No se pueden trabajar estos días', "window.__cambios.irAOrdenes('bloqueadas')") : ''}
      </div>` : ''}

      <div class="ds-sec">Hoy</div>
      ${hoyLista.length ? `
      <div class="flex-col gap-8">
        ${hoyLista.map(o => tarjetaOrden(o, { compacta: true })).join('')}
      </div>` : `
      <div class="ds-card" style="text-align:center;padding:22px 16px;color:var(--text-3);font-size:13px">
        Aún no hay cambios ni visitas hoy.
      </div>`}

      ${!miLista.length ? `
      <div class="dev-module" style="margin-top:16px">
        <div class="dev-title">Sin órdenes asignadas</div>
        <p>No tienes órdenes para ${esc(pareja_ || 'hoy')}.</p>
      </div>` : ''}
    </div>
  `;
}

// Fila de la lista "Para revisar" / avisos
function filaAtencion(cls, ico, titulo, sub, onclick) {
  return `
    <div class="cm-fila" onclick="${onclick}">
      <div class="cm-fila-ic ${cls}">${svgCm(ico, 17)}</div>
      <div style="flex:1;min-width:0">
        <div class="cm-fila-t">${titulo}</div>
        <div class="cm-fila-s">${sub}</div>
      </div>
      ${svgCm(ICO_CM.chev, 16, 'style="color:var(--text-3);flex-shrink:0"')}
    </div>`;
}

// ── Mapa dentro de Cambios ────────────────────────
async function renderMapaTab() {
  const content = document.getElementById('cambios-content');
  if (!content) return;
  content.innerHTML = '<div style="height:calc(100vh - 180px);min-height:300px;" id="cambios-mapa-container"></div>';

  // Importar y renderizar módulo mapa
  try {
    const mapaModule = await import('./mapa.js');
    mapaModule.init(document.getElementById('cambios-mapa-container'), session_);
  } catch (err) {
    console.error('[cambios] Error cargando mapa:', err);
    content.innerHTML = `<div class="dev-module" style="margin-top:16px">
      <div class="dev-title">Error al cargar mapa</div>
      <p>${err.message}</p>
    </div>`;
  }
}

// ── PANEL (admin/asistente) ───────────────────────
function renderPanel() {
  const content = document.getElementById('cambios-content');
  if (!content) return;

  const porConfirmar  = ordenes.filter(o => o.estadoCampo === 'hecha');
  const visitas       = ordenes.filter(o => o.estadoCampo === 'visita');
  const aprobadas     = ordenes.filter(o => o.estadoCampo === 'aprobada');
  const pendientes    = ordenes.filter(o => !o.estadoCampo);
  const yaCambiadas   = ordenes.filter(o => o.estadoCampo === 'ya_cambiado');
  const malUbicadas   = ordenes.filter(o => o.estadoCampo === 'mal_ubicado');
  const bloqueadas    = ordenes.filter(o => !o.estadoCampo && isBlocked(o));
  const total         = ordenes.length;
  const pct           = total ? Math.round((aprobadas.length / total) * 100) : 0;
  const seg = n => total ? (n / total * 100).toFixed(2) : 0;

  // Hechas hoy por pareja en campo
  const enCampo = Object.keys(asignaciones_).sort();
  const hechasHoyDe = p => ordenes.filter(o => o.pareja === p && (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') && esDeHoy(o.fechaHecha)).length;
  const totalHoy = enCampo.reduce((a, p) => a + hechasHoyDe(p), 0);
  const metaHoy  = enCampo.length * metas().cambios;

  const revisar = [
    porConfirmar.length  ? filaAtencion('warn',   ICO_CM.check,  `${porConfirmar.length} por confirmar`, 'Confirmar por día o todas', 'window.__cambios.abrirConfirmar()') : '',
    yaCambiadas.length   ? filaAtencion('orange', ICO_CM.alerta, `${yaCambiadas.length} reportada${yaCambiadas.length > 1 ? 's' : ''} como ya cambiada${yaCambiadas.length > 1 ? 's' : ''}`, '¿Las hicimos nosotros o se revierten?', 'window.__cambios.openYaCambiadas()') : '',
    malUbicadas.length   ? filaAtencion('violet', ICO_CM.pin,    `${malUbicadas.length} mal ubicada${malUbicadas.length > 1 ? 's' : ''}`, 'Corregir coordenadas', 'window.__cambios.openMalUbicadas()') : '',
    bloqueadas.length    ? filaAtencion('muted',  ICO_CM.lock,   `${bloqueadas.length} bloqueada${bloqueadas.length > 1 ? 's' : ''} por lectura`, 'No se pueden trabajar estos días', "window.__cambios.irAOrdenes('bloqueadas')") : '',
  ].join('');

  content.innerHTML = `
    <div class="anim-up">
      <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:16px">
        <div style="flex:1;min-width:0">
          <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Cambios</div>
          <div style="font-size:12px;color:var(--text-3);margin-top:4px">Cambio de medidores · ${total} órdenes</div>
        </div>
        <button class="cm-ico-btn" onclick="window.__cambios.openBuscar()" title="Buscar orden">${svgCm(ICO_CM.buscar, 17)}</button>
        <button class="cm-ico-btn" onclick="window.__cambios.toggleMenuAcciones()" title="Acciones">${svgCm(ICO_CM.dots, 18)}</button>
      </div>

      <!-- Panel C (rediseño): 4 números + una tarjeta por pareja en campo -->
      <div class="pa-kpis">
        <div class="pa-kpi"><small>Hechas hoy</small><b>${totalHoy}${metaHoy ? `<span> / ${metaHoy}</span>` : ''}</b><div class="pa-kpi-bar"><i style="width:${metaHoy ? Math.min(100, Math.round(totalHoy / metaHoy * 100)) : 0}%"></i></div></div>
        <div class="pa-kpi ${porConfirmar.length ? 'warn' : ''}" onclick="window.__cambios.abrirConfirmar()"><small>Por confirmar</small><b>${porConfirmar.length}</b><span class="pa-kpi-s">${porConfirmar.length ? 'Toca para confirmar' : 'Al día'}</span></div>
        <div class="pa-kpi" onclick="window.__cambios.irAOrdenes('pendientes')"><small>Pendientes</small><b>${pendientes.length - bloqueadas.length}</b><span class="pa-kpi-s">${bloqueadas.length ? `${bloqueadas.length} bloqueadas por lectura` : 'Sin bloqueos'}</span></div>
        <div class="pa-kpi" onclick="window.__cambios.irAOrdenes('visitas')"><small>Visitas</small><b>${visitas.length}</b><span class="pa-kpi-s">Para volver a pasar</span></div>
      </div>

      <div class="ds-sec" style="display:flex;align-items:center">Parejas en campo
        <span style="margin-left:auto;font-size:11px;font-weight:600;color:var(--text-3);text-transform:none;letter-spacing:0">Meta ${metas().cambios} por pareja</span>
      </div>
      ${enCampo.length ? `<div class="pa-parejas">
        ${enCampo.map(p => {
          const n = hechasHoyDe(p), meta = metas().cambios || 0;
          const pc = meta ? Math.min(100, Math.round(n / meta * 100)) : 0;
          const suyas = ordenes.filter(o => o.pareja === p);
          const porConf = suyas.filter(o => o.estadoCampo === 'hecha').length;
          const pend = suyas.filter(o => !o.estadoCampo && !isBlocked(o)).length;
          const ult = suyas.filter(o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada')
            .sort((a, b) => (b.fechaHecha?.seconds || 0) - (a.fechaHecha?.seconds || 0)).slice(0, 3);
          const hora = ts => ts?.toDate ? ts.toDate().toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' }) : '';
          return `
          <div class="pa-par">
            <div class="pa-par-cab">
              <div class="pa-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="md-trk" cx="50" cy="50" r="42" pathLength="100"/><circle class="md-prg" cx="50" cy="50" r="42" pathLength="100" style="--p:${pc}"/></svg><b>${n}<small>/${meta}</small></b></div>
              <div style="min-width:0;flex:1">
                <div class="pa-par-t">${esc(p)}</div>
                <div class="pa-par-s">${esc((asignaciones_[p] || []).join(' · ') || 'Sin técnicos')}</div>
                <div class="pa-par-pills">${porConf ? `<span class="cm-pill warn">${porConf} por confirmar</span>` : ''}<span class="cm-pill muted">${pend} pendientes</span></div>
              </div>
            </div>
            <div class="pa-ult">
              ${ult.length ? ult.map(o => `<div onclick="window.__cambios.verOrden('${o.id}')"><span>${esc(etiquetaOrden(o))}</span><span class="pa-ult-c">${esc(o.cliente || '')}</span><span class="pa-ult-h">${hora(o.fechaHecha)}</span></div>`).join('') : '<div class="pa-ult-vacio">Sin órdenes realizadas todavía</div>'}
            </div>
            <div class="pa-par-acc">
              ${porConf ? `<button class="cm-btn marca" onclick="window.__cambios.abrirConfirmar('${esc(p)}')">Confirmar ${porConf}</button>` : ''}
              <button class="cm-btn" onclick="window.__cambios.verOrdenesPareja('${esc(p)}')">Ver órdenes</button>
            </div>
          </div>`;
        }).join('')}
      </div>` : `<div class="ds-card" style="margin-bottom:22px;font-size:13px;color:var(--text-3)">No hay parejas asignadas a Cambios hoy. <span style="color:var(--tema-acento);font-weight:600;cursor:pointer" onclick="window.__router?.navigateTo('usuarios')">Asignar técnicos</span></div>`}

      <div class="ds-sec">Para revisar</div>
      <div class="cm-lista" style="margin-bottom:22px">
        ${revisar || `<div class="cm-fila" style="cursor:default"><div class="cm-fila-ic ok">${svgCm(ICO_CM.check, 17)}</div><div style="flex:1"><div class="cm-fila-t">Todo al día</div><div class="cm-fila-s">Nada pendiente de revisar</div></div></div>`}
      </div>

      <div class="ds-sec">Avance general</div>
      <div class="ds-card" style="margin-bottom:22px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px">
          <div class="ds-num-md">${aprobadas.length}<span style="font-size:14px;font-weight:500;color:var(--text-3)"> / ${total} confirmadas</span></div>
          <div style="font-size:15px;font-weight:600;color:var(--cm-light)">${pct}%</div>
        </div>
        <div class="cm-seg">
          <i style="width:${seg(aprobadas.length)}%;background:#22c55e"></i>
          <i style="width:${seg(porConfirmar.length)}%;background:#fbbf24"></i>
          <i style="width:${seg(visitas.length)}%;background:#94a3b8"></i>
        </div>
        <div class="cm-leyenda">
          <span><b style="background:#22c55e"></b>${aprobadas.length} confirmadas</span>
          <span><b style="background:#fbbf24"></b>${porConfirmar.length} por confirmar</span>
          <span><b style="background:#94a3b8"></b>${visitas.length} visitas</span>
          <span><b style="background:rgba(255,255,255,.15)"></b>${pendientes.length} pendientes</span>
        </div>
      </div>

      <div class="ds-sec">Órdenes por pareja</div>
      <div class="flex-col gap-8" id="acordeon-parejas">
        ${PAREJAS.map(p => renderAcordeonPareja(p)).join('')}
      </div>
    </div>
  `;

  // Inicializar búsquedas
  PAREJAS.forEach(p => {
    const inputId = `buscar-${p.replace(' ','-')}`;
    document.getElementById(inputId)?.addEventListener('input', e => {
      filtrarOrdenesPareja(p, e.target.value.trim());
    });
  });
}

// ── Confirmar realizadas: por día o todas ────────
let confPareja_ = null, confGrupos_ = [];

function abrirConfirmar(pareja = null) {
  confPareja_ = pareja || null;
  renderConfirmar();
  openSheet('sheet-cm-confirmar');
}

function renderConfirmar() {
  const body = document.getElementById('cm-conf-body');
  if (!body) return;
  const lista = ordenes
    .filter(o => o.estadoCampo === 'hecha' && (!confPareja_ || o.pareja === confPareja_))
    .sort((a, b) => (b.fechaHecha?.seconds || 0) - (a.fechaHecha?.seconds || 0));
  confGrupos_ = agruparPorFecha(lista);
  document.getElementById('cm-conf-title').textContent = 'Por confirmar' + (confPareja_ ? ' · ' + confPareja_ : '');
  const visitas = confPareja_ ? ordenes.filter(o => o.pareja === confPareja_ && o.estadoCampo === 'visita') : [];

  body.innerHTML = `
    ${lista.length ? `
    <div style="font-size:12.5px;color:var(--text-3);margin-bottom:12px">${lista.length} realizada${lista.length > 1 ? 's' : ''} esperando confirmación${confPareja_ ? '' : ' en todas las parejas'}.</div>
    <button class="btn-action marca" style="margin-bottom:16px" onclick="window.__cambios.confirmarLote(-1)">
      ${svgCm(ICO_CM.check, 16)} Confirmar todas (${lista.length})
    </button>
    <div class="flex-col" style="gap:16px">
      ${confGrupos_.map(({ fecha, ordenes: grupo }, i) => `
        <div>
          <div class="cm-dia">
            <div style="flex:1;min-width:0">
              <div class="cm-dia-t">${fecha}</div>
              <div class="cm-dia-s">${grupo.length} ${grupo.length > 1 ? 'órdenes' : 'orden'}</div>
            </div>
            <button class="cm-btn ok" onclick="window.__cambios.confirmarLote(${i})">${svgCm(ICO_CM.check, 14)} Confirmar día</button>
          </div>
          <div class="flex-col gap-6">
            ${grupo.map(o => {
              const c = PAREJA_COLORS[o.pareja] || PAREJA_COLORS['Pareja 1'];
              return `
              <div class="cm-verif">
                <div style="flex:1;min-width:0;cursor:pointer" onclick="window.__cambios.verDesdeConfirmar('${o.id}')">
                  <div style="display:flex;align-items:center;gap:6px">
                    <span class="cm-wo">${esc(etiquetaOrden(o))}</span>
                    ${o.especial ? `<span class="cm-pill esp">${esc(textoEspecial(o))}</span>` : ''}${esTelegestionado(o) ? '<span class="cm-pill tele">Telegestionado</span>' : ''}
                    ${!confPareja_ && o.pareja ? `<span class="cm-pareja" style="color:${c.accent};border-color:${c.border};background:${c.glass}">${esc(o.pareja.replace('Pareja ', 'P'))}</span>` : ''}
                  </div>
                  <div class="cm-cli">${esc(o.cliente || '—')}</div>
                  <div class="cm-meta">${esc(o.hechaPor || '—')}</div>
                </div>
                <button class="cm-btn ok" onclick="window.__cambios.aprobar('${o.id}')">${svgCm(ICO_CM.check, 14)}</button>
              </div>`;
            }).join('')}
          </div>
        </div>`).join('')}
    </div>` : `
    <div style="text-align:center;padding:26px 10px">
      <div class="hm-ic cm" style="margin:0 auto 12px">${svgCm(ICO_CM.check, 20)}</div>
      <div style="font-size:15px;font-weight:600">Nada por confirmar</div>
      <div style="font-size:12.5px;color:var(--text-3);margin-top:4px">${confPareja_ ? 'Esta pareja está al día.' : 'Todas las realizadas ya están confirmadas.'}</div>
    </div>`}

    ${visitas.length ? `
    <div class="fecha-grupo-label" style="margin-top:18px">Visitas registradas (${visitas.length})</div>
    <div class="flex-col gap-6">${visitas.map(o => renderOrdenVisitaPanel(o)).join('')}</div>` : ''}
  `;
}

function verDesdeConfirmar(id) {
  closeSheet('sheet-cm-confirmar');
  setTimeout(() => verOrden(id), 150);
}

// Confirma un día (índice del grupo) o todas (-1) de la hoja abierta
// ── Gestión (rediseño B "Confirmar primero") ─────
// Las realizadas por día con casillas (todas marcadas) y un botón para
// confirmar las elegidas; al lado, las demás herramientas del área.
function renderGestion() {
  const content = document.getElementById('cambios-content');
  if (!content) return;
  const lista = ordenes.filter(o => o.estadoCampo === 'hecha')
    .sort((a, b) => (b.fechaHecha?.seconds || 0) - (a.fechaHecha?.seconds || 0));
  const grupos = agruparPorFecha(lista);
  const yaCambiadas = ordenes.filter(o => o.estadoCampo === 'ya_cambiado').length;
  const malUbicadas = ordenes.filter(o => o.estadoCampo === 'mal_ubicado').length;
  const sinCoord = ordenes.filter(o => !o.estadoCampo && !(parseFloat(o.latitud) > 12 && parseFloat(o.longitud) < -87)).length;
  const urgentes = ordenes.filter(o => o.urgente && !o.estadoCampo).length;
  const hora = ts => ts?.toDate ? ts.toDate().toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' }) : '';
  const herr = (fn, ico, t, d, cls = '') => `<button class="ge-herr ${cls}" onclick="window.__cambios.${fn}()"><span class="ge-herr-ic">${svgCm(ico, 18)}</span><span><b>${t}</b><small>${d}</small></span></button>`;
  content.innerHTML = `
    <div class="anim-up">
      <div style="margin-bottom:16px">
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Gestión</div>
        <div style="font-size:12px;color:var(--text-3);margin-top:4px">Primero confirma lo realizado; las herramientas están al lado</div>
      </div>
      <div class="ge-grid">
        <div class="ge-conf ds-card">
          <div class="ge-conf-cab">
            <div><b>Por confirmar</b><small>${lista.length ? `${lista.length} realizada${lista.length > 1 ? 's' : ''} de ${grupos.length} día${grupos.length > 1 ? 's' : ''}` : 'Nada esperando confirmación'}</small></div>
            ${lista.length ? `<button class="cm-btn marca" id="ge-btn-conf" onclick="window.__cambios.confirmarSeleccion()">${svgCm(ICO_CM.check, 15)} Confirmar <span id="ge-n">${lista.length}</span></button>` : ''}
          </div>
          ${lista.length ? grupos.map(({ fecha, ordenes: g }, i) => `
            <div class="ge-dia">
              <label class="ge-dia-cab"><input type="checkbox" class="ge-chk-dia" data-g="${i}" checked><span>${esc(fecha)}</span><small>${g.length}</small></label>
              ${g.map(o => `
                <label class="ge-fila">
                  <input type="checkbox" class="ge-chk" data-g="${i}" value="${esc(o.id)}" checked>
                  <span class="ge-fila-tx" onclick="event.preventDefault();window.__cambios.verOrden('${o.id}')"><b>${esc(etiquetaOrden(o))}</b><small>${esc(o.cliente || '')}</small></span>
                  <span class="cm-pill muted">${esc((o.pareja || '').replace('Pareja ', 'P'))}</span>
                  <span class="ge-h">${hora(o.fechaHecha)}</span>
                </label>`).join('')}
            </div>`).join('') : `<div class="ge-vacio">${svgCm(ICO_CM.check, 28)}<b>¡Todo confirmado!</b><span>Cuando las parejas marquen realizadas aparecen aquí.</span></div>`}
        </div>
        <div class="ge-col">
          ${yaCambiadas || malUbicadas || urgentes ? `<div class="ge-sec">Atender</div>
          ${urgentes ? herr("irAOrdenes", ICO_CM.alerta, `${urgentes} urgente${urgentes > 1 ? 's' : ''} pendiente${urgentes > 1 ? 's' : ''}`, 'Van primero en la ruta', 'crit') : ''}
          ${yaCambiadas ? herr('openYaCambiadas', ICO_CM.alerta, `${yaCambiadas} ya cambiada${yaCambiadas > 1 ? 's' : ''}`, '¿Las hicimos nosotros o se revierten?', 'warn') : ''}
          ${malUbicadas ? herr('openMalUbicadas', ICO_CM.pin, `${malUbicadas} mal ubicada${malUbicadas > 1 ? 's' : ''}`, 'Corregir coordenadas', 'warn') : ''}` : ''}
          <div class="ge-sec">Herramientas</div>
          ${herr('openImport', ICO_CM.subir, 'Importar mapa', 'Reemplaza el mapa; lo hecho se conserva')}
          ${herr('openImportEspecial', ICO_CM.subir, 'Ruta especial', 'Medidores 240V / 120V')}
          ${herr('ubicarSinCoordenadas', ICO_CM.pin, 'Sin coordenadas', sinCoord ? `${sinCoord} no salen en el mapa` : 'Todas ubicadas')}
          ${herr('openGestionarLecturas', ICO_CM.cal, 'Calendario de lectura', 'Fechas por MRU')}
          ${herr('openImportLecturas', ICO_CM.subir, 'Importar calendario', 'Excel con MRU y fecha')}
          ${herr('openNuevaUrgente', ICO_CM.alerta, 'Crear urgente', 'Una WO a mano')}
          ${herr('openUrgentesImport', ICO_CM.subir, 'Urgentes desde Excel', 'Varias WO a la vez')}
          ${herr('editarMotivos', ICO_CM.check, 'Motivos de visita', 'La lista que eligen los técnicos')}
          <div class="ge-sec">Excel</div>
          ${herr('descargarHoy', ICO_CM.bajar, 'Reporte de hoy', 'Lo realizado hoy')}
          ${herr('descargarMensual', ICO_CM.bajar, 'Reporte del mes', 'Lo realizado este mes')}
          ${herr('descargarEspecial', ICO_CM.bajar, 'Ruta especial', 'Con el estado de cada medidor')}
        </div>
      </div>
    </div>`;
  const cuerpo = content.querySelector('.ge-conf');
  const contar = () => {
    const n = cuerpo.querySelectorAll('.ge-chk:checked').length;
    const el = document.getElementById('ge-n'); if (el) el.textContent = n;
    const b = document.getElementById('ge-btn-conf'); if (b) b.disabled = !n;
    cuerpo.querySelectorAll('.ge-chk-dia').forEach(d => {
      const hijos = [...cuerpo.querySelectorAll(`.ge-chk[data-g="${d.dataset.g}"]`)];
      const m = hijos.filter(h => h.checked).length;
      d.checked = m === hijos.length; d.indeterminate = m > 0 && m < hijos.length;
    });
  };
  cuerpo.addEventListener('change', e => {
    if (e.target.classList.contains('ge-chk-dia')) cuerpo.querySelectorAll(`.ge-chk[data-g="${e.target.dataset.g}"]`).forEach(h => { h.checked = e.target.checked; });
    contar();
  });
}

async function confirmarSeleccion() {
  const ids = new Set([...document.querySelectorAll('.ge-chk:checked')].map(c => c.value));
  const lista = ordenes.filter(o => ids.has(o.id) && o.estadoCampo === 'hecha');
  if (!lista.length) return;
  if (!confirm(`¿Confirmar ${lista.length} orden${lista.length > 1 ? 'es' : ''}?`)) return;
  await aprobarLista(lista);
}

async function aprobarLista(lista) {
  const now = firebase.firestore.Timestamp.now();
  const datos = { estadoCampo: 'aprobada', aprobadoPor: session_.displayName, fechaAprobacion: now };
  try {
    for (let k = 0; k < lista.length; k += 400) {
      const batch = db.batch();
      lista.slice(k, k + 400).forEach(o => batch.update(db.collection('cambios_ordenes').doc(o.id), datos));
      await batch.commit();
    }
    const ids = new Set(lista.map(o => o.id));
    ordenes = ordenes.map(o => ids.has(o.id) ? { ...o, ...datos } : o);
    cache.ordenes.data = ordenes; cache.ordenes.ts = Date.now();
    toast(`${lista.length} orden${lista.length > 1 ? 'es' : ''} confirmada${lista.length > 1 ? 's' : ''}`, 'ok');
    renderConfirmar();
    renderTab();
  } catch (err) {
    console.error('[cambios] Error confirmando en lote:', err);
    toast('Error al confirmar: ' + err.message, 'error');
  }
}

async function confirmarLote(i) {
  const lista = i === -1 ? confGrupos_.flatMap(g => g.ordenes) : (confGrupos_[i]?.ordenes || []);
  if (!lista.length) return;
  const que = i === -1 ? `todas (${lista.length})` : `${lista.length} del día ${confGrupos_[i].fecha.replace(/^(Hoy|Ayer) · /, '').toLowerCase()}`;
  if (!confirm(`¿Confirmar ${que}${confPareja_ ? ' de ' + confPareja_ : ''}?`)) return;
  const now = firebase.firestore.Timestamp.now();
  const datos = { estadoCampo: 'aprobada', aprobadoPor: session_.displayName, fechaAprobacion: now };
  try {
    for (let k = 0; k < lista.length; k += 400) {
      const batch = db.batch();
      lista.slice(k, k + 400).forEach(o => batch.update(db.collection('cambios_ordenes').doc(o.id), datos));
      await batch.commit();
    }
    const ids = new Set(lista.map(o => o.id));
    ordenes = ordenes.map(o => ids.has(o.id) ? { ...o, ...datos } : o);
    cache.ordenes.data = ordenes; cache.ordenes.ts = Date.now();
    toast(`${lista.length} orden${lista.length > 1 ? 'es' : ''} confirmada${lista.length > 1 ? 's' : ''}`, 'ok');
    renderConfirmar();
    renderTab();
  } catch (err) {
    console.error('[cambios] Error confirmando en lote:', err);
    toast('Error al confirmar: ' + err.message, 'error');
  }
}

function renderAcordeonPareja(pareja) {
  const c         = PAREJA_COLORS[pareja] || PAREJA_COLORS['Pareja 1'];
  const lista     = ordenes.filter(o => o.pareja === pareja);
  const hechas    = lista.filter(o => o.estadoCampo === 'hecha');
  const visitas   = lista.filter(o => o.estadoCampo === 'visita');
  const aprobadas = lista.filter(o => o.estadoCampo === 'aprobada');
  const pend      = lista.filter(o => !o.estadoCampo).length;
  const total     = lista.length;
  const key       = pareja.replace(' ','-');
  const inputId   = `buscar-${key}`;
  const listaId   = `lista-${key}`;
  if (!total) return '';
  const pct = Math.round((aprobadas.length / total) * 100);
  const enCampo = asignaciones_[pareja];

  return `
    <div class="cm-par">
      <div class="cm-par-head" onclick="window.__cambios.toggleAcordeon('${pareja}')">
        <span class="cm-par-dot" style="background:${c.accent}"></span>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:8px">
            <span class="cm-par-t">${esc(pareja)}</span>
            ${enCampo ? '<span class="cm-pill ok" style="margin:0">En campo</span>' : ''}
          </div>
          <div class="cm-par-s">${aprobadas.length}/${total} confirmadas · ${pend} pendientes${visitas.length ? ` · ${visitas.length} visitas` : ''}</div>
          ${hechas.length ? `<span class="cm-pill warn" style="margin-top:6px">${hechas.length} por confirmar</span>` : ''}
        </div>
        <span class="cm-par-pct">${pct}%</span>
        <svg id="chevron-${key}" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" style="transition:transform .2s;flex-shrink:0"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
      <div class="ds-bar" style="margin:0 14px 12px;height:4px"><i style="width:${pct}%;background:${c.accent}"></i></div>

      <div class="acordeon-body" id="body-${key}" style="display:none;padding:0 14px 14px">
        ${hechas.length ? `
        <button class="btn-action marca" style="margin-bottom:10px" onclick="window.__cambios.abrirConfirmar('${pareja}')">
          ${svgCm(ICO_CM.check, 16)} Confirmar por día o todas (${hechas.length})
        </button>
        <div class="buscar-wrap" style="margin-bottom:10px">
          ${svgCm(ICO_CM.buscar, 14, 'style="color:var(--text-4);flex-shrink:0"')}
          <input class="buscar-input" id="${inputId}" type="text" placeholder="Buscar WO o cliente…" autocomplete="off" autocorrect="off"/>
        </div>
        <div class="flex-col gap-10" id="${listaId}">
          ${agruparPorFecha(hechas).map(({ fecha, ordenes: grupo }) => `
            <div>
              <div class="fecha-grupo-label">${fecha}</div>
              <div class="flex-col gap-6">${grupo.map(o => renderOrdenVerificacion(o, c)).join('')}</div>
            </div>`).join('')}
        </div>` : `
        <div style="text-align:center;padding:10px 0;font-size:12px;color:var(--text-3)">
          ${aprobadas.length ? 'Nada por confirmar' : 'Sin órdenes realizadas aún'}
        </div>`}

        ${visitas.length ? `
        <div class="fecha-grupo-label" style="margin-top:12px">Visitas registradas</div>
        <div class="flex-col gap-6">${visitas.map(o => renderOrdenVisitaPanel(o)).join('')}</div>` : ''}
      </div>
    </div>
  `;
}

function renderOrdenVerificacion(o, c) {
  return `
    <div class="cm-verif" id="verif-${o.id}">
      <div style="flex:1;min-width:0;cursor:pointer" onclick="window.__cambios.verOrden('${o.id}')">
        <div class="cm-wo">${esc(etiquetaOrden(o))}</div>
        <div class="cm-cli">${esc(o.cliente || '—')}</div>
        <div class="cm-meta">${esc(o.hechaPor || '')}</div>
      </div>
      <button class="cm-btn ok" onclick="window.__cambios.aprobar('${o.id}')">${svgCm(ICO_CM.check, 14)} Confirmar</button>
    </div>
  `;
}

function renderOrdenVisitaPanel(o) {
  return `
    <div class="orden-visita-panel" onclick="window.__cambios.verOrden('${o.id}')">
      <div class="status-dot" style="background:#94a3b8;flex-shrink:0"></div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:700">${esc(etiquetaOrden(o))}</div>
        <div style="font-size:10px;color:var(--text-3)">${o.motivoVisita ? escapeHtml(o.motivoVisita) : 'Sin motivo registrado'}</div>
      </div>
    </div>
  `;
}

// ── Agrupar por fecha ─────────────────────────────
function agruparPorFecha(lista) {
  const grupos = {};
  const hoy    = new Date();
  const ayer   = new Date(hoy); ayer.setDate(ayer.getDate() - 1);

  lista.forEach(o => {
    const ts = o.fechaHecha?.toDate ? o.fechaHecha.toDate() : null;
    let etiqueta = 'Sin fecha';
    if (ts) {
      const d = ts.toLocaleDateString('es-SV', { weekday:'long', day:'2-digit', month:'short' });
      if (ts.toDateString() === hoy.toDateString())  etiqueta = `Hoy · ${d}`;
      else if (ts.toDateString() === ayer.toDateString()) etiqueta = `Ayer · ${d}`;
      else etiqueta = d.charAt(0).toUpperCase() + d.slice(1);
    }
    if (!grupos[etiqueta]) grupos[etiqueta] = [];
    grupos[etiqueta].push(o);
  });

  // Ordenar: Hoy primero, luego Ayer, luego más antiguas
  return Object.entries(grupos)
    .sort(([a], [b]) => {
      if (a.startsWith('Hoy'))  return -1;
      if (b.startsWith('Hoy'))  return 1;
      if (a.startsWith('Ayer')) return -1;
      if (b.startsWith('Ayer')) return 1;
      return 0;
    })
    .map(([fecha, ordenes]) => ({ fecha, ordenes }));
}
function toggleAcordeon(pareja) {
  const key    = pareja.replace(' ', '-');
  const body   = document.getElementById(`body-${key}`);
  const chevron= document.getElementById(`chevron-${key}`);
  if (!body) return;
  const open = body.style.display === 'none';
  body.style.display    = open ? '' : 'none';
  if (chevron) chevron.style.transform = open ? 'rotate(180deg)' : '';
}

// ── Filtrar órdenes por WO/cliente ───────────────
function filtrarOrdenesPareja(pareja, query) {
  const listaId = `lista-${pareja.replace(' ','-')}`;
  const lista   = document.getElementById(listaId);
  if (!lista) return;

  const hechas = ordenes.filter(o => o.pareja === pareja && o.estadoCampo === 'hecha');
  const c      = PAREJA_COLORS[pareja] || PAREJA_COLORS['Pareja 1'];

  const filtradas = query
    ? hechas.filter(o =>
        (o.wo      || '').toLowerCase().includes(query.toLowerCase()) ||
        (o.cliente || '').toLowerCase().includes(query.toLowerCase())
      )
    : hechas;

  if (!filtradas.length) {
    lista.innerHTML = `<div style="text-align:center;padding:8px;font-size:11px;color:var(--text-4)">Sin resultados</div>`;
    return;
  }

  // Mantener agrupación por fecha si no hay búsqueda activa
  if (!query) {
    const grupos = agruparPorFecha(filtradas);
    lista.innerHTML = grupos.map(({ fecha, ordenes: grupo }) => `
      <div>
        <div class="fecha-grupo-label">${fecha}</div>
        <div class="flex-col gap-6">
          ${grupo.map(o => renderOrdenVerificacion(o, c)).join('')}
        </div>
      </div>
    `).join('');
  } else {
    lista.innerHTML = `<div class="flex-col gap-6">${filtradas.map(o => renderOrdenVerificacion(o, c)).join('')}</div>`;
  }
}

function renderParejaCard(pareja) {
  const c = PAREJA_COLORS[pareja] || PAREJA_COLORS['Pareja 1'];
  const lista = ordenes.filter(o => o.pareja === pareja);
  if (!lista.length) return '';

  const hoy0 = new Date(); hoy0.setHours(0,0,0,0);
  const hechasHoy = lista.filter(o => {
    if (o.estadoCampo !== 'hecha' && o.estadoCampo !== 'aprobada') return false;
    const f = o.fechaHecha?.toDate ? o.fechaHecha.toDate() : null;
    return f && f >= hoy0;
  }).length;

  const hechas     = lista.filter(o => o.estadoCampo === 'hecha').length;
  const sinActual  = lista.filter(o => (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') && !o.actualizadaDelsur).length;
  const visitas    = lista.filter(o => o.estadoCampo === 'visita').length;
  const pendientes = lista.filter(o => !o.estadoCampo).length;
  const total      = lista.length;
  const pct        = total ? Math.round((hechas / total) * 100) : 0;

  return `
    <div class="pareja-card" style="border-color:${c.border};background:${c.glass}">
      <div class="pareja-card-header">
        <div class="pareja-name" style="color:${c.accent}">${pareja}</div>
        <div style="display:flex;align-items:baseline;gap:4px">
          <div style="font-size:24px;font-weight:900;color:${c.accent};line-height:1">${hechasHoy}</div>
          <div style="font-size:10px;color:var(--text-4);font-weight:600">hoy</div>
        </div>
      </div>
      <div class="progress-bar-bg" style="margin:8px 0">
        <div class="progress-bar-fill" style="width:${pct}%;background:${c.accent}"></div>
      </div>
      <div class="pareja-stats">
        <span>${hechas}/${total} hechas (${pct}%)</span>
        ${sinActual ? `<span style="color:#f87171">· ${sinActual} sin actualizar</span>` : ''}
        ${visitas   ? `<span style="color:#fbbf24">· ${visitas} visitas</span>` : ''}
        ${pendientes? `<span style="color:var(--text-4)">· ${pendientes} pendientes</span>` : ''}
      </div>
    </div>
  `;
}

// ── ÓRDENES (técnico y admin) ─────────────────────
// Un grupo a la vez (chips con conteo), filtro por pareja (admin) y buscador.
// La búsqueda mira todas las órdenes, sin importar el grupo.
function gruposOrdenes(lista) {
  const esTec = role_ === 'tecnico';
  const realizada = o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada';
  const urgPrimero = arr => arr.sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0));
  const recientes = arr => arr.sort((a, b) => (b.fechaHecha?.seconds || 0) - (a.fechaHecha?.seconds || 0));
  const g = [
    { id: 'pendientes', t: 'Pendientes', arr: urgPrimero(lista.filter(o => !o.estadoCampo && !isBlocked(o))) },
  ];
  if (esTec) g.push({ id: 'realizadas', t: 'Realizadas', arr: recientes(lista.filter(realizada)) });
  else {
    g.push({ id: 'porconfirmar', t: 'Por confirmar', arr: recientes(lista.filter(o => o.estadoCampo === 'hecha')) });
    g.push({ id: 'confirmadas',  t: 'Confirmadas',   arr: recientes(lista.filter(o => o.estadoCampo === 'aprobada')) });
  }
  g.push({ id: 'visitas',    t: 'Visitas',        arr: lista.filter(o => o.estadoCampo === 'visita') });
  g.push({ id: 'bloqueadas', t: 'Bloqueadas',     arr: lista.filter(o => !o.estadoCampo && isBlocked(o)) });
  return g;
}

// ── Distancia a las órdenes (rediseño "Tarjetas") ──
// Una sola lectura del GPS al abrir Órdenes (con caché de 2 min); si el
// técnico no da permiso, la lista queda en su orden de siempre.
let posTec_ = null, pidiendoPos_ = false;
function pedirPosicionTec() {
  if (posTec_ || pidiendoPos_ || !navigator.geolocation) return;
  pidiendoPos_ = true;
  navigator.geolocation.getCurrentPosition(p => {
    posTec_ = { lat: p.coords.latitude, lng: p.coords.longitude }; pidiendoPos_ = false;
    if (activeTab === 'ordenes' && document.getElementById('cm-ord-cuerpo')) renderOrdenes();
  }, () => { pidiendoPos_ = false; }, { maximumAge: 120000, timeout: 15000, enableHighAccuracy: false });
}
function coordsOrden(o) {
  const lat = parseFloat(o.latitud), lng = parseFloat(o.longitud);
  return (lat > 12 && lat < 16 && lng > -92 && lng < -87) ? { lat, lng } : null;
}
function metrosA(o) {
  const c = posTec_ && coordsOrden(o);
  if (!c) return null;
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(c.lat - posTec_.lat), dLng = rad(c.lng - posTec_.lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(posTec_.lat)) * Math.cos(rad(c.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const txtDist = m => m == null ? '' : m < 995 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
function navegarOrden(id) {
  const o = ordenes.find(x => x.id === id); const c = o && coordsOrden(o);
  if (c) window.open(`https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`, '_blank');
}

function renderOrdenes() {
  const content = document.getElementById('cambios-content');
  if (!content) return; // navegó a otra vista mientras cargaban
  const isTecnico = role_ === 'tecnico';
  let lista = isTecnico ? ordenes.filter(o => o.pareja === pareja_) : ordenes;
  if (!isTecnico && parejaFiltro_ !== 'todas') lista = lista.filter(o => o.pareja === parejaFiltro_);
  const grupos = gruposOrdenes(lista);
  if (!grupos.some(g => g.id === filtroOrd_)) filtroOrd_ = 'pendientes';
  const grupo = grupos.find(g => g.id === filtroOrd_);

  const q = busqOrd_.trim().toLowerCase();
  let mostrar = q
    ? lista.filter(o => [o.wo, o.nc, o.cliente, o.direccion].some(v => v && String(v).toLowerCase().includes(q)))
    : grupo.arr;
  // Técnico en Pendientes: la más cercana va destacada arriba ("Siguiente")
  // y el resto se ordena por distancia (las urgentes siempre primero).
  let siguiente = null;
  if (isTecnico && !q && filtroOrd_ === 'pendientes') {
    pedirPosicionTec();
    if (posTec_) mostrar = [...mostrar].sort((a, b) => ((b.urgente ? 1 : 0) - (a.urgente ? 1 : 0)) || ((metrosA(a) ?? 1e9) - (metrosA(b) ?? 1e9)));
    siguiente = mostrar[0] || null;
    if (siguiente) mostrar = mostrar.slice(1);
  }
  const visibles = mostrar.slice(0, limiteOrd_);

  // El encabezado y el buscador se crean una sola vez y solo se repintan los
  // resultados: si se volvían a crear en cada tecla, el teléfono perdía el
  // teclado que se estaba usando (el numérico volvía al de letras), se
  // repetía la animación de entrada y escribir rápido se trababa.
  let cuerpo = document.getElementById('cm-ord-cuerpo');
  if (!cuerpo || !document.getElementById('cm-buscar-ord')) {
    content.innerHTML = `
    <div class="anim-up">
      <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:14px">
        <div style="flex:1;min-width:0">
          <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">${isTecnico ? 'Mis órdenes' : 'Órdenes'}</div>
          <div style="font-size:12px;color:var(--text-3);margin-top:4px" id="cm-ord-sub"></div>
        </div>
        ${isTecnico ? `
        <button class="cm-btn marca" style="height:38px;padding:0 14px" onclick="window.__cambios.openCampo()">
          ${svgCm('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 14)} Generar orden
        </button>` : ''}
      </div>

      <div class="buscar-wrap" style="margin-bottom:12px">
        ${svgCm(ICO_CM.buscar, 14, 'style="color:var(--text-4);flex-shrink:0"')}
        <input class="buscar-input" id="cm-buscar-ord" enterkeyhint="search" placeholder="Buscar WO, NC, cliente o dirección…" autocomplete="off" spellcheck="false" value="${esc(busqOrd_)}"/>
      </div>
      <div id="cm-ord-cuerpo"></div>
    </div>`;
    const inp = document.getElementById('cm-buscar-ord');
    let tm = null;
    inp.addEventListener('input', () => {
      clearTimeout(tm);
      tm = setTimeout(() => { busqOrd_ = inp.value; limiteOrd_ = 40; renderOrdenes(); }, 200);
    });
    cuerpo = document.getElementById('cm-ord-cuerpo');
  }
  const inpB = document.getElementById('cm-buscar-ord');
  if (inpB.value !== busqOrd_ && document.activeElement !== inpB) inpB.value = busqOrd_;
  document.getElementById('cm-ord-sub').textContent = `${isTecnico ? (pareja_ || '') + ' · ' : ''}${lista.length} órdenes`;

  cuerpo.innerHTML = `

      ${!isTecnico ? `
      <div class="filter-row" style="margin-bottom:8px">
        ${['todas', ...PAREJAS].map(p => `<div class="filter-chip ${parejaFiltro_ === p ? 'active' : ''}" onclick="window.__cambios.setParejaOrd('${p}')">${p === 'todas' ? 'Todas las parejas' : p}</div>`).join('')}
      </div>` : ''}

      ${!q ? `
      <div class="cm-tabs-est">
        ${grupos.map(g => `
          <div class="cm-est ${g.id === filtroOrd_ ? 'active' : ''} ${g.arr.length ? '' : 'vacio'}" onclick="window.__cambios.setFiltroOrd('${g.id}')">
            ${g.t}<span>${g.arr.length}</span>
          </div>`).join('')}
      </div>` : `
      <div style="font-size:12px;color:var(--text-3);margin:2px 2px 10px">${mostrar.length} resultado${mostrar.length !== 1 ? 's' : ''} en todas las órdenes</div>`}

      ${!q && filtroOrd_ === 'porconfirmar' && grupo.arr.length ? `
      <button class="btn-action marca" style="margin-bottom:12px" onclick="window.__cambios.abrirConfirmar(${parejaFiltro_ !== 'todas' ? `'${parejaFiltro_}'` : ''})">
        ${svgCm(ICO_CM.check, 16)} Confirmar por día o todas
      </button>` : ''}

      ${siguiente ? `
      <div class="cm-sig" onclick="window.__cambios.verOrden('${siguiente.id}')">
        <div class="cm-sig-lbl">${siguiente.urgente ? 'Urgente' : 'Siguiente'}${metrosA(siguiente) != null ? ` · ${txtDist(metrosA(siguiente))}` : ''}</div>
        <div class="cm-sig-wo"><b>${esc(etiquetaOrden(siguiente))}</b>${siguiente.nc ? `<span>NC ${esc(siguiente.nc)}</span>` : ''}</div>
        ${siguiente.especial || esTelegestionado(siguiente) ? `<div style="display:flex;gap:6px;margin-top:6px">${siguiente.especial ? `<span class="cm-pill esp">${esc(textoEspecial(siguiente))}</span>` : ''}${esTelegestionado(siguiente) ? '<span class="cm-pill tele">Telegestionado</span>' : ''}</div>` : ''}
        <div class="cm-sig-cli">${esc(siguiente.cliente || '—')}</div>
        <div class="cm-sig-dir">${esc(siguiente.direccion || '')}</div>
        <div class="cm-sig-acc">
          <button class="cm-btn" onclick="event.stopPropagation();window.__cambios.verOrden('${siguiente.id}')">Detalle</button>
          ${coordsOrden(siguiente) ? `<button class="cm-btn marca" onclick="event.stopPropagation();window.__cambios.navegarOrden('${siguiente.id}')">${svgCm('<polygon points="3 11 22 2 13 21 11 13 3 11"/>', 15)} Navegar</button>` : ''}
        </div>
      </div>
      ${visibles.length ? `<div class="ds-sec" style="margin:18px 2px 8px">Después${posTec_ ? ' · por cercanía' : ''}</div>` : ''}` : ''}

      ${visibles.length ? `
      <div class="flex-col gap-8">
        ${visibles.map(o => tarjetaOrden(o, { mostrarEstado: !!q || filtroOrd_ === 'realizadas' })).join('')}
      </div>
      ${mostrar.length > visibles.length ? `
      <button class="cm-btn" style="width:100%;height:44px;margin-top:10px" onclick="window.__cambios.verMasOrd()">Ver ${Math.min(40, mostrar.length - visibles.length)} más (${mostrar.length - visibles.length} restantes)</button>` : ''}
      ` : siguiente ? '' : `
      <div class="ds-card" style="text-align:center;padding:24px 16px;color:var(--text-3);font-size:13px">
        ${q ? 'Ninguna orden coincide con la búsqueda.' : `No hay órdenes en "${grupo.t}".`}
      </div>`}
  `;
}

function verOrdenesPareja(p) { parejaFiltro_ = p; irAOrdenes('pendientes'); }
function setFiltroOrd(id)  { filtroOrd_ = id; limiteOrd_ = 40; renderOrdenes(); }
function setParejaOrd(p)   { parejaFiltro_ = p; limiteOrd_ = 40; renderOrdenes(); }
function verMasOrd()       { limiteOrd_ += 40; renderOrdenes(); }

// Abre la pestaña Órdenes en un grupo (desde el panel o el resumen)
function irAOrdenes(filtro) {
  filtroOrd_ = filtro; busqOrd_ = ''; limiteOrd_ = 40;
  activeTab = 'ordenes';
  document.querySelectorAll('.cambios-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'ordenes'));
  renderTab();
  document.getElementById('content-area')?.scrollTo?.({ top: 0 });
}

// Tarjeta de orden (lista de órdenes y resumen del técnico)
function tarjetaOrden(o, { mostrarEstado = false, compacta = false } = {}) {
  const isTecnico = role_ === 'tecnico';
  const c   = PAREJA_COLORS[o.pareja] || PAREJA_COLORS['Pareja 1'];
  const est = estadoOrden(o);
  const bloqueada = !o.estadoCampo && isBlocked(o);
  const realizada = o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada';
  const fecha = o.fechaHecha || o.fechaVisita;
  const fechaTxt = fecha?.toDate ? fecha.toDate().toLocaleString('es-SV', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

  return `
    <div class="cm-ord ${o.urgente && !o.estadoCampo ? 'urg' : ''} ${bloqueada ? 'bloq' : ''}" onclick="window.__cambios.verOrden('${o.id}')">
      <div style="display:flex;align-items:flex-start;gap:10px">
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="cm-wo">${esc(etiquetaOrden(o))}</span>
            ${o.especial ? `<span class="cm-pill esp">${esc(textoEspecial(o))}</span>` : ''}${esTelegestionado(o) ? '<span class="cm-pill tele">Telegestionado</span>' : ''}
            ${bloqueada ? `<span class="cm-pill bloq">${svgCm(ICO_CM.lock, 11)}Bloqueada</span>` : ''}
            ${o.urgente && !o.estadoCampo ? '<span class="cm-pill crit">Urgente</span>' : ''}
            ${mostrarEstado || compacta ? `<span class="cm-pill ${est.c}">${est.t}</span>` : ''}
          </div>
          ${bloqueada
            ? `<div class="cm-cli">Bloqueada por lectura · ${esc(o.unidadLectura || '—')}</div>`
            : `<div class="cm-cli">${esc(o.cliente || '—')}</div>
               ${compacta ? '' : `<div class="cm-meta">${esc(o.direccion || '')}</div>`}`}
          ${(realizada || o.estadoCampo === 'visita') && fechaTxt ? `<div class="cm-meta">${fechaTxt}${o.estadoCampo === 'visita' && o.motivoVisita ? ' · ' + esc(o.motivoVisita) : ''}${realizada && o.hechaPor ? ' · ' + esc(o.hechaPor) : ''}</div>` : ''}
        </div>
        ${isTecnico && !o.estadoCampo && metrosA(o) != null ? `<span class="cm-dist">${txtDist(metrosA(o))}</span>` : ''}
        ${!isTecnico && o.pareja ? `<span class="cm-pareja" style="color:${c.accent};border-color:${c.border};background:${c.glass}">${esc(o.pareja.replace('Pareja ', 'P'))}</span>` : ''}
      </div>
      ${!isTecnico && o.estadoCampo === 'hecha' && !compacta ? `
      <div class="cm-ord-acc">
        <button class="cm-btn ok" onclick="event.stopPropagation();window.__cambios.aprobar('${o.id}')">${svgCm(ICO_CM.check, 14)} Confirmar</button>
        <button class="cm-btn danger" onclick="event.stopPropagation();window.__cambios.rechazar('${o.id}')">Rechazar</button>
      </div>` : ''}
    </div>
  `;
}

// ── Ver detalle de orden ──────────────────────────
function verOrden(id) {
  const o = ordenes.find(x => x.id === id);
  if (!o) return;
  selectedOrden = o;

  const blocked   = isBlocked(o);
  const isTecnico = role_ === 'tecnico';
  const c         = PAREJA_COLORS[o.pareja] || PAREJA_COLORS['Pareja 1'];

  document.getElementById('sheet-orden-title').textContent = etiquetaOrden(o);

  document.getElementById('sheet-orden-body').innerHTML = `
    <div class="flex-col gap-12">

      <!-- Estado -->
      <div class="orden-estado-row">
        ${o.estadoCampo === 'hecha'  ? `<div class="estado-badge ${isTecnico ? 'ok' : 'warn'}">${isTecnico ? 'Realizada' : 'Por confirmar'}</div>` : ''}
        ${o.estadoCampo === 'aprobada' ? `<div class="estado-badge ok">Confirmada</div>` : ''}
        ${o.estadoCampo === 'visita' ? `<div class="estado-badge warn">Visita registrada</div>` : ''}
        ${o.estadoCampo === 'ya_cambiado' ? `<div class="estado-badge warn">Reportada ya cambiada</div>` : ''}
        ${o.estadoCampo === 'mal_ubicado' ? `<div class="estado-badge muted">Mal ubicada</div>` : ''}
        ${!o.estadoCampo             ? `<div class="estado-badge muted">Pendiente</div>` : ''}
        ${o.urgente && !o.estadoCampo ? `<div class="estado-badge crit">Urgente</div>` : ''}
        ${blocked                    ? `<div class="estado-badge crit">Bloqueada</div>` : ''}
        ${o.pareja ? `<div class="estado-badge" style="color:${c.accent};border-color:${c.border};background:${c.glass}">${o.pareja}</div>` : ''}
      </div>

      ${blocked ? `
        <div class="card" style="background:rgba(239,68,68,.06);border-color:rgba(239,68,68,.2)">
          <p style="font-size:12px;color:#f87171">Esta orden está bloqueada por lectura programada. No se puede trabajar en este momento.</p>
        </div>` : ''}

      <!-- Info cliente -->
      ${!blocked ? `
      <div class="detail-section">
        <div class="detail-label">Cliente</div>
        <div class="detail-row">
          <div class="detail-field"><div class="detail-key">NC</div><div class="detail-val">${esc(o.nc || '—')}</div></div>
          <div class="detail-field"><div class="detail-key">Nombre</div><div class="detail-val">${esc(o.cliente || '—')}</div></div>
        </div>
        <div class="detail-field full"><div class="detail-key">Dirección</div><div class="detail-val">${esc(o.direccion || '—')}</div></div>
        ${o.telefono ? `<div class="detail-field full"><div class="detail-key">Teléfono</div><div class="detail-val">
          <a href="tel:${o.telefono}" style="color:var(--cm-light)">${esc(o.telefono)}</a>
        </div></div>` : ''}
      </div>

      <!-- Info técnica -->
      <div class="detail-section">
        <div class="detail-label">Datos técnicos</div>
        <div class="detail-row">
          <div class="detail-field"><div class="detail-key">Serie medidor</div><div class="detail-val" style="font-family:monospace;font-weight:700;color:var(--cm-light)">${esc(o.serieActual || o.serie || '—')}</div></div>
          <div class="detail-field"><div class="detail-key">Marca</div><div class="detail-val">${esc(o.marca || '—')}</div></div>
          <div class="detail-field"><div class="detail-key">DSCT</div><div class="detail-val">${esc(o.dsct || '—')}</div></div>
          <div class="detail-field"><div class="detail-key">MRU</div><div class="detail-val">${esc(o.unidadLectura || '—')}</div></div>
        </div>
        ${o.concepto ? `<div class="detail-field full"><div class="detail-key">Concepto</div><div class="detail-val">${esc(o.concepto)}</div></div>` : ''}
      </div>` : ''}

      <!-- Historial -->
      ${(o.fechaHecha || o.fechaVisita) ? `
      <div class="detail-section">
        <div class="detail-label">Historial</div>
        ${o.fechaHecha  ? `<div class="detail-field full"><div class="detail-key">Realizada</div><div class="detail-val">${formatDate(o.fechaHecha)} · ${esc(o.hechaPor || '—')}</div></div>` : ''}
        ${Array.isArray(o.parejaDelDia) && o.parejaDelDia.length > 1 ? `<div class="detail-field full"><div class="detail-key">Trabajaron ese día</div><div class="detail-val">${esc(o.parejaDelDia.join(' · '))}</div></div>` : ''}
        ${o.fechaVisita ? `<div class="detail-field full"><div class="detail-key">Visita</div><div class="detail-val">${formatDate(o.fechaVisita)} · ${esc(o.visitadoPor || '—')}</div></div>` : ''}
        ${o.aprobadoPor ? `<div class="detail-field full"><div class="detail-key">Confirmada por</div><div class="detail-val">${esc(o.aprobadoPor)}</div></div>` : ''}
      </div>` : ''}

      <!-- Acciones técnico -->
      ${isTecnico && !blocked ? `
      <div class="flex-col gap-8">
        ${!o.estadoCampo || o.estadoCampo === 'visita' ? `
          <button class="btn-action cm" onclick="window.__cambios.marcarHecha('${o.id}')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            Marcar como realizada
          </button>` : ''}
        ${!o.estadoCampo ? `
          <button class="btn-action outline" onclick="window.__cambios.marcarVisita('${o.id}')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            Registrar visita
          </button>` : ''}
      </div>` : ''}

      <!-- Acciones admin/asistente -->
      ${!isTecnico ? `
      <div class="flex-col gap-8">
        ${!o.estadoCampo && !o.urgente ? `
        <button class="btn-action outline" style="border-color:rgba(239,68,68,.3);color:#f87171" onclick="window.__cambios.marcarUrgente('${o.id}', true)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          Marcar como urgente
        </button>` : ''}
        ${!o.estadoCampo && o.urgente ? `
        <button class="btn-action outline" style="opacity:.6" onclick="window.__cambios.marcarUrgente('${o.id}', false)">
          Quitar urgencia
        </button>` : ''}
        ${o.estadoCampo === 'hecha' ? `
        <button class="btn-action cm" onclick="window.__cambios.aprobar('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          Confirmar realizada
        </button>
        <button class="btn-action danger" onclick="window.__cambios.rechazar('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
          Rechazar — volver a pendiente
        </button>` : ''}
        ${o.estadoCampo === 'ya_cambiado' ? `
        <button class="btn-action cm" onclick="window.__cambios.aprobarYaCambiado('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          Confirmado — lo hicimos nosotros
        </button>
        <button class="btn-action outline" onclick="window.__cambios.revertirYaCambiado('${o.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 102.13-9.36L1 10"/></svg>
          Revertir a pendiente
        </button>` : ''}
        <button onclick="window.__cambios.eliminarOrden('${o.id}')"
          style="width:100%;height:44px;border-radius:12px;border:1px solid rgba(239,68,68,.3);background:transparent;color:#f87171;font-size:13px;font-weight:600;font-family:'Outfit',sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>
          Eliminar orden
        </button>
      </div>` : ''}

    </div>
  `;

  openSheet('sheet-orden');
}

// ── Acciones ──────────────────────────────────────
async function marcarHecha(id) {
  const orden = ordenes.find(o => o.id === id);
  if (!orden) return;
  // Igual que en el mapa: se marca realizada sin declarar material. Antes abría
  // la pantalla de consumo (consumo.js), que nunca encontraba los medidores del
  // técnico y no dejaba confirmar; además bajaba todo el historial de bodega.
  if (!confirm('¿Marcar como realizada?\n\nLa orden queda como realizada y pasa a confirmación.')) return;

  // Pareja del día (misma pareja Y misma área: "Pareja 2" existe en varias áreas)
  let parejaDelDia = [session_.displayName];
  try {
    const destino = session_.asignacionActual?.destino;
    const area = session_.asignacionActual?.area;
    if (destino && area) {
      const snap = await db.collection('users')
        .where('asignacionActual.destino', '==', destino)
        .where('asignacionActual.area', '==', area)
        .where('active', '==', true).get();
      parejaDelDia = snap.docs.map(d => d.data().displayName);
    }
  } catch { /* sin conexión — usar solo nombre propio */ }

  try {
    const datos = {
      estadoCampo: 'hecha',
      fechaHecha:  firebase.firestore.Timestamp.now(),
      hechaPor:    session_.displayName,
      parejaDelDia,
    };
    const r = await guardarConEspera(db.collection('cambios_ordenes').doc(id).update(datos));
    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx] = { ...ordenes[idx], ...datos };
    invalidateOrdenes();
    closeSheet('sheet-orden');
    renderTab();
    if (r === 'ok') toast('Orden realizada', 'ok');
  } catch (err) {
    console.error('[cambios] marcarHecha error:', err);
    toast('Error al guardar: ' + err.message, 'error');
  }
}

async function marcarVisita(id) {
  const now = firebase.firestore.Timestamp.now();
  await updateOrden(id, {
    estadoCampo: 'visita',
    fechaVisita: now,
    visitadoPor: session_.displayName,
  }, 'Visita registrada');
}

async function actualizadaDelsur(id) {
  await updateOrden(id, {
    actualizadaDelsur: true,
  }, 'Actualización registrada');
}

async function aprobar(id) {
  const now = firebase.firestore.Timestamp.now();
  try {
    await db.collection('cambios_ordenes').doc(id).update({
      estadoCampo:       'aprobada',
      aprobadoPor:       session_.displayName,
      fechaAprobacion:   now,
      // NO se toca actualizadaDelsur — eso lo confirma el técnico por separado
    });
    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx] = { ...ordenes[idx], estadoCampo: 'aprobada', aprobadoPor: session_.displayName };
    invalidateOrdenes();

    if (document.getElementById('sheet-cm-confirmar')?.classList.contains('open')) renderConfirmar();
    else closeSheet('sheet-orden');
    renderTab();

    toast('Orden confirmada', 'ok');
  } catch (err) {
    console.error('[cambios] Error aprobando:', err);
    toast('Error al confirmar', 'error');
  }
}

async function aprobarYaCambiado(id) {
  if (!confirm('¿Confirmar que esta orden fue hecha por nosotros? Pasará a aprobada y desaparecerá del mapa, pero quedará registrada.')) return;
  try {
    await db.collection('cambios_ordenes').doc(id).update({
      estadoCampo:     'aprobada',
      aprobadoPor:     session_.displayName,
      fechaAprobacion: firebase.firestore.Timestamp.now(),
    });
    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx] = { ...ordenes[idx], estadoCampo: 'aprobada', aprobadoPor: session_.displayName };
    invalidateOrdenes();
    closeSheet('sheet-orden');
    // Refrescar lista si el sheet ya-cambiadas está abierto
    if (document.getElementById('sheet-ya-cambiadas')?.classList.contains('open')) {
      openYaCambiadas();
    } else {
      renderTab();
    }
    toast('Orden confirmada y aprobada', 'ok');
  } catch(err) {
    toast('Error: ' + err.message, 'error');
  }
}

async function revertirYaCambiado(id) {
  if (!confirm('¿Revertir esta orden a pendiente? El técnico podrá ejecutarla nuevamente.')) return;
  try {
    await db.collection('cambios_ordenes').doc(id).update({
      estadoCampo: null,
      yaCambiadoPor: null,
      yaCambiadoEn: null,
      yaCambiadoComentario: null,
    });
    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx] = { ...ordenes[idx], estadoCampo: null, yaCambiadoPor: null };
    invalidateOrdenes();
    closeSheet('sheet-orden');
    if (document.getElementById('sheet-ya-cambiadas')?.classList.contains('open')) {
      openYaCambiadas();
    } else {
      renderTab();
    }
    toast('Orden revertida a pendiente', 'ok');
  } catch(err) {
    toast('Error: ' + err.message, 'error');
  }
}

async function rechazar(id) {
  if (!confirm('¿Rechazar esta orden? Volverá a pendiente para que el técnico la ejecute nuevamente.')) return;
  await updateOrden(id, {
    estadoCampo:       null,
    actualizadaDelsur: false,
    fechaHecha:        null,
    hechaPor:          null,
  }, 'Orden rechazada — regresa a pendiente');
}

async function updateOrden(id, data, msg) {
  try {
    await db.collection('cambios_ordenes').doc(id).update(data);

    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx] = { ...ordenes[idx], ...data };
    invalidateOrdenes();

    closeSheet('sheet-orden');
    renderTab();
    toast(msg, 'ok');
  } catch (err) {
    console.error('[cambios] Error actualizando:', err);
    toast('Error al guardar', 'error');
  }
}

// ── Orden en campo ────────────────────────────────
function openYaCambiadas() {
  const yaCambiadas = ordenes.filter(o => o.estadoCampo === 'ya_cambiado');
  const el = document.getElementById('ya-cambiadas-lista');
  if (!el) return;
  el.innerHTML = yaCambiadas.length ? yaCambiadas.map(o => {
    const fecha = o.yaCambiadoEn?.toDate ? o.yaCambiadoEn.toDate() : null;
    const fechaStr = fecha ? fecha.toLocaleDateString('es-SV', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) : '—';
    return `
      <div style="padding:14px;background:var(--glass);border:1px solid rgba(249,115,22,.25);border-radius:14px" class="flex-col gap-8">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div>
            <div style="font-size:13px;font-weight:700">${esc(etiquetaOrden(o))}</div>
            <div style="font-size:11px;color:var(--text-3)">${esc(o.cliente || '—')}</div>
          </div>
          <div style="font-size:10px;color:var(--text-4);text-align:right">${fechaStr}<br>${esc(o.yaCambiadoPor || '—')}</div>
        </div>
        ${o.yaCambiadoComentario ? `<div style="font-size:12px;color:var(--text-3);padding:8px 10px;background:rgba(255,255,255,.04);border-radius:8px">${escapeHtml(o.yaCambiadoComentario)}</div>` : ''}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <button onclick="window.__cambios.aprobarYaCambiado('${o.id}')"
            style="height:40px;border-radius:10px;border:1px solid rgba(34,197,94,.3);background:transparent;color:#22c55e;font-size:12px;font-weight:600;font-family:'Outfit',sans-serif;cursor:pointer">
            Lo hicimos nosotros
          </button>
          <button onclick="window.__cambios.revertirYaCambiado('${o.id}')"
            style="height:40px;border-radius:10px;border:1px solid var(--border);background:transparent;color:var(--text-3);font-size:12px;font-weight:600;font-family:'Outfit',sans-serif;cursor:pointer">
            Revertir
          </button>
        </div>
      </div>`;
  }).join('') : '<p style="text-align:center;font-size:12px;color:var(--text-4);padding:24px">Sin órdenes pendientes de revisar</p>';
  openSheet('sheet-ya-cambiadas');
}

function openMalUbicadas() {
  const malUbicadas = ordenes.filter(o => o.estadoCampo === 'mal_ubicado');
  const el = document.getElementById('mal-ubicadas-lista');
  if (!el) return;
  el.innerHTML = malUbicadas.length ? malUbicadas.map(o => {
    const fecha = o.malUbicadoEn?.toDate ? o.malUbicadoEn.toDate() : null;
    const fechaStr = fecha ? fecha.toLocaleDateString('es-SV', { day:'numeric', month:'short' }) : '—';
    return `
      <div style="padding:14px;background:var(--glass);border:1px solid rgba(139,92,246,.25);border-radius:14px" class="flex-col gap-8">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div>
            <div style="font-size:13px;font-weight:700">${esc(etiquetaOrden(o))}</div>
            <div style="font-size:11px;color:var(--text-3)">${esc(o.cliente || '—')}</div>
            <div style="font-size:11px;color:var(--text-4)">${esc(o.direccion || '—')}</div>
          </div>
          <div style="font-size:10px;color:var(--text-4);text-align:right">${fechaStr}<br>${esc(o.malUbicadoPor || '—')}</div>
        </div>
        <div style="font-size:11px;color:var(--text-4)">Coordenadas actuales: ${o.latitud || '—'}, ${o.longitud || '—'}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <input class="form-input" id="lat-${o.id}" type="number" step="any" placeholder="Nueva latitud" value="${o.latitud || ''}" style="font-size:12px;padding:8px 10px"/>
          <input class="form-input" id="lng-${o.id}" type="number" step="any" placeholder="Nueva longitud" value="${o.longitud || ''}" style="font-size:12px;padding:8px 10px"/>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <button onclick="window.__cambios.corregirCoordenadas('${o.id}')"
            style="height:38px;border-radius:10px;border:1px solid rgba(139,92,246,.4);background:rgba(139,92,246,.1);color:#a78bfa;font-size:12px;font-weight:600;font-family:'Outfit',sans-serif;cursor:pointer">
            Guardar coordenadas
          </button>
          <button onclick="window.__cambios.revertirMalUbicado('${o.id}')"
            style="height:38px;border-radius:10px;border:1px solid var(--border);background:transparent;color:var(--text-3);font-size:12px;font-weight:600;font-family:'Outfit',sans-serif;cursor:pointer">
            Revertir a pendiente
          </button>
        </div>
      </div>`;
  }).join('') : '<p style="text-align:center;font-size:12px;color:var(--text-4);padding:24px">Sin órdenes mal ubicadas</p>';
  openSheet('sheet-mal-ubicadas');
}

async function corregirCoordenadas(id) {
  const lat = parseFloat(document.getElementById(`lat-${id}`)?.value);
  const lng = parseFloat(document.getElementById(`lng-${id}`)?.value);
  if (isNaN(lat) || isNaN(lng)) { toast('Ingresa coordenadas válidas', 'error'); return; }
  try {
    await db.collection('cambios_ordenes').doc(id).update({
      latitud: lat, longitud: lng,
      coordCorregida: true,   // al reemplazar el mapa no se pisan con las del Excel
      ubicacionAprox: false,
      estadoCampo: null,
      malUbicadoPor: null, malUbicadoEn: null,
    });
    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx] = { ...ordenes[idx], latitud: lat, longitud: lng, estadoCampo: null };
    invalidateOrdenes();
    openMalUbicadas(); // refrescar lista
    renderTab();
    toast('Coordenadas actualizadas', 'ok');
  } catch(err) { toast('Error: ' + err.message, 'error'); }
}

async function revertirMalUbicado(id) {
  try {
    await db.collection('cambios_ordenes').doc(id).update({
      estadoCampo: null, malUbicadoPor: null, malUbicadoEn: null,
    });
    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx] = { ...ordenes[idx], estadoCampo: null };
    invalidateOrdenes();
    openMalUbicadas();
    renderTab();
    toast('Orden revertida a pendiente', 'ok');
  } catch(err) { toast('Error: ' + err.message, 'error'); }
}

function openBuscar() {
  openSheet('sheet-buscar');
  setTimeout(() => document.getElementById('buscar-orden-input')?.focus(), 200);
}

function onBuscarInput(e) {
  const q  = e.target.value.toLowerCase().trim();
  const el = document.getElementById('buscar-resultados');
  if (!el) return;
  if (!q) {
    el.innerHTML = '<p style="text-align:center;font-size:12px;color:var(--text-4);padding:20px">Escribe para buscar…</p>';
    return;
  }
  const filtradas = ordenes.filter(o =>
    (o.wo     && String(o.wo).toLowerCase().includes(q)) ||
    (o.nc     && String(o.nc).toLowerCase().includes(q)) ||
    (o.cliente && o.cliente.toLowerCase().includes(q))
  );
  if (!filtradas.length) {
    el.innerHTML = `<p style="text-align:center;font-size:12px;color:var(--text-4);padding:20px">Sin resultados para "${esc(q)}"</p>`;
    return;
  }
  el.innerHTML = filtradas.map(o => {
    const estado = o.estadoCampo === 'aprobada' ? 'Confirmada'
      : o.estadoCampo === 'hecha'   ? 'Realizada'
      : o.estadoCampo === 'visita'  ? 'Visita'
      : isBlocked(o) ? 'Bloqueada' : 'Pendiente';
    const color = o.estadoCampo === 'aprobada' ? '#22c55e'
      : o.estadoCampo === 'hecha'  ? '#2dd4bf'
      : o.estadoCampo === 'visita' ? '#fbbf24'
      : 'var(--text-4)';
    return `<div onclick="window.__cambios.verOrdenDesdeBuscar('${o.id}')"
      style="padding:12px 14px;background:var(--glass);border:1px solid var(--border);border-radius:12px;cursor:pointer;active:opacity:.7">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
        <div style="font-size:13px;font-weight:700">${esc(etiquetaOrden(o))}</div>
        <div style="font-size:10px;font-weight:600;color:${color}">${estado}</div>
      </div>
      <div style="font-size:11px;color:var(--text-3)">${esc(o.cliente || '—')}</div>
      <div style="font-size:10px;color:var(--text-4)">${o.nc ? `NC: ${esc(o.nc)} · ` : ''}${esc(o.pareja || 'Sin pareja')}</div>
    </div>`;
  }).join('');
}

async function eliminarOrden(id) {
  const o = ordenes.find(x => x.id === id);
  if (!o) return;
  if (!confirm(`¿Eliminar ${o.wo ? 'WO ' + o.wo : etiquetaOrden(o)}?\nEsta acción no se puede deshacer.`)) return;
  try {
    await db.collection('cambios_ordenes').doc(id).delete();
    ordenes = ordenes.filter(x => x.id !== id);
    invalidateOrdenes();
    closeSheet('sheet-orden');
    renderTab();
    toast('Orden eliminada', 'ok');
  } catch(err) {
    toast('Error al eliminar: ' + err.message, 'error');
  }
}

function verOrdenDesdeBuscar(id) {
  closeSheet('sheet-buscar');
  setTimeout(() => verOrden(id), 150);
}

function renderSinActualizarItems(items) {
  if (!items.length) return '<p style="font-size:12px;color:var(--text-4);padding:12px 0;text-align:center">Sin resultados</p>';
  const esTecnico = role_ === 'tecnico';
  return items.map(o => {
    const fecha = o.fechaHecha?.toDate ? o.fechaHecha.toDate() : null;
    const fechaStr = fecha ? fecha.toLocaleDateString('es-SV', { day:'numeric', month:'short' }) : '—';
    const btnActualizar = esTecnico
      ? '<button onclick="window.__cambios.actualizadaDelsur(\'' + o.id + '\')"'
        + ' style="width:100%;height:36px;border-radius:10px;border:1px solid rgba(251,191,36,.3);background:transparent;color:#fbbf24;font-size:12px;font-weight:600;font-family:\'Outfit\',sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></svg>'
        + ' Ya actualicé en DELSUR</button>'
      : '';
    return `
      <div style="padding:12px 14px;background:var(--glass);border:1px solid rgba(248,113,113,.2);border-radius:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
          <div style="font-size:13px;font-weight:700">${escapeHtml(etiquetaOrden(o))}</div>
          <div style="font-size:10px;color:var(--text-4)">${fechaStr} · ${escapeHtml(o.hechaPor || o.parejaDelDia || '—')}</div>
        </div>
        <div style="font-size:11px;color:var(--text-3);margin-bottom:8px">${escapeHtml(o.cliente || '—')}</div>
        ${btnActualizar}
      </div>`;
  }).join('');
}

function filtrarSinActualizar(filtro) {
  filtroSinActualizar_ = filtro;
  renderTab();
}

function buscarSinActualizar(q) {
  const lista_ = role_ === 'tecnico' ? ordenes.filter(o => o.pareja === pareja_) : ordenes;
  const { sinActualizar } = priorizarOrdenes(lista_);
  const filtradas = aplicarFiltroFecha(sinActualizar);
  const term = q.toLowerCase().trim();
  const resultado = term
    ? filtradas.filter(o =>
        (o.wo && String(o.wo).toLowerCase().includes(term)) ||
        (o.cliente && o.cliente.toLowerCase().includes(term))
      )
    : filtradas;
  const el = document.getElementById('lista-sin-actualizar');
  if (el) el.innerHTML = renderSinActualizarItems(resultado);
}

function aplicarFiltroFecha(lista) {
  if (filtroSinActualizar_ === 'todas') return lista;
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const ayer = new Date(hoy); ayer.setDate(ayer.getDate() - 1);
  const semana = new Date(hoy); semana.setDate(semana.getDate() - 7);
  return lista.filter(o => {
    const f = o.fechaHecha?.toDate ? o.fechaHecha.toDate() : null;
    if (!f) return filtroSinActualizar_ === 'todas';
    const fd = new Date(f); fd.setHours(0,0,0,0);
    if (filtroSinActualizar_ === 'hoy')   return fd.getTime() === hoy.getTime();
    if (filtroSinActualizar_ === 'ayer')  return fd.getTime() === ayer.getTime();
    if (filtroSinActualizar_ === 'semana') return fd >= semana;
    return true;
  });
}

// ── Órdenes urgentes ──────────────────────────────
function openNuevaUrgente() {
  ['urg-wo','urg-nc','urg-cliente','urg-direccion','urg-lat','urg-lng'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  document.querySelectorAll('#urg-pareja-row .select-chip').forEach(c => c.classList.remove('active'));
  document.getElementById('urg-error').style.display = 'none';
  openSheet('sheet-urgente');
}

async function confirmarNuevaUrgente() {
  const wo       = document.getElementById('urg-wo').value.trim();
  const nc       = document.getElementById('urg-nc').value.trim();
  const cliente  = document.getElementById('urg-cliente').value.trim();
  const dir      = document.getElementById('urg-direccion').value.trim();
  const pareja   = document.querySelector('#urg-pareja-row .select-chip.active')?.dataset.val || null;
  const lat      = parseFloat(document.getElementById('urg-lat').value) || null;
  const lng      = parseFloat(document.getElementById('urg-lng').value) || null;
  const errEl    = document.getElementById('urg-error');
  errEl.style.display = 'none';

  if (!wo) { errEl.textContent = 'El número de WO es obligatorio.'; errEl.style.display = 'block'; return; }

  setLoading('btn-urg-lbl', 'Verificando…', true);
  try {
    // Verificar si la WO ya existe
    const snap = await db.collection('cambios_ordenes').where('wo', '==', wo).limit(1).get();

    if (!snap.empty) {
      // Ya existe — solo marcar urgente
      const docId = snap.docs[0].id;
      await db.collection('cambios_ordenes').doc(docId).update({ urgente: true });
      const idx = ordenes.findIndex(o => o.id === docId);
      if (idx !== -1) ordenes[idx].urgente = true;
      invalidateOrdenes();
      closeSheet('sheet-urgente');
      renderTab();
      toast(`WO ${wo} ya existía — marcada como urgente`, 'ok');
    } else {
      // Nueva orden
      const nueva = {
        wo, nc: nc || null, cliente: cliente || null,
        direccion: dir || null, pareja: pareja || null,
        latitud: lat, longitud: lng,
        urgente: true, estadoCampo: null,
        actualizadaDelsur: false,
        creadaEn: firebase.firestore.Timestamp.now(),
        creadaPor: session_.displayName,
      };
      const ref = await db.collection('cambios_ordenes').add(nueva);
      ordenes.push({ id: ref.id, ...nueva });
      invalidateOrdenes();
      closeSheet('sheet-urgente');
      renderTab();
      toast(`Orden urgente WO ${wo} creada`, 'ok');
    }
  } catch(err) {
    errEl.textContent = `Error: ${err.message}`;
    errEl.style.display = 'block';
  } finally {
    setLoading('btn-urg-lbl', 'Crear orden urgente', false);
  }
}

async function marcarUrgente(id, urgente = true) {
  try {
    await db.collection('cambios_ordenes').doc(id).update({ urgente });
    const idx = ordenes.findIndex(o => o.id === id);
    if (idx !== -1) ordenes[idx].urgente = urgente;
    invalidateOrdenes();
    closeSheet('sheet-orden');
    renderTab();
    toast(urgente ? 'Orden marcada como urgente' : 'Urgencia removida', 'ok');
  } catch(err) {
    toast('Error: ' + err.message, 'error');
  }
}

// ── Órdenes urgentes en lote (Excel) ──────────────
let urgentesImportData = [];

function openUrgentesImport() {
  urgentesImportData = [];
  document.getElementById('urg-import-preview').style.display = 'none';
  document.getElementById('urg-import-error').style.display = 'none';
  const inp = document.getElementById('urg-import-file');
  if (inp) inp.value = '';
  openSheet('sheet-urgentes-import');
}

async function handleUrgentesFileSelect(e) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const file = e.target.files[0];
  if (!file) return;
  const errEl = document.getElementById('urg-import-error');

  const reader = new FileReader();
  reader.onload = evt => {
    try {
      const wb   = XLSX.read(evt.target.result, { type: 'binary' });
      const ws   = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

      const { error, data } = mapearOrdenesExcel(rows);
      if (error) { errEl.textContent = error; errEl.style.display = 'block'; return; }
      urgentesImportData = data;

      document.getElementById('urg-import-info').innerHTML = `
        <div class="import-info-box">
          <div class="import-info-num">${urgentesImportData.length}</div>
          <div class="import-info-label">WO urgentes en el archivo</div>
          <div style="font-size:11px;color:var(--text-4);margin-top:4px">${escapeHtml(file.name)}</div>
        </div>
      `;
      document.getElementById('urg-import-preview').style.display = '';
      errEl.style.display = 'none';
    } catch (err) {
      console.error('[cambios] Error leyendo Excel urgentes:', err);
      errEl.textContent = 'Error al leer el archivo. Verifica que sea un Excel válido.';
      errEl.style.display = 'block';
    }
  };
  reader.readAsBinaryString(file);
}

async function confirmarUrgentesImport() {
  if (!urgentesImportData.length) return;
  const errEl = document.getElementById('urg-import-error');
  errEl.style.display = 'none';
  setLoading('btn-urgentes-import-label', 'Procesando…', true);

  try {
    // WOs existentes (por WO normalizada) para no duplicar.
    const existSnap = await db.collection('cambios_ordenes').get();
    const existentes = {};
    existSnap.docs.forEach(d => {
      const wo = String(d.data().wo ?? '').trim();
      if (wo && existentes[wo] === undefined) existentes[wo] = d.id;
    });

    let batch = db.batch();
    let count = 0;
    const commits = [];
    const flush = () => { if (count) { commits.push(batch.commit()); batch = db.batch(); count = 0; } };
    const push = () => { if (++count === 499) flush(); };

    let marcadas = 0, creadas = 0;
    const vistas = new Set();   // evita procesar la misma WO dos veces dentro del archivo

    for (const orden of urgentesImportData) {
      const wo = String(orden.wo ?? '').trim();
      if (!wo || vistas.has(wo)) continue;
      vistas.add(wo);

      const docId = existentes[wo];
      if (docId) {
        batch.update(db.collection('cambios_ordenes').doc(docId), { urgente: true });
        marcadas++;
      } else {
        const ref = db.collection('cambios_ordenes').doc();
        batch.set(ref, {
          ...orden,
          pareja:            null,
          urgente:           true,
          estadoCampo:       null,
          actualizadaDelsur: false,
          generadaEnCampo:   false,
          importadaEn:       firebase.firestore.Timestamp.now(),
          creadaPor:         session_.displayName,
        });
        creadas++;
      }
      push();
    }
    flush();
    await Promise.all(commits);

    invalidateOrdenes();
    closeSheet('sheet-urgentes-import');
    await loadOrdenes();

    toast(`${marcadas} marcada${marcadas === 1 ? '' : 's'} en rojo · ${creadas} creada${creadas === 1 ? '' : 's'}`, 'ok');
    urgentesImportData = [];
  } catch (err) {
    console.error('[cambios] Error importando urgentes:', err);
    errEl.textContent = `Error: ${err.message}`;
    errEl.style.display = 'block';
  } finally {
    setLoading('btn-urgentes-import-label', 'Marcar / crear urgentes', false);
  }
}

function openCampo() { openSheet('sheet-campo'); }

async function guardarOrdenCampo() {
  const wo  = document.getElementById('campo-wo').value.trim();
  const nc  = document.getElementById('campo-nc').value.trim();
  const obs = document.getElementById('campo-obs').value.trim();
  const errEl = document.getElementById('campo-error');

  errEl.style.display = 'none';
  if (!wo) {
    errEl.textContent = 'El número WO es obligatorio.';
    errEl.style.display = 'block';
    return;
  }

  setLoading('btn-campo-label', 'Revisando…', true);
  const dup = await avisoOrdenDuplicada('cambios_ordenes', 'wo', wo, 'WO');
  if (dup) {
    setLoading('btn-campo-label', 'Registrar orden', false);
    errEl.textContent = dup;
    errEl.style.display = 'block';
    return;
  }
  setLoading('btn-campo-label', 'Registrando…', true);
  try {
    const data = {
      wo,
      nc:             nc || null,
      observacion:    obs || null,
      pareja:         pareja_,
      estadoCampo:    'hecha',
      actualizadaDelsur: false,
      generadaEnCampo: true,
      generadaPor:    session_.displayName,
      fechaHecha:     firebase.firestore.Timestamp.now(),
      hechaPor:       session_.displayName,
    };
    const ref = await db.collection('cambios_ordenes').add(data);
    ordenes.push({ id: ref.id, ...data });
    invalidateOrdenes();

    closeSheet('sheet-campo');
    document.getElementById('campo-wo').value  = '';
    document.getElementById('campo-nc').value  = '';
    document.getElementById('campo-obs').value = '';
    renderTab();
    toast('Orden registrada', 'ok');
  } catch (err) {
    console.error('[cambios] Error orden campo:', err);
    errEl.textContent = 'Error al registrar. Intenta de nuevo.';
    errEl.style.display = 'block';
  } finally {
    setLoading('btn-campo-label', 'Registrar orden', false);
  }
}

// ── Import Excel ──────────────────────────────────
let importData = [];

// Mapea las filas crudas de un Excel a órdenes de Cambios. Acepta dos formatos
// por nombre de columna (sin distinguir mayúsculas ni tildes):
//  · Export oficial DELSUR: MRU, NC, WO, CLIENT, # SERIES, TRADEMARK, DS/CT,
//    ADDRESS, CONCEPT, WO CLASS, LECTURAS Y OBSERVACIONES, LATITUD, LONGITUD.
//  · Formato simple tipo AMI con WO al inicio: WO, NC, NOMBRE, DIRECCION, DS,
//    MEDIDOR, LATITUD, LONGITUD.
//  · Export SAP IW72 (hoja "Export"): Orden, Un.lect., Texto breve, Den-AMa,
//    Contrato, Tp.tarifa, Nombre de cliente, Ubic.técn., DireccionCompleta,
//    Fabricante, NºSerie, Máx. de Latitud/Longitud. Sus columnas de estado
//    y bloqueo (StatUsu, Fecha, Estado OT, lecturas y bloqueos) no se usan.
//  · Excel de clientes nuevos (hoja "Hoja1"): Orden, Contrato, Aviso,
//    Texto breve (código con teléfono y referencia: NC/medidor/transformador
//    vecino), Población, Distrito, Calle, Descripción (= nombre del cliente),
//    Número de serie, Fabricante, Ubic.técn. Sin coordenadas: se ubican por
//    dirección (ver geocodificar.js). Centro, fechas, autor y status no se usan.
//  · Telegestionados (hoja "Hoja1"): Contrato, Orden, Densidad Demográfica,
//    Tipo de tarifa, Den Municipio, Población, Distrito, Calle, Descripción
//    (= cliente), Texto breve, Número de serie, Fabricante y COORDENADA: un
//    enlace de Google Maps (...query=13.67,-89.29) o "lat, lng" de donde se
//    sacan las coordenadas. La "Hoja2" (sin encabezados) no se usa.
// Sin columna Latitud (listado aparte, no el mapa completo) el importador
// propone "Solo agregar" para no quitar las pendientes del mapa actual.
// Devuelve { error, data }.
function mapearOrdenesExcel(rows) {
  const norm = s => String(s ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

  // Buscar la fila de encabezados (la que contiene WO u Orden); en el export
  // DELSUR hay filas de metadata antes.
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    if ((rows[i] || []).some(h => norm(h) === 'WO' || norm(h) === 'ORDEN')) { headerRowIdx = i; break; }
  }
  if (headerRowIdx === -1) return { error: 'No se encontró la columna WO u Orden. Verifica el archivo.', data: [] };

  const headers = (rows[headerRowIdx] || []).map(norm);
  const col = (...alias) => headers.findIndex(h => alias.includes(h));
  const idx = {
    wo:            col('WO', 'ORDEN'),
    nc:            col('NC', 'CONTRATO'),
    cliente:       col('CLIENT', 'CLIENTE', 'NOMBRE', 'NOMBRE DE CLIENTE', 'DESCRIPCION'),
    serieActual:   col('# SERIES', 'SERIES', 'MEDIDOR', 'SERIE', 'NºSERIE', 'NOSERIE', 'N SERIE', 'NUMERO DE SERIE'),
    aviso:         col('AVISO'),
    calle:         col('CALLE'),
    distrito:      col('DISTRITO'),
    poblacion:     col('POBLACION'),
    marca:         col('TRADEMARK', 'MARCA', 'FABRICANTE'),
    dsct:          col('DS/CT', 'DSCT', 'DS', 'PRIMERA FECHA: UBIC.TECN.', 'UBIC.TECN.'),
    direccion:     col('ADDRESS', 'DIRECCION', 'DIRECCIONCOMPLETA'),
    concepto:      col('CONCEPT', 'CONCEPTO', 'TEXTO BREVE'),
    woClass:       col('WO CLASS', 'WOCLASS', 'DEN-AMA'),
    tarifa:        col('TP.TARIFA', 'TARIFA', 'TIPO DE TARIFA'),
    unidadLectura: col('MRU', 'UN.LECT.'),
    lecturas:      col('LECTURAS Y OBSERVACIONES', 'LECTURAS', 'OBSERVACIONES'),
    latitud:       col('LATITUD', 'LAT', 'MAX. DE LATITUD'),
    longitud:      col('LONGITUD', 'LONG', 'LNG', 'MAX. DE LONGITUD'),
    coordenada:    col('COORDENADA', 'COORDENADAS'),
  };
  if (idx.wo === -1) return { error: 'No se encontró la columna WO.', data: [] };

  const val = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');
  // Coordenadas en una sola celda: enlace de Google Maps (query=13.67,-89.29
  // o @13.67,-89.29) o "13.67, -89.29". Si vienen al revés se corrigen; si no
  // caen en El Salvador no se usan.
  const enSV = (la, ln) => la > 12.9 && la < 14.6 && ln > -90.3 && ln < -87.5;
  const coordDe = t => {
    const m = String(t || '').match(/(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    if (!m) return null;
    let la = +m[1], ln = +m[2];
    if (!enSV(la, ln) && enSV(ln, la)) [la, ln] = [ln, la];
    return enSV(la, ln) ? { lat: la, lng: ln } : null;
  };
  // Sin columna de dirección completa: se arma con calle, distrito y población.
  const direccionDe = r => idx.direccion >= 0 ? val(r, idx.direccion)
    : [val(r, idx.calle), val(r, idx.distrito), val(r, idx.poblacion)].filter(Boolean).join(', ');
  // "Texto breve" del Excel de clientes nuevos es un código, no un concepto:
  // 1.2.1.1.[NC].1.[teléfono].1.[referencia]  (referencia: MD..., DS..., NC...)
  const leerCodigo = t => {
    if (!/^\d+(\.\d*){3,}\./.test(t)) return null;
    const partes = t.split('.').map(x => x.trim());
    const telefono = partes.find(x => /^[267]\d{7}$/.test(x)) || '';
    const ult = partes[partes.length - 1] || '';
    const referencia = ult && ult !== telefono && !/^\d{1,2}$/.test(ult) ? ult.replace(/\s+/g, '').toUpperCase() : '';
    return { telefono, referencia };
  };
  const data = rows.slice(headerRowIdx + 1)
    .filter(r => val(r, idx.wo))
    .map(r => {
      const cod = leerCodigo(val(r, idx.concepto));
      const par = idx.coordenada >= 0 ? coordDe(val(r, idx.coordenada)) : null;
      return {
      wo:            val(r, idx.wo),
      nc:            val(r, idx.nc),
      cliente:       val(r, idx.cliente),
      direccion:     direccionDe(r),
      latitud:       parseFloat(r[idx.latitud])  || par?.lat || null,
      longitud:      parseFloat(r[idx.longitud]) || par?.lng || null,
      serieActual:   val(r, idx.serieActual),
      marca:         val(r, idx.marca),
      dsct:          val(r, idx.dsct),
      unidadLectura: val(r, idx.unidadLectura),
      concepto:      cod ? '' : val(r, idx.concepto),
      woClass:       val(r, idx.woClass),
      tarifa:        val(r, idx.tarifa),
      lecturas:      val(r, idx.lecturas),
      aviso:         val(r, idx.aviso),
      telefono:      cod?.telefono || '',
      referencia:    cod?.referencia || '',
    }; });
  // Excel de TELEGESTIONADOS: si algún Texto breve lo dice, se marca todo el
  // archivo (ver esTelegestionado en especiales.js)
  if (data.some(d => /TELEGESTION/i.test(d.concepto))) data.forEach(d => { d.telegestionado = true; });
  return { error: null, data, sinCoordenadas: idx.latitud === -1,
    // Excel de clientes nuevos (Aviso + Población): es de Factibilidades, no de Cambios.
    // También el formato "Fact mapa" (Texto cabecera de la orden + Población).
    esFactibilidades: idx.poblacion >= 0 && (idx.aviso >= 0 || col('TEXTO CABECERA DE LA ORDEN') >= 0 || col('CLASE DE ACTIVIDAD PM') >= 0) };
}

// Ruta especial (Excel distinto, sin WO ni coordenadas): js/views/cambios_especial.js
function openImportEspecial() {
  import('./cambios_especial.js').then(m => m.abrirImportEspecial({
    session: session_,
    alTerminar: async () => { invalidateOrdenes(); await loadOrdenes(); renderTab(); },
  })).catch(err => toast('No se pudo abrir: ' + err.message, 'error'));
}

function descargarEspecial() {
  import('./cambios_especial.js').then(m => m.descargarEspecial())
    .catch(err => toast('No se pudo descargar: ' + err.message, 'error'));
}

function openImport() {
  // Empezar limpio: permite volver a elegir el mismo archivo.
  importData = []; importPlan_ = null;
  const inp = document.getElementById('import-file');
  if (inp) inp.value = '';
  document.getElementById('import-preview').style.display = 'none';
  document.getElementById('import-error').style.display = 'none';
  openSheet('sheet-import');
}

async function handleFileSelect(e) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = evt => {
    try {
      const wb   = XLSX.read(evt.target.result, { type: 'binary' });
      const ws   = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

      const { error: err0, data, sinCoordenadas, esFactibilidades } = mapearOrdenesExcel(rows);
      const error = err0 || (esFactibilidades
        ? 'Este Excel es de Factibilidades (clientes nuevos con Aviso y Población). No se sube en Cambios: va en el área Factibilidades.'
        : null);
      if (error) {
        document.getElementById('import-error').textContent = error;
        document.getElementById('import-error').style.display = 'block';
        return;
      }
      importData = data;
      importArchivo_ = file.name;
      // Un archivo sin columna de coordenadas (p. ej. el de clientes nuevos)
      // es un listado aparte, no el mapa completo: por defecto solo se agrega,
      // para no quitar las pendientes del mapa actual.
      importModo_ = sinCoordenadas ? 'agregar' : 'reemplazar';
      importPlan_ = null;
      document.getElementById('import-info').innerHTML = `<div class="import-info-box"><div class="import-info-label">Comparando ${importData.length} órdenes con el mapa actual…</div></div>`;
      document.getElementById('import-preview').style.display = '';
      document.getElementById('import-error').style.display   = 'none';
      document.getElementById('btn-confirmar-import').disabled = true;
      analizarImport(importData)
        .then(plan => { importPlan_ = plan; pintarPlanImport(); })
        .catch(err => {
          document.getElementById('import-error').textContent = 'No se pudo comparar con el mapa actual: ' + err.message;
          document.getElementById('import-error').style.display = 'block';
        });

    } catch (err) {
      console.error('[cambios] Error leyendo Excel:', err);
      document.getElementById('import-error').textContent = 'Error al leer el archivo. Verifica que sea un Excel válido.';
      document.getElementById('import-error').style.display = 'block';
    }
  };
  reader.readAsBinaryString(file);
}

function findCol(headers, options) {
  for (const opt of options) {
    const idx = headers.findIndex(h => h.includes(opt));
    if (idx !== -1) return idx;
  }
  return -1;
}

// ── Subir mapa nuevo ──────────────────────────────
// DELSUR va cambiando el mapa (otras empresas también trabajan la zona). Al
// subir uno nuevo, por defecto REEMPLAZA al anterior:
//   · Lo que hicimos (hecha / aprobada) no se toca nunca, venga o no en el
//     mapa nuevo. Si una orden del archivo ya la hicimos (misma WO, o mismo
//     NC con otra WO) no se vuelve a crear.
//   · Pendientes que siguen en el mapa: se actualizan sus datos (sin tocar
//     estado ni pareja; las coordenadas corregidas a mano se respetan).
//   · Pendientes que ya no vienen: se quitan, para que no se acumulen.
//     Las urgentes y las generadas en campo se conservan.
//   · Las del archivo que no existían: entran como nuevas.
// "Solo agregar" hace lo de antes: crea las nuevas y no toca nada más.
let importPlan_ = null, importArchivo_ = '', importModo_ = 'reemplazar';
const HECHAS_ = new Set(['hecha', 'aprobada']);
const CAMPOS_EXCEL_ = ['nc', 'cliente', 'direccion', 'latitud', 'longitud', 'serieActual', 'marca', 'dsct', 'unidadLectura', 'concepto', 'woClass', 'tarifa', 'lecturas', 'aviso', 'telefono', 'referencia'];

async function analizarImport(filas) {
  const existentes = await leer('cambios_ordenes|*', () => db.collection('cambios_ordenes'));
  const porWo = new Map(), hechasPorNc = new Map();
  existentes.forEach(o => {
    const wo = String(o.wo ?? '').trim();
    if (wo) porWo.set(wo, o);
    const nc = String(o.nc ?? '').trim();
    if (nc && HECHAS_.has(o.estadoCampo) && !o.especial) hechasPorNc.set(nc, o);
  });
  const plan = { nuevas: [], actualizar: [], sinCambios: 0, yaHechas: 0, yaHechasNc: 0, quitar: [], conservadas: 0, repetidas: 0, marcarTele: [] };
  const enArchivo = new Set();
  for (const f of filas) {
    const wo = String(f.wo ?? '').trim();
    if (!wo) continue;
    if (enArchivo.has(wo)) { plan.repetidas++; continue; }
    enArchivo.add(wo);
    const ex = porWo.get(wo);
    // Telegestionados que ya estaban sin la marca: se marcan en los dos modos
    if (ex && f.telegestionado && !ex.telegestionado) plan.marcarTele.push(ex.id);
    if (ex) {
      if (HECHAS_.has(ex.estadoCampo)) { plan.yaHechas++; continue; }
      const cambios = {};
      CAMPOS_EXCEL_.forEach(k => {
        if ((k === 'latitud' || k === 'longitud') && ex.coordCorregida) return;
        const nuevo = f[k];
        if (nuevo === '' || nuevo == null) return;            // un vacío no borra lo que había
        if (String(nuevo) !== String(ex[k] ?? '')) cambios[k] = nuevo;
      });
      if (Object.keys(cambios).length) plan.actualizar.push({ id: ex.id, cambios, antes: coordsOrden(ex) });
      else plan.sinCambios++;
      continue;
    }
    const nc = String(f.nc ?? '').trim();
    if (nc && hechasPorNc.has(nc)) { plan.yaHechasNc++; continue; }
    plan.nuevas.push(f);
  }
  plan.sinCoord = plan.nuevas.filter(o => !o.latitud || !o.longitud).length;
  try { plan.hayClave = !!(await leerClave()); } catch { plan.hayClave = false; }
  existentes.forEach(o => {
    if (HECHAS_.has(o.estadoCampo) || enArchivo.has(String(o.wo ?? '').trim())) return;
    if (o.urgente || o.generadaEnCampo || o.especial || esTelegestionado(o)) { plan.conservadas++; return; }
    plan.quitar.push(o);
  });
  return plan;
}

function pintarPlanImport() {
  const p = importPlan_;
  if (!p) return;
  const reemplazar = importModo_ === 'reemplazar';
  const asignadas = p.quitar.filter(o => o.pareja).length;
  const conVisita = p.quitar.filter(o => o.estadoCampo).length;
  const fila = (n, txt, sub, color, apagada) => `
    <div style="display:flex;gap:12px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--border);${apagada ? 'opacity:.4' : ''}">
      <div style="min-width:46px;text-align:right;font-size:18px;font-weight:600;color:${color}">${n.toLocaleString('es-SV')}</div>
      <div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600">${txt}</div>${sub ? `<div style="font-size:11.5px;color:var(--text-3);margin-top:2px">${sub}</div>` : ''}</div>
    </div>`;
  // Rediseño C "Vista en el mapa": las nuevas en verde, las que se quitan en rojo y
  // las que se mueven con una línea; y lo que conviene revisar antes de subir.
  const mueven = reemplazar ? p.actualizar.map(u => {
    const nueva = coordsOrden({ latitud: u.cambios.latitud ?? u.antes?.lat, longitud: u.cambios.longitud ?? u.antes?.lng });
    return u.antes && nueva && (u.cambios.latitud != null || u.cambios.longitud != null) ? { de: u.antes, a: nueva, m: distM(u.antes, nueva) } : null;
  }).filter(Boolean) : [];
  const lejos = mueven.filter(x => x.m > 1000);
  const maxKm = lejos.length ? Math.max(...lejos.map(x => x.m)) / 1000 : 0;
  const revisar = [
    p.sinCoord ? `<li class="warn"><b>${p.sinCoord}</b> nueva${p.sinCoord > 1 ? 's' : ''} sin coordenadas${p.hayClave ? ' (se ubican por dirección)' : ''}</li>` : '',
    lejos.length ? `<li class="warn"><b>${lejos.length}</b> se moverían más de 1 km (hasta ${maxKm.toFixed(1)} km)</li>` : '',
    reemplazar && p.quitar.filter(o => o.pareja).length ? `<li><b>${p.quitar.filter(o => o.pareja).length}</b> de las que se quitan estaban asignadas</li>` : '',
  ].filter(Boolean).join('');
  document.getElementById('import-info').innerHTML = `
    <div style="font-size:11px;color:var(--text-4);margin-bottom:8px">${escapeHtml(importArchivo_)} · ${importData.length.toLocaleString('es-SV')} filas</div>
    <div class="imp-mapa-caja"><div id="imp-mapa"></div>
      <div class="imp-ley"><span><i style="background:#22c55e"></i>Nuevas</span>${reemplazar ? '<span><i style="background:#ef4444"></i>Se quitan</span><span><i style="background:#60a5fa"></i>Se mueven</span>' : ''}</div></div>
    <div class="imp-rev ${revisar ? '' : 'ok'}"><b>Revisar antes de subir</b>${revisar ? `<ul>${revisar}</ul>` : '<div>Todo en orden: nada raro en el archivo.</div>'}</div>
    <div class="cm-seg-modo" style="display:flex;gap:6px;margin-bottom:10px">
      <button class="cm-est ${reemplazar ? 'active' : ''}" data-modo="reemplazar" style="flex:1">Reemplazar mapa</button>
      <button class="cm-est ${reemplazar ? '' : 'active'}" data-modo="agregar" style="flex:1">Solo agregar nuevas</button>
    </div>
    ${fila(p.nuevas.length, 'Órdenes nuevas', 'Entran al mapa sin asignar', '#2dd4bf')}
    ${fila(p.actualizar.length, 'Se actualizan', `Siguen en el mapa con datos o ubicación distintos${p.sinCambios ? ` · ${p.sinCambios.toLocaleString('es-SV')} siguen igual` : ''}`, '#60a5fa', !reemplazar)}
    ${fila(p.yaHechas + p.yaHechasNc, 'Ya las hicimos', `Se quedan como están${p.yaHechasNc ? ` · ${p.yaHechasNc} reconocidas por el NC (vienen con otra WO)` : ''}`, '#22c55e')}
    ${fila(p.quitar.length, 'Pendientes que ya no vienen', reemplazar ? `Se quitan del mapa${asignadas ? ` · ${asignadas} estaban asignadas a una pareja` : ''}${conVisita ? ` · ${conVisita} con visita o reporte` : ''}` : 'Con "Solo agregar" se quedan', '#f87171', !reemplazar)}
    ${p.conservadas ? fila(p.conservadas, 'Urgentes, de campo, de la ruta especial o telegestionados', 'Se conservan', 'var(--text-3)') : ''}
    ${p.marcarTele.length ? fila(p.marcarTele.length, 'Ya estaban: se marcan como telegestionados', 'Para que se distingan en el mapa (hexágono)', '#22d3ee') : ''}
    ${p.sinCoord ? fila(p.sinCoord, 'Nuevas sin coordenadas', p.hayClave
      ? 'Se ubican por dirección con Google (aproximado)'
      : 'Sin clave de Google no se pueden ubicar: entran sin punto en el mapa. <a href="#" id="imp-clave" style="color:#60a5fa">Poner clave</a>', '#fbbf24') : ''}
    ${p.repetidas ? `<div style="font-size:11px;color:var(--text-4);margin-top:8px">${p.repetidas} WO repetidas en el archivo (se toma la primera).</div>` : ''}`;
  document.querySelectorAll('#import-info [data-modo]').forEach(b => b.onclick = () => { importModo_ = b.dataset.modo; pintarPlanImport(); });
  pintarMapaImport(p, reemplazar, mueven);
  const lnk = document.getElementById('imp-clave');
  if (lnk) lnk.onclick = async e => {
    e.preventDefault();
    if (await pedirClaveGoogle()) { importPlan_.hayClave = true; pintarPlanImport(); }
  };
  const btn = document.getElementById('btn-confirmar-import');
  const hayAlgo = (reemplazar ? (p.nuevas.length + p.actualizar.length + p.quitar.length) : p.nuevas.length) + p.marcarTele.length;
  btn.disabled = !hayAlgo;
  document.getElementById('btn-import-label').textContent = !hayAlgo ? 'Nada que cambiar'
    : reemplazar ? 'Reemplazar mapa' : !p.nuevas.length ? 'Marcar telegestionados' : `Agregar ${p.nuevas.length} nueva${p.nuevas.length > 1 ? 's' : ''}`;
}

function distM(a, b) {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

let impMapa_ = null;
function pintarMapaImport(p, reemplazar, mueven) {
  if (impMapa_) { try { impMapa_.remove(); } catch {} impMapa_ = null; }
  const el = document.getElementById('imp-mapa');
  if (!el || typeof L === 'undefined') { el?.closest('.imp-mapa-caja')?.remove(); return; }
  impMapa_ = L.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true });
  L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', { maxZoom: 20, errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' }).addTo(impMapa_).on('tileerror', () => {});
  const pts = [];
  const punto = (c, color) => { L.circleMarker([c.lat, c.lng], { radius: 4, weight: 1, color: '#0b1220', fillColor: color, fillOpacity: .95 }).addTo(impMapa_); pts.push([c.lat, c.lng]); };
  p.nuevas.slice(0, 4000).forEach(o => { const c = coordsOrden(o); if (c) punto(c, '#22c55e'); });
  if (reemplazar) {
    p.quitar.slice(0, 4000).forEach(o => { const c = coordsOrden(o); if (c) punto(c, '#ef4444'); });
    mueven.slice(0, 1500).forEach(x => { L.polyline([[x.de.lat, x.de.lng], [x.a.lat, x.a.lng]], { color: '#60a5fa', weight: 2, opacity: .8 }).addTo(impMapa_); punto(x.a, '#60a5fa'); });
  }
  if (pts.length) impMapa_.fitBounds(pts, { padding: [16, 16], maxZoom: 15 });
  else impMapa_.setView([13.7, -89.2], 9);
  setTimeout(() => impMapa_?.invalidateSize(), 80);
}

// Dirección para Google: solo calle/colonia/población, nunca el nombre.
function direccionGeo(o) {
  const d = String(o.direccion || '').trim();
  return d ? `${d}, El Salvador` : '';
}

async function pedirClaveGoogle() {
  const clave = window.prompt('Pega la clave de Google Maps (API key).\n\nSe guarda en Firebase y solo la ven admin y asistente.');
  if (!clave || !clave.trim()) return false;
  try { await guardarClave(clave); toast('Clave guardada', 'ok'); return true; }
  catch (e) { toast('No se pudo guardar la clave: ' + e.message, 'error'); return false; }
}

// Órdenes pendientes que quedaron sin punto en el mapa: ubicarlas por dirección.
async function ubicarSinCoordenadas() {
  closeSheet('sheet-cm-acciones');
  const todas = await leer('cambios_ordenes|*', () => db.collection('cambios_ordenes'));
  const lista = todas.filter(o => !HECHAS_.has(o.estadoCampo) && (!o.latitud || !o.longitud) && String(o.direccion || '').trim());
  if (!lista.length) { toast('No hay órdenes pendientes sin coordenadas', 'ok'); return; }
  let clave = '';
  try { clave = await leerClave(); } catch {}
  if (!clave && !(await pedirClaveGoogle())) return;
  if (!confirm(`${lista.length} órdenes pendientes no tienen coordenadas.\n\nSe ubicarán por dirección con Google. Es aproximado: en cantones o caseríos puede caer en el centro del lugar. ¿Continuar?`)) return;
  try {
    toast(`Ubicando ${lista.length} órdenes…`, 'ok', 4000);
    const res = await geocodificar(lista.map(direccionGeo));
    const ops = [];
    res.forEach((r, i) => { if (r) ops.push([lista[i].id, { latitud: r.lat, longitud: r.lng, ubicacionAprox: true, ubicacionTipo: r.tipo }]); });
    for (let k = 0; k < ops.length; k += 400) {
      const batch = db.batch();
      ops.slice(k, k + 400).forEach(([id, d]) => batch.update(db.collection('cambios_ordenes').doc(id), d));
      await batch.commit();
    }
    invalidateOrdenes();
    await loadOrdenes();
    toast(`${ops.length} de ${lista.length} ubicadas por dirección`, ops.length ? 'ok' : 'warn', 5000);
  } catch (e) {
    toast('No se pudieron ubicar: ' + e.message, 'error', 6000);
  }
}

async function confirmarImport() {
  const p = importPlan_;
  if (!p) return;
  const reemplazar = importModo_ === 'reemplazar';
  if (reemplazar && p.quitar.length) {
    const asignadas = p.quitar.filter(o => o.pareja).length;
    if (!confirm(`Se quitarán ${p.quitar.length} órdenes pendientes que ya no vienen en el mapa${asignadas ? ` (${asignadas} asignadas a parejas)` : ''}.\n\nLo que ya hicimos no se toca. ¿Reemplazar el mapa?`)) return;
  }
  setLoading('btn-import-label', 'Aplicando…', true);
  try {
    // Nuevas sin coordenadas: ubicarlas por dirección (aproximado).
    const sinCoord = p.nuevas.filter(o => !o.latitud || !o.longitud);
    let ubicadas = 0;
    if (sinCoord.length && p.hayClave) {
      const lbl = document.getElementById('btn-import-label');
      const res = await geocodificar(sinCoord.map(direccionGeo), (i, t) => { if (lbl) lbl.textContent = `Ubicando ${i}/${t}…`; });
      res.forEach((r, i) => {
        if (!r) return;
        Object.assign(sinCoord[i], { latitud: r.lat, longitud: r.lng, ubicacionAprox: true, ubicacionTipo: r.tipo });
        ubicadas++;
      });
    }
    const ahora = firebase.firestore.Timestamp.now();
    const col = db.collection('cambios_ordenes');
    const ops = p.nuevas.map(o => b => b.set(col.doc(), {
      ...o, pareja: null, estadoCampo: null, actualizadaDelsur: false, generadaEnCampo: false, importadaEn: ahora,
    }));
    p.marcarTele.forEach(id => ops.push(b => b.update(col.doc(id), { telegestionado: true })));
    if (reemplazar) {
      p.actualizar.forEach(u => ops.push(b => b.update(col.doc(u.id), { ...u.cambios, actualizadaMapaEn: ahora })));
      p.quitar.forEach(o => ops.push(b => b.delete(col.doc(o.id))));
    }
    for (let i = 0; i < ops.length; i += 400) {
      const batch = db.batch();
      ops.slice(i, i + 400).forEach(op => op(batch));
      await batch.commit();
      setLoading('btn-import-label', `Aplicando… ${Math.min(i + 400, ops.length)}/${ops.length}`, true);
    }

    invalidateOrdenes();
    closeSheet('sheet-import');
    await loadOrdenes();
    const partes = [`${p.nuevas.length} nuevas`];
    if (reemplazar) partes.push(`${p.actualizar.length} actualizadas`, `${p.quitar.length} quitadas`);
    if (p.yaHechas + p.yaHechasNc) partes.push(`${p.yaHechas + p.yaHechasNc} ya hechas`);
    if (p.marcarTele.length) partes.push(`${p.marcarTele.length} marcadas como telegestionados`);
    if (p.sinCoord) partes.push(`${ubicadas} de ${p.sinCoord} ubicadas por dirección`);
    toast((reemplazar ? 'Mapa reemplazado: ' : 'Órdenes agregadas: ') + partes.join(' · '), 'ok', 5000);
    importData = []; importPlan_ = null;
  } catch (err) {
    console.error('[cambios] Error importando:', err);
    document.getElementById('import-error').textContent = `Error: ${err.message}. Lo que alcanzó a guardarse queda; puedes volver a subir el archivo.`;
    document.getElementById('import-error').style.display = 'block';
  } finally {
    setLoading('btn-import-label', importModo_ === 'reemplazar' ? 'Reemplazar mapa' : 'Agregar nuevas', false);
  }
}

// ── Reportes descargables ─────────────────────────
async function descargarHoy() {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const hechasHoy = ordenes.filter(o => {
    const f = o.fechaHecha?.toDate ? o.fechaHecha.toDate() : null;
    return f && f >= hoy && (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada');
  });

  if (!hechasHoy.length) { toast('Sin órdenes realizadas hoy', 'warn'); return; }

  const fechaStr = new Date().toLocaleDateString('es-SV', { day:'2-digit', month:'2-digit', year:'numeric' }).replace(/\//g,'-');
  generarExcelOrdenes(hechasHoy, `Reporte_Diario_${fechaStr}`);
  toast(`Descargando ${hechasHoy.length} órdenes de hoy`, 'ok');
}

async function descargarMensual() {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const ahora   = new Date();
  const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);

  const hechasMes = ordenes.filter(o => {
    const f = o.fechaHecha?.toDate ? o.fechaHecha.toDate() : null;
    return f && f >= inicioMes && (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada');
  });

  if (!hechasMes.length) { toast('Sin órdenes realizadas este mes', 'warn'); return; }

  const mes = ahora.toLocaleDateString('es-SV', { month:'long', year:'numeric' });
  const nombreMes = mes.charAt(0).toUpperCase() + mes.slice(1);
  generarExcelOrdenes(hechasMes, `Reporte_Mensual_${nombreMes.replace(/ /g,'_')}`);
  toast(`Descargando ${hechasMes.length} órdenes del mes`, 'ok');
}

function generarExcelOrdenes(lista, nombreArchivo) {
  const filas = lista
    .sort((a,b) => {
      // Ordenar por pareja primero, luego por fecha
      if ((a.pareja||'') < (b.pareja||'')) return -1;
      if ((a.pareja||'') > (b.pareja||'')) return  1;
      return (a.fechaHecha?.seconds||0) - (b.fechaHecha?.seconds||0);
    })
    .map(o => {
      const fHecha = o.fechaHecha?.toDate ? o.fechaHecha.toDate() : null;
      const fHechaStr = fHecha ? fHecha.toLocaleString('es-SV', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';
      return {
        'WO':                o.wo            || '—',
        'NC':                o.nc            || '—',
        'Ruta':              o.especial ? textoEspecial(o) : esTelegestionado(o) ? 'Telegestionado' : 'Normal',
        'Cliente':           o.cliente       || '—',
        'Dirección':         o.direccion     || '—',
        'MRU':               o.unidadLectura || '—',
        'Pareja':            o.pareja        || 'Sin asignar',
        'Pareja del día':    (Array.isArray(o.parejaDelDia) ? o.parejaDelDia.join(', ') : String(o.parejaDelDia || '')) || '—',
        'Fecha realizada':   fHechaStr,
        'Estado':            o.estadoCampo === 'aprobada' ? 'Confirmada' : 'Realizada',
        'Aprobada por':      o.aprobadoPor   || '—',
        'Concepto':          o.concepto      || '—',
        'Serie actual':      o.serieActual   || '—',
      };
    });

  const ws = XLSX.utils.json_to_sheet(filas);

  // Anchos de columna
  ws['!cols'] = [
    {wch:12}, {wch:35}, {wch:50}, {wch:12}, {wch:12},
    {wch:30}, {wch:18}, {wch:12}, {wch:20},
    {wch:30}, {wch:14},
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Órdenes');
  XLSX.writeFile(wb, `${nombreArchivo}.xlsx`);
}

// ── Menú de acciones ─────────────────────────────
function toggleMenuAcciones() { openSheet('sheet-cm-acciones'); }

function openImportLecturas() { openSheet('sheet-import-lecturas'); }

let lecturasData_ = [];

async function handleLecturasSelect(e) {
  if (!await xlsxListo()) return;   // Excel se carga al usarlo (js/libs.js)
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = evt => {
    try {
      const wb   = XLSX.read(evt.target.result, { type: 'binary' });
      const ws   = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

      let headerIdx = -1;
      for (let i = 0; i < Math.min(rows.length, 5); i++) {
        const row = rows[i].map(h => String(h).toUpperCase().trim());
        if (row.includes('MRU') && row.some(h => h.includes('FECHA'))) { headerIdx = i; break; }
      }
      if (headerIdx === -1) {
        document.getElementById('lect-import-error').textContent = 'No se encontraron columnas MRU y fechaLectura.';
        document.getElementById('lect-import-error').style.display = 'block';
        return;
      }

      const headers  = rows[headerIdx].map(h => String(h).trim().toUpperCase());
      const colMRU   = headers.findIndex(h => h === 'MRU');
      const colFecha = headers.findIndex(h => h.includes('FECHA'));

      lecturasData_ = rows.slice(headerIdx + 1)
        .filter(r => r[colMRU])
        .map(r => {
          const mru = String(r[colMRU]).trim();
          const rawFecha = r[colFecha];
          let fecha = null;
          if (typeof rawFecha === 'number') {
            fecha = new Date(Math.round((rawFecha - 25569) * 86400 * 1000));
          } else if (rawFecha) {
            fecha = new Date(rawFecha);
          }
          return { mru, fecha: fecha && !isNaN(fecha) ? fecha.toISOString().split('T')[0] : null };
        })
        .filter(r => r.mru);

      document.getElementById('lect-info').innerHTML = `
        <div class="import-info-box">
          <div class="import-info-num">${lecturasData_.length}</div>
          <div class="import-info-label">MRUs encontrados en el archivo</div>
          <div style="font-size:11px;color:var(--text-4);margin-top:4px">${escapeHtml(file.name)}</div>
        </div>
      `;
      document.getElementById('lect-preview').style.display = '';
      document.getElementById('lect-import-error').style.display = 'none';
    } catch(err) {
      document.getElementById('lect-import-error').textContent = 'Error al leer el archivo.';
      document.getElementById('lect-import-error').style.display = 'block';
    }
  };
  reader.readAsBinaryString(file);
}

async function confirmarLecturas() {
  if (!lecturasData_.length) return;
  setLoading('btn-lecturas-label', 'Guardando…', true);
  try {
    const batch = db.batch();
    for (const r of lecturasData_) {
      batch.set(db.collection('cambios_calendario').doc(r.mru), {
        mru: r.mru, fechaLectura: r.fecha || null, actualizadoEn: firebase.firestore.Timestamp.now()
      });
    }
    await batch.commit();
    await loadCalendario();
    closeSheet('sheet-import-lecturas');
    toast(`${lecturasData_.length} MRUs registrados`, 'ok');
    lecturasData_ = [];
  } catch(err) {
    document.getElementById('lect-import-error').textContent = `Error: ${err.message}`;
    document.getElementById('lect-import-error').style.display = 'block';
  } finally {
    setLoading('btn-lecturas-label', 'Guardar calendario', false);
  }
}

async function openGestionarLecturas() {
  openSheet('sheet-lecturas');

  const el = document.getElementById('lect-grupos');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:24px;color:var(--text-4);font-size:12px">Cargando…</div>';

  try {
    const snap = await db.collection('cambios_calendario').get();
    const mrus = snap.docs.map(d => d.data()).sort((a, b) => a.mru.localeCompare(b.mru));

    if (!mrus.length) {
      el.innerHTML = `<div style="text-align:center;padding:24px;font-size:12px;color:var(--text-4)">
        Sin MRUs registrados. Importa el Excel de lecturas primero para cargar los códigos.
      </div>`;
      return;
    }

    // Agrupar por prefijo (SS, LL, OP, QZ, RP...)
    const grupos = {};
    mrus.forEach(m => {
      const prefijo = m.mru.split('_')[0];
      if (!grupos[prefijo]) grupos[prefijo] = [];
      grupos[prefijo].push(m);
    });

    el.innerHTML = Object.entries(grupos).sort(([a],[b]) => a.localeCompare(b)).map(([prefijo, items]) => `
      <div>
        <div class="section-label" style="margin-bottom:8px">${prefijo}</div>
        <div class="flex-col gap-6">
          ${items.map(m => `
            <div style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--glass);border:1px solid var(--border);border-radius:10px">
              <div style="font-size:13px;font-weight:700;min-width:60px;color:var(--text-2)">${escapeHtml(m.mru)}</div>
              <input type="date" class="form-input lect-fecha-input" data-mru="${escapeHtml(m.mru)}"
                value="${m.fechaLectura || ''}"
                style="flex:1;padding:6px 10px;font-size:13px"/>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');

  } catch(err) {
    el.innerHTML = `<div style="color:#ef4444;font-size:12px;padding:16px">Error: ${err.message}</div>`;
  }
}

async function guardarLecturas() {
  const inputs = document.querySelectorAll('.lect-fecha-input');
  const errEl  = document.getElementById('lect-error');
  errEl.style.display = 'none';

  const cambios = [];
  inputs.forEach(inp => {
    if (inp.value) cambios.push({ mru: inp.dataset.mru, fecha: inp.value });
  });

  if (!cambios.length) {
    errEl.textContent = 'No hay fechas asignadas.';
    errEl.style.display = 'block';
    return;
  }

  setLoading('btn-lect-lbl', 'Guardando…', true);
  try {
    const batch = db.batch();
    cambios.forEach(({ mru, fecha }) => {
      batch.set(db.collection('cambios_calendario').doc(mru), {
        mru, fechaLectura: fecha, actualizadoEn: firebase.firestore.Timestamp.now()
      });
    });
    await batch.commit();

    // Recargar calendario local
    await loadCalendario();
    closeSheet('sheet-lecturas');
    toast(`${cambios.length} fechas de lectura guardadas`, 'ok');
  } catch(err) {
    errEl.textContent = `Error: ${err.message}`;
    errEl.style.display = 'block';
  } finally {
    setLoading('btn-lect-lbl', 'Guardar cambios', false);
  }
}

// ── Helpers ───────────────────────────────────────
function openSheet(id)  { document.getElementById(id)?.classList.add('open'); }
function closeSheet(id) { document.getElementById(id)?.classList.remove('open'); }

function setLoading(labelId, text, loading) {
  const el = document.getElementById(labelId);
  if (!el) return;
  el.innerHTML = loading ? '<div class="spinner"></div>' : text;
  const btn = el.closest('button');
  if (btn) btn.disabled = loading;
}

function formatDate(ts) {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('es-SV', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
}
