# INNOVA STC — Contexto del proyecto

PWA en PRODUCCIÓN usada a diario por técnicos de campo y coordinación de
DELSUR (El Salvador). GitHub Pages: `alexgf004-maker.github.io/STC-innova/`.
Firebase `innova-950ff` (Blaze, plan pago por uso — cuidar el volumen de
lecturas). Usuario principal: David García (admin/Coordinadora).

## Reglas de oro (rotas antes, con costo real — no repetir)

1. **NUNCA copiar-pegar archivos grandes de un lado a otro.** Se truncan a
   mitad y el módulo da "Módulo en desarrollo" sin explicación clara. Si hay
   que mover un archivo grande, usarlo directo desde el repo o entregarlo
   comprimido — nunca pedir/dar el contenido pegado en texto.

2. **JAMÁS un emoji dentro de un archivo `.js` de este proyecto.** Rompe el
   parseo del módulo ES en producción. Antes de terminar cualquier edición,
   verificar que no se coló ningún emoji (ni siquiera un ✓ o ⚠️ heredado de
   una versión anterior).

3. **Verificar SIEMPRE que el archivo sea la versión real de producción**
   antes de editarlo. Hay muchas versiones dando vueltas; trabajar sobre una
   vieja revierte trabajo ya hecho. Si hay duda, pedir el archivo actual, no
   asumir que el que se tiene a mano es el bueno.

4. **Cambios quirúrgicos, uno a la vez, y verificar con diff** que solo se
   tocó lo que se pretendía tocar — nunca reescribir un archivo completo
   "por si acaso".

5. **No experimentar en producción con gente trabajando en campo.** Antes de
   subir un cambio a una vista que usan los técnicos, confirmar si hay
   alguien activo en ese momento. Los cambios de fondo (mapas, Service
   Worker) se hacen con calma, no urgente.

## Patrón de bug real que ya mordió dos veces

Cualquier consulta a la colección `users` que filtre por `pareja`/`destino`
**debe filtrar también por `area`**. `users` es compartida entre las 4
áreas (Cambios, Caracterización, AMI, Reclamos), y cada una puede tener su
propia "Pareja 1", "Pareja 2", etc. Filtrar solo por pareja mezcla gente de
áreas distintas (ej. mostrar como "compañero de hoy" a alguien de otra
campaña). Ya pasó en `mapa.js` (parejaDelDia) y se replicó al clonar a
`ami_mapa.js`. Revisar este patrón en cualquier archivo nuevo que consulte
`users`.

## Login y PIN (seguridad)

El PIN lo revisa el SERVIDOR (Cloud Functions en `functions/`, ver `functions/LEEME.md`):
`login` entrega un token y la app entra con `auth.signInWithCustomToken`. Cambiar PIN
(`cambiarPin`), restablecer PIN del admin (`adminPin`) y crear usuarios (`crearUsuario`)
también pasan por el servidor con `llamar()` de `js/firebase.js`. Los PIN cifrados viven en
la colección `pins` (cerrada a la app por reglas); NUNCA volver a guardarlos en `users`.
**PIN fáciles** (todos iguales, escalera, 1212…: `pinFacil` en functions): no se aceptan al
cambiar ni al restablecer. `users.pinChanged:false` obliga a elegir PIN al abrir la app
(solo con el dato del servidor: sin señal no se traba), y `users.pinMotivo` dice por qué:
`facil` (lo marca `login` al entrar con uno fácil, y `migrarPines` revisa a todos comparando
contra los ~130 fáciles posibles) o `temporal` (el que pone el admin en Usuarios).
`migrarPines` corre una vez por equipo del admin (`innova_pines_migrados_v2`). La lista
de funciones a publicar es fija en el workflow: una función nueva hay que agregarla ahí.
Antes la contraseña de Firebase salía del uid + una clave fija y el PIN se revisaba en el
teléfono: con la consola se entraba como otro usuario. El proveedor "Correo/contraseña" de
Firebase Auth debe quedar DESACTIVADO (solo se entra con el token del servidor).
Las reglas de Firestore viven en la consola; `firestore.rules` es la copia de referencia
(mantenerla igual a la consola cuando se cambien).

**Reglas de bodega atadas al flujo de la app** (si cambias esos flujos, cambia las reglas):
el técnico solo baja `stock`, aprueba su solicitud y marca series `despachado` DENTRO del
batch de `aceptarDespacho` (views/home.js): la regla `despachoAceptadoAhora` exige que en esa
misma escritura se borre SU `despachos_pendientes/{id}` y nazca `salidas/{id}` con su uid; por
eso cada update de stock lleva `ultimaSalida: <id>`. Serie `consumido` solo si su orden de
Cambios (de su pareja) queda `hecha` en el mismo batch (consumo.js, hoy solo lo usa OTC: en
Cambios "Marcar como realizada" de la lista hace lo mismo que el mapa, SIN declarar material,
porque consumo.js nunca encontraba los medidores del técnico y nadie leía los consumos). Nombres que escribe el
teléfono (`tecnicoNombre`, `usuarioNombre`) deben ser el `displayName`/`username` del perfil.
El técnico no puede cambiar `pareja` de una orden (AMI/Caracterización/retiros). `otc_ordenes`
(módulo viejo, sin menú) y `audit_log`: solo oficina. Pruebas en el emulador antes de entregar.

**Novedades (`js/novedades.js`)**: pedido de la coordinación: los cambios importantes SE AVISAN. Al publicar algo que
la gente nota o tiene que aprender (una pantalla rediseñada, una función nueva), agregar una entrada al inicio de
`NOVEDADES` con pocos puntos, frases cortas y solo para quien le toca. Los arreglos no se avisan. Sale una vez por
persona, solo en el Inicio y sin otra ventana abierta; queda en el menú de cuenta. El aviso de vencimientos espera a que se cierre. El punto con `modo: true` además señala con un globo
dónde se cambia claro/oscuro (iniciales en el teléfono, interruptor del menú en PC).

**Versión nueva (`version.json`)**: AL PUBLICAR cambia su texto (fecha.número). La app abierta
lo revisa cada 10 min (js/version.js) y, si cambió, muestra la franja "Versión nueva de la app"
con "Actualizar". Si se olvida, no pasa nada malo: solo no sale el aviso.

**Rendimiento medido (teléfono lento simulado, CPU 4x)**: Cambios y AMI aguantan 3,000
órdenes fluidas (puntos normales en canvas, `L.circleMarker`). Caracterización dibuja
cada punto como pin HTML (`L.divIcon`): bien con 500, pesado desde ~1,000 (2,000: zoom a
5 cuadros/s). Si crece, pasar sus puntos simples a canvas como Cambios.

**Campo (dedo/guantes)**: `.icon-btn` se ve de 32 px pero se toca en 44 (::after);
zoom de mapas 40 px; el buscador (`.buscar-input`) ocupa todo el alto de su recuadro.
En iPhone los campos van a 16 px (`@supports (-webkit-touch-callout: none)`): con
menos, Safari acerca la pantalla al tocarlos.

**Sin señal**: todo guardado que hace el técnico va con `guardarConEspera` (ui.js), que a los 4 s
avisa "quedó guardado en el teléfono" en vez de quedarse "Guardando…" (el técnico reintentaba y
duplicaba). Para un `add()` usar `col.doc()` + `set()` (el id existe sin esperar al servidor).
Aceptar material lee las series con `{source:'server'}`: sin señal se rechaza con aviso.

**Lecturas**: cada pantalla del técnico pide solo lo suyo (su pareja, su uid, su día). Listas
compartidas con `leer()` de js/vivo.js (un listener que sobrevive entre pantallas), no `.get()`
de la colección entera en cada visita.

**Texto de usuarios en pantalla**: todo nombre, placa, unidad o texto que venga de Firestore o
de un Excel va con `escapeHtml` (o `esc`/`tcH`/`safeH` de cada vista) antes de un innerHTML.
Las librerías de CDN llevan `integrity` + `crossorigin`: al subir de versión hay que cambiar
el sello (el archivo de npm es el mismo que sirven unpkg/cdnjs).

## Arquitectura

```
index.html          shell delgado, SIN CSS embebido (todo el CSS vive en css/styles.css)
css/styles.css       TODO el CSS de la app, incluido el sistema de diseño (ver abajo)
js/
  app.js, auth.js, router.js, ui.js (toast), firebase.js (db), stats.js, sw.js
  views/
    (js/hoja.js            ventana con el diseño nuevo: encabezado, cuerpo y pie fijo)
    home.js                dashboards (técnico / admin / asistente / Reclamos); el del técnico se dibuja con js/tablero.js
    cambios.js + mapa.js           área Cambios (identificador: WO)
                                   Importador (mapearOrdenesExcel): export DELSUR, formato simple, SAP IW72 y
                                   TELEGESTIONADOS (Hoja1: Contrato, Orden, ..., COORDENADA = enlace de Google Maps
                                   query=lat,lng, de ahí salen las coordenadas). Sin columna Latitud propone
                                   "Solo agregar" (es un listado aparte: no debe quitar las pendientes del mapa).
                                   Si algún Texto breve dice TELEGESTIONADO, todo el archivo entra con
                                   telegestionado:true (y las que ya estaban se marcan, en los dos modos).
                                   esTelegestionado (especiales.js) también reconoce por el concepto las subidas
                                   antes de la marca. En el mapa: HEXÁGONO con "T" (iconoTelegestionado), en la
                                   hoja Filtrar junto a la ruta especial, chip en el panel y etiqueta en la
                                   lista. "Subir mapa nuevo" NO las quita. Mismo flujo y cuentan para la meta.
    cambios_especial.js            Cambios: subir la RUTA ESPECIAL (Excel FORMATO_1, hojas 240V/120V, sin WO ni
                                   coordenadas). Órdenes en cambios_ordenes con especial:true, voltaje, wo:'' (se
                                   identifican por NC: etiquetaOrden en js/especiales.js). Se ubican por padrón
                                   (NC/medidor) y si no por dirección. En el mapa: ROMBO con el voltaje, y en la
                                   hoja Filtrar. "Subir mapa nuevo" NO las quita. Mismo flujo y cuentan para la meta.
                                   Acciones → "Ruta especial" descarga su mismo Excel (hojas 240V/120V, en el orden
                                   del archivo por filaEspecial) con MED INSTALADO / LECTURA RETITO / COMENTARIO vacías
                                   para la oficina y, a la derecha, el estado de la app (libroEspecial en especiales.js).
    caracterizacion.js + caracterizacion_mapa.js   instalación + retiro (titular/suplentes)
    ami.js + ami_mapa.js           área AMI (identificador: NC, NO tiene WO)
                                   ruta con "F. Lectura" / "R.Lec": la orden guarda fechaLectura y se
                                   bloquea 2 días antes y después (js/lectura.js), como Cambios
    reclamos.js             bitácora Reclamos SIGET
    factibilidades.js + factibilidades_mapa.js   área Factibilidades (técnico individual, semáforo de días)
    factibilidades_cerradas.js  pestaña Cerradas (oficina: aprobar / corregir / devolver) e historial
                           completo del técnico (filtro por mes/resultado, Excel, nota `notaTecnico` y
                           `seguimiento`, que solo escribe él: las reglas se lo permiten). El mapa asigna por zona
  factibilidades_comun.js  listeners compartidos de órdenes abiertas de Factibilidades
                           y modo atrasadas por técnico (config general.modoAtrasadas {uid: true},
                           radioCercanas): el técnico solo ve sus rojas + las cercanas; sin rojas, amarillas
  views/factibilidades_importar.js  importador del Excel (Orden, Aviso, Calle/Distrito/Población…);
                           acepta también el formato "Fact mapa" (Texto cabecera, Municipio, Usuario,
                           Lat/Long de los que ya tienen medidor, Clase de actividad PM -> claseActividad);
                           cruce Pto.tbjo.resp. (usuario DELSUR) -> técnico en factibilidades_config/general.codigosDelsur
                           (el cruce busca entre TODOS los técnicos activos: si el del cruce hoy está en otra
                           área se le conservan sus órdenes; la importación NUNCA deja sin técnico una orden que
                           tenía uno). Justo antes de guardar relee del servidor (leerActuales) lo que va a tocar:
                           no pisa lo que un técnico cerró mientras se revisaba el plan. Si falla a medias, obliga a
                           elegir el archivo otra vez (repetir con el plan viejo duplicaba las nuevas).
  conexion.js              franja amarilla "Sin internet" bajo el topbar en TODA la app: sin internet se ve
                           la copia del equipo (persistencia) y no se notaba. navigator.onLine + prueba a
                           gstatic generate_204 (2 fallas seguidas); se quita sola al volver la conexión
  aviso_material.js        material por recibir (técnico) en TODA la app: ventana encima de cualquier
                           pantalla (posponer 10 min), franja fija y vibración; acepta/rechaza con las
                           funciones exportadas de views/home.js
  ubicaciones.js           ubicar órdenes por NC / medidor / DS con el padrón "ubicaciones" (Excel que sube
                           el admin en Padrones de clientes; filas [nc, md, ds, lat, lng]) más Caracterización
                           y Contiguos. Factibilidades lo usa primero (NC/medidor del cliente o la referencia
                           del vecino en el Texto breve); marca ubicacionFuente 'padron' y ubicacionNivel
  transformadores.js       consulta de transformadores en Caracterización: un técnico con área Caracterizacion y
                           destino 'Consulta transformadores' (DESTINO_CONSULTA, se asigna en Usuarios como si
                           fuera una pareja) NO tiene órdenes, meta ni mapa: su menú es Inicio + Consulta
                           (router NAV_CONFIGS.tecnico_transformadores), caracterizacion.js le abre
                           views/transformadores_consulta.js y caracterizacion_mapa lo regresa ahí. Busca por
                           código (CT/DS) o "los más cercanos a mí" y navega con Google Maps. Padrón
                           'transformadores' (Excel que sube el admin: hoja con CODIGO, Latitude, Longitude,
                           DESCRIPCION; acepta coma decimal y corrige lat/lng al revés; otras columnas van como
                           texto extra). Filas [cod, lat, lng, desc|null = igual a la anterior, extra?]; se guarda
                           en el teléfono (IndexedDB stc_transformadores) y solo se baja otra vez si cambia la
                           versión del padrón. Revisión del vehículo: la misma de Caracterización, como "pareja"
                           de una persona (id {fecha}_{pareja}), así las reglas no cambiaron; el mapa de parejas
                           de la oficina lo excluye. REGLA: puedeLeerPadron deja leer "transformadores" solo a
                           Caracterización (sin ella el técnico ve "todavía no tiene permiso")
  geocodificar.js          coordenadas aproximadas por dirección (Google Maps JS Geocoder);
                           clave en config_privada/google (solo admin/asistente); marca ubicacionAprox.
                           En Factibilidades es opcional (casilla al importar) y solo para lo que no está en el padrón
    mantenimiento.js        área Mantenimiento no eléctrico: inicio y jornadas del encargado de cuadrilla
    mantenimiento_jornada.js  hoja de la jornada ("Resumen al final de la jornada" de papel): subestación,
                           encargado, llegada/salida, actividades, observaciones, fotos y firma en pantalla de
                           cada integrante; se guarda sola; "Cerrar jornada" la deja en solo lectura
    mantenimiento_oficina.js  oficina: Trabajos (línea de tiempo), jornadas por mes/subestación, detalle, ZIP de fotos, Excel, reabrir y
                           Ajustes (subestaciones con encargado, personal, actividades)
    mantenimiento_revision.js  revisión de vehículo antes de salir (hoja "Check list Cuadrilla"): equipo N°, puntos
                           Sí/No, comentarios, herramientas con cantidad y Sí/No. Una por vehículo al día
                           (mantenimiento_revisiones/{fecha}_{vehiculo}, la llena cualquiera); sin la del día no se
                           inicia la jornada. Oficina: pestaña Vehículos (fallas, sin revisar, PDF, borrar para repetir)
  mantenimiento_pdf.js     PDF (jsPDF global) de la jornada ("Resumen al final de la jornada") y de la revisión de
                           vehículo: SOLO los datos del formato de papel (la oficina lo pidió así). Estilo "limpio y
                           sobrio" elegido por la oficina, con toques suaves ("un pelín menos minimalista"): franja del
                           color del área arriba, datos sobre fondo muy claro del área, marquita de color en las secciones,
                           cabecera de tablas gris claro y línea en el pie; sin recuadros, título grande con una línea corta del
                           color del área (ACENTO: terracota Mantenimiento, turquesa Cambios), etiquetas en mayúsculas
                           espaciadas, tablas con líneas finas, contenido seguido (solo cambia de página si no cabe) y
                           "Página X de Y"; la jornada agrega el registro fotográfico si se pide. La revisión de vehículo
                           va en dos columnas (tablaDoble) para caber en UNA hoja (la oficina no quiere varias páginas)
  mantenimiento_comun.js   colecciones y config del área (mantenimiento_config/general, _jornadas, _firmas)
  mantenimiento_fotos.js   fotos: se reducen a 1600 px (+ miniatura 360 px), cola en IndexedDB que sube sola a
                           Firebase Storage (mantenimiento/{jornada}/{foto}.jpg) al haber señal; el SDK de Storage
                           se carga solo aquí. Se borran solas a los 45 días (DIAS_FOTOS = regla del bucket,
                           workflow storage-mantenimiento.yml, que también pone el CORS para el ZIP)
    bodega.js, usuarios.js, areas.js
  revision_vehiculo.js     revisión de vehículo antes de salir de las parejas (Cambios, Caracterización, Reclamos y AMI, hoja "Check list
                           Parejas": 9 puntos + 57 herramientas, sin materiales). Una por pareja al día
                           (cambios_revisiones/{fecha}_{pareja}); config de la oficina en revision_config/{AREA}.
                           Caracterización, Reclamos y AMI usan LA MISMA (AREAS_REVISION.Caracterizacion / .Reclamos / .AMI):
                           caracterizacion_revisiones (bloquea caracterizacion y caracterizacion_mapa) y reclamos_revisiones
                           (bloquea reclamos), ami_revisiones (bloquea ami y ami_mapa), cada una con su config/interruptor (revision_config/Caracterizacion, /Reclamos).
                           El router no deja entrar a Órdenes ni Mapa sin ella (TABS_CON_REVISION), pero si no se puede
                           comprobar (sin señal, sin permiso, >4 s) NO bloquea. Formulario: views/mantenimiento_revision.js
                           con `destino`.
                           FIRMAS (Cambios y Mantenimiento): la firman TODOS los que van, cada uno desde su teléfono.
                           CAMBIO DE PAREJA en Usuarios: moverEnRevisionesHoy (revision_vehiculo.js) acomoda la
                           revisión de HOY de las áreas por pareja: sale de la de su pareja anterior si no la había
                           firmado (si firmó, su firma se queda) y entra a la de la nueva (si ya existe) para firmarla.
                           Lo escribe la oficina (admin/asistente); el técnico ve el cambio al abrir o recargar la app.
                           Quien la llena firma al guardar; Cambios toma a la pareja (destino.integrantes, query de users
                           filtrando por área) y Mantenimiento marca quiénes van (personalAsignado). Se guarda personal,
                           personalUids y firmas { uid: { nombre, imagen, firmadoEn } }; los demás firman en verRevision
                           (update solo de firmas.{uid}: regla soloMiFirma). faltanFirmas(r) (mantenimiento_comun.js):
                           mientras falte una, Cambios no ve Órdenes ni Mapa (pantallaPendiente escucha la revisión y entra
                           sola al firmar el último) y Mantenimiento no inicia la jornada (solo si va en ese vehículo).
                           Revisiones de antes de las firmas (sin personal) no piden firmas.
                           INTERRUPTOR (solo admin, en Revisión de vehículos debajo del selector): revisionActiva en la
                           config del área (revision_config/{AREA}; mantenimiento_config/general para Mantenimiento).
                           false = a los técnicos no se les pide nada (faltaRevision/avisoInicio vía revisionActiva(),
                           con 1 min de caché; Mantenimiento lee cfg.revisionActiva). Sin el campo = activa.
                           Vista previa del técnico: tarjeta "… de hoy lista" en su Inicio (avisoInicio) con la revisión
                           y "Ver formato (PDF)": la pestaña se abre en el mismo toque (si no, el teléfono la bloquea);
                           en Android se descarga y la abre su visor.
                           Factibilidades (moto, AREAS_REVISION.Factibilidades, por: 'tecnico', tipo: 'moto'):
                           "Checklist de motocicleta" (views/revision_moto.js): moto de la lista de la oficina (SOLO placa,
                           sin marca ni modelo, o "Otra"), kilometraje, 20 elementos OK/No OK con comentario, 7 de EPP Sí/No con
                           observación, observaciones, resultado general (RESULTADOS_MOTO: apta / mantenimiento /
                           no_apta) y firma del conductor (js/firma_pad.js). Uno por técnico al día
                           (factibilidades_revisiones/{fecha}_{uid}); bloquea Órdenes y Mapa de Factibilidades.
                           "No apta" NO bloquea más: se registra y la oficina lo ve en rojo (lo pidió la oficina).
                           "No aplica" (ok: 'na', no es falla) solo en los elementos "(si aplica)" y "Otros" (admiteNoAplica).
                           Config: revision_config/Factibilidades { motos: [{ id, placa, modelo }], puntosMoto, epp }.
                           Oficina: views/revisiones.js (Inicio de oficina, Gestión, "Revisión de vehículos") junta las
                           revisiones de TODAS las áreas con un selector de área arriba (Cambios, Caracterización,
                           Reclamos, AMI, Factibilidades y Mantenimiento).
                           Las áreas salen de REVISIONES_OFICINA en este archivo (colección, 'pareja', 'tecnico' o 'vehiculo',
                           documento de config, lista base de herramientas): para sumar un área a esa página, agregar
                           su entrada ahí. Mantenimiento conserva su pestaña "Vehículos" (mismos datos y misma config
                           mantenimiento_config/general; los Ajustes guardan con merge solo el campo que cambia).
  flota.js                 lista ÚNICA de vehículos y motos de toda la empresa (un vehículo puede salir con cualquier
                           área): revision_config/flota { vehiculos: [{ id, nombre, tipo: 'vehiculo'|'moto', modelo }] }.
                           La revisión de vehículo (Cambios, Mantenimiento) usa los 'vehiculo'; el checklist de moto, las
                           'moto' (las motos SOLO con placa; el modelo es opcional y solo para vehículos). Se maneja en
                           Revisión de vehículos, Ajustes (la misma tarjeta en todas las áreas).
                           Mientras no exista se arma juntando las listas viejas de cada área; la oficina la guarda así
                           al abrir la página (guardarFlotaInicial). Las listas viejas ya no se usan.
                           Mantenimiento por km (oficina, pestaña Kilometraje): cada vehículo puede llevar
                           mant { cada, proximoKm, ultimoKm, ultimaFecha, ultimoPor, historial } en esa misma lista
                           (NO en vehiculos_km: los técnicos la reescriben). estadoMant: vencido / próximo
                           (faltan AVISO_MANT_KM=500 o menos) / al día. Registrar uno hecho: próximo = km + cada.
                           Escritos a mano ("Otro"/"Otra" en la revisión): claveVehiculo compara sin espacios,
                           guiones ni mayúsculas ("P 123-456" = "p123456"). La revisión y el checklist de moto
                           los guardan con el id del de la lista si coincide (buscarEnLista); Kilometraje junta
                           las variantes (vale el último más reciente; Corregir toca ese documento) y a los que
                           no están en la lista les da "Agregar a la lista" (con el MISMO id de su kilometraje);
                           Ajustes no deja repetir con otra escritura y reusa el id del kilometraje que exista.
  kilometraje.js           kilometraje en la revisión antes de salir (Cambios, Mantenimiento y la moto de Factibilidades).
                           Último por VEHÍCULO (no por área) en vehiculos_km/{vehiculoId} { km, area, fecha, uid, … }: el
                           nuevo NO puede ser menor (validarKm en la app + regla de Firestore); si sube más de
                           SALTO_GRANDE (1000 km) se pide confirmar. Revisión y último km se guardan en un batch (si la
                           regla rechaza el km, tampoco se guarda la revisión). La revisión guarda kilometraje y
                           kmAnterior (lo recorrido = kilometraje - kmAnterior). Oficina: Revisión de vehículos,
                           pestaña Kilometraje (por vehículo, 7 y 30 días, Excel) y "Corregir" el último si alguien se
                           equivocó (si no, el vehículo queda trabado).
  firma_pad.js             recuadro para firmar con el dedo (abrirPad): firmas de la jornada de Mantenimiento y del
                           checklist de moto de Factibilidades
  selector.js              selector con diseño de la app en lugar de la lista nativa del teléfono (el recuadro gris de
                           Android no se puede estilizar): mejorarSelects(contenedor) esconde cada <select class="form-input">
                           y abre una hoja con las opciones; el <select> sigue mandando (valor y 'change'). Lo usa Mantenimiento
```

XLSX (SheetJS) y Firebase compat son **globales** (`XLSX.utils.*`,
`firebase.firestore.Timestamp.now()`), no se importan como módulos.

**Excel y PDF se cargan al usarlos (js/libs.js)**, NO en index.html: pesaban 1.2 MB y
retrasaban 2 s la primera apertura en teléfono lento. Antes de usar `XLSX`: en una
función con try/catch que muestra el error, `await cargarXLSX();`; en un botón sin
manejo de error, `if (!await xlsxListo()) return;` (avisa solo). Antes de jsPDF:
`await cargarPDF();`. sw.js las guarda en el teléfono (funcionan sin señal). No volver
a ponerlas en index.html.
`session` trae `role`, `displayName`, `uid`, `asignacionActual:{area,destino}`
(destino = nombre de la pareja). Cada vista exporta `init(container, session)`.

## Las áreas — diferencias clave

| Área | Identificador | Colección órdenes | Notas |
|---|---|---|---|
| Cambios | WO | `cambios_ordenes` | tiene urgentes y "marcar azul" |
| Caracterización | NC | `caracterizacion_ordenes` + `caracterizacion_retiros` | instalación (titular+2 suplentes, cascada de niveles) y retiro son colecciones separadas; el dashboard debe sumar AMBAS |
| AMI | **NC (no WO)** | `ami_ordenes` | ruta diaria (no lista completa como Cambios); tiene sistema de residuos (`fechaRuta`), padrón de "ya cambiados" (`ami_cambiados`), historial (`ami_historial`), metas configurables (`ami_config`) |
| Reclamos | WO+NC | `reclamos_siget` | solo obligatorios: WO, NC, Concepto; el resto opcional |
| Factibilidades | `numeroOrden` | `factibilidades_ordenes` + `factibilidades_config` | ver SPEC_Factibilidades.md. **Sin parejas**: el técnico se asigna con `destino:'Individual'` (fijo, para no romper vistas que esperan destino) y las órdenes van por `asignadoUid`. El semáforo de días hábiles se calcula en el cliente, nunca se guarda |
| Mantenimiento | jornada (id) | `mantenimiento_jornadas` + `mantenimiento_trabajos` + `mantenimiento_firmas` + `mantenimiento_config` | no eléctrico (maleza, pintura, poda en subestaciones). **Sin órdenes ni mapa**: el encargado de la cuadrilla (área `Mantenimiento`, `destino:'Individual'`) llena una jornada por subestación y día. La oficina NOMBRA al encargado de la cuadrilla (Ajustes, `mantenimiento_config/general.encargado` {uid,nombre}): solo él inicia jornadas (app: puedeIniciarJornada; regla: puedeIniciarJornada()); sin nombrar, cualquiera del área. **Formato de finalización** (hoja "MANTENIMIENTO DE SUBESTACIONES" del Plan_de_Mantenimiento.xlsx de la oficina, TAL CUAL): al cerrar la jornada con "Trabajo terminado" se abre `views/mantenimiento_formato.js` (prellenado en SI con lo marcado en las jornadas del trabajo; SI/NO/N/A en los 32 puntos, comentarios, firma del jefe de faena obligatoria en el teléfono, supervisor opcional) y se guarda en `mantenimiento_trabajos/{id}.formato`; el PDF (`js/mantenimiento_formato.js`) copia la cuadrícula del Excel (anchos, altos, bordes, casillas, logo `img/logo_innova.png`). Pendientes en el Inicio del encargado; la oficina lo descarga o lo llena en Trabajos. Las actividades de la jornada son los 32 puntos del formato (`PUNTOS_FORMATO`). `estado` `'abierta'` → `'cerrada'` (la oficina puede reabrir). Un **trabajo** junta los días de una misma subestación mientras siga `'en_curso'` (la jornada guarda `trabajoId`, `diaTrabajo`; al cerrar, `trabajoEstado` `'sigue'`/`'terminado'`). El personal son los usuarios asignados a Mantenimiento (`personal` [{uid,nombre}], `personalUids`); **cada uno firma desde su teléfono** en `mantenimiento_firmas/{jornada}_{uid}`. Fotos sin momento, ordenadas por `tomadaEn`. Reglas en `firestore.rules` y `storage.rules` (copias de referencia) |

**Estados reales que escriben los mapas** (usar exactamente estos, no inventar):
- Cambios/AMI: `estadoCampo` = `null` (pendiente) → `'hecha'` → `'aprobada'`
- Caracterización instalación: `estado` = `null` → `'por_confirmar'` → `'confirmada'`
  (NUNCA usa el valor `'hecha'` — es un error común confundirlo con Cambios/AMI)
- Caracterización retiro: `estado` = `null` → `'retirado'` / `'no_retirado'`
- Factibilidades: `estado` = `null` (abierta) / `'visita'` (sin acceso, sigue
  abierta) → `'cerrada'`, con `resultado` `'factible'` / `'no_factible'` /
  `'sin_acceso'`. Toda orden nueva se guarda con `estado: null` EXPLÍCITO
  (las consultas de abiertas usan `== null` y no encuentran el campo faltante)
  Revisión de la oficina (campo `revision`, solo lo escribe la oficina):
  cerrada sin `revision` (o con `'devuelta'`) = por revisar → `'aprobada'`.
  "Devolver al técnico" reabre la orden (`estado` null o `'visita'`, borra
  `fechaHecha`/`hechaPor`) con `revision: 'devuelta'` y `motivoDevolucion`.
  Cada acción queda en el arreglo `revisiones` (ver factibilidades_cerradas.js)
  `'quitada'`: al reemplazar el mapa (importador), las abiertas que ya no vienen
  en el Excel no se borran; quedan así (con `estadoAntesDeQuitar`) y no salen en
  ninguna lista. Si vuelven en otra carga, se reactivan solas
  Importador: al actualizar una orden que ya existe, un dato vacío del Excel
  no borra el guardado. Sin fecha (Liberación real / Fe.aviso) pero con
  DíasTransc, la fecha se calcula (`fechaEstimada: true`, ver estimarFechas);
  una fecha calculada nunca reemplaza una real

## Sistema de diseño (rediseño premium en curso, ir por partes)

CSS con prefijo `ds-` al final de `styles.css` — documentado ahí mismo con
una guía de qué clase usar para qué (tipografía, tarjetas, chips, acciones,
barras). Antes de crear estilos nuevos en una pantalla, revisar si ya existe
la clase `ds-` correspondiente. Regla de estandarización: **reusar clases
existentes** (`estado-badge`, `pareja-chip`) en vez de crear otro sistema de
chips paralelo.

Estilo de referencia: tarjeta premium con degradado (una sola por vista, la
protagonista — no abusar de varias tarjetas con degradado en la misma
pantalla), tipografía fina (peso 500, no 800), mucho aire entre secciones.
Colores de acento por área ya definidos: cm (aqua, Cambios), cr (rojo,
Caracterización), am (morado, AMI), rc (amarillo, Reclamos), fb (rosa,
Factibilidades; no verde/amarillo/rojo para no confundirse con el semáforo).

**Legibilidad de campo:** los técnicos trabajan bajo el sol — cualquier
panel de detalle en un mapa necesita alto contraste (blancos, no grises
tenues) y la dirección/dato clave destacado en un recuadro, no en texto
plano. Ya aplicado en los tres mapas.

## Migración de rediseño — estado

Hecho: dashboards (técnico, admin, asistente, Reclamos), login, topbar/navbar,
paneles de detalle de los 3 mapas, botones fijos abajo en el panel de Cambios,
AMI y Caracterización (esta última vía `.crc-hoja:has(.panel-actions-fixed)`,
su propio contenedor de hoja, distinto de `.mapa-panel`). Listas de órdenes
(Cambios/AMI/Caracterización/Reclamos) normalizadas: clase `.orden-card.stacked`
en vez de repetir el override inline de layout, barra de búsqueda compartida
`.buscar-wrap`/`.buscar-input`, y estado vacío unificado en `.dev-module` en
las 4 (antes cada una tenía su propia variante).
Pendiente cuando se retome: leyendas/barras de control de los mapas si hace
falta más pulido, Bodega, Usuarios.

## Cómo funciona la app en la operación real (contexto de negocio)

**El ciclo general de una orden** (Cambios, AMI): DELSUR entrega un listado
de medidores a cambiar → el admin lo sube a la app → se asigna a cuadrillas
("parejas", 2 técnicos) dibujando un polígono en el mapa o uno por uno →
el técnico ve solo sus puntos, va a cada dirección, marca la orden como
hecha (con posibles pasos intermedios: visita sin éxito, mal ubicado,
pedir ayuda) → el admin/asistente revisa lo marcado y lo confirma/aprueba →
solo entonces cuenta como cerrado del todo.

**Caracterización es más compleja**: cada punto tiene un titular y hasta 2
suplentes (por si el titular no está o no coopera). El técnico intenta
primero con el titular; si no resulta, "revela" al siguiente suplente en
cascada. Al marcar hecha, queda registrado CON QUIÉN se logró (`logranoEn`:
titular/suplente1/suplente2) — importante para trazabilidad. Además de
instalar, hay una campaña paralela de RETIRO de medidores viejos —
son flujos y colecciones separadas que conviene siempre sumar juntas para
cualquier métrica de avance de esa área.

**AMI es una campaña que va y viene**: se muestra u oculta en la oficina con
`AREAS_OCULTAS` (`js/areas_ocultas.js`); no se borra nada. Volvió el 2026-12-28.
Sus pantallas siguen el diseño de Cambios y usan los mismos módulos del mapa
(barra, ficha, hoja, capa, punto_hecho, pareja_dia, listo): si cambia el diseño
de Cambios, revisar también `ami.js` y `ami_mapa.js`. `alEntrar()` de
`ami_mapa.js` abre el mapa ya con una orden o con "Generar orden". Está en
Productividad (`AREAS.ami` de `js/prod_datos.js`) y tiene la revisión diaria de
vehículo de las parejas (`ami_revisiones`), las dos desde 2026-12-29.

**AMI, "por confirmar" incluye los condominios**: van aparte de la ruta en el
avance del día y las listas, pero `condosPorConfirmar()` (ami.js) los suma en el
Panel, el filtro "Por confirmar" y la hoja (ahí, por edificio), porque Áreas e
Inicio cuentan todo `ami_ordenes` y tiene que salir el mismo número.

**Subir cualquier Excel: ventana única `js/carga_previa.js`** (Cambios: mapa,
urgentes, calendario, ruta especial y marcar en azul; AMI: ruta, condominio,
historial y ya cambiados; Caracterización, Reclamos y Bodega; Factibilidades usa
sus piezas). `elegirExcel(fn)` abre el selector, `abrirCarga()` la ventana y
`v.mostrar({ total, filas, puntos, revisar, alCargar })` lo que va a pasar. Nunca
dentro de la página ni con `confirm()`. El número grande es lo que de verdad se
crea; los repetidos del archivo se cargan una vez y una coordenada vacía es "sin
ubicación", no 0. **"Reintentar" vuelve a llamar a `alCargar`**: las referencias
`.doc()` de lo nuevo se crean ANTES, para no duplicar (en Bodega, `avance.hechas`
guarda qué filas ya sumaron stock).

**AMI es distinto a Cambios en el origen del trabajo**: en Cambios, DELSUR
da el listado completo y el equipo decide qué trabajar cuando quiere. En
AMI, DELSUR manda una RUTA DIARIA (~30 puntos) que se espera terminar ESE
día; rara vez se completa, y llega una ruta nueva al día siguiente. De ahí
salen dos necesidades reales del negocio:
  - **Residuos**: lo que quedó pendiente de rutas de días anteriores debe
    distinguirse de la ruta de hoy (campo `fechaRuta` por orden, calculado
    como "arrastrada" si es de un día anterior y sigue sin hacer). Al subir
    una ruta con anticipación (ej. viernes para el sábado), el admin puede
    elegir la fecha real de esa ruta para que no cuente como arrastrada
    antes de tiempo. "Sin día fijo" (`sinDia: true`, sin `fechaRuta`) es para un
    listado de pendientes que se trabaja en varios días: nunca sale arrastrada.
    El importador lee todas las hojas con NC/Contrato (listado DELSUR:
    "Residencial" y "Forma S", con Serial, Transformador, Medidor a Instalar…).
  - **"Dejar solo este listado"** (al cargar la ruta): lo demás se OCULTA, no se
    borra (`archivada: true`, `archivadaLote`); se vuelve a mostrar en Acciones,
    Órdenes ocultas. Todo lo que lea `ami_ordenes` para listas, mapa o pendientes
    filtra con `visibleAmi` (ami_padron.js); Productividad y el Excel del día SÍ
    las cuentan. Lo trabajado hace más de 15 días vuelve como orden NUEVA y la
    vieja queda oculta con su historia. `sinPadron: true` = sale aunque el NC
    esté en "ya cambiados" (usar `enPadronAmi`, no `padron.has`).
  - **Puntos ya cambiados por error**: como varias parejas trabajan zonas
    contiguas, a veces mandan a un técnico a un punto que otra pareja (o
    una campaña anterior) ya resolvió. El asistente lleva un registro
    manual de esto; se sube a un padrón permanente (`ami_cambiados`) que
    cruza automáticamente contra las órdenes: al técnico esos puntos se le
    ESCONDEN del todo (para que nunca vaya), al admin se le muestran en
    verde "Ya cambiada" sin tocar el estado real de trabajo.

**Metas**: cada área tiene una meta diaria de referencia para saber si el
ritmo de trabajo va bien. Cambios (15 por pareja) y Caracterización (7
instalaciones + 12 retiros por pareja, metas separadas porque son trabajos
distintos) las cambia la oficina desde **Productividad** y se guardan en
`metas_config/general` ({cambios, caractInst, caractRet}; regla: leen los
activos, escribe la oficina, enteros de 1 a 1000). Factibilidades sigue en
`factibilidades_config/general.meta` (13 por defecto), editable desde su
pantalla o desde Productividad. AMI la tiene configurable pareja por pareja
(`ami_config/metas` = {parejas: {…}, general}) porque el volumen de la ruta diaria
varía: la propia se pone en el Panel de AMI y la general (para las que no tienen)
en Productividad, Metas. Siempre leerla con `metaAmiDe(datos, pareja)` (js/metas.js).
En Productividad cada registro lleva la meta de SU pareja (`metaDia` de cada fila),
así que ahí no se usa `metaDe('ami')` sino `metaDiaDe` / `metaRef` (promedio, para
textos y la línea de las gráficas). Sin ninguna meta puesta se compara con
`META_AMI_DEFECTO` y el técnico no ve meta.
  - **Una sola fuente: `js/metas.js`**. `metas()` devuelve las vigentes,
    `cargarMetas()` las lee (cada 10 min; app.js la pide al entrar) y si no
    se pueden leer quedan las de siempre (`METAS_DEFECTO`). `META_CARACT`
    tiene getters: siempre da la vigente. NUNCA volver a poner un 15 / 7 / 12
    fijo en una pantalla ni guardar la meta en una const de módulo: leerla al
    pintar. Ahí mismo están los criterios de conteo (`cambioRealizado`,
    `instalacionLograda`, `retiroHecho`) para que todas las pantallas cuenten igual.
  - **Productividad** (`js/views/productividad.js`, solo admin/asistente,
    pestaña "Metas" del menú): área (Cambios, Caracterización,
    Factibilidades, AMI) × día/semana (lun–dom)/mes con flechas. La meta de un
    periodo = meta diaria × días TRABAJADOS (con al menos una realizada), así
    una pareja que no salió no baja el cumplimiento; hoy, en la vista del día,
    salen también las parejas asignadas sin nada todavía (solo si nadie de
    ellas marcó algo). **El equipo se arma ORDEN POR ORDEN, no por la pareja
    asignada en la app** (`o.pareja` no siempre es quien la hizo: las parejas
    se mueven y alguien de otra pareja marca órdenes que siguen asignadas a la
    anterior; agrupar por `o.pareja` juntaba 3-5 personas y a cada una le
    contaba lo de todas). Equipo de una orden = quien la marcó (`hechaPor`) +
    con quién salió ese día según la revisión del vehículo que lo incluye
    (`personal` de `cambios_revisiones` / `caracterizacion_revisiones` / `ami_revisiones`, por
    `fecha`); sin revisión, `parejaDelDia` (Cambios y AMI: lo que guardó el
    teléfono, puede traer de más); si no, solo quien la marcó. A cada técnico
    se le cuenta lo de su equipo real de cada día, y el total del equipo
    cuenta cada equipo-día una vez. Consulta por rango de `fechaHecha`
    (retiros: `fechaHecho`; visitas de Cambios: `fechaVisita`) con get(); los
    periodos ya cerrados quedan en memoria y el periodo en curso se reusa 2 min.
    Diseño
    pensado para leerse rápido (la oficina pidió explícitamente MENOS
    gráficas: una versión con dispersión, pesas, acumulado, mapas de calor,
    etc. resultó "no entendible"): cada vista empieza con **"Lo importante"**
    en frases con icono (cuántos cumplen la meta y quiénes, los dos más lejos
    de la meta, quién más mejoró y quién más bajó contra el periodo anterior)
    y lleva a lo mucho UNA gráfica sencilla. No volver a llenarla de gráficas.
    **Todo es POR TÉCNICO**: las parejas cambian casi a diario (los técnicos
    no son fijos), así que el número de pareja no le dice nada a la oficina.
    Nunca mostrar "Pareja N" como unidad de análisis; en su lugar, con quién
    trabajó cada técnico ("con Beto (5 días) y Ana (1 día)"; `companeros` y
    `conDia` de `agrupar(..., true)`, texto con `conQuienTxt`). A cada técnico
    se le cuenta lo que hizo con quien iba ese día. Solo el total del equipo
    se cuenta por pareja de cada día (para no contar doble) y la meta sigue
    siendo por pareja al día.
    **Solo se compara a quien fue suficientes días** (`diasMinimos`: la mitad
    de los días que trabajó el equipo en esa área, redondeado hacia arriba;
    en la vista del día no aplica): quien fue un día a una campaña y llegó a
    la meta no es "el mejor técnico". Los que fueron menos días salen aparte
    ("Fueron pocos días", sin puesto), no entran en Lo importante ni en el
    puesto de la ficha (que avisa "Pocos días"), y en Tendencia sus periodos
    cortos no cuentan para el cambio ni el promedio. Excel: "Se compara".
    Dos vistas (recuerda la última en localStorage `pd_vista`):
    - **Técnicos**: "Cómo va el equipo" (anillo con el %, cuántas de cuántas,
      cuánto falta, puntos contra el periodo anterior), Lo importante (por
      técnico), buscador, orden (cumplimiento, más mejoró, nombre; en PC
      también "Al día" desde la tabla) y la lista (tarjetas en el teléfono,
      tabla en PC) separada en "Cumplen la meta" / "Abajo de la meta" / "Sin
      trabajo todavía": %, barra, flecha contra el anterior, con quién
      trabajó, total, al día y días con la meta. En semana/mes, "Cada día"
      (promedio por pareja contra la meta; el subtítulo dice cuántos días se
      llegó y cuál fue el mejor). Excel: Resumen (con "Trabajó con") y Por
      día (con "Con").
    - **Tendencia**: Semana = últimas 8 semanas, Mes = 4 meses, Día = 14 días
      (sacados de las semanas). Lo importante (el equipo en el último periodo
      con trabajo contra el anterior, en cuántos llegó a la meta, más mejoró,
      más bajó, mejor promedio), una gráfica del cumplimiento del equipo y
      cada técnico con su línea chica, su % y el cambio (en Día, hoy no se
      compara porque va en curso). Excel.
    Archivos: `js/prod_datos.js` (estado `E`, fechas, consultas y cálculos),
    `js/prod_graficas.js` (SVG propio: columnas, líneas, anillo, línea chica;
    tooltips con textContent), `js/prod_ficha.js` (la ficha y los ayudantes
    `importanteHtml` / `listaNombres` de las frases).
  - **Ficha** (tocar un técnico): anillo de cumplimiento, puesto, con quién
    trabajó y puntos contra el periodo anterior; Lo importante
    (días con la meta, promedio al día contra el equipo, mejor día, horario
    promedio y ritmo, calidad: Cambios efectividad = realizadas / (realizadas
    + visitas), Caracterización logradas / cerradas, Factibilidades %
    factibles); día por día (columnas + promedio del equipo + meta) y tabla
    por día (con quién fue cada día). Las horas salen de la hora en que se MARCÓ en el teléfono (no de
    cuando se hizo de verdad).
  - **Modo presentación** (botón "Presentar"; `js/prod_presentacion.js`,
    se carga solo al abrirlo): pantalla completa página por página para
    enseñar a jefaturas o a cada técnico (flechas, teclado ← → Esc, deslizar).
    Usa el periodo elegido en Productividad y TODAS las áreas. "Todo el
    equipo": portada con un anillo por área y, por área, Cómo va (frases),
    Ranking y quién cumple (10 por página; los de pocos días aparte),
    Día por día, Tendencia (8 semanas / 4 meses / 14 días, con quién más
    mejoró y bajó) y Calidad y horarios. "Un técnico": portada y, por área en
    que trabajó, Resultado, Día por día contra el equipo, Calidad y horario y
    Tendencia contra el equipo. Mismas reglas de conteo y de `diasMinimos`.
    Lee el área de `E`: para calcular cada área la cambia y la regresa
    (`conArea`). En el teléfono las tablas esconden columnas (`.pp-ext`) y
    las pasan como línea bajo el nombre (`.pp-solo-cel`).

**Bodega**: los técnicos reciben material (medidores, insumos) y lo van
consumiendo en campo; hay que poder ver existencias, registrar salidas, y
que el material se pueda devolver si sobra. Es transversal a todas las
áreas, no específico de una.

**Reclamos SIGET**: no es una campaña de instalación en campo con mapa —
es una bitácora de órdenes que ya se atendieron por otra vía y hay que
dejar constancia regulatoria (WO, NC, concepto de lo que se hizo). Cada
mes llega un archivo oficial de DELSUR con el detalle completo; ese
archivo debe COMPLETAR (no duplicar) lo que los técnicos ya metieron
día a día con lo mínimo.

## Decisiones de diseño específicas (el "por qué" de cómo se ve cada cosa)

Estas son decisiones de gusto/producto ya validadas con el usuario tras
varias iteraciones. No cambiar sin que el usuario lo pida — si algo parece
mejorable, preguntar primero, porque probablemente ya se probó otra forma
y se descartó por una razón concreta.

**Referencia de estilo elegida**: apps tipo fintech premium (Payloop). Se
evaluaron dos referencias (una app fiscal más sobria, y Payloop con tarjeta
de degradado) — el usuario prefirió el estilo Payloop: tarjeta con
degradado y sombra como elemento protagonista, tipografía fina.

**Tipografía**: los números grandes deben ser peso 500 (fino/elegante),
NO 800 (se ve "grueso" y no gustó en la primera iteración). Mucho aire
entre líneas y secciones — el primer intento se sintió "muy cargado" antes
de espaciarlo.

**Regla de "una sola tarjeta premium por vista"**: probamos poner dos
tarjetas con degradado en la misma pantalla (identidad+avance Y la meta) y
se sintió que "competían" visualmente — cansa. Se quedó en UNA protagonista
por vista; lo demás plano/sobrio (`ds-card`, no `ds-pcard`).

**Dashboard del técnico — estructura final acordada** (iterada varias veces,
esta es la versión aprobada):
  1. Tarjeta premium (degradado del color del área) arriba de todo, con:
     nombre del técnico, "Área · Pareja", fecha (badge arriba-derecha),
     LA META DEL DÍA (número grande, barra, "faltan N para la meta"), y
     debajo de una línea divisoria, la cuadrilla en texto ("Con Fulano,
     Mengano") — NO como chips sueltos, NO como sección aparte con título
     "Tu cuadrilla" (se probó y "se veía feo", desencajaba).
  2. Fila de accesos rápidos (Órdenes, Mapa, Bodega, Devolver) — planos,
     sin degradado.
  3. Tarjeta PLANA (`ds-card`, no premium) con el AVANCE TOTAL de la
     campaña (acumulado histórico de la pareja) — barra simple, label
     "Avance total" (nunca decir "avance de hoy" para un número que es el
     acumulado — confunde).
  4. Mini-stats (pendientes/hechas/total) en tarjetas planas.
  Nota: se intentó al revés (avance arriba en la premium, meta abajo
  plana) y el usuario pidió invertirlo — la meta es lo accionable del día,
  merece ser protagonista; el acumulado es solo contexto.

  Caso especial Caracterización: en vez de una barra de meta única, van
  DOS barras dentro de la misma tarjeta premium (Instalaciones X/7,
  Retiros X/12) porque son dos metas independientes.

**Chip de identidad (versión descartada)**: se probó un chip pequeño tipo
píldora ("AMI · Pareja 1") flotando como header separado de la tarjeta —
el usuario dijo "me encanta el chip pero debería estar arriba del todo,
integrado" → de ahí se llegó a fusionarlo dentro de la tarjeta premium
como está ahora. El estilo visual del chip (color de fondo del área al
15% de opacidad, texto en el color sólido del área) SÍ se conservó, solo
cambió dónde vive.

**Dashboard del admin/asistente — simplificado a propósito**: el usuario
pidió explícitamente NO reconstruir el panel viejo (que leía stats de
todas las áreas — caro en lecturas de Firebase). Versión aprobada: tarjeta
premium simple (nombre, rol, fecha, SIN métricas dentro) + accesos directos
en grid 2 columnas agrupados por "Campañas" y "Gestión" + sección "Personal
activo hoy" (sí se pidió explícitamente reincorporar esto, es información
que el admin considera crucial: quién trabaja, en qué área, con quién,
agrupado por área/pareja en chips).

(Rediseño dic 2026: el Inicio de oficina es "En vivo": solicitudes de material, hecho hoy,
ahora mismo y "Personal de hoy". Los accesos directos de Campañas/Gestión se quitaron
porque ya están en el menú; en el teléfono queda "Revisión de vehículos" al final.)

**Reclamos usa el mismo patrón de tarjeta premium** que las demás áreas
(identidad + fecha) pero sin meta/avance porque no aplica a su flujo de
bitácora — solo accesos rápidos debajo.

**Legibilidad de campo (paneles de detalle en los 3 mapas)**: iteración
importante — la primera versión "legible" se pasó de tamaño (letras
gigantes, "se ve feo" fue el feedback). Se ajustó a un punto medio: el
peso real de la legibilidad lo da el CONTRASTE (blanco casi puro sobre
fondo con recuadro semitransparente), no el tamaño de fuente exagerado.
Tamaños finales: NC/WO título ~17px, dirección en recuadro destacado ~13px
peso 500, datos técnicos (medidor/DS/etc.) en grid de tarjetas ~14-15px.

**Botones de acción fijos (sticky) en el panel del mapa**: se pidió
SOLO para Cambios por ahora (no AMI ni Caracterización todavía) porque en
Cambios las direcciones son más largas y el panel scrollea más — el
usuario notó que tenía que hacer scroll para llegar a "Realizada". Técnica:
CSS `:has()` para separar un `.panel-scroll-info` (scrollea) de
`.panel-actions-fixed` (pegado abajo). Es CSS moderno; si algún teléfono
muy viejo no lo soporta, degrada con gracia a scroll normal (no rompe).

**Barra de los mapas** (`js/barra_mapa.js`, Cambios, Caracterización,
Factibilidades y AMI): abajo, Buscar | Filtrar | Urgentes (en AMI, Arrastradas).
La leyenda ES el filtro (símbolo como en el mapa + cantidad; dentro de un grupo
se suman, entre grupos se cruzan). Urgentes = tarjetas que se pasan de lado y el
mapa va a cada una (en Factibilidades, las vencidas; en Caracterización el tercer
botón muestra u oculta los retiros). La búsqueda pone lo pendiente primero y lo
hecho aparte. La vista solo entrega datos crudos; el escape lo hace el módulo.
Asignar por zona respeta el filtro: solo cuenta y asigna lo que se está viendo.
Símbolo o estado nuevo en un mapa: agregarlo también en `gruposFiltro()`.

**Agrupamiento de pines en el mapa (spiderfy/cluster) — PROBADO Y
REVERTIDO**: se implementó con `Leaflet.markercluster` para resolver pines
muy encimados en AMI, pero los TÉCNICOS reportaron que les resultaba
incómodo en campo → se quitó por completo (también de `index.html`: se cargaba
sin usarse en cada apertura). En su lugar, el
problema de "no puedo tocar el pin de abajo" se resolvió distinto: al
tocar un punto, si hay varias órdenes dentro de un radio de ~22px en
pantalla, se muestra una LISTA para elegir cuál abrir — sin mover ni
agrupar visualmente ningún pin. Esta es la solución que se queda. No
reintroducir clustering sin que el usuario lo pida de nuevo explícitamente.

**Colores de degradado de tarjeta premium por área** (ya en `ds-pcard`):
cm (Cambios) `#2dd4bf→#1a9e94→#0f5f5a`, cr (Caracterización)
`#f87171→#c2443f→#7a2825`, am (AMI) `#6d54c8→#4f3a9e→#332363`, rc
(Reclamos) `#fbbf24→#d97706→#92590a`, fb (Factibilidades)
`#f472b6→#c0307a→#6e1846`, otc/admin `#5b8def→#3f63b0→#26386e`.

**Login**: rediseño solo de CSS (no se tocó el HTML ni la lógica de auth).
Logo con degradado azul-cian (`#3b82f6→#22d3ee`) con sombra, botón de
ingresar sólido con el mismo degradado (antes era outline vacío — se
cambió a sólido para que se sintiera más "premium"/invitante).

### Inicio del técnico ("Tablero")
- `js/tablero.js`, igual para Cambios, Caracterización, Factibilidades, AMI, Reclamos y Consulta: meta con arco mediano (ni 128 px ni a todo el ancho: ya se probaron las dos) y "Hoy vas con" con los nombres a la vista, mapa pequeño (solo se mira; "Seguir ruta" abre el mapa), cuadros de 2 en 2 y barras de la semana. Mantenimiento conserva su inicio con las jornadas.
- Las tarjetas (`.tb-c`) son de vidrio: dejan ver el resplandor de arriba. Toda tarjeta nueva de página va en esa misma regla ("Tarjetas de la página" en styles.css), si no queda plana.
- El mapa pequeño va siempre en vista de calle (la oficina lo pidió), aunque el mapa grande esté en satélite.
- El mapa pequeño usa la ubicación solo si el permiso ya estaba dado: el Inicio nunca lo pide.
- Cuadros que llenan otros módulos: `#tb-veh` (revisión, `js/revision_vehiculo.js`) y `#tb-mat` (despachos, `home.js`). El de urgentes llama a `pedirUrgentes()` de `js/barra_mapa.js` y abre el mapa con las tarjetas.
- Sin la revisión del día, `.rv-pend` atenúa meta y mapa.

### Mantenimiento en la oficina ("Línea de tiempo")
- Pestaña Trabajos: 14 días en teléfono, 21 en PC; una fila por subestación. Punteado = en curso sin jornadas nuevas; a los 3 días (`DIAS_SIN_JORNADA`) sale el aviso para marcarlo terminado. "Por atender" = terminados sin formato.
- Jornadas, Vehículos y Ajustes usan las mismas tarjetas (`.tb-c`, `.mo-`). La oficina ve cada área con el color de esa área (fondo, botones y barras; `AREA_PANTALLA` en `js/router.js`); Inicio, Áreas, Bodega, Metas, Usuarios y Revisiones van en azul.

### Prioridad de Factibilidades ("Tabla")
- Técnico por Vencidas / Hoy / Mañana, más oscuro donde hay más. Tocar un número abre esa lista; "Reasignar" (solo PC) la abre con la selección encendida. No volver a poner los cuatro números sueltos arriba: repetían la tabla.

### Ventana de la orden en los mapas ("Placa del medidor")
- Contenido: `js/ficha_mapa.js` (cabeza, placa, lugar, lista, accesos). Cambios, Caracterización (instalaciones y retiros, técnico y oficina) y Factibilidades usan las mismas piezas; en Factibilidades la placa es el plazo. No volver a las cajitas iguales: lo que se compara en campo es el número del medidor, por eso va grande y arriba.
- Movimiento: `js/hoja_mapa.js`. Se abre corta y sigue al dedo; se vuelve al mapa con la X, deslizando abajo o tocando el mapa. Solo se mueve con `transform`: animar la altura se trababa en teléfonos.
- En PC (820 px o más) sale a la derecha.

### Errores: pastilla desde arriba (`js/aviso_error.js`)
- TODO error se ve igual: `avisoError('texto')` o `toast(texto, 'error')`. Nada de cajas rosadas, campos en rojo ni `alert()` para errores.
- `.form-error` no pinta nada: al ponerle texto y `display='block'` su animación avisa y sale la pastilla (luego se vuelve a ocultar sola para poder repetir). `.form-error.fijo` es la excepción, para un aviso que debe quedarse dentro de una lista.
- En la entrada no hay botón "Ingresar": entra la flecha del teclado (`#btn-login`).

### Órdenes realizadas en los mapas
- Lo realizado se ve igual en Cambios y Caracterización: verde lleno `HECHA` con palomita (`js/punto_hecho.js`; en Cambios se dibuja en el lienzo, de lejos solo el verde). No volver al verde transparente: se confundía con el turquesa de Pareja 1.
- Varias órdenes encimadas en Cambios: `tocarPunto()` saca una lista para elegir (como en los otros mapas) y de cerca un numerito dice cuántas hay (`ponerCuantas`; "1/2" en verde = una hecha de dos). Lo pendiente se dibuja encima de lo realizado.
- Marcar realizada NUNCA espera una consulta: `parejaDeHoy()` (`js/pareja_dia.js`) da los nombres de la pareja en menos de 2 s (respuesta, lo último sabido, copia del teléfono o solo el propio). Antes, con mala señal, la orden no se guardaba hasta que contestara el servidor.

### App en mantenimiento (`js/pausa.js`)
Es la app completa cerrada por el admin (`config/app { maintenance: true }`), NO el área Mantenimiento de subestaciones (esa usa `mnt-*`; esto usa `pau-*`).
- `revisarPausa(session, cerrarSesion)`: al abrir. Si está cerrada, todos menos el admin ven la pantalla de los íconos con el color de su área; se abre sola.
- `vigilarPausa(session)`: con la app abierta. A quien está adentro le sale un aviso arriba con 2 minutos para guardar (completo, luego pastilla, completo al final) y después la pantalla ENCIMA de lo que tenía: si no se publicó versión nueva, al abrir sigue donde estaba; si se publicó, se recarga.
- Admin: `abrirHojaPausa()` desde el menú de cuenta y tarjeta fija `.pau-adm` con "Abrir la app".
- Sin señal nunca se bloquea: solo cuenta lo confirmado por el servidor (`fromCache` se ignora).
- El texto no lleva hora ni motivo, por decisión de la coordinación. `--lado`/`--sep` del CSS deben sumar el `lado` de `muro()`.

### Nueva salida de bodega (el vale)
- `js/salida_vale.js` dibuja la pantalla y llena `hdr` y `sel`; validar stock, series y guardar sigue en `handleDespacho` (js/views/bodega.js). CAMBIOS, AMI, Caracterización y Reclamos van a `despachos_pendientes` (el técnico acepta); lo demás descuenta inventario de una vez.
- Se entrega a CUALQUIER técnico activo, no solo a las parejas de hoy (son un atajo). Quien recibe debe estar en la app (le llega el aviso); el acompañante se puede escribir a mano.
- El botón principal dice qué falta y lleva ahí. En PC (900px o más) el catálogo queda al lado y el menú sigue a la vista; en el teléfono es una hoja.
- Si las series no cargan no se guarda una lista vacía: se reintenta al volver a abrirlas.

### Cambiar PIN y Devolver material (pantallas completas `.aura-pant`)
- `js/cambio_pin.js`: credencial + teclado, 3 pasos (actual, nuevo, repetir). `app.js` la abre desde el menú o como obligatoria (`users.pinChanged` falso; textos según `pinMotivo`). Si el servidor dice que el actual no es, vuelve al paso 1; sin señal no borra lo escrito.
- `js/devolucion.js`: lista con más y menos; lo de serie abre una hoja (caja, rango, una por una). Entra con la campaña del área del técnico. Guarda en `devoluciones_pendientes` igual que siempre. AMI solo sale si no está oculta o si el técnico es de AMI.
- El área del técnico está en `session.asignacionActual?.area`, no en `session.area`.

### Fondos: nunca un color fijo
- Ventanas y paneles usan `var(--sheet-bg)`, pantallas completas `var(--tema-base)`, tarjetas `var(--glass)`. Un hex oscuro escrito en el JS se ve azul en modo oscuro y deja el texto ilegible en modo claro (pasó con Cambiar PIN y Devolver material).

### Ventanas de Factibilidades (`js/hoja.js`)
- `abrirHoja(id, { etiqueta, titulo, sub, cuerpo, pie, alCerrar })`: encabezado con X, cuerpo que se desplaza y botón principal fijo abajo (`.hj-*`). Escapa etiqueta/título/sub; cuerpo y pie llegan ya escapados. `hojaHtml` para las que van dentro de la vista y `cabezaHoja` para las de importar. Una ventana nueva se hace con esto, no copiando `.sheet-title`.
- **Resultado** ("Tres botones"): el texto del botón dice lo que va a pasar ("Cerrar como factible", "Guardar visita"). La observación solo es obligatoria en Sin acceso.
- **Reasignar** ("Tarjetas"): cada técnico con sus pendientes y vencidas, y "15 → 19" al elegirlo. Quien abre pasa `{ abiertas, festivos }`; las que ya son de ese técnico no se suman dos veces. Si todas son del mismo, ese técnico no sale en la lista.
- Los campos llevan 16 px: con menos, el iPhone hace zoom al tocar.

## Pendientes de fondo conocidos (no resueltos, anotados a propósito)


- **Service Worker**: cachea de forma agresiva: subir un archivo nuevo no
  siempre llega solo a los teléfonos (hay que reinstalar la PWA a veces).
  Se decidió NO tocarlo sin calma y sin gente trabajando — es el archivo más
  delicado, un error ahí tumba la app para todos.
- **Lecturas de Firebase**: vigilar el volumen (picos grandes cuando varias
  parejas abren la app a la vez en la mañana). El dashboard de admin se
  simplificó a propósito (ya no lee todas las áreas) para no agravarlo.
