-- SÓLO TRAS AUTORIZACIÓN, BACKUP Y DETENCIÓN DE ESCRITORES.
-- Verificar que son los seis objetos creados por esta migración.
-- Apagar MENU_ENABLED; no restaura ni altera tablas comerciales.
BEGIN TRANSACTION;
DROP TRIGGER IF EXISTS menu_catalog_insert_v1;
DROP TRIGGER IF EXISTS menu_catalog_update_v1;
DROP TRIGGER IF EXISTS menu_catalog_delete_v1;
DROP TABLE IF EXISTS menu_publication_locks;
DROP TABLE IF EXISTS menu_products;
DROP TABLE IF EXISTS menu_config;
COMMIT;
