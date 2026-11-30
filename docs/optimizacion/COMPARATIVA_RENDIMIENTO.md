# Comparativa de rendimiento

La [comparación de fase 2](FASE_2_OPTIMIZACION_INVOCACIONES.md#medición-local) mide originales, fase 1 y fase 2 con el sondeo completo, además de una jornada virtual de 24 h con HTTP real. Esta página conserva el benchmark inicial centrado en una operación por vez.

Medición en Windows, Node 26.13.1, Express real y SQLite/libSQL local. La base desechable contiene 1.000 cierres, 40 tickets por cierre, 40 tickets activos y una compra. Cada escenario usa cuatro tandas con 1, 4, 10 y 20 sesiones concurrentes y una tanda previa de calentamiento. Se cuentan solicitudes HTTP, sentencias que llegan al cliente SQL y bytes de cuerpo. La muestra antes precede a los cambios de código.

| Operación | Usuarios | HTTP antes → después | SQL antes → después | Bytes antes → después | CPU de proceso (ms) | p95 por tanda de un usuario (ms) | RSS máximo (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| POS | 1 | 16 → 4 | 32 → 8 | 31.344 → 7.906 | 61 → 31 | 17 → 5 | 101 → 97 |
| POS | 4 | 64 → 16 | 128 → 32 | 125.376 → 31.624 | 125 → 16 | 32 → 9 | 106 → 100 |
| POS | 10 | 160 → 40 | 320 → 80 | 313.440 → 79.060 | 202 → 78 | 47 → 13 | 124 → 104 |
| POS | 20 | 320 → 80 | 640 → 160 | 626.880 → 158.120 | 485 → 94 | 85 → 23 | 136 → 115 |
| Estadísticas, actualización habitual | 1 | 20 → 4 | 40 → 8 | 31.803.044 → 7.882 | 454 → 16 | 97 → 2 | 233 → 116 |
| Estadísticas, actualización habitual | 4 | 80 → 16 | 160 → 32 | 127.212.176 → 31.528 | 1.875 → 15 | 395 → 7 | 260 → 118 |
| Estadísticas, actualización habitual | 10 | 200 → 40 | 400 → 80 | 318.030.440 → 78.820 | 5.625 → 63 | 1.041 → 11 | 340 → 120 |
| Estadísticas, actualización habitual | 20 | 400 → 80 | 800 → 160 | 636.060.880 → 157.640 | 9.781 → 78 | 1.906 → 19 | 399 → 123 |
| Cajas, primera página | 1 | 4 → 4 | 8 → 8 | 31.771.564 → 7.716 | 546 → 173 | 102 → 49 | 398 → 166 |
| Cajas, primera página | 4 | 16 → 16 | 32 → 32 | 127.086.256 → 30.864 | 1.625 → 735 | 321 → 197 | 327 → 166 |
| Cajas, primera página | 10 | 40 → 40 | 80 → 80 | 317.715.640 → 77.160 | 3.578 → 1.718 | 772 → 427 | 392 → 167 |
| Cajas, primera página | 20 | 80 → 80 | 160 → 160 | 635.431.280 → 154.320 | 7.922 → 3.327 | 1.738 → 865 | 392 → 171 |

Estadísticas de rutina compara el sondeo previo, que volvía a descargar el historial, con el nuevo sondeo del turno ya iniciado. La nueva primera página histórica, snapshot de compras y turno, catálogo y servicios se ensayaron por separado. Con 1/4/10/20 sesiones y cuatro tandas, dieron 16/64/160/320 peticiones, 32/128/320/640 sentencias, 0,40/1,60/3,99/7,98 MB de cuerpo y p95 de 78/298/921/1.849 ms respectivamente. La carga inicial completa suma una verificación de versión y las páginas que correspondan al rango. Un cierre de la muestra completa pesaba alrededor de 8 kB. La muestra concentra los 1.000 cierres en el mismo día para estresar la lectura reciente.

CPU se obtuvo con `process.cpuUsage()`, incluyendo Express, SQLite local y el cliente HTTP de la prueba en el mismo proceso. p95 mide tiempo transcurrido y RSS es memoria residente de todo ese proceso, sensible al orden de los escenarios y al GC. El benchmark envía cuerpos sin compresión y los tres sondeos posteriores al primero tienen datos de negocio idénticos. Un 304 puede seguir invocando una función y leer Turso. Un despliegue puede registrar tiempos y bytes distintos.

La compilación de Vite local registró 3,09 s antes y 2,54 s después en las corridas documentadas. Son muestras individuales del bundling, independientes de la instalación de dependencias y los minutos facturados en Vercel. El build completo posterior ocupa aproximadamente 566 kB en disco. La descarga inicial bajó con la división por rutas, aunque el conjunto de archivos y el número de peticiones iniciales por módulo pueden aumentar.

## Reproducir

1. Para la línea base, extraer el commit de referencia en una copia aislada y copiar allí únicamente `backend/scripts/benchmark-resource-usage.cjs` desde esta rama. Desde el backend de esa copia, correr `npm ci` y `node scripts/benchmark-resource-usage.cjs before`.
2. En el backend de esta rama, correr `npm ci`, `npm test` y `node scripts/benchmark-resource-usage.cjs after`. El script fija variables de entorno locales, arma su propia base e inicia Express en un puerto aleatorio de loopback.
3. En el frontend usar `npm ci` y `npm run build`. Para una sesión práctica configurar `VITE_API_URL` explícitamente con la API aislada.

`EXPLAIN QUERY PLAN` confirmó el índice primario de `cloud_store`, el índice parcial `attendance_one_active` para jornada activa y `attendance_employee_time` para las últimas jornadas. El listado de cierres usa `json_each` y un árbol temporal de ordenamiento. Queda un escaneo dentro del documento, aun con la paginación en SQL. No se aplicaron índices nuevos. Se verificaron 25 pruebas automatizadas y un smoke en Edge con Express y SQLite locales.
