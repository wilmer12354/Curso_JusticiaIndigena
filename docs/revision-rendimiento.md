# Revisión de rendimiento

Fecha: 14 de diciembre de 2026. Comparación con el commit `924c028`.

Se revisaron las 15 rutas de API existentes, el acceso a datos compartido y las pantallas que las consumen. El proyecto tiene ahora 16 rutas de API, incluida la nueva lectura conjunta del resumen administrativo.

## Resultado comprobado

La tabla cuenta viajes al cliente de BD, no el número de sentencias SQL dentro de un lote. Se excluyen la preparación inicial del esquema y la latencia de servicios externos. Los valores nuevos se verifican en la prueba de presupuesto de consultas.

| Flujo | Antes | Ahora | Cambio |
| --- | ---: | ---: | --- |
| Mis cursos de un alumno activo | 5 | 1 | Temas, progreso y pagos en una respuesta; cálculo de acceso con los pagos ya leídos. |
| Abrir un tema como alumno activo | 4 | 1 | Contenido, progreso, preguntas y pagos en un lote. |
| Consultar pagos del alumno | 2 | 1 | Se calcula el acceso sin volver a leer los pagos. |
| Enviar el examen de prueba | 6 | 2 | Un lote de lectura y otro de escritura; se eliminan consultas de pago en la prueba. |
| Resumen administrativo | 4 | 2 | Una verificación de administrador y un lote para usuarios y pagos, desde una sola petición HTTP. |
| Activar un alumno | 4 | 2 | Permiso fresco y escritura atómica; primer tema por INSERT SELECT. |
| Eliminar un alumno | 7 | 3 | Permiso fresco, lectura conjunta y borrado atómico. |

Otros flujos medidos: reanudar prueba, guardar opinión y consultar cuenta más prueba en el registro requieren un viaje cada uno una vez preparado el servidor. Un arranque nuevo añade una lectura del marcador de versión del esquema.

## Cambios aplicados

- **Esquema e índices:** `cepabol_schema_meta` conserva la versión aplicada. Las migraciones se ejecutan cuando falta una versión y las llamadas simultáneas comparten la misma promesa. Se añadieron siete índices para pagos por alumno, orden de pagos, alumnos por rol, correo y usuario sin distinción de mayúsculas, preguntas por tema y progreso bloqueado. Se verificó el uso de índices mediante EXPLAIN QUERY PLAN.
- **Compatibilidad remota:** Turso rechazó la escritura de PRAGMA user_version durante una comprobación real. El marcador definitivo usa una tabla y SQL normales. Las lecturas de cursos, cuenta, pagos y Tema 1 respondieron HTTP 200 después de corregirlo.
- **Mis cursos y pagos:** el listado devuelve temas y pagos juntos. Las reglas de acceso están compartidas y conservan el precio actual de 350 Bs, los pagos completos anteriores de 300 Bs y las cuotas antiguas.
- **Temas y examen:** se agrupan las lecturas necesarias y el guardado del resultado con la finalización de la prueba. Los bloqueos por intentos y el orden de temas se mantienen.
- **Opiniones:** se guarda directamente en la tabla existente; solo se prepara el esquema si falta. El formulario muestra errores, conserva las opciones y evita envíos simultáneos accidentales.
- **Registro:** cuenta y prueba se verifican en una sola petición. La foto y el comprobante se suben en paralelo, con limpieza de archivos si falla una parte. Los datos, pagos y migración del progreso se escriben juntos dentro de una transacción.
- **Administración:** el resumen usa `/api/admin/overview`. Se conservan verificaciones de permisos actuales para cada solicitud. Crear, activar, editar y eliminar alumnos evita lecturas repetidas y agrupa escrituras. Los archivos del borrado se limpian en paralelo después de confirmar los cambios de BD.
- **Peticiones del navegador:** las lecturas GET simultáneas de la misma URL y cuenta se comparten. Cada consumidor recibe su propia respuesta. No hay caché de respuestas entre lecturas ni se comparten operaciones de escritura.
- **Portada y navegación:** el logo original ocupa 4.889.323 bytes. Una muestra WebP optimizada de 256 píxeles pesó 9.068 bytes. Las fotos de los autores se cargan al acercarse a la pantalla y la vuelta desde privacidad usa navegación de Next.js.
- **Rutas de contraseña y acciones simples:** se validan datos antes de preparar el esquema. Se conserva el hash scrypt y las verificaciones necesarias antes de escribir.

## Validación realizada

- 23 casos de prueba funcional y de rendimiento: aprobados. El ejecutor contabiliza 24 pruebas al incluir la prueba contenedora.
- `node --test tests/registration.test.mjs`: aprobado.
- `npx tsc --noEmit --incremental false`: aprobado.
- `npx eslint src tests`: sin errores; permanecen advertencias de imágenes y variables sin uso.
- `npm run build`: compilación de producción aprobada.
- `git diff --check`: sin errores de espacios.
- Comprobación HTTP local contra Turso real: cursos, cuenta, pagos y Tema 1 respondieron 200.
- Comprobación en navegador: Mis cursos cargó sus temas y el Tema 1 abrió contenido y examen sin errores de consola.

Las pruebas de registro y administración usan SQLite temporal con la misma lógica SQL del proyecto; Google y el almacenamiento de archivos se simulan. Incluyen fallos de escritura, conservación del progreso, reintentos sin pagos duplicados, permisos revocados, cuotas anteriores y actualización inmediata del acceso al aprobar o rechazar un pago.

## Alcance de las cifras

Se midieron viajes a BD y funcionamiento; no se promete una latencia fija en producción. La conexión, la región de alojamiento, los arranques del servidor y YouTube también influyen en la espera. Las listas administrativas conservan su alcance completo actual; la paginación requerirá adaptar también los filtros y totales cuando el volumen lo justifique.

Los cambios de código están en la copia local. Falta crear el commit, subirlo y desplegarlo. Los índices y el marcador ya se verificaron contra la base remota usada por el servidor local.
