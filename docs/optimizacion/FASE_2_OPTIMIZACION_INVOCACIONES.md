# Fase 2 · Invocaciones en Vercel

Rama `perf/vercel-recursos`. Base de la fase 1 y referencia de reversión `4bb9316`. Los casos, el navegador y las simulaciones usaron Express local y SQLite con datos sintéticos. Producción quedó intacta.

## Presupuesto y datos históricos

La ventana previa a las optimizaciones registró 981.387 invocaciones en 30 días con **All Projects** seleccionado, unas 32.713 al día, picos cercanos a 50.000 y 100 % de éxito según el gráfico. También se informaron 3 h 58 min de Fluid Active CPU y memoria provisionada sin señales de presión en el gráfico diario. Si CPU e invocaciones cubren exactamente el mismo equipo, proyecto y ventana, su cociente es 14,55 ms de CPU por invocación. El gráfico agregado no permite atribuir llamadas al POS ni distinguir sondeos, operaciones, preflights u otros proyectos.

Presupuesto de referencia por 30 días. El techo diario equivalente es 33.333 invocaciones. La meta inicial es 16.667, la ideal es 8.333 y la meta de CPU activa es 4 min diarios. Al cociente histórico condicional, 4 min equivalen a unas 16.495 invocaciones diarias. Vercel contabiliza CPU activa de ejecución y registra invocaciones por separado. El plan Hobby está reservado a uso personal o no comercial. [Precio de Fluid Compute](https://vercel.com/docs/functions/usage-and-pricing) · [Plan Hobby](https://vercel.com/docs/plans/hobby)

## Inventario de solicitudes automáticas

Tasas de un cliente con la vista indicada visible durante ocho horas. Son estimaciones de régimen sin navegación, fallos, escrituras ni OPTIONS. Para una cadencia, los valores de la columna diaria se mantienen por cada cliente concurrente. Con `VITE_LOW_CONSUMPTION=1`, los temporizadores secundarios marcados en el código usan un intervalo triple.

| Vista y endpoint | Responsable | Qué lo activa en fase 2 | GET estimados en 8 h |
| --- | --- | --- | ---: |
| POS y dashboard, `/store/pos/live` | `usePosStore.js`, `EmployeePos.jsx`, `Dashboard.jsx` | Montaje, 12 s con actividad o pedidos, 15 s con caja abierta en reposo, 60 s con caja cerrada en reposo. Recuperación de foco y señales entre pestañas. | 2.400 / 1.920 / 480 |
| Ventas del turno, `/store/pos/live?view=sales` | `EmployeeSales.jsx`, `usePosStore.js` | Vista solo de ventas, 30 s. Incluye caja, suscripción y jornada cuando aplica. | 960 |
| Configuración del POS, `/store/pos/config` | `EmployeePos.jsx` | Montaje, 180 s o cambio de catálogo, insumo o medio de pago desde el mismo navegador. | 160 |
| Suscripción, `/subscription/status` | `SubscriptionContext.jsx` | Inicio o cambio de sesión, respaldo de 30 s sin contexto verificado reciente del turno y recuperación de bloqueo. | 1 al iniciar el POS estable, hasta 960 en vistas sin contexto del turno |
| Jornada activa, `/attendance/me?view=active` | `useEmployeeSession.jsx` | Verificación inicial, respaldo de 30 s sin contexto verificado reciente y al salir manualmente. Se suspende cuando Mi jornada refresca el layout. | 1 al iniciar el POS estable, hasta 960 sin contexto del turno |
| Mi jornada, `/attendance/me` | `EmployeeAttendance.jsx` | Montaje, 30 s y nueva consulta después de fichar. | 960 más fichajes |
| Asistencia admin, `/attendance/admin?…` | `AttendanceAdmin.jsx` | Montaje, cambio de filtros, refresco explícito o corrección, y 60 s. | 480 más filtros y correcciones |
| Resumen de horas, `/attendance/admin?period=…&summary=1` | `AttendanceSummary.jsx` | Cerca del área visible, 90 s o cambio de período. | 0 fuera de vista, hasta 320 |
| Estado mensual, `/store/register-totals?…` | `Dashboard.jsx` | Montaje, cambia el mes o el último cierre, y 120 s. | 240 más cierres |
| Listado de cajas, `/store/registers?…`, `/store/register-employees` | `Registers.jsx` | Montaje, 90 s para listado, 180 s para nombres, filtros y señal de cierre. Usuarios se leen una vez por montaje. | 320 + 160 + 1 más eventos |
| Estadísticas, `/store/snapshot?keys=…` | `Statistics.jsx` | Montaje y cada 30 s. Compras incluidas al menos cada 120 s en el ciclo normal. | 960 más lecturas de confirmación por cierre o cambio de rango |
| Histórico y catálogo de estadísticas, `/store/register-statistics?…`, `/catalog/MIGA`, `/services` | `Statistics.jsx` | Páginas al entrar, cambiar el período de histórico o detectar cambio de caja. Catálogo cada 180 s y servicios una vez. | Variable según páginas, más 160 de catálogo y 1 de servicios |
| Inicio de pantallas y pestañas | `Users.jsx`, `ParametersTab.jsx`, `ProductBuilder.jsx`, `UnitProductsBuilder.jsx`, `PromotionsBuilder.jsx`, `CreatorDashboard.jsx` | Usuarios, servicios, insumos, métodos, catálogos o pagos de suscripción al montar la vista correspondiente. Parámetros conserva la inicialización existente de valores faltantes. | Por montaje o acción |
| CORS OPTIONS | `api.js`, `backend/src/index.js`, `backend/vercel.json` | Autorización, JSON o validadores HTTP en solicitudes entre proyectos. Caché de preflight hasta 600 s según navegador y combinación de URL, método y cabeceras. | En la simulación de 4 POS activos, 368 OPTIONS de lectura en 8 h. |

`Login.jsx` envía credenciales por acción del usuario. El proyecto no incluye un mecanismo de refresh de JWT, cron, WebSocket, colas programadas ni una pantalla independiente de cocina o inventario. Los pedidos de preparación están en el POS. Los relojes locales de dashboard y asistencia no hacen HTTP. Detalles de caja, auditoría de asistencia, historial legado y guardados de configuración se consultan por acción. La impresión del ticket se ejecuta en el navegador.

## Cambios operativos

- Una lectura de turno trae caja, ventas, gastos, pedidos y el contexto necesario de suscripción y jornada. Conserva un ETag privado. JWT y suscripción se validan antes de devolver el contexto o un 304. Los permisos de asistencia y listados siguen en el servidor. Los 304 cuentan como solicitudes.
- Las pestañas ocultas y los dispositivos sin conexión paran los temporizadores. El POS abierto conserva un techo nominal de 15 s para observar un pedido nuevo, aun sin interacción. Con pedidos pendientes usa 12 s. Una caja cerrada inactiva se revisa cada 60 s. Las cifras excluyen latencia y backoff. El POS revalida al volver a una pestaña cuando la lectura anterior ya tiene más de 8 s.
- Las escrituras de caja, gasto, pedido y venta devuelven los cambios confirmados y actualizan la vista de origen. La venta y el cambio de su pedido se confirman en una transacción. Los cambios de pedidos se aplican por ID, los gastos se agregan y una operación de un turno anterior recibe un 409. Las rutas de fase 1 permanecen disponibles durante la transición.
- Las pestañas comparten avisos de cambio sin copiar datos ni credenciales entre ellas. Cada pestaña vuelve a autorizar su propia lectura y la pestaña de origen usa la respuesta de la escritura. Las ventanas visibles mantienen su propio sondeo para cubrir dispositivos independientes. Ocultar una ventana aporta el ahorro seguro de duplicación.
- El coordinador usa una sola lectura simultánea por URL dentro de la pestaña, cancela lecturas obsoletas sin cancelar las de otros consumidores y aplica una espera creciente ante fallos. Respeta `Retry-After` para lecturas, evita que el foco adelante un reintento y termina la sesión con un 401. Las mutaciones no se reenvían desde el navegador automáticamente. El servidor vuelve a intentar una transacción solo ante bloqueo de SQLite, con dos reintentos acotados.

## Medición local

`backend/scripts/benchmark-invocations.cjs` usa la API real de cada fase, adelanta el reloj de sondeo y hace HTTP real contra loopback. En la tabla, cada celda muestra GET + OPTIONS de la muestra de seis minutos activos sin escrituras. CPU es acumulada del proceso Node que ejecutó Express, el cliente HTTP y SQLite. El modelo de preflight reproduce la cadencia de caché por combinación y envía OPTIONS reales a Express. El navegador y Vercel pueden reutilizar o enrutar OPTIONS de otra forma.

| Terminales | Original GET + OPTIONS | Fase 1 GET + OPTIONS | Fase 2 GET + OPTIONS | CPU local original / F1 / F2 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 408 + 408 | 192 + 9 | 34 + 6 | 985 / 468 / 219 ms |
| 2 | 816 + 816 | 384 + 18 | 68 + 12 | 907 / 375 / 156 ms |
| 4 | 1.632 + 1.632 | 768 + 36 | 136 + 24 | 1.656 / 781 / 188 ms |
| 8 | 3.264 + 3.264 | 1.536 + 72 | 272 + 48 | 2.921 / 1.437 / 469 ms |

Durante 30 minutos con cuatro terminales abiertas sin interacción, los GET fueron 8.160 en el original, 3.840 en fase 1 y 532 en fase 2. En fase 2 se contaron 184 GET con caja cerrada y cero GET u OPTIONS con pestañas ocultas. En este mismo horizonte, la simulación original conservó sus temporizadores en las pestañas ocultas. Fase 1 y fase 2 registraron cero allí.

En régimen, un POS visible hace aproximadamente **68 → 32 → 5,33 GET/minuto** en actividad, y **68 → 32 → 4,33** si la caja está abierta e inactiva. Con caja cerrada inactiva, son **68 → 32 → 1,33**. Fase 2 agrupa 5,00 / 4,00 / 1,00 GET de turno por minuto y 0,33 de configuración. En la prueba de interrupción, 4 terminales acumularon 32 respuestas 503 durante 3 min del reloj virtual, recuperaron lecturas al normalizar la API y terminaron con 88 GET y 20 OPTIONS en los 6 min. En Edge, el cliente expuesto a un 429 esperaba el tiempo indicado y reanudaba la lectura al recuperar el backend.

| Operación del POS | Original / fase 1 | Fase 2 |
| --- | ---: | ---: |
| Cargar, entregar o descartar pedido | 1 POST + 4 / 1 GET | 1 POST |
| Cobrar y registrar venta | 2 POST + 4 / 1 GET | 1 POST |
| Registrar gasto | 1 POST + 5 / 2 GET | 1 POST |
| Abrir o cerrar caja desde el POS | 1 POST + 4 / 1 GET | 1 POST |

La tabla de operaciones excluye revalidaciones de otras terminales, preflights y reportes. La composición original/fase 1 se obtiene de los handlers de esas ramas. Edge confirmó un POST por pedido y por venta, respuesta visible de inmediato en la terminal de origen y actualización en otras dos vistas, una con la misma sesión de navegador y otra independiente. En la simulación de 24 h con ventas, 576 de las 32.952 solicitudes fueron escrituras directas (1,75 %). Las restantes fueron 30.728 GET y 1.648 OPTIONS. Separar también los 576 OPTIONS asociados a las ventas da 3,50 % de tráfico directamente atribuible a esas operaciones. Esto describe la carga sintética, no la distribución histórica de Vercel.

## Jornadas y margen

En fase 2 se ejecutó un día completo de 24 h de reloj simulado con cuatro terminales, cada una con seis ventas por hora. Fueron cuatro ventas simultáneas cada diez minutos y 576 ventas confirmadas sin error al terminar. Se guardaron lecturas acumuladas a las 8, 12 y 16 h. Las filas de 1, 2 y 8 terminales proyectan esos resultados por terminal, apoyadas en las muestras HTTP de la tabla anterior. El modelo usa 30 jornadas sin descontar fines de semana, pestañas ocultas ni tiempos fuera de turno. Trata todos los OPTIONS enviados al backend como posibles invocaciones. Excluye otras aplicaciones, cambios de pantalla y otras cargas de la cuenta.

| Terminales | 8 h/día · diario / 30 días | 12 h/día · diario / 30 días | 16 h/día · diario / 30 días | 24 h/día · diario / 30 días |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 2.750 / 82.500 | 4.122 / 123.660 | 5.494 / 164.820 | 8.238 / 247.140 |
| 2 | 5.500 / 165.000 | 8.244 / 247.320 | 10.988 / 329.640 | 16.476 / 494.280 |
| 4 | 11.000 / 330.000 | 16.488 / 494.640 | 21.976 / 659.280 | 32.952 / 988.560 |
| 8 | 22.000 / 660.000 | 32.976 / 989.280 | 43.952 / 1.318.560 | 65.904 / 1.977.120 |

Con cuatro terminales activas 24 h, el escenario sintético quedó **381 solicitudes por debajo** de la referencia diaria de 33.333 y **11.440 por debajo** del millón mensual. El mismo escenario antes de la fase 2 excede la cuota por amplio margen. En 8 h se cumple la meta inicial de invocaciones con cuatro terminales y quedan 5.667 solicitudes hasta el objetivo diario. Con ocho terminales se supera la meta inicial incluso en 8 h, y en 16 h o más se supera la cuota de referencia. Si otros proyectos usan el mismo presupuesto o aumenta la tasa de transacciones, el margen cambia.

Cuatro terminales siempre activas sin escrituras dieron 31.800 solicitudes por 24 h en la otra ejecución, de las cuales 30.728 fueron GET. Al dejar terminales abiertas fuera de horario, estimar unas 80 lecturas por hora y terminal con caja cerrada, más OPTIONS. Con pestañas ocultas, la muestra de fase 2 omitió sondeos completos. Para el original y fase 1, a 4 × 8 h, solo los GET periódicos estimados eran 130.560 y 61.440 al día, respectivamente. Las cifras previas de Vercel y el contexto del equipo siguen siendo la única observación real de producción.

| Carga visible | Original · GET diario / 30 días | Fase 1 · GET diario / 30 días | Fase 2 · GET diario / 30 días |
| --- | ---: | ---: | ---: |
| 4 × 8 h | 130.560 / 3.916.800 | 61.440 / 1.843.200 | 10.248 / 307.440 |
| 4 × 24 h | 391.680 / 11.750.400 | 184.320 / 5.529.600 | 30.728 / 921.840 |
| 8 × 8 h | 261.120 / 7.833.600 | 122.880 / 3.686.400 | 20.496 / 614.880 |
| 8 × 24 h | 783.360 / 23.500.800 | 368.640 / 11.059.200 | 61.456 / 1.843.680 |

La comparación anterior usa GET del POS sin incluir otros módulos, preflights ni escrituras. Se extrapolan las cadencias observadas de original y fase 1. Para fase 2, el desglose directo de una jornada de cuatro terminales fue 28.800 lecturas del turno, 1.920 de configuración, cuatro verificaciones iniciales de sesión y cuatro de jornada. El cuadro anterior de jornadas incluye también ventas y OPTIONS.

La CPU local en la prueba con cuatro terminales y escrituras fue **13,73 / 20,36 / 27,50 / 41,69 s** para 8/12/16/24 h simuladas. Multiplicar 41,69 s por 30 arroja unos 20,84 min de proceso local, incluyendo cliente, backend y SQLite. Como sensibilidad, si las invocaciones mantuvieran 14,55 ms de CPU activa histórica, los cuatro escenarios con cuatro terminales demandarían **2,67 / 4,00 / 5,33 / 7,99 min diarios**. Con ocho terminales serían 5,33 / 8,00 / 10,66 / 15,98 min. Medir por proyecto y por ruta tras una promoción autorizada antes de dar por cumplida la meta de CPU de Vercel.

## Reproducción y verificación

1. En `backend`, ejecutar `npm ci` y `npm test`. Desde la raíz, ejecutar `node --test frontend/test/polling.test.js`. Compilar el frontend con `VITE_API_URL` apuntando a una API aislada.
2. En `backend`, ejecutar `node scripts/benchmark-invocations.cjs 2`, `node scripts/benchmark-invocations.cjs 2 --day` y `node scripts/benchmark-invocations.cjs 2 --day --transactions`. Para originales usar fase `0` y un worktree de `a1abee3`, o fase `1` y un worktree de `4bb9316`, pasando la raíz `backend` del worktree como tercer argumento después de la fase.
3. La suite original y la prueba nueva del backend verifican cierre con saldo correcto, preservación del histórico, doble terminal, pedido rechazado tras cambiar el turno, idempotencia de cobro, permisos, suscripción y configuración. Los tests de frontend verifican cadencia, pestaña oculta, red desconectada, no superposición, cancelación y `Retry-After`. Edge verificó también login, paginación, detalle, estadísticas, compras, pedidos sincronizados y venta.
4. En Preview autorizado, probar refresco entre dispositivos, precios tras modificar catálogos o medios de pago y el máximo efectivo de demora de un pedido entrante. Con dispositivos separados el catálogo se revalida con una cadencia nominal de hasta 180 s. Después, segmentar en Vercel `/store/pos/live`, `/store/pos/config`, `/store/pos/operation`, los respaldos de sesión y OPTIONS. Registrar al menos un día comercial completo.
