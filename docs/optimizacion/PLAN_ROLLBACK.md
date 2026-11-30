# Plan de reversión

La reversión cambia el código que atiende el tráfico. Se conservan los registros creados durante el uso normal y el esquema existente.

Para revertir solo la fase 2 usar el commit `4bb9316`. Promover el frontend de fase 1 primero y luego su backend, tras confirmar que las sesiones abiertas pueden recargar. El backend de fase 2 conserva el contrato anterior durante la transición. Las operaciones completadas por fase 2 mantienen el mismo formato de registros y claves. El respaldo `c4c2b84` de los pasos siguientes se reserva para retroceder más allá de fase 1.

1. Antes de la promoción guardar el ID y commit de los dos despliegues que estén sirviendo producción. Confirmar acceso y elegibilidad del despliegue anterior. La retención y los permisos de rollback dependen del plan. [Reversión instantánea](https://vercel.com/docs/instant-rollback)
2. Si se promovieron ambos proyectos, revertir **frontend primero**. El frontend anterior utiliza las rutas existentes en ambos backends. Verificar el dominio y permitir que las sesiones abiertas actualicen la página cuando terminen su operación. Las pestañas con el frontend nuevo pueden necesitar recargar antes de seguir si ya se revirtió el backend.
3. Revertir el backend solo si el defecto lo requiere. La rama local `rollback/vercel-arranque-sin-escrituras` (commit `c4c2b84`) conserva el código anterior y quita la preparación automática de esquema en Vercel. Pasó 24 pruebas y una verificación instrumentada de cero SQL al arrancar. Con autorización, preparar ese commit como despliegue de respaldo y validarlo en Preview antes de promover la optimización. Mantener sus variables y raíces revisadas. [Opciones de promoción y reversión](https://vercel.com/docs/deployments/promoting-a-deployment)
4. Validar salud y consultas habituales con cuentas existentes y observar errores. Preservar ventas, gastos, compras, inventario y caja. Evitar restauraciones de datos, reinicios, scripts de semillas y migraciones durante el rollback.
5. Registrar despliegues, hora, causa e impacto. Confirmar si la asignación automática quedó desactivada y mantener el despliegue corregido en Preview hasta validarlo. [Estado después de un rollback](https://vercel.com/docs/instant-rollback)

Si se necesita reconstruir el commit de respaldo en una copia aislada, partir del commit de referencia y retirar `ensureTables()` de la rama Vercel en `backend/src/index.js` y la preparación perezosa de `createProductionRouter()` en `backend/src/routes/attendanceRoutes.js`. Validarlo en el mismo Preview desechable.
