/**
 * js/views/home.js
 * Vista home — renderiza según rol del usuario.
 * Exporta: init(container, session)
 */

import { db } from '../firebase.js';
import { leer, actual, tecnicosActivos } from '../vivo.js';
import { leerStats, recalcularStats } from '../stats.js';
import { toast, escapeHtml, guardarConEspera } from '../ui.js';
import { META_CARACT, instalacionLograda, metas, cargarMetas } from '../metas.js';
import { DESTINO_CONSULTA } from '../transformadores.js';
import { areaVisible } from '../areas_ocultas.js';


export async function init(container, session) {
  const { role, asignacionActual } = session;
  const area    = asignacionActual?.area    || null;
  const destino = asignacionActual?.destino || null;

  if (role === 'tecnico') {
    __containerTec = container;
    if (!area) { renderNoAsignacion(container, session); }
    else if (area === 'Factibilidades') { abrirHomeFactibilidades(container, session); }
    else if (area === 'Mantenimiento') { abrirHomeMantenimiento(container, session); return; }
    else if (area === 'Caracterizacion' && destino === DESTINO_CONSULTA) {
      renderHomeConsulta(container, session);
      import('../revision_vehiculo.js').then(m => m.avisoInicio(container, session)).catch(() => {});
    }
    else {
      renderHomeTecnico(container, session, area, destino);
      if (area !== 'Reclamos') cargarDatosTecnico(session, area, destino);
      // Revisión de vehículo pendiente (Cambios, Caracterización, Reclamos): aviso arriba del Inicio
      // (avisoInicio no hace nada en las áreas sin revisión)
      import('../revision_vehiculo.js').then(m => m.avisoInicio(container, session)).catch(() => {});
    }
    cargarDespachosPendientesTecnico(session);
    return;
  }
  // Admin y asistente comparten inicio. El botón de refrescar de la barra
  // superior ya vuelve a abrir la vista, no hace falta otro listener aquí.
  if (role === 'admin' || role === 'asistente') {
    renderHomeOficina(container, session);
    return;
  }

  container.innerHTML = `<p style="color:var(--text-3);padding:24px">Rol no reconocido.</p>`;
}

// ── Despachos pendientes de aceptación (técnico) ──
let __pendientesTec = [];
let __containerTec = null;
let __unsubPendientes = null;   // cierra el listener al salir del home

// Escucha en TIEMPO REAL los despachos pendientes de este técnico.
// Así, cuando la asistente envía el despacho, la tarjeta aparece sola
// en el teléfono del técnico sin que él recargue nada.
function cargarDespachosPendientesTecnico(session) {
  // Cerrar un listener anterior si lo hubiera (evita duplicados y lecturas de más)
  if (__unsubPendientes) { try { __unsubPendientes(); } catch {} __unsubPendientes = null; }

  try {
    __unsubPendientes = db.collection('despachos_pendientes')
      .where('tecnicoRecibeUid', '==', session.uid)
      .onSnapshot(
        (snap) => {
          const antes = __pendientesTec.length;
          __pendientesTec = snap.docs.map(d=>({id:d.id,...d.data()}))
            .sort((a,b)=>(b.fecha?.seconds||0)-(a.fecha?.seconds||0));

          // Si llegó uno nuevo estando la app abierta, avisar
          if (__pendientesTec.length > antes && antes >= 0 && !snap.metadata.hasPendingWrites) {
            try { navigator.vibrate?.(200); } catch {}
          }

          if (__pendientesTec.length) intentarPintarPendientes(0);
          else document.getElementById('despachos-pend-tec')?.remove();
        },
        (err) => {
          console.warn('[home] Listener de despachos pendientes falló:', err);
        }
      );
  } catch(e) {
    console.warn('[home] No se pudieron cargar despachos pendientes:', e);
  }
}

// El router llama a esto al salir de la vista
export function cleanup() {
  if (__unsubPendientes) { try { __unsubPendientes(); } catch {} __unsubPendientes = null; }
  if (__cleanupFb) { try { __cleanupFb(); } catch {} __cleanupFb = null; }
}

// Factibilidades trabaja individual y con semáforo de días: su inicio vive en
// su propio módulo (no tiene pareja, meta por pareja ni bodega).
let __cleanupFb = null;
async function abrirHomeFactibilidades(container, session) {
  try {
    const m = await import('./factibilidades.js');
    if (__containerTec !== container || !container.isConnected) return;
    __cleanupFb = m.initHomeTecnico(container, session) || null;
    // Checklist de la moto pendiente: aviso arriba del Inicio
    import('../revision_vehiculo.js').then(rv => rv.avisoInicio(container, session)).catch(() => {});
  } catch (err) {
    console.warn('[home] Factibilidades:', err.message);
    renderNoAsignacion(container, session);
  }
}

// Mantenimiento no eléctrico: el encargado de la cuadrilla llena el resumen de
// la jornada; su inicio vive en su módulo (sin metas, pareja ni bodega).
async function abrirHomeMantenimiento(container, session) {
  try {
    const m = await import('./mantenimiento.js');
    if (__containerTec !== container || !container.isConnected) return;
    __cleanupFb = m.initHomeTecnico(container, session) || null;
  } catch (err) {
    console.warn('[home] Mantenimiento:', err.message);
    renderNoAsignacion(container, session);
  }
}

function intentarPintarPendientes(intento){
  if (!__pendientesTec.length) return;
  // Buscar el contenedor donde pintar: el primer .flex-col dentro del container del técnico
  let cont = null;
  if (__containerTec) {
    cont = __containerTec.querySelector('#home-despachos-slot') || __containerTec.querySelector('.flex-col') || __containerTec;
  }
  if (!cont) {
    if (intento < 20) return setTimeout(()=>intentarPintarPendientes(intento+1), 100);
    return;
  }
  renderDespachosPendientesTecnico(cont);
}

const CAMP_LABEL_HOME = { CAMBIOS:'Cambio de medidores', AMI:'AMI', Caracterizacion:'Caracterización', Reclamos:'Reclamos SIGET', ReclamosSIGET:'Reclamos SIGET', OTC:'OTC', Factibilidades:'Factibilidades', Mantenimiento:'Mantenimiento' };
const CAMP_COLOR_HOME = { CAMBIOS:'#2dd4bf', AMI:'#a78bfa', Caracterizacion:'#ef4444', Reclamos:'#fbbf24', ReclamosSIGET:'#fbbf24', OTC:'#60a5fa', Factibilidades:'#f472b6' };

function renderDespachosPendientesTecnico(cont) {
  document.getElementById('despachos-pend-tec')?.remove();
  const pendientes = __pendientesTec;
  if (!pendientes.length) return;

  const wrap = document.createElement('div');
  wrap.id = 'despachos-pend-tec';
  wrap.style.cssText = 'margin-bottom:18px';

  wrap.innerHTML = `
    <div class="flex-col gap-10">
      ${pendientes.map(p=>{
        const col = CAMP_COLOR_HOME[p.area] || '#fbbf24';
        const lbl = CAMP_LABEL_HOME[p.area] || p.area;
        const totalItems = (p.items||[]).reduce((a,i)=>a+(Number(i.cantidad)||0),0);
        return `
        <div style="background:linear-gradient(160deg,${col}24,rgba(255,255,255,.03));border:1px solid ${col}55;border-radius:18px;box-shadow:var(--sh-card);padding:16px;position:relative;overflow:hidden">
          <div style="position:absolute;top:0;left:0;width:100%;height:3px;background:${col}"></div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
            <div style="width:32px;height:32px;border-radius:9px;background:${col}22;display:flex;align-items:center;justify-content:center">
              <svg viewBox="0 0 24 24" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
            </div>
            <div style="flex:1">
              <div style="font-size:14px;font-weight:800">Material por recibir</div>
              <div style="font-size:11px;color:var(--text-4)">${escapeHtml(lbl)} · te lo entrega ${escapeHtml(p.entregadoPor||'bodega')}</div>
            </div>
            <div style="font-size:10px;font-weight:700;color:${col};background:${col}1a;border:1px solid ${col}44;padding:3px 10px;border-radius:20px">${totalItems} ${totalItems === 1 ? 'unidad' : 'unidades'}</div>
          </div>
          <div class="flex-col gap-4" style="margin-bottom:12px">
            ${(p.items||[]).map(m=>{
              const series = m.requiereSerial
                ? (m.modoSerial==='rango' && m.serialInicio
                    ? `<div style="font-size:10px;color:var(--text-4);font-family:monospace;margin-top:2px">Serie ${m.serialInicio} a ${m.serialFin}</div>`
                    : (m.seriales&&m.seriales.length ? `<div style="font-size:10px;color:var(--text-4);font-family:monospace;margin-top:2px">${m.seriales.join(', ')}</div>` : ''))
                : '';
              return `<div style="padding:7px 0;border-top:1px solid var(--border)">
                <div style="display:flex;justify-content:space-between;font-size:12px">
                  <span style="color:var(--text-2)">${escapeHtml(m.nombre||m.name||'—')}</span>
                  <span style="font-weight:700">${m.cantidad} ${escapeHtml(m.unit||'')}</span>
                </div>${series}
              </div>`;
            }).join('')}
          </div>
          <div style="display:flex;gap:8px">
            <button style="flex:1;height:44px;border-radius:12px;border:1px solid var(--border);background:transparent;color:#ef4444;font-size:13px;font-weight:700;cursor:pointer;font-family:'Outfit',sans-serif" onclick="window.__despachoPend_rechazar('${p.id}')">Rechazar</button>
            <button class="btn-marca" style="flex:2;height:44px;border-radius:12px;font-size:13px;cursor:pointer;font-family:'Outfit',sans-serif" onclick="window.__despachoPend_aceptar('${p.id}')">Aceptar material</button>
          </div>
        </div>`;
      }).join('')}
    </div>`;

  cont.insertBefore(wrap, cont.firstChild);

  window.__despachoPend_aceptar = (id)=>aceptarDespachoPendiente(id);
  window.__despachoPend_rechazar = (id)=>rechazarDespachoPendiente(id);
}

// Expande series de un item pendiente (rango o lista)
function __expandirSeriesPend(m){
  if (m.modoSerial==='rango' && m.serialInicio){
    const nI=parseInt(String(m.serialInicio).replace(/\D/g,''),10);
    const nF=parseInt(String(m.serialFin).replace(/\D/g,''),10);
    if(isNaN(nI)||isNaN(nF)||nF<nI||(nF-nI)>1000) return [];
    const prefix=String(m.serialInicio).replace(/\d+$/,'');
    const digits=String(nF).length;
    const out=[];
    for(let n=nI;n<=nF;n++) out.push(prefix+String(n).padStart(digits,'0'));
    return out;
  }
  return (m.seriales||[]).map(s=>String(s).trim()).filter(Boolean);
}

// También la usa el aviso de material de toda la app (js/aviso_material.js),
// que le pasa el despacho. Devuelve true si se aceptó.
export async function aceptarDespachoPendiente(id, pDado){
  const p = pDado || __pendientesTec.find(x=>x.id===id);
  if(!p) return false;
  const btn = document.querySelector(`#despachos-pend-tec button[onclick*="${id}"]`);
  if(!confirm('¿Confirmas que recibiste todo este material?')) return false;

  // Bloquear botones mientras procesa
  document.querySelectorAll('#despachos-pend-tec button').forEach(b=>b.disabled=true);

  try{
    // Si ya se aceptó (doble toque, otro teléfono con la misma cuenta), no
    // volver a descontar stock. Solo se bloquea si la lectura confirma que
    // ya no existe; si la lectura falla, se sigue como antes.
    let yaNoExiste = false;
    try { yaNoExiste = !(await db.collection('despachos_pendientes').doc(id).get()).exists; } catch {}
    if (yaNoExiste) {
      __pendientesTec = __pendientesTec.filter(x=>x.id!==id);
      document.querySelector(`#despachos-pend-tec button[onclick*="${id}"]`)?.closest('div[style*="border-radius:16px"]')?.remove();
      if(!__pendientesTec.length) document.getElementById('despachos-pend-tec')?.remove();
      document.querySelectorAll('#despachos-pend-tec button').forEach(b=>b.disabled=false);
      alert('Este despacho ya fue aceptado.');
      return true;
    }

    const session = JSON.parse(localStorage.getItem('innova_session') || '{}');
    const now = firebase.firestore.FieldValue.serverTimestamp();

    // Resolver quién acepta. Si la sesión guardada viene incompleta,
    // lo sacamos de Firebase Auth / Firestore para no guardar undefined.
    let uidTec    = session.uid || firebase.auth().currentUser?.uid || p.tecnicoRecibeUid || null;
    let nombreTec = session.displayName || '';
    if (!nombreTec && uidTec) {
      try {
        const uDoc = await db.collection('users').doc(uidTec).get();
        nombreTec = uDoc.data()?.displayName || '';
      } catch {}
    }
    if (!nombreTec) nombreTec = p.usuarioResponsable || 'Técnico';

    // 1. Crear la salida definitiva con constancia de aceptación
    const salidaData = {
      area: p.area || '',
      usuarioResponsable: p.usuarioResponsable || nombreTec,
      tecnicoRecibeUid: p.tecnicoRecibeUid || uidTec || null,
      parejaAcompanante: p.parejaAcompanante||'',
      parejaUid: p.parejaUid||null,
      usuarioRespAsignado: p.usuarioRespAsignado||'',
      empresaContratista: p.empresaContratista||'INNOVA',
      placaVehiculo: p.placaVehiculo||'',
      fechaEntrega: p.fechaEntrega||'',
      entregadoPor: p.entregadoPor||'',
      entregadoPorUid: p.entregadoPorUid||null,
      solicitudId: p.solicitudId||null,
      items: p.items||[],
      // Constancia de aceptación
      aceptadoPorTecnico: nombreTec,
      aceptadoPorUid: uidTec,
      fechaAceptacion: now,
      origenPendiente: id,
      fecha: now,
    };

    // Red de seguridad: Firestore rechaza cualquier campo undefined
    Object.keys(salidaData).forEach(k=>{ if(salidaData[k]===undefined) salidaData[k]=null; });

    // Todo en una sola escritura atómica (antes eran 5 pasos sueltos: con
    // mala señal podía quedar la salida sin descontar stock, o descontarse
    // dos veces si el técnico reintentaba). Primero se hacen las lecturas.
    const salidasCol = db.collection('kardex').doc('movimientos').collection('salidas');
    // Mismo id que el pendiente: si por algo se reintenta, no se duplica la
    // salida (las reglas no dejan al técnico sobrescribirla).
    const ref = salidasCol.doc(id);

    // Series a marcar como despachadas
    const seriesRefs = [];
    for(const m of (p.items||[])){
      if(!m.requiereSerial) continue;
      const lista = __expandirSeriesPend(m);
      if(!lista.length) continue;
      // Del servidor, no de la copia del teléfono: sin señal la copia puede no
      // tener las series y el material quedaría aceptado sin marcarlas.
      let snapSer;
      try{
        snapSer = await db.collection('kardex').doc('seriales').collection('items')
          .where('itemId','==',m.itemId).where('estado','==','disponible').get({ source: 'server' });
      }catch(e){
        console.warn('[home] Error leyendo series:',e);
        throw new Error('sin señal no se pueden revisar las series del medidor. Inténtalo cuando tengas conexión.');
      }
      const serSet = new Set(lista);
      snapSer.docs.filter(d=>serSet.has(String(d.data().serial).trim())).forEach(d=>seriesRefs.push(d.ref));
    }

    // La solicitud solo se puede pasar a "aprobado" si sigue pendiente (si
    // no, las reglas rechazarían toda la escritura).
    let solicitudPendiente = false;
    if(p.solicitudId){
      try{
        const sDoc = await db.collection('solicitudes_material').doc(p.solicitudId).get();
        solicitudPendiente = sDoc.exists && sDoc.data().estado === 'pendiente';
      }catch{}
    }

    const batch = db.batch();
    batch.set(ref, salidaData);
    for(const m of (p.items||[])){
      batch.update(db.collection('kardex').doc('inventario').collection('items').doc(m.itemId),
        // ultimaSalida: las reglas solo dejan bajar stock al aceptar ESTE despacho
        {stock: firebase.firestore.FieldValue.increment(-(Number(m.cantidad)||0)), ultimaSalida: ref.id});
    }
    if(solicitudPendiente){
      batch.update(db.collection('solicitudes_material').doc(p.solicitudId), {estado:'aprobado',salidaId:ref.id});
    }
    batch.delete(db.collection('despachos_pendientes').doc(id));
    // Un batch admite 500 operaciones: las series van en el mismo si caben;
    // si son demasiadas, las que sobran van después (como antes).
    const libres = 480 - (p.items||[]).length - 3;
    const marcaSerie = {estado:'despachado',salidaId:ref.id,fechaSalida:now,usuarioDespacho:p.usuarioResponsable||nombreTec||''};
    seriesRefs.slice(0, Math.max(0, libres)).forEach(r=>batch.update(r, marcaSerie));
    // Sin señal queda guardado en el teléfono y se avisa (antes se quedaba esperando)
    const guardado = await guardarConEspera(batch.commit());

    const resto = seriesRefs.slice(Math.max(0, libres));
    for(let i=0;i<resto.length;i+=400){
      const b2 = db.batch();
      resto.slice(i,i+400).forEach(r=>b2.update(r, marcaSerie));
      // Sin esperar: sin señal se quedaría colgado; Firestore lo manda en orden al volver
      b2.commit().catch(e=>console.warn('[home] Error marcando series:',e));
    }

    // 6. Actualizar UI
    __pendientesTec = __pendientesTec.filter(x=>x.id!==id);
    const card = document.querySelector(`#despachos-pend-tec button[onclick*="${id}"]`)?.closest('div[style*="border-radius:16px"]');
    if(card) card.remove();
    if(!__pendientesTec.length) document.getElementById('despachos-pend-tec')?.remove();

    alert(guardado === 'ok'
      ? 'Material aceptado correctamente. Queda registrado en tu historial.'
      : 'Material aceptado. Sin señal: quedó guardado en el teléfono y se enviará solo al volver la conexión.');
    return true;
  }catch(err){
    console.error('[home] Error al aceptar despacho:',err);
    alert('Error al aceptar: '+err.message);
    document.querySelectorAll('#despachos-pend-tec button').forEach(b=>b.disabled=false);
    return false;
  }
}

export async function rechazarDespachoPendiente(id, pDado){
  const p = pDado || __pendientesTec.find(x=>x.id===id);
  if(!p) return false;
  if(!confirm('¿Rechazar este material? Se le notificará a quien te lo entrega para corregir.')) return false;
  document.querySelectorAll('#despachos-pend-tec button').forEach(b=>b.disabled=true);
  try{
    await guardarConEspera(db.collection('despachos_pendientes').doc(id).delete());
    __pendientesTec = __pendientesTec.filter(x=>x.id!==id);
    const card = document.querySelector(`#despachos-pend-tec button[onclick*="${id}"]`)?.closest('div[style*="border-radius:16px"]');
    if(card) card.remove();
    if(!__pendientesTec.length) document.getElementById('despachos-pend-tec')?.remove();
    alert('Material rechazado. El despacho fue devuelto.');
    return true;
  }catch(err){
    console.error('[home] Error al rechazar:',err);
    alert('Error al rechazar: '+err.message);
    document.querySelectorAll('#despachos-pend-tec button').forEach(b=>b.disabled=false);
    return false;
  }
}

// ── Carga de datos técnico ────────────────────────
async function cargarDatosTecnico(session, area, destino) {
  try {
    // Compañeros — deben ser de la MISMA área y la MISMA pareja,
    // si no, se mezclan las "Pareja 2" de áreas distintas.
    let companeros = [];
    if (destino) {
      const snap = await db.collection('users')
        .where('asignacionActual.destino', '==', destino)
        .where('asignacionActual.area', '==', area)
        .where('active', '==', true).get();
      companeros = snap.docs
        .map(d => d.data())
        .map(u => u.displayName)
        .filter(n => n !== session.displayName);
    }

    // Órdenes de la pareja
    const col = area === 'CAMBIOS' ? 'cambios_ordenes'
              : area === 'Caracterizacion' ? 'caracterizacion_ordenes'
              : area === 'AMI' ? 'ami_ordenes'
              : 'otc_ordenes';
    const campo = (area === 'CAMBIOS' || area === 'Caracterizacion' || area === 'AMI') ? 'pareja' : 'tecnicoDestino';
    // Mismo listener que los paneles y mapas (js/vivo.js): abrir el inicio
    // varias veces al día ya no vuelve a leer todas las órdenes de la pareja.
    const ordenes = campo === 'pareja'
      ? await leer(`${col}|${destino}`, () => db.collection(col).where('pareja', '==', destino))
      : (await db.collection(col).where(campo, '==', destino).get()).docs.map(d => ({ id: d.id, ...d.data() }));

    // Caracterización lleva instalaciones Y retiros: cargar también los retiros
    let retiros = [];
    if (area === 'Caracterizacion') {
      try {
        retiros = await leer(`caracterizacion_retiros|${destino}`, () => db.collection('caracterizacion_retiros').where('pareja', '==', destino));
      } catch(e) { retiros = []; }
    }

    let total, aprobadas, pendientes, pct;
    if (area === 'Caracterizacion') {
      // Instalaciones hechas: 'por_confirmar' (marcada en campo) o 'confirmada' (ya aprobada)
      const instHechas = ordenes.filter(o => o.estado === 'por_confirmar' || o.estado === 'confirmada').length;
      const instPend   = ordenes.filter(o => o.estado !== 'por_confirmar' && o.estado !== 'confirmada' && o.estado !== 'no_hecha').length;
      const retHechos  = retiros.filter(r => r.estado === 'retirado' || r.estado === 'no_retirado').length;
      const retPend    = retiros.filter(r => r.estado !== 'retirado' && r.estado !== 'no_retirado').length;
      total      = ordenes.length + retiros.length;
      aprobadas  = instHechas + retHechos;
      pendientes = instPend + retPend;
      pct        = total ? Math.round((aprobadas / total) * 100) : 0;
    } else if (area === 'AMI') {
      total      = ordenes.length;
      aprobadas  = ordenes.filter(o => o.estadoCampo === 'aprobada' || o.estadoCampo === 'hecha').length;
      pendientes = ordenes.filter(o => !o.estadoCampo).length;
      pct        = total ? Math.round((aprobadas / total) * 100) : 0;
    } else {
      total      = ordenes.length;
      aprobadas  = ordenes.filter(o => o.estadoCampo === 'aprobada').length;
      pendientes = ordenes.filter(o => !o.estadoCampo).length;
      pct        = total ? Math.round((aprobadas / total) * 100) : 0;
    }

    // ── Meta del día ──────────────────────────────────
    // Cambios y Caracterización: js/metas.js (las cambia la oficina en Productividad) · AMI: ami_config
    try {
      await cargarMetas();
      const claveHoy = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
      const esDeHoy = (ts) => { const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null); if (!d) return false; return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` === claveHoy; };
      const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

      if (area === 'Caracterizacion') {
        // Dos metas separadas, las mismas de la pantalla de Caracterización
        // (js/metas.js). Instalación = lograda en algún punto: las órdenes
        // cerradas solo con visitas no cuentan (antes sí, y el Inicio mostraba
        // más instalaciones y otra meta que Caracterización).
        const META_INST = META_CARACT.instalaciones, META_RET = META_CARACT.retiros;
        const instHoy = ordenes.filter(o => instalacionLograda(o) && esDeHoy(o.fechaHecha)).length;
        const retHoy = retiros.filter(r => (r.estado === 'retirado' || r.estado === 'no_retirado') && esDeHoy(r.fechaHecho)).length;
        const pctInst = Math.min(100, Math.round((instHoy / META_INST) * 100));
        const pctRet  = Math.min(100, Math.round((retHoy / META_RET) * 100));
        // Reemplazar SOLO la parte de meta (no la identidad ni cuadrilla)
        const metaInner = document.getElementById('meta-inner');
        if (metaInner) {
          const anillo = (n, m, pc, t) => `<div class="md-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="md-trk" cx="50" cy="50" r="42" pathLength="100"/><circle class="md-prg" cx="50" cy="50" r="42" pathLength="100" style="--p:${pc}"/></svg><b>${n}<small>/${m}</small></b><span>${t}</span></div>`;
          const faltan = [META_INST - instHoy > 0 ? `${META_INST - instHoy} instalaciones` : '', META_RET - retHoy > 0 ? `${META_RET - retHoy} retiros` : ''].filter(Boolean);
          metaInner.innerHTML = `<div class="md-rings">${anillo(instHoy, META_INST, pctInst, 'Instalaciones')}${anillo(retHoy, META_RET, pctRet, 'Retiros')}</div>
            <div class="md-sub">${faltan.length ? `Faltan ${faltan.join(' y ')}` : 'Meta alcanzada'}</div>`;
        }
      } else {
        let meta = 0, hechasHoy = 0;
        if (area === 'CAMBIOS') {
          meta = metas().cambios;
          hechasHoy = ordenes.filter(o => (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') && esDeHoy(o.fechaHecha)).length;
        } else if (area === 'AMI') {
          try {
            const cfg = await db.collection('ami_config').doc('metas').get();
            const metas = cfg.exists ? (cfg.data().parejas || {}) : {};
            meta = Number(metas[destino] || 0);
          } catch(e) { meta = 0; }
          hechasHoy = ordenes.filter(o => (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada') && esDeHoy(o.fechaHecha)).length;
        }
        if (meta > 0) {
          const pctMeta = Math.min(100, Math.round((hechasHoy / meta) * 100));
          setTxt('meta-frac', `${hechasHoy} / ${meta}`);
          setTxt('meta-sub', hechasHoy >= meta ? 'Meta alcanzada' : `Faltan ${meta - hechasHoy} para la meta`);
          const mbar = document.getElementById('meta-bar');
          if (mbar) mbar.style.width = pctMeta + '%';
          document.getElementById('md-gauge')?.style.setProperty('--p', pctMeta);
          setTxt('meta-sub', hechasHoy >= meta ? 'Meta alcanzada' : `Vas al ${pctMeta}% · faltan ${meta - hechasHoy} para la meta`);
        } else {
          setTxt('meta-frac', `${hechasHoy}`);
          setTxt('meta-sub', 'Sin meta configurada · hechas hoy');
          const mbar = document.getElementById('meta-bar');
          if (mbar) mbar.style.width = '0%';
        }
      }
    } catch(e) { /* si algo falla, la tarjeta muestra los valores por defecto */ }

    // Actualizar chips
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setVal('stat-pendientes', pendientes);
    setVal('stat-hechas',     aprobadas);
    setVal('stat-total',      total);

    // Actualizar barra de progreso total y el número grande de avance
    const bar = document.getElementById('prog-total-bar');
    const pctEl = document.getElementById('prog-total-pct');       // número grande arriba
    const subEl = document.getElementById('prog-total-sub');
    const barPct = document.getElementById('prog-total-bar-pct');  // % junto a la barra
    if (bar)   bar.style.width   = pct + '%';
    if (pctEl) pctEl.innerHTML   = `${aprobadas}<small> / ${total} órdenes</small>`;
    if (subEl) subEl.textContent = `${pct}% completado · ${pendientes} pendientes`;
    if (barPct) barPct.textContent = pct + '%';

    // Actualizar compañeros
    const compRow = document.getElementById('companeros-row');
    if (compRow) {
      compRow.textContent = companeros.length
        ? `Con ${companeros.join(', ')}`
        : 'Sin compañero asignado hoy';
    }
    pintarLineaDelDia(area, ordenes, retiros, pendientes);
  } catch(err) {
    console.warn('[home] Error cargando datos técnico:', err);
  }
}

// ── Carga datos admin ─────────────────────────────
async function cargarDatosAdmin(session) {
  try {
    let stats = await leerStats();
    // Si no existe el documento aún, lo calculamos una vez
    if (!stats) stats = await recalcularStats();
    if (!stats) return;

    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setVal('m-stat-cm',    stats.cmHechasHoy       ?? '—');
    setVal('m-stat-otc',   stats.otcActivas        ?? '—');
    setVal('m-stat-alert', stats.solicitudesPendientes ?? '—');

    renderIndicadorCorte(stats.cmSinActualizar ?? 0);
  } catch(err) {
    console.warn('[home] Error cargando datos admin:', err);
    renderIndicadorCorte(0);
  }
}

// ── Carga datos asistente ─────────────────────────
async function cargarDatosAsistente(session) {
  try {
    let stats = await leerStats();
    if (!stats) stats = await recalcularStats();
    if (!stats) return;

    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setVal('a-stat-cm',  stats.cmHechasHoy       ?? '—');
    setVal('a-stat-otc', stats.otcActivas        ?? '—');
    setVal('a-stat-sol', stats.solicitudesPendientes ?? '—');

    renderIndicadorCorte(stats.cmSinActualizar ?? 0);
  } catch(err) {
    console.warn('[home] Error cargando datos asistente:', err);
    renderIndicadorCorte(0);
  }
}

// ── Indicador corte del 15 ────────────────────────
function renderIndicadorCorte(sinActualizar) {
  const el = document.getElementById('indicador-corte');
  if (!el) return;

  const hoy  = new Date();
  const dia  = hoy.getDate();
  const mes  = hoy.getMonth();
  const anio = hoy.getFullYear();

  const corte = dia <= 15
    ? new Date(anio, mes, 15)
    : new Date(anio, mes + 1, 15);

  const diasFaltan = Math.ceil((corte - hoy) / (1000 * 60 * 60 * 24));

  let color, bg, border, label;
  if (diasFaltan >= 11) {
    color = 'var(--ok)'; bg = 'rgba(34,197,94,.06)'; border = 'rgba(34,197,94,.15)'; label = 'Al día';
  } else if (diasFaltan >= 4) {
    color = '#fbbf24'; bg = 'rgba(245,158,11,.06)'; border = 'rgba(245,158,11,.2)'; label = 'Atención';
  } else {
    color = '#ef4444'; bg = 'rgba(239,68,68,.06)'; border = 'rgba(239,68,68,.2)'; label = diasFaltan === 0 ? '¡Hoy es el corte!' : 'Urgente';
  }

  const corteStr = corte.toLocaleDateString('es-SV', { day:'numeric', month:'long' });

  el.innerHTML = `
    <div style="background:${bg};border:1px solid ${border};border-radius:var(--radius);padding:14px 16px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
        <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-4)">Corte del 15 · ${corteStr}</div>
        <div style="font-size:10px;font-weight:700;color:${color};background:${bg};border:1px solid ${border};border-radius:8px;padding:3px 8px">${label}</div>
      </div>
      <div style="display:flex;align-items:baseline;gap:6px">
        <div style="font-size:28px;font-weight:800;color:${color};letter-spacing:-.02em">${diasFaltan}</div>
        <div style="font-size:13px;color:var(--text-3);font-weight:500">día${diasFaltan !== 1 ? 's' : ''} restantes</div>
        ${sinActualizar === null ? `<div style="margin-left:auto;font-size:11px;color:var(--text-4)">Calculando…</div>`
          : sinActualizar > 0 ? `<div style="margin-left:auto;font-size:12px;font-weight:700;color:${diasFaltan < 4 ? '#ef4444' : '#fbbf24'}">${sinActualizar} sin actualizar</div>`
          : `<div style="margin-left:auto;font-size:12px;font-weight:600;color:var(--ok)">&#10003; Todo actualizado</div>`}
      </div>
    </div>
  `;
}

// ── Home Técnico ──────────────────────────────────
function renderHomeReclamos(container, session) {
  const hoy = new Date().toLocaleDateString('es-SV', { weekday:'long', day:'numeric', month:'long' });
  const fechaLabel = hoy.charAt(0).toUpperCase() + hoy.slice(1);
  const fechaCorta = new Date().toLocaleDateString('es-SV', { day:'numeric', month:'short' });

  container.innerHTML = `
    <div class="ds-view anim-up">
      <div id="home-despachos-slot"></div>

      <!-- Tarjeta protagonista de identidad -->
      <div class="ds-pcard rc" style="margin-bottom:24px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div>
            <div style="font-size:18px;font-weight:700;color:#fff;line-height:1.1">${escapeHtml(session.displayName)}</div>
            <div style="font-size:13px;color:rgba(255,255,255,.75);margin-top:3px">Reclamos SIGET</div>
          </div>
          <div class="ds-pcard-badge">${fechaCorta}</div>
        </div>
      </div>

      <div class="ds-sec">Accesos rápidos</div>
      <div class="ds-acts" style="grid-template-columns:repeat(2,1fr)">
        <div class="ds-act" onclick="window.__router.navigateTo('reclamos')" style="padding:20px 10px">
          <div><svg viewBox="0 0 24 24" fill="none" stroke="var(--rc-light)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="22" height="22"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></div>
          <div class="ds-act-t" style="font-size:13px;margin-top:11px">Mis órdenes</div>
        </div>
        <div class="ds-act" onclick="window.__router.navigateTo('bodega')" style="padding:20px 10px">
          <div><svg viewBox="0 0 24 24" fill="none" stroke="var(--rc-light)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="22" height="22"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>
          <div class="ds-act-t" style="font-size:13px;margin-top:11px">Bodega</div>
        </div>
      </div>

    </div>`;
}

function iniciales(nombre) {
  const p = String(nombre || '').trim().split(/\s+/);
  if (!p.length || !p[0]) return '?';
  return ((p[0][0] || '') + (p.length > 1 ? p[1][0] : '')).toUpperCase();
}

// Caracterización, solo consulta de transformadores: sin órdenes, meta ni pareja
function renderHomeConsulta(container, session) {
  const fecha = new Date().toLocaleDateString('es-SV', { day: 'numeric', month: 'short' });
  container.innerHTML = `
    <div class="ds-view anim-up">
      <div id="home-despachos-slot"></div>
      <div class="ds-pcard cr" style="margin-bottom:20px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px">
          <div>
            <div style="font-size:18px;font-weight:700;color:#fff;line-height:1.1">${escapeHtml(session.displayName)}</div>
            <div style="font-size:13px;color:rgba(255,255,255,.75);margin-top:3px">Caracterización · Consulta de transformadores</div>
          </div>
          <div class="ds-pcard-badge" style="white-space:nowrap;flex-shrink:0">${fecha}</div>
        </div>
        <div style="font-size:13px;color:rgba(255,255,255,.8);line-height:1.5">Busca un transformador por su código (CT o DS) o mira los más cercanos a donde estás, y llega con Google Maps.</div>
        <button class="btn-primary full" id="home-ir-consulta" style="margin-top:16px;background:#fff;color:#7a2825">Buscar transformador</button>
      </div>
    </div>`;
  container.querySelector('#home-ir-consulta').onclick = () => window.__router.navigateTo('caracterizacion');
}

// "Tu día" del inicio del técnico (rediseño Mi día): lo hecho hoy por hora y
// lo que falta, con un botón para seguir la ruta en el mapa.
function pintarLineaDelDia(area, ordenes, retiros, pendientes) {
  const tl = document.getElementById('md-tl');
  if (!tl) return;
  const fecha = ts => { const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null); return d && !isNaN(d) ? d : null; };
  const hoy = new Date().toDateString();
  const horas = [];
  if (area === 'Caracterizacion') {
    ordenes.forEach(o => { const d = fecha(o.fechaHecha); if (d && d.toDateString() === hoy && instalacionLograda(o)) horas.push(d); });
    retiros.forEach(r => { const d = fecha(r.fechaHecho); if (d && d.toDateString() === hoy && (r.estado === 'retirado' || r.estado === 'no_retirado')) horas.push(d); });
  } else {
    ordenes.forEach(o => { const d = fecha(o.fechaHecha); if (d && d.toDateString() === hoy && (o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada')) horas.push(d); });
  }
  horas.sort((a, b) => a - b);
  const hm = d => d.toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' });
  const ico = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" width="15" height="15">${d}</svg>`;
  const IC = { check: '<polyline points="20 6 9 17 4 12"/>', lista: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/>', mapa: '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/>' };
  const rutaMapa = area === 'Caracterizacion' ? 'caracterizacion_mapa' : area === 'AMI' ? 'ami_mapa' : 'mapa';
  // Barras por hora, de 7 a. m. a 4 p. m.
  let barras = '';
  if (horas.length) {
    const cuenta = Array.from({ length: 10 }, (_, i) => horas.filter(d => d.getHours() === 7 + i).length);
    const max = Math.max(1, ...cuenta), ahora = new Date().getHours();
    barras = `<div class="md-barras">${cuenta.map((n, i) => `<i class="${7 + i === ahora ? 'on' : n ? 'hay' : ''}" style="height:${n ? Math.round(n / max * 80) + 20 : 8}%"></i>`).join('')}</div>
      <div class="md-barras-h">${cuenta.map((_, i) => `<span>${((7 + i - 1) % 12) + 1}</span>`).join('')}</div>`;
  }
  const items = [];
  if (horas.length) {
    items.push({ h: hm(horas[0]), c: 'ok', i: IC.check, t: 'Primera del día', s: 'Arrancaste la ruta' });
    items.push({ h: hm(horas[horas.length - 1]), c: 'ac', i: IC.lista, t: `${horas.length} ${horas.length === 1 ? 'hecha' : 'hechas'} hoy`, s: `La última a las ${hm(horas[horas.length - 1])}`, x: barras });
  }
  items.push({ h: 'Ahora', c: 'ne', i: IC.mapa, t: pendientes ? `${pendientes} ${pendientes === 1 ? 'pendiente' : 'pendientes'}` : 'Sin pendientes',
    s: horas.length ? (pendientes ? 'Sigue con tu ruta' : 'Terminaste lo asignado') : 'Todavía no hay órdenes hechas hoy',
    x: pendientes ? `<button class="md-seguir" onclick="window.__router.navigateTo('${rutaMapa}')">Seguir con la ruta</button>` : '' });
  tl.innerHTML = items.map((it, k) => `<div class="md-tl-it">
      <div class="md-tl-h">${it.h}</div>
      <div class="md-tl-eje"><span class="md-tl-ic ${it.c}">${ico(it.i)}</span>${k < items.length - 1 ? '<i></i>' : ''}</div>
      <div class="md-tl-tx"><b>${it.t}</b><span>${it.s}</span>${it.x || ''}</div>
    </div>`).join('');
}

function renderHomeTecnico(container, session, area, destino) {
  // Reclamos SIGET: home simple (solo registro, sin panel de órdenes/pareja)
  if (area === 'Reclamos') {
    return renderHomeReclamos(container, session);
  }

  const isCambios   = area === 'CAMBIOS';
  const isCaract    = area === 'Caracterizacion';
  const isAMI       = area === 'AMI';
  const color       = isCambios ? 'cm' : isCaract ? 'cr' : isAMI ? 'am' : 'otc';
  const accentColor = isCambios ? '#2dd4bf' : isCaract ? '#ef4444' : isAMI ? '#a78bfa' : '#60a5fa';
  const rgbAccent   = isCambios ? '13,148,136' : isCaract ? '239,68,68' : isAMI ? '139,92,246' : '37,99,235';
  const areaLabel   = CAMP_LABEL_HOME[area] || 'Órdenes de campo';
  // Rutas de las vistas según el área (para los accesos rápidos)
  const rutaOrdenes = isCaract ? 'caracterizacion' : isAMI ? 'ami' : 'cambios';
  const rutaMapa    = isCaract ? 'caracterizacion_mapa' : isAMI ? 'ami_mapa' : 'mapa';
  // Degradado de la tarjeta premium según el área
  const gradA = isCambios ? '#2dd4bf' : isCaract ? '#f87171' : isAMI ? '#6d54c8' : '#5b8def';
  const gradB = isCambios ? '#1a9e94' : isCaract ? '#c2443f' : isAMI ? '#4f3a9e' : '#3f63b0';
  const gradC = isCambios ? '#0f5f5a' : isCaract ? '#7a2825' : isAMI ? '#332363' : '#26386e';
  const gradShadow = isCambios ? 'rgba(45,212,191,.4)' : isCaract ? 'rgba(239,68,68,.4)' : isAMI ? 'rgba(109,84,200,.5)' : 'rgba(96,165,250,.4)';
  const accentGlass = isCambios ? 'rgba(45,212,191,.15)' : isCaract ? 'rgba(239,68,68,.15)' : isAMI ? 'rgba(139,92,246,.15)' : 'rgba(96,165,250,.15)';

  const hoy = new Date().toLocaleDateString('es-SV', { weekday:'long', day:'numeric', month:'long' });
  const fechaLabel = hoy.charAt(0).toUpperCase() + hoy.slice(1);
  const fechaCorta = new Date().toLocaleDateString('es-SV', { day:'numeric', month:'short' });

  container.innerHTML = `
    <style>
      /* Solo lo dinámico por área que no puede ser clase fija */
      .dtec-camp-${color}{color:${accentColor}}
      .dtec-crew-${color} .companero-chip.self{background:${accentGlass};color:${accentColor};font-weight:600}
      .dtec-act-ic-${color}{color:${accentColor}}
    </style>

    <div class="ds-view anim-up">
      <div id="home-despachos-slot"></div>

      <!-- Mi día (rediseño): medidor de la meta de hoy + compañero -->
      <div class="md-hero" id="meta-card">
        <div class="md-lbl">Meta de hoy · ${escapeHtml(area === 'CAMBIOS' ? 'Cambios' : area === 'Caracterizacion' ? 'Caracterización' : area)}${destino ? ` · ${escapeHtml(destino)}` : ''}</div>
        <div id="meta-inner">
          <div class="md-gauge">
            <svg viewBox="0 0 200 112" aria-hidden="true"><path class="md-trk" d="M16 102 A84 84 0 0 1 184 102" pathLength="100"/><path class="md-prg" id="md-gauge" d="M16 102 A84 84 0 0 1 184 102" pathLength="100" style="--p:0"/></svg>
            <div class="md-num" id="meta-frac">—</div>
          </div>
          <div class="md-sub" id="meta-sub">Cargando…</div>
          <i id="meta-bar" hidden></i>
        </div>
        <div class="md-chip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg><span id="companeros-row">Cargando…</span></div>
      </div>

      <div class="ds-sec" style="margin-top:22px">Tu día</div>
      <div class="md-tl ds-card" id="md-tl"><div class="md-tl-vacio">Cargando…</div></div>

      <div class="ds-acts" style="margin:22px 0 28px">
        <div class="ds-act" onclick="window.__router.navigateTo('${rutaOrdenes}')">
          <div class="dtec-act-ic-${color}"><svg viewBox="0 0 24 24" fill="none" stroke="${accentColor}" stroke-width="1.8" stroke-linecap="round" width="20" height="20"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></div>
          <div class="ds-act-t">Órdenes</div>
        </div>
        <div class="ds-act" onclick="window.__router.navigateTo('${rutaMapa}')">
          <div class="dtec-act-ic-${color}"><svg viewBox="0 0 24 24" fill="none" stroke="${accentColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg></div>
          <div class="ds-act-t">Mapa</div>
        </div>
        <div class="ds-act" onclick="window.__router.navigateTo('bodega')">
          <div class="dtec-act-ic-${color}"><svg viewBox="0 0 24 24" fill="none" stroke="${accentColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>
          <div class="ds-act-t">Bodega</div>
        </div>
        <div class="ds-act" onclick="window.__abrirDevolucion()">
          <div class="dtec-act-ic-${color}"><svg viewBox="0 0 24 24" fill="none" stroke="${accentColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 01-4 4H4"/></svg></div>
          <div class="ds-act-t">Devolver</div>
        </div>
      </div>

      <div class="ds-sec">Avance total de la pareja</div>
      <div class="ds-card" style="margin-bottom:24px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px">
          <div class="ds-num-md" id="prog-total-pct" style="color:var(--text)">—</div>
          <div style="font-size:15px;font-weight:600;color:${accentColor}" id="prog-total-bar-pct">—</div>
        </div>
        <div class="ds-bar"><i id="prog-total-bar" class="${color}"></i></div>
        <div class="ds-lbl" style="margin-top:9px;font-size:12px"><span id="prog-total-sub">Cargando…</span></div>
      </div>

      <div class="ds-mini" style="margin-bottom:26px">
        <div class="ds-m"><div class="ds-num-md" id="stat-pendientes" style="color:#fbbf24">—</div><div class="ds-lbl-sm" style="margin-top:4px">Pendientes</div></div>
        <div class="ds-m"><div class="ds-num-md" id="stat-hechas" style="color:#22c55e">—</div><div class="ds-lbl-sm" style="margin-top:4px">Hechas</div></div>
        <div class="ds-m"><div class="ds-num-md" id="stat-total">—</div><div class="ds-lbl-sm" style="margin-top:4px">Total</div></div>
      </div>

    </div>
  `;
}

// ── Inicio de oficina (admin / asistente) ─────────
const AREA_INFO_HOME = {
  CAMBIOS:         { label: 'Cambios',         color: '#2dd4bf', rgb: '45,212,191',  ruta: 'cambios', cls: 'cm' },
  Caracterizacion: { label: 'Caracterización', color: '#ef4444', rgb: '239,68,68',   ruta: 'caracterizacion', cls: 'cr' },
  AMI:             { label: 'AMI',             color: '#a78bfa', rgb: '167,139,250', ruta: 'ami', cls: 'am' },
  Reclamos:        { label: 'Reclamos SIGET',  color: '#fbbf24', rgb: '251,191,36',  ruta: 'reclamos', cls: 'rc' },
  Factibilidades:  { label: 'Factibilidades',  color: '#f472b6', rgb: '244,114,182', ruta: 'factibilidades', cls: 'fb', individual: true },
  Mantenimiento:   { label: 'Mantenimiento',   color: '#fb8c5a', rgb: '251,140,90',  ruta: 'mantenimiento', cls: 'mn', individual: true },
  OTC:             { label: 'OTC',             color: '#60a5fa', rgb: '96,165,250',  ruta: null, cls: 'otc' },
};
const ORDEN_AREAS = ['CAMBIOS', 'Caracterizacion', 'AMI', 'Reclamos', 'Factibilidades', 'Mantenimiento', 'OTC'];

const IC_HOME = {
  CAMBIOS:  '<circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  Caracterizacion: '<path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
  AMI:      '<path d="M4.9 16.1a10 10 0 010-8.2M7.8 13.8a6 6 0 010-3.6M19.1 7.9a10 10 0 010 8.2M16.2 10.2a6 6 0 010 3.6"/><circle cx="12" cy="12" r="2"/>',
  Reclamos: '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  Factibilidades: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2h9"/>',
  Mantenimiento: '<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>',
  camion:   '<path d="M4 17H2v-5h9V7h5.5l3.5 5h1a1 1 0 011 1v4h-1"/><path d="M8.5 17h7"/><path d="M13 7v5h7"/><circle cx="6.2" cy="17.5" r="2.2"/><circle cx="17.8" cy="17.5" r="2.2"/>',
  bodega:   '<path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  usuarios: '<path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/>',
  devolver: '<polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 01-4 4H4"/>',
};
const icHome = (k, color, n = 20) => `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${IC_HOME[k]}</svg>`;

function saludo() {
  const h = new Date().getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}
function fechaLarga() {
  const t = new Date().toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// Lo que falta revisar en cada área. Solo se leen los documentos en ese
// estado (no colecciones completas), con tope para no gastar lecturas.
const TOPE_REVISION = 300;
const REVISION = [
  { area: 'CAMBIOS',         col: 'cambios_ordenes',         campo: 'estadoCampo', valor: 'hecha',         txt: 'por aprobar' },
  { area: 'Caracterizacion', col: 'caracterizacion_ordenes', campo: 'estado',      valor: 'por_confirmar', txt: 'por confirmar' },
  { area: 'AMI',             col: 'ami_ordenes',             campo: 'estadoCampo', valor: 'hecha',         txt: 'por confirmar' },
].filter(r => areaVisible(r.area));

function renderHomeOficina(container, session) {
  const esAdmin = session.role === 'admin';
  const tile = (id, ruta, cls, titulo, icono, sub) => `
    <div class="hm-tile" onclick="window.__router.navigateTo('${ruta}')">
      <div class="hm-ic ${cls}">${icono}</div>
      <div style="min-width:0;flex:1">
        <div class="hm-tile-t">${titulo}</div>
        <div class="hm-tile-s" id="${id}">${sub}</div>
      </div>
    </div>`;

  container.innerHTML = `
    <div class="ds-view anim-up">
      <div style="margin-bottom:18px">
        <div style="font-size:13px;color:var(--text-3)">${saludo()},</div>
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15;margin-top:2px">${escapeHtml(session.displayName || '')}</div>
        <div style="font-size:12px;color:var(--text-4);margin-top:4px">${fechaLarga()} · ${esAdmin ? 'Administrador' : 'Asistente'}</div>
      </div>

      <div id="aviso-solicitudes"></div>

      <!-- En vivo (rediseño): lo hecho hoy por hora, por revisar, en campo,
           lo último que pasó y cómo va cada pareja. -->
      <div class="ev-grid">
        <div class="ev-hecho ds-card">
          <div class="ev-cab">
            <div><div class="ev-lbl">Hecho hoy</div><div class="ev-big" id="ev-total">—<small> órdenes</small></div></div>
            <span class="ev-pill" id="ev-hora"></span>
          </div>
          <div class="ev-barras" id="ev-barras"></div>
          <div class="ev-areas" id="ev-areas"></div>
        </div>
        <div class="ev-kpis">
          <div class="ev-kpi ds-card warn" onclick="window.__router.navigateTo('areas')">
            <div class="ev-lbl">Por revisar</div>
            <div class="ev-kpi-n" id="hm-rev-total">—</div>
            <div class="ev-kpi-s" id="hm-rev-sub">Cargando…</div>
          </div>
          <div class="ev-kpi ds-card" onclick="window.__router.navigateTo('usuarios')">
            <div class="ev-lbl">En campo</div>
            <div class="ev-kpi-n" id="ev-campo-n">—<small> técnicos</small></div>
            <div class="ev-kpi-s" id="hm-campo">Cargando…</div>
          </div>
        </div>
      </div>
      <div class="ev-grid2">
        <div class="ds-card ev-feed"><div class="ev-h3">Ahora mismo</div><div id="ev-feed"><div class="ev-vacio">Cargando…</div></div></div>
        <div class="ds-card ev-parejas"><div class="ev-h3">Parejas en campo</div><div id="ev-parejas"><div class="ev-vacio">Cargando…</div></div></div>
      </div>

      <div class="ds-sec">Áreas</div>
      <div class="hm-grid" style="margin-bottom:22px">
        ${['CAMBIOS', 'Caracterizacion', 'AMI', 'Reclamos', 'Factibilidades', 'Mantenimiento'].filter(areaVisible).map(a => {
          const i = AREA_INFO_HOME[a];
          return tile('hm-sub-' + a, i.ruta, i.cls, i.label, icHome(a, '#fff'),
            a === 'Reclamos' ? 'Bitácora de órdenes' : a === 'Factibilidades' ? 'Semáforo de días hábiles'
              : a === 'Mantenimiento' ? 'Jornadas en subestaciones' : '<span class="hm-cargando">…</span>');
        }).join('')}
      </div>

      <div class="ds-sec">Gestión</div>
      <div class="hm-grid" style="margin-bottom:24px">
        ${tile('hm-sub-bodega', 'bodega', 'bod', 'Bodega', icHome('bodega', '#fff'), 'Inventario y despachos')}
        ${tile('hm-sub-usuarios', 'usuarios', 'us', 'Usuarios', icHome('usuarios', '#fff'), 'Gestión y asignación')}
        ${tile('hm-sub-revisiones', 'revisiones', 'cm', 'Revisión de vehículos', icHome('camion', '#fff'), 'Todas las áreas, antes de salir')}
      </div>

      <div class="ds-sec" style="display:flex;align-items:center">Personal de hoy
        <span style="margin-left:auto;font-size:11px;font-weight:600;color:var(--text-3);cursor:pointer;text-transform:none;letter-spacing:0" onclick="window.__router.navigateTo('usuarios')">Asignar</span>
      </div>
      <div id="personal-hoy"><div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div></div>
    </div>
  `;

  pintarAvisoSolicitudes();
  cargarRevisiones();
  cargarPersonalHoy();
  cargarEnVivo();
}

// ── En vivo: lo hecho hoy en todas las áreas ──────
// Solo se leen los documentos cerrados HOY (consultas por fecha), no las
// colecciones completas.
const FUENTES_VIVO = [
  { area: 'CAMBIOS',         col: 'cambios_ordenes',         fecha: 'fechaHecha', ok: o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada', quien: o => o.parejaDelDia?.length ? null : o.hechaPor, txt: o => `marcó ${o.wo ? 'WO ' + o.wo : 'NC ' + (o.nc || '')} como realizada` },
  { area: 'Caracterizacion', col: 'caracterizacion_ordenes', fecha: 'fechaHecha', ok: o => o.estado === 'por_confirmar' || o.estado === 'confirmada', txt: o => `instaló en NC ${o.nc || o.ncTitular || ''}` },
  { area: 'Caracterizacion', col: 'caracterizacion_retiros', fecha: 'fechaHecho', ok: o => o.estado === 'retirado' || o.estado === 'no_retirado', txt: o => o.estado === 'retirado' ? 'registró un retiro' : 'marcó un retiro como no retirado' },
  { area: 'Factibilidades',  col: 'factibilidades_ordenes',  fecha: 'fechaHecha', ok: o => !!o.resultado, txt: o => `cerró la factibilidad ${o.orden || o.nc || ''}`.trim(), porTec: true },
  { area: 'Reclamos',        col: 'reclamos_siget',          fecha: 'fecha',      ok: () => true, txt: o => `registró ${o.wo ? 'WO ' + o.wo : 'un reclamo'}`, porTec: true },
];
async function cargarEnVivo() {
  const ini = new Date(); ini.setHours(0, 0, 0, 0);
  const desde = firebase.firestore.Timestamp.fromDate(ini);
  const toD = ts => ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
  const eventos = [];
  await Promise.all(FUENTES_VIVO.filter(f => areaVisible(f.area)).map(f =>
    db.collection(f.col).where(f.fecha, '>=', desde).limit(600).get().then(snap => {
      snap.docs.forEach(d => {
        const o = d.data(); const t = toD(o[f.fecha]);
        if (!t || !f.ok(o)) return;
        const quien = f.porTec ? (o.hechaPor || o.tecnicoNombre || o.asignadoNombre || '') : (o.pareja || o.hechaPor || '');
        eventos.push({ area: f.area, t, quien, txt: f.txt(o), pareja: f.porTec ? (o.hechaPor || o.tecnicoNombre || o.asignadoNombre || '—') : (o.pareja || '—') });
      });
    }).catch(e => console.warn('[home] en vivo', f.col, e.message))));
  if (!document.getElementById('ev-total')) return;   // ya salió del inicio

  const total = eventos.length;
  document.getElementById('ev-total').innerHTML = `${total}<small> ${total === 1 ? 'orden' : 'órdenes'}</small>`;
  const ahora = new Date();
  const ultimaHora = eventos.filter(e => ahora - e.t < 3600000).length;
  document.getElementById('ev-hora').textContent = ultimaHora ? `${ultimaHora} en la última hora` : 'Nada en la última hora';
  // Barras por hora (6 a. m. a 6 p. m.)
  const horas = Array.from({ length: 13 }, (_, i) => 6 + i);
  const cuenta = horas.map(h => eventos.filter(e => e.t.getHours() === h).length);
  const max = Math.max(1, ...cuenta);
  document.getElementById('ev-barras').innerHTML = `<div class="ev-bars">${cuenta.map((n, i) => `<i class="${horas[i] === ahora.getHours() ? 'on' : n ? 'hay' : ''}" style="height:${n ? Math.round(n / max * 85) + 15 : 4}%" title="${n} a las ${((horas[i] + 11) % 12) + 1}"><span>${n || ''}</span></i>`).join('')}</div>
    <div class="ev-bars-h">${horas.map(h => `<span>${((h + 11) % 12) + 1}</span>`).join('')}</div>`;
  // Por área
  const porArea = {};
  eventos.forEach(e => { porArea[e.area] = (porArea[e.area] || 0) + 1; });
  document.getElementById('ev-areas').innerHTML = Object.keys(porArea).sort((a, b) => porArea[b] - porArea[a])
    .map(a => `<span><i class="dot ${AREA_INFO_HOME[a]?.cls || ''}"></i>${escapeHtml(AREA_INFO_HOME[a]?.label || a)} <b>${porArea[a]}</b></span>`).join('');
  // Ahora mismo: lo último
  const hace = t => { const m = Math.round((ahora - t) / 60000); return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h`; };
  const ult = [...eventos].sort((a, b) => b.t - a.t).slice(0, 6);
  document.getElementById('ev-feed').innerHTML = ult.length ? ult.map(e => `
    <div class="ev-it">
      <div class="ev-av">${escapeHtml(iniciales(e.quien || '?'))}<i class="dot ${AREA_INFO_HOME[e.area]?.cls || ''}"></i></div>
      <div class="ev-it-tx"><b>${escapeHtml(e.quien || 'Alguien')} ${escapeHtml(e.txt)}</b><span>${escapeHtml(AREA_INFO_HOME[e.area]?.label || e.area)}</span></div>
      <span class="ev-it-h">${hace(e.t)}</span>
    </div>`).join('') : '<div class="ev-vacio">Todavía no hay órdenes cerradas hoy.</div>';
  // Parejas en campo
  const grupos = {};
  eventos.forEach(e => {
    const k = e.area + '|' + e.pareja;
    if (!grupos[k]) grupos[k] = { area: e.area, pareja: e.pareja, n: 0, ult: e.t };
    grupos[k].n++; if (e.t > grupos[k].ult) grupos[k].ult = e.t;
  });
  const filas = Object.values(grupos).sort((a, b) => b.ult - a.ult);
  document.getElementById('ev-parejas').innerHTML = filas.length ? `<table class="ev-tb">
    <tr><th>Pareja</th><th>Área</th><th>Hechas</th><th>Última</th></tr>
    ${filas.map(g => `<tr><td><b>${escapeHtml(g.pareja)}</b></td><td><i class="dot ${AREA_INFO_HOME[g.area]?.cls || ''}"></i>${escapeHtml(AREA_INFO_HOME[g.area]?.label || g.area)}</td><td>${g.n}</td><td class="mu">${hace(g.ult)}</td></tr>`).join('')}
  </table>` : '<div class="ev-vacio">Aún nadie cerró órdenes hoy.</div>';
}

async function cargarRevisiones() {
  // Si el panel o el mapa de esa área ya tiene su listener abierto, se cuenta
  // de ahí (sin lecturas); si no, una consulta filtrada con tope.
  const res = await Promise.all(REVISION.map(r => {
    const enVivo = actual(`${r.col}|*`);
    if (enVivo) return Promise.resolve({ ...r, n: enVivo.filter(o => o[r.campo] === r.valor).length });
    return db.collection(r.col).where(r.campo, '==', r.valor).limit(TOPE_REVISION).get()
      .then(snap => ({ ...r, n: snap.size }))
      .catch(err => { console.warn('[home] revisión', r.col, err.message); return { ...r, n: null }; });
  }));
  // Devoluciones de material esperando aprobación en bodega
  let devol = null;
  try {
    const d = await db.collection('devoluciones_pendientes').where('estado', '==', 'pendiente').limit(TOPE_REVISION).get();
    devol = d.size;
  } catch (e) { devol = null; }
  if (!document.getElementById('hm-rev-total')) return;   // ya salió del inicio

  const fmt = n => n >= TOPE_REVISION ? TOPE_REVISION + '+' : String(n);
  res.forEach(r => {
    const el = document.getElementById('hm-sub-' + r.area);
    if (!el) return;
    el.innerHTML = r.n === null ? 'Sin datos'
      : r.n ? `<span class="hm-pill warn">${fmt(r.n)} ${r.txt}</span>`
      : '<span class="hm-pill ok">Al día</span>';
  });
  window.__homeDevol = devol;
  pintarSubBodega();

  const total = res.reduce((a, r) => a + (r.n || 0), 0) + (devol || 0);
  const partes = res.filter(r => r.n).map(r => `${fmt(r.n)} en ${AREA_INFO_HOME[r.area].label}`);
  if (devol) partes.push(`${devol} devolución${devol > 1 ? 'es' : ''} de material`);
  document.getElementById('hm-rev-total').textContent = total >= TOPE_REVISION ? TOPE_REVISION + '+' : total;
  document.getElementById('hm-rev-sub').textContent = total ? partes.join(' · ') : 'Todo revisado, nada pendiente';
}

function pintarSubBodega() {
  const el = document.getElementById('hm-sub-bodega');
  if (!el) return;
  const sol = Object.values(window.__solicPorCampana || {}).reduce((a, b) => a + b, 0);
  const dev = window.__homeDevol || 0;
  const partes = [];
  if (sol) partes.push(`${sol} solicitud${sol > 1 ? 'es' : ''}`);
  if (dev) partes.push(`${dev} devolución${dev > 1 ? 'es' : ''}`);
  el.innerHTML = partes.length ? `<span class="hm-pill warn">${partes.join(' · ')}</span>` : 'Inventario y despachos';
}

// ── Personal asignado hoy ─────────────────────────
async function cargarPersonalHoy() {
  const el = document.getElementById('personal-hoy');
  if (!el) return;

  try {
    const todos = await tecnicosActivos(db);   // compartido (js/vivo.js)
    const asignados = todos.filter(u => u.asignacionActual?.area && u.asignacionActual?.destino);
    const sinAsignar = todos.filter(u => !(u.asignacionActual?.area && u.asignacionActual?.destino));

    // Resumen en la tarjeta de arriba y en el acceso a Usuarios
    const campo = document.getElementById('hm-campo');
    if (campo) campo.textContent = sinAsignar.length ? `${sinAsignar.length} sin asignar hoy` : 'Todos asignados';
    const campoN = document.getElementById('ev-campo-n');
    if (campoN) campoN.innerHTML = `${asignados.length}<small> técnico${asignados.length !== 1 ? 's' : ''}</small>`;
    const subU = document.getElementById('hm-sub-usuarios');
    if (subU) subU.innerHTML = sinAsignar.length
      ? `<span class="hm-pill warn">${sinAsignar.length} sin asignar hoy</span>`
      : 'Gestión y asignación';

    // Agrupar por ÁREA y dentro de cada área por pareja/destino
    const porArea = {};
    asignados.forEach(u => {
      const area = u.asignacionActual.area;
      const dest = u.asignacionActual.destino;
      if (!porArea[area]) porArea[area] = {};
      if (!porArea[area][dest]) porArea[area][dest] = [];
      porArea[area][dest].push(u.displayName);
    });

    const areas = Object.keys(porArea).sort((a, b) => {
      const ia = ORDEN_AREAS.indexOf(a), ib = ORDEN_AREAS.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    if (!areas.length && !sinAsignar.length) {
      el.innerHTML = '<div class="dev-module"><div class="dev-title">Sin técnicos activos</div></div>';
      return;
    }
    const porNombre = (a, b) => String(a).localeCompare(String(b), 'es', { numeric: true });

    el.innerHTML = `
      <div class="flex-col" style="gap:10px">
        ${areas.map(area => {
          const info = AREA_INFO_HOME[area] || { label: area, color: '#94a3b8', rgb: '148,163,184' };
          const parejas = Object.keys(porArea[area]).sort(porNombre);
          const n = parejas.reduce((a, p) => a + porArea[area][p].length, 0);
          return `
            <div class="ds-card" style="padding:14px 16px">
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
                <span style="width:8px;height:8px;border-radius:50%;background:${info.color}"></span>
                <span style="font-size:13px;font-weight:600;color:${info.color}">${escapeHtml(info.label)}</span>
                <span style="margin-left:auto;font-size:11px;color:var(--text-3)">${info.individual ? '' : `${parejas.length} pareja${parejas.length !== 1 ? 's' : ''} · `}${n} técnico${n !== 1 ? 's' : ''}</span>
              </div>
              <div class="flex-col gap-8">
                ${info.individual ? `
                  <div style="display:flex;flex-wrap:wrap;gap:6px">
                    ${parejas.flatMap(p => porArea[area][p]).sort(porNombre).map(nombre => `
                      <div class="hm-chip" style="background:rgba(${info.rgb},.1);border-color:rgba(${info.rgb},.28)">${escapeHtml(nombre)}</div>
                    `).join('')}
                  </div>` : parejas.map(pareja => `
                  <div style="display:flex;align-items:flex-start;gap:10px">
                    <div style="font-size:12px;font-weight:600;color:var(--text-3);min-width:64px;flex-shrink:0;padding-top:4px">${escapeHtml(pareja)}</div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px">
                      ${porArea[area][pareja].sort(porNombre).map(nombre => `
                        <div class="hm-chip" style="background:rgba(${info.rgb},.1);border-color:rgba(${info.rgb},.28)">${escapeHtml(nombre)}</div>
                      `).join('')}
                    </div>
                  </div>`).join('')}
              </div>
            </div>`;
        }).join('')}
        ${sinAsignar.length ? `
        <div class="ds-card" style="padding:14px 16px;cursor:pointer" onclick="window.__router.navigateTo('usuarios')">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
            <span style="width:8px;height:8px;border-radius:50%;background:#fbbf24"></span>
            <span style="font-size:13px;font-weight:600;color:#fbbf24">Sin asignar</span>
            <span style="margin-left:auto;font-size:11px;color:var(--text-3)">Tocar para asignar</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px">
            ${sinAsignar.map(u => u.displayName).sort(porNombre).map(n => `<div class="hm-chip">${escapeHtml(n)}</div>`).join('')}
          </div>
        </div>` : ''}
      </div>
    `;
  } catch(err) {
    console.warn('[home] Error cargando personal:', err);
    el.innerHTML = '<div class="ds-lbl" style="text-align:center;padding:16px">No se pudo cargar el personal</div>';
  }
}

// ── Técnico sin asignación ────────────────────────
function renderNoAsignacion(container, session) {
  container.innerHTML = `
    <div class="ds-view anim-up">
      <div style="margin-bottom:18px">
        <div style="font-size:13px;color:var(--text-3)">${saludo()},</div>
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15;margin-top:2px">${escapeHtml(session.displayName || '')}</div>
        <div style="font-size:12px;color:var(--text-4);margin-top:4px">${fechaLarga()}</div>
      </div>
      <div id="home-despachos-slot"></div>

      <div class="ds-card" style="text-align:center;padding:26px 18px;margin-bottom:24px">
        <div style="width:52px;height:52px;border-radius:16px;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.25)">
          <svg viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="24" height="24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
        </div>
        <div style="font-size:16px;font-weight:600">Sin asignación hoy</div>
        <div style="font-size:13px;color:var(--text-3);margin-top:6px;line-height:1.45">Todavía no tienes área ni pareja para hoy.<br>Cuando te asignen, aquí te salen tu meta y tus órdenes.</div>
      </div>

      <div class="ds-sec">Material</div>
      <div class="hm-grid">
        <div class="hm-tile" onclick="window.__router.navigateTo('bodega')">
          <div class="hm-ic bod">${icHome('bodega', '#fff')}</div>
          <div style="min-width:0;flex:1"><div class="hm-tile-t">Bodega</div><div class="hm-tile-s">Pedir material</div></div>
        </div>
        <div class="hm-tile" onclick="window.__abrirDevolucion()">
          <div class="hm-ic cm">${icHome('devolver', '#fff')}</div>
          <div style="min-width:0;flex:1"><div class="hm-tile-t">Devolver</div><div class="hm-tile-s">Regresar material</div></div>
        </div>
      </div>
    </div>
  `;
}

// ══════════════════════════════════════════════════════════════
//  DEVOLUCIÓN DE MATERIAL (lado técnico)
//  El técnico declara qué devuelve; queda PENDIENTE hasta que la
//  asistente lo apruebe. No suma a bodega aquí.
// ══════════════════════════════════════════════════════════════

const CAMP_DEVOL = {
  CAMBIOS:       { label:'Cambio de medidores', color:'#2dd4bf' },
  AMI:           { label:'AMI',                 color:'#fbbf24' },
  Caracterizacion:{ label:'Caracterización',    color:'#a78bfa' },
  ReclamosSIGET: { label:'Reclamos SIGET',      color:'#f472b6' },
};

// Series consecutivas por rango
function _devExpandirRango(ini, fin){
  const a=String(ini||'').trim(), b=String(fin||'').trim();
  if(!a||!b) return [];
  const na=parseInt(a.replace(/\D/g,''),10), nb=parseInt(b.replace(/\D/g,''),10);
  if(isNaN(na)||isNaN(nb)||nb<na||nb-na>5000) return [];
  const pref=a.replace(/\d+$/,''), dig=a.replace(/\D/g,'').length;
  const out=[]; for(let n=na;n<=nb;n++) out.push(pref+String(n).padStart(dig,'0'));
  return out;
}
// Caja: desde + cantidad, quitando faltantes (seriales completos)
function _devExpandirCaja(desde, cant, faltan){
  const ini=String(desde||'').trim(), c=parseInt(cant,10);
  if(!ini||!c||c<=0||c>1000) return {error:'Revisa los datos de la caja.'};
  const nIni=parseInt(ini.replace(/\D/g,''),10);
  if(isNaN(nIni)) return {error:'El primer serial debe tener números.'};
  const pref=ini.replace(/\d+$/,''), dig=ini.replace(/\D/g,'').length;
  const todos=[]; for(let k=0;k<c;k++) todos.push(pref+String(nIni+k).padStart(dig,'0'));
  const setT=new Set(todos), falt=[], noEnc=[];
  String(faltan||'').split(/[\s,;]+/).map(t=>t.trim()).filter(Boolean).forEach(t=>{
    const limpio=t.replace(/\D/g,''); if(!limpio) return;
    let s=null;
    if(setT.has(t)) s=t;
    else if(setT.has(pref+limpio)) s=pref+limpio;
    else { const nT=parseInt(limpio,10); const cand=todos.find(x=>parseInt(x.replace(/\D/g,''),10)===nT); if(cand) s=cand; }
    if(s) falt.push(s); else noEnc.push(t);
  });
  if(noEnc.length) return {error:`No caen en la caja: ${noEnc.join(', ')}`};
  const setF=new Set(falt);
  return {seriales:todos.filter(x=>!setF.has(x)), faltantes:falt};
}

window.__abrirDevolucion = async function(){
  const session = JSON.parse(localStorage.getItem('innova_session') || '{}');

  const ov = document.createElement('div');
  ov.style.cssText='position:fixed;inset:0;z-index:800;background:#0d1117;overflow-y:auto;-webkit-overflow-scrolling:touch;';
  ov.innerHTML = `
    <div style="max-width:520px;margin:0 auto;min-height:100vh;display:flex;flex-direction:column">
      <div style="padding:14px 20px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px;position:sticky;top:0;background:#0d1117;z-index:10">
        <button class="icon-btn" id="dev-back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><polyline points="15 18 9 12 15 6"/></svg></button>
        <div style="flex:1">
          <div class="section-title">Devolver material</div>
          <div style="font-size:11px;color:var(--text-4)">Reintegrar material a bodega</div>
        </div>
      </div>
      <div style="padding:16px 20px;flex:1" id="dev-body">
        <div class="form-label" style="margin-bottom:8px">¿De qué campaña es el material?</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px" id="dev-camp"></div>
        <div id="dev-lista" style="margin-top:16px"></div>
      </div>
      <div style="padding:14px 20px;border-top:1px solid var(--border);background:#0d1117;position:sticky;bottom:0" id="dev-footer" style="display:none">
        <div id="dev-err" class="form-error" style="margin-bottom:8px"></div>
        <button class="btn-primary full" id="dev-enviar" style="display:none"><span id="dev-enviar-lbl">Enviar devolución</span></button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  ov.querySelector('#dev-back').onclick=()=>ov.remove();

  // Estado
  let campana=null, materiales=[], seleccion={};  // itemId -> {item, cantidad, seriales}

  // Pintar chips de campaña
  const campWrap=ov.querySelector('#dev-camp');
  campWrap.innerHTML=Object.entries(CAMP_DEVOL).map(([k,v])=>`
    <div class="dev-camp-chip" data-camp="${k}" style="cursor:pointer;padding:12px;border-radius:12px;border:1px solid var(--border);background:var(--glass);text-align:center;font-size:13px;font-weight:700;color:${v.color}">${v.label}</div>
  `).join('');
  campWrap.querySelectorAll('.dev-camp-chip').forEach(chip=>{
    chip.onclick=()=>{
      campWrap.querySelectorAll('.dev-camp-chip').forEach(c=>{c.style.borderColor='var(--border)';c.style.background='var(--glass)';});
      const col=CAMP_DEVOL[chip.dataset.camp].color;
      chip.style.borderColor=col; chip.style.background=col+'22';
      campana=chip.dataset.camp; seleccion={};
      cargarMateriales();
    };
  });

  async function cargarMateriales(){
    const lista=ov.querySelector('#dev-lista');
    lista.innerHTML=`<div style="text-align:center;padding:20px;color:var(--text-4);font-size:12px">Cargando materiales…</div>`;
    try{
      const snap=await db.collection('kardex').doc('inventario').collection('items').where('area','==',campana).get();
      materiales=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||'')));
      if(!materiales.length){ lista.innerHTML=`<div style="text-align:center;padding:20px;color:var(--text-4);font-size:12px">No hay materiales en esta campaña.</div>`; return; }
      pintarLista('');
    }catch(e){
      lista.innerHTML=`<div style="text-align:center;padding:20px;color:#ef4444;font-size:12px">Error cargando: ${e.message}</div>`;
    }
  }

  function pintarLista(filtro){
    const lista=ov.querySelector('#dev-lista');
    const f=(filtro||'').toLowerCase();
    const items=materiales.filter(m=>String(m.name||'').toLowerCase().includes(f));
    lista.innerHTML=`
      <div class="buscar-wrap" style="margin-bottom:12px">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" style="color:var(--text-4);flex-shrink:0"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input class="buscar-input" id="dev-buscar" placeholder="Buscar material…" autocomplete="off" value="${filtro||''}"/>
      </div>
      <div class="flex-col gap-8">
        ${items.map(m=>{
          const sel=seleccion[m.id];
          const on=!!sel;
          return `<div style="background:var(--bg-card);border:1px solid ${on?'rgba(45,212,191,.4)':'var(--border)'};border-radius:12px;padding:12px">
            <div style="display:flex;align-items:center;gap:10px">
              <div style="flex:1">
                <div style="font-size:13px;font-weight:600">${escapeHtml(m.name||'—')}</div>
                <div style="font-size:10px;color:var(--text-4)">${m.requiereSerial?'Con serie':m.unit||'unidades'}</div>
              </div>
              <button class="dev-toggle" data-id="${m.id}" style="cursor:pointer;padding:7px 14px;border-radius:20px;border:1px solid ${on?'rgba(45,212,191,.5)':'var(--border)'};background:${on?'rgba(45,212,191,.15)':'var(--glass)'};color:${on?'#2dd4bf':'var(--text-3)'};font-size:11px;font-weight:700">${on?'Quitar':'Devolver'}</button>
            </div>
            <div class="dev-detalle" data-id="${m.id}" style="display:${on?'block':'none'};margin-top:10px"></div>
          </div>`;
        }).join('')}
      </div>`;
    // Buscador
    const bus=ov.querySelector('#dev-buscar');
    bus?.addEventListener('input',()=>pintarLista(bus.value));
    // Toggles
    ov.querySelectorAll('.dev-toggle').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.id;
        const m=materiales.find(x=>x.id===id);
        if(seleccion[id]) delete seleccion[id];
        else seleccion[id]={item:m,cantidad:m.requiereSerial?0:1,seriales:[]};
        pintarLista(bus?.value||'');
        actualizarFooter();
      };
    });
    // Detalles de los seleccionados
    Object.keys(seleccion).forEach(id=>pintarDetalle(id));
    actualizarFooter();
  }

  function pintarDetalle(id){
    const cont=ov.querySelector(`.dev-detalle[data-id="${id}"]`);
    if(!cont) return;
    const sel=seleccion[id];
    const m=sel.item;
    if(!m.requiereSerial){
      cont.innerHTML=`
        <div class="form-label" style="margin-bottom:6px">Cantidad a devolver</div>
        <input class="form-input dev-cant" data-id="${id}" type="number" min="1" value="${sel.cantidad}" style="text-align:center"/>`;
      cont.querySelector('.dev-cant').addEventListener('input',e=>{ sel.cantidad=Math.max(0,parseInt(e.target.value,10)||0); actualizarFooter(); });
    }else{
      cont.innerHTML=`
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div class="form-label" style="margin:0">Seriales que devuelves</div>
          <div style="font-size:11px;font-weight:700;color:${sel.seriales.length?'#22c55e':'var(--text-4)'}" class="dev-est" data-id="${id}">${sel.seriales.length} seriales</div>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:8px" class="dev-modo" data-id="${id}">
          <div class="select-chip active" data-modo="caja" style="font-size:10px;cursor:pointer">Caja</div>
          <div class="select-chip" data-modo="rango" style="font-size:10px;cursor:pointer">Rango</div>
          <div class="select-chip" data-modo="individual" style="font-size:10px;cursor:pointer">Individual</div>
        </div>
        <div class="dev-modo-caja" data-id="${id}">
          <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:8px;margin-bottom:6px">
            <input class="form-input dev-cj-desde" data-id="${id}" inputmode="numeric" placeholder="Primer serial" style="font-family:monospace;font-size:12px"/>
            <input class="form-input dev-cj-cant" data-id="${id}" type="number" min="1" placeholder="Cantidad" style="text-align:center;font-size:12px"/>
          </div>
          <input class="form-input dev-cj-faltan" data-id="${id}" inputmode="numeric" placeholder="Faltan (ej. 1657809, 1657817)" style="font-family:monospace;font-size:12px"/>
        </div>
        <div class="dev-modo-rango" data-id="${id}" style="display:none">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <input class="form-input dev-ri" data-id="${id}" inputmode="numeric" placeholder="Del…" style="font-family:monospace;font-size:12px"/>
            <input class="form-input dev-rf" data-id="${id}" inputmode="numeric" placeholder="…al" style="font-family:monospace;font-size:12px"/>
          </div>
        </div>
        <div class="dev-modo-individual" data-id="${id}" style="display:none">
          <textarea class="form-input dev-ind" data-id="${id}" rows="4" placeholder="Un serial por línea" style="font-family:monospace;font-size:11px;resize:none"></textarea>
        </div>
        <button class="dev-aplicar" data-id="${id}" style="width:100%;margin-top:8px;padding:9px;border-radius:10px;border:1px solid rgba(45,212,191,.4);background:rgba(45,212,191,.12);color:#2dd4bf;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit">Agregar seriales</button>
        <div class="dev-msg" data-id="${id}" style="font-size:11px;font-weight:600;margin-top:8px;display:none"></div>
        <div class="dev-chips" data-id="${id}" style="margin-top:8px"></div>`;

      // Toggle de modo
      cont.querySelectorAll(`.dev-modo[data-id="${id}"] .select-chip`).forEach(chip=>{
        chip.onclick=()=>{
          cont.querySelectorAll(`.dev-modo[data-id="${id}"] .select-chip`).forEach(c=>c.classList.remove('active'));
          chip.classList.add('active');
          const modo=chip.dataset.modo;
          cont.querySelector(`.dev-modo-caja[data-id="${id}"]`).style.display=modo==='caja'?'':'none';
          cont.querySelector(`.dev-modo-rango[data-id="${id}"]`).style.display=modo==='rango'?'':'none';
          cont.querySelector(`.dev-modo-individual[data-id="${id}"]`).style.display=modo==='individual'?'':'none';
        };
      });
      // Aplicar seriales
      cont.querySelector(`.dev-aplicar[data-id="${id}"]`).onclick=()=>{
        const modo=cont.querySelector(`.dev-modo[data-id="${id}"] .select-chip.active`)?.dataset.modo||'caja';
        const msg=cont.querySelector(`.dev-msg[data-id="${id}"]`);
        let nuevas=[];
        if(modo==='caja'){
          const r=_devExpandirCaja(cont.querySelector(`.dev-cj-desde[data-id="${id}"]`).value, cont.querySelector(`.dev-cj-cant[data-id="${id}"]`).value, cont.querySelector(`.dev-cj-faltan[data-id="${id}"]`).value);
          if(r.error){ msg.textContent=r.error; msg.style.color='#ef4444'; msg.style.display='block'; return; }
          nuevas=r.seriales;
        }else if(modo==='rango'){
          nuevas=_devExpandirRango(cont.querySelector(`.dev-ri[data-id="${id}"]`).value, cont.querySelector(`.dev-rf[data-id="${id}"]`).value);
          if(!nuevas.length){ msg.textContent='Revisa el rango.'; msg.style.color='#ef4444'; msg.style.display='block'; return; }
        }else{
          nuevas=String(cont.querySelector(`.dev-ind[data-id="${id}"]`).value||'').split('\n').map(s=>s.trim()).filter(Boolean);
          if(!nuevas.length){ msg.textContent='Escribe al menos un serial.'; msg.style.color='#ef4444'; msg.style.display='block'; return; }
        }
        // Fusionar sin duplicar
        const set=new Set(sel.seriales); nuevas.forEach(s=>set.add(s)); sel.seriales=[...set];
        msg.textContent=`Se agregaron. Total: ${sel.seriales.length}.`; msg.style.color='#22c55e'; msg.style.display='block';
        pintarChips(id); actualizarEst(id); actualizarFooter();
      };
      pintarChips(id);
    }
  }

  function pintarChips(id){
    const cont=ov.querySelector(`.dev-chips[data-id="${id}"]`);
    if(!cont) return;
    const sel=seleccion[id];
    cont.innerHTML=sel.seriales.length?`
      <div style="display:flex;flex-wrap:wrap;gap:5px">
        ${sel.seriales.map(s=>`<div class="dev-chip-del" data-id="${id}" data-ser="${s}" style="cursor:pointer;display:flex;align-items:center;gap:5px;background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.4);border-radius:7px;padding:5px 8px;font-family:monospace;font-size:11px;font-weight:700;color:#22c55e">${s}<span style="color:#ef4444;font-size:12px">&#10007;</span></div>`).join('')}
      </div>`:'';
    cont.querySelectorAll('.dev-chip-del').forEach(chip=>{
      chip.onclick=()=>{ sel.seriales=sel.seriales.filter(x=>x!==chip.dataset.ser); pintarChips(id); actualizarEst(id); actualizarFooter(); };
    });
  }
  function actualizarEst(id){
    const est=ov.querySelector(`.dev-est[data-id="${id}"]`);
    if(est){ const n=seleccion[id].seriales.length; est.textContent=`${n} seriales`; est.style.color=n?'#22c55e':'var(--text-4)'; }
  }

  function actualizarFooter(){
    const footer=ov.querySelector('#dev-footer');
    const btn=ov.querySelector('#dev-enviar');
    const hay=Object.keys(seleccion).length>0;
    btn.style.display=hay?'':'none';
  }

  // Enviar
  ov.querySelector('#dev-enviar').addEventListener('click', async ()=>{
    const errEl=ov.querySelector('#dev-err'); errEl.style.display='none';
    const items=[];
    for(const id of Object.keys(seleccion)){
      const s=seleccion[id];
      if(s.item.requiereSerial){
        if(!s.seriales.length){ errEl.textContent=`Agrega los seriales de ${s.item.name}.`; errEl.style.display='block'; return; }
        items.push({itemId:id, nombre:s.item.name, unit:s.item.unit||'unidades', requiereSerial:true, cantidad:s.seriales.length, seriales:s.seriales});
      }else{
        if(!s.cantidad||s.cantidad<1){ errEl.textContent=`Indica la cantidad de ${s.item.name}.`; errEl.style.display='block'; return; }
        items.push({itemId:id, nombre:s.item.name, unit:s.item.unit||'unidades', requiereSerial:false, cantidad:s.cantidad, seriales:[]});
      }
    }
    if(!items.length){ errEl.textContent='Selecciona al menos un material.'; errEl.style.display='block'; return; }

    const nota=(ov.querySelector('#dev-nota')?.value||'').trim();
    const btn=ov.querySelector('#dev-enviar'); const lbl=ov.querySelector('#dev-enviar-lbl');
    btn.disabled=true; lbl.textContent='Enviando…';
    try{
      const r = await guardarConEspera(db.collection('devoluciones_pendientes').doc().set({
        estado:'pendiente',
        area:campana,
        tecnicoUid:session.uid,
        tecnicoNombre:session.displayName,
        items,
        nota:nota||null,
        fecha:firebase.firestore.FieldValue.serverTimestamp(),
      }));
      ov.remove();
      if (r === 'ok') toast('Devolución enviada. Bodega la revisará.','ok');
    }catch(e){
      btn.disabled=false; lbl.textContent='Enviar devolución';
      errEl.textContent='Error: '+e.message; errEl.style.display='block';
    }
  });

  // Campo de nota (se agrega al footer una vez)
  const footer=ov.querySelector('#dev-footer');
  const notaWrap=document.createElement('div');
  notaWrap.style.marginBottom='8px';
  notaWrap.innerHTML=`<input class="form-input" id="dev-nota" type="text" placeholder="Nota (opcional)" style="font-size:12px"/>`;
  footer.insertBefore(notaWrap, footer.querySelector('#dev-err'));
};

// ── Aviso de solicitudes de material en el dashboard ──
// Lee el conteo por campaña que mantiene el listener global (app.js)
// y se registra para repintarse cuando llegan cambios en vivo.
function pintarAvisoSolicitudes(){
  pintarSubBodega();
  const cont=document.getElementById('aviso-solicitudes');
  if(!cont) return;
  const data=window.__solicPorCampana||{};
  const total=Object.values(data).reduce((a,b)=>a+b,0);
  if(!total){ cont.innerHTML=''; return; }
  const chips=Object.entries(data).filter(([,n])=>n>0).map(([k,n])=>{
    const c=CAMP_COLOR_HOME[k]||'#94a3b8', l=CAMP_LABEL_HOME[k]||k;
    return `<span class="hm-chip" style="display:inline-flex;align-items:center;gap:6px;background:${c}14;border-color:${c}44"><span style="color:${c};font-weight:600">${escapeHtml(l)}</span><b>${n}</b></span>`;
  }).join('');
  cont.innerHTML=`
    <div class="hm-aviso" onclick="window.__router.navigateTo('bodega')">
      <div style="display:flex;align-items:center;gap:12px">
        <div class="hm-ic rc"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 003.4 0"/></svg></div>
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:600">${total} solicitud${total>1?'es':''} de material</div>
          <div style="font-size:11.5px;color:var(--text-3);margin-top:1px">Toca para ir a Bodega y despachar</div>
        </div>
        <svg viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polyline points="9 18 15 12 9 6"/></svg>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">${chips}</div>
    </div>`;
}

// Repintar en vivo cuando el listener global detecte cambios
window.__onSolicitudesCambio = () => { try{ pintarAvisoSolicitudes(); }catch{} };
