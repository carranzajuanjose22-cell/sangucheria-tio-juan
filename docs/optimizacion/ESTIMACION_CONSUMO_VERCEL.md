# Estimación de consumo en Vercel

[Estimación vigente para fase 2](FASE_2_OPTIMIZACION_INVOCACIONES.md#jornadas-y-margen). El consumo informado por Vercel antes del despliegue fue de 981.387 invocaciones con All Projects y 3 h 58 min de CPU. La segunda fase simuló 32.952 solicitudes en 24 h con cuatro terminales y seis ventas por hora por terminal, incluidos OPTIONS. El margen ante el millón equivale a 11.440 solicitudes en 30 jornadas para este escenario. La proyección de CPU de Vercel depende del alcance común de ambas métricas históricas. Las tablas de abajo conservan la proyección de fase 1 y las cuotas de referencia.

El objetivo de referencia es mantenerse debajo de la mitad de cada cuota aplicable. No hay mediciones del equipo de Vercel ni datos de tráfico comercial en el benchmark. Los términos de Hobby lo reservan a uso personal o no comercial. Para este POS con ventas reales, confirmar el plan vigente y la elegibilidad del proyecto antes de promover la rama. Los límites Hobby se muestran como referencia técnica y el trabajo no habilitó servicios ni cambió planes. [Plan Hobby](https://vercel.com/docs/plans/hobby) · [Términos de Vercel](https://vercel.com/legal/terms)

| Recurso | Referencia Hobby | Mitad | Cómo estimar y verificar |
| --- | ---: | ---: | --- |
| Fluid Active CPU | 4 h/mes | 2 h | Sumar CPU activa instrumentada por ruta y número de invocaciones. Separar arranques de pedidos. Una consulta a Turso puede ocupar tiempo transcurrido con poca CPU. |
| Fluid Provisioned Memory | 360 GB·h/mes | 180 GB·h | Medir memoria asignada por tiempo de vida facturable e instancias concurrentes. El pico RSS local sirve para comparar el proceso sintético. |
| Function Invocations | 1.000.000/mes | 500.000 | Contar GET, POST, preflights y los restantes métodos que Vercel enrute a la función. Incluir 304 y reintentos observados. |
| Edge Requests, CDN Requests en la página de precios | 1.000.000/mes | 500.000 | Sumar API, estáticos, preflights y otras peticiones en los proyectos del mismo equipo. |
| Fast Origin Transfer | 10 GB/mes | 5 GB | Usar bytes de origen medidos por Vercel. El 304 reduce el cuerpo de respuesta. |
| Fast Data Transfer | 100 GB/mes | 50 GB | Usar tráfico CDN registrado, incluidas recargas y módulos JS. El benchmark reporta cuerpo JSON sin compresión. |
| Build Execution | 6.000 min según documentación de límites | 3.000 min | Multiplicar duraciones de builds reales y cantidad de builds del período, incluidos previews. Confirmar disponibilidad en el panel. |
| Deployment Storage | 10 GB | 5 GB | Sumar tamaños retenidos en el equipo. Considerar la retención y reservar el despliegue anterior para rollback. |

Referencias oficiales de cuotas y medición. [Precios](https://vercel.com/pricing) · [Límites](https://vercel.com/docs/limits) · [Fluid Compute](https://vercel.com/docs/functions/usage-and-pricing) · [Retención Hobby](https://vercel.com/changelog/hobby-projects-now-retain-fewer-deployments-to-free-up-storage)

## Jornada simulada

Supuesto de sensibilidad: 26 días y 8 horas visibles al día por terminal. Cada hora de empleado en el POS suma 720 actualizaciones de turno. Antes cada actualización invocaba cuatro GET, ahora invoca uno. Insumos, medios de pago, tres catálogos, estado de jornada y suscripción suman aproximadamente otras 1.200 llamadas por hora si todos los temporizadores mantienen su cadencia. Este cálculo excluye mutaciones, navegación, reportes, conexiones fallidas y preflights.

| Terminales con POS visible | Solicitudes mensuales previas estimadas | Solicitudes mensuales nuevas estimadas |
| ---: | ---: | ---: |
| 1 | 848.640 | 399.360 |
| 4 | 3.394.560 | 1.597.440 |
| 10 | 8.486.400 | 3.993.600 |
| 20 | 16.972.800 | 7.987.200 |

Con cuatro terminales visibles de forma continua, el escenario supera la referencia Hobby de invocaciones. Pausas de pestaña, horas efectivas y pantalla usada cambian el resultado. A modo de referencia, el escenario de cuatro terminales representa 599.040 actualizaciones de turno al mes. Aplicar los 6,06 ms y 1,18 ms de CPU por actualización medidos en la corrida local de 20 usuarios da aproximadamente 1,01 h y 0,20 h de CPU de proceso respectivamente **solo para el sondeo del turno**. El cálculo mezcla cliente HTTP, Express y SQLite local. El objetivo de CPU y el margen respecto de los demás límites quedan pendientes de telemetría real de Vercel.

Tras una promoción autorizada, registrar durante un día de trabajo CPU activa, invocaciones, GB·h, transferencias, 4xx/5xx, preflights y registros comerciales de volumen agregados desde paneles. Comparar días de actividad similar y utilizar una ventana de 7 a 30 días según disponibilidad. El escenario de 4 terminales demuestra que vale medir específicamente cuánto tiempo permanece abierto el POS. Ante login abusivo, evaluar reglas del Firewall disponible en el equipo con el volumen y NAT observados, evitando un límite en memoria por instancia como sustituto del control distribuido.
